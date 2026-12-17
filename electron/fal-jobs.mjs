// Film jobs on fal with the person's own key (Plugins). Same shape as online-jobs.mjs, so runScene and makeFilmPictures
// use either one. Each request is sent through fal's queue: send, ask how it is going, then read the result.
// Pictures from this PC travel inside the request (data: addresses), because fal never reads a path on this PC.
import { mkdir, writeFile } from 'node:fs/promises';
import nodePath from 'node:path';
import { pictureData, onlineJobs } from './online-jobs.mjs';
import { jobUsd, profileOf } from '../src/model-profiles.mjs';
import { jobFingerprint } from './online-job-store.mjs';

const QUEUE = 'https://queue.fal.run';
const wait = (ms, signal) => new Promise((resolve, reject) => { if (signal?.aborted) { reject(new Error('Stopped.')); return; } const t = setTimeout(resolve, ms); signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('Stopped.')); }, { once: true }); });

/** What each Made with choice sends. usd is only the fallback for `heldUsd`, used when the model's price isn't confirmed. */
export const FAL_MODELS = {
  'fal-nano-banana-21': { kind: 'image', edit: 'fal-ai/nano-banana-2.1/edit', text: 'fal-ai/nano-banana-2.1', usd: 0.08, refs: 5 },
  'fal-nano-banana-pro': { kind: 'image', edit: 'fal-ai/nano-banana-pro/edit', text: 'fal-ai/nano-banana-pro', usd: 0.15, refs: 5 },
  'fal-wan3': { kind: 'video', path: 'alibaba/wan-3.0/image-to-video', usd: 0.5 },
};

/**
 * What one request is held as against the Plugins spending limit: the price people see for that model (one picture, or
 * one 5-second clip), read when the request is sent so a newer plugin list counts at once (#233).
 */
export const heldUsd = (id) => jobUsd(profileOf(id)) ?? FAL_MODELS[id]?.usd;

/** The fal models a film's Made with choices use: { image: id or '', video: id or '' }. */
export function falPicks(makers = {}, shots = []) {
  const pick = (kind) => (FAL_MODELS[makers[kind]]?.kind === kind ? makers[kind] : '');
  // #278: the fal video makers single shots chose for themselves, so their jobs exist even when the film is made on this PC.
  const own = [...new Set((shots || []).map((s) => String(s?.videoModel || '')).filter((id) => FAL_MODELS[id]?.kind === 'video'))];
  return { image: pick('image'), video: pick('video'), ...(own.length ? { shots: own } : {}) };
}

const STATES = { IN_QUEUE: 'waiting in fal\'s queue', IN_PROGRESS: 'being made on fal', COMPLETED: 'saving' };

/**
 * One request through fal's queue: send, ask how it is going, then read the result. Returns the address of the file fal
 * made. headers(url, usd) gives the key and reserves usd against the Plugins spending limit (throws before anything is sent
 * when the key is missing or the limit is reached). Used by falJobs and by 3D Studio's online reference video (#188).
 */
function isPermanentHttpFailure(status) {
  const code = Number(status || 0);
  return code >= 400 && code < 500 && code !== 408 && code !== 429;
}

export async function falRun(path, input, usd, { headers, fetcher = fetch, signal, pollMs = 3000, maxWaitMs = 20 * 60 * 1000, onState = () => {}, sent = [], store = null, kind = '', label = '', saveFolder = '', onRecord = () => {} } = {}) {
  let record = null;
  let statusUrl = '';
  let resultUrl = '';
  let auth;
  if (store) {
    const fingerprint = jobFingerprint(path, input);
    const pending = await store.findPending(fingerprint);
    if (pending?.status === 'completed' && pending.outputUrl) {
      await Promise.resolve(onRecord(pending)).catch(() => {});
      return pending.outputUrl;
    }
    if (pending?.status === 'running' && pending.statusUrl && pending.resultUrl) {
      record = pending;
      statusUrl = pending.statusUrl;
      resultUrl = pending.resultUrl;
      auth = await headers(statusUrl, 0);
      await Promise.resolve(onRecord(record)).catch(() => {});
    }
  }
  if (!statusUrl) {
    const url = `${QUEUE}/${path}`;
    auth = await headers(url, usd);
    const res = await fetcher(url, { method: 'POST', signal, headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    const queued = await res.json().catch(() => ({}));
    if (!res.ok || !queued.request_id) throw new Error(`fal refused the job: ${String(queued.detail?.[0]?.msg || queued.detail || queued.error || res.status).slice(0, 200)}`);
    sent.push({ model: path, usd });
    statusUrl = queued.status_url || `${QUEUE}/${path}/requests/${queued.request_id}/status`;
    resultUrl = queued.response_url || `${QUEUE}/${path}/requests/${queued.request_id}`;
    if (store) {
      record = await store.saveSubmitted({
        provider: 'fal',
        kind: kind || (path.includes('video') ? 'video' : 'picture'),
        label: label || path,
        model: path,
        fingerprint: jobFingerprint(path, input),
        requestId: queued.request_id,
        statusUrl,
        resultUrl,
        usd: Number(usd) || 0,
        saveFolder,
        promptSnippet: input?.prompt || '',
      });
      await Promise.resolve(onRecord(record)).catch(() => {});
    }
  }
  const begin = Date.now();
  let told = '';
  for (;;) {
    await wait(pollMs, signal);
    const statusRes = await fetcher(statusUrl, { signal, headers: auth });
    const state = await statusRes.json().catch(() => ({}));
    if (statusRes.ok === false && isPermanentHttpFailure(statusRes.status)) {
      const msg = `fal could not find the job: ${String(state.detail?.[0]?.msg || state.detail || state.error || statusRes.status).slice(0, 200)}`;
      if (store && record?.id) await store.markFailed(record.id, msg);
      throw new Error(msg);
    }
    if (state.status === 'FAILED' || state.status === 'ERROR') {
      const msg = `fal failed the job: ${String(state.error || state.detail || 'FAILED').slice(0, 200)}`;
      if (store && record?.id) await store.markFailed(record.id, msg);
      throw new Error(msg);
    }
    const words = STATES[state.status] || '';
    if (words && words !== told) { told = words; await Promise.resolve(onState(words)).catch(() => {}); }
    if (state.status === 'COMPLETED') break;
    if (Date.now() - begin > maxWaitMs) throw new Error('fal is taking too long with this job. It may still finish and be charged; look in your fal dashboard.');
  }
  const done = await fetcher(resultUrl, { signal, headers: auth });
  const body = await done.json().catch(() => ({}));
  if (!done.ok) {
    const msg = `fal could not finish the job: ${String(body.detail?.[0]?.msg || body.detail || body.error || done.status).slice(0, 200)}`;
    if (store && record?.id && isPermanentHttpFailure(done.status)) await store.markFailed(record.id, msg);
    throw new Error(msg);
  }
  const file = body.images?.[0]?.url || body.video?.url || body.image?.url;
  if (!file) throw new Error('fal finished but sent nothing back.');
  if (store && record?.id) await store.markCompleted(record.id, file);
  return file;
}

export async function recoverFalJob(recordOrId, { store = null, headers, fetcher = fetch, signal, saveFile, saveFolder = '', onState = () => {} } = {}) {
  const record = typeof recordOrId === 'string' ? await store?.get(recordOrId) : recordOrId;
  if (!record) throw new Error('Could not find that unfinished online job.');
  if (record.status === 'collected' && record.savedFile) {
    return { status: 'collected', id: record.id, file: record.savedFile, record };
  }
  if (record.status === 'failed') {
    return { status: 'failed', id: record.id, error: record.error || 'fal could not finish this job.', record };
  }
  let outputUrl = record.outputUrl || '';
  if (!outputUrl) {
    const auth = await headers(record.statusUrl, 0);
    const statusRes = await fetcher(record.statusUrl, { signal, headers: auth });
    const state = await statusRes.json().catch(() => ({}));
    if (statusRes.ok === false && isPermanentHttpFailure(statusRes.status)) {
      const msg = `fal could not find the job: ${String(state.detail?.[0]?.msg || state.detail || state.error || statusRes.status).slice(0, 200)}`;
      const next = store ? await store.markFailed(record.id, msg) : record;
      return { status: 'failed', id: record.id, error: msg, record: next || record };
    }
    if (statusRes.ok === false) {
      throw new Error(`fal did not answer yet (${statusRes.status}). Try again in a moment.`);
    }
    if (state.status === 'FAILED' || state.status === 'ERROR') {
      const msg = `fal failed the job: ${String(state.error || state.detail || 'FAILED').slice(0, 200)}`;
      const next = store ? await store.markFailed(record.id, msg) : record;
      return { status: 'failed', id: record.id, error: msg, record: next || record };
    }
    if (state.status !== 'COMPLETED') {
      const words = STATES[state.status] || 'still being made on fal';
      await Promise.resolve(onState(words)).catch(() => {});
      return { status: 'running', id: record.id, state: words, record };
    }
    const done = await fetcher(record.resultUrl, { signal, headers: auth });
    const body = await done.json().catch(() => ({}));
    if (done.ok === false && isPermanentHttpFailure(done.status)) {
      const msg = `fal could not finish the job: ${String(body.detail?.[0]?.msg || body.detail || body.error || done.status).slice(0, 200)}`;
      const next = store ? await store.markFailed(record.id, msg) : record;
      return { status: 'failed', id: record.id, error: msg, record: next || record };
    }
    if (!done.ok) {
      throw new Error(`fal could not send the result yet (${done.status}). Try again in a moment.`);
    }
    outputUrl = body.images?.[0]?.url || body.video?.url || body.image?.url || '';
    if (!outputUrl) throw new Error('fal finished but sent nothing back.');
    if (store) await store.markCompleted(record.id, outputUrl);
  }
  let parsed;
  try { parsed = new URL(outputUrl); } catch { throw new Error('fal sent back an address Studio cannot read.'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('fal sent back an unsafe download address.');
  let savedFile;
  if (saveFile) {
    savedFile = await saveFile(parsed.href, record);
  } else {
    const folder = saveFolder || record.saveFolder;
    if (!folder) throw new Error('No output folder was saved for this job.');
    const res = await fetcher(parsed.href, { signal });
    if (!res?.ok) throw new Error('fal finished the file, but downloading it failed. Try recovering again.');
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!bytes.length) throw new Error('fal returned an empty file.');
    await mkdir(folder, { recursive: true });
    const isVideo = record.kind === 'video' || record.kind === 'reference' || /\.mp4(\?|$)/i.test(parsed.pathname);
    savedFile = nodePath.join(folder, `${isVideo ? 'online-clip' : 'online-picture'}-recovered-${Date.now()}${isVideo ? '.mp4' : '.png'}`);
    await writeFile(savedFile, bytes);
  }
  const collected = store ? await store.markCollected(record.id, savedFile) : record;
  return { status: 'collected', id: record.id, file: savedFile, record: collected || record };
}

/**
 * tools: { picks: falPicks(...), headers(url, usd) -> { Authorization } (reserves usd against the spending limit; throws
 * when the key is missing or the limit is reached), fetcher, signal, pollMs, maxWaitMs }
 * Returns { image, makesVideo, picture({ prompt, files, onState }), clip({ prompt, first, seconds, onState }), save(url, file), sent }.
 */
export function falJobs({ picks, headers, fetcher = fetch, signal, pollMs = 3000, maxWaitMs = 20 * 60 * 1000, store = null, saveFolder = '' }) {
  const sent = []; // { model, usd } for each request, so the run can note what was spent
  const urlToRecordId = new Map();
  const run = async (path, input, usd, onState = () => {}, meta = {}) => {
    let record = null;
    const outUrl = await falRun(path, input, usd, {
      headers,
      fetcher,
      signal,
      pollMs,
      maxWaitMs,
      onState,
      sent,
      ...(store ? { store, saveFolder, ...meta, onRecord: (r) => { record = r; } } : {}),
    });
    if (record?.id && outUrl) urlToRecordId.set(outUrl, record.id);
    return outUrl;
  };
  const { save: rawSave } = onlineJobs({ api: '', token: async () => null, fetcher, signal });
  const save = async (url, file) => {
    await rawSave(url, file);
    const id = urlToRecordId.get(url);
    if (store && id) await store.markCollected(id, file);
  };
  const image = FAL_MODELS[picks.image];
  const video = FAL_MODELS[picks.video];
  const shotVideo = (picks.shots || []).some((id) => FAL_MODELS[id]?.kind === 'video');
  const jobs = {
    image: !!image,
    imageRefs: image?.refs ?? 0, // how many reference pictures the picture model takes (style lock fills a free one)
    makesVideo: !!video, // film-wide; a shot's own pick (picks.shots) goes online by itself
    clipsForShots: shotVideo,
    sent,
    picture: async ({ prompt, files = [], onState, shape }) => {
      if (!image) throw new Error('No fal picture model is chosen under Made with.');
      const refs = await Promise.all(files.slice(0, image.refs).map(pictureData));
      const input = { prompt, aspect_ratio: shape === 'tall' ? '9:16' : '16:9', resolution: '1K', num_images: 1, output_format: 'png' };
      const meta = { kind: 'picture', label: 'Film picture (fal)' };
      return refs.length
        ? run(image.edit, { ...input, image_urls: refs }, heldUsd(picks.image), onState, meta)
        : run(image.text, input, heldUsd(picks.image), onState, meta);
    },
    // #278: model is a shot's own fal pick; without it the film's Made with choice.
    clip: async ({ prompt, first, onState, model }) => {
      const id = model || picks.video;
      const chosen = FAL_MODELS[id]?.kind === 'video' && (id === picks.video || (picks.shots || []).includes(id)) ? FAL_MODELS[id] : null;
      if (!chosen) throw new Error(model ? `${model} is not a fal video maker this film's shots chose.` : 'No fal video model is chosen under Made with.');
      jobs.lastVideo = id; // the run log names the maker this clip was made with
      return run(chosen.path, { prompt, start_image_url: await pictureData(first), resolution: '720p', duration: 5, audio: false, enable_prompt_expansion: false }, heldUsd(id), onState, { kind: 'video', label: 'Film clip (fal)' });
    },
    save,
  };
  return jobs;
}

/** #278: the film's own online jobs (the account), with a shot's own fal pick (clip({ model })) sent to fal instead. lastVideo names each clip's maker for the run log. */
export function withShotFal(jobs, fal) {
  const own = jobs.clip || jobs.video;
  const merged = { ...jobs, falShots: fal, lastVideo: '' };
  merged.clip = async (args) => {
    if (args?.model) { merged.lastVideo = args.model; return fal.clip(args); }
    merged.lastVideo = '';
    return own(args);
  };
  return merged;
}
