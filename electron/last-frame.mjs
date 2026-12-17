// Takes the real last frame out of a kept clip (issue #111), so a shot that continues it can start from exactly that
// picture. Wan eases out, so the very last frame can be soft: the least blurred of the last 6 is kept (ffmpeg
// blurdetect). The frame is saved full size as a PNG beside the clip, <clip>-last.png, and never overwrites the clip.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBlur, sharpestFrame } from '../src/continuity.mjs';
import { classifyFrameDrift, parseFfmpegSsim } from '../src/fl2va-graph.mjs';
import { escapeFfmpegFilterPath, safeRename } from './safe-fs.mjs';

export const lastFrameFile = (video) => `${String(video).replace(/\.[^.\\/]+$/, '')}-last.png`;

const run = (ffmpeg, args) => new Promise((resolve, reject) => execFile(ffmpeg, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, _out, stderr) => (error ? reject(new Error(String(stderr || error.message).trim().split(/\r?\n/).slice(-2).join(' '))) : resolve(String(stderr)))));

/** { file, frame, of, blur, sharpness } — frame is the index from the end (0 = the very last). */
export async function saveLastFrame(video, { ffmpeg = 'ffmpeg', keep = 6, seconds = 1.2 } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'studio-last-frame-'));
  try {
    const meta = join(folder, 'blur.txt');
    // The metadata file path goes inside a filter string, where \, : and ' have meanings.
    const metaArg = escapeFfmpegFilterPath(meta);
    let sharpness = 'blurdetect';
    try {
      await run(ffmpeg, ['-v', 'error', '-y', '-sseof', `-${seconds}`, '-i', video, '-vf', `blurdetect,metadata=mode=print:file=${metaArg}`, '-fps_mode', 'passthrough', join(folder, 'f-%04d.png')]);
    } catch {
      // An ffmpeg without blurdetect still gives the frames; then the very last one is kept.
      sharpness = 'last';
      await run(ffmpeg, ['-v', 'error', '-y', '-sseof', `-${seconds}`, '-i', video, '-fps_mode', 'passthrough', join(folder, 'f-%04d.png')]);
    }
    const frames = (await readdir(folder)).filter((f) => /^f-\d+\.png$/.test(f)).sort();
    if (!frames.length) throw new Error('No frames could be read from the end of the clip.');
    const blur = sharpness === 'blurdetect' ? readBlur(await readFile(meta, 'utf8').catch(() => '')).slice(-frames.length) : [];
    const values = blur.length === frames.length ? blur : frames.map(() => NaN);
    const index = sharpestFrame(values, keep);
    const file = lastFrameFile(video);
    const part = `${file}.${randomUUID()}.part`;
    try {
      await copyFile(join(folder, frames[index]), part);
      await safeRename(part, file);
    } catch (error) {
      await rm(part, { force: true }).catch(() => {});
      throw error;
    }
    return { file, frame: frames.length - 1 - index, of: frames.length, blur: Number.isFinite(values[index]) ? values[index] : null, sharpness };
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Fast CPU FFmpeg SSIM comparison between frame 0 of `video` and `firstFrame`.
 * Scales frame 0 to match `firstFrame` via `scale2ref` so aspect/resolution differences never break SSIM.
 * Returns `{ ssim, drift, warning }`.
 */
export async function checkFrameZeroDrift(video, firstFrame, { ffmpeg = 'ffmpeg' } = {}) {
  const videoPath = String(video || '').trim();
  const refPath = String(firstFrame || '').trim();
  if (!videoPath || !refPath) {
    const drift = classifyFrameDrift(null);
    return { ssim: null, drift, warning: '' };
  }
  const stderr = await run(ffmpeg, [
    '-hide_banner',
    '-v', 'info',
    // The still is looped so it can't run out before the video's first frame arrives: without it, ffmpeg sometimes
    // ended the graph with no frame compared and the check said "not measured" (bug hunt 25 Nov 2026).
    '-loop', '1', '-i', refPath,
    '-i', videoPath,
    '-lavfi', '[1:v]select=eq(n\\,0),setpts=PTS-STARTPTS[v0];[v0][0:v]scale2ref[v0s][ref];[v0s][ref]ssim',
    '-frames:v', '1',
    '-f', 'null',
    '-',
  ]);
  const ssim = parseFfmpegSsim(stderr);
  const drift = classifyFrameDrift(ssim);
  return { ssim, drift, warning: drift.suggestRemake ? drift.message : '' };
}
