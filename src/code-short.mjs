// Pure ESM engine for Narrated Code-Drawn Shorts (HTML / Canvas / Three.js external scene folders).
// Zero external or Node built-in dependencies so Studio UI, Electron main, MCP tools, and tests share one source of truth.

export const CODE_SHORT_WIDTH = 1080;
export const CODE_SHORT_HEIGHT = 1920;
export const CODE_SHORT_FPS = 30;
export const OUTRO_HOLD_SECONDS = 3.5;
export const KEYFRAME_COUNT = 12;
export const DEFAULT_THUMB_TIME_SEC = 1.2;

export const KEYFRAME_GRID = Object.freeze({
  cols: 6,
  rows: 2,
  tileWidth: 320,
  tileHeight: 568,
});

export const CODE_SHORT_RENDER_MODES = Object.freeze(['2d', '3d']);

export const CODE_SHORT_QA_THRESHOLDS = Object.freeze({
  targetLufs: -14.0,
  lufsTolerance: 0.5,
  maxTruePeakDb: -1.0,
  minWhisperMatchPct: 98.0,
  maxDurationDeltaSec: 0.15,
});

export const CODE_SHORT_MIX_DEFAULTS = Object.freeze({
  musicGainDb: -7,
  sidechainThreshold: 0.03,
  sidechainRatio: 6,
  sidechainAttackMs: 40,
  sidechainReleaseMs: 450,
  targetLufs: -14,
  targetTruePeakDb: -2.0,
  targetLra: 11,
  limiterLimit: 0.76,
  fadeOutSec: 0.5,
  musicTailPadSec: 0.6,
  audioRate: 48000,
  audioBitrate: '192k',
});

export const DEFAULT_KIT_ASSETS = Object.freeze(['common.js', 'kit.js', 'rich.js', 'base.js']);

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function normSlashes(p) {
  return String(p || '').trim().replace(/\\/g, '/');
}

function isRelativeSafePath(rel) {
  const s = normSlashes(rel);
  if (!s || s.includes('\0')) return false;
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s)) return false;
  const parts = s.split('/');
  return !parts.some((seg) => seg === '..');
}

/**
 * Sanitizes a short slug to lowercase ASCII letters, digits, dashes, and underscores.
 */
export function sanitizeShortSlug(raw, fallback = 'code-short') {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return clean || fallback;
}

/**
 * Normalizes external code-drawn short project configuration (scene folder binding — never an embedded IDE).
 */
export function normalizeCodeShortConfig(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const renderMode = String(src.renderMode || (src.need3d ? '3d' : '2d')).trim().toLowerCase();
  const entryHtml = String(src.entryHtml || 'index.html').trim() || 'index.html';
  const sceneDir = String(src.sceneDir || '').trim();
  const slugFromDir = sceneDir
    ? normSlashes(sceneDir).replace(/\/+$/, '').split('/').pop()
    : '';
  const slug = sanitizeShortSlug(src.slug || slugFromDir || src.title || 'code-short');
  const width = Number.isFinite(Number(src.width)) && Number(src.width) > 0
    ? Math.floor(Number(src.width))
    : CODE_SHORT_WIDTH;
  const height = Number.isFinite(Number(src.height)) && Number(src.height) > 0
    ? Math.floor(Number(src.height))
    : CODE_SHORT_HEIGHT;
  const fps = Number.isFinite(Number(src.fps)) && Number(src.fps) > 0
    ? Number(src.fps)
    : CODE_SHORT_FPS;
  const outroHoldSec = Number.isFinite(Number(src.outroHoldSec)) && Number(src.outroHoldSec) >= 0
    ? round3(Number(src.outroHoldSec))
    : OUTRO_HOLD_SECONDS;
  const thumbTimeSec = Number.isFinite(Number(src.thumbTimeSec)) && Number(src.thumbTimeSec) >= 0
    ? round3(Number(src.thumbTimeSec))
    : DEFAULT_THUMB_TIME_SEC;
  const kitAssets = Array.isArray(src.kitAssets)
    ? [...new Set(src.kitAssets.map((a) => String(a || '').trim()).filter(Boolean))]
    : [...DEFAULT_KIT_ASSETS, ...(renderMode === '3d' ? ['earth3d.js'] : [])];

  return {
    externalSceneOnly: true,
    slug,
    title: String(src.title || slug).trim(),
    sceneDir,
    entryHtml,
    renderMode,
    narrator: String(src.narrator || '').trim(),
    pace: String(src.pace || 'slow').trim().toLowerCase() === 'normal' ? 'normal' : 'slow',
    width,
    height,
    fps,
    outroHoldSec,
    thumbTimeSec,
    workDir: String(src.workDir || '').trim(),
    outputDir: String(src.outputDir || '').trim(),
    voiceDir: String(src.voiceDir || '').trim(),
    timingsFile: String(src.timingsFile || '').trim(),
    narrationWav: String(src.narrationWav || '').trim(),
    musicMasterWav: String(src.musicMasterWav || '').trim(),
    kitAssets,
    approvals: createApprovalState(src.approvals),
  };
}

/**
 * Validates a code-drawn short project configuration for binding an external HTML/Canvas/Three.js scene folder.
 * Optionally checks against a list/Set of files present in `sceneDir`.
 */
export function validateCodeShortConfig(input, { existingFiles = null } = {}) {
  const config = normalizeCodeShortConfig(input);
  const errors = [];
  const warnings = [];

  if (!config.sceneDir) {
    errors.push('sceneDir is required to bind an external HTML/Canvas/Three.js scene folder.');
  } else if (config.sceneDir.includes('\0')) {
    errors.push('sceneDir contains an invalid null character.');
  }

  if (!isRelativeSafePath(config.entryHtml)) {
    errors.push('entryHtml must be a relative path inside sceneDir with no parent traversal.');
  } else if (!/\.html?$/i.test(config.entryHtml)) {
    errors.push('entryHtml must point to an .html file (for example index.html).');
  }

  if (!CODE_SHORT_RENDER_MODES.includes(config.renderMode)) {
    errors.push(`renderMode must be one of: ${CODE_SHORT_RENDER_MODES.join(', ')}.`);
  }

  if (!Number.isInteger(config.width) || config.width < 64 || config.width % 2 !== 0) {
    errors.push('width must be an even integer >= 64.');
  }
  if (!Number.isInteger(config.height) || config.height < 64 || config.height % 2 !== 0) {
    errors.push('height must be an even integer >= 64.');
  }
  if (!Number.isFinite(config.fps) || config.fps < 1 || config.fps > 120) {
    errors.push('fps must be between 1 and 120.');
  }
  if (!Number.isFinite(config.outroHoldSec) || config.outroHoldSec < 0 || config.outroHoldSec > 30) {
    errors.push('outroHoldSec must be between 0 and 30 seconds.');
  }

  for (const asset of config.kitAssets) {
    if (!isRelativeSafePath(asset)) {
      errors.push(`kitAssets entry "${asset}" must stay inside sceneDir.`);
    }
  }

  if (existingFiles) {
    const fileSet = new Set(
      (existingFiles instanceof Set ? [...existingFiles] : Array.isArray(existingFiles) ? existingFiles : [])
        .map((f) => normSlashes(f).replace(/^\.?\//, '').toLowerCase()),
    );
    const entryNorm = normSlashes(config.entryHtml).replace(/^\.?\//, '').toLowerCase();
    if (!fileSet.has(entryNorm)) {
      errors.push(`Entry file "${config.entryHtml}" was not found in sceneDir.`);
    }
    const missingKit = config.kitAssets.filter(
      (asset) => !fileSet.has(normSlashes(asset).replace(/^\.?\//, '').toLowerCase()),
    );
    if (missingKit.length) {
      warnings.push(`Optional shared kit asset(s) not found in sceneDir: ${missingKit.join(', ')}.`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    config,
  };
}

/**
 * Extracts and validates ordered spoken timing lines from an approved timings.json object or array.
 */
export function extractTimingLines(timingsInput) {
  const rawLines = Array.isArray(timingsInput)
    ? timingsInput
    : (Array.isArray(timingsInput?.lines) ? timingsInput.lines : null);

  if (!rawLines || !rawLines.length) {
    throw new Error('Approved timings.json must contain a non-empty lines array.');
  }

  return rawLines.map((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Timing line #${idx + 1} must be an object.`);
    }
    const start = Number(entry.start);
    const end = Number(entry.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) {
      throw new Error(`Timing line #${idx + 1} has invalid start/end range (${entry.start}..${entry.end}).`);
    }
    const text = String(entry.text ?? entry.caption ?? '').trim();
    const saidAs = entry.said_as != null
      ? String(entry.said_as).trim()
      : (entry.saidAs != null ? String(entry.saidAs).trim() : null);

    return {
      index: idx,
      line: String(entry.line || `s${String(idx + 1).padStart(2, '0')}`),
      text,
      saidAs: saidAs || null,
      moodClip: String(entry.mood_clip || entry.moodClip || 'calm'),
      start: round3(start),
      end: round3(end),
      wordMatch: Number.isFinite(Number(entry.word_match)) ? Number(entry.word_match) : null,
      similarity: Number.isFinite(Number(entry.similarity)) ? Number(entry.similarity) : null,
      heard: entry.heard != null ? String(entry.heard) : null,
    };
  });
}

/**
 * Computes exact Short runtime: last line end + 3.5 s outro hold (logo + CTA).
 */
export function computeShortDuration(timingsInput, { outroHoldSec = OUTRO_HOLD_SECONDS, fps = CODE_SHORT_FPS } = {}) {
  const lines = extractTimingLines(timingsInput);
  const hold = Number.isFinite(Number(outroHoldSec)) && Number(outroHoldSec) >= 0
    ? round3(Number(outroHoldSec))
    : OUTRO_HOLD_SECONDS;
  const frameRate = Number.isFinite(Number(fps)) && Number(fps) > 0 ? Number(fps) : CODE_SHORT_FPS;
  const firstStart = round3(Math.min(...lines.map((l) => l.start)));
  const lastEnd = round3(Math.max(...lines.map((l) => l.end)));
  const totalSeconds = round3(lastEnd + hold);
  const frames = Math.round(totalSeconds * frameRate);

  return {
    lineCount: lines.length,
    firstStart,
    lastEnd,
    outroHoldSec: hold,
    totalSeconds,
    fps: frameRate,
    frames,
  };
}

/**
 * Computes a stable signature for approved timings so downstream approval gates detect stale renders.
 */
export function computeTimingsSignature(timingsInput) {
  const lines = extractTimingLines(timingsInput);
  const payload = lines.map((l) => `${l.start.toFixed(3)}:${l.end.toFixed(3)}:${l.text}`).join('|');
  // FNV-1a 32-bit hex (zero Node deps)
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `t${lines.length}-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Computes deterministic keyframe timestamps (default 12 frames for the 6x2 keyframes.jpg review sheet):
 * opening title frame, line midpoints, logo reveal (last_end + 1.6s), and outro end (dur - 0.6s).
 */
export function computeKeyframeTimes(
  timingsInput,
  { outroHoldSec = OUTRO_HOLD_SECONDS, count = KEYFRAME_COUNT, openingSec = 1.0 } = {},
) {
  const lines = extractTimingLines(timingsInput);
  const { lastEnd, totalSeconds } = computeShortDuration(lines, { outroHoldSec });
  const targetCount = Math.max(1, Math.min(24, Math.floor(Number(count) || KEYFRAME_COUNT)));

  const safeTime = (t) => round2(clamp(t, 0, Math.max(0, totalSeconds - 0.05)));
  const opening = safeTime(Math.min(openingSec, Math.max(0.2, totalSeconds * 0.05)));
  const logoFrame = safeTime(Math.min(lastEnd + 1.6, Math.max(0, totalSeconds - 1.2)));
  const endFrame = safeTime(Math.max(0, totalSeconds - 0.6));

  // Natural reference points matching render_cdp.js: opening, line midpoints (i = 1..N-1), logo, end.
  const midpoints = [];
  for (let i = 1; i < lines.length; i += 1) {
    midpoints.push(safeTime((lines[i].start + lines[i].end) / 2));
  }
  const firstMid = safeTime((lines[0].start + lines[0].end) / 2);

  let picked = [opening, ...midpoints, logoFrame, endFrame];

  // If fewer than targetCount (e.g. 9-line Short gives 11 points), insert line 0 midpoint then bisect largest gaps.
  const pushUnique = (arr, t) => {
    const val = safeTime(t);
    if (!arr.some((x) => Math.abs(x - val) < 0.05)) {
      arr.push(val);
      arr.sort((a, b) => a - b);
      return true;
    }
    return false;
  };

  // Deduplicate initial picks while preserving order
  const dedup = [];
  for (const t of picked) pushUnique(dedup, t);
  picked = dedup;

  if (picked.length < targetCount && firstMid > opening + 0.15) {
    pushUnique(picked, firstMid);
  }

  let guard = 0;
  while (picked.length < targetCount && guard < 64) {
    guard += 1;
    let bestIdx = 0;
    let bestGap = -1;
    for (let i = 0; i < picked.length - 1; i += 1) {
      const gap = picked[i + 1] - picked[i];
      if (gap > bestGap) {
        bestGap = gap;
        bestIdx = i;
      }
    }
    if (bestGap < 0.1) {
      const frac = round2(((picked.length) / (targetCount + 1)) * totalSeconds);
      picked.push(safeTime(frac));
      picked.sort((a, b) => a - b);
    } else {
      const mid = round2((picked[bestIdx] + picked[bestIdx + 1]) / 2);
      if (!pushUnique(picked, mid)) {
        picked.push(mid);
        picked.sort((a, b) => a - b);
      }
    }
  }

  // If more than targetCount, keep opening, logoFrame, endFrame and evenly sample the interior.
  if (picked.length > targetCount) {
    if (targetCount <= 3) {
      picked = [opening, logoFrame, endFrame].slice(0, targetCount);
    } else {
      const innerSlots = targetCount - 3;
      const interior = picked.slice(1, -2);
      const sampled = [];
      for (let i = 0; i < innerSlots; i += 1) {
        const pos = innerSlots === 1
          ? Math.floor(interior.length / 2)
          : Math.round((i * (interior.length - 1)) / (innerSlots - 1));
        sampled.push(interior[clamp(pos, 0, interior.length - 1)]);
      }
      picked = [opening, ...sampled, logoFrame, endFrame];
    }
  }

  return picked.slice(0, targetCount);
}

/**
 * Generates `<sceneDir>/lines.js` (`window.LINES=[...];\n`) so captions always match the voiced script.
 */
export function generateLinesJs(linesOrTimings) {
  let texts;
  if (Array.isArray(linesOrTimings) && linesOrTimings.every((x) => typeof x === 'string')) {
    texts = linesOrTimings.map((s) => String(s));
  } else {
    texts = extractTimingLines(linesOrTimings).map((l) => l.text);
  }
  if (!texts.length) {
    throw new Error('Cannot generate lines.js from an empty line list.');
  }
  return `window.LINES=${JSON.stringify(texts)};\n`;
}

/**
 * Generates `<sceneDir>/timings.js` (`window.TIMINGS=[[start,end],...];\n`) from approved timings.json.
 */
export function generateTimingsJs(timingsInput) {
  const lines = extractTimingLines(timingsInput);
  const pairs = lines.map((l) => [round3(l.start), round3(l.end)]);
  return `window.TIMINGS=${JSON.stringify(pairs)};\n`;
}

/**
 * Generates `<sceneDir>/parts.js` (`window.PARTS={...};\n`).
 */
export function generatePartsJs(partsMap = {}) {
  const safe = partsMap && typeof partsMap === 'object' && !Array.isArray(partsMap) ? partsMap : {};
  return `window.PARTS=${JSON.stringify(safe)};\n`;
}

export const CAMPAIGN_DEFAULTS = Object.freeze({
  formats: Object.freeze(['9:16', '16:9']),
  languages: Object.freeze(['en', 'te', 'hi']),
  hookCount: 3,
});

export const MOBILE_READABILITY_THRESHOLDS = Object.freeze({
  previewWidthPx: 360,
  minScaledCaptionPx: 11,
  minScaledTitlePx: 14,
  verticalSafeTopPct: 15,
  verticalSafeBottomPct: 85,
});

/**
 * Validates and normalizes a MotionKit v1.1 `window.CAMPAIGN` manifest
 * (default 3 hooks x 2 formats x 3 languages = 18 deterministic variants).
 */
export function validateCampaignManifest(input = {}) {
  const errors = [];
  const warnings = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['Campaign manifest must be an object.'], warnings, manifest: null, variantCount: 0 };
  }

  const hooksRaw = Array.isArray(input.hooks) ? input.hooks : [];
  if (!hooksRaw.length) {
    errors.push('Campaign manifest requires at least one hook in hooks[].');
  }
  const hooks = hooksRaw.map((h, idx) => {
    if (typeof h === 'string') {
      return { id: `hook-${idx + 1}`, text: h.trim(), localized: {} };
    }
    const id = sanitizeShortSlug(h?.id || `hook-${idx + 1}`, `hook-${idx + 1}`);
    const text = String(h?.text || '').trim();
    const localized = h?.localized && typeof h.localized === 'object' ? { ...h.localized } : {};
    return { id, text, localized };
  });

  const formats = Array.isArray(input.formats) && input.formats.length
    ? [...new Set(input.formats.map((f) => String(typeof f === 'string' ? f : f?.id || '').trim()).filter(Boolean))]
    : [...CAMPAIGN_DEFAULTS.formats];
  const languages = Array.isArray(input.languages) && input.languages.length
    ? [...new Set(input.languages.map((l) => String(l || '').trim().toLowerCase()).filter(Boolean))]
    : [...CAMPAIGN_DEFAULTS.languages];

  if (hooks.length < CAMPAIGN_DEFAULTS.hookCount) {
    warnings.push(`Campaign has ${hooks.length} hook(s); recommended matrix is 3 hooks x 2 formats x 3 languages (18 variants).`);
  }

  const manifest = {
    version: 1,
    id: sanitizeShortSlug(input.id || input.slug || 'campaign', 'campaign'),
    hooks,
    formats,
    languages,
    ...(input.activeHook ? { activeHook: String(input.activeHook) } : {}),
    ...(input.activeFormat ? { activeFormat: String(input.activeFormat) } : {}),
    ...(input.activeLang ? { activeLang: String(input.activeLang).toLowerCase() } : {}),
    ...(input.utm && typeof input.utm === 'object' ? { utm: { ...input.utm } } : {}),
  };

  const variantCount = hooks.length * formats.length * languages.length;
  return { ok: errors.length === 0, errors, warnings, manifest, variantCount };
}

/**
 * Generates `<sceneDir>/campaign.js` (`window.CAMPAIGN={...};\n`) for MotionKit v1.1 multi-variant Shorts.
 */
export function generateCampaignJs(manifestInput = {}) {
  const check = validateCampaignManifest(manifestInput);
  if (!check.ok) {
    throw new Error(`Invalid campaign manifest: ${check.errors.join(' ')}`);
  }
  return `window.CAMPAIGN=${JSON.stringify(check.manifest)};\n`;
}

/**
 * Evaluates 360px mobile viewport readability for the contact-sheet audit gate.
 * Ensures captions/titles remain legible when a 1080x1920 or 1920x1080 canvas is scaled down to 360px phone width,
 * and checks vertical safe-zone margins and horizontal overflow.
 */
export function evaluateMobileReadability(metrics = {}, thresholds = {}) {
  const m = metrics && typeof metrics === 'object' ? metrics : {};
  const t = { ...MOBILE_READABILITY_THRESHOLDS, ...(thresholds || {}) };
  const canvasWidth = Number(m.width) > 0 ? Number(m.width) : CODE_SHORT_WIDTH;
  const canvasHeight = Number(m.height) > 0 ? Number(m.height) : CODE_SHORT_HEIGHT;
  const scale = t.previewWidthPx / canvasWidth;
  const captionPx = Number(m.captionFontPx ?? m.minCaptionPx ?? 42);
  const titlePx = Number(m.titleFontPx ?? m.minTitlePx ?? 64);
  const scaledCaptionPx = round2(captionPx * scale);
  const scaledTitlePx = round2(titlePx * scale);
  const overflowPx = Math.max(0, Number(m.horizontalOverflowPx) || 0);
  const isVertical = canvasHeight > canvasWidth;
  const topPct = m.captionTopPct != null ? Number(m.captionTopPct) : 20;
  const bottomPct = m.captionBottomPct != null ? Number(m.captionBottomPct) : 80;

  const issues = [];
  if (scaledCaptionPx < t.minScaledCaptionPx) {
    issues.push(`Caption size scales to ${scaledCaptionPx}px at ${t.previewWidthPx}px mobile width (min ${t.minScaledCaptionPx}px).`);
  }
  if (scaledTitlePx < t.minScaledTitlePx) {
    issues.push(`Title size scales to ${scaledTitlePx}px at ${t.previewWidthPx}px mobile width (min ${t.minScaledTitlePx}px).`);
  }
  if (overflowPx > 0) {
    issues.push(`Horizontal text/card overflow of ${overflowPx}px detected at ${t.previewWidthPx}px mobile width.`);
  }
  if (isVertical && (topPct < t.verticalSafeTopPct || bottomPct > t.verticalSafeBottomPct)) {
    issues.push(`Vertical caption band (${topPct}%-${bottomPct}%) exceeds mobile safe zone (${t.verticalSafeTopPct}%-${t.verticalSafeBottomPct}%).`);
  }

  return {
    ok: issues.length === 0,
    previewWidthPx: t.previewWidthPx,
    scale: round3(scale),
    scaledCaptionPx,
    scaledTitlePx,
    overflowPx,
    issues,
  };
}

/**
 * Evaluates MD5 determinism across two independent seek(t) capture passes.
 * Every sampled timestamp must produce an identical MD5 digest.
 */
export function evaluateDeterminismCheck(passA = [], passB = []) {
  const a = Array.isArray(passA) ? passA : [];
  const b = Array.isArray(passB) ? passB : [];
  if (!a.length || a.length !== b.length) {
    return {
      ok: false,
      deterministic: false,
      checkedFrames: Math.min(a.length, b.length),
      mismatchedFrames: [],
      message: `Determinism check requires equal non-empty hash lists (got ${a.length} vs ${b.length}).`,
    };
  }
  const mismatchedFrames = [];
  for (let i = 0; i < a.length; i += 1) {
    const hashA = typeof a[i] === 'string' ? a[i] : String(a[i]?.md5 || '');
    const hashB = typeof b[i] === 'string' ? b[i] : String(b[i]?.md5 || '');
    const time = typeof a[i] === 'object' && a[i]?.t != null ? a[i].t : i;
    if (!hashA || !hashB || hashA !== hashB) {
      mismatchedFrames.push({ index: i, t: time, passA: hashA, passB: hashB });
    }
  }
  const ok = mismatchedFrames.length === 0;
  return {
    ok,
    deterministic: ok,
    checkedFrames: a.length,
    mismatchedFrames,
    message: ok
      ? `MD5 determinism PASS (${a.length}/${a.length} seek(t) frames byte-identical).`
      : `MD5 determinism FAIL (${mismatchedFrames.length}/${a.length} frame(s) drifted across seek(t) passes).`,
  };
}

/**
 * Generates the complete synced scene script bundle (`lines.js`, `timings.js`, `parts.js`) plus runtime & 12 keyframe times.
 */
export function generateSceneBundle(
  timingsInput,
  { parts = {}, outroHoldSec = OUTRO_HOLD_SECONDS, fps = CODE_SHORT_FPS, keyframeCount = KEYFRAME_COUNT } = {},
) {
  const lines = extractTimingLines(timingsInput);
  const runtime = computeShortDuration(lines, { outroHoldSec, fps });
  const keyframeTimes = computeKeyframeTimes(lines, { outroHoldSec, count: keyframeCount });
  return {
    linesJs: generateLinesJs(lines),
    timingsJs: generateTimingsJs(lines),
    partsJs: generatePartsJs(parts),
    runtime,
    keyframeTimes,
    timingsSignature: computeTimingsSignature(lines),
    lineCount: lines.length,
  };
}

// ---------------------------------------------------------------------------
// Mandatory Approval Gate State Machine
// ---------------------------------------------------------------------------

/**
 * Creates a normalized approval state object tracking English voice audition and 12-frame keyframe preview gates.
 */
export function createApprovalState(initial = {}) {
  const s = initial && typeof initial === 'object' ? initial : {};
  return {
    voiceSampleReady: Boolean(s.voiceSampleReady || s.voiceSampleFile),
    voiceSampleFile: String(s.voiceSampleFile || ''),
    voiceApproved: Boolean(s.voiceApproved),
    voiceApprovedAt: s.voiceApproved && s.voiceApprovedAt ? String(s.voiceApprovedAt) : null,
    voiceNotes: String(s.voiceNotes || ''),
    keyframesReady: Boolean(s.keyframesReady || s.keyframesFile),
    keyframesFile: String(s.keyframesFile || ''),
    thumbFile: String(s.thumbFile || ''),
    keyframesApproved: Boolean(s.keyframesApproved),
    keyframesApprovedAt: s.keyframesApproved && s.keyframesApprovedAt ? String(s.keyframesApprovedAt) : null,
    keyframesNotes: String(s.keyframesNotes || ''),
    timingsSignature: String(s.timingsSignature || ''),
    explicitUserConfirmation: Boolean(s.explicitUserConfirmation),
    confirmationReason: String(s.confirmationReason || ''),
  };
}

/**
 * Pure immutable transition for the Code-Drawn Short approval gate state machine.
 */
export function transitionApprovalState(state, event, payload = {}) {
  const cur = createApprovalState(state);
  const now = String(payload.now || new Date().toISOString());

  switch (event) {
    case 'voice_sample_exported': {
      const nextSig = payload.timingsSignature ? String(payload.timingsSignature) : cur.timingsSignature;
      const changed = Boolean(cur.timingsSignature && nextSig && cur.timingsSignature !== nextSig);
      return {
        ...cur,
        voiceSampleReady: true,
        voiceSampleFile: String(payload.voiceSampleFile || cur.voiceSampleFile || ''),
        timingsSignature: nextSig,
        // Changing narration invalidates stale voice & keyframe approvals so stale sheets cannot slip through.
        ...(changed
          ? {
              voiceApproved: false,
              voiceApprovedAt: null,
              keyframesReady: false,
              keyframesApproved: false,
              keyframesApprovedAt: null,
            }
          : {}),
      };
    }
    case 'approve_voice':
      return {
        ...cur,
        voiceSampleReady: true,
        voiceApproved: true,
        voiceApprovedAt: now,
        voiceNotes: payload.notes !== undefined ? String(payload.notes) : cur.voiceNotes,
      };
    case 'reject_voice':
      return {
        ...cur,
        voiceApproved: false,
        voiceApprovedAt: null,
        voiceNotes: payload.notes !== undefined ? String(payload.notes) : cur.voiceNotes,
        // Re-voicing invalidates any earlier keyframe sheet approval.
        keyframesApproved: false,
        keyframesApprovedAt: null,
      };
    case 'preview_rendered': {
      const nextSig = payload.timingsSignature ? String(payload.timingsSignature) : cur.timingsSignature;
      return {
        ...cur,
        keyframesReady: true,
        keyframesFile: String(payload.keyframesFile || cur.keyframesFile || ''),
        thumbFile: String(payload.thumbFile || cur.thumbFile || ''),
        timingsSignature: nextSig,
        // Fresh preview requires fresh human inspection before render.
        keyframesApproved: false,
        keyframesApprovedAt: null,
      };
    }
    case 'approve_keyframes':
      return {
        ...cur,
        keyframesReady: true,
        keyframesApproved: true,
        keyframesApprovedAt: now,
        keyframesNotes: payload.notes !== undefined ? String(payload.notes) : cur.keyframesNotes,
      };
    case 'reject_keyframes':
      return {
        ...cur,
        keyframesApproved: false,
        keyframesApprovedAt: null,
        keyframesNotes: payload.notes !== undefined ? String(payload.notes) : cur.keyframesNotes,
      };
    case 'confirm_override':
      return {
        ...cur,
        explicitUserConfirmation: Boolean(payload.confirmed !== false),
        confirmationReason: String(payload.reason || cur.confirmationReason || 'User explicitly confirmed full render.'),
      };
    case 'reset':
      return createApprovalState({});
    default:
      throw new Error(`Unknown approval gate event "${String(event)}".`);
  }
}

/**
 * Returns the current human-readable gate stage.
 */
export function getApprovalStage(state) {
  const s = createApprovalState(state);
  if (s.voiceApproved && s.keyframesApproved) return 'ready_to_render';
  if (!s.voiceApproved) return s.voiceSampleReady ? 'voice_pending' : 'voice_sample_needed';
  if (!s.keyframesReady) return 'preview_needed';
  return 'keyframes_pending';
}

/**
 * Evaluates whether full 30 fps render & audio mix is permitted under the mandatory approval gates.
 */
export function canRenderCodeShort(state, { allowExplicitOverride = false, expectedTimingsSignature = '' } = {}) {
  const s = createApprovalState(state);
  const missingGates = [];
  const reasons = [];

  if (!s.voiceApproved) {
    missingGates.push('voiceApproved');
    reasons.push('English voice sample must be auditioned and approved (voiceApproved) before full render/mix.');
  }
  if (!s.keyframesApproved) {
    missingGates.push('keyframesApproved');
    reasons.push('12-frame keyframes.jpg contact sheet must be reviewed and approved (keyframesApproved) before full render/mix.');
  }
  if (expectedTimingsSignature && s.timingsSignature && expectedTimingsSignature !== s.timingsSignature) {
    missingGates.push('timingsCurrent');
    reasons.push('Narration timings changed after approval; re-generate keyframes.jpg and re-approve before rendering.');
  }

  if (missingGates.length === 0) {
    return {
      allowed: true,
      overridden: false,
      stage: 'ready_to_render',
      missingGates: [],
      reasons: [],
    };
  }

  if (allowExplicitOverride === true && s.explicitUserConfirmation === true) {
    return {
      allowed: true,
      overridden: true,
      stage: 'override_confirmed',
      missingGates,
      reasons,
      confirmationReason: s.confirmationReason,
    };
  }

  return {
    allowed: false,
    overridden: false,
    stage: getApprovalStage(s),
    missingGates,
    reasons,
  };
}

/**
 * Throws an `APPROVAL_GATE_BLOCKED` error unless both approval gates pass (or explicit user confirmation is active).
 */
export function assertRenderGatesApproved(state, options = {}) {
  const verdict = canRenderCodeShort(state, options);
  if (!verdict.allowed) {
    const err = new Error(`Full render blocked by mandatory approval gates (${verdict.missingGates.join(', ')}): ${verdict.reasons.join(' ')}`);
    err.code = 'APPROVAL_GATE_BLOCKED';
    err.missingGates = verdict.missingGates;
    err.reasons = verdict.reasons;
    err.stage = verdict.stage;
    throw err;
  }
  return verdict;
}

// ---------------------------------------------------------------------------
// Pure jobs.txt Formatter (with mandatory leading `#` header guard)
// ---------------------------------------------------------------------------

const VALID_CUES = new Set(['c', 'c-', 'c*', 'c+', 't', 't-', 't*', 't+']);

/**
 * Formats one or more narrated voice jobs into `jobs.txt` format.
 * ALWAYS prepends a leading `#` header line so downstream tools splitting on "\n== " never skip the first block.
 */
export function formatJobsTxt(
  jobsInput,
  { header = '# Narrated Short voice jobs (leading comment ensures first == block is always parsed)' } = {},
) {
  const jobs = Array.isArray(jobsInput) ? jobsInput : [jobsInput];
  if (!jobs.length) {
    throw new Error('formatJobsTxt requires at least one job definition.');
  }

  const rawHeader = String(header || '').trim();
  const headerLine = rawHeader
    ? (rawHeader.startsWith('#') ? rawHeader : `# ${rawHeader}`)
    : '# Narrated Short voice jobs';

  const blocks = [headerLine];

  for (let ji = 0; ji < jobs.length; ji += 1) {
    const job = jobs[ji];
    if (!job || typeof job !== 'object') {
      throw new Error(`Job #${ji + 1} must be an object.`);
    }
    const slug = sanitizeShortSlug(job.slug || '');
    if (!job.slug || !slug) {
      throw new Error(`Job #${ji + 1} is missing a slug.`);
    }
    const narrator = String(job.narrator || 'S12').trim() || 'S12';
    const pace = String(job.pace || 'slow').trim() || 'slow';
    const lang = String(job.lang || '').trim();
    const lines = Array.isArray(job.lines) ? job.lines : [];
    if (!lines.length) {
      throw new Error(`Job "${slug}" must have at least one line.`);
    }

    const headFields = [slug, narrator, pace, ...(lang ? [lang] : [])];
    const rowLines = [`== ${headFields.join(' | ')}`];

    for (let li = 0; li < lines.length; li += 1) {
      const item = lines[li];
      const text = typeof item === 'string'
        ? item.trim()
        : String(item?.text ?? item?.caption ?? '').trim();
      if (!text) {
        throw new Error(`Job "${slug}" line #${li + 1} has empty text.`);
      }
      const rawCue = typeof item === 'string' ? 'c' : String(item?.cue || (item?.tense ? 't' : 'c')).trim();
      const cue = VALID_CUES.has(rawCue) ? rawCue : 'c';
      const spoken = typeof item === 'string'
        ? ''
        : String(item?.spoken ?? item?.saidAs ?? item?.said_as ?? '').trim();
      const body = spoken && spoken !== text ? `${text} || ${spoken}` : text;
      rowLines.push(`${cue.padEnd(2, ' ')} | ${body}`);
    }

    blocks.push(rowLines.join('\n'));
  }

  return `${blocks.join('\n')}\n`;
}

/**
 * Parses `jobs.txt` using the same `\n== ` block split convention (verifying leading header safety).
 */
export function parseJobsTxt(text) {
  const src = String(text || '').replace(/\r\n/g, '\n');
  const parts = src.split('\n== ');
  const parsed = [];
  // parts[0] is the leading header/comment block before the first `\n== ` delimiter.
  for (let i = 1; i < parts.length; i += 1) {
    const rawLines = parts[i].split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    if (!rawLines.length) continue;
    const headCols = rawLines[0].split('|').map((s) => s.trim());
    const [slug, narrator = 'S12', pace = 'slow', lang = ''] = headCols;
    const lines = [];
    for (let r = 1; r < rawLines.length; r += 1) {
      const pipe = rawLines[r].indexOf('|');
      if (pipe < 0) continue;
      const cue = rawLines[r].slice(0, pipe).trim();
      const rest = rawLines[r].slice(pipe + 1).trim();
      const splitIdx = rest.indexOf('||');
      const caption = splitIdx >= 0 ? rest.slice(0, splitIdx).trim() : rest;
      const spoken = splitIdx >= 0 ? rest.slice(splitIdx + 2).trim() : null;
      lines.push({ cue, text: caption, spoken });
    }
    parsed.push({ slug, narrator, pace, ...(lang ? { lang } : {}), lines });
  }
  return parsed;
}

// ---------------------------------------------------------------------------
// Pure POST.md Generator with Fact Notes & Automatic UNCHECKED Tagging
// ---------------------------------------------------------------------------

/**
 * Formats fact-check notes, automatically tagging any unverified or sourceless entry with `UNCHECKED`.
 */
export function formatFactNotes(facts = []) {
  const list = Array.isArray(facts) ? facts : [];
  if (!list.length) {
    return {
      lines: ['- UNCHECKED: No verified fact sources attached yet. Verify all claims before posting.'],
      verifiedCount: 0,
      uncheckedCount: 1,
    };
  }

  const lines = [];
  let verifiedCount = 0;
  let uncheckedCount = 0;

  for (const item of list) {
    if (typeof item === 'string') {
      const text = item.trim();
      if (!text) continue;
      const alreadyUnchecked = /\bUNCHECKED\b/i.test(text);
      const hasUrl = /https?:\/\/\S+/i.test(text);
      const explicitlyFailed = /\b(HTTP\s*(4\d\d|5\d\d)|not opened|unverified|failed)\b/i.test(text);
      const explicitlyVerified = /\b(HTTP\s*200\s*checked|verified|checked)\b/i.test(text) && !alreadyUnchecked && !explicitlyFailed;

      if (alreadyUnchecked) {
        uncheckedCount += 1;
        lines.push(`- ${text}`);
      } else if (explicitlyFailed || (!hasUrl && !explicitlyVerified)) {
        uncheckedCount += 1;
        lines.push(`- UNCHECKED: ${text}`);
      } else if (hasUrl && !explicitlyVerified) {
        // URL given as raw string without explicit check confirmation -> mark UNCHECKED unless verified.
        uncheckedCount += 1;
        lines.push(`- UNCHECKED: ${text}`);
      } else {
        verifiedCount += 1;
        lines.push(`- ${text}`);
      }
      continue;
    }

    if (item && typeof item === 'object') {
      const url = String(item.url || '').trim();
      const source = String(item.source || '').trim();
      const detail = String(item.note || item.text || item.claim || '').trim();
      const status = Number(item.httpStatus);
      const isVerified = (item.verified === true || item.checked === true || status === 200) && item.verified !== false;

      if (isVerified && (url || source)) {
        verifiedCount += 1;
        const badge = status === 200 ? 'HTTP 200 checked' : 'verified';
        const ref = url || source;
        const suffix = detail ? ` (${detail})` : '';
        lines.push(`- Source (${badge}): ${ref}${suffix}`);
      } else {
        uncheckedCount += 1;
        const parts = [];
        if (detail) parts.push(detail);
        if (url || source) {
          const statusNote = Number.isFinite(status) && status > 0 ? ` [HTTP ${status}]` : '';
          parts.push(`source: ${url || source}${statusNote}`);
        }
        const body = parts.join(' — ') || 'Source not verified.';
        const cleaned = /^UNCHECKED\s*:/i.test(body) ? body : `UNCHECKED: ${body}`;
        lines.push(`- ${cleaned}`);
      }
    }
  }

  if (!lines.length) {
    return {
      lines: ['- UNCHECKED: No verified fact sources attached yet. Verify all claims before posting.'],
      verifiedCount: 0,
      uncheckedCount: 1,
    };
  }

  return { lines, verifiedCount, uncheckedCount };
}

/**
 * Generates a YouTube / Instagram Reels / X `POST.md` document with `Fact notes` and automatic `UNCHECKED` tags.
 */
export function generatePostMd(meta = {}) {
  const m = meta && typeof meta === 'object' ? meta : {};
  const title = String(m.title || m.slug || 'Untitled Short').trim();
  const shortNumber = String(m.shortNumber || m.number || '').trim();
  const reviewer = String(m.reviewer || '').trim();
  const waitingLabel = reviewer ? `waiting for ${reviewer}'s OK` : 'waiting for approval';
  const gateLine = reviewer
    ? `Nothing goes out without ${reviewer}'s OK.`
    : 'Nothing goes out without explicit approval.';

  const width = Number(m.width) || CODE_SHORT_WIDTH;
  const height = Number(m.height) || CODE_SHORT_HEIGHT;
  const lengthLabel = Number.isFinite(Number(m.lengthSec)) && Number(m.lengthSec) > 0
    ? `${Number(m.lengthSec).toFixed(1)} s`
    : '{LEN}';
  const lufsLabel = Number.isFinite(Number(m.lufs))
    ? `${Number(m.lufs).toFixed(1)} LUFS`
    : '-14 LUFS';

  const narrator = String(m.narrator || 'Narrator').trim();
  const category = String(m.category || 'Science & Technology').trim();
  const altTitles = Array.isArray(m.altTitles) ? m.altTitles.map((t) => String(t || '').trim()).filter(Boolean) : [];
  const description = String(m.description || '').trim();
  const ctaLine = String(m.ctaLine || 'Subscribe for more true stories. Original animation and original score.').trim();
  const hashtags = Array.isArray(m.hashtags)
    ? m.hashtags.map((h) => (String(h).startsWith('#') ? String(h) : `#${String(h)}`)).join(' ')
    : String(m.hashtags || '#Shorts').trim();
  const reelsHashtags = hashtags.replace(/#Shorts\b/gi, '#reels');
  const tags = Array.isArray(m.tags)
    ? m.tags.map((t) => String(t || '').trim()).filter(Boolean).join(', ')
    : String(m.tags || '').trim();
  const pinnedComment = String(m.pinnedComment || '').trim();
  const xText = String(m.xText || description || title).trim();
  const factSummary = formatFactNotes(m.facts);

  const heading = `# ${shortNumber ? `${shortNumber} · ` : ''}${title}: post text (${waitingLabel})`;
  const ytTitle = /#shorts\b/i.test(title) ? title : `${title} #shorts`;
  const altLine = altTitles.length
    ? `Other options: ${altTitles.map((a) => `"${/#shorts\b/i.test(a) ? a : `${a} #shorts`}"`).join(' · ')}`
    : '';

  const out = [
    heading,
    `Files: short.mp4 (${lengthLabel}, ${width}x${height}, voice + score, ${lufsLabel}) · thumbnail thumb.jpg · keyframes keyframes.jpg`,
    `${gateLine} Narration: ${narrator}, slow with pauses.`,
    'Made with AI tools (AI narration voice, code-drawn animation, original score).',
    '',
    '## YouTube',
    `**Title (pick):** ${ytTitle}`,
    ...(altLine ? [altLine] : []),
    '**Description:**',
    ...(description ? [description] : []),
    ctaLine,
    hashtags,
    ...(tags ? [`**Tags:** ${tags}`] : []),
    ...(pinnedComment ? [`**Pinned comment:** ${pinnedComment}`] : []),
    `**Settings:** Not made for kids · Category: ${category} · Altered or synthetic content: No (stylised drawn animation; the narration is an AI voice, so YouTube may add an AI label).`,
    '',
    '## Instagram Reels',
    title,
    reelsHashtags,
    '',
    '## X (one post, attach the mp4)',
    xText,
    '',
    '## Fact notes',
    ...factSummary.lines,
    '',
  ];

  return out.join('\n');
}

// ---------------------------------------------------------------------------
// Word Match, FFmpeg Parsers, Filter Builders, and QA Evaluator
// ---------------------------------------------------------------------------

function normalizeWords(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function lcsLength(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m || !n) return 0;
  let prev = new Uint32Array(n + 1);
  let curr = new Uint32Array(n + 1);
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      curr[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], curr[j - 1]);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }
  return prev[n];
}

/**
 * Computes Whisper word-match percentage (0..100) comparing heard transcript against the voiced script
 * (taking the better score between display text and `said_as` pronunciation text).
 */
export function computeWordMatchPct(heardText, expectedText, { saidAsText = '' } = {}) {
  const heard = normalizeWords(heardText);
  const expDisplay = normalizeWords(expectedText);
  const expSaid = saidAsText ? normalizeWords(saidAsText) : [];

  if (!expDisplay.length && !expSaid.length) return 100.0;
  if (!heard.length) return 0.0;

  const scoreAgainst = (ref) => {
    if (!ref.length) return 0;
    const matched = lcsLength(heard, ref);
    return (matched / ref.length) * 100;
  };

  const best = Math.max(scoreAgainst(expDisplay), scoreAgainst(expSaid));
  return Math.round(clamp(best, 0, 100) * 10) / 10;
}

/**
 * Extracts concatenated expected display text and `said_as` text from approved timings.json.
 */
export function buildExpectedScript(timingsInput) {
  const lines = extractTimingLines(timingsInput);
  return {
    text: lines.map((l) => l.text).filter(Boolean).join(' ').trim(),
    saidAs: lines.map((l) => l.saidAs || l.text).filter(Boolean).join(' ').trim(),
  };
}

/**
 * Parses media duration in seconds from `ffmpeg -hide_banner -i <file>` stderr.
 */
export function parseFfmpegDuration(stderr) {
  const m = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(String(stderr || ''));
  if (!m) return null;
  const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return Number.isFinite(sec) ? round3(sec) : null;
}

/**
 * Parses video stream dimensions, fps, and duration from `ffmpeg -hide_banner -i <file>` stderr.
 */
export function parseFfmpegVideoInfo(stderr) {
  const text = String(stderr || '');
  const durationSec = parseFfmpegDuration(text);
  let width = null;
  let height = null;
  let fps = null;

  for (const line of text.split(/\r?\n/)) {
    if (!/Stream\s+#/i.test(line) || !/Video:/i.test(line) || /attached pic/i.test(line)) continue;
    const dim = /,\s*(\d{2,5})x(\d{2,5})(?:[\s,[\]/]|$)/.exec(line);
    if (dim) {
      width = Number(dim[1]);
      height = Number(dim[2]);
    }
    const rate = /,\s*([\d.]+)\s*(?:fps|tbr)\b/i.exec(line);
    if (rate) {
      fps = Number(rate[1]);
    }
    break;
  }

  return { width, height, fps, durationSec };
}

/**
 * Parses integrated loudness (LUFS), true peak (dBFS/dBTP), and LRA from `ffmpeg ... -af ebur128=peak=true` stderr.
 */
export function parseEbur128(stderr) {
  const text = String(stderr || '');
  const iMatches = [...text.matchAll(/\bI:\s*(-?[\d.]+)\s*LUFS\b/g)];
  const pMatches = [...text.matchAll(/\bPeak:\s*(-?[\d.]+)\s*dBFS\b/g)];
  const lraMatches = [...text.matchAll(/\bLRA:\s*(-?[\d.]+)\s*LU\b/g)];
  const lufs = iMatches.length ? Number(iMatches[iMatches.length - 1][1]) : null;
  const truePeakDb = pMatches.length ? Number(pMatches[pMatches.length - 1][1]) : null;
  const lra = lraMatches.length ? Number(lraMatches[lraMatches.length - 1][1]) : null;
  return {
    lufs: Number.isFinite(lufs) ? lufs : null,
    truePeakDb: Number.isFinite(truePeakDb) ? truePeakDb : null,
    lra: Number.isFinite(lra) ? lra : null,
  };
}

/**
 * Parses the JSON summary emitted by FFmpeg's first-pass `loudnorm=...:print_format=json`.
 */
export function parseLoudnormJson(stderr) {
  const text = String(stderr || '');
  const start = text.lastIndexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    if (parsed && typeof parsed === 'object' && 'input_i' in parsed && 'input_tp' in parsed) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Builds the ducked narration + music pre-mix filter graph (music -7 dB, sidechain 0.03 / 6:1 / 40 ms / 450 ms).
 */
export function buildMixFilterGraph(durationSec, opts = {}) {
  const L = round3(Math.max(0.1, Number(durationSec) || 0));
  const rate = Number(opts.audioRate) || CODE_SHORT_MIX_DEFAULTS.audioRate;
  const gainDb = Number.isFinite(Number(opts.musicGainDb)) ? Number(opts.musicGainDb) : CODE_SHORT_MIX_DEFAULTS.musicGainDb;
  const threshold = Number(opts.sidechainThreshold) || CODE_SHORT_MIX_DEFAULTS.sidechainThreshold;
  const ratio = Number(opts.sidechainRatio) || CODE_SHORT_MIX_DEFAULTS.sidechainRatio;
  const attack = Number(opts.sidechainAttackMs) || CODE_SHORT_MIX_DEFAULTS.sidechainAttackMs;
  const release = Number(opts.sidechainReleaseMs) || CODE_SHORT_MIX_DEFAULTS.sidechainReleaseMs;
  const fadeOut = Math.min(L * 0.5, Number.isFinite(Number(opts.fadeOutSec)) ? Number(opts.fadeOutSec) : CODE_SHORT_MIX_DEFAULTS.fadeOutSec);
  const fadeStart = round3(Math.max(0, L - fadeOut));
  const hasMusic = opts.hasMusic !== false;

  if (!hasMusic) {
    const filterComplex = `[0:a]aresample=${rate},aformat=channel_layouts=stereo,apad,atrim=0:${L}${fadeOut > 0 ? `,afade=t=out:st=${fadeStart}:d=${round3(fadeOut)}` : ''}[a]`;
    return { filterComplex, durationSec: L };
  }

  const filterComplex = [
    `[0:a]aresample=${rate},aformat=channel_layouts=stereo,apad,atrim=0:${L},asplit=2[vo][key]`,
    `[1:a]aresample=${rate},aformat=channel_layouts=stereo,volume=${gainDb}dB,apad,atrim=0:${L}[m0]`,
    `[m0][key]sidechaincompress=threshold=${threshold}:ratio=${ratio}:attack=${attack}:release=${release}[md]`,
    `[vo][md]amix=inputs=2:duration=first:normalize=0${fadeOut > 0 ? `,afade=t=out:st=${fadeStart}:d=${round3(fadeOut)}` : ''}[a]`,
  ].join(';');

  return { filterComplex, durationSec: L };
}

/**
 * Builds the second-pass linear loudnorm + true-peak limiter audio filter string with exact duration pad/trim.
 */
export function buildSecondPassLoudnormFilter(measured, durationSec, opts = {}) {
  const L = round3(Math.max(0.1, Number(durationSec) || 0));
  const I = Number.isFinite(Number(opts.targetLufs)) ? Number(opts.targetLufs) : CODE_SHORT_MIX_DEFAULTS.targetLufs;
  const TP = Number.isFinite(Number(opts.targetTruePeakDb)) ? Number(opts.targetTruePeakDb) : CODE_SHORT_MIX_DEFAULTS.targetTruePeakDb;
  const LRA = Number.isFinite(Number(opts.targetLra)) ? Number(opts.targetLra) : CODE_SHORT_MIX_DEFAULTS.targetLra;
  const limit = Number.isFinite(Number(opts.limiterLimit)) ? Number(opts.limiterLimit) : CODE_SHORT_MIX_DEFAULTS.limiterLimit;
  const rate = Number(opts.audioRate) || CODE_SHORT_MIX_DEFAULTS.audioRate;

  const hasMeasured = measured
    && Number.isFinite(Number(measured.input_i))
    && Number.isFinite(Number(measured.input_tp))
    && Number.isFinite(Number(measured.input_lra))
    && Number.isFinite(Number(measured.input_thresh))
    && Number.isFinite(Number(measured.target_offset));

  const loudnorm = hasMeasured
    ? `loudnorm=I=${I}:TP=${TP}:LRA=${LRA}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true:print_format=summary`
    : `loudnorm=I=${I}:TP=${TP}:LRA=${LRA}`;

  return `${loudnorm},aresample=192000,alimiter=limit=${limit}:level=disabled:attack=1:release=50,aresample=${rate},apad,atrim=0:${L}`;
}

/**
 * Pure QA evaluator for a finished narrated Code-Drawn Short.
 * Validates duration parity, -14 +-0.5 LUFS, TP <= -1.0 dBTP, and Whisper word match >= 98%.
 */
export function checkCodeShortQA(metrics = {}, options = {}) {
  const m = metrics && typeof metrics === 'object' ? metrics : {};
  const t = { ...CODE_SHORT_QA_THRESHOLDS, ...(options.thresholds || options) };
  const requireWhisper = Boolean(options.requireWhisper);
  const checks = [];
  const errors = [];
  const warnings = [];

  // 1. Duration parity
  const actualDur = Number(m.durationSec ?? m.lengthSec ?? m.length_s);
  const expectedDur = m.expectedDurationSec != null ? Number(m.expectedDurationSec) : null;
  if (!Number.isFinite(actualDur) || actualDur <= 0) {
    const msg = 'Rendered Short duration is missing or zero.';
    checks.push({ id: 'duration_parity', ok: false, severity: 'error', actual: actualDur, expected: expectedDur, message: msg });
    errors.push(msg);
  } else if (expectedDur != null && Number.isFinite(expectedDur)) {
    const delta = round3(Math.abs(actualDur - expectedDur));
    const ok = delta <= t.maxDurationDeltaSec;
    const msg = ok
      ? `Duration ${actualDur.toFixed(2)}s matches expected ${expectedDur.toFixed(2)}s (delta ${delta.toFixed(3)}s <= ${t.maxDurationDeltaSec}s).`
      : `Duration ${actualDur.toFixed(2)}s differs from expected ${expectedDur.toFixed(2)}s by ${delta.toFixed(3)}s (max ${t.maxDurationDeltaSec}s).`;
    checks.push({ id: 'duration_parity', ok, severity: ok ? 'pass' : 'error', actual: actualDur, expected: expectedDur, delta, message: msg });
    if (!ok) errors.push(msg);
  } else {
    checks.push({
      id: 'duration_parity',
      ok: true,
      severity: 'pass',
      actual: actualDur,
      expected: null,
      message: `Measured duration ${actualDur.toFixed(2)}s.`,
    });
  }

  // 2. Integrated loudness (-14 +- 0.5 LUFS)
  const lufs = Number(m.lufs ?? m.I_LUFS);
  if (!Number.isFinite(lufs)) {
    const msg = 'Integrated loudness (LUFS) measurement is missing.';
    checks.push({ id: 'loudness_lufs', ok: false, severity: 'error', actual: null, target: t.targetLufs, tolerance: t.lufsTolerance, message: msg });
    errors.push(msg);
  } else {
    const diff = round3(Math.abs(lufs - t.targetLufs));
    const ok = diff <= t.lufsTolerance;
    const msg = ok
      ? `Loudness ${lufs.toFixed(1)} LUFS is within ${t.targetLufs} +- ${t.lufsTolerance} LUFS.`
      : `Loudness ${lufs.toFixed(1)} LUFS is outside ${t.targetLufs} +- ${t.lufsTolerance} LUFS.`;
    checks.push({ id: 'loudness_lufs', ok, severity: ok ? 'pass' : 'error', actual: lufs, target: t.targetLufs, tolerance: t.lufsTolerance, message: msg });
    if (!ok) errors.push(msg);
  }

  // 3. True Peak (<= -1.0 dBTP)
  const tp = Number(m.truePeakDb ?? m.true_peak ?? m.TP_dBFS);
  if (!Number.isFinite(tp)) {
    const msg = 'True peak (dBTP) measurement is missing.';
    checks.push({ id: 'true_peak', ok: false, severity: 'error', actual: null, max: t.maxTruePeakDb, message: msg });
    errors.push(msg);
  } else {
    const ok = tp <= t.maxTruePeakDb;
    const msg = ok
      ? `True peak ${tp.toFixed(1)} dBTP <= ${t.maxTruePeakDb.toFixed(1)} dBTP.`
      : `True peak ${tp.toFixed(1)} dBTP exceeds limit ${t.maxTruePeakDb.toFixed(1)} dBTP.`;
    checks.push({ id: 'true_peak', ok, severity: ok ? 'pass' : 'error', actual: tp, max: t.maxTruePeakDb, message: msg });
    if (!ok) errors.push(msg);
  }

  // 4. Whisper word match (>= 98%)
  const whisperRaw = m.whisperMatchPct ?? m.whisper_match;
  const whisper = whisperRaw === null || whisperRaw === undefined ? null : Number(whisperRaw);
  if (whisper === null || !Number.isFinite(whisper)) {
    if (requireWhisper) {
      const msg = 'Whisper word-match verification is required but was not provided.';
      checks.push({ id: 'whisper_match', ok: false, severity: 'error', actual: null, min: t.minWhisperMatchPct, message: msg });
      errors.push(msg);
    } else {
      const msg = 'Whisper word-match check skipped (no transcript supplied).';
      checks.push({ id: 'whisper_match', ok: true, severity: 'skipped', actual: null, min: t.minWhisperMatchPct, message: msg });
      warnings.push(msg);
    }
  } else {
    const ok = whisper >= t.minWhisperMatchPct;
    const msg = ok
      ? `Whisper word match ${whisper.toFixed(1)}% >= ${t.minWhisperMatchPct.toFixed(1)}%.`
      : `Whisper word match ${whisper.toFixed(1)}% is below ${t.minWhisperMatchPct.toFixed(1)}%.`;
    checks.push({ id: 'whisper_match', ok, severity: ok ? 'pass' : 'error', actual: whisper, min: t.minWhisperMatchPct, message: msg });
    if (!ok) errors.push(msg);
  }

  // 5. Optional video geometry check (1080x1920 @ 30fps)
  const expectedWidth = Number(options.expectedWidth) || CODE_SHORT_WIDTH;
  const expectedHeight = Number(options.expectedHeight) || CODE_SHORT_HEIGHT;
  if (m.width != null && m.height != null) {
    const w = Number(m.width);
    const h = Number(m.height);
    const ok = w === expectedWidth && h === expectedHeight;
    const msg = ok
      ? `Resolution ${w}x${h} matches target ${expectedWidth}x${expectedHeight}.`
      : `Resolution ${w}x${h} does not match expected ${expectedWidth}x${expectedHeight}.`;
    checks.push({ id: 'resolution', ok, severity: ok ? 'pass' : 'error', actual: `${w}x${h}`, expected: `${expectedWidth}x${expectedHeight}`, message: msg });
    if (!ok) errors.push(msg);
  }

  // 6. Optional unchecked facts advisory
  if (Number(m.uncheckedFactCount) > 0) {
    const msg = `${Number(m.uncheckedFactCount)} fact note(s) in POST.md are marked UNCHECKED — review before publishing.`;
    warnings.push(msg);
    checks.push({ id: 'fact_notes', ok: true, severity: 'warn', uncheckedCount: Number(m.uncheckedFactCount), message: msg });
  }

  // 7. Optional 360px mobile readability audit gate
  if (m.mobileReadability && typeof m.mobileReadability === 'object') {
    const mob = m.mobileReadability.issues ? m.mobileReadability : evaluateMobileReadability(m.mobileReadability);
    const msg = mob.ok
      ? `360px mobile readability PASS (caption ${mob.scaledCaptionPx}px, title ${mob.scaledTitlePx}px).`
      : `360px mobile readability FAIL: ${mob.issues.join(' ')}`;
    checks.push({ id: 'mobile_readability_360px', ok: mob.ok, severity: mob.ok ? 'pass' : 'error', ...mob, message: msg });
    if (!mob.ok) errors.push(msg);
  }

  // 8. Optional MD5 determinism audit gate
  if (m.determinism && typeof m.determinism === 'object') {
    const det = m.determinism;
    const ok = Boolean(det.ok && det.deterministic !== false);
    const msg = det.message || (ok ? 'MD5 determinism PASS.' : 'MD5 determinism FAIL.');
    checks.push({ id: 'md5_determinism', ok, severity: ok ? 'pass' : 'error', checkedFrames: det.checkedFrames || 0, mismatchedFrames: det.mismatchedFrames || [], message: msg });
    if (!ok) errors.push(msg);
  }

  return {
    ok: errors.length === 0,
    checks,
    errors,
    warnings,
    summary: errors.length === 0
      ? `PASS (${Number.isFinite(actualDur) ? `${actualDur.toFixed(1)}s` : 'n/a'}, ${Number.isFinite(lufs) ? `${lufs.toFixed(1)} LUFS` : 'n/a'}, TP ${Number.isFinite(tp) ? `${tp.toFixed(1)} dBTP` : 'n/a'}${whisper !== null && Number.isFinite(whisper) ? `, Whisper ${whisper.toFixed(1)}%` : ''})`
      : `FAIL (${errors.length} issue${errors.length === 1 ? '' : 's'}): ${errors[0]}`,
  };
}
