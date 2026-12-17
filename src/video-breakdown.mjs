// Pure pacing breakdown helpers for reference videos (Track 2A).
// Zero Node or Electron dependencies so browser UI, Electron, and tests share one implementation.

export const VIDEO_BREAKDOWN_SENSITIVITIES = [
  { id: 'sensitive', label: 'Sensitive', threshold: 0.25, hint: 'Catches softer dissolves and subtle motion cuts.' },
  { id: 'normal', label: 'Normal', threshold: 0.35, hint: 'Balanced cut detection for most edits.' },
  { id: 'major', label: 'Major cuts', threshold: 0.5, hint: 'Focuses on hard scene changes only.' },
];

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

/** Clamp scene detection threshold safely into [0.1, 0.9], defaulting to 0.35. */
export function clampSceneThreshold(threshold = 0.35) {
  const num = Number(threshold);
  if (!Number.isFinite(num)) return 0.35;
  return Math.min(0.9, Math.max(0.1, round2(num)));
}

/**
 * Extracts positive cut timestamps (in seconds, sorted and unique) from ffmpeg showinfo stderr lines
 * emitted alongside `select='gt(scene,...)'`.
 */
export function parseSceneShowinfo(stderr) {
  const text = String(stderr ?? '');
  if (!text) return [];
  const cuts = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (/Parsed_ashowinfo/i.test(line)) continue;
    const match = /\bpts_time\s*:\s*([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(line);
    if (!match) continue;
    const seconds = Number(match[1]);
    if (Number.isFinite(seconds) && seconds > 0) cuts.add(seconds);
  }
  return [...cuts].sort((a, b) => a - b);
}

/** Classifies average shot length into plain-English pacing labels. */
export function classifyPace(avgShotSec, shotCount = 1) {
  if (!shotCount || !Number.isFinite(avgShotSec) || avgShotSec <= 0) return 'Unknown';
  if (avgShotSec < 2.5) return 'Fast / Social';
  if (avgShotSec <= 5.5) return 'Medium / Narrative';
  return 'Slow / Contemplative';
}

/**
 * Builds sequential shot segments across [0, duration] from cut timestamps and computes pacing stats.
 */
export function buildPacingBreakdown({ cuts = [], duration = 0, fileName = '' } = {}) {
  const totalDuration = round2(Math.max(0, Number(duration) || 0));
  const cleanName = String(fileName || '').trim();
  if (totalDuration <= 0) {
    return {
      fileName: cleanName,
      shotCount: 0,
      duration: 0,
      avgShotSec: 0,
      minShotSec: 0,
      maxShotSec: 0,
      paceLabel: 'Unknown',
      shots: [],
    };
  }

  const validCuts = [...new Set(
    (Array.isArray(cuts) ? cuts : [])
      .map((c) => round2(Number(c)))
      .filter((c) => Number.isFinite(c) && c > 0 && c < totalDuration),
  )].sort((a, b) => a - b);

  const boundaries = [0, ...validCuts, totalDuration];
  const shots = [];
  let cursor = 0;
  for (let i = 1; i < boundaries.length; i += 1) {
    const end = round2(boundaries[i]);
    const length = round2(end - cursor);
    if (length <= 0) continue;
    const index = shots.length + 1;
    shots.push({
      index,
      label: `S${String(index).padStart(2, '0')}`,
      start: round2(cursor),
      end,
      length,
    });
    cursor = end;
  }

  if (!shots.length) {
    shots.push({
      index: 1,
      label: 'S01',
      start: 0,
      end: totalDuration,
      length: totalDuration,
    });
  }

  const lengths = shots.map((s) => s.length);
  const shotCount = shots.length;
  const avgShotSec = round2(totalDuration / shotCount);
  const minShotSec = round2(Math.min(...lengths));
  const maxShotSec = round2(Math.max(...lengths));

  return {
    fileName: cleanName,
    shotCount,
    duration: totalDuration,
    avgShotSec,
    minShotSec,
    maxShotSec,
    paceLabel: classifyPace(avgShotSec, shotCount),
    shots,
  };
}

function formatSeconds(value) {
  const rounded = round2(value);
  const fixed = rounded.toFixed(2);
  return fixed.endsWith('0') ? rounded.toFixed(1) : fixed;
}

/**
 * Formats a breakdown object into a plain-English pacing brief suitable for Films -> Story.
 */
export function formatBreakdownBrief(breakdown) {
  if (!breakdown || !Number(breakdown.shotCount)) {
    return breakdown?.fileName
      ? `No shots detected for ${breakdown.fileName}.`
      : 'No pacing breakdown available yet.';
  }
  const header = breakdown.fileName
    ? `Reference pacing brief (${breakdown.fileName}):`
    : 'Reference pacing brief:';
  const summary = [
    `Duration: ${formatSeconds(breakdown.duration)}s`,
    `Shots: ${breakdown.shotCount}`,
    `Avg shot: ${formatSeconds(breakdown.avgShotSec)}s (range ${formatSeconds(breakdown.minShotSec)}-${formatSeconds(breakdown.maxShotSec)}s)`,
    `Pace: ${breakdown.paceLabel}`,
  ].join(' | ');
  const shots = (Array.isArray(breakdown.shots) ? breakdown.shots : [])
    .map((s) => `${s.label} ${formatSeconds(s.start)}-${formatSeconds(s.end)}s (${formatSeconds(s.length)}s)`);
  if (!shots.length) return `${header}\n${summary}`;
  return `${header}\n${summary}\nShot timings:\n${shots.join('\n')}`;
}
