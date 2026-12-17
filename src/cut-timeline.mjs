// Studio Cut stage 2 (#94): the maths behind the Editor tab's timeline. Pure, so it is tested without a screen.
// A drag on the screen becomes exactly one cut command (move or trim), which goes through the same cut_edit as an
// agent's edit, so undo, redo and the agent's cut_read all see it.

import { OWN_LANE_NAMES, ROLE_LANE, isSoundFile, soundRole } from './cut-model.mjs';

export const LANE_NAMES = OWN_LANE_NAMES;
export const MIN_LENGTH = 0.04; // one frame at 25 fps: the shortest item the screen makes
const round = (n) => Math.round(n * 1000) / 1000;

export const toPx = (seconds, zoom) => seconds * zoom;
export const toSeconds = (px, zoom) => px / zoom;

/** 0:07.5 style, for the ruler and the playhead. */
export function clock(seconds) {
  const t = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(t / 60);
  const rest = t - minutes * 60;
  return `${minutes}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`;
}

/** Ruler marks: a step that keeps labels at least ~70 px apart, up to the end of the cut plus a little room. */
export function rulerMarks(total, zoom) {
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => s * zoom >= 70) || 600;
  const marks = [];
  for (let t = 0; t <= Math.max(total, 10) + step; t = round(t + step)) marks.push(t);
  return { step, marks };
}

/** Item edges (and 0 and the playhead) a dragged time can snap to, leaving out the item being dragged. */
export function snapPoints(cut, { except, playhead } = {}) {
  const points = new Set([0]);
  if (Number.isFinite(playhead)) points.add(round(playhead));
  for (const lane of cut?.lanes || []) for (const item of lane.items) {
    if (item.id === except) continue;
    points.add(round(item.start)); points.add(round(item.start + item.length));
  }
  return [...points];
}

/** The nearest snap point within `within` seconds, or the time itself. */
export function snap(time, points, within) {
  let best = time; let gap = within;
  for (const p of points) { const d = Math.abs(p - time); if (d <= gap) { best = p; gap = d; } }
  return best;
}

/** How far a clip can grow at its end: the rest of its file (a picture has no end). */
const roomAfter = (item) => (item.sourceLength == null || !item.path ? Infinity : (item.sourceLength - (item.in || 0)) / (item.speed || 1) - item.length);
/** How far a clip's start can move earlier: back to the start of its file (a picture or text has no limit but 0). */
const roomBefore = (item) => Math.min(item.start, item.path && item.sourceLength != null ? (item.in || 0) / (item.speed || 1) : Infinity);

/**
 * The command for a drag of `delta` seconds. mode is 'move' (the whole item), 'start' (its left edge) or 'end' (its
 * right edge). The delta is held inside what the clip allows, so a drag never makes a command the cut refuses.
 * Returns null when nothing would change.
 */
export function dragCommand(item, mode, delta, { points = [], within = 0 } = {}) {
  if (!item || !Number.isFinite(delta)) return null;
  if (mode === 'move') {
    let start = Math.max(0, item.start + delta);
    if (within) {
      // Snap whichever edge is nearer a point.
      const end = start + item.length;
      const options = [snap(start, points, within) - start, snap(end, points, within) - end].filter((shift) => shift !== 0 && start + shift >= 0);
      if (options.length) start += options.sort((x, y) => Math.abs(x) - Math.abs(y))[0];
    }
    start = round(start);
    return start === round(item.start) ? null : { command: 'move', id: item.id, start };
  }
  if (mode === 'end') {
    let end = item.start + item.length + Math.min(delta, roomAfter(item));
    if (within) end = Math.min(snap(end, points, within), item.start + item.length + roomAfter(item));
    const length = round(Math.max(MIN_LENGTH, end - item.start));
    return length === round(item.length) ? null : { command: 'trim', id: item.id, length };
  }
  if (mode === 'start') {
    let start = item.start + Math.max(-roomBefore(item), Math.min(delta, item.length - MIN_LENGTH));
    if (within) { const snapped = snap(start, points, within); if (snapped >= item.start - roomBefore(item) && snapped <= item.start + item.length - MIN_LENGTH) start = snapped; }
    start = round(start);
    const moved = start - item.start;
    if (!moved) return null;
    const command = { command: 'trim', id: item.id, start, length: round(item.length - moved) };
    if (item.path) command.in = round(Math.max(0, (item.in || 0) + moved * (item.speed || 1)));
    return command;
  }
  return null;
}

/** The item showing at a time on a lane, for split and for the side panel. */
export const itemAt = (lane, time) => (lane?.items || []).find((item) => time > item.start + 1e-6 && time < item.start + item.length - 1e-6) || null;

/** The end of the cut. */
export const cutEnd = (cut) => Math.max(0, ...(cut?.lanes || []).flatMap((lane) => lane.items.map((item) => item.start + item.length)));

/**
 * Which of Studio's own sound lanes a sound file goes on, by words in its name (#166, now soundRole in the cut model):
 * voice, line, dialogue, vo or narration -> dialogue; sfx, fx or foley -> effects; amb, ambience, room or atmos ->
 * ambience; anything else -> sound (the score).
 */
export const soundLaneFor = (file) => ROLE_LANE[soundRole(file)];

/** Which lane a file goes on, by its name: a video or picture on video, a sound on its sound lane (soundLaneFor). */
export const laneForFile = (file) => (isSoundFile(file) ? soundLaneFor(file) : /\.(mp4|mov|mkv|webm|avi|m4v|png|jpe?g|webp|bmp)$/i.test(file) ? 'video' : '');

/**
 * The commands that put files at a time (#270: with no lane, so Studio picks it). Videos and pictures go one after
 * another on the first video lane free for them (a new one when all are busy); a single picture alone may go on top
 * when it is see-through. Sounds go on the lane for what they are, by name, or by length when the name doesn't say.
 */
export function addFilesCommand(files, at) {
  const commands = [];
  const start = round(at);
  const pictures = files.filter((f) => laneForFile(f) === 'video');
  if (pictures.length === 1 && /\.(png|webp)$/i.test(pictures[0])) commands.push({ command: 'addItem', start, path: pictures[0] });
  else if (pictures.length) commands.push({ command: 'addSequence', start, clips: pictures.map((path) => ({ path })) });
  const sounds = files.filter((f) => isSoundFile(f));
  const told = (f) => soundRole(f, 60) === soundRole(f, 1); // the name says what it is, whatever its length
  for (const role of [...new Set(sounds.filter(told).map((f) => soundRole(f)))]) commands.push({ command: 'addSequence', start, role, clips: sounds.filter((f) => told(f) && soundRole(f) === role).map((path) => ({ path })) });
  for (const path of sounds.filter((f) => !told(f))) commands.push({ command: 'addItem', start, path });
  if (!commands.length) return null;
  return commands.length === 1 ? commands[0] : { command: 'batch', commands };
}

/** The end of a lane, where "Add at the end" puts things. */
export const laneEnd = (cut, laneId) => Math.max(0, ...((cut?.lanes || []).find((l) => l.id === laneId)?.items || []).map((i) => i.start + i.length));
