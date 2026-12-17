// Photoreal steps for 3D Studio: depth video -> Wan 2.2 Fun-Control, MoGe-2 measuring, and reference matching.
// The recipe is the one that made the Last Light drone shot work (knowledge base: 3d-sets/3d-to-photoreal-video.md).
// Everything here is plain data and small helpers so it can be tested without ComfyUI, Blender or a window.
// No Node imports here: the 3D Studio screen imports this file too. Running jobs is in photoreal-run.mjs.

export const COMFY = 'http://127.0.0.1:8188';
export const WAN_FPS = 16;
export const PIECE_FRAMES = 81; // 5.06 s at 16 fps, Wan's longest clip on a 12 GB card
export const DEFAULT_SEED = 1101;
export const DEFAULT_DEPTH = Object.freeze({ near: 2, far: 200 });

/** The model files on Naveen's PC (Wan graph in src/video-graph.json, Fun-Control files from the knowledge base). */
export const FUN_CONTROL_MODELS = Object.freeze({
  high: 'Wan2.2-Fun-A14B-Control_HighNoise-Q5_K_M.gguf',
  low: 'Wan2.2-Fun-A14B-Control_LowNoise-Q5_K_M.gguf',
  textEncoder: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
  vae: 'wan_2.1_vae.safetensors',
  loraHigh: 'wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors',
  loraLow: 'wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors',
});
export const MOGE_MODEL = 'moge_2_vitl_normal_fp16.safetensors';
const NEGATIVE = '色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走';

const fail = (message) => { throw new Error(message); };
const words = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const RESERVED_WIN = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
export const safe = (name) => {
  const clean = String(name ?? '').replace(/[^\w.-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 60).replace(/[.-]+$/g, '');
  if (!clean) return 'shot';
  return RESERVED_WIN.test(clean) ? clean.replace(/^([^.]+)/, '$1_') : clean;
};

/** A depth range Blender can map: near and nearer is white, far and beyond black (1/z). */
export function depthRange(input = {}) {
  const near = Number(input.near ?? DEFAULT_DEPTH.near);
  const far = Number(input.far ?? DEFAULT_DEPTH.far);
  if (!Number.isFinite(near) || !Number.isFinite(far) || near <= 0 || far <= near || far > 100000) fail('Set a depth range where 0 < near < far.');
  return { near, far };
}

/** How many 16 fps frames a shot of start..end (inclusive, at the scene rate) gives. Frame i is exactly i/16 s. */
export function depthFrameCount(start, end, sceneFps) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || end < start || !(sceneFps > 0)) fail('This shot has no frames.');
  return Math.floor(((end - start) / sceneFps) * WAN_FPS + 1e-6) + 1;
}

/**
 * Splits a depth video into Wan pieces. Each piece is 4n+1 frames, at most 81, and starts on the last frame of the one
 * before, so that frame can be passed on as the next piece's start picture. A tail of fewer than 5 frames is dropped.
 */
export function planPieces(count, size = PIECE_FRAMES) {
  if (!Number.isInteger(count) || count < 5) fail('A shot needs at least 5 depth frames (about 0.3 s).');
  const pieces = [];
  let start = 0;
  while (count - start >= 5) {
    const length = Math.min(size, Math.floor((count - start - 1) / 4) * 4 + 1);
    pieces.push({ start, length });
    if (start + length >= count) break;
    start += length - 1;
  }
  const last = pieces.at(-1);
  return { pieces, used: last.start + last.length, dropped: count - (last.start + last.length) };
}

/** The ComfyUI graph for one piece. control and reference are names in ComfyUI's input folder; start is optional. */
export function funControlGraph({ control, reference, start = '', prompt, length, seed = DEFAULT_SEED, prefix, models = FUN_CONTROL_MODELS, negative = NEGATIVE }) {
  if (!control || !reference) fail('A piece needs its depth video and the look picture.');
  if (!Number.isInteger(length) || length < 5 || length > PIECE_FRAMES || (length - 1) % 4) fail('A piece must be 4n+1 frames, from 5 to 81.');
  if (!words(prompt)) fail('Write what the shot shows first.');
  const graph = {
    clip: { class_type: 'CLIPLoader', inputs: { clip_name: models.textEncoder, type: 'wan' } },
    positive: { class_type: 'CLIPTextEncode', inputs: { clip: ['clip', 0], text: words(prompt) } },
    negative: { class_type: 'CLIPTextEncode', inputs: { clip: ['clip', 0], text: negative } },
    vae: { class_type: 'VAELoader', inputs: { vae_name: models.vae } },
    high: { class_type: 'UnetLoaderGGUF', inputs: { unet_name: models.high } },
    low: { class_type: 'UnetLoaderGGUF', inputs: { unet_name: models.low } },
    loraHigh: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['high', 0], lora_name: models.loraHigh, strength_model: 1 } },
    loraLow: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['low', 0], lora_name: models.loraLow, strength_model: 1 } },
    shiftHigh: { class_type: 'ModelSamplingSD3', inputs: { model: ['loraHigh', 0], shift: 8 } },
    shiftLow: { class_type: 'ModelSamplingSD3', inputs: { model: ['loraLow', 0], shift: 8 } },
    look: { class_type: 'LoadImage', inputs: { image: reference } },
    depth: { class_type: 'LoadVideo', inputs: { file: control } },
    depthFrames: { class_type: 'GetVideoComponents', inputs: { video: ['depth', 0] } },
    control: { class_type: 'Wan22FunControlToVideo', inputs: { positive: ['positive', 0], negative: ['negative', 0], vae: ['vae', 0],
      width: 1280, height: 720, length, batch_size: 1, ref_image: ['look', 0], control_video: ['depthFrames', 0] } },
    // 8 steps split 4/4: ComfyUI's "Wan 2.2 14B Fun Control" template with the steps doubled.
    sampleHigh: { class_type: 'KSamplerAdvanced', inputs: { model: ['shiftHigh', 0], add_noise: 'enable', noise_seed: seed, steps: 8, cfg: 1,
      sampler_name: 'euler', scheduler: 'simple', positive: ['control', 0], negative: ['control', 1], latent_image: ['control', 2],
      start_at_step: 0, end_at_step: 4, return_with_leftover_noise: 'enable' } },
    sampleLow: { class_type: 'KSamplerAdvanced', inputs: { model: ['shiftLow', 0], add_noise: 'disable', noise_seed: 0, steps: 8, cfg: 1,
      sampler_name: 'euler', scheduler: 'simple', positive: ['control', 0], negative: ['control', 1], latent_image: ['sampleHigh', 0],
      start_at_step: 4, end_at_step: 10000, return_with_leftover_noise: 'disable' } },
    decode: { class_type: 'VAEDecode', inputs: { samples: ['sampleLow', 0], vae: ['vae', 0] } },
    // The raw last frame starts the next piece; saved before RIFE and scaling change it.
    lastFrame: { class_type: 'ImageFromBatch', inputs: { image: ['decode', 0], batch_index: length - 1, length: 1 } },
    saveLast: { class_type: 'SaveImage', inputs: { images: ['lastFrame', 0], filename_prefix: `flows/photoreal/${prefix}-last` } },
    // The raw 16 fps, 1280×720 piece is kept too, so a real upscaler (e.g. SeedVR2) can start from the true original.
    rawVideo: { class_type: 'CreateVideo', inputs: { images: ['decode', 0], fps: 16 } },
    saveRaw: { class_type: 'SaveVideo', inputs: { video: ['rawVideo', 0], format: 'mp4', filename_prefix: `flows/photoreal/${prefix}-raw720` } },
    rife: { class_type: 'RIFE VFI', inputs: { frames: ['decode', 0], ckpt_name: 'rife49.pth', clear_cache_after_n_frames: 10, multiplier: 2,
      fast_mode: true, ensemble: true, scale_factor: 1, dtype: 'float32', torch_compile: false, batch_size: 1 } },
    scale: { class_type: 'ImageScale', inputs: { image: ['rife', 0], upscale_method: 'lanczos', width: 1920, height: 1080, crop: 'center' } },
    video: { class_type: 'CreateVideo', inputs: { images: ['scale', 0], fps: 32 } },
    save: { class_type: 'SaveVideo', inputs: { video: ['video', 0], format: 'mp4', filename_prefix: `flows/photoreal/${prefix}` } },
  };
  // Wan22FunControlToVideo's code takes start_image although its schema doesn't list it (tested 8 Nov 2026).
  if (start) {
    graph.start = { class_type: 'LoadImage', inputs: { image: start } };
    graph.control.inputs.start_image = ['start', 0];
  }
  return graph;
}

/** MoGe-2 on one picture: a textured GLB seen from the picture's own camera, a depth picture, and the lens. */
export function mogeGraph({ image, prefix, model = MOGE_MODEL }) {
  if (!image) fail('Choose the reference picture first.');
  return {
    picture: { class_type: 'LoadImage', inputs: { image } },
    model: { class_type: 'LoadMoGeModel', inputs: { model_name: model } },
    measure: { class_type: 'MoGeInference', inputs: { moge_model: ['model', 0], image: ['picture', 0], resolution_level: 9, fov_x_degrees: 0,
      batch_size: 1, force_projection: true, apply_mask: true, refine_steps: 3 } },
    lens: { class_type: 'MoGeGeometryToFOV', inputs: { moge_geometry: ['measure', 0], axis: 'vertical', unit: 'degrees' } },
    fov: { class_type: 'PreviewAny', inputs: { source: ['lens', 0] } },
    focal: { class_type: 'PreviewAny', inputs: { source: ['lens', 1] } },
    mesh: { class_type: 'MoGePointMapToMesh', inputs: { moge_geometry: ['measure', 0], batch_index: 0, decimation: 1, discontinuity_threshold: 0.04, texture: true } },
    saveMesh: { class_type: 'SaveGLB', inputs: { mesh: ['mesh', 0], filename_prefix: `flows/moge/${prefix}` } },
    depthPicture: { class_type: 'MoGeRender', inputs: { moge_geometry: ['measure', 0], output: 'depth_colored' } },
    saveDepth: { class_type: 'SaveImage', inputs: { images: ['depthPicture', 0], filename_prefix: `flows/moge/${prefix}-depth` } },
  };
}

// Where ComfyUI lists the files a loader can pick. Custom loaders (GGUF) answer the same way.
const MODEL_INPUTS = { UnetLoaderGGUF: 'unet_name', UNETLoader: 'unet_name', CLIPLoader: 'clip_name', VAELoader: 'vae_name', LoraLoaderModelOnly: 'lora_name',
  LoadMoGeModel: 'model_name', ModelPatchLoader: 'name' };
const INSTALL_HINT = {
  UnetLoaderGGUF: 'the ComfyUI-GGUF custom nodes', 'RIFE VFI': 'the ComfyUI-Frame-Interpolation custom nodes',
  Wan22FunControlToVideo: 'a newer ComfyUI', LoadVideo: 'a newer ComfyUI', GetVideoComponents: 'a newer ComfyUI',
  LoadMoGeModel: 'a newer ComfyUI (MoGe nodes are built in from late 2026)', MoGeInference: 'a newer ComfyUI', PreviewAny: 'a newer ComfyUI',
  MiniMaxH3ReferenceToVideo: 'ComfyUI 0.45 or newer', MiniMaxH3SigmaShift: 'ComfyUI 0.45 or newer', MiniMaxH3FunControlNetApply: 'ComfyUI 0.45 or newer',
  ModelPatchLoader: 'a newer ComfyUI',
};

/** Plain sentences for whatever this ComfyUI lacks to run the graph, from its /object_info. [] when it can run. */
export function missingForGraph(graph, objectInfo) {
  const problems = [];
  for (const node of Object.values(graph)) {
    const info = objectInfo?.[node.class_type];
    if (!info) {
      const line = `ComfyUI has no "${node.class_type}" node. Install ${INSTALL_HINT[node.class_type] || 'the custom nodes that provide it'}.`;
      if (!problems.includes(line)) problems.push(line);
      continue;
    }
    const key = MODEL_INPUTS[node.class_type];
    if (!key) continue;
    const listed = info.input?.required?.[key]?.[0] ?? info.input?.required?.[key]?.[1]?.options;
    const wanted = node.inputs[key];
    if (Array.isArray(listed) && !listed.some((name) => name === wanted || String(name).split(/[\\/]/).pop() === wanted)) {
      problems.push(`ComfyUI can't find the model file ${wanted}. Put it in ComfyUI's models folder and restart ComfyUI.`);
    }
  }
  return problems;
}

/** The files and values one finished ComfyUI job saved, by node id. */
export function jobOutputs(job) {
  const out = {};
  for (const [id, value] of Object.entries(job?.outputs || {})) {
    out[id] = { files: [...(value.images || []), ...(value.videos || []), ...(value.gifs || []), ...(value['3d'] || [])],
      text: Array.isArray(value.text) ? value.text.join('') : '' };
  }
  return out;
}

export const viewUrl = ({ filename, subfolder = '', type = 'output' }, base = COMFY) =>
  `${base}/view?${new URLSearchParams({ filename, subfolder, type })}`;

/** What MoGe measured, in Studio terms: a vertical field of view clamped to Studio's 10-110 degrees. */
export function mogeMeasure(outputs) {
  const fov = Number.parseFloat(outputs.fov?.text);
  const focal = Number.parseFloat(outputs.focal?.text);
  if (!Number.isFinite(fov) || fov <= 0 || fov >= 180) fail('MoGe did not report a lens. Check the MoGe nodes in ComfyUI.');
  const glb = outputs.saveMesh?.files?.[0];
  if (!glb) fail('MoGe did not save its 3D model.');
  return { fovYDegrees: fov, focalPixels: Number.isFinite(focal) ? focal : null, glb, depth: outputs.saveDepth?.files?.[0] || null };
}

/**
 * The Studio camera and GLB prop that reproduce the reference picture. MoGe's GLB is in its camera's own space (glTF:
 * Y up, looking down -Z, camera at the origin), so a camera at the prop's origin looking down -Z sees the picture.
 * height lifts both so the camera stands at eye or drone height; scale fixes MoGe's approximate size from a known length.
 */
export function referenceSetup({ fovYDegrees, glbFile, name = 'Reference', height = 1.6, scale = 1 }) {
  if (!/\.glb$/i.test(String(glbFile))) fail('The reference set needs MoGe\'s GLB file.');
  const fov = Math.min(110, Math.max(10, Number(fovYDegrees)));
  if (!Number.isFinite(fov)) fail('The reference needs a measured lens.');
  const h = Math.min(100, Math.max(-100, Number(height) || 0));
  const s = Math.min(20, Math.max(0.01, Number(scale) || 1));
  return {
    camera: { name: `${name} camera`, position: [0, h, 0], target: [0, h, -10], fov: Math.round(fov * 100) / 100 },
    prop: { kind: 'glb', name: `${name} set (MoGe)`, file: glbFile, position: [0, h, 0], scale: [s, s, s],
      credit: 'Measured from the reference picture with MoGe-2 (Microsoft, MIT licence) in ComfyUI.' },
    clamped: fov !== Number(fovYDegrees),
  };
}

