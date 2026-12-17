// Narration word-timing sidecar builder, parser, Cut caption generator, and beat/cue snapping.
// Pure ESM module (no Electron, no filesystem I/O) so both renderer screens and Electron workers can share it.
import { HOUSE_STYLES, highlightWords } from './cut-model.mjs';

export const TIMINGS_VERSION = 1;

const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|ogg|flac|opus|webm|mp4)$/i;
const HEX_COLOUR_RE = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const cleanText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** Split text into words using the exact same rule as Studio Cut highlightWords(). */
export function splitWords(text) {
  return highlightWords(cleanText(text));
}

/** Derive `<stem>.timings.json` sidecar path from any audio file path without touching parent directory dots. */
export function timingsPathFor(audioFile) {
  const raw = String(audioFile ?? '').trim();
  if (!raw) throw new Error('An audio file path is required to derive a timings path.');
  const slashIdx = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
  const dir = slashIdx >= 0 ? raw.slice(0, slashIdx + 1) : '';
  const base = slashIdx >= 0 ? raw.slice(slashIdx + 1) : raw;
  const stem = AUDIO_EXT_RE.test(base)
    ? base.replace(AUDIO_EXT_RE, '')
    : (base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base);
  return `${dir}${stem || base}.timings.json`;
}

/**
 * Estimate proportional word start offsets (in seconds from 0) inside a single spoken sentence of `duration` seconds.
 * Guarantees monotonic non-decreasing times strictly inside [0, duration) (when duration > 0.001) so Studio Cut's
 * highlight validation always accepts them.
 */
export function proportionalWordTimes(text, duration) {
  const words = splitWords(text);
  const dur = Number(duration);
  if (!words.length || !Number.isFinite(dur) || dur <= 0) return [];
  if (words.length === 1) return [0];

  const weights = words.map((word, idx) => {
    const core = word.replace(/[^\p{L}\p{N}]/gu, '').length;
    const base = Math.max(2, core || word.length);
    const tailPause = idx < words.length - 1
      ? (/[.!?]["')]*$/.test(word) ? 2.5 : /[,;:]["')]*$/.test(word) ? 1.4 : 0)
      : 0;
    return base + tailPause;
  });
  const totalWeight = weights.reduce((sum, w) => sum + w, 0) || words.length;
  const maxStart = dur > 0.002 ? round3(dur - 0.001) : 0;

  const times = [];
  let acc = 0;
  let prev = 0;
  for (let i = 0; i < words.length; i += 1) {
    let t = i === 0 ? 0 : round3((acc / totalWeight) * dur);
    if (t < prev) t = prev;
    if (t > maxStart) t = maxStart;
    times.push(t);
    prev = t;
    acc += weights[i];
  }
  return times;
}

/**
 * Build a versioned narration timings payload from synthesized sentences, measured clip durations, and pauses.
 * Accepts optional measured per-segment word arrays (`measuredWords`) and VoxCPM2 probe metadata (`timingSource`, `probeLayer`, `trimBounds`).
 */
export function buildNarrationTimings({
  sentences = [],
  durations = [],
  pauses = [],
  narrator = '',
  lang = '',
  audioFile = '',
  measuredWords = null,
  timingSource = '',
  probeLayer = null,
  trimBounds = null,
} = {}) {
  const list = Array.isArray(sentences) ? sentences : [];
  const segments = [];
  let cursor = 0;

  // Support both per-segment word arrays (`[[{word, start, end}], ...]`) and a flat word list for single-sentence clips.
  const flatSingleMeasured = list.length === 1 && Array.isArray(measuredWords) && measuredWords.length > 0 && !Array.isArray(measuredWords[0]);

  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    const text = cleanText(typeof entry === 'string' ? entry : entry?.text);
    const mood = typeof entry === 'object' && entry?.mood ? String(entry.mood) : '';
    const speaker = typeof entry === 'object' && entry?.speaker ? String(entry.speaker) : '';

    const segMeasuredRaw = flatSingleMeasured
      ? measuredWords
      : (Array.isArray(measuredWords?.[i]) ? measuredWords[i] : (Array.isArray(entry?.measuredWords) ? entry.measuredWords : (Array.isArray(entry?.words) ? entry.words : null)));

    const explicitDur = Number(durations[i]);
    const measuredMaxEnd = Array.isArray(segMeasuredRaw) && segMeasuredRaw.length
      ? Math.max(0, ...segMeasuredRaw.map((w) => Number(w?.end) || 0))
      : 0;
    const duration = Math.max(0, round3(Number.isFinite(explicitDur) && explicitDur > 0 ? explicitDur : measuredMaxEnd));
    const pauseAfter = Math.max(0, round3(Number(pauses[i]) || 0));
    const start = round3(cursor);
    const end = round3(start + duration);

    let words = [];
    if (Array.isArray(segMeasuredRaw) && segMeasuredRaw.length) {
      const looksSegmentRelative = i > 0 && Number(segMeasuredRaw[0]?.start) < start - 0.001 && measuredMaxEnd <= duration + 0.05;
      let prevStart = start;
      words = segMeasuredRaw.map((w, wIdx) => {
        const rawStart = Number(w?.start ?? w?.offset ?? 0);
        const absStart = looksSegmentRelative || i === 0 ? start + rawStart : rawStart;
        const wStart = Math.min(end, Math.max(prevStart, round3(absStart)));
        const rawEnd = w?.end !== undefined
          ? (looksSegmentRelative || i === 0 ? start + Number(w.end) : Number(w.end))
          : (wIdx + 1 < segMeasuredRaw.length ? (looksSegmentRelative || i === 0 ? start + Number(segMeasuredRaw[wIdx + 1]?.start ?? 0) : Number(segMeasuredRaw[wIdx + 1]?.start ?? 0)) : end);
        const wEnd = Math.min(end, Math.max(wStart, round3(Number.isFinite(rawEnd) ? rawEnd : wStart)));
        prevStart = wStart;
        return {
          word: cleanText(w?.word),
          offset: round3(Math.max(0, wStart - start)),
          start: wStart,
          end: wEnd,
          ...(Number.isFinite(Number(w?.confidence)) ? { confidence: round3(Number(w.confidence)) } : {}),
        };
      }).filter((w) => w.word);
    }

    if (!words.length) {
      const wordsList = splitWords(text);
      const offsets = proportionalWordTimes(text, duration);
      words = wordsList.map((word, wIdx) => {
        const wOffset = offsets[wIdx] ?? 0;
        const nextOffset = wIdx + 1 < offsets.length ? offsets[wIdx + 1] : duration;
        return {
          word,
          offset: round3(wOffset),
          start: round3(start + wOffset),
          end: round3(start + Math.max(wOffset, nextOffset)),
        };
      });
    }

    segments.push({
      index: i,
      text,
      ...(mood ? { mood } : {}),
      ...(speaker ? { speaker } : {}),
      start,
      end,
      duration,
      pauseAfter,
      words,
    });
    cursor = round3(end + pauseAfter);
  }

  const normalizedSource = cleanText(timingSource);
  const hasLayer = Number.isInteger(Number(probeLayer)) && Number(probeLayer) >= 0 && probeLayer !== null && probeLayer !== '';
  const cleanBounds = normalizeTrimBounds(trimBounds);

  return {
    version: TIMINGS_VERSION,
    narrator: String(narrator || ''),
    lang: String(lang || ''),
    audioFile: String(audioFile || ''),
    ...(normalizedSource ? { timingSource: normalizedSource } : {}),
    ...(hasLayer ? { probeLayer: Number(probeLayer) } : {}),
    ...(cleanBounds ? { trimBounds: cleanBounds } : {}),
    totalSeconds: round3(cursor),
    segments,
  };
}

function normalizeTrimBounds(bounds) {
  if (!bounds || typeof bounds !== 'object') return null;
  const start = Number(bounds.startSec ?? bounds.trimStartSec ?? bounds.start);
  const end = Number(bounds.endSec ?? bounds.trimEndSec ?? bounds.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const startSec = Math.max(0, round3(start));
  const endSec = Math.max(startSec, round3(end));
  return { startSec, endSec };
}

/** Normalize an already-parsed timings object into the canonical schema. */
export function normalizeNarrationTimings(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.segments)) {
    throw new Error('Invalid narration timings: expected an object with a segments array.');
  }
  if (raw.version !== undefined && raw.version !== TIMINGS_VERSION) {
    throw new Error(`Unsupported narration timings version: ${raw.version}.`);
  }

  let totalSeconds = 0;
  const segments = raw.segments.map((seg, index) => {
    const text = cleanText(seg?.text);
    const start = Math.max(0, round3(Number(seg?.start) || 0));
    const rawDuration = seg?.duration !== undefined
      ? Number(seg.duration)
      : (Number(seg?.end) - start);
    const duration = Math.max(0, round3(Number.isFinite(rawDuration) ? rawDuration : 0));
    const end = round3(start + duration);
    const pauseAfter = Math.max(0, round3(Number(seg?.pauseAfter) || 0));

    let words = [];
    if (Array.isArray(seg?.words) && seg.words.length) {
      let prevStart = start;
      words = seg.words.map((w, wIdx) => {
        const wStart = Math.max(prevStart, round3(Number(w?.start ?? (start + (Number(w?.offset) || 0)))));
        const wEnd = Math.max(wStart, round3(Number(w?.end ?? (wIdx + 1 < seg.words.length ? seg.words[wIdx + 1]?.start : end)) || end));
        prevStart = wStart;
        return {
          word: cleanText(w?.word),
          offset: round3(Math.max(0, wStart - start)),
          start: wStart,
          end: Math.min(end, wEnd),
          ...(Number.isFinite(Number(w?.confidence)) ? { confidence: round3(Number(w.confidence)) } : {}),
        };
      }).filter((w) => w.word);
    } else if (text && duration > 0) {
      const ws = splitWords(text);
      const offsets = proportionalWordTimes(text, duration);
      words = ws.map((word, wIdx) => ({
        word,
        offset: offsets[wIdx],
        start: round3(start + offsets[wIdx]),
        end: round3(start + (wIdx + 1 < offsets.length ? offsets[wIdx + 1] : duration)),
      }));
    }

    totalSeconds = Math.max(totalSeconds, round3(end + pauseAfter));
    return {
      index,
      text,
      ...(seg?.mood ? { mood: String(seg.mood) } : {}),
      ...(seg?.speaker ? { speaker: String(seg.speaker) } : {}),
      start,
      end,
      duration,
      pauseAfter,
      words,
    };
  });

  const explicitTotal = Number(raw.totalSeconds);
  const timingSource = cleanText(raw.timingSource);
  const hasLayer = Number.isInteger(Number(raw.probeLayer)) && Number(raw.probeLayer) >= 0 && raw.probeLayer !== null && raw.probeLayer !== '';
  const trimBounds = normalizeTrimBounds(raw.trimBounds);

  return {
    version: TIMINGS_VERSION,
    narrator: String(raw.narrator || ''),
    lang: String(raw.lang || ''),
    audioFile: String(raw.audioFile || ''),
    ...(timingSource ? { timingSource } : {}),
    ...(hasLayer ? { probeLayer: Number(raw.probeLayer) } : {}),
    ...(trimBounds ? { trimBounds } : {}),
    totalSeconds: Number.isFinite(explicitTotal) && explicitTotal >= totalSeconds ? round3(explicitTotal) : round3(totalSeconds),
    segments,
  };
}

/** Parse a narration timings JSON string or object with clear plain-word error messages. */
export function parseNarrationTimings(raw) {
  if (typeof raw === 'string') {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error('Could not parse narration timings JSON.');
    }
    return normalizeNarrationTimings(parsed);
  }
  return normalizeNarrationTimings(raw);
}

/** Split an array of words into balanced readable caption chunks of at most `maxWords` words. */
function chunkWordsBalanced(words, maxWords) {
  if (!words.length) return [];
  const cap = Math.max(1, Math.floor(Number(maxWords) || 7));
  if (words.length <= cap) return [words];
  const chunkCount = Math.ceil(words.length / cap);
  const chunks = [];
  let cursor = 0;
  for (let i = 0; i < chunkCount; i += 1) {
    const remainingWords = words.length - cursor;
    const remainingChunks = chunkCount - i;
    const take = Math.ceil(remainingWords / remainingChunks);
    chunks.push(words.slice(cursor, cursor + take));
    cursor += take;
  }
  return chunks;
}

/**
 * Turn narration timings into Studio Cut `addItem` commands on a caption lane with per-word highlight timestamps.
 * Every generated command passes `applyCommand(cut, { command: 'batch', commands })` in `src/cut-model.mjs`.
 */
export function timingsToCaptionItems({
  timings,
  clipStart = 0,
  clipIn = 0,
  clipLength = null,
  speed = 1,
  styleId = 'caption',
  lane = 'caption',
  highlightColour = '#FFD400',
  maxWordsPerCaption = 7,
} = {}) {
  const data = normalizeNarrationTimings(timings);
  const baseStart = Math.max(0, Number(clipStart) || 0);
  const inSec = Math.max(0, Number(clipIn) || 0);
  const rate = Math.max(0.25, Math.min(4, Number(speed) || 1));
  const windowEnd = Number.isFinite(Number(clipLength)) && Number(clipLength) > 0
    ? inSec + Number(clipLength) * rate
    : Infinity;
  const house = styleId && Object.prototype.hasOwnProperty.call(HOUSE_STYLES, styleId) ? styleId : 'caption';
  const useHighlight = typeof highlightColour === 'string' && HEX_COLOUR_RE.test(highlightColour);

  const commands = [];
  let prevItemEnd = 0;

  for (const seg of data.segments) {
    if (!seg.text || seg.duration <= 0) continue;
    const words = seg.words.length
      ? seg.words
      : splitWords(seg.text).map((word, idx, arr) => {
          const offsets = proportionalWordTimes(seg.text, seg.duration);
          return {
            word,
            offset: offsets[idx],
            start: round3(seg.start + offsets[idx]),
            end: round3(seg.start + (idx + 1 < arr.length ? offsets[idx + 1] : seg.duration)),
          };
        });

    const chunks = chunkWordsBalanced(words, maxWordsPerCaption);
    for (let cIdx = 0; cIdx < chunks.length; cIdx += 1) {
      const chunk = chunks[cIdx];
      const rawStart = chunk[0].start;
      const rawEnd = cIdx + 1 < chunks.length
        ? Math.max(chunk[chunk.length - 1].end, chunks[cIdx + 1][0].start)
        : Math.max(chunk[chunk.length - 1].end, seg.end);

      if (rawEnd <= inSec || rawStart >= windowEnd) continue;
      const visibleWords = chunk.filter((w) => w.end > inSec && w.start < windowEnd);
      if (!visibleWords.length) continue;

      const clampedStart = Math.max(rawStart, inSec);
      const clampedEnd = Math.min(rawEnd, windowEnd);
      let timelineStart = round3(baseStart + (clampedStart - inSec) / rate);
      if (commands.length && timelineStart < prevItemEnd) timelineStart = prevItemEnd;
      const rawLen = (clampedEnd - clampedStart) / rate;
      const length = round3(Math.max(0.05, rawLen));
      const text = visibleWords.map((w) => w.word).join(' ').slice(0, 500);
      if (!text) continue;

      const cmd = {
        command: 'addItem',
        lane: String(lane || 'caption'),
        start: timelineStart,
        length,
        text,
        style: { house },
      };

      if (useHighlight) {
        const expectedWords = highlightWords(text).length;
        let times;
        if (expectedWords === visibleWords.length) {
          const maxTime = length > 0.002 ? round3(length - 0.001) : 0;
          let prevT = 0;
          times = visibleWords.map((w, idx) => {
            let rel = idx === 0 ? 0 : round3(Math.max(0, (Math.max(w.start, clampedStart) - clampedStart) / rate));
            if (rel < prevT) rel = prevT;
            if (rel > maxTime) rel = maxTime;
            prevT = rel;
            return rel;
          });
        } else {
          times = proportionalWordTimes(text, length);
        }
        cmd.highlight = { colour: highlightColour, times };
      }

      commands.push(cmd);
      prevItemEnd = round3(timelineStart + length);
    }
  }

  return commands;
}

/** Extract sorted finite timestamps in seconds from beat objects `{ time }` or plain numbers. */
function extractCueTimes(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((entry) => (typeof entry === 'number' ? entry : Number(entry?.time ?? entry?.at)))
    .filter((t) => Number.isFinite(t) && t >= 0)
    .sort((a, b) => a - b);
}

/**
 * Snap timeline clips to nearest musical beats within `maxDeltaSec` without causing lane overlap.
 * Returns `{ clips, commands, moved }`, where `commands` are ready for Studio Cut `batch`.
 */
export function snapClipsToBeats(clips = [], beats = [], maxDeltaSec = 0.25) {
  const items = Array.isArray(clips) ? clips.map((c) => ({ ...c })) : [];
  const beatTimes = extractCueTimes(beats);
  const tolerance = Math.max(0, Number(maxDeltaSec) || 0);
  if (!items.length || !beatTimes.length || tolerance <= 0) {
    return { clips: items, commands: [], moved: 0 };
  }

  // Process in timeline order while preserving caller array indices in the returned clips.
  const order = items
    .map((clip, idx) => ({ clip, idx }))
    .sort((a, b) => (Number(a.clip.start) || 0) - (Number(b.clip.start) || 0));

  const commands = [];
  let minAllowedStart = 0;

  for (const { clip, idx } of order) {
    const start = Math.max(0, Number(clip.start) || 0);
    const length = Math.max(0, Number(clip.length) || 0);

    let bestBeat = null;
    let bestDelta = Infinity;
    for (const beat of beatTimes) {
      if (beat < minAllowedStart - 1e-6) continue;
      const delta = Math.abs(beat - start);
      if (delta <= tolerance + 1e-9 && delta < bestDelta) {
        bestDelta = delta;
        bestBeat = beat;
      }
    }

    const finalStart = bestBeat !== null ? round3(bestBeat) : round3(start);
    items[idx] = { ...clip, start: finalStart };
    if (bestBeat !== null && Math.abs(finalStart - start) > 1e-4) {
      commands.push({ command: 'move', id: clip.id, start: finalStart });
    }
    minAllowedStart = round3(finalStart + length);
  }

  return { clips: items, commands, moved: commands.length };
}

/**
 * Snap cumulative 3D Studio / storyboard shot boundaries to nearest musical cues within `maxDeltaSec`.
 * Adjusts each shot's `duration` cleanly within `[minDuration, maxDuration]`.
 */
export function snapShotsToCues(
  shots = [],
  cues = [],
  { offset = 0, maxDeltaSec = 0.25, minDuration = 1.0, maxDuration = 15.0 } = {},
) {
  const list = Array.isArray(shots) ? shots.map((s) => ({ ...s })) : [];
  const cueTimes = extractCueTimes(cues);
  const tolerance = Math.max(0, Number(maxDeltaSec) || 0);
  const minDur = Math.max(0.25, Number(minDuration) || 1.0);
  const maxDur = Math.max(minDur, Number(maxDuration) || 15.0);

  let cursor = Math.max(0, Number(offset) || 0);
  let snappedCount = 0;
  const cuesMatched = [];

  for (let i = 0; i < list.length; i += 1) {
    const shot = list[i];
    const baseDur = Number(shot.duration) > 0 ? Number(shot.duration) : 3.0;
    const naturalEnd = cursor + baseDur;

    let bestCue = null;
    let bestDelta = Infinity;
    if (tolerance > 0 && cueTimes.length) {
      for (const cueTime of cueTimes) {
        const delta = Math.abs(cueTime - naturalEnd);
        if (delta > tolerance + 1e-9) continue;
        const nextDur = round3(cueTime - cursor);
        if (nextDur < minDur || nextDur > maxDur) continue;
        if (delta < bestDelta) {
          bestDelta = delta;
          bestCue = cueTime;
        }
      }
    }

    if (bestCue !== null) {
      const snappedDur = round3(bestCue - cursor);
      list[i] = { ...shot, duration: snappedDur };
      if (Math.abs(snappedDur - baseDur) > 1e-4) {
        snappedCount += 1;
        cuesMatched.push({ shotId: shot.id || String(i + 1), cueTime: round3(bestCue), duration: snappedDur });
      }
      cursor = round3(cursor + snappedDur);
    } else {
      list[i] = { ...shot, duration: round3(baseDur) };
      cursor = round3(cursor + baseDur);
    }
  }

  return { shots: list, snappedCount, cuesMatched, totalSeconds: round3(cursor) };
}
