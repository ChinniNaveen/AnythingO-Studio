// Makes one take of a 3D Studio shot on a paid model, with the shot's motion preview as the reference video (#188).
// Main process only. Models, prices and requests: src/online-reference-video.mjs. fal's queue: fal-jobs.mjs.
import { readFile, stat, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { falRun } from './fal-jobs.mjs';
import { onlineJobs, pictureData } from './online-jobs.mjs';
import { nextFree } from './photoreal-run.mjs';
import { resolveCameraBriefOptions } from './local-reference-run.mjs';
import { onlineModel, onlineRequest } from '../src/online-reference-video.mjs';

const MAX_VIDEO = 50 * 1024 * 1024; // fal reads the preview from inside the request, so keep it small (a 720p blockout is a few MB)

/** A short video from this PC as a data: address fal can read. */
export async function videoData(file) {
  if (!['.mp4', '.mov', '.webm'].includes(extname(file).toLowerCase())) throw new Error('The reference video must be MP4, MOV or WebM.');
  if ((await stat(file)).size > MAX_VIDEO) throw new Error('The motion preview is over 50 MB. Build it again at a smaller size.');
  const type = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' }[extname(file).toLowerCase()];
  return `data:${type};base64,${(await readFile(file)).toString('base64')}`;
}

/**
 * job: { model, video (the shot's motion preview), referenceSeconds, pictures: [files], prompt, seconds, resolution, shape,
 *        folder, shotIndex, cameraBrief?, muteBlockoutVideo?, hasSeparateAudio? }
 * tools: { headers(url, usd) (the Plugins key and spending limit), fetcher, signal, onState, pollMs }
 * Returns { video, record, model, usd }: the saved take and a .json beside it with what was sent.
 */
export async function makeOnlineReferenceTake(job, { headers, fetcher = fetch, signal, onState = () => {}, pollMs, store = null } = {}) {
  const model = onlineModel(job.model);
  if (!model) throw new Error('Choose an online model.');
  if (model.provider !== 'fal') throw new Error(`${model.name} is not ready in this version.`);
  const pictures = await Promise.all((job.pictures || []).slice(0, model.maxPictures).map(pictureData));
  const video = job.video ? await videoData(job.video) : '';
  const briefOptions = resolveCameraBriefOptions(job);
  const request = onlineRequest(model, {
    prompt: job.prompt,
    pictures,
    video,
    seconds: job.seconds,
    resolution: job.resolution,
    referenceSeconds: job.referenceSeconds,
    shape: job.shape,
    cameraBrief: briefOptions.cameraBrief,
    muteBlockoutVideo: briefOptions.muteBlockoutVideo,
    hasSeparateAudio: briefOptions.hasSeparateAudio,
  });
  let rec = null;
  const address = await falRun(request.path, request.input, request.usd, {
    headers,
    fetcher,
    signal,
    onState,
    ...(pollMs ? { pollMs } : {}),
    ...(store ? { store, kind: 'reference', label: `${model.name || 'Reference'} video (fal)`, saveFolder: job.folder, onRecord: (r) => { rec = r; } } : {}),
  });
  const stem = `shot-${String((job.shotIndex ?? 0) + 1).padStart(2, '0')}-${model.id}`;
  const file = await nextFree(job.folder, stem, '.mp4');
  await onlineJobs({ api: '', token: async () => null, fetcher, signal }).save(address, file);
  if (store && rec?.id) await store.markCollected(rec.id, file);
  const record = file.replace(/\.mp4$/, '.json');
  await writeFile(record, JSON.stringify({ model: model.id, name: model.name, endpoint: request.path, estimateUsd: request.usd,
    resolution: request.input.resolution || null, seconds: job.seconds, prompt: job.prompt, reference: job.video, pictures: job.pictures || [],
    cameraBriefIncluded: briefOptions.cameraBriefIncluded, muteBlockoutVideo: briefOptions.muteBlockoutVideo,
    made: new Date().toISOString() }, null, 2));
  return { video: file, record, model: model.id, name: model.name, usd: request.usd };
}
