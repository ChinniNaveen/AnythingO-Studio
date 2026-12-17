// Phase 3 workspace safety orchestration (0.6.248):
// - Rotating restore points (.history/) listing, reversible apply, and save-copy with strict containment guards.
// - Workspace media health scan (Project, Film, Editor Cuts incl. broken .cut.json surfacing, 3D Scenes),
//   guided auto-sibling relinker, and SHA-256-deduplicated "Collect External Files" into media/.
import { existsSync as fsExistsSync } from 'node:fs';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { readCut } from '../src/cut-model.mjs';
import { atomicWrite, isInsideReal, isUncPath, readJsonSafe, resolveReal, withFileQueue } from './safe-fs.mjs';
import { fromStoredPath, toStoredPath } from './path-rel.mjs';
import { readProjectFile } from './project-store.mjs';
import { listRestorePoints, restoreFromPoint, saveRestorePoint } from './restore-points.mjs';
import { collectExternalMedia, findSiblingMatches, scanWorkspaceMedia } from './media-health.mjs';

const UNC_ERROR = 'Network folders (\\\\server\\share) are not supported. Choose a file on this computer.';
const CUT_SUFFIX = '.cut.json';
const ALLOWED_TARGET_NAMES = new Set([
  'flows-film-details.json',
  'flows-board.json',
  'flows-music.json',
  'flows-sound-library.json',
  'flows-narrators.json',
]);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fold = (p) => (process.platform === 'win32' ? String(p || '').toLowerCase() : String(p || ''));

function sameLocalPath(a, b) {
  if (!a || !b) return false;
  const na = path.normalize(String(a));
  const nb = path.normalize(String(b));
  return process.platform === 'win32' ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

function isAllowedTargetName(filePath) {
  const base = path.basename(String(filePath || '')).toLowerCase();
  if (ALLOWED_TARGET_NAMES.has(base)) return true;
  return base.endsWith('.anythingo') || base.endsWith(CUT_SUFFIX) || base.endsWith('.scene') || base.endsWith('.flow');
}

function kindOfTarget(filePath) {
  const base = path.basename(String(filePath || '')).toLowerCase();
  if (base.endsWith('.anythingo')) return 'project';
  if (base === 'flows-film-details.json' || base === 'flows-board.json' || base === 'flows-music.json') return 'film';
  if (base.endsWith(CUT_SUFFIX)) return 'cut';
  if (base.endsWith('.scene')) return 'scene';
  if (base.endsWith('.flow')) return 'project';
  return 'file';
}

function labelForKind(kind) {
  if (kind === 'project') return 'Project';
  if (kind === 'film') return 'Film';
  if (kind === 'cut') return 'Editor Cut';
  if (kind === 'scene') return '3D Scene';
  return 'File';
}

function displayTargetName(filePath) {
  const base = path.basename(String(filePath || ''));
  const low = base.toLowerCase();
  if (low === 'flows-film-details.json') return 'Film details';
  if (low === 'flows-board.json') return 'Film board notes';
  if (low === 'flows-music.json') return 'Film music';
  return base;
}

async function resolveWorkspaceContext(ctx = {}) {
  const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
  let projectFile = clean(ctx.projectFile);
  let projectRoot = clean(ctx.projectRoot);
  const filmRoot = clean(ctx.filmRoot);
  const cutsDir = clean(ctx.cutsDir);
  const sceneFile = clean(ctx.sceneFile);
  const soundRoot = clean(ctx.soundRoot);

  for (const p of [projectFile, projectRoot, filmRoot, cutsDir, sceneFile, soundRoot]) {
    if (p && isUncPath(p)) throw new Error(UNC_ERROR);
  }

  if (projectFile) {
    projectFile = path.resolve(projectFile);
    if (!projectRoot) projectRoot = path.dirname(projectFile);
  }
  if (projectRoot) {
    projectRoot = path.resolve(projectRoot);
    if (!projectFile) {
      try {
        const names = await readdir(projectRoot);
        const found = names.find((n) => n.toLowerCase().endsWith('.anythingo'));
        if (found) projectFile = path.join(projectRoot, found);
      } catch { /* ignore */ }
    }
  }

  let resolvedFilmRoot = filmRoot ? path.resolve(filmRoot) : '';
  if (!resolvedFilmRoot && projectFile && projectRoot) {
    try {
      const rawProj = JSON.parse(await readFile(projectFile, 'utf8'));
      if (typeof rawProj?.film === 'string' && rawProj.film && !isUncPath(rawProj.film)) {
        const cand = fromStoredPath(projectRoot, rawProj.film, { existsSync: fsExistsSync });
        if (cand && fsExistsSync(cand)) {
          const linked = cand.toLowerCase().endsWith('.films') ? path.dirname(cand) : cand;
          if (await isInsideReal(projectRoot, linked, { allowEqual: true })) resolvedFilmRoot = path.resolve(linked);
        }
      }
    } catch { /* ignore unreadable project index */ }
  }
  const resolvedSceneFile = sceneFile ? path.resolve(sceneFile) : '';
  const resolvedSoundRoot = soundRoot ? path.resolve(soundRoot) : '';

  const cutDirs = [];
  const addCutDir = (d) => {
    if (!d) return;
    const abs = path.resolve(d);
    if (!cutDirs.some((x) => sameLocalPath(x, abs))) cutDirs.push(abs);
  };
  if (resolvedFilmRoot) addCutDir(path.join(resolvedFilmRoot, '07-export'));
  if (projectRoot) addCutDir(path.join(projectRoot, 'edits'));
  if (cutsDir && !resolvedFilmRoot && !projectRoot) addCutDir(cutsDir);

  const sceneDirs = [];
  const addSceneDir = (d) => {
    if (!d) return;
    const abs = path.resolve(d);
    if (!sceneDirs.some((x) => sameLocalPath(x, abs))) sceneDirs.push(abs);
  };
  if (resolvedFilmRoot) addSceneDir(path.join(resolvedFilmRoot, '3d-scenes'));
  if (projectRoot) addSceneDir(path.join(projectRoot, 'scenes'));

  const allowedRoots = [projectRoot, resolvedFilmRoot, resolvedSoundRoot, ...cutDirs, ...sceneDirs].filter(Boolean);

  return {
    projectFile,
    projectRoot,
    filmRoot: resolvedFilmRoot,
    cutDirs,
    sceneDirs,
    sceneFile: resolvedSceneFile,
    soundRoot: resolvedSoundRoot,
    allowedRoots,
  };
}

async function assertWorkspaceTarget(targetFile, resolvedCtx) {
  if (typeof targetFile !== 'string' || !targetFile.trim()) {
    throw new Error('Choose a file inside the active project or film.');
  }
  if (isUncPath(targetFile)) throw new Error(UNC_ERROR);
  if (!path.isAbsolute(targetFile)) throw new Error('Choose a full local file path.');
  const abs = path.resolve(targetFile);
  if (!isAllowedTargetName(abs)) {
    throw new Error('That file type cannot be modified by this action.');
  }

  let inside = false;
  for (const r of resolvedCtx.allowedRoots) {
    if (await isInsideReal(r, abs)) { inside = true; break; }
  }
  if (!inside && resolvedCtx.sceneFile) {
    const [realA, realB] = await Promise.all([resolveReal(abs), resolveReal(resolvedCtx.sceneFile)]);
    if (sameLocalPath(realA, realB)) inside = true;
  }
  if (!inside) {
    throw new Error('That file is outside the active project or film workspace, so it was not changed.');
  }
  return abs;
}

async function listFilesMatching(dir, predicate) {
  const out = [];
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (!predicate(entry.name)) continue;
    const full = path.join(dir, entry.name);
    try {
      const info = await lstat(full);
      if (!info.isSymbolicLink() && info.isFile()) out.push(full);
    } catch { /* ignore */ }
  }
  return out.sort((a, b) => a.localeCompare(b));
}

async function discoverHistoryTargetsInDir(dir, suffix) {
  const out = [];
  const histDir = path.join(dir, '.history');
  let entries;
  try { entries = await readdir(histDir, { withFileTypes: true }); } catch { return out; }
  const seen = new Set();
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const m = /^(.+?)\.\d{8}T\d{9}Z-[0-9a-f]{6,}\.json$/i.exec(entry.name);
    if (!m) continue;
    const orig = m[1];
    if (!orig.toLowerCase().endsWith(suffix)) continue;
    const key = orig.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(path.join(dir, orig));
  }
  return out;
}

/**
 * Lists rotating restore points grouped by active workspace target (Project, Film, Editor Cuts, 3D Scenes).
 */
export async function listWorkspaceRestorePoints(ctx = {}) {
  const c = await resolveWorkspaceContext(ctx);
  const candidates = [];
  const seen = new Set();
  const addTarget = (file, kind, targetName) => {
    if (!file) return;
    const abs = path.resolve(file);
    const key = fold(abs);
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ targetFile: abs, kind, label: labelForKind(kind), targetName: targetName || displayTargetName(abs) });
  };

  if (c.projectFile) addTarget(c.projectFile, 'project', path.basename(c.projectFile));
  if (c.filmRoot) {
    addTarget(path.join(c.filmRoot, 'flows-film-details.json'), 'film', 'Film details');
    addTarget(path.join(c.filmRoot, 'flows-board.json'), 'film', 'Film board notes');
  }
  for (const dir of c.cutDirs) {
    const live = await listFilesMatching(dir, (n) => n.toLowerCase().endsWith(CUT_SUFFIX));
    const fromHist = await discoverHistoryTargetsInDir(dir, CUT_SUFFIX);
    for (const f of [...live, ...fromHist]) addTarget(f, 'cut', path.basename(f));
  }
  for (const dir of c.sceneDirs) {
    const live = await listFilesMatching(dir, (n) => n.toLowerCase().endsWith('.scene'));
    const fromHist = await discoverHistoryTargetsInDir(dir, '.scene');
    for (const f of [...live, ...fromHist]) addTarget(f, 'scene', path.basename(f));
  }
  if (c.sceneFile) addTarget(c.sceneFile, 'scene', path.basename(c.sceneFile));

  const groups = [];
  for (const item of candidates) {
    let snapshots = [];
    try {
      snapshots = await listRestorePoints(item.targetFile);
    } catch {
      snapshots = [];
    }
    if (snapshots.length > 0) {
      groups.push({ ...item, snapshots });
    }
  }
  return { groups };
}

/**
 * Applies a restore point cleanly via `restoreFromPoint` + `atomicWrite` after validating target & snapshot containment.
 * Automatically snapshots the current file first so restoring is 100% reversible.
 */
export async function applyWorkspaceRestorePoint({ targetFile, snapshotFile } = {}, ctx = {}) {
  const c = await resolveWorkspaceContext(ctx);
  const validTarget = await assertWorkspaceTarget(targetFile, c);
  if (typeof snapshotFile !== 'string' || !snapshotFile.trim()) throw new Error('Choose a saved version to restore.');
  if (isUncPath(snapshotFile)) throw new Error(UNC_ERROR);

  const histDir = path.join(path.dirname(validTarget), '.history');
  if (!(await isInsideReal(histDir, snapshotFile))) {
    throw new Error('That saved version is outside the history folder, so your current file was not changed.');
  }

  const res = await restoreFromPoint(validTarget, snapshotFile, {
    maxSnapshots: 10,
    writeFn: (target, text) => atomicWrite(target, text, { backup: true }),
  });
  const kind = kindOfTarget(validTarget);
  return {
    ...res,
    kind,
    reloadHint: kind,
  };
}

/**
 * Reads and validates a restore point's data for "Save copy…" without modifying the live target file.
 */
export async function readRestorePointData({ targetFile, snapshotFile } = {}, ctx = {}) {
  const c = await resolveWorkspaceContext(ctx);
  const validTarget = await assertWorkspaceTarget(targetFile, c);
  if (typeof snapshotFile !== 'string' || !snapshotFile.trim()) throw new Error('Choose a saved version.');
  if (isUncPath(snapshotFile)) throw new Error(UNC_ERROR);

  const histDir = path.join(path.dirname(validTarget), '.history');
  if (!(await isInsideReal(histDir, snapshotFile))) {
    throw new Error('That saved version is outside the history folder.');
  }
  const snapStat = await lstat(path.resolve(snapshotFile)).catch(() => null);
  if (!snapStat || snapStat.isSymbolicLink() || !snapStat.isFile()) {
    throw new Error('That saved version could not be found.');
  }
  const realSnap = await realpath(path.resolve(snapshotFile));
  if (!(await isInsideReal(histDir, realSnap))) {
    throw new Error('That saved version is outside the history folder.');
  }
  let envelope;
  try {
    envelope = JSON.parse(await readFile(realSnap, 'utf8'));
  } catch {
    throw new Error('That saved version could not be read.');
  }
  if (!envelope || typeof envelope !== 'object' || typeof envelope.savedAt !== 'string' || !Object.hasOwn(envelope, 'data')) {
    throw new Error('That file is not a valid restore point.');
  }
  return {
    targetFile: validTarget,
    originalName: envelope.originalName || path.basename(validTarget),
    savedAt: envelope.savedAt,
    summary: envelope.summary || '',
    data: envelope.data,
  };
}

function buildHealthHeadline({ total, missingCount, externalCount, brokenCutCount }) {
  const parts = [];
  if (missingCount > 0) parts.push(`${missingCount} missing file${missingCount === 1 ? '' : 's'}`);
  if (externalCount > 0) parts.push(`${externalCount} file${externalCount === 1 ? ' lives' : 's live'} outside this project`);
  if (brokenCutCount > 0) parts.push(`${brokenCutCount} damaged timeline${brokenCutCount === 1 ? '' : 's'}`);
  if (parts.length) return parts.join(' · ');
  return total > 0 ? `All ${total} files look good.` : 'No linked files yet.';
}

function plainCutError(error) {
  const msg = String(error?.message || '');
  if (!msg || /Unexpected token|Unexpected end|JSON/i.test(msg)) {
    return 'This timeline file is damaged or incomplete.';
  }
  return msg.slice(0, 180);
}

/**
 * Scans the active workspace (Project, Film, Editor Cuts including broken .cut.json detection, 3D Scenes)
 * and returns `{ ok, missing, external, brokenCuts, workspace, summary }`.
 */
export async function scanActiveWorkspaceMedia(ctx = {}) {
  const c = await resolveWorkspaceContext(ctx);
  const existsSync = ctx.existsSync || fsExistsSync;

  let projectData = null;
  if (c.projectFile) {
    try { projectData = await readProjectFile(c.projectFile); } catch { projectData = null; }
  }

  let filmDetails = null;
  let board = null;
  let music = null;
  if (c.filmRoot) {
    const det = await readJsonSafe(path.join(c.filmRoot, 'flows-film-details.json'), { fallback: null, backup: false, preserveCorrupt: false });
    if (!det.error && !det.missing && isPlainObject(det.data)) filmDetails = det.data;
    const brd = await readJsonSafe(path.join(c.filmRoot, 'flows-board.json'), { fallback: null, backup: false, preserveCorrupt: false });
    if (!brd.error && !brd.missing && isPlainObject(brd.data)) board = brd.data;
    const mus = await readJsonSafe(path.join(c.filmRoot, 'flows-music.json'), { fallback: null, backup: false, preserveCorrupt: false });
    if (!mus.error && !mus.missing && isPlainObject(mus.data)) music = mus.data;
  }

  const ok = [];
  const missing = [];
  const external = [];
  const seenKeys = new Set();
  const mergeScan = (res) => {
    for (const [bucket, list] of [[ok, res.ok], [missing, res.missing], [external, res.external]]) {
      for (const entry of list || []) {
        const key = `${fold(entry.sourceFile)}|${entry.refId}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        bucket.push(entry);
      }
    }
  };

  // Base scan: project + film details + board + music
  mergeScan(scanWorkspaceMedia({
    projectFile: c.projectFile,
    projectData,
    filmRoot: c.filmRoot,
    filmDetails,
    board,
    music,
    existsSync,
  }));

  // Scan every *.cut.json in active cut directories — surfacing broken/corrupt cuts instead of hiding them
  const brokenCuts = [];
  const seenCuts = new Set();
  for (const dir of c.cutDirs) {
    const cutFiles = await listFilesMatching(dir, (n) => n.toLowerCase().endsWith(CUT_SUFFIX));
    for (const cutFile of cutFiles) {
      const k = fold(cutFile);
      if (seenCuts.has(k)) continue;
      seenCuts.add(k);
      let parsed;
      try {
        parsed = JSON.parse(await readFile(cutFile, 'utf8'));
        readCut(parsed);
      } catch (err) {
        let snaps = [];
        try { snaps = await listRestorePoints(cutFile); } catch { snaps = []; }
        brokenCuts.push({
          file: cutFile,
          name: path.basename(cutFile, CUT_SUFFIX),
          reason: plainCutError(err),
          hasRestorePoints: snaps.length > 0,
        });
        continue;
      }
      mergeScan(scanWorkspaceMedia({
        projectFile: c.projectFile,
        filmRoot: c.filmRoot,
        cut: parsed,
        cutFile,
        existsSync,
      }));
    }
  }

  // Scan every active *.scene file
  const seenScenes = new Set();
  const sceneFiles = [];
  for (const dir of c.sceneDirs) {
    for (const f of await listFilesMatching(dir, (n) => n.toLowerCase().endsWith('.scene'))) sceneFiles.push(f);
  }
  if (c.sceneFile && existsSync(c.sceneFile)) sceneFiles.push(c.sceneFile);
  for (const sceneFile of sceneFiles) {
    const k = fold(sceneFile);
    if (seenScenes.has(k)) continue;
    seenScenes.add(k);
    const res = await readJsonSafe(sceneFile, { fallback: null, backup: false, preserveCorrupt: false });
    if (res.error || res.missing || !isPlainObject(res.data)) continue;
    mergeScan(scanWorkspaceMedia({
      projectFile: c.projectFile,
      filmRoot: c.filmRoot,
      scene: res.data,
      sceneFile,
      existsSync,
    }));
  }

  const destRoot = c.filmRoot || c.projectRoot;
  const total = ok.length + missing.length + external.length;
  const missingCount = missing.length;
  const externalCount = external.length;
  const brokenCutCount = brokenCuts.length;
  return {
    ok,
    missing,
    external,
    brokenCuts,
    workspace: {
      projectFile: c.projectFile,
      projectRoot: c.projectRoot,
      filmRoot: c.filmRoot,
      sceneFile: c.sceneFile,
      destMediaDir: destRoot ? path.join(destRoot, 'media') : '',
    },
    summary: {
      total,
      okCount: ok.length,
      missingCount,
      externalCount,
      brokenCutCount,
      hasIssues: missingCount > 0 || externalCount > 0 || brokenCutCount > 0,
      headline: buildHealthHeadline({ total, missingCount, externalCount, brokenCutCount }),
    },
  };
}

/**
 * Finds automatic sibling matches for a newly located file, including other missing references pointing to the
 * exact same original file across different workspace JSONs (e.g. film details + an Editor cut) and sibling
 * files in the same or moved folder hierarchy.
 */
export function findWorkspaceSiblingMatches(missingItems, anchorItem, locatedNewPath, opts = {}) {
  if (!Array.isArray(missingItems) || !anchorItem || typeof locatedNewPath !== 'string' || !locatedNewPath.trim()) {
    return [];
  }
  if (isUncPath(locatedNewPath)) throw new Error(UNC_ERROR);

  const anchorOld = String(anchorItem.resolvedPath || anchorItem.storedPath || '');
  const anchorStored = String(anchorItem.storedPath || '');
  const anchorKey = `${fold(anchorItem.sourceFile)}|${anchorItem.refId}`;
  const labelByKey = new Map(missingItems.map((m) => [`${fold(m.sourceFile)}|${m.refId}`, m.label || path.basename(m.storedPath || '')]));

  const matches = [];
  const seen = new Set([anchorKey]);

  // 1. Other references pointing to the exact same missing file (e.g. referenced by both Film and a Cut)
  const resolvedLocated = path.resolve(locatedNewPath);
  for (const item of missingItems) {
    const key = `${fold(item.sourceFile)}|${item.refId}`;
    if (seen.has(key)) continue;
    const itemOld = String(item.resolvedPath || item.storedPath || '');
    const sameFile = (anchorOld && sameLocalPath(itemOld, anchorOld))
      || (anchorStored && item.storedPath && sameLocalPath(item.storedPath, anchorStored));
    if (sameFile) {
      seen.add(key);
      matches.push({
        refId: item.refId,
        label: item.label || path.basename(itemOld),
        oldPath: itemOld,
        newPath: resolvedLocated,
        storedPath: item.storedPath,
        sourceFile: item.sourceFile,
        matchType: 'same-reference',
      });
    }
  }

  // 2. Sibling files in the located folder / matching moved subfolder hierarchy
  const siblings = findSiblingMatches(missingItems, anchorOld || anchorStored, resolvedLocated, opts);
  for (const s of siblings) {
    const key = `${fold(s.sourceFile)}|${s.refId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push({
      ...s,
      label: labelByKey.get(key) || path.basename(s.newPath),
    });
  }

  return matches;
}

function baseRootForSource(sourceFile, c) {
  const abs = path.resolve(sourceFile);
  if (c.filmRoot) {
    const rel = path.relative(fold(c.filmRoot), fold(abs));
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return c.filmRoot;
  }
  if (c.projectRoot) {
    const rel = path.relative(fold(c.projectRoot), fold(abs));
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return c.projectRoot;
  }
  return path.dirname(abs);
}

/**
 * Rewrites matching path strings in a JSON object cleanly according to a map of `{ oldCandidates -> newStoredPath }`.
 * Handles both string values and object keys where Studio keys maps by file path (`frameChecks[id].files`, `cut.media`).
 */
function rewritePathsInJson(node, resolveReplacement, keyHint = '') {
  if (typeof node === 'string') {
    return resolveReplacement(node);
  }
  if (Array.isArray(node)) {
    let changed = false;
    const next = node.map((item) => {
      const updated = rewritePathsInJson(item, resolveReplacement, keyHint);
      if (updated !== item) changed = true;
      return updated;
    });
    return changed ? next : node;
  }
  if (isPlainObject(node)) {
    let changed = false;
    const next = {};
    const remapKeys = keyHint === 'files' || keyHint === 'media';
    for (const [k, v] of Object.entries(node)) {
      const nextKey = remapKeys ? resolveReplacement(k) : k;
      const nextVal = rewritePathsInJson(v, resolveReplacement, k);
      if (nextKey !== k || nextVal !== v) changed = true;
      next[nextKey] = nextVal;
    }
    return changed ? next : node;
  }
  return node;
}

async function applyReplacementsToFile(sourceFile, entries, c, summary) {
  const baseRoot = baseRootForSource(sourceFile, c);
  const lookup = new Map();
  for (const { oldPath, storedPath, newAbsPath } of entries) {
    const replacement = toStoredPath(baseRoot, newAbsPath);
    if (storedPath) {
      lookup.set(fold(storedPath), replacement);
      lookup.set(fold(storedPath.replaceAll('\\', '/')), replacement);
      lookup.set(fold(storedPath.replaceAll('/', '\\')), replacement);
    }
    if (oldPath) {
      lookup.set(fold(oldPath), replacement);
      lookup.set(fold(path.normalize(oldPath)), replacement);
      lookup.set(fold(oldPath.replaceAll('\\', '/')), replacement);
    }
  }

  const resolveReplacement = (value) => {
    if (typeof value !== 'string' || !value) return value;
    const direct = lookup.get(fold(value)) || lookup.get(fold(value.replaceAll('\\', '/')));
    if (direct !== undefined) return direct;
    if (!isUncPath(value)) {
      const expanded = fromStoredPath(baseRoot, value, { existsSync: () => true });
      if (expanded) {
        const hit = lookup.get(fold(expanded)) || lookup.get(fold(path.normalize(expanded)));
        if (hit !== undefined) return hit;
      }
    }
    return value;
  };

  return withFileQueue(sourceFile, async () => {
    const res = await readJsonSafe(sourceFile, { fallback: null, backup: true });
    if (res.missing || res.error || !res.data) return 0;
    const updated = rewritePathsInJson(res.data, resolveReplacement);
    if (updated === res.data) return 0;
    try { await saveRestorePoint(sourceFile, { maxSnapshots: 10, summary }); } catch { /* non-blocking */ }
    await atomicWrite(sourceFile, JSON.stringify(updated, null, 2), { backup: true });
    return entries.length;
  });
}

/**
 * Applies validated relinks atomically: validates every (sourceFile, oldPath/storedPath) against an authoritative
 * workspace scan, checks `realpath` non-UNC (blocking parent-junction UNC escapes), snapshots each affected JSON
 * first via `saveRestorePoint`, rewrites references using portable relative paths (`toStoredPath`), and returns a
 * fresh workspace scan.
 */
export async function relinkWorkspaceMedia(relinks, ctx = {}) {
  if (!Array.isArray(relinks) || !relinks.length) {
    throw new Error('Choose at least one file to relink.');
  }
  const c = await resolveWorkspaceContext(ctx);
  const currentScan = await scanActiveWorkspaceMedia(ctx);
  const scanEntries = [...(currentScan.missing || []), ...(currentScan.external || [])];
  const bySource = new Map();

  const findAuthoritativeRef = (validSource, entry) => {
    const reqRefId = typeof entry.refId === 'string' ? entry.refId.trim() : '';
    const reqStored = typeof entry.storedPath === 'string' ? entry.storedPath.trim() : '';
    const reqOld = typeof entry.oldPath === 'string' ? entry.oldPath.trim() : '';
    const candidates = scanEntries.filter((s) => s?.sourceFile && sameLocalPath(s.sourceFile, validSource));
    if (!candidates.length) return null;
    if (reqRefId) {
      const byId = candidates.find((s) => s.refId === reqRefId);
      if (byId) return byId;
    }
    return candidates.find((s) => (
      (reqStored && s.storedPath && (fold(s.storedPath) === fold(reqStored) || fold(s.storedPath.replaceAll('\\', '/')) === fold(reqStored.replaceAll('\\', '/'))))
      || (reqOld && s.resolvedPath && sameLocalPath(s.resolvedPath, reqOld))
      || (reqOld && s.storedPath && fold(s.storedPath) === fold(reqOld))
    )) || null;
  };

  for (const entry of relinks) {
    if (!entry || typeof entry !== 'object') continue;
    const validSource = await assertWorkspaceTarget(entry.sourceFile, c);
    const matched = findAuthoritativeRef(validSource, entry);
    if (!matched) {
      throw new Error('That file reference is no longer listed in this workspace, so nothing was changed.');
    }
    const newPath = String(entry.newPath || '').trim();
    if (!newPath || isUncPath(newPath) || !path.isAbsolute(newPath)) {
      throw new Error(isUncPath(newPath) ? UNC_ERROR : 'Choose a valid local file on this computer.');
    }
    const resolvedNew = path.resolve(newPath);
    let info;
    try { info = await lstat(resolvedNew); } catch { info = null; }
    if (!info || info.isSymbolicLink() || !info.isFile()) {
      throw new Error(`Could not find ${path.basename(resolvedNew)} on this computer.`);
    }
    let realNew;
    try { realNew = await realpath(resolvedNew); } catch { realNew = resolvedNew; }
    if (isUncPath(realNew)) {
      throw new Error(UNC_ERROR);
    }
    const list = bySource.get(validSource) || [];
    list.push({
      oldPath: String(matched.resolvedPath || ''),
      storedPath: String(matched.storedPath || ''),
      newAbsPath: realNew,
    });
    bySource.set(validSource, list);
  }

  let relinkedCount = 0;
  const updatedFiles = [];
  for (const [sourceFile, list] of bySource.entries()) {
    const count = await applyReplacementsToFile(sourceFile, list, c, 'Saved before relinking missing files');
    if (count > 0) {
      relinkedCount += count;
      updatedFiles.push(sourceFile);
    }
  }

  const scan = await scanActiveWorkspaceMedia(ctx);
  return { relinkedCount, updatedFiles, scan };
}

/**
 * Copies external files found by an authoritative workspace scan into `<film or project>/media/` with SHA-256
 * deduplication (leaving originals untouched), snapshots every affected JSON first, rewrites references to
 * portable relative paths, and returns a fresh scan. Never accepts raw caller-supplied file paths.
 */
export async function collectWorkspaceExternalMedia(ctx = {}, { refIds } = {}) {
  const c = await resolveWorkspaceContext(ctx);
  const destRoot = c.filmRoot || c.projectRoot;
  if (!destRoot) {
    throw new Error('Open a project or film first before copying external files into it.');
  }
  const destMediaDir = path.join(destRoot, 'media');
  const currentScan = await scanActiveWorkspaceMedia(ctx);
  const allowedIds = Array.isArray(refIds) && refIds.length ? new Set(refIds.map(String)) : null;
  const externalItems = (currentScan?.external || []).filter((item) => !allowedIds || allowedIds.has(String(item.refId)));

  if (!externalItems.length) {
    return { copied: [], reused: [], skipped: [], bytesCopied: 0, updatedFiles: [], destMediaDir, scan: currentScan };
  }

  // Verify no external source escapes to UNC through a parent directory junction before copying
  const safeExternalItems = [];
  for (const item of externalItems) {
    const src = item?.resolvedPath ? path.resolve(item.resolvedPath) : '';
    if (!src || isUncPath(src)) continue;
    let realSrc;
    try { realSrc = await realpath(src); } catch { continue; }
    if (isUncPath(realSrc)) continue;
    safeExternalItems.push(item);
  }

  if (!safeExternalItems.length) {
    return { copied: [], reused: [], skipped: [], bytesCopied: 0, updatedFiles: [], destMediaDir, scan: currentScan };
  }

  const collected = await collectExternalMedia(safeExternalItems, destMediaDir, { root: destRoot });

  // Build map from source absolute path -> destination absolute path so each JSON file gets its own relative path
  const destBySource = new Map();
  for (const row of [...collected.copied, ...collected.reused]) {
    if (row?.from && row?.to) destBySource.set(fold(path.resolve(row.from)), path.resolve(row.to));
  }

  const bySource = new Map();
  for (const item of safeExternalItems) {
    if (!item || typeof item !== 'object' || !item.sourceFile) continue;
    const origAbs = item.resolvedPath ? path.resolve(item.resolvedPath) : '';
    const destAbs = destBySource.get(fold(origAbs));
    if (!destAbs) continue;
    let validSource;
    try { validSource = await assertWorkspaceTarget(item.sourceFile, c); } catch { continue; }
    const list = bySource.get(validSource) || [];
    list.push({
      oldPath: origAbs,
      storedPath: String(item.storedPath || ''),
      newAbsPath: destAbs,
    });
    bySource.set(validSource, list);
  }

  const updatedFiles = [];
  for (const [sourceFile, list] of bySource.entries()) {
    const count = await applyReplacementsToFile(sourceFile, list, c, 'Saved before collecting external files');
    if (count > 0) updatedFiles.push(sourceFile);
  }

  const scan = await scanActiveWorkspaceMedia(ctx);
  return {
    copied: collected.copied,
    reused: collected.reused,
    skipped: collected.skipped,
    bytesCopied: collected.bytesCopied,
    updatedFiles,
    destMediaDir,
    scan,
  };
}
