// Clean-room Apache-2.0 port adapted from alexturkey/dubworld (docs/engineering/tts_timing_and_mix.md).
// Zero external dependencies (pure ESM, safe in both Node and browser environments).
// Plans <=1.25x audio atempo + paired video setpts fallback, scales caption timings, and builds undo-safe Cut batches.

export const DEFAULT_MAX_AUDIO_TEMPO = 1.25;
export const DEFAULT_MIN_AUDIO_TEMPO = 0.90;
export const DEFAULT_MIN_VIDEO_RATE = 0.50;
export const DEFAULT_MAX_VIDEO_RATE = 2.00;

const NOOP_EPS = 1e-4;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const round6 = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fmtNum = (n) => String(round6(n));

/**
 * Format a valid FFmpeg `atempo=` filter chain (chaining `atempo=2`/`atempo=0.5` when outside `[0.5, 2.0]`).
 * Returns `''` when `Math.abs(tempo - 1) < 1e-4`.
 */
export function formatAtempoFilter(tempo) {
  const t = Number(tempo);
  if (!Number.isFinite(t) || t <= 0 || Math.abs(t - 1) < NOOP_EPS) return '';
  const parts = [];
  let left = t;
  while (left > 2.0 + 1e-9) {
    parts.push('atempo=2');
    left /= 2;
  }
  while (left < 0.5 - 1e-9) {
    parts.push('atempo=0.5');
    left /= 0.5;
  }
  if (Math.abs(left - 1) >= NOOP_EPS || !parts.length) {
    parts.push(`atempo=${fmtNum(left)}`);
  }
  return parts.join(',');
}

/**
 * Format an FFmpeg video `setpts=<factor>*PTS` filter where `<factor> = 1 / rate`.
 * Returns `''` when `Math.abs(rate - 1) < 1e-4`.
 */
export function formatVideoSetptsFilter(rate) {
  const r = Number(rate);
  if (!Number.isFinite(r) || r <= 0 || Math.abs(r - 1) < NOOP_EPS) return '';
  return `setpts=${fmtNum(1 / r)}*PTS`;
}

/**
 * Plan hybrid speech+picture retiming:
 * 1) Clamp speech `audioTempo` inside `[minAudioTempo, maxAudioTempo]` (default `[0.90, 1.25]`).
 * 2) Compute `adjustedAudioDuration = audioDuration / audioTempo`.
 * 3) Absorb any remaining difference via paired `videoRate = videoDuration / adjustedAudioDuration`,
 *    clamped inside `[minVideoRate, maxVideoRate]` (default `[0.50, 2.00]`), so e.g. 6.0 s audio
 *    into a 4.0 s video/slot yields `audioTempo: 1.25`, `adjustedAudioDuration: 4.8`,
 *    `videoRate: 0.833333` (`videoSetpts: 1.2`, `setpts=1.2*PTS`).
 */
export function planHybridRetime({
  audioDuration,
  targetDuration,
  videoDuration = null,
  maxAudioTempo = DEFAULT_MAX_AUDIO_TEMPO,
  minAudioTempo = DEFAULT_MIN_AUDIO_TEMPO,
  minVideoRate = DEFAULT_MIN_VIDEO_RATE,
  maxVideoRate = DEFAULT_MAX_VIDEO_RATE,
} = {}) {
  const aDur = Number(audioDuration);
  const tDur = Number(targetDuration);
  if (!Number.isFinite(aDur) || aDur <= 0) throw new Error('audioDuration must be a positive number.');
  if (!Number.isFinite(tDur) || tDur <= 0) throw new Error('targetDuration must be a positive number.');

  const vDur = videoDuration !== null && videoDuration !== undefined && Number(videoDuration) > 0
    ? Number(videoDuration)
    : tDur;

  const minA = Math.max(0.25, Number(minAudioTempo) || DEFAULT_MIN_AUDIO_TEMPO);
  const maxA = Math.max(minA, Number(maxAudioTempo) || DEFAULT_MAX_AUDIO_TEMPO);
  const minV = Math.max(0.25, Number(minVideoRate) || DEFAULT_MIN_VIDEO_RATE);
  const maxV = Math.max(minV, Number(maxVideoRate) || DEFAULT_MAX_VIDEO_RATE);

  const rawTempo = aDur / tDur;
  let audioTempo = clamp(rawTempo, minA, maxA);
  if (Math.abs(audioTempo - 1) < NOOP_EPS) audioTempo = 1;

  const adjustedAudioDuration = aDur / audioTempo;
  const rawVideoRate = vDur / adjustedAudioDuration;
  let videoRate = clamp(rawVideoRate, minV, maxV);
  if (Math.abs(videoRate - 1) < NOOP_EPS) videoRate = 1;

  const effectiveVideoDuration = vDur / videoRate;
  const audioSetpts = 1 / audioTempo;
  const videoSetpts = 1 / videoRate;
  const fitsWithinSlot = rawVideoRate >= minV - 1e-6 && rawVideoRate <= maxV + 1e-6;
  const overflowSec = fitsWithinSlot ? 0 : round6(Math.abs(adjustedAudioDuration - effectiveVideoDuration));
  const effectiveDuration = fitsWithinSlot
    ? adjustedAudioDuration
    : Math.max(adjustedAudioDuration, effectiveVideoDuration);

  let mode = 'natural';
  if (!fitsWithinSlot) mode = 'overflow';
  else if (Math.abs(videoRate - 1) >= NOOP_EPS) mode = 'hybrid';
  else if (Math.abs(audioTempo - 1) >= NOOP_EPS) mode = 'audio-only';

  let warning = '';
  if (mode === 'overflow') {
    warning = rawVideoRate < minV
      ? `Speech is ${round3(overflowSec)} s too long for this clip even at ${fmtNum(maxA)}x speech and ${fmtNum(minV)}x video; shorten the line or split the shot.`
      : `Clip is ${round3(overflowSec)} s too long for this line even at ${fmtNum(minA)}x speech and ${fmtNum(maxV)}x video; trim the shot or add a pause.`;
  }

  return {
    audioTempo: round6(audioTempo),
    audioSetpts: round6(audioSetpts),
    adjustedAudioDuration: round6(adjustedAudioDuration),
    effectiveDuration: round6(effectiveDuration),
    effectiveVideoDuration: round6(effectiveVideoDuration),
    videoRate: round6(videoRate),
    videoSetpts: round6(videoSetpts),
    fitsWithinSlot,
    atempoFilter: formatAtempoFilter(audioTempo),
    videoSetptsFilter: formatVideoSetptsFilter(videoRate),
    overflowSec,
    mode,
    warning,
  };
}

function scaleWordList(list, speed) {
  const out = [];
  let prevStart = 0;
  for (const entry of list) {
    if (typeof entry === 'number') {
      const scaled = round3(Math.max(prevStart, entry / speed));
      prevStart = scaled;
      out.push(scaled);
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const rawStart = Number(entry.start);
    const rawEnd = Number(entry.end);
    const rawOffset = Number(entry.offset);
    const hasStart = Number.isFinite(rawStart);
    const hasEnd = Number.isFinite(rawEnd);
    const start = hasStart ? round3(Math.max(prevStart, rawStart / speed)) : undefined;
    const end = hasEnd ? round3(Math.max(start ?? prevStart, rawEnd / speed)) : undefined;
    const next = { ...entry };
    if (start !== undefined) {
      next.start = start;
      prevStart = start;
    }
    if (end !== undefined) next.end = end;
    if (Number.isFinite(Number(entry.duration)) || (start !== undefined && end !== undefined)) {
      next.duration = start !== undefined && end !== undefined
        ? round3(Math.max(0, end - start))
        : round3(Math.max(0, Number(entry.duration) / speed));
    }
    if (Number.isFinite(rawOffset)) {
      next.offset = round3(Math.max(0, rawOffset / speed));
    }
    out.push(next);
  }
  return out;
}

/**
 * Proportionally divide word/caption `start`, `end`, `duration` (or a full narration timings object)
 * by `speed` monotonically without mutating input.
 */
export function scaleTimingsBySpeed(timings, speed) {
  const rate = Number(speed);
  if (!Number.isFinite(rate) || rate <= 0) throw new Error('speed must be a positive number.');
  if (timings === null || timings === undefined) return timings;

  if (Array.isArray(timings)) {
    return scaleWordList(timings, rate);
  }

  if (typeof timings === 'object' && Array.isArray(timings.segments)) {
    let cursor = 0;
    const segments = timings.segments.map((seg) => {
      const sStart = round3(Math.max(cursor, (Number(seg?.start) || 0) / rate));
      const rawDur = seg?.duration !== undefined
        ? Number(seg.duration)
        : Math.max(0, (Number(seg?.end) || 0) - (Number(seg?.start) || 0));
      const duration = round3(Math.max(0, rawDur / rate));
      const sEnd = round3(sStart + duration);
      const pauseAfter = round3(Math.max(0, (Number(seg?.pauseAfter) || 0) / rate));
      const words = Array.isArray(seg?.words)
        ? seg.words.map((w, idx, arr) => {
            const wStart = round3(clamp(
              idx === 0 ? sStart : Math.max(sStart, (Number(w?.start) || 0) / rate),
              sStart,
              sEnd,
            ));
            const rawEnd = w?.end !== undefined ? Number(w.end) / rate : (idx + 1 < arr.length ? (Number(arr[idx + 1]?.start) || 0) / rate : sEnd);
            const wEnd = round3(clamp(rawEnd, wStart, sEnd));
            return {
              ...w,
              offset: round3(Math.max(0, wStart - sStart)),
              start: wStart,
              end: wEnd,
            };
          })
        : [];
      cursor = round3(sEnd + pauseAfter);
      return {
        ...seg,
        start: sStart,
        end: sEnd,
        duration,
        pauseAfter,
        words,
      };
    });

    const out = {
      ...timings,
      totalSeconds: round3(Math.max(cursor, (Number(timings.totalSeconds) || 0) / rate)),
      segments,
    };
    if (timings.trimBounds && typeof timings.trimBounds === 'object') {
      out.trimBounds = {
        ...timings.trimBounds,
        ...(Number.isFinite(Number(timings.trimBounds.startSec)) ? { startSec: round3(Number(timings.trimBounds.startSec) / rate) } : {}),
        ...(Number.isFinite(Number(timings.trimBounds.endSec)) ? { endSec: round3(Number(timings.trimBounds.endSec) / rate) } : {}),
      };
    }
    return out;
  }

  return timings;
}

/**
 * Build atomic Cut commands for a hybrid audio+video(+caption) fit using `setSpeed`, `trim`, and `setHighlight`.
 * Enforces strict undo-safety on caption items:
 * - Shrinking (`newLen < oldLen`): emit `setHighlight` BEFORE `trim` so forward & reverse undo keep `times <= length`.
 * - Growing (`newLen >= oldLen`): emit `trim` BEFORE `setHighlight`.
 */
export function buildHybridFitCommands({
  soundItem,
  videoItem = null,
  captionItem = null,
  plan,
} = {}) {
  if (!plan || typeof plan !== 'object') throw new Error('A hybrid retime plan is required.');
  const commands = [];

  if (soundItem && soundItem.id) {
    const targetSpeed = round6(plan.audioTempo);
    const targetLength = round6(plan.adjustedAudioDuration);
    if (
      Math.abs(targetSpeed - (Number(soundItem.speed) || 1)) >= NOOP_EPS ||
      Math.abs(targetLength - (Number(soundItem.length) || 0)) >= NOOP_EPS
    ) {
      commands.push({
        command: 'setSpeed',
        id: soundItem.id,
        speed: targetSpeed,
        length: targetLength,
      });
    }
  }

  if (videoItem && videoItem.id) {
    const targetSpeed = round6(plan.videoRate);
    const targetLength = round6(plan.effectiveVideoDuration ?? plan.effectiveDuration);
    if (
      Math.abs(targetSpeed - (Number(videoItem.speed) || 1)) >= NOOP_EPS ||
      Math.abs(targetLength - (Number(videoItem.length) || 0)) >= NOOP_EPS
    ) {
      commands.push({
        command: 'setSpeed',
        id: videoItem.id,
        speed: targetSpeed,
        length: targetLength,
      });
    }
  }

  const captions = Array.isArray(captionItem) ? captionItem : (captionItem ? [captionItem] : []);
  const anchorStart = Number(soundItem?.start) || 0;
  const soundOldSpeed = Number(soundItem?.speed) || 1;
  const relSpeed = plan.audioTempo / soundOldSpeed;

  for (const cap of captions) {
    if (!cap || !cap.id || !(Number(cap.length) > 0)) continue;
    const oldLength = Number(cap.length);
    const newLength = round3(Math.max(0.05, oldLength / relSpeed));
    const oldStart = Number(cap.start) || 0;
    const newStart = soundItem && oldStart > anchorStart + NOOP_EPS
      ? round3(anchorStart + (oldStart - anchorStart) / relSpeed)
      : oldStart;

    const needsTrim = Math.abs(newLength - oldLength) >= NOOP_EPS || Math.abs(newStart - oldStart) >= NOOP_EPS;
    const trimCmd = {
      command: 'trim',
      id: cap.id,
      ...(Math.abs(newStart - oldStart) >= NOOP_EPS ? { start: newStart } : {}),
      length: newLength,
    };

    const hasHighlightTimes = Array.isArray(cap.highlight?.times) && cap.highlight.times.length > 0;
    let highlightCmd = null;
    if (hasHighlightTimes) {
      let prevT = 0;
      const scaledTimes = cap.highlight.times.map((t, idx) => {
        const scaled = idx === 0 ? 0 : round3(clamp(Number(t) / relSpeed, prevT, newLength));
        prevT = scaled;
        return scaled;
      });
      highlightCmd = {
        command: 'setHighlight',
        id: cap.id,
        colour: cap.highlight.colour || '#FFD400',
        times: scaledTimes,
      };
    }

    if (highlightCmd && needsTrim) {
      if (newLength < oldLength) {
        commands.push(highlightCmd, trimCmd);
      } else {
        commands.push(trimCmd, highlightCmd);
      }
    } else if (highlightCmd) {
      commands.push(highlightCmd);
    } else if (needsTrim) {
      commands.push(trimCmd);
    }
  }

  return commands;
}
