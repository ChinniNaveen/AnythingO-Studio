// Runs the photoreal steps against ComfyUI (main process only). The graphs and rules are in photoreal.mjs.
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { lostWatch, lostMessage } from './comfy-lost.mjs';
import { COMFY, DEFAULT_SEED, FUN_CONTROL_MODELS, WAN_FPS, funControlGraph, jobOutputs, missingForGraph, mogeGraph, mogeMeasure, planPieces, safe, viewUrl } from './photoreal.mjs';

const fail = (message) => { throw new Error(message); };
const words = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/** A new folder or file next to the old ones: never writes over an earlier take. */
export async function nextFree(folder, stem, ext = '') {
  await mkdir(folder, { recursive: true });
  for (let n = 1; n < 10000; n += 1) {
    const file = join(folder, `${stem}-v${String(n).padStart(3, '0')}${ext}`);
    try { await stat(file); } catch { return file; }
  }
  fail('Too many versions in ' + folder);
}

/**
 * Sends a graph and waits for it. tools: { fetcher, base, signal, pollMs, onTick }. Returns jobOutputs of the job.
 * Polls /history like the other Flows ComfyUI jobs, and asks ComfyUI to stop when the signal aborts.
 */
export async function runGraph(graph, label, { fetcher = fetch, base = COMFY, signal, pollMs = 3000, onTick } = {}) {
  const send = await fetcher(`${base}/prompt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: graph }) });
  const queued = await send.json().catch(() => ({}));
  if (!send.ok || !queued.prompt_id) fail(`ComfyUI refused ${label}: ${JSON.stringify(queued.error || queued.node_errors || queued).slice(0, 400)}`);
  const began = Date.now();
  const lost = lostWatch(fetcher, base, queued.prompt_id);
  for (;;) {
    if (signal?.aborted) { await fetcher(`${base}/interrupt`, { method: 'POST' }).catch(() => {}); fail('Stopped.'); }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    onTick?.(Math.round((Date.now() - began) / 1000));
    const job = (await (await fetcher(`${base}/history/${queued.prompt_id}`)).json())?.[queued.prompt_id];
    if (!job) { if (await lost.check()) fail(lostMessage(label)); continue; }
    lost.seen();
    if (job.status?.status_str === 'error') {
      const message = job.status.messages?.find((m) => m[0] === 'execution_error')?.[1]?.exception_message;
      fail(`${label} failed: ${words(message).slice(0, 300) || 'ComfyUI gave no reason'}`);
    }
    if (job.status?.completed || job.status?.status_str === 'success') return jobOutputs(job);
  }
}

/** Puts any local file (picture or video) in ComfyUI's input folder, top level, under a name that can't clash. */
export async function uploadInput(file, { fetcher = fetch, base = COMFY } = {}) {
  const bytes = await readFile(file);
  const name = `flows-photoreal-${Date.now().toString(36)}-${safe(basename(file))}`;
  const form = new FormData();
  form.append('image', new Blob([bytes]), name);
  form.append('type', 'input');
  form.append('overwrite', 'true');
  const res = await fetcher(`${base}/upload/image`, { method: 'POST', body: form });
  if (!res.ok) fail(`ComfyUI did not take ${basename(file)} (HTTP ${res.status}).`);
  const saved = await res.json();
  return saved.subfolder ? `${saved.subfolder}/${saved.name}` : saved.name;
}

export async function downloadOutput(file, url, fetcher = fetch) {
  const res = await fetcher(url);
  if (!res.ok) fail('A finished file could not be copied from ComfyUI.');
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

/** Fails with plain sentences when ComfyUI is off or lacks a node or model file the graph needs. */
export async function preflight(graph, fetcher = fetch, base = COMFY) {
  let info;
  try { info = await (await fetcher(`${base}/object_info`, { signal: AbortSignal.timeout(20000) })).json(); }
  catch { fail(`ComfyUI isn't running at ${base}. Start it and try again.`); }
  const problems = missingForGraph(graph, info);
  if (problems.length) fail(problems.join(' '));
}

/**
 * Wan 2.2 Fun-Control over a whole shot, in joined pieces (recipe step 4 and 5).
 * job: { folder (the depth export), prompt, look (picture file), seed, models }
 * tools: { ffmpeg(args), fetcher, base, signal, emit({ piece, of, seconds, stage }) }
 */
export async function makePhotorealVideo(job, tools) {
  const { fetcher = fetch, base = COMFY, ffmpeg, emit = () => {} } = tools;
  const depth = JSON.parse(await readFile(join(job.folder, 'depth.json'), 'utf8'));
  if (depth.fps !== WAN_FPS || !Array.isArray(depth.frames)) fail('Export the depth video again: this folder is not a 16 fps depth export.');
  if (!/\.(png|jpe?g|webp)$/i.test(String(job.look))) fail('Choose the photoreal look picture for the first frame.');
  const { pieces, dropped } = planPieces(depth.frames.length);
  const seed = Number.isInteger(job.seed) ? job.seed : DEFAULT_SEED;
  const out = await nextFree(join(job.folder, 'photoreal'), 'take');
  await mkdir(out, { recursive: true });
  const look = await uploadInput(job.look, { fetcher, base });
  const made = [];
  const raws = [];
  let start = '';
  for (const [i, piece] of pieces.entries()) {
    const n = String(i + 1).padStart(2, '0');
    const control = join(out, `piece-${n}-depth.mp4`);
    await ffmpeg(['-v', 'error', '-y', '-framerate', String(WAN_FPS), '-start_number', String(piece.start), '-i', join(job.folder, 'depth_%05d.png'),
      '-frames:v', String(piece.length), '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', control]);
    const graph = funControlGraph({ control: await uploadInput(control, { fetcher, base }), reference: look, start, prompt: job.prompt,
      length: piece.length, seed, prefix: `${safe(basename(job.folder))}-piece-${n}`, models: job.models || FUN_CONTROL_MODELS });
    if (i === 0) await preflight(graph, fetcher, base);
    emit({ stage: 'making', piece: i + 1, of: pieces.length, seconds: 0 });
    const outputs = await runGraph(graph, `piece ${i + 1} of ${pieces.length}`, { fetcher, base, signal: tools.signal, pollMs: tools.pollMs,
      onTick: (seconds) => emit({ stage: 'making', piece: i + 1, of: pieces.length, seconds }) });
    const video = outputs.save?.files?.[0];
    const last = outputs.saveLast?.files?.[0];
    if (!video || !last) fail(`Piece ${i + 1} finished without its video or last frame.`);
    const clip = await downloadOutput(join(out, `piece-${n}.mp4`), viewUrl(video, base), fetcher);
    const lastFile = await downloadOutput(join(out, `piece-${n}-last.png`), viewUrl(last, base), fetcher);
    made.push(clip);
    const raw = outputs.saveRaw?.files?.[0];
    if (raw) raws.push(await downloadOutput(join(out, `piece-${n}-raw720.mp4`), viewUrl(raw, base), fetcher));
    if (i < pieces.length - 1) start = await uploadInput(lastFile, { fetcher, base });
  }
  // Every later piece starts on the frame the one before ended on, so drop that repeat when joining (32 fps after RIFE).
  const final = join(out, `${safe(basename(job.folder))}-photoreal.mp4`);
  // The raw 720p pieces, joined the same way at 16 fps: the true original for an upscaler.
  const rawFinal = raws.length === made.length ? join(out, `${safe(basename(job.folder))}-raw720.mp4`) : '';
  if (rawFinal && raws.length === 1) await ffmpeg(['-v', 'error', '-y', '-i', raws[0], '-c', 'copy', rawFinal]);
  else if (rawFinal) {
    const parts = raws.map((_f, i) => (i ? `[${i}:v]trim=start_frame=1,setpts=PTS-STARTPTS[v${i}]` : `[0:v]setpts=PTS-STARTPTS[v0]`));
    await ffmpeg(['-v', 'error', '-y', ...raws.flatMap((file) => ['-i', file]), '-filter_complex',
      `${parts.join(';')};${raws.map((_f, i) => `[v${i}]`).join('')}concat=n=${raws.length}:v=1:a=0[out]`,
      '-map', '[out]', '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', '-r', '16', rawFinal]);
  }
  if (made.length === 1) await ffmpeg(['-v', 'error', '-y', '-i', made[0], '-c', 'copy', final]);
  else {
    const inputs = made.flatMap((file) => ['-i', file]);
    const parts = made.map((_f, i) => (i ? `[${i}:v]trim=start_frame=1,setpts=PTS-STARTPTS[v${i}]` : `[0:v]setpts=PTS-STARTPTS[v0]`));
    const filter = `${parts.join(';')};${made.map((_f, i) => `[v${i}]`).join('')}concat=n=${made.length}:v=1:a=0[out]`;
    await ffmpeg(['-v', 'error', '-y', ...inputs, '-filter_complex', filter, '-map', '[out]', '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', '-r', '32', final]);
  }
  const report = { version: 1, depth: job.folder, look: job.look, prompt: words(job.prompt), seed, pieces, droppedFrames: dropped,
    models: job.models || FUN_CONTROL_MODELS, steps: '8 (4 high + 4 low), cfg 1, euler/simple, shift 8, lightx2v 4-step LoRAs',
    licence: 'Wan 2.2 Fun-Control: Apache 2.0. The look picture sets the licence of the result: check the model that made it.', video: final,
    ...(rawFinal ? { raw720: rawFinal } : {}) };
  await writeFile(join(out, 'photoreal.json'), JSON.stringify(report, null, 2), 'utf8');
  emit({ stage: 'done', piece: pieces.length, of: pieces.length });
  return { folder: out, video: final, ...(rawFinal ? { raw720: rawFinal } : {}), pieces: made, droppedFrames: dropped };
}

/** MoGe-2 on a reference picture. Saves the GLB, a depth picture and measure.json in a new folder under root. */
export async function measureReference(picture, root, tools = {}) {
  const { fetcher = fetch, base = COMFY } = tools;
  if (!/\.(png|jpe?g|webp|bmp)$/i.test(String(picture))) fail('Choose a PNG, JPG or WEBP reference picture.');
  const stem = safe(basename(picture, extname(picture)));
  const out = await nextFree(join(root, 'reference-match'), stem);
  await mkdir(out, { recursive: true });
  const graph = mogeGraph({ image: await uploadInput(picture, { fetcher, base }), prefix: `${stem}-${Date.now().toString(36)}` });
  await preflight(graph, fetcher, base);
  const outputs = await runGraph(graph, 'MoGe measuring', { fetcher, base, signal: tools.signal, pollMs: tools.pollMs ?? 1000 });
  const found = mogeMeasure(outputs);
  const glb = await downloadOutput(join(out, 'moge.glb'), viewUrl(found.glb, base), fetcher);
  const depth = found.depth ? await downloadOutput(join(out, 'moge-depth.png'), viewUrl(found.depth, base), fetcher) : null;
  const measure = { version: 1, picture, fovYDegrees: found.fovYDegrees, focalPixels: found.focalPixels, glb, depth,
    note: 'MoGe-2 scale is approximate: fix it from a known size (e.g. 3.2 m floors). Treat the lens as +/- 1-2 degrees.' };
  await writeFile(join(out, 'measure.json'), JSON.stringify(measure, null, 2), 'utf8');
  return { folder: out, ...measure };
}
