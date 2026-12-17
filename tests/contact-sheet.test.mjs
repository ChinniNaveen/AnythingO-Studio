import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeContactSheet, parseMotion, peakMotion, sheetArguments, sheetPaths, sheetTimes } from '../electron/contact-sheet.mjs';

test('reads frame differences from ffmpeg output', () => {
  const frames = parseMotion('frame:0 pts:1 pts_time:0.04\nlavfi.signalstats.YAVG=1.5\r\nframe:1 pts:2 pts_time:0.08\nlavfi.signalstats.YAVG=9\n');
  assert.deepEqual(frames, [{ t: 0.04, diff: 1.5 }, { t: 0.08, diff: 9 }]);
  assert.equal(peakMotion(frames).t, 0.08);
});

test('the row covers the whole clip and the strip stays inside it, 0.2 s apart', () => {
  assert.deepEqual(sheetTimes(4, 2).row, [0, 1, 2, 3, 4]);
  assert.deepEqual(sheetTimes(4, 2).strip, [1.5, 1.7, 1.9, 2.1, 2.3, 2.5]);
  assert.deepEqual(sheetTimes(4, 0.1).strip, [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.deepEqual(sheetTimes(4, 3.95).strip, [3, 3.2, 3.4, 3.6, 3.8, 4]);
  assert.deepEqual(sheetTimes(0.5, 0.2).strip, [0, 0.2, 0.4, 0.5, 0.5, 0.5]);
});

test('the sheet is named after the clip and marks the frame nearest the motion', () => {
  assert.equal(sheetPaths(path.join('D:', 'a', 'b.c.mp4')).image, path.join('D:', 'a', 'b.c-sheet.jpg'));
  const args = sheetArguments('c.mp4', 's.jpg', { row: [0, 1, 2, 3, 4], strip: [1, 1.2, 1.4, 1.6, 1.8, 2], peak: 1.45 });
  assert.equal(args.filter((a) => a === '-i').length, 11);
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.match(graph, /1\.40 s MOTION/);
  assert.equal(graph.match(/MOTION/g).length, 1);
  assert.doesNotMatch(sheetArguments('c.mp4', 's.jpg', { row: [0], strip: [0], peak: 0 }, false).join(' '), /drawtext/);
});

test('refuses anything that is not a video on this PC', async () => {
  await assert.rejects(makeContactSheet('ffmpeg', 'clip.mp4'), /video file/);
  await assert.rejects(makeContactSheet('ffmpeg', path.resolve('missing.mp4')), /not found/);
  await assert.rejects(makeContactSheet('ffmpeg', path.resolve('notes.txt')), /video file/);
});

const ffmpegBin = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
const ffmpeg = [
  path.resolve(import.meta.dirname, '..', '.tools/media-runtime/node_modules/ffmpeg-static', ffmpegBin),
  path.resolve(import.meta.dirname, '..', 'node_modules/ffmpeg-static', ffmpegBin),
].find((p) => existsSync(p)) || path.resolve(import.meta.dirname, '..', 'node_modules/ffmpeg-static', ffmpegBin);
test('makes a real sheet, finds the jump and leaves the clip alone', { skip: !existsSync(ffmpeg) && 'no ffmpeg here' }, async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'flows-sheet-'));
  const clip = path.join(folder, 'clip.mp4');
  // 2 s of black, then a cut to white: the biggest motion is at 2 s.
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=320x180:r=16:d=2', '-f', 'lavfi', '-i', 'color=white:s=320x180:r=16:d=2',
    '-filter_complex', '[0][1]concat=n=2:v=1[v]', '-map', '[v]', '-pix_fmt', 'yuv420p', clip]);
  const before = statSync(clip).mtimeMs;
  const sheet = await makeContactSheet(ffmpeg, clip);
  assert.equal(statSync(clip).mtimeMs, before);
  assert.ok(Math.abs(sheet.peak - 2) < 0.1, `peak was ${sheet.peak}`);
  assert.equal(sheet.fps, 16);
  assert.equal(sheet.row.length, 5);
  assert.equal(sheet.strip.length, 6);
  assert.ok(statSync(sheet.image).size > 1000);
  assert.equal(JSON.parse(readFileSync(sheet.info, 'utf8')).clip, clip);
  const made = statSync(sheet.image).mtimeMs;
  await makeContactSheet(ffmpeg, clip);
  assert.equal(statSync(sheet.image).mtimeMs, made, 'a fresh sheet is reused');
});

test('the motion check names a frozen clip and a sudden jump, and stays quiet otherwise', async () => {
  const { motionCheck } = await import('../electron/contact-sheet.mjs');
  const clip = (values) => values.map((diff, i) => ({ t: i / 32, diff }));
  assert.equal(motionCheck(clip(Array(100).fill(0.1))).flag, 'still');
  const jump = motionCheck(clip([...Array(100).fill(0.6), 9, ...Array(50).fill(0.6)]));
  assert.equal(jump.flag, 'jump'); assert.match(jump.note, /3\.13 s/);
  assert.equal(motionCheck(clip(Array(100).fill(1))).flag, '', 'a normal clip says nothing');
  assert.equal(motionCheck(clip(Array(160).fill(5))).flag, '', 'a busy clip with no spike is not a jump');
  assert.equal(motionCheck([]).flag, '');
});
