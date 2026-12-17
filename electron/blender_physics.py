"""blender_physics.py - physics and cloth for 3D Studio shots (issue #191). Used by blender_scene.py.

A prop's plan can say:
  physics: {mode: 'falls', shot, at, push, toward}  - solid pieces held still until the shot's second `at`,
                                                      then free, with an optional short push
  physics: {mode: 'hinged', hingeEdge, shot, at, push, toward}
                                                    - solid prop anchored at one edge ('near'|'far'|'left'|'right');
                                                      free end tears loose and swings down at the shot's second `at`
  physics: {mode: 'static'}                          - a floor or wall that others hit and do not move
  cloth:   {preset, pin, wind}                        - cape, scarf, flag, dress or coat, pinned at its top edge
                                                      or where it touches a character, with optional wind

Everything is baked before any frame is rendered, so two builds of the same plan match frame for frame.
Cloth starts its sim two seconds before frame 1, so it has settled when the first shot starts.
Method and gotchas from the knowledge base 3d-sets/skills/blender-film-shot/shot_kit.py (tested 16 Nov 2026):
an object unlinked from the RigidBodyWorld collection silently drops out of the sim; a released stack stands
still unless something pushes it (a FORCE field's positive strength pushes away); cache ranges default to 1-250.
"""
import math

import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

PUSH_STRENGTH = {"gentle": 150.0, "strong": 400.0}
WIND_STRENGTH = {"light": 4.0, "strong": 12.0}
# Studio stage: +x right, +z toward the front (where the default cameras stand); Blender: stage z -> -y.
TOWARD = {"front": Vector((0, -1, 0)), "back": Vector((0, 1, 0)), "left": Vector((-1, 0, 0)), "right": Vector((1, 0, 0))}
# Blender HINGE rotates around constraint local Z. Orient local Z along the hinged edge so downward swing is negative Z angle:
# near (+Z editor / -Y Blender) and far (-Z editor / +Y Blender) hinge along X; left (-X) and right (+X) hinge along Y.
HINGE_ROTATION = {
    "far": (0.0, math.pi / 2, 0.0),
    "near": (0.0, -math.pi / 2, 0.0),
    "left": (-math.pi / 2, 0.0, 0.0),
    "right": (math.pi / 2, 0.0, 0.0),
}
CLOTH = {  # quality steps, bending stiffness, mass kg, air damping
    "cape": (8, 0.15, 0.2, 2.0),
    "scarf": (8, 0.1, 0.15, 2.0),
    "flag": (6, 0.05, 0.1, 1.0),
    "dress": (10, 0.3, 0.3, 1.0),
    "coat": (6, 2.0, 0.5, 1.0),
}
PREROLL_SECONDS = 2.0
# Wind blows from the front-left into the stage, so it catches a sheet that faces the camera or the side.
WIND_DIRECTION = Vector((0.5, 1.0, 0.0)).normalized()
WIND_ROTATION = WIND_DIRECTION.to_track_quat("Z", "Y").to_euler()  # a wind field blows along its local Z


def shot_start_frames(shots, fps):
    """Same as shotStartFrames in src/prop-physics.mjs and the shot loop in blender_scene.py."""
    starts, frame = [], 1
    for shot in shots:
        starts.append(frame)
        frame += max(1, math.floor(shot["duration"] * fps + 0.5))
    return starts


def trigger_frame(physics, shots, fps):
    starts = shot_start_frames(shots, fps)
    index = next((i for i, shot in enumerate(shots) if shot.get("id") and shot.get("id") == physics.get("shot")), 0)
    return starts[index] + int(round(physics.get("at", 0) * fps))


def _meshes(root):
    return [o for o in [root, *root.children_recursive] if o.type == "MESH"]


def _free(ob):
    """Unparent keeping the world transform, own the mesh data, and bake rotation and scale into it."""
    world = ob.matrix_world.copy()
    ob.parent = None
    ob.matrix_world = world
    if ob.data.users > 1:
        ob.data = ob.data.copy()
    for mod in [m for m in ob.modifiers if m.type == "ARMATURE"]:
        ob.modifiers.remove(mod)  # a skinned GLB piece keeps its rest shape once it is free
    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob], selected_editable_objects=[ob]):
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)


def _rigid(ob, kind, shape):
    if ob.rigid_body is None:
        with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob]):
            bpy.ops.rigidbody.object_add()
    ob.rigid_body.type = kind
    ob.rigid_body.collision_shape = shape
    return ob.rigid_body


def _collider(ob):
    if not any(m.type == "COLLISION" for m in ob.modifiers):
        ob.modifiers.new("Collision", "COLLISION")


def _bounds(objects):
    pts = [o.matrix_world @ Vector(c) for o in objects for c in o.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi


def _center_origin(ob):
    """Move an unparented mesh object's origin to its geometry bounds center while keeping world vertices fixed."""
    mesh = ob.data
    if not mesh.vertices:
        return
    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    zs = [v.co.z for v in mesh.vertices]
    mid = Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, (min(zs) + max(zs)) / 2))
    if mid.length < 1e-7:
        return
    mesh.transform(Matrix.Translation(-mid))
    mesh.update()
    ob.location = ob.matrix_world @ mid


def _hinge_anchor_pos(edge, lo, hi):
    """World-space (hinge_edge_center, opposite_free_edge_center) for a Blender bounding box."""
    centre = (lo + hi) / 2
    if edge == "near":
        return Vector((centre.x, lo.y, centre.z)), Vector((centre.x, hi.y, centre.z))
    if edge == "left":
        return Vector((lo.x, centre.y, centre.z)), Vector((hi.x, centre.y, centre.z))
    if edge == "right":
        return Vector((hi.x, centre.y, centre.z)), Vector((lo.x, centre.y, centre.z))
    # Default 'far' (-Z editor / +Y Blender)
    return Vector((centre.x, hi.y, centre.z)), Vector((centre.x, lo.y, centre.z))


def _field(name, kind, location, strength, rotation=(0.0, 0.0, 0.0), only=None):
    """A force field. `only` names the collection it goes in: rigid bodies feel only "Studio pushes" and cloth
    only "Studio wind", so a wind's random noise never changes how the pieces fall."""
    bpy.ops.object.effector_add(type=kind, location=location, rotation=rotation)
    ob = bpy.context.object
    ob.name = name
    ob.field.strength = strength
    ob.field.seed = 1  # fixed noise, so every build blows the same
    if only:
        _group(only).objects.link(ob)
    return ob


def _group(name):
    group = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if group.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(group)
    return group


def _cloth_sheet(prop, root):
    """The mesh that becomes cloth: a GLB's meshes joined, or for a box or wall a hanging sheet of its size."""
    meshes = _meshes(root)
    if not meshes:
        return None
    if prop["kind"] == "glb":
        for ob in meshes:
            _free(ob)
        if len(meshes) > 1:
            with bpy.context.temp_override(object=meshes[0], active_object=meshes[0], selected_objects=meshes,
                                           selected_editable_objects=meshes):
                bpy.ops.object.join()
        sheet = meshes[0]
        with bpy.context.temp_override(object=sheet, active_object=sheet, selected_objects=[sheet], selected_editable_objects=[sheet]):
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        if len(sheet.data.vertices) < 400:  # too few points to fold: cut the edges
            import bmesh
            bm = bmesh.new()
            bm.from_mesh(sheet.data)
            bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=3, use_grid_fill=True)
            bm.to_mesh(sheet.data)
            bm.free()
        return sheet
    # A box or wall becomes a sheet across its own width and height, turned and tilted the same way.
    block = max(meshes, key=lambda ob: len(ob.data.vertices))
    world = block.matrix_world.copy()
    for ob in meshes:
        bpy.data.objects.remove(ob, do_unlink=True)
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=24, y_subdivisions=24, size=1, rotation=(math.radians(90), 0, 0))
    sheet = bpy.context.object
    with bpy.context.temp_override(object=sheet, active_object=sheet, selected_objects=[sheet], selected_editable_objects=[sheet]):
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    sheet.matrix_world = world
    with bpy.context.temp_override(object=sheet, active_object=sheet, selected_objects=[sheet], selected_editable_objects=[sheet]):
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return sheet


def _character_meshes(root):
    return [o for o in root.children_recursive if o.type == "MESH"]


def _pin(sheet, pin, characters):
    """Pin group: the top edge, or the points in the upper quarter touching the nearest character (then the sheet
    moves with them)."""
    group = sheet.vertex_groups.new(name="Pinned")
    verts = sheet.data.vertices
    top = max(v.co.z for v in verts)
    height = top - min(v.co.z for v in verts)
    chosen, holder = [], None
    if pin == "character" and characters:
        centre = sum((v.co for v in verts), Vector()) / len(verts)
        holder = min(characters, key=lambda root: (root.matrix_world.translation.xy - centre.xy).length)
        depsgraph = bpy.context.evaluated_depsgraph_get()
        trees = []
        for ob in _character_meshes(holder):
            evaluated = ob.evaluated_get(depsgraph)
            mesh = evaluated.to_mesh()
            trees.append(BVHTree.FromPolygons([ob.matrix_world @ v.co for v in mesh.vertices], [p.vertices[:] for p in mesh.polygons]))
            evaluated.to_mesh_clear()
        for reach in (0.04, 0.1):
            # Only the upper quarter: a cape lying on the back hangs from the shoulders, not from the whole back.
            chosen = [v.index for v in verts if v.co.z >= top - 0.25 * height
                      and any(t.find_nearest(v.co, reach)[0] is not None for t in trees)]
            if len(chosen) >= 2:
                break
    if len(chosen) < 2:
        chosen = [v.index for v in verts if v.co.z >= top - max(0.03 * height, 1e-4)]
    group.add(chosen, 1.0, "REPLACE")
    if holder is not None:
        world = sheet.matrix_world.copy()
        sheet.parent = holder
        sheet.matrix_world = world
    return group, chosen, holder


_rigid_drivers = []


def setup(plan, prop_roots, character_roots, floor, end_frame):
    """Add rigid bodies, cloth and fields for the plan's props. Returns a summary for renders.json."""
    _rigid_drivers.clear()
    scene = bpy.context.scene
    fps = scene.render.fps
    shots = plan["shots"]
    summary = []
    falls = [(p, r) for p, r in prop_roots if p.get("physics", {}).get("mode") == "falls"]
    hinged = [(p, r) for p, r in prop_roots if p.get("physics", {}).get("mode") == "hinged"]
    static = [(p, r) for p, r in prop_roots if p.get("physics", {}).get("mode") == "static"]
    cloths = [(p, r) for p, r in prop_roots if p.get("cloth")]
    if not (falls or hinged or cloths):
        return summary
    if falls or hinged:
        if scene.rigidbody_world is None:
            bpy.ops.rigidbody.world_add()
        world = scene.rigidbody_world
        world.point_cache.frame_start = 1
        world.point_cache.frame_end = end_frame
        world.effector_weights.collection = _group("Studio pushes")
        if hinged:
            world.substeps_per_frame = max(world.substeps_per_frame, 20)
            world.solver_iterations = max(world.solver_iterations, 20)
        floor_body = _rigid(floor, "PASSIVE", "BOX")
        if hinged:
            # Floor collides with both layer 1 (falls/static) and layer 2 (hinged props).
            floor_body.collision_collections = [True, True] + [False] * 18
        for prop, root in static:
            for ob in _meshes(root):
                _free(ob)
                _rigid(ob, "PASSIVE", "MESH")
        for prop, root in falls:
            physics = prop["physics"]
            at = max(1, trigger_frame(physics, shots, fps))
            pieces = _meshes(root)
            for ob in pieces:
                _free(ob)
                body = _rigid(ob, "ACTIVE", "CONVEX_HULL")
                body.collision_margin = 0.001
                body.kinematic = (at > 1)
            item = {"prop": prop["name"], "physics": "falls", "pieces": [ob.name for ob in pieces], "startFrame": at}
            kick, strength = None, 0.0
            if physics.get("push", "none") != "none" and pieces:
                lo, hi = _bounds(pieces)
                centre, size = (lo + hi) / 2, max((hi - lo).length, 0.5)
                toward = TOWARD[physics.get("toward", "front")]
                # The kick sits on the far side and pushes away from itself, so the pieces fall `toward`.
                kick = _field(prop["name"] + " - push", "FORCE", centre - toward * (size * 0.6) + Vector((0, 0, (hi.z - lo.z) * 0.2)), 0.0, only="Studio pushes")
                kick.field.flow = 0.0
                kick.field.use_max_distance = True
                kick.field.distance_max = size * 1.5
                strength = PUSH_STRENGTH[physics["push"]]
                item["push"] = physics["push"]
            if pieces:
                _rigid_drivers.append((pieces, at, kick, strength))
            summary.append(item)
        for prop, root in hinged:
            physics = prop["physics"]
            edge = physics.get("hingeEdge", "far")
            if edge not in HINGE_ROTATION:
                edge = "far"
            at = max(1, trigger_frame(physics, shots, fps))
            pieces = _meshes(root)
            if not pieces:
                continue
            for ob in pieces:
                _free(ob)
            if len(pieces) > 1:
                with bpy.context.temp_override(object=pieces[0], active_object=pieces[0],
                                               selected_objects=pieces, selected_editable_objects=pieces):
                    bpy.ops.object.join()
            body_obj = pieces[0]
            _center_origin(body_obj)
            bpy.context.view_layer.update()
            lo, hi = _bounds([body_obj])
            anchor_pos, free_pos = _hinge_anchor_pos(edge, lo, hi)
            body = _rigid(body_obj, "ACTIVE", "CONVEX_HULL")
            body.collision_margin = 0.001
            body.angular_damping = 0.35
            body.kinematic = (at > 1)
            # Layer 2 collides with floor (layers 1+2) while avoiding geometric wedging against flush static walls.
            body.collision_collections = [False, True] + [False] * 18
            # Fixed passive anchor hidden from render on an isolated collision layer so it never blocks other props.
            bpy.ops.mesh.primitive_cube_add(size=0.05, location=anchor_pos)
            anchor = bpy.context.object
            anchor.name = prop["name"] + " - hinge anchor"
            anchor_body = _rigid(anchor, "PASSIVE", "BOX")
            anchor_body.collision_collections = [False] * 19 + [True]
            anchor.hide_render = True
            bpy.ops.object.empty_add(type="PLAIN_AXES", location=anchor_pos, rotation=HINGE_ROTATION[edge])
            hinge = bpy.context.object
            hinge.name = prop["name"] + " - hinge"
            with bpy.context.temp_override(object=hinge, active_object=hinge, selected_objects=[hinge]):
                bpy.ops.rigidbody.constraint_add(type="HINGE")
            constraint = hinge.rigid_body_constraint
            constraint.object1 = anchor
            constraint.object2 = body_obj
            constraint.disable_collisions = True
            constraint.use_limit_ang_z = True
            constraint.limit_ang_z_lower = math.radians(-86.0)
            constraint.limit_ang_z_upper = math.radians(15.0)
            hinge.hide_render = True
            item = {
                "prop": prop["name"],
                "physics": "hinged",
                "hingeEdge": edge,
                "pieces": [body_obj.name],
                "startFrame": at,
            }
            kick, strength = None, 0.0
            if physics.get("push", "none") != "none":
                size = max((hi - lo).length, 0.5)
                toward = TOWARD.get(physics.get("toward", "front"), TOWARD["front"])
                kick_pos = free_pos + Vector((0, 0, max((hi.z - lo.z) * 0.5, 0.5))) - toward * (size * 0.25)
                kick = _field(prop["name"] + " - push", "FORCE", kick_pos, 0.0, only="Studio pushes")
                kick.field.flow = 0.0
                kick.field.use_max_distance = True
                kick.field.distance_max = size * 1.5
                strength = PUSH_STRENGTH[physics["push"]]
                item["push"] = physics["push"]
            _rigid_drivers.append(([body_obj], at, kick, strength))
            summary.append(item)
    if cloths:
        _collider(floor)
        for prop, root in static:
            for ob in _meshes(root):
                _collider(ob)
        for root in character_roots:
            for ob in _character_meshes(root):
                if ob.type == "MESH":
                    _collider(ob)
        preroll = int(round(PREROLL_SECONDS * fps))
        for prop, root in cloths:
            settings = prop["cloth"]
            sheet = _cloth_sheet(prop, root)
            if sheet is None:
                summary.append({"prop": prop["name"], "cloth": settings["preset"], "skipped": "no mesh"})
                continue
            sheet.name = prop["name"] + " - cloth"
            group, pinned, holder = _pin(sheet, settings.get("pin", "top"), character_roots)
            mod = sheet.modifiers.new("Cloth", "CLOTH")
            quality, bend, mass, air = CLOTH[settings["preset"]]
            mod.settings.quality = quality
            mod.settings.bending_stiffness = bend
            mod.settings.mass = mass
            mod.settings.air_damping = air
            mod.settings.vertex_group_mass = group.name
            mod.collision_settings.use_self_collision = False
            mod.settings.effector_weights.collection = _group("Studio wind")
            # Settle before the first shot: the sim starts two seconds before frame 1.
            mod.point_cache.frame_start = 1 - preroll
            mod.point_cache.frame_end = end_frame
            item = {"prop": prop["name"], "cloth": settings["preset"], "pinnedPoints": len(pinned),
                    "pinnedTo": holder.name if holder else "top edge", "settleFrames": preroll}
            if settings.get("wind", "off") != "off":
                lo, hi = _bounds([sheet])
                centre = (lo + hi) / 2
                wind = _field(prop["name"] + " - wind", "WIND", centre - WIND_DIRECTION * 3,
                              WIND_STRENGTH[settings["wind"]], rotation=WIND_ROTATION, only="Studio wind")
                wind.field.noise = 0.6
                item["wind"] = settings["wind"]
            summary.append(item)
    return summary


def bake(first_frame):
    """Bake every rigid body and cloth cache (cloth from its pre-roll) so every render plays the same sim."""
    scene = bpy.context.scene
    start, end = scene.frame_start, scene.frame_end
    cloth_caches = [m.point_cache for o in scene.objects for m in o.modifiers if m.type == "CLOTH"]
    caches = list(cloth_caches)
    if scene.rigidbody_world:
        caches.append(scene.rigidbody_world.point_cache)
    if not caches:
        return
    if not _rigid_drivers or scene.rigidbody_world is None:
        scene.frame_start = min([first_frame, *[c.frame_start for c in caches]])
        scene.frame_end = max(c.frame_end for c in caches)
        scene.frame_set(scene.frame_start)
        with bpy.context.temp_override(scene=scene):
            bpy.ops.ptcache.bake_all(bake=True)
        scene.frame_start, scene.frame_end = start, end
        return

    # Deterministic sequential step for active rigid-body props (falls + hinged): avoids Blender 5.3 multi-threaded
    # depsgraph races between kinematic/force F-curves and RIGIDBODY_TRANSFORM_COPY on the trigger frame, and bakes
    # motion to smooth quaternion keyframes so frame jumps, repeated builds, and photoreal subframes stay exact.
    rb_cache = scene.rigidbody_world.point_cache
    rb_start, rb_end = rb_cache.frame_start, rb_cache.frame_end
    scene.frame_start, scene.frame_end = rb_start, rb_end
    driven_objects = [ob for pieces, _at, _kick, _strength in _rigid_drivers for ob in pieces]
    recorded = [[] for _ in driven_objects]
    prev_quats = [None] * len(driven_objects)
    for f in range(rb_start, rb_end + 1):
        for pieces, at, kick, strength in _rigid_drivers:
            is_kinematic = (f < at)
            for ob in pieces:
                ob.rigid_body.kinematic = is_kinematic
            if kick is not None:
                kick.field.strength = strength if at <= f <= at + 6 else 0.0
        scene.frame_set(f)
        for i, ob in enumerate(driven_objects):
            loc = ob.matrix_world.translation.copy()
            quat = ob.matrix_world.to_quaternion()
            if prev_quats[i] is not None and prev_quats[i].dot(quat) < 0.0:
                quat = -quat
            prev_quats[i] = quat.copy()
            recorded[i].append((f, loc, quat))
    with bpy.context.temp_override(scene=scene, point_cache=rb_cache):
        bpy.ops.ptcache.bake_from_cache()
    for _pieces, _at, kick, _strength in _rigid_drivers:
        if kick is not None:
            kick.field.strength = 0.0
    for i, ob in enumerate(driven_objects):
        ob.rigid_body.kinematic = True
        ob.rotation_mode = "QUATERNION"
        for f, loc, quat in recorded[i]:
            ob.location = loc
            ob.rotation_quaternion = quat
            ob.keyframe_insert("location", frame=f)
            ob.keyframe_insert("rotation_quaternion", frame=f)
    for cache in cloth_caches:
        scene.frame_start, scene.frame_end = cache.frame_start, cache.frame_end
        scene.frame_set(cache.frame_start)
        with bpy.context.temp_override(scene=scene, point_cache=cache):
            bpy.ops.ptcache.bake(bake=True)
    scene.frame_start, scene.frame_end = start, end
