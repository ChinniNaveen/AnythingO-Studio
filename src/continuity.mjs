// Continuity from the real last frame (issue #111, plan #110). A shot that continues the action of the shot before
// ("Continues from shot") starts from the real last frame of that shot's kept clip, not a new drawing: a new drawing
// always moves the person, the light and the place a little, so the cut jumps. No file access here; see
// electron/last-frame.mjs for taking the frame out of the clip and electron/film-scene.mjs for using it.

/** The shot this one continues from, found by its id or its number ("2.3"), or null. */
export function previousShot(board, shot) {
  const want = String(shot?.continuesFrom || '').trim();
  if (!want) return null;
  const shots = board?.shots || [];
  return shots.find((s) => s.id === want && s.id !== shot.id) || shots.find((s) => s.number === want && s.id !== shot.id) || null;
}

const framesOf = (shot) => [shot?.start, ...(shot?.between || []), shot?.end].filter(Boolean);

/**
 * Where a continuing shot stands. state:
 * - none: it does not continue another shot; off: the person chose to draw its start frame anyway
 * - waiting: the shot before has no kept clip yet; ready: it has one, and this shot has not used its end yet
 * - using: this shot's first frame is the end of the shot before's kept clip
 * - stale: the shot before was made or kept again after this shot took its end, so the start frame is out of date
 */
export function continuityOf(board, shot) {
  if (!shot?.continuesFrom) return { state: 'none', words: '' };
  const from = previousShot(board, shot);
  const label = from ? `shot ${from.number}` : `shot ${shot.continuesFrom}`;
  if (shot.continueOff) return { state: 'off', from, words: `Continues from ${label}, but its start frame is drawn.` };
  if (!from) return { state: 'waiting', from: null, words: `Continues from ${label}, but there is no such shot. Fix "Continues from shot".` };
  const used = shot.continued || null;
  const first = framesOf(shot)[0] || '';
  if (used && first && used.file === first) {
    if (from.remake) return { state: 'stale', from, file: used.file, words: `Start frame may be out of date: ${label} is on the re-make list. Make it again, then make this shot again from its new end.` };
    if (from.picked && used.video === from.picked) return { state: 'using', from, file: used.file, words: `Starts from the end of ${label}.` };
    return { state: 'stale', from, file: used.file, words: `Start frame is out of date: ${label} was made or kept again. Make again to start from its new end.` };
  }
  if (!from.picked) return { state: 'waiting', from, words: `Waits for ${label}: make and keep its video first, then this shot starts from its last frame.` };
  // B18 (Sky night run): 4-1's lantern never went out, it went on the re-make list, and 4-2 still started from its clip, lit.
  // A clip that is about to be replaced is not a start: wait for the new one.
  if (from.remake) return { state: 'waiting', from, held: true, words: `Waits for ${label}: it is on the re-make list (${String(from.remake.why || 'marked to make again').replace(/\.$/, '')}), so this shot starts from its new clip's last frame, not the old one.` };
  return { state: 'ready', from, file: from.clipEnd || '', words: `Starts from the end of ${label}.` };
}

/**
 * Which frame to keep as "the last frame": the least blurred of the last `keep` frames (Wan eases out, so the very last
 * can be soft). blur: one value per decoded frame, in order, larger = more blurred (ffmpeg blurdetect). Returns an index
 * into blur, or the last index when there are no usable values.
 */
export function sharpestFrame(blur, keep = 6) {
  const values = Array.isArray(blur) ? blur : [];
  if (!values.length) return -1;
  let best = values.length - 1;
  for (let i = values.length - 1; i >= Math.max(0, values.length - keep); i -= 1) {
    if (Number.isFinite(values[i]) && (!Number.isFinite(values[best]) || values[i] < values[best])) best = i;
  }
  return best;
}

/** The blur value of each frame from ffmpeg's `metadata=mode=print` output after `blurdetect`. */
export function readBlur(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (/^frame:\s*\d+/.test(line)) out.push(NaN);
    const m = /lavfi\.blur=([\d.]+)/.exec(line);
    if (m && out.length) out[out.length - 1] = Number(m[1]);
  }
  return out;
}
