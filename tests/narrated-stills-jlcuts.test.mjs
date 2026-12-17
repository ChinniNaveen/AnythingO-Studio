import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { decodePcm16, measureAudibleSpan, planDialogueTightenCommands } from '../src/audible-span.mjs';
import { buildNarratedStillsEntries, kenBurnsFitForIndex } from '../src/narrated-stills.mjs';
import { edit, newCut } from '../src/cut-model.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';
import { exportCut } from '../electron/cut-render.mjs';

const bundledFfmpeg = path.resolve(
  import.meta.dirname,
  '../node_modules/ffmpeg-static',
  process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg',
);
const FFMPEG = [bundledFfmpeg, 'ffmpeg'].find((file) => {
  try {
    if (file !== 'ffmpeg' && !existsSync(file)) return false;
    execFileSync(file, ['-hide_banner', '-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
});

const runFfmpeg = (args, onStdout, { signal } = {}) =>
  new Promise((resolve, reject) => {
    const child = execFile(FFMPEG, args, { windowsHide: true, maxBuffer: 1 << 26, signal }, (error, _out, stderr) =>
      error ? reject(new Error(String(stderr || error.message).slice(-600))) : resolve(String(stderr || '')),
    );
    if (onStdout) child.stdout.on('data', onStdout);
  });

const probeInfo = async (file) => {
  const text = await new Promise((resolve) =>
    execFile(FFMPEG, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, stderr) => resolve(String(stderr || ''))),
  );
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
  return {
    seconds: m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0,
    audio: /Stream #.*Audio:/.test(text),
    video: /Stream #.*Video:(?![^\n]*attached pic)/.test(text),
  };
};

function makeToneFloat32({ seconds = 2, sampleRate = 16000, activeFrom = 0.5, activeTo = 1.5, amp = 0.4, freq = 320 }) {
  const total = Math.floor(seconds * sampleRate);
  const out = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / sampleRate;
    if (t >= activeFrom && t < activeTo) {
      out[i] = amp * Math.sin(2 * Math.PI * freq * t);
    }
  }
  return out;
}

function floatToInt16(floatSamples) {
  const out = new Int16Array(floatSamples.length);
  for (let i = 0; i < floatSamples.length; i += 1) {
    out[i] = Math.round(Math.max(-1, Math.min(1, floatSamples[i])) * 32767);
  }
  return out;
}

function int16ToBuffer(int16Samples) {
  const buf = Buffer.alloc(int16Samples.length * 2);
  for (let i = 0; i < int16Samples.length; i += 1) {
    buf.writeInt16LE(int16Samples[i], i * 2);
  }
  return buf;
}

test('measureAudibleSpan trims leading/trailing silence identically for Float32Array, Int16Array, and s16le Buffer', () => {
  const sr = 16000;
  const f32 = makeToneFloat32({ seconds: 2, sampleRate: sr, activeFrom: 0.5, activeTo: 1.4 });
  const i16 = floatToInt16(f32);
  const raw = int16ToBuffer(i16);

  // Also test unaligned Uint8Array slice view via decodePcm16.
  const padded = Buffer.concat([Buffer.from([0x7f]), raw]);
  const unaligned = new Uint8Array(padded.buffer, padded.byteOffset + 1, raw.byteLength);

  const spanF32 = measureAudibleSpan(f32, sr, 1);
  const spanI16 = measureAudibleSpan(i16, sr, 1);
  const spanBuf = measureAudibleSpan(raw, sr, 1);
  const spanUnaligned = measureAudibleSpan(decodePcm16(unaligned), sr, 1);

  assert.equal(spanF32.silent, false);
  assert.equal(spanF32.totalSeconds, 2);
  assert.ok(Math.abs(spanF32.start - 0.46) <= 0.025, `expected ~0.46s start, got ${spanF32.start}`);
  assert.ok(Math.abs(spanF32.end - 1.44) <= 0.025, `expected ~1.44s end, got ${spanF32.end}`);
  assert.ok(spanF32.trimmedLead >= 0.43);
  assert.ok(spanF32.trimmedTail >= 0.53);
  assert.deepEqual(spanI16, spanF32);
  assert.deepEqual(spanBuf, spanF32);
  assert.deepEqual(spanUnaligned, spanF32);
});

test('measureAudibleSpan handles silent tracks, stereo max-channel activity, and minSpanSec bounds', () => {
  const sr = 16000;
  const silent = new Float32Array(sr * 1.5);
  assert.deepEqual(measureAudibleSpan(silent, sr, 1), {
    start: 0,
    end: 1.5,
    duration: 1.5,
    totalSeconds: 1.5,
    trimmedLead: 0,
    trimmedTail: 0,
    silent: true,
  });

  // Stereo with energy only in right channel (channel 1) around 0.40-0.42 s -> expands to minSpanSec = 0.2.
  const stereo = new Float32Array(sr * 2);
  for (let f = Math.floor(0.4 * sr); f < Math.floor(0.42 * sr); f += 1) {
    stereo[f * 2 + 1] = 0.5 * Math.sin(2 * Math.PI * 300 * (f / sr));
  }
  const stereoSpan = measureAudibleSpan(stereo, sr, 2);
  assert.equal(stereoSpan.silent, false);
  assert.equal(stereoSpan.totalSeconds, 1);
  assert.ok(stereoSpan.duration >= 0.2, `expected >= 0.2s minSpanSec, got ${stereoSpan.duration}`);
  assert.ok(stereoSpan.start >= 0 && stereoSpan.end <= 1);
  assert.ok(stereoSpan.start <= 0.4 && stereoSpan.end >= 0.42);

  // Short burst right at the end (0.98..1.00 s) clamps safely inside [0, 1].
  const endBurst = makeToneFloat32({ seconds: 1, sampleRate: sr, activeFrom: 0.98, activeTo: 1.0 });
  const endSpan = measureAudibleSpan(endBurst, sr, 1);
  assert.equal(endSpan.end, 1);
  assert.equal(endSpan.start, 0.8);
  assert.equal(endSpan.duration, 0.2);

  // Very short track (< minSpanSec) clamps to totalSeconds without negative start.
  const tiny = makeToneFloat32({ seconds: 0.12, sampleRate: sr, activeFrom: 0.04, activeTo: 0.06 });
  const tinySpan = measureAudibleSpan(tiny, sr, 1);
  assert.equal(tinySpan.start, 0);
  assert.equal(tinySpan.end, 0.12);
  assert.equal(tinySpan.duration, 0.12);
});

test('planDialogueTightenCommands trims silence, tightens J/L cuts cleanly, and applies via cut-model edit()', () => {
  const media = {
    '/f/v1.png': { seconds: 0, audio: false, video: true, still: true },
    '/f/v2.png': { seconds: 0, audio: false, video: true, still: true },
    '/f/v3.png': { seconds: 0, audio: false, video: true, still: true },
    '/f/d1.wav': { seconds: 3, audio: true, video: false },
    '/f/d2.wav': { seconds: 3, audio: true, video: false },
    '/f/d3.wav': { seconds: 3, audio: true, video: false },
  };
  let cut = newCut();
  cut = edit(cut, {
    command: 'batch',
    commands: [
      { command: 'addSequence', lane: 'video', clips: [
        { path: '/f/v1.png', length: 3 },
        { path: '/f/v2.png', length: 3 },
        { path: '/f/v3.png', length: 3 },
      ] },
      { command: 'addItem', lane: 'dialogue', start: 0, path: '/f/d1.wav', follows: 'v1' },
      { command: 'addItem', lane: 'dialogue', start: 3, path: '/f/d2.wav', follows: 'v2' },
      { command: 'addItem', lane: 'dialogue', start: 6.5, path: '/f/d3.wav', follows: 'v3' },
    ],
  }, { media }).cut;

  // Empty when no spans are passed or no IDs match.
  assert.deepEqual(planDialogueTightenCommands(cut, {}), { commands: [], tightenedCount: 0, overlappedCount: 0 });
  assert.deepEqual(planDialogueTightenCommands(cut, { unknown: { start: 0.2, end: 2, totalSeconds: 3, silent: false } }), {
    commands: [],
    tightenedCount: 0,
    overlappedCount: 0,
  });

  const spans = {
    s4: { start: 0.4, end: 2.2, duration: 1.8, totalSeconds: 3, trimmedLead: 0.4, trimmedTail: 0.8, silent: false },
    s5: { start: 0.5, end: 2.5, duration: 2.0, totalSeconds: 3, trimmedLead: 0.5, trimmedTail: 0.5, silent: false },
    s6: { start: 0.3, end: 2.1, duration: 1.8, totalSeconds: 3, trimmedLead: 0.3, trimmedTail: 0.9, silent: false },
  };

  // Without J/L cut overlap: trims only, no moves.
  const trimOnly = planDialogueTightenCommands(cut, spans, { enableJlCut: false });
  assert.equal(trimOnly.tightenedCount, 3);
  assert.equal(trimOnly.overlappedCount, 0);
  assert.ok(trimOnly.commands.every((c) => c.command === 'trim'));

  // With J/L cut overlap: trims + pulls s5 and s6 closer with safe 0.28s overlap.
  const plan = planDialogueTightenCommands(cut, spans);
  assert.equal(plan.tightenedCount, 3);
  assert.equal(plan.overlappedCount, 2);
  assert.equal(plan.commands.length, 5);

  const applied = edit(cut, { command: 'batch', commands: plan.commands }).cut;
  const items = applied.lanes.find((l) => l.id === 'dialogue').items;
  assert.deepEqual(
    items.map((i) => [i.id, i.start, i.in, i.length]),
    [
      ['s4', 0, 0.4, 1.8],
      ['s5', 1.52, 0.5, 2],
      ['s6', 3.24, 0.3, 1.8],
    ],
  );
});

test('planDialogueTightenCommands clamps bounds safely, avoids core-body overlap on short clips, and respects locked lanes', () => {
  const media = {
    '/f/short1.wav': { seconds: 0.35, audio: true, video: false },
    '/f/short2.wav': { seconds: 0.35, audio: true, video: false },
    '/f/edge.wav': { seconds: 1.0, audio: true, video: false },
  };
  let cut = newCut();
  cut = edit(cut, {
    command: 'batch',
    commands: [
      { command: 'addItem', lane: 'dialogue', id: 'a1', start: 0, path: '/f/short1.wav' },
      { command: 'addItem', lane: 'dialogue', id: 'a2', start: 0.35, path: '/f/short2.wav' },
      { command: 'addItem', lane: 'dialogue', id: 'a3', start: 1.5, path: '/f/edge.wav', in: 0.4, length: 0.6 },
    ],
  }, { media }).cut;

  // Test synthetic spans near edge (newIn + 0.2 would exceed totalSeconds without clamping) + short clips.
  const plan = planDialogueTightenCommands(cut, {
    a1: { start: 0, end: 0.35, totalSeconds: 0.35, silent: false },
    a2: { start: 0, end: 0.35, totalSeconds: 0.35, silent: false },
    a3: { start: 0.5, end: 0.55, totalSeconds: 1.0, silent: false },
  });

  const nextCut = edit(cut, { command: 'batch', commands: plan.commands }).cut;
  const items = nextCut.lanes.find((l) => l.id === 'dialogue').items;
  const a1 = items.find((i) => i.id === 'a1');
  const a2 = items.find((i) => i.id === 'a2');
  const a3 = items.find((i) => i.id === 'a3');

  // Short clip a2 must never overlap deeply into a1's core body (kept >= 60% of a1 un-overlapped).
  assert.ok(a2.start >= a1.start + a1.length * 0.6 - 0.001, `a2 started too early at ${a2.start}`);
  assert.ok(a2.start >= 0);
  // Edge-clamped a3 must respect min length 0.2 and stay within sourceLength 1.0.
  assert.ok(a3.in >= 0);
  assert.ok(a3.length >= 0.2);
  assert.ok(a3.in + a3.length <= 1.0 + 1e-6);

  // Locked dialogue lane generates zero commands.
  const lockedCut = edit(cut, { command: 'setLane', lane: 'dialogue', locked: true }).cut;
  assert.deepEqual(
    planDialogueTightenCommands(lockedCut, { a1: { start: 0.1, end: 0.3, totalSeconds: 0.35, silent: false } }),
    { commands: [], tightenedCount: 0, overlappedCount: 0 },
  );
});

test('kenBurnsFitForIndex and buildNarratedStillsEntries skip edit-only shots, alternate Ken Burns, and size to audio', () => {
  assert.deepEqual(kenBurnsFitForIndex(0), { mode: 'custom', x: 0.5, y: 0.5, zoom: 1, end: { x: 0.5, y: 0.5, zoom: 1.12 } });
  assert.deepEqual(kenBurnsFitForIndex(1), { mode: 'custom', x: 0.5, y: 0.5, zoom: 1.12, end: { x: 0.5, y: 0.5, zoom: 1 } });

  const board = {
    shots: [
      { number: '1.1', start: '/f/s1.png', audio: ['/f/l1.wav', '/f/l2.wav'] },
      { number: '1.2', start: '/f/skip.png', note: 'NO RENDER: title card' },
      { number: '1.3', start: '/f/cut.png', mark: 'CUT' },
      { number: '1.4', editOnly: true, start: '/f/ed.png' },
      { number: '1.5', start: '' },
      { number: '1.6', frames: ['/f/s6.png'], duration: 5.5, audio: ['/f/short.wav'] },
    ],
  };

  const { entries, missing } = buildNarratedStillsEntries(board, {
    defaultSeconds: 4,
    audioDurations: { '/f/l1.wav': 2.5, '/f/l2.wav': 3.25, '/f/short.wav': 1.2 },
  });

  assert.deepEqual(missing, ['1.5']);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], {
    shotNumber: '1.1',
    path: '/f/s1.png',
    length: 6.15, // 2.5 + 3.25 + 0.4
    fit: kenBurnsFitForIndex(0),
    audioFiles: ['/f/l1.wav', '/f/l2.wav'],
  });
  assert.deepEqual(entries[1], {
    shotNumber: '1.6',
    path: '/f/s6.png',
    length: 5.5, // shot.duration (5.5) > max(4, 1.2 + 0.4)
    fit: kenBurnsFitForIndex(1),
    audioFiles: ['/f/short.wav'],
  });

  // Verify generated Ken Burns fits pass strict cut-model validation.
  const media = { '/f/s1.png': { seconds: 0, audio: false, video: true, still: true }, '/f/s6.png': { seconds: 0, audio: false, video: true, still: true } };
  const cut = edit(newCut(), {
    command: 'addSequence',
    clips: entries.map((e) => ({ path: e.path, length: e.length, fit: e.fit })),
  }, { media }).cut;
  assert.equal(cut.lanes[0].items.length, 2);
});

test('cut_from_stills and cut_audible_spans work end-to-end with mocked media, boundary checks, and idempotent re-analysis', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-stills-mock-'));
  try {
    const film = path.join(base, 'Film');
    const outside = path.join(base, 'Outside');
    await mkdir(path.join(film, '03-stills'), { recursive: true });
    await mkdir(path.join(film, '05-voice'), { recursive: true });
    await mkdir(outside, { recursive: true });

    const s1 = path.join(film, '03-stills', '1.1.png');
    const s2 = path.join(film, '03-stills', '1.2.png');
    const v1 = path.join(film, '05-voice', 'line1.wav');
    const v2 = path.join(film, '05-voice', 'line2.wav');
    const song = path.join(film, 'theme.mp3');
    const outsideVoice = path.join(outside, 'secret.wav');
    for (const f of [s1, s2, v1, v2, song, outsideVoice]) await writeFile(f, 'x');

    // Empty film (no stills) fails cleanly before making any cut file.
    const emptyTools = createCutTools({
      filmRoot: () => film,
      extraRoots: async () => [],
      info: async () => ({ seconds: 0, audio: false, video: true }),
      ffmpeg: async () => '',
      fontFile: () => 'f',
      readBoard: async () => ({ name: 'Empty', shots: [{ number: '1.1', start: '' }] }),
    });
    await assert.rejects(() => emptyTools.run('cut_from_stills', {}), /This film has no approved stills yet/);
    assert.deepEqual(await readdir(path.join(film, '07-export')).catch(() => []), []);

    const pcmLine1 = int16ToBuffer(floatToInt16(makeToneFloat32({ seconds: 3, sampleRate: 16000, activeFrom: 0.5, activeTo: 2.1 })));
    const pcmLine2 = int16ToBuffer(floatToInt16(makeToneFloat32({ seconds: 3, sampleRate: 16000, activeFrom: 0.4, activeTo: 2.4 })));

    const board = {
      name: 'Lantern',
      shape: 'tall',
      shots: [
        { number: '1.1', start: s1, audio: [v1] },
        { number: '1.2', start: '', audio: [] },
        { number: '1.3', start: s2, note: 'NO RENDER: skip' },
        { number: '1.4', frames: [s2], audio: [v2] },
      ],
    };

    const tools = createCutTools({
      filmRoot: () => film,
      extraRoots: async () => [],
      info: async (f) => (f.endsWith('.mp3') ? { seconds: 45, audio: true, video: false } : { seconds: 3, audio: true, video: false }),
      ffmpeg: async (args) => {
        const input = args[args.indexOf('-i') + 1];
        const output = args.at(-1);
        await writeFile(output, input === v1 ? pcmLine1 : pcmLine2);
        return '';
      },
      fontFile: () => 'f',
      readBoard: async () => board,
      filmMusic: async () => song,
    });

    const made = await tools.run('cut_from_stills', {});
    assert.equal(made.size, '1080x1920');
    assert.deepEqual(made.missing, ['1.2']);
    assert.match(made.note, /Shots without a still image were left out: 1\.2/);

    const videoItems = made.lanes.find((l) => l.lane === 'video').items;
    assert.equal(videoItems.length, 2);
    assert.deepEqual(videoItems[0].fit, kenBurnsFitForIndex(0));
    assert.deepEqual(videoItems[1].fit, kenBurnsFitForIndex(1));
    assert.equal(videoItems[0].length, 4); // max(4, 3 + 0.4)
    assert.equal(videoItems[1].length, 4);

    const dialogueItems = made.lanes.find((l) => l.lane === 'dialogue').items;
    assert.equal(dialogueItems.length, 2);
    assert.equal(dialogueItems[0].start, 0);
    assert.equal(dialogueItems[0].tied_to, videoItems[0].id);
    assert.equal(dialogueItems[1].start, 4);
    assert.equal(dialogueItems[1].tied_to, videoItems[1].id);

    const soundItems = made.lanes.find((l) => l.lane === 'sound').items;
    assert.deepEqual(soundItems.map((i) => [path.basename(i.file), i.start, i.length]), [['theme.mp3', 0, 8]]);

    const { spans } = await tools.run('cut_audible_spans', { cut: made.file });
    const d1 = dialogueItems[0];
    const d2 = dialogueItems[1];
    assert.ok(spans[d1.id].start >= 0.44 && spans[d1.id].start <= 0.48);
    assert.ok(spans[d1.id].end >= 2.12 && spans[d1.id].end <= 2.16);
    assert.ok(spans[d2.id].start >= 0.34 && spans[d2.id].start <= 0.38);

    const loaded = await tools.person('cut_get', { cut: made.file });
    const plan = planDialogueTightenCommands(loaded.data, spans);
    assert.equal(plan.tightenedCount, 2);
    assert.equal(plan.overlappedCount, 1);

    await tools.run('cut_edit', { cut: made.file, edit: { command: 'batch', commands: plan.commands } });

    // Re-running cut_audible_spans + planDialogueTightenCommands after tightening must be idempotent.
    const afterSpans = (await tools.run('cut_audible_spans', { cut: made.file })).spans;
    const afterCut = (await tools.person('cut_get', { cut: made.file })).data;
    const secondPlan = planDialogueTightenCommands(afterCut, afterSpans);
    assert.deepEqual(secondPlan, { commands: [], tightenedCount: 0, overlappedCount: 0 });

    // Security boundary check: agents cannot probe outside dialogue files via cut_audible_spans.
    const extCut = await tools.person('cut_new', { name: 'ext' });
    await tools.person('cut_edit', { cut: extCut.file, edit: { command: 'addItem', lane: 'dialogue', start: 0, path: outsideVoice } });
    await assert.rejects(() => tools.run('cut_audible_spans', { cut: extCut.file }), /outside the folders/i);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('with real ffmpeg: cut_from_stills, cut_audible_spans, J/L tighten, and exportCut produce a valid MP4', { skip: !FFMPEG && 'no ffmpeg on this PC', timeout: 180000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-stills-real-'));
  try {
    const film = path.join(base, 'Film');
    await mkdir(path.join(film, '03-stills'), { recursive: true });
    await mkdir(path.join(film, '05-voice'), { recursive: true });

    const still1 = path.join(film, '03-stills', 's1.png');
    const still2 = path.join(film, '03-stills', 's2.png');
    const voice1 = path.join(film, '05-voice', 'v1.wav');
    const voice2 = path.join(film, '05-voice', 'v2.wav');

    await runFfmpeg(['-y', '-hide_banner', '-f', 'lavfi', '-i', 'color=c=#224488:s=640x360:d=1', '-frames:v', '1', still1]);
    await runFfmpeg(['-y', '-hide_banner', '-f', 'lavfi', '-i', 'color=c=#884422:s=640x360:d=1', '-frames:v', '1', still2]);

    // 0.5 s silence + 1.0 s speech tone + 0.5 s silence = 2.0 s total each.
    const buildVoiceWav = async (outPath, freq) => {
      await runFfmpeg([
        '-y', '-hide_banner',
        '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono:d=0.5',
        '-f', 'lavfi', '-i', `sine=f=${freq}:r=16000:d=1.0`,
        '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono:d=0.5',
        '-filter_complex', '[0:a][1:a][2:a]concat=n=3:v=0:a=1,volume=0.5[a]',
        '-map', '[a]', '-c:a', 'pcm_s16le', outPath,
      ]);
    };
    await buildVoiceWav(voice1, 260);
    await buildVoiceWav(voice2, 340);

    const tools = createCutTools({
      filmRoot: () => film,
      extraRoots: async () => [],
      info: probeInfo,
      ffmpeg: runFfmpeg,
      fontFile: () => '',
      readBoard: async () => ({
        name: 'Storyboard',
        shape: 'wide',
        shots: [
          { number: '1.1', start: still1, audio: [voice1], duration: 2.5 },
          { number: '1.2', start: still2, audio: [voice2], duration: 2.5 },
        ],
      }),
    });

    const made = await tools.run('cut_from_stills', { defaultSeconds: 2.5 });
    const { spans } = await tools.run('cut_audible_spans', { cut: made.file });
    const dialogue = made.lanes.find((l) => l.lane === 'dialogue').items;
    assert.equal(dialogue.length, 2);

    for (const item of dialogue) {
      const span = spans[item.id];
      assert.equal(span.silent, false);
      assert.ok(span.start >= 0.42 && span.start <= 0.52, `expected real ffmpeg lead ~0.46s, got ${span.start}`);
      assert.ok(span.end >= 1.50 && span.end <= 1.58, `expected real ffmpeg end ~1.54s, got ${span.end}`);
    }

    const loaded = await tools.person('cut_get', { cut: made.file });
    const plan = planDialogueTightenCommands(loaded.data, spans);
    assert.equal(plan.tightenedCount, 2);
    assert.equal(plan.overlappedCount, 1);

    const edited = await tools.run('cut_edit', { cut: made.file, edit: { command: 'batch', commands: plan.commands }, full: true });
    const tightenedDialogue = edited.lanes.find((l) => l.lane === 'dialogue').items;
    assert.ok(tightenedDialogue[1].start < tightenedDialogue[0].end, 'J/L cut overlaps dialogue turn cleanly');

    const finalCut = (await tools.person('cut_get', { cut: made.file })).data;
    const mp4 = path.join(base, 'narrated-stills.mp4');
    await exportCut(finalCut, mp4, () => {}, { ffmpeg: runFfmpeg, fontFile: () => '' });
    const exportedInfo = await probeInfo(mp4);
    assert.equal(exportedInfo.video, true);
    assert.equal(exportedInfo.audio, true);
    assert.ok(exportedInfo.seconds >= 4.5 && exportedInfo.seconds <= 5.5);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
