// Tiered storage analyzer, safety-verified unpicked-takes pruner (via Recycle Bin), and portable project packager.
// Zero external npm dependencies (Node built-ins only), Windows-safe (handles spaces, apostrophes, case-insensitivity,
// UNC rejection, symlink skipping), and strictly verifies every unpicked candidate before touching disk.
import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import {
  fromStoredPath,
  isAbsoluteAny,
  isInsidePath,
  isUncPath,
  rebaseBoardNotes,
  rebaseCut,
  rebaseFilmDetails,
  rebaseMusic,
  rebaseNarrators,
  rebaseScene,
  rebaseSoundLibrary,
  rebaseWorkflow,
  relativizeBoardNotes,
  relativizeCut,
  relativizeFilmDetails,
  relativizeMusic,
  relativizeNarrators,
  relativizeScene,
  relativizeSoundLibrary,
  relativizeWorkflow,
  toStoredPath,
} from './path-rel.mjs';
import { formatBytes, trashOrDelete } from './restore-points.mjs';
import { collectExternalMedia, scanWorkspaceMedia } from './media-health.mjs';

const execFileAsync = promisify(execFile);
const DAY_MS = 24 * 60 * 60 * 1000;
const UNC_ERROR = 'Network folders (\\\\server\\share) are not supported. Choose a folder on this computer.';
const CHROMIUM_CACHE_DIRS = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnWebGPUCache', 'DawnGraphiteCache'];
const TAKE_MEDIA_EXT = /\.(png|jpe?g|webp|bmp|mp4|mov|webm|mkv|wav|mp3|m4a|ogg|flac|aac|opus)$/i;
const TEMP_FILE_EXT = /\.(part|tmp|saving|moving)$/i;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const normKey = (p) => {
  const res = path.resolve(String(p || ''));
  return process.platform === 'win32' ? res.toLowerCase() : res;
};
const toPosixRel = (root, file) => path.relative(path.resolve(root), path.resolve(file)).split(path.sep).join('/');

async function readJsonQuiet(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Walks regular files under `target`, never following symlinks. Returns `[{ path, bytes, mtimeMs }]`. */
async function walkRegularFiles(target, { maxDepth = 12 } = {}) {
  let info;
  try { info = await lstat(target); } catch { return []; }
  if (info.isSymbolicLink()) return [];
  if (info.isFile()) return [{ path: path.resolve(target), bytes: info.size, mtimeMs: info.mtimeMs }];
  if (!info.isDirectory() || maxDepth <= 0) return [];

  const out = [];
  let entries;
  try { entries = await readdir(target, { withFileTypes: true }); } catch { return []; }
  for (const entry of entries) {
    const full = path.join(target, entry.name);
    let childInfo;
    try { childInfo = await lstat(full); } catch { continue; }
    if (childInfo.isSymbolicLink()) continue;
    if (childInfo.isFile()) out.push({ path: path.resolve(full), bytes: childInfo.size, mtimeMs: childInfo.mtimeMs });
    else if (childInfo.isDirectory() && maxDepth > 1) {
      out.push(...await walkRegularFiles(full, { maxDepth: maxDepth - 1 }));
    }
  }
  return out;
}

/** Finds subdirectories matching `predicate(name, fullPath)` inside `root`, never following symlinks. */
async function findMatchingDirs(root, predicate, { maxDepth = 6 } = {}) {
  const hits = [];
  const walk = async (dir, depth) => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      let info;
      try { info = await lstat(full); } catch { continue; }
      if (info.isSymbolicLink() || !info.isDirectory()) continue;
      if (predicate(entry.name, full)) {
        hits.push(path.resolve(full));
      } else if (depth > 0) {
        await walk(full, depth - 1);
      }
    }
  };
  await walk(root, maxDepth);
  return hits;
}

async function discoverFilmRoots({ projectRoot, filmRoot }) {
  const roots = [];
  const seen = new Set();
  const add = (dir) => {
    if (!dir) return;
    const res = path.resolve(dir);
    const key = normKey(res);
    if (!seen.has(key)) { seen.add(key); roots.push(res); }
  };

  if (filmRoot) add(filmRoot);
  if (projectRoot) {
    const filmsDir = path.join(path.resolve(projectRoot), 'films');
    let entries = [];
    try { entries = await readdir(filmsDir, { withFileTypes: true }); } catch { entries = []; }
    for (const entry of entries) {
      const full = path.join(filmsDir, entry.name);
      let info;
      try { info = await lstat(full); } catch { continue; }
      if (!info.isSymbolicLink() && info.isDirectory()) add(full);
    }
  }
  return roots;
}

/**
 * Collects the normalized path keys of EVERY protected file referenced by a film:
 * - flows-board.json (`shots[id].pick`)
 * - flows-film-details.json (frames, videos, voices, cast, scenes, lastFrames, continuity, layouts, inline shots)
 * - flows-storyboard.json
 * - flows-music.json (`chosen`, `cues[].file`, `cues[].parts[].file`, `placed[].file`)
 * - flows-sound.json (`05-sound/assets/<id>.<ext>`)
 * - 01-story/bible.json (`look.styleImage`, `characters.*.image`, `locations.*.image`)
 * - ALL 07-export/*.cut.json (and any extraCutDirs like `<projectRoot>/edits/*.cut.json`)
 * - ALL 3d-scenes/*.scene (and any extraSceneDirs like `<projectRoot>/scenes/*.scene`)
 */
async function collectProtectedSet(filmRoot, { projectRoot = '', extraCutDirs = [], extraSceneDirs = [] } = {}) {
  const protectedKeys = new Set();
  const protect = (rawPath, base = filmRoot) => {
    if (typeof rawPath !== 'string' || !rawPath.trim() || isUncPath(rawPath)) return;
    const resolved = fromStoredPath(base, rawPath);
    if (resolved && !isUncPath(resolved)) protectedKeys.add(normKey(resolved));
  };
  const protectBoth = (rawPath) => {
    protect(rawPath, filmRoot);
    if (projectRoot && !isUncPath(projectRoot)) protect(rawPath, projectRoot);
  };

  // 1. flows-board.json
  const board = await readJsonQuiet(path.join(filmRoot, 'flows-board.json'));
  if (isPlainObject(board?.shots)) {
    for (const shot of Object.values(board.shots)) {
      if (isPlainObject(shot) && shot.pick) protect(shot.pick);
    }
  }

  // 2. flows-film-details.json
  const details = await readJsonQuiet(path.join(filmRoot, 'flows-film-details.json'));
  const removedLocations = new Set(Array.isArray(details?.removedLocations) ? details.removedLocations.map(String) : []);
  if (isPlainObject(details)) {
    if (isPlainObject(details.shotFrames)) {
      for (const frames of Object.values(details.shotFrames)) {
        if (isPlainObject(frames)) for (const f of Object.values(frames)) protect(f);
      }
    }
    if (isPlainObject(details.shotVideos)) for (const f of Object.values(details.shotVideos)) protect(f);
    if (isPlainObject(details.shotVoices)) {
      for (const list of Object.values(details.shotVoices)) if (Array.isArray(list)) list.forEach((f) => protect(f));
    }
    if (isPlainObject(details.characterVoices)) for (const f of Object.values(details.characterVoices)) protect(f);
    if (isPlainObject(details.voicePicks)) {
      for (const pick of Object.values(details.voicePicks)) if (isPlainObject(pick)) protect(pick.file);
    }
    if (isPlainObject(details.characters)) {
      for (const c of Object.values(details.characters)) {
        if (!isPlainObject(c)) continue;
        protect(c.image);
        if (isPlainObject(c.voice)) protect(c.voice.reference);
      }
    }
    if (isPlainObject(details.locations)) {
      for (const [key, loc] of Object.entries(details.locations)) {
        if (!isPlainObject(loc) || removedLocations.has(String(key))) continue;
        protect(loc.image);
        protect(loc.model);
        if (Array.isArray(loc.angles)) {
          for (const angle of loc.angles) {
            if (isPlainObject(angle)) protect(angle.image);
          }
        }
      }
    }
    if (isPlainObject(details.scenePictures)) {
      for (const list of Object.values(details.scenePictures)) if (Array.isArray(list)) list.forEach((f) => protect(f));
    }
    if (isPlainObject(details.scenePlaces)) {
      for (const places of Object.values(details.scenePlaces)) {
        if (isPlainObject(places)) for (const f of Object.values(places)) protect(f);
      }
    }
    if (isPlainObject(details.lastFrames)) {
      for (const entry of Object.values(details.lastFrames)) {
        if (isPlainObject(entry)) { protect(entry.video); protect(entry.file); }
      }
    }
    if (isPlainObject(details.continuity)) {
      for (const entry of Object.values(details.continuity)) {
        if (isPlainObject(entry?.used)) { protect(entry.used.video); protect(entry.used.file); }
      }
    }
    if (isPlainObject(details.shotRoutes)) {
      for (const route of Object.values(details.shotRoutes)) {
        if (Array.isArray(route?.layout)) route.layout.forEach((f) => protect(f));
      }
    }
    if (isPlainObject(details.drawnFrames)) {
      for (const list of Object.values(details.drawnFrames)) if (Array.isArray(list)) list.forEach((f) => protect(f));
    }
    const protectShotObj = (s) => {
      if (!isPlainObject(s)) return;
      for (const k of ['start', 'end', 'picked', 'card']) protect(s[k]);
      for (const k of ['between', 'otherStills', 'audio']) if (Array.isArray(s[k])) s[k].forEach((f) => protect(f));
      if (Array.isArray(s.takes)) s.takes.forEach((t) => { if (isPlainObject(t)) protect(t.file); });
    };
    if (Array.isArray(details.shots)) details.shots.forEach(protectShotObj);
    if (Array.isArray(details.scenes)) {
      details.scenes.forEach((sc) => { if (Array.isArray(sc?.shots)) sc.shots.forEach(protectShotObj); });
    }
  }

  // 3. flows-storyboard.json
  const storyboard = await readJsonQuiet(path.join(filmRoot, 'flows-storyboard.json'));
  if (isPlainObject(storyboard)) {
    if (Array.isArray(storyboard.shots)) {
      for (const s of storyboard.shots) {
        if (!isPlainObject(s)) continue;
        for (const k of ['start', 'end', 'picked', 'card']) protect(s[k]);
        for (const k of ['between', 'audio']) if (Array.isArray(s[k])) s[k].forEach((f) => protect(f));
      }
    }
    if (Array.isArray(storyboard.cast)) {
      for (const c of storyboard.cast) {
        if (!isPlainObject(c)) continue;
        protect(c.image); protect(c.model); protect(c.voice?.reference);
      }
    }
    if (Array.isArray(storyboard.sets)) {
      for (const l of storyboard.sets) {
        if (!isPlainObject(l) || removedLocations.has(String(l.key || l.name || ''))) continue;
        protect(l.image);
        protect(l.model);
        if (Array.isArray(l.angles)) {
          for (const angle of l.angles) if (isPlainObject(angle)) protect(angle.image);
        }
      }
    }
  }

  // 4. flows-music.json (chosen, cues[].file, parts[].file, placed[].file — NOT cues[].raw)
  const music = await readJsonQuiet(path.join(filmRoot, 'flows-music.json'));
  if (isPlainObject(music)) {
    protect(music.chosen);
    if (Array.isArray(music.cues)) {
      for (const cue of music.cues) {
        if (!isPlainObject(cue)) continue;
        protect(cue.file);
        if (Array.isArray(cue.parts)) cue.parts.forEach((p) => { if (isPlainObject(p)) protect(p.file); });
      }
    }
    if (Array.isArray(music.placed)) {
      for (const cue of music.placed) if (isPlainObject(cue)) protect(cue.file);
    }
  }

  // 5. flows-sound.json
  const sound = await readJsonQuiet(path.join(filmRoot, 'flows-sound.json'));
  if (Array.isArray(sound?.assets)) {
    for (const asset of sound.assets) {
      if (asset?.id && asset?.ext) {
        protect(path.join(filmRoot, '05-sound', 'assets', `${asset.id}.${asset.ext}`));
      }
    }
  }

  // 6. 01-story/bible.json
  const bible = await readJsonQuiet(path.join(filmRoot, '01-story', 'bible.json'));
  if (isPlainObject(bible)) {
    protect(bible.look?.styleImage);
    if (isPlainObject(bible.characters)) {
      for (const c of Object.values(bible.characters)) if (isPlainObject(c)) { protect(c.image); protect(c.model); }
    }
    if (isPlainObject(bible.locations)) {
      for (const [key, l] of Object.entries(bible.locations)) {
        if (!isPlainObject(l) || removedLocations.has(String(key))) continue;
        protect(l.image);
        protect(l.model);
        if (Array.isArray(l.angles)) {
          for (const angle of l.angles) if (isPlainObject(angle)) protect(angle.image);
        }
      }
    }
  }

  // 7. All 07-export/*.cut.json + project edits/*.cut.json
  const cutDirs = [path.join(filmRoot, '07-export'), ...extraCutDirs];
  for (const dir of cutDirs) {
    let names = [];
    try { names = (await readdir(dir)).filter((n) => n.toLowerCase().endsWith('.cut.json')); } catch { continue; }
    for (const name of names) {
      const cut = await readJsonQuiet(path.join(dir, name));
      if (!Array.isArray(cut?.lanes)) continue;
      for (const lane of cut.lanes) {
        if (!Array.isArray(lane?.items)) continue;
        for (const item of lane.items) if (item?.path) protectBoth(item.path);
      }
    }
  }

  // 8. All 3d-scenes/*.scene + project scenes/*.scene
  const sceneDirs = [path.join(filmRoot, '3d-scenes'), ...extraSceneDirs];
  for (const dir of sceneDirs) {
    let names = [];
    try { names = (await readdir(dir)).filter((n) => n.toLowerCase().endsWith('.scene')); } catch { continue; }
    for (const name of names) {
      const sc = await readJsonQuiet(path.join(dir, name));
      if (!isPlainObject(sc)) continue;
      if (Array.isArray(sc.characters)) {
        for (const c of sc.characters) {
          if (!isPlainObject(c)) continue;
          protectBoth(c.reference); protectBoth(c.model); protectBoth(c.originalModel);
        }
      }
      if (Array.isArray(sc.props)) {
        for (const prop of sc.props) if (isPlainObject(prop) && prop.file) protectBoth(prop.file);
      }
      if (isPlainObject(sc.music) && sc.music.file) protectBoth(sc.music.file);
    }
  }

  return protectedKeys;
}

/**
 * Classifies one file inside a film root into 'kept', 'intermediate', or 'unpicked-take'.
 * Always protects anything in `protectedKeys` and anything in export/story/config folders.
 */
function classifyFilmFile(filmRoot, filePath, protectedKeys) {
  const key = normKey(filePath);
  if (protectedKeys.has(key)) return { category: 'kept', reason: 'Used in the film' };

  const rel = toPosixRel(filmRoot, filePath);
  const relLower = rel.toLowerCase();
  const baseName = path.basename(filePath);
  const baseLower = baseName.toLowerCase();

  // Exports and core project/story folders are NEVER intermediates or unpicked takes
  if (
    relLower.startsWith('07-export/') ||
    relLower.startsWith('07-edit/') ||
    relLower.startsWith('01-story/') ||
    relLower.startsWith('02-look/') ||
    relLower.startsWith('02-cast/') ||
    relLower.startsWith('04-layout/') ||
    relLower.startsWith('media/') ||
    relLower.startsWith('brain/') ||
    relLower.startsWith('_chats/') ||
    relLower.startsWith('.history/') ||
    relLower.startsWith('3d-scenes/') ||
    relLower.startsWith('flows/') ||
    relLower.startsWith('scenes/') ||
    relLower.startsWith('edits/') ||
    relLower.startsWith('outputs/')
  ) {
    return { category: 'kept', reason: 'Core film or export file' };
  }

  // Root-level metadata/project files are always kept
  if (!rel.includes('/')) {
    return { category: 'kept', reason: 'Film metadata file' };
  }

  // Intermediates: raw renders, multi-clip join parts, music raw takes, separated stems, face crops, Blender temp builds
  if (relLower.startsWith('05-music/raw/')) {
    return { category: 'intermediate', reason: 'Raw untrimmed music take' };
  }
  if (relLower.includes('/separated/')) {
    return { category: 'intermediate', reason: 'Intermediate separated audio stems' };
  }
  if (/^flows-scene-/i.test(relLower)) {
    return { category: 'intermediate', reason: 'Temporary 3D scene build folder' };
  }
  if (/-h3-raw\.(mp4|mov|webm)$/i.test(baseLower) || /-raw\.(mp4|mov|webm|wav|flac|mp3)$/i.test(baseLower)) {
    return { category: 'intermediate', reason: 'Raw intermediate clip' };
  }
  if (/-clip-\d+\.(mp4|mov|webm)$/i.test(baseLower) || /-join\.txt$/i.test(baseLower)) {
    return { category: 'intermediate', reason: 'Intermediate clip join part' };
  }
  if (/-face\.png$/i.test(baseLower)) {
    return { category: 'intermediate', reason: 'Temporary cropped face image' };
  }
  if (relLower.startsWith('06-video/') && (/-voice-\d+\.wav$/i.test(baseLower) || /-mask-\d+\.png$/i.test(baseLower))) {
    return { category: 'intermediate', reason: 'Intermediate lip-sync helper file' };
  }

  // Unpicked takes: media files in take folders NOT referenced anywhere in board, film-details, storyboard, cuts, or sound plan
  if (
    TAKE_MEDIA_EXT.test(baseLower) &&
    (relLower.startsWith('03-stills/') ||
      relLower.startsWith('06-video/') ||
      relLower.startsWith('05-voice/') ||
      relLower.startsWith('05-sound/assets/'))
  ) {
    return { category: 'unpicked-take', reason: 'Not chosen in storyboard, details, or any edit' };
  }

  return { category: 'kept', reason: 'Project file' };
}

/**
 * Analyzes disk usage across 3 tiers:
 * - Tier 1: `safeCache` (AppData installers/logs/film-tools/Chromium caches, `.cut-cache`, `sound-review-*`, `.frames`, ComfyUI scratch)
 * - Tier 2: `projectBreakdown` (`keptFinals`, `intermediates`, `unpickedTakes`)
 * - Tier 3: `models` (Studio modelsDir, ComfyUI models, offline `models/*.json` records, music-skill, HuggingFace/Ollama/etc.)
 */
export async function analyzeStorage({
  appDataDir = '',
  projectRoot = '',
  filmRoot = '',
  comfyDir = '',
  modelsDir = '',
  extraModelDirs = [],
  now = Date.now(),
  oldAfterMs = DAY_MS,
} = {}) {
  for (const r of [appDataDir, projectRoot, filmRoot, comfyDir, modelsDir]) {
    if (r && isUncPath(r)) throw new Error(UNC_ERROR);
  }

  // ---- Tier 1: Safe Cache ----
  const cacheItems = [];
  const cacheFileKeys = new Set();
  const addCacheBucket = (key, label, targetPath, files) => {
    const fresh = [];
    for (const f of files) {
      const k = normKey(f.path);
      if (cacheFileKeys.has(k)) continue;
      cacheFileKeys.add(k);
      fresh.push(f);
    }
    const bytes = fresh.reduce((sum, f) => sum + f.bytes, 0);
    if (fresh.length > 0) {
      cacheItems.push({ key, label, path: targetPath, bytes, sizeLabel: formatBytes(bytes), files: fresh.length, safe: true });
    }
  };

  if (appDataDir) {
    const appDir = path.resolve(appDataDir);
    addCacheBucket('upgrades', 'Downloaded Studio installers', path.join(appDir, 'upgrades'), await walkRegularFiles(path.join(appDir, 'upgrades')));
    const oldOnly = (files) => files.filter((f) => now - f.mtimeMs > oldAfterMs);
    addCacheBucket('film-tools', 'Short-lived files from finished jobs', path.join(appDir, 'film-tools'), oldOnly(await walkRegularFiles(path.join(appDir, 'film-tools'))));
    addCacheBucket('logs', 'Old logs', path.join(appDir, 'logs'), oldOnly(await walkRegularFiles(path.join(appDir, 'logs'))));
    addCacheBucket('media-lengths', 'Remembered clip lengths', path.join(appDir, 'media-lengths.json'), await walkRegularFiles(path.join(appDir, 'media-lengths.json')));

    const chromiumFiles = [];
    for (const sub of CHROMIUM_CACHE_DIRS) {
      chromiumFiles.push(...await walkRegularFiles(path.join(appDir, sub)));
    }
    addCacheBucket('chromium-cache', 'App browser cache', appDir, chromiumFiles);
  }

  const filmRoots = await discoverFilmRoots({ projectRoot, filmRoot });
  const workspaceRoots = [...new Set([projectRoot ? path.resolve(projectRoot) : '', ...filmRoots].filter(Boolean))];

  // .cut-cache folders
  const cutCacheFiles = [];
  const cutCacheTargets = [];
  for (const fRoot of filmRoots) cutCacheTargets.push(path.join(fRoot, '07-export', '.cut-cache'));
  if (projectRoot) cutCacheTargets.push(path.join(path.resolve(projectRoot), 'edits', '.cut-cache'));
  for (const target of [...new Set(cutCacheTargets.map((t) => path.resolve(t)))]) {
    cutCacheFiles.push(...await walkRegularFiles(target));
  }
  addCacheBucket('cut-cache', 'Editor preview thumbnails and waveforms', cutCacheTargets[0] || '', cutCacheFiles);

  // sound-review-* folders in 07-export
  const soundReviewFiles = [];
  let firstReviewDir = '';
  for (const fRoot of filmRoots) {
    const expDir = path.join(fRoot, '07-export');
    let entries = [];
    try { entries = await readdir(expDir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.name.toLowerCase().startsWith('sound-review-')) continue;
      const full = path.join(expDir, entry.name);
      firstReviewDir ||= full;
      soundReviewFiles.push(...await walkRegularFiles(full));
    }
  }
  addCacheBucket('sound-review', 'Temporary sound preview folders', firstReviewDir, soundReviewFiles);

  // Abandoned .frames folders inside project/film roots
  const framesFiles = [];
  let firstFramesDir = '';
  for (const wRoot of workspaceRoots) {
    const frameDirs = await findMatchingDirs(wRoot, (name) => name === '.frames');
    for (const d of frameDirs) {
      firstFramesDir ||= d;
      framesFiles.push(...await walkRegularFiles(d));
    }
  }
  addCacheBucket('render-frames', 'Leftover animation render frames', firstFramesDir, framesFiles);

  // ComfyUI Studio scratch (input/flows-photoreal-* and input/flows-instant)
  if (comfyDir) {
    const inputDir = path.join(path.resolve(comfyDir), 'input');
    const scratchFiles = [];
    let entries = [];
    try { entries = await readdir(inputDir, { withFileTypes: true }); } catch { entries = []; }
    for (const entry of entries) {
      const lower = entry.name.toLowerCase();
      if (lower.startsWith('flows-photoreal-') || lower === 'flows-instant') {
        scratchFiles.push(...await walkRegularFiles(path.join(inputDir, entry.name)));
      }
    }
    addCacheBucket('comfy-scratch', 'Temporary ComfyUI Studio uploads', inputDir, scratchFiles);
  }

  const safeCache = {
    totalBytes: cacheItems.reduce((sum, i) => sum + i.bytes, 0),
    sizeLabel: formatBytes(cacheItems.reduce((sum, i) => sum + i.bytes, 0)),
    fileCount: cacheItems.reduce((sum, i) => sum + i.files, 0),
    items: cacheItems,
  };

  // ---- Tier 2: Film / Project Breakdown ----
  const keptFiles = [];
  const intermediateFiles = [];
  const unpickedFiles = [];
  const seenTier2 = new Set();
  let protectedCount = 0;

  const extraCutDirs = projectRoot ? [path.join(path.resolve(projectRoot), 'edits')] : [];
  const extraSceneDirs = projectRoot ? [path.join(path.resolve(projectRoot), 'scenes')] : [];
  const resolvedProjectForProtect = projectRoot ? path.resolve(projectRoot) : '';

  for (const fRoot of filmRoots) {
    const protectedKeys = await collectProtectedSet(fRoot, { projectRoot: resolvedProjectForProtect, extraCutDirs, extraSceneDirs });
    protectedCount += protectedKeys.size;
    const allFiles = await walkRegularFiles(fRoot);
    for (const f of allFiles) {
      const key = normKey(f.path);
      if (cacheFileKeys.has(key) || seenTier2.has(key)) continue;
      seenTier2.add(key);

      const relPath = toPosixRel(fRoot, f.path);
      const { category, reason } = classifyFilmFile(fRoot, f.path, protectedKeys);
      const entry = {
        path: f.path,
        relPath,
        bytes: f.bytes,
        sizeLabel: formatBytes(f.bytes),
        kind: category,
        reason,
        filmRoot: fRoot,
        allowPrune: category === 'intermediate' || category === 'unpicked-take',
      };
      if (category === 'intermediate') intermediateFiles.push(entry);
      else if (category === 'unpicked-take') unpickedFiles.push(entry);
      else keptFiles.push(entry);
    }
  }

  // Remaining project-level files (outside film roots and caches)
  if (projectRoot) {
    const pRoot = path.resolve(projectRoot);
    for (const f of await walkRegularFiles(pRoot)) {
      const key = normKey(f.path);
      if (cacheFileKeys.has(key) || seenTier2.has(key)) continue;
      seenTier2.add(key);
      keptFiles.push({
        path: f.path,
        relPath: toPosixRel(pRoot, f.path),
        bytes: f.bytes,
        sizeLabel: formatBytes(f.bytes),
        kind: 'kept',
        reason: 'Project file',
        projectRoot: pRoot,
        allowPrune: false,
      });
    }
  }

  const summarizeBucket = (files) => {
    const bytes = files.reduce((sum, f) => sum + f.bytes, 0);
    return { bytes, sizeLabel: formatBytes(bytes), count: files.length, files };
  };

  const keptFinals = summarizeBucket(keptFiles);
  const intermediates = summarizeBucket(intermediateFiles);
  const unpickedTakes = summarizeBucket(unpickedFiles);
  const tier2Total = keptFinals.bytes + intermediates.bytes + unpickedTakes.bytes;

  const projectBreakdown = {
    totalBytes: tier2Total,
    sizeLabel: formatBytes(tier2Total),
    keptFinals,
    intermediates,
    unpickedTakes,
    protectedCount,
  };

  // ---- Tier 3: Models ----
  const modelSources = [];
  const recordedPacks = [];
  const countedModelFiles = new Set();

  const addModelDir = async (key, label, dirPath) => {
    if (!dirPath || isUncPath(dirPath)) return;
    const resolved = path.resolve(dirPath);
    const files = await walkRegularFiles(resolved);
    let bytes = 0;
    let count = 0;
    for (const f of files) {
      let real = f.path;
      try { real = await realpath(f.path); } catch { /* use resolved */ }
      const rk = normKey(real);
      if (countedModelFiles.has(rk)) continue;
      countedModelFiles.add(rk);
      bytes += f.bytes;
      count += 1;
    }
    if (count > 0) {
      modelSources.push({ key, label, path: resolved, bytes, sizeLabel: formatBytes(bytes), files: count });
    }
  };

  if (modelsDir) await addModelDir('studio-models', 'Studio models folder', modelsDir);
  if (comfyDir) await addModelDir('comfy-models', 'ComfyUI models', path.join(path.resolve(comfyDir), 'models'));

  // Offline models/*.json install records (works even when ComfyUI is not running!)
  if (appDataDir) {
    const recordsDir = path.join(path.resolve(appDataDir), 'models');
    let names = [];
    try { names = (await readdir(recordsDir)).filter((n) => n.toLowerCase().endsWith('.json')); } catch { names = []; }
    let extraRecordedBytes = 0;
    let extraRecordedFiles = 0;
    for (const name of names.sort()) {
      const rec = await readJsonQuiet(path.join(recordsDir, name));
      if (!rec || !Array.isArray(rec.files)) continue;
      let packBytes = 0;
      let packFiles = 0;
      let missingCount = 0;
      for (const item of rec.files) {
        if (!item || typeof item.path !== 'string' || isUncPath(item.path)) continue;
        let info;
        try { info = await lstat(item.path); } catch { missingCount += 1; continue; }
        if (info.isSymbolicLink() || !info.isFile()) { missingCount += 1; continue; }
        packBytes += info.size;
        packFiles += 1;
        let real = path.resolve(item.path);
        try { real = await realpath(item.path); } catch { /* use resolved */ }
        const rk = normKey(real);
        if (!countedModelFiles.has(rk)) {
          countedModelFiles.add(rk);
          extraRecordedBytes += info.size;
          extraRecordedFiles += 1;
        }
      }
      recordedPacks.push({
        id: String(rec.id || path.basename(name, '.json')),
        name: String(rec.name || rec.id || path.basename(name, '.json')),
        bytes: packBytes,
        sizeLabel: formatBytes(packBytes),
        fileCount: packFiles,
        missingCount,
      });
    }
    if (extraRecordedFiles > 0) {
      modelSources.push({
        key: 'recorded-models',
        label: 'Installed Studio models',
        path: recordsDir,
        bytes: extraRecordedBytes,
        sizeLabel: formatBytes(extraRecordedBytes),
        files: extraRecordedFiles,
      });
    }

    // Music separation & MIDI tool inside appDataDir/tools/music-skill
    await addModelDir('music-skill', 'Music separation & MIDI tool', path.join(path.resolve(appDataDir), 'tools', 'music-skill'));
  }

  // Extra non-ComfyUI model directories (HuggingFace, Ollama, VoxCPM2, IndexTTS2, etc.)
  const extraList = Array.isArray(extraModelDirs)
    ? extraModelDirs
    : (isPlainObject(extraModelDirs) ? Object.entries(extraModelDirs).map(([key, p]) => ({ key, label: key, path: p })) : []);
  for (let i = 0; i < extraList.length; i += 1) {
    const entry = extraList[i];
    if (typeof entry === 'string') {
      await addModelDir(`extra-model-${i + 1}`, path.basename(entry) || `Extra models ${i + 1}`, entry);
    } else if (isPlainObject(entry) && typeof entry.path === 'string') {
      await addModelDir(entry.key || `extra-model-${i + 1}`, entry.label || path.basename(entry.path) || 'Local AI models', entry.path);
    }
  }

  const modelsTotal = modelSources.reduce((sum, s) => sum + s.bytes, 0);
  const models = {
    totalBytes: modelsTotal,
    sizeLabel: formatBytes(modelsTotal),
    fileCount: modelSources.reduce((sum, s) => sum + s.files, 0),
    sources: modelSources,
    recordedPacks,
  };

  const totalBytes = safeCache.totalBytes + projectBreakdown.totalBytes + models.totalBytes;
  return {
    totalBytes,
    sizeLabel: formatBytes(totalBytes),
    safeCache,
    projectBreakdown,
    models,
  };
}

/**
 * Safety-verified pruner: re-checks every candidate live against `flows-board.json`, `flows-film-details.json`,
 * `flows-storyboard.json`, `07-export/*.cut.json`, `flows-music.json`, `flows-sound.json`, and `3d-scenes/*.scene`
 * before moving ONLY allowlisted unpicked takes/intermediates to the Recycle Bin via `trashOrDelete`.
 */
export async function pruneUnpickedTakes(candidates, {
  trashFn,
  allowPermanentFallback = false,
  filmRoot = '',
  projectRoot = '',
} = {}) {
  const removed = [];
  const skipped = [];
  let freedBytes = 0;
  let trashedCount = 0;
  let permanentCount = 0;

  if (!Array.isArray(candidates) || !candidates.length) {
    return { freedBytes, sizeLabel: formatBytes(0), trashedCount, permanentCount, removed, skipped };
  }

  const resolvedProjectRoot = projectRoot && !isUncPath(projectRoot) ? path.resolve(projectRoot) : '';
  const extraCutDirs = resolvedProjectRoot ? [path.join(resolvedProjectRoot, 'edits')] : [];
  const extraSceneDirs = resolvedProjectRoot ? [path.join(resolvedProjectRoot, 'scenes')] : [];
  const protectedCache = new Map();

  const getProtected = async (fRoot) => {
    const key = normKey(fRoot);
    if (!protectedCache.has(key)) {
      protectedCache.set(key, await collectProtectedSet(fRoot, { projectRoot: resolvedProjectRoot, extraCutDirs, extraSceneDirs }));
    }
    return protectedCache.get(key);
  };

  const seenPaths = new Set();

  for (const raw of candidates) {
    const filePath = typeof raw === 'string' ? raw : String(raw?.path || '');
    const candidateFilmRoot = (typeof raw === 'object' && raw?.filmRoot) ? String(raw.filmRoot) : filmRoot;

    if (!filePath || isUncPath(filePath)) {
      skipped.push({ path: filePath, reason: isUncPath(filePath) ? UNC_ERROR : 'Missing file path.' });
      continue;
    }
    if (!candidateFilmRoot || isUncPath(candidateFilmRoot)) {
      skipped.push({ path: filePath, reason: 'Could not verify which film this file belongs to, so it was kept safe.' });
      continue;
    }

    const resolvedFile = path.resolve(filePath);
    const resolvedFilm = path.resolve(candidateFilmRoot);
    const key = normKey(resolvedFile);
    if (seenPaths.has(key)) continue;
    seenPaths.add(key);

    if (!isInsidePath(resolvedFilm, resolvedFile)) {
      skipped.push({ path: resolvedFile, reason: 'File is outside the film folder, so it was kept safe.' });
      continue;
    }

    let info;
    try { info = await lstat(resolvedFile); } catch {
      skipped.push({ path: resolvedFile, reason: 'File could not be found.' });
      continue;
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      skipped.push({ path: resolvedFile, reason: 'Links and folders are skipped for safety.' });
      continue;
    }

    // Realpath containment check: blocks files reached via a parent directory junction or symlink escaping filmRoot
    let realFilm;
    let realFile;
    try {
      realFilm = await realpath(resolvedFilm);
      realFile = await realpath(resolvedFile);
    } catch {
      skipped.push({ path: resolvedFile, reason: 'Could not verify the real location of this file, so it was kept safe.' });
      continue;
    }
    if (!isInsidePath(realFilm, realFile)) {
      skipped.push({ path: resolvedFile, reason: 'File points outside the film folder through a folder link, so it was kept safe.' });
      continue;
    }

    // Live re-verification against current JSON files on disk (prevents TOCTOU races!)
    const protectedKeys = await getProtected(resolvedFilm);
    const live = classifyFilmFile(resolvedFilm, resolvedFile, protectedKeys);
    if (live.category !== 'unpicked-take' && live.category !== 'intermediate') {
      skipped.push({ path: resolvedFile, reason: `Protected (${live.reason}), so it was kept safe.` });
      continue;
    }

    const result = await trashOrDelete(resolvedFile, { trashFn, allowPermanentFallback });
    if (result.trashed || result.permanent) {
      freedBytes += info.size;
      if (result.trashed) trashedCount += 1;
      if (result.permanent) permanentCount += 1;
      removed.push({ path: resolvedFile, bytes: info.size, trashed: result.trashed, permanent: result.permanent });
    } else {
      skipped.push({ path: resolvedFile, reason: result.error || 'Could not move file to Recycle Bin.' });
    }
  }

  return {
    freedBytes,
    sizeLabel: formatBytes(freedBytes),
    trashedCount,
    permanentCount,
    removed,
    skipped,
  };
}

// ---- Portable Project Packager --------------------------------------------------------------------------------------

function applyRewriteMapDeep(value, rewriteLookup) {
  if (typeof value === 'string') {
    const direct = rewriteLookup.get(value) || rewriteLookup.get(value.toLowerCase());
    return direct ?? value;
  }
  if (Array.isArray(value)) return value.map((item) => applyRewriteMapDeep(item, rewriteLookup));
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const mappedKey = rewriteLookup.get(k) || rewriteLookup.get(k.toLowerCase()) || k;
      out[mappedKey] = applyRewriteMapDeep(v, rewriteLookup);
    }
    return out;
  }
  return value;
}

function buildRewriteLookup(rewriteMap) {
  const map = new Map();
  for (const [from, to] of Object.entries(rewriteMap || {})) {
    map.set(from, to);
    if (process.platform === 'win32') map.set(from.toLowerCase(), to);
  }
  return map;
}

async function copyFileDirect(src, dst) {
  await mkdir(path.dirname(dst), { recursive: true });
  await pipeline(createReadStream(src), createWriteStream(dst));
}

async function createZipArchive(sourceDir, zipFilePath) {
  await mkdir(path.dirname(zipFilePath), { recursive: true });
  if (process.platform === 'win32') {
    // Pass paths through environment variables so spaces, apostrophes, brackets, and Unicode never break quoting.
    // Use .NET's System.IO.Compression.ZipFile directly so restricted PSModulePath / module autoloading never breaks ZIP creation.
    const psScript = [
      '$ErrorActionPreference = "Stop"',
      'try { Add-Type -AssemblyName System.IO.Compression.FileSystem } catch { [void][System.Reflection.Assembly]::LoadWithPartialName("System.IO.Compression.FileSystem") }',
      '$src = $env:STUDIO_ZIP_SRC',
      '$dst = $env:STUDIO_ZIP_DST',
      'if ([System.IO.Directory]::GetFileSystemEntries($src).Length -eq 0) { throw "Nothing to package." }',
      'if ([System.IO.File]::Exists($dst)) { [System.IO.File]::Delete($dst) }',
      '[System.IO.Compression.ZipFile]::CreateFromDirectory($src, $dst, [System.IO.Compression.CompressionLevel]::Optimal, $false)',
    ].join('; ');
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
      env: { ...process.env, STUDIO_ZIP_SRC: sourceDir, STUDIO_ZIP_DST: zipFilePath },
      windowsHide: true,
    });
    return;
  }
  // `zip` adds to an archive already at the path (and fails on a stale non-zip file), so start fresh, as on Windows.
  await rm(zipFilePath, { force: true });
  await execFileAsync('zip', ['-r', '-q', zipFilePath, '.'], { cwd: sourceDir });
}

/**
 * Packages a project or film into a self-contained portable folder (or `.zip` archive).
 * - Copies referenced external media into `media/` (SHA-256 deduplicated, originals untouched).
 * - Relativizes all internal & collected JSON paths via `path-rel.mjs`.
 * - In `'clean'` mode, skips unpicked takes, intermediates, `.cut-cache/`, `sound-review-*`, and `.frames/`.
 * - In `'full'` mode, keeps all takes and intermediates while still collecting external media and relativizing paths.
 */
export async function packageProject({
  projectRoot = '',
  filmRoot = '',
  destPath = '',
  mode = 'clean',
  zip = false,
  zipFn,
} = {}) {
  if (!['clean', 'full'].includes(mode)) {
    throw new Error('Choose either "clean" or "full" packaging mode.');
  }
  if (!projectRoot && !filmRoot) {
    throw new Error('Choose a project or film folder to package.');
  }
  if (typeof destPath !== 'string' || !destPath.trim()) {
    throw new Error('Choose a destination folder or zip file for the package.');
  }
  for (const p of [projectRoot, filmRoot, destPath]) {
    if (p && isUncPath(p)) throw new Error(UNC_ERROR);
  }

  const resolvedProject = projectRoot ? path.resolve(projectRoot) : '';
  const resolvedFilm = filmRoot ? path.resolve(filmRoot) : '';
  const sourceRoot = resolvedProject || resolvedFilm;
  const finalDest = path.resolve(destPath);

  if (isInsidePath(sourceRoot, finalDest, { allowEqual: true })) {
    throw new Error('Choose a destination outside the project folder itself.');
  }
  if (resolvedFilm && isInsidePath(resolvedFilm, finalDest, { allowEqual: true })) {
    throw new Error('Choose a destination outside the film folder itself.');
  }

  // Determine files to skip in 'clean' mode
  const cleanSkipKeys = new Set();
  if (mode === 'clean') {
    const analysis = await analyzeStorage({ projectRoot: resolvedProject, filmRoot: resolvedFilm });
    for (const f of analysis.projectBreakdown.unpickedTakes.files) cleanSkipKeys.add(normKey(f.path));
    for (const f of analysis.projectBreakdown.intermediates.files) cleanSkipKeys.add(normKey(f.path));
  }

  let stagingDir = finalDest;
  let tempStaging = false;
  if (zip) {
    stagingDir = await mkdtemp(path.join(tmpdir(), 'anythingo-pack-'));
    tempStaging = true;
  } else {
    await mkdir(stagingDir, { recursive: true });
  }

  let filesCopied = 0;
  let skippedCount = 0;
  let skippedBytes = 0;
  let externalCollected = 0;
  const missingFiles = [];

  const shouldSkipDirName = (name) => {
    const lower = name.toLowerCase();
    if (mode === 'clean' && (lower === '.cut-cache' || lower === '.frames' || lower.startsWith('sound-review-'))) {
      return true;
    }
    return false;
  };

  const copyTree = async (srcDir, dstDir) => {
    await mkdir(dstDir, { recursive: true });
    let entries;
    try { entries = await readdir(srcDir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const srcPath = path.join(srcDir, entry.name);
      const dstPath = path.join(dstDir, entry.name);
      let info;
      try { info = await lstat(srcPath); } catch { continue; }
      if (info.isSymbolicLink()) {
        skippedCount += 1;
        continue;
      }
      if (info.isDirectory()) {
        if (shouldSkipDirName(entry.name)) {
          const dropped = await walkRegularFiles(srcPath);
          skippedCount += dropped.length || 1;
          skippedBytes += dropped.reduce((s, f) => s + f.bytes, 0);
          continue;
        }
        await copyTree(srcPath, dstPath);
      } else if (info.isFile()) {
        if (TEMP_FILE_EXT.test(entry.name) || cleanSkipKeys.has(normKey(srcPath))) {
          skippedCount += 1;
          skippedBytes += info.size;
          continue;
        }
        await copyFileDirect(srcPath, dstPath);
        filesCopied += 1;
      }
    }
  };

  try {
    // 1. Copy primary source tree
    await copyTree(sourceRoot, stagingDir);

    // 2. Track packaged film mappings: [{ origFilmRoot, packedFilmRoot, relInPackage }]
    const filmMappings = [];
    if (resolvedProject) {
      const origFilms = await discoverFilmRoots({ projectRoot: resolvedProject, filmRoot: '' });
      for (const orig of origFilms) {
        const rel = toPosixRel(resolvedProject, orig);
        filmMappings.push({ origFilmRoot: orig, packedFilmRoot: path.join(stagingDir, ...rel.split('/')), relInPackage: rel });
      }
      // If an explicit filmRoot lives OUTSIDE projectRoot, bundle it under films/<name>
      if (resolvedFilm && !isInsidePath(resolvedProject, resolvedFilm, { allowEqual: true })) {
        const filmFolderName = path.basename(resolvedFilm) || 'film';
        const packedFilmRoot = path.join(stagingDir, 'films', filmFolderName);
        await copyTree(resolvedFilm, packedFilmRoot);
        filmMappings.push({ origFilmRoot: resolvedFilm, packedFilmRoot, relInPackage: `films/${filmFolderName}` });
      }
    } else if (resolvedFilm) {
      filmMappings.push({ origFilmRoot: resolvedFilm, packedFilmRoot: stagingDir, relInPackage: '.' });
    }

    // 3. Collect external media and relativize JSONs for each packaged film
    for (const { origFilmRoot, packedFilmRoot } of filmMappings) {
      const detailsPath = path.join(packedFilmRoot, 'flows-film-details.json');
      const boardPath = path.join(packedFilmRoot, 'flows-board.json');
      const musicPath = path.join(packedFilmRoot, 'flows-music.json');
      const libPath = path.join(packedFilmRoot, 'flows-sound-library.json');
      const narratorsPath = path.join(packedFilmRoot, 'flows-narrators.json');

      const details = await readJsonQuiet(detailsPath);
      const board = await readJsonQuiet(boardPath);
      const music = await readJsonQuiet(musicPath);
      const lib = await readJsonQuiet(libPath);
      const narrators = await readJsonQuiet(narratorsPath);

      const scan = scanWorkspaceMedia({
        filmRoot: origFilmRoot,
        filmDetails: details,
        board,
        music,
        soundRoot: origFilmRoot,
        soundLibrary: lib,
        narrators,
      });

      // Also scan cuts & 3D scenes inside this film
      const cutFiles = [];
      const expDir = path.join(packedFilmRoot, '07-export');
      try {
        for (const name of (await readdir(expDir)).filter((n) => n.toLowerCase().endsWith('.cut.json'))) {
          const full = path.join(expDir, name);
          const data = await readJsonQuiet(full);
          if (data) {
            cutFiles.push({ full, data });
            const cScan = scanWorkspaceMedia({ filmRoot: origFilmRoot, cut: data, cutFile: full });
            scan.external.push(...cScan.external);
            scan.missing.push(...cScan.missing);
          }
        }
      } catch { /* no 07-export */ }

      const sceneFiles = [];
      const scDir = path.join(packedFilmRoot, '3d-scenes');
      try {
        for (const name of (await readdir(scDir)).filter((n) => n.toLowerCase().endsWith('.scene'))) {
          const full = path.join(scDir, name);
          const data = await readJsonQuiet(full);
          if (data) {
            sceneFiles.push({ full, data });
            const sScan = scanWorkspaceMedia({ filmRoot: origFilmRoot, scene: data, sceneFile: full });
            scan.external.push(...sScan.external);
            scan.missing.push(...sScan.missing);
          }
        }
      } catch { /* no 3d-scenes */ }

      missingFiles.push(...scan.missing);

      const collected = await collectExternalMedia(scan.external, path.join(packedFilmRoot, 'media'), { root: packedFilmRoot });
      externalCollected += collected.copied.length;
      const rewriteLookup = buildRewriteLookup(collected.rewriteMap);

      const rewriteAndSave = async (filePath, data, rebaseFn, relativizeFn) => {
        if (!data) return;
        // Rebase first so moved legacy absolute paths normalize to origFilmRoot before relativizing
        const rebased = rebaseFn(origFilmRoot, data);
        const rewritten = rewriteLookup.size ? applyRewriteMapDeep(rebased, rewriteLookup) : rebased;
        const pass1 = relativizeFn(origFilmRoot, rewritten);
        const pass2 = relativizeFn(packedFilmRoot, pass1);
        await writeFile(filePath, JSON.stringify(pass2, null, 2), 'utf8');
      };

      await rewriteAndSave(detailsPath, details, rebaseFilmDetails, relativizeFilmDetails);
      await rewriteAndSave(boardPath, board, rebaseBoardNotes, relativizeBoardNotes);
      await rewriteAndSave(musicPath, music, rebaseMusic, relativizeMusic);
      await rewriteAndSave(libPath, lib, rebaseSoundLibrary, relativizeSoundLibrary);
      await rewriteAndSave(narratorsPath, narrators, rebaseNarrators, relativizeNarrators);
      for (const { full, data } of cutFiles) await rewriteAndSave(full, data, rebaseCut, relativizeCut);
      for (const { full, data } of sceneFiles) await rewriteAndSave(full, data, rebaseScene, relativizeScene);
    }

    // 4. Relativize project-level files (*.anythingo, flows/*.flow, scenes/*.scene, edits/*.cut.json)
    if (resolvedProject) {
      const filmRemap = {};
      for (const m of filmMappings) {
        filmRemap[m.origFilmRoot] = m.relInPackage;
      }

      // Collect external media referenced in flows/*.flow
      const flowsDir = path.join(stagingDir, 'flows');
      const flowEntries = [];
      try {
        for (const name of (await readdir(flowsDir)).filter((n) => n.toLowerCase().endsWith('.flow'))) {
          const full = path.join(flowsDir, name);
          const data = await readJsonQuiet(full);
          if (data) flowEntries.push({ full, data });
        }
      } catch { /* no flows */ }

      const projectExternal = [];
      for (const { full, data } of flowEntries) {
        const fScan = scanWorkspaceMedia({
          projectFile: path.join(resolvedProject, 'project.anythingo'),
          projectData: { workflows: [data] },
          filmRoot: resolvedFilm,
        });
        projectExternal.push(...fScan.external);
        missingFiles.push(...fScan.missing);
      }

      // Project-level scenes/*.scene & edits/*.cut.json
      const projScenes = [];
      try {
        for (const name of (await readdir(path.join(stagingDir, 'scenes'))).filter((n) => n.toLowerCase().endsWith('.scene'))) {
          const full = path.join(stagingDir, 'scenes', name);
          const data = await readJsonQuiet(full);
          if (data) {
            projScenes.push({ full, data });
            const sScan = scanWorkspaceMedia({ projectFile: path.join(resolvedProject, 'project.anythingo'), scene: data, sceneFile: full });
            projectExternal.push(...sScan.external);
            missingFiles.push(...sScan.missing);
          }
        }
      } catch { /* no scenes */ }

      const projCuts = [];
      try {
        for (const name of (await readdir(path.join(stagingDir, 'edits'))).filter((n) => n.toLowerCase().endsWith('.cut.json'))) {
          const full = path.join(stagingDir, 'edits', name);
          const data = await readJsonQuiet(full);
          if (data) {
            projCuts.push({ full, data });
            const cScan = scanWorkspaceMedia({ projectFile: path.join(resolvedProject, 'project.anythingo'), cut: data, cutFile: full });
            projectExternal.push(...cScan.external);
            missingFiles.push(...cScan.missing);
          }
        }
      } catch { /* no edits */ }

      const projCollected = await collectExternalMedia(projectExternal, path.join(stagingDir, 'media'), { root: stagingDir });
      externalCollected += projCollected.copied.length;
      const projLookup = buildRewriteLookup({ ...filmRemap, ...projCollected.rewriteMap });

      const remapFilmReference = (rawRef) => {
        if (typeof rawRef !== 'string' || !rawRef.trim() || isUncPath(rawRef)) return '';
        const direct = projLookup.get(rawRef) || projLookup.get(rawRef.toLowerCase());
        if (direct) return direct;
        if (!isAbsoluteAny(rawRef)) return '';
        for (const m of filmMappings) {
          if (isInsidePath(m.origFilmRoot, rawRef, { allowEqual: true })) {
            const relInside = toStoredPath(m.origFilmRoot, rawRef);
            if (!relInside || relInside === '.') return m.relInPackage;
            return m.relInPackage === '.' ? relInside : `${m.relInPackage}/${relInside}`;
          }
        }
        return '';
      };

      for (const { full, data } of flowEntries) {
        const rebased = rebaseWorkflow(resolvedProject, data);
        const rewritten = projLookup.size ? applyRewriteMapDeep(rebased, projLookup) : rebased;
        if (typeof rewritten?.filmProject === 'string' && rewritten.filmProject) {
          const mappedFilm = remapFilmReference(rewritten.filmProject);
          if (mappedFilm) rewritten.filmProject = mappedFilm;
        }
        const rel = relativizeWorkflow(stagingDir, relativizeWorkflow(resolvedProject, rewritten));
        await writeFile(full, JSON.stringify(rel, null, 2), 'utf8');
      }
      for (const { full, data } of projScenes) {
        const rebased = rebaseScene(resolvedProject, data);
        const rewritten = projLookup.size ? applyRewriteMapDeep(rebased, projLookup) : rebased;
        const rel = relativizeScene(stagingDir, relativizeScene(resolvedProject, rewritten));
        await writeFile(full, JSON.stringify(rel, null, 2), 'utf8');
      }
      for (const { full, data } of projCuts) {
        const rebased = rebaseCut(resolvedProject, data);
        const rewritten = projLookup.size ? applyRewriteMapDeep(rebased, projLookup) : rebased;
        const rel = relativizeCut(stagingDir, relativizeCut(resolvedProject, rewritten));
        await writeFile(full, JSON.stringify(rel, null, 2), 'utf8');
      }

      // Update any *.anythingo index at stagingDir root so external film folders & .films file links become relative
      try {
        for (const name of (await readdir(stagingDir)).filter((n) => n.toLowerCase().endsWith('.anythingo'))) {
          const full = path.join(stagingDir, name);
          const doc = await readJsonQuiet(full);
          if (!isPlainObject(doc)) continue;
          let changed = false;
          if (typeof doc.film === 'string' && doc.film) {
            const remapped = remapFilmReference(doc.film);
            if (remapped) {
              doc.film = remapped;
              changed = true;
            } else {
              const stored = toStoredPath(resolvedProject, doc.film);
              if (stored && stored !== doc.film) { doc.film = stored; changed = true; }
            }
          }
          if (changed) await writeFile(full, JSON.stringify(doc, null, 2), 'utf8');
        }
      } catch { /* ignore */ }
    }

    const packagedFiles = await walkRegularFiles(stagingDir);
    const totalBytes = packagedFiles.reduce((sum, f) => sum + f.bytes, 0);

    if (zip) {
      if (typeof zipFn === 'function') {
        await zipFn(stagingDir, finalDest);
      } else {
        await createZipArchive(stagingDir, finalDest);
      }
    }

    return {
      destPath: finalDest,
      mode,
      zip: !!zip,
      filesCopied: packagedFiles.length,
      externalCollected,
      skippedCount,
      skippedBytes,
      totalBytes,
      sizeLabel: formatBytes(totalBytes),
      missingFiles,
    };
  } finally {
    if (tempStaging) {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
