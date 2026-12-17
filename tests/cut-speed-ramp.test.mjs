// Studio Cut Stage 2 (0.6.289): Smooth keyframed speed ramps — math, model, undo/redo, split, packaging & real FFmpeg/ffprobe proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTempDir } from './helpers/temp-dir.mjs';
import {
  COMMANDS, SPEED_RAMP_PRESETS, SPEED_RAMP_PRESET_IDS,
  commandSchemas, cutSummary, duckRanges, edit, newCut, rampAverageSpeed, rampSourceOffset, rampSpeedAt, readCut, redo, soundLevel, splitSpeedRamp, undo,
} from '../src/cut-model.mjs';
import {
  SPEED_RAMP_LOOKS, evaluateRampCurve, hasSpeedRamp, instantSpeedAt, isRampedAudioMuted, outputDurationForRamp, rampStats, sourceTimeAt, speedRampAudioGraph, speedRampVideoFilter,
} from '../src/cut-speed-ramp.mjs';
import { playbackSpeedAt, sourceTime, swapTakeCommand } from '../src/cut-preview.mjs';
import { exportArgs, exportCut, frameArgs, frameAt } from '../electron/cut-render.mjs';
import { CUT_TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const textIo = { fontFile: () => 'font.ttf', textFile: () => 'text.txt' };
const graphOf = (args) => args[args.indexOf('-filter_complex') + 1];
const media = {
  '/f/a.mp4': { seconds: 10, audio: true, video: true },
  '/f/b.mp4': { seconds: 5, audio: true, video: true },
  '/f/pic.png': { seconds: 0, audio: false, video: true, still: true },
  '/f/song.mp3': { seconds: 30, audio: true, video: false },
};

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
      else resolve({ stdout, stderr: String(stderr || '') });
    });
  });
}

async function sampleLuma(ffmpegPath, file, seekSec = null) {
  const seekArgs = seekSec === null ? [] : ['-ss', String(seekSec)];
  const { stdout } = await runCmd(
    ffmpegPath,
    ['-hide_banner', '-v', 'error', ...seekArgs, '-i', file, '-frames:v', '1', '-vf', 'crop=1:1:80:45,format=rgb24', '-f', 'rawvideo', '-'],
    { encoding: 'buffer' },
  );
  return stdout[0];
}

test('packaging & standalone guards: cut-model.mjs has zero imports and package.json ships cut-speed-ramp.mjs', async () => {
  const modelSrc = await readFile(path.join(REPO_ROOT, 'src', 'cut-model.mjs'), 'utf8');
  assert.doesNotMatch(modelSrc, /^\s*import\s+/m, 'src/cut-model.mjs must import nothing (ships standalone in extraResources)');

  const pkg = JSON.parse(await readFile(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.build.files.includes('src/cut-speed-ramp.mjs'), 'package.json build.files must include src/cut-speed-ramp.mjs');
  assert.ok(
    pkg.build.extraResources.some((r) => r.from === 'src/cut-speed-ramp.mjs' && r.to === 'agent-plugin/server/cut-speed-ramp.mjs'),
    'package.json build.extraResources must include src/cut-speed-ramp.mjs',
  );
});

test('legacy .cut.json compatibility: constant-speed clips omit speedRamp and emit unchanged FFmpeg setpts', () => {
  let cut = newCut({ width: 1280, height: 720 });
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 0, path: '/f/a.mp4', length: 4, speed: 1.5 }, { media }).cut;
  const parsed = readCut(JSON.parse(JSON.stringify(cut)));
  const item = parsed.lanes[0].items[0];
  assert.equal(item.speedRamp, undefined);
  assert.equal(hasSpeedRamp(item), false);
  assert.equal(cutSummary(parsed).lanes[0].items[0].speedRamp, undefined);
  assert.equal(sourceTime(item, 2), 3);
  assert.equal(playbackSpeedAt(item, 2), 1.5);

  const exp = exportArgs(parsed, 'out.mp4', textIo);
  const g = graphOf(exp.args);
  assert.match(g, /setpts=\(PTS-STARTPTS\)\/1\.5,fps=30/);
  assert.doesNotMatch(g, /if\(lt\(/, 'legacy constant-speed clips must not emit speed-ramp tree expressions');
});

test('closed-form speed-ramp math: strict monotonicity, quadrature parity, round-trip duration & scrub determinism', () => {
  assert.equal(SPEED_RAMP_LOOKS.length, 6);
  assert.equal(SPEED_RAMP_PRESET_IDS.length, 5);

  const cases = [
    ...SPEED_RAMP_PRESET_IDS.map((id) => ({ name: id, points: SPEED_RAMP_PRESETS[id].points })),
    {
      name: 'mixed-linear-smooth',
      points: [
        { at: 0, speed: 0.25, ease: 'linear' },
        { at: 0.4, speed: 3.5, ease: 'smooth' },
        { at: 0.8, speed: 0.5, ease: 'linear' },
        { at: 1, speed: 2.0, ease: 'smooth' },
      ],
    },
  ];

  for (const ramp of cases) {
    const outLen = 4.0;
    let prev = -1;
    for (let i = 0; i <= 200; i += 1) {
      const t = (outLen * i) / 200;
      const s = sourceTimeAt(ramp, t, outLen);
      assert.ok(s > prev, `${ramp.name}: sourceTimeAt must strictly increase at i=${i} (${s} <= ${prev})`);
      const v = instantSpeedAt(ramp, i / 200);
      assert.ok(v >= 0.25 - 1e-6 && v <= 4 + 1e-6, `${ramp.name}: speed out of bounds (${v})`);
      prev = s;
    }

    // Cross-check closed-form integral against 2,000-step midpoint Riemann quadrature
    const steps = 2000;
    let numeric = 0;
    for (let i = 0; i < steps; i += 1) {
      const u = (i + 0.5) / steps;
      numeric += rampSpeedAt(ramp, u) * (outLen / steps);
    }
    const closed = sourceTimeAt(ramp, outLen, outLen);
    assert.ok(Math.abs(closed - numeric) < 1e-3, `${ramp.name}: closed (${closed}) vs numeric (${numeric})`);

    // Round-trip duration accuracy: outputDurationForRamp -> sourceTimeAt === sourceSpan
    const sourceSpan = 3.2;
    const neededOut = outputDurationForRamp(sourceSpan, ramp);
    const consumed = sourceTimeAt(ramp, neededOut, neededOut);
    assert.ok(Math.abs(consumed - sourceSpan) < 1e-4, `${ramp.name}: round-trip ${consumed} vs ${sourceSpan}`);

    // Scrub determinism: jumping backward/forward gives byte-identical values
    const jumpA = sourceTimeAt(ramp, 2.345, outLen);
    sourceTimeAt(ramp, 0.1, outLen);
    sourceTimeAt(ramp, 3.9, outLen);
    assert.equal(sourceTimeAt(ramp, 2.345, outLen), jumpA);

    const curve = evaluateRampCurve(ramp, 32);
    assert.equal(curve.length, 33);
    const st = rampStats(ramp);
    assert.ok(st.min <= st.avg + 1e-6 && st.avg <= st.max + 1e-6);
  }
});

test('setSpeedRamp MCP schema, length clamp, fitSource, split seam continuity, muteAudio & 1-step undo/redo', () => {
  assert.ok(COMMANDS.setSpeedRamp);
  assert.ok(commandSchemas().some((s) => s.title === 'setSpeedRamp'));
  const mcpEdit = CUT_TOOLS.find((t) => t.name === 'cut_edit');
  assert.ok(mcpEdit.inputSchema.properties.edit.oneOf.some((s) => s.title === 'setSpeedRamp'));

  let cut = newCut();
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 0, path: '/f/b.mp4', length: 5 }, { media }).cut;
  cut = edit(cut, { command: 'setMix', duck: true }).cut;
  const v1 = cut.lanes[0].items[0].id;

  // 1. Slow-Mo Mid keeps length 5s, mutes audio by default (no ducking from muted clip!)
  let slowed = edit(cut, { command: 'setSpeedRamp', id: v1, preset: 'ease-slow-mid' }).cut;
  const slowItem = slowed.lanes[0].items[0];
  assert.equal(slowItem.length, 5);
  assert.equal(slowItem.speedRamp.preset, 'ease-slow-mid');
  assert.equal(isRampedAudioMuted(slowItem), true);
  assert.equal(soundLevel(slowed, slowItem, 2.5), 0);
  assert.deepEqual(duckRanges(slowed), [], 'muted ramped clip should not duck music');
  assert.equal(cutSummary(slowed).lanes[0].items[0].speedRamp.preset, 'ease-slow-mid');

  // Unmuting audio restores soundLevel & duckRanges and builds piecewise audio graph
  const unmuted = edit(slowed, { command: 'setSpeedRamp', id: v1, muteAudio: false }).cut;
  assert.equal(isRampedAudioMuted(unmuted.lanes[0].items[0]), false);
  assert.ok(soundLevel(unmuted, unmuted.lanes[0].items[0], 2.5) > 0);
  assert.equal(duckRanges(unmuted).length, 1);
  const audioGraph = speedRampAudioGraph(0, unmuted.lanes[0].items[0].speedRamp, 5);
  assert.ok(audioGraph.statements.some((s) => s.includes('concat=n=8:v=0:a=1')));

  // 2. Whip Mid (avg 1.975x) on 5s clip auto-clamps length so it fits sourceLength, and 1-step undo restores length=5 & clears ramp
  const whipped = edit(cut, { command: 'setSpeedRamp', id: v1, preset: 'whip-mid' }).cut;
  assert.ok(whipped.lanes[0].items[0].length < 2.6 && whipped.lanes[0].items[0].length > 2.4);
  const undoneWhip = undo(whipped).cut;
  assert.equal(undoneWhip.lanes[0].items[0].speedRamp, undefined);
  assert.equal(undoneWhip.lanes[0].items[0].length, 5);
  const redoneWhip = redo(undoneWhip).cut;
  assert.equal(redoneWhip.lanes[0].items[0].speedRamp.preset, 'whip-mid');

  // 3. fitSource: true stretches 3s clip under Slow-Mo Mid (~5.5s), and undo trims back BEFORE clearing ramp (no checkMedia failure!)
  let shortCut = edit(newCut(), { command: 'addItem', lane: 'video', start: 0, path: '/f/b.mp4', length: 3 }, { media }).cut;
  const stretched = edit(shortCut, { command: 'setSpeedRamp', id: 'v1', preset: 'ease-slow-mid', fitSource: true }).cut;
  assert.ok(stretched.lanes[0].items[0].length > 5.4 && stretched.lanes[0].items[0].length < 5.6);
  const undoneStretch = undo(stretched).cut;
  assert.equal(undoneStretch.lanes[0].items[0].length, 3);
  assert.equal(undoneStretch.lanes[0].items[0].speedRamp, undefined);

  // 4. Split preserves continuous source time and instantaneous speed across the seam, and undo restores original ramp
  const splitAt = 2.0;
  const expectedIn2 = rampSourceOffset(slowItem.speedRamp, splitAt, slowItem.length);
  const expectedSeamSpeed = rampSpeedAt(slowItem.speedRamp, splitAt / slowItem.length);
  const splitCut = edit(slowed, { command: 'split', id: v1, at: splitAt }).cut;
  const [part1, part2] = splitCut.lanes[0].items;
  assert.ok(Math.abs(part2.in - expectedIn2) < 1e-4, `second.in (${part2.in}) should match closed-form source offset (${expectedIn2})`);
  assert.ok(Math.abs(rampSpeedAt(part1.speedRamp, 1) - expectedSeamSpeed) < 1e-3);
  assert.ok(Math.abs(rampSpeedAt(part2.speedRamp, 0) - expectedSeamSpeed) < 1e-3);
  const undoneSplit = undo(splitCut).cut;
  assert.equal(undoneSplit.lanes[0].items.length, 1);
  assert.equal(undoneSplit.lanes[0].items[0].length, 5);
  assert.equal(undoneSplit.lanes[0].items[0].speedRamp.preset, 'ease-slow-mid');

  // 5. swapTakeCommand preserves speedRamp
  const swapped = swapTakeCommand({ ...slowItem, lane: 'video' }, '/f/a.mp4');
  assert.deepEqual(swapped.commands[1].speedRamp, slowItem.speedRamp);

  // 6. splitSpeedRamp edge check
  const pieces = splitSpeedRamp(slowItem.speedRamp, 0.5);
  assert.ok(pieces.first && pieces.second);
  assert.equal(pieces.first.points[0].at, 0);
  assert.equal(pieces.first.points.at(-1).at, 1);
});

test('setSpeedRamp refuses invalid inputs, still pictures, non-video lanes, and locked lanes cleanly', () => {
  let cut = newCut();
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 0, path: '/f/a.mp4', length: 4 }, { media }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 5, path: '/f/pic.png', length: 3 }, { media }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'sound', start: 0, path: '/f/song.mp3', length: 4 }, { media }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'title', start: 0, length: 2, text: 'Hi' }).cut;
  const [v1, pic] = cut.lanes.find((l) => l.id === 'video').items.map((i) => i.id);
  const s1 = cut.lanes.find((l) => l.id === 'sound').items[0].id;
  const t1 = cut.lanes.find((l) => l.id === 'title').items[0].id;

  const bad = [
    [{ command: 'setSpeedRamp', id: pic, preset: 'ramp-in' }, /Still pictures/i],
    [{ command: 'setSpeedRamp', id: s1, preset: 'ramp-in' }, /Only video clips/i],
    [{ command: 'setSpeedRamp', id: t1, preset: 'ramp-in' }, /Only video clips/i],
    [{ command: 'setSpeedRamp', id: v1 }, /needs preset/i],
    [{ command: 'setSpeedRamp', id: v1, clear: true, preset: 'ramp-in' }, /clear or speed ramp/i],
    [{ command: 'setSpeedRamp', id: v1, muteAudio: false }, /Apply a speed ramp/i],
    [{ command: 'setSpeedRamp', id: v1, preset: 'turbo-warp' }, /no speed ramp preset/i],
    [{ command: 'setSpeedRamp', id: v1, points: [{ at: 0, speed: 1 }] }, /2 to 8 points/i],
    [{ command: 'setSpeedRamp', id: v1, points: [{ at: 0.2, speed: 1 }, { at: 1, speed: 2 }] }, /start at at: 0/i],
    [{ command: 'setSpeedRamp', id: v1, points: [{ at: 0, speed: 1 }, { at: 0.5, speed: 2 }, { at: 0.4, speed: 1 }, { at: 1, speed: 1 }] }, /strictly increasing/i],
    [{ command: 'setSpeedRamp', id: v1, points: [{ at: 0, speed: 0.1 }, { at: 1, speed: 1 }] }, /at least 0\.25/i],
    [{ command: 'setSpeedRamp', id: v1, points: [{ at: 0, speed: 1 }, { at: 1, speed: 6 }] }, /at most 4/i],
  ];
  for (const [cmd, pattern] of bad) assert.throws(() => edit(cut, cmd), pattern);

  const locked = edit(cut, { command: 'setLane', lane: 'video', locked: true }).cut;
  assert.throws(() => edit(locked, { command: 'setSpeedRamp', id: v1, preset: 'ramp-in' }), /locked/i);
});

test('real FFmpeg & ffprobe verification: speed-ramped MP4 duration, slow->fast frame progression, cut_frame parity & retimed audio', async () => {
  const ffmpegPath = findBinary('ffmpeg-static', 'ffmpeg');
  const ffprobePath = findBinary('ffprobe-static', 'ffprobe');
  await withTempDir('studio-cut-ramp-ffmpeg-', async (dir) => {
    const srcClip = path.join(dir, 'luma-clock.mp4');
    // 4.0 s source video with audio where gray brightness increases linearly with source time T: luma = 20 + 50*T
    await runCmd(ffmpegPath, [
      '-hide_banner', '-v', 'error', '-y',
      '-f', 'lavfi', '-i', "color=c=black:s=160x90:r=25:d=4,format=rgb24,geq=r='clip(20+50*T,0,255)':g='clip(20+50*T,0,255)':b='clip(20+50*T,0,255)'",
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
      '-shortest', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '10', '-c:a', 'aac', '-b:a', '128k',
      srcClip,
    ]);

    const ffmpegRunner = (args, onStdout, opts) => new Promise((resolve, reject) => {
      const child = execFile(ffmpegPath, args, { windowsHide: true, maxBuffer: 1 << 24, signal: opts?.signal }, (err, _o, stderr) => {
        if (err) reject(new Error(String(stderr || err.message).trim().slice(-600)));
        else resolve(String(stderr || ''));
      });
      if (onStdout) child.stdout.on('data', onStdout);
    });
    const renderTools = { ffmpeg: ffmpegRunner, fontFile: () => 'font.ttf' };
    const m = { [srcClip]: { seconds: 4, audio: true, video: true } };

    // Steep linear ramp: slow 0.25x in first half (0..1.5s), accelerating up to 3.0x in second half (1.5..3.0s)
    // Avg speed = 0.5*0.25 + 0.5*1.625 = 0.9375 -> consumes 2.8125 s of the 4.0 s source over 3.0 s output
    const rampPoints = [
      { at: 0, speed: 0.25, ease: 'linear' },
      { at: 0.5, speed: 0.25, ease: 'linear' },
      { at: 1, speed: 3.0, ease: 'linear' },
    ];
    let cut = edit(newCut({ width: 160, height: 90, fps: 25 }), {
      command: 'addItem', lane: 'video', start: 0, path: srcClip, length: 3.0,
    }, { media: m }).cut;
    cut = edit(cut, { command: 'setSpeedRamp', id: 'v1', points: rampPoints, muteAudio: true }).cut;

    // Confirm video filter uses balanced binary tree setpts
    assert.match(speedRampVideoFilter(cut.lanes[0].items[0].speedRamp, 3.0, 25), /^setpts='.*if\(lt\(.*\/TB',fps=25$/);

    // 1. Export MP4 (muted audio) and verify ffprobe duration ~ 3.0 s
    const mp4Muted = path.join(dir, 'ramped-muted.mp4');
    await exportCut(cut, mp4Muted, () => {}, renderTools, { encoder: 'libx264' });
    assert.ok((await stat(mp4Muted)).size > 1000);
    const probeMuted = await runCmd(ffprobePath, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', mp4Muted]);
    const durMuted = Number(String(probeMuted.stdout).trim());
    assert.ok(Math.abs(durMuted - 3.0) < 0.1, `expected muted ramped MP4 duration ~3.0s, got ${durMuted}`);

    // 2. Verify slow->fast frame progression AND pixel parity between cut_frame and exported MP4
    const probeTimes = [0.3, 1.5, 2.7];
    const exportLumas = [];
    for (const t of probeTimes) {
      const expLuma = await sampleLuma(ffmpegPath, mp4Muted, t);
      const framePng = path.join(dir, `frame-${t}.png`);
      await writeFile(framePng, await frameAt(cut, t, renderTools));
      const frameLuma = await sampleLuma(ffmpegPath, framePng);
      const expectedLuma = 20 + 50 * sourceTimeAt(cut.lanes[0].items[0].speedRamp, t, 3.0);
      assert.ok(Math.abs(expLuma - expectedLuma) <= 10, `export luma at t=${t}: got ${expLuma}, expected ~${expectedLuma.toFixed(1)}`);
      assert.ok(Math.abs(frameLuma - expectedLuma) <= 10, `cut_frame luma at t=${t}: got ${frameLuma}, expected ~${expectedLuma.toFixed(1)}`);
      assert.ok(Math.abs(expLuma - frameLuma) <= 10, `export (${expLuma}) vs cut_frame (${frameLuma}) at t=${t}`);
      exportLumas.push(expLuma);
    }
    const slowDelta = exportLumas[1] - exportLumas[0]; // 0.3s -> 1.5s at 0.25x = +0.30s source -> ~+15 luma
    const fastDelta = exportLumas[2] - exportLumas[1]; // 1.5s -> 2.7s ramping 0.25x->3x -> ~+80+ luma
    assert.ok(slowDelta > 5 && slowDelta < 30, `expected slow luma advance in first half, got +${slowDelta}`);
    assert.ok(fastDelta > slowDelta * 3, `expected >3x faster advance in second half (${fastDelta} vs ${slowDelta})`);

    // 3. Export MP4 with muteAudio: false (piecewise atempo retimed audio) and verify duration + audio stream
    const cutWithAudio = edit(cut, { command: 'setSpeedRamp', id: 'v1', muteAudio: false }).cut;
    const mp4Audio = path.join(dir, 'ramped-audio.mp4');
    await exportCut(cutWithAudio, mp4Audio, () => {}, renderTools, { encoder: 'libx264' });
    const probeAudio = await runCmd(ffprobePath, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', mp4Audio]);
    const infoAudio = JSON.parse(String(probeAudio.stdout));
    const durAudio = Number(infoAudio.format?.duration || 0);
    assert.ok(Math.abs(durAudio - 3.0) < 0.12, `expected retimed-audio MP4 duration ~3.0s, got ${durAudio}`);
    assert.ok((infoAudio.streams || []).some((s) => s.codec_type === 'audio'), 'expected retimed audio stream in MP4');
  });
});
