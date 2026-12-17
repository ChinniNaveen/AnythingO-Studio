"""Photoreal handoff from a 3D Studio build: a depth video for Wan Fun-Control, and a check against a reference image.

Run by Flows on a scene.blend that blender_scene.py saved, never on a user's own file:
  blender --background --factory-startup <scene.blend> --python blender_photoreal.py -- <job.json>

job.json:
  {"mode": "depth", "shot": 0, "out": "...", "near": 2, "far": 200, "width": 1280, "height": 720, "fps": 16}
  {"mode": "project", "shot": 0, "out": "...", "reference": "...png", "width": 1280}

Depth follows the recipe in the knowledge base (3d-sets/3d-to-photoreal-video.md): emission from the camera's view Z depth,
inverted (1/z) so `near` and nearer is white and `far` and beyond is black, one fixed range for every frame, no fog or motion
blur, Standard view transform, black world, frames sampled at exactly i/16 s so they line up with the frames Wan makes.
The source scene.blend is never saved over.
"""
import bpy
import json
import math
import os
import sys

args = sys.argv[sys.argv.index('--') + 1:]
with open(args[0], encoding='utf-8') as source:
    job = json.load(source)
with open(os.path.join(os.path.dirname(bpy.data.filepath), 'renders.json'), encoding='utf-8') as source:
    report = json.load(source)

scene = bpy.context.scene
shots = report['shots']
index = int(job['shot'])
if not 0 <= index < len(shots):
    raise ValueError('Shot %d is not in this build.' % (index + 1))
shot = shots[index]
marker = next((m for m in scene.timeline_markers if m.name == 'Shot %02d' % (index + 1)), None)
if not marker or not marker.camera:
    raise ValueError('This build has no camera for shot %d. Build it again.' % (index + 1))
camera = marker.camera
scene.camera = camera
out = job['out']
os.makedirs(out, exist_ok=True)


def use_engine():
    """EEVEE as in the recipe; Cycles where EEVEE can't start (no GPU context, e.g. a server)."""
    wanted = job.get('engine', 'eevee')
    if wanted == 'eevee':
        for name in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
            try:
                scene.render.engine = name
                scene.eevee.taa_render_samples = 8
                return name
            except (TypeError, AttributeError):
                continue
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = int(job.get('samples', 8))
    scene.cycles.use_denoising = False
    scene.cycles.device = 'GPU' if job.get('gpu') else 'CPU'
    return 'CYCLES'


def plain_output(width, height, colour):
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.use_motion_blur = False
    scene.render.film_transparent = False
    scene.render.dither_intensity = 0
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0
    scene.view_settings.gamma = 1
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = colour
    scene.render.image_settings.color_depth = '8'


def black_world():
    world = bpy.data.worlds.new('Flows black')
    world.color = (0, 0, 0)
    if world.node_tree:
        for node in world.node_tree.nodes:
            if node.type == 'BACKGROUND':
                node.inputs['Color'].default_value = (0, 0, 0, 1)
                node.inputs['Strength'].default_value = 0
    scene.world = world


def hide_non_geometry():
    """Labels and other text are previs aids, not set geometry; lights and volumes don't belong in depth either."""
    for obj in scene.objects:
        if obj.type in ('FONT', 'LIGHT', 'VOLUME') or obj.name.endswith(' - label'):
            obj.hide_render = True


def node(tree, kind, location, **values):
    item = tree.nodes.new(kind)
    item.location = location
    for key, value in values.items():
        setattr(item, key, value)
    return item


def math_node(tree, operation, location, a=None, b=None):
    item = node(tree, 'ShaderNodeMath', location, operation=operation)
    item.use_clamp = False
    if a is not None:
        item.inputs[0].default_value = a
    if b is not None:
        item.inputs[1].default_value = b
    return item


def emission_material(name):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    output = node(tree, 'ShaderNodeOutputMaterial', (900, 0))
    emission = node(tree, 'ShaderNodeEmission', (700, 0))
    emission.inputs['Strength'].default_value = 1.0
    tree.links.new(emission.outputs['Emission'], output.inputs['Surface'])
    return mat, tree, emission


def depth_material(near, far):
    mat, tree, emission = emission_material('Flows depth')
    data = node(tree, 'ShaderNodeCameraData', (-600, 0))
    inverse = math_node(tree, 'DIVIDE', (-400, 0), a=1.0)
    tree.links.new(data.outputs['View Z Depth'], inverse.inputs[1])
    shifted = math_node(tree, 'SUBTRACT', (-200, 0), b=1.0 / far)
    tree.links.new(inverse.outputs[0], shifted.inputs[0])
    scaled = math_node(tree, 'MULTIPLY', (0, 0), b=1.0 / (1.0 / near - 1.0 / far))
    scaled.use_clamp = True
    tree.links.new(shifted.outputs[0], scaled.inputs[0])
    tree.links.new(scaled.outputs[0], emission.inputs['Color'])
    return mat


def render_depth():
    near, far = float(job['near']), float(job['far'])
    if not 0 < near < far:
        raise ValueError('The depth range needs 0 < near < far.')
    engine = use_engine()
    plain_output(int(job.get('width', 1280)), int(job.get('height', 720)), 'BW')
    black_world()
    hide_non_geometry()
    bpy.context.view_layer.material_override = depth_material(near, far)
    rate = float(job.get('fps', 16))
    start, end = shot['start'], shot['end']
    seconds = (end - start) / scene.render.fps
    count = int(math.floor(seconds * rate + 1e-6)) + 1
    frames = []
    for i in range(count):
        at = start + (i / rate) * scene.render.fps
        whole = int(math.floor(at))
        scene.frame_set(whole, subframe=at - whole)
        name = 'depth_%05d.png' % i
        scene.render.filepath = os.path.join(out, name)
        bpy.ops.render.render(write_still=True)
        frames.append(name)
    with open(os.path.join(out, 'depth.json'), 'w', encoding='utf-8') as target:
        json.dump({'version': 1, 'shot': index + 1, 'fps': rate, 'near': near, 'far': far, 'engine': engine,
                   'mapping': '1/z: near and nearer white, far and beyond black',
                   'startFrame': start, 'endFrame': end, 'sceneFps': scene.render.fps,
                   'resolution': [scene.render.resolution_x, scene.render.resolution_y], 'frames': frames}, target, indent=2)


def projection_material(projector, image, tan_x, tan_y):
    """The reference image thrown from a fixed copy of the shot camera. Faces it can't reach get flat grey ("no data")."""
    mat, tree, emission = emission_material('Flows reference projection')
    coords = node(tree, 'ShaderNodeTexCoord', (-1400, 0))
    coords.object = projector
    split = node(tree, 'ShaderNodeSeparateXYZ', (-1200, 0))
    tree.links.new(coords.outputs['Object'], split.inputs[0])
    ahead = math_node(tree, 'MULTIPLY', (-1000, -250), b=-1.0)
    tree.links.new(split.outputs['Z'], ahead.inputs[0])

    def axis(socket, half_tan, y):
        ratio = math_node(tree, 'DIVIDE', (-800, y))
        tree.links.new(socket, ratio.inputs[0])
        tree.links.new(ahead.outputs[0], ratio.inputs[1])
        scaled = math_node(tree, 'MULTIPLY_ADD', (-600, y))
        tree.links.new(ratio.outputs[0], scaled.inputs[0])
        scaled.inputs[1].default_value = 0.5 / half_tan
        scaled.inputs[2].default_value = 0.5
        return scaled
    u, v = axis(split.outputs['X'], tan_x, 150), axis(split.outputs['Y'], tan_y, 0)
    uv = node(tree, 'ShaderNodeCombineXYZ', (-400, 50))
    tree.links.new(u.outputs[0], uv.inputs['X'])
    tree.links.new(v.outputs[0], uv.inputs['Y'])
    texture = node(tree, 'ShaderNodeTexImage', (-200, 50), image=image, extension='CLIP', interpolation='Linear')
    tree.links.new(uv.outputs[0], texture.inputs['Vector'])
    in_front = math_node(tree, 'GREATER_THAN', (-200, -250), b=0.0)
    tree.links.new(ahead.outputs[0], in_front.inputs[0])
    seen = math_node(tree, 'MULTIPLY', (0, -200))
    tree.links.new(texture.outputs['Alpha'], seen.inputs[0])
    tree.links.new(in_front.outputs[0], seen.inputs[1])
    mix = node(tree, 'ShaderNodeMix', (300, 0), data_type='RGBA')
    mix.inputs['A'].default_value = (0.18, 0.18, 0.2, 1)
    tree.links.new(seen.outputs[0], mix.inputs['Factor'])
    tree.links.new(texture.outputs['Color'], mix.inputs['B'])
    tree.links.new(mix.outputs['Result'], emission.inputs['Color'])
    return mat


def pixels(path, width, height):
    import numpy
    image = bpy.data.images.load(path, check_existing=False)
    if image.size[0] != width or image.size[1] != height:
        image.scale(width, height)
    data = numpy.empty(width * height * 4, dtype=numpy.float32)
    image.pixels.foreach_get(data)
    return data.reshape(height, width, 4)


def save_pixels(array, path):
    height, width = array.shape[:2]
    image = bpy.data.images.new('Flows compare', width, height, alpha=False)
    image.pixels.foreach_set(array.astype('float32').ravel())
    image.filepath_raw = path
    image.file_format = 'PNG'
    image.save()


def render_projection():
    import numpy
    reference_path = job['reference']
    reference = bpy.data.images.load(reference_path, check_existing=False)
    reference.colorspace_settings.name = 'sRGB'
    ref_w, ref_h = reference.size
    if not ref_w or not ref_h:
        raise ValueError('The reference picture could not be read.')
    width = int(job.get('width', 1280))
    height = max(2, int(round(width * ref_h / ref_w / 2)) * 2)
    scene.frame_set(shot['start'])
    data = camera.data
    data.sensor_fit = 'VERTICAL'
    tan_y = data.sensor_height / (2 * data.lens)
    tan_x = tan_y * width / height
    projector = bpy.data.objects.new('Flows projector', None)
    scene.collection.objects.link(projector)
    projector.matrix_world = camera.matrix_world.copy()
    hide_non_geometry()

    # Clay first: the real 3D with no picture on it, so a projection can't hide wrong geometry.
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'SINGLE'
    scene.display.shading.single_color = (0.8, 0.78, 0.74)
    plain_output(width, height, 'RGB')
    scene.render.filepath = os.path.join(out, 'clay.png')
    bpy.ops.render.render(write_still=True)

    use_engine()
    plain_output(width, height, 'RGB')
    black_world()
    bpy.context.view_layer.material_override = projection_material(projector, reference, tan_x, tan_y)
    scene.render.filepath = os.path.join(out, 'projected.png')
    bpy.ops.render.render(write_still=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, 'projected.blend'), copy=True)

    ref = pixels(reference_path, width, height)
    clay = pixels(os.path.join(out, 'clay.png'), width, height)
    projected = pixels(os.path.join(out, 'projected.png'), width, height)
    overlay = ref * 0.5 + clay * 0.5
    overlay[..., 3] = 1
    save_pixels(overlay, os.path.join(out, 'overlay.png'))
    # Blender rows run bottom to top; panels side by side read left to right either way.
    save_pixels(numpy.concatenate([ref, clay, overlay, projected], axis=1), os.path.join(out, 'compare.png'))
    with open(os.path.join(out, 'match.json'), 'w', encoding='utf-8') as target:
        json.dump({'version': 1, 'shot': index + 1, 'frame': shot['start'], 'reference': reference_path,
                   'resolution': [width, height], 'fovYDegrees': math.degrees(2 * math.atan(tan_y)),
                   'panels': ['reference', 'clay (3D only)', '50% overlay', 'projected'],
                   'files': ['clay.png', 'projected.png', 'overlay.png', 'compare.png', 'projected.blend'],
                   'limits': 'Faces hidden from the shot camera still take pixels (ghosts); only faces outside the frame show grey.'},
                  target, indent=2)


if job['mode'] == 'depth':
    render_depth()
elif job['mode'] == 'project':
    render_projection()
else:
    raise ValueError('Unknown mode: %s' % job['mode'])
