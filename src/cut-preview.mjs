// Studio Cut playback and takes (Edit tab). Pure: no React, no files.
// Playback: the Play button runs a clock over the timeline and shows each clip's own file at the right point, so the
// cut can be watched at full speed. The still frame under the playhead (cut_frame) and the export stay the exact
// picture; playback is the quick look (titles and captions drawn on top, dissolves and fades
// cross-faded, #152).
// Takes: a shot can have several takes. A clip on the timeline can be swapped for another take of its shot, and a
// clip whose shot now has a different chosen take on the board is listed so it can be brought up to date.

import { fitRect, rampSourceOffset, rampSpeedAt } from './cut-model.mjs';

const PICTURE = /\.(png|jpe?g|webp|bmp)$/i;
export const isPicture = (file) => PICTURE.test(String(file || ''));

/** The video lanes Play draws, bottom to top (#270): every one in the cut's order, less the hidden ones. */
const shownVideo = (cut) => (cut?.lanes || []).filter((l) => l.kind === 'video' && !l.hidden);
const runs = (item, t) => item.start <= t + 1e-6 && t < item.start + item.length - 1e-6;

/** Where in its own file a clip is at timeline time t (supports both constant speed and keyframed speed ramps). */
export function sourceTime(item, t) {
  const into = Math.max(0, t - (Number(item?.start) || 0));
  if (item?.speedRamp?.points?.length >= 2 && item.length > 0) {
    return Math.max(0, (Number(item.in) || 0) + rampSourceOffset(item.speedRamp, Math.min(into, item.length), item.length));
  }
  return Math.max(0, (Number(item?.in) || 0) + into * (Number(item?.speed) || 1));
}

/** Instantaneous playback rate for a clip at timeline time t (used by PlayMedia <video>.playbackRate). */
export function playbackSpeedAt(item, t) {
  if (item?.speedRamp?.points?.length >= 2 && item.length > 0) {
    const u = Math.max(0, Math.min(1, (t - (Number(item.start) || 0)) / item.length));
    return Math.max(0.25, Math.min(4, rampSpeedAt(item.speedRamp, u)));
  }
  return Math.max(0.25, Math.min(4, Number(item?.speed) || 1));
}

/** What plays at time t: the top video clip (the one that started last), the sounds, and the titles and captions. */
export function playAt(cut, t) {
  const kind = (k) => (cut?.lanes || []).filter((l) => l.kind === k && !l.hidden).flatMap((l) => l.items.map((item) => ({ ...item, lane: k })));
  // The top clip: on the highest video lane with one running then (#270), the one that started last.
  const video = shownVideo(cut).map((l) => l.items.filter((item) => runs(item, t)).sort((a, b) => b.start - a.start)[0]).filter(Boolean).at(-1) || null;
  const sounds = (cut?.lanes || []).filter((l) => l.kind === 'sound').flatMap((l) => l.items).filter((item) => runs(item, t)); // every sound lane (#166)
  const texts = [...kind('title'), ...kind('caption')].filter((item) => runs(item, t));
  return { video, sounds, texts };
}

/**
 * Where Play draws a clip or picture (#242): the same layout as cut_frame and the export (fitRect), as CSS for an
 * element inside the frame-shaped screen box. natural: the file's own size once it has loaded. Bars (or a size not
 * known yet) keeps the stylesheet's contain, which is the same picture.
 */
export function fitStyle(item, natural, frame, t) {
  if (!item?.fit || item.fit.mode === 'bars' || !(natural?.w > 0 && natural?.h > 0)) return undefined;
  const box = fitRect(item.fit, natural, frame, item.length > 0 ? (t - item.start) / item.length : 0);
  const pc = (n, of) => `${(n / of) * 100}%`;
  return { inset: 'auto', left: pc(box.x, frame.w), top: pc(box.y, frame.h), width: pc(box.w, frame.w), height: pc(box.h, frame.h), objectFit: 'fill', maxWidth: 'none' };
}

/** The video clip that starts next after time t, so Play can load it before the playhead gets there (#151). */
export function nextVideo(cut, t) {
  const lane = (cut?.lanes || []).filter((l) => l.kind === 'video').flatMap((l) => l.items);
  return lane.filter((item) => item.start > t + 1e-6).sort((a, b) => a.start - b.start)[0] || null;
}

/** 'tall' when the frame is taller than wide, else 'wide': the same words as a film's Shape. */
export const cutShape = (cut) => (cut?.size && cut.size.h > cut.size.w ? 'tall' : 'wide');

/**
 * The video clips to show at time t, bottom to top, with how see-through each is (#152). Normally only the top clip
 * (the one that started last). While a clip comes in with a dissolve, the clip under it shows too and the new one
 * fades in over it; with a fade, it comes up from the background, so nothing shows under it. The same picture the
 * still frame and the export make, so Play no longer shows transitions as straight cuts.
 */
export function playLayers(cut, t) {
  // #270: each shown video lane in turn, bottom to top, so a clip on Video 2 is drawn over Video 1.
  return shownVideo(cut).flatMap((lane) => laneLayers(lane.items, t));
}
function laneLayers(items, t) {
  const running = items.filter((item) => runs(item, t)).sort((a, b) => a.start - b.start);
  const top = running.at(-1);
  if (!top) return [];
  const into = t - top.start; const tr = top.transitionIn;
  if (!tr || into >= (tr.length || 1)) return [{ item: top, opacity: 1 }];
  const amount = Math.max(0, Math.min(1, into / (tr.length || 1)));
  if (tr.kind === 'fade') return [{ item: top, opacity: amount }];
  const under = running.at(-2);
  return under ? [{ item: under, opacity: 1, fadingOut: 1 - amount }, { item: top, opacity: amount }] : [{ item: top, opacity: amount }];
}

/** Where Loop plays round: the selected item's own time, or the whole cut. */
export const loopRange = (total, item) => (item && item.length > 0 ? { from: item.start, to: Math.min(total, item.start + item.length) } : { from: 0, to: total });

/**
 * The playhead after `seconds` of playing from `from` at `rate` (1 normal, 2 double speed). Without loop it stops at
 * range.to; with loop it goes round from range.from.
 */
export function playTick(from, seconds, { rate = 1, range, loop = false }) {
  const span = range.to - range.from;
  const next = from + Math.max(0, seconds) * rate;
  if (next < range.to) return { time: next, ended: false };
  if (!loop || span <= 0.04) return { time: range.to, ended: true };
  return { time: range.from + ((next - range.from) % span), ended: false };
}

/** The playhead after `seconds` of playing from `from`, and whether it reached the end. */
export function playStep(from, seconds, total) {
  const next = from + Math.max(0, seconds);
  return next >= total ? { time: total, ended: true } : { time: next, ended: false };
}

/** Where Play starts: from the playhead, or from the beginning when the playhead is at the end. */
export const playFrom = (playhead, total) => (playhead >= total - 0.05 ? 0 : playhead);

/** HTML media volume is 0 to 1; a cut allows up to 4 (louder), which the preview plays as full volume. */
export const mediaVolume = (item) => Math.min(1, Math.max(0, item?.volume ?? 1));

const same = (a, b) => String(a || '').replace(/\\/g, '/').toLowerCase() === String(b || '').replace(/\\/g, '/').toLowerCase();

/** The film shot a clip came from: the shot that has the clip's file as one of its takes. */
export const shotOfClip = (shots, file) => (shots || []).find((shot) => (shot.takes || []).some((take) => same(take.file, file)) || same(shot.file, file)) || null;

/**
 * The edit that swaps a clip for another file in the same place: same id, start, transition and volume. Its length is
 * kept when given; without one the new take plays in full.
 */
export function swapTakeCommand(item, file, { keepLength = true } = {}) {
  const add = { command: 'addItem', id: item.id, lane: item.lane || 'video', start: item.start, path: file, in: keepLength ? (Number(item.in) || 0) : 0 };
  if (keepLength) add.length = item.length;
  if (item.speed && item.speed !== 1) add.speed = item.speed;
  if (item.volume !== undefined && item.volume !== 1) add.volume = item.volume;
  if (item.transitionIn) add.transitionIn = item.transitionIn;
  if (item.grade) add.grade = structuredClone(item.grade);
  if (item.speedRamp) add.speedRamp = structuredClone(item.speedRamp);
  for (const key of ['fadeIn', 'fadeOut']) if (keepLength && item[key] > 0) add[key] = item[key];
  return { command: 'batch', commands: [{ command: 'remove', id: item.id }, add] };
}

/** Clips whose shot now has a different chosen take on the board: [{ item, shot, file }]. */
export function outdatedTakes(cut, shots) {
  const video = (cut?.lanes || []).filter((l) => l.kind === 'video').flatMap((l) => l.items.map((item) => ({ ...item, lane: l.id })));
  const out = [];
  for (const item of video) {
    const shot = shotOfClip(shots, item.path);
    if (shot?.picked && shot.chosen && !same(shot.chosen, item.path)) out.push({ item, shot, file: shot.chosen });
  }
  return out;
}
