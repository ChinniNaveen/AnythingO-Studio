// Film jobs through the Flows account: the backend holds the company keys and takes the credits. This side only knows the
// person's sign-in. Local pictures travel inside the request, because the backend never reads a path on this PC.
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, extname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const MAX_PICTURE = 10 * 1024 * 1024;
const wait = (ms, signal) => new Promise((resolve, reject) => { if (signal?.aborted) { reject(new Error('Stopped.')); return; } const t = setTimeout(resolve, ms); signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('Stopped.')); }, { once: true }); });

export async function pictureData(file) {
  const type = TYPES[extname(file).toLowerCase()];
  if (!type) throw new Error('Pictures must be PNG, JPEG or WebP.');
  if ((await stat(file)).size > MAX_PICTURE) throw new Error('A picture is over 10 MB. Use a smaller one.');
  return `data:${type};base64,${(await readFile(file)).toString('base64')}`;
}

/** tools: { api, token() -> sign-in token or null, fetcher, signal, pollMs, maxWaitMs, onState } */
export function onlineJobs({ api, token, fetcher = fetch, signal, pollMs = 4000, maxWaitMs = 30 * 60 * 1000, onState = () => {} }) {
  const call = async (path, options = {}) => {
    const access = await token();
    if (!access) throw new Error('Please sign in to your AnythingO Studio account again.');
    const res = await fetcher(`${api}${path}`, { ...options, signal, headers: { Authorization: `Bearer ${access}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}) } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'The online service could not do this just now.');
    return body;
  };
  async function run(job, input) {
    const { id } = await call('/flows/jobs', { method: 'POST', body: JSON.stringify({ job, input }) });
    const begin = Date.now();
    for (;;) {
      await wait(pollMs, signal);
      const state = await call(`/flows/jobs/${id}`);
      if (state.state === 'done') { if (!state.files?.length) throw new Error('The online service finished but sent nothing back.'); return state.files[0]; }
      if (state.state === 'failed') throw new Error(state.error || 'The online service could not finish this job.');
      onState(state.state);
      if (Date.now() - begin > maxWaitMs) throw new Error('The online service is taking too long. Check your credits before trying again.');
    }
  }
  return {
    // shape (#125): a tall film asks for 9:16 pictures.
    picture: async ({ prompt, files, shape }) => run('picture-from-references', { prompt, aspect_ratio: shape === 'tall' ? '9:16' : '16:9', image_urls: await Promise.all(files.slice(0, 5).map(pictureData)) }),
    video: async ({ prompt, first }) => run('video-from-still', { prompt, start_image_url: await pictureData(first) }),
    /** Keeps a finished file. Only ever from a secure address, and only under its full name once complete. */
    save: async (url, file) => {
      if (new URL(url).protocol !== 'https:') throw new Error('The online service sent an address AnythingO Studio will not use.');
      const res = await fetcher(url, { signal });
      if (!res.ok) throw new Error('The finished file could not be downloaded. Your credits were used, so try opening the shot again.');
      await mkdir(dirname(file), { recursive: true });
      const part = `${file}.part`;
      try { await pipeline(Readable.fromWeb(res.body), createWriteStream(part), { signal }); await rename(part, file); }
      catch (error) { await rm(part, { force: true }); throw error; }
      return file;
    },
  };
}
