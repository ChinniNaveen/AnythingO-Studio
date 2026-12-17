// Post-export cut-seam detector for Studio Cut: finds sudden volume or brightness jumps at hard cuts.
// Pure ESM module with zero external dependencies so Electron render, Cut tools, and tests share one implementation.

export const BRIGHTNESS_JUMP_THRESHOLD = 45;
export const AUDIO_JUMP_DB = 10;
export const AUDIO_WINDOW_SEC = 0.4;
export const AUDIO_GUARD_SEC = 0.03;
export const AUDIO_MIN_SIDE_SEC = 0.1;
export const AUDIO_FLOOR_DB = -70;
export const SEAM_PCM_RATE = 16000;
export const SEAM_PCM_CHANNELS = 2;

const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;

/**
 * Extract hard cut boundaries (`[{ at, fromId, toId, fromStart, toEnd }]`) from a cut's video lane(s).
 * Dissolves, crossfades, and overlapping clips are skipped.
 */
export function videoCutPoints(cut = {}) {
  const lanes = Array.isArray(cut?.lanes) ? cut.lanes : [];
  const items = lanes
    .filter((lane) => lane?.kind === 'video')
    .flatMap((lane) => (Array.isArray(lane.items) ? lane.items : []))
    .filter((item) => item && Number.isFinite(Number(item.start)) && Number(item.length) > 0)
    .map((item) => ({
      ...item,
      start: Number(item.start),
      length: Number(item.length),
    }))
    .sort((a, b) => a.start - b.start);

  const points = [];
  for (let i = 1; i < items.length; i += 1) {
    const prev = items[i - 1];
    const next = items[i];
    const prevEnd = prev.start + prev.length;
    if (next.start < prevEnd - 0.05) continue;
    if (Math.abs(next.start - prevEnd) > 0.1) continue;
    if (Number(next.transitionIn?.length) > 0) continue;
    if (Number(prev.fadeOut) > 0 || Number(next.fadeIn) > 0) continue;
    points.push({
      at: r2(next.start),
      fromId: String(prev.id || ''),
      toId: String(next.id || ''),
      fromStart: r2(prev.start),
      toEnd: r2(next.start + next.length),
    });
  }
  return points;
}

/**
 * Compare mean frame brightness immediately before and after each hard cut point.
 */
export function checkBrightnessJumps(lumas = [], cutPoints = [], {
  fps = 30,
  threshold = BRIGHTNESS_JUMP_THRESHOLD,
  windowSec = 0.2,
} = {}) {
  const values = (lumas || []).map(Number).filter(Number.isFinite);
  if (!values.length || !(fps > 0) || !Array.isArray(cutPoints) || !cutPoints.length) return [];

  const jumps = [];
  for (const cut of cutPoints) {
    const cutFrame = Math.round(cut.at * fps);
    const lookFrames = Math.max(1, Math.round(windowSec * fps));
    const minFrom = Math.max(0, Math.round((cut.fromStart ?? 0) * fps));
    const maxTo = Math.min(values.length, Math.round((cut.toEnd ?? values.length / fps) * fps));

    const beforeSlice = values.slice(Math.max(minFrom, cutFrame - lookFrames), Math.min(cutFrame, values.length));
    const afterSlice = values.slice(Math.max(0, cutFrame), Math.min(maxTo, cutFrame + lookFrames));
    if (!beforeSlice.length || !afterSlice.length) continue;

    const avg = (list) => list.reduce((a, b) => a + b, 0) / list.length;
    const before = avg(beforeSlice);
    const after = avg(afterSlice);
    const delta = Math.abs(after - before);
    if (delta >= threshold) {
      jumps.push({
        at: r2(cut.at),
        kind: 'brightness',
        delta: r1(delta),
        before: r1(before),
        after: r1(after),
        message: `Brightness jump at ${r2(cut.at)} s (${r1(before)} -> ${r1(after)}).`,
      });
    }
  }
  return jumps;
}

function windowMaxChannelDb(pcmBuf, startSec, endSec, sampleRate, channels) {
  const totalFrames = Math.floor((pcmBuf?.length || 0) / (channels * 2));
  const f0 = Math.max(0, Math.floor(startSec * sampleRate));
  const f1 = Math.max(f0 + 1, Math.ceil(endSec * sampleRate));
  const windowFrames = f1 - f0;
  const availableEnd = Math.min(f1, totalFrames);

  let maxDb = AUDIO_FLOOR_DB;
  for (let ch = 0; ch < channels; ch += 1) {
    let sumSq = 0;
    for (let f = f0; f < availableEnd; f += 1) {
      const byteAt = (f * channels + ch) * 2;
      if (byteAt + 1 >= pcmBuf.length) break;
      const sample = pcmBuf.readInt16LE(byteAt) / 32768;
      sumSq += sample * sample;
    }
    const rms = Math.sqrt(sumSq / windowFrames);
    const db = rms > 0 ? Math.max(AUDIO_FLOOR_DB, 20 * Math.log10(rms)) : AUDIO_FLOOR_DB;
    if (db > maxDb) maxDb = db;
  }
  return maxDb;
}

/**
 * Detect abrupt audio level jumps across each hard cut using 16-bit LE PCM samples (per-channel max RMS).
 */
export function checkAudioJumps(pcmBuf, cutPoints = [], {
  sampleRate = SEAM_PCM_RATE,
  channels = SEAM_PCM_CHANNELS,
  totalSeconds = 0,
  windowSec = AUDIO_WINDOW_SEC,
  guardSec = AUDIO_GUARD_SEC,
  minSideSec = AUDIO_MIN_SIDE_SEC,
  thresholdDb = AUDIO_JUMP_DB,
} = {}) {
  if (!Buffer.isBuffer(pcmBuf) || !Array.isArray(cutPoints) || !cutPoints.length) return [];
  if (!(sampleRate > 0) || !(channels >= 1)) return [];

  const jumps = [];
  for (const cut of cutPoints) {
    const bEnd = cut.at - guardSec;
    const bStart = Math.max(cut.fromStart ?? 0, bEnd - windowSec);
    const aStart = cut.at + guardSec;
    const upper = cut.toEnd ?? (totalSeconds || cut.at + windowSec + guardSec);
    const aEnd = Math.min(upper, aStart + windowSec);

    if (bEnd - bStart < minSideSec - 1e-6 || aEnd - aStart < minSideSec - 1e-6) continue;

    const beforeDb = windowMaxChannelDb(pcmBuf, bStart, bEnd, sampleRate, channels);
    const afterDb = windowMaxChannelDb(pcmBuf, aStart, aEnd, sampleRate, channels);
    const delta = Math.abs(afterDb - beforeDb);
    if (delta >= thresholdDb) {
      jumps.push({
        at: r2(cut.at),
        kind: 'audio',
        delta: r1(delta),
        beforeDb: r1(beforeDb),
        afterDb: r1(afterDb),
        message: `Audio jump at ${r2(cut.at)} s (${r1(beforeDb)} dB -> ${r1(afterDb)} dB).`,
      });
    }
  }
  return jumps;
}

/** Build a short, plain-language warning line summarizing detected cut-point seams. */
export function formatSeamsNote(seams = []) {
  if (!Array.isArray(seams) || !seams.length) return '';
  const times = [...new Set(seams.map((s) => r2(s.at)))];
  const kinds = [...new Set(seams.map((s) => (s.kind === 'audio' ? 'sound' : 'brightness')))];
  const where = times.length === 1
    ? `the cut at ${times[0]} s`
    : `${times.length} cuts (${times.slice(0, 4).map((t) => `${t} s`).join(', ')})`;
  return `Check ${where}: ${kinds.join(' and ')} ${seams.length === 1 ? 'jump' : 'jumps'} detected.`;
}
