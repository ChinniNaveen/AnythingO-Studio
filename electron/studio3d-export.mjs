// Zero-copy binary Uint8Array -> FFmpeg stdin streaming encoder for 3D Studio exports.
// Eliminates synchronous canvas.toDataURL('image/png'), base64 IPC inflation, and temp PNG disk writes.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { isUncPath } from './safe-fs.mjs';

export const ALLOWED_EXPORT_CODECS = Object.freeze([
  'libx264',
  'libx265',
  'h264_nvenc',
  'h264_amf',
  'h264_qsv',
  'libvpx-vp9',
  'prores_ks',
]);

export const ALLOWED_EXPORT_MODES = Object.freeze(['rgba', 'png']);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_DIMENSION = 7680;
const MIN_DIMENSION = 16;
const MAX_PNG_BYTES = 32 * 1024 * 1024;

function clampInt(value, min, max, label) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`${label} must be between ${min} and ${max}.`);
  }
  return n;
}

/** Normalize any TypedArray / Buffer / ArrayBuffer payload to a zero-copy Buffer view. */
export function toZeroCopyBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (ArrayBuffer.isView(bytes)) {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  if (bytes instanceof ArrayBuffer) {
    return Buffer.from(bytes);
  }
  throw new Error('Frame bytes must be a Uint8Array, Buffer, or ArrayBuffer.');
}

/** Build deterministic FFmpeg pipe:0 arguments for raw RGBA or PNG byte streaming. */
export function buildStudio3dExportArgs({
  outPath,
  width,
  height,
  fps = 24,
  codec = 'libx264',
  mode = 'rgba',
  crf = 18,
  preset = 'medium',
  vflip = true,
} = {}) {
  const out = String(outPath || '').trim();
  if (!out || !path.isAbsolute(out) || isUncPath(out)) {
    throw new Error('Export output path must be a local absolute path.');
  }
  const w = clampInt(width, MIN_DIMENSION, MAX_DIMENSION, 'Width');
  const h = clampInt(height, MIN_DIMENSION, MAX_DIMENSION, 'Height');
  const rate = clampInt(fps, 1, 120, 'FPS');
  const format = String(mode || 'rgba').toLowerCase();
  if (!ALLOWED_EXPORT_MODES.includes(format)) {
    throw new Error(`Unsupported 3D export mode "${mode}". Use "rgba" or "png".`);
  }
  const encoder = ALLOWED_EXPORT_CODECS.includes(String(codec || 'libx264')) ? String(codec || 'libx264') : 'libx264';
  const quality = clampInt(crf ?? 18, 0, 51, 'CRF');
  const safePreset = /^(ultrafast|superfast|veryfast|faster|fast|medium|slow|slower|veryslow|p[1-7])$/i.test(String(preset || 'medium'))
    ? String(preset || 'medium')
    : 'medium';

  const inputArgs = format === 'rgba'
    ? ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(rate), '-i', 'pipe:0']
    : ['-f', 'image2pipe', '-vcodec', 'png', '-r', String(rate), '-i', 'pipe:0'];

  const vfSteps = [];
  if (format === 'rgba' && vflip !== false) vfSteps.push('vflip');
  vfSteps.push('scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1');

  const codecArgs = [];
  if (encoder === 'libx264' || encoder === 'libx265') {
    codecArgs.push('-c:v', encoder, '-preset', safePreset, '-crf', String(quality), '-pix_fmt', 'yuv420p');
  } else if (encoder === 'libvpx-vp9') {
    codecArgs.push('-c:v', encoder, '-b:v', '0', '-crf', String(quality), '-row-mt', '1', '-pix_fmt', 'yuv420p');
  } else if (encoder === 'prores_ks') {
    codecArgs.push('-c:v', encoder, '-profile:v', '3', '-pix_fmt', 'yuv422p10le');
  } else {
    codecArgs.push('-c:v', encoder, '-pix_fmt', 'yuv420p');
  }

  const isMp4 = /\.(mp4|m4v|mov)$/i.test(out);
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    ...inputArgs,
    '-vf',
    vfSteps.join(','),
    ...codecArgs,
    '-map_metadata',
    '-1',
    '-map_chapters',
    '-1',
    '-fflags',
    '+bitexact',
    ...(isMp4 ? ['-movflags', '+faststart'] : []),
    out,
  ];
}

function writeWithBackpressure(stdin, buffer, session) {
  if (session.aborted) return Promise.reject(new Error('3D export was aborted.'));
  if (session.exited) {
    return Promise.reject(new Error(`FFmpeg exited early: ${session.stderr.trim() || `code ${session.exitCode}`}`));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      stdin.off('drain', onDrain);
      stdin.off('error', onError);
      session.child.off('close', onClose);
    };
    const done = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve();
    };
    const onDrain = () => done();
    const onError = (err) => done(new Error(`FFmpeg pipe write failed: ${err?.message || err}${session.stderr ? ` (${session.stderr.trim().slice(-240)})` : ''}`));
    const onClose = (code) => {
      if (!settled) done(new Error(`FFmpeg closed before frame completed (code ${code}): ${session.stderr.trim().slice(-240)}`));
    };
    stdin.once('error', onError);
    session.child.once('close', onClose);
    const ok = stdin.write(buffer, (err) => {
      if (err) onError(err);
      else if (ok) done();
    });
    if (!ok) {
      stdin.once('drain', onDrain);
    }
  });
}

/**
 * Manages active streaming 3D export sessions piping binary Uint8Array frames straight into FFmpeg stdin.
 * Zero temp PNG files are written to disk.
 */
export function createStudio3dExporter({ getFfmpegPath, spawnFn = spawn } = {}) {
  const sessions = new Map();

  async function start(options = {}) {
    const outPath = path.resolve(String(options.outPath || '').trim());
    const width = clampInt(options.width, MIN_DIMENSION, MAX_DIMENSION, 'Width');
    const height = clampInt(options.height, MIN_DIMENSION, MAX_DIMENSION, 'Height');
    const fps = clampInt(options.fps ?? 24, 1, 120, 'FPS');
    const mode = String(options.mode || 'rgba').toLowerCase();
    const codec = ALLOWED_EXPORT_CODECS.includes(String(options.codec || 'libx264')) ? String(options.codec || 'libx264') : 'libx264';
    const vflip = options.vflip !== false;

    const args = buildStudio3dExportArgs({
      outPath,
      width,
      height,
      fps,
      codec,
      mode,
      crf: options.crf ?? 18,
      preset: options.preset || 'medium',
      vflip,
    });
    await mkdir(path.dirname(outPath), { recursive: true });
    const ffmpegBin = typeof getFfmpegPath === 'function' ? await getFfmpegPath() : String(getFfmpegPath || 'ffmpeg');
    const child = spawnFn(ffmpegBin, args, {
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'pipe'],
    });

    const sessionId = randomUUID();
    const session = {
      sessionId,
      outPath,
      width,
      height,
      fps,
      codec,
      mode,
      expectedRgbaBytes: width * height * 4,
      child,
      frames: 0,
      bytesWritten: 0,
      startedAt: Date.now(),
      stderr: '',
      aborted: false,
      finished: false,
      exited: false,
      exitCode: null,
      writeQueue: Promise.resolve(),
      donePromise: null,
    };

    child.stderr?.on('data', (chunk) => {
      session.stderr = `${session.stderr}${chunk.toString('utf8')}`.slice(-4096);
    });
    child.stdin?.on('error', () => { /* handled in writeWithBackpressure / finish */ });

    session.donePromise = new Promise((resolve, reject) => {
      child.once('error', (err) => {
        session.exited = true;
        reject(new Error(`Could not start FFmpeg for 3D export: ${err?.message || err}`));
      });
      child.once('close', (code) => {
        session.exited = true;
        session.exitCode = code;
        if (session.aborted) {
          resolve({ aborted: true, code });
        } else if (code === 0) {
          resolve({ aborted: false, code: 0 });
        } else {
          reject(new Error(`FFmpeg 3D export failed (code ${code}): ${session.stderr.trim().split('\n').pop()?.slice(0, 300) || 'unknown error'}`));
        }
      });
    });
    // Prevent unhandled rejection if child exits before finish() awaits donePromise.
    session.donePromise.catch(() => {});

    sessions.set(sessionId, session);
    return { sessionId, outPath, width, height, fps, codec, format: mode };
  }

  async function writeFrame({ sessionId, frameIndex, bytes, format } = {}) {
    const session = sessions.get(String(sessionId || ''));
    if (!session || session.aborted || session.finished) {
      throw new Error('3D export session is not active.');
    }
    const mode = String(format || session.mode).toLowerCase();
    if (mode !== session.mode) {
      throw new Error(`Frame format "${mode}" does not match session mode "${session.mode}".`);
    }
    const buf = toZeroCopyBuffer(bytes);
    if (mode === 'rgba') {
      if (buf.byteLength !== session.expectedRgbaBytes) {
        throw new Error(`RGBA frame byte length (${buf.byteLength}) does not match ${session.width}x${session.height}x4 (${session.expectedRgbaBytes}).`);
      }
    } else if (mode === 'png') {
      if (buf.byteLength < 8 || buf.byteLength > MAX_PNG_BYTES || !buf.subarray(0, 8).equals(PNG_MAGIC)) {
        throw new Error('Invalid PNG frame bytes.');
      }
    }

    const idx = Number.isInteger(frameIndex) ? frameIndex : session.frames;
    const task = session.writeQueue.then(async () => {
      await writeWithBackpressure(session.child.stdin, buf, session);
      session.frames += 1;
      session.bytesWritten += buf.byteLength;
      return { ok: true, frameIndex: idx, bytesWritten: buf.byteLength };
    });
    session.writeQueue = task.catch(() => {});
    return task;
  }

  async function finish({ sessionId } = {}) {
    const session = sessions.get(String(sessionId || ''));
    if (!session) throw new Error('3D export session not found.');
    if (session.aborted) throw new Error('3D export was aborted.');
    session.finished = true;
    try {
      await session.writeQueue;
      if (session.frames <= 0) {
        throw new Error('No frames were sent to the 3D export session.');
      }
      if (!session.child.stdin.writableEnded) {
        session.child.stdin.end();
      }
      await session.donePromise;
      const info = await stat(session.outPath);
      if (!info.size) throw new Error('3D export produced an empty video file.');
      return {
        ok: true,
        outPath: session.outPath,
        frames: session.frames,
        elapsedMs: Math.max(1, Date.now() - session.startedAt),
        bytes: info.size,
      };
    } catch (error) {
      try { session.child.kill(); } catch {}
      await rm(session.outPath, { force: true }).catch(() => {});
      throw error;
    } finally {
      sessions.delete(session.sessionId);
    }
  }

  async function abort({ sessionId } = {}) {
    const session = sessions.get(String(sessionId || ''));
    if (!session) return { ok: true };
    session.aborted = true;
    sessions.delete(session.sessionId);
    try { session.child.stdin?.destroy(); } catch {}
    try { session.child.kill(); } catch {}
    await session.donePromise.catch(() => {});
    await rm(session.outPath, { force: true }).catch(() => {});
    return { ok: true };
  }

  function abortAll() {
    for (const session of [...sessions.values()]) {
      session.aborted = true;
      sessions.delete(session.sessionId);
      try { session.child.stdin?.destroy(); } catch {}
      try { session.child.kill(); } catch {}
    }
  }

  return {
    start,
    writeFrame,
    finish,
    abort,
    abortAll,
    activeCount: () => sessions.size,
  };
}
