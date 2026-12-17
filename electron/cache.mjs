// The cache (#228): files Studio makes again by itself, so emptying them loses nothing the person set. Nothing moves:
// these are the files of the "Cache" group in electron/studio-folders.cjs plus downloaded Studio installers. A job's
// short-lived files are only emptied once they are a day old, so a job that is running keeps its own.
import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const DAY = 24 * 60 * 60 * 1000;

/**
 * What Empty cache clears. paths: studioPaths() from studio-folders.cjs. rule 'all' clears it whole; 'old' only files
 * not changed for a day. what: the words the page shows.
 */
export const cacheParts = (paths) => [
  { key: 'upgrades', path: paths.in('upgrades'), rule: 'all', what: 'Downloaded Studio installers' },
  { key: 'filmTools', path: paths.in('filmTools'), rule: 'old', what: 'Short-lived files from finished jobs' },
  { key: 'mediaLengths', path: paths.in('mediaLengths'), rule: 'all', what: 'Remembered clip lengths' },
  { key: 'logs', path: paths.in('logs'), rule: 'old', what: 'Old test logs' },
];

/** Every file of one part as { path, bytes, changed }; a link is never followed. */
async function filesOf(target) {
  let info;
  try { info = await lstat(target); } catch { return []; }
  if (info.isSymbolicLink()) return [];
  if (info.isFile()) return [{ path: target, bytes: info.size, changed: info.mtimeMs }];
  if (!info.isDirectory()) return [];
  const out = [];
  for (const item of await readdir(target).catch(() => [])) out.push(...await filesOf(join(target, item)));
  return out;
}

const due = (part, file, now) => part.rule === 'all' || now - file.changed > DAY;

/** How much Empty cache would free now: { bytes, files, parts: [{ key, what, bytes }] }. skip: keys left out (busy). */
export async function cacheSize(parts, { now = Date.now(), skip = [] } = {}) {
  const out = { bytes: 0, files: 0, parts: [] };
  for (const part of parts) {
    if (skip.includes(part.key)) continue;
    const files = (await filesOf(part.path)).filter((f) => due(part, f, now));
    const bytes = files.reduce((sum, f) => sum + f.bytes, 0);
    out.bytes += bytes; out.files += files.length;
    if (files.length) out.parts.push({ key: part.key, what: part.what, bytes });
  }
  return out;
}

/** Empties the cache. A file in use is left (counted in left). Returns { bytes, files, left }. */
export async function emptyCache(parts, { now = Date.now(), skip = [] } = {}) {
  let bytes = 0, files = 0, left = 0;
  for (const part of parts) {
    if (skip.includes(part.key)) continue;
    for (const file of (await filesOf(part.path)).filter((f) => due(part, f, now))) {
      try { await rm(file.path); bytes += file.bytes; files += 1; } catch (error) { if (error.code !== 'ENOENT') left += 1; }
    }
  }
  return { bytes, files, left };
}
