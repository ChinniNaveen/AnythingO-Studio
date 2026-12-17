// Model add-ons (#225): each local model is one plain record, so new ones can be added as data (and, from #227, arrive
// from our online list without a new Studio version). Two rules live here:
//   checkAddon  - an add-on may only bring model files, from a site we allow, into ComfyUI's model folders. Never a program.
//   recommend   - for one computer, exactly one of: Recommended for this computer / Will run, slower / Not tested here /
//                 Won't fit, with one line of why. Nothing is "Recommended" unless we ran it on that kind of card.
// Every address and size below was read from huggingface.co: the first five on 5 Nov 2026, the rest on 17 Nov 2026.
import { MAC_PICTURE_GB } from './pc-check.mjs';

const HF = 'https://huggingface.co';
const file = (repo, path, folder, bytes) => ({ url: `${HF}/${repo}/resolve/main/${path}`, folder, file: path.split('/').pop(), bytes });

const WAN22 = 'Comfy-Org/Wan_2.2_ComfyUI_Repackaged';
const WAN21 = 'Comfy-Org/Wan_2.1_ComfyUI_repackaged';
const WAN_GGUF = 'QuantStack/Wan2.2-I2V-A14B-GGUF';
const EDIT_GGUF = 'unsloth/Qwen-Image-Edit-2511-GGUF';
const QWEN = 'Comfy-Org/Qwen-Image_ComfyUI';
const textEncoder = file(WAN22, 'split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors', 'text_encoders', 6735906897);
const wanVae = file(WAN22, 'split_files/vae/wan_2.1_vae.safetensors', 'vae', 253815318);
const wanLoras = [
  file(WAN22, 'split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors', 'loras', 1226977424),
  file(WAN22, 'split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors', 'loras', 1226977424),
];
const editLora = file('lightx2v/Qwen-Image-Edit-2511-Lightning', 'Qwen-Image-Edit-2511-Lightning-8steps-V1.0-bf16.safetensors', 'loras', 849608296);
const qwenVae = file(QWEN, 'split_files/vae/qwen_image_vae.safetensors', 'vae', 253806246);

/** Store pictures live in one configured folder, and nowhere else: a list can't point a card at another site. */
export const PICTURE_BASE = 'https://studio-assets.example.invalid/pictures/';
// The maker's logo for each model that comes with Studio (18 Nov 2026, taken from the maker's own page). The file lives in
// our pictures folder, so it can be changed there without a new Studio; until it is there, the card keeps its drawing.
const logo = (name) => ({ url: `${PICTURE_BASE}${name}.webp`, kind: 'logo' });

/** The jobs a model can do, in the order the store shows them. */
export const ADDON_JOBS = { pictures: 'Pictures', edit: 'Changing a picture', video: 'Video', talking: 'Talking shots', voice: 'Voice', music: 'Music' };

// What we ran, and where. Only this makes a model "Recommended".
const TESTED_12GB = { card: 'a 12 GB NVIDIA card', vendor: 'nvidia', gpuGb: 12, date: '2026-11' };
// The floor is an estimate, not measured (#50): below it ComfyUI can't keep the working layers on the card.
const NVIDIA_PC = { systems: ['win32', 'linux'], cards: ['nvidia', 'amd', 'intel'] };

/**
 * checked: the day its addresses and sizes were last read from its page.
 * ready: Studio can make with it today, so it is offered for download (it is in MODEL_PACKS).
 * needs.gpuFloorGb: below this it won't fit. needs.ramGb: RAM the run wants. needs.mac: its files run on a Mac (no FP8
 * or INT8, which Metal can't load). needs.macGb: memory a Mac needs for it.
 */
export const ADDONS = [
  { id: 'qwen-image', picture: logo('qwen-image'), ready: true, checked: '2026-11-05', name: 'Qwen-Image 2.1', job: 'pictures', does: 'Characters, places and first frames', makes: ['image'], sample: 'pictures',
    licence: 'Personal use only, not for films you sell. Check its page before selling anything made with it', page: `${HF}/Comfy-Org/Qwen-Image-2.1`,
    needs: { ...NVIDIA_PC, gpuFloorGb: 6, ramGb: 16 }, tested: TESTED_12GB, files: [
      file('Comfy-Org/Qwen-Image-2.1', 'diffusion_models/qwen_image_2.1_int8_convrot.safetensors', 'diffusion_models', 7256783064),
      file('Comfy-Org/Qwen-Image-2.1', 'text_encoders/qwen3vl_8b_int8_convrot.safetensors', 'text_encoders', 9350798360),
      file('Comfy-Org/Qwen-Image-2.1', 'vae/qwen_image_2.1_vae_bf16.safetensors', 'vae', 675509688),
    ] },
  { id: 'qwen-edit', picture: logo('qwen-image-edit'), ready: true, checked: '2026-11-05', name: 'Qwen-Image Edit 2511', job: 'edit', does: 'Later frames, and changing a picture', makes: ['image'], sample: 'edit',
    licence: 'Apache 2.0', page: `${HF}/${EDIT_GGUF}`,
    needs: { ...NVIDIA_PC, gpuFloorGb: 6, ramGb: 16 }, tested: TESTED_12GB, files: [
      file(EDIT_GGUF, 'qwen-image-edit-2511-Q4_K_M.gguf', 'unet', 12842830432),
      editLora,
      file(QWEN, 'split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors', 'text_encoders', 9384670680),
      qwenVae,
    ] },
  { id: 'wan22', picture: logo('wan'), ready: true, checked: '2026-11-05', name: 'Wan 2.2', job: 'video', does: 'Videos between frames', makes: ['video'], sample: 'video',
    licence: 'Apache 2.0 for the main files. Not checked for the rest', page: `${HF}/${WAN_GGUF}`,
    needs: { ...NVIDIA_PC, gpuFloorGb: 6, ramGb: 32 }, tested: TESTED_12GB, files: [
      file(WAN_GGUF, 'HighNoise/Wan2.2-I2V-A14B-HighNoise-Q5_K_M.gguf', 'unet', 10792055296),
      file(WAN_GGUF, 'LowNoise/Wan2.2-I2V-A14B-LowNoise-Q5_K_M.gguf', 'unet', 10792055296),
      ...wanLoras, textEncoder, wanVae,
    ] },
  { id: 'infinitetalk', picture: logo('infinitetalk'), ready: true, checked: '2026-11-05', name: 'InfiniteTalk', job: 'talking', does: 'Lip sync', makes: ['video'], sample: 'talking',
    licence: 'Not checked for all its files', page: `${HF}/Kijai/WanVideo_comfy`,
    needs: { ...NVIDIA_PC, gpuFloorGb: 6, ramGb: 32 }, tested: TESTED_12GB, files: [
      file('city96/Wan2.1-I2V-14B-480P-gguf', 'wan2.1-i2v-14b-480p-Q5_K_M.gguf', 'unet', 12743654784),
      file(WAN21, 'split_files/model_patches/wan2.1_infiniteTalk_single_fp16.safetensors', 'model_patches', 5125258232),
      file('Kijai/WanVideo_comfy', 'Lightx2v/lightx2v_I2V_14B_480p_cfg_step_distill_rank128_bf16.safetensors', 'loras', 1466506280),
      file(WAN21, 'split_files/clip_vision/clip_vision_h.safetensors', 'clip_vision', 1264219396),
      file('Kijai/wav2vec2_safetensors', 'wav2vec2-chinese-base_fp16.safetensors', 'audio_encoders', 190115368),
      textEncoder, wanVae,
    ] },
  { id: 'wan-vace', picture: logo('wan'), ready: true, checked: '2026-11-05', name: 'Wan 2.2 VACE Fun', job: 'video', does: 'Changing a video and keeping its movement', makes: ['video'], sample: 'video',
    licence: 'Apache 2.0', testing: 'Flows does not use this yet. It may not fit a 12 GB graphics card.', page: `${HF}/QuantStack/Wan2.2-VACE-Fun-A14B-GGUF`,
    needs: { ...NVIDIA_PC, gpuFloorGb: 6, ramGb: 32 }, tested: null, files: [
      file('QuantStack/Wan2.2-VACE-Fun-A14B-GGUF', 'HighNoise/Wan2.2-VACE-Fun-A14B-high-noise-Q4_K_S.gguf', 'unet', 10552539040),
      file('QuantStack/Wan2.2-VACE-Fun-A14B-GGUF', 'LowNoise/Wan2.2-VACE-Fun-A14B-low-noise-Q4_K_S.gguf', 'unet', 10552539040),
    ] },

  // Lighter versions for smaller cards. Same model and the same ComfyUI graph as the one they stand in for (lighterOf),
  // with smaller files. None has been run by us: the 8 GB test is #56. Not offered for download until #227 lets a film use them.
  { id: 'wan22-q4', picture: logo('wan'), ready: false, checked: '2026-11-17', lighterOf: 'wan22', name: 'Wan 2.2, lighter (Q4)', job: 'video', does: 'Videos between frames, for cards of about 10 GB', makes: ['video'], sample: 'video',
    licence: 'Apache 2.0 for the main files. Not checked for the rest', page: `${HF}/${WAN_GGUF}`,
    needs: { ...NVIDIA_PC, gpuFloorGb: 6, ramGb: 32 }, tested: null, files: [
      file(WAN_GGUF, 'HighNoise/Wan2.2-I2V-A14B-HighNoise-Q4_K_S.gguf', 'unet', 8748151296),
      file(WAN_GGUF, 'LowNoise/Wan2.2-I2V-A14B-LowNoise-Q4_K_S.gguf', 'unet', 8748151296),
      ...wanLoras, textEncoder, wanVae,
    ] },
  { id: 'wan22-q3', picture: logo('wan'), ready: false, checked: '2026-11-17', lighterOf: 'wan22', name: 'Wan 2.2, lightest (Q3)', job: 'video', does: 'Videos between frames, for cards of about 8 GB. Expect softer detail', makes: ['video'], sample: 'video',
    licence: 'Apache 2.0 for the main files. Not checked for the rest', page: `${HF}/${WAN_GGUF}`,
    needs: { ...NVIDIA_PC, gpuFloorGb: 6, ramGb: 32 }, tested: null, files: [
      file(WAN_GGUF, 'HighNoise/Wan2.2-I2V-A14B-HighNoise-Q3_K_S.gguf', 'unet', 6515012096),
      file(WAN_GGUF, 'LowNoise/Wan2.2-I2V-A14B-LowNoise-Q3_K_S.gguf', 'unet', 6515012096),
      ...wanLoras, textEncoder, wanVae,
    ] },
  { id: 'qwen-edit-q3', picture: logo('qwen-image-edit'), ready: false, checked: '2026-11-17', lighterOf: 'qwen-edit', name: 'Qwen-Image Edit 2511, lighter (Q3)', job: 'edit', does: 'Later frames and changing a picture, for cards of about 8 GB', makes: ['image'], sample: 'edit',
    licence: 'Apache 2.0', page: `${HF}/${EDIT_GGUF}`,
    needs: { ...NVIDIA_PC, gpuFloorGb: 6, ramGb: 16 }, tested: null, files: [
      file(EDIT_GGUF, 'qwen-image-edit-2511-Q3_K_S.gguf', 'unet', 9274468960),
      editLora,
      file(QWEN, 'split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors', 'text_encoders', 9384670680),
      qwenVae,
    ] },
  // For a Mac: no FP8 or INT8 file (Metal can't load them), so the text encoder is the full-size one. Not run by us on any Mac.
  { id: 'qwen-image-mac', picture: logo('qwen-image'), ready: false, checked: '2026-11-17', name: 'Qwen-Image, for Mac', job: 'pictures', does: 'Characters, places and first frames on a Mac with an Apple chip', makes: ['image'], sample: 'pictures',
    licence: 'Apache 2.0', page: `${HF}/city96/Qwen-Image-gguf`, testing: 'This is the first Qwen-Image, not 2.1, and needs its own ComfyUI graph.',
    needs: { systems: ['darwin'], cards: ['apple'], mac: true, macGb: 36, gpuFloorGb: 0, ramGb: 36 }, tested: null, files: [
      file('city96/Qwen-Image-gguf', 'qwen-image-Q4_K_M.gguf', 'unet', 13065746976),
      file(QWEN, 'split_files/text_encoders/qwen_2.5_vl_7b.safetensors', 'text_encoders', 16584415576),
      qwenVae,
    ] },
  { id: 'qwen-edit-mac', picture: logo('qwen-image-edit'), ready: false, checked: '2026-11-17', lighterOf: 'qwen-edit', name: 'Qwen-Image Edit 2511, for Mac', job: 'edit', does: 'Later frames and changing a picture on a Mac with an Apple chip', makes: ['image'], sample: 'edit',
    licence: 'Apache 2.0', page: `${HF}/${EDIT_GGUF}`,
    needs: { systems: ['darwin'], cards: ['apple'], mac: true, macGb: 36, gpuFloorGb: 0, ramGb: 36 }, tested: null, files: [
      file(EDIT_GGUF, 'qwen-image-edit-2511-Q4_K_M.gguf', 'unet', 12842830432),
      editLora,
      file(QWEN, 'split_files/text_encoders/qwen_2.5_vl_7b.safetensors', 'text_encoders', 16584415576),
      qwenVae,
    ] },
];

// ---- Safety -------------------------------------------------------------------------------------------------------

/** Sites an add-on may download from. */
export const ADDON_HOSTS = ['huggingface.co'];
/** ComfyUI's model folders. An add-on can put a file nowhere else. */
export const ADDON_FOLDERS = ['diffusion_models', 'unet', 'text_encoders', 'clip', 'vae', 'loras', 'model_patches', 'clip_vision', 'audio_encoders', 'checkpoints', 'controlnet', 'upscale_models', 'embeddings', 'style_models'];
/** Model files and their small text companions. Not .pt, .pth, .bin or .ckpt: those formats can carry a program. */
export const ADDON_FILE_TYPES = ['.safetensors', '.gguf', '.onnx', '.json', '.txt'];
const SYSTEMS = ['win32', 'darwin', 'linux'];
const CARDS = ['nvidia', 'amd', 'intel', 'apple'];

// Names Windows keeps for devices: a file called NUL.gguf can never be written.
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
const plainName = (name) => typeof name === 'string' && name.length > 0 && name.length <= 120 && name === name.trim()
  && !/[\\/:*?"<>|\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(name) && !name.startsWith('.') && !name.endsWith('.') && !name.includes('..') && !RESERVED.test(name);

/** Everything wrong with a list of files to download. Used by checkAddon, and again by the installer before it downloads. */
export function checkFiles(files, { hosts = ADDON_HOSTS, needSha = false } = {}) {
  const wrong = [];
  if (!Array.isArray(files) || !files.length) return ['It has no files.'];
  for (const f of files) {
    const name = typeof f?.file === 'string' ? f.file : '';
    const label = name.slice(0, 60) || 'A file';
    const url = typeof f?.url === 'string' ? safeUrl(f.url, hosts) : null;
    if (!url) wrong.push(`${label}: its address must be https on an allowed site (${hosts.join(', ')}), with no sign-in in it.`);
    // huggingface.co/<owner>/<repo>/resolve/<version>/<path to the file>: a file in a model repository, nothing else on the site
    else if (!/^\/[^/]+\/[^/]+\/resolve\/[^/]+\/.+/.test(url.pathname) || /^\/(spaces|datasets|login|api|join|settings)\//i.test(url.pathname)) wrong.push(`${label}: its address must point at a file in a model's own page, not anything else on the site.`);
    if (!plainName(name)) wrong.push(`${label}: its file name must be a plain name, not a path.`);
    else if (!ADDON_FILE_TYPES.some((ext) => name.toLowerCase().endsWith(ext))) wrong.push(`${label}: only model files are allowed (${ADDON_FILE_TYPES.join(', ')}), never programs.`);
    else if (url && safeDecode(url.pathname.split('/').pop()) !== name) wrong.push(`${label}: its name must be the file its address points at.`);
    if (typeof f?.folder !== 'string' || !ADDON_FOLDERS.includes(f.folder)) wrong.push(`${label}: it must go into one of ComfyUI's model folders.`);
    if (!Number.isSafeInteger(f?.bytes) || f.bytes <= 0) wrong.push(`${label}: it must say its size.`);
    // A SHA-256 is the file's fingerprint: the download is checked against it before the file takes its name.
    if (f?.sha256 != null ? !(typeof f.sha256 === 'string' && /^[a-f0-9]{64}$/.test(f.sha256)) : needSha) wrong.push(`${label}: it must give its SHA-256 fingerprint (64 letters and numbers).`);
  }
  return wrong;
}
const safeDecode = (part) => { try { return decodeURIComponent(part); } catch { return ''; } };

/** Everything wrong with an add-on, in plain words. An empty list means it may be listed and downloaded. */
export function checkAddon(addon, { hosts = ADDON_HOSTS, needSha = false } = {}) {
  const wrong = [];
  const a = addon && typeof addon === 'object' && !Array.isArray(addon) ? addon : {};
  if (typeof a.id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,48}$/.test(a.id) || RESERVED.test(a.id)) wrong.push('Its id must be short, lower-case letters, numbers and dashes.');
  if (typeof a.name !== 'string' || !a.name.trim() || a.name.length > 80) wrong.push('It needs a name of at most 80 letters.');
  if (typeof a.job !== 'string' || !Object.hasOwn(ADDON_JOBS, a.job)) wrong.push(`Its job must be one of: ${Object.keys(ADDON_JOBS).join(', ')}.`);
  if (typeof a.licence !== 'string' || !a.licence.trim()) wrong.push('It must say its licence.');
  if (typeof a.page !== 'string' || !safeUrl(a.page, hosts)) wrong.push('Its page must be an https address on an allowed site.');
  const needs = a.needs && typeof a.needs === 'object' ? a.needs : null;
  if (!needs) wrong.push('It must say what it needs.');
  else {
    if (!Array.isArray(needs.systems) || !needs.systems.length || needs.systems.some((s) => !SYSTEMS.includes(s))) wrong.push('It must say which systems it runs on (win32, darwin, linux).');
    if (!Array.isArray(needs.cards) || !needs.cards.length || needs.cards.some((c) => !CARDS.includes(c))) wrong.push('It must say which graphics cards it runs on.');
    if (typeof needs.gpuFloorGb !== 'number' || !(needs.gpuFloorGb >= 0) || typeof needs.ramGb !== 'number' || !(needs.ramGb > 0)) wrong.push('It must say the graphics memory and RAM it needs.');
  }
  if (a.tested != null && !(typeof a.tested === 'object' && typeof a.tested.card === 'string' && a.tested.card && CARDS.includes(a.tested.vendor) && typeof a.tested.gpuGb === 'number' && a.tested.gpuGb > 0)) wrong.push('What it was tested on must name the card, its maker and its memory.');
  if (a.picture != null && !pictureOk(a.picture)) wrong.push('Its picture must be a .png, .jpg or .webp in our own pictures folder, marked sample, illustration or logo.');
  // A ComfyUI node the model needs. An add-on never installs one: it only names it and links to its page.
  if (a.nodes != null && !(Array.isArray(a.nodes) && a.nodes.length <= 10 && a.nodes.every((n) => n && typeof n === 'object' && typeof n.name === 'string' && /^[\w .()+-]{1,60}$/.test(n.name) && typeof n.page === 'string' && /^https:\/\/github\.com\/[\w.-]{1,60}\/[\w.-]{1,100}\/?$/.test(n.page) && safeUrl(n.page, ADDON_NODE_HOSTS)))) wrong.push('A ComfyUI node it needs must have a plain name and the https address of its own page on github.com.');
  return [...wrong, ...checkFiles(a.files, { hosts, needSha })];
}

export const PICTURE_KINDS = { sample: 'Sample', illustration: 'Illustration', logo: 'Logo' };
/** A store picture: { url, kind }. kind 'sample' = this model or plugin made it; 'illustration' = it did not; 'logo' = its maker's logo. */
export function pictureOk(picture) {
  if (!picture || typeof picture !== 'object' || Array.isArray(picture) || !Object.hasOwn(PICTURE_KINDS, picture.kind) || typeof picture.url !== 'string' || !picture.url.startsWith(PICTURE_BASE)) return false;
  return /^[a-z0-9][a-z0-9-]{0,60}\.(png|jpg|jpeg|webp)$/.test(picture.url.slice(PICTURE_BASE.length));
}

/** Where a node's page may be. */
export const ADDON_NODE_HOSTS = ['github.com'];

/**
 * A download may be sent on to the site's own file servers, and nowhere else. Hugging Face names them under
 * huggingface.co and hf.co (cdn-lfs.hf.co, cas-bridge.xethub.hf.co and others) and changes them from time to time, so
 * the rule is the two family names, https only.
 */
export function downloadHopOk(value) {
  let url;
  try { url = new URL(String(value)); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return host === 'huggingface.co' || host.endsWith('.huggingface.co') || host === 'hf.co' || host.endsWith('.hf.co');
}

/**
 * The add-ons in a list from online (#227), checked one by one. Throws when the list itself is in the wrong form.
 * An add-on is refused, with the reason, when it fails the safety check, has no SHA-256 for a file, repeats an id, or
 * uses the id of a model that comes with Studio (those change only with a new Studio). Every add-on from online is
 * marked `online` and is not ready: Studio can't make with it until it has a graph for it.
 */
export function checkAddonList(list, { builtIn = ADDONS } = {}) {
  if (!list || typeof list !== 'object' || list.format !== 1 || !Number.isSafeInteger(list.version) || list.version < 1 || !Array.isArray(list.addons) || list.addons.length > 200) throw new Error('This model list is in the wrong form.');
  const taken = new Set(builtIn.map((a) => a.id));
  const addons = [], refused = [];
  for (const addon of list.addons) {
    const id = typeof addon?.id === 'string' ? addon.id.slice(0, 50) : '(no id)';
    const wrong = checkAddon(addon, { needSha: true });
    // The store shows these as text, so they must be text: anything else would break the screen for everyone.
    if (!wrong.length && !(typeof addon.does === 'string' && addon.does.trim() && addon.does.length <= 160)) wrong.push('It must say what it does, in at most 160 letters.');
    if (!wrong.length && addon.testing != null && !(typeof addon.testing === 'string' && addon.testing.length <= 300)) wrong.push('Its testing note must be text of at most 300 letters.');
    if (!wrong.length && taken.has(addon.id)) wrong.push(builtIn.some((a) => a.id === addon.id) ? 'A model that comes with AnythingO Studio can only change with a new Studio.' : 'Its id is used twice in the list.');
    if (wrong.length) { refused.push({ id, why: wrong[0] }); continue; }
    taken.add(addon.id);
    addons.push(plainAddon(addon));
  }
  return { version: list.version, addons, refused };
}

// Only the fields Studio knows are copied from a list, each as the kind of value it should be. Anything else in the
// list is dropped, and a list can't say an add-on is ready, installed or built in.
function plainAddon(a) {
  const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
  const n = a.needs;
  return {
    id: a.id, name: a.name.trim(), job: a.job, does: a.does.trim().replace(/\.$/, ''), licence: a.licence.trim(), page: a.page,
    makes: Array.isArray(a.makes) ? a.makes.filter((m) => typeof m === 'string').slice(0, 6).map((m) => m.slice(0, 20)) : [],
    needs: { systems: [...n.systems], cards: [...n.cards], gpuFloorGb: n.gpuFloorGb, ramGb: n.ramGb, ...(n.mac === true ? { mac: true } : {}), ...(typeof n.macGb === 'number' && n.macGb > 0 ? { macGb: n.macGb } : {}) },
    tested: a.tested ? { vendor: a.tested.vendor, card: text(a.tested.card, 80), gpuGb: a.tested.gpuGb } : null,
    files: a.files.map((f) => ({ file: f.file, folder: f.folder, bytes: f.bytes, sha256: f.sha256, url: f.url })),
    ...(Array.isArray(a.nodes) && a.nodes.length ? { nodes: a.nodes.map((node) => ({ name: node.name, page: node.page })) } : {}),
    ...(a.picture ? { picture: { url: a.picture.url, kind: a.picture.kind } } : {}),
    ...(a.testing ? { testing: a.testing } : {}),
    checked: typeof a.checked === 'string' && /^\d{4}-\d\d-\d\d$/.test(a.checked) ? a.checked : '',
    ready: false, online: true,
  };
}

/** The add-ons Studio shows: the ones that come with it, then the checked ones from online. */
export const mergeAddons = (builtIn = ADDONS, online = []) => [...builtIn, ...(Array.isArray(online) ? online : []).filter((a) => a && a.online && !builtIn.some((b) => b.id === a.id))];
function safeUrl(value, hosts) {
  let url;
  try { url = new URL(String(value)); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.includes(url.hostname)) return null;
  if (url.pathname.split('/').some((part) => { try { return decodeURIComponent(part) === '..'; } catch { return true; } })) return null;
  return url;
}

// ---- Recommendation -----------------------------------------------------------------------------------------------

export const RECOMMEND_WORDS = { recommended: 'Recommended for this computer', slower: 'Will run, slower', untested: 'Not tested here', wontfit: "Won't fit" };
const VENDOR_WORD = { amd: 'AMD', intel: 'Intel', apple: 'Apple', nvidia: 'NVIDIA' };
const SYSTEM_WORD = { win32: 'Windows', darwin: 'a Mac', linux: 'Linux' };
const totalBytes = (addon) => (Array.isArray(addon?.files) ? addon.files : []).reduce((sum, f) => sum + (Number(f?.bytes) || 0), 0);
const gb = (bytes) => Math.ceil(bytes / 1e9);
const aOrAn = (n) => (/^(8|11|18)/.test(String(n)) ? 'an' : 'a');

/**
 * computer: { platform: 'win32' | 'darwin' | 'linux', gpu: pickGpu()'s card or null, ramGb, freeBytes (on the models
 * drive), missingBytes (what is still to download, when known; otherwise the whole size is used) }.
 * Returns { state, label, why, disk } where disk is '' or a line saying the drive is too full to download it. The drive
 * does not change the state: a model can suit the computer and still need space freed first.
 */
export function recommend(addon, computer) {
  const { platform = 'win32', gpu = null, ramGb = 0, freeBytes = null, missingBytes = null } = computer || {};
  const needs = addon?.needs || {};
  const need = missingBytes ?? totalBytes(addon);
  const disk = freeBytes != null && need > 0 && freeBytes < need + 1e9 ? `It needs ${gb(need)} GB on the drive and ${Math.max(0, Math.floor(freeBytes / 1e9))} GB is free.` : '';
  const say = (state, why) => ({ state, label: RECOMMEND_WORDS[state], why, disk });
  if (!addon || typeof addon !== 'object') return say('untested', 'This model has no details, so we cannot tell.');
  const graphics = !['voice', 'music'].includes(addon.job);
  const systems = Array.isArray(needs.systems) ? needs.systems : [];
  // Only what we ran counts, and only when it says how much memory the card had.
  const tested = addon.tested && Number(addon.tested.gpuGb) > 0 && addon.tested.vendor ? addon.tested : null;
  const vendor = gpu?.vendor || 'nvidia'; // the same reading as fitJobs: a card with no maker named came from nvidia-smi
  const ram = Math.round(Number(ramGb) || 0); // a "32 GB" PC reports about 31.9

  if (!systems.includes(platform)) return say('wontfit', `It is made for ${systems.map((s) => SYSTEM_WORD[s] || s).join(' and ') || 'another kind of computer'}, not ${SYSTEM_WORD[platform] || 'this computer'}.`);
  if (vendor === 'builtin') return graphics ? say('wontfit', `This computer has built-in graphics only (${gpu.name}), which can't run it. Use an online model.`) : say('untested', 'It runs without a graphics card, but slowly. We have not timed it.');
  if (!gpu?.totalGb) return say('untested', "We couldn't read this computer's graphics card, so we can't tell.");

  if (vendor === 'apple') {
    if (graphics && !needs.mac) return say('wontfit', "Its files are in a form a Mac can't load (FP8 or INT8).");
    if (addon.job === 'video' || addon.job === 'talking') return say('wontfit', 'Too slow on a Mac: one 2 second clip took about 80 minutes on an M1 Max.');
    const macGb = needs.macGb || MAC_PICTURE_GB;
    if (graphics && gpu.totalGb < macGb) return say('wontfit', `It needs a Mac with at least ${macGb} GB of memory and this Mac has ${gpu.totalGb} GB.`);
    if (tested?.vendor === 'apple' && gpu.totalGb >= tested.gpuGb) return say('recommended', `We ran it on ${tested.card}.`);
    return say('untested', 'We have not run it on a Mac yet. Its files are the kind a Mac can load.');
  }
  if (!(Array.isArray(needs.cards) ? needs.cards : []).includes(vendor)) return say('wontfit', `It does not run on ${VENDOR_WORD[vendor] || 'this kind of'} cards.`);
  if (gpu.totalGb < (Number(needs.gpuFloorGb) || 0)) return say('wontfit', `It needs at least ${needs.gpuFloorGb} GB of graphics memory and this card has ${gpu.totalGb} GB.`);
  if (!tested) return say('untested', 'We have not run this model ourselves yet.');
  if (vendor !== tested.vendor) return say('untested', `Not tested on ${VENDOR_WORD[vendor] || 'this kind of'} cards (we ran it on ${tested.card}).`);
  if (gpu.totalGb < tested.gpuGb) return say('untested', `Not tested on ${aOrAn(gpu.totalGb)} ${gpu.totalGb} GB card (we ran it on ${tested.gpuGb} GB): it may be very slow or stop part way.`);
  if (ram && needs.ramGb && ram < needs.ramGb) return say('slower', `The card is the kind we ran it on, but it wants ${needs.ramGb} GB of RAM and this computer has ${ram} GB, so it will lean on the disk.`);
  return say('recommended', `We ran it on ${tested.card}.`);
}

/** The add-ons for one computer, best first within each job: recommended, slower, not tested, won't fit. */
export function addonsFor(computer, addons = ADDONS) {
  const order = ['recommended', 'slower', 'untested', 'wontfit'];
  const jobs = Object.keys(ADDON_JOBS);
  return addons.map((addon, i) => ({ addon, i, fit: recommend(addon, computer) }))
    .sort((a, b) => jobs.indexOf(a.addon.job) - jobs.indexOf(b.addon.job) || order.indexOf(a.fit.state) - order.indexOf(b.fit.state) || a.i - b.i)
    .map(({ addon, fit }) => ({ ...addon, fit }));
}

/**
 * The store's list for one computer (#226): every add-on with what is on this computer (from the installer's status,
 * which only knows the ready ones) and its recommendation. A model that is not ready has nothing to install yet.
 * status: the packs from model-packs-status; computer: as for recommend, without missingBytes.
 */
export function storeItems(status = [], computer = {}, addons = ADDONS) {
  const byId = new Map((Array.isArray(status) ? status : []).filter((p) => p && typeof p === 'object').map((p) => [p.id, p]));
  return addonsFor(computer, addons).map(({ fit, ...addon }) => {
    const here = addon.ready ? byId.get(addon.id) : null;
    const bytes = addon.files.reduce((sum, f) => sum + f.bytes, 0);
    const known = !!here?.known;
    const missingBytes = known && Number.isFinite(here.missingBytes) ? here.missingBytes : bytes;
    return {
      ...addon, bytes, known, coming: !addon.ready,
      files: Array.isArray(here?.files) && here.files.length ? here.files : addon.files,
      installed: !!here?.installed, missingBytes, partBytes: here?.partBytes || 0,
      canRemove: !!here?.canRemove, removeBytes: here?.removeBytes || 0, recorded: !!here?.recorded, licenceAccepted: !!here?.licenceAccepted,
      // Nothing is downloaded for a model that is not ready, so it has no disk line.
      fit: !addon.ready ? { ...fit, disk: '' } : known && !here.installed ? recommend(addon, { ...computer, missingBytes: Math.max(0, missingBytes - (here.partBytes || 0)) }) : here?.installed ? { ...fit, disk: '' } : fit,
    };
  });
}

/** Which cards a filter shows: 'all', 'fits' (not Won't fit) or 'installed'. */
export const storeFilter = (items, view) => items.filter((item) => (view === 'fits' ? item.fit.state !== 'wontfit' : view === 'installed' ? item.installed : true));
