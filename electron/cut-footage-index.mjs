// Studio Cut Stage 3 (v0.6.290): Local zero-GPU footage indexer.
// Scans the open film board, media folders, narration `.timings.json` sidecars, `.srt`/`.vtt` subtitles,
// and optional cached visual tags/transcripts in `<cutDir>/.cut-cache/footage-index.json`.
// Read-only by default, zero GPU, zero cloud calls, strict project-boundary enforcement.

import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  AUDIO_EXT_RE,
  MEDIA_EXT_RE,
  VIDEO_EXT_RE,
  buildEntriesFromBoard,
  buildEntriesFromMediaFiles,
  buildEntriesFromSubtitles,
  buildEntriesFromTimings,
  normalizePathId,
  parseSrtVtt,
} from '../src/cut-footage-search.mjs';
import { parseNarrationTimings, timingsPathFor } from '../src/narration-timings.mjs';
import { atomicWrite, isInsideReal, isUncPath, readJsonSafe } from './safe-fs.mjs';

export const FOOTAGE_INDEX_FILE = 'footage-index.json';
const MAX_SCAN_FILES = 400;
const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;

function isIgnoredName(name) {
  return !name || name.startsWith('.') || name.startsWith('_') || /\.part(?:\.|$)/i.test(name);
}

/** Sibling sidecar paths for a video or audio clip (`.timings.json`, `.srt`, `.vtt`). */
export function sidecarPathsFor(mediaFile) {
  const full = path.resolve(String(mediaFile || ''));
  const ext = path.extname(full);
  const stem = ext ? full.slice(0, -ext.length) : full;
  return {
    timings: timingsPathFor(full),
    srt: `${stem}.srt`,
    vtt: `${stem}.vtt`,
  };
}

/** Reads optional user/cached visual tags and transcripts from `<cacheDir>/footage-index.json`. Never throws. */
export async function readCachedFootageIndex(cacheDir) {
  const empty = { version: 1, tags: {}, transcripts: {} };
  if (!cacheDir || typeof cacheDir !== 'string' || isUncPath(cacheDir)) return empty;
  const file = path.join(cacheDir, FOOTAGE_INDEX_FILE);
  const res = await readJsonSafe(file, { fallback: null, backup: false, preserveCorrupt: false });
  if (!res.data || typeof res.data !== 'object') return empty;
  return {
    version: 1,
    tags: res.data.tags && typeof res.data.tags === 'object' && !Array.isArray(res.data.tags) ? res.data.tags : {},
    transcripts: res.data.transcripts && typeof res.data.transcripts === 'object' && !Array.isArray(res.data.transcripts) ? res.data.transcripts : {},
  };
}

/** Persists optional visual tags for a clip in `<cacheDir>/footage-index.json` atomically. */
export async function saveFootageTags(cacheDir, filePath, tags) {
  if (!cacheDir || !filePath) throw new Error('A cache directory and clip path are required.');
  if (isUncPath(String(cacheDir)) || isUncPath(String(filePath))) {
    throw new Error('Network (UNC) paths are not allowed for footage tags.');
  }
  const existing = await readCachedFootageIndex(cacheDir);
  const key = normalizePathId(path.resolve(String(filePath)));
  const cleanTags = (Array.isArray(tags) ? tags : String(tags || '').split(','))
    .map((t) => String(t || '').trim())
    .filter(Boolean)
    .slice(0, 40);
  if (cleanTags.length) existing.tags[key] = cleanTags;
  else delete existing.tags[key];
  await mkdir(cacheDir, { recursive: true });
  const file = path.join(cacheDir, FOOTAGE_INDEX_FILE);
  await atomicWrite(file, JSON.stringify({ ...existing, updatedAt: new Date().toISOString() }, null, 2));
  return { file, tags: cleanTags };
}

async function scanMediaFolder(dir, depth, collector, maxFiles) {
  if (collector.length >= maxFiles) return;
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (collector.length >= maxFiles) return;
    if (isIgnoredName(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0) await scanMediaFolder(full, depth - 1, collector, maxFiles);
    } else if (entry.isFile() && MEDIA_EXT_RE.test(entry.name)) {
      collector.push(full);
    }
  }
}

async function readSubtitleSafe(filePath) {
  try {
    const info = await stat(filePath);
    if (!info.isFile() || info.size <= 0 || info.size > MAX_SUBTITLE_BYTES) return [];
    const text = await readFile(filePath, 'utf8');
    return parseSrtVtt(text);
  } catch {
    return [];
  }
}

async function readTimingsSafe(filePath) {
  try {
    const res = await readJsonSafe(filePath, { fallback: null, backup: false, preserveCorrupt: false });
    if (res.missing || res.error || !res.data) return null;
    return parseNarrationTimings(res.data);
  } catch {
    return null;
  }
}

/**
 * Builds the in-memory searchable index for the open film / cut with zero GPU calls.
 * Enforces `allowedRoots` (via `isInsideReal`) when provided so agent queries never leak outside folders.
 */
export async function buildProjectFootageIndex({
  filmRoot = '',
  cutDir = '',
  readBoard = null,
  extraFiles = [],
  allowedRoots = [],
} = {}) {
  const safeFilmRoot = typeof filmRoot === 'string' && filmRoot.trim() && !isUncPath(filmRoot) ? filmRoot : '';
  const safeCutDir = typeof cutDir === 'string' && cutDir.trim() && !isUncPath(cutDir) ? cutDir : '';
  const roots = (Array.isArray(allowedRoots) ? allowedRoots : [])
    .filter((r) => typeof r === 'string' && r.trim() && !isUncPath(r))
    .map((r) => path.resolve(r));

  const withinAllowed = async (filePath) => {
    const raw = String(filePath || '').trim();
    if (!raw || isUncPath(raw)) return false;
    const full = path.resolve(raw);
    if (isUncPath(full)) return false;
    if (!roots.length) return true;
    for (const root of roots) {
      if (await isInsideReal(root, full)) return true;
    }
    return false;
  };

  const cacheDir = safeCutDir
    ? path.join(safeCutDir, '.cut-cache')
    : (safeFilmRoot ? path.join(safeFilmRoot, '07-export', '.cut-cache') : '');
  const cached = await readCachedFootageIndex(cacheDir);

  const entries = [];
  const discoveredMap = new Map(); // normalized key -> resolved absolute path
  const metaByKey = new Map(); // normalized key -> { shotNumber, duration }

  const registerFile = async (rawPath, meta = null) => {
    const text = typeof rawPath === 'string' ? rawPath.trim() : '';
    if (!text || isUncPath(text)) return '';
    const full = path.isAbsolute(text) ? path.resolve(text) : (safeFilmRoot ? path.resolve(safeFilmRoot, text) : '');
    if (!full || isUncPath(full) || isIgnoredName(path.basename(full))) return '';
    if (!await withinAllowed(full)) return '';
    const key = normalizePathId(full);
    if (!discoveredMap.has(key) && discoveredMap.size < MAX_SCAN_FILES) {
      discoveredMap.set(key, full);
    }
    if (meta) {
      const prev = metaByKey.get(key) || {};
      metaByKey.set(key, {
        shotNumber: prev.shotNumber || meta.shotNumber || '',
        duration: prev.duration || meta.duration || 0,
      });
    }
    return full;
  };

  // 1. Film storyboard shots & scenes (visual descriptions, locations, characters, dialogue, notes)
  if (safeFilmRoot && typeof readBoard === 'function') {
    const board = await readBoard(safeFilmRoot).catch(() => null);
    if (board && typeof board === 'object') {
      const boardEntries = buildEntriesFromBoard(board);
      for (const entry of boardEntries) {
        const safe = await registerFile(entry.file, { shotNumber: entry.shotNumber, duration: entry.end });
        if (safe) entries.push({ ...entry, file: safe });
      }
      for (const shot of Array.isArray(board.shots) ? board.shots : []) {
        const meta = { shotNumber: String(shot?.number ?? shot?.id ?? '').trim(), duration: Number(shot?.duration) || 0 };
        if (typeof shot?.picked === 'string' && shot.picked.trim()) await registerFile(shot.picked, meta);
        if (typeof shot?.chosen === 'string' && shot.chosen.trim()) await registerFile(shot.chosen, meta);
        if (typeof shot?.file === 'string' && shot.file.trim()) await registerFile(shot.file, meta);
        for (const take of Array.isArray(shot?.takes) ? shot.takes : []) {
          if (typeof take?.file === 'string' && take.file.trim()) await registerFile(take.file, meta);
        }
      }
    }
  }

  // 2. Project media folders (`media`, `06-video`, `05-voice`)
  if (safeFilmRoot) {
    const found = [];
    for (const sub of ['media', '06-video', '05-voice']) {
      await scanMediaFolder(path.join(safeFilmRoot, sub), 2, found, MAX_SCAN_FILES);
    }
    for (const file of found) await registerFile(file);
  }

  // 3. Extra files (e.g., clips already placed on the active cut timeline)
  for (const extra of Array.isArray(extraFiles) ? extraFiles : []) {
    await registerFile(extra);
  }

  // 4. Filenames + optional cached visual tags & cached transcripts
  const allFiles = [...discoveredMap.entries()].map(([key, file]) => ({
    file,
    ...(metaByKey.get(key) || {}),
  }));
  entries.push(...buildEntriesFromMediaFiles(allFiles, cached));

  // 5. Sibling dialogue sidecars (`.timings.json`, `.srt`, `.vtt`) for video & audio clips
  for (const [key, file] of discoveredMap.entries()) {
    if (!VIDEO_EXT_RE.test(file) && !AUDIO_EXT_RE.test(file)) continue;
    const meta = metaByKey.get(key) || {};
    const sidecars = sidecarPathsFor(file);

    if (await withinAllowed(sidecars.timings)) {
      const timings = await readTimingsSafe(sidecars.timings);
      if (timings) entries.push(...buildEntriesFromTimings(file, timings, meta));
    }
    if (await withinAllowed(sidecars.srt)) {
      const cues = await readSubtitleSafe(sidecars.srt);
      if (cues.length) entries.push(...buildEntriesFromSubtitles(file, cues, { ...meta, source: 'subtitle' }));
    }
    if (await withinAllowed(sidecars.vtt)) {
      const cues = await readSubtitleSafe(sidecars.vtt);
      if (cues.length) entries.push(...buildEntriesFromSubtitles(file, cues, { ...meta, source: 'subtitle' }));
    }
  }

  return {
    entries,
    indexedFiles: discoveredMap.size,
    indexedEntries: entries.length,
    cacheFile: cacheDir ? path.join(cacheDir, FOOTAGE_INDEX_FILE) : '',
  };
}
