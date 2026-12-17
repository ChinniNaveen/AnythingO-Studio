// 3D Studio scene music and beat cues (#275 part 1a, the first step of the scene breakdown). Pure, and safe in the
// browser and in Node (no imports). A scene has one music file; `offset` is the music's time at the scene's start, so
// scene time = music time - offset. Cues are kept in music time, the way a person marks them by ear ("5.293 s"), and
// shown on the scene timeline moved by the offset.

export const MUSIC_FILE = /\.(mp3|wav|flac|m4a|aac|ogg|opus)$/i;
export const MUSIC_LIMITS = Object.freeze({ cues: 400, seconds: 3600, label: 60 });
const ms = (n) => Math.round(Number(n) * 1000) / 1000;

/** One cue, or null when it is not a time: a number, or { time, label }. Times are rounded to the millisecond. */
function cleanCue(cue) {
  const time = typeof cue === 'number' ? cue : Number(cue?.time);
  if (!Number.isFinite(time) || time < 0 || time > MUSIC_LIMITS.seconds) return null;
  const label = typeof cue?.label === 'string' ? cue.label.trim().slice(0, MUSIC_LIMITS.label) : '';
  return { time: ms(time), ...(label ? { label } : {}), ...(cue?.auto === true ? { auto: true } : {}) };
}

/** Cues sorted by time, one per millisecond (a later one with a label wins), at most 400. */
export function cleanCues(cues) {
  const byTime = new Map();
  for (const cue of Array.isArray(cues) ? cues : []) {
    const c = cleanCue(cue);
    if (!c) continue;
    const had = byTime.get(c.time);
    if (!had || (c.label && !had.label)) byTime.set(c.time, c);
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time).slice(0, MUSIC_LIMITS.cues);
}

/** The scene's music, or null when there is none (no file, or not a sound file). */
export function normalizeMusic(music) {
  const file = typeof music?.file === 'string' ? music.file.trim().slice(0, 1000) : '';
  if (!file || !MUSIC_FILE.test(file)) return null;
  const offset = Number(music.offset);
  const cues = cleanCues(music.cues);
  return { file, ...(Number.isFinite(offset) && offset ? { offset: ms(Math.max(-MUSIC_LIMITS.seconds, Math.min(MUSIC_LIMITS.seconds, offset))) } : {}),
    ...(cues.length ? { cues } : {}) };
}

/** Where each shot starts in the scene, in seconds, and the scene's length. */
export function shotStarts(shots) {
  const starts = []; let at = 0;
  for (const shot of shots || []) { starts.push(ms(at)); at += Number(shot?.duration) || 0; }
  return { starts, total: ms(at) };
}

/** The scene time at a shot (by its index in the scene) and seconds into it, and the music time there. */
export function musicTimeAt(plan, shotIndex, seconds) {
  const { starts } = shotStarts(plan?.shots);
  const scene = (starts[shotIndex] ?? 0) + (Number(seconds) || 0);
  return { scene: ms(scene), music: ms(scene + (Number(plan?.music?.offset) || 0)) };
}

/** The frame in the clock's range for a scene time, or -1 when that moment is in a shot outside the range. */
export function frameForSceneTime(plan, range, fps, time) {
  const { starts } = shotStarts(plan.shots);
  let index = starts.findIndex((start, i) => time < start + (Number(plan.shots[i].duration) || 0));
  if (index < 0) index = plan.shots.length - 1;
  let frame = 0;
  for (const shot of range) {
    const count = Math.max(2, Math.round((Number(shot.duration) || 1) * fps));
    if (shot.index === index) return { index, frame: frame + Math.min(count - 1, Math.max(0, Math.round((time - starts[index]) * fps))) };
    frame += count;
  }
  return { index, frame: -1 };
}

/** The cues inside one shot, with their time in the shot (seconds from its start). */
export function cuesInShot(plan, shotIndex) {
  const music = plan?.music; if (!music?.cues?.length) return [];
  const { starts } = shotStarts(plan.shots);
  const from = starts[shotIndex]; const length = Number(plan.shots?.[shotIndex]?.duration) || 0;
  if (from === undefined) return [];
  const offset = Number(music.offset) || 0;
  return music.cues.map((c) => ({ ...c, at: ms(c.time - offset - from) })).filter((c) => c.at >= 0 && c.at <= length);
}

/** The nearest cue time (music time) within `within` seconds of `time`, or `time` itself. */
export function snapToCue(time, cues, within = 0.1) {
  let best = time; let gap = within;
  for (const c of cues || []) { const d = Math.abs(c.time - time); if (d <= gap) { gap = d; best = c.time; } }
  return best;
}

/**
 * Onsets in a sound (16-bit mono samples at `rate`): the moments the sound gets suddenly louder, a drum hit, a pluck,
 * a word. Log energy over 32 ms windows every 4 ms; a rise well above the nearby rises (mean + 1.5 deviations over
 * half a second either side) is an onset, at least 100 ms after the last. Each is then moved to the first sample that
 * reaches half the loudest sample near it, so a hit is placed to the millisecond. Returns { onsets, bpm }: the times
 * (seconds) with their strength, and the tempo guessed from how the rises repeat (0 when none stands out).
 */
export function findOnsets(samples, rate = 8000, { minGap = 0.1, most = MUSIC_LIMITS.cues } = {}) {
  const hop = Math.max(1, Math.round(rate * 0.004)); const win = Math.max(hop * 2, Math.round(rate * 0.032));
  const frames = Math.max(0, Math.floor((samples.length - win) / hop) + 1);
  if (frames < 8) return { onsets: [], bpm: 0 };
  // Running sum of squares, so each window's energy is one subtraction.
  const sq = new Float64Array(samples.length + 1);
  for (let i = 0; i < samples.length; i += 1) { const v = samples[i] / 32768; sq[i + 1] = sq[i] + v * v; }
  const level = new Float64Array(frames);
  for (let f = 0; f < frames; f += 1) level[f] = Math.log10((sq[f * hop + win] - sq[f * hop]) / win + 1e-10);
  const lag = 4; // compare with 16 ms before
  const rise = new Float64Array(frames);
  for (let f = lag; f < frames; f += 1) rise[f] = Math.max(0, level[f] - level[f - lag]);
  const around = Math.round(0.5 / (hop / rate));
  const pre = new Float64Array(frames + 1); const pre2 = new Float64Array(frames + 1);
  for (let f = 0; f < frames; f += 1) { pre[f + 1] = pre[f] + rise[f]; pre2[f + 1] = pre2[f] + rise[f] * rise[f]; }
  const picked = [];
  const gapFrames = Math.round(minGap / (hop / rate));
  const near = Math.round(0.05 / (hop / rate));
  for (let f = lag; f < frames; f += 1) {
    if (rise[f] < 0.3) continue; // at least about 2x louder within 16 ms
    const a = Math.max(0, f - around); const b = Math.min(frames, f + around + 1); const n = b - a;
    const mean = (pre[b] - pre[a]) / n; const sd = Math.sqrt(Math.max(0, (pre2[b] - pre2[a]) / n - mean * mean));
    if (rise[f] < mean + 1.5 * sd) continue;
    let top = true;
    for (let g = Math.max(lag, f - near); g <= Math.min(frames - 1, f + near) && top; g += 1) if (rise[g] > rise[f] || (rise[g] === rise[f] && g < f)) top = false;
    if (!top) continue;
    if (picked.length && f - picked.at(-1).f < gapFrames) { if (rise[f] > picked.at(-1).strength) picked[picked.length - 1] = { f, strength: rise[f] }; continue; }
    picked.push({ f, strength: rise[f] });
  }
  // To the sample: the first sample near the window's new end that reaches half the loudest one there.
  const onsets = picked.map(({ f, strength }) => {
    const end = f * hop + win; const from = Math.max(0, end - win); const to = Math.min(samples.length, end + Math.round(rate * 0.02));
    let peak = 0; for (let i = from; i < to; i += 1) peak = Math.max(peak, Math.abs(samples[i]));
    let at = end; for (let i = from; i < to; i += 1) if (Math.abs(samples[i]) >= peak / 2) { at = i; break; }
    return { time: ms(at / rate), strength: Math.round(strength * 100) / 100 };
  });
  const kept = onsets.length > most ? [...onsets].sort((x, y) => y.strength - x.strength).slice(0, most).sort((x, y) => x.time - y.time) : onsets;
  return { onsets: kept, bpm: tempoOf(kept.map((o) => o.time)) };
}

/** The tempo (40 to 240 BPM, to 0.1) that the most onset pairs agree with, or 0. Gaps between onsets up to 2 s apart vote. */
export function tempoOf(times) {
  if (times.length < 4) return 0;
  const votes = new Map();
  for (let i = 0; i < times.length; i += 1) for (let j = i + 1; j < times.length && times[j] - times[i] <= 2; j += 1) {
    const gap = times[j] - times[i];
    for (let beats = 1; beats <= 4; beats += 1) { // a gap of 2 beats also says the beat is half of it
      const bpm = (60 / gap) * beats;
      if (bpm < 40 || bpm > 240) continue;
      const key = Math.round(bpm * 2) / 2; // half-BPM bins
      votes.set(key, (votes.get(key) || 0) + 1 / beats);
    }
  }
  let best = 0; let most = 0;
  for (const [bpm, n] of votes) { const sum = n + (votes.get(bpm - 0.5) || 0) * 0.5 + (votes.get(bpm + 0.5) || 0) * 0.5; if (sum > most) { most = sum; best = bpm; } }
  // Prefer the reading between 70 and 180 when a double or half also fits as well.
  while (best > 180) best /= 2;
  while (best && best < 70) best *= 2;
  return most >= 3 ? Math.round(best * 10) / 10 : 0;
}

/** A plain sentence about the scene's music for agents and the card, e.g. "song.mp3, 12 cues, starts at 0 s". */
export function musicSummary(plan) {
  const m = plan?.music; if (!m) return null;
  return { file: m.file, offset: m.offset || 0, cues: (m.cues || []).map((c) => ({ time: c.time, scene_time: ms(c.time - (m.offset || 0)), ...(c.label ? { label: c.label } : {}) })) };
}
