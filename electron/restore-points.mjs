// Rotating JSON restore points (.history/) and safe Recycle Bin deletion for AnythingO Studio.
// Keeps up to maxSnapshots lightweight JSON snapshots per file, deduplicating consecutive identical saves,
// automatically snapshotting the current state before any restore so restoring is 100% reversible, and
// routing file deletions through Electron's shell.trashItem (injected as trashFn) with opt-in permanent fallback.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isInsidePath, isUncPath } from './path-rel.mjs';

const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);
const UNC_ERROR = 'Network folders (\\\\server\\share) are not supported. Choose a file on this computer.';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function atomicWriteText(file, text) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, text, 'utf8');
    let lastError = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await rename(temp, file);
        return;
      } catch (error) {
        lastError = error;
        if (!RETRY_CODES.has(error?.code) || attempt === 4) throw error;
        await sleep(40 * (attempt + 1));
      }
    }
    throw lastError;
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

/** Human-readable plain-word byte size (e.g. "420 B", "4.2 KB", "12.5 MB", "1.4 GB"). */
export function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1).replace(/\.0$/, '')} MB`;
  return `${(n / 1024 ** 3).toFixed(2).replace(/\.00$/, '')} GB`;
}

/** Human-readable plain-word timestamp for a snapshot. */
export function formatSnapshotTime(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || '');
  const pad = (v) => String(v).padStart(2, '0');
  const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `Today ${hhmm}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const isYesterday = d.getFullYear() === yesterday.getFullYear() && d.getMonth() === yesterday.getMonth() && d.getDate() === yesterday.getDate();
  if (isYesterday) return `Yesterday ${hhmm}`;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} ${hhmm}`;
}

function autoSummary(data, originalName = '') {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'Saved version';
  if (data.kind === 'project' && Array.isArray(data.workflows)) {
    const parts = [`${data.workflows.length} workflow${data.workflows.length === 1 ? '' : 's'}`];
    if (Array.isArray(data.scenes) && data.scenes.length) parts.push(`${data.scenes.length} 3D scene${data.scenes.length === 1 ? '' : 's'}`);
    if (Array.isArray(data.edits) && data.edits.length) parts.push(`${data.edits.length} edit${data.edits.length === 1 ? '' : 's'}`);
    return parts.join(', ');
  }
  if (Array.isArray(data.lanes)) {
    const clips = data.lanes.reduce((sum, lane) => sum + (Array.isArray(lane?.items) ? lane.items.length : 0), 0);
    return `${clips} timeline item${clips === 1 ? '' : 's'}`;
  }
  if (Array.isArray(data.shots) && Array.isArray(data.characters)) {
    return `${data.shots.length} shot${data.shots.length === 1 ? '' : 's'}, ${data.characters.length} character${data.characters.length === 1 ? '' : 's'}`;
  }
  if (Array.isArray(data.shots)) {
    const sceneCount = Array.isArray(data.scenes) ? data.scenes.length : 0;
    return sceneCount
      ? `${data.shots.length} shot${data.shots.length === 1 ? '' : 's'}, ${sceneCount} scene${sceneCount === 1 ? '' : 's'}`
      : `${data.shots.length} shot${data.shots.length === 1 ? '' : 's'}`;
  }
  if (data.shots && typeof data.shots === 'object' && !Array.isArray(data.shots)) {
    const shotCount = Object.keys(data.shots).length;
    return shotCount ? `${shotCount} shot update${shotCount === 1 ? '' : 's'}` : 'Saved board notes';
  }
  if (Array.isArray(data.cues)) {
    return `${data.cues.length} music cue${data.cues.length === 1 ? '' : 's'}`;
  }
  if (originalName) return `Saved copy of ${originalName}`;
  return 'Saved version';
}

function compactTimestamp(date) {
  const pad = (v, n = 2) => String(v).padStart(n, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}${pad(date.getUTCMilliseconds(), 3)}Z`;
}

function resolveHistoryDir(targetFile, historyDir) {
  if (typeof targetFile !== 'string' || !targetFile.trim()) throw new Error('Choose a file to save a version of.');
  if (isUncPath(targetFile)) throw new Error(UNC_ERROR);
  if (historyDir !== undefined && historyDir !== null && historyDir !== '') {
    if (typeof historyDir !== 'string' || isUncPath(historyDir)) throw new Error(UNC_ERROR);
    return path.resolve(historyDir);
  }
  return path.join(path.dirname(path.resolve(targetFile)), '.history');
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function readSnapshotsRaw(targetFile, historyDir) {
  const dir = resolveHistoryDir(targetFile, historyDir);
  const originalName = path.basename(targetFile);
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }

  const pattern = new RegExp(`^${escapeRegExp(originalName)}\\.\\d{8}T\\d{9}Z-[0-9a-f]{6,}\\.json$`, 'i');
  const results = [];

  for (const entry of entries) {
    if (!pattern.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    let info;
    try { info = await lstat(full); } catch { continue; }
    if (info.isSymbolicLink() || !info.isFile()) continue;

    let parsed;
    try { parsed = JSON.parse(await readFile(full, 'utf8')); } catch { continue; }
    if (!parsed || typeof parsed !== 'object' || typeof parsed.savedAt !== 'string' || !Object.hasOwn(parsed, 'data')) continue;

    const sha256 = typeof parsed.sha256 === 'string' && parsed.sha256
      ? parsed.sha256
      : createHash('sha256').update(JSON.stringify(parsed.data)).digest('hex');
    const bytes = Number.isFinite(Number(parsed.bytes)) ? Number(parsed.bytes) : info.size;
    results.push({
      file: full,
      name: entry.name,
      savedAt: parsed.savedAt,
      originalName: typeof parsed.originalName === 'string' && parsed.originalName ? parsed.originalName : originalName,
      summary: typeof parsed.summary === 'string' && parsed.summary.trim() ? parsed.summary.trim() : autoSummary(parsed.data, originalName),
      bytes,
      sha256,
    });
  }

  results.sort((a, b) => {
    const timeDiff = Date.parse(b.savedAt) - Date.parse(a.savedAt);
    if (Number.isFinite(timeDiff) && timeDiff !== 0) return timeDiff;
    return b.name.localeCompare(a.name);
  });

  return results;
}

/**
 * Saves a rotating timestamped JSON restore point of `targetFile` into `<dir>/.history/<basename>.<ts>-<shortid>.json`.
 * Deduplicates identical consecutive content and prunes snapshots beyond `maxSnapshots` for this file.
 */
export async function saveRestorePoint(targetFile, {
  maxSnapshots = 10,
  summary = '',
  historyDir,
  now = () => new Date(),
} = {}) {
  const dir = resolveHistoryDir(targetFile, historyDir);
  const resolvedTarget = path.resolve(targetFile);
  const originalName = path.basename(resolvedTarget);
  const limit = Math.max(1, Math.min(200, Math.floor(Number(maxSnapshots) || 10)));

  let rawText;
  let bytes;
  try {
    const info = await lstat(resolvedTarget);
    if (info.isSymbolicLink() || !info.isFile()) {
      return { saved: false, skipped: true, deduplicated: false, reason: 'Only regular files can be backed up.' };
    }
    rawText = await readFile(resolvedTarget, 'utf8');
    bytes = Buffer.byteLength(rawText, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { saved: false, skipped: true, deduplicated: false, reason: 'Nothing to back up yet.' };
    }
    throw error;
  }

  let data;
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error(`Could not save a restore point because ${originalName} is not valid JSON.`);
  }

  const sha256 = createHash('sha256').update(JSON.stringify(data)).digest('hex');
  const existing = await readSnapshotsRaw(resolvedTarget, dir);
  if (existing.length > 0 && existing[0].sha256 === sha256) {
    const latest = existing[0];
    return {
      saved: false,
      skipped: false,
      deduplicated: true,
      file: latest.file,
      meta: {
        savedAt: latest.savedAt,
        originalName: latest.originalName,
        summary: latest.summary,
        bytes: latest.bytes,
        sha256: latest.sha256,
      },
      pruned: 0,
    };
  }

  const stamp = now();
  const savedAt = stamp.toISOString();
  const shortId = randomBytes(3).toString('hex');
  const fileName = `${originalName}.${compactTimestamp(stamp)}-${shortId}.json`;
  const snapshotPath = path.join(dir, fileName);
  const cleanSummary = String(summary || '').replace(/\s+/g, ' ').trim().slice(0, 200) || autoSummary(data, originalName);

  const envelope = {
    savedAt,
    originalName,
    summary: cleanSummary,
    bytes,
    sha256,
    data,
  };

  await atomicWriteText(snapshotPath, JSON.stringify(envelope, null, 2));

  // Prune oldest snapshots beyond maxSnapshots for this target file only
  const updated = await readSnapshotsRaw(resolvedTarget, dir);
  let pruned = 0;
  for (const old of updated.slice(limit)) {
    try {
      await rm(old.file, { force: true });
      pruned += 1;
    } catch {
      // Ignore busy/already-removed snapshot during pruning
    }
  }

  return {
    saved: true,
    skipped: false,
    deduplicated: false,
    file: snapshotPath,
    meta: { savedAt, originalName, summary: cleanSummary, bytes, sha256 },
    pruned,
  };
}

/**
 * Lists saved restore points for `targetFile`, newest first, with human-readable timestamps, sizes, and summaries.
 */
export async function listRestorePoints(targetFile, { historyDir, now = () => new Date() } = {}) {
  const dir = resolveHistoryDir(targetFile, historyDir);
  const current = now();
  const raw = await readSnapshotsRaw(targetFile, dir);
  return raw.map((item) => ({
    file: item.file,
    name: item.name,
    savedAt: item.savedAt,
    displayTime: formatSnapshotTime(item.savedAt, current),
    originalName: item.originalName,
    summary: item.summary,
    bytes: item.bytes,
    sizeLabel: formatBytes(item.bytes),
  }));
}

/**
 * Restores `targetFile` from `snapshotFile`.
 * Validates the snapshot JSON and confirms it lives inside `historyDir` first, automatically snapshots
 * the current `targetFile` so restoring is 100% reversible, and writes the restored JSON cleanly.
 */
export async function restoreFromPoint(targetFile, snapshotFile, {
  historyDir,
  writeFn,
  maxSnapshots = 10,
} = {}) {
  const dir = resolveHistoryDir(targetFile, historyDir);
  if (typeof snapshotFile !== 'string' || !snapshotFile.trim()) {
    throw new Error('Choose a saved version to restore.');
  }
  if (isUncPath(snapshotFile)) throw new Error(UNC_ERROR);

  const resolvedTarget = path.resolve(targetFile);
  const resolvedSnap = path.resolve(snapshotFile);

  try {
    const targetInfo = await lstat(resolvedTarget);
    if (targetInfo.isDirectory()) {
      throw new Error('Choose a file, not a folder, to restore into.');
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }

  // Containment check: snapshotFile must be a real file inside historyDir (no path traversal or symlink escape)
  let realHistDir;
  let realSnap;
  try {
    realHistDir = await realpath(dir);
    const snapStat = await lstat(resolvedSnap);
    if (snapStat.isSymbolicLink() || !snapStat.isFile()) {
      throw new Error('The saved version must be a regular file inside the history folder.');
    }
    realSnap = await realpath(resolvedSnap);
  } catch (error) {
    if (error?.message?.includes('history folder')) throw error;
    throw new Error('That saved version could not be found inside the history folder, so your current file was not changed.');
  }
  if (!isInsidePath(realHistDir, realSnap)) {
    throw new Error('That saved version is outside the history folder, so your current file was not changed.');
  }

  // Validate snapshot JSON BEFORE touching targetFile
  let envelope;
  try {
    envelope = JSON.parse(await readFile(realSnap, 'utf8'));
  } catch {
    throw new Error('That saved version could not be read, so your current file was not changed.');
  }
  if (!envelope || typeof envelope !== 'object' || typeof envelope.savedAt !== 'string' || !Object.hasOwn(envelope, 'data')) {
    throw new Error('That file is not a valid restore point, so your current file was not changed.');
  }

  // Automatically snapshot current file first so restoring is 100% reversible (skip gracefully if missing/corrupt)
  let previousSnapshot = null;
  try {
    const backup = await saveRestorePoint(resolvedTarget, {
      historyDir: dir,
      maxSnapshots,
      summary: 'Saved before restoring an earlier version',
    });
    if (backup.file) {
      previousSnapshot = { file: backup.file, deduplicated: !!backup.deduplicated, meta: backup.meta };
    }
  } catch {
    previousSnapshot = null;
  }

  const restoredText = JSON.stringify(envelope.data, null, 2);
  if (typeof writeFn === 'function') {
    await writeFn(resolvedTarget, restoredText, envelope.data);
  } else {
    await atomicWriteText(resolvedTarget, restoredText);
  }

  return {
    restored: true,
    targetFile: resolvedTarget,
    snapshotFile: realSnap,
    data: envelope.data,
    previousSnapshot,
  };
}

/**
 * Deletes a file or folder safely by routing through Electron's shell.trashItem (passed as `trashFn`).
 * Never permanently deletes unless the caller explicitly sets `allowPermanentFallback: true`.
 */
export async function trashOrDelete(filePath, { trashFn, allowPermanentFallback = false } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    return { trashed: false, permanent: false, error: 'Choose a file or folder to remove.' };
  }
  if (isUncPath(filePath)) {
    return { trashed: false, permanent: false, error: UNC_ERROR };
  }
  if (!path.isAbsolute(filePath)) {
    return { trashed: false, permanent: false, error: 'Give the full path of the file to remove.' };
  }

  const resolved = path.resolve(filePath);
  try {
    await lstat(resolved);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { trashed: false, permanent: false, error: 'That file could not be found.' };
    }
    return { trashed: false, permanent: false, error: `Could not check that file: ${error.message}` };
  }

  if (typeof trashFn === 'function') {
    try {
      await trashFn(resolved);
      return { trashed: true, permanent: false, error: '' };
    } catch (trashError) {
      if (!allowPermanentFallback) {
        return {
          trashed: false,
          permanent: false,
          error: `Could not move ${path.basename(resolved)} to the Recycle Bin (${trashError?.message || 'unavailable'}). The file was kept safe.`,
        };
      }
      try {
        await rm(resolved, { recursive: true, force: false });
        return { trashed: false, permanent: true, error: '' };
      } catch (rmError) {
        return {
          trashed: false,
          permanent: false,
          error: `Could not delete ${path.basename(resolved)}: ${rmError?.message || rmError}`,
        };
      }
    }
  }

  if (allowPermanentFallback) {
    try {
      await rm(resolved, { recursive: true, force: false });
      return { trashed: false, permanent: true, error: '' };
    } catch (rmError) {
      return {
        trashed: false,
        permanent: false,
        error: `Could not delete ${path.basename(resolved)}: ${rmError?.message || rmError}`,
      };
    }
  }

  return {
    trashed: false,
    permanent: false,
    error: `Recycle Bin is not available right now, so ${path.basename(resolved)} was kept safe.`,
  };
}
