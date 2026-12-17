// One models folder for Studio and ComfyUI (#228). The person picks it once; Studio writes a small file of ComfyUI's
// own "extra model paths" kind into the settings folder and starts ComfyUI with --extra-model-paths-config pointing at
// it. ComfyUI's own files (main.py's extra_model_paths.yaml, its models folder) are never changed, and models already
// in ComfyUI's folders keep working: ComfyUI still looks there, it only saves new downloads to the chosen folder first.
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, rmdir, stat, writeFile, statfs } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { isAbsolute, join, parse, resolve, posix, win32 } from 'node:path';
import { ADDON_FOLDERS } from '../src/model-addons.mjs';
import { trashOrDelete } from './restore-points.mjs';

/** The name of the folder Studio suggests on a drive. */
export const FOLDER_NAME = 'AnythingO Models';
/** A drive needs this much free space before Studio suggests it (one video model with its helpers is 20 to 30 GB). */
export const SUGGEST_MIN_BYTES = 30e9;
// ComfyUI reads the old names as the new ones (folder_paths.map_legacy), so the file only uses the new names.
const LEGACY = { unet: 'diffusion_models', clip: 'text_encoders' };
/** One subfolder per kind of model, named as ComfyUI names its own. */
export const MODEL_KINDS = [...new Set(ADDON_FOLDERS.map((kind) => LEGACY[kind] || kind))];
/** The heading of Studio's part in the file; ComfyUI only logs it. */
export const CONFIG_NAME = 'anythingo_studio';

// Paths are compared the way the computer they belong to compares them: Windows ignores case and takes either slash.
const paths = (platform) => (platform === 'win32' ? win32 : posix);
const fold = (p, platform) => (platform === 'linux' ? paths(platform).resolve(p) : paths(platform).resolve(p).toLowerCase());
const samePath = (a, b, platform = process.platform) => fold(a, platform) === fold(b, platform);
/** True when child is the folder parent or anywhere inside it. */
const within = (child, parent, platform = process.platform) => { const rel = paths(platform).relative(fold(parent, platform), fold(child, platform)); return !rel || (!rel.startsWith('..') && !paths(platform).isAbsolute(rel)); };

/** A path as a YAML string ComfyUI reads back exactly: single quotes keep backslashes as they are. */
export function yamlText(value) {
  const text = String(value);
  if (/[\r\n\u0000]/.test(text)) throw new Error('A folder name cannot have a line break in it.');
  return `'${text.replace(/'/g, "''")}'`;
}

/** The file ComfyUI reads: the chosen folder first for every kind (is_default), one subfolder each. */
export function comfyConfig(folder) {
  return [
    '# Written by AnythingO Studio: where new models are saved. Change it in AnythingO Studio, not here.',
    '# ComfyUI still finds the models in its own folders.',
    `${CONFIG_NAME}:`,
    `    base_path: ${yamlText(folder)}`,
    '    is_default: true',
    ...MODEL_KINDS.map((kind) => `    ${kind}: ${kind}`),
    '',
  ].join('\n');
}

/**
 * Drives on Windows, from PowerShell lines "D|NVMe|SSD" (letter, bus, media). Unknown parts stay ''. A drive on USB is
 * slow to load a model from, so it is marked and never suggested.
 */
export function parseDiskLines(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const [letter, bus = '', media = ''] = line.trim().split('|');
    if (/^[A-Z]$/i.test(letter || '')) out[letter.toUpperCase()] = { bus: bus.trim(), media: media.trim() };
  }
  return out;
}

/**
 * The places a models folder can go, best first, with the one to suggest marked. drives: [{ root, freeBytes, bus, media }].
 * On Windows each drive gets "<letter>:\AnythingO Models"; elsewhere there is one place, in the home folder.
 */
export function placesFor(drives, { platform = process.platform, home = '' } = {}) {
  const places = (drives || []).filter((d) => d && d.root && Number.isFinite(d.freeBytes)).map((d) => {
    const slow = /usb/i.test(d.bus || '');
    const disk = /hdd/i.test(d.media || '') ? 'hdd' : /ssd|nvme/i.test(`${d.media || ''} ${d.bus || ''}`) ? 'ssd' : '';
    return { root: d.root, folder: platform === 'win32' ? win32.join(d.root, FOLDER_NAME) : posix.join(home || d.root, FOLDER_NAME), freeBytes: d.freeBytes, slow, disk, suggested: false };
  });
  const rank = (p) => (p.slow ? 2 : 0) + (p.freeBytes < SUGGEST_MIN_BYTES ? 4 : 0) + (p.disk === 'hdd' ? 1 : 0);
  places.sort((a, b) => rank(a) - rank(b) || b.freeBytes - a.freeBytes);
  // On Windows a drive whose kind could not be read (PowerShell failed, a network drive) is never suggested: it may be
  // a USB disk. The person can still choose it.
  const known = (p) => platform !== 'win32' || !!(drives.find((d) => d.root === p.root)?.bus);
  const best = places.find((p) => !p.slow && p.freeBytes >= SUGGEST_MIN_BYTES && known(p));
  if (best && best === places.filter((p) => known(p))[0]) best.suggested = true;
  return places;
}

function normalizeOldCopies(value, activeFolder, platform = process.platform) {
  const raw = [];
  if (Array.isArray(value?.oldCopies)) raw.push(...value.oldCopies);
  if (value?.oldCopy && typeof value.oldCopy === 'object') raw.push(value.oldCopy);
  const out = [];
  for (const item of raw) {
    if (!item || typeof item.from !== 'string' || !isAbsolute(item.from)) continue;
    if (activeFolder && samePath(item.from, activeFolder, platform)) continue;
    if (out.some((existing) => samePath(existing.from, item.from, platform))) continue;
    out.push({ from: item.from, bytes: Number(item.bytes) || 0 });
  }
  return out;
}

/** The saved choice: { folder, chosen, oldCopy?, oldCopies? } or null when there is none or the file is broken. */
export async function loadChoice(file) {
  try {
    const value = JSON.parse(await readFile(file, 'utf8'));
    if (!value || typeof value.folder !== 'string' || !isAbsolute(value.folder)) return null;
    const oldCopies = normalizeOldCopies(value, value.folder);
    return {
      folder: value.folder,
      chosen: String(value.chosen || ''),
      ...(oldCopies.length ? { oldCopy: oldCopies[0], oldCopies } : {}),
    };
  } catch { return null; }
}

/** Writes a file through a temporary copy, so a power cut leaves the old file or the new one, never half of one. */
async function writeWhole(file, text) {
  await mkdir(parse(file).dir, { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, text);
  await rename(temp, file);
}

/**
 * Checks that models can be saved in the folder: an absolute path, not a drive's root, not inside the settings folder,
 * that can be made and written to, with free space read. Throws a plain-words reason.
 */
export async function checkFolder(folder, { settings = '', platform = process.platform } = {}) {
  const text = String(folder || '').trim();
  if (!text || !isAbsolute(text)) throw new Error('Choose a whole folder path, such as D:\\AnythingO Models.');
  const full = resolve(text);
  if (samePath(full, parse(full).root, platform)) throw new Error(`Choose a folder on ${parse(full).root}, not the whole drive. AnythingO Studio suggests ${join(parse(full).root, FOLDER_NAME)}.`);
  if (settings && (within(full, settings, platform) || within(settings, full, platform)))
    throw new Error("Choose a folder outside AnythingO Studio's settings folder, and not one that holds it, such as your home folder.");
  // ComfyUI reads its base path through expandvars, so % and $ would turn into something else there.
  if (/[%$]/.test(full)) throw new Error('Choose a folder whose name has no % or $ in it. ComfyUI would read those letters as something else.');
  if (await looksLikeComfy(full)) throw new Error('That folder is ComfyUI itself. Choose a separate folder for models, such as D:\\AnythingO Models.');
  yamlText(full);
  try { await mkdir(full, { recursive: true }); } catch (error) { throw new Error(`AnythingO Studio could not make that folder (${error.code || error.message}). Choose another one.`); }
  const probe = join(full, `.anythingo-write-test-${process.pid}`);
  try { await writeFile(probe, 'ok'); await rm(probe, { force: true }); } catch (error) { throw new Error(`AnythingO Studio cannot save files in that folder (${error.code || error.message}). Choose another one.`); }
  let freeBytes = null;
  try { const s = await statfs(full); freeBytes = Number(s.bavail) * Number(s.bsize); } catch { /* unknown stays unknown */ }
  return { folder: full, freeBytes };
}

/** True when the folder holds a ComfyUI install (portable or git): moving or deleting in it could break ComfyUI. */
async function looksLikeComfy(folder) {
  const has = async (...parts) => { try { await stat(join(folder, ...parts)); return true; } catch { return false; } };
  return (await has('main.py') && await has('comfy')) || await has('python_embeded') || (await has('ComfyUI', 'main.py'));
}

/** The folder's real place on disk (through links, junctions and subst drives); the path itself when it isn't there. */
async function real(folder) { try { return await realpath(folder); } catch { return resolve(folder); } }

/**
 * True when two folders overlap on disk: the same folder or one inside the other, even reached by two different paths
 * (a link, a junction, a subst or mapped drive). Real paths first, then a test file written in one and looked for in
 * the other, which also catches what real paths can't see.
 */
export async function foldersOverlap(a, b, platform = process.platform) {
  const [x, y] = [await real(a), await real(b)];
  if (within(x, y, platform) || within(y, x, platform)) return true;
  for (const [one, two] of [[a, b], [b, a]]) {
    const name = `.anythingo-same-test-${process.pid}-${Math.random().toString(36).slice(2)}`;
    try { await writeFile(join(one, name), 'x'); } catch { continue; }
    try {
      try { await stat(join(two, name)); return true; } catch { /* not the same folder */ }
      // one inside two: the file shows up under one of two's model subfolders, or two's own parents
      for (const kind of MODEL_KINDS) { try { await stat(join(two, kind, name)); return true; } catch { /* no */ } }
    } finally { await rm(join(one, name), { force: true }).catch(() => {}); }
  }
  return false;
}

/**
 * Saves the choice and writes ComfyUI's file, with a subfolder for each kind. The choice is written last, so a failure
 * part way leaves the old choice in use.
 */
export async function chooseFolder(folder, { choiceFile, configFile, settings = '', platform = process.platform, now = () => new Date(), oldCopy = null, oldCopies = null, force = false }) {
  const checked = await checkFolder(folder, { settings, platform });
  // A folder in use that holds models is moved, never just left: ComfyUI would stop seeing those models.
  const before = await loadChoice(choiceFile);
  if (!force && before && !samePath(before.folder, checked.folder, platform) && (await folderSize(before.folder)).files > 0)
    throw new Error(`${before.folder} holds models, so they need to be moved with the new folder. Press Move instead.`);
  for (const kind of MODEL_KINDS) await mkdir(join(checked.folder, kind), { recursive: true });
  await writeWhole(configFile, comfyConfig(checked.folder));
  const mergedOld = normalizeOldCopies(
    { oldCopies: Array.isArray(oldCopies) ? oldCopies : undefined, oldCopy },
    checked.folder,
    platform,
  );
  await writeWhole(
    choiceFile,
    `${JSON.stringify({
      folder: checked.folder,
      chosen: now().toISOString(),
      ...(mergedOld.length ? { oldCopy: mergedOld[0], oldCopies: mergedOld } : {}),
    }, null, 2)}\n`,
  );
  return { folder: checked.folder, freeBytes: checked.freeBytes };
}

/** Makes ComfyUI's file again from the saved choice (it is not kept if deleted). Returns false with no choice. */
export async function ensureConfig({ choiceFile, configFile }) {
  const choice = await loadChoice(choiceFile);
  if (!choice) return false;
  let now = '';
  try { now = await readFile(configFile, 'utf8'); } catch { /* not there: write it */ }
  const want = comfyConfig(choice.folder);
  if (now !== want) await writeWhole(configFile, want);
  return true;
}

/**
 * Whether the running ComfyUI saves new models into the folder: 'using' (first for video models), 'listed' (it looks
 * there but saves somewhere else first), 'not' (it does not know the folder: started outside Studio, or before the
 * choice), 'unknown' (ComfyUI is not running).
 */
export function comfyUses(folders, folder, platform = process.platform) {
  if (!folders || typeof folders !== 'object') return 'unknown';
  if (!folder) return 'not';
  const want = paths(platform).join(folder, 'diffusion_models');
  const list = Array.isArray(folders.diffusion_models) ? folders.diffusion_models.filter((d) => typeof d === 'string') : [];
  if (list[0] && samePath(list[0], want, platform)) return 'using';
  return list.some((d) => samePath(d, want, platform)) ? 'listed' : 'not';
}

/** ComfyUI's start arguments with Studio's file added once. Arguments that already name it are left as they are. */
export function withConfigArg(args, configFile) {
  const text = String(args || '');
  if (text.includes('--extra-model-paths-config') && text.includes(configFile)) return text;
  return `${text} --extra-model-paths-config "${configFile}"`.trim();
}

// ---- Moving the models folder to another drive (#228) ---------------------------------------------------------------

/** Every file in the folder's model subfolders, as { rel, bytes }, deepest folders too. Studio's own test files are left out; links are listed in links. */
export async function listFiles(folder, { links = null } = {}) {
  const out = [];
  const walk = async (dir, rel) => {
    let items;
    try { items = await readdir(dir, { withFileTypes: true }); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const item of items) {
      const here = join(dir, item.name), name = rel ? join(rel, item.name) : item.name;
      if (item.isSymbolicLink()) links?.push(name); // a link to somewhere else is never followed, copied or deleted
      else if (item.isDirectory()) await walk(here, name);
      else if (item.isFile() && !item.name.startsWith('.anythingo-')) out.push({ rel: name, bytes: (await lstat(here)).size });
    }
  };
  // Only the model subfolders: anything else the person keeps in the folder is never moved or deleted.
  for (const kind of MODEL_KINDS) {
    let info = null;
    try { info = await lstat(join(folder, kind)); } catch { continue; }
    if (info.isSymbolicLink()) links?.push(kind); else if (info.isDirectory()) await walk(join(folder, kind), kind);
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

/** How much is in the folder: { files, bytes }. */
export async function folderSize(folder) {
  const files = await listFiles(folder);
  return { files: files.length, bytes: files.reduce((sum, f) => sum + f.bytes, 0) };
}

async function copyOne(from, to, { signal, onBytes }) {
  await mkdir(parse(to).dir, { recursive: true });
  const part = `${to}.moving`;
  const source = createReadStream(from, { highWaterMark: 4 * 1024 * 1024 });
  source.on('data', (chunk) => onBytes(chunk.length));
  try { await pipeline(source, createWriteStream(part), { signal }); } catch (error) { await rm(part, { force: true }).catch(() => {}); throw error; }
  await rename(part, to);
}

/** Install records (#224) list the files Studio downloaded; their paths move with the folder, so Remove still finds them. */
async function moveRecords(records, from, to, platform) {
  let names = [];
  try { names = (await readdir(records)).filter((n) => n.endsWith('.json')); } catch { return 0; }
  let changed = 0;
  for (const name of names) {
    const file = join(records, name);
    let data;
    try { data = JSON.parse(await readFile(file, 'utf8')); } catch { continue; }
    if (!Array.isArray(data?.files)) continue;
    let touched = false;
    data.files = data.files.map((f) => {
      if (!f || typeof f.path !== 'string' || !within(f.path, from, platform)) return f;
      touched = true;
      return { ...f, path: join(to, paths(platform).relative(paths(platform).resolve(from), paths(platform).resolve(f.path))) };
    });
    if (touched) { await writeWhole(file, JSON.stringify(data, null, 2)); changed += 1; }
  }
  return changed;
}

/**
 * Moves the models folder: copies every file to the new folder (a file already there with the same size is kept),
 * checks every size, moves the install records, then switches Studio and ComfyUI to the new folder. Nothing is deleted:
 * the old copy stays until the person says to delete it (deleteOldCopy). Any failure or Stop before the switch leaves
 * the old folder in use and every old file where it was.
 */
export async function moveModels(to, { choiceFile, configFile, records = '', settings = '', platform = process.platform, signal, onProgress = () => {}, freeOf = null, now = () => new Date() }) {
  const choice = await loadChoice(choiceFile);
  if (!choice) throw new Error('No models folder is chosen yet, so there is nothing to move.');
  const from = choice.folder;
  const target = await checkFolder(to, { settings, platform });
  if (samePath(target.folder, from, platform)) throw new Error('That is the folder already in use.');
  if (within(target.folder, from, platform) || within(from, target.folder, platform) || await foldersOverlap(target.folder, from, platform))
    throw new Error('That folder is the one in use, or inside it, or holds it (perhaps through a shortcut or another drive letter). Choose a separate folder.');
  const links = [];
  const files = await listFiles(from, { links });
  if (links.length) throw new Error(`${join(from, links[0])} is a shortcut to another place. Move what it points to by hand first, then press Move again.`);
  const total = files.reduce((sum, f) => sum + f.bytes, 0);
  const have = new Map((await listFiles(target.folder)).map((f) => [fold(f.rel, platform), f.bytes]));
  const needed = files.filter((f) => have.get(fold(f.rel, platform)) !== f.bytes).reduce((sum, f) => sum + f.bytes, 0);
  const free = freeOf ? await freeOf(target.folder) : target.freeBytes;
  if (Number.isFinite(free) && free !== null && needed + 1e9 > free) throw new Error(`The models need ${(needed / 1e9).toFixed(1)} GB and that drive has ${(free / 1e9).toFixed(1)} GB free. Choose a drive with more room.`);
  let done = 0;
  onProgress({ step: 'copy', files: files.length, file: 0, doneBytes: 0, totalBytes: total });
  for (const [i, f] of files.entries()) {
    if (signal?.aborted) throw new Error('Stopped. The models are still in the old folder, and it is still in use.');
    const dest = join(target.folder, f.rel);
    if (have.get(fold(f.rel, platform)) !== f.bytes) {
      await copyOne(join(from, f.rel), dest, { signal, onBytes: (n) => { done += n; onProgress({ step: 'copy', files: files.length, file: i + 1, doneBytes: done, totalBytes: total }); } })
        .catch((error) => { throw signal?.aborted ? new Error('Stopped. The models are still in the old folder, and it is still in use.') : new Error(`Copying ${f.rel} failed (${error.code || error.message}). The models are still in the old folder, and it is still in use.`); });
    } else done += f.bytes;
    onProgress({ step: 'copy', files: files.length, file: i + 1, doneBytes: done, totalBytes: total });
  }
  onProgress({ step: 'check', files: files.length, file: files.length, doneBytes: total, totalBytes: total });
  for (const f of files) {
    let size = -1;
    try { size = (await stat(join(target.folder, f.rel))).size; } catch { /* missing */ }
    if (size !== f.bytes) throw new Error(`${f.rel} did not copy whole. The models are still in the old folder, and it is still in use.`);
  }
  const moved = records ? await moveRecords(records, from, target.folder, platform) : 0;
  // Keep a history list of old copies (newest first) so sequential moves before cleanup never orphan earlier copies.
  const priorOld = Array.isArray(choice.oldCopies) ? choice.oldCopies : (choice.oldCopy ? [choice.oldCopy] : []);
  const nextOldCopies = normalizeOldCopies({ oldCopies: [{ from, bytes: total }, ...priorOld] }, target.folder, platform);
  await chooseFolder(target.folder, { choiceFile, configFile, settings, platform, now, force: true, oldCopies: nextOldCopies });
  return { from, to: target.folder, files: files.length, bytes: total, records: moved };
}

/**
 * Deletes an old copy after a move, only with the person's yes, and only a folder recorded in `oldCopies` (kept with
 * the choice): only files also in the folder in use with the same size, then the model subfolders left empty. Anything
 * else stays. A file ComfyUI still has open is left and counted in busy. Returns { files, bytes, kept, busy }.
 */
export async function deleteOldCopy({ choiceFile, configFile, settings = '', platform = process.platform, now = () => new Date(), from: requestedFrom = '', trashFn, allowPermanentFallback }) {
  const choice = await loadChoice(choiceFile);
  if (!choice) throw new Error('No models folder is chosen, so nothing is deleted.');
  const copies = Array.isArray(choice.oldCopies) ? choice.oldCopies : (choice.oldCopy ? [choice.oldCopy] : []);
  if (!copies.length) throw new Error('There is no old copy to delete.');
  const targetCopy = requestedFrom
    ? copies.find((c) => samePath(c.from, requestedFrom, platform))
    : copies[0];
  if (!targetCopy) throw new Error('That folder is not an old models copy recorded by AnythingO Studio.');
  const from = targetCopy.from;
  if (within(choice.folder, from, platform) || within(from, choice.folder, platform) || await foldersOverlap(choice.folder, from, platform))
    throw new Error('The old copy is the folder in use (perhaps through a shortcut or another drive letter), so nothing is deleted.');
  const inUse = new Map((await listFiles(choice.folder)).map((f) => [fold(f.rel, platform), f.bytes]));
  const useTrash = typeof trashFn === 'function' || allowPermanentFallback === false;
  let files = 0, bytes = 0, kept = 0, busy = 0;
  for (const f of await listFiles(from)) {
    if (inUse.get(fold(f.rel, platform)) !== f.bytes) { kept += 1; continue; }
    const full = join(from, f.rel);
    if (useTrash) {
      const res = await trashOrDelete(full, { trashFn, allowPermanentFallback: allowPermanentFallback === true });
      if (res.trashed || res.permanent) { files += 1; bytes += f.bytes; continue; }
      if (/not be found/i.test(res.error || '')) continue;
      if (/EBUSY|in use|being used/i.test(res.error || '')) { busy += 1; continue; }
      throw new Error(res.error || `Could not move ${full} to the Recycle Bin. The old copy was kept safe.`);
    }
    try { await rm(full); files += 1; bytes += f.bytes; } catch (error) {
      if (error.code === 'ENOENT') continue;
      if (error.code === 'EBUSY') { busy += 1; continue; } // open in ComfyUI: a restart lets it go
      throw new Error(`AnythingO Studio could not delete ${full} (${error.code || error.message}). ${files ? `${files} files were deleted before it. ` : ''}Delete the rest of the old copy by hand.`);
    }
  }
  const prune = async (dir) => {
    let items = [];
    try { items = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const item of items) if (item.isDirectory()) await prune(join(dir, item.name));
    try { if (!(await readdir(dir)).length) await rmdir(dir); } catch { /* not empty or in use: left */ }
  };
  for (const kind of MODEL_KINDS) { try { if ((await lstat(join(from, kind))).isDirectory()) await prune(join(from, kind)); } catch { /* not there */ } }
  // Done: remove this entry from oldCopies (promoting the next remaining old copy, if any). With files still open it stays.
  if (!busy) {
    const remaining = copies.filter((c) => !samePath(c.from, from, platform));
    await writeWhole(
      choiceFile,
      `${JSON.stringify({
        folder: choice.folder,
        chosen: choice.chosen,
        ...(remaining.length ? { oldCopy: remaining[0], oldCopies: remaining } : {}),
      }, null, 2)}\n`,
    );
  }
  return { files, bytes, kept, busy };
}
