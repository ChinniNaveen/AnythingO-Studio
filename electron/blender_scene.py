"""Create a simple, editable previs scene from a validated JSON plan."""
import bmesh
import bpy
import json
import math
import os
import sys
from zipfile import ZipFile
from mathutils import Quaternion, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import blender_physics  # noqa: E402  (#191: physics and cloth on props)

args = sys.argv[sys.argv.index('--') + 1:]
plan_path, output_dir = args[:2]
render_motion = '--motion' in args[2:]
with open(plan_path, encoding='utf-8') as source:
    plan = json.load(source)

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
scene = bpy.context.scene
scene.render.engine = 'BLENDER_WORKBENCH'
scene.display.shading.light = 'STUDIO'
scene.display.shading.color_type = 'MATERIAL'
scene.render.resolution_x = 640
scene.render.resolution_y = 360
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.fps = plan.get('fps', 12)


def setup_moonlight(target_scene):
    """Dramatic night lighting rig for plan.lighting == 'moonlight': cool moon high-right, dark blue world, warm low accent."""
    engine_ok = False
    for engine in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try:
            target_scene.render.engine = engine
            if hasattr(target_scene, 'eevee') and hasattr(target_scene.eevee, 'taa_render_samples'):
                target_scene.eevee.taa_render_samples = 16
            engine_ok = True
            break
        except (TypeError, AttributeError):
            continue
    if not engine_ok:
        target_scene.render.engine = 'BLENDER_WORKBENCH'
        target_scene.display.shading.light = 'STUDIO'
        target_scene.display.shading.color_type = 'MATERIAL'
        return False

    world = bpy.data.worlds.new('Moonlight World')
    target_scene.world = world
    tree = getattr(world, 'node_tree', None)
    if tree is None:
        try:
            world.use_nodes = True
            tree = world.node_tree
        except Exception:
            tree = None
    if tree:
        bg = next((n for n in tree.nodes if n.type == 'BACKGROUND'), None)
        if bg:
            bg.inputs['Color'].default_value = (0.015, 0.03, 0.075, 1.0)
            bg.inputs['Strength'].default_value = 0.4
    else:
        world.color = (0.015, 0.03, 0.075)

    # Directional moon lamp high on the RIGHT (+X, +Z, slight -Y) casting crisp moonlight vs shadow contrast.
    moon_data = bpy.data.lights.new('Moonlight Key', type='SUN')
    moon_data.color = (0.65, 0.80, 1.0)
    moon_data.energy = 3.8
    moon_data.angle = math.radians(1.5)
    if hasattr(moon_data, 'use_shadow'):
        moon_data.use_shadow = True
    moon = bpy.data.objects.new('Moonlight Key', moon_data)
    target_scene.collection.objects.link(moon)
    moon.location = (25.0, -8.0, 38.0)
    moon.rotation_euler = Vector((-1.0, 0.32, -1.25)).normalized().to_track_quat('-Z', 'Y').to_euler()

    # Subtle cool sky rim so silhouettes in deep shadow remain legible without flattening shadow contrast.
    rim_data = bpy.data.lights.new('Night Sky Rim', type='SUN')
    rim_data.color = (0.28, 0.42, 0.72)
    rim_data.energy = 0.35
    if hasattr(rim_data, 'use_shadow'):
        rim_data.use_shadow = False
    rim = bpy.data.objects.new('Night Sky Rim', rim_data)
    target_scene.collection.objects.link(rim)
    rim.rotation_euler = Vector((0.8, -0.5, -0.7)).normalized().to_track_quat('-Z', 'Y').to_euler()

    # Warm low orange accent light (fire-lit street / burning wreckage glow from below).
    fire_data = bpy.data.lights.new('Street Fire Accent', type='POINT')
    fire_data.color = (1.0, 0.42, 0.12)
    fire_data.energy = 12000.0
    fire_data.shadow_soft_size = 3.5
    if hasattr(fire_data, 'use_shadow'):
        fire_data.use_shadow = True
    fire = bpy.data.objects.new('Street Fire Accent', fire_data)
    target_scene.collection.objects.link(fire)
    fire.location = (-3.0, -2.0, 2.5)
    return True


def _enable_eevee(target_scene):
    for engine in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try:
            target_scene.render.engine = engine
            if hasattr(target_scene, 'eevee') and hasattr(target_scene.eevee, 'taa_render_samples'):
                target_scene.eevee.taa_render_samples = 16
            return True
        except (TypeError, AttributeError):
            continue
    target_scene.render.engine = 'BLENDER_WORKBENCH'
    target_scene.display.shading.light = 'STUDIO'
    target_scene.display.shading.color_type = 'MATERIAL'
    return False


def _set_world(target_scene, name, color, strength=0.5):
    world = bpy.data.worlds.new(name)
    target_scene.world = world
    tree = getattr(world, 'node_tree', None)
    if tree is None:
        try:
            world.use_nodes = True
            tree = world.node_tree
        except Exception:
            tree = None
    if tree:
        bg = next((n for n in tree.nodes if n.type == 'BACKGROUND'), None)
        if bg:
            bg.inputs['Color'].default_value = (*color, 1.0)
            bg.inputs['Strength'].default_value = strength
    else:
        world.color = color
    return world


def _add_sun(target_scene, name, color, energy, direction, angle_deg=2.0, shadow=True, location=(0.0, 0.0, 20.0)):
    data = bpy.data.lights.new(name, type='SUN')
    data.color = color
    data.energy = energy
    data.angle = math.radians(angle_deg)
    if hasattr(data, 'use_shadow'):
        data.use_shadow = shadow
    obj = bpy.data.objects.new(name, data)
    target_scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = Vector(direction).normalized().to_track_quat('-Z', 'Y').to_euler()
    return obj


def setup_lighting(target_scene, preset):
    """Configures EEVEE lighting rigs for 'moonlight', 'golden', 'studio-rim', and 'noir'."""
    if preset == 'moonlight':
        return setup_moonlight(target_scene)
    if preset not in ('golden', 'studio-rim', 'noir'):
        return False
    if not _enable_eevee(target_scene):
        return False

    if preset == 'golden':
        _set_world(target_scene, 'Golden Hour World', (0.14, 0.09, 0.16), strength=0.65)
        _add_sun(target_scene, 'Golden Sun Key', (1.0, 0.68, 0.34), 4.2, (-1.0, -0.35, -0.42), angle_deg=3.2, shadow=True, location=(22.0, 10.0, 9.0))
        _add_sun(target_scene, 'Golden Sky Fill', (0.56, 0.56, 0.80), 0.75, (0.8, -0.4, -0.8), angle_deg=8.0, shadow=False)
        _add_sun(target_scene, 'Golden Warm Rim', (1.0, 0.82, 0.58), 1.1, (0.5, 0.9, -0.45), angle_deg=4.0, shadow=False)
        return True

    if preset == 'studio-rim':
        _set_world(target_scene, 'Studio Rim World', (0.03, 0.04, 0.06), strength=0.45)
        _add_sun(target_scene, 'Studio Key', (0.96, 0.97, 1.0), 2.6, (-0.55, -0.85, -0.95), angle_deg=4.0, shadow=True, location=(10.0, 16.0, 16.0))
        _add_sun(target_scene, 'Studio Fill', (0.44, 0.54, 0.72), 0.55, (0.8, -0.5, -0.6), angle_deg=9.0, shadow=False)
        _add_sun(target_scene, 'Studio Gold Rim', (1.0, 0.82, 0.48), 2.8, (0.4, 1.0, -0.65), angle_deg=2.2, shadow=False)
        return True

    # 'noir': dramatic high-contrast key and deep shadows
    _set_world(target_scene, 'Noir World', (0.012, 0.014, 0.02), strength=0.22)
    _add_sun(target_scene, 'Noir Hard Key', (0.95, 0.97, 1.0), 4.8, (-1.0, -0.28, -1.1), angle_deg=0.8, shadow=True, location=(18.0, 6.0, 22.0))
    _add_sun(target_scene, 'Noir Rim', (0.76, 0.84, 0.96), 1.45, (0.65, 0.8, -0.75), angle_deg=1.4, shadow=False)
    return True


def render_safe(target_scene, **kwargs):
    """Render with the active engine, falling back cleanly to Workbench if EEVEE cannot render headlessly."""
    try:
        bpy.ops.render.render(**kwargs)
    except RuntimeError:
        if target_scene.render.engine != 'BLENDER_WORKBENCH':
            target_scene.render.engine = 'BLENDER_WORKBENCH'
            target_scene.display.shading.light = 'STUDIO'
            target_scene.display.shading.color_type = 'MATERIAL'
            bpy.ops.render.render(**kwargs)
        else:
            raise


if plan.get('lighting') in ('moonlight', 'golden', 'studio-rim', 'noir'):
    setup_lighting(scene, plan.get('lighting'))

RENDER_STYLE_PARITY = {
    'claymation': {'roughness': 0.94, 'metalness': 0.0, 'tint': (0.96, 0.92, 0.89), 'tint_strength': 0.14},
    'puffy': {'roughness': 0.36, 'metalness': 0.04, 'clearcoat': 0.35},
    'diorama': {'roughness': 0.78, 'metalness': 0.05},
    'cel': {'roughness': 0.88, 'metalness': 0.0},
    'glass': {'roughness': 0.22, 'metalness': 0.08, 'clearcoat': 0.7, 'alpha': 0.86},
    'ps1': {'roughness': 0.9, 'metalness': 0.0},
    'noir-sculpt': {'roughness': 0.86, 'metalness': 0.12, 'monochrome': True},
}
active_style = RENDER_STYLE_PARITY.get(plan.get('renderStyle') or '', {})
active_weather = plan.get('weather') if isinstance(plan.get('weather'), dict) else {}
weather_wetness = (
    max(0.0, min(1.0, float(active_weather.get('wetness', 0.0))))
    if plan.get('setting') != 'interior'
    else 0.0
)


def style_color(color):
    r, g, b = color[:3]
    if active_style.get('monochrome'):
        luma = 0.299 * r + 0.587 * g + 0.114 * b
        r, g, b = luma, luma, luma
    tint = active_style.get('tint')
    strength = active_style.get('tint_strength', 0.0)
    if tint and strength > 0:
        r = r + (tint[0] - r) * strength
        g = g + (tint[1] - g) * strength
        b = b + (tint[2] - b) * strength
    return (r, g, b)


def material(name, color, glow=False, roughness=None, metalness=None, opacity=None):
    styled = style_color(color)
    if not glow and weather_wetness > 0.0:
        albedo_scale = max(0.65, 1.0 - weather_wetness * 0.18)
        styled = (styled[0] * albedo_scale, styled[1] * albedo_scale, styled[2] * albedo_scale)
    mat_alpha = active_style.get('alpha', 1.0 if opacity is None else max(0.05, min(1.0, float(opacity))))
    base_roughness = active_style.get('roughness', 0.85 if roughness is None else max(0.0, min(1.0, float(roughness))))
    mat_roughness = (
        max(0.08, min(1.0, base_roughness * max(0.12, 1.0 - weather_wetness * 0.55)))
        if (not glow and weather_wetness > 0.0)
        else base_roughness
    )
    mat_metalness = active_style.get('metalness', 0.0 if metalness is None else max(0.0, min(1.0, float(metalness))))
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*styled, mat_alpha)
    tree = getattr(mat, 'node_tree', None)
    if tree is None:
        try:
            mat.use_nodes = True
            tree = mat.node_tree
        except Exception:
            tree = None
    if tree:
        bsdf = next((n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if bsdf:
            bsdf.inputs['Base Color'].default_value = (*styled, 1.0)
            if 'Roughness' in bsdf.inputs:
                bsdf.inputs['Roughness'].default_value = mat_roughness
            if 'Metallic' in bsdf.inputs and (metalness is not None or 'metalness' in active_style):
                bsdf.inputs['Metallic'].default_value = mat_metalness
            if 'Coat Weight' in bsdf.inputs and 'clearcoat' in active_style:
                bsdf.inputs['Coat Weight'].default_value = active_style['clearcoat']
            if 'Alpha' in bsdf.inputs and (mat_alpha < 0.999 or 'alpha' in active_style):
                bsdf.inputs['Alpha'].default_value = mat_alpha
            if glow and 'Emission Color' in bsdf.inputs and 'Emission Strength' in bsdf.inputs:
                bsdf.inputs['Emission Color'].default_value = (*styled, 1.0)
                bsdf.inputs['Emission Strength'].default_value = 4.0
    return mat

floor_mat = material('Floor', (0.34, 0.37, 0.42))
wall_mat = material('Walls', (0.52, 0.54, 0.58))
colors = [(0.38, 0.52, 0.82), (0.82, 0.45, 0.35), (0.37, 0.72, 0.55),
          (0.75, 0.57, 0.28), (0.67, 0.45, 0.75), (0.34, 0.70, 0.75)]

def cube(name, location, scale, mat):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    obj.data.materials.append(mat)
    return obj


def _make_bmesh_object(name, bm, location, scale, mat):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.location = location
    obj.scale = scale
    obj.data.materials.append(mat)
    return obj


def add_part_primitive(name, shape, location, scale, rotation_deg, mat):
    """Create a procedural assembly part matching Three.js unit primitive shapes & XYZ Euler rotation."""
    shape = shape or 'box'
    if shape == 'cylinder':
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.5, depth=1.0, location=location)
        obj = bpy.context.object
        obj.name = name
        obj.scale = scale
        obj.data.materials.append(mat)
    elif shape == 'cone':
        bpy.ops.mesh.primitive_cone_add(vertices=16, radius1=0.5, radius2=0.0, depth=1.0, location=location)
        obj = bpy.context.object
        obj.name = name
        obj.scale = scale
        obj.data.materials.append(mat)
    elif shape == 'sphere':
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=10, radius=0.5, location=location)
        obj = bpy.context.object
        obj.name = name
        obj.scale = scale
        obj.data.materials.append(mat)
    elif shape == 'capsule':
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=10, radius=0.5)
        for v in bm.verts:
            if v.co.z > 1e-5:
                v.co.z = (v.co.z + 0.18) * (0.5 / 0.68)
            elif v.co.z < -1e-5:
                v.co.z = (v.co.z - 0.18) * (0.5 / 0.68)
        obj = _make_bmesh_object(name, bm, location, scale, mat)
    elif shape == 'torus':
        # Oriented in Blender XZ plane to match Three.js TorusGeometry(0.36, 0.14) in Three.js XY plane.
        major_r, minor_r = 0.36, 0.14
        major_s, minor_s = 18, 10
        bm = bmesh.new()
        rings = []
        for i in range(major_s):
            u = (i / major_s) * math.tau
            cu, su = math.cos(u), math.sin(u)
            ring = []
            for j in range(minor_s):
                v = (j / minor_s) * math.tau
                cv, sv = math.cos(v), math.sin(v)
                ring.append(bm.verts.new(((major_r + minor_r * cv) * cu, -minor_r * sv, (major_r + minor_r * cv) * su)))
            rings.append(ring)
        for i in range(major_s):
            ni = (i + 1) % major_s
            for j in range(minor_s):
                nj = (j + 1) % minor_s
                bm.faces.new((rings[i][j], rings[ni][j], rings[ni][nj], rings[i][nj]))
        obj = _make_bmesh_object(name, bm, location, scale, mat)
    else:
        obj = cube(name, location, scale, mat)

    if rotation_deg and len(rotation_deg) == 3 and any(abs(float(a)) > 1e-6 for a in rotation_deg):
        rx, ry, rz = (math.radians(float(a)) for a in rotation_deg)
        obj.rotation_mode = 'QUATERNION'
        obj.rotation_quaternion = (Quaternion((1, 0, 0), rx) @
                                   Quaternion((0, 0, 1), ry) @
                                   Quaternion((0, -1, 0), rz))
    return obj

stage = plan.get('stage', {})
floor = cube('Floor', (0, 0, -0.1), (stage.get('width', 12), stage.get('depth', 10), 0.2), floor_mat)
prop_roots = []  # (plan prop, its root empty) for blender_physics
if plan['setting'] == 'interior':
    cube('Back wall', (0, 4, 1.75), (12, 0.2, 3.5), wall_mat)
    cube('Side wall', (-6, 0, 1.75), (0.2, 8, 3.5), wall_mat)

for prop in plan.get('props', []):
    if prop.get('hidden'):
        continue
    x, y = prop['x'], prop['y']
    root = bpy.data.objects.new(prop['name'], None)
    scene.collection.objects.link(root)
    if prop['kind'] == 'glb':
        if not os.path.isfile(prop['file']):
            raise ValueError('GLB file missing for prop: ' + prop['name'])
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=prop['file'])
        imported = set(bpy.data.objects) - before
        for obj in imported:
            if obj.parent not in imported:
                obj.parent = root
    elif prop['kind'] == 'assembly':
        for index, part in enumerate(prop['parts'], start=1):
            a, b, c = part['at']
            w, h, d = part['size']
            rgb = tuple(int(part['color'][i:i + 2], 16) / 255 for i in (1, 3, 5))
            glow = bool(part.get('glow'))
            roughness = part.get('roughness')
            metalness = part.get('metalness')
            opacity = part.get('opacity')
            key = f"{part['color']}|r:{roughness}|m:{metalness}|o:{opacity}|g:{int(glow)}"
            mat = bpy.data.materials.get(key) or material(
                key, rgb, glow=glow, roughness=roughness, metalness=metalness, opacity=opacity
            )
            add_part_primitive(
                f"{prop['name']} {index}",
                part.get('shape', 'box'),
                (a, -c, b),
                (w, d, h),
                part.get('rotation'),
                mat,
            ).parent = root
    elif prop['kind'] == 'wall':
        cube(prop['name'], (0, 0, 1.25), (2.5, 0.2, 2.5), wall_mat).parent = root
    else:
        cube(prop['name'], (0, 0, 0.5), (1, 1, 1), wall_mat).parent = root
    root.location = (x, y, prop.get('elevation', 0))
    rx, ry, rz = (math.radians(angle) for angle in prop.get('rotation', [0, 0, 0]))
    root.rotation_mode = 'QUATERNION'
    root.rotation_quaternion = (Quaternion((1, 0, 0), rx) @
                                Quaternion((0, 0, 1), ry) @
                                Quaternion((0, -1, 0), rz))
    sx, sy, sz = prop.get('scale', [1, 1, 1])
    root.scale = (sx, sz, sy)
    prop_roots.append((prop, root))

ROOT_NAMES = ('root', 'hips', 'pelvis', 'armature', 'mixamorighips')


def action_curves(action):
    """F-curves of an action: Blender 4.4+ keeps them in layered channel bags, older versions on the action."""
    if hasattr(action, 'layers') and len(action.layers):
        for layer in action.layers:
            for strip in layer.strips:
                for bag in getattr(strip, 'channelbags', []):
                    yield from bag.fcurves
        return
    yield from getattr(action, 'fcurves', [])


def clip_travel(action):
    """Metres the clip's root moves over one loop, sideways and forward (the vertical bob is ignored)."""
    deltas = {}
    for curve in action_curves(action):
        path = curve.data_path
        bone = path.split('"')[1].casefold() if path.startswith('pose.bones[') else ''
        if not path.endswith('location') or (bone and bone not in ROOT_NAMES) or len(curve.keyframe_points) < 2:
            continue
        points = curve.keyframe_points
        deltas[curve.array_index] = points[-1].co[1] - points[0].co[1]
    # glTF is Y-up; after import the bone's up axis is local Y, so travel is in X and Z.
    return math.hypot(deltas.get(0, 0), deltas.get(2, 0))


def keep_in_place(action):
    """Takes the root's forward travel out of the clip (Studio moves the actor), keeping the bob and sway, like the 3D view does."""
    for curve in action_curves(action):
        path = curve.data_path
        bone = path.split('"')[1].casefold() if path.startswith('pose.bones[') else ''
        if not path.endswith('location') or (bone and bone not in ROOT_NAMES) or curve.array_index not in (0, 2):
            continue
        points = curve.keyframe_points
        if len(points) < 2:
            continue
        first, last = points[0].co[0], points[-1].co[0]
        drift = points[-1].co[1] - points[0].co[1]
        if last <= first or not drift:
            continue
        for point in points:
            shift = drift * (point.co[0] - first) / (last - first)
            point.co[1] -= shift
            point.handle_left[1] -= shift
            point.handle_right[1] -= shift
        curve.update()


def stride_of(setting, measured):
    """Same rule as src/walk-sync.mjs strideOf."""
    for value in (setting, measured):
        try:
            value = float(value or 0)
        except (TypeError, ValueError):
            value = 0
        if value > 0:
            return value if 0.2 <= value <= 6 else 0
    return 0


def clip_time(seconds, distance, stride, duration):
    """Same rule as src/walk-sync.mjs clipTime."""
    if duration <= 0:
        return 0
    time = distance / stride * duration if stride > 0 else seconds
    return time % duration


def hex_rgb(code, fallback=(0.5, 0.5, 0.5)):
    if isinstance(code, str):
        s = code.strip()
        if len(s) == 7 and s.startswith('#'):
            try:
                return tuple(int(s[i:i + 2], 16) / 255.0 for i in (1, 3, 5))
            except ValueError:
                pass
    return fallback


def resolve_puppet(person, index=0):
    """Exact mirror of resolvePuppet in src/actor-puppet.mjs."""
    palette = (
        '#3b6ea5', '#b75a3d', '#317589', '#7c5295', '#4f7a53',
        '#b5833a', '#8c3f4d', '#4c5d73', '#6d5b4b', '#3e7c74',
    )
    poses = ('auto', 'idle', 'walk', 'run', 'duck', 'reach', 'crouch', 'sit', 'look_back', 'hang', 'fall', 'hold', 'leap', 'land')
    builds = ('slim', 'average', 'broad')
    raw = person.get('puppet') if isinstance(person, dict) and isinstance(person.get('puppet'), dict) else {}

    def clean_hex(val, fallback):
        if isinstance(val, str):
            s = val.strip().lower()
            if len(s) == 7 and s[0] == '#' and all(c in '0123456789abcdef' for c in s[1:]):
                return s
        return fallback

    default_shirt = palette[abs(int(index)) % len(palette)]
    raw_h = raw.get('height')
    height = 1.72
    if raw_h is not None and raw_h != '' and not isinstance(raw_h, bool):
        try:
            hv = float(raw_h)
            if math.isfinite(hv):
                height = round(max(1.2, min(2.2, hv)) * 100.0) / 100.0
        except (TypeError, ValueError):
            pass
    build = raw.get('build') if raw.get('build') in builds else 'average'
    pose = raw.get('pose') if raw.get('pose') in poses else 'auto'
    return {
        'height': height,
        'build': build,
        'shirt': clean_hex(raw.get('shirt'), default_shirt),
        'pants': clean_hex(raw.get('pants'), '#252d39'),
        'skin': clean_hex(raw.get('skin'), '#c88e71'),
        'hair': clean_hex(raw.get('hair'), '#26201c'),
        'pose': pose,
    }


def puppet_pose_at(pose='auto', seconds=0.0, distance=0.0, speed=0.0, falling=False, stride=0.88):
    """Exact mirror of puppetPoseAt in src/actor-puppet.mjs."""
    poses = ('auto', 'idle', 'walk', 'run', 'duck', 'reach', 'crouch', 'sit', 'look_back', 'hang', 'fall', 'hold', 'leap', 'land')
    two_pi = math.pi * 2.0

    def is_num(v):
        return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)

    t = float(seconds) if is_num(seconds) else 0.0
    dist = max(0.0, float(distance)) if is_num(distance) else 0.0
    spd = abs(float(speed)) if is_num(speed) else 0.0
    st = float(stride) if is_num(stride) and stride > 0.1 else 0.88

    mode = pose if isinstance(pose, str) and pose in poses else 'auto'
    if mode == 'auto':
        if falling:
            mode = 'fall'
        elif spd > 2.6:
            mode = 'run'
        elif spd > 0.08:
            mode = 'walk'
        else:
            mode = 'idle'

    moving = spd > 0.08

    def phase_for(fallback_rate):
        return (dist / st) * two_pi if dist > 0 else t * fallback_rate

    def idle_pose(sec):
        breath = math.sin(sec * 2.1)
        sway = math.sin(sec * 0.9)
        return {
            'hipY': breath * 0.008,
            'hipPitch': 0.0,
            'hipYaw': sway * 0.03,
            'torsoPitch': 0.02 + breath * 0.015,
            'torsoYaw': -sway * 0.03,
            'headPitch': -0.02 + math.sin(sec * 1.1) * 0.02,
            'headYaw': math.sin(sec * 0.65) * 0.06,
            'leftArm': [0.04 + breath * 0.02, 0.07],
            'leftForeArm': -0.14,
            'rightArm': [0.04 - breath * 0.02, -0.07],
            'rightForeArm': -0.14,
            'leftThigh': -0.03,
            'leftShin': 0.06,
            'rightThigh': 0.03,
            'rightShin': 0.06,
        }

    def walk_pose(phase):
        s = math.sin(phase)
        return {
            'hipY': abs(s) * 0.035 - 0.015,
            'hipPitch': 0.0,
            'hipYaw': s * 0.08,
            'torsoPitch': 0.05,
            'torsoYaw': -s * 0.10,
            'headPitch': -0.02,
            'headYaw': 0.0,
            'leftArm': [0.42 * s, 0.06],
            'leftForeArm': -0.22 - max(0.0, -s) * 0.25,
            'rightArm': [-0.42 * s, -0.06],
            'rightForeArm': -0.22 - max(0.0, s) * 0.25,
            'leftThigh': -0.52 * s,
            'leftShin': max(0.0, 0.72 * math.sin(phase - 0.55)) + 0.08,
            'rightThigh': 0.52 * s,
            'rightShin': max(0.0, 0.72 * math.sin(phase + math.pi - 0.55)) + 0.08,
        }

    def run_pose(phase):
        s = math.sin(phase)
        return {
            'hipY': abs(s) * 0.065 - 0.055,
            'hipPitch': 0.04,
            'hipYaw': s * 0.14,
            'torsoPitch': 0.26,
            'torsoYaw': -s * 0.20,
            'headPitch': -0.14,
            'headYaw': 0.0,
            'leftArm': [0.85 * s - 0.10, 0.12],
            'leftForeArm': -1.20 - max(0.0, -s) * 0.25,
            'rightArm': [-0.85 * s - 0.10, -0.12],
            'rightForeArm': -1.20 - max(0.0, s) * 0.25,
            'leftThigh': -0.92 * s - 0.12,
            'leftShin': max(0.0, 1.32 * math.sin(phase - 0.65)) + 0.18,
            'rightThigh': 0.92 * s - 0.12,
            'rightShin': max(0.0, 1.32 * math.sin(phase + math.pi - 0.65)) + 0.18,
        }

    if mode == 'idle':
        return idle_pose(t)
    if mode == 'walk':
        return walk_pose(phase_for(5.2))
    if mode == 'run':
        return run_pose(phase_for(10.0))

    if mode == 'duck':
        if moving:
            phase = phase_for(9.0)
            s = math.sin(phase)
            return {
                'hipY': -0.22 + abs(s) * 0.04,
                'hipPitch': 0.08,
                'hipYaw': s * 0.12,
                'torsoPitch': 0.65,
                'torsoYaw': -s * 0.16,
                'headPitch': -0.35,
                'headYaw': 0.0,
                'leftArm': [0.55 * s - 0.25, 0.16],
                'leftForeArm': -1.15,
                'rightArm': [-0.55 * s - 0.25, -0.16],
                'rightForeArm': -1.15,
                'leftThigh': -0.58 - 0.62 * s,
                'leftShin': 0.72 + max(0.0, 0.68 * math.sin(phase - 0.6)),
                'rightThigh': -0.58 + 0.62 * s,
                'rightShin': 0.72 + max(0.0, 0.68 * math.sin(phase + math.pi - 0.6)),
            }
        return {
            'hipY': -0.22,
            'hipPitch': 0.08,
            'hipYaw': 0.0,
            'torsoPitch': 0.65,
            'torsoYaw': 0.0,
            'headPitch': -0.35,
            'headYaw': 0.0,
            'leftArm': [-0.35, 0.14],
            'leftForeArm': -1.05,
            'rightArm': [-0.35, -0.14],
            'rightForeArm': -1.05,
            'leftThigh': -0.62,
            'leftShin': 1.05,
            'rightThigh': -0.52,
            'rightShin': 0.95,
        }

    if mode == 'reach':
        sway = math.sin(t * 2.6)
        return {
            'hipY': -0.06,
            'hipPitch': 0.08,
            'hipYaw': -0.12,
            'torsoPitch': 0.22 + sway * 0.03,
            'torsoYaw': 0.16,
            'headPitch': -0.08,
            'headYaw': -0.08,
            'leftArm': [-0.82 - sway * 0.05, 0.18],
            'leftForeArm': -0.45,
            'rightArm': [-1.35 + sway * 0.06, -0.10],
            'rightForeArm': -0.18,
            'leftThigh': -0.28,
            'leftShin': 0.42,
            'rightThigh': 0.18,
            'rightShin': 0.24,
        }

    if mode == 'crouch':
        peek = math.sin(t * 1.4)
        return {
            'hipY': -0.38,
            'hipPitch': 0.12,
            'hipYaw': 0.0,
            'torsoPitch': 0.42,
            'torsoYaw': peek * 0.06,
            'headPitch': -0.28,
            'headYaw': peek * 0.18,
            'leftArm': [-0.45, 0.16],
            'leftForeArm': -1.10,
            'rightArm': [-0.45, -0.16],
            'rightForeArm': -1.10,
            'leftThigh': -1.18,
            'leftShin': 1.85,
            'rightThigh': -1.08,
            'rightShin': 1.72,
        }

    if mode == 'sit':
        breath = math.sin(t * 1.8)
        return {
            'hipY': -0.35,
            'hipPitch': 0.0,
            'hipYaw': 0.0,
            'torsoPitch': 0.06 + breath * 0.015,
            'torsoYaw': 0.0,
            'headPitch': 0.02,
            'headYaw': math.sin(t * 0.7) * 0.08,
            'leftArm': [-0.22, 0.08],
            'leftForeArm': -1.05,
            'rightArm': [-0.22, -0.08],
            'rightForeArm': -1.05,
            'leftThigh': -1.45,
            'leftShin': 1.45,
            'rightThigh': -1.45,
            'rightShin': 1.45,
        }

    if mode == 'look_back':
        base = run_pose(phase_for(10.0)) if spd > 2.6 else (walk_pose(phase_for(5.2)) if moving else idle_pose(t))
        base['torsoYaw'] = base['torsoYaw'] + 0.42
        base['headYaw'] = 0.95
        base['headPitch'] = base['headPitch'] - 0.04
        return base

    if mode == 'hang':
        sway = math.sin(t * 2.2)
        kick = math.sin(t * 3.8)
        return {
            'hipY': -0.08,
            'hipPitch': 0.06 + sway * 0.04,
            'hipYaw': sway * 0.08,
            'torsoPitch': 0.08,
            'torsoYaw': sway * 0.06,
            'headPitch': -0.35,
            'headYaw': sway * 0.08,
            'leftArm': [-2.85, 0.14],
            'leftForeArm': -0.22,
            'rightArm': [-2.85, -0.14],
            'rightForeArm': -0.22,
            'leftThigh': -0.14 + kick * 0.16,
            'leftShin': 0.45 + max(0.0, -kick) * 0.35,
            'rightThigh': -0.14 - kick * 0.16,
            'rightShin': 0.45 + max(0.0, kick) * 0.35,
        }

    if mode == 'fall':
        flail = math.sin(t * 9.5)
        flail2 = math.cos(t * 7.8)
        return {
            'hipY': 0.0,
            'hipPitch': -0.45 + flail2 * 0.08,
            'hipYaw': flail * 0.12,
            'torsoPitch': -0.12,
            'torsoYaw': -flail * 0.14,
            'headPitch': 0.22,
            'headYaw': flail2 * 0.15,
            'leftArm': [-2.25 + flail * 0.42, 0.55 + flail2 * 0.20],
            'leftForeArm': -0.55 - abs(flail) * 0.30,
            'rightArm': [-2.25 - flail * 0.42, -0.55 - flail2 * 0.20],
            'rightForeArm': -0.55 - abs(flail2) * 0.30,
            'leftThigh': -0.55 + flail * 0.48,
            'leftShin': 0.85 + max(0.0, -flail) * 0.55,
            'rightThigh': -0.55 - flail * 0.48,
            'rightShin': 0.85 + max(0.0, flail) * 0.55,
        }

    if mode == 'leap':
        airtime = math.sin(t * 3.0)
        return {
            'hipY': 0.28 + airtime * 0.02,
            'hipPitch': 0.12,
            'hipYaw': -0.08,
            'torsoPitch': 0.34,
            'torsoYaw': 0.10,
            'headPitch': -0.22,
            'headYaw': -0.04,
            'leftArm': [-1.75 + airtime * 0.05, 0.24],
            'leftForeArm': -0.35,
            'rightArm': [-1.45 - airtime * 0.05, -0.20],
            'rightForeArm': -0.55,
            'leftThigh': -1.15,
            'leftShin': 1.35,
            'rightThigh': 0.72,
            'rightShin': 0.95,
        }

    if mode == 'land':
        settle = math.sin(t * 2.4)
        return {
            'hipY': -0.30 + settle * 0.015,
            'hipPitch': 0.14,
            'hipYaw': 0.06,
            'torsoPitch': 0.56,
            'torsoYaw': -0.06,
            'headPitch': -0.34,
            'headYaw': 0.0,
            'leftArm': [0.35 + settle * 0.04, 0.82],
            'leftForeArm': -0.48,
            'rightArm': [0.25 - settle * 0.04, -0.82],
            'rightForeArm': -0.48,
            'leftThigh': -1.12,
            'leftShin': 1.80,
            'rightThigh': -1.00,
            'rightShin': 1.66,
        }

    base = walk_pose(phase_for(5.2)) if moving else idle_pose(t)
    base['rightArm'] = [-0.32, -0.06]
    base['rightForeArm'] = -1.15
    return base


POSE_BLEND_SECONDS = 0.18


def blend_puppet_poses(a, b, alpha):
    """Exact mirror of blendPuppetPoses in src/actor-puppet.mjs."""
    if not a:
        return b
    if not b:
        return a
    is_num = isinstance(alpha, (int, float)) and not isinstance(alpha, bool) and math.isfinite(alpha)
    t = max(0.0, min(1.0, float(alpha))) if is_num else 1.0
    w = 0.5 - 0.5 * math.cos(math.pi * t)

    def lerp(x, y):
        return x + (y - x) * w

    def lerp_arm(x, y):
        return [lerp(x[0], y[0]), lerp(x[1], y[1])]

    return {
        'hipY': lerp(a['hipY'], b['hipY']),
        'hipPitch': lerp(a['hipPitch'], b['hipPitch']),
        'hipYaw': lerp(a['hipYaw'], b['hipYaw']),
        'torsoPitch': lerp(a['torsoPitch'], b['torsoPitch']),
        'torsoYaw': lerp(a['torsoYaw'], b['torsoYaw']),
        'headPitch': lerp(a['headPitch'], b['headPitch']),
        'headYaw': lerp(a['headYaw'], b['headYaw']),
        'leftArm': lerp_arm(a['leftArm'], b['leftArm']),
        'leftForeArm': lerp(a['leftForeArm'], b['leftForeArm']),
        'rightArm': lerp_arm(a['rightArm'], b['rightArm']),
        'rightForeArm': lerp(a['rightForeArm'], b['rightForeArm']),
        'leftThigh': lerp(a['leftThigh'], b['leftThigh']),
        'leftShin': lerp(a['leftShin'], b['leftShin']),
        'rightThigh': lerp(a['rightThigh'], b['rightThigh']),
        'rightShin': lerp(a['rightShin'], b['rightShin']),
    }


def _unit_mesh(kind):
    name = '_PuppetUnit_' + kind
    existing = bpy.data.meshes.get(name)
    if existing is not None:
        return existing
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    if kind == 'sphere':
        bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=1.0)
    elif kind == 'cyl':
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=10, radius1=0.5, radius2=0.5, depth=1.0)
    else:
        bmesh.ops.create_cube(bm, size=1.0)
    bm.to_mesh(mesh)
    bm.free()
    return mesh


def build_puppet(root, person, index, target_scene):
    """Build a 12-part articulated blocking puppet matching PUPPET_RIG dimensions in src/actor-puppet.mjs."""
    cfg = resolve_puppet(person, index)
    scale = cfg['height'] / 1.72
    build_w = {'slim': 0.86, 'average': 1.0, 'broad': 1.18}[cfg['build']]
    name = person['name']

    def puppet_mat(hex_code):
        key = 'PuppetMat:' + hex_code
        return bpy.data.materials.get(key) or material(key, hex_rgb(hex_code))

    shirt_mat = puppet_mat(cfg['shirt'])
    pants_mat = puppet_mat(cfg['pants'])
    skin_mat = puppet_mat(cfg['skin'])
    hair_mat = puppet_mat(cfg['hair'])
    shoe_mat = puppet_mat('#1d1f24')
    eye_mat = puppet_mat('#16161a')

    def joint(part_name, parent, location):
        ob = bpy.data.objects.new(f'{name} - {part_name}', None)
        target_scene.collection.objects.link(ob)
        ob.parent = parent
        ob.location = location
        ob.rotation_mode = 'YXZ'
        return ob

    def part(part_name, kind, parent, location, size, mat):
        mesh = _unit_mesh(kind).copy()
        mesh.materials.append(mat)
        ob = bpy.data.objects.new(f'{name} - {part_name}', mesh)
        target_scene.collection.objects.link(ob)
        ob.parent = parent
        ob.location = location
        ob.scale = size
        return ob

    hips = joint('hips', root, (0.0, 0.0, 0.90 * scale))
    part('pelvis', 'cube', hips, (0.0, 0.0, 0.02 * scale), (0.31 * build_w * scale, 0.21 * scale, 0.13 * scale), pants_mat)

    torso = joint('torso', hips, (0.0, 0.0, 0.0))
    # Depth 0.23 m keeps natural silhouette while ensuring character-pinned cloth reaches the upper back cleanly.
    part('torso mesh', 'cube', torso, (0.0, 0.0, 0.29 * scale), (0.36 * build_w * scale, 0.23 * scale, 0.46 * scale), shirt_mat)
    part('neck', 'cyl', torso, (0.0, 0.0, 0.53 * scale), (0.11 * scale, 0.11 * scale, 0.08 * scale), skin_mat)

    head = joint('head', torso, (0.0, 0.0, 0.54 * scale))
    part('head mesh', 'sphere', head, (0.0, 0.0, 0.125 * scale), (0.105 * scale, 0.115 * scale, 0.125 * scale), skin_mat)
    part('hair', 'sphere', head, (0.0, 0.015 * scale, 0.165 * scale), (0.112 * scale, 0.118 * scale, 0.115 * scale), hair_mat)
    # Front (-Y) face markers so facing direction & look_back turns read unmistakably.
    part('left eye', 'sphere', head, (0.038 * scale, -0.106 * scale, 0.132 * scale), (0.014 * scale, 0.010 * scale, 0.014 * scale), eye_mat)
    part('right eye', 'sphere', head, (-0.038 * scale, -0.106 * scale, 0.132 * scale), (0.014 * scale, 0.010 * scale, 0.014 * scale), eye_mat)
    part('nose', 'cube', head, (0.0, -0.118 * scale, 0.110 * scale), (0.022 * scale, 0.032 * scale, 0.030 * scale), skin_mat)

    shoulder_x = ((0.36 * build_w) / 2.0 + 0.055) * scale
    arm_w = (0.092 + 0.012 * (build_w - 1.0)) * scale
    fore_w = (0.078 + 0.008 * (build_w - 1.0)) * scale
    joints = {'hips': hips, 'torso': torso, 'head': head}
    for side, sign in (('left', 1.0), ('right', -1.0)):
        upper = joint(side + 'UpperArm', torso, (sign * shoulder_x, 0.0, 0.47 * scale))
        part(side + ' shoulder', 'sphere', upper, (0.0, 0.0, 0.0), (arm_w * 0.62, arm_w * 0.62, arm_w * 0.62), shirt_mat)
        part(side + ' upper arm', 'cyl', upper, (0.0, 0.0, -0.14 * scale), (arm_w, arm_w, 0.28 * scale), shirt_mat)
        fore = joint(side + 'ForeArm', upper, (0.0, 0.0, -0.28 * scale))
        part(side + ' elbow', 'sphere', fore, (0.0, 0.0, 0.0), (fore_w * 0.56, fore_w * 0.56, fore_w * 0.56), skin_mat)
        part(side + ' forearm', 'cyl', fore, (0.0, 0.0, -0.105 * scale), (fore_w, fore_w, 0.21 * scale), skin_mat)
        part(side + ' hand', 'cube', fore, (0.0, -0.008 * scale, -0.23 * scale), (0.066 * scale, 0.084 * scale, 0.088 * scale), skin_mat)
        joints[side + 'UpperArm'] = upper
        joints[side + 'ForeArm'] = fore

    hip_x = 0.105 * scale
    thigh_w = 0.145 * (0.85 + 0.15 * build_w) * scale
    shin_w = 0.115 * (0.90 + 0.10 * build_w) * scale
    for side, sign in (('left', 1.0), ('right', -1.0)):
        thigh = joint(side + 'Thigh', hips, (sign * hip_x, 0.0, 0.0))
        part(side + ' thigh', 'cyl', thigh, (0.0, 0.0, -0.225 * scale), (thigh_w, 0.15 * scale, 0.45 * scale), pants_mat)
        shin = joint(side + 'Shin', thigh, (0.0, 0.0, -0.45 * scale))
        part(side + ' knee', 'sphere', shin, (0.0, 0.0, 0.0), (shin_w * 0.54, shin_w * 0.54, shin_w * 0.54), pants_mat)
        part(side + ' shin', 'cyl', shin, (0.0, 0.0, -0.195 * scale), (shin_w, 0.122 * scale, 0.39 * scale), pants_mat)
        # Shoe sole sits at local z = -0.45 * scale -> touches floor z = 0 when standing; toe extends forward (-Y).
        part(side + ' shoe', 'cube', shin, (0.0, -0.045 * scale, -0.415 * scale), (0.115 * scale, 0.23 * scale, 0.07 * scale), shoe_mat)
        joints[side + 'Thigh'] = thigh
        joints[side + 'Shin'] = shin

    bpy.ops.object.text_add()
    label = bpy.context.object
    label.name = name + ' - label'
    label.data.body = name
    label.data.size = 0.16
    label.data.align_x = 'CENTER'
    label.parent = root
    label.location = (0.0, -0.28, cfg['height'] + 0.16)
    label.rotation_euler = (math.radians(90), 0.0, 0.0)
    if hasattr(label, 'visible_shadow'):
        label.visible_shadow = False

    return {'config': cfg, 'scale': scale, 'joints': joints}


def apply_puppet_pose(rig, pose_name, seconds, distance, speed, falling, at_frame, prev_pose=None, blend=1.0):
    """Apply puppet_pose_at() angles using Blender YXZ == Three.js YXZ parity: (pitch, -roll, yaw)."""
    p = puppet_pose_at(pose_name, seconds, distance, speed, falling)
    if prev_pose and blend < 1.0:
        p = blend_puppet_poses(puppet_pose_at(prev_pose, seconds, distance, speed, falling), p, blend)
    scale = rig['scale']
    joints = rig['joints']

    hips = joints['hips']
    hips.location = (0.0, 0.0, (0.90 + p['hipY']) * scale)
    hips.rotation_euler = (p['hipPitch'], 0.0, p['hipYaw'])
    hips.keyframe_insert(data_path='location', frame=at_frame)
    hips.keyframe_insert(data_path='rotation_euler', frame=at_frame)

    for key, euler in (
        ('torso', (p['torsoPitch'], 0.0, p['torsoYaw'])),
        ('head', (p['headPitch'], 0.0, p['headYaw'])),
        ('leftUpperArm', (p['leftArm'][0], -p['leftArm'][1], 0.0)),
        ('leftForeArm', (p['leftForeArm'], 0.0, 0.0)),
        ('rightUpperArm', (p['rightArm'][0], -p['rightArm'][1], 0.0)),
        ('rightForeArm', (p['rightForeArm'], 0.0, 0.0)),
        ('leftThigh', (p['leftThigh'], 0.0, 0.0)),
        ('leftShin', (p['leftShin'], 0.0, 0.0)),
        ('rightThigh', (p['rightThigh'], 0.0, 0.0)),
        ('rightShin', (p['rightShin'], 0.0, 0.0)),
    ):
        ob = joints[key]
        ob.rotation_euler = euler
        ob.keyframe_insert(data_path='rotation_euler', frame=at_frame)


shot_ranges = []
_frame_cursor = 1
for _shot in plan['shots']:
    _s_start = _frame_cursor
    _s_end = _s_start + max(1, math.floor(_shot['duration'] * scene.render.fps + 0.5) - 1)
    shot_ranges.append((_s_start, _s_end))
    _frame_cursor = _s_end + 1
total_frames = max(1, _frame_cursor - 1)

characters = []
walks = {}  # actor index -> (NLA strips of their default clip, stride in metres)
shot_walks = {}  # (actor index, shot index) -> (NLA strips for that shot's clip, stride in metres)
puppets = {}  # actor index -> articulated puppet rig dict (for non-GLB characters)
for index, person in enumerate(plan['characters']):
    x = (index - (len(plan['characters']) - 1) / 2) * 1.35
    # A parent makes all character parts and label move together.
    root = bpy.data.objects.new(person['name'], None)
    scene.collection.objects.link(root)
    root.location = (x, 0, 0)
    if person.get('model'):
        if not os.path.isfile(person['model']):
            raise ValueError('GLB file missing for character: ' + person['name'])
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=person['model'])
        imported = set(bpy.data.objects) - before
        default_clip = (person.get('animation') or '').strip().casefold()
        shot_clip_names = []
        has_clip_override = False
        for shot in plan['shots']:
            entry = next((p for p in shot.get('actorPaths', []) if p.get('actor') == index), None)
            override = (entry.get('clip') or '').strip().casefold() if entry else ''
            if override and override != default_clip:
                has_clip_override = True
            shot_clip_names.append(override or default_clip)
        wanted_clips = {c for c in [default_clip, *shot_clip_names] if c}
        if not wanted_clips:
            for obj in imported:
                if obj.animation_data:
                    obj.animation_data_clear()
                if obj.parent not in imported:
                    obj.parent = root
            walks[len(characters)] = ([], 0)
            characters.append((root, x))
            continue
        if not has_clip_override:
            matched = False
            walk_strips = []
            for obj in imported:
                data = obj.animation_data
                if data:
                    data.action = None
                    for track in data.nla_tracks:
                        track.mute = track.name.casefold() != default_clip
                        if not track.mute:
                            matched = True
                            for strip in track.strips:
                                length = strip.frame_end - strip.frame_start
                                if length > 0:
                                    strip.repeat = min(1000, max(1, math.ceil(total_frames / length)))
                                if strip.action:
                                    walk_strips.append((strip, clip_travel(strip.action)))
                                    keep_in_place(strip.action)
                if obj.parent not in imported:
                    obj.parent = root
            if default_clip and not matched:
                raise ValueError('GLB animation clip not found for ' + person['name'] + ': ' + person['animation'])
            measured = max([travel for _, travel in walk_strips] or [0])
            walks[len(characters)] = (walk_strips, stride_of(person.get('stride'), measured * max(root.scale)))
            characters.append((root, x))
            continue

        # Per-shot NLA clip switching: build clean non-overlapping per-shot strips on dedicated clip tracks.
        matched_default = False
        per_shot_strips = [[] for _ in plan['shots']]
        action_travels = {}
        for obj in imported:
            data = obj.animation_data
            if data:
                available = {}
                for track in list(data.nla_tracks):
                    strips_info = [(s.action, s.action_frame_start, s.action_frame_end) for s in track.strips if s.action]
                    if strips_info:
                        available[track.name.casefold()] = (track.name, strips_info)
                    data.nla_tracks.remove(track)
                if data.action:
                    act_key = data.action.name.casefold()
                    if act_key not in available:
                        a0, a1 = data.action.frame_range
                        available[act_key] = (data.action.name, [(data.action, a0, a1)])
                    data.action = None
                if default_clip and default_clip in available:
                    matched_default = True
                clip_tracks = {}
                for s_idx, ((s_start, s_end), wanted) in enumerate(zip(shot_ranges, shot_clip_names)):
                    chosen = wanted if wanted in available else (default_clip if default_clip in available else '')
                    if not chosen:
                        continue
                    orig_name, strips_info = available[chosen]
                    track = clip_tracks.get(chosen)
                    if track is None:
                        track = data.nla_tracks.new()
                        track.name = orig_name
                        clip_tracks[chosen] = track
                    shot_has_path = any(p.get('actor') == index for p in plan['shots'][s_idx].get('actorPaths', []))
                    for action, a0, a1 in strips_info:
                        if action not in action_travels:
                            action_travels[action] = clip_travel(action)
                            keep_in_place(action)
                        travel = action_travels[action]
                        strip = track.strips.new(name=f'{orig_name}_s{s_idx + 1}', start=s_start, action=action)
                        strip.action_frame_start = a0
                        strip.action_frame_end = a1
                        strip.extrapolation = 'NOTHING'
                        strip.blend_type = 'REPLACE'
                        act_len = max(1e-3, a1 - a0)
                        span = max(1.0, (s_end + 0.5) - s_start)
                        setting = person.get('stride') if chosen == default_clip else None
                        will_sync = shot_has_path and stride_of(setting, travel * max(root.scale)) > 0
                        if span < act_len:
                            if will_sync:
                                strip.scale = span / act_len
                            else:
                                strip.action_frame_end = a0 + span
                                strip.repeat = 1.0
                        else:
                            strip.repeat = min(1000.0, max(1.0, span / act_len))
                        per_shot_strips[s_idx].append((strip, travel, chosen))
            if obj.parent not in imported:
                obj.parent = root
        if default_clip and not matched_default:
            raise ValueError('GLB animation clip not found for ' + person['name'] + ': ' + person['animation'])
        actor_idx = len(characters)
        for s_idx, entries in enumerate(per_shot_strips):
            if not entries:
                shot_walks[(actor_idx, s_idx)] = ([], 0)
                continue
            measured = max(travel for _, travel, _ in entries)
            chosen_clip = entries[0][2]
            setting = person.get('stride') if chosen_clip == default_clip else None
            shot_walks[(actor_idx, s_idx)] = ([(s, tr) for s, tr, _ in entries], stride_of(setting, measured * max(root.scale)))
        characters.append((root, x))
        continue
    puppets[len(characters)] = build_puppet(root, person, index, scene)
    characters.append((root, x))


def aim(camera, target, prev_euler=None, roll_deg=0.0):
    delta = Vector(target) - camera.location
    if delta.length > 1e-6:
        quat = delta.to_track_quat('-Z', 'Y')
        if roll_deg:
            quat = quat @ Quaternion((0.0, 0.0, 1.0), math.radians(roll_deg))
        camera.rotation_euler = quat.to_euler('XYZ', prev_euler) if prev_euler is not None else quat.to_euler()


def actor_at(keys, seconds, fall_at=None):
    # Same rule as actorAt in src/actor-path.mjs (issue #81 + 3D elevation, speed & fallAt); tests/actor-path.test.mjs keeps them equal.
    if not keys:
        return 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, False

    def unpack(key):
        return (key[0], key[1], key[2], key[3]) if len(key) == 4 else (key[0], key[1], 0.0, key[2])

    def eval_path(t):
        heading, turned, distance = 0.0, False, 0.0
        for i in range(1, len(keys)):
            t0, x0, y0, z0 = unpack(keys[i - 1])
            t1, x1, y1, z1 = unpack(keys[i])
            length = math.hypot(x1 - x0, z1 - z0)
            if length > 0 and (not turned or t > t0):
                heading, turned = math.atan2(x1 - x0, z1 - z0), True
            if t < t0:
                return x0, y0, z0, heading, distance, 0.0
            if t < t1:
                span = t1 - t0
                f = (t - t0) / span if span > 0 else 0.0
                spd = length / span if span > 0 else 0.0
                return x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, z0 + (z1 - z0) * f, heading, distance + length * f, spd
            distance += length
        _, x, y, z = unpack(keys[-1])
        return x, y, z, heading, distance, 0.0

    if fall_at is not None and isinstance(fall_at, (int, float)) and not isinstance(fall_at, bool) and math.isfinite(fall_at) and seconds > fall_at:
        fx, fy, fz, fheading, fdistance, _fspeed = eval_path(fall_at)
        dt = seconds - fall_at
        floor_y = 0.0 if fy > 0 else -100.0
        y = max(floor_y, fy - 0.5 * 9.81 * dt * dt)
        return fx, y, fz, fheading, fdistance, 0.0, True

    x, y, z, heading, distance, speed = eval_path(seconds)
    return x, y, z, heading, distance, speed, False


def pose_at(entry, seconds, fallback_pose='auto', blend_seconds=0.18):
    """Exact mirror of poseAt in src/actor-path.mjs."""
    entry_pose = entry.get('pose') if isinstance(entry, dict) else None
    base_pose = entry_pose or fallback_pose or 'auto'
    raw_keys = entry.get('poseKeys') if isinstance(entry, dict) else None
    if not isinstance(raw_keys, list) or not raw_keys:
        return {'pose': base_pose, 'prevPose': None, 'blend': 1.0}
    keys = sorted(
        [
            k for k in raw_keys
            if isinstance(k, dict)
            and isinstance(k.get('time'), (int, float))
            and not isinstance(k.get('time'), bool)
            and math.isfinite(k['time'])
            and k.get('pose')
        ],
        key=lambda k: k['time'],
    )
    if not keys:
        return {'pose': base_pose, 'prevPose': None, 'blend': 1.0}
    t = float(seconds) if isinstance(seconds, (int, float)) and not isinstance(seconds, bool) and math.isfinite(seconds) else 0.0
    if t < keys[0]['time']:
        return {'pose': base_pose, 'prevPose': None, 'blend': 1.0}
    idx = 0
    for i in range(1, len(keys)):
        if keys[i]['time'] <= t:
            idx = i
        else:
            break
    active = keys[idx]
    if idx == 0 and active['time'] <= 0.0:
        return {'pose': active['pose'], 'prevPose': None, 'blend': 1.0}
    prev_pose = keys[idx - 1]['pose'] if idx > 0 else base_pose
    elapsed = t - active['time']
    if blend_seconds > 0 and elapsed < blend_seconds - 1e-12 and prev_pose != active['pose']:
        return {'pose': active['pose'], 'prevPose': prev_pose, 'blend': elapsed / blend_seconds}
    return {'pose': active['pose'], 'prevPose': None, 'blend': 1.0}


# --- camera-motion parity begin ---
# Mirrors src/camera-motion.mjs operation-for-operation (pure math, no bpy). tests/blender-cinema.test.mjs extracts
# everything between the begin/end markers and checks it against the JS module.
CAM_MIN_FOV = 10.0
CAM_MAX_FOV = 110.0
CAM_DEFAULT_FOV = 50.0
CAM_MIN_ROLL = -180.0
CAM_MAX_ROLL = 180.0
CAM_MAX_SHUDDER_AMP = 2.0
CAM_BEZIER_PRESETS = {
    'linear': (0.0, 0.0, 1.0, 1.0),
    'ease': (0.25, 0.1, 0.25, 1.0),
    'easeIn': (0.42, 0.0, 1.0, 1.0),
    'easeOut': (0.0, 0.0, 0.58, 1.0),
    'easeInOut': (0.42, 0.0, 0.58, 1.0),
    'slowIn': (0.7, 0.0, 1.0, 1.0),
    'slowOut': (0.0, 0.0, 0.3, 1.0),
    'snap': (0.85, 0.0, 0.15, 1.0),
    'anticipate': (0.36, -0.35, 0.66, 1.0),
    'overshoot': (0.34, 1.35, 0.64, 1.0),
}
CAM_SPEED_CURVE_PRESETS = {
    'normal': (0.0, 0.0, 1.0, 1.0),
    'ramp-in': (0.65, 0.0, 0.95, 0.65),
    'ramp-out': (0.05, 0.35, 0.35, 1.0),
    'whip-mid': (0.85, 0.0, 0.15, 1.0),
    'slow-mo-mid': (0.15, 0.85, 0.85, 0.15),
}
CAM_SHUDDER_MODES = ('jerk', 'wobble', 'stutter')


def _cm_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _cm_clamp(v, lo, hi):
    return max(lo, min(hi, v))


def _cm_clamp01(v):
    return _cm_clamp(v if _cm_num(v) else 0.0, 0.0, 1.0)


def _cm_vec3(v):
    return isinstance(v, (list, tuple)) and len(v) == 3 and all(_cm_num(n) for n in v)


def _cm_lerp3(a, b, f):
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]


def _cm_dist3(a, b):
    return math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])


def _cm_cross3(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def _cm_norm3(v, fallback):
    length = math.hypot(v[0], v[1], v[2])
    return [v[0] / length, v[1] / length, v[2] / length] if length > 1e-8 else list(fallback)


def _cm_bezier_coord(u, a1, a2):
    return (((1 - 3 * a2 + 3 * a1) * u + (3 * a2 - 6 * a1)) * u + 3 * a1) * u


def _cm_bezier_deriv(u, a1, a2):
    return (3 * (1 - 3 * a2 + 3 * a1) * u + 2 * (3 * a2 - 6 * a1)) * u + 3 * a1


def _cm_solve_bezier_u(x, x1, x2):
    if x <= 0:
        return 0.0
    if x >= 1:
        return 1.0
    lo, hi, u = 0.0, 1.0, x
    for _ in range(12):
        err = _cm_bezier_coord(u, x1, x2) - x
        if abs(err) < 1e-11:
            return u
        if err < 0:
            lo = u
        else:
            hi = u
        d = _cm_bezier_deriv(u, x1, x2)
        if abs(d) < 1e-9:
            u = 0.5 * (lo + hi)
        else:
            nxt = u - err / d
            u = nxt if lo < nxt < hi else 0.5 * (lo + hi)
    for _ in range(32):
        err = _cm_bezier_coord(u, x1, x2) - x
        if abs(err) < 1e-11:
            return u
        if err < 0:
            lo = u
        else:
            hi = u
        u = 0.5 * (lo + hi)
    return u


def _cm_eval_cubic_bezier(x, x1, y1, x2, y2):
    if x <= 0:
        return 0.0
    if x >= 1:
        return 1.0
    if x1 == y1 and x2 == y2:
        return x
    u = _cm_solve_bezier_u(x, _cm_clamp(x1, 0.0, 1.0), _cm_clamp(x2, 0.0, 1.0))
    return _cm_bezier_coord(u, y1, y2)


def _cm_segment_handles(p0, p1):
    dx = p1['x'] - p0['x']
    dy = p1['y'] - p0['y']
    out, inn = p0.get('out'), p1.get('in')
    out_x = _cm_clamp(out[0], 0.0, dx) if out else dx / 3
    out_y = out[1] if out else dy / 3
    in_x = _cm_clamp(inn[0], -dx, 0.0) if inn else -dx / 3
    in_y = inn[1] if inn else -dy / 3
    return dx, p0['x'] + out_x, p0['y'] + out_y, p1['x'] + in_x, p1['y'] + in_y


def _cm_eval_multi_point(points, t):
    x = _cm_clamp01(t)
    if x <= points[0]['x']:
        return points[0]['y']
    last = points[-1]
    if x >= last['x']:
        return last['y']
    seg = len(points) - 1
    for i in range(1, len(points)):
        if x <= points[i]['x']:
            seg = i
            break
    p0, p1 = points[seg - 1], points[seg]
    dx, c1x, c1y, c2x, c2y = _cm_segment_handles(p0, p1)
    if dx <= 1e-9:
        return p1['y']
    lx = _cm_clamp01((x - p0['x']) / dx)
    nx1 = _cm_clamp((c1x - p0['x']) / dx, 0.0, 1.0)
    nx2 = _cm_clamp((c2x - p0['x']) / dx, 0.0, 1.0)
    u = _cm_solve_bezier_u(lx, nx1, nx2)
    omt = 1 - u
    return omt * omt * omt * p0['y'] + 3 * omt * omt * u * c1y + 3 * omt * u * u * c2y + u * u * u * p1['y']


def _cm_is_curve4(v):
    return isinstance(v, (list, tuple)) and len(v) == 4 and all(_cm_num(n) for n in v)


def _cm_is_multi(v):
    return isinstance(v, (list, tuple)) and len(v) >= 2 and isinstance(v[0], dict)


def ease_value(t, ease='linear'):
    """Mirror of easeValue: legacy quad/smoothstep, 10 cubic-bezier presets, 'hold', [x1,y1,x2,y2], multi-point."""
    x = _cm_clamp01(t)
    if not ease or ease == 'linear':
        return x
    if ease == 'ease-in':
        return x * x
    if ease == 'ease-out':
        return 1 - (1 - x) * (1 - x)
    if ease == 'ease-in-out':
        return x * x * (3 - 2 * x)
    if ease == 'hold':
        return 1.0 if x >= 1 else 0.0
    if isinstance(ease, str):
        preset = CAM_BEZIER_PRESETS.get(ease)
        return _cm_eval_cubic_bezier(x, preset[0], preset[1], preset[2], preset[3]) if preset else x
    if _cm_is_curve4(ease):
        return _cm_eval_cubic_bezier(x, ease[0], ease[1], ease[2], ease[3])
    if _cm_is_multi(ease):
        return _cm_eval_multi_point(ease, x)
    return x


def dolly_zoom_fov(fov0, dist0, dist_now):
    f0 = _cm_clamp(fov0 if _cm_num(fov0) else CAM_DEFAULT_FOV, CAM_MIN_FOV, CAM_MAX_FOV)
    d0 = max(0.05, dist0 if _cm_num(dist0) else 1.0)
    d_now = max(0.05, dist_now if _cm_num(dist_now) else d0)
    half_height = d0 * math.tan((f0 * math.pi) / 360)
    raw = (2 * math.atan(half_height / d_now) * 180) / math.pi
    return _cm_clamp(raw, CAM_MIN_FOV, CAM_MAX_FOV)


def _cm_eval_speed_unit(curve, u):
    x = _cm_clamp01(u)
    if not curve or curve == 'normal':
        return x
    if isinstance(curve, str):
        preset = CAM_SPEED_CURVE_PRESETS.get(curve)
        return _cm_eval_cubic_bezier(x, preset[0], preset[1], preset[2], preset[3]) if preset else x
    if _cm_is_curve4(curve):
        return _cm_eval_cubic_bezier(x, _cm_clamp(curve[0], 0.0, 1.0), _cm_clamp(curve[1], 0.0, 1.0),
                                     _cm_clamp(curve[2], 0.0, 1.0), _cm_clamp(curve[3], 0.0, 1.0))
    if _cm_is_multi(curve):
        return _cm_clamp01(_cm_eval_multi_point(curve, x))
    return x


def _cm_extract_speed_curve(shot_or_curve, duration):
    if isinstance(shot_or_curve, dict):
        dur = duration if _cm_num(duration) else shot_or_curve.get('duration')
        return shot_or_curve.get('speedCurve'), dur
    return shot_or_curve, duration


def remap_time(shot_or_curve, seconds, duration=None):
    """Mirror of remapTime: output video seconds -> internal timeline seconds through the shot speed-ramp curve."""
    if not _cm_num(seconds):
        return 0.0
    curve, dur = _cm_extract_speed_curve(shot_or_curve, duration)
    if not curve or curve == 'normal' or not _cm_num(dur) or dur <= 0:
        return seconds
    if seconds <= 0 or seconds >= dur:
        return seconds
    return _cm_eval_speed_unit(curve, seconds / dur) * dur


def unmap_time(shot_or_curve, timeline_seconds, duration=None):
    """Mirror of unmapTime (44-step bisection inverse of remap_time)."""
    if not _cm_num(timeline_seconds):
        return 0.0
    curve, dur = _cm_extract_speed_curve(shot_or_curve, duration)
    if not curve or curve == 'normal' or not _cm_num(dur) or dur <= 0:
        return timeline_seconds
    if timeline_seconds <= 0 or timeline_seconds >= dur:
        return timeline_seconds
    target = timeline_seconds / dur
    lo, hi = 0.0, 1.0
    for _ in range(44):
        mid = 0.5 * (lo + hi)
        if _cm_eval_speed_unit(curve, mid) < target:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi) * dur


def _cm_segment_ease(keys, seg):
    k1 = keys[seg]
    if k1.get('ease') is not None:
        return k1['ease']
    prev = keys[seg - 1].get('ease')
    if prev is not None and (seg == 1 or prev != 'hold'):
        return prev
    return 'linear'


def _cm_segment_path_mode(keys, seg, shot_path_mode):
    if keys[seg].get('path') is not None:
        return keys[seg]['path']
    if seg == 1 and keys[0].get('path') is not None:
        return keys[0]['path']
    return 'smooth' if shot_path_mode == 'smooth' else 'straight'


def _cm_segment_shudder(keys, seg):
    if keys[seg].get('shudder'):
        return keys[seg]['shudder']
    if seg == 1 and keys[0].get('shudder'):
        return keys[0]['shudder']
    return None


def _cm_is_segment_cut(keys, seg):
    return 1 <= seg < len(keys) and _cm_segment_ease(keys, seg) == 'hold'


def _cm_catmull_rom3(p0, p1, p2, p3, f):
    """Centripetal Catmull-Rom (alpha = 0.5), Barry-Goldman pyramid."""
    dt01 = math.sqrt(max(_cm_dist3(p0, p1), 1e-6))
    dt12 = math.sqrt(max(_cm_dist3(p1, p2), 1e-6))
    dt23 = math.sqrt(max(_cm_dist3(p2, p3), 1e-6))
    t0 = 0
    t1 = dt01
    t2 = t1 + dt12
    t3 = t2 + dt23
    u = t1 + (t2 - t1) * f
    a1 = _cm_lerp3(p0, p1, (u - t0) / (t1 - t0))
    a2 = _cm_lerp3(p1, p2, (u - t1) / (t2 - t1))
    a3 = _cm_lerp3(p2, p3, (u - t2) / (t3 - t2))
    b1 = _cm_lerp3(a1, a2, (u - t0) / (t2 - t0))
    b2 = _cm_lerp3(a2, a3, (u - t1) / (t3 - t1))
    return _cm_lerp3(b1, b2, (u - t1) / (t2 - t1))


def _cm_cut_aware_catmull_rom(keys, seg, field, f):
    p1 = keys[seg - 1][field]
    p2 = keys[seg][field]
    has_prev = seg >= 2 and not _cm_is_segment_cut(keys, seg - 1)
    has_next = seg + 1 < len(keys) and not _cm_is_segment_cut(keys, seg + 1)
    p0 = keys[seg - 2][field] if has_prev else [2 * p1[0] - p2[0], 2 * p1[1] - p2[1], 2 * p1[2] - p2[2]]
    p3 = keys[seg + 1][field] if has_next else [2 * p2[0] - p1[0], 2 * p2[1] - p1[1], 2 * p2[2] - p1[2]]
    return _cm_catmull_rom3(p0, p1, p2, p3, f)


def _cm_eval_orbit(k0, k1, path, f):
    target = _cm_lerp3(k0['target'], k1['target'], f)
    center = path.get('center')
    c0 = center if _cm_vec3(center) else k0['target']
    c1 = center if _cm_vec3(center) else k1['target']
    c = _cm_lerp3(c0, c1, f)
    v0 = [k0['position'][0] - c0[0], k0['position'][1] - c0[1], k0['position'][2] - c0[2]]
    v1 = [k1['position'][0] - c1[0], k1['position'][1] - c1[1], k1['position'][2] - c1[2]]
    r0 = math.hypot(v0[0], v0[2])
    r1 = math.hypot(v1[0], v1[2])
    a0 = math.atan2(v0[0], v0[2])
    a1 = math.atan2(v1[0], v1[2])
    sweep = path.get('sweepDeg')
    if _cm_num(sweep):
        delta = (sweep * math.pi) / 180
    else:
        delta = a1 - a0
        while delta > math.pi:
            delta -= 2 * math.pi
        while delta < -math.pi:
            delta += 2 * math.pi
    r = r0 + (r1 - r0) * f
    a = a0 + delta * f
    dy_key = v1[1] - v0[1]
    rise = path.get('rise')
    y_offset = v0[1] + dy_key * f if abs(dy_key) > 1e-6 else v0[1] + (rise * f if _cm_num(rise) else 0)
    return [c[0] + math.sin(a) * r, c[1] + y_offset, c[2] + math.cos(a) * r], target


def _cm_eval_turn(k0, k1, f):
    position = _cm_lerp3(k0['position'], k1['position'], f)
    d0 = [k0['target'][i] - k0['position'][i] for i in range(3)]
    d1 = [k1['target'][i] - k1['position'][i] for i in range(3)]
    len0 = max(1e-6, math.hypot(d0[0], d0[1], d0[2]))
    len1 = max(1e-6, math.hypot(d1[0], d1[1], d1[2]))
    yaw0 = math.atan2(d0[0], d0[2])
    yaw1 = math.atan2(d1[0], d1[2])
    pitch0 = math.asin(_cm_clamp(d0[1] / len0, -1.0, 1.0))
    pitch1 = math.asin(_cm_clamp(d1[1] / len1, -1.0, 1.0))
    d_yaw = yaw1 - yaw0
    while d_yaw > math.pi:
        d_yaw -= 2 * math.pi
    while d_yaw < -math.pi:
        d_yaw += 2 * math.pi
    length = len0 + (len1 - len0) * f
    yaw = yaw0 + d_yaw * f
    pitch = pitch0 + (pitch1 - pitch0) * f
    cos_p = math.cos(pitch)
    return position, [position[0] + math.sin(yaw) * cos_p * length,
                      position[1] + math.sin(pitch) * length,
                      position[2] + math.cos(yaw) * cos_p * length]


def camera_shudder_offset(shudder, u, forward=(0.0, 0.0, -1.0), right=(1.0, 0.0, 0.0), up=(0.0, 1.0, 0.0)):
    """Mirror of cameraShudderOffset: (position, target, roll) offsets, exactly zero outside (from, to) and at u = 0, 1."""
    zero = ([0.0, 0.0, 0.0], [0.0, 0.0, 0.0], 0.0)
    if not isinstance(shudder, dict) or shudder.get('mode') not in CAM_SHUDDER_MODES:
        return zero
    raw_from, raw_to = shudder.get('from'), shudder.get('to')
    lo = _cm_clamp01(0 if raw_from is None else raw_from)
    hi = _cm_clamp01(1 if raw_to is None else raw_to)
    amp = _cm_clamp(shudder['amp'], 0.0, CAM_MAX_SHUDDER_AMP) if _cm_num(shudder.get('amp')) else 0.0
    if not _cm_num(u) or u <= 0 or u >= 1 or u <= lo or u >= hi or hi <= lo or amp <= 0:
        return zero
    beats = _cm_clamp(shudder['beats'], 1.0, 32.0) if _cm_num(shudder.get('beats')) else 4.0
    w = (u - lo) / (hi - lo)
    edge = min(1, w / 0.05, (1 - w) / 0.05)
    window = edge * edge * (3 - 2 * edge)
    envelope = shudder.get('envelope')
    env = 1 - w if envelope == 'fade' else (w if envelope == 'build' else 1)
    scale = amp * env * window
    phase = w * beats * math.pi * 2
    fwd = _cm_norm3(forward, (0.0, 0.0, -1.0))
    rgt = _cm_norm3(right, (1.0, 0.0, 0.0))
    uvec = _cm_norm3(up, (0.0, 1.0, 0.0))
    mode = shudder['mode']
    if mode == 'jerk':
        s = max(0, math.sin(phase))
        pull = -scale * s * s
        return [fwd[0] * pull, fwd[1] * pull, fwd[2] * pull], [0.0, 0.0, 0.0], 0.0
    if mode == 'wobble':
        sway_x = math.sin(phase)
        sway_y = 0.5 * math.sin(2 * phase)
        return ([rgt[i] * (scale * 0.6 * sway_x) + uvec[i] * (scale * 0.35 * sway_y) for i in range(3)],
                [rgt[i] * (scale * 0.25 * sway_x) + uvec[i] * (scale * 0.15 * sway_y) for i in range(3)],
                scale * 3.0 * sway_x)
    frac = (w * beats) % 1
    kick = math.exp(-5 * frac) * math.sin(frac * math.pi * 2)
    back = -scale * 0.8 * kick
    lift = scale * 0.3 * kick
    t_lift = scale * 0.15 * kick
    return ([fwd[i] * back + uvec[i] * lift for i in range(3)], [uvec[i] * t_lift for i in range(3)], 0.0)


def _cm_camera_basis(position, target):
    fwd = _cm_norm3([target[0] - position[0], target[1] - position[1], target[2] - position[2]], (0.0, 0.0, -1.0))
    world_up = [0.0, 0.0, 1.0] if abs(fwd[1]) > 0.999 else [0.0, 1.0, 0.0]
    right = _cm_norm3(_cm_cross3(fwd, world_up), (1.0, 0.0, 0.0))
    up = _cm_norm3(_cm_cross3(right, fwd), (0.0, 1.0, 0.0))
    return fwd, right, up


def camera_shake_offset(shake, seconds, shot_index=0):
    """Exact mirror of cameraShakeOffset in src/camera-motion.mjs (editor coordinates)."""
    presets = {
        'subtle': (1.0, (0.025, 0.02, 0.012), (0.04, 0.035, 0.02)),
        'urgent': (2.1, (0.09, 0.075, 0.045), (0.16, 0.13, 0.07)),
        'impact': (1.0, (0.02, 0.016, 0.01), (0.035, 0.028, 0.015)),
    }
    spec = presets.get(shake.get('preset')) if isinstance(shake, dict) else None
    if not spec:
        return [0.0, 0.0, 0.0], [0.0, 0.0, 0.0]
    freq, pos_amp, target_amp = spec
    t = float(seconds) if _cm_num(seconds) else 0.0
    idx = float(shot_index) if _cm_num(shot_index) else 0.0
    phase = (idx + 1.0) * 1.61803398875
    harmonics = ((0.55, 1.73, 1.0, 0.0), (0.30, 4.19, 2.13, 1.1), (0.15, 9.37, 3.41, 2.4))

    def multi_sine(sec, po, fscale):
        s = sec * fscale
        return sum(w * math.sin(s * hf + po * pm + sh) for w, hf, pm, sh in harmonics)

    pos_phase = ((1.0, 0.0), (1.7, 1.9), (2.3, 3.7))
    tgt_phase = ((1.3, 0.8), (2.1, 2.6), (2.9, 4.4))
    position = [pos_amp[a] * multi_sine(t, phase * pos_phase[a][0] + pos_phase[a][1], freq) for a in range(3)]
    target = [target_amp[a] * multi_sine(t, phase * tgt_phase[a][0] + tgt_phase[a][1], freq) for a in range(3)]

    raw_impact = shake.get('impactAt')
    if _cm_num(raw_impact):
        impact_at = float(raw_impact)
    elif shake.get('preset') == 'impact':
        impact_at = 0.0
    else:
        impact_at = None

    if impact_at is not None and t >= impact_at:
        dt = t - impact_at
        decay = math.exp(-3.5 * dt)
        impact_pos = ((0.28, 29.0, 0.0, 1.3), (0.34, 37.0, 0.8, 1.7), (0.16, 23.0, 1.6, 0.9))
        impact_tgt = ((0.45, 31.0, 0.4, 1.1), (0.52, 41.0, 1.1, 1.5), (0.22, 27.0, 2.1, 0.7))
        for a in range(3):
            amp, ifreq, shift, pmul = impact_pos[a]
            position[a] += amp * decay * math.sin(ifreq * dt + shift + phase * pmul)
            tamp, tifreq, tshift, tpmul = impact_tgt[a]
            target[a] += tamp * decay * math.sin(tifreq * dt + tshift + phase * tpmul)
    return position, target


def camera_at(base_camera, shot, seconds, actor_positions=(), shot_index=0):
    """Exact mirror of cameraAt in src/camera-motion.mjs -> (position, target, fov, roll) in editor coords."""
    shot = shot if isinstance(shot, dict) else {}
    raw_seconds = seconds if _cm_num(seconds) else 0.0
    duration = shot['duration'] if _cm_num(shot.get('duration')) and shot['duration'] > 0 else 1.0
    t = remap_time(shot, raw_seconds, duration)
    progress = _cm_clamp01(t / duration)
    has_base = isinstance(base_camera, dict)
    base_fov = base_camera['fov'] if has_base and _cm_num(base_camera.get('fov')) else CAM_DEFAULT_FOV
    if _cm_num(shot.get('cameraRoll')):
        base_roll = _cm_clamp(shot['cameraRoll'], CAM_MIN_ROLL, CAM_MAX_ROLL)
    elif has_base and _cm_num(base_camera.get('roll')):
        base_roll = _cm_clamp(base_camera['roll'], CAM_MIN_ROLL, CAM_MAX_ROLL)
    else:
        base_roll = 0.0

    fov = base_fov
    roll = base_roll
    active_shudder = None
    active_u = 0.0
    keys = shot.get('cameraKeys') if isinstance(shot.get('cameraKeys'), list) and shot.get('cameraKeys') else None
    staging = shot.get('staging')
    if keys:
        if len(keys) == 1 or t <= keys[0]['time']:
            first = keys[0]
            position, target = list(first['position']), list(first['target'])
            fov = first['fov'] if _cm_num(first.get('fov')) else base_fov
            roll = first['roll'] if _cm_num(first.get('roll')) else base_roll
        elif t >= keys[-1]['time']:
            last = keys[-1]
            position, target = list(last['position']), list(last['target'])
            fov = last['fov'] if _cm_num(last.get('fov')) else base_fov
            roll = last['roll'] if _cm_num(last.get('roll')) else base_roll
        else:
            seg = len(keys) - 1
            for i in range(1, len(keys)):
                if t <= keys[i]['time']:
                    seg = i
                    break
            k0, k1 = keys[seg - 1], keys[seg]
            raw = (t - k0['time']) / (k1['time'] - k0['time']) if k1['time'] > k0['time'] else 0.0
            ease = _cm_segment_ease(keys, seg)
            f = ease_value(raw, ease)
            path_mode = 'straight' if ease == 'hold' else _cm_segment_path_mode(keys, seg, shot.get('cameraPathMode'))
            fov0 = k0['fov'] if _cm_num(k0.get('fov')) else base_fov
            fov1 = k1['fov'] if _cm_num(k1.get('fov')) else base_fov
            roll0 = k0['roll'] if _cm_num(k0.get('roll')) else base_roll
            roll1 = k1['roll'] if _cm_num(k1.get('roll')) else base_roll
            roll = roll0 + (roll1 - roll0) * f
            path_type = path_mode.get('type') if isinstance(path_mode, dict) else None
            if path_mode == 'smooth':
                position = _cm_cut_aware_catmull_rom(keys, seg, 'position', f)
                target = _cm_cut_aware_catmull_rom(keys, seg, 'target', f)
                fov = fov0 + (fov1 - fov0) * f
            elif path_type == 'orbit':
                position, target = _cm_eval_orbit(k0, k1, path_mode, f)
                fov = fov0 + (fov1 - fov0) * f
            elif path_type == 'turn':
                position, target = _cm_eval_turn(k0, k1, f)
                fov = fov0 + (fov1 - fov0) * f
            elif path_type == 'dollyZoom':
                position = _cm_lerp3(k0['position'], k1['position'], f)
                target = _cm_lerp3(k0['target'], k1['target'], f)
                fov = dolly_zoom_fov(fov0, _cm_dist3(k0['position'], k0['target']), _cm_dist3(position, target))
            else:
                position = _cm_lerp3(k0['position'], k1['position'], f)
                target = _cm_lerp3(k0['target'], k1['target'], f)
                fov = fov0 + (fov1 - fov0) * f
            if ease != 'hold':
                active_shudder = _cm_segment_shudder(keys, seg)
                active_u = raw
    elif has_base and _cm_vec3(base_camera.get('position')) and _cm_vec3(base_camera.get('target')):
        travel = staging['travel'] if isinstance(staging, dict) and _cm_vec3(staging.get('travel')) else (
            [0.0, 0.0, -1.0] if shot.get('movement') == 'push' else [0.0, 0.0, 0.0])
        position = [base_camera['position'][a] + travel[a] * progress for a in range(3)]
        target = list(base_camera['target'])
    elif isinstance(staging, dict) and _cm_vec3(staging.get('eye')) and _cm_vec3(staging.get('target')):
        travel = staging['travel'] if _cm_vec3(staging.get('travel')) else [0.0, 0.0, 0.0]
        position = [staging['eye'][a] + travel[a] * progress for a in range(3)]
        target = list(staging['target'])
    else:
        cam_kind = shot.get('camera')
        distance = {'wide': 8.0, 'medium': 5.0, 'close': 3.0}.get(cam_kind, 8.0)
        mv = shot.get('movement')
        position = [0.0, 2.1 if cam_kind == 'wide' else 1.75, distance - (progress if mv == 'push' else 0.0)]
        target = [progress if mv == 'pan' else 0.0, 1.1, 0.0]

    follow = shot.get('cameraFollow')
    if isinstance(follow, dict) and follow.get('mode') in ('aim', 'track'):
        actor_idx = follow.get('actor')
        actor_pos = None
        if isinstance(actor_idx, int) and not isinstance(actor_idx, bool) and 0 <= actor_idx < len(actor_positions):
            entry = actor_positions[actor_idx]
            if isinstance(entry, (list, tuple)) and len(entry) >= 3 and all(_cm_num(entry[i]) for i in range(3)):
                actor_pos = [float(entry[0]), float(entry[1]), float(entry[2])]
            elif isinstance(entry, dict) and _cm_num(entry.get('x')) and _cm_num(entry.get('z')):
                actor_pos = [float(entry['x']), float(entry['y']) if _cm_num(entry.get('y')) else 0.0, float(entry['z'])]
        if actor_pos is not None:
            aim_point = [actor_pos[0], actor_pos[1] + 1.4, actor_pos[2]]
            if follow['mode'] == 'track':
                offset = follow['offset'] if _cm_vec3(follow.get('offset')) else [0.0, 1.5, 3.5]
                position = [actor_pos[0] + offset[0], actor_pos[1] + offset[1], actor_pos[2] + offset[2]]
            target = aim_point

    if active_shudder:
        fwd, rgt, upv = _cm_camera_basis(position, target)
        s_pos, s_tgt, s_roll = camera_shudder_offset(active_shudder, active_u, fwd, rgt, upv)
        position = [position[a] + s_pos[a] for a in range(3)]
        target = [target[a] + s_tgt[a] for a in range(3)]
        roll += s_roll

    if shot.get('cameraShake'):
        s_pos, s_tgt = camera_shake_offset(shot['cameraShake'], t, shot_index)
        position = [position[a] + s_pos[a] for a in range(3)]
        target = [target[a] + s_tgt[a] for a in range(3)]

    return position, target, fov, roll
# --- camera-motion parity end ---


# --- background crowds parity (src/studio-crowds.mjs) ---
def _crowd_hash(s):
    h = 2166136261
    for ch in str(s or ''):
        h ^= ord(ch)
        h = (h * 16777619) & 0xFFFFFFFF
    return h


def _crowd_rng(seed):
    state = [((int(seed) & 0xFFFFFFFF) or 1)]

    def next_f():
        a = (state[0] + 0x6D2B79F5) & 0xFFFFFFFF
        state[0] = a
        t = ((a ^ (a >> 15)) * (1 | a)) & 0xFFFFFFFF
        t = (t + (((t ^ (t >> 7)) * (61 | t)) & 0xFFFFFFFF)) ^ t
        t &= 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    return next_f


def evaluate_crowds_at(crowds, seconds=0.0):
    """Mirror of evaluateCrowdsAt in src/studio-crowds.mjs (deterministic, max 6 groups, <= 24 extras)."""
    if not isinstance(crowds, list) or not crowds:
        return []
    t = max(0.0, float(seconds)) if _cm_num(seconds) else 0.0
    palettes = {
        'commuters': ('#47586b', '#5d6673', '#6e5c50', '#4f6458', '#60576b', '#566b78'),
        'market': ('#9c5243', '#a87c3e', '#48607a', '#537357', '#8c5a6c', '#a38d6f'),
        'evening': ('#354354', '#4a3d52', '#3d4c49', '#57463d', '#3e4552', '#4f4859'),
        'monochrome': ('#5d6570', '#6c7480', '#505863', '#79818c', '#636a73', '#49515c'),
    }
    extras = []
    remaining = 24
    for g_idx, g in enumerate(crowds[:6]):
        if not isinstance(g, dict) or remaining <= 0:
            continue
        kind = g.get('kind') if g.get('kind') in ('walkers', 'milling', 'drivers') else 'walkers'
        count = min(remaining, max(1, min(12, int(g.get('count') or (3 if kind == 'drivers' else 6)))))
        remaining -= count
        gid = str(g.get('id') or f'crowd-{g_idx + 1}')[:80]
        seed = max(1, min(999999, int(g.get('seed') or (g_idx + 1) * 101)))
        width = _cm_clamp(float(g.get('width') or 2.2), 0.5, 8.0)
        speed = _cm_clamp(float(g.get('speed') or (5.2 if kind == 'drivers' else 1.35)), 0.4, 12.0)
        loop = g.get('loop') if g.get('loop') in ('wrap', 'pingpong') else 'wrap'
        pal = palettes.get(g.get('palette'), palettes['commuters'])
        rng = _crowd_rng(((seed * 2654435761) & 0xFFFFFFFF) ^ _crowd_hash(gid))
        raw_pts = [p for p in (g.get('points') or []) if isinstance(p, (list, tuple)) and len(p) >= 2]
        pts = [([float(p[0]), float(p[1]), float(p[2])] if len(p) >= 3 else [float(p[0]), 0.0, float(p[1])]) for p in raw_pts[:16]]

        if kind == 'milling':
            center = pts[0] if pts else [0.0, 0.0, -3.5]
            radius = _cm_clamp(float(g.get('radius') or 3.0), 0.5, 12.0)
            golden = math.pi * (3.0 - math.sqrt(5.0))
            for i in range(count):
                r_frac = 0.0 if count == 1 else math.sqrt((i + 0.5) / count)
                angle = i * golden + (rng() - 0.5) * 0.45
                dist = _cm_clamp(r_frac * radius * (0.78 + rng() * 0.28), 0.0, radius)
                px = center[0] + math.cos(angle) * dist
                py = center[1]
                pz = center[2] + math.sin(angle) * dist
                face_yaw = math.atan2(center[0] - px, center[2] - pz)
                yaw_j = (rng() - 0.5) * 1.1
                idle_p = rng() * math.tau
                idle_r = (0.55 + rng() * 0.45) * (speed / 0.8)
                yaw = face_yaw + yaw_j + math.sin(t * idle_r + idle_p) * 0.22
                h = 1.58 + rng() * 0.24
                col = pal[int(rng() * len(pal)) % len(pal)]
                rng()
                rng()
                extras.append({'id': f'{gid}:{i}', 'kind': 'milling', 'position': [px, py, pz], 'yaw': yaw, 'height': h, 'color': col})
            continue

        if len(pts) < 2:
            c = pts[0] if pts else [0.0, 0.0, -3.2]
            pts = [[c[0] - 4.0, c[1], c[2]], [c[0] + 4.0, c[1], c[2]]]
        segs = []
        total = 0.0
        for k in range(1, len(pts)):
            a, b = pts[k - 1], pts[k]
            dx, dy, dz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
            seg_len = math.hypot(dx, dy, dz)
            if seg_len < 1e-6:
                continue
            segs.append((a, b, seg_len, total, total + seg_len, dx / seg_len, dy / seg_len, dz / seg_len))
            total += seg_len
        if not segs:
            continue
        is_driver = kind == 'drivers'
        v_cycle = ('sedan', 'auto', 'cart')
        veh_mode = g.get('vehicle') or 'mixed'
        for i in range(count):
            j_off = (rng() - 0.5) * (0.06 if is_driver else 0.14)
            l_jit = (rng() - 0.5) * (0.18 if is_driver else 0.32)
            s_scale = (0.9 + rng() * 0.2) if is_driver else (0.86 + rng() * 0.28)
            h = 1.58 + rng() * 0.24
            col = pal[int(rng() * len(pal)) % len(pal)]
            rng()
            rng()
            v = speed * s_scale
            start_d = (((i + 0.5) / count + j_off) % 1.0) * total
            raw_d = start_d + v * t
            if loop == 'pingpong':
                period = total * 2.0
                mod = raw_d % period
                s, dsign = (period - mod, -1.0) if mod > total else (mod, 1.0)
            else:
                s, dsign = raw_d % total, 1.0
            seg = segs[-1]
            for cand in segs:
                if s <= cand[4] + 1e-9:
                    seg = cand
                    break
            a, b, seg_len, c0, _, tx, ty, tz = seg
            local = _cm_clamp01((s - c0) / seg_len) if seg_len > 1e-6 else 0.0
            px = a[0] + (b[0] - a[0]) * local
            py = a[1] + (b[1] - a[1]) * local
            pz = a[2] + (b[2] - a[2]) * local
            hlen = math.hypot(tx, tz)
            rx, rz = (-tz / hlen, tx / hlen) if hlen > 1e-6 else (0.0, 1.0)
            lane_f = 0.0 if count == 1 else ((i % 3) - 1) * 0.36
            lat = _cm_clamp((lane_f + l_jit) * width, -width * 0.5, width * 0.5)
            yaw = math.atan2(dsign * tx, dsign * tz)
            vkind = v_cycle[i % len(v_cycle)] if veh_mode == 'mixed' else veh_mode
            extras.append({
                'id': f'{gid}:{i}', 'kind': kind, 'vehicleKind': vkind,
                'position': [px + rx * lat, py, pz + rz * lat], 'yaw': yaw, 'height': h, 'color': col,
            })
    return extras


crowd_objects = {}
if isinstance(plan.get('crowds'), list) and plan['crowds']:
    for extra in evaluate_crowds_at(plan['crowds'], 0.0):
        eid = extra['id']
        root = bpy.data.objects.new(f"Crowd {eid}", None)
        scene.collection.objects.link(root)
        col_rgb = hex_rgb(extra.get('color'), (0.35, 0.42, 0.5))
        cmat = material(f"CrowdMat_{eid}", col_rgb, roughness=0.78)
        if extra['kind'] == 'drivers':
            vkind = extra.get('vehicleKind', 'sedan')
            if vkind == 'auto':
                add_part_primitive(f"Crowd {eid} body", 'box', (0, 0.05, 0.52), (1.3, 2.35, 0.56), None, cmat).parent = root
                add_part_primitive(f"Crowd {eid} canopy", 'box', (0, 0.25, 1.18), (1.24, 1.72, 0.72), None, material(f"CrowdCanopy_{eid}", (0.83, 0.65, 0.22))).parent = root
            elif vkind == 'cart':
                add_part_primitive(f"Crowd {eid} bed", 'box', (0, 0, 0.68), (1.22, 1.95, 0.24), None, cmat).parent = root
            else:
                add_part_primitive(f"Crowd {eid} body", 'box', (0, 0, 0.56), (1.72, 4.1, 0.52), None, cmat).parent = root
                add_part_primitive(f"Crowd {eid} cabin", 'box', (0, 0.22, 1.04), (1.5, 2.05, 0.48), None, cmat).parent = root
        else:
            sc = (extra.get('height') or 1.7) / 1.72
            add_part_primitive(f"Crowd {eid} legs", 'box', (0, 0, 0.43 * sc), (0.32 * sc, 0.18 * sc, 0.86 * sc), None, material(f"CrowdPants_{eid}", (0.16, 0.19, 0.23))).parent = root
            add_part_primitive(f"Crowd {eid} torso", 'box', (0, 0, 1.13 * sc), (0.38 * sc, 0.22 * sc, 0.54 * sc), None, cmat).parent = root
            add_part_primitive(f"Crowd {eid} head", 'sphere', (0, 0, 1.56 * sc), (0.22 * sc, 0.22 * sc, 0.24 * sc), None, material(f"CrowdSkin_{eid}", (0.78, 0.58, 0.47))).parent = root
        px, py, pz = extra['position']
        root.location = (px, -pz, py)
        root.rotation_euler.z = extra['yaw']
        crowd_objects[eid] = root
# --- background crowds parity end ---


frame = 1
shots_output = []
shot_cameras = []
for index, shot in enumerate(plan['shots']):
    start, end = shot_ranges[index]
    mid = (start + end) // 2
    span = max(1, end - start)
    assigned = next((camera for camera in plan.get('cameras', []) if camera['id'] == shot.get('cameraId')), None)
    staging = shot.get('staging')
    shot_duration = shot['duration'] if _cm_num(shot.get('duration')) and shot['duration'] > 0 else 1.0
    has_speed_curve = bool(shot.get('speedCurve') and shot.get('speedCurve') != 'normal')

    # Animate actors first (with the same remapped time as the camera) so cameraFollow and speedCurve stay in lockstep.
    path_entries = {path['actor']: path for path in shot.get('actorPaths', [])}
    actor_positions_by_frame = {at: [None] * len(characters) for at in range(start, end + 1)}
    for actor_index, (character, x) in enumerate(characters):
        marks = staging.get('actors', []) if staging else []
        puppet_rig = puppets.get(actor_index)
        if actor_index in path_entries:
            entry = path_entries[actor_index]
            keys = entry['keys']
            fall_at = entry.get('fallAt')
            has_y = any(len(k) == 4 for k in keys) or (fall_at is not None)
            fallback_height = marks[actor_index][1] if actor_index < len(marks) else 0.0
            strips, stride = shot_walks.get((actor_index, index), walks.get(actor_index, ([], 0)))
            fallback_pose = puppet_rig['config']['pose'] if puppet_rig else 'auto'
            for at in range(start, end + 1):
                raw_seconds = (at - start) / scene.render.fps
                seconds = remap_time(shot, raw_seconds, shot_duration)
                px, py, pz, heading, walked, speed, falling = actor_at(keys, seconds, fall_at)
                elevation = py if has_y else fallback_height
                actor_positions_by_frame[at][actor_index] = [px, elevation, pz]
                if stride > 0:
                    # Walk speed follows the path: one loop of the clip per stride, so the feet stay planted.
                    for strip, _travel in strips:
                        first, last = strip.action_frame_start, strip.action_frame_end
                        length = last - first
                        strip.use_animated_time = True
                        strip.use_animated_time_cyclic = True
                        strip.strip_time = first + clip_time(0, walked, stride, length)
                        strip.keyframe_insert(data_path='strip_time', frame=at)
                if puppet_rig is not None:
                    pose_state = pose_at(entry, seconds, fallback_pose, POSE_BLEND_SECONDS)
                    apply_puppet_pose(
                        puppet_rig,
                        pose_state['pose'],
                        seconds,
                        walked,
                        speed,
                        falling,
                        at,
                        prev_pose=pose_state['prevPose'],
                        blend=pose_state['blend'],
                    )
                character.location = (px, -pz, elevation)
                character.rotation_euler.z = heading
                character.keyframe_insert(data_path='location', frame=at)
                character.keyframe_insert(data_path='rotation_euler', frame=at)
        elif actor_index < len(marks):
            mark = marks[actor_index]
            a, b, c, dx = mark[:4]
            turn = mark[4] if len(mark) >= 5 else 0
            dz = mark[5] if len(mark) >= 6 else 0
            starts = staging.get('actorStarts')
            heading = starts[actor_index][0] if starts else (math.atan2(dx, dz) if dx or dz else 0.55)
            dist_offset = starts[actor_index][1] if starts else 0.0
            travel_dist = math.hypot(dx, dz)
            move_speed = travel_dist / max(1e-6, shot_duration)
            for at in range(start, end + 1):
                raw_seconds = (at - start) / scene.render.fps
                seconds = remap_time(shot, raw_seconds, shot_duration)
                t = _cm_clamp01(seconds / shot_duration) if has_speed_curve else (at - start) / span
                ex, ey, ez = a + dx * t, b, c + dz * t
                actor_positions_by_frame[at][actor_index] = [ex, ey, ez]
                if puppet_rig is not None:
                    apply_puppet_pose(puppet_rig, puppet_rig['config']['pose'], seconds, dist_offset + travel_dist * t, move_speed, False, at)
                character.location = (ex, -ez, ey)
                character.rotation_euler.z = heading + turn * t
                character.keyframe_insert(data_path='location', frame=at)
                character.keyframe_insert(data_path='rotation_euler', frame=at)
        else:
            moving_dir = shot['characterMovement'] in ('left', 'right', 'forward')
            move_speed = (1.0 / max(1e-6, shot_duration)) if moving_dir else 0.0
            for at in range(start, end + 1):
                raw_seconds = (at - start) / scene.render.fps
                seconds = remap_time(shot, raw_seconds, shot_duration)
                t = _cm_clamp01(seconds / shot_duration) if has_speed_curve else (at - start) / span
                ex = x - t if shot['characterMovement'] == 'left' else (x + t if shot['characterMovement'] == 'right' else x)
                ez = t if shot['characterMovement'] == 'forward' else 0.0
                actor_positions_by_frame[at][actor_index] = [ex, 0.0, ez]
                if puppet_rig is not None:
                    apply_puppet_pose(puppet_rig, puppet_rig['config']['pose'], seconds, t if moving_dir else 0.0, move_speed, False, at)
                if has_speed_curve:
                    character.location = (ex, -ez, 0.0)
                    character.keyframe_insert(data_path='location', frame=at)
            if not has_speed_curve:
                character.location = (x, 0, 0)
                character.keyframe_insert(data_path='location', frame=start)
                if shot['characterMovement'] == 'left': character.location.x -= 1.0
                if shot['characterMovement'] == 'right': character.location.x += 1.0
                if shot['characterMovement'] == 'forward': character.location.y -= 1.0
                character.keyframe_insert(data_path='location', frame=end)

    if crowd_objects and plan.get('crowds'):
        for at in range(start, end + 1):
            raw_seconds = (at - start) / scene.render.fps
            seconds = remap_time(shot, raw_seconds, shot_duration)
            for extra in evaluate_crowds_at(plan['crowds'], seconds):
                cobj = crowd_objects.get(extra['id'])
                if cobj is None:
                    continue
                px, py, pz = extra['position']
                cobj.location = (px, -pz, py)
                cobj.rotation_euler.z = extra['yaw']
                cobj.keyframe_insert(data_path='location', frame=at)
                cobj.keyframe_insert(data_path='rotation_euler', frame=at)

    distance = {'wide': 8.0, 'medium': 5.0, 'close': 3.0}[shot['camera']]
    bpy.ops.object.camera_add(location=(0, -distance, 2.1 if shot['camera'] == 'wide' else 1.75))
    cam = bpy.context.object
    cam.name = 'Shot %02d - %s' % (index + 1, shot['title'])
    cam.data.lens = 35 if shot['camera'] == 'wide' else 50
    has_cinema_camera = bool(
        shot.get('cameraKeys')
        or shot.get('cameraFollow')
        or shot.get('cameraShake')
        or has_speed_curve
        or shot.get('cameraPathMode') == 'smooth'
        or (_cm_num(shot.get('cameraRoll')) and shot.get('cameraRoll') != 0)
        or (assigned and _cm_num(assigned.get('roll')) and assigned.get('roll') != 0)
    )
    if has_cinema_camera:
        cam.data.sensor_fit = 'VERTICAL'
        if assigned:
            cam.name = assigned['name']
            cam.data.clip_start = assigned['near']
            cam.data.clip_end = assigned['far']
        else:
            cam.data.clip_end = max(cam.data.clip_end, 1000.0)
        prev_euler = None
        for at in range(start, end + 1):
            seconds = (at - start) / scene.render.fps
            pos, tgt, fov, roll = camera_at(assigned, shot, seconds, actor_positions_by_frame[at], index)
            cam.data.lens = cam.data.sensor_height / (2 * math.tan(math.radians(fov) / 2))
            cam.location = (pos[0], -pos[2], pos[1])
            aim(cam, (tgt[0], -tgt[2], tgt[1]), prev_euler, roll)
            prev_euler = cam.rotation_euler.copy()
            cam.keyframe_insert(data_path='location', frame=at)
            cam.keyframe_insert(data_path='rotation_euler', frame=at)
            cam.data.keyframe_insert(data_path='lens', frame=at)
    elif assigned or staging:
        position = assigned['position'] if assigned else staging['eye']
        target = assigned['target'] if assigned else staging['target']
        travel = staging['travel'] if staging else ([0, 0, -1] if shot['movement'] == 'push' else [0, 0, 0])
        cam.data.sensor_fit = 'VERTICAL'
        cam.data.lens = cam.data.sensor_height / (2 * math.tan(math.radians(assigned['fov'] if assigned else 50) / 2))
        if assigned:
            cam.name = assigned['name']
            cam.data.clip_start = assigned['near']
            cam.data.clip_end = assigned['far']
        prev_euler = None
        for at in range(start, end + 1):
            t = (at - start) / span
            x, y, z = (v + delta * t for v, delta in zip(position, travel))
            cam.location = (x, -z, y)
            aim(cam, (target[0], -target[2], target[1]), prev_euler)
            prev_euler = cam.rotation_euler.copy()
            cam.keyframe_insert(data_path='location', frame=at)
            cam.keyframe_insert(data_path='rotation_euler', frame=at)
    else:
        aim(cam, (0, 0, 1.1))
        cam.keyframe_insert(data_path='location', frame=start)
        cam.keyframe_insert(data_path='rotation_euler', frame=start)
        if shot['movement'] == 'push': cam.location.y += 1.0
        if shot['movement'] == 'pan': aim(cam, (1.0, 0, 1.1), cam.rotation_euler.copy())
        cam.keyframe_insert(data_path='location', frame=end)
        cam.keyframe_insert(data_path='rotation_euler', frame=end)
    marker = scene.timeline_markers.new('Shot %02d' % (index + 1), frame=start)
    marker.camera = cam
    scene.camera = cam
    # Stills are rendered after the loop, once physics and cloth are baked (#191).
    shot_output = {'start': start, 'end': end, 'frames': ['shot-%02d-%02d.png' % (index + 1, n) for n in (1, 2, 3)]}
    shot_cameras.append((cam, (start, mid, end)))
    if render_motion:
        camera_samples = []
        for at in range(start, end + 1):
            scene.frame_set(at)
            camera_samples.append({
                'frame': at, 'position': list(cam.location),
                'rotationRadiansXYZ': list(cam.rotation_euler), 'lensMm': cam.data.lens,
            })
        shot_output['cameraSamples'] = camera_samples
    shots_output.append(shot_output)
    frame = end + 1

scene.frame_start = 1
scene.frame_end = max(1, frame - 1)
# Physics and cloth: set up and bake before any frame is rendered, so every render plays the same sim.
scene.frame_set(1)  # pick pins and characters at the first frame, with or without --motion
physics_summary = blender_physics.setup(plan, prop_roots, [root for root, _ in characters], floor, scene.frame_end)
blender_physics.bake(1)
for (cam, frames), output in zip(shot_cameras, shots_output):
    scene.camera = cam
    for at, filename in zip(frames, output['frames']):
        scene.frame_set(at)
        scene.render.filepath = os.path.join(output_dir, filename)
        render_safe(scene, write_still=True)
scene.frame_set(1)
scene.camera = next((marker.camera for marker in scene.timeline_markers if marker.camera), scene.camera)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(output_dir, 'scene.blend'))
if render_motion:
    if hasattr(scene.render.image_settings, 'media_type'):
        scene.render.image_settings.media_type = 'VIDEO'
    scene.render.image_settings.file_format = 'FFMPEG'
    scene.render.ffmpeg.format = 'MPEG4'
    scene.render.ffmpeg.codec = 'H264'
    scene.render.filepath = os.path.join(output_dir, 'previs.mp4')
    render_safe(scene, animation=True)

    handoff = {
        'version': 1, 'fps': scene.render.fps, 'coordinates': 'Blender world, Z up',
        'resolution': [scene.render.resolution_x, scene.render.resolution_y],
        'scene': plan['title'], 'motionReference': 'previs.mp4',
        'shots': [],
        'characterMotion': [{ 'name': person['name'], 'clip': person['animation'] }
                            for person in plan['characters'] if person.get('animation')],
        'assetCredits': [prop['credit'] for prop in plan.get('props', []) if prop.get('credit')],
    }
    # Hide actor name FONT / label objects only during clean per-shot motion renders (previews keep labels).
    _hidden_labels = []
    for obj in scene.objects:
        if obj.type == 'FONT' or obj.name.endswith(' - label'):
            _hidden_labels.append((obj, obj.hide_render))
            obj.hide_render = True
    try:
        for index, (shot, output) in enumerate(zip(plan['shots'], shots_output), start=1):
            clip = 'shot-%02d-motion.mp4' % index
            scene.frame_end = output['end']
            scene.frame_start = output['start']
            scene.render.filepath = os.path.join(output_dir, clip)
            render_safe(scene, animation=True)
            draft = shot.get('prompt', '').strip() or '\n'.join(filter(None, [
                plan['location'], plan['style'], shot['action'],
                'Framing: ' + shot['camera'], 'Camera movement: ' + shot['movement'],
                'Stand-in movement: ' + shot['characterMovement'],
            ]))
            handoff['shots'].append({
                'title': shot['title'], 'startFrame': output['start'], 'endFrame': output['end'],
                'firstFrame': output['frames'][0], 'lastFrame': output['frames'][-1],
                'cameraPath': output['cameraSamples'], 'draftPrompt': draft, 'motionReference': clip,
            })
    finally:
        for obj, prev_hide in _hidden_labels:
            obj.hide_render = prev_hide
    with open(os.path.join(output_dir, 'shot-handoff.json'), 'w', encoding='utf-8') as target:
        json.dump(handoff, target, indent=2, ensure_ascii=False)
    with ZipFile(os.path.join(output_dir, 'video-handoff.zip'), 'w') as archive:
        archive.write(os.path.join(output_dir, 'shot-handoff.json'), 'shot-handoff.json')
        archive.write(os.path.join(output_dir, 'previs.mp4'), 'previs.mp4')
        for shot in handoff['shots']:
            for name in (shot['firstFrame'], shot['lastFrame'], shot['motionReference']):
                archive.write(os.path.join(output_dir, name), name)

with open(os.path.join(output_dir, 'renders.json'), 'w', encoding='utf-8') as target:
    json.dump({'shots': shots_output, **({'physics': physics_summary} if physics_summary else {})}, target)
