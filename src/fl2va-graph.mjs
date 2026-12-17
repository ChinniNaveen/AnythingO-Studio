// MiniMax H3 FL2VA (First+Last frame to Video + Audio) ComfyUI graph builder and FFmpeg SSIM frame-0 drift checker.
// Pure ESM module: reuses TALK_H3_MODELS and H3 sizing from src/talk-h3.mjs with zero duplicated model filenames.
import { TALK_H3_FPS, TALK_H3_MAX_FRAMES, TALK_H3_MODELS, talkH3Size } from './talk-h3.mjs';

export const FL2VA_FPS = TALK_H3_FPS;
export const FL2VA_MODELS = TALK_H3_MODELS;
export const FL2VA_MIN_FRAMES = 22;
export const FL2VA_MAX_FRAMES = TALK_H3_MAX_FRAMES;
export const PIH3_ADAPTER = 'pi_h3_1_5/pi_h3_1_5_4step_adapter.safetensors';
export const PIH3_CINEMA_FILTER = 'cas=strength=0.28,noise=c0s=6:c0f=t+u:c1s=2:c1f=t+u';

export const FRAME_DRIFT_THRESHOLDS = Object.freeze({
  ok: 0.90,
  mild: 0.80,
});

/**
 * Convert requested clip length in seconds to a valid 17k+5 H3 frame count clamped to [22, 141].
 */
export function fl2vaFrames(seconds) {
  const sec = Number(seconds);
  if (!Number.isFinite(sec) || sec <= 0) return FL2VA_MIN_FRAMES;
  const rawFrames = Math.ceil(sec * FL2VA_FPS - 1e-6);
  const k = Math.max(1, Math.ceil((rawFrames - 5) / 17));
  const snapped = k * 17 + 5;
  return Math.max(FL2VA_MIN_FRAMES, Math.min(FL2VA_MAX_FRAMES, snapped));
}

/** Validated H3 video dimensions (multiples of 32 for 12 GB VRAM). */
export function fl2vaSize(shape) {
  return talkH3Size(shape === 'vertical' ? 'tall' : shape);
}

/** Native HD dimensions for pi-H3 1.5 (multiples of 32, proven sharp eyes on 12 GB VRAM). */
export function pih3Size(shape) {
  return shape === 'tall' || shape === 'vertical' ? { width: 736, height: 1280 } : { width: 1280, height: 736 };
}

/**
 * Build an API-format ComfyUI graph for MiniMax H3 first-frame (or first+last frame) video + native audio generation.
 * `firstFrame` and optional `lastFrame` are filenames inside ComfyUI's input directory.
 */
export function buildFl2vaGraph({
  firstFrame,
  lastFrame = '',
  prompt = '',
  width = 1024,
  height = 576,
  length = 107,
  seed = 20261122,
  prefix = 'flows/fl2va',
  models = FL2VA_MODELS,
} = {}) {
  const first = String(firstFrame || '').trim();
  const last = String(lastFrame || '').trim();
  if (!first) throw new Error('Choose a first frame image first.');

  if (!Number.isInteger(length) || length < FL2VA_MIN_FRAMES || length > FL2VA_MAX_FRAMES || (length - 5) % 17 !== 0) {
    throw new Error(`H3 FL2VA lengths must satisfy 17k+5 frames (${FL2VA_MIN_FRAMES} to ${FL2VA_MAX_FRAMES}).`);
  }

  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  if (!(w >= 256 && h >= 256) || w % 32 !== 0 || h % 32 !== 0) {
    throw new Error('H3 FL2VA width and height must be multiples of 32 (at least 256).');
  }

  const noiseSeed = Number.isFinite(Number(seed)) ? Math.trunc(Number(seed)) : 20261122;
  const i2vInputs = {
    clip: ['4', 0],
    vae: ['5', 0],
    prompt: String(prompt || '').trim(),
    width: w,
    height: h,
    length,
    first_frame: ['7', 0],
  };
  if (last) i2vInputs.last_frame = ['8', 0];

  const graph = {
    1: { class_type: 'UNETLoader', inputs: { unet_name: models.base, weight_dtype: 'default' } },
    2: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['1', 0], lora_name: models.lora, strength_model: 1 } },
    3: { class_type: 'MiniMaxH3SigmaShift', inputs: { model: ['2', 0], shift_video: 6, shift_audio: 3 } },
    4: { class_type: 'CLIPLoader', inputs: { clip_name: models.textEncoder, type: 'minimax', device: 'default' } },
    5: { class_type: 'VAELoader', inputs: { vae_name: models.videoVae } },
    6: { class_type: 'VAELoader', inputs: { vae_name: models.audioVae } },
    7: { class_type: 'LoadImage', inputs: { image: first } },
    ...(last ? { 8: { class_type: 'LoadImage', inputs: { image: last } } } : {}),
    9: { class_type: 'MiniMaxH3ImageToVideo', inputs: i2vInputs },
    10: { class_type: 'BasicGuider', inputs: { model: ['3', 0], conditioning: ['9', 0] } },
    11: { class_type: 'RandomNoise', inputs: { noise_seed: noiseSeed } },
    12: { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    13: { class_type: 'BasicScheduler', inputs: { model: ['3', 0], scheduler: 'simple', steps: 4, denoise: 1 } },
    14: {
      class_type: 'SamplerCustomAdvanced',
      inputs: { noise: ['11', 0], guider: ['10', 0], sampler: ['12', 0], sigmas: ['13', 0], latent_image: ['9', 1] },
    },
    15: { class_type: 'VAEDecode', inputs: { samples: ['14', 0], vae: ['5', 0] } },
    16: { class_type: 'VAEDecodeAudio', inputs: { samples: ['14', 0], vae: ['6', 0] } },
    17: { class_type: 'CreateVideo', inputs: { images: ['15', 0], audio: ['16', 0], fps: FL2VA_FPS } },
    18: { class_type: 'SaveVideo', inputs: { video: ['17', 0], filename_prefix: String(prefix || 'flows/fl2va'), format: 'mp4', codec: 'h264' } },
  };

  return graph;
}

/**
 * Build an API-format ComfyUI graph for Native HD pi-H3 1.5 (4-step LakonLab adapter, dense attention, clean Lanczos
 * resize, shift 12/3, euler + pi-Flow Scheduler) for sharper eyes and real-time 5 s motion on 12 GB VRAM.
 */
export function buildPiH3HdGraph({
  firstFrame,
  lastFrame = '',
  prompt = '',
  width = 1280,
  height = 736,
  length = 124,
  seed = 20261122,
  prefix = 'flows/pih3-hd',
  models = FL2VA_MODELS,
  adapter = PIH3_ADAPTER,
} = {}) {
  const first = String(firstFrame || '').trim();
  const last = String(lastFrame || '').trim();
  if (!first) throw new Error('Choose a first frame image first.');

  if (!Number.isInteger(length) || length < FL2VA_MIN_FRAMES || length > FL2VA_MAX_FRAMES || (length - 5) % 17 !== 0) {
    throw new Error(`H3 FL2VA lengths must satisfy 17k+5 frames (${FL2VA_MIN_FRAMES} to ${FL2VA_MAX_FRAMES}).`);
  }

  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  if (!(w >= 256 && h >= 256) || w % 32 !== 0 || h % 32 !== 0) {
    throw new Error('H3 FL2VA width and height must be multiples of 32 (at least 256).');
  }

  const noiseSeed = Number.isFinite(Number(seed)) ? Math.trunc(Number(seed)) : 20261122;
  const i2vInputs = {
    clip: ['4', 0],
    vae: ['5', 0],
    prompt: String(prompt || '').trim(),
    width: w,
    height: h,
    length,
    first_frame: ['7s', 0],
  };
  if (last) i2vInputs.last_frame = ['8s', 0];

  return {
    1: { class_type: 'UNETLoader', inputs: { unet_name: models.base, weight_dtype: 'default' } },
    2: {
      class_type: 'Load LakonLab Adapter',
      inputs: { model: ['1', 0], adapter_name: String(adapter || PIH3_ADAPTER), adapter_strength: 1.0 },
    },
    3: { class_type: 'MiniMaxH3SigmaShift', inputs: { model: ['2', 0], shift_video: 12, shift_audio: 3 } },
    4: { class_type: 'CLIPLoader', inputs: { clip_name: models.textEncoder, type: 'minimax', device: 'default' } },
    5: { class_type: 'VAELoader', inputs: { vae_name: models.videoVae } },
    6: { class_type: 'VAELoader', inputs: { vae_name: models.audioVae } },
    7: { class_type: 'LoadImage', inputs: { image: first } },
    '7s': { class_type: 'ImageScale', inputs: { image: ['7', 0], upscale_method: 'lanczos', width: w, height: h, crop: 'center' } },
    ...(last
      ? {
          8: { class_type: 'LoadImage', inputs: { image: last } },
          '8s': { class_type: 'ImageScale', inputs: { image: ['8', 0], upscale_method: 'lanczos', width: w, height: h, crop: 'center' } },
        }
      : {}),
    9: { class_type: 'MiniMaxH3ImageToVideo', inputs: i2vInputs },
    10: { class_type: 'BasicGuider', inputs: { model: ['3', 0], conditioning: ['9', 0] } },
    11: { class_type: 'RandomNoise', inputs: { noise_seed: noiseSeed } },
    12: { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    13: {
      class_type: 'pi-Flow Scheduler',
      inputs: { model: ['3', 0], steps: 4, min_raw_t: 0.0, max_raw_t: 1.0, final_step_size_scale: 0.5 },
    },
    14: {
      class_type: 'SamplerCustomAdvanced',
      inputs: { noise: ['11', 0], guider: ['10', 0], sampler: ['12', 0], sigmas: ['13', 0], latent_image: ['9', 1] },
    },
    15: { class_type: 'VAEDecode', inputs: { samples: ['14', 0], vae: ['5', 0] } },
    16: { class_type: 'VAEDecodeAudio', inputs: { samples: ['14', 0], vae: ['6', 0] } },
    17: { class_type: 'CreateVideo', inputs: { images: ['15', 0], audio: ['16', 0], fps: FL2VA_FPS } },
    18: { class_type: 'SaveVideo', inputs: { video: ['17', 0], filename_prefix: String(prefix || 'flows/pih3-hd'), format: 'mp4', codec: 'h264' } },
  };
}

/**
 * Parse FFmpeg's `ssim` filter stderr output (`SSIM Y:... U:... V:... All:... (db)`).
 * Returns `{ y, u, v, all, db }` or `null` when no SSIM reading is present.
 */
export function parseFfmpegSsim(stderr) {
  const text = String(stderr || '');
  const full = /SSIM\s+Y:([0-9.]+)\s+\([^)]*\)\s+U:([0-9.]+)\s+\([^)]*\)\s+V:([0-9.]+)\s+\([^)]*\)\s+All:([0-9.]+)\s+\(([^)]+)\)/i.exec(text);
  if (full) {
    const dbRaw = full[5].trim().toLowerCase();
    const db = dbRaw === 'inf' ? Infinity : Number(dbRaw);
    return {
      y: Number(full[1]),
      u: Number(full[2]),
      v: Number(full[3]),
      all: Number(full[4]),
      db: Number.isFinite(db) || db === Infinity ? db : null,
    };
  }
  const allOnly = /SSIM[^\n]*All:([0-9.]+)\s*(?:\(([^)]+)\))?/i.exec(text);
  if (allOnly) {
    const all = Number(allOnly[1]);
    const dbRaw = allOnly[2]?.trim().toLowerCase();
    const db = dbRaw === 'inf' ? Infinity : (dbRaw ? Number(dbRaw) : null);
    return { y: null, u: null, v: null, all, db: Number.isFinite(db) || db === Infinity ? db : null };
  }
  return null;
}

/**
 * Classify frame-0 SSIM similarity into plain-word studio guidance (`ok`, `mild`, `drift`, or `unknown`).
 */
export function classifyFrameDrift(ssim) {
  const raw = typeof ssim === 'object' && ssim !== null ? ssim.all : ssim;
  const score = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
  if (!Number.isFinite(score)) {
    return {
      level: 'unknown',
      score: null,
      suggestRemake: false,
      message: 'Frame 0 similarity was not measured for this video.',
    };
  }
  if (score >= FRAME_DRIFT_THRESHOLDS.ok) {
    return {
      level: 'ok',
      score,
      suggestRemake: false,
      message: 'Frame 0 matches the starting picture closely.',
    };
  }
  if (score >= FRAME_DRIFT_THRESHOLDS.mild) {
    return {
      level: 'mild',
      score,
      suggestRemake: false,
      message: 'Frame 0 shifted slightly from the starting picture.',
    };
  }
  return {
    level: 'drift',
    score,
    suggestRemake: true,
    message: 'Frame 0 drifted noticeably from the starting picture. Consider remaking this shot.',
  };
}
