// Wave 2 verification suite: Hybrid Retiming (<=1.25x audio atempo + video setpts + caption timing scaling),
// real FFmpeg/ffprobe exportCut() duration proof (0 MB VRAM), VoxCPM2 Layer-21 trace + 100 Hz highpass + 10 ms refinement,
// Cut Tools / MCP bridge, check_plan directing_notes, legacy .cut.json compat, and zero-import guards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTempDir } from './helpers/temp-dir.mjs';

import {
  DEFAULT_MAX_AUDIO_TEMPO,
  DEFAULT_MIN_AUDIO_TEMPO,
  buildHybridFitCommands,
  formatAtempoFilter,
  formatVideoSetptsFilter,
  planHybridRetime,
  scaleTimingsBySpeed,
} from '../src/hybrid-retime.mjs';
import {
  VOXCPM2_PATCH_SIZE,
  VOXCPM2_PROBE_LAYER,
  alignVoxcpm2Words,
  buildWordTokenSpans,
  decodeWavPcm,
  extractLayer21WordScores,
  firstOrderHighpass,
  refineWordBoundariesWithAudio,
} from '../src/voxcpm-word-timing.mjs';
import { TIMINGS_VERSION, parseNarrationTimings, timingsPathFor } from '../src/narration-timings.mjs';
import { DESIGN_SCRIPT, writeVoxcpmWordTimings } from '../electron/film-voice.mjs';
import { COMMANDS, cutSummary, edit, newCut, readCut, undo } from '../src/cut-model.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';
import { exportArgs, exportCut } from '../electron/cut-render.mjs';
import { CUT_TOOLS, TOOLS } from '../integrations/agent-plugin/server/tools.mjs';
import { toolWords } from '../electron/film-chat.mjs';
import { registerAgentIpc } from '../electron/ipc/agent.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function findBinary(pkg, name) {
  const win = process.platform === 'win32';
  const candidates = [
    name === 'ffmpeg' ? process.env.FILM_FFMPEG_PATH : null,
    path.join(REPO_ROOT, 'node_modules', pkg, win ? `${name}.exe` : name),
    path.join(REPO_ROOT, 'node_modules', pkg, 'bin', process.platform, process.arch, win ? `${name}.exe` : name),
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  return name;
}

function runCmd(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { windowsHide: true, maxBuffer: 1 << 24, ...opts }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim().slice(-600)));
      else resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function encodeMonoPcm16Wav(samples, sampleRate = 48000) {
  const numFrames = samples.length;
  const dataBytes = numFrames * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < numFrames; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
}

test('Gate 1: planHybridRetime clamps <= 1.25x audio tempo and computes paired video setpts rate', () => {
  const plan = planHybridRetime({
    audioDuration: 6.0,
    targetDuration: 4.0,
    videoDuration: 4.0,
  });

  assert.equal(plan.audioTempo, 1.25);
  assert.equal(plan.adjustedAudioDuration, 4.8);
  assert.ok(Math.abs(plan.videoRate - 4 / 4.8) < 1e-5, `expected videoRate ~0.833333, got ${plan.videoRate}`);
  assert.equal(plan.videoSetpts, 1.2);
  assert.equal(plan.videoSetptsFilter, 'setpts=1.2*PTS');
  assert.equal(plan.atempoFilter, 'atempo=1.25');
  assert.equal(plan.fitsWithinSlot, true);
  assert.equal(plan.overflowSec, 0);
  assert.equal(plan.mode, 'hybrid');

  // Extreme overrun never exceeds 1.25x default clamp
  const extreme = planHybridRetime({ audioDuration: 10.0, targetDuration: 2.0, videoDuration: 2.0 });
  assert.equal(extreme.audioTempo, DEFAULT_MAX_AUDIO_TEMPO);
  assert.ok(extreme.audioTempo <= 1.25);
  assert.equal(extreme.fitsWithinSlot, false);
  assert.equal(extreme.mode, 'overflow');
  assert.ok(extreme.overflowSec > 0);

  // Short speech never drops below 0.90x default clamp
  const undershoot = planHybridRetime({ audioDuration: 1.0, targetDuration: 4.0, videoDuration: 4.0 });
  assert.equal(undershoot.audioTempo, DEFAULT_MIN_AUDIO_TEMPO);
  assert.equal(undershoot.atempoFilter, 'atempo=0.9');

  // Filter helpers
  assert.equal(formatAtempoFilter(1.0), '');
  assert.equal(formatAtempoFilter(2.5), 'atempo=2,atempo=1.25');
  assert.equal(formatVideoSetptsFilter(1.0), '');
  assert.equal(formatVideoSetptsFilter(0.8), 'setpts=1.25*PTS');
});

test('Gate 2: Real FFmpeg end-to-end exportCut() + ffprobe verifies 6.0s speech + 4.0s video -> 4.8s MP4 (0 MB VRAM)', { timeout: 120000 }, async () => {
  const ffmpegPath = findBinary('ffmpeg-static', 'ffmpeg');
  const ffprobePath = findBinary('ffprobe-static', 'ffprobe');
  const ffmpegRunner = (args, onStdout, opts) => new Promise((resolve, reject) => {
    const child = execFile(ffmpegPath, args, { windowsHide: true, maxBuffer: 1 << 24, signal: opts?.signal }, (err, _o, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim().slice(-600)));
      else resolve(String(stderr || ''));
    });
    if (onStdout) child.stdout.on('data', onStdout);
  });

  await withTempDir('studio-hybrid-ffmpeg-', async (dir) => {
    const wav6s = path.join(dir, 'speech-6s.wav');
    const mp4_4s = path.join(dir, 'clip-4s.mp4');
    const outMp4 = path.join(dir, 'hybrid-out.mp4');

    // Pure synthetic audio + video via ffmpeg -f lavfi (0 MB VRAM)
    await runCmd(ffmpegPath, [
      '-hide_banner', '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6',
      '-ac', '1', '-c:a', 'pcm_s16le', wav6s,
    ]);
    await runCmd(ffmpegPath, [
      '-hide_banner', '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=#224488:s=320x180:r=25:d=4',
      '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '18', mp4_4s,
    ]);

    const media = {
      [wav6s]: { seconds: 6, audio: true, video: false },
      [mp4_4s]: { seconds: 4, audio: false, video: true },
    };

    let cut = newCut({ width: 320, height: 180, fps: 25 });
    cut = edit(cut, { command: 'addItem', id: 'v1', lane: 'video', start: 0, path: mp4_4s, length: 4 }, { media }).cut;
    cut = edit(cut, { command: 'addItem', id: 's2', lane: 'dialogue', start: 0, path: wav6s, length: 6, follows: 'v1' }, { media }).cut;

    const soundItem = cut.lanes.find((l) => l.id === 'dialogue').items[0];
    const videoItem = cut.lanes[0].items[0];
    const plan = planHybridRetime({ audioDuration: 6.0, targetDuration: 4.0, videoDuration: 4.0 });
    const commands = buildHybridFitCommands({ soundItem, videoItem, plan });
    assert.equal(commands.length, 2);

    cut = edit(cut, { command: 'batch', commands }).cut;
    await exportCut(cut, outMp4, () => {}, { ffmpeg: ffmpegRunner, fontFile: () => 'font.ttf' }, { encoder: 'libx264' });

    const probe = await runCmd(ffprobePath, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', outMp4]);
    const info = JSON.parse(probe.stdout);
    const dur = Number(info.format?.duration || 0);
    assert.ok(Math.abs(dur - 4.8) <= 0.05, `expected hybrid MP4 duration 4.8s within 0.05s, got ${dur}`);
    assert.ok((info.streams || []).some((s) => s.codec_type === 'audio'), 'expected audio stream in exported MP4');
    assert.ok((info.streams || []).some((s) => s.codec_type === 'video'), 'expected video stream in exported MP4');
  });
});

test('Gate 3: Caption timing scaling + grow/shrink undo safety never violates highlight.times <= item.length', () => {
  const media = {
    '/f/clip.mp4': { seconds: 8, audio: false, video: true },
    '/f/speech.wav': { seconds: 6, audio: true, video: false },
  };

  // Shrink case: 6.0s -> 4.8s (setHighlight emitted BEFORE trim)
  let cut = newCut();
  cut = edit(cut, { command: 'addItem', id: 'v1', lane: 'video', start: 0, path: '/f/clip.mp4', length: 4.0 }, { media }).cut;
  cut = edit(cut, { command: 'addItem', id: 's2', lane: 'dialogue', start: 0, path: '/f/speech.wav', length: 6.0, follows: 'v1' }, { media }).cut;
  cut = edit(cut, {
    command: 'addItem',
    id: 'c3',
    lane: 'caption',
    start: 0,
    length: 6.0,
    text: 'One two three four',
    highlight: { colour: '#FFD400', times: [0, 1.5, 3.0, 4.5] },
  }).cut;

  const shrinkPlan = planHybridRetime({ audioDuration: 6.0, targetDuration: 4.0, videoDuration: 4.0 });
  const shrinkCmds = buildHybridFitCommands({
    soundItem: cut.lanes.find((l) => l.id === 'dialogue').items[0],
    videoItem: cut.lanes[0].items[0],
    captionItem: cut.lanes.find((l) => l.id === 'caption').items[0],
    plan: shrinkPlan,
  });
  const capCmdTypesShrink = shrinkCmds.filter((c) => c.id === 'c3').map((c) => c.command);
  assert.deepEqual(capCmdTypesShrink, ['setHighlight', 'trim'], 'shrinking must emit setHighlight BEFORE trim');

  const shrunk = edit(cut, { command: 'batch', commands: shrinkCmds }).cut;
  const shrunkCap = shrunk.lanes.find((l) => l.id === 'caption').items[0];
  assert.equal(shrunkCap.length, 4.8);
  assert.deepEqual(shrunkCap.highlight.times, [0, 1.2, 2.4, 3.6]);

  const undoneShrink = undo(shrunk).cut;
  const restoredCap = undoneShrink.lanes.find((l) => l.id === 'caption').items[0];
  assert.equal(restoredCap.length, 6.0);
  assert.deepEqual(restoredCap.highlight.times, [0, 1.5, 3.0, 4.5]);
  assert.equal(undoneShrink.lanes.find((l) => l.id === 'dialogue').items[0].speed, 1);
  assert.equal(undoneShrink.lanes[0].items[0].length, 4.0);

  // Grow case: 4.8s (1.25x) -> 6.0s (1.0x) (trim emitted BEFORE setHighlight)
  const growPlan = planHybridRetime({ audioDuration: 6.0, targetDuration: 6.0, videoDuration: 6.0 });
  const growCmds = buildHybridFitCommands({
    soundItem: shrunk.lanes.find((l) => l.id === 'dialogue').items[0],
    videoItem: shrunk.lanes[0].items[0],
    captionItem: shrunkCap,
    plan: growPlan,
  });
  const capCmdTypesGrow = growCmds.filter((c) => c.id === 'c3').map((c) => c.command);
  assert.deepEqual(capCmdTypesGrow, ['trim', 'setHighlight'], 'growing must emit trim BEFORE setHighlight');

  const grown = edit(shrunk, { command: 'batch', commands: growCmds }).cut;
  const grownCap = grown.lanes.find((l) => l.id === 'caption').items[0];
  assert.equal(grownCap.length, 6.0);
  assert.deepEqual(grownCap.highlight.times, [0, 1.5, 3.0, 4.5]);

  const undoneGrow = undo(grown).cut;
  const undoneGrowCap = undoneGrow.lanes.find((l) => l.id === 'caption').items[0];
  assert.equal(undoneGrowCap.length, 4.8);
  assert.deepEqual(undoneGrowCap.highlight.times, [0, 1.2, 2.4, 3.6]);

  // scaleTimingsBySpeed proportionally divides full timings object monotonically
  const scaled = scaleTimingsBySpeed({
    version: TIMINGS_VERSION,
    totalSeconds: 6.0,
    trimBounds: { startSec: 0.25, endSec: 5.75 },
    segments: [{
      index: 0,
      text: 'One two three four',
      start: 0,
      end: 6.0,
      duration: 6.0,
      pauseAfter: 0,
      words: [
        { word: 'One', offset: 0, start: 0, end: 1.5 },
        { word: 'two', offset: 1.5, start: 1.5, end: 3.0 },
        { word: 'three', offset: 3.0, start: 3.0, end: 4.5 },
        { word: 'four', offset: 4.5, start: 4.5, end: 6.0 },
      ],
    }],
  }, 1.25);
  assert.equal(scaled.totalSeconds, 4.8);
  assert.equal(scaled.segments[0].end, 4.8);
  assert.deepEqual(scaled.segments[0].words.map((w) => [w.start, w.end]), [
    [0, 1.2], [1.2, 2.4], [2.4, 3.6], [3.6, 4.8],
  ]);
  assert.deepEqual(scaled.trimBounds, { startSec: 0.2, endSec: 4.6 });
});

test('Gate 4: Synthetic VoxCPM2 Layer-21 trace + prefix skipping + 100 Hz highpass + 10 ms refinement + .timings.json', async () => {
  assert.equal(VOXCPM2_PROBE_LAYER, 21);
  assert.equal(VOXCPM2_PATCH_SIZE, 4);

  // Confirm DESIGN_SCRIPT clears stale prefill/retry buffers cleanly
  assert.match(DESIGN_SCRIPT, /probe_state\["patches"\]\s*=\s*\[\]/);
  assert.match(DESIGN_SCRIPT, /layers\[21\]\.self_attn/);

  const text = 'Alpha beta gamma delta';
  const prefixTokenCount = 2; // leading "(design)" prefix tokens
  const tokenizerOffsets = [
    [0, 0], [0, 0], // prefix tokens
    [0, 5], [6, 10], [11, 16], [17, 22],
  ];

  const spans = buildWordTokenSpans(text, tokenizerOffsets, { prefixTokenCount });
  assert.equal(spans.length, 4);
  assert.deepEqual(spans.map((s) => s.tokenIndices), [[2], [3], [4], [5]]);

  // Build synthetic [P=20, H=4, Q=2, K=6] attention tensor where prefix keys 0..1 stay noisy
  const numPatches = 20;
  const numHeads = 4;
  const queryLen = 2;
  const keyLen = 6;
  const patches = Array.from({ length: numPatches }, (_, p) => {
    const activeWordKey = 2 + Math.min(3, Math.floor(p / 5));
    return Array.from({ length: numHeads }, () => (
      Array.from({ length: queryLen }, () => (
        Array.from({ length: keyLen }, (_, k) => {
          if (k < prefixTokenCount) return 0.7; // strong prefix distraction must be ignored
          return k === activeWordKey ? 0.85 : 0.05;
        })
      ))
    ));
  });

  const dpRes = extractLayer21WordScores({ patches, tokenizerOffsets, text, prefixTokenCount });
  assert.equal(dpRes.words.length, 4);
  assert.ok(Math.abs(dpRes.durationSec - 3.2) < 0.01);
  for (let i = 1; i < dpRes.words.length; i += 1) {
    assert.ok(dpRes.words[i].start >= dpRes.words[i - 1].end - 1e-6);
  }

  // Build synthetic 48 kHz WAV with <100 Hz rumble pad, 4 voiced tone bursts with silence valleys, and silent tail
  const sampleRate = 48000;
  const totalSamples = Math.round(3.2 * sampleRate);
  const pcm = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / sampleRate;
    const rumble = 0.08 * Math.sin(2 * Math.PI * 40 * t); // sub-100 Hz rumble
    const active = (t >= 0.22 && t <= 0.72)
      || (t >= 0.88 && t <= 1.52)
      || (t >= 1.68 && t <= 2.32)
      || (t >= 2.48 && t <= 2.98);
    const speech = active ? 0.65 * Math.sin(2 * Math.PI * 520 * t) : 0;
    pcm[i] = rumble + speech;
  }

  // Verify 100 Hz highpass removes 40 Hz rumble while preserving 520 Hz speech
  const pure40 = Float32Array.from({ length: 4800 }, (_, i) => Math.sin(2 * Math.PI * 40 * (i / sampleRate)));
  const pure520 = Float32Array.from({ length: 4800 }, (_, i) => Math.sin(2 * Math.PI * 520 * (i / sampleRate)));
  const rms = (arr) => Math.sqrt(arr.reduce((s, v) => s + v * v, 0) / arr.length);
  assert.ok(rms(firstOrderHighpass(pure40, sampleRate, 100)) < 0.45 * rms(pure40), '100 Hz highpass must attenuate 40 Hz rumble');
  assert.ok(rms(firstOrderHighpass(pure520, sampleRate, 100)) > 0.90 * rms(pure520), '100 Hz highpass must preserve 520 Hz voice');

  const wavBuffer = encodeMonoPcm16Wav(pcm, sampleRate);
  const decoded = decodeWavPcm(wavBuffer);
  assert.equal(decoded.sampleRate, 48000);
  assert.equal(decoded.channels, 1);

  const trace = {
    layer: 21,
    text,
    tokenizerOffsets,
    prefixTokenCount,
    sampleRate,
    chunkSamples: 1920,
    framesPerPatch: VOXCPM2_PATCH_SIZE,
    patches,
  };
  const aligned = alignVoxcpm2Words({ trace, text, wavBuffer });
  assert.equal(aligned.source, 'voxcpm2-layer21');
  assert.equal(aligned.words.length, 4);
  assert.ok(aligned.trimStartSec >= 0.15 && aligned.trimStartSec <= 0.26, `unexpected trimStartSec ${aligned.trimStartSec}`);
  assert.ok(aligned.trimEndSec >= 2.94 && aligned.trimEndSec <= 3.06, `unexpected trimEndSec ${aligned.trimEndSec}`);
  for (let i = 0; i < aligned.words.length; i += 1) {
    assert.ok(aligned.words[i].end > aligned.words[i].start);
    if (i > 0) assert.ok(aligned.words[i].start >= aligned.words[i - 1].end - 1e-6);
  }

  const refined = refineWordBoundariesWithAudio({ words: dpRes.words, samples: pcm, sampleRate, durationSec: 3.2 });
  assert.equal(refined.words.length, 4);

  // writeVoxcpmWordTimings writes valid <stem>.timings.json (TIMINGS_VERSION = 1)
  await withTempDir('studio-voxcpm-timings-', async (dir) => {
    const wavPath = path.join(dir, 'sample.wav');
    const probePath = path.join(dir, 'sample.probe.json');
    await writeFile(wavPath, wavBuffer);
    await writeFile(probePath, JSON.stringify(trace));

    const written = await writeVoxcpmWordTimings({ wavPath, probePath, text });
    assert.ok(written);
    assert.equal(written.path, timingsPathFor(wavPath));
    const parsed = parseNarrationTimings(await readFile(written.path, 'utf8'));
    assert.equal(parsed.version, TIMINGS_VERSION);
    assert.equal(parsed.timingSource, 'voxcpm2-layer21');
    assert.equal(parsed.probeLayer, 21);
    assert.equal(parsed.segments.length, 1);
    assert.equal(parsed.segments[0].words.length, 4);
    assert.ok(parsed.trimBounds.startSec >= 0.15 && parsed.trimBounds.endSec <= 3.1);
  });
});

test('Gate 5: Legacy .cut.json compatibility, cut_hybrid_retime tool, check_plan directing_notes & zero-import guards', async () => {
  // 1. src/cut-model.mjs zero-import / zero-require check
  const modelSrc = await readFile(path.join(REPO_ROOT, 'src', 'cut-model.mjs'), 'utf8');
  assert.doesNotMatch(modelSrc, /^\s*import\b/m, 'src/cut-model.mjs must have zero imports');
  assert.doesNotMatch(modelSrc, /\brequire\s*\(/, 'src/cut-model.mjs must have zero require() calls');
  assert.ok(COMMANDS.setSpeed);

  // 2. integrations/agent-plugin/server/tools.mjs self-contained & exposes cut_hybrid_retime
  const toolsSrc = await readFile(path.join(REPO_ROOT, 'integrations', 'agent-plugin', 'server', 'tools.mjs'), 'utf8');
  assert.ok(!/from\s+['"]\.\.\/\.\.\/\.\.\/src\/hybrid-retime/.test(toolsSrc), 'tools.mjs must stay self-contained');
  assert.ok(CUT_TOOLS.some((t) => t.name === 'cut_hybrid_retime'));
  assert.ok(TOOLS.some((t) => t.name === 'cut_hybrid_retime'));
  assert.match(TOOLS.find((t) => t.name === 'cut_add_animation').description, /MotionKit/);
  assert.match(TOOLS.find((t) => t.name === 'check_plan').description, /directing_notes/);
  assert.match(TOOLS.find((t) => t.name === 'film_audit').description, /directing_notes/);
  assert.doesNotMatch(toolWords('cut_hybrid_retime'), /_/);

  // 3. Legacy .cut.json loads & summarizes identically
  const legacy = readCut({
    version: 1,
    size: { w: 1920, h: 1080 },
    fps: 30,
    background: '#000000',
    nextId: 3,
    lanes: [
      { id: 'video', kind: 'video', items: [{ id: 'v1', start: 0, length: 4, path: '/f/a.mp4', in: 0, speed: 1, volume: 1, sourceLength: 10, audio: true }] },
      { id: 'sound', kind: 'sound', items: [{ id: 's1', start: 0, length: 4, path: '/f/b.wav', in: 0, speed: 1, volume: 1, sourceLength: 10, audio: true }] },
    ],
  });
  assert.equal(cutSummary(legacy).total, 4);
  const exp = exportArgs(legacy, 'legacy.mp4', { fontFile: () => 'font.ttf', textFile: () => 't.txt' });
  assert.equal(exp.total, 4);

  // 4. cut_hybrid_retime tool end-to-end + cut_undo
  await withTempDir('studio-cut-hybrid-tool-', async (base) => {
    const film = path.join(base, 'Film');
    await mkdir(path.join(film, '06-video'), { recursive: true });
    await mkdir(path.join(film, '05-voice'), { recursive: true });
    const vid = path.join(film, '06-video', 'shot.mp4');
    const wav = path.join(film, '05-voice', 'line.wav');
    await writeFile(vid, 'mp4');
    await writeFile(wav, 'wav');

    const tools = createCutTools({
      filmRoot: () => film,
      extraRoots: async () => [],
      info: async (f) => (f.endsWith('.wav') ? { seconds: 6, audio: true, video: false } : { seconds: 4, audio: false, video: true }),
      ffmpeg: async () => '',
      fontFile: () => 'font.ttf',
      readBoard: async () => ({ shots: [] }),
    });
    assert.ok(tools.names.includes('cut_hybrid_retime'));

    await tools.run('cut_new', { name: 'hybrid' });
    await tools.run('cut_edit', {
      cut: 'hybrid',
      edit: {
        command: 'batch',
        commands: [
          { command: 'addItem', id: 'v1', lane: 'video', start: 0, path: vid, length: 4 },
          { command: 'addItem', id: 's2', lane: 'dialogue', start: 0, path: wav, length: 6, follows: 'v1' },
          { command: 'addItem', id: 'c3', lane: 'caption', start: 0, length: 6, text: 'One two three', highlight: { colour: '#FFD400', times: [0, 2, 4] } },
        ],
      },
    });

    const fitted = await tools.run('cut_hybrid_retime', { cut: 'hybrid' });
    assert.equal(fitted.ok, true);
    assert.equal(fitted.plan.audioTempo, 1.25);
    assert.equal(fitted.plan.adjustedAudioDuration, 4.8);
    assert.ok(Math.abs(fitted.plan.videoRate - 4 / 4.8) < 1e-5);
    assert.equal(fitted.total, 4.8);
    assert.ok(fitted.commandsApplied.length >= 4);
    assert.match(fitted.summary, /1\.25x/);

    const undone = await tools.run('cut_undo', { cut: 'hybrid' });
    assert.equal(undone.total, 6);
    assert.equal(undone.lanes.find((l) => l.lane === 'video').items[0].length, 4);
    assert.equal(undone.lanes.find((l) => l.lane === 'dialogue').items[0].speed, 1);
    assert.deepEqual(undone.lanes.find((l) => l.lane === 'caption').items[0].highlight.times, [0, 2, 4]);
  });

  // 5. electron/ipc/agent.mjs check_plan wires filmDirectingNotes into directing_notes cleanly
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  let capturedAgentRun = null;
  const mockBoard = {
    root: 'D:/mock-film',
    cast: [{ name: 'Arjun' }],
    shots: [
      { id: '1.1', number: '1.1', scene: '1', camera: 'Medium', lighting: 'Lamp from left', characters: 'Arjun', action: 'Arjun waits.', prompt: 'Arjun facing left.' },
      { id: '1.2', number: '1.2', scene: '1', camera: 'Close-up', lighting: 'Lamp from right', characters: 'Arjun', action: 'Arjun reacts.', prompt: 'Arjun facing right.' },
    ],
  };
  const agentFn = {};
  registerAgentIpc({
    app: { getPath: () => '.', getVersion: () => '0.6.291' },
    BrowserWindow: { getAllWindows: () => [] },
    dialog: {},
    ipcMain,
    path,
    fs: { promises: { readFile: async () => '' }, existsSync: () => false },
    crypto: { randomUUID: () => 'uuid' },
    __dirname: path.join(REPO_ROOT, 'electron'),
    requireElectron: (mod) => (mod === './agent-bridge.cjs' ? { createAgentBridge: ({ run }) => { capturedAgentRun = run; return {}; }, spareFolder: () => '' } : {}),
    loadModule: async (m) => (m === './film-board.mjs' ? { readFilmBoard: async () => mockBoard } : {}),
    filmSelection: { root: 'D:/mock-film' },
    projectPlace: () => '',
    state: {},
    fn: agentFn,
  });
  agentFn.agentBridge();
  const checkRes = await capturedAgentRun('check_plan', {}, 'claude');
  assert.equal(checkRes.shots_with_problems, 0);
  assert.deepEqual(checkRes.to_fix, []);
  assert.deepEqual(checkRes.fixed_by_itself, []);
  assert.ok(Array.isArray(checkRes.directing_notes));
  assert.ok(checkRes.directing_notes.some((n) => n.code === '180-degree-line'));
  assert.ok(checkRes.directing_notes.some((n) => n.code === 'light-direction-flip'));
});
