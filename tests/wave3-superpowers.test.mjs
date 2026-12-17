// Wave 3 (0.6.254) TDD unit & integration suite: Daily Creator Superpowers
// 1. Narration timings sidecar + cut_timings security + Editor beats/captions + 3D Studio beat cuts
// 2. MiniMax H3 FL2VA exact first-frame pinning + real ffmpeg-static frame-0 SSIM drift check + comfyGpu.markUsed
// 3. Studio Brain cues across Sound/3D/Chat + 1-click Save to Brain
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { addNarrator, narrate } from '../electron/narrate.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';
import * as lastFrameMod from '../electron/last-frame.mjs';
import * as shotModelMod from '../src/shot-model.mjs';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { runScene } from '../electron/film-scene.mjs';
import { reportLines } from '../src/overnight.mjs';
import { timingsPathFor } from '../src/narration-timings.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const ffmpegPath = createRequire(import.meta.url)('ffmpeg-static');

const runFfmpeg = (args) =>
  new Promise((resolve, reject) =>
    execFile(ffmpegPath, args, { windowsHide: true }, (error, _out, stderr) =>
      error ? reject(new Error(String(stderr || error.message).split(/\r?\n/).slice(-3).join(' '))) : resolve(String(stderr)),
    ),
  );

const audioSeconds = (file) =>
  new Promise((resolve, reject) =>
    execFile(ffmpegPath, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, stderr) => {
      const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(String(stderr));
      if (!m) reject(new Error('no duration'));
      else resolve(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
    }),
  );

const makeTone = (file, secs, freq = 220) =>
  runFfmpeg(['-y', '-hide_banner', '-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=44100:duration=${secs}`, file]);

test('narrate() writes atomic <stem>.timings.json sidecar with measured sentence durations and attaches timingsPath', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'wave3-narrate-'));
  try {
    await makeTone(path.join(dir, 'calm.wav'), 6);
    await addNarrator(
      dir,
      { name: 'Clara', gender: 'f', calm: path.join(dir, 'calm.wav'), calmText: 'Soft evening rain.' },
      { ffmpeg: runFfmpeg, seconds: audioSeconds },
    );
    const result = await narrate(
      dir,
      { narrator: 'Clara', lang: 'en', name: 'Story Intro', script: 'The train arrived at midnight. Run now!' },
      {
        ffmpeg: runFfmpeg,
        seconds: audioSeconds,
        maya: async (job) => {
          for (let i = 0; i < job.lines.length; i += 1) {
            const dur = i === 0 ? 1.2 : 0.8;
            await runFfmpeg([
              '-y', '-hide_banner', '-f', 'lavfi',
              '-i', `sine=frequency=${240 + i * 60}:sample_rate=24000:duration=${dur}`,
              '-ac', '1', '-c:a', 'pcm_s16le', job.lines[i].out,
            ]);
          }
        },
        vc: async ({ pairs }) => {
          for (const [from, to] of pairs) await writeFile(to, await readFile(from));
        },
      },
    );

    const expectedSidecar = timingsPathFor(result.item.file);
    assert.equal(result.item.timingsPath, expectedSidecar);
    assert.equal(result.timingsPath, expectedSidecar);

    const saved = JSON.parse(await readFile(expectedSidecar, 'utf8'));
    assert.equal(saved.version, 1);
    assert.equal(saved.narrator, 'Clara');
    assert.equal(saved.segments.length, 2);
    assert.ok(Math.abs(saved.segments[0].duration - 1.2) < 0.15);
    assert.ok(Math.abs(saved.segments[1].duration - 0.8) < 0.15);
    assert.equal(saved.segments[0].words.length, 5);
    assert.equal(saved.segments[1].words.length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cut_timings reads <stem>.timings.json safely and enforces allowed folder boundary for agents', async () => {
  const filmDir = await mkdtemp(path.join(tmpdir(), 'wave3-cut-film-'));
  const outsideDir = await mkdtemp(path.join(tmpdir(), 'wave3-cut-out-'));
  try {
    const audioIn = path.join(filmDir, 'voice.mp3');
    const sidecarIn = timingsPathFor(audioIn);
    await writeFile(audioIn, 'fake-mp3');
    await writeFile(
      sidecarIn,
      JSON.stringify({
        version: 1,
        narrator: 'Clara',
        lang: 'en',
        audioFile: 'voice.mp3',
        totalSeconds: 2.0,
        segments: [{ index: 0, text: 'Hello world.', start: 0, end: 2.0, duration: 2.0, pauseAfter: 0 }],
      }),
    );

    const outsideAudio = path.join(outsideDir, 'secret.mp3');
    await writeFile(outsideAudio, 'fake');
    await writeFile(timingsPathFor(outsideAudio), JSON.stringify({ version: 1, segments: [] }));

    const tools = createCutTools({
      filmRoot: () => filmDir,
      extraRoots: async () => [],
      info: async () => ({ seconds: 2, audio: true, video: false }),
      ffmpeg: runFfmpeg,
    });

    const got = await tools.person('cut_timings', { path: audioIn });
    assert.equal(got.found, true);
    assert.equal(got.timings.segments.length, 1);
    assert.equal(got.timings.segments[0].words.length, 2);

    const missing = await tools.person('cut_timings', { path: path.join(filmDir, 'no-sidecar.mp3') });
    assert.equal(missing.found, false);
    assert.equal(missing.timings, null);

    // Agent calls outside allowed folders must be refused by isInsideReal boundary.
    await assert.rejects(() => tools.run('cut_timings', { path: outsideAudio }), /outside the folders/i);
  } finally {
    await rm(filmDir, { recursive: true, force: true });
    await rm(outsideDir, { recursive: true, force: true });
  }
});

test('checkFrameZeroDrift measures real CPU ffmpeg SSIM against frame 0 for matching and drifted clips', async () => {
  assert.equal(typeof lastFrameMod.checkFrameZeroDrift, 'function', 'electron/last-frame.mjs must export checkFrameZeroDrift');
  const dir = await mkdtemp(path.join(tmpdir(), 'wave3-ssim-'));
  try {
    const refImg = path.join(dir, 'start.png');
    const sameVid = path.join(dir, 'same.mp4');
    const diffVid = path.join(dir, 'diff.mp4');

    // Generate a textured reference PNG and an identical-start MP4 + a completely different-color MP4.
    await runFfmpeg(['-y', '-hide_banner', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:duration=1:rate=24', '-frames:v', '1', refImg]);
    await runFfmpeg(['-y', '-hide_banner', '-loop', '1', '-i', refImg, '-t', '0.5', '-r', '24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', sameVid]);
    await runFfmpeg(['-y', '-hide_banner', '-f', 'lavfi', '-i', 'color=c=black:size=320x180:duration=0.5:rate=24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', diffVid]);

    const okRes = await lastFrameMod.checkFrameZeroDrift(sameVid, refImg, { ffmpeg: ffmpegPath });
    assert.ok(okRes.ssim && okRes.ssim.all >= 0.90, `identical start should score >= 0.90, got ${JSON.stringify(okRes)}`);
    assert.equal(okRes.drift.level, 'ok');
    assert.equal(okRes.drift.suggestRemake, false);
    assert.equal(okRes.warning, '');

    const driftRes = await lastFrameMod.checkFrameZeroDrift(diffVid, refImg, { ffmpeg: ffmpegPath });
    assert.ok(driftRes.ssim && driftRes.ssim.all < 0.80, `black vs testsrc2 should drift < 0.80, got ${JSON.stringify(driftRes)}`);
    assert.equal(driftRes.drift.level, 'drift');
    assert.equal(driftRes.drift.suggestRemake, true);
    assert.match(driftRes.warning, /frame 0/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('shot-model + film-scene support H3 FL2VA exact first-frame mode and persist frameDrift warnings', async () => {
  assert.equal(typeof shotModelMod.cleanH3Mode, 'function', 'shot-model.mjs must export cleanH3Mode');
  assert.equal(typeof shotModelMod.shotH3Graph, 'function', 'shot-model.mjs must export shotH3Graph');

  const boardOn = { cast: [{ name: 'Maya', image: 'maya.png' }], makers: { h3: 'on' } };
  const exactPick = shotModelMod.pickShotModel(
    { id: '1.1', number: '1.1', scene: '1', characters: 'Maya', videoModel: 'h3-picture', h3Mode: 'fl2va', start: 'start.png' },
    boardOn,
  );
  assert.equal(exactPick.model, 'h3');
  assert.equal(exactPick.h3Mode, 'fl2va');
  assert.equal(exactPick.exactStart, true);

  const missingStart = shotModelMod.pickShotModel(
    { id: '1.1', number: '1.1', scene: '1', characters: 'Maya', videoModel: 'h3-picture', h3Mode: 'fl2va' },
    boardOn,
  );
  assert.match(missingStart.problem || '', /start|picture/i);

  const fl2vaGraph = shotModelMod.shotH3Graph({
    h3Mode: 'fl2va',
    firstFrame: 'start.png',
    lastFrame: 'end.png',
    prompt: 'Wind rustles the trees.',
    width: 1024,
    height: 576,
    length: 107,
    seed: 123,
  });
  assert.equal(fl2vaGraph['9'].class_type, 'MiniMaxH3ImageToVideo');
  assert.deepEqual(fl2vaGraph['9'].inputs.first_frame, ['7', 0]);
  assert.deepEqual(fl2vaGraph['9'].inputs.last_frame, ['8', 0]);

  // End-to-end film-scene run with h3Mode='fl2va' and drifted SSIM -> saves shot.frameDrift on film-board!
  const filmDir = await mkdtemp(path.join(tmpdir(), 'wave3-fl2va-scene-'));
  try {
    const startImg = path.join(filmDir, 'start.png');
    await writeFile(startImg, 'png');
    await writeFile(
      path.join(filmDir, 'flows-storyboard.json'),
      JSON.stringify({
        scenes: [{ scene: '1', title: 'Dock' }],
        cast: [],
        shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Lantern', action: 'Lantern sways in the breeze.', duration: 4 }],
      }),
    );
    await updateFilmDetails(filmDir, { makers: { h3: 'on', h3Licence: 'agreed 2026-11-22' } });
    await updateFilmDetails(filmDir, { shotFrame: { id: '1.1', kind: 'start', file: startImg } });
    await updateFilmDetails(filmDir, { shotDetails: { id: '1.1', videoModel: 'h3-picture', h3Mode: 'fl2va' } });

    const submitted = [];
    const events = [];
    const fetcher = async (url, options) => {
      if (url.endsWith('/prompt')) {
        submitted.push(JSON.parse(options.body).prompt);
        return { ok: true, json: async () => ({ prompt_id: 'p1' }) };
      }
      return {
        ok: true,
        json: async () => ({ p1: { status: { completed: true }, outputs: { 18: { videos: [{ filename: 'out.mp4', subfolder: '', type: 'output' }] } } } }),
      };
    };
    const template = JSON.parse(await readFile(path.join(root, 'src/video-graph.json'), 'utf8'));
    await runScene(filmDir, '1', 'videos', {
      fetcher,
      base: 'http://127.0.0.1:8188',
      pollMs: 1,
      template,
      emit: (e) => events.push(e),
      upload: async (file) => ({ filename: path.basename(file), subfolder: '', type: 'input' }),
      save: async (_url, file) => { await writeFile(file, 'mp4'); return file; },
      checkFrameDrift: async () => ({
        ssim: { all: 0.71, db: 5.4 },
        drift: { level: 'drift', score: 0.71, suggestRemake: true, message: 'Frame 0 drifted noticeably from the starting picture.' },
        warning: 'Frame 0 drifted noticeably from the starting picture.',
      }),
    });

    assert.equal(submitted.length, 1);
    assert.equal(submitted[0]['9'].class_type, 'MiniMaxH3ImageToVideo', 'FL2VA shot must submit MiniMaxH3ImageToVideo');
    const board = await readFilmBoard(filmDir);
    assert.equal(board.shots[0].h3Mode, 'fl2va');
    assert.equal(board.shots[0].frameDrift?.level, 'drift');
    assert.equal(board.shots[0].frameDrift?.suggestRemake, true);
    assert.ok(events.some((e) => /frame 0 drifted/i.test(e.text)), 'run log must surface frame-0 drift warning');

    // Morning report includes driftWarnings cleanly
    const lines = reportLines({
      startedAt: '2026-11-22T01:00:00Z',
      finishedAt: '2026-11-22T02:00:00Z',
      made: { videos: 1 },
      driftWarnings: [{ shot: '1.1', message: 'Frame 0 drifted noticeably.' }],
    });
    assert.ok(lines.some((l) => /frame 0/i.test(l)), `morning report must surface drift warnings: ${lines.join(' | ')}`);
  } finally {
    await rm(filmDir, { recursive: true, force: true });
  }
});

test('Wave 3 wiring invariants: comfyGpu.markUsed in generate-scene-asset, Studio Brain everywhere, Chat Save to Brain, Editor & 3D beat controls', async () => {
  const { readAllMainSources } = await import('./helpers/temp-dir.mjs');
  const mainSrc = readAllMainSources(root);
  const genIdx = mainSrc.indexOf("ipcMain.handle('generate-scene-asset'");
  assert.ok(genIdx >= 0);
  const genBlock = mainSrc.slice(genIdx, genIdx + 600);
  assert.match(genBlock, /comfyGpu\.markUsed\(\)/, 'generate-scene-asset must call comfyGpu.markUsed()');

  const chatSrc = await readFile(path.join(root, 'src/ChatPanel.jsx'), 'utf8');
  assert.match(chatSrc, /Save to Brain/, 'ChatPanel must include 1-click Save to Brain button');
  assert.match(chatSrc, /brainChange/, 'ChatPanel Save to Brain must persist via desktop.brainChange');

  for (const file of ['src/SoundStudio.jsx', 'src/SongMaker.jsx', 'src/FilmMusic.jsx', 'src/PhotorealPanel.jsx', 'src/SceneStudio.jsx']) {
    const src = await readFile(path.join(root, file), 'utf8');
    assert.match(src, /BrainCueBar|brainItemsFor|brainRead/, `${file} must integrate Studio Brain context`);
  }

  const cutSrc = await readFile(path.join(root, 'src/CutEditor.jsx'), 'utf8');
  assert.match(cutSrc, /Auto-captions/, 'CutEditor must wire Auto-captions');
  assert.match(cutSrc, /Find beats/, 'CutEditor must wire Find beats');
  assert.match(cutSrc, /Snap clips to beats/, 'CutEditor must wire Snap clips to beats');

  const sceneMusicSrc = await readFile(path.join(root, 'src/SceneMusic.jsx'), 'utf8');
  assert.match(sceneMusicSrc, /Cut shot at playhead/, 'SceneMusic must wire Cut shot at playhead');
  assert.match(sceneMusicSrc, /Snap shot ends to beats/, 'SceneMusic must wire Snap shot ends to beats');

  const videoMakerSrc = await readFile(path.join(root, 'src/VideoMaker.jsx'), 'utf8');
  assert.match(videoMakerSrc, /Start exactly on my picture/, 'VideoMaker must wire Start exactly on my picture H3 FL2VA toggle');
  assert.match(videoMakerSrc, /buildFl2vaGraph/, 'VideoMaker must wire buildFl2vaGraph');

  const themeCss = await readFile(path.join(root, 'src/studio-theme.css'), 'utf8');
  assert.match(themeCss, /--st-bg:\s*#0b0c10/i, 'studio-theme.css must preserve --st-bg: #0b0c10');
});
