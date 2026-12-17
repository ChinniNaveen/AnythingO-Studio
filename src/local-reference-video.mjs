// Make a 3D Studio shot look real on this PC, free: MiniMax H3 Ref2VA + Fun ControlNet-Union 2.0.
// The shot's motion preview becomes a Canny control video (camera, blocking, timing come from the 3D), and up to 9
// pictures (character sheets, a place still) set who is in it and how the place looks. It is the local version of
// Comfy Cloud's "3D blockout to video" example (Seedance reference-to-video), tested on Naveen's RTX 4070 on 16 Nov 2026:
// 1024x576, 107 frames (4.46 s), 4 steps, 298 s including about 100 s of reading the pictures. Knowledge base:
// ai-video/checked-comfy-cloud-3d-to-video.md and ai-video/minimax-h3-on-12gb.md. The graph below is the one that run sent.
// Plain data and helpers only, so the screen can import it and tests run without ComfyUI. Running it: electron/local-reference-run.mjs.

import { MANNEQUIN_OVERRIDE_CLAUSE, MUTED_BLOCKOUT_CLAUSE, formatCameraBriefPrompt } from './camera-brief.mjs';

export const LOCAL_REFERENCE_FPS = 24;
export const LOCAL_REFERENCE_SEED = 20261116;
export const MAX_LOCAL_PICTURES = 9;
export const DEFAULT_LOCAL_COMFY = 'http://127.0.0.1:8188';

export const LOCAL_CONTROL_MODES = Object.freeze({
  canny: Object.freeze({ label: 'Edges (Canny)' }),
  depth: Object.freeze({ label: 'Depth (3D Z-Depth)' }),
});

export const LOCAL_EARLY_STOP_DEFAULTS = Object.freeze({
  canny: Object.freeze({ strength: 0.78, endPercent: 0.65 }),
  depth: Object.freeze({ strength: 0.78, endPercent: 0.62 }),
});

export const LOCAL_STRENGTH_RANGE = Object.freeze({
  min: 0.3,
  max: 1.0,
  default: 1.0,
  step: 0.05,
});

/** Sizes that fit a 12 GB card with two pictures and the control (tested: wide 1024x576x107). */
export const LOCAL_SIZES = Object.freeze({
  wide: { width: 1024, height: 576, maxFrames: 107, label: '1024 × 576 (16:9)' },
  tall: { width: 576, height: 1024, maxFrames: 107, label: '576 × 1024 (9:16)' },
  small: { width: 832, height: 480, maxFrames: 107, label: '832 × 480 (faster, if 1024 runs out of memory)' },
});

/** The files on Naveen's PC. The control patch is the WanGP download converted to ComfyUI's layout (see the guide). */
export const LOCAL_REFERENCE_MODELS = Object.freeze({
  base: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors',
  lora: 'pika_h3_flex_turbo_4step_ref2va_lite_r32.safetensors',
  textEncoder: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
  videoVae: 'minimax_h3_video_vae_int8_convrot.safetensors',
  audioVae: 'minimax_h3_audio_vae_fp32.safetensors',
  control: 'MiniMax-H3-Fun-Control-Union-2.0-pruned_rank8_int8_comfy.safetensors',
});

export const LOCAL_REFERENCE_LICENCE = 'MiniMax H3 Community License: not for use in the EU, UK, US or South Korea; '
  + 'a product that uses it must say "MiniMax H3"; no training other models on its videos. Fun ControlNet-Union: Apache 2.0. '
  + 'Your pictures keep their own licences.';

const fail = (message) => { throw new Error(message); };
const words = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/** Validates local ControlNet guide mode ('canny' | 'depth'), strength ([0.1, 1.5]), and endPercent ([0.2, 1.0]). */
export function validateLocalControl({
  controlMode = 'canny',
  strength = LOCAL_STRENGTH_RANGE.default,
  endPercent = 1.0,
} = {}) {
  if (!Object.hasOwn(LOCAL_CONTROL_MODES, controlMode)) {
    fail('Control guide must be "canny" or "depth".');
  }
  if (typeof strength !== 'number' || !Number.isFinite(strength) || strength < 0.1 || strength > 1.5) {
    fail('Control strength must be a finite number between 0.1 and 1.5.');
  }
  if (typeof endPercent !== 'number' || !Number.isFinite(endPercent) || endPercent < 0.2 || endPercent > 1.0) {
    fail('Control end must be a finite number between 0.2 and 1.0.');
  }
  return { controlMode, strength, endPercent };
}

/** H3 lengths are 17k+5 frames (73, 90, 107, 124…). The longest that fits the shot and the size, at least 22. */
export function localFrames(seconds, maxFrames = LOCAL_SIZES.wide.maxFrames) {
  const available = Math.floor((Number(seconds) || 0) * LOCAL_REFERENCE_FPS + 1e-6);
  const cap = Math.min(available, maxFrames);
  if (cap < 22) fail('The shot is too short: H3 needs at least 22 frames (about 1 s).');
  return Math.floor((cap - 5) / 17) * 17 + 5;
}

/** The default line for each picture, by place in the list. */
export const pictureRoleHint = (index) => index === 0 ? 'the main character: face, hair and clothes'
  : index === 1 ? 'the place and colours' : 'another person or prop in the shot';

function resolveBriefText(cameraBrief) {
  if (!cameraBrief) return '';
  if (typeof cameraBrief === 'string') return cameraBrief.trim();
  return String(cameraBrief.promptBlock || cameraBrief.text || formatCameraBriefPrompt(cameraBrief) || '').trim();
}

function hasMuteGuidance(text) {
  return /mute.*blockout|muted.*reference/i.test(String(text || ''));
}

/**
 * The prompt H3 gets: a References line naming each picture as <Picture N>, then the shot's own words.
 * roles[i] says what picture i is ("Surya: young Indian man, wavy black hair, black hoodie").
 * Optional `cameraBrief` (object from buildCameraBrief or string) and `muteBlockoutVideo` / `hasSeparateAudio`
 * append timed camera blocking and muted-blockout guidance while keeping omitted calls 100% backwards-compatible.
 */
export function localPrompt({ prompt, roles = [], cameraBrief = null, muteBlockoutVideo, hasSeparateAudio = false, controlMode = 'canny' }) {
  validateLocalControl({ controlMode });
  const text = String(prompt ?? '').trim();
  if (!text) fail('Write what the shot shows first.');
  const named = roles.map((role, i) => `<Picture ${i + 1}> is ${words(role) || pictureRoleHint(i)}.`);
  const keep = roles.length ? ` Faces, hair, clothes and the place stay exactly as in the pictures.` : '';
  const briefText = resolveBriefText(cameraBrief);
  const shouldMute = muteBlockoutVideo !== undefined
    ? Boolean(muteBlockoutVideo)
    : Boolean(cameraBrief?.muteBlockoutVideo || hasSeparateAudio);
  const muteLine = shouldMute && !hasMuteGuidance(briefText) ? MUTED_BLOCKOUT_CLAUSE : '';
  const controlGuidance = controlMode === 'depth'
    ? 'Follow the motion, camera, blocking, 3D depth (white is near, black is far) and timing of the control video exactly.'
    : 'Follow the motion, camera, blocking and timing of the control video exactly.';
  const base = `References: ${named.join(' ')}${named.length ? ' ' : ''}${controlGuidance}${keep}\n${text}`;
  return [base, muteLine, briefText].filter(Boolean).join('\n');
}

/** The section layout that worked (Comfy Cloud's example and the 16 Nov bridge test), filled from the shot. */
export function promptSections({ action = '', camera = '', movement = '', seconds = 4.5, cameraBrief = null, muteBlockoutVideo, hasSeparateAudio = false } = {}) {
  const briefObj = cameraBrief && typeof cameraBrief === 'object' ? cameraBrief : null;
  const briefStr = typeof cameraBrief === 'string' ? cameraBrief.trim() : '';
  const shouldMute = muteBlockoutVideo !== undefined
    ? Boolean(muteBlockoutVideo)
    : Boolean(briefObj?.muteBlockoutVideo || hasSeparateAudio);

  const third = Math.round((Number(seconds) || 4.5) / 3 * 10) / 10;
  const t = (n) => String(Math.round(third * n * 10) / 10);
  const timelineLine = briefObj?.segments?.length
    ? `Timeline: ${briefObj.segments.map((seg) => `${seg.timestamp}: ${seg.shotSize} ${seg.lensMm}mm ${seg.cameraHeight}, ${seg.pace} ${seg.moveType}${seg.subjectBearing ? ` (${seg.subjectBearing})` : ''}`).join('; ')}.`
    : `Timeline: 0-${t(1)}s: already moving at the first frame, … ${t(1)}-${t(2)}s: … ${t(2)}-${t(3)}s: …, still moving at the last frame.`;
  const cameraLine = briefObj?.shotSummary
    ? `Camera: ${[words(camera), words(movement), briefObj.shotSummary].filter(Boolean).join(', ')}, as in the control video.`
    : `Camera: ${[words(camera), words(movement)].filter(Boolean).join(', ') || 'as in the control video'}, as in the control video.`;
  const audioLine = shouldMute
    ? `Audio: ${MUTED_BLOCKOUT_CLAUSE}`
    : 'Audio: the sounds of the place and the action. No music.';
  const consistencyLine = briefObj?.metadata?.hasActors
    ? `Consistency: the same people for the whole shot, faces stay as in the pictures, no morphing, no flicker, no extra people, no text. ${MANNEQUIN_OVERRIDE_CLAUSE}`
    : 'Consistency: the same people for the whole shot, faces stay as in the pictures, no morphing, no flicker, no extra people, no text.';

  const lines = [
    `Summary: Photoreal 35mm film. ${words(action) || 'What happens in this shot.'}`,
    'Subject: who is where (left, right), what they wear, how they feel. Two arms and five fingers each.',
    timelineLine,
    cameraLine,
    'Style: photoreal, natural skin, the light and colours of the place picture.',
    audioLine,
    consistencyLine,
  ];
  if (briefStr) lines.push(briefStr);
  return lines.join('\n');
}

/**
 * The ComfyUI graph (API format) for one take. control and pictures are names in ComfyUI's input folder.
 * The control video must already be at 24 fps; the graph takes its first `length` frames, scales them, and either
 * extracts Canny edges (`controlMode === 'canny'`) or feeds the scaled Blender depth video directly (`controlMode === 'depth'`).
 */
export function localReferenceGraph({ control, pictures = [], prompt, width = 1024, height = 576, length = 107, seed = LOCAL_REFERENCE_SEED,
  prefix = 'flows/local-reference/take', models = LOCAL_REFERENCE_MODELS, controlMode = 'canny', strength = LOCAL_STRENGTH_RANGE.default, endPercent = 1 }) {
  if (!control) fail('Build the motion preview first: it is the control video.');
  if (pictures.length > MAX_LOCAL_PICTURES) fail(`H3 takes at most ${MAX_LOCAL_PICTURES} pictures.`);
  if (!Number.isInteger(length) || length < 22 || (length - 5) % 17) fail('H3 lengths are 17k+5 frames (22, 39, 56, 73, 90, 107…).');
  if (width % 32 || height % 32) fail('Width and height must be multiples of 32.');
  if (!words(prompt)) fail('Write what the shot shows first.');
  const controlConfig = validateLocalControl({ controlMode, strength, endPercent });
  const graph = {
    base: { class_type: 'UNETLoader', inputs: { unet_name: models.base, weight_dtype: 'default' } },
    lora: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['base', 0], lora_name: models.lora, strength_model: 1 } },
    shift: { class_type: 'MiniMaxH3SigmaShift', inputs: { model: ['lora', 0], shift_video: 12, shift_audio: 3 } },
    clip: { class_type: 'CLIPLoader', inputs: { clip_name: models.textEncoder, type: 'minimax', device: 'default' } },
    vae: { class_type: 'VAELoader', inputs: { vae_name: models.videoVae } },
    audioVae: { class_type: 'VAELoader', inputs: { vae_name: models.audioVae } },
    preview: { class_type: 'LoadVideo', inputs: { file: control } },
    previewFrames: { class_type: 'GetVideoComponents', inputs: { video: ['preview', 0] } },
    trimmed: { class_type: 'ImageFromBatch', inputs: { image: ['previewFrames', 0], batch_index: 0, length } },
    scaled: { class_type: 'ImageScale', inputs: { image: ['trimmed', 0], upscale_method: 'lanczos', width, height, crop: 'center' } },
    ...(controlConfig.controlMode === 'canny'
      ? { edges: { class_type: 'Canny', inputs: { image: ['scaled', 0], low_threshold: 0.15, high_threshold: 0.35 } } }
      : {}),
    patch: { class_type: 'ModelPatchLoader', inputs: { name: models.control } },
    controlled: { class_type: 'MiniMaxH3FunControlNetApply', inputs: { model: ['shift', 0], model_patch: ['patch', 0], vae: ['vae', 0],
      strength: controlConfig.strength, start_percent: 0, end_percent: controlConfig.endPercent,
      control_video: [controlConfig.controlMode === 'depth' ? 'scaled' : 'edges', 0] } },
    refs: { class_type: 'MiniMaxH3ReferenceToVideo', inputs: { clip: ['clip', 0], vae: ['vae', 0], audio_vae: ['audioVae', 0],
      prompt: String(prompt).trim(), width, height, length, ref_image_size: 'match' } },
    guider: { class_type: 'BasicGuider', inputs: { model: ['controlled', 0], conditioning: ['refs', 0] } }, // cfg 1, no negative
    noise: { class_type: 'RandomNoise', inputs: { noise_seed: seed } },
    sampler: { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    sigmas: { class_type: 'BasicScheduler', inputs: { model: ['controlled', 0], scheduler: 'simple', steps: 4, denoise: 1 } },
    sample: { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['noise', 0], guider: ['guider', 0], sampler: ['sampler', 0],
      sigmas: ['sigmas', 0], latent_image: ['refs', 1] } },
    decode: { class_type: 'VAEDecode', inputs: { samples: ['sample', 0], vae: ['vae', 0] } },
    decodeAudio: { class_type: 'VAEDecodeAudio', inputs: { samples: ['sample', 0], vae: ['audioVae', 0] } },
    video: { class_type: 'CreateVideo', inputs: { images: ['decode', 0], audio: ['decodeAudio', 0], fps: LOCAL_REFERENCE_FPS } },
    save: { class_type: 'SaveVideo', inputs: { video: ['video', 0], filename_prefix: prefix, format: 'mp4', codec: 'h264' } },
  };
  pictures.forEach((name, i) => {
    graph[`picture${i + 1}`] = { class_type: 'LoadImage', inputs: { image: name } };
    graph.refs.inputs[`ref_images.ref_image_${i}`] = [`picture${i + 1}`, 0]; // <Picture i+1> in the prompt
  });
  return graph;
}

/** Only this PC's own ComfyUI: http://127.0.0.1 or localhost, any port (the H3 ComfyUI may run on 8189). */
export function localComfyAddress(text) {
  const value = String(text || DEFAULT_LOCAL_COMFY).trim().replace(/\/+$/, '');
  let url;
  try { url = new URL(value); } catch { fail('Write the ComfyUI address like http://127.0.0.1:8188.'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.pathname !== '/' || url.search) {
    fail('Use the ComfyUI on this PC, like http://127.0.0.1:8188 or :8189.');
  }
  return `http://${url.host}`;
}
