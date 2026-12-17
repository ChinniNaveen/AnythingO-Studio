// Paid video models that take a 3D Studio shot's motion preview as their reference video (#188).
// The 3D decides the camera move and where everyone stands; the pictures decide who they are; the prompt decides the feel.
// To add a model, add one entry to ONLINE_REFERENCE_MODELS: the panel's dropdown, price line and request all read this
// list, so no screen code changes. Prices come from the provider's own page; change `checked` with them.
// Guide: knowledge base filmmaking/complex-shots-which-route.md.

import { MUTED_BLOCKOUT_CLAUSE, formatCameraBriefPrompt } from './camera-brief.mjs';

export const ONLINE_PRICES_CHECKED = '2026-11-16';

function resolveBriefText(cameraBrief) {
  if (!cameraBrief) return '';
  if (typeof cameraBrief === 'string') return cameraBrief.trim();
  return String(cameraBrief.promptBlock || cameraBrief.text || formatCameraBriefPrompt(cameraBrief) || '').trim();
}

function hasMuteGuidance(text) {
  return /mute.*blockout|muted.*reference/i.test(String(text || ''));
}

/** Width x height fal bills for each resolution (16:9; 9:16 swaps them, same pixel count). */
const PIXELS = { '480p': 854 * 480, '720p': 1280 * 720 };

export const ONLINE_REFERENCE_MODELS = [
  {
    id: 'seedance-2.5-reference',
    name: 'Seedance 2.5',
    provider: 'fal',
    path: 'bytedance/seedance-2.5/reference-to-video',
    takes: 'Your 3D preview as the reference video plus up to 9 pictures (character sheets, set plate). Good for several people. 4 to 30 s.',
    maxPictures: 9,
    resolutions: ['480p', '720p'],
    seconds: { min: 4, max: 30 },
    // fal bills tokens: width x height x (reference seconds + made seconds) x 24 / 1024, at $0.0214 per 1,000 tokens,
    // and a request with a reference video at 0.6 of that. Source: fal's model page, read 16 Nov 2026.
    price: { kind: 'tokens', perThousand: 0.0214, videoReference: 0.6 },
    priceText: 'About $0.13 a second at 480p and $0.28 at 720p, and the seconds of your 3D preview are billed too',
    source: 'https://fal.ai/models/bytedance/seedance-2.5/reference-to-video',
    request: ({ prompt, pictures, video, seconds, resolution, shape, cameraBrief = '', muteBlockoutVideo = false }) => ({
      prompt: [
        '@Video1 is a 3D preview of this shot: keep its camera move, timing and where each person stands, but make it look real.',
        pictures.length ? `${pictures.map((_, i) => `@Image${i + 1}`).join(', ')} show the people and the place: keep faces, clothes and the set exactly as shown.` : '',
        muteBlockoutVideo && !hasMuteGuidance(cameraBrief) ? `Keep @Video1 muted: ${MUTED_BLOCKOUT_CLAUSE}` : '',
        prompt,
        cameraBrief,
      ].filter(Boolean).join('\n'),
      video_urls: [video],
      ...(pictures.length ? { image_urls: pictures } : {}),
      resolution,
      duration: String(seconds),
      aspect_ratio: shape === 'tall' ? '9:16' : '16:9',
      generate_audio: false,
      task: 'reference',
    }),
  },
  {
    id: 'kling-3-motion-control',
    name: 'Kling 3.0 Motion Control',
    provider: 'fal',
    path: 'fal-ai/kling-video/v3/pro/motion-control',
    takes: 'Your 3D preview as the move to copy plus one character picture. One person only. Up to 30 s.',
    maxPictures: 1,
    minPictures: 1,
    resolutions: null, // Kling picks the size itself
    seconds: { min: 3, max: 30 },
    price: { kind: 'second', usd: 0.168 },
    priceText: '$0.168 a second',
    source: 'https://fal.ai/models/fal-ai/kling-video/v3/pro/motion-control',
    request: ({ prompt, pictures, video, cameraBrief = '', muteBlockoutVideo = false }) => ({
      prompt: [
        prompt,
        muteBlockoutVideo && !hasMuteGuidance(cameraBrief) ? MUTED_BLOCKOUT_CLAUSE : '',
        cameraBrief,
      ].filter(Boolean).join('\n'),
      image_url: pictures[0],
      video_url: video,
      character_orientation: 'video', // follow the 3D actor's facing and path (allows up to 30 s)
      keep_original_sound: false,
    }),
  },
];

export const DEFAULT_ONLINE_RESOLUTION = '480p'; // the cheap draft comes first

export const onlineModel = (id) => ONLINE_REFERENCE_MODELS.find((model) => model.id === id) || null;

/** The dropdown's choices, straight from the list. */
export const onlineModelOptions = () => ONLINE_REFERENCE_MODELS.map(({ id, name, takes, priceText }) => ({ id, name, takes, priceText }));

/** The model a shot uses: its own pick, else the scene's default, else the first in the list. */
export function pickedOnlineModel(plan, shotIndex) {
  const shot = plan?.shots?.[shotIndex];
  return [shot?.onlineModel, plan?.onlineModel].find((id) => onlineModel(id))?.toString() || ONLINE_REFERENCE_MODELS[0].id;
}

/** Seconds a model will make for a shot: the shot's length, kept inside what the model allows. */
export function onlineSeconds(model, shotSeconds) {
  const seconds = Math.round(Number(shotSeconds) || 5);
  return Math.max(model.seconds.min, Math.min(model.seconds.max, seconds));
}

/** Dollars for one run, rounded up to the cent. referenceSeconds is the length of the 3D preview sent along. */
export function onlinePrice(modelOrId, { seconds, resolution = DEFAULT_ONLINE_RESOLUTION, referenceSeconds = seconds } = {}) {
  const model = typeof modelOrId === 'string' ? onlineModel(modelOrId) : modelOrId;
  if (!model) throw new Error('Unknown online model.');
  let usd;
  if (model.price.kind === 'second') usd = model.price.usd * seconds;
  else if (model.price.kind === 'tokens') {
    const pixels = PIXELS[resolution];
    if (!pixels) throw new Error(`${model.name} has no ${resolution} price.`);
    const tokens = (pixels * (Number(referenceSeconds) + Number(seconds)) * 24) / 1024;
    usd = (tokens / 1000) * model.price.perThousand * (model.price.videoReference ?? 1);
  } else throw new Error(`${model.name} has no price.`);
  return Math.ceil(usd * 100 - 1e-9) / 100;
}

export const dollars = (usd) => `$${usd.toFixed(2)}`;

/**
 * The fal request for one run. pictures and video are addresses fal can read (data: or https:).
 * Returns { path, input, usd }. Throws when the model can't take what was given.
 */
export function onlineRequest(modelOrId, { prompt, pictures = [], video, seconds, resolution = DEFAULT_ONLINE_RESOLUTION, referenceSeconds, shape, cameraBrief = null, muteBlockoutVideo, hasSeparateAudio = false } = {}) {
  const model = typeof modelOrId === 'string' ? onlineModel(modelOrId) : modelOrId;
  if (!model) throw new Error('Unknown online model.');
  if (!video) throw new Error('Build the motion preview first: its shot video is the reference.');
  if (!String(prompt || '').trim()) throw new Error('Write the shot prompt first.');
  if ((model.minPictures || 0) > pictures.length) throw new Error(`${model.name} needs ${model.minPictures} character picture.`);
  const used = pictures.slice(0, model.maxPictures);
  const made = onlineSeconds(model, seconds);
  const size = model.resolutions ? (model.resolutions.includes(resolution) ? resolution : model.resolutions[0]) : null;
  const briefText = resolveBriefText(cameraBrief);
  const shouldMute = muteBlockoutVideo !== undefined
    ? Boolean(muteBlockoutVideo)
    : Boolean(cameraBrief?.muteBlockoutVideo || hasSeparateAudio);
  return {
    path: model.path,
    input: model.request({ prompt: String(prompt).trim(), pictures: used, video, seconds: made, resolution: size, shape, cameraBrief: briefText, muteBlockoutVideo: shouldMute }),
    usd: onlinePrice(model, { seconds: made, resolution: size, referenceSeconds: referenceSeconds ?? made }),
  };
}
