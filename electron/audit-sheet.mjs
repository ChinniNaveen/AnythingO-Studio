// FFmpeg-only (zero GPU) visual audit contact sheet builder for Studio Storyboard & Studio Cut.
// Generates 1920px wide multi-page JPG contact sheets (< 4.5 MB each) + non-destructively archived JSON sidecars.
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planAuditPages } from '../src/film-audit.mjs';
import { atomicWrite, escapeFfmpegFilterPath, safeRename } from './safe-fs.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHEET_WIDTH = 1920;
const MAX_SHEET_BYTES = Math.floor(4.5 * 1024 * 1024);
const QUALITIES = [3, 5, 8, 11];
const STILL_EXT = /\.(png|jpe?g|webp|bmp)$/i;

const MARGIN_X = 24;
const COL_GAP = 16;
const ROW_GAP = 14;
const CARD_W = 456; // 24 + 4*456 + 3*16 + 24 = 1920
const CARD_BORDER = 4;
const INNER_W = CARD_W - CARD_BORDER * 2; // 448
const TOP_BAR_H = 42;
const BOTTOM_BAR_H = 34;

/** Layout metrics for 1920px audit sheets: 4-col 16:9 (wide) vs 5-col 9:16 portrait (tall). */
export function sheetLayout(shape) {
  if (shape === 'tall') {
    return {
      cols: 5,
      cardW: 348,
      cardBorder: CARD_BORDER,
      innerW: 340,
      frameW: 340,
      frameH: 604,
      marginX: 36,
      colGap: 27,
      rowGap: ROW_GAP,
      labelMax1: 42,
      labelMax2: 38,
    };
  }
  return {
    cols: 4,
    cardW: CARD_W,
    cardBorder: CARD_BORDER,
    innerW: INNER_W,
    frameW: INNER_W,
    frameH: 252,
    marginX: MARGIN_X,
    colGap: COL_GAP,
    rowGap: ROW_GAP,
    labelMax1: 56,
    labelMax2: 54,
  };
}

async function isFile(candidate) {
  if (!candidate) return false;
  try {
    return (await stat(candidate)).isFile();
  } catch {
    return false;
  }
}

function runExec(program, args, { maxBuffer = 64 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(program, args, { windowsHide: true, maxBuffer }, (error, stdout, stderr) => {
      if (error) {
        const msg = String(stderr || error.message || '').trim().split(/\r?\n/).slice(-3).join(' ');
        reject(Object.assign(new Error(msg || `Failed running ${path.basename(String(program))}`), { stderr: String(stderr || '') }));
      } else {
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      }
    });
  });
}

async function resolveToolBinary(kind) {
  const exe = process.platform === 'win32' ? `${kind}.exe` : kind;
  const staticPkg = kind === 'ffmpeg' ? 'ffmpeg-static' : 'ffprobe-static';
  const staticSubpath = kind === 'ffmpeg'
    ? path.join('ffmpeg-static', exe)
    : path.join('ffprobe-static', 'bin', process.platform, process.arch, exe);

  const candidates = [];
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'tools', exe));
    candidates.push(path.join(process.resourcesPath, 'media-runtime', 'node_modules', staticSubpath));
  }
  candidates.push(path.join(REPO_ROOT, '.tools', 'media-runtime', 'node_modules', staticSubpath));
  candidates.push(path.join(REPO_ROOT, 'node_modules', staticSubpath));

  for (const candidate of candidates) {
    if (await isFile(candidate)) return candidate;
  }

  try {
    const mod = await import(staticPkg);
    const resolved = kind === 'ffmpeg' ? mod?.default : (mod?.default?.path || mod?.path);
    if (await isFile(resolved)) return resolved;
  } catch {
    // Fall back to executable on PATH.
  }

  return kind;
}

/**
 * Resolve an FFmpeg binary path (or pass through a custom path / async runner function).
 */
export async function resolveFfmpeg(customFfmpeg) {
  if (typeof customFfmpeg === 'function') return customFfmpeg;
  if (typeof customFfmpeg === 'string' && customFfmpeg.trim()) return customFfmpeg.trim();
  return resolveToolBinary('ffmpeg');
}

function makeRunner(ffmpeg) {
  if (typeof ffmpeg === 'function') {
    return async (args) => {
      const out = await ffmpeg(args);
      return String(out ?? '');
    };
  }
  const bin = String(ffmpeg || 'ffmpeg');
  return async (args) => {
    const { stderr } = await runExec(bin, args);
    return stderr;
  };
}

async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (true) {
      const idx = next;
      next += 1;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx], idx);
    }
  };
  const count = Math.min(Math.max(1, concurrency), Math.max(1, items.length));
  await Promise.all(Array.from({ length: count }, worker));
  return results;
}

function parseDimsFromFfmpegText(text) {
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    if (!/Stream\s+#/i.test(line) || !/Video:/i.test(line) || /attached pic/i.test(line)) continue;
    const m = /,\s*(\d{2,5})x(\d{2,5})(?:[\s,\[\/]|$)/.exec(line);
    if (m) {
      const width = Number(m[1]);
      const height = Number(m[2]);
      if (width > 0 && height > 0) return { width, height };
    }
  }
  return null;
}

/**
 * Probe natural pixel dimensions `{ [file]: { width, height } }` for media files via ffprobe or ffmpeg.
 * Missing or unreadable files are omitted without throwing.
 */
export async function probeMediaDimensions(ffprobeOrFfmpeg, files = []) {
  const list = [...new Set((Array.isArray(files) ? files : [...(files || [])]).filter((f) => typeof f === 'string' && f.trim()))];
  if (!list.length) return {};

  let tool = ffprobeOrFfmpeg;
  if (!tool) {
    const ffprobe = await resolveToolBinary('ffprobe');
    tool = (await isFile(ffprobe)) ? ffprobe : await resolveFfmpeg();
  }

  const isRunnerFn = typeof tool === 'function';
  const isFfprobe = !isRunnerFn && /ffprobe/i.test(path.basename(String(tool)));
  const dims = {};

  await mapPool(list, 4, async (file) => {
    if (!(await isFile(file))) return;
    try {
      if (isFfprobe) {
        const { stdout } = await runExec(tool, [
          '-v', 'error',
          '-select_streams', 'v:0',
          '-show_entries', 'stream=width,height',
          '-of', 'json',
          file,
        ], { maxBuffer: 4 * 1024 * 1024 });
        const parsed = JSON.parse(stdout);
        const stream = Array.isArray(parsed?.streams) ? parsed.streams[0] : null;
        const width = Number(stream?.width) || 0;
        const height = Number(stream?.height) || 0;
        if (width > 0 && height > 0) dims[file] = { width, height };
        return;
      }

      if (isRunnerFn) {
        let text = '';
        try {
          text = await tool(['-hide_banner', '-i', file]);
        } catch (err) {
          text = String(err?.stderr || err?.message || '');
        }
        const parsed = parseDimsFromFfmpegText(text);
        if (parsed) dims[file] = parsed;
        return;
      }

      let stderrText = '';
      try {
        const res = await runExec(tool, ['-hide_banner', '-i', file], { maxBuffer: 4 * 1024 * 1024 });
        stderrText = res.stderr;
      } catch (err) {
        stderrText = String(err?.stderr || err?.message || '');
      }
      const parsed = parseDimsFromFfmpegText(stderrText);
      if (parsed) dims[file] = parsed;
    } catch {
      // Unreadable media is skipped gracefully.
    }
  });

  return dims;
}

async function resolveFont(fontOption) {
  const candidates = [];
  if (typeof fontOption === 'function') {
    try {
      const picked = fontOption('Inter SemiBold');
      if (picked) candidates.push(picked);
    } catch { /* ignore */ }
  } else if (typeof fontOption === 'string' && fontOption.trim()) {
    candidates.push(fontOption.trim());
  }
  candidates.push(path.join(REPO_ROOT, 'src', 'fonts', 'Inter-SemiBold.ttf'));
  candidates.push(path.join(REPO_ROOT, 'src', 'fonts', 'Poppins-SemiBold.ttf'));
  candidates.push('C:/Windows/Fonts/arial.ttf');
  candidates.push('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf');

  for (const c of candidates) {
    if (await isFile(c)) return c;
  }
  return '';
}

function formatTs(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(s / 60);
  const rem = (s - mins * 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${rem}`;
}

function truncateText(text, maxChars) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > maxChars ? `${s.slice(0, Math.max(1, maxChars - 1))}…` : s;
}

function timestampSlug(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

async function archivePriorAudits(outputDir, baseName) {
  let entries;
  try {
    entries = await readdir(outputDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const jsonName = `${baseName}-audit.json`;
  const jpgRe = new RegExp(`^${baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-audit-(p\\d+)\\.jpg$`, 'i');
  const targets = entries
    .filter((e) => e.isFile() && (e.name === jsonName || jpgRe.test(e.name)))
    .map((e) => e.name);

  if (!targets.length) return [];

  let ts = timestampSlug();
  const existing = new Set(entries.map((e) => e.name));
  let bump = 0;
  const archived = [];

  for (const name of targets) {
    const isJson = name === jsonName;
    const match = jpgRe.exec(name);
    let destName;
    while (true) {
      const suffix = bump === 0 ? ts : `${ts}-${bump}`;
      destName = isJson
        ? `${baseName}-audit-prev-${suffix}.json`
        : `${baseName}-audit-prev-${suffix}-${match[1]}.jpg`;
      if (!existing.has(destName)) break;
      bump += 1;
    }
    existing.add(destName);
    await safeRename(path.join(outputDir, name), path.join(outputDir, destName));
    archived.push(path.join(outputDir, destName));
  }
  return archived;
}

async function writePlaceholderPng(runFfmpeg, outFile, width, height, { fontPath, text = 'MISSING FRAME', bgColor = '#4c1118', fgColor = '#fecaca' } = {}) {
  const dir = path.dirname(outFile);
  const txtFile = path.join(dir, `${path.basename(outFile, '.png')}-ph.txt`);
  let vf = `color=c=${bgColor}:s=${width}x${height}:d=1`;
  if (fontPath) {
    await writeFile(txtFile, text, 'utf8');
    vf += `,drawtext=fontfile=${escapeFfmpegFilterPath(fontPath)}:textfile=${escapeFfmpegFilterPath(txtFile)}:expansion=none:x=(w-text_w)/2:y=(h-text_h)/2:fontsize=22:fontcolor=${fgColor}`;
  }
  try {
    await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', vf, '-frames:v', '1', outFile]);
  } catch {
    await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${bgColor}:s=${width}x${height}:d=1`, '-frames:v', '1', outFile]);
  }
}

async function extractBeatTile(runFfmpeg, beat, outFile, width, height, fontPath) {
  const vf = `scale=w=${width}:h=${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#0b0f17,setsar=1`;
  const src = String(beat?.framePath || beat?.path || '').trim();
  const exists = await isFile(src);

  if (!exists) {
    const isEdit = Boolean(beat?.editOnly);
    await writePlaceholderPng(runFfmpeg, outFile, width, height, {
      fontPath,
      text: isEdit ? 'EDIT ONLY' : 'MISSING FRAME',
      bgColor: isEdit ? '#1e293b' : '#4c1118',
      fgColor: isEdit ? '#cbd5e1' : '#fecaca',
    });
    return { missing: !isEdit };
  }

  const isStill = Boolean(beat.isStill) || STILL_EXT.test(src);
  if (isStill) {
    try {
      await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-vf', vf, '-frames:v', '1', outFile]);
      if (await isFile(outFile)) return { missing: false };
    } catch { /* fall through to placeholder */ }
  } else {
    const seek = (Number(beat.in) || 0) + Math.min(0.25, Math.max(0, (Number(beat.duration) || 1) * 0.25));
    const attempts = seek > 0 ? [seek, 0] : [0];
    for (const ss of attempts) {
      try {
        await runFfmpeg([
          '-hide_banner', '-loglevel', 'error', '-y',
          ...(ss > 0 ? ['-ss', String(Math.round(ss * 1000) / 1000)] : []),
          '-i', src,
          '-map', '0:v:0',
          '-vf', vf,
          '-frames:v', '1',
          outFile,
        ]);
        if (await isFile(outFile)) return { missing: false };
      } catch { /* retry at 0 or placeholder */ }
    }
  }

  await writePlaceholderPng(runFfmpeg, outFile, width, height, {
    fontPath,
    text: 'MISSING FRAME',
    bgColor: '#4c1118',
    fgColor: '#fecaca',
  });
  return { missing: true };
}

async function prepareCastPortraits(runFfmpeg, castRefs, tmpDir) {
  const valid = [];
  for (const ref of (Array.isArray(castRefs) ? castRefs : []).slice(0, 6)) {
    if (!ref?.image || !(await isFile(ref.image))) continue;
    valid.push({ name: String(ref.name || 'Cast').trim(), image: ref.image });
  }
  if (!valid.length) return [];

  const prepared = [];
  await mapPool(valid, 4, async (ref, idx) => {
    const out = path.join(tmpDir, `cast-${idx}.png`);
    try {
      await runFfmpeg([
        '-hide_banner', '-loglevel', 'error', '-y',
        '-i', ref.image,
        '-vf', 'scale=88:88:force_original_aspect_ratio=decrease,pad=88:88:(ow-iw)/2:(oh-ih)/2:color=#111723,setsar=1',
        '-frames:v', '1',
        out,
      ]);
      if (await isFile(out)) prepared[idx] = { name: ref.name, file: out };
    } catch { /* skip broken cast image */ }
  });
  return prepared.filter(Boolean);
}

function pillColors(audit) {
  if ((audit?.counts?.error || 0) > 0) return { bg: '#7f1d1d', border: '#ef4444', fg: '#fee2e2' };
  if ((audit?.counts?.warn || 0) > 0) return { bg: '#78350f', border: '#f59e0b', fg: '#fef3c7' };
  return { bg: '#14532d', border: '#22c55e', fg: '#dcfce7' };
}

function cardBorderColor(status) {
  if (status === 'error') return '#ef4444';
  if (status === 'warn') return '#f59e0b';
  return '#2d3544';
}

async function renderPageJpg({
  runFfmpeg,
  audit,
  pageInfo,
  tileFiles,
  castPortraits,
  fontPath,
  tmpDir,
  outJpg,
  useLabels = true,
}) {
  const pageBeats = audit.beats.slice(pageInfo.startIndex, pageInfo.endIndex);
  const layout = sheetLayout(audit.shape);
  const cols = pageInfo.cols || layout.cols;
  const { cardW, cardBorder, innerW, frameH, marginX, colGap, rowGap, labelMax1, labelMax2 } = layout;
  const cardH = cardBorder * 2 + TOP_BAR_H + frameH + BOTTOM_BAR_H;

  const isFirst = pageInfo.page === 1;
  const headerH = isFirst ? 88 : 62;
  const castH = isFirst && castPortraits.length ? 114 : 0;
  const topPad = headerH + castH + 16;
  const rows = Math.max(1, pageInfo.rows);
  const pageH = Math.ceil((topPad + rows * cardH + Math.max(0, rows - 1) * rowGap + 24) / 2) * 2;

  let textCounter = 0;
  const textWrites = [];
  const makeTextFile = (content) => {
    const file = path.join(tmpDir, `p${pageInfo.page}-txt-${++textCounter}.txt`);
    textWrites.push(writeFile(file, String(content ?? ''), 'utf8'));
    return file;
  };

  const fontEsc = fontPath ? escapeFfmpegFilterPath(fontPath) : '';
  const drawText = (inPad, outPad, text, { x, y, size = 14, color = '#e5e7eb' }) => {
    if (!useLabels || !fontPath) return null;
    const tf = makeTextFile(text);
    return `${inPad}drawtext=fontfile=${fontEsc}:textfile=${escapeFfmpegFilterPath(tf)}:expansion=none:x=${x}:y=${y}:fontsize=${size}:fontcolor=${color}${outPad}`;
  };

  const inputs = ['-f', 'lavfi', '-i', `color=c=#0d111a:s=${SHEET_WIDTH}x${pageH}:d=1`];
  for (let i = 0; i < pageBeats.length; i += 1) {
    inputs.push('-i', tileFiles[pageInfo.startIndex + i]);
  }
  const castInputStart = 1 + pageBeats.length;
  if (isFirst) {
    for (const c of castPortraits) inputs.push('-i', c.file);
  }

  const steps = [];
  let cur = '[0:v]';
  let padSeq = 0;
  const nextPad = () => `[s${++padSeq}]`;
  const pushFilter = (exprBuilder) => {
    const out = nextPad();
    const built = exprBuilder(cur, out);
    if (built) {
      steps.push(built);
      cur = out;
    }
  };

  // Header background
  pushFilter((a, b) => `${a}drawbox=x=0:y=0:w=${SHEET_WIDTH}:h=${headerH}:color=#151b28:t=fill${b}`);
  pushFilter((a, b) => `${a}drawbox=x=0:y=${headerH - 2}:w=${SHEET_WIDTH}:h=2:color=#263044:t=fill${b}`);

  const pill = pillColors(audit);
  const pillW = Math.min(540, Math.max(240, 28 + String(audit.statusPill || '').length * 10));
  const pillX = SHEET_WIDTH - marginX - pillW;
  const pillY = isFirst ? 18 : 12;
  const pillH = isFirst ? 48 : 38;
  pushFilter((a, b) => `${a}drawbox=x=${pillX}:y=${pillY}:w=${pillW}:h=${pillH}:color=${pill.border}:t=fill${b}`);
  pushFilter((a, b) => `${a}drawbox=x=${pillX + 2}:y=${pillY + 2}:w=${pillW - 4}:h=${pillH - 4}:color=${pill.bg}:t=fill${b}`);

  if (useLabels && fontPath) {
    const modeLabel = audit.mode === 'cut' ? 'CUT AUDIT' : 'BOARD AUDIT';
    const titleStr = truncateText(audit.title || 'Film Audit', 58);
    const metaStr = `${modeLabel}  |  ${audit.totalBeats} beats (${audit.uniqueMedia} unique, ${audit.repeatCount} repeats)  |  ${Math.round(audit.totalSeconds * 10) / 10}s  |  ${audit.resolution}  |  Page ${pageInfo.page}/${pageInfo.totalPages}`;

    if (isFirst) {
      pushFilter((a, b) => drawText(a, b, titleStr, { x: marginX, y: 16, size: 26, color: '#f8fafc' }));
      pushFilter((a, b) => drawText(a, b, metaStr, { x: marginX, y: 52, size: 15, color: '#94a3b8' }));
    } else {
      pushFilter((a, b) => drawText(a, b, `${titleStr} — Page ${pageInfo.page}/${pageInfo.totalPages}`, { x: marginX, y: 18, size: 22, color: '#f8fafc' }));
    }
    pushFilter((a, b) => drawText(a, b, String(audit.statusPill || 'AUDIT'), {
      x: `${pillX}+(${pillW}-text_w)/2`,
      y: `${pillY}+(${pillH}-text_h)/2`,
      size: isFirst ? 18 : 15,
      color: pill.fg,
    }));
  }

  // Page 1 Cast Reference strip
  if (isFirst && castPortraits.length) {
    const stripY = headerH + 8;
    pushFilter((a, b) => `${a}drawbox=x=${marginX}:y=${stripY}:w=${SHEET_WIDTH - marginX * 2}:h=102:color=#111723:t=fill${b}`);
    pushFilter((a, b) => `${a}drawbox=x=${marginX}:y=${stripY}:w=${SHEET_WIDTH - marginX * 2}:h=2:color=#263044:t=fill${b}`);
    if (useLabels && fontPath) {
      pushFilter((a, b) => drawText(a, b, 'CAST REFS', { x: marginX + 12, y: stripY + 42, size: 13, color: '#94a3b8' }));
    }
    const slotW = 286;
    const baseCastX = marginX + 106;
    for (let c = 0; c < castPortraits.length; c += 1) {
      const cx = baseCastX + c * slotW;
      const cy = stripY + 7;
      pushFilter((a, b) => `${a}[${castInputStart + c}:v]overlay=x=${cx}:y=${cy}${b}`);
      if (useLabels && fontPath) {
        pushFilter((a, b) => drawText(a, b, truncateText(castPortraits[c].name, 20), { x: cx + 96, y: cy + 34, size: 14, color: '#e2e8f0' }));
      }
    }
  }

  // Beat cards
  if (!pageBeats.length && useLabels && fontPath) {
    pushFilter((a, b) => drawText(a, b, 'No beats found in this board or cut.', { x: '(w-text_w)/2', y: topPad + 90, size: 22, color: '#94a3b8' }));
  }

  for (let i = 0; i < pageBeats.length; i += 1) {
    const beat = pageBeats[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cardX = marginX + col * (cardW + colGap);
    const cardY = topPad + row * (cardH + rowGap);
    const borderCol = cardBorderColor(beat.status);

    pushFilter((a, b) => `${a}drawbox=x=${cardX}:y=${cardY}:w=${cardW}:h=${cardH}:color=${borderCol}:t=fill${b}`);
    pushFilter((a, b) => `${a}drawbox=x=${cardX + cardBorder}:y=${cardY + cardBorder}:w=${innerW}:h=${cardH - cardBorder * 2}:color=#131824:t=fill${b}`);
    pushFilter((a, b) => `${a}[${1 + i}:v]overlay=x=${cardX + cardBorder}:y=${cardY + cardBorder + TOP_BAR_H}${b}`);

    if (useLabels && fontPath) {
      const numTag = `#${String(beat.index).padStart(2, '0')}`;
      const timeTag = `${formatTs(beat.start)}-${formatTs(beat.end)} (${(Number(beat.duration) || 0).toFixed(1)}s)`;
      const badgeStr = beat.badges?.length ? ` [${beat.badges.join(' ')}]` : '';
      const line1 = truncateText(`${numTag} ${timeTag}${badgeStr}`, labelMax1);
      const emoStr = beat.emotion ? ` [${beat.emotion}]` : '';
      const line2 = truncateText(`${beat.label || beat.fileName || beat.id}${emoStr}`, labelMax2);
      const dlgStr = truncateText(beat.line || '—', labelMax2);

      const line1Color = beat.status === 'error' ? '#fca5a5' : beat.status === 'warn' ? '#fde68a' : '#f1f5f9';
      const botY = cardY + cardBorder + TOP_BAR_H + frameH + 9;

      pushFilter((a, b) => drawText(a, b, line1, { x: cardX + 10, y: cardY + 8, size: 13, color: line1Color }));
      pushFilter((a, b) => drawText(a, b, line2, { x: cardX + 10, y: cardY + 25, size: 12, color: '#94a3b8' }));
      pushFilter((a, b) => drawText(a, b, dlgStr, { x: cardX + 10, y: botY, size: 12, color: beat.line ? '#cbd5e1' : '#475569' }));
    }
  }

  // Rename final pad to [sheet]
  const finalStep = steps.pop();
  if (finalStep) {
    const replaced = finalStep.replace(/\[s\d+\]$/, '[sheet]');
    steps.push(replaced);
  } else {
    steps.push('[0:v]null[sheet]');
  }

  await Promise.all(textWrites);
  const graphFile = path.join(tmpDir, `graph-p${pageInfo.page}.txt`);
  await writeFile(graphFile, steps.join(';'), 'utf8');

  const partial = path.join(tmpDir, `sheet-p${pageInfo.page}.part.jpg`);
  for (let qi = 0; qi < QUALITIES.length; qi += 1) {
    const q = QUALITIES[qi];
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-y',
      ...inputs,
      '-filter_complex_script', graphFile,
      '-map', '[sheet]',
      '-frames:v', '1',
      '-q:v', String(q),
      partial,
    ]);
    const info = await stat(partial);
    if (info.size < MAX_SHEET_BYTES || qi === QUALITIES.length - 1) {
      await copyFile(partial, outJpg);
      return { width: SHEET_WIDTH, height: pageH, bytes: info.size };
    }
  }
  const info = await stat(outJpg);
  return { width: SHEET_WIDTH, height: pageH, bytes: info.size };
}

/**
 * Build 1920px-wide multi-page JPG audit sheets + JSON sidecar in `options.outputDir`.
 * Non-destructively archives existing `<baseName>-audit.*` outputs unless `overwrite: true`.
 */
export async function buildAuditSheets(audit, options = {}) {
  if (!audit || !Array.isArray(audit.beats)) {
    throw new Error('buildAuditSheets requires an audit object with a beats array.');
  }
  const outputDir = path.resolve(String(options.outputDir || '.'));
  const baseName = String(options.baseName || 'film').replace(/[<>:"/\\|?*]+/g, '-').trim() || 'film';
  const ffmpeg = await resolveFfmpeg(options.ffmpeg);
  const runFfmpeg = makeRunner(ffmpeg);
  const fontPath = await resolveFont(options.fontFile);

  await mkdir(outputDir, { recursive: true });
  const archived = options.overwrite === true ? [] : await archivePriorAudits(outputDir, baseName);

  const layout = sheetLayout(audit.shape);
  const pagination = planAuditPages(audit.beats.length, {
    maxPerSheet: options.maxPerSheet,
    single: options.single,
    shape: audit.shape,
  });

  const { frameW, frameH } = layout;
  const tmpDir = await mkdtemp(path.join(tmpdir(), 'flows-audit-'));

  try {
    // 1. Extract beat tile PNGs in bounded concurrency (4 at a time)
    const tileFiles = new Array(audit.beats.length);
    await mapPool(audit.beats, 4, async (beat, idx) => {
      const tilePath = path.join(tmpDir, `t-${String(idx + 1).padStart(4, '0')}.png`);
      await extractBeatTile(runFfmpeg, beat, tilePath, frameW, frameH, fontPath);
      tileFiles[idx] = tilePath;
    });

    // 2. Prepare Page 1 cast portraits
    const castRefs = Array.isArray(options.castRefs) ? options.castRefs : (audit.castRefs || []);
    const castPortraits = await prepareCastPortraits(runFfmpeg, castRefs, tmpDir);

    // 3. Render each page JPG at 1920px wide (< 4.5 MB)
    const sheets = [];
    for (const page of pagination.pages) {
      const pageTag = `p${String(page.page).padStart(2, '0')}`;
      const outJpg = path.join(outputDir, `${baseName}-audit-${pageTag}.jpg`);
      const pageInfo = { ...page, totalPages: pagination.totalPages };
      let rendered;
      try {
        rendered = await renderPageJpg({
          runFfmpeg,
          audit,
          pageInfo,
          tileFiles,
          castPortraits,
          fontPath,
          tmpDir,
          outJpg,
          useLabels: true,
        });
      } catch (err) {
        if (!fontPath) throw err;
        // Fallback cleanly without drawtext if a system lacks fontconfig/freetype support.
        rendered = await renderPageJpg({
          runFfmpeg,
          audit,
          pageInfo,
          tileFiles,
          castPortraits,
          fontPath: '',
          tmpDir,
          outJpg,
          useLabels: false,
        });
      }

      sheets.push({
        page: page.page,
        file: outJpg,
        width: rendered.width,
        height: rendered.height,
        bytes: rendered.bytes,
        startIndex: page.startIndex,
        endIndex: page.endIndex,
        count: page.count,
      });
    }

    const jsonFile = path.join(outputDir, `${baseName}-audit.json`);
    const sidecar = {
      ...audit,
      pagination,
      sheets,
      jsonFile,
      archived,
      generatedAt: new Date().toISOString(),
    };
    await atomicWrite(jsonFile, JSON.stringify(sidecar, null, 2));

    return {
      outputDir,
      jsonFile,
      sheets,
      pagination,
      archived,
    };
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
