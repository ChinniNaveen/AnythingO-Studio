// #281 part 2: Image & Video's "Pictures by", online. One picture on a fal picture model (Nano Banana), made from words or
// changed from the picture shown, with the person's own key and the Plugins spending limit. Saved in Studio's online
// pictures folder (Pictures/AnythingO Studio/online), the only folder the page reads its online pictures from.
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { falRun as realFalRun, FAL_MODELS, heldUsd } from './fal-jobs.mjs';
import { readPicture } from './page-video.mjs';

const MAX_RESULT = 50 * 2 ** 20;
const MAX_IMPORT = 10 * 2 ** 20; // the most fal is sent (readPicture)
export const ONLINE_PICTURE_MODELS = Object.freeze(['fal-nano-banana-21', 'fal-nano-banana-pro']);

const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

/**
 * job { model, prompt, picture? (the picture to change: a ComfyUI picture or { file } in folder) }.
 * tools { headers(url, usd), folder, signal, onState, fetcher, falRun }. Returns { file }.
 */
export async function makePagePicture(job = {}, { headers, folder, allowedFolders, signal, onState = () => {}, fetcher = fetch, falRun = realFalRun, store = null } = {}) {
  const id = String(job.model || '');
  if (!ONLINE_PICTURE_MODELS.includes(id)) throw new Error('Choose an online picture model first.');
  const model = FAL_MODELS[id];
  const prompt = String(job.prompt || '').trim().slice(0, 4000);
  if (!prompt) throw new Error('Type what should change first.');
  const input = { prompt, resolution: '1K', num_images: 1, output_format: 'png' };
  let record = null;
  const storeMeta = store ? { store, kind: 'picture', label: `${model.name || 'Picture'} (fal)`, saveFolder: folder, onRecord: (r) => { record = r; } } : {};
  let url;
  if (job.picture) {
    const { bytes, kind } = await readPicture(job.picture, { folder: allowedFolders || folder, fetcher });
    // A change keeps the picture's own shape: the edit models size their answer from the picture sent.
    url = await falRun(model.edit, { ...input, image_urls: [`data:${kind};base64,${bytes.toString('base64')}`] }, heldUsd(id), { headers, signal, onState, ...storeMeta });
  } else {
    url = await falRun(model.text, { ...input, aspect_ratio: '1:1' }, heldUsd(id), { headers, signal, onState, ...storeMeta });
  }
  // fal has charged by now: if saving fails, say where the picture is so it is not paid for twice.
  const kept = `fal made the picture, but it could not be saved here. Open it from fal within a day: ${url}`;
  let address; try { address = new URL(url); } catch { throw new Error('fal sent back an address Studio cannot read.'); }
  if (address.protocol !== 'https:') throw new Error(kept);
  const got = await fetcher(address.href, { signal }).catch(() => null);
  if (!got?.ok || Number(got.headers?.get?.('content-length') || 0) > MAX_RESULT) throw new Error(kept);
  const data = Buffer.from(await got.arrayBuffer());
  if (!data.length || data.length > MAX_RESULT) throw new Error(kept);
  await mkdir(folder, { recursive: true });
  const file = join(folder, `online-picture-${stamp()}.png`);
  await writeFile(file, data);
  if (store && record?.id) await store.markCollected(record.id, file);
  return { file };
}

/** A picture the person chose, copied into the online pictures folder so it can be changed online without ComfyUI. */
export async function importPicture(source, { folder } = {}) {
  const ext = extname(String(source || '')).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) throw new Error('Choose a PNG, JPG or WEBP picture to change online.');
  const size = (await stat(source).catch(() => null))?.size;
  if (size == null) throw new Error('Picture not found. Choose it again.');
  if (size > MAX_IMPORT) throw new Error('That picture is over 10 MB. Choose a smaller one to change online.');
  await mkdir(folder, { recursive: true });
  const file = join(folder, `chosen-${stamp()}${ext === '.jpeg' ? '.jpg' : ext}`);
  await copyFile(source, file);
  return { file };
}
