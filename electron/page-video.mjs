// #281: Image & Video's "Start exactly on my picture, online". One 5-second clip on Wan 3.0 at fal from the picture shown
// (read back from ComfyUI's output), with the person's own key and the Plugins spending limit, saved where they can find it.
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { falRun as realFalRun, FAL_MODELS, heldUsd } from './fal-jobs.mjs';

const MAX_PICTURE = 10 * 2 ** 20;
const MAX_CLIP = 500 * 2 ** 20;
const TYPES = ['input', 'output', 'temp'];

/** The ComfyUI /view address for a picture the page shows, or an error in plain words. */
export function pictureView(picture = {}, comfy = 'http://127.0.0.1:8188') {
  const name = String(picture?.filename || '');
  const sub = String(picture?.subfolder || '');
  if (!name || /[\\/]|\.\./.test(name) || !/\.(png|jpe?g|webp)$/i.test(name)) throw new Error('Choose a picture first.');
  if (/\.\./.test(sub) || /^([a-z]:|[\\/])/i.test(sub)) throw new Error('Choose a picture first.');
  const type = TYPES.includes(picture?.type) ? picture.type : 'output';
  const kind = /\.png$/i.test(name) ? 'image/png' : /\.webp$/i.test(name) ? 'image/webp' : 'image/jpeg';
  return { url: `${comfy}/view?${new URLSearchParams({ filename: name, subfolder: sub, type })}`, kind };
}

/** #281 part 2: a picture made online (or brought in for an online edit) is a file in Studio's allowed picture folders. */
const foldPath = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
export function inFolder(file, folder) {
  if (!folder || typeof file !== 'string' || !file) return false;
  if (Array.isArray(folder)) return folder.some((dir) => inFolder(file, dir));
  const rel = relative(foldPath(resolve(folder)), foldPath(resolve(file)));
  return !!rel && !rel.startsWith('..') && !isAbsolute(rel);
}

/** The bytes of a picture the page shows: a ComfyUI picture by name, or { file } inside the online pictures folder(s). */
export async function readPicture(picture = {}, { folder, fetcher = fetch } = {}) {
  if (picture?.file) {
    const file = String(picture.file);
    const folders = Array.isArray(folder) ? folder.filter(Boolean) : [folder].filter(Boolean);
    if (!inFolder(file, folders) || !/\.(png|jpe?g|webp)$/i.test(file)) throw new Error('Choose a picture first.');
    const size = (await stat(file).catch(() => null))?.size;
    if (size == null) throw new Error('This picture is no longer there. Make it again.');
    // A link inside the folder must not lead outside it.
    const realFolders = await Promise.all(folders.map((dir) => realpath(dir).catch(() => dir)));
    if (!inFolder(await realpath(file), realFolders)) throw new Error('Choose a picture first.');
    if (size > MAX_PICTURE) throw new Error('This picture is over 10 MB. Use a smaller one.');
    const kind = /\.png$/i.test(file) ? 'image/png' : /\.webp$/i.test(file) ? 'image/webp' : 'image/jpeg';
    return { bytes: await readFile(file), kind };
  }
  const view = pictureView(picture);
  const got = await fetcher(view.url, { signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (!got?.ok) throw new Error('This picture could not be read. Start ComfyUI, or make the picture again.');
  const bytes = Buffer.from(await got.arrayBuffer());
  if (bytes.length > MAX_PICTURE) throw new Error('This picture is over 10 MB. Use a smaller one.');
  return { bytes, kind: view.kind };
}

/** job { picture, prompt }. tools { headers(url, usd), folder, pictures (the online pictures folder), signal, onState, fetcher, falRun }. Returns { file }. */
export async function makePageVideo(job = {}, { headers, folder, pictures, signal, onState = () => {}, fetcher = fetch, falRun = realFalRun, store = null } = {}) {
  if (!job.picture?.file) pictureView(job.picture);
  const prompt = String(job.prompt || '').trim().slice(0, 4000);
  if (!prompt) throw new Error('Say what moves first.');
  const { bytes, kind } = await readPicture(job.picture, { folder: pictures, fetcher });
  let record = null;
  const url = await falRun(FAL_MODELS['fal-wan3'].path, { prompt, start_image_url: `data:${kind};base64,${bytes.toString('base64')}`, resolution: '720p', duration: 5, audio: false, enable_prompt_expansion: false },
    heldUsd('fal-wan3'), { headers, signal, onState, ...(store ? { store, kind: 'video', label: 'Clip from picture (fal)', saveFolder: folder, onRecord: (r) => { record = r; } } : {}) });
  // fal has charged by now: if saving fails, say where the clip is so it is not paid for twice.
  const kept = `fal made the clip, but it could not be saved here. Open it from fal within a day: ${url}`;
  let address; try { address = new URL(url); } catch { throw new Error('fal sent back an address Studio cannot read.'); }
  if (address.protocol !== 'https:') throw new Error(kept);
  const clip = await fetcher(address.href, { signal }).catch(() => null);
  if (!clip?.ok || Number(clip.headers?.get?.('content-length') || 0) > MAX_CLIP) throw new Error(kept);
  const data = Buffer.from(await clip.arrayBuffer());
  if (!data.length || data.length > MAX_CLIP) throw new Error(kept);
  await mkdir(folder, { recursive: true });
  const file = join(folder, `online-clip-${Date.now()}.mp4`);
  await writeFile(file, data);
  if (store && record?.id) await store.markCollected(record.id, file);
  return { file };
}
