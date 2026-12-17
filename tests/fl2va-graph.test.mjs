import test from 'node:test';
import assert from 'node:assert/strict';
import { TALK_H3_MODELS } from '../src/talk-h3.mjs';
import {
  FL2VA_FPS,
  FL2VA_MODELS,
  PIH3_ADAPTER,
  PIH3_CINEMA_FILTER,
  fl2vaFrames,
  fl2vaSize,
  pih3Size,
  buildFl2vaGraph,
  buildPiH3HdGraph,
  parseFfmpegSsim,
  classifyFrameDrift,
} from '../src/fl2va-graph.mjs';
import {
  H3_MODES,
  H3_MODE_IDS,
  cleanH3Mode,
  isExactH3Mode,
  isPiH3Mode,
  pickShotModel,
  shotH3Graph,
} from '../src/shot-model.mjs';
import { readFileSync } from 'node:fs';
import path from 'node:path';

test('fl2vaFrames and fl2vaSize produce valid 17k+5 lengths and H3 dimensions', () => {
  assert.equal(FL2VA_FPS, 24);
  assert.deepEqual(FL2VA_MODELS, TALK_H3_MODELS);
  for (const sec of [2, 3, 4.5, 5, 6, 10]) {
    const f = fl2vaFrames(sec);
    assert.equal((f - 5) % 17, 0, `${f} must satisfy 17k+5`);
    assert.ok(f >= 22 && f <= 141);
  }
  assert.deepEqual(fl2vaSize('wide'), { width: 1024, height: 576 });
  assert.deepEqual(fl2vaSize('tall'), { width: 576, height: 1024 });
});

test('buildFl2vaGraph reuses TALK_H3_MODELS and MiniMaxH3ImageToVideo with firstFrame and optional lastFrame', () => {
  const firstOnly = buildFl2vaGraph({
    firstFrame: 'flows-instant/start.png',
    prompt: 'Gentle breeze moves the curtains. Sound: soft wind.',
    width: 1024,
    height: 576,
    length: 107,
    seed: 9001,
  });
  assert.equal(firstOnly['1'].inputs.unet_name, TALK_H3_MODELS.base);
  assert.equal(firstOnly['2'].inputs.lora_name, TALK_H3_MODELS.lora);
  assert.equal(firstOnly['4'].inputs.clip_name, TALK_H3_MODELS.textEncoder);
  assert.equal(firstOnly['5'].inputs.vae_name, TALK_H3_MODELS.videoVae);
  assert.equal(firstOnly['6'].inputs.vae_name, TALK_H3_MODELS.audioVae);
  assert.equal(firstOnly['7'].class_type, 'LoadImage');
  assert.equal(firstOnly['7'].inputs.image, 'flows-instant/start.png');
  assert.equal(firstOnly['9'].class_type, 'MiniMaxH3ImageToVideo');
  assert.deepEqual(firstOnly['9'].inputs.first_frame, ['7', 0]);
  assert.equal(firstOnly['9'].inputs.last_frame, undefined);

  const firstAndLast = buildFl2vaGraph({
    firstFrame: 'start.png',
    lastFrame: 'end.png',
    prompt: 'Camera pushes toward the lamp.',
    width: 576,
    height: 1024,
    length: 90,
    seed: 42,
  });
  assert.equal(firstAndLast['8'].class_type, 'LoadImage');
  assert.equal(firstAndLast['8'].inputs.image, 'end.png');
  assert.deepEqual(firstAndLast['9'].inputs.first_frame, ['7', 0]);
  assert.deepEqual(firstAndLast['9'].inputs.last_frame, ['8', 0]);
  assert.equal(firstAndLast['17'].inputs.fps, 24);

  assert.throws(() => buildFl2vaGraph({ firstFrame: '' }), /first frame/i);
  assert.throws(() => buildFl2vaGraph({ firstFrame: 'a.png', length: 80 }), /17k\+5/);
});

test('parseFfmpegSsim and classifyFrameDrift report plain-words frame-0 drift', () => {
  const parsed = parseFfmpegSsim('[Parsed_ssim_2 @ 0x1] SSIM Y:0.961234 (14.11) U:0.980100 (17.01) V:0.979000 (16.78) All:0.968500 (15.02)');
  assert.ok(parsed);
  assert.equal(parsed.all, 0.9685);
  assert.equal(parsed.y, 0.961234);
  assert.equal(parsed.db, 15.02);
  assert.equal(parseFfmpegSsim('no ssim here'), null);

  const ok = classifyFrameDrift(0.95);
  assert.equal(ok.level, 'ok');
  assert.equal(ok.suggestRemake, false);

  const mild = classifyFrameDrift(0.86);
  assert.equal(mild.level, 'mild');
  assert.equal(mild.suggestRemake, false);

  const drift = classifyFrameDrift(0.71);
  assert.equal(drift.level, 'drift');
  assert.equal(drift.suggestRemake, true);
  assert.match(drift.message, /frame 0/i);

  const unknown = classifyFrameDrift(null);
  assert.equal(unknown.level, 'unknown');
});

test('buildPiH3HdGraph uses Load LakonLab Adapter, dense attention, pi-Flow Scheduler, Lanczos scale, and 1280x736 / 736x1280', () => {
  assert.deepEqual(pih3Size('wide'), { width: 1280, height: 736 });
  assert.deepEqual(pih3Size('tall'), { width: 736, height: 1280 });
  assert.deepEqual(pih3Size('vertical'), { width: 736, height: 1280 });
  assert.match(PIH3_CINEMA_FILTER, /cas=strength=0\.28/);
  assert.match(PIH3_CINEMA_FILTER, /noise=/);

  const g = buildPiH3HdGraph({
    firstFrame: 'start.png',
    lastFrame: 'end.png',
    prompt: 'Surya sprints across the burning bridge in real-time.',
    ...pih3Size('wide'),
    length: fl2vaFrames(5),
    seed: 12345,
  });
  assert.equal(g['1'].inputs.unet_name, TALK_H3_MODELS.base);
  assert.equal(g['2'].class_type, 'Load LakonLab Adapter');
  assert.equal(g['2'].inputs.adapter_name, PIH3_ADAPTER);
  assert.equal(g['2'].inputs.adapter_strength, 1.0);
  assert.equal(g['3'].class_type, 'MiniMaxH3SigmaShift');
  assert.equal(g['3'].inputs.shift_video, 12);
  assert.equal(g['3'].inputs.shift_audio, 3);
  assert.equal(g['7s'].class_type, 'ImageScale');
  assert.equal(g['7s'].inputs.upscale_method, 'lanczos');
  assert.equal(g['7s'].inputs.width, 1280);
  assert.equal(g['7s'].inputs.height, 736);
  assert.deepEqual(g['9'].inputs.first_frame, ['7s', 0]);
  assert.deepEqual(g['9'].inputs.last_frame, ['8s', 0]);
  assert.equal(g['9'].inputs.length, 124);
  assert.equal(g['13'].class_type, 'pi-Flow Scheduler');
  assert.equal(g['13'].inputs.steps, 4);
  assert.equal(g['13'].inputs.min_raw_t, 0.0);
  assert.equal(g['13'].inputs.max_raw_t, 1.0);
  assert.equal(g['13'].inputs.final_step_size_scale, 0.5);
  // Dense attention: no BlockSparseAttention / sol-attn node
  assert.ok(!Object.values(g).some((n) => n.class_type === 'BlockSparseAttention'));
});

test('H3_MODES, cleanH3Mode, pickShotModel, shotH3Graph and UI dropdowns wire pih3-hd and pih3-hd-35mm', () => {
  assert.deepEqual(H3_MODE_IDS, ['ref2va', 'fl2va', 'pih3-hd', 'pih3-hd-35mm']);
  assert.equal(cleanH3Mode('pih3-hd'), 'pih3-hd');
  assert.equal(cleanH3Mode('pih3-hd-35mm'), 'pih3-hd-35mm');
  assert.equal(cleanH3Mode('unknown-mode'), 'ref2va');
  assert.equal(isExactH3Mode('pih3-hd'), true);
  assert.equal(isExactH3Mode('pih3-hd-35mm'), true);
  assert.equal(isExactH3Mode('ref2va'), false);
  assert.equal(isPiH3Mode('pih3-hd'), true);
  assert.equal(isPiH3Mode('pih3-hd-35mm'), true);
  assert.equal(isPiH3Mode('fl2va'), false);
  assert.ok(H3_MODES['pih3-hd-35mm'].label.includes('35mm'));

  const board = { cast: [{ name: 'Surya', image: 'surya.png' }], makers: { h3: 'on' } };
  const picked = pickShotModel({ id: '1.1', videoModel: 'h3-picture', h3Mode: 'pih3-hd-35mm', start: 'start.png' }, board);
  assert.equal(picked.model, 'h3');
  assert.equal(picked.h3Mode, 'pih3-hd-35mm');
  assert.equal(picked.exactStart, true);
  assert.match(picked.why, /pi-H3 1\.5 HD \+ 35mm Cinema/);

  const graph = shotH3Graph({ h3Mode: 'pih3-hd-35mm', firstFrame: 'start.png', prompt: 'Bridge sprint.' });
  assert.equal(graph['2'].class_type, 'Load LakonLab Adapter');
  assert.equal(graph['13'].class_type, 'pi-Flow Scheduler');
  assert.equal(graph['9'].inputs.width, 1280);
  assert.equal(graph['9'].inputs.height, 736);
  assert.equal(graph['9'].inputs.length, 124);

  const root = path.resolve(import.meta.dirname, '..');
  const videoMakerSrc = readFileSync(path.join(root, 'src', 'VideoMaker.jsx'), 'utf8');
  const shotChooserSrc = readFileSync(path.join(root, 'src', 'ShotChooser.jsx'), 'utf8');
  assert.match(videoMakerSrc, /className="h3-mode-select"/, 'VideoMaker must render built-in H3 engine dropdown');
  assert.match(videoMakerSrc, /buildPiH3HdGraph/, 'VideoMaker must wire buildPiH3HdGraph');
  assert.match(videoMakerSrc, /pageVideoFinishCinema/, 'VideoMaker must wire 35mm cinema finish');
  assert.match(shotChooserSrc, /className="h3-mode-select"/, 'ShotChooser must render built-in H3 engine dropdown');
});
