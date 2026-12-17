// Pure ESM audio activity measurement and dialogue J/L-cut tightening planner.
// Zero Node/Electron imports so both Vite UI and Electron main/cut-tools share one implementation.
import { laneRole } from './cut-model.mjs';

export const AUDIBLE_SPAN_DEFAULTS = Object.freeze({
  thresholdDb: -40,
  windowSec: 0.02,
  padSec: 0.04,
  minSpanSec: 0.2,
});

export const DIALOGUE_TIGHTEN_DEFAULTS = Object.freeze({
  overlapSec: 0.28,
  enableJlCut: true,
  minGapSec: 0.05,
});

const MIN_CUT_ITEM_SEC = 0.2;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * Decode little-endian signed 16-bit PCM bytes into an Int16Array safely for any byteOffset.
 */
export function decodePcm16(bytes) {
  if (!bytes) return new Int16Array(0);
  if (bytes instanceof Int16Array) return bytes;
  let view;
  if (bytes instanceof ArrayBuffer) {
    view = new DataView(bytes);
  } else if (ArrayBuffer.isView(bytes)) {
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } else {
    return new Int16Array(0);
  }
  const count = Math.floor(view.byteLength / 2);
  const out = new Int16Array(count);
  for (let i = 0; i < count; i += 1) {
    out[i] = view.getInt16(i * 2, true);
  }
  return out;
}

/**
 * Normalize Int16Array, Float32Array, Uint8Array/Buffer (s16le PCM), or ArrayLike numeric samples into float sample access.
 */
function resolveSampleSource(samples, options = {}) {
  if (!samples) return { length: 0, at: () => 0 };

  if (samples instanceof Uint8Array || samples instanceof ArrayBuffer || samples instanceof DataView) {
    const pcm = decodePcm16(samples);
    return { length: pcm.length, at: (i) => pcm[i] / 32768 };
  }

  if (samples instanceof Int16Array) {
    return { length: samples.length, at: (i) => samples[i] / 32768 };
  }

  if (samples instanceof Float32Array || samples instanceof Float64Array) {
    return { length: samples.length, at: (i) => Number(samples[i]) || 0 };
  }

  const len = Number(samples.length) || 0;
  if (len <= 0) return { length: 0, at: () => 0 };

  let isInt16 = options.isInt16;
  if (isInt16 === undefined) {
    let allInts = true;
    let maxAbs = 0;
    const probeLimit = Math.min(len, 4096);
    for (let i = 0; i < probeLimit; i += 1) {
      const v = Number(samples[i]);
      if (!Number.isFinite(v)) continue;
      const a = Math.abs(v);
      if (a > maxAbs) maxAbs = a;
      if (!Number.isInteger(v)) {
        allInts = false;
        break;
      }
    }
    isInt16 = allInts && maxAbs > 1.5;
  }

  const scale = Number(options.scale) > 0 ? Number(options.scale) : (isInt16 ? 32768 : 1);
  return { length: len, at: (i) => (Number(samples[i]) || 0) / scale };
}

/**
 * Measure the audible span of PCM audio samples (Int16Array, Float32Array, Uint8Array/Buffer s16le, or ArrayLike).
 * Returns `{ start, end, duration, totalSeconds, trimmedLead, trimmedTail, silent }`.
 */
export function measureAudibleSpan(samples, sampleRate, channels = 1, options = {}) {
  let ch = channels;
  let opts = options;
  if (typeof ch === 'object' && ch !== null) {
    opts = ch;
    ch = 1;
  }

  const sr = Number(sampleRate);
  const numChannels = Math.max(1, Math.trunc(Number(ch) || 1));
  const src = resolveSampleSource(samples, opts);
  const totalFrames = sr > 0 ? Math.floor(src.length / numChannels) : 0;

  if (!(sr > 0) || totalFrames <= 0) {
    return { start: 0, end: 0, duration: 0, totalSeconds: 0, trimmedLead: 0, trimmedTail: 0, silent: true };
  }

  const thresholdDb = Number.isFinite(Number(opts.thresholdDb)) ? Number(opts.thresholdDb) : AUDIBLE_SPAN_DEFAULTS.thresholdDb;
  const windowSec = Math.max(0.001, Number(opts.windowSec ?? AUDIBLE_SPAN_DEFAULTS.windowSec) || AUDIBLE_SPAN_DEFAULTS.windowSec);
  const padSec = Math.max(0, Number(opts.padSec ?? AUDIBLE_SPAN_DEFAULTS.padSec) || 0);
  const minSpanSec = Math.max(0, Number(opts.minSpanSec ?? AUDIBLE_SPAN_DEFAULTS.minSpanSec) || 0);

  const rawTotal = totalFrames / sr;
  const totalSeconds = round3(rawTotal);
  const winFrames = Math.max(1, Math.round(windowSec * sr));
  const thresholdRms = 10 ** (thresholdDb / 20);

  let firstActiveFrame = -1;
  let lastActiveFrame = -1;

  for (let frameStart = 0; frameStart < totalFrames; frameStart += winFrames) {
    const frameEnd = Math.min(totalFrames, frameStart + winFrames);
    const frameCount = frameEnd - frameStart;
    let maxRms = 0;

    for (let c = 0; c < numChannels; c += 1) {
      let sumSq = 0;
      for (let f = frameStart; f < frameEnd; f += 1) {
        const v = src.at(f * numChannels + c);
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / frameCount);
      if (rms > maxRms) maxRms = rms;
    }

    if (maxRms >= thresholdRms) {
      if (firstActiveFrame < 0) firstActiveFrame = frameStart;
      lastActiveFrame = frameEnd;
    }
  }

  if (firstActiveFrame < 0) {
    return {
      start: 0,
      end: totalSeconds,
      duration: totalSeconds,
      totalSeconds,
      trimmedLead: 0,
      trimmedTail: 0,
      silent: true,
    };
  }

  const activeStart = firstActiveFrame / sr;
  const activeEnd = Math.min(rawTotal, lastActiveFrame / sr);

  let spanStart = Math.max(0, activeStart - padSec);
  let spanEnd = Math.min(rawTotal, activeEnd + padSec);

  const targetMin = Math.min(rawTotal, minSpanSec);
  if (spanEnd - spanStart < targetMin) {
    const deficit = targetMin - (spanEnd - spanStart);
    spanStart = Math.max(0, spanStart - deficit / 2);
    spanEnd = Math.min(rawTotal, spanStart + targetMin);
    if (spanEnd - spanStart < targetMin) {
      spanStart = Math.max(0, spanEnd - targetMin);
    }
  }

  const start = Math.max(0, round3(spanStart));
  const end = Math.min(totalSeconds, Math.max(start, round3(spanEnd)));
  const duration = round3(end - start);
  const trimmedLead = round3(start);
  const trimmedTail = round3(Math.max(0, totalSeconds - end));

  return {
    start,
    end,
    duration,
    totalSeconds,
    trimmedLead,
    trimmedTail,
    silent: false,
  };
}

/**
 * Identify dialogue / voice lanes across Studio Cut lanes and lightweight test lane shapes.
 */
export function isDialogueLane(lane) {
  if (!lane || typeof lane !== 'object') return false;
  if (lane.kind === 'dialogue' || lane.kind === 'voice' || lane.id === 'dialogue') return true;
  if (lane.kind === 'sound' && laneRole(lane) === 'voice') return true;
  if (lane.kind === 'audio' && (lane.role === 'voice' || /dialogue|voice/i.test(String(lane.id || lane.name || '')))) return true;
  return false;
}

/**
 * Compute safe clamped trim parameters (`in`, `length`) for a single dialogue item from its measured audible span.
 */
function computeTrimForItem(item, span) {
  if (!span || typeof span !== 'object' || span.silent) return null;
  const spanStart = Number(span.start);
  const spanEnd = Number(span.end);
  if (!Number.isFinite(spanStart) || !Number.isFinite(spanEnd) || spanEnd <= spanStart) return null;

  const curIn = Math.max(0, Number(item.in) || 0);
  const curLen = Number(item.length);
  if (!Number.isFinite(curLen) || curLen < MIN_CUT_ITEM_SEC) return null;

  const speed = Number(item.speed) > 0 ? Number(item.speed) : 1;
  const origSourceEnd = curIn + curLen * speed;
  const itemSourceLimit = Number(item.sourceLength) > 0 ? Number(item.sourceLength) : Infinity;
  const spanTotalLimit = Number(span.totalSeconds) > 0 ? Number(span.totalSeconds) : Infinity;
  const sourceEnd = Math.min(origSourceEnd, itemSourceLimit, spanTotalLimit);

  if (sourceEnd < MIN_CUT_ITEM_SEC * speed) return null;

  const desiredLen = Math.max(MIN_CUT_ITEM_SEC, (spanEnd - spanStart) / speed);
  let newLength = Math.min(curLen, desiredLen);
  let newIn = curIn + Math.max(0, spanStart);

  if (newIn + newLength * speed > sourceEnd) {
    if (sourceEnd - newIn >= MIN_CUT_ITEM_SEC * speed) {
      newLength = (sourceEnd - newIn) / speed;
    } else {
      newIn = Math.max(0, sourceEnd - newLength * speed);
      newLength = Math.min(curLen, (sourceEnd - newIn) / speed);
    }
  }

  newIn = Math.max(0, round3(newIn));
  newLength = round3(newLength);

  const maxRoundedLen = Math.floor(((sourceEnd - newIn) / speed) * 1000) / 1000;
  if (newLength > maxRoundedLen) {
    newLength = Math.max(MIN_CUT_ITEM_SEC, maxRoundedLen);
    if (newIn + newLength * speed > sourceEnd + 1e-9) {
      newIn = Math.max(0, Math.floor((sourceEnd - MIN_CUT_ITEM_SEC * speed) * 1000) / 1000);
      newLength = MIN_CUT_ITEM_SEC;
    }
  }

  if (newLength < MIN_CUT_ITEM_SEC || newIn + newLength * speed > sourceEnd + 1e-6) return null;
  if (Math.abs(newIn - curIn) < 0.005 && Math.abs(newLength - curLen) < 0.005) return null;

  const command = item.path
    ? { command: 'trim', id: item.id, in: newIn, length: newLength }
    : { command: 'trim', id: item.id, length: newLength };

  return { command, newLength };
}

/**
 * Plan a deterministic `cut_edit` batch of `trim` and `move` commands to strip dead silence
 * and tighten dialogue J/L-cut seams across consecutive dialogue clips.
 */
export function planDialogueTightenCommands(cut, spansById = {}, options = {}) {
  const empty = { commands: [], tightenedCount: 0, overlappedCount: 0 };
  if (!cut || !Array.isArray(cut.lanes) || !spansById || typeof spansById !== 'object') return empty;

  const includeLocked = !!options.includeLocked;
  const overlapSec = Math.max(0, Number(options.overlapSec ?? DIALOGUE_TIGHTEN_DEFAULTS.overlapSec) || 0);
  const enableJlCut = options.enableJlCut === undefined ? DIALOGUE_TIGHTEN_DEFAULTS.enableJlCut : !!options.enableJlCut;
  const minGapSec = Math.max(0, Number(options.minGapSec ?? DIALOGUE_TIGHTEN_DEFAULTS.minGapSec) || 0);

  const entries = cut.lanes
    .filter((lane) => isDialogueLane(lane) && (includeLocked || !lane.locked))
    .flatMap((lane) => (Array.isArray(lane.items) ? lane.items : []).map((item) => ({ laneId: lane.id, item })))
    .filter(({ item }) => item && item.id && Number.isFinite(Number(item.start)) && Number(item.length) > 0)
    .sort((a, b) => Number(a.item.start) - Number(b.item.start) || String(a.item.id).localeCompare(String(b.item.id)));

  if (!entries.length) return empty;

  // Require at least one matching span so unanalyzed cuts produce no edits.
  const hasAnyMatchingSpan = entries.some(({ item }) => {
    const span = spansById[item.id];
    return span && typeof span === 'object';
  });
  if (!hasAnyMatchingSpan) return empty;

  const commands = [];
  let tightenedCount = 0;
  let overlappedCount = 0;

  const effective = entries.map(({ laneId, item }) => ({
    laneId,
    item,
    start: Number(item.start),
    length: Number(item.length),
    end: round3(Number(item.start) + Number(item.length)),
  }));

  for (let i = 0; i < effective.length; i += 1) {
    const cur = effective[i];
    const span = spansById[cur.item.id];
    const trimmed = computeTrimForItem(cur.item, span);

    if (trimmed) {
      commands.push(trimmed.command);
      tightenedCount += 1;
      cur.length = trimmed.newLength;
      cur.end = round3(cur.start + cur.length);
    }

    if (!enableJlCut || i === 0) continue;

    const prev = effective[i - 1];
    const prevSpan = spansById[prev.item.id];
    const curSilent = !span || span.silent;
    const prevSilent = !prevSpan || prevSpan.silent;
    if (curSilent && prevSilent) continue;

    // Pull next item closer only when it abuts or has a dead gap after prev.
    if (cur.start < prev.end - 0.001) continue;

    const sameSpeaker = prev.item.speaker && cur.item.speaker && prev.item.speaker === cur.item.speaker;
    const sameShot = prev.item.follows && cur.item.follows && prev.item.follows === cur.item.follows && (!prev.item.speaker || !cur.item.speaker || sameSpeaker);
    const singleLane = prev.laneId === cur.laneId;

    let appliedOverlap = 0;
    if (!sameSpeaker && !sameShot && overlapSec > 0) {
      const canOverlapLength = prev.length >= minGapSec * 2 && cur.length >= minGapSec * 2;
      if (canOverlapLength) {
        const bodyLimit = singleLane
          ? Math.min(prev.length * 0.4, cur.length * 0.4)
          : Math.min(prev.length - minGapSec, cur.length - minGapSec);
        const headroomLimit = Math.min(prev.length - minGapSec, cur.length - minGapSec);
        let safeMax = Math.min(overlapSec, prev.end, bodyLimit, headroomLimit);

        // Prevent triple-overlap onto item i-2 on the same lane when items are short.
        if (i >= 2 && effective[i - 2].laneId === cur.laneId) {
          const maxShiftBeforePrevPrev = Math.max(0, prev.end - effective[i - 2].end);
          safeMax = Math.min(safeMax, maxShiftBeforePrevPrev);
        }

        appliedOverlap = Math.max(0, safeMax);
      }
    }

    const targetStart = round3(Math.max(0, prev.end - appliedOverlap));
    if (targetStart < cur.start - 0.005) {
      commands.push({ command: 'move', id: cur.item.id, start: targetStart });
      if (targetStart < prev.end - 0.001) overlappedCount += 1;
      cur.start = targetStart;
      cur.end = round3(cur.start + cur.length);
    }
  }

  return { commands, tightenedCount, overlappedCount };
}
