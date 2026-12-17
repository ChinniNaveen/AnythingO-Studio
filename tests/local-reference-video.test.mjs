import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LOCAL_CONTROL_MODES, LOCAL_EARLY_STOP_DEFAULTS, LOCAL_REFERENCE_MODELS, LOCAL_STRENGTH_RANGE, localComfyAddress, localFrames, localPrompt, localReferenceGraph, promptSections, validateLocalControl } from '../src/local-reference-video.mjs';
import { MANNEQUIN_OVERRIDE_CLAUSE, MUTED_BLOCKOUT_CLAUSE, buildCameraBrief } from '../src/camera-brief.mjs';
import { makeLocalReferenceTake, resolveCameraBriefOptions } from '../electron/local-reference-run.mjs';
import { missingForGraph } from '../electron/photoreal.mjs';

test('H3 lengths snap to 17k+5 frames and stop at the tested 107', () => {
  assert.equal(localFrames(4.5), 107);
  assert.equal(localFrames(10), 107, 'long shots make their first 4.46 s');
  assert.equal(localFrames(3), 56);
  assert.equal(localFrames(1), 22);
  assert.throws(() => localFrames(0.5), /too short/);
});

test('the graph is the one that worked on the PC (16 Nov 2026)', () => {
  const graph = localReferenceGraph({ control: 'preview.mp4', pictures: ['surya.png', 'place.png'], prompt: 'They run.', length: 107 });
  assert.equal(graph.base.inputs.unet_name, 'minimax_h3_ref2va_pruned_int8_convrot.safetensors');
  assert.equal(graph.lora.inputs.lora_name, 'pika_h3_flex_turbo_4step_ref2va_lite_r32.safetensors');
  assert.deepEqual([graph.shift.inputs.shift_video, graph.shift.inputs.shift_audio], [12, 3]);
  assert.deepEqual([graph.edges.inputs.low_threshold, graph.edges.inputs.high_threshold], [0.15, 0.35]);
  assert.equal(graph.patch.inputs.name, LOCAL_REFERENCE_MODELS.control);
  assert.deepEqual(graph.controlled.inputs.model, ['shift', 0]);
  assert.deepEqual(graph.sigmas.inputs.model, ['controlled', 0], 'the scheduler reads the controlled model');
  assert.equal(graph.sigmas.inputs.steps, 4);
  assert.deepEqual(graph.refs.inputs['ref_images.ref_image_0'], ['picture1', 0]);
  assert.deepEqual(graph.refs.inputs['ref_images.ref_image_1'], ['picture2', 0]);
  assert.equal(graph.picture2.inputs.image, 'place.png');
  assert.deepEqual(graph.sample.inputs.latent_image, ['refs', 1]);
  assert.equal(graph.guider.class_type, 'BasicGuider', 'cfg 1, no negative prompt');
  assert.equal(graph.video.inputs.fps, 24);
  assert.deepEqual([graph.refs.inputs.width, graph.refs.inputs.height, graph.refs.inputs.length], [1024, 576, 107]);
  for (const node of Object.values(graph)) {
    for (const value of Object.values(node.inputs)) if (Array.isArray(value)) assert.ok(graph[value[0]], `${value[0]} exists`);
  }
});

test('the graph refuses lengths, sizes and inputs H3 cannot take', () => {
  assert.throws(() => localReferenceGraph({ control: 'a.mp4', prompt: 'x', length: 100 }), /17k\+5/);
  assert.throws(() => localReferenceGraph({ control: 'a.mp4', prompt: 'x', width: 1000 }), /32/);
  assert.throws(() => localReferenceGraph({ control: 'a.mp4', prompt: ' ' }), /Write/);
  assert.throws(() => localReferenceGraph({ prompt: 'x' }), /motion preview/);
  assert.throws(() => localReferenceGraph({ control: 'a.mp4', prompt: 'x', pictures: Array(10).fill('p.png') }), /at most 9/);
});

test('the prompt names every picture and asks to follow the control video', () => {
  const text = localPrompt({ prompt: 'Summary: two men run.', roles: ['Surya: black hoodie', ''] });
  assert.match(text, /^References: <Picture 1> is Surya: black hoodie\. <Picture 2> is the place and colours\. Follow the motion, camera, blocking and timing/);
  assert.match(text, /\nSummary: two men run\.$/);
  assert.match(localPrompt({ prompt: 'x' }), /^References: Follow the motion/);
  assert.throws(() => localPrompt({ prompt: '' }), /Write/);
  const sections = promptSections({ action: 'They sprint across the bridge.', camera: 'eye height', seconds: 4.5 });
  for (const head of ['Summary:', 'Subject:', 'Timeline: 0-1.5s', 'Camera: eye height', 'Style:', 'Audio:', 'Consistency:']) assert.ok(sections.includes(head), head);
});

test('only a ComfyUI on this PC, on any port', () => {
  assert.equal(localComfyAddress('http://127.0.0.1:8189/'), 'http://127.0.0.1:8189');
  assert.equal(localComfyAddress(''), 'http://127.0.0.1:8188');
  assert.equal(localComfyAddress('http://localhost:8188'), 'http://localhost:8188');
  for (const bad of ['https://example.com', 'http://192.168.1.5:8188', 'http://127.0.0.1:8188/x', 'nonsense']) assert.throws(() => localComfyAddress(bad), /this PC|address/);
});

test('missing H3 nodes and model files are named before anything runs', () => {
  const graph = localReferenceGraph({ control: 'a.mp4', pictures: [], prompt: 'x' });
  const info = Object.fromEntries(Object.values(graph).map((node) => [node.class_type, { input: { required: {} } }]));
  delete info.MiniMaxH3FunControlNetApply;
  info.UNETLoader = { input: { required: { unet_name: [['other.safetensors']] } } };
  info.ModelPatchLoader = { input: { required: { name: [['MiniMax-H3-Fun-Control-Union-2.0-pruned_rank8_int8_convrot.safetensors']] } } };
  const problems = missingForGraph(graph, info).join('\n');
  assert.match(problems, /no "MiniMaxH3FunControlNetApply" node\. Install ComfyUI 0\.45 or newer/);
  assert.match(problems, /minimax_h3_ref2va_pruned_int8_convrot\.safetensors/);
  assert.match(problems, /pruned_rank8_int8_comfy\.safetensors/, 'the unconverted WanGP file does not count');
});

test('a take: 24 fps control, pictures uploaded, the right ComfyUI, the video and a record saved', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'local-ref-'));
  const preview = join(folder, 'shot-01-motion.mp4');
  const picture = join(folder, 'surya.png');
  await writeFile(preview, 'video'); await writeFile(picture, 'png');
  const calls = []; const ff = [];
  const fetcher = async (url, options = {}) => {
    calls.push(String(url));
    if (url.endsWith('/upload/image')) return new Response(JSON.stringify({ name: `up-${calls.length}` }));
    if (url.endsWith('/object_info')) {
      const types = Object.values(localReferenceGraph({ control: 'a', pictures: ['p'], prompt: 'x' })).map((node) => node.class_type);
      return new Response(JSON.stringify(Object.fromEntries(types.map((type) => [type, { input: { required: {} } }]))));
    }
    if (url.endsWith('/prompt')) { calls.prompt = JSON.parse(options.body).prompt; return new Response(JSON.stringify({ prompt_id: 'p1' })); }
    if (url.includes('/history/p1')) return new Response(JSON.stringify({ p1: { status: { completed: true }, outputs: { save: { videos: [{ filename: 'take.mp4', subfolder: 'flows', type: 'output' }] } } } }));
    if (url.includes('/view?')) return new Response('mp4bytes');
    return new Response('{}');
  };
  const take = await makeLocalReferenceTake({ video: preview, seconds: 4.5, pictures: [picture], roles: ['Surya'], prompt: 'They run.',
    comfy: 'http://127.0.0.1:8189', folder: join(folder, 'local'), shotIndex: 0 }, { ffmpeg: async (args) => { ff.push(args); await writeFile(args.at(-1), "mp4"); }, fetcher, pollMs: 1 });
  assert.ok(calls.every((url) => url.startsWith('http://127.0.0.1:8189')), 'every call goes to the H3 ComfyUI');
  assert.ok(ff[0].includes('fps=24') && ff[0].includes('107'), 'the preview is resampled to 24 fps, 107 frames');
  assert.equal(calls.prompt.refs.inputs.length, 107);
  assert.match(calls.prompt.refs.inputs.prompt, /<Picture 1> is Surya\./);
  assert.ok(calls.prompt.picture1);
  assert.equal(await readFile(take.video, 'utf8'), 'mp4bytes');
  const record = JSON.parse(await readFile(take.record, 'utf8'));
  assert.equal(record.comfy, 'http://127.0.0.1:8189');
  assert.equal(record.controlMode, 'canny');
  assert.equal(record.strength, 1);
  assert.match(record.route, /Canny/);
  assert.match(record.licence, /MiniMax H3/);
  assert.equal(take.seconds, 4.46);
  assert.match(take.folder, /shot-01-h3-local-v001$/);
});

test('LOCAL_CONTROL_MODES, LOCAL_EARLY_STOP_DEFAULTS, depth graph (no Canny, scaled wire), strength & endPercent validation', () => {
  assert.deepEqual(LOCAL_CONTROL_MODES, {
    canny: { label: 'Edges (Canny)' },
    depth: { label: 'Depth (3D Z-Depth)' },
  });
  assert.ok(Object.isFrozen(LOCAL_CONTROL_MODES));
  assert.deepEqual(LOCAL_EARLY_STOP_DEFAULTS, {
    canny: { strength: 0.78, endPercent: 0.65 },
    depth: { strength: 0.78, endPercent: 0.62 },
  });
  assert.ok(Object.isFrozen(LOCAL_EARLY_STOP_DEFAULTS));
  assert.deepEqual(LOCAL_STRENGTH_RANGE, { min: 0.3, max: 1.0, default: 1.0, step: 0.05 });
  assert.ok(Object.isFrozen(LOCAL_STRENGTH_RANGE));

  const canny = localReferenceGraph({ control: 'preview.mp4', prompt: 'They run.' });
  assert.equal(canny.edges.class_type, 'Canny');
  assert.deepEqual(canny.controlled.inputs.control_video, ['edges', 0]);
  assert.equal(canny.controlled.inputs.strength, 1);
  assert.equal(canny.controlled.inputs.end_percent, 1);

  const depth = localReferenceGraph({
    control: 'depth.mp4',
    pictures: ['surya.png'],
    prompt: 'They run.',
    controlMode: 'depth',
    strength: 0.78,
    endPercent: 0.62,
  });
  assert.equal(depth.edges, undefined, 'depth mode omits Canny edges node');
  assert.ok(!Object.values(depth).some((node) => node.class_type === 'Canny'));
  assert.deepEqual(depth.controlled.inputs.control_video, ['scaled', 0]);
  assert.equal(depth.controlled.inputs.strength, 0.78);
  assert.equal(depth.controlled.inputs.end_percent, 0.62);
  for (const node of Object.values(depth)) {
    for (const value of Object.values(node.inputs)) if (Array.isArray(value)) assert.ok(depth[value[0]], `${value[0]} exists`);
  }

  assert.deepEqual(validateLocalControl(), { controlMode: 'canny', strength: 1, endPercent: 1 });
  assert.deepEqual(validateLocalControl({ controlMode: 'depth', strength: 0.78, endPercent: 0.62 }), {
    controlMode: 'depth',
    strength: 0.78,
    endPercent: 0.62,
  });

  const depthPrompt = localPrompt({ prompt: 'They run.', roles: ['Surya'], controlMode: 'depth' });
  assert.match(depthPrompt, /^References: <Picture 1> is Surya\. Follow the motion, camera, blocking, 3D depth/);
  assert.throws(() => localPrompt({ prompt: 'They run.', controlMode: 'pose' }), /Control guide/);
  assert.throws(() => localReferenceGraph({ control: 'a.mp4', prompt: 'x', controlMode: 'pose' }), /Control guide/);
  assert.throws(() => localReferenceGraph({ control: 'a.mp4', prompt: 'x', controlMode: '' }), /Control guide/);
  for (const badStrength of [0.05, 1.55, NaN, Infinity, '0.8', null]) {
    assert.throws(() => localReferenceGraph({ control: 'a.mp4', prompt: 'x', strength: badStrength }), /Control strength/);
  }
  for (const badEnd of [0.19, 1.05, NaN, Infinity, '0.6', null]) {
    assert.throws(() => localReferenceGraph({ control: 'a.mp4', prompt: 'x', endPercent: badEnd }), /Control end/);
  }
});

test('depth take renders Blender depth frames, packs 24 fps mp4 without resampling video, and writes take.json metadata', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'local-ref-depth-'));
  const blendFile = join(folder, 'scene.blend');
  const picture = join(folder, 'surya.png');
  await writeFile(blendFile, 'blend');
  await writeFile(picture, 'png');

  const events = [];
  const depthCalls = [];
  const ff = [];
  const uploadedNames = [];
  let sentGraph = null;

  const fetcher = async (url, options = {}) => {
    if (url.endsWith('/upload/image')) {
      const name = options.body.get('image')?.name || '';
      uploadedNames.push(name);
      return new Response(JSON.stringify({ name: `up-${uploadedNames.length}-${name}` }));
    }
    if (url.endsWith('/object_info')) {
      const types = Object.values(localReferenceGraph({ control: 'a', pictures: ['p'], prompt: 'x', controlMode: 'depth' })).map((node) => node.class_type);
      return new Response(JSON.stringify(Object.fromEntries(types.map((type) => [type, { input: { required: {} } }]))));
    }
    if (url.endsWith('/prompt')) {
      sentGraph = JSON.parse(options.body).prompt;
      return new Response(JSON.stringify({ prompt_id: 'p-depth' }));
    }
    if (url.includes('/history/p-depth')) {
      return new Response(JSON.stringify({ 'p-depth': { status: { completed: true }, outputs: { save: { videos: [{ filename: 'take.mp4', subfolder: 'flows', type: 'output' }] } } } }));
    }
    if (url.includes('/view?')) return new Response('depth-mp4bytes');
    return new Response('{}');
  };

  const take = await makeLocalReferenceTake(
    {
      seconds: 4.5,
      pictures: [picture],
      roles: ['Surya'],
      prompt: 'They run across the bridge.',
      controlMode: 'depth',
      strength: 0.75,
      blendFile,
      depthNear: 1.5,
      depthFar: 150,
      comfy: 'http://127.0.0.1:8189',
      folder: join(folder, 'local'),
      shotIndex: 1,
    },
    {
      emit: (ev) => events.push(ev),
      renderDepth: async (opts) => {
        depthCalls.push(opts);
        await writeFile(join(opts.out, 'depth_00000.png'), 'png');
      },
      ffmpeg: async (args) => {
        ff.push(args);
        await writeFile(args.at(-1), 'mp4');
      },
      fetcher,
      pollMs: 1,
    }
  );

  assert.equal(events[0]?.stage, 'preparing');
  assert.equal(depthCalls.length, 1);
  assert.deepEqual(depthCalls[0], {
    blendFile,
    shotIndex: 1,
    out: join(take.folder, 'depth-frames'),
    width: 1024,
    height: 576,
    fps: 24,
    near: 1.5,
    far: 150,
  });

  assert.equal(ff.length, 1);
  assert.ok(ff[0].includes('-framerate') && ff[0].includes('24'));
  assert.ok(ff[0].includes(join(take.folder, 'depth-frames', 'depth_%05d.png')));
  assert.equal(ff[0][ff[0].indexOf('-frames:v') + 1], '107');
  assert.equal(ff[0].at(-1), join(take.folder, 'control-depth-24fps.mp4'));
  assert.match(uploadedNames[0], /control-depth-24fps\.mp4$/);

  assert.equal(sentGraph.edges, undefined);
  assert.deepEqual(sentGraph.controlled.inputs.control_video, ['scaled', 0]);
  assert.equal(sentGraph.controlled.inputs.strength, 0.75);
  assert.match(sentGraph.refs.inputs.prompt, /3D depth/);

  const record = JSON.parse(await readFile(take.record, 'utf8'));
  assert.equal(record.controlMode, 'depth');
  assert.equal(record.strength, 0.75);
  assert.match(record.route, /Blender Z-Depth/);
  assert.match(record.steps, /control strength 0\.75/);
  assert.equal(record.blendFile, blendFile);
  assert.equal(await readFile(take.video, 'utf8'), 'depth-mp4bytes');
});

test('makeLocalReferenceTake rejects missing blendFile, missing renderDepth, or invalid controlMode/strength', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'local-ref-err-'));
  const blendFile = join(folder, 'scene.blend');
  await writeFile(blendFile, 'blend');

  await assert.rejects(
    () => makeLocalReferenceTake(
      { seconds: 4.5, prompt: 'Run.', controlMode: 'depth', folder },
      { ffmpeg: async () => {}, renderDepth: async () => {} }
    ),
    /Build the scene in Blender first to use Depth control\./
  );

  await assert.rejects(
    () => makeLocalReferenceTake(
      { seconds: 4.5, prompt: 'Run.', controlMode: 'depth', blendFile, folder },
      { ffmpeg: async () => {} }
    ),
    /Build the scene in Blender first to use Depth control\./
  );

  await assert.rejects(
    () => makeLocalReferenceTake(
      { video: join(folder, 'm.mp4'), seconds: 4.5, prompt: 'Run.', controlMode: 'bad', folder },
      { ffmpeg: async () => {} }
    ),
    /Control guide/
  );

  await assert.rejects(
    () => makeLocalReferenceTake(
      { video: join(folder, 'm.mp4'), seconds: 4.5, prompt: 'Run.', strength: 1.8, folder },
      { ffmpeg: async () => {} }
    ),
    /Control strength/
  );
});

test('localPrompt and promptSections support optional cameraBrief + muted-blockout guidance', () => {
  const scene = {
    characters: [{ name: 'Surya', puppet: { height: 1.76 } }],
    music: { path: 'score.wav', cues: [{ time: 0.5 }, { time: 1.5, label: 'Hit' }] },
    shots: [{
      title: 'Sprint',
      duration: 4,
      cameraKeys: [
        { time: 0, position: [0, 1.6, 8], target: [0, 1.4, 0], fov: 40 },
        { time: 2, position: [0, 1.6, 5], target: [0, 1.4, 0], fov: 40 },
        { time: 4, position: [0, 1.6, 3], target: [0, 1.4, 0], fov: 40 },
      ],
    }],
  };
  const brief = buildCameraBrief(scene, 0);

  const enriched = localPrompt({ prompt: 'Summary: he sprints.', roles: ['Surya'], cameraBrief: brief });
  assert.ok(enriched.includes('0.00-2.00s'));
  assert.ok(enriched.includes('2.00-4.00s'));
  assert.ok(enriched.includes(MANNEQUIN_OVERRIDE_CLAUSE));
  assert.ok(enriched.includes(MUTED_BLOCKOUT_CLAUSE));

  const mutedOnly = localPrompt({ prompt: 'Summary: quiet.', roles: [], hasSeparateAudio: true });
  assert.ok(mutedOnly.includes(MUTED_BLOCKOUT_CLAUSE));

  const sections = promptSections({ action: 'He sprints.', camera: 'eye height', seconds: 4, cameraBrief: brief });
  assert.ok(sections.includes('Timeline: 0.00-2.00s:'));
  assert.ok(sections.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.ok(sections.includes(MANNEQUIN_OVERRIDE_CLAUSE));
});

async function runMockLocalTake(job) {
  const folder = await mkdtemp(join(tmpdir(), 'local-ref-brief-'));
  const preview = join(folder, 'shot-01-motion.mp4');
  const picture = join(folder, 'surya.png');
  await writeFile(preview, 'video');
  await writeFile(picture, 'png');
  let sentPrompt = '';
  const fetcher = async (url, options = {}) => {
    if (url.endsWith('/upload/image')) return new Response(JSON.stringify({ name: 'up-1' }));
    if (url.endsWith('/object_info')) {
      const types = Object.values(localReferenceGraph({ control: 'a', pictures: ['p'], prompt: 'x' })).map((node) => node.class_type);
      return new Response(JSON.stringify(Object.fromEntries(types.map((type) => [type, { input: { required: {} } }]))));
    }
    if (url.endsWith('/prompt')) {
      sentPrompt = JSON.parse(options.body).prompt.refs.inputs.prompt;
      return new Response(JSON.stringify({ prompt_id: 'p1' }));
    }
    if (url.includes('/history/p1')) {
      return new Response(JSON.stringify({ p1: { status: { completed: true }, outputs: { save: { videos: [{ filename: 'take.mp4', subfolder: 'flows', type: 'output' }] } } } }));
    }
    if (url.includes('/view?')) return new Response('mp4bytes');
    return new Response('{}');
  };
  const take = await makeLocalReferenceTake(
    {
      video: preview,
      seconds: 4,
      pictures: [picture],
      roles: ['Surya'],
      comfy: 'http://127.0.0.1:8188',
      folder: join(folder, 'local'),
      shotIndex: 0,
      ...job,
    },
    { ffmpeg: async (args) => { await writeFile(args.at(-1), 'mp4'); }, fetcher, pollMs: 1 }
  );
  const record = JSON.parse(await readFile(take.record, 'utf8'));
  return { take, record, sentPrompt };
}

function briefFixture({ withMusic = true, withActors = true } = {}) {
  const scene = {
    ...(withActors ? { characters: [{ name: 'Surya', puppet: { height: 1.76 } }] } : {}),
    ...(withMusic ? { music: { path: 'score.wav', cues: [{ time: 0.5 }, { time: 2.5, label: 'Drop' }] } } : {}),
    shots: [{
      id: 's1',
      title: 'Bridge Push',
      duration: 4,
      cameraKeys: [
        { time: 0, position: [0, 1.6, 8], target: [0, 1.4, 0], fov: 40 },
        { time: 2, position: [0, 1.6, 5], target: [0, 1.4, 0], fov: 40 },
        { time: 4, position: [0, 1.6, 3], target: [0, 1.4, 0], fov: 40 },
      ],
    }],
  };
  return { scene, brief: buildCameraBrief(scene, 0) };
}

test('makeLocalReferenceTake forwards cameraBrief + audio flags and records take.json sidecar metadata', async () => {
  const { brief } = briefFixture({ withMusic: true, withActors: true });

  const withBrief = await runMockLocalTake({
    prompt: 'He sprints across the bridge.',
    cameraBrief: brief,
    muteBlockoutVideo: true,
    hasSeparateAudio: true,
  });
  assert.ok(withBrief.sentPrompt.includes('0.00-2.00s'));
  assert.ok(withBrief.sentPrompt.includes('2.00-4.00s'));
  assert.ok(withBrief.sentPrompt.includes(MANNEQUIN_OVERRIDE_CLAUSE));
  assert.ok(withBrief.sentPrompt.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.equal(withBrief.record.cameraBriefIncluded, true);
  assert.equal(withBrief.record.muteBlockoutVideo, true);

  const briefOff = await runMockLocalTake({
    prompt: 'He sprints across the bridge.',
    cameraBrief: null,
    muteBlockoutVideo: false,
    hasSeparateAudio: true,
  });
  assert.ok(!briefOff.sentPrompt.includes('Camera Brief'));
  assert.ok(!briefOff.sentPrompt.includes('0.00-2.00s'));
  assert.ok(!briefOff.sentPrompt.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.equal(briefOff.record.cameraBriefIncluded, false);
  assert.equal(briefOff.record.muteBlockoutVideo, false);

  const quiet = briefFixture({ withMusic: false, withActors: false }).brief;
  const quietTake = await runMockLocalTake({
    prompt: 'Empty corridor.',
    cameraBrief: quiet,
    muteBlockoutVideo: false,
    hasSeparateAudio: false,
  });
  assert.ok(quietTake.sentPrompt.includes('0.00-2.00s'));
  assert.ok(!quietTake.sentPrompt.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.equal(quietTake.record.cameraBriefIncluded, true);
  assert.equal(quietTake.record.muteBlockoutVideo, false);
});

test('makeLocalReferenceTake suppresses duplicate pasted camera briefs while preserving muteBlockoutVideo / hasSeparateAudio', async () => {
  const { brief } = briefFixture({ withMusic: true, withActors: true });

  // 1. Pasted full promptBlock already contains "Camera Brief:" -> suppress duplicate injection
  const pastedBlock = await runMockLocalTake({
    prompt: `He sprints.\n\n${brief.promptBlock}`,
    cameraBrief: brief,
  });
  assert.equal(pastedBlock.sentPrompt.match(/0\.00-2\.00s/g)?.length, 1);
  assert.equal(pastedBlock.sentPrompt.match(/Camera Brief:/gi)?.length, 1);
  assert.equal(pastedBlock.record.cameraBriefIncluded, true);
  assert.equal(pastedBlock.record.muteBlockoutVideo, true);

  // 2. Pasted manual "CAMERA BRIEF" text without mute clause still preserves muteBlockoutVideo from brief/hasSeparateAudio
  const pastedHeaderOnly = await runMockLocalTake({
    prompt: 'He sprints.\nCAMERA BRIEF — manual timing notes\n- 0.00-4.00s: push in',
    cameraBrief: brief,
  });
  assert.ok(!pastedHeaderOnly.sentPrompt.includes('2.00-4.00s'), 'auto cameraBrief is suppressed when CAMERA BRIEF is pasted');
  assert.ok(pastedHeaderOnly.sentPrompt.includes(MUTED_BLOCKOUT_CLAUSE), 'muteBlockoutVideo preserved when brief suppressed');
  assert.equal(pastedHeaderOnly.record.cameraBriefIncluded, true);
  assert.equal(pastedHeaderOnly.record.muteBlockoutVideo, true);

  // 3. Matching custom briefText substring (without "CAMERA BRIEF" heading) is suppressed while preserving hasSeparateAudio
  const customBrief = '0.00-2.00s: fast dolly push-in on actor';
  const pastedCustom = await runMockLocalTake({
    prompt: `Action first.\n${customBrief}`,
    cameraBrief: customBrief,
    hasSeparateAudio: true,
  });
  assert.equal(pastedCustom.sentPrompt.match(/fast dolly push-in on actor/g)?.length, 1);
  assert.ok(pastedCustom.sentPrompt.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.equal(pastedCustom.record.cameraBriefIncluded, true);
  assert.equal(pastedCustom.record.muteBlockoutVideo, true);

  // 4. Direct helper unit check: explicit muteBlockoutVideo=false overrides hasSeparateAudio=true
  const opts = resolveCameraBriefOptions({
    prompt: 'Plain prompt',
    cameraBrief: null,
    muteBlockoutVideo: false,
    hasSeparateAudio: true,
  });
  assert.deepEqual(opts, {
    cameraBrief: null,
    muteBlockoutVideo: false,
    hasSeparateAudio: true,
    cameraBriefIncluded: false,
  });
});

test('LocalReferenceVideo.jsx wires default-on camera brief checkbox, shotSummary hint, fillSections, and desktop forwarding', async () => {
  const jsxPath = fileURLToPath(new URL('../src/LocalReferenceVideo.jsx', import.meta.url));
  const source = await readFile(jsxPath, 'utf8');

  const guardIdx = source.indexOf('if (!desktop?.localReferenceVideo) return null;');
  assert.ok(guardIdx > 0);
  assert.doesNotMatch(source.slice(guardIdx), /\buse(State|Effect|Memo|Ref|Callback|LayoutEffect)\s*\(/);
  assert.match(source, /useMemo\(\(\)\s*=>\s*buildCameraBrief\(plan,\s*shotIndex\),\s*\[plan,\s*shotIndex\]\)/);
  assert.match(source, /useState\(true\)/);
  assert.match(source, /fillSections[\s\S]*cameraBrief:\s*includeBrief\s*\?\s*cameraBrief\s*:\s*null[\s\S]*hasSeparateAudio/);
  assert.match(source, /desktop\.localReferenceVideo\([\s\S]*cameraBrief:\s*includeBrief\s*\?\s*cameraBrief\s*:\s*null[\s\S]*muteBlockoutVideo:\s*includeBrief\s*\?\s*Boolean\(cameraBrief\?\.muteBlockoutVideo\)\s*:\s*false[\s\S]*hasSeparateAudio/);

  const bundled = await build({
    entryPoints: [jsxPath],
    bundle: true,
    write: false,
    format: 'esm',
    jsx: 'automatic',
    external: ['react', 'react/jsx-runtime'],
    logLevel: 'silent',
  });
  assert.equal(bundled.errors.length, 0);
  assert.equal(bundled.warnings.length, 0);

  const reactUrl = new URL('../node_modules/react/index.js', import.meta.url).href;
  const jsxRuntimeUrl = new URL('../node_modules/react/jsx-runtime.js', import.meta.url).href;
  const rewritten = bundled.outputFiles[0].text
    .replace(/from\s*["']react["']/g, `from "${reactUrl}"`)
    .replace(/from\s*["']react\/jsx-runtime["']/g, `from "${jsxRuntimeUrl}"`);
  const mod = await import(`data:text/javascript;base64,${Buffer.from(rewritten).toString('base64')}`);
  const LocalReferenceVideo = mod.default;

  const { scene, brief } = briefFixture({ withMusic: true, withActors: true });
  const html = renderToStaticMarkup(React.createElement(LocalReferenceVideo, {
    desktop: { localReferenceVideo: async () => ({}) },
    plan: scene,
    result: { directory: 'D:\\scenes\\out', motionFile: 'D:\\scenes\\out\\motion.mp4' },
    stale: false,
    shotIndex: 0,
    prompt: 'They sprint.',
    onPromptChange: () => {},
    busy: false,
    framed: true,
  }));
  assert.match(html, /Include timed camera brief/);
  assert.match(html, /type="checkbox"[^>]*checked=""/);
  assert.ok(html.includes(brief.shotSummary));
  assert.match(html, /class="hint"[^>]*>[^<]*Bridge Push/);
  assert.match(html, /Control guide/);
  assert.match(html, /Edges \(Canny\)/);
  assert.match(html, /<option value="depth" disabled="">Depth \(3D Z-Depth\)<\/option>/);
  assert.match(html, /Build the scene in Blender first to use Depth \(Blender 3D\)\./);
  assert.match(html, /Control strength/);
  assert.match(html, /type="range"[^>]*min="0\.3"[^>]*max="1"[^>]*step="0\.05"[^>]*value="1"/);
  assert.match(html, />1\.00<\/output>/);
  assert.match(html, /Early-Stop Control End/);
  assert.match(html, /Early-Stop H3/);
  assert.equal((html.match(/<output\b/g) || []).length, 1);

  const htmlWithBlend = renderToStaticMarkup(React.createElement(LocalReferenceVideo, {
    desktop: { localReferenceVideo: async () => ({}) },
    plan: scene,
    result: { directory: 'D:\\scenes\\out', motionFile: 'D:\\scenes\\out\\motion.mp4', blendFile: 'D:\\scenes\\out\\scene.blend' },
    stale: false,
    shotIndex: 0,
    prompt: 'They sprint.',
    onPromptChange: () => {},
    busy: false,
    framed: true,
  }));
  assert.match(htmlWithBlend, /<option value="depth">Depth \(3D Z-Depth\)<\/option>/);

  const htmlWithThreeDepth = renderToStaticMarkup(React.createElement(LocalReferenceVideo, {
    desktop: { localReferenceVideo: async () => ({}) },
    plan: scene,
    result: { directory: 'D:\\scenes\\out', motionFile: 'D:\\scenes\\out\\previs.mp4', depthFile: 'D:\\scenes\\out\\previs-depth.mp4' },
    stale: false,
    shotIndex: 0,
    prompt: 'They sprint.',
    onPromptChange: () => {},
    busy: false,
    framed: true,
  }));
  assert.match(htmlWithThreeDepth, /<option value="depth">Depth \(3D Z-Depth\)<\/option>/);
});

test('makeLocalReferenceTake runs Three.js Z-depth directly (depthFile and sibling shot-XX-depth.mp4) with zero Blender and forwards endPercent', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'local-ref-three-depth-'));
  const motionShot2 = join(folder, 'shot-02-motion.mp4');
  const depthShot2 = join(folder, 'shot-02-depth.mp4');
  const picture = join(folder, 'courier.png');
  await writeFile(motionShot2, 'motion-mp4');
  await writeFile(depthShot2, 'depth-mp4');
  await writeFile(picture, 'png');

  const ff = [];
  let sentGraph = null;
  const fetcher = async (url, options = {}) => {
    if (url.endsWith('/upload/image')) return new Response(JSON.stringify({ name: `up-${Math.random()}` }));
    if (url.endsWith('/object_info')) {
      const types = Object.values(localReferenceGraph({ control: 'a', pictures: ['p'], prompt: 'x', controlMode: 'depth' })).map((node) => node.class_type);
      return new Response(JSON.stringify(Object.fromEntries(types.map((type) => [type, { input: { required: {} } }]))));
    }
    if (url.endsWith('/prompt')) {
      sentGraph = JSON.parse(options.body).prompt;
      return new Response(JSON.stringify({ prompt_id: 'p-three-depth' }));
    }
    if (url.includes('/history/p-three-depth')) {
      return new Response(JSON.stringify({ 'p-three-depth': { status: { completed: true }, outputs: { save: { videos: [{ filename: 'take.mp4', subfolder: 'flows', type: 'output' }] } } } }));
    }
    if (url.includes('/view?')) return new Response('three-depth-take-mp4');
    return new Response('{}');
  };

  // Sibling shot-02-depth.mp4 discovered automatically alongside shot-02-motion.mp4, with NO blendFile or renderDepth
  const take = await makeLocalReferenceTake(
    {
      video: motionShot2,
      seconds: 3,
      pictures: [picture],
      roles: ['Courier'],
      prompt: 'Rooftop leap.',
      controlMode: 'depth',
      strength: 0.78,
      endPercent: 0.62,
      comfy: 'http://127.0.0.1:8189',
      folder: join(folder, 'local'),
      shotIndex: 1,
    },
    {
      ffmpeg: async (args) => {
        ff.push(args);
        await writeFile(args.at(-1), 'mp4');
      },
      fetcher,
      pollMs: 1,
    },
  );

  assert.equal(ff[0][ff[0].indexOf('-i') + 1], depthShot2);
  assert.equal(sentGraph.edges, undefined);
  assert.deepEqual(sentGraph.controlled.inputs.control_video, ['scaled', 0]);
  assert.equal(sentGraph.controlled.inputs.strength, 0.78);
  assert.equal(sentGraph.controlled.inputs.end_percent, 0.62);
  const record = JSON.parse(await readFile(take.record, 'utf8'));
  assert.equal(record.depthFile, depthShot2);
  assert.equal(record.endPercent, 0.62);
  assert.match(record.route, /3D Z-Depth/);
});
