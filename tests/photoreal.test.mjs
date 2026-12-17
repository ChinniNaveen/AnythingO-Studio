import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FUN_CONTROL_MODELS, depthFrameCount, depthRange, funControlGraph, jobOutputs, missingForGraph, mogeGraph, mogeMeasure, planPieces, referenceSetup } from '../electron/photoreal.mjs';
import { makePhotorealVideo, measureReference, nextFree } from '../electron/photoreal-run.mjs';

test('depth range keeps 0 < near < far', () => {
  assert.deepEqual(depthRange({}), { near: 2, far: 200 });
  assert.deepEqual(depthRange({ near: 20, far: 700 }), { near: 20, far: 700 });
  assert.throws(() => depthRange({ near: 0, far: 10 }), /near < far/);
  assert.throws(() => depthRange({ near: 30, far: 20 }), /near < far/);
});

test('depth frames sit at exactly i/16 s of the shot', () => {
  assert.equal(depthFrameCount(1, 48, 24), 32); // 47 frames at 24 fps = 1.958 s
  assert.equal(depthFrameCount(1, 337, 24), 225); // the 14 s drone shot: 225 frames
  assert.equal(depthFrameCount(1, 61, 12), 81); // 5 s at 12 fps
  assert.throws(() => depthFrameCount(5, 4, 24));
});

test('pieces are 4n+1 frames, at most 81, and overlap by one frame', () => {
  assert.deepEqual(planPieces(225), { pieces: [{ start: 0, length: 81 }, { start: 80, length: 81 }, { start: 160, length: 65 }], used: 225, dropped: 0 });
  assert.deepEqual(planPieces(81).pieces, [{ start: 0, length: 81 }]);
  const odd = planPieces(32);
  assert.deepEqual(odd.pieces, [{ start: 0, length: 29 }]);
  assert.equal(odd.dropped, 3);
  for (const count of [5, 50, 81, 82, 83, 161, 162, 400]) {
    const { pieces, used } = planPieces(count);
    assert.ok(used <= count && count - used < 5, `count ${count}`);
    pieces.forEach((piece, i) => {
      assert.equal((piece.length - 1) % 4, 0);
      assert.ok(piece.length <= 81 && piece.length >= 5);
      if (i) assert.equal(piece.start, pieces[i - 1].start + pieces[i - 1].length - 1);
    });
  }
  assert.throws(() => planPieces(4), /at least 5/);
});

const links = (graph) => Object.values(graph).flatMap((node) => Object.values(node.inputs).filter(Array.isArray).map(([id]) => id));

test('Fun-Control graph follows the recipe and only links to its own nodes', () => {
  const graph = funControlGraph({ control: 'depth.mp4', reference: 'look.png', prompt: 'rainy night street', length: 81, prefix: 'shot-01' });
  for (const id of links(graph)) assert.ok(graph[id], `missing node ${id}`);
  assert.equal(graph.high.inputs.unet_name, FUN_CONTROL_MODELS.high);
  assert.equal(graph.control.class_type, 'Wan22FunControlToVideo');
  assert.deepEqual(graph.control.inputs.control_video, ['depthFrames', 0]);
  assert.deepEqual([graph.sampleHigh.inputs.steps, graph.sampleHigh.inputs.end_at_step, graph.sampleLow.inputs.start_at_step], [8, 4, 4]);
  assert.equal(graph.sampleHigh.inputs.noise_seed, 1101);
  assert.equal(graph.shiftHigh.inputs.shift, 8);
  assert.equal(graph.lastFrame.inputs.batch_index, 80);
  assert.equal(graph.control.inputs.start_image, undefined);
  const next = funControlGraph({ control: 'd2.mp4', reference: 'look.png', start: 'last.png', prompt: 'x', length: 65, prefix: 'p2' });
  assert.deepEqual(next.control.inputs.start_image, ['start', 0]);
  assert.throws(() => funControlGraph({ control: 'd', reference: 'r', prompt: 'x', length: 80, prefix: 'p' }), /4n\+1/);
  assert.throws(() => funControlGraph({ control: 'd', reference: 'r', prompt: ' ', length: 81, prefix: 'p' }), /Write what/);
});

test('MoGe graph reports the lens and saves a GLB', () => {
  const graph = mogeGraph({ image: 'ref.png', prefix: 'ref' });
  for (const id of links(graph)) assert.ok(graph[id], `missing node ${id}`);
  assert.equal(graph.lens.inputs.axis, 'vertical');
  const found = mogeMeasure(jobOutputs({ outputs: { fov: { text: ['72.0'] }, focal: { text: ['748.2'] }, saveMesh: { '3d': [{ filename: 'a.glb', subfolder: 'flows/moge', type: 'output' }] } } }));
  assert.equal(found.fovYDegrees, 72);
  assert.equal(found.glb.filename, 'a.glb');
  assert.throws(() => mogeMeasure(jobOutputs({ outputs: {} })), /lens/);
});

test('missing nodes and model files are named in plain words', () => {
  const graph = funControlGraph({ control: 'd.mp4', reference: 'r.png', prompt: 'x', length: 81, prefix: 'p' });
  const info = Object.fromEntries(Object.values(graph).map((node) => [node.class_type, { input: { required: {} } }]));
  assert.deepEqual(missingForGraph(graph, info), []);
  delete info['RIFE VFI'];
  info.UnetLoaderGGUF = { input: { required: { unet_name: [['Wan2.2-I2V-A14B-HighNoise-Q5_K_M.gguf', `sub\\${FUN_CONTROL_MODELS.low}`]] } } };
  const problems = missingForGraph(graph, info);
  assert.equal(problems.length, 2);
  assert.match(problems.join(' '), /Frame-Interpolation/);
  assert.match(problems.join(' '), /HighNoise-Q5_K_M\.gguf. Put it/);
});

test('reference camera and set reproduce the picture from the origin', () => {
  const setup = referenceSetup({ fovYDegrees: 72.04, glbFile: 'C:\\x\\moge.glb', height: 12, scale: 1.11 });
  assert.deepEqual(setup.camera.position, [0, 12, 0]);
  assert.deepEqual(setup.camera.target, [0, 12, -10]);
  assert.equal(setup.camera.fov, 72.04);
  assert.deepEqual(setup.prop.position, [0, 12, 0]);
  assert.deepEqual(setup.prop.scale, [1.11, 1.11, 1.11]);
  assert.equal(referenceSetup({ fovYDegrees: 130, glbFile: 'a.glb' }).camera.fov, 110);
  assert.throws(() => referenceSetup({ fovYDegrees: 50, glbFile: 'a.png' }), /GLB/);
});

test('versions never overwrite', async () => {
  const root = await mkdtemp(join(tmpdir(), 'photoreal-'));
  const first = await nextFree(root, 'take', '.json');
  await writeFile(first, '{}');
  assert.match(await nextFree(root, 'take', '.json'), /take-v002\.json$/);
});

// A stand-in ComfyUI: answers /prompt, /history, /view, /upload/image and /object_info like the real one.
function fakeComfy({ objectInfo = null } = {}) {
  const prompts = []; let n = 0;
  const reply = (body, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body, arrayBuffer: async () => new TextEncoder().encode('bytes').buffer });
  const fetcher = async (url, options = {}) => {
    const path = url.replace('http://comfy', '');
    if (path === '/object_info') return reply(objectInfo ?? new Proxy({}, { get: () => ({ input: { required: {} } }) }));
    if (path === '/upload/image') return reply({ name: options.body.get('image').name, subfolder: '' });
    if (path === '/prompt') { prompts.push(JSON.parse(options.body).prompt); return reply({ prompt_id: `p${++n}` }); }
    if (path.startsWith('/history/')) {
      const id = path.slice(9); const graph = prompts[Number(id.slice(1)) - 1];
      const outputs = graph.save ? { save: { videos: [{ filename: `${id}.mp4` }] }, saveLast: { images: [{ filename: `${id}.png` }] } }
        : { fov: { text: ['72.5'] }, focal: { text: ['700'] }, saveMesh: { '3d': [{ filename: 'm.glb' }] }, saveDepth: { images: [{ filename: 'd.png' }] } };
      return reply({ [id]: { status: { completed: true, status_str: 'success' }, outputs } });
    }
    if (path.startsWith('/view')) return reply({});
    throw new Error('unexpected ' + path);
  };
  return { fetcher, prompts };
}

test('a 225-frame shot runs as three chained pieces and joins with the repeats dropped', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'depth-'));
  const frames = Array.from({ length: 225 }, (_, i) => `depth_${String(i).padStart(5, '0')}.png`);
  await writeFile(join(folder, 'depth.json'), JSON.stringify({ fps: 16, frames }));
  await writeFile(join(folder, 'look.png'), 'png');
  const comfy = fakeComfy();
  const calls = [];
  const ffmpeg = async (args) => { calls.push(args); await writeFile(args.at(-1), 'video'); };
  const updates = [];
  const result = await makePhotorealVideo({ folder, prompt: 'rainy night', look: join(folder, 'look.png') },
    { ffmpeg, fetcher: comfy.fetcher, base: 'http://comfy', pollMs: 1, emit: (u) => updates.push(u) });
  assert.equal(comfy.prompts.length, 3);
  assert.deepEqual(comfy.prompts.map((g) => g.control.inputs.length), [81, 81, 65]);
  assert.equal(comfy.prompts[0].start, undefined);
  assert.match(comfy.prompts[1].start.inputs.image, /piece-01-last\.png$/);
  assert.deepEqual(calls.slice(0, 1).map((a) => [a[a.indexOf('-start_number') + 1], a[a.indexOf('-frames:v') + 1]]), [['0', '81']]);
  const join3 = calls.at(-1);
  assert.match(join3[join3.indexOf('-filter_complex') + 1], /\[1:v\]trim=start_frame=1.*\[2:v\]trim=start_frame=1.*concat=n=3/);
  assert.match(result.video, /photoreal\.mp4$/);
  assert.equal(updates.at(-1).stage, 'done');
  const report = JSON.parse(await readFile(join(result.folder, 'photoreal.json'), 'utf8'));
  assert.equal(report.seed, 1101);
  assert.ok((await readdir(result.folder)).includes('piece-03.mp4'));
});

test('a missing model stops before anything is queued', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'depth-'));
  await writeFile(join(folder, 'depth.json'), JSON.stringify({ fps: 16, frames: Array(81).fill('x.png') }));
  await writeFile(join(folder, 'look.png'), 'png');
  const comfy = fakeComfy({ objectInfo: { UnetLoaderGGUF: { input: { required: { unet_name: [[]] } } } } });
  await assert.rejects(makePhotorealVideo({ folder, prompt: 'x', look: join(folder, 'look.png') },
    { ffmpeg: async (a) => writeFile(a.at(-1), 'v'), fetcher: comfy.fetcher, base: 'http://comfy', pollMs: 1 }), /can't find the model file/);
  assert.equal(comfy.prompts.length, 0);
});

test('MoGe measuring saves the GLB, depth and the lens in a new folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'moge-'));
  await writeFile(join(root, 'master.png'), 'png');
  const comfy = fakeComfy();
  const found = await measureReference(join(root, 'master.png'), root, { fetcher: comfy.fetcher, base: 'http://comfy', pollMs: 1 });
  assert.equal(found.fovYDegrees, 72.5);
  assert.match(found.folder, /reference-match[\\/]master-v001$/);
  assert.deepEqual((await readdir(found.folder)).sort(), ['measure.json', 'moge-depth.png', 'moge.glb']);
  assert.equal(comfy.prompts[0].model.inputs.model_name, 'moge_2_vitl_normal_fp16.safetensors');
});

test('each piece also keeps its raw 16 fps 1280x720 video for a real upscaler', () => {
  const graph = funControlGraph({ control: 'd.mp4', reference: 'look.png', prompt: 'Two people on a platform', length: 81, prefix: 'p1' });
  assert.deepEqual(graph.rawVideo.inputs, { images: ['decode', 0], fps: 16 });
  assert.equal(graph.saveRaw.inputs.video[0], 'rawVideo');
  assert.match(graph.saveRaw.inputs.filename_prefix, /p1-raw720$/);
});
