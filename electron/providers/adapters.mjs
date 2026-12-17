// Built-in local (ComfyUI "On this PC" default) and paid online (fal / Flows Account) provider adapters.
// All paid adapters route through DPAPI + Plugins spending-cap `headers(url, usd)` / `falRun` / `onlineJobs`.
import { COMFY_URL, viewUrl } from '../../src/picture-edit.mjs';
import { shapeSizes } from '../../src/film-shape.mjs';
import { sheetGraph, shotH3Graph } from '../../src/shot-model.mjs';
import { talkH3Graph } from '../../src/talk-h3.mjs';
import { FAL_MODELS, falRun, heldUsd } from '../fal-jobs.mjs';
import { pictureData } from '../online-jobs.mjs';
import { lostMessage, lostWatch } from '../comfy-lost.mjs';
import { talkGraph } from '../film-voice.mjs';

export const PICTURE_SIZES = Object.freeze({ fast: 1024, best: 1536 });
export const QWEN_2512_GGUF = 'qwen-image-2512-Q4_K_M.gguf';

const words = (text) => String(text || '').replace(/\s+/g, ' ').trim();

/** Tracks live ComfyUI progress across multi-sampler graphs (e.g. Wan 2.2 high + low noise). */
export function progressTracker(graph) {
  const parts = Math.max(1, Object.values(graph || {}).filter((n) => /Sampler/.test(n?.class_type || '') && n?.inputs && 'steps' in n.inputs).length);
  let part = 0; let lastValue = 0; let lastMax = 0; let best = 0;
  return (p) => {
    if (!p) return { stage: 'queued', percent: 0 };
    if (p.done) return { stage: p.failed ? 'stopped' : 'saving', percent: p.failed ? best : 100 };
    if (!(p.max > 0)) return { stage: best ? 'making' : 'loading', percent: best };
    if (lastMax && (p.value < lastValue || p.max !== lastMax)) part = Math.min(parts - 1, part + 1);
    lastValue = p.value; lastMax = p.max;
    best = Math.max(best, Math.min(99, Math.round(((part + Math.min(1, p.value / p.max)) / parts) * 100)));
    return { stage: 'making', percent: best };
  };
}

/** Shared ComfyUI prompt submission step (separated from polling for adapter composability). */
export async function submitComfyGraph({ graph, label = 'job' }, { fetcher = fetch, base = COMFY_URL, watch, onQueued } = {}) {
  const payload = JSON.stringify({ prompt: graph });
  const body = watch ? watch.prepare({ url: `${base}/prompt`, method: 'POST', body: payload }) : payload;
  const send = await fetcher(`${base}/prompt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  const queued = await send.json().catch(() => ({}));
  if (!send.ok || !queued.prompt_id) {
    throw new Error(`ComfyUI refused ${label}: ${JSON.stringify(queued).slice(0, 300)}`);
  }
  await onQueued?.(queued.prompt_id);
  return { promptId: queued.prompt_id, graph, label };
}

/** Shared ComfyUI history polling + WebSocket live progress step. */
export async function pollComfyGraph({ promptId, graph, label = 'job' }, { fetcher = fetch, base = COMFY_URL, signal, pollMs, watch, onProgress } = {}) {
  const every = pollMs ?? 3000;
  const live = watch && onProgress;
  const tick = live ? Math.min(every, 1000) : every;
  const track = progressTracker(graph);
  let since = 0; let told = '';
  const lost = lostWatch(fetcher, base, promptId);
  for (;;) {
    if (signal?.aborted) {
      await fetcher(`${base}/interrupt`, { method: 'POST' }).catch(() => {});
      throw new Error('Stopped.');
    }
    await new Promise((resolve) => setTimeout(resolve, tick));
    if (live) {
      const now = track(watch.progress(promptId));
      const key = `${now.stage}:${now.percent}`;
      if (key !== told) { told = key; await Promise.resolve(onProgress(now)).catch(() => {}); }
    }
    since += tick;
    if (since < every) continue;
    since = 0;
    const job = (await (await fetcher(`${base}/history/${promptId}`)).json())?.[promptId];
    if (!job) { if (await lost.check()) throw new Error(lostMessage(label)); continue; }
    lost.seen();
    if (job.status?.status_str === 'error') {
      throw new Error(`${label} failed: ${words(job.status.messages?.find((m) => m[0] === 'execution_error')?.[1]?.exception_message).slice(0, 300)}`);
    }
    const file = Object.values(job.outputs || {}).flatMap((o) => [...(o.images || []), ...(o.videos || []), ...(o.gifs || [])]).at(-1);
    if (file) return viewUrl({ filename: file.filename, subfolder: file.subfolder || '', type: file.type || 'output' }, base);
    if (job.status?.completed) throw new Error(`${label} finished without a file.`);
  }
}

export function buildQwen21FirstFrameGraph({ prompt, images = [], seed, steps = 80, prefix, resolution = PICTURE_SIZES.best, shape }) {
  const { work } = shapeSizes(shape);
  const encode = { clip: ['3', 0], prompt, negative_prompt: '', resolution, vae: ['4', 0] };
  const graph = {
    1: { class_type: 'UNETLoader', inputs: { unet_name: 'qwen_image_2.1_int8_convrot.safetensors', weight_dtype: 'default' } },
    2: { class_type: 'QwenImage21Cache', inputs: { model: ['1', 0], device: 'cpu', dtype: 'default' } },
    3: { class_type: 'CLIPLoader', inputs: { clip_name: 'qwen3vl_8b_int8_convrot.safetensors', type: 'qwen_image', device: 'default' } },
    4: { class_type: 'VAELoader', inputs: { vae_name: 'qwen_image_2.1_vae_bf16.safetensors' } },
    7: { class_type: 'EmptyLatentImage', inputs: { width: work.width, height: work.height, batch_size: 1 } },
    8: { class_type: 'KSampler', inputs: { model: ['2', 0], seed, steps, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive: ['6', 0], negative: ['6', 1], latent_image: ['7', 0], denoise: 1 } },
    9: { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['4', 0] } },
    10: { class_type: 'SaveImage', inputs: { images: ['9', 0], filename_prefix: `flows/${prefix}` } },
  };
  images.forEach((image, i) => {
    graph[`r${i + 1}`] = { class_type: 'LoadImage', inputs: { image } };
    encode[`images.image_${i + 1}`] = [`r${i + 1}`, 0];
  });
  graph[6] = { class_type: 'TextEncodeQwenImage21', inputs: encode };
  return graph;
}

export function buildQwenEdit2511Graph({ prompt, images = [], seed, prefix, shape }) {
  const { work } = shapeSizes(shape);
  const refs = Object.fromEntries(images.map((_, i) => [`image${i + 1}`, [`r${i + 1}`, 0]]));
  const graph = {
    1: { class_type: 'UnetLoaderGGUF', inputs: { unet_name: 'qwen-image-edit-2511-Q4_K_M.gguf' } },
    2: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['1', 0], strength_model: 1, lora_name: 'Qwen-Image-Edit-2511-Lightning-8steps-V1.0-bf16.safetensors' } },
    3: { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['2', 0], shift: 3.1 } },
    4: { class_type: 'CFGNorm', inputs: { model: ['3', 0], strength: 1 } },
    5: { class_type: 'CLIPLoader', inputs: { clip_name: 'qwen_2.5_vl_7b_fp8_scaled.safetensors', type: 'qwen_image' } },
    6: { class_type: 'VAELoader', inputs: { vae_name: 'qwen_image_vae.safetensors' } },
    11: { class_type: 'ImageScale', inputs: { image: ['r1', 0], upscale_method: 'lanczos', width: work.width, height: work.height, crop: 'center' } },
    12: { class_type: 'VAEEncode', inputs: { pixels: ['11', 0], vae: ['6', 0] } },
    7: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['5', 0], vae: ['6', 0], prompt, ...refs } },
    8: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['5', 0], vae: ['6', 0], prompt: 'cartoon, painting, blurry, distorted face, extra fingers, text, watermark, glowing eyes, extra people', ...refs } },
    9: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['7', 0], reference_latents_method: 'index_timestep_zero' } },
    10: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['8', 0], reference_latents_method: 'index_timestep_zero' } },
    13: { class_type: 'KSampler', inputs: { model: ['4', 0], seed, steps: 8, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive: ['9', 0], negative: ['10', 0], latent_image: ['12', 0], denoise: 1 } },
    14: { class_type: 'VAEDecode', inputs: { samples: ['13', 0], vae: ['6', 0] } },
    15: { class_type: 'SaveImage', inputs: { images: ['14', 0], filename_prefix: `flows/${prefix}` } },
  };
  images.forEach((image, i) => { graph[`r${i + 1}`] = { class_type: 'LoadImage', inputs: { image } }; });
  return graph;
}

export function buildQwen2512CommercialGraph({ prompt, images = [], seed, prefix, steps = 30, shape }) {
  const { work } = shapeSizes(shape);
  if (images.length) {
    const graph = buildQwenEdit2511Graph({ prompt, images: images.slice(0, 3), seed, prefix, shape });
    delete graph[11];
    graph[12] = { class_type: 'EmptySD3LatentImage', inputs: { width: work.width, height: work.height, batch_size: 1 } };
    return graph;
  }
  return {
    1: { class_type: 'UnetLoaderGGUF', inputs: { unet_name: QWEN_2512_GGUF } },
    3: { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['1', 0], shift: 3.1 } },
    5: { class_type: 'CLIPLoader', inputs: { clip_name: 'qwen_2.5_vl_7b_fp8_scaled.safetensors', type: 'qwen_image' } },
    6: { class_type: 'VAELoader', inputs: { vae_name: 'qwen_image_vae.safetensors' } },
    7: { class_type: 'CLIPTextEncode', inputs: { clip: ['5', 0], text: prompt } },
    8: { class_type: 'CLIPTextEncode', inputs: { clip: ['5', 0], text: 'cartoon, painting, blurry, distorted face, extra fingers, text, watermark, glowing eyes, extra people' } },
    12: { class_type: 'EmptySD3LatentImage', inputs: { width: work.width, height: work.height, batch_size: 1 } },
    13: { class_type: 'KSampler', inputs: { model: ['3', 0], seed, steps: Math.min(steps, 40), cfg: 4, sampler_name: 'euler', scheduler: 'simple', positive: ['7', 0], negative: ['8', 0], latent_image: ['12', 0], denoise: 1 } },
    14: { class_type: 'VAEDecode', inputs: { samples: ['13', 0], vae: ['6', 0] } },
    15: { class_type: 'SaveImage', inputs: { images: ['14', 0], filename_prefix: `flows/${prefix}` } },
  };
}

export function buildWan22ClipGraph({ first, last, prompt, seconds, seed, prefix, template, shape }) {
  const { work, final } = shapeSizes(shape);
  const graph = structuredClone(template);
  graph['1'].inputs.image = first;
  graph['3'].inputs.text = prompt;
  Object.assign(graph['12'].inputs, { width: work.width, height: work.height, length: seconds * 16 + 1 });
  if (last) {
    graph.last = { class_type: 'LoadImage', inputs: { image: last } };
    graph['12'].inputs.end_image = ['last', 0];
    graph['12'].class_type = 'WanFirstLastFrameToVideo';
  }
  graph['13'].inputs.noise_seed = seed;
  graph.rife = { class_type: 'RIFE VFI', inputs: { frames: ['15', 0], ckpt_name: 'rife49.pth', clear_cache_after_n_frames: 10, multiplier: 2, fast_mode: true, ensemble: true, scale_factor: 1, dtype: 'float32', torch_compile: false, batch_size: 1 } };
  graph.scale = { class_type: 'ImageScale', inputs: { image: ['rife', 0], upscale_method: 'lanczos', width: final.width, height: final.height, crop: 'center' } };
  graph['16'].inputs.images = ['scale', 0];
  graph['16'].inputs.fps = 32;
  graph['17'].inputs.filename_prefix = `flows/${prefix}`;
  return graph;
}

function makeFalImageAdapter(id, name) {
  const spec = FAL_MODELS[id];
  return {
    id,
    name,
    kind: 'image',
    provider: 'fal',
    local: false,
    commercial: true,
    requiresKey: true,
    maxRefs: spec?.refs ?? 5,
    capabilities: ['image', 'first-frame', 'edit-frame', 'online', 'recovery'],
    buildGraph: null,
    cost: () => heldUsd(id) ?? spec?.usd ?? 0,
    submit: async ({ prompt, files = [], shape, costUsd }, runtime = {}) => {
      if (runtime.online?.picture) {
        return { url: await runtime.online.picture({ prompt, files, shape, onState: runtime.onState }) };
      }
      const refs = await Promise.all(files.slice(0, spec.refs).map(pictureData));
      const input = { prompt, aspect_ratio: shape === 'tall' ? '9:16' : '16:9', resolution: '1K', num_images: 1, output_format: 'png' };
      const endpoint = refs.length ? spec.edit : spec.text;
      const body = refs.length ? { ...input, image_urls: refs } : input;
      const url = await falRun(endpoint, body, costUsd ?? heldUsd(id), {
        headers: runtime.headers,
        fetcher: runtime.fetcher,
        signal: runtime.signal,
        pollMs: runtime.pollMs,
        maxWaitMs: runtime.maxWaitMs,
        onState: runtime.onState,
        store: runtime.store,
        saveFolder: runtime.saveFolder,
        kind: 'picture',
        label: `${name} (fal)`,
      });
      return { url };
    },
    poll: async ({ url }) => url,
  };
}

export const BUILTIN_ADAPTERS = Object.freeze([
  {
    id: 'comfy-qwen-image-21',
    name: 'Qwen-Image 2.1 (On this PC)',
    kind: 'image',
    provider: 'comfyui',
    local: true,
    commercial: false,
    licenceGate: 'non-commercial',
    requiresKey: false,
    maxRefs: 2,
    capabilities: ['image', 'first-frame', 'local'],
    buildGraph: buildQwen21FirstFrameGraph,
    submit: submitComfyGraph,
    poll: pollComfyGraph,
    cost: () => 0,
  },
  {
    id: 'comfy-qwen-image-2512',
    name: 'Qwen-Image 2512 (On this PC · Commercial)',
    kind: 'image',
    provider: 'comfyui',
    local: true,
    commercial: true,
    requiresKey: false,
    maxRefs: 3,
    capabilities: ['image', 'first-frame', 'commercial', 'local'],
    buildGraph: buildQwen2512CommercialGraph,
    submit: submitComfyGraph,
    poll: pollComfyGraph,
    cost: () => 0,
  },
  {
    id: 'comfy-qwen-image-edit-2511',
    name: 'Qwen-Image Edit 2511 (On this PC · Commercial)',
    kind: 'image',
    provider: 'comfyui',
    local: true,
    commercial: true,
    requiresKey: false,
    maxRefs: 3,
    capabilities: ['image', 'edit-frame', 'commercial', 'local'],
    buildGraph: buildQwenEdit2511Graph,
    submit: submitComfyGraph,
    poll: pollComfyGraph,
    cost: () => 0,
  },
  {
    id: 'comfy-wan22',
    name: 'Wan 2.2 (On this PC · Commercial)',
    kind: 'video',
    provider: 'comfyui',
    local: true,
    commercial: true,
    requiresKey: false,
    maxRefs: 2,
    capabilities: ['video', 'i2v', 'fl2v', 'commercial', 'local'],
    buildGraph: buildWan22ClipGraph,
    submit: submitComfyGraph,
    poll: pollComfyGraph,
    cost: () => 0,
  },
  {
    id: 'comfy-minimax-h3',
    name: 'MiniMax H3 (On this PC · Research)',
    kind: 'video',
    provider: 'comfyui',
    local: true,
    commercial: false,
    licenceGate: 'h3',
    requiresKey: false,
    maxRefs: 4,
    capabilities: ['video', 'ref2va', 'fl2va', 'pih3-hd', 'pih3-hd-35mm', 'talk-h3', 'local'],
    buildGraph: (params) => {
      if (params.h3Mode === 'fl2va' || params.h3Mode === 'pih3-hd' || params.h3Mode === 'pih3-hd-35mm') return shotH3Graph(params);
      if (params.h3Mode === 'talk-h3') return talkH3Graph(params);
      return sheetGraph(params);
    },
    submit: submitComfyGraph,
    poll: pollComfyGraph,
    cost: () => 0,
  },
  {
    id: 'comfy-infinitetalk',
    name: 'InfiniteTalk (On this PC)',
    kind: 'video',
    provider: 'comfyui',
    local: true,
    commercial: true,
    requiresKey: false,
    maxRefs: 2,
    capabilities: ['video', 'talk', 'local'],
    buildGraph: talkGraph,
    submit: submitComfyGraph,
    poll: pollComfyGraph,
    cost: () => 0,
  },
  makeFalImageAdapter('fal-nano-banana-21', 'Nano Banana 2.1'),
  makeFalImageAdapter('fal-nano-banana-pro', 'Nano Banana Pro'),
  {
    id: 'fal-wan3',
    name: 'Wan 3.0 (fal)',
    kind: 'video',
    provider: 'fal',
    local: false,
    commercial: true,
    requiresKey: true,
    maxRefs: 1,
    capabilities: ['video', 'i2v', 'online', 'recovery'],
    buildGraph: null,
    cost: () => heldUsd('fal-wan3') ?? FAL_MODELS['fal-wan3'].usd,
    submit: async ({ prompt, first, shape, model = 'fal-wan3', costUsd }, runtime = {}) => {
      if (runtime.online?.clip || runtime.online?.video) {
        const fn = runtime.online.clip || runtime.online.video;
        return { url: await fn({ prompt, first, shape, model, onState: runtime.onState }) };
      }
      const url = await falRun(
        FAL_MODELS['fal-wan3'].path,
        { prompt, start_image_url: await pictureData(first), resolution: '720p', duration: 5, audio: false, enable_prompt_expansion: false },
        costUsd ?? heldUsd('fal-wan3'),
        {
          headers: runtime.headers,
          fetcher: runtime.fetcher,
          signal: runtime.signal,
          pollMs: runtime.pollMs,
          maxWaitMs: runtime.maxWaitMs,
          onState: runtime.onState,
          store: runtime.store,
          saveFolder: runtime.saveFolder,
          kind: 'video',
          label: 'Film clip (fal)',
        },
      );
      return { url };
    },
    poll: async ({ url }) => url,
  },
  {
    id: 'flows-account',
    name: 'AnythingO Studio Online',
    kind: 'multimodal',
    provider: 'flows-account',
    local: false,
    commercial: true,
    requiresKey: true,
    maxRefs: 5,
    capabilities: ['image', 'video', 'first-frame', 'edit-frame', 'i2v', 'online'],
    buildGraph: null,
    cost: ({ kind = 'image' } = {}) => (kind === 'video' ? 0.5 : 0.08),
    submit: async ({ kind = 'image', prompt, files = [], first, shape }, runtime = {}) => {
      if (!runtime.online) throw new Error('Sign in to your AnythingO Studio account first.');
      if (kind === 'video') {
        const fn = runtime.online.clip || runtime.online.video;
        return { url: await fn({ prompt, first, shape, onState: runtime.onState }) };
      }
      return { url: await runtime.online.picture({ prompt, files, shape, onState: runtime.onState }) };
    },
    poll: async ({ url }) => url,
  },
]);
