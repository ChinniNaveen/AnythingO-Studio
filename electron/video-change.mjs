// Change an existing video: pull its first and last frames, change them like any picture, then make the clip again
// between them. The old video and every earlier picture stay. The movement comes out new, because Wan draws it afresh.
import { mkdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { clipGraph, comfyResult, nextFrameGraph } from './film-scene.mjs';
import { COMFY_URL, loadImageName } from '../src/picture-edit.mjs';
import { safeFilename } from './safe-fs.mjs';

const render = (graph, label, tools) => comfyResult(graph, label, { fetcher: fetch, base: COMFY_URL, ...tools });
const exists = async (file) => { try { await stat(file); return true; } catch { return false; } };
const words = (text) => String(text || '').replace(/\s+/g, ' ').trim();
const safe = (name) => safeFilename(String(name || '').replace(/[^\w.-]+/g, '-').replace(/^[.-]+|[.-]+$/g, ''), 'video', 60);

async function nextFile(folder, stem, ext) {
  await mkdir(folder, { recursive: true });
  for (let n = 1; n < 10000; n += 1) { const file = join(folder, `${stem}-v${String(n).padStart(3, '0')}${ext}`); if (!await exists(file)) return file; }
  throw new Error('Too many versions.');
}

/** Wan makes clips of 3 or 5 seconds here, so a longer video loses what happens in its middle. */
export function clipSecondsFor(seconds) {
  const length = Number(seconds) || 5;
  return { seconds: length <= 4 ? 3 : 5, tooLong: length > 6 };
}

export const changePrompt = (change) => words(`Edit image 1. Keep the camera, framing, room, light, picture style, faces and the exact number of people and things the same, with nobody added, removed or duplicated. Change only this: ${change}`);

/** tools: { ffmpeg(args), seconds(file) }. The frames go in a folder beside the video, which is never touched. */
export async function pullFrames(video, tools) {
  if (!/\.(mp4|mov|webm|mkv)$/i.test(video)) throw new Error('Choose a video file.');
  const stem = safe(basename(video, extname(video)));
  const folder = join(dirname(video), `${stem}-changes`);
  const first = await nextFile(folder, 'first', '.png');
  const last = await nextFile(folder, 'last', '.png');
  await tools.ffmpeg(['-v', 'error', '-y', '-ss', '0.25', '-i', video, '-frames:v', '1', first]); // a clip's first frames can be dark while it settles
  await tools.ffmpeg(['-v', 'error', '-y', '-sseof', '-0.25', '-i', video, '-update', '1', last]);
  if (!await exists(first) || !await exists(last)) throw new Error('Could not read the frames of this video.');
  return { video, folder, first, last, ...clipSecondsFor(await tools.seconds(video)) };
}

/** tools: { upload(file), save(url, file), signal, fetcher, base, pollMs } */
export async function changeFrame(file, change, tools) {
  if (!/\.png$/i.test(file)) throw new Error('Choose a frame from this video.');
  if (!words(change)) throw new Error('Say what to change first.');
  const stem = basename(file, extname(file)).replace(/-v\d+$/, '');
  const image = loadImageName(await tools.upload(file));
  const url = await render(nextFrameGraph({ prompt: changePrompt(change), images: [image], seed: Math.floor(Math.random() * 2147483647), prefix: `video-change-${stem}` }), 'the changed frame', tools);
  return tools.save(url, await nextFile(dirname(file), stem, '.png'));
}

/** Makes the clip beside the original, under a new name. */
export async function remakeClip({ video, folder, first, last, prompt, seconds }, tools) {
  if (!words(prompt)) throw new Error('Say what happens in the video first.');
  if (!/\.png$/i.test(first) || !/\.png$/i.test(last) || !/-changes$/.test(folder)) throw new Error('Choose a video first.');
  const names = [];
  for (const file of [first, last]) names.push(loadImageName(await tools.upload(file)));
  const url = await render(clipGraph({ first: names[0], last: names[1], prompt: words(prompt), seconds: seconds === 3 ? 3 : 5, seed: Math.floor(Math.random() * 2147483647), prefix: 'video-change', template: tools.template }), 'the new video', tools);
  return tools.save(url, await nextFile(folder, `${safe(basename(video, extname(video)))}-changed`, '.mp4'));
}
