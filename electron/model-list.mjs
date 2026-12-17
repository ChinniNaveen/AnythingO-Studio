// The model list from online (#227): more local models can appear without a new Studio. It is a file signed with the
// same key as the plugin list. A list that is not signed by us, is in the wrong form, or is older than the saved one is
// ignored, and the models that come with Studio always stay. Nothing here downloads a model: it only reads the list.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { createRequire } from 'node:module';
import { checkAddonList } from '../src/model-addons.mjs';

const { PUBLIC_KEY, verified } = createRequire(import.meta.url)('./plugin-catalog.cjs');
/** Optional signed model list URL (set ANYTHINGO_MODEL_LIST_URL for self-hosted deployments; disabled by default in OSS). */
export const MODEL_LIST_URL = process.env.ANYTHINGO_MODEL_LIST_URL || '';
const NONE = { version: 0, addons: [], refused: [] };
const MAX_BYTES = 2 * 1024 * 1024; // a list is text: a few hundred add-ons is well under this

/** The saved list, checked again every time it is read. files: { list, sig } (paths). Anything wrong gives no add-ons. */
export async function loadModelList(files, { publicKey = PUBLIC_KEY } = {}) {
  try {
    const [text, signature] = await Promise.all([readFile(files.list, 'utf8'), readFile(files.sig, 'utf8')]);
    if (Buffer.byteLength(text) > MAX_BYTES || !verified(text, signature, publicKey)) return NONE;
    return checkAddonList(JSON.parse(text));
  } catch { return NONE; }
}

/** Fetches the latest list. Any failure keeps what is there: Studio must always open, online or not. */
export async function refreshModelList(files, { url = MODEL_LIST_URL, fetcher = fetch, publicKey = PUBLIC_KEY } = {}) {
  const current = await loadModelList(files, { publicKey });
  if (!url) return { ...current, updated: false };
  try {
    const signal = AbortSignal.timeout(15000);
    const [listRes, sigRes] = await Promise.all([fetcher(url, { signal }), fetcher(`${url}.sig`, { signal })]);
    if (!listRes.ok || !sigRes.ok) return { ...current, updated: false };
    const tooBig = { ...current, updated: false, problem: 'The model list online is too big, so it was ignored.' };
    // Stop before reading a body that says it is too big; one that does not say is cut off by the 15 second limit.
    if (Number(listRes.headers?.get?.('content-length')) > MAX_BYTES || Number(sigRes.headers?.get?.('content-length')) > 4096) { try { await listRes.body?.cancel?.(); await sigRes.body?.cancel?.(); } catch { /* already closed */ } return tooBig; }
    const [text, signature] = await Promise.all([listRes.text(), sigRes.text()]);
    if (Buffer.byteLength(text) > MAX_BYTES) return tooBig;
    if (!verified(text, signature, publicKey)) return { ...current, updated: false, problem: 'The model list online is not signed by us, so it was ignored.' };
    const next = checkAddonList(JSON.parse(text));
    if (next.version <= current.version) return { ...current, updated: false }; // an old list can't undo a fix
    await mkdir(dirname(files.list), { recursive: true });
    // Both files are written under other names first and renamed one after the other, so a stop in between is as
    // unlikely as it can be. If it happens, the pair no longer fits, nothing online is shown, and the next start fetches again.
    const id = randomUUID();
    await writeFile(`${files.list}.${id}.tmp`, text);
    await writeFile(`${files.sig}.${id}.tmp`, signature);
    await rename(`${files.list}.${id}.tmp`, files.list);
    await rename(`${files.sig}.${id}.tmp`, files.sig);
    return { ...next, updated: true };
  } catch (error) { return { ...current, updated: false, problem: String(error?.message || error) }; }
}
