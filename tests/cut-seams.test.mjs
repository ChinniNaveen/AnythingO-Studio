import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { edit, newCut } from '../src/cut-model.mjs';
import { exportCut } from '../electron/cut-render.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';

const bundledFfmpeg = path.resolve(import.meta.dirname, '../node_modules/ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
const FFMPEG = [bundledFfmpeg, 'ffmpeg'].find((f) => {
  try { if (f !== 'ffmpeg' && !existsSync(f)) return false; execFileSync(f, ['-hide_banner', '-version'], { stdio: 'ignore' }); return true; } catch { return false; }
});
const hasFfmpeg = Boolean(FFMPEG);

function buildPcmBuffer({ seconds = 4, sampleRate = 16000, channels = 2, sampleFn }) {
  const frames = Math.floor(seconds * sampleRate);
  const buf = Buffer.alloc(frames * channels * 2);
  for (let i = 0; i < frames; i += 1) {
    const t = i / sampleRate;
    for (let ch = 0; ch < channels; ch += 1) {
      const v = Math.max(-1, Math.min(1, sampleFn(t, ch, i)));
      buf.writeInt16LE(Math.round(v * 32767), (i * channels + ch) * 2);
    }
  }
  return buf;
}

test('videoCutPoints finds hard cuts and skips single clips, dissolves, overlaps, and fades', async () => {
  const { videoCutPoints } = await import('../src/cut-seams.mjs');

  assert.deepEqual(videoCutPoints({ lanes: [{ id: 'video', kind: 'video', items: [{ id: 'v1', start: 0, length: 4 }] }] }), []);

  const hardCut = {
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        { id: 'v1', start: 0, length: 2 },
        { id: 'v2', start: 2, length: 3 },
        { id: 'v3', start: 5, length: 2, transitionIn: { kind: 'dissolve', length: 1 } },
        { id: 'v4', start: 7, length: 2, fadeIn: 0.4 },
        { id: 'v5', start: 9, length: 2 },
      ],
    }],
  };
  const points = videoCutPoints(hardCut);
  assert.deepEqual(points.map((p) => p.at), [2, 9]);
  assert.equal(points[0].fromId, 'v1');
  assert.equal(points[0].toId, 'v2');

  const overlapCut = {
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        { id: 'v1', start: 0, length: 3 },
        { id: 'v2', start: 2.2, length: 3 },
      ],
    }],
  };
  assert.deepEqual(videoCutPoints(overlapCut), []);
});

test('checkBrightnessJumps flags large luma steps at cuts and ignores smooth cuts', async () => {
  const { checkBrightnessJumps } = await import('../src/cut-seams.mjs');

  const smooth = Array.from({ length: 120 }, () => 95);
  assert.deepEqual(checkBrightnessJumps(smooth, [{ at: 2, fromStart: 0, toEnd: 4 }], { fps: 30 }), []);

  // 2 seconds dark (~35) -> 2 seconds bright (~195) at 30 fps
  const pop = Array.from({ length: 120 }, (_, i) => (i < 60 ? 35 : 195));
  const found = checkBrightnessJumps(pop, [{ at: 2, fromStart: 0, toEnd: 4 }], { fps: 30 });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, 'brightness');
  assert.equal(found[0].at, 2);
  assert.ok(found[0].delta >= 150);
});

test('checkAudioJumps detects volume jumps, respects anti-phase stereo, skips tiny segments, and catches missing tail audio', async () => {
  const { checkAudioJumps } = await import('../src/cut-seams.mjs');

  const cutAt2 = [{ at: 2, fromStart: 0, toEnd: 4 }];
  const steadyPcm = buildPcmBuffer({
    seconds: 4,
    sampleFn: (t) => 0.2 * Math.sin(2 * Math.PI * 220 * t),
  });
  assert.deepEqual(checkAudioJumps(steadyPcm, cutAt2, { sampleRate: 16000, channels: 2 }), []);

  // 0.05 before 2s -> 0.70 after 2s (~22.9 dB jump)
  const stepPcm = buildPcmBuffer({
    seconds: 4,
    sampleFn: (t) => (t < 2 ? 0.05 : 0.7) * Math.sin(2 * Math.PI * 220 * t),
  });
  const jumped = checkAudioJumps(stepPcm, cutAt2, { sampleRate: 16000, channels: 2 });
  assert.equal(jumped.length, 1);
  assert.equal(jumped[0].kind, 'audio');
  assert.equal(jumped[0].at, 2);
  assert.ok(jumped[0].delta >= 20, `expected >= 20 dB delta, got ${jumped[0].delta}`);

  // Anti-phase stereo (L = +s, R = -s) must NOT cancel out to silence before/after the cut
  const antiPhasePcm = buildPcmBuffer({
    seconds: 4,
    sampleFn: (t, ch) => (ch === 0 ? 1 : -1) * (t < 2 ? 0.05 : 0.7) * Math.sin(2 * Math.PI * 220 * t),
  });
  const anti = checkAudioJumps(antiPhasePcm, cutAt2, { sampleRate: 16000, channels: 2 });
  assert.equal(anti.length, 1);
  assert.ok(anti[0].beforeDb > -40 && anti[0].afterDb > -10, JSON.stringify(anti[0]));

  // Segment shorter than minimum window (0.08 s after cut) -> skipped cleanly
  assert.deepEqual(
    checkAudioJumps(stepPcm, [{ at: 2, fromStart: 0, toEnd: 2.08 }], { sampleRate: 16000, channels: 2 }),
    [],
  );

  // Audio ends at 2.0 s while video continues to 4.0 s -> missing tail counted as silence floor -> drop flagged
  const truncatedPcm = buildPcmBuffer({
    seconds: 2,
    sampleFn: (t) => 0.4 * Math.sin(2 * Math.PI * 220 * t),
  });
  const dropout = checkAudioJumps(truncatedPcm, cutAt2, { sampleRate: 16000, channels: 2 });
  assert.equal(dropout.length, 1);
  assert.equal(dropout[0].kind, 'audio');
  assert.ok(dropout[0].afterDb <= -69);
});

test('with real ffmpeg: hard cut with audio & brightness jump reports seams in exportCut and cut_export_status without blocking export', { skip: !hasFfmpeg && 'no ffmpeg on this PC', timeout: 180000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-seams-'));
  try {
    const ff = (args, onStdout, { signal } = {}) => new Promise((ok, no) => {
      const child = execFile(FFMPEG, args, { windowsHide: true, maxBuffer: 1 << 26, signal }, (e, _o, err) => (e ? no(new Error(String(err).slice(-500))) : ok(String(err))));
      if (onStdout) child.stdout.on('data', onStdout);
    });
    const probeInfo = async (file) => {
      const err = await new Promise((ok) => execFile(FFMPEG, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, stderr) => ok(String(stderr))));
      const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(err);
      return { seconds: m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0, audio: /Stream #.*Audio:/.test(err), video: /Stream #.*Video:/.test(err) };
    };

    const film = path.join(base, 'Film');
    await mkdir(path.join(film, '06-video'), { recursive: true });
    const darkQuiet = path.join(film, '06-video', 'a.mp4');
    const brightLoud = path.join(film, '06-video', 'b.mp4');
    await ff(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#181818:s=320x180:r=24:d=2', '-f', 'lavfi', '-i', 'sine=f=240:d=2', '-af', 'volume=0.05', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', darkQuiet]);
    await ff(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#ececec:s=320x180:r=24:d=2', '-f', 'lavfi', '-i', 'sine=f=240:d=2', '-af', 'volume=0.75', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', brightLoud]);

    let cut = newCut({ width: 320, height: 180, fps: 24 });
    cut = edit(cut, { command: 'addSequence', clips: [{ path: darkQuiet, length: 2 }, { path: brightLoud, length: 2 }] }, {
      media: {
        [darkQuiet]: { seconds: 2, audio: true, video: true },
        [brightLoud]: { seconds: 2, audio: true, video: true },
      },
    }).cut;

    const out = path.join(base, 'direct.mp4');
    const exported = await exportCut(cut, out, () => {}, { ffmpeg: ff, fontFile: () => 'f.ttf' });
    assert.ok(Array.isArray(exported.seams) && exported.seams.length >= 1, JSON.stringify(exported));
    assert.ok(exported.seams.some((s) => s.at === 2 && s.kind === 'brightness'), JSON.stringify(exported.seams));
    assert.match(exported.seams_note, /Check/i);
    assert.ok((await readdir(base)).includes('direct.mp4'), 'export file is always kept');

    // End-to-end via createCutTools -> cut_export_status
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info: probeInfo, ffmpeg: ff, fontFile: () => 'f.ttf', readBoard: async () => ({ shots: [] }) });
    const made = await tools.run('cut_new', { name: 'seams-test' });
    await tools.run('cut_edit', { cut: made.file, edit: { command: 'addSequence', clips: [{ path: darkQuiet, length: 2 }, { path: brightLoud, length: 2 }] } });
    const job = await tools.run('cut_export', { cut: made.file, encoder: 'processor' });
    let status;
    for (let i = 0; i < 300; i += 1) {
      status = await tools.run('cut_export_status', { job: job.job });
      if (status.state !== 'running') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(status.state, 'done', JSON.stringify(status));
    assert.ok(Array.isArray(status.seams) && status.seams.length >= 1, JSON.stringify(status));
    assert.match(status.seams_note, /2 s/i);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
