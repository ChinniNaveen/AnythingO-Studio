// A project on disk: one folder, one main <name>.anythingo, and its parts in subfolders.
//
//   <project>\<name>.anythingo     the main file: lists every part and opens them all
//   <project>\flows\*.flow          one per workflow tab
//   <project>\films\<film>\         the film (<film>.films, story, stills, clips)
//   <project>\scenes\*.scene        3D layouts
//   <project>\edits\*.edit          Studio edits
//   <project>\outputs\<workflow>\   what each run made (project-outputs.mjs)
//
// The window works with the whole project in one piece (projectDocument in src/project-file.mjs); this module splits it
// into those files on save and puts it back together on open. Older .anythingo files that held everything inside
// (0.6.56 to 0.6.58) still open, and are split into the folders on their next save.
import { readFile, rm, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { atomicWrite, isInsideReal, safeFilename, withFileQueue } from './safe-fs.mjs';
import { saveRestorePoint } from './restore-points.mjs';

export const PART_FOLDERS = { workflows: 'flows', scenes: 'scenes', edits: 'edits' };
const EXT = { workflows: '.flow', scenes: '.scene', edits: '.edit' };
const KIND = { scenes: 'scene', edits: 'edit' };

const safe = (name, fallback) => safeFilename(name, fallback, 80);
const there = async (p) => { try { await stat(p); return true; } catch { return false; } };
const inside = (root, file) => { const rel = relative(resolve(root), resolve(file)); return !!rel && !rel.startsWith('..') && !isAbsolute(rel); };
const slash = (rel) => rel.split(/[\\/]+/).join('\\'); // links in the main file always use \, as on Windows
const local = (rel) => rel.split(/[\\/]+/).join('/') ; // and are read on any system
const same = (a, b) => normalize(a).toLowerCase() === normalize(b).toLowerCase();

async function writeSafely(file, text) {
  await atomicWrite(file, text);
}

// The file a part is kept in: the one it already has, renamed when the part's name changed (if that name is free and Studio made the file);
// a workflow brought in from the project's own flows folder keeps that file; otherwise a new, unused name.
// Renamed old files are queued in oldToRemove and deleted only AFTER .anythingo commits, so a mid-save crash never strands parts.
async function placeFor(root, key, part, taken, oldToRemove) {
  const folder = PART_FOLDERS[key];
  const wanted = `${safe(part.name, key === 'workflows' ? 'Workflow' : 'Untitled')}${EXT[key]}`;
  const own = (rel) => { if (!rel || isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) return ''; const full = join(root, local(rel)); return inside(join(root, folder), full) && full.toLowerCase().endsWith(EXT[key]) ? full : ''; };
  const free = async (full) => !taken.some((t) => same(t, full)) && !await there(full);
  let current = own(part.file) || (key === 'workflows' ? own(part.source) : '');
  if (current && taken.some((t) => same(t, current))) current = ''; // two tabs from one file: the second gets its own
  // A file that was already in the folder before Studio managed it (its source) keeps its name: other things may point to it.
  const adopted = current && part.source && same(current, join(root, local(part.source)));
  if (current && adopted) return current;
  if (current) {
    const better = join(dirname(current), wanted);
    if (!same(better, current) && await free(better)) {
      if (await there(current)) oldToRemove.push(current);
      current = better;
    }
    return current;
  }
  const stem = wanted.slice(0, -EXT[key].length);
  let full = join(root, folder, wanted);
  for (let n = 2; !await free(full); n += 1) full = join(root, folder, `${stem} ${n}${EXT[key]}`);
  return full;
}

const partText = (key, part) => JSON.stringify(key === 'workflows'
  ? { app: 'AnythingO Studio', version: 1, name: part.name, ...(part.purpose ? { purpose: part.purpose } : {}), nodes: part.nodes || [], edges: part.edges || [], ...(part.filmProject ? { filmProject: part.filmProject } : {}), ...(part.source ? { source: part.source } : {}) }
  : { app: 'AnythingO Studio', kind: KIND[key], name: part.name, ...(part.kind ? { type: part.kind } : {}), ...(part.source ? { source: part.source } : {}), data: part.data }, null, 2);

/** Saves a whole project (the window's projectDocument) as the main file plus one file per part. Returns each part's file, relative. */
export async function writeProject(file, doc) {
  return withFileQueue(file, async () => {
    const root = dirname(file);
    const index = { app: 'AnythingO Studio', kind: 'project', version: 2, name: doc.name, ...(doc.purpose ? { purpose: doc.purpose } : {}), ...(doc.created ? { created: doc.created } : {}),
      saved: doc.saved || new Date().toISOString(), film: doc.film || '', active: doc.active || 0 };
    const files = {};
    const allTaken = [];
    const oldToRemove = [];
    for (const key of Object.keys(PART_FOLDERS)) {
      const taken = [];
      index[key] = [];
      for (const part of doc[key] || []) {
        const full = await placeFor(root, key, part, taken, oldToRemove);
        taken.push(full);
        allTaken.push(full);
        await writeSafely(full, partText(key, part));
        index[key].push({ name: part.name, file: slash(relative(root, full)) });
      }
      // Parts that could not be found when the project was opened stay listed, so a save never forgets them.
      for (const gone of (doc.missing || []).filter((m) => m.key === key)) index[key].push({ name: gone.name, file: gone.file });
      files[key] = index[key].map((entry) => entry.file);
    }
    try { await saveRestorePoint(file, { maxSnapshots: 10 }); } catch { /* snapshot failure never blocks saving */ }
    await writeSafely(file, JSON.stringify(index, null, 2));
    for (const oldFile of oldToRemove) {
      if (!allTaken.some((t) => same(t, oldFile))) await rm(oldFile, { force: true }).catch(() => {});
    }
    return { file, ...files };
  });
}

/** Opens a main file and reads every part it lists. Returns the whole project in one piece (the old layout, which the window reads)
 *  with `missing` listing parts whose files are gone. An older all-in-one file is returned as it is. */
export async function readProjectFile(file) {
  const raw = JSON.parse(await readFile(file, 'utf8'));
  if (!raw || raw.kind !== 'project' || !Array.isArray(raw.workflows)) throw new Error('This is not an AnythingO Studio project file.');
  if (!(raw.version >= 2)) return { ...raw, missing: [] };
  const root = dirname(file);
  const whole = { ...raw, missing: [] };
  for (const key of Object.keys(PART_FOLDERS)) {
    whole[key] = [];
    for (const entry of Array.isArray(raw[key]) ? raw[key] : []) {
      const rel = typeof entry?.file === 'string' ? entry.file : '';
      const full = rel && !isAbsolute(rel) && !/^[A-Za-z]:/.test(rel) ? join(root, local(rel)) : '';
      if (!full || !(await isInsideReal(root, full))) { whole.missing.push({ key, name: entry?.name || '', file: rel, why: 'not inside the project folder' }); continue; }
      let part;
      try { part = JSON.parse(await readFile(full, 'utf8')); }
      catch (error) { whole.missing.push({ key, name: entry.name || basename(rel), file: rel, why: error.code === 'ENOENT' ? 'the file is gone' : error.message }); continue; }
      whole[key].push(key === 'workflows'
        ? { name: part.name || entry.name, purpose: part.purpose || '', nodes: part.nodes || [], edges: part.edges || [], filmProject: part.filmProject || '', source: part.source || '', file: rel }
        : { name: part.name || entry.name, source: part.source || '', kind: part.type || '', data: part.data || {}, file: rel });
    }
  }
  return whole;
}
