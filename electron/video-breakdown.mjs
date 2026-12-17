// Reference video pacing analyzer & contact sheet generator (Track 2A).
// Runs in Electron/Node main process; validates paths safely via safe-fs.mjs and delegates pacing math to src/video-breakdown.mjs.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isUncPath, safeRename } from './safe-fs.mjs';
import { buildPacingBreakdown, clampSceneThreshold, parseSceneShowinfo } from '../src/video-breakdown.mjs';

export const ALLOWED_VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v']);

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const isAbortError = (error, signal) => Boolean(
  signal?.aborted || error?.name === 'AbortError' || error?.code === 'ABORT_ERR',
);

const createAbortError = () => Object.assign(new Error('Video analysis was cancelled.'), {
  name: 'AbortError',
  code: 'ABORT_ERR',
});

async function isFile(candidate) {
  if (!candidate) return false;
  try {
    return (await stat(candidate)).isFile();
  } catch {
    return false;
  }
}

async function resolveToolBinary(kind) {
  const exe = process.platform === 'win32' ? `${kind}.exe` : kind;
  const staticPkg = kind === 'ffmpeg' ? 'ffmpeg-static' : 'ffprobe-static';
  const staticSubpath = kind === 'ffmpeg'
    ? path.join('ffmpeg-static', exe)
    : path.join('ffprobe-static', 'bin', process.platform, process.arch, exe);

  const candidates = [];
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'tools', exe));
    candidates.push(path.join(process.resourcesPath, 'media-runtime', 'node_modules', staticSubpath));
  }
  candidates.push(path.join(REPO_ROOT, '.tools', 'media-runtime', 'node_modules', staticSubpath));
  candidates.push(path.join(REPO_ROOT, 'node_modules', staticSubpath));

  for (const candidate of candidates) {
    if (await isFile(candidate)) return candidate;
  }

  try {
    const mod = await import(staticPkg);
    const resolved = kind === 'ffmpeg' ? mod?.default : (mod?.default?.path || mod?.path);
    if (await isFile(resolved)) return resolved;
  } catch {
    // Fall back to executable on PATH.
  }

  return kind;
}

function runExec(program, args, { signal, maxBuffer = 32 * 1024 * 1024 } = {}) {
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise((resolve, reject) => {
    execFile(program, args, { windowsHide: true, maxBuffer, signal }, (error, stdout, stderr) => {
      if (error) {
        if (isAbortError(error, signal)) {
          reject(createAbortError());
          return;
        }
        const tail = String(stderr || error.message || '').trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 320);
        reject(new Error(tail || `Could not run ${path.basename(String(program))}.`));
        return;
      }
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

async function probeDurationSeconds(ffprobe, filePath, signal) {
  const { stdout } = await runExec(ffprobe, [
    '-v', 'error',
    '-show_format',
    '-show_streams',
    '-of', 'json',
    filePath,
  ], { signal, maxBuffer: 4 * 1024 * 1024 });

  let probe;
  try {
    probe = JSON.parse(stdout);
  } catch {
    throw new Error('Could not read video metadata from that file.');
  }

  const streams = Array.isArray(probe?.streams) ? probe.streams : [];
  const videoStream = streams.find((s) => s?.codec_type === 'video' && !s?.disposition?.attached_pic);
  if (!videoStream) {
    throw new Error('No usable video stream was found in that file.');
  }

  const streamDuration = Number(videoStream.duration);
  const formatDuration = Number(probe?.format?.duration);
  const duration = Number.isFinite(streamDuration) && streamDuration > 0
    ? streamDuration
    : (Number.isFinite(formatDuration) && formatDuration > 0 ? formatDuration : 0);

  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Could not determine the video duration.');
  }
  return duration;
}

async function generateContactSheet({ ffmpeg, filePath, outDir, duration, maxThumbs, signal }) {
  if (outDir && isUncPath(outDir)) return '';
  let partPath = '';
  try {
    const targetDir = outDir
      ? path.resolve(String(outDir))
      : await mkdtemp(path.join(os.tmpdir(), 'studio-video-breakdown-'));

    await mkdir(targetDir, { recursive: true });
    const sheetPath = path.join(targetDir, 'contact-sheet.png');
    partPath = path.join(targetDir, `contact-sheet.${randomUUID()}.part.png`);

    const thumbCap = Math.max(1, Math.min(64, Math.floor(Number(maxThumbs) || 16)));
    const cols = Math.min(4, thumbCap);
    const rows = Math.max(1, Math.ceil(thumbCap / cols));
    const sampleFps = Number((thumbCap / Math.max(0.2, duration)).toFixed(6));

    await runExec(ffmpeg, [
      '-hide_banner',
      '-v', 'error',
      '-y',
      '-i', filePath,
      '-vf', `fps=${sampleFps},scale=320:-1,tile=${cols}x${rows}`,
      '-frames:v', '1',
      partPath,
    ], { signal, maxBuffer: 16 * 1024 * 1024 });

    const info = await stat(partPath);
    if (!info.isFile() || info.size <= 0) {
      await rm(partPath, { force: true }).catch(() => {});
      return '';
    }
    await safeRename(partPath, sheetPath);
    return sheetPath;
  } catch (error) {
    if (partPath) await rm(partPath, { force: true }).catch(() => {});
    if (isAbortError(error, signal)) throw error;
    return '';
  }
}

/**
 * Analyzes a local reference video: validates path & extension, probes duration via ffprobe,
 * detects scene cuts via ffmpeg showinfo, computes pacing breakdown, and generates a tiled contact sheet PNG.
 */
export async function analyzeReferenceVideo(
  filePath,
  { ffmpeg, ffprobe, outDir, threshold = 0.35, maxThumbs = 16, signal } = {},
) {
  if (signal?.aborted) throw createAbortError();
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('Choose a reference video file first.');
  }
  if (filePath.includes('\0')) {
    throw new Error('That video file path is not valid.');
  }
  if (isUncPath(filePath)) {
    throw new Error('Network paths cannot be analyzed here. Copy the video to this computer first.');
  }

  const ext = path.extname(filePath).toLowerCase();
  if (!ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
    throw new Error('Choose a supported video file (.mp4, .mov, .mkv, .webm, .avi, or .m4v).');
  }

  const resolvedPath = path.resolve(filePath);
  if (isUncPath(resolvedPath)) {
    throw new Error('Network paths cannot be analyzed here. Copy the video to this computer first.');
  }

  let fileInfo;
  try {
    fileInfo = await stat(resolvedPath);
  } catch {
    throw new Error('That video file could not be found.');
  }
  if (!fileInfo.isFile() || fileInfo.size <= 0) {
    throw new Error('That video file is empty or cannot be opened as a file.');
  }

  const [ffmpegBin, ffprobeBin] = await Promise.all([
    ffmpeg ? Promise.resolve(ffmpeg) : resolveToolBinary('ffmpeg'),
    ffprobe ? Promise.resolve(ffprobe) : resolveToolBinary('ffprobe'),
  ]);

  const duration = await probeDurationSeconds(ffprobeBin, resolvedPath, signal);

  const safeThreshold = clampSceneThreshold(threshold);
  const { stderr } = await runExec(ffmpegBin, [
    '-hide_banner',
    '-v', 'info',
    '-i', resolvedPath,
    '-vf', `select='gt(scene,${safeThreshold})',showinfo`,
    '-an',
    '-f', 'null',
    '-',
  ], { signal });

  const cuts = parseSceneShowinfo(stderr);
  const breakdown = buildPacingBreakdown({
    cuts,
    duration,
    fileName: path.basename(resolvedPath),
  });

  let contactSheet = '';
  try {
    contactSheet = await generateContactSheet({
      ffmpeg: ffmpegBin,
      filePath: resolvedPath,
      outDir,
      duration,
      maxThumbs,
      signal,
    });
  } catch (error) {
    if (isAbortError(error, signal)) throw error;
    contactSheet = '';
  }

  return {
    ...breakdown,
    contactSheet,
    file: filePath,
  };
}
