// The contact sheet saved next to every clip: start, 25%, middle, 75% and end frames in a row, then
// 6 frames 0.2 s apart around the moment of biggest motion. It only uses ffmpeg, so it never touches the GPU.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const VIDEO = /\.(mp4|webm|mov|mkv)$/i;
const SHEET_WIDTH = 1920;
const STRIP_COUNT = 6;
const STRIP_GAP = 0.2;
const FONT = 'C\\:/Windows/Fonts/arial.ttf';

const round = (t) => Math.round(t * 1000) / 1000;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** Reads ffmpeg's metadata print of the frame-difference filter into [{ t, diff }], one per frame after the first. */
export function parseMotion(text) {
  const frames = [];
  let time = null;
  for (const line of String(text).split(/\r?\n/)) {
    const stamp = /pts_time:([\d.]+)/.exec(line);
    if (stamp) { time = Number(stamp[1]); continue; }
    const value = /signalstats\.YAVG=([\d.]+)/.exec(line);
    if (value && time !== null) frames.push({ t: time, diff: Number(value[1]) });
  }
  return frames;
}

/** The moment of biggest change between two frames. The first frame of a clip has nothing to compare, so it never wins. */
export function peakMotion(frames) {
  return frames.reduce((best, frame) => (frame.diff > best.diff ? frame : best), { t: 0, diff: -1 });
}

// From 12 real clips of a test film (5 Nov 2026): normal clips had a busiest moment of 0.8 to 10 and 95% of frames under that. None was frozen, so the frozen line is a careful guess.
const FROZEN_BELOW = 0.5;
const JUMP_ABOVE = 5;
const JUMP_TIMES_USUAL = 8;

/** Plain words for how a clip moves. It is a hint to look closer, not a verdict. */
export function motionCheck(frames) {
  const list = frames.map((f) => f.diff).filter(Number.isFinite).sort((a, b) => a - b);
  if (!list.length) return { flag: '', note: '' };
  const median = list[Math.floor(list.length / 2)]; const busy = list[Math.floor(list.length * 0.95)]; const peak = peakMotion(frames);
  if (busy < FROZEN_BELOW) return { flag: 'still', note: 'Almost no movement in this clip.', median, busy, max: peak.diff };
  if (peak.diff > JUMP_ABOVE && peak.diff > median * JUMP_TIMES_USUAL) return { flag: 'jump', note: `A sudden jump at ${peak.t.toFixed(2)} s.`, at: peak.t, median, busy, max: peak.diff };
  return { flag: '', note: '', median, busy, max: peak.diff };
}

/** Where each picture is taken from, in seconds. `last` is the time of the clip's last frame. */
export function sheetTimes(last, peak) {
  const row = [0, 0.25, 0.5, 0.75, 1].map((part) => round(last * part));
  const span = STRIP_GAP * (STRIP_COUNT - 1);
  const first = clamp(peak - span / 2, 0, Math.max(0, last - span));
  const strip = Array.from({ length: STRIP_COUNT }, (_, i) => round(Math.min(last, first + i * STRIP_GAP)));
  return { row, strip };
}

/** D:\a\clip.mp4 -> D:\a\clip-sheet.jpg (and -sheet.json for the times). */
export function sheetPaths(clip) {
  const base = path.join(path.dirname(clip), path.basename(clip, path.extname(clip)));
  return { image: `${base}-sheet.jpg`, info: `${base}-sheet.json` };
}

const label = (text, fontSize) => `drawtext=fontfile='${FONT}':text='${text}':x=12:y=h-th-12:fontsize=${fontSize}:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=6`;

/** The ffmpeg arguments that build the sheet. Labels need a font, so they can be left out. */
export function sheetArguments(clip, output, { row, strip, peak }, labels = true) {
  const nearest = strip.reduce((best, t) => (Math.abs(t - peak) < Math.abs(best - peak) ? t : best), strip[0]);
  const parts = [...row.map((t) => ({ t, width: SHEET_WIDTH / row.length, text: `${t.toFixed(2)} s` })),
    ...strip.map((t) => ({ t, width: SHEET_WIDTH / strip.length, text: `${t.toFixed(2)} s${t === nearest ? ' MOTION' : ''}` }))];
  const inputs = parts.flatMap(({ t }) => ['-ss', String(Math.max(0, round(t - 0.001))), '-i', clip]);
  const cells = parts.map(({ width, text }, i) => `[${i}:v]trim=end_frame=1,setpts=PTS-STARTPTS,scale=${width}:-2${labels ? `,${label(text, 22)}` : ''}[c${i}]`);
  const stack = (from, count, name) => `${Array.from({ length: count }, (_, i) => `[c${from + i}]`).join('')}hstack=inputs=${count}[${name}]`;
  const graph = [...cells, stack(0, row.length, 'top'), stack(row.length, strip.length, 'bottom'), '[top][bottom]vstack=inputs=2[sheet]'].join(';');
  return ['-hide_banner', '-loglevel', 'error', '-y', ...inputs, '-filter_complex', graph, '-map', '[sheet]', '-frames:v', '1', '-q:v', '3', output];
}

const run = (program, args, runFile = execFile) => new Promise((resolve, reject) => {
  runFile(program, args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) reject(new Error(String(stderr || error.message).trim().split(/\r?\n/).slice(-2).join(' ')));
    else resolve(String(stdout));
  });
});

/** Measures how much every frame differs from the one before it. */
export async function measureMotion(ffmpeg, clip) {
  const filter = 'scale=320:-2,format=yuv420p,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-';
  const text = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', clip, '-map', '0:v:0', '-vf', filter, '-f', 'null', '-']);
  return parseMotion(text);
}

const isNewer = async (file, than) => {
  try { return (await fs.stat(file)).mtimeMs >= (await fs.stat(than)).mtimeMs; } catch { return false; }
};

/**
 * Makes the sheet once and reuses it afterwards. Returns
 * { image, info, duration, fps, peak, row, strip }. The clip itself is only read.
 */
export async function makeContactSheet(ffmpeg, clip) {
  if (typeof clip !== 'string' || !path.isAbsolute(clip) || !VIDEO.test(clip)) throw new Error('Choose a video file on this PC.');
  try { if (!(await fs.stat(clip)).isFile()) throw new Error(); } catch { throw new Error(`Video not found: ${clip}`); }
  const { image, info } = sheetPaths(clip);
  if (await isNewer(image, clip) && await isNewer(info, clip)) {
    try { const known = JSON.parse(await fs.readFile(info, 'utf8')); if (known.motion) return { ...known, image, info }; } catch { /* Damaged notes: make them again. */ }
  }
  const frames = await measureMotion(ffmpeg, clip);
  if (!frames.length) throw new Error('This clip has too few frames for a contact sheet.');
  const last = frames.at(-1).t;
  const fps = frames.length > 1 ? (frames.length - 1) / (last - frames[0].t) : 0;
  const peak = peakMotion(frames).t;
  const times = sheetTimes(last, peak);
  const partial = `${image}.part.jpg`;
  try {
    try { await run(ffmpeg, sheetArguments(clip, partial, { ...times, peak })); }
    catch { await run(ffmpeg, sheetArguments(clip, partial, { ...times, peak }, false)); } // No font on this PC: still make the sheet.
    await fs.rename(partial, image);
  } finally { await fs.rm(partial, { force: true }); }
  const notes = { clip, duration: last, fps: round(fps), peak, ...times, motion: motionCheck(frames) };
  await fs.writeFile(info, JSON.stringify(notes, null, 2));
  return { ...notes, image, info };
}
