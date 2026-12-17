// Installs local models from Flows' list: one file at a time, with progress, and a stopped download carries on from
// where it was. Files arrive under a .part name and only take their real name once they're complete and the right size.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, statfs, truncate, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { MODEL_PACKS } from '../src/model-catalog.mjs';
import { downloadHopOk } from '../src/model-addons.mjs';
import { MODEL_KINDS } from './models-folder.mjs';

const sizeOf = async (file) => { try { return (await stat(file)).size; } catch { return -1; } };
const LOOK_IN = {
  unet: ['unet', 'diffusion_models'],
  diffusion_models: ['diffusion_models', 'unet'],
  text_encoders: ['text_encoders', 'clip'],
  clip: ['clip', 'text_encoders'],
};
// Folder names are compared the way the system does: Windows and macOS ignore letter case.
const samePath = (a, b) => { const x = resolve(a); const y = resolve(b); return process.platform === 'linux' ? x === y : x.toLowerCase() === y.toLowerCase(); };

/** Where ComfyUI would find this file, if it's on this PC. */
export async function findModel(entry, folders) {
  for (const key of LOOK_IN[entry.folder] || [entry.folder]) {
    for (const dir of folders[key] || []) { const path = join(dir, entry.file); if (await sizeOf(path) >= 0) return path; }
  }
  return '';
}

/** Where a missing file would be downloaded to: the first ComfyUI folder for its kind. '' when ComfyUI has none. */
const targetOf = (entry, folders) => { const dir = (LOOK_IN[entry.folder] || [entry.folder]).map((key) => folders?.[key]?.[0]).find(Boolean); return dir ? join(dir, entry.file) : ''; };

// The record of what Studio downloaded for a model (#224): <records>/<id>.json = { id, name, files: [{ path, bytes }] }.
// Only files Studio downloaded are in it, never ones that were already on the computer, so Remove can't touch those.
const recordFile = (records, id) => join(records, `${String(id).replace(/[^a-z0-9-]/gi, '_')}.json`);
export async function readRecord(records, id) {
  if (!records) return null;
  try { const data = JSON.parse(await readFile(recordFile(records, id), 'utf8')); return data && Array.isArray(data.files) ? { id, name: String(data.name || id), files: data.files.filter((f) => f && typeof f.path === 'string').map((f) => ({ path: f.path, bytes: Number(f.bytes) || 0 })) } : null; } catch { return null; }
}
async function writeRecord(records, record) {
  await mkdir(records, { recursive: true });
  const file = recordFile(records, record.id);
  if (!record.files.length) { await rm(file, { force: true }); return; }
  await writeFile(`${file}.tmp`, JSON.stringify(record, null, 2));
  await rename(`${file}.tmp`, file);
}
async function noteDownloaded(records, pack, target, bytes) {
  if (!records) return;
  const record = await readRecord(records, pack.id) || { id: pack.id, name: pack.name, files: [] };
  await writeRecord(records, { ...record, name: pack.name, files: [...record.files.filter((f) => f.path !== target), { path: target, bytes }] });
}

const stripYamlComment = (value) => {
  let quote = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (quote) {
      if (ch === quote) {
        if (quote === "'" && value[i + 1] === "'") { i += 1; continue; }
        quote = '';
      }
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(value[i - 1]))) return value.slice(0, i).trim();
  }
  return value.trim();
};

const unquoteYaml = (value) => {
  const s = String(value || '').trim();
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  return s;
};

/**
 * Parses a ComfyUI `extra_model_paths.yaml` string into `{ [kind]: string[] }`.
 * Handles top-level section blocks, comments, quoted `base_path`, single-line paths, and YAML multiline `|` blocks.
 */
export function parseComfyExtraPaths(yamlText, fallbackBase = '') {
  const out = {};
  const addDir = (kind, dir) => {
    if (!kind || typeof dir !== 'string' || !dir.trim()) return;
    const full = resolve(dir);
    for (const k of LOOK_IN[kind] || [kind]) {
      if (!out[k]) out[k] = [];
      if (!out[k].some((existing) => samePath(existing, full))) out[k].push(full);
    }
  };
  const sections = [];
  let section = null;
  let block = null;

  for (const rawLine of String(yamlText || '').split(/\r?\n/)) {
    if (!rawLine.trim() || /^\s*#/.test(rawLine)) continue;
    const indent = /^(\s*)/.exec(rawLine)[1].length;
    if (block) {
      if (indent > block.keyIndent) {
        const cleaned = unquoteYaml(stripYamlComment(rawLine.trim()));
        if (cleaned) section.entries.push([block.kind, cleaned]);
        continue;
      }
      block = null;
    }
    if (indent === 0) {
      const head = /^([A-Za-z0-9_.-]+)\s*:\s*(?:#.*)?$/.exec(rawLine.trim());
      if (head) { section = { basePath: '', entries: [] }; sections.push(section); }
      else section = null;
      continue;
    }
    if (!section) continue;
    const kv = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(rawLine.trim());
    if (!kv) continue;
    const [, key, restRaw] = kv;
    if (key === 'is_default') continue;
    const rest = stripYamlComment(restRaw);
    if (/^[|>][+-]?$/.test(rest)) {
      block = { kind: key, keyIndent: indent };
      continue;
    }
    const clean = unquoteYaml(rest);
    if (!clean) continue;
    if (key === 'base_path') { section.basePath = clean; continue; }
    if (clean.startsWith('[') && clean.endsWith(']')) {
      for (const item of clean.slice(1, -1).split(',')) {
        const entry = unquoteYaml(stripYamlComment(item));
        if (entry) section.entries.push([key, entry]);
      }
      continue;
    }
    section.entries.push([key, clean]);
  }

  const fb = fallbackBase ? resolve(fallbackBase) : '';
  for (const sec of sections) {
    let base = sec.basePath || fb;
    if (base && !isAbsolute(base)) base = fb ? resolve(fb, base) : resolve(base);
    for (const [kind, entry] of sec.entries) {
      const target = isAbsolute(entry) ? resolve(entry) : base ? resolve(base, entry) : resolve(entry);
      addDir(kind, target);
    }
  }
  return out;
}

/**
 * Extracts ComfyUI root directory paths from `studio().read().tools` entries.
 */
export function comfyRootFromTools(tools = [], existsSync = () => true) {
  const roots = [];
  const pushRoot = (candidate) => {
    if (!candidate || typeof candidate !== 'string') return;
    const full = resolve(candidate);
    if (!existsSync(full)) return;
    if (!roots.some((existing) => samePath(existing, full))) roots.push(full);
  };
  for (const tool of Array.isArray(tools) ? tools : []) {
    if (!tool || (!/:8188\b/.test(tool.url || '') && !/comfy/i.test(`${tool.id || ''} ${tool.name || ''}`))) continue;
    const joined = `${tool.command || ''} ${tool.args || ''}`;
    const mainPy = /["']([^"'\r\n]+?[\\/]main\.py)["']|((?:[A-Za-z]:[\\/]|\/)[^\s"'\r\n]+?[\\/]main\.py)/i.exec(joined);
    if (mainPy) pushRoot(dirname(mainPy[1] || mainPy[2]));
    if (tool.cwd) pushRoot(tool.cwd);
    if (tool.command) {
      const cmdDir = dirname(tool.command);
      if (existsSync(join(cmdDir, 'main.py'))) pushRoot(cmdDir);
      const sibling = join(dirname(cmdDir), 'ComfyUI');
      if (existsSync(join(sibling, 'main.py')) || existsSync(sibling)) pushRoot(sibling);
    }
  }
  return roots;
}

/**
 * Builds an offline ComfyUI-shaped folder map from Studio's chosen `modelsFolder` (`models-folder.json`),
 * ComfyUI's own `models/<kind>` + `extra_model_paths.yaml` files, and/or saved install records (`models/*.json`)
 * so model status & removal work even when ComfyUI isn't running.
 * Returns `null` when none of those sources exist (preserving unknown-offline behavior).
 */
export async function offlineFolders({ modelsFolder = '', records = '', packs = MODEL_PACKS, comfyRoots = [], extraPathsFiles = [] } = {}) {
  const out = {};
  const addDir = (kind, dir) => {
    if (!kind || typeof dir !== 'string' || !dir.trim()) return;
    const full = resolve(dir);
    if (!out[kind]) out[kind] = [];
    if (!out[kind].some((existing) => samePath(existing, full))) out[kind].push(full);
  };

  if (typeof modelsFolder === 'string' && modelsFolder.trim()) {
    const base = resolve(modelsFolder);
    for (const kind of MODEL_KINDS) addDir(kind, join(base, kind));
    addDir('unet', join(base, 'diffusion_models'));
    addDir('clip', join(base, 'text_encoders'));
  }

  const yamlQueue = [];
  const queueYaml = (file) => {
    if (!file || typeof file !== 'string' || !file.trim()) return;
    const full = resolve(file);
    if (!yamlQueue.some((existing) => samePath(existing, full))) yamlQueue.push(full);
  };
  for (const file of Array.isArray(extraPathsFiles) ? extraPathsFiles : []) queueYaml(file);

  for (const root of Array.isArray(comfyRoots) ? comfyRoots : []) {
    if (!root || typeof root !== 'string' || !root.trim()) continue;
    const base = resolve(root);
    for (const kind of MODEL_KINDS) addDir(kind, join(base, 'models', kind));
    addDir('unet', join(base, 'models', 'unet'));
    addDir('diffusion_models', join(base, 'models', 'unet'));
    addDir('clip', join(base, 'models', 'clip'));
    addDir('text_encoders', join(base, 'models', 'clip'));
    queueYaml(join(base, 'extra_model_paths.yaml'));
  }

  for (const yamlFile of yamlQueue) {
    let text = '';
    try { text = await readFile(yamlFile, 'utf8'); } catch { continue; }
    const parsed = parseComfyExtraPaths(text, dirname(yamlFile));
    for (const [kind, dirs] of Object.entries(parsed)) {
      for (const dir of dirs) addDir(kind, dir);
    }
  }

  if (typeof records === 'string' && records.trim()) {
    let names = [];
    try { names = (await readdir(records)).filter((n) => n.toLowerCase().endsWith('.json')); } catch { names = []; }
    const packFiles = (packs || []).flatMap((p) => (Array.isArray(p?.files) ? p.files : []));
    for (const name of names) {
      const id = name.replace(/\.json$/i, '');
      const rec = await readRecord(records, id);
      if (!rec?.files?.length) continue;
      for (const item of rec.files) {
        if (!item?.path) continue;
        const dir = dirname(item.path);
        const fileName = basename(item.path);
        const match = packFiles.find((f) => f.file === fileName);
        const inferred = match?.folder || basename(dir);
        for (const k of LOOK_IN[inferred] || [inferred]) addDir(k, dir);
      }
    }
  }

  return Object.keys(out).length ? out : null;
}

/** What's installed, pack by pack. folders is ComfyUI's own list; null when ComfyUI isn't running (falls back to offline discovery when given). */
export async function packStatus(folders, packs = MODEL_PACKS, { records = '', modelsFolder = '', comfyRoots = [], extraPathsFiles = [] } = {}) {
  const hasOffline = !!(modelsFolder || records || comfyRoots?.length || extraPathsFiles?.length);
  const effective = folders || (hasOffline ? await offlineFolders({ modelsFolder, records, packs, comfyRoots, extraPathsFiles }) : null);
  const offline = !folders && !!effective;
  return Promise.all(packs.map(async (pack) => {
    const files = await Promise.all(pack.files.map(async (entry) => {
      const found = effective ? !!await findModel(entry, effective) : null;
      const target = effective && !found ? targetOf(entry, effective) : '';
      return { ...entry, found, partBytes: target ? Math.max(await sizeOf(`${target}.part`), 0) : 0 };
    }));
    const plan = effective && records ? await removePlan(pack.id, { folders: effective, records, packs }) : null;
    return { ...pack, files, known: !!effective, ...(offline ? { offline: true } : {}), installed: !!effective && files.every((f) => f.found), missingBytes: files.filter((f) => !f.found).reduce((sum, f) => sum + f.bytes, 0),
      partBytes: files.reduce((sum, f) => sum + f.partBytes, 0), removeBytes: plan ? plan.bytes : 0, canRemove: !!plan && plan.remove.length > 0, recorded: !!plan && plan.remove.length + plan.keep.length + plan.left.length > 0 };
  }));
}

const kinds = (entry) => LOOK_IN[entry.folder] || [entry.folder];
/** The same file for ComfyUI: same name, in a folder kind either one may use (unet and diffusion_models are one). */
const sameFile = (a, b) => a.file === b.file && kinds(a).some((kind) => kinds(b).includes(kind));

/**
 * What Remove would do for one model, without doing it:
 * { remove: [{ path, bytes }], keep: [{ path, bytes, for }], left: [{ path }], bytes }.
 * Removed: files in this model's record (so only ones Studio downloaded) that sit directly in one of ComfyUI's folders
 * for that kind of file and are on this model's own list, plus its half-finished downloads. Kept: a file another model
 * on this computer also needs (Wan 2.2 and InfiniteTalk share two); it is handed to that model's record so its own
 * Remove takes it later. Left: a recorded file Remove won't touch now (ComfyUI no longer lists its folder, or the model's
 * list changed); it stays in the record, so nothing is forgotten.
 */
export async function removePlan(id, { folders, records, packs = MODEL_PACKS }) {
  const pack = packs.find((p) => p.id === id);
  const record = await readRecord(records, id);
  const plan = { remove: [], keep: [], left: [], bytes: 0 };
  if (!pack || !folders) return plan;
  const others = [];
  for (const other of packs) {
    if (other.id === id) continue;
    const theirs = await readRecord(records, other.id);
    let all = true;
    for (const entry of other.files) if (!await findModel(entry, folders)) { all = false; break; }
    if (theirs || all) others.push(other); // Studio installed some of it, or it is whole on this computer
  }
  const neededBy = (entry) => others.find((other) => other.files.some((f) => sameFile(f, entry)));
  for (const item of record?.files || []) {
    const bytes = await sizeOf(item.path);
    if (bytes < 0) continue; // already gone
    const entry = pack.files.find((f) => f.file === basename(item.path));
    const home = entry && kinds(entry).flatMap((kind) => folders[kind] || []).some((dir) => typeof dir === 'string' && samePath(dirname(item.path), dir));
    if (!home) { plan.left.push({ path: item.path, bytes }); continue; } // not ours to delete
    const needs = neededBy(entry);
    if (needs) plan.keep.push({ path: item.path, bytes, for: needs.id, forName: needs.name });
    else plan.remove.push({ path: item.path, bytes });
  }
  for (const entry of pack.files) {
    const target = targetOf(entry, folders);
    const bytes = target ? await sizeOf(`${target}.part`) : -1;
    if (bytes >= 0 && !neededBy(entry)) plan.remove.push({ path: `${target}.part`, bytes, part: true });
  }
  plan.bytes = plan.remove.reduce((sum, f) => sum + f.bytes, 0);
  return plan;
}

/** Removes one model: exactly the files removePlan lists. Works offline when modelsFolder, ComfyUI roots/YAML, or saved records are provided. Returns { removed, bytes, kept, left }. */
export async function removePack(id, { folders, records, packs = MODEL_PACKS, modelsFolder = '', comfyRoots = [], extraPathsFiles = [] }) {
  const hasOffline = !!(modelsFolder || records || comfyRoots?.length || extraPathsFiles?.length);
  const effective = folders || (hasOffline ? await offlineFolders({ modelsFolder, records, packs, comfyRoots, extraPathsFiles }) : null);
  if (!effective) throw new Error('ComfyUI is not running, so AnythingO Studio cannot tell where the models are.');
  const pack = packs.find((p) => p.id === id);
  const plan = await removePlan(id, { folders: effective, records, packs });
  for (const item of plan.remove) {
    try { await rm(item.path, { force: true }); } catch (error) {
      // Windows won't delete a file ComfyUI has open. The record is untouched, so Remove can be pressed again.
      if (['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) throw new Error(`${basename(item.path)} is in use, probably by ComfyUI. Close ComfyUI's running job (or restart ComfyUI) and press Remove again. Nothing else was changed.`);
      throw error;
    }
  }
  for (const item of plan.keep) {
    const other = packs.find((p) => p.id === item.for);
    const theirs = await readRecord(records, item.for) || { id: item.for, name: other?.name || item.for, files: [] };
    await writeRecord(records, { ...theirs, files: [...theirs.files.filter((f) => f.path !== item.path), { path: item.path, bytes: item.bytes }] });
  }
  // Files Remove would not touch stay in the record; the record goes only when nothing is left in it.
  if (records) await writeRecord(records, { id, name: pack?.name || id, files: plan.left.map((f) => ({ path: f.path, bytes: f.bytes })) });
  return { removed: plan.remove.length, bytes: plan.bytes, kept: plan.keep.map((k) => ({ file: basename(k.path), for: k.forName })), left: plan.left.map((f) => basename(f.path)) };
}

const sha256Of = async (file, signal) => { const hash = createHash('sha256'); await pipeline(createReadStream(file), hash, { signal }); return hash.digest('hex'); };

/**
 * Asks for a file, following the site's redirects by hand (#227): each hop must be to the site's own file servers
 * (hopOk), at most five of them, and the Range header goes with every hop so a stopped download still carries on.
 */
async function fetchFollowing(url, { fetcher, signal, headers, hopOk }) {
  let at = url;
  for (let hop = 0; hop <= 5; hop += 1) {
    const res = await fetcher(at, { signal, redirect: 'manual', headers });
    if (![301, 302, 303, 307, 308].includes(res.status)) return res;
    const to = res.headers?.get?.('location');
    let next = '';
    if (typeof to === 'string' && to) { try { next = new URL(to, at).href; } catch { /* no address to go to */ } }
    try { await res.body?.cancel?.(); } catch { /* nothing to close */ }
    if (!next || !hopOk(next)) { let host = ''; try { host = new URL(next).hostname; } catch { /* unreadable */ } throw new Error(`The site sent this download to ${host || 'an address AnythingO Studio could not read'}, which is not one of its file servers, so it was stopped.`); }
    at = next;
  }
  throw new Error('The site sent this download round too many times, so it was stopped.');
}

/** Downloads one file, carrying on from any .part left behind. hopOk: which addresses a redirect may go to. */
export async function downloadFile(entry, target, { fetcher = fetch, signal, onBytes = () => {}, hopOk = downloadHopOk } = {}) {
  await mkdir(dirname(target), { recursive: true });
  const part = `${target}.part`;
  let have = Math.max(await sizeOf(part), 0);
  if (have > entry.bytes) { await truncate(part, 0); have = 0; }
  if (have < entry.bytes) {
    const res = await fetchFollowing(entry.url, { fetcher, signal, headers: have ? { Range: `bytes=${have}-` } : {}, hopOk });
    if (res.status === 416) { await truncate(part, 0); throw new Error(`The download of ${entry.file} had to start over. Press Install again.`); }
    if (!res.ok) throw new Error(`The site refused ${entry.file} (${res.status}). Try again later.`);
    if (res.status !== 206) have = 0; // the site ignored the resume, so start this file again
    let done = have;
    onBytes(done);
    const count = new Transform({ transform(chunk, _encoding, next) { done += chunk.length; onBytes(done); next(null, chunk); } });
    await pipeline(Readable.fromWeb(res.body), count, createWriteStream(part, { flags: have ? 'a' : 'w' }), { signal });
  }
  const size = await sizeOf(part);
  if (size !== entry.bytes) throw new Error(`${entry.file} came down at the wrong size. Press Install to carry on.`);
  // The fingerprint is checked on the whole file, so a download that carried on from a .part is checked too. A file that
  // fails is deleted: carrying on from it could never come out right.
  if (entry.sha256 && await sha256Of(part, signal) !== entry.sha256) { await rm(part, { force: true }); throw new Error(`${entry.file} is not the file the list names (its fingerprint is different), so it was deleted. Press Install to download it again.`); }
  await rename(part, target);
  return target;
}

const defaultVolumeKey = async (dir) => {
  const full = resolve(dir);
  if (process.platform === 'win32') return parse(full).root.toLowerCase() || full.toLowerCase();
  try {
    const info = await stat(full);
    if (info && info.dev !== undefined) return `dev:${info.dev}`;
  } catch { /* fall back to path root */ }
  return parse(full).root || full;
};

/** Installs what a pack is missing. tools: { folders, fetcher, signal, emit, freeBytes, volumeKey } */
export async function installPack(id, tools) {
  const {
    folders,
    fetcher,
    signal,
    records = '',
    emit = () => {},
    volumeKey = defaultVolumeKey,
    freeBytes = async (dir) => { const s = await statfs(dir); return Number(s.bavail) * Number(s.bsize); },
  } = tools;
  const pack = MODEL_PACKS.find((p) => p.id === id) || tools.packs?.find((p) => p.id === id);
  if (!pack) throw new Error('This model is not on the list.');
  // The safety check runs again here, where the download happens, not only where the list is shown (#225).
  const unsafe = tools.fileCheck ? tools.fileCheck(pack.files) : [];
  if (unsafe.length) throw new Error(`AnythingO Studio won't download this model. ${unsafe[0]}`);
  // #226: the licence first. Studio passes licenceFile on every Install; nothing downloads without the person's yes.
  if (tools.licenceFile) { const { licenceGate } = await import('./model-licence.mjs'); await licenceGate(tools.licenceFile, pack, tools.licenceAnswer); }
  const missing = [];
  for (const entry of pack.files) if (!await findModel(entry, folders)) missing.push(entry);
  const total = missing.reduce((sum, f) => sum + f.bytes, 0);
  const places = missing.map((entry) => { const dir = (LOOK_IN[entry.folder] || [entry.folder]).map((key) => folders[key]?.[0]).find(Boolean); if (!dir) throw new Error(`ComfyUI has no folder for ${entry.folder}. Update ComfyUI and try again.`); return { entry, target: join(dir, entry.file), dir }; });
  if (places.length) {
    // Check free space on EVERY unique target volume so multi-drive model splits never run out of disk mid-download.
    const byVolume = new Map();
    for (const { target, entry, dir } of places) {
      await mkdir(dir, { recursive: true });
      const havePart = Math.min(entry.bytes, Math.max(await sizeOf(`${target}.part`), 0));
      const waiting = Math.max(0, entry.bytes - havePart);
      const key = String(await volumeKey(dir));
      const prev = byVolume.get(key) || { dir, waiting: 0 };
      prev.waiting += waiting;
      byVolume.set(key, prev);
    }
    for (const { dir, waiting } of byVolume.values()) {
      const free = await freeBytes(dir);
      if (free < waiting + 1e9) throw new Error(`This needs ${Math.ceil(waiting / 1e9)} GB, and the drive has ${Math.floor(free / 1e9)} GB free. Free some space first.`);
    }
  }
  let finished = 0;
  for (const [i, { entry, target }] of places.entries()) {
    await downloadFile(entry, target, { fetcher, signal, onBytes: (bytes) => emit({ id, file: entry.file, index: i + 1, count: places.length, done: finished + bytes, total }) });
    await noteDownloaded(records, pack, target, entry.bytes);
    finished += entry.bytes;
  }
  emit({ id, done: total, total, finished: true });
  return { installed: places.length };
}
