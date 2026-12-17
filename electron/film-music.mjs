// Music for a film, made on this PC with ACE-Step 1.5 Turbo in ComfyUI. A cue is made for one scene or the whole film,
// trimmed to its length with a fade, and kept in 05-music. Scene cues can be joined into one bed for Finish the film.
// Nothing made earlier is overwritten.
import { mkdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { readFilmBoard } from './film-board.mjs';
import { DEFAULT_STYLE, LONGEST, MUSIC_KEYS, SHORTEST } from '../src/music-options.mjs';
import { isEditOnly } from '../src/edit-only.mjs';
import { atomicWrite, readJsonSafe, safeFilename, withFileQueue } from './safe-fs.mjs';
import { rebaseMusic, relativizeMusic } from './path-rel.mjs';

export { DEFAULT_STYLE, LONGEST, MUSIC_KEYS, SHORTEST };

export const MUSIC_FILE = 'flows-music.json';
export const MUSIC_FOLDER = '05-music';
export const MODELS = { unet: 'acestep_v1.5_turbo.safetensors', clip1: 'qwen_0.6b_ace15.safetensors', clip2: 'qwen_1.7b_ace15.safetensors', vae: 'ace_1.5_vae.safetensors' };
// ACE-Step leaves about 7.5 s near-silent at the end, so it is asked for this much more and the tail is cut.
export const TAIL = 8;

const exists = async (file) => { try { await stat(file); return true; } catch { return false; } };
const safe = (name) => safeFilename(String(name || 'music').replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/ /g, '-'), 'music', 40);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const fail = (text) => { throw new Error(text); };

/** What a cue is asked to be. Throws a plain sentence when something is out of range. */
export function cueRequest(input = {}) {
  const seconds = Math.round(Number(input.seconds));
  if (!Number.isFinite(seconds) || seconds < SHORTEST || seconds > LONGEST) throw new Error(`A cue can be ${SHORTEST} to ${LONGEST} seconds long. For a longer film, make one cue per scene and join them.`);
  const style = String(input.style || '').replace(/\s+/g, ' ').trim().slice(0, 600) || DEFAULT_STYLE;
  const bpm = clamp(Math.round(Number(input.bpm) || 80), 40, 200);
  const key = MUSIC_KEYS.includes(input.key) ? input.key : 'E minor';
  const lyrics = String(input.lyrics || '').trim().slice(0, 4000) || '[Instrumental]';
  const seed = Number.isInteger(input.seed) && input.seed >= 0 ? input.seed : Math.floor(Math.random() * 2147483647);
  const target = String(input.target || 'film');
  const name = String(input.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  // The language the lyrics are sung in (Song, 16 Nov 2026). Instrumental cues stay English, as before.
  const language = MUSIC_LANGUAGES.includes(input.language) ? input.language : 'en';
  return { target, seconds, style, bpm, key, lyrics, seed, name, language };
}

// Languages ACE-Step 1.5's text encoder takes that Studio offers for songs.
export const MUSIC_LANGUAGES = ['en', 'te', 'hi', 'ta'];

/**
 * The ComfyUI graph, from the built-in audio_ace_step_1_5_split template (ComfyUI 0.44, no custom nodes). format 'flac'
 * keeps the take untouched for the Song finish step; cues stay MP3 as before.
 */
export function musicGraph(cue, prefix, format = 'mp3') {
  const asked = cue.seconds + TAIL;
  return {
    104: { class_type: 'UNETLoader', inputs: { unet_name: MODELS.unet, weight_dtype: 'default' } },
    105: { class_type: 'DualCLIPLoader', inputs: { clip_name1: MODELS.clip1, clip_name2: MODELS.clip2, type: 'ace', device: 'default' } },
    106: { class_type: 'VAELoader', inputs: { vae_name: MODELS.vae } },
    98: { class_type: 'EmptyAceStep1.5LatentAudio', inputs: { seconds: asked, batch_size: 1 } },
    94: { class_type: 'TextEncodeAceStepAudio1.5', inputs: { clip: ['105', 0], tags: cue.style, lyrics: cue.lyrics, seed: cue.seed, bpm: cue.bpm, duration: asked, timesignature: '4', language: cue.language || 'en', keyscale: cue.key, generate_audio_codes: true, cfg_scale: 2.0, temperature: 0.85, top_p: 0.9, top_k: 0, min_p: 0.0 } },
    47: { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['94', 0] } },
    78: { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['104', 0], shift: 3.0 } },
    3: { class_type: 'KSampler', inputs: { model: ['78', 0], seed: cue.seed, steps: 8, cfg: 1.0, sampler_name: 'euler', scheduler: 'simple', positive: ['94', 0], negative: ['47', 0], latent_image: ['98', 0], denoise: 1.0 } },
    18: { class_type: 'VAEDecodeAudio', inputs: { samples: ['3', 0], vae: ['106', 0] } },
    107: { class_type: 'SaveAudioAdvanced', inputs: { audio: ['18', 0], filename_prefix: prefix, ...(format === 'flac' ? { format: 'flac' } : { format: 'mp3', 'format.quality': 'V0' }) } },
  };
}

/** Plain sentence for what ComfyUI lacks, or ''. info is ComfyUI's /object_info. */
export function missingForMusic(info) {
  if (!info?.['TextEncodeAceStepAudio1.5'] || !info?.['EmptyAceStep1.5LatentAudio'] || !info?.SaveAudioAdvanced) return 'This ComfyUI has no ACE-Step 1.5 nodes. Update ComfyUI to 0.44 or later.';
  const choices = (node, key) => info[node]?.input?.required?.[key]?.[0] || [];
  const want = [['UNETLoader', 'unet_name', MODELS.unet], ['DualCLIPLoader', 'clip_name1', MODELS.clip1], ['DualCLIPLoader', 'clip_name2', MODELS.clip2], ['VAELoader', 'vae_name', MODELS.vae]];
  const gone = want.filter(([node, key, file]) => Array.isArray(choices(node, key)) && choices(node, key).length && !choices(node, key).includes(file)).map(([, , file]) => file);
  return gone.length ? `The music model is not fully installed in ComfyUI. Missing: ${gone.join(', ')}.` : '';
}

/** The trim: keep the asked length, fade out the last 2 s (1 s for short cues), and keep peaks under full scale. */
export function finishArgs(raw, out, seconds) {
  const fade = seconds >= 10 ? 2 : 1;
  return ['-v', 'error', '-y', '-i', raw, '-af', `atrim=0:${seconds},asetpts=N/SR/TB,afade=t=out:st=${seconds - fade}:d=${fade},volume=-2dB,alimiter=limit=0.89:level=false`, '-ar', '48000', '-ac', '2', '-c:a', 'libmp3lame', '-q:a', '2', out];
}

/** Scene cues joined in scene order. Each part is trimmed or padded to its scene's length, with short fades at the joins. */
export function joinArgs(parts, out) {
  const inputs = parts.flatMap((p) => (p.file ? ['-i', p.file] : ['-f', 'lavfi', '-t', String(p.seconds), '-i', 'anullsrc=r=48000:cl=stereo']));
  const filters = parts.map((p, i) => {
    const fade = Math.min(0.75, p.seconds / 4);
    return `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=0:${p.seconds},asetpts=N/SR/TB${i ? `,afade=t=in:st=0:d=${fade}` : ''}${i < parts.length - 1 ? `,afade=t=out:st=${p.seconds - fade}:d=${fade}` : ''}[m${i}]`;
  });
  filters.push(`${parts.map((_, i) => `[m${i}]`).join('')}concat=n=${parts.length}:v=0:a=1[out]`);
  return ['-v', 'error', '-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[out]', '-c:a', 'libmp3lame', '-q:a', '2', out];
}

const normalizeMusic = (data) => ({
  style: String(data?.style || ''),
  chosen: String(data?.chosen || ''),
  cues: Array.isArray(data?.cues) ? data.cues : [],
  placed: Array.isArray(data?.placed) ? data.placed : [],
});

async function readMusicChecked(root, { strict = false } = {}) {
  const file = join(root, MUSIC_FILE);
  const res = await readJsonSafe(file, { fallback: () => ({}), backup: true });
  if (strict && res.error) throw new Error('The film music list (flows-music.json) could not be read, so it was not overwritten.');
  return rebaseMusic(root, normalizeMusic(res.data));
}

export async function readMusic(root) {
  return readMusicChecked(root);
}
const saveMusic = async (root, music, { portable = false } = {}) => {
  const toDisk = portable ? relativizeMusic(root, music) : music;
  await atomicWrite(join(root, MUSIC_FILE), JSON.stringify(toDisk, null, 2), { backup: true });
  return music;
};

/**
 * How long each scene runs: the chosen clips when they exist (as Finish the film will use them), otherwise the planned
 * shot lengths, otherwise 5 s a shot. tools.info(file) -> { seconds }.
 */
export async function sceneLengths(board, tools = {}) {
  const live = (board.shots || []).filter((s) => !isEditOnly(s));
  // Read each chosen clip's length once, a few at a time: one ffmpeg after another made the tab wait on long films.
  const lengths = new Map();
  if (tools.info) {
    const files = [...new Set(live.map((s) => s.picked).filter(Boolean))];
    let next = 0;
    const worker = async () => { while (next < files.length) { const file = files[next++]; try { lengths.set(file, await exists(file) ? (await tools.info(file)).seconds || 0 : 0); } catch { lengths.set(file, 0); } } };
    await Promise.all(Array.from({ length: Math.min(6, files.length) }, worker));
  }
  const rows = [];
  for (const scene of board.scenes || []) {
    const shots = live.filter((s) => String(s.scene) === String(scene.scene));
    let seconds = 0; let fromClips = 0;
    for (const shot of shots) {
      const length = (shot.picked && lengths.get(shot.picked)) || 0;
      if (length) fromClips += 1;
      seconds += length || shot.duration || 5;
    }
    rows.push({ scene: String(scene.scene), title: scene.title || '', look: scene.sceneLook || '', shots: shots.length, seconds: Math.round(seconds * 10) / 10, fromClips });
  }
  return rows;
}

/** Everything the Music tab shows. */
export async function musicPlan(root, tools = {}) {
  const board = await readFilmBoard(root);
  const music = await readMusic(root);
  const scenes = await sceneLengths(board, tools);
  const cues = [];
  for (const cue of music.cues) cues.push({ ...cue, missing: !await exists(cue.file) });
  const shots = new Set((board.shots || []).filter((s) => !isEditOnly(s)).map((s) => String(s.number)));
  const placed = [];
  for (const cue of music.placed) placed.push({ ...cue, missing: !await exists(cue.file), ...(cue.shot !== undefined && !shots.has(String(cue.shot)) ? { noShot: true } : {}) });
  return { name: board.name, root, scenes, seconds: Math.round(scenes.reduce((t, s) => t + s.seconds, 0) * 10) / 10, style: music.style, chosen: music.chosen && await exists(music.chosen) ? music.chosen : '', cues, placed,
    shots: (board.shots || []).filter((s) => !isEditOnly(s)).map((s) => ({ number: String(s.number), scene: String(s.scene ?? ''), title: s.title || '' })) };
}

export const CUE_LANES = { sound: 'Score', songs: 'Songs' };

/**
 * Puts one of this film's music pieces in the film's cue list (#166 part C): on the Score or Songs lane, at a shot (it
 * moves with that shot) or at a time in seconds. A film can have many: a main theme, scene cues, songs, end credits.
 * Make a cut from the film puts each one on its lane at its place. Returns the saved list.
 */
export async function placeCue(root, input = {}, { portable = false } = {}) {
  return withFileQueue(join(root, MUSIC_FILE), async () => {
    const music = await readMusicChecked(root, { strict: true });
    const file = String(input.file || '');
    const cue = music.cues.find((c) => c.file === file) || fail('That file is not one of this film\'s music cues.');
    const lane = input.lane === undefined ? 'sound' : String(input.lane);
    if (!CUE_LANES[lane]) fail('A cue goes on the Score (sound) or Songs (songs) lane.');
    const place = {};
    if (input.shot !== undefined && input.shot !== '') {
      const board = await readFilmBoard(root);
      const shot = (board.shots || []).find((s) => String(s.number) === String(input.shot) && !isEditOnly(s));
      if (!shot) fail(`There is no shot ${input.shot} in this film to place the music at.`);
      place.shot = String(shot.number);
    } else {
      const time = Number(input.time ?? 0);
      if (!Number.isFinite(time) || time < 0 || time > 6 * 3600) fail('A cue starts at 0 seconds or later.');
      place.time = Math.round(time * 1000) / 1000;
    }
    const title = String(input.title || cue.title || basename(file)).replace(/\s+/g, ' ').trim().slice(0, 80);
    const record = { id: `cue-${Date.now().toString(36)}-${music.placed.length + 1}`, file, title, lane, ...place };
    music.placed.push(record);
    await saveMusic(root, music, { portable });
    return music.placed;
  });
}

/** Takes a cue out of the film's cue list. The music file stays. */
export async function unplaceCue(root, id, { portable = false } = {}) {
  return withFileQueue(join(root, MUSIC_FILE), async () => {
    const music = await readMusicChecked(root, { strict: true });
    const before = music.placed.length;
    music.placed = music.placed.filter((c) => c.id !== String(id));
    if (music.placed.length === before) fail('That cue is not in the film\'s cue list.');
    await saveMusic(root, music, { portable });
    return music.placed;
  });
}

const nextFile = async (folder, stem) => {
  for (let n = 1; n < 10000; n += 1) { const file = join(folder, `${stem}-v${String(n).padStart(3, '0')}.mp3`); if (!await exists(file)) return file; }
  throw new Error('Too many music files with this name.');
};

/**
 * Makes one cue. tools: { comfy(path, { method, body }) -> json, download(url, file), ffmpeg(args), wait(ms), signal, emit(update) }
 */
export async function makeCue(root, input, tools) {
  const cue = cueRequest(input);
  const board = await readFilmBoard(root);
  const free = cue.target === 'custom'; // music from a description, not tied to the film or a scene
  const scene = cue.target === 'film' || free ? null : (board.scenes || []).find((s) => String(s.scene) === cue.target);
  if (cue.target !== 'film' && !free && !scene) throw new Error('That scene is no longer in this film.');
  const label = scene ? `scene ${scene.scene}` : free ? 'your description' : 'the whole film';
  const emit = tools.emit || (() => {});
  const wait = tools.wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
  emit({ text: `Checking the music model for ${label}…` });
  const issue = missingForMusic(await tools.comfy('/object_info'));
  if (issue) throw new Error(issue);
  const stem = safe(scene ? `scene-${scene.scene}` : free ? 'music' : 'film');
  const prefix = `Flows/music/${safe(board.name)}-${stem}-${Date.now()}`;
  const queued = await tools.comfy('/prompt', { method: 'POST', body: { prompt: musicGraph(cue, prefix) } });
  if (!queued?.prompt_id) throw new Error('Music could not start. Check the ComfyUI queue and try again.');
  emit({ text: `Making ${cue.seconds} s of music for ${label}… this usually takes under a minute.` });
  const deadline = Date.now() + 20 * 60 * 1000;
  let found = null;
  while (!found) {
    if (tools.signal?.aborted) { await tools.comfy('/interrupt', { method: 'POST', body: {} }).catch(() => {}); return { stopped: true }; }
    if (Date.now() > deadline) throw new Error('Music is taking much longer than expected. Check ComfyUI.');
    await wait(1500);
    const job = (await tools.comfy(`/history/${queued.prompt_id}`))?.[queued.prompt_id];
    if (job?.status?.status_str === 'error') throw new Error('Music stopped in ComfyUI. Check GPU memory, or try a shorter cue.');
    for (const output of Object.values(job?.outputs || {})) {
      const file = (output.audio || []).find((item) => /\.(mp3|flac|wav|opus|ogg)$/i.test(item.filename || ''));
      if (file) found = file;
    }
    if (!found && job?.status?.completed) throw new Error('ComfyUI finished without a music file.');
  }
  const folder = join(root, MUSIC_FOLDER);
  await mkdir(join(folder, 'raw'), { recursive: true });
  const out = await nextFile(folder, stem);
  const raw = join(folder, 'raw', basename(out).replace(/\.mp3$/, `-raw.${found.filename.split('.').pop()}`));
  await tools.download(`/view?${new URLSearchParams({ filename: found.filename, subfolder: found.subfolder || '', type: found.type || 'output' })}`, raw);
  emit({ text: 'Trimming the end and evening out the level…' });
  await mkdir(dirname(out), { recursive: true });
  await tools.ffmpeg(finishArgs(raw, out, cue.seconds));
  const record = { id: `${stem}-${Date.now()}`, target: cue.target, title: scene ? `Scene ${scene.scene}${scene.title ? `: ${scene.title}` : ''}` : free ? (cue.name || 'From a description') : 'Whole film', seconds: cue.seconds, style: cue.style, bpm: cue.bpm, key: cue.key, lyrics: cue.lyrics, seed: cue.seed, model: 'ACE-Step 1.5 Turbo (this PC)', file: out, raw, at: new Date().toISOString() };
  await withFileQueue(join(root, MUSIC_FILE), async () => {
    const music = await readMusicChecked(root, { strict: true });
    music.cues.push(record);
    music.style = cue.style;
    if (cue.target === 'film' && !music.chosen) music.chosen = out;
    await saveMusic(root, music, { portable: !!tools?.portable });
  });
  emit({ text: `Music ready: ${basename(out)}` });
  return record;
}

/** Joins the newest cue of every scene (silence where a scene has none). tools: { ffmpeg(args), info(file) } */
export async function joinScenes(root, tools) {
  const board = await readFilmBoard(root);
  const initial = await readMusicChecked(root, { strict: true });
  const scenes = await sceneLengths(board, tools);
  if (!scenes.length) throw new Error('This film has no scenes yet.');
  const parts = [];
  for (const scene of scenes) {
    const cue = [...initial.cues].reverse().find((c) => c.target === scene.scene && c.file);
    parts.push({ scene: scene.scene, seconds: scene.seconds, file: cue && await exists(cue.file) ? cue.file : '' });
  }
  if (!parts.some((p) => p.file)) throw new Error('Make music for at least one scene first.');
  const folder = join(root, MUSIC_FOLDER);
  await mkdir(folder, { recursive: true });
  const out = await nextFile(folder, 'score');
  await tools.ffmpeg(joinArgs(parts, out));
  const seconds = Math.round(parts.reduce((t, p) => t + p.seconds, 0) * 10) / 10;
  await withFileQueue(join(root, MUSIC_FILE), async () => {
    const music = await readMusicChecked(root, { strict: true });
    music.cues.push({ id: `score-${Date.now()}`, target: 'score', title: 'All scenes joined', seconds, style: '', file: out, parts: parts.map((p) => ({ scene: p.scene, file: p.file })), model: 'Joined on this PC', at: new Date().toISOString() });
    music.chosen = out;
    await saveMusic(root, music, { portable: !!tools?.portable });
  });
  return { file: out, seconds, silent: parts.filter((p) => !p.file).map((p) => p.scene) };
}

/** The file Finish the film starts with. '' means no music. Only files from this film's music list can be chosen. */
export async function chooseMusic(root, file, { portable = false } = {}) {
  return withFileQueue(join(root, MUSIC_FILE), async () => {
    const music = await readMusicChecked(root, { strict: true });
    const wanted = String(file || '');
    if (wanted && !music.cues.some((c) => c.file === wanted)) throw new Error('That file is not one of this film\'s music cues.');
    music.chosen = wanted;
    await saveMusic(root, music, { portable });
    return music;
  });
}
