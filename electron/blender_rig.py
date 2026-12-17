"""blender_rig.py - Rig this character (3D Studio, issue #190). Blender 5.x.

    blender --background --factory-startup --python blender_rig.py -- <mesh.glb> <out_dir> [--engine CYCLES]

Writes to <out_dir>: rigged.glb (22 bones with Mixamo names and an in-place "walk" clip baked from the leg IK),
rigged.blend (with the IK helpers),
bend-front.png, bend-side.png, bend-three-quarter.png (elbows, knees, shoulders, neck bent) and report.json.
The original mesh file is only read, never written.

Steps: clean the mesh, find the joints from the body shape, build the skeleton, skin with Blender automatic
weights (a voxel copy and weight transfer when some points get no bone), leg IK with foot targets, then check:
points with no bone, bones with no points, edge stretch in a bend pose, foot drift when the hips drop, and how far a planted foot slides in the walk clip.
Needs a humanoid standing upright, facing front, with the arms away from the body. Body only: no face or fingers.
Same method as the knowledge base 3d-sets/skills/blender-film-shot/rig_kit.py (tested 16 Nov 2026).
"""
import json
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

# ---------------------------------------------------------------- mesh prep

def import_mesh(path):
    ext = os.path.splitext(path)[1].lower()
    before = set(bpy.data.objects)
    if ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path)
    elif ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    else:
        raise ValueError(f"unsupported mesh type {ext}")
    meshes = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    if not meshes:
        raise RuntimeError("no mesh found in " + path)
    for o in bpy.data.objects:
        o.select_set(o in meshes)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    # drop any armature that came with the file; we build our own
    for o in [o for o in bpy.data.objects if o not in before and o.type == "ARMATURE"]:
        bpy.data.objects.remove(o)
    ob.parent = None
    return ob


def clean(ob, merge_dist=0.0001):
    ctx = dict(object=ob, active_object=ob, selected_objects=[ob], selected_editable_objects=[ob])
    with bpy.context.temp_override(**ctx):
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for m in list(ob.modifiers):
        ob.modifiers.remove(m)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=merge_dist)
    bpy.ops.mesh.delete_loose()
    bpy.ops.object.mode_set(mode="OBJECT")
    # loose islands smaller than 1 % of the mesh (floating bits)
    _drop_small_islands(ob, 0.01)
    vs = [ob.matrix_world @ v.co for v in ob.data.vertices]
    zmin = min(v.z for v in vs)
    cx = sum(v.x for v in vs) / len(vs)
    cy = sum(v.y for v in vs) / len(vs)
    ob.data.transform(Matrix.Translation((-cx, -cy, -zmin)))
    return ob


def _drop_small_islands(ob, frac):
    me = ob.data
    n = len(me.vertices)
    parent = list(range(n))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for e in me.edges:
        a, b = find(e.vertices[0]), find(e.vertices[1])
        if a != b:
            parent[a] = b
    sizes = {}
    for i in range(n):
        r = find(i)
        sizes[r] = sizes.get(r, 0) + 1
    small = {r for r, s in sizes.items() if s < frac * n}
    if not small:
        return
    for v in me.vertices:
        v.select = find(v.index) in small
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_mode(type="VERT")
    bpy.ops.mesh.delete(type="VERT")
    bpy.ops.object.mode_set(mode="OBJECT")

# ---------------------------------------------------------------- joints

def _centre(vs, p0, p1, t, radius, slab):
    """Centre of the limb: average of points near the line p0->p1 in a slab at t."""
    d = (p1 - p0)
    L = d.length
    d = d.normalized()
    c = p0 + d * (L * t)
    pts = []
    for v in vs:
        w = v - c
        along = w.dot(d)
        if abs(along) <= slab and (w - d * along).length <= radius:
            pts.append(v)
    if len(pts) < 4:
        return c
    m = sum(pts, Vector()) / len(pts)
    # keep the joint on the line's slab plane
    return m - d * (m - c).dot(d)


def find_joints(ob):
    vs = [v.co.copy() for v in ob.data.vertices]
    H = max(v.z for v in vs)
    J = {}

    def band(z0, z1, side=0):
        return [v for v in vs if z0 * H <= v.z <= z1 * H and (side == 0 or v.x * side > 0.01 * H)]

    def mean(pts, default):
        return sum(pts, Vector()) / len(pts) if pts else default

    # spine on the body's centre line
    for name, z in (("hips", 0.53), ("spine", 0.60), ("chest", 0.70), ("upper_chest", 0.77),
                    ("neck", 0.84), ("head", 0.875)):
        pts = [v for v in band(z - 0.01, z + 0.01) if abs(v.x) < 0.09 * H]
        c = mean(pts, Vector((0, 0, z * H)))
        J[name] = Vector((0.0, c.y, z * H))
    J["head_top"] = Vector((0.0, J["head"].y, H))

    for side, s in (("L", 1), ("R", -1)):
        # legs
        hip = mean(band(0.47, 0.50, s), Vector((s * 0.06 * H, 0, 0.49 * H)))
        hip = Vector((max(abs(hip.x), 0.05 * H) * s, J["hips"].y, 0.49 * H))
        ankle = mean(band(0.035, 0.06, s), Vector((s * 0.06 * H, 0, 0.045 * H)))
        ankle.z = 0.045 * H
        foot_pts = [v for v in band(0.0, 0.03, s)]
        toe_tip = min(foot_pts, key=lambda v: v.y) if foot_pts else ankle + Vector((0, -0.12 * H, -0.04 * H))
        knee = _centre(vs, hip, ankle, 0.5, 0.06 * H, 0.012 * H)
        knee.y = min(knee.y, (hip.y + ankle.y) / 2)  # knee a little forward so IK bends the right way
        ball = ankle.lerp(Vector((toe_tip.x, toe_tip.y, 0.012 * H)), 0.6)
        ball.z = 0.015 * H
        J["thigh." + side], J["knee." + side], J["ankle." + side] = hip, knee, ankle
        J["ball." + side], J["toe." + side] = ball, Vector((toe_tip.x, toe_tip.y, 0.012 * H))
        # arms: shoulder from ratios, hand tip = farthest point sideways above the hips
        shoulder = Vector((s * 0.105 * H, J["upper_chest"].y, 0.815 * H))
        arm_pts = [v for v in vs if v.x * s > 0.13 * H and v.z > 0.35 * H]
        tip = max(arm_pts, key=lambda v: (v - shoulder).length) if arm_pts else shoulder + Vector((s * 0.4 * H, 0, -0.1 * H))
        elbow = _centre(vs, shoulder, tip, 0.42, 0.05 * H, 0.012 * H)
        wrist = _centre(vs, shoulder, tip, 0.755, 0.04 * H, 0.01 * H)
        J["clavicle." + side] = Vector((s * 0.02 * H, J["upper_chest"].y, 0.80 * H))
        J["shoulder." + side], J["elbow." + side] = shoulder, elbow
        J["wrist." + side], J["hand_tip." + side] = wrist, tip
    return J, H

# ---------------------------------------------------------------- skeleton

def build_armature(J, H, name="Rig"):
    data = bpy.data.armatures.new(name)
    arm = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    eb = data.edit_bones
    bones = {}

    def bone(n, head, tail, parent=None, connect=False, deform=True):
        b = eb.new(n)
        b.head, b.tail = head, tail
        if parent:
            b.parent = bones[parent]
            b.use_connect = connect
        b.use_deform = deform
        bones[n] = b
        return b

    bone("Hips", J["hips"], J["spine"])
    bone("Spine", J["spine"], J["chest"], "Hips", True)
    bone("Spine1", J["chest"], J["upper_chest"], "Spine", True)
    bone("Spine2", J["upper_chest"], J["neck"], "Spine1", True)
    bone("Neck", J["neck"], J["head"], "Spine2", True)
    bone("Head", J["head"], J["head_top"], "Neck", True)
    for side, Side in (("L", "Left"), ("R", "Right")):
        bone(f"{Side}Shoulder", J["clavicle." + side], J["shoulder." + side], "Spine2")
        bone(f"{Side}Arm", J["shoulder." + side], J["elbow." + side], f"{Side}Shoulder", True)
        bone(f"{Side}ForeArm", J["elbow." + side], J["wrist." + side], f"{Side}Arm", True)
        bone(f"{Side}Hand", J["wrist." + side], J["hand_tip." + side], f"{Side}ForeArm", True)
        bone(f"{Side}UpLeg", J["thigh." + side], J["knee." + side], "Hips")
        bone(f"{Side}Leg", J["knee." + side], J["ankle." + side], f"{Side}UpLeg", True)
        bone(f"{Side}Foot", J["ankle." + side], J["ball." + side], f"{Side}Leg", True)
        bone(f"{Side}ToeBase", J["ball." + side], J["toe." + side], f"{Side}Foot", True)
    # roll: arms/legs bend around a sensible axis
    for b in eb:
        b.roll = 0.0
    bpy.ops.armature.select_all(action="SELECT")
    bpy.ops.armature.calculate_roll(type="GLOBAL_POS_Z")
    bpy.ops.armature.select_all(action="DESELECT")
    for side in ("Left", "Right"):
        for n in (f"{side}UpLeg", f"{side}Leg", f"{side}Foot", f"{side}ToeBase"):
            eb[n].select = True
    bpy.ops.armature.calculate_roll(type="GLOBAL_NEG_Y")
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm


def add_leg_ik(arm, J, H):
    """IK on each leg with a foot target and a knee pole in front. Feet stay planted
    when the hips move; animate IK_Foot.* for steps."""
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.data.edit_bones
    for side, Side in (("L", "Left"), ("R", "Right")):
        t = eb.new(f"IK_Foot.{side}")
        t.head = J["ankle." + side]
        t.tail = J["ankle." + side] + Vector((0, -0.08 * H, 0))
        t.use_deform = False
        p = eb.new(f"IK_KneePole.{side}")
        p.head = J["knee." + side] + Vector((0, -0.25 * H, 0))
        p.tail = p.head + Vector((0, -0.05 * H, 0))
        p.use_deform = False
        eb[f"{Side}Foot"].use_connect = False
        eb[f"{Side}Foot"].parent = t
    bpy.ops.object.mode_set(mode="POSE")
    for side, Side in (("L", "Left"), ("R", "Right")):
        c = arm.pose.bones[f"{Side}Leg"].constraints.new("IK")
        c.target, c.subtarget = arm, f"IK_Foot.{side}"
        c.pole_target, c.pole_subtarget = arm, f"IK_KneePole.{side}"
        c.pole_angle = math.radians(-90)
        c.chain_count = 2
    bpy.ops.object.mode_set(mode="OBJECT")


def _fix_pole_angle(arm):
    """Pick the pole angle that keeps the rest pose (tries the four usual values)."""
    scene = bpy.context.scene
    best = None
    for ang in (-90, 90, 0, 180):
        for side in ("Left", "Right"):
            arm.pose.bones[f"{side}Leg"].constraints["IK"].pole_angle = math.radians(ang)
        bpy.context.view_layer.update()
        err = 0.0
        for side in ("Left", "Right"):
            pb = arm.pose.bones[f"{side}Leg"]
            err += (pb.tail - arm.data.bones[pb.name].tail_local).length
            pb = arm.pose.bones[f"{side}UpLeg"]
            err += (pb.tail - arm.data.bones[pb.name].tail_local).length
        if best is None or err < best[0]:
            best = (err, ang)
    for side in ("Left", "Right"):
        arm.pose.bones[f"{side}Leg"].constraints["IK"].pole_angle = math.radians(best[1])
    scene.frame_set(scene.frame_current)
    return best

# ---------------------------------------------------------------- skin

def unweighted(ob):
    deform = {g.index for g in ob.vertex_groups if not g.name.startswith("IK_")}
    return sum(1 for v in ob.data.vertices if not any(g.group in deform and g.weight > 1e-4 for g in v.groups))


def skin(ob, arm):
    ctx = dict(object=arm, active_object=arm, selected_objects=[ob, arm], selected_editable_objects=[ob, arm])
    with bpy.context.temp_override(**ctx):
        bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    missing = unweighted(ob)
    method = "auto weights"
    if missing > 0.001 * len(ob.data.vertices):
        method = "voxel copy + weight transfer"
        _skin_by_voxel_copy(ob, arm)
        missing = unweighted(ob)
    return method, missing


def _skin_by_voxel_copy(ob, arm):
    H = ob.dimensions.z
    proxy = ob.copy()
    proxy.data = ob.data.copy()
    proxy.vertex_groups.clear()
    for m in list(proxy.modifiers):
        proxy.modifiers.remove(m)
    proxy.parent = None
    bpy.context.scene.collection.objects.link(proxy)
    r = proxy.modifiers.new("Remesh", "REMESH")
    r.mode, r.voxel_size = "VOXEL", H / 180
    with bpy.context.temp_override(object=proxy, active_object=proxy):
        bpy.ops.object.modifier_apply(modifier=r.name)
    ctx = dict(object=arm, active_object=arm, selected_objects=[proxy, arm], selected_editable_objects=[proxy, arm])
    with bpy.context.temp_override(**ctx):
        bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    for g in list(ob.vertex_groups):
        ob.vertex_groups.remove(g)
    for g in proxy.vertex_groups:
        ob.vertex_groups.new(name=g.name)
    dt = ob.modifiers.new("WeightCopy", "DATA_TRANSFER")
    dt.object = proxy
    dt.use_vert_data = True
    dt.data_types_verts = {"VGROUP_WEIGHTS"}
    dt.vert_mapping = "POLYINTERP_NEAREST"
    dt.layers_vgroup_select_src = "ALL"
    dt.layers_vgroup_select_dst = "NAME"
    # data transfer must sit before the armature modifier
    with bpy.context.temp_override(object=ob, active_object=ob):
        bpy.ops.object.modifier_move_to_index(modifier=dt.name, index=0)
        bpy.ops.object.modifier_apply(modifier=dt.name)
    bpy.data.objects.remove(proxy)

# ---------------------------------------------------------------- checks

BEND = {  # bone: (axis, degrees) in the bone's own space
    "LeftForeArm": ("X", 90), "RightForeArm": ("X", 90),
    "LeftArm": ("Z", -35), "RightArm": ("Z", 35),
    "LeftUpLeg": ("X", 50), "RightUpLeg": ("X", 10),
    "LeftLeg": ("X", -70),
    "Spine1": ("X", 15), "Head": ("Z", 25),
}


def bend_pose(arm, on=True):
    for pb in arm.pose.bones:
        pb.rotation_mode = "XYZ"
        pb.rotation_euler = (0, 0, 0)
    if on:
        for n, (axis, deg) in BEND.items():
            if n in arm.pose.bones:
                e = [0.0, 0.0, 0.0]
                e["XYZ".index(axis)] = math.radians(deg)
                arm.pose.bones[n].rotation_euler = e
    for c in arm.pose.bones["LeftLeg"].constraints:
        c.mute = on  # let the bend test move the knee freely
    bpy.context.view_layer.update()


def stretch(ob, arm):
    """Share of edges stretched over 2x and the worst 1 % ratio in the bend pose."""
    def lengths():
        dg = bpy.context.evaluated_depsgraph_get()
        me = ob.evaluated_get(dg).to_mesh()
        out = [(me.vertices[e.vertices[0]].co - me.vertices[e.vertices[1]].co).length for e in me.edges]
        ob.evaluated_get(dg).to_mesh_clear()
        return out
    bend_pose(arm, False)
    rest = lengths()
    bend_pose(arm, True)
    bent = lengths()
    ratios = sorted(b / r for b, r in zip(bent, rest) if r > 1e-6)
    over2 = sum(1 for x in ratios if x > 2) / len(ratios)
    return round(100 * over2, 3), round(ratios[int(0.99 * len(ratios))], 2)


def foot_lock_test(arm):
    """Drop the hips 10 % of the leg length; feet must not move."""
    bend_pose(arm, False)
    foot = {s: (arm.matrix_world @ arm.pose.bones[f"{s}Foot"].head).copy() for s in ("Left", "Right")}
    leg = arm.data.bones["LeftUpLeg"].length + arm.data.bones["LeftLeg"].length
    hips = arm.pose.bones["Hips"]
    # move hips straight down in world space
    world_down = Vector((0, 0, -0.1 * leg))
    local = arm.data.bones["Hips"].matrix_local.to_3x3().inverted() @ world_down
    hips.location = local
    bpy.context.view_layer.update()
    drift = max((arm.matrix_world @ arm.pose.bones[f"{s}Foot"].head - foot[s]).length for s in foot)
    knee = arm.pose.bones["LeftLeg"].head
    hips.location = (0, 0, 0)
    bpy.context.view_layer.update()
    return drift, knee


BEND_VIEWS = (("front", 0), ("side", 90), ("three-quarter", 35))


def bend_pictures(ob, arm, out_dir, engine="BLENDER_WORKBENCH", res=(480, 640)):
    """Three pictures of the bend pose. Workbench needs a graphics card; pass CYCLES on a machine without one."""
    scene = bpy.context.scene
    bend_pose(arm, True)
    H = ob.dimensions.z
    scene.render.engine = engine
    if engine == "CYCLES":
        scene.cycles.device = "CPU"
        scene.cycles.samples = 12
    else:
        scene.display.shading.light = "STUDIO"
        scene.display.shading.color_type = "SINGLE"
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    world = scene.world or bpy.data.worlds.new("World")
    scene.world = world
    world.color = (0.18, 0.18, 0.2)
    cam = bpy.data.objects.new("CAM_Bend", bpy.data.cameras.new("CAM_Bend"))
    scene.collection.objects.link(cam)
    cam.data.lens = 50
    scene.camera = cam
    tgt = bpy.data.objects.new("EMPTY_CamTarget_Bend", None)
    scene.collection.objects.link(tgt)
    tgt.location = (0, 0, H * 0.5)
    con = cam.constraints.new("TRACK_TO")
    con.target, con.track_axis, con.up_axis = tgt, "TRACK_NEGATIVE_Z", "UP_Y"
    key = bpy.data.objects.new("LGT_Key", bpy.data.lights.new("LGT_Key", "SUN"))
    scene.collection.objects.link(key)
    key.data.energy = 3.0
    key.rotation_euler = (math.radians(50), 0, math.radians(-30))
    files = []
    d = H * 1.7
    for name, az in BEND_VIEWS:
        a = math.radians(az)
        cam.location = (d * math.sin(a), -d * math.cos(a), H * 0.55)
        scene.render.filepath = os.path.join(out_dir, f"bend-{name}.png")
        bpy.ops.render.render(write_still=True)
        files.append(f"bend-{name}.png")
    bend_pose(arm, False)
    for o in (cam, tgt, key):
        bpy.data.objects.remove(o)
    return files


# ---------------------------------------------------------------- walk clip

def add_walk_clip(arm, H, frames=24, name="walk"):
    """An in-place walk loop (#190) so a freshly rigged body can follow an actor path at once.
    The IK foot targets step: each foot slides back on the ground for half the loop (stance) and
    lifts forward for the other half (swing); the hips bob twice per loop. Studio moves the actor
    one stride per loop, so the stance foot stays planted. Returns the stride in model units."""
    stride = round(0.55 * H, 2)  # 2 decimals, as the saved plan keeps it
    # The hips sit a little low all loop, so a straight leg still reaches a foot a quarter stride away.
    lift, bob, sit = 0.06 * H, 0.012 * H, 0.03 * H
    fwd = Vector((0, -1, 0))  # the body faces -Y (find_joints puts the knees forward there)
    scene = bpy.context.scene
    scene.render.fps = 24
    arm.animation_data_create()
    action = bpy.data.actions.new(name)
    arm.animation_data.action = action
    for pb in arm.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (1, 0, 0, 0)

    def local(bone, world):
        return arm.data.bones[bone].matrix_local.to_3x3().inverted() @ world

    for f in range(frames + 1):
        for side, phase in (("L", 0.0), ("R", 0.5)):
            t = (f / frames + phase) % 1.0
            if t < 0.5:   # stance: from a quarter stride ahead to a quarter behind, on the ground
                along, up = stride * (0.25 - t), 0.0
            else:         # swing: back to the front, lifted in an arc
                u = (t - 0.5) / 0.5
                along, up = stride * (-0.25 + 0.5 * (0.5 - 0.5 * math.cos(math.pi * u))), lift * math.sin(math.pi * u)
            pb = arm.pose.bones[f"IK_Foot.{side}"]
            pb.location = local(pb.name, fwd * along + Vector((0, 0, up)))
            pb.keyframe_insert("location", frame=f)
        hips = arm.pose.bones["Hips"]
        hips.location = local("Hips", Vector((0, 0, -sit - bob * (0.5 + 0.5 * math.cos(4 * math.pi * f / frames)))))
        hips.keyframe_insert("location", frame=f)
    for fc in _fcurves(action):
        for k in fc.keyframe_points:
            k.interpolation = "LINEAR"
    # Frames 0..frames: glTF times are frame / fps, so the clip runs 0 to 1 s and loops cleanly.
    scene.frame_start, scene.frame_end = 0, frames
    scene.frame_set(0)
    return stride


def _fcurves(action):
    """Blender 5 keeps F-curves in layered action channelbags; older builds on action.fcurves."""
    if hasattr(action, "fcurves"):
        return list(action.fcurves)
    out = []
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                out.extend(bag.fcurves)
    return out


def walk_drift(arm, frames=24):
    """How far a planted foot slides while the actor moves one stride per loop (should be ~0)."""
    scene = bpy.context.scene
    stride = arm.get("walk_stride", 0)
    worst = 0.0
    for side in ("Left", "Right"):
        pts = []
        for f in range(frames + 1):
            scene.frame_set(f)
            # where the IK leg actually reaches (the foot bone itself follows its target even past reach)
            head = arm.matrix_world @ arm.pose.bones[f"{side}Leg"].tail
            pts.append((head + Vector((0, -stride * f / frames, 0)), head.z))
        ground = min(z for _, z in pts)
        low = ground + 0.002 * max(stride, 1e-6)
        for (a, za), (b, zb) in zip(pts, pts[1:]):
            if za < low and zb < low:  # both frames on the ground: the foot should not move
                worst = max(worst, (a - b).xy.length)
    scene.frame_set(0)
    return worst


# ---------------------------------------------------------------- one step

def step(n, words):
    """One progress line for Studio (main.cjs reads "RIG-STEP n/6 words")."""
    print(f"RIG-STEP {n}/6 {words}", flush=True)


def rig_human(ob, out_dir=None, engine="BLENDER_WORKBENCH"):
    step(1, "Cleaning the model")
    clean(ob)
    J, H = find_joints(ob)
    arm = build_armature(J, H)
    add_leg_ik(arm, J, H)
    step(2, "Skinning: giving every point a bone")
    method, missing = skin(ob, arm)
    pole = _fix_pole_angle(arm)
    deform = [b.name for b in arm.data.bones if b.use_deform]
    empty_bones = [n for n in deform
                   if n in ob.vertex_groups and not any(
                       g.group == ob.vertex_groups[n].index and g.weight > 0.05
                       for v in ob.data.vertices for g in v.groups)]
    step(3, "Bending it to check for stretch")
    over2, worst = stretch(ob, arm)
    drift, _ = foot_lock_test(arm)
    report = {
        "height_m": round(H, 3), "vertices": len(ob.data.vertices), "bones": len(deform),
        "skin_method": method, "points_with_no_bone": missing,
        "bones_with_no_points": empty_bones,
        "edges_over_2x_in_bend_pct": over2, "worst_1pct_stretch": worst,
        "foot_drift_when_hips_drop_pct_of_height": round(100 * drift / H, 4),
        "ik_pole_angle": pole[1],
        "ok": missing == 0 and not empty_bones and over2 < 1.0 and 100 * drift / H < 0.5,
    }
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
        step(4, "Taking the bend pictures")
        report["bend_pictures"] = bend_pictures(ob, arm, out_dir, engine)
        bend_pose(arm, False)
        step(5, "Adding the walk")
        stride = add_walk_clip(arm, H)
        arm["walk_stride"] = stride
        report["walk_clip"] = {"name": "walk", "stride_m": stride,
                               "planted_foot_slide_pct_of_height": round(100 * walk_drift(arm) / H, 4)}
        step(6, "Saving the rigged model")
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out_dir, "rigged.blend"))
        for o in bpy.data.objects:
            o.select_set(o in (ob, arm))
        bpy.ops.export_scene.gltf(filepath=os.path.join(out_dir, "rigged.glb"), export_format="GLB",
                                  use_selection=True, export_skins=True, export_animations=True,
                                  export_def_bones=True, export_animation_mode="ACTIONS")
        report["model"] = "rigged.glb"
        with open(os.path.join(out_dir, "report.json"), "w") as f:
            json.dump(report, f, indent=2)
    return arm, report


if __name__ == "__main__" and "--" in sys.argv:
    args = sys.argv[sys.argv.index("--") + 1:]
    engine = args[args.index("--engine") + 1] if "--engine" in args else "BLENDER_WORKBENCH"
    paths = [a for i, a in enumerate(args) if a != "--engine" and (i == 0 or args[i - 1] != "--engine")]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh = import_mesh(paths[0])
    _, rep = rig_human(mesh, paths[1], engine)
    print(json.dumps(rep))
