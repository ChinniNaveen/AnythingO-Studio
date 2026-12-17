// Spoken dialogue duration estimation and empirical video-prompt craft guards.
// Pure ESM module with zero external dependencies so UI, prompt builder, and tests share one rule set.

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g;
const INDIC_WORD_RE = /[\u0900-\u0dff]+/g;
const PAUSE_MINOR_RE = /[,;:、，；：]/g;
const PAUSE_MAJOR_RE = /[.!?…。！？]/g;
const OFF_SCREEN_RE = /^(voice|v\.?o|off|from behind)/i;

const DISTANCE_STOP_RE = /(?:stop(?:s|ping)?|halt(?:s|ing)?|pause(?:s|d|ing)?|freeze(?:s)?)\s+(?:at\s+|within\s+)?(?:about\s+|roughly\s+|around\s+|nearly\s+)?(\d+(?:\.\d+)?\s*(?:cm|mm|centimet(?:re|er)s?|met(?:re|er)s?|m\b|ft|feet|foot|inch(?:es)?)|half\s+a\s+met(?:re|er))|\b(?:within|about|roughly|around)\s+(\d+(?:\.\d+)?\s*(?:cm|mm|centimet(?:re|er)s?|met(?:re|er)s?|m\b|ft|feet|foot|inch(?:es)?)|half\s+a\s+met(?:re|er))\s+(?:away|from|of|before|short|off)\b/i;

/** Estimate spoken duration in seconds for a single line across Latin, CJK, and Indic scripts. */
export function estimateLineSeconds(text = '') {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return 0;

  const cjkMatches = raw.match(CJK_RE) || [];
  const withoutCjk = raw.replace(CJK_RE, ' ');
  const indicWords = (withoutCjk.match(INDIC_WORD_RE) || []).length;
  const remainder = withoutCjk.replace(INDIC_WORD_RE, ' ');
  const latinWords = remainder
    .split(/\s+/)
    .map((token) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter(Boolean)
    .length;

  const minorPauses = (raw.match(PAUSE_MINOR_RE) || []).length * 0.12;
  const majorPauses = (raw.match(PAUSE_MAJOR_RE) || []).length * 0.25;
  const base = cjkMatches.length / 4.1 + indicWords / 2.8 + latinWords / 2.6;
  const total = Math.max(0.6, base + minorPauses + majorPauses);
  return Math.round(total * 10) / 10;
}

/**
 * Estimate total spoken duration across `lines = [{ speaker, screen, line }]`, adding a 0.35 s pause between turns.
 */
export function estimateDialogueSeconds(lines = [], { onScreenOnly = false } = {}) {
  const list = Array.isArray(lines) ? lines : [];
  const active = list.filter((entry) => {
    if (!entry || !String(entry.line || '').trim()) return false;
    if (onScreenOnly && OFF_SCREEN_RE.test(String(entry.screen || 'on').trim())) return false;
    return true;
  });

  if (!active.length) return { seconds: 0, lineCount: 0 };
  const speechSeconds = active.reduce((sum, entry) => sum + estimateLineSeconds(entry.line), 0);
  const turnGaps = Math.max(0, active.length - 1) * 0.35;
  return {
    seconds: Math.round((speechSeconds + turnGaps) * 10) / 10,
    lineCount: active.length,
  };
}

/**
 * Warn when a shot's written dialogue needs clearly longer than the shot's clip length.
 */
export function dialogueFitWarning(shot = {}, clipSeconds = 5) {
  const clip = Number(clipSeconds);
  const lines = Array.isArray(shot?.lines) ? shot.lines : [];
  if (!lines.length || !(clip > 0)) return null;

  const est = estimateDialogueSeconds(lines);
  if (!est.lineCount) return null;

  const limit = Math.max(clip + 0.6, clip * 1.15);
  if (est.seconds <= limit) return null;

  const clipRounded = Math.round(clip * 10) / 10;
  return {
    key: 'dialogue',
    estimatedSeconds: est.seconds,
    clipSeconds: clipRounded,
    words: `The spoken lines need about ${est.seconds} s, which is longer than this ${clipRounded} s shot. Shorten the dialogue, raise the shot duration, or split the shot.`,
  };
}

/**
 * Warn when an action relies on an exact spatial stop distance ("stops 20 cm away") rather than a visible contact point.
 */
export function distanceStopWarning(text = '') {
  const m = DISTANCE_STOP_RE.exec(String(text || ''));
  if (!m) return null;
  const match = String(m[1] || m[2] || '').trim();
  return {
    key: 'distance',
    match,
    words: `Video models often ignore distance numbers like "${match}" and overshoot. Name a visible contact point instead (for example, "hand stops on the table edge").`,
  };
}
