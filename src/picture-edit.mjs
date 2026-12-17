// "Change a picture": the ComfyUI graph, the list of versions and the microphone recording,
// kept free of React and Electron so tests can check them.
//
// One model does both new pictures and edits: Qwen-Image 2.1 (int8). Its text encoder node
// (TextEncodeQwenImage21) takes the picture to change as images.image_1 and also gives back an
// empty latent of that picture's size, so the result keeps its shape. The speeds are the same
// three as comfy-image.flow: a 2-step distilled LoRA, the 8-step turbo LoRA, and 50 plain steps.

export const COMFY_URL = 'http://127.0.0.1:8188';

export const MODEL_FILES = {
  model: 'qwen_image_2.1_int8_convrot.safetensors',
  textEncoder: 'qwen3vl_8b_int8_convrot.safetensors',
  vae: 'qwen_image_2.1_vae_bf16.safetensors',
};

/** The three speeds. `lora` and `sigmas` are empty for Final, which samples 50 plain steps. */
export const QUALITY = {
  fast: { label: 'Fast draft', seconds: 5, lora: 'qwen-image-2.1-dmd2-2step.safetensors', sigmas: '1.0, 0.5, 0' },
  good: { label: 'Good', seconds: 10, lora: 'qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors',
    sigmas: '1.0, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568, 0' },
  final: { label: 'Final', seconds: 30, lora: '', steps: 50 },
  detail: { label: 'High detail', lora: '', steps: 80 },
};

/** Pictures are worked on at about this many pixels on each side (about 1 megapixel), keeping their shape. */
export const WORK_SIZE = 1024;

/** A new random seed ComfyUI accepts. */
export const randomSeed = (random = Math.random) => Math.floor(random() * 2 ** 31) + 1;

/**
 * The ComfyUI /prompt body for one change.
 * `image` is a name LoadImage understands ("flows-instant/cat.png", or "flows/x_00001_.png [output]"),
 * or empty to make a new picture from the words alone.
 */
export function buildEditGraph({ image = '', references = [], prompt, seed, quality = 'fast', size = WORK_SIZE, prefix = 'flows/picture-edit' }) {
  const q = QUALITY[quality];
  if (!q) throw new Error(`Unknown quality "${quality}".`);
  const text = String(prompt || '').trim();
  if (!text) throw new Error('Type what should change first.');
  const graph = {
    1: { class_type: 'UNETLoader', inputs: { unet_name: MODEL_FILES.model, weight_dtype: 'default' } },
    2: { class_type: 'QwenImage21Cache', inputs: { model: [q.lora ? 'l' : '1', 0], device: 'auto', dtype: 'default' } },
    3: { class_type: 'CLIPLoader', inputs: { clip_name: MODEL_FILES.textEncoder, type: 'qwen_image', device: 'default' } },
    4: { class_type: 'VAELoader', inputs: { vae_name: MODEL_FILES.vae } },
    6: { class_type: 'TextEncodeQwenImage21', inputs: { clip: ['3', 0], prompt: text, negative_prompt: '', resolution: size, vae: ['4', 0] } },
    9: { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['4', 0] } },
    99: { class_type: 'SaveImage', inputs: { images: ['9', 0], filename_prefix: prefix } },
  };
  if (image) {
    graph[5] = { class_type: 'LoadImage', inputs: { image } };
    graph[6].inputs['images.image_1'] = ['5', 0];
  }
  // More pictures to copy from, after the one being changed: for a film, its style picture (issue #104).
  references.filter(Boolean).forEach((name, i) => {
    const n = (image ? 2 : 1) + i;
    graph[`ref${n}`] = { class_type: 'LoadImage', inputs: { image: name } };
    graph[6].inputs[`images.image_${n}`] = [`ref${n}`, 0];
  });
  // With a picture, the encoder's third output is an empty latent the picture's size; without one it is size x size.
  const latent = ['6', 2];
  if (q.lora) {
    graph.l = { class_type: 'LoraLoaderModelOnly', inputs: { model: ['1', 0], lora_name: q.lora, strength_model: 1 } };
    graph.n = { class_type: 'RandomNoise', inputs: { noise_seed: seed } };
    graph.k = { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } };
    graph.s = { class_type: 'ManualSigmas', inputs: { sigmas: q.sigmas } };
    graph.g = { class_type: 'CFGGuider', inputs: { model: ['2', 0], positive: ['6', 0], negative: ['6', 1], cfg: 1 } };
    graph[8] = { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['n', 0], guider: ['g', 0], sampler: ['k', 0], sigmas: ['s', 0], latent_image: latent } };
  } else {
    graph[8] = { class_type: 'KSampler', inputs: { model: ['2', 0], seed, steps: q.steps, cfg: 1, sampler_name: 'euler', scheduler: 'simple',
      positive: ['6', 0], negative: ['6', 1], latent_image: latent, denoise: 1 } };
  }
  return { prompt: graph };
}

/** The saved picture in a /history entry, as { filename, subfolder, type }, or null while it is still working. */
export function savedPicture(history, promptId) {
  const entry = history?.[promptId];
  if (!entry) return null;
  if (entry.status?.status_str === 'error') {
    const failed = (entry.status.messages || []).find(([kind]) => kind === 'execution_error')?.[1];
    throw new Error(failed?.exception_message ? `ComfyUI could not make it: ${String(failed.exception_message).trim().split('\n')[0]}` : 'ComfyUI could not make it.');
  }
  const image = entry.outputs?.[99]?.images?.[0] || Object.values(entry.outputs || {}).find((o) => o.images?.length)?.images[0];
  return image || null;
}

/** The address that shows a ComfyUI picture. */
export function viewUrl({ filename, subfolder = '', type = 'output', file, url } = {}, base = COMFY_URL) {
  if (file) return /^(file:|data:image\/)/i.test(String(url || '')) ? String(url) : ''; // #281 part 2: a picture made online, kept as a file here
  return `${base}/view?filename=${encodeURIComponent(filename)}&subfolder=${encodeURIComponent(subfolder)}&type=${encodeURIComponent(type)}`;
}

/** The name ComfyUI loads a picture by: a picture made online ({ file }) is sent to ComfyUI first (#281 part 2). */
export async function comfyName(desktop, picture, base = COMFY_URL) {
  return loadImageName(picture?.file ? await desktop.pictureEditUpload(picture.file, base) : picture);
}

/** How LoadImage names a ComfyUI picture: input pictures by path, others with " [output]". */
export function loadImageName({ filename, subfolder = '', type = 'output' }) {
  const name = subfolder ? `${subfolder}/${filename}` : filename;
  return type === 'input' ? name : `${name} [${type}]`;
}

// ---- Versions -------------------------------------------------------------------------------

/** A version: { id, parent, prompt, seed, quality, picture: {filename, subfolder, type} }. The first has no parent. */
export function addVersion(versions, version) {
  const id = (versions.reduce((n, v) => Math.max(n, v.id), 0) || 0) + 1;
  return [...versions, { ...version, id }];
}

/** The versions from the first picture to this one, oldest first. */
export function lineage(versions, id) {
  const byId = new Map(versions.map((v) => [v.id, v]));
  const out = [];
  for (let v = byId.get(id); v && out.length <= versions.length; v = byId.get(v.parent)) out.unshift(v);
  return out;
}

/** What a Final redo of this version would be: the same change from the same picture, with the same seed. */
export function finalRedo(versions, id, quality = 'final') {
  if (!['final', 'detail'].includes(quality)) throw new Error('Choose Final or High detail.');
  const v = versions.find((x) => x.id === id);
  if (!v || !v.prompt || v.maker || v.quality === quality || (v.quality === 'detail' && quality === 'final')) return null;
  return { parent: v.parent ?? null, prompt: v.prompt, seed: v.seed, quality };
}

/** Plain words under a thumbnail. */
export function versionLabel(v) {
  if (!v.prompt) return 'Your picture';
  if (v.maker) return `Online: ${v.prompt}`;
  return ['final', 'detail'].includes(v.quality) ? `${QUALITY[v.quality].label}: ${v.prompt}` : v.prompt;
}

// ---- Microphone -----------------------------------------------------------------------------

/** Joins recorded chunks and resamples them to `rate` (Whisper wants 16 kHz mono). */
export function resample(chunks, fromRate, rate = 16000) {
  const length = chunks.reduce((n, c) => n + c.length, 0);
  const joined = new Float32Array(length);
  let at = 0;
  for (const c of chunks) { joined.set(c, at); at += c.length; }
  if (fromRate === rate) return joined;
  const out = new Float32Array(Math.floor(length * rate / fromRate));
  const step = fromRate / rate;
  for (let i = 0; i < out.length; i += 1) {
    // Average the samples this output sample covers, which also filters out sounds too high for 16 kHz.
    const start = Math.floor(i * step); const end = Math.min(length, Math.max(start + 1, Math.floor((i + 1) * step)));
    let sum = 0;
    for (let j = start; j < end; j += 1) sum += joined[j];
    out[i] = sum / (end - start);
  }
  return out;
}

/** A 16-bit mono WAV file of these samples (-1..1). */
export function encodeWav(samples, rate = 16000) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset, s) => { for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

/** Adds spoken words to what is already typed. */
export function addSpoken(typed, spoken) {
  const words = String(spoken || '').trim();
  if (!words) return typed;
  const now = String(typed || '').trimEnd();
  return now ? `${now} ${words}` : words;
}
