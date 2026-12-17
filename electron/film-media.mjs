// #243: bring footage, pictures and sound from anywhere on the PC into a film's media folder, so the film keeps
// everything it uses and Studio Cut may use it. Files already inside the film stay where they are. A file already in
// media with the same name and size is used again, never copied twice; another file with the same name gets " 2".
// Copies go through a .part file and a rename, so a stopped copy leaves nothing half-made under the real name.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isInsideReal, requireDiskSpace, safeFilename, safeRename } from './safe-fs.mjs';

export const MEDIA_FOLDER = 'media';
const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
/** True when file is inside folder (both full paths). */
export const insideFolder = (folder, file) => { const rel = path.relative(fold(path.resolve(folder)), fold(path.resolve(file))); return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel); };

const fileSha256 = (file) => new Promise((resolve, reject) => {
  const hash = createHash('sha256');
  createReadStream(file).on('error', reject).on('data', (chunk) => hash.update(chunk)).on('end', () => resolve(hash.digest('hex')));
});

/** What bringing these files in would do, before anything is copied: { outside: [...], inside: [...], bytes }. */
export async function mediaPlan(root, files) {
  const outside = []; const inside = []; let bytes = 0;
  for (const given of files) {
    const file = path.resolve(String(given || ''));
    if (!path.isAbsolute(String(given || ''))) throw new Error(`${given} is not a full path. Give each file's full path, such as D:\\Footage\\clip.mp4.`);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) throw new Error(`There is no file at ${file}.`);
    if (await isInsideReal(root, file)) inside.push(file); else { outside.push(file); bytes += info.size; }
  }
  return { outside, inside, bytes };
}

/**
 * Copies the files outside the film into <root>/media. onProgress(fraction, name) as bytes are copied.
 * Returns { files: [{ from, file, copied }], bytes } in the order given; file is where the film uses it now.
 */
export async function bringMedia(root, files, { onProgress = () => {}, signal } = {}) {
  const plan = await mediaPlan(root, files);
  const folder = path.join(root, MEDIA_FOLDER);
  if (plan.outside.length) {
    await requireDiskSpace(root, plan.bytes + 16 * 1024 * 1024, { label: 'copying media into the film' });
    await mkdir(folder, { recursive: true });
  }
  let done = 0; const out = [];
  for (const given of files) {
    const from = path.resolve(String(given));
    if (plan.inside.includes(from)) { out.push({ from, file: from, copied: false }); continue; }
    const { size } = await stat(from);
    const { name: rawName, ext } = path.parse(from);
    const name = safeFilename(rawName, 'media', 80);
    let target = path.join(folder, `${name}${ext}`); let reused = false;
    let srcHash = '';
    for (let n = 2; ; n += 1) {
      const there = await stat(target).catch(() => null);
      if (!there) break;
      if (there.size === size) {
        srcHash ||= await fileSha256(from);
        if (await fileSha256(target) === srcHash) { reused = true; break; }
      }
      target = path.join(folder, `${name} ${n}${ext}`);
    }
    if (!reused) {
      const part = `${target}.${randomUUID()}.part`;
      const read = createReadStream(from);
      read.on('data', (chunk) => { done += chunk.length; onProgress(plan.bytes ? done / plan.bytes : 1, path.basename(from)); });
      try { await pipeline(read, createWriteStream(part), { signal }); await safeRename(part, target); }
      catch (error) { await rm(part, { force: true }).catch(() => {}); throw signal?.aborted ? new Error('Stopped. Nothing half-copied was left in the film.') : error; }
    } else { done += size; onProgress(plan.bytes ? done / plan.bytes : 1, path.basename(from)); }
    out.push({ from, file: target, copied: !reused });
  }
  onProgress(1, '');
  return { files: out, bytes: plan.bytes };
}

/**
 * add_media for an agent: Studio asks the person once (ask({ files, bytes, folders, client }) -> true or false) before
 * any file from outside the film is copied. A no copies nothing. Files already in the film need no question.
 */
export async function addMediaForAgent(root, files, { ask, client = '', onProgress, signal } = {}) {
  if (!root) throw new Error('Open a film in Studio first, or make one with create_film (an edit-only film needs no plan).');
  if (!Array.isArray(files) || !files.length) throw new Error('add_media needs files: a list of full paths.');
  const plan = await mediaPlan(root, files);
  if (plan.outside.length) {
    const folders = [...new Set(plan.outside.map((file) => path.dirname(file)))];
    const yes = await ask({ files: plan.outside, bytes: plan.bytes, folders, client });
    if (!yes) throw new Error('The person said no, so nothing was copied. Ask them before trying again, or use files already in the film folder.');
  }
  const result = await bringMedia(root, files, { onProgress, signal });
  return { film: root, media_folder: path.join(root, MEDIA_FOLDER), files: result.files.map(({ from, file, copied }) => ({ from, file, copied })), copied_bytes: result.bytes, note: 'Use these paths (or media/<name>) in cut_edit.' };
}
