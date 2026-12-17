// Build order item 4 (Naveen, 19 Nov 2026), "flash check": every Editor export is checked for flashing (more than 3
// flashes in any second), with the same rule as Motion Shorts. It only warns; the file is kept.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { edit, newCut } from '../src/cut-model.mjs';
import { checkFlashing, exportCut, flashArgs, readBrightness } from '../electron/cut-render.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const lines = (values) => values.map((v, i) => `frame:${i} pts:${i}\nlavfi.signalstats.YAVG=${v}\n`).join('');
const fake = (text) => async (args, onStdout) => { assert.deepEqual(args, flashArgs('v.mp4')); onStdout(text); return ''; };

test('the brightness of each frame is read from ffmpeg\'s lines, and the frame rate from the frames over the seconds', async () => {
  assert.deepEqual(readBrightness('lavfi.signalstats.YAVG=12.5\r\nother\nlavfi.signalstats.YAVG=200\n'), [12.5, 200]);
  // Black and white every 3 frames at 30 frames a second: 5 flashes a second.
  const strobe = Array.from({ length: 60 }, (_, i) => (Math.floor(i / 3) % 2 ? 230 : 20));
  const bad = await checkFlashing('v.mp4', fake(lines(strobe)), { seconds: 2 });
  assert.equal(bad.flash.ok, false);
  assert.ok(bad.flash.worst >= 4, JSON.stringify(bad.flash));
  assert.match(bad.flash_note, /^The picture flashes \d+ times in one second around 0(\.\d)? s; at most 3 are safe for people with photosensitive epilepsy\. Change that part before posting it\.$/);
  // The same frames over 4 seconds are 15 a second: half as many flashes a second.
  const slow = await checkFlashing('v.mp4', fake(lines(strobe)), { seconds: 4 });
  assert.ok(slow.flash.worst < bad.flash.worst, JSON.stringify(slow.flash));
  const calm = await checkFlashing('v.mp4', fake(lines(Array.from({ length: 60 }, (_, i) => 40 + i * 2))), { seconds: 2 });
  assert.deepEqual(calm, { flash: { ok: true, worst: 0, at: 0 }, flash_note: 'No flashing: at most 3 flashes in any second.' });
});

test('a check that cannot run never fails the export; it says so. A stop is passed on.', async () => {
  const broken = await checkFlashing('v.mp4', async () => { throw new Error('no video stream'); }, { seconds: 2 });
  assert.equal(broken.flash, null);
  assert.match(broken.flash_note, /could not be done \(no video stream\)\. Watch the video for flashing before posting it\./);
  assert.match((await checkFlashing('v.mp4', async () => '', { seconds: 2 })).flash_note, /could not read the frames/);
  const stop = new AbortController(); stop.abort();
  await assert.rejects(checkFlashing('v.mp4', async () => { throw new Error('stopped'); }, { signal: stop.signal }), /stopped/);
});

test('with real ffmpeg: a strobing cut exports with a warning at its time, a calm one says no flashing', { skip: !hasFfmpeg && 'no ffmpeg on the PATH', timeout: 180000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-flash-'));
  try {
    const ff = (args, onStdout, { signal } = {}) => new Promise((ok, no) => { const child = execFile('ffmpeg', args, { maxBuffer: 1 << 26, signal }, (e, _out, err) => (e ? no(new Error(String(err).slice(-300))) : ok(String(err)))); if (onStdout) child.stdout.on('data', onStdout); });
    const make = (name, expr) => { const file = path.join(base, name); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=320x180:r=30:d=4,format=gray,geq=lum='${expr}'`, '-pix_fmt', 'yuv420p', file]); return file; };
    // Calm for 2 s, then black and white every 3 frames (5 flashes a second) from 2 s.
    const strobe = make('strobe.mp4', 'if(lt(T\\,2)\\,60\\,if(mod(floor(N/3)\\,2)\\,235\\,16))');
    const calm = make('calm.mp4', '40+40*T');
    const cutOf = (file) => edit(newCut({ width: 640, height: 360 }), { command: 'addItem', lane: 'video', start: 0, path: file }, { media: { [file]: { seconds: 4, audio: false, video: true } } }).cut;
    const steps = [];
    const bad = await exportCut(cutOf(strobe), path.join(base, 'strobe-out.mp4'), () => {}, { ffmpeg: ff, fontFile: () => 'f.ttf' }, { onStep: (s) => steps.push(s) });
    assert.equal(bad.flash.ok, false, JSON.stringify(bad));
    assert.ok(bad.flash.worst >= 4, JSON.stringify(bad.flash));
    assert.ok(bad.flash.at >= 1.9 && bad.flash.at <= 2.3, `at ${bad.flash.at} s`);
    assert.ok(steps.includes('flash'), steps.join());
    const good = await exportCut(cutOf(calm), path.join(base, 'calm-out.mp4'), () => {}, { ffmpeg: ff, fontFile: () => 'f.ttf' });
    assert.deepEqual(good.flash, { ok: true, worst: 0, at: 0 });
    assert.ok((await readdir(base)).includes('strobe-out.mp4'), 'a flashing export is kept, only warned about');
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('an agent reads the flashing check in cut_export_status, as flash and in words', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-flash-tools-'));
  try {
    const film = path.join(base, 'film'); await mkdir(film, { recursive: true });
    const clip = path.join(film, 'a.mp4'); await writeFile(clip, 'x');
    const strobe = Array.from({ length: 120 }, (_, i) => (Math.floor(i / 3) % 2 ? 230 : 20));
    const ffmpeg = async (args, onStdout) => {
      if (args.join(' ').includes('signalstats')) { onStdout(lines(strobe)); return ''; }
      if (args.at(-1) === '-') return args.includes('lavfi') ? '' : '{"input_i":"-20","input_tp":"-2","input_lra":"3","input_thresh":"-30","target_offset":"0"}';
      await writeFile(args.at(-1), 'mp4'); return '';
    };
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info: async () => ({ seconds: 4, audio: true, video: true }), ffmpeg, fontFile: () => 'f', readBoard: async () => ({ shots: [] }) });
    const made = await tools.run('cut_new', { name: 'test' });
    await tools.run('cut_edit', { cut: made.file, edit: { command: 'addItem', lane: 'video', start: 0, path: clip } });
    const { job } = await tools.run('cut_export', { cut: made.file, encoder: 'processor' });
    let status;
    for (let i = 0; i < 200; i += 1) { status = await tools.run('cut_export_status', { job }); if (status.state !== 'running') break; await new Promise((r) => setTimeout(r, 10)); }
    assert.equal(status.state, 'done', JSON.stringify(status));
    assert.equal(status.flash.ok, false);
    assert.ok(status.flash.worst >= 4);
    assert.match(status.flash_note, /flashes \d+ times in one second/);
  } finally { await rm(base, { recursive: true, force: true }); }
});
