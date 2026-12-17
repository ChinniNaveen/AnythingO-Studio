// Deterministic pre-export / pre-render Film & Cut Audit engine.
// Pure ESM with zero external or Node built-in dependencies so Electron, Studio UI, and tests share one implementation.
import { isEditOnly } from './edit-only.mjs';
import { filmShape } from './film-shape.mjs';
import { auditBoardDirecting, auditCutDirecting } from './directing-rules.mjs';

export const STATIC_HOLD_WARN_SEC = 1.5;
export const STATIC_HOLD_ERROR_SEC = 4.0;
export const STATIC_SHARE_ERROR_RATIO = 0.15;
export const TIMELINE_GAP_ERROR_SEC = 0.04;
export const OVER_TRIM_TOLERANCE_SEC = 0.05;
export const SPLIT_CONTINUATION_TOLERANCE_SEC = 0.15;
export const WORDS_PER_5S_MAX = 12;
export const FLAT_EMOTION_RUN = 4;

const STILL_EXT = /\.(png|jpe?g|webp|bmp)$/i;
const H3_PATH_RE = /minimax|pi_h3|(?:^|[-_\\/])h3(?:[-_.\s\\/]|$)/i;

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function normSlashes(p) {
  return String(p || '').trim().replace(/\\/g, '/').replace(/([^:])\/+/g, '$1/');
}

function resolveDots(slashPath) {
  if (!slashPath) return '';
  let prefix = '';
  let rest = slashPath;
  const drive = /^[A-Za-z]:\//.exec(slashPath);
  if (drive) {
    prefix = drive[0];
    rest = slashPath.slice(prefix.length);
  } else if (slashPath.startsWith('//')) {
    prefix = '//';
    rest = slashPath.slice(2);
  } else if (slashPath.startsWith('/')) {
    prefix = '/';
    rest = slashPath.slice(1);
  }
  const parts = [];
  for (const seg of rest.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length && parts[parts.length - 1] !== '..') parts.pop();
      else if (!prefix) parts.push('..');
    } else {
      parts.push(seg);
    }
  }
  return prefix + parts.join('/');
}

function resolveNormPath(p, filmRoot = '') {
  const s = normSlashes(p);
  if (!s) return '';
  const isAbs = /^(\/|[A-Za-z]:\/)/.test(s);
  const joined = (!isAbs && filmRoot)
    ? `${normSlashes(filmRoot).replace(/\/+$/, '')}/${s}`
    : s;
  return resolveDots(joined);
}

function normKey(p, filmRoot = '') {
  return resolveNormPath(p, filmRoot).toLowerCase();
}

function fileNameOf(p) {
  const s = normSlashes(p);
  if (!s) return '';
  const idx = s.lastIndexOf('/');
  return idx >= 0 ? s.slice(idx + 1) : s;
}

function baseNameNoExt(p) {
  const name = fileNameOf(p);
  if (!name) return '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function wordCount(text) {
  const s = String(text || '').trim();
  return s ? s.split(/\s+/).filter(Boolean).length : 0;
}

function toNormSet(items, filmRoot = '') {
  const set = new Set();
  if (!items) return set;
  const list = items instanceof Set ? [...items] : Array.isArray(items) ? items : [];
  for (const item of list) {
    const raw = String(item || '').trim();
    if (!raw) continue;
    set.add(normSlashes(raw).toLowerCase());
    set.add(normKey(raw, filmRoot));
  }
  return set;
}

function toNormMap(record, filmRoot = '') {
  const map = new Map();
  if (!record || typeof record !== 'object') return map;
  const entries = record instanceof Map ? [...record.entries()] : Object.entries(record);
  for (const [k, v] of entries) {
    const raw = String(k || '').trim();
    if (!raw) continue;
    map.set(raw, v);
    map.set(normSlashes(raw).toLowerCase(), v);
    map.set(normKey(raw, filmRoot), v);
  }
  return map;
}

function lookupMap(map, p, filmRoot = '') {
  if (!p || !map.size) return undefined;
  const raw = String(p).trim();
  return map.get(raw) ?? map.get(normSlashes(raw).toLowerCase()) ?? map.get(normKey(raw, filmRoot));
}

function hasInSet(set, p, filmRoot = '') {
  if (!p || !set.size) return false;
  const raw = String(p).trim();
  return set.has(normSlashes(raw).toLowerCase()) || set.has(normKey(raw, filmRoot));
}

function formatTimeShort(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(s / 60);
  const rem = (s - mins * 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${rem}`;
}

/**
 * Plan multi-column audit preview sheet pagination so large films stay crisp inside 1920px sheets.
 * Wide (16:9) uses 4 columns; tall (9:16) uses 5 columns.
 */
export function planAuditPages(beatCount, { maxPerSheet, single, shape } = {}) {
  const n = Math.max(0, Math.floor(Number(beatCount) || 0));
  const cols = shape === 'tall' ? 5 : 4;

  if (single === true) {
    const perSheet = n > 0 ? n : 20;
    const rows = Math.max(1, Math.ceil(n / cols));
    return {
      totalPages: 1,
      perSheet,
      cols,
      pages: [{ page: 1, startIndex: 0, endIndex: n, count: n, cols, rows }],
    };
  }

  let perSheet;
  const explicitMax = Number(maxPerSheet);
  if (Number.isFinite(explicitMax) && explicitMax > 0) {
    perSheet = clamp(Math.floor(explicitMax), 4, 60);
  } else if (n <= 20) {
    perSheet = 20;
  } else if (n <= 40) {
    perSheet = Math.min(20, Math.ceil(n / 2 / cols) * cols);
  } else if (n <= 60) {
    perSheet = Math.min(20, Math.max(16, Math.ceil(n / 3 / cols) * cols));
  } else {
    perSheet = 20;
  }

  if (n === 0) {
    return {
      totalPages: 1,
      perSheet,
      cols,
      pages: [{ page: 1, startIndex: 0, endIndex: 0, count: 0, cols, rows: 1 }],
    };
  }

  const totalPages = Math.ceil(n / perSheet);
  const pages = [];
  for (let i = 0; i < totalPages; i += 1) {
    const startIndex = i * perSheet;
    const endIndex = Math.min(n, startIndex + perSheet);
    const count = endIndex - startIndex;
    pages.push({
      page: i + 1,
      startIndex,
      endIndex,
      count,
      cols,
      rows: Math.max(1, Math.ceil(count / cols)),
    });
  }
  return { totalPages, perSheet, cols, pages };
}

function isDialogueLane(lane) {
  if (!lane || lane.kind !== 'sound') return false;
  return lane.id === 'dialogue' || lane.role === 'voice';
}

function boardLineText(shot) {
  if (Array.isArray(shot?.lines) && shot.lines.length) {
    return shot.lines
      .map((l) => (typeof l === 'string' ? l : (l?.line || l?.text || '')))
      .filter(Boolean)
      .join(' ')
      .trim();
  }
  return String(shot?.dialogue || shot?.line || '').trim();
}

function normalizeCastRefs(optionsCastRefs, board) {
  const source = Array.isArray(optionsCastRefs)
    ? optionsCastRefs
    : (Array.isArray(board?.cast) ? board.cast : []);
  return source
    .filter((c) => c && (c.image || c.portrait || c.sheet))
    .map((c) => ({
      name: String(c.name || c.key || '').trim(),
      image: String(c.image || c.portrait || c.sheet || '').trim(),
    }))
    .filter((c) => c.name && c.image);
}

function runAuditChecks({ mode, title, shape, resolution, beats, meta, totalSeconds, options, board, dialogueItems = [] }) {
  const filmRoot = options.filmRoot ?? board?.root ?? '';
  const missingSet = toNormSet(options.missingFiles, filmRoot);
  const h3Set = toNormSet(options.h3Files, filmRoot);
  const mediaDimsMap = toNormMap(options.mediaDims, filmRoot);
  const audioDurMap = toNormMap(options.audioDurations, filmRoot);

  const issues = [];
  const beatStatusRank = beats.map(() => 0); // 0=pass, 1=warn, 2=error
  const severityRank = { info: 0, warn: 1, error: 2 };

  const attachToBeat = (beatIndex, badge, issueId, severity) => {
    const b = beats[beatIndex - 1];
    if (!b) return;
    if (badge && !b.badges.includes(badge)) b.badges.push(badge);
    if (!b.issueIds.includes(issueId)) b.issueIds.push(issueId);
    const rank = severityRank[severity] ?? 0;
    if (rank > beatStatusRank[beatIndex - 1]) {
      beatStatusRank[beatIndex - 1] = rank;
      b.status = rank === 2 ? 'error' : rank === 1 ? 'warn' : 'pass';
    }
  };

  const addIssue = ({
    checkId,
    severity,
    beatIndex = null,
    beatIndices,
    tagBeats,
    shotId,
    itemId,
    start,
    path,
    badge,
    message,
  }) => {
    const id = `${checkId}-${issues.length + 1}`;
    const issue = {
      id,
      checkId,
      severity,
      beatIndex,
      ...(Array.isArray(beatIndices) ? { beatIndices } : {}),
      ...(shotId !== undefined && shotId !== '' ? { shotId } : {}),
      ...(itemId !== undefined && itemId !== '' ? { itemId } : {}),
      ...(start !== undefined && start !== null ? { start } : {}),
      ...(path ? { path } : {}),
      badge,
      message,
    };
    issues.push(issue);

    const targets = Array.isArray(tagBeats)
      ? tagBeats
      : (beatIndex != null ? [beatIndex] : []);
    for (const idx of targets) attachToBeat(idx, badge, id, severity);
    return issue;
  };

  // Track unique media paths & repeats (checks 1 & 2)
  const firstSeen = new Map();
  let nonEmptyPathCount = 0;
  let prevKey = '';

  for (let i = 0; i < beats.length; i += 1) {
    const b = beats[i];
    const m = meta[i];
    const key = b.path ? normKey(b.path, filmRoot) : '';

    const prev = i > 0 ? beats[i - 1] : null;
    const prevMeta = i > 0 ? meta[i - 1] : null;
    const prevSpeed = Number(prevMeta?.speed) > 0 ? Number(prevMeta.speed) : 1;
    const prevIn = Number(prev?.in ?? prevMeta?.in) || 0;
    const curIn = Number(b.in ?? m.in) || 0;
    const isSplitContinuation = Boolean(
      i > 0
      && prevKey
      && key === prevKey
      && prev
      && !b.isStill
      && !prev.isStill
      && prev.duration > 0
      && Math.abs(curIn - (prevIn + prev.duration * prevSpeed)) <= SPLIT_CONTINUATION_TOLERANCE_SEC,
    );

    if (key) {
      if (!isSplitContinuation) nonEmptyPathCount += 1;
      if (i > 0 && prevKey && key === prevKey) {
        if (!isSplitContinuation) {
          addIssue({
            checkId: 'repeat_adjacent',
            severity: 'error',
            beatIndex: b.index,
            beatIndices: [beats[i - 1].index, b.index],
            shotId: b.shotId,
            itemId: b.itemId,
            start: b.start,
            path: b.path,
            badge: 'REPEAT',
            message: `Beat #${b.index} (${b.label}) repeats the exact same media as #${beats[i - 1].index}: ${b.fileName || b.path}.`,
          });
        }
      } else if (firstSeen.has(key)) {
        const earlierIndex = firstSeen.get(key);
        if (!m.intentionalRepeat) {
          addIssue({
            checkId: 'repeat_later',
            severity: 'warn',
            beatIndex: b.index,
            beatIndices: [earlierIndex, b.index],
            shotId: b.shotId,
            itemId: b.itemId,
            start: b.start,
            path: b.path,
            badge: 'REUSED',
            message: `Beat #${b.index} (${b.label}) reuses media already shown at #${earlierIndex}: ${b.fileName || b.path}.`,
          });
        }
      } else {
        firstSeen.set(key, b.index);
      }
    }
    prevKey = key;

    // Check 3: over_trim
    const sourceLen = Number(m.sourceLength) || 0;
    const speed = Number(m.speed) > 0 ? Number(m.speed) : 1;
    const inSec = Number(b.in ?? m.in) || 0;
    if (!b.isStill && sourceLen > 0 && inSec + b.duration * speed > sourceLen + OVER_TRIM_TOLERANCE_SEC) {
      const needed = round2(inSec + b.duration * speed);
      addIssue({
        checkId: 'over_trim',
        severity: 'error',
        beatIndex: b.index,
        shotId: b.shotId,
        itemId: b.itemId,
        start: b.start,
        path: b.path,
        badge: 'OVER-TRIM',
        message: `Beat #${b.index} (${b.label}) asks for ${needed}s (in ${round2(inSec)}s + ${round2(b.duration)}s x ${speed}), exceeding source length ${round2(sourceLen)}s.`,
      });
    }

    // Check 5: missing_frame
    const frameKey = b.framePath ? normKey(b.framePath, filmRoot) : '';
    const isMissing = mode === 'board'
      ? (!m.editOnly && m.mark !== 'CUT' && (!b.framePath || hasInSet(missingSet, b.framePath, filmRoot) || (b.path && hasInSet(missingSet, b.path, filmRoot))))
      : (!b.path || hasInSet(missingSet, b.path, filmRoot));

    if (isMissing) {
      addIssue({
        checkId: 'missing_frame',
        severity: 'error',
        beatIndex: b.index,
        shotId: b.shotId,
        itemId: b.itemId,
        start: b.start,
        path: b.framePath || b.path,
        badge: 'MISSING',
        message: mode === 'board'
          ? `Shot #${b.index} (${b.label}) has no start frame on disk.`
          : `Beat #${b.index} (${b.label}) media is missing${b.path ? `: ${b.fileName || b.path}` : ''}.`,
      });
    } else if (frameKey && mode === 'board' && hasInSet(missingSet, b.framePath, filmRoot)) {
      // already handled above
    }
  }

  // Check 4: static_hold (per-beat > 1.5s warn / > 4.0s error + film-level > 15% error)
  // Pre-video storyboard beats (mode === 'board' without a rendered video clip) downgrade to info so pre-render audits stay ok: true.
  let staticHoldCount = 0;
  let staticSeconds = 0;
  let renderedStaticSeconds = 0;
  for (let i = 0; i < beats.length; i += 1) {
    const b = beats[i];
    const m = meta[i] || {};
    if (!b.isStill) continue;
    const preVideoBoard = mode === 'board' && !m.hasVideo;
    staticSeconds += b.duration;
    if (!preVideoBoard) renderedStaticSeconds += b.duration;
    if (b.duration > STATIC_HOLD_WARN_SEC) {
      if (!preVideoBoard) staticHoldCount += 1;
      const severity = preVideoBoard ? 'info' : (b.duration > STATIC_HOLD_ERROR_SEC ? 'error' : 'warn');
      const limitSec = preVideoBoard || severity === 'error' ? STATIC_HOLD_ERROR_SEC : STATIC_HOLD_WARN_SEC;
      addIssue({
        checkId: 'static_hold',
        severity,
        beatIndex: b.index,
        shotId: b.shotId,
        itemId: b.itemId,
        start: b.start,
        path: b.path,
        badge: preVideoBoard ? 'STILL' : 'HOLD',
        message: preVideoBoard
          ? `Beat #${b.index} (${b.label}) holds pre-video storyboard art (${round2(b.duration)}s planned).`
          : `Beat #${b.index} (${b.label}) holds a still image for ${round2(b.duration)}s (limit ${limitSec}s).`,
      });
    }
  }
  staticSeconds = round3(staticSeconds);
  renderedStaticSeconds = round3(renderedStaticSeconds);
  if (totalSeconds > 0 && renderedStaticSeconds / totalSeconds > STATIC_SHARE_ERROR_RATIO) {
    const pct = Math.round((renderedStaticSeconds / totalSeconds) * 100);
    addIssue({
      checkId: 'static_hold',
      severity: 'error',
      beatIndex: null,
      badge: 'HOLD',
      message: `Static still images account for ${round2(renderedStaticSeconds)}s / ${round2(totalSeconds)}s (${pct}%, max 15%).`,
    });
  }

  // Check 6: timeline_gap (cut mode)
  if (mode === 'cut' && beats.length > 0) {
    if (beats[0].start > TIMELINE_GAP_ERROR_SEC) {
      addIssue({
        checkId: 'timeline_gap',
        severity: 'error',
        beatIndex: beats[0].index,
        itemId: beats[0].itemId,
        start: 0,
        badge: 'GAP',
        message: `Black gap of ${round2(beats[0].start)}s before the first video clip (#${beats[0].index} starts at ${formatTimeShort(beats[0].start)}).`,
      });
    }
    for (let i = 1; i < beats.length; i += 1) {
      const prev = beats[i - 1];
      const curr = beats[i];
      const gap = curr.start - prev.end;
      if (gap > TIMELINE_GAP_ERROR_SEC) {
        addIssue({
          checkId: 'timeline_gap',
          severity: 'error',
          beatIndex: curr.index,
          beatIndices: [prev.index, curr.index],
          itemId: curr.itemId,
          start: round3(prev.end),
          badge: 'GAP',
          message: `Timeline gap of ${round2(gap)}s between #${prev.index} and #${curr.index} at ${formatTimeShort(prev.end)}.`,
        });
      }
    }
  }

  // Check 7: dialogue_overflow
  for (let i = 0; i < beats.length; i += 1) {
    const b = beats[i];
    const m = meta[i];
    if (!(b.duration > 0)) continue;
    const maxWords = (b.duration / 5) * WORDS_PER_5S_MAX;
    const reasons = [];

    if (mode === 'board') {
      const wc = wordCount(b.line);
      if (wc > maxWords) {
        reasons.push(`${wc} words in ${round2(b.duration)}s (pace limit ~${Math.floor(maxWords)} words)`);
      }
      for (const audioFile of m.audioFiles || []) {
        const dur = Number(lookupMap(audioDurMap, audioFile, filmRoot));
        if (dur > b.duration + 0.25) {
          reasons.push(`voice audio ${round2(dur)}s exceeds ${round2(b.duration)}s shot`);
          break;
        }
      }
    } else {
      // Cut mode: check only beat-aligned dialogue items (never a single continuous full-film narration track)
      const aligned = dialogueItems.filter((d) => {
        if (d.follows && d.follows === b.id) return true;
        const dStart = Number(d.start) || 0;
        const dLen = Number(d.length) || 0;
        const dEnd = dStart + dLen;
        const overlaps = dStart < b.end - 0.01 && dEnd > b.start + 0.01;
        if (!overlaps) return false;
        const audioDur = Number(lookupMap(audioDurMap, d.path, filmRoot)) || dLen;
        return dialogueItems.length > 1 && totalSeconds > 0 && audioDur < totalSeconds * 0.5;
      });

      const directText = m.directLine || '';
      const alignedText = aligned.map((d) => d.text || d.line || '').filter(Boolean).join(' ').trim();
      const spokenText = alignedText || directText;
      const wc = wordCount(spokenText);
      if (wc > maxWords) {
        reasons.push(`${wc} words in ${round2(b.duration)}s (pace limit ~${Math.floor(maxWords)} words)`);
      }

      for (const d of aligned) {
        const probedDur = Number(lookupMap(audioDurMap, d.path, filmRoot));
        const dur = probedDur > 0 ? probedDur : (d.follows === b.id ? (Number(d.sourceLength) || Number(d.length) || 0) : 0);
        if (dur > b.duration + 0.25) {
          reasons.push(`dialogue audio ${round2(dur)}s exceeds ${round2(b.duration)}s beat`);
          break;
        }
      }
    }

    if (reasons.length) {
      addIssue({
        checkId: 'dialogue_overflow',
        severity: 'warn',
        beatIndex: b.index,
        shotId: b.shotId,
        itemId: b.itemId,
        start: b.start,
        path: b.path,
        badge: 'OVERFLOW',
        message: `Beat #${b.index} (${b.label}) dialogue may rush or clip: ${reasons.join('; ')}.`,
      });
    }
  }

  // Check 8: flat_emotion (4+ consecutive beats with identical or missing emotion tag)
  if (beats.length >= FLAT_EMOTION_RUN) {
    let runStart = 0;
    const flushRun = (endExclusive) => {
      const len = endExclusive - runStart;
      if (len < FLAT_EMOTION_RUN) return;
      const runBeats = beats.slice(runStart, endExclusive);
      const first = runBeats[0];
      const tag = first.emotion ? `"${first.emotion}"` : 'missing emotion';
      const indices = runBeats.map((x) => x.index);
      addIssue({
        checkId: 'flat_emotion',
        severity: 'warn',
        beatIndex: first.index,
        beatIndices: indices,
        tagBeats: indices,
        shotId: first.shotId,
        itemId: first.itemId,
        start: first.start,
        badge: 'FLAT',
        message: `${len} consecutive beats (#${indices[0]}–#${indices[indices.length - 1]}) share flat/unchanged tone (${tag}).`,
      });
    };

    let prevEmo = String(beats[0].emotion || '').trim().toLowerCase();
    for (let i = 1; i < beats.length; i += 1) {
      const emo = String(beats[i].emotion || '').trim().toLowerCase();
      if (emo !== prevEmo) {
        flushRun(i);
        runStart = i;
        prevEmo = emo;
      }
    }
    flushRun(beats.length);
  }

  // Check 9: shape_mismatch
  for (let i = 0; i < beats.length; i += 1) {
    const b = beats[i];
    const m = meta[i];
    const targetPath = b.path || b.framePath;
    const dims = lookupMap(mediaDimsMap, targetPath, filmRoot) || (b.framePath && b.framePath !== targetPath ? lookupMap(mediaDimsMap, b.framePath, filmRoot) : undefined);
    if (!dims) continue;
    const w = Number(dims.width) || 0;
    const h = Number(dims.height) || 0;
    if (!(w > 0 && h > 0)) continue;
    const conflict = (shape === 'wide' && h > w) || (shape === 'tall' && w > h);
    const explicitCrop = m.fit?.mode === 'fill' || m.fit?.mode === 'custom';
    if (conflict && !explicitCrop) {
      addIssue({
        checkId: 'shape_mismatch',
        severity: 'error',
        beatIndex: b.index,
        shotId: b.shotId,
        itemId: b.itemId,
        start: b.start,
        path: targetPath,
        badge: 'SHAPE',
        message: `Beat #${b.index} (${b.label}) is ${w}x${h} (${h > w ? 'portrait' : 'landscape'}), which conflicts with ${shape === 'wide' ? 'wide 16:9' : 'tall 9:16'} without fill/custom crop.`,
      });
    }
  }

  // Check 10: licence_flag (MiniMax H3 / private R&D)
  let h3BeatFlagged = false;
  for (let i = 0; i < beats.length; i += 1) {
    const b = beats[i];
    const m = meta[i];
    const byModel = /^h3/i.test(String(m.videoModel || '')) || String(m.talkRoute || '').toLowerCase() === 'h3';
    const byFile = hasInSet(h3Set, b.path, filmRoot) || hasInSet(h3Set, b.framePath, filmRoot);
    const byName = H3_PATH_RE.test(String(b.path || '')) || H3_PATH_RE.test(String(b.framePath || ''));
    if (byModel || byFile || byName) {
      h3BeatFlagged = true;
      const severity = mode === 'cut' || byFile || byName || byModel ? 'warn' : 'info';
      addIssue({
        checkId: 'licence_flag',
        severity,
        beatIndex: b.index,
        shotId: b.shotId,
        itemId: b.itemId,
        start: b.start,
        path: b.path || b.framePath,
        badge: 'H3',
        message: `Beat #${b.index} (${b.label}) uses MiniMax H3 (non-EU/UK/US/KR commercial licence; must credit "MiniMax H3").`,
      });
    }
  }

  const makersH3 = board?.makers?.h3 === 'on' || board?.makers?.h3 === true || options.board?.makers?.h3 === 'on' || options.board?.makers?.h3 === true;
  if (!h3BeatFlagged && (options.h3UsedNotice || makersH3)) {
    const severity = mode === 'cut' || options.h3UsedNotice ? 'warn' : 'info';
    addIssue({
      checkId: 'licence_flag',
      severity,
      beatIndex: null,
      badge: 'H3',
      message: 'MiniMax H3 is enabled/used in this project (non-EU/UK/US/KR; credit "MiniMax H3" on shared exports).',
    });
  }

  const counts = {
    error: issues.filter((x) => x.severity === 'error').length,
    warn: issues.filter((x) => x.severity === 'warn').length,
    info: issues.filter((x) => x.severity === 'info').length,
  };
  const totalBeats = beats.length;
  const uniqueMedia = firstSeen.size;
  const repeatCount = Math.max(0, nonEmptyPathCount - uniqueMedia);
  const ok = counts.error === 0;

  let statusPill;
  if (uniqueMedia === totalBeats && counts.error === 0) {
    statusPill = `${uniqueMedia}/${totalBeats} UNIQUE PASS`;
  } else {
    const repeatPart = repeatCount ? ` — ${repeatCount} REPEAT${repeatCount === 1 ? '' : 'S'}` : '';
    const holdPart = staticHoldCount ? ` / ${staticHoldCount} HOLD${staticHoldCount === 1 ? '' : 'S'}` : '';
    const errPart = !repeatCount && !staticHoldCount && counts.error > 0
      ? ` — ${counts.error} ERROR${counts.error === 1 ? '' : 'S'}`
      : '';
    statusPill = `${uniqueMedia}/${totalBeats}${repeatPart}${holdPart}${errPart}`;
  }

  const castRefs = normalizeCastRefs(options.castRefs, board || options.board);

  return {
    ok,
    mode,
    title,
    shape,
    resolution,
    totalBeats,
    uniqueMedia,
    repeatCount,
    staticHoldCount,
    staticSeconds,
    totalSeconds: round3(totalSeconds),
    counts,
    statusPill,
    issues,
    beats,
    castRefs,
  };
}

/**
 * Audit a Studio storyboard object before video rendering or export.
 */
export function auditBoard(board = {}, options = {}) {
  const rawShots = Array.isArray(board?.shots) ? board.shots : [];
  const sceneFilter = options.scene !== undefined && options.scene !== null && options.scene !== ''
    ? String(options.scene)
    : null;

  const shots = rawShots.filter((shot) => {
    if (!shot || typeof shot !== 'object') return false;
    if (shot.mark === 'CUT') return false;
    if (sceneFilter !== null && String(shot.scene ?? '') !== sceneFilter) return false;
    return true;
  });

  const shape = filmShape(board?.shape);
  const resolution = shape === 'tall' ? '1080x1920' : '1920x1080';
  const title = String(options.title || board?.name || board?.title || 'Storyboard');

  let cursor = 0;
  const beats = [];
  const meta = [];

  for (let i = 0; i < shots.length; i += 1) {
    const shot = shots[i];
    const duration = Number(shot.duration) > 0 ? Number(shot.duration) : 5;
    const start = round3(cursor);
    const end = round3(cursor + duration);
    cursor = end;

    const framePath = String(shot.start || '');
    const frames = [...new Set([shot.start, ...(Array.isArray(shot.between) ? shot.between : []), shot.end].filter(Boolean).map((f) => String(f)))];
    const audioFiles = Array.isArray(shot.audio) ? shot.audio.filter(Boolean).map((a) => String(a)) : [];
    const mediaPath = String(shot.picked || shot.start || '');
    const isStill = Boolean(mediaPath) && STILL_EXT.test(mediaPath);
    const shotId = shot.id ?? shot.number ?? String(i + 1);
    const label = String(
      shot.number
        ? (shot.title ? `${shot.number} ${shot.title}` : String(shot.number))
        : (shot.title || shot.id || `Shot ${i + 1}`),
    ).trim();

    beats.push({
      index: i + 1,
      id: String(shotId),
      shotId: String(shotId),
      label,
      scene: shot.scene ?? '',
      start,
      end,
      duration: round3(duration),
      path: mediaPath,
      framePath,
      frames,
      audioFiles,
      fileName: fileNameOf(mediaPath || framePath),
      isStill,
      emotion: String(shot.emotion || '').trim(),
      line: boardLineText(shot),
      ...(isEditOnly(shot) ? { editOnly: true } : {}),
      status: 'pass',
      badges: [],
      issueIds: [],
    });

    meta.push({
      mark: shot.mark || '',
      hasVideo: Boolean(shot.picked),
      editOnly: isEditOnly(shot),
      fit: shot.fit,
      intentionalRepeat: shot.intentionalRepeat === true,
      videoModel: shot.videoModel || shot.route || '',
      talkRoute: shot.talkRoute || '',
      audioFiles,
      sourceLength: Number(shot.sourceLength) || 0,
      speed: Number(shot.speed) || 1,
      in: Number(shot.in) || 0,
    });
  }

  const result = runAuditChecks({
    mode: 'board',
    title,
    shape,
    resolution,
    beats,
    meta,
    totalSeconds: cursor,
    options,
    board,
  });
  return {
    ...result,
    directingNotes: auditBoardDirecting(board, { scene: sceneFilter }),
  };
}

/**
 * Audit a Studio Cut timeline object before MP4 export.
 */
export function auditCut(cut = {}, options = {}) {
  const lanes = Array.isArray(cut?.lanes) ? cut.lanes : [];
  const filmRoot = options.filmRoot ?? options.board?.root ?? '';
  const w = Number(cut?.size?.w || cut?.size?.width || 0);
  const h = Number(cut?.size?.h || cut?.size?.height || 0);
  const shape = (h > w && w > 0) ? 'tall' : (cut?.shape === 'tall' ? 'tall' : 'wide');
  const resolution = (w > 0 && h > 0) ? `${w}x${h}` : (shape === 'tall' ? '1080x1920' : '1920x1080');
  const title = String(options.title || cut?.title || cut?.name || 'Studio Cut');

  const videoItems = lanes
    .filter((lane) => lane?.kind === 'video')
    .flatMap((lane) => (Array.isArray(lane.items) ? lane.items : []))
    .filter((item) => item && Number.isFinite(Number(item.start)) && Number(item.length) > 0)
    .slice()
    .sort((a, b) => Number(a.start) - Number(b.start) || String(a.id || '').localeCompare(String(b.id || '')));

  const dialogueItems = lanes
    .filter(isDialogueLane)
    .flatMap((lane) => (Array.isArray(lane.items) ? lane.items : []))
    .filter((item) => item && Number.isFinite(Number(item.start)));

  // Build optional board shot lookup by path/title/id for emotion enrichment
  const boardShots = Array.isArray(options.board?.shots) ? options.board.shots : [];
  const shotByPath = new Map();
  const shotByTitle = new Map();
  for (const shot of boardShots) {
    if (!shot) continue;
    for (const candidate of [shot.picked, shot.start, ...(Array.isArray(shot.takes) ? shot.takes.map((t) => t?.file) : [])]) {
      if (candidate) shotByPath.set(normKey(candidate, filmRoot), shot);
    }
    if (shot.title) shotByTitle.set(String(shot.title).trim().toLowerCase(), shot);
    if (shot.id) shotByTitle.set(String(shot.id).trim().toLowerCase(), shot);
  }

  const totalSeconds = videoItems.length
    ? Math.max(...videoItems.map((it) => Number(it.start) + Number(it.length)))
    : Math.max(0, Number(cut?.length) || 0);

  const beats = [];
  const meta = [];

  for (let i = 0; i < videoItems.length; i += 1) {
    const item = videoItems[i];
    const start = Number(item.start) || 0;
    const duration = Number(item.length) || 0;
    const end = round3(start + duration);
    const inSec = Number(item.in) || 0;
    const itemPath = String(item.path || '');
    const isStill = Boolean(itemPath) && (item.still === true || STILL_EXT.test(itemPath));
    const label = baseNameNoExt(itemPath) || String(item.label || item.title || item.id || `Beat ${i + 1}`);

    const matchedShot = (itemPath ? shotByPath.get(normKey(itemPath, filmRoot)) : null)
      || shotByTitle.get(label.toLowerCase())
      || null;

    const overlappingDialogue = dialogueItems.filter((d) => {
      if (d.follows && d.follows === item.id) return true;
      const dStart = Number(d.start) || 0;
      const dEnd = dStart + (Number(d.length) || 0);
      return dStart < end - 0.01 && dEnd > start + 0.01;
    });

    // For beat display line: prefer explicit item line/text, then beat-aligned dialogue text, then matched shot line
    const beatAlignedDialogue = overlappingDialogue.filter((d) => {
      if (d.follows && d.follows === item.id) return true;
      if (dialogueItems.length <= 1) return false;
      const dLen = Number(d.length) || 0;
      return totalSeconds > 0 ? dLen < totalSeconds * 0.5 : true;
    });

    const alignedText = beatAlignedDialogue.map((d) => d.text || d.line || '').filter(Boolean).join(' ').trim();
    const fallbackOverlapText = dialogueItems.length === 1 && beatAlignedDialogue.length === 0
      ? ''
      : overlappingDialogue.map((d) => d.text || d.line || '').filter(Boolean).join(' ').trim();
    const directLine = String(item.line || item.text || '').trim();
    const line = directLine || alignedText || fallbackOverlapText || (matchedShot ? boardLineText(matchedShot) : '');

    const dlgEmotion = overlappingDialogue.map((d) => d.emotion).find(Boolean) || '';
    const emotion = String(item.emotion || dlgEmotion || matchedShot?.emotion || '').trim();

    beats.push({
      index: i + 1,
      id: String(item.id || `v${i + 1}`),
      itemId: String(item.id || ''),
      ...(matchedShot?.id ? { shotId: String(matchedShot.id) } : {}),
      label,
      start: round3(start),
      end,
      duration: round3(duration),
      in: round3(inSec),
      path: itemPath,
      framePath: itemPath,
      frames: itemPath ? [itemPath] : [],
      fileName: fileNameOf(itemPath),
      isStill,
      emotion,
      line,
      status: 'pass',
      badges: [],
      issueIds: [],
    });

    meta.push({
      fit: item.fit,
      intentionalRepeat: item.intentionalRepeat === true,
      videoModel: item.videoModel || matchedShot?.videoModel || '',
      talkRoute: item.talkRoute || matchedShot?.talkRoute || '',
      sourceLength: item.still === true ? 0 : (Number(item.sourceLength) || 0),
      speed: Number(item.speed) || 1,
      in: inSec,
      directLine,
    });
  }

  const result = runAuditChecks({
    mode: 'cut',
    title,
    shape,
    resolution,
    beats,
    meta,
    totalSeconds,
    options,
    board: options.board,
    dialogueItems,
  });
  return {
    ...result,
    directingNotes: auditCutDirecting(cut, { board: options.board }),
  };
}
