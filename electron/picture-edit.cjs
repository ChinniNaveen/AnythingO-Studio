// Desktop side of "Change a picture": sends your picture to ComfyUI on this PC, checks ComfyUI
// was started without SageAttention (it turns Qwen edits black), and saves a copy of a version.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const PICTURE = /\.(png|jpe?g|webp|bmp|gif)$/i;
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif' };

/** Only ComfyUI on this PC: the address must be http on localhost. */
function localBase(base) {
  const url = new URL(base || 'http://127.0.0.1:8188');
  if (url.protocol !== 'http:' || !LOCAL.has(url.hostname) || url.username || url.password) throw new Error('Pictures are only sent to ComfyUI on this PC.');
  return url.origin;
}

/** A short name from the picture's contents, so the same picture is uploaded once. */
function uploadName(file, bytes) {
  const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  const stem = path.basename(file, path.extname(file)).replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'picture';
  return `${stem}-${hash}${path.extname(file).toLowerCase()}`;
}

/** Uploads a picture file into ComfyUI's input/flows-instant folder. Returns { filename, subfolder, type }. */
async function uploadPicture(file, base, fetcher = fetch) {
  if (typeof file !== 'string' || !PICTURE.test(file)) throw new Error('Choose a PNG, JPG, WEBP, BMP or GIF picture.');
  const origin = localBase(base);
  let bytes;
  try { bytes = await fs.promises.readFile(file); } catch { throw new Error('Picture not found. Choose it again.'); }
  if (bytes.length > 50_000_000) throw new Error('That picture is over 50 MB. Choose a smaller one.');
  const name = uploadName(file, bytes);
  const form = new FormData();
  form.append('image', new Blob([bytes], { type: TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' }), name);
  form.append('subfolder', 'flows-instant');
  form.append('type', 'input');
  form.append('overwrite', 'true');
  let response;
  try { response = await fetcher(`${origin}/upload/image`, { method: 'POST', body: form }); }
  catch { throw new Error("The picture maker (ComfyUI) isn't on yet. Wait a moment and try again."); }
  if (!response.ok) throw new Error(`ComfyUI did not take the picture (HTTP ${response.status}).`);
  const saved = await response.json();
  return { filename: saved.name || name, subfolder: saved.subfolder ?? 'flows-instant', type: saved.type || 'input' };
}

/** '' when ComfyUI is fine for these edits, otherwise a plain sentence. */
async function checkComfy(base, fetcher = fetch) {
  const origin = localBase(base);
  let stats;
  try { stats = await (await fetcher(`${origin}/system_stats`)).json(); }
  catch { return "The picture maker (ComfyUI) isn't on yet. Open Studio and press Start ComfyUI."; }
  const args = (stats?.system?.argv || []).join(' ');
  if (/sage/i.test(args)) return 'ComfyUI was started with SageAttention, which makes these edits come out black. Close it and start it from Studio (not run_nvidia_gpu_SAGE.bat).';
  return '';
}

/** Saves a ComfyUI picture to a file the person chose. */
/** #281 part 2: true when file is inside folder (or any folder in an array of allowed folders). */
const foldPath = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
function inFolder(file, folder) {
  if (!folder || !file) return false;
  if (Array.isArray(folder)) return folder.some((dir) => inFolder(file, dir));
  const rel = path.relative(foldPath(path.resolve(folder)), foldPath(path.resolve(file)));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Saves a copy of a version: a ComfyUI picture, or (with onlineFolder) a picture made online, as a file:// address in that folder. */
async function saveCopy(url, target, fetcher = fetch, { onlineFolder = '' } = {}) {
  const source = new URL(url);
  if (source.protocol === 'file:') {
    const { fileURLToPath } = require('node:url');
    const file = fileURLToPath(source);
    const folders = Array.isArray(onlineFolder) ? onlineFolder.filter(Boolean) : [onlineFolder].filter(Boolean);
    if (!inFolder(file, folders) || !PICTURE.test(file)) throw new Error('Only pictures made here can be saved.');
    const real = await fs.promises.realpath(file).catch(() => '');
    const realFolders = await Promise.all(folders.map((dir) => fs.promises.realpath(dir).catch(() => dir)));
    if (!real || !inFolder(real, realFolders)) throw new Error('Only pictures made here can be saved.'); // no link out of the folder
    const part = `${target}.part`;
    await fs.promises.copyFile(file, part);
    await fs.promises.rename(part, target);
    return target;
  }
  localBase(source.origin);
  if (source.pathname !== '/view') throw new Error('Only ComfyUI pictures can be saved here.');
  const response = await fetcher(source.href);
  if (!response.ok) throw new Error(`ComfyUI did not send the picture (HTTP ${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const part = `${target}.part`;
  await fs.promises.writeFile(part, bytes);
  await fs.promises.rename(part, target);
  return target;
}

module.exports = { uploadPicture, checkComfy, saveCopy, uploadName, localBase, inFolder };
