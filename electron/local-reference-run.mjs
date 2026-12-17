// Makes one take of a 3D Studio shot on this PC with MiniMax H3 Ref2VA + Fun ControlNet (free, local).
// Main process only. The graph and rules: src/local-reference-video.mjs. ComfyUI calls: photoreal-run.mjs.
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { downloadOutput, nextFree, preflight, runGraph, uploadInput } from './photoreal-run.mjs';
import { isUncPath } from './safe-fs.mjs';
import { viewUrl } from './photoreal.mjs';
import { LOCAL_REFERENCE_FPS, LOCAL_REFERENCE_LICENCE, LOCAL_REFERENCE_MODELS, LOCAL_REFERENCE_SEED, LOCAL_SIZES, LOCAL_STRENGTH_RANGE, MAX_LOCAL_PICTURES,
  localComfyAddress, localFrames, localPrompt, localReferenceGraph, validateLocalControl } from '../src/local-reference-video.mjs';
import { formatCameraBriefPrompt } from '../src/camera-brief.mjs';

const fail = (message) => { throw new Error(message); };

async function existingLocalFile(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim() || isUncPath(filePath)) return '';
  try {
    const info = await stat(filePath);
    return info.isFile() ? filePath : '';
  } catch {
    return '';
  }
}

async function resolveThreeDepthFile(job) {
  const shotTag = String((job?.shotIndex ?? 0) + 1).padStart(2, '0');
  const motionRef = String(job?.video || job?.motionFile || '').trim();
  const baseDir = motionRef && !isUncPath(motionRef)
    ? dirname(motionRef)
    : (typeof job?.directory === 'string' && !isUncPath(job.directory) ? job.directory.trim() : '');
  const rawDepth = String(job?.depthFile || job?.shot?.depthFile || '').trim();
  const resolvedDepth = rawDepth && !isUncPath(rawDepth)
    ? (isAbsolute(rawDepth) ? rawDepth : (baseDir ? resolve(baseDir, rawDepth) : ''))
    : '';
  const isPrevisDepth = resolvedDepth && /^previs-depth\.mp4$/i.test(basename(resolvedDepth));
  const candidates = [];
  if (resolvedDepth && !isPrevisDepth) candidates.push(resolvedDepth);
  if (motionRef && /-motion\.mp4$/i.test(motionRef)) {
    candidates.push(motionRef.replace(/-motion\.mp4$/i, '-depth.mp4'));
  }
  if (baseDir) candidates.push(join(baseDir, `shot-${shotTag}-depth.mp4`));
  if (resolvedDepth && isPrevisDepth) candidates.push(resolvedDepth);
  for (const candidate of candidates) {
    const hit = await existingLocalFile(candidate);
    if (hit) return hit;
  }
  return '';
}

function resolveBriefText(cameraBrief) {
  if (!cameraBrief) return '';
  if (typeof cameraBrief === 'string') return cameraBrief.trim();
  if (cameraBrief.promptBlock) return String(cameraBrief.promptBlock).trim();
  if (cameraBrief.text) return String(cameraBrief.text).trim();
  if (
    cameraBrief.shotSummary
    || (Array.isArray(cameraBrief.segments) && cameraBrief.segments.length)
    || cameraBrief.metadata?.hasActors
    || cameraBrief.muteBlockoutVideo
  ) {
    return formatCameraBriefPrompt(cameraBrief).trim();
  }
  return '';
}

/**
 * Resolves cameraBrief, muteBlockoutVideo, and hasSeparateAudio for reference-video runners.
 * Suppresses cameraBrief injection when job.prompt already includes a manually pasted brief
 * while preserving muteBlockoutVideo / hasSeparateAudio.
 */
export function resolveCameraBriefOptions(job) {
  const rawPrompt = String(job?.prompt || '');
  const briefText = resolveBriefText(job?.cameraBrief);
  const altBriefText = typeof job?.cameraBrief === 'object' && job?.cameraBrief?.text
    ? String(job.cameraBrief.text).trim()
    : '';
  const alreadyHasBrief = /\bCAMERA BRIEF\b/i.test(rawPrompt)
    || Boolean(briefText && rawPrompt.includes(briefText))
    || Boolean(altBriefText && rawPrompt.includes(altBriefText));
  const hasSeparateAudio = Boolean(job?.hasSeparateAudio);
  const muteBlockoutVideo = job?.muteBlockoutVideo !== undefined
    ? Boolean(job.muteBlockoutVideo)
    : Boolean(job?.cameraBrief?.muteBlockoutVideo || hasSeparateAudio);
  return {
    cameraBrief: alreadyHasBrief ? null : (briefText ? job.cameraBrief : null),
    muteBlockoutVideo,
    hasSeparateAudio,
    cameraBriefIncluded: Boolean(briefText || alreadyHasBrief),
  };
}

/**
 * job: { video (the shot's motion preview), seconds (the shot's length), pictures: [files], roles: [text], prompt, size
 *        ('wide' | 'tall' | 'small'), seed, comfy (address), folder (where takes go), shotIndex,
 *        controlMode? ('canny' | 'depth'), strength? (0.1..1.5, default 1), blendFile?, depthNear?, depthFar?,
 *        cameraBrief?, muteBlockoutVideo?, hasSeparateAudio? }
 * tools: { ffmpeg(args), fetcher, signal, emit({ stage, seconds }), pollMs, renderDepth? }
 * Returns { video, record, folder, frames, seconds }.
 */
export async function makeLocalReferenceTake(job, { ffmpeg, fetcher = fetch, signal, emit = () => {}, pollMs, renderDepth } = {}) {
  const base = localComfyAddress(job.comfy);
  const size = LOCAL_SIZES[job.size] || LOCAL_SIZES.wide;
  const { controlMode, strength, endPercent } = validateLocalControl({
    controlMode: job.controlMode,
    strength: job.strength === undefined ? LOCAL_STRENGTH_RANGE.default : job.strength,
    endPercent: job.endPercent === undefined ? 1.0 : job.endPercent,
  });
  let depthVideo = '';
  if (controlMode === 'depth') {
    depthVideo = await resolveThreeDepthFile(job);
    if (!depthVideo) {
      if (!String(job.blendFile || '').trim()) fail('Build the scene in Blender first to use Depth control.');
      if (typeof renderDepth !== 'function') fail('Blender depth rendering is unavailable (missing renderDepth). Build the scene in Blender first to use Depth control.');
    }
  } else if (!String(job.video || '').trim()) {
    fail('Build the motion preview first: it is the control video.');
  }
  const pictures = (job.pictures || []).slice(0, MAX_LOCAL_PICTURES).map(String);
  if (pictures.some((file) => !/\.(png|jpe?g|webp)$/i.test(file))) fail('Pictures must be PNG, JPG or WEBP.');
  const roles = pictures.map((_file, i) => String(job.roles?.[i] ?? ''));
  const briefOptions = resolveCameraBriefOptions(job);
  const prompt = localPrompt({
    prompt: job.prompt,
    roles,
    cameraBrief: briefOptions.cameraBrief,
    muteBlockoutVideo: briefOptions.muteBlockoutVideo,
    hasSeparateAudio: briefOptions.hasSeparateAudio,
    controlMode,
  });
  const frames = localFrames(job.seconds, size.maxFrames);
  const seed = Number.isInteger(job.seed) ? job.seed : LOCAL_REFERENCE_SEED;
  const out = await nextFree(job.folder, `shot-${String((job.shotIndex ?? 0) + 1).padStart(2, '0')}-h3-local`);
  await mkdir(out, { recursive: true });

  emit({ stage: 'preparing', seconds: 0 });
  let control;
  if (controlMode === 'depth' && depthVideo) {
    control = join(out, 'control-depth-24fps.mp4');
    await ffmpeg([
      '-v', 'error', '-y', '-i', depthVideo,
      '-vf', `fps=${LOCAL_REFERENCE_FPS}`,
      '-frames:v', String(frames),
      '-an', '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p',
      control,
    ]);
  } else if (controlMode === 'depth') {
    const depthOut = join(out, 'depth-frames');
    await mkdir(depthOut, { recursive: true });
    await renderDepth({
      blendFile: job.blendFile,
      shotIndex: job.shotIndex ?? 0,
      out: depthOut,
      width: size.width,
      height: size.height,
      fps: LOCAL_REFERENCE_FPS,
      near: job.depthNear,
      far: job.depthFar,
    });
    if (signal?.aborted) fail('Stopped.');
    control = join(out, 'control-depth-24fps.mp4');
    await ffmpeg([
      '-v', 'error', '-y',
      '-framerate', String(LOCAL_REFERENCE_FPS),
      '-i', join(depthOut, 'depth_%05d.png'),
      '-frames:v', String(frames),
      '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p',
      control,
    ]);
  } else {
    // The preview is at the scene's frame rate; H3 runs at 24 fps, so make a 24 fps copy of the frames it will use.
    control = join(out, 'control-24fps.mp4');
    await ffmpeg(['-v', 'error', '-y', '-i', job.video, '-vf', `fps=${LOCAL_REFERENCE_FPS}`, '-frames:v', String(frames), '-an',
      '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', control]);
  }

  const tools = { fetcher, base };
  const graph = localReferenceGraph({
    control: await uploadInput(control, tools),
    pictures: await Promise.all(pictures.map((file) => uploadInput(file, tools))),
    prompt,
    width: size.width,
    height: size.height,
    length: frames,
    seed,
    prefix: `flows/local-reference/${Date.now().toString(36)}`,
    controlMode,
    strength,
    endPercent,
  });
  await preflight(graph, fetcher, base);
  emit({ stage: 'making', seconds: 0 });
  const outputs = await runGraph(graph, 'the H3 take', { fetcher, base, signal, pollMs, onTick: (seconds) => emit({ stage: 'making', seconds }) });
  const saved = outputs.save?.files?.[0];
  if (!saved) fail('H3 finished without a video. Look at the ComfyUI window for the reason.');
  const video = await downloadOutput(join(out, 'take.mp4'), viewUrl(saved, base), fetcher);
  const record = join(out, 'take.json');
  const route = controlMode === 'depth'
    ? (depthVideo
      ? 'MiniMax H3 Ref2VA + Fun ControlNet-Union 2.0 (3D Z-Depth), local'
      : 'MiniMax H3 Ref2VA + Fun ControlNet-Union 2.0 (Blender Z-Depth), local')
    : 'MiniMax H3 Ref2VA + Fun ControlNet-Union 2.0 (Canny), local';
  await writeFile(record, JSON.stringify({
    version: 1,
    route,
    controlMode,
    strength,
    endPercent,
    comfy: base,
    preview: job.video || null,
    ...(controlMode === 'depth' ? (depthVideo ? { depthFile: depthVideo } : { blendFile: job.blendFile }) : {}),
    pictures,
    roles,
    prompt,
    seed,
    frames,
    fps: LOCAL_REFERENCE_FPS,
    size: `${size.width}x${size.height}`,
    models: LOCAL_REFERENCE_MODELS,
    steps: `4, euler/simple, cfg 1, shift video 12 audio 3, Pika lite Ref2VA LoRA 1.0, control strength ${strength}, control end ${endPercent}`,
    cameraBriefIncluded: briefOptions.cameraBriefIncluded,
    muteBlockoutVideo: briefOptions.muteBlockoutVideo,
    licence: LOCAL_REFERENCE_LICENCE,
    made: new Date().toISOString(),
  }, null, 2), 'utf8');
  emit({ stage: 'done', seconds: 0 });
  return { video, record, folder: out, frames, seconds: Math.round((frames / LOCAL_REFERENCE_FPS) * 100) / 100 };
}
