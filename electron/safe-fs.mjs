// Unified, zero-dependency, Windows-hardened filesystem foundation for AnythingO Studio (0.6.246).
// Exports: atomicWrite, safeRename, withFileQueue, backupPathOf, readJsonSafe, safeFilename, isUncPath,
// resolveReal, isInsideReal, requireDiskSpace, escapeFfmpegFilterPath, escapeFfmpegConcatPath,
// SAFE_OPEN_EXTENSIONS, classifyOpenTarget.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, realpath, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';

const TRANSIENT_RENAME_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);
const RESERVED_WIN_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const writeQueues = new Map();
const heldQueues = new AsyncLocalStorage();

const queueKey = (file) => {
  const abs = path.resolve(String(file));
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
};

/**
 * True when a path is a Windows UNC / network share or device path (\\host\share, //host/share, mixed \/ or /\,
 * \\?\UNC\..., or \\.\...), while allowing local extended-length drive paths (\\?\C:\...).
 */
export function isUncPath(p) {
  if (typeof p !== 'string') return false;
  const s = p.trimStart();
  if (/^[\\/]{2}\?[\\/]UNC[\\/]/i.test(s)) return true;
  if (/^[\\/]{2}\?[\\/][A-Za-z]:[\\/]/.test(s)) return false;
  return /^[\\/]{2}/.test(s);
}

/** Standard sibling backup path: foo.json -> foo.prev.json, a.cut.json -> a.cut.prev.json, a.scene -> a.prev.scene. */
export function backupPathOf(file) {
  const target = String(file);
  const ext = path.extname(target);
  return ext ? `${target.slice(0, -ext.length)}.prev${ext}` : `${target}.prev`;
}

/**
 * Serializes async work touching the same file path so concurrent saves never race or interleave.
 * Re-entrant within the same async context (via AsyncLocalStorage), so nested atomicWrite calls never deadlock.
 */
export function withFileQueue(file, task) {
  const key = queueKey(file);
  const held = heldQueues.getStore();
  if (held?.has(key)) return Promise.resolve().then(task);
  const prev = writeQueues.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(() => {
    const scope = new Set(held || []);
    scope.add(key);
    return heldQueues.run(scope, task);
  });
  writeQueues.set(key, next);
  return next.finally(() => {
    if (writeQueues.get(key) === next) writeQueues.delete(key);
  });
}

/**
 * Renames `from` to `to` with Windows transient-lock retries (EBUSY/EPERM/EACCES, 40–400 ms backoff, 5 attempts)
 * and a cross-drive EXDEV fallback (atomic copy to sibling temp in destination directory + rename + unlink source).
 */
export async function safeRename(from, to, { retries = 5, baseDelayMs = 40, ops } = {}) {
  const fsOps = { rename, copyFile, rm, mkdir, ...ops };
  const attempts = Math.max(1, Number(retries) || 5);
  const retryRename = async (src, dst) => {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        await fsOps.rename(src, dst);
        return;
      } catch (error) {
        if (!TRANSIENT_RENAME_CODES.has(error?.code) || attempt === attempts - 1) throw error;
        await sleep(Math.min(400, baseDelayMs * 2 ** attempt));
      }
    }
  };
  try {
    await retryRename(from, to);
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error;
    await fsOps.mkdir(path.dirname(to), { recursive: true });
    const tmp = `${to}.${randomUUID()}.exdev.tmp`;
    try {
      await fsOps.copyFile(from, tmp);
      await retryRename(tmp, to);
    } catch (copyError) {
      await fsOps.rm(tmp, { force: true }).catch(() => {});
      throw copyError;
    }
    await fsOps.rm(from, { force: true }).catch(() => {});
  }
}

/**
 * Atomically writes `data` to `file` through a per-path serial queue, a UUID sibling temp file (same folder so no
 * cross-drive EXDEV), optional `.prev` backup copied safely BEFORE overwriting, and Windows lock-retry rename.
 */
export async function atomicWrite(file, data, { backup = false, queue = true, encoding = 'utf8', mode, retries = 5, baseDelayMs = 40 } = {}) {
  const target = path.resolve(String(file));
  const run = async () => {
    const tmp = `${target}.${randomUUID()}.tmp`;
    let bakTmp = '';
    const writeOpts = typeof data === 'string'
      ? { encoding, ...(mode !== undefined ? { mode } : {}) }
      : (mode !== undefined ? { mode } : undefined);
    const writeTemp = async () => {
      try {
        await writeFile(tmp, data, writeOpts);
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(tmp, data, writeOpts);
      }
    };
    try {
      let bak = '';
      let copiedBak = false;
      if (backup) {
        bak = typeof backup === 'string' ? path.resolve(backup) : backupPathOf(target);
        const candidateBakTmp = `${bak}.${randomUUID()}.tmp`;
        const [, bakResult] = await Promise.all([
          writeTemp(),
          copyFile(target, candidateBakTmp).then(() => { bakTmp = candidateBakTmp; return true; }).catch((bakError) => {
            if (bakError?.code === 'ENOENT') return false;
            throw bakError;
          }),
        ]);
        copiedBak = bakResult;
      } else {
        await writeTemp();
      }
      if (copiedBak) {
        await safeRename(bakTmp, bak, { retries, baseDelayMs });
        bakTmp = '';
      }
      await safeRename(tmp, target, { retries, baseDelayMs });
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => {});
      if (bakTmp) await rm(bakTmp, { force: true }).catch(() => {});
      throw error;
    }
  };
  return queue ? withFileQueue(target, run) : run();
}

/**
 * Reads JSON safely, distinguishing ENOENT from corrupt JSON.
 * If primary JSON is corrupt: preserves it as `<file>.corrupt-<ts>`, tries `.prev` backup automatically (healing primary
 * on success), and returns `{ data, recoveredFromBackup, corruptPath, error, missing }` so callers never silently wipe
 * user data on the next write.
 */
export async function readJsonSafe(file, { fallback = null, backup = true, validate = null, preserveCorrupt = true } = {}) {
  const makeFallback = () => (typeof fallback === 'function' ? fallback() : fallback);
  const target = path.resolve(String(file));
  let raw;
  try {
    raw = await readFile(target, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { data: makeFallback(), recoveredFromBackup: false, corruptPath: '', error: null, missing: true };
    }
    return { data: makeFallback(), recoveredFromBackup: false, corruptPath: '', error, missing: false };
  }

  const parseAndCheck = (text) => {
    const parsed = JSON.parse(text);
    if (validate && !validate(parsed)) throw new Error('JSON structure did not pass validation.');
    return parsed;
  };

  try {
    return { data: parseAndCheck(raw), recoveredFromBackup: false, corruptPath: '', error: null, missing: false };
  } catch (parseError) {
    let corruptPath = '';
    if (preserveCorrupt) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      let candidate = `${target}.corrupt-${stamp}`;
      if (await stat(candidate).catch(() => null)) candidate = `${target}.corrupt-${stamp}-${randomUUID().slice(0, 6)}`;
      try {
        await copyFile(target, candidate);
        corruptPath = candidate;
      } catch {
        corruptPath = '';
      }
    }

    if (backup) {
      const bak = typeof backup === 'string' ? path.resolve(backup) : backupPathOf(target);
      try {
        const bakRaw = await readFile(bak, 'utf8');
        const bakParsed = parseAndCheck(bakRaw);
        await atomicWrite(target, bakRaw, { backup: false }).catch(() => {});
        return { data: bakParsed, recoveredFromBackup: true, corruptPath, error: null, missing: false };
      } catch {
        // Backup is missing or also corrupt; fall through and surface the primary error.
      }
    }

    return { data: makeFallback(), recoveredFromBackup: false, corruptPath, error: parseError, missing: false };
  }
}

/**
 * Produces a Windows-safe filename stem or name: strips illegal characters and control codes, trims leading/trailing
 * dots and spaces, blocks Windows reserved device names (CON, PRN, AUX, NUL, COM0-9, LPT0-9), and caps length well
 * below MAX_PATH.
 */
export function safeFilename(name, fallback = 'untitled', maxLen = 80) {
  const cap = Math.max(1, Math.min(120, Number(maxLen) || 80));
  let clean = String(name ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .trim();

  if (clean.length > cap) {
    const ext = path.extname(clean);
    if (ext && ext.length <= 12 && ext.length < cap) {
      const stem = clean.slice(0, cap - ext.length).replace(/[. ]+$/g, '');
      clean = stem ? `${stem}${ext}` : clean.slice(0, cap);
    } else {
      clean = clean.slice(0, cap);
    }
    clean = clean.replace(/^[. ]+|[. ]+$/g, '').trim();
  }

  if (!clean) clean = String(fallback ?? '');
  if (!clean) return '';

  if (RESERVED_WIN_NAME.test(clean)) {
    clean = clean.replace(/^([^.]+)/, '$1_');
    if (clean.length > cap) clean = clean.slice(0, cap).replace(/[. ]+$/g, '');
  }
  return clean;
}

/** Resolves `realpath(p)`; when `p` does not exist yet, resolves its nearest existing ancestor and re-joins the tail. */
export async function resolveReal(p) {
  const abs = path.resolve(String(p));
  try {
    return await realpath(abs);
  } catch {
    const tail = [];
    let cur = abs;
    while (true) {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      tail.unshift(path.basename(cur));
      cur = parent;
      try {
        const realParent = await realpath(cur);
        return path.join(realParent, ...tail);
      } catch {
        // Keep walking up.
      }
    }
  }
}

/**
 * True when `target` resolves inside `root` after following symlinks/junctions, normalizing Windows case, rejecting
 * UNC paths (both before and after realpath), and rejecting cross-drive paths (`!rel.startsWith('..') && !isAbsolute`).
 */
export async function isInsideReal(root, target, { allowEqual = false, platform = process.platform } = {}) {
  if (typeof root !== 'string' || typeof target !== 'string' || !root || !target) return false;
  if (root.includes('\0') || target.includes('\0')) return false;
  if (isUncPath(root) || isUncPath(target)) return false;

  const [realRoot, realTarget] = await Promise.all([resolveReal(root), resolveReal(target)]);
  if (isUncPath(realRoot) || isUncPath(realTarget)) return false;

  const norm = (s) => (platform === 'win32' ? s.toLowerCase() : s);
  const rel = path.relative(norm(realRoot), norm(realTarget));
  if (rel === '') return !!allowEqual;
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || rel.startsWith('../')) return false;
  if (path.isAbsolute(rel)) return false;
  if (platform === 'win32' && /^[a-z]:/i.test(rel)) return false;
  return true;
}

function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.max(1, Math.round(n / 1024 ** 2))} MB`;
  if (n >= 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${Math.round(n)} bytes`;
}

export const HARD_BLOCK_DISK_BYTES = 5 * 1024 ** 3;
export const LOW_DISK_WARN_BYTES = 12 * 1024 ** 3;

function formatDriveLabel(dir) {
  const resolved = path.resolve(String(dir || '.'));
  const root = path.win32.parse(resolved).root || path.parse(resolved).root || resolved;
  return /^[A-Za-z]:[\\/]?$/.test(root) ? root.slice(0, 2).toUpperCase() : root;
}

/**
 * Checks free disk space on the volume holding `dir` (walking up to the nearest existing parent if `dir` does not exist
 * yet). Fails fast with a plain user-friendly ENOSPC error when available space is below `minBytes`.
 */
export async function requireDiskSpace(dir, minBytes, { label = 'this operation', statfsFn = statfs } = {}) {
  const needed = Math.max(0, Number(minBytes) || 0);
  let target = path.resolve(String(dir || '.'));
  while (true) {
    const info = await stat(target).catch(() => null);
    if (info) break;
    const parent = path.dirname(target);
    if (parent === target) break;
    target = parent;
  }
  let stats;
  try {
    stats = await statfsFn(target);
  } catch {
    return { ok: true, freeBytes: null, requiredBytes: needed, checked: false };
  }
  const freeBytes = Number(stats?.bavail) * Number(stats?.bsize);
  if (!Number.isFinite(freeBytes)) return { ok: true, freeBytes: null, requiredBytes: needed, checked: false };
  if (needed > 0 && freeBytes < needed) {
    throw Object.assign(
      new Error(`Not enough free disk space in ${dir} for ${label}. Need about ${formatBytes(needed)}, but only ${formatBytes(freeBytes)} is free. Free up space on that drive or target another drive (such as F: or E:) and try again.`),
      { code: 'ENOSPC', freeBytes, requiredBytes: needed },
    );
  }
  return { ok: true, freeBytes, requiredBytes: needed, checked: true };
}

/**
 * Inspects free disk space on `targetDir` (and optional `systemDir`) and returns exact GB metrics plus
 * `low_disk_warning` when either drive is below `warnBytes` (default 12 GB).
 */
export async function checkDiskSpaceStatus(targetDir, { warnBytes = LOW_DISK_WARN_BYTES, systemDir = '', statfsFn = statfs } = {}) {
  const target = targetDir ? path.resolve(String(targetDir)) : '';
  const system = systemDir ? path.resolve(String(systemDir)) : '';
  const targetInfo = target ? await requireDiskSpace(target, 0, { statfsFn }) : { freeBytes: null, checked: false };
  const targetDrive = target ? formatDriveLabel(target) : '';
  const systemDrive = system ? formatDriveLabel(system) : '';
  const sameDrive = !!targetDrive && !!systemDrive && targetDrive.toLowerCase() === systemDrive.toLowerCase();
  const systemInfo = !system
    ? { freeBytes: null, checked: false }
    : sameDrive
      ? targetInfo
      : await requireDiskSpace(system, 0, { statfsFn });

  const toGb = (bytes) => (Number.isFinite(bytes) ? Number((bytes / 1024 ** 3).toFixed(2)) : null);
  const targetFreeGb = toGb(targetInfo.freeBytes);
  const systemFreeGb = toGb(systemInfo.freeBytes);
  const lowParts = [];
  if (Number.isFinite(targetInfo.freeBytes) && targetInfo.freeBytes < warnBytes) {
    lowParts.push(`target drive ${targetDrive} has ${targetFreeGb.toFixed(2)} GB free`);
  }
  if (!sameDrive && Number.isFinite(systemInfo.freeBytes) && systemInfo.freeBytes < warnBytes) {
    lowParts.push(`system drive ${systemDrive} has ${systemFreeGb.toFixed(2)} GB free`);
  }
  const low_disk_warning = lowParts.length
    ? `Low disk space: ${lowParts.join(' and ')} (< ${(warnBytes / 1024 ** 3).toFixed(0)} GB recommended). Heavy video renders hard-block below 5 GB; consider storing films on F: (e.g. "F:\\\\AnythingO-Films") or E: (e.g. "E:\\\\AnythingO-Shorts").`
    : '';
  return {
    targetDrive,
    targetFreeBytes: targetInfo.freeBytes,
    targetFreeGb,
    systemDrive,
    systemFreeBytes: systemInfo.freeBytes,
    systemFreeGb,
    low_disk_warning,
  };
}

/**
 * Escapes a file path for FFmpeg filtergraph options (e.g. drawtext fontfile/textfile, metadata file=...):
 * forward slashes, escaped drive colon, single-quoted, with apostrophes escaped across both FFmpeg filter parse levels.
 */
export const escapeFfmpegFilterPath = (p) => `'${String(p).replaceAll('\\', '/').replaceAll(':', '\\:').replaceAll("'", "'\\\\\\''")}'`;

/**
 * Escapes a file path for FFmpeg concat demuxer list files (`file '...'`): forward slashes, single-quoted, with
 * apostrophes escaped as '\''.
 */
export const escapeFfmpegConcatPath = (p) => `'${String(p).replaceAll('\\', '/').replaceAll("'", "'\\''")}'`;

/** Non-executable media, document, timeline, 3D and Studio file extensions safe to open with shell.openPath. */
export const SAFE_OPEN_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.svg', '.ico', '.avif',
  '.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v',
  '.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg', '.opus',
  '.txt', '.md', '.json', '.csv', '.srt', '.vtt', '.pdf', '.log', '.fountain',
  '.fcpxml', '.xml', '.otio', '.edl', '.mid', '.midi',
  '.glb', '.gltf', '.blend', '.flow', '.scene', '.anythingo', '.films',
]);

/**
 * Classifies a local path before passing to Electron's shell:
 * - Rejects non-absolute paths, null bytes, UNC paths (pre- and post-realpath), and missing paths.
 * - Returns `{ action: 'open', path: real }` for directories and allowlisted non-executable files.
 * - Returns `{ action: 'reveal', path: real }` for unknown or executable file types (use shell.showItemInFolder).
 */
export async function classifyOpenTarget(target) {
  if (typeof target !== 'string' || !target || target.includes('\0')) {
    return { action: 'reject', reason: 'That file could not be opened.' };
  }
  if (isUncPath(target)) {
    return { action: 'reject', reason: 'Network paths cannot be opened here.' };
  }
  if (!path.isAbsolute(target)) {
    return { action: 'reject', reason: 'Choose a full file path.' };
  }
  let real;
  try {
    real = await realpath(target);
  } catch {
    return { action: 'reject', reason: 'That file is not there any more.' };
  }
  if (isUncPath(real)) {
    return { action: 'reject', reason: 'Network paths cannot be opened here.' };
  }
  let info;
  try {
    info = await stat(real);
  } catch {
    return { action: 'reject', reason: 'That file is not there any more.' };
  }
  if (info.isDirectory()) return { action: 'open', path: real, kind: 'directory' };
  const ext = path.extname(real).toLowerCase();
  if (SAFE_OPEN_EXTENSIONS.has(ext)) return { action: 'open', path: real, kind: 'file' };
  return { action: 'reveal', path: real, kind: 'file' };
}
