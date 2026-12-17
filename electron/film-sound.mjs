import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path';
import { readFilmBoard } from './film-board.mjs';
import { atomicWrite, isInsideReal } from './safe-fs.mjs';
import { trashOrDelete } from './restore-points.mjs';

export const SOUND_TRACKS = ['dialogue', 'ambience', 'effects', 'music'];
export const SOUND_EXTENSIONS = ['wav', 'mp3', 'm4a'];
const FILE = 'flows-sound.json';
const MAX_TIME = 86_400_000;
const blank = () => ({ version: 1, revision: 0, assets: [], cues: [], pictureSound: true });
const validId = id => typeof id === 'string' && /^[a-z0-9-]{1,80}$/i.test(id);
const time = value => Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIME;
const validAsset = asset => validId(asset?.id) && typeof asset.name === 'string' && SOUND_EXTENSIONS.includes(asset.ext) &&
  time(asset.durationMs) && asset.durationMs > 0;
const validLine = line => validId(line?.id) && typeof line.shotId === 'string' && Number.isSafeInteger(line.index) &&
  line.index >= 0 && typeof line.speaker === 'string' && typeof line.text === 'string';
const validCue = (cue, asset) => validId(cue?.id) && asset && typeof cue.name === 'string' && cue.name.trim() && cue.name.length <= 80 &&
  SOUND_TRACKS.includes(cue.track) && ['film', 'scene', 'shot'].includes(cue.scope) && typeof cue.target === 'string' &&
  time(cue.offsetMs) && time(cue.inMs) && time(cue.outMs) && cue.inMs < cue.outMs && cue.outMs <= asset.durationMs &&
  (!cue.line || (cue.track === 'dialogue' && cue.scope === 'shot' && cue.target === cue.line.shotId && validLine(cue.line))) &&
  Number.isFinite(cue.volume) && cue.volume >= 0 && cue.volume <= 1;

export async function readSoundPlan(root) {
  let plan;
  try {
    const file = await realpath(join(root, FILE));
    if (!isInside(await realpath(root), file)) throw new Error('Invalid sound plan location.');
    plan = JSON.parse(await readFile(file, 'utf8'));
  }
  catch (error) {
    if (error.code === 'ENOENT') return blank();
    throw new Error('The sound plan could not be read. Its file was preserved.');
  }
  const valid = plan?.version === 1 && time(plan.revision) && typeof plan.pictureSound === 'boolean' &&
    Array.isArray(plan.assets) && plan.assets.length <= 500 && plan.assets.every(validAsset) &&
    Array.isArray(plan.cues) && plan.cues.length <= 250 && plan.cues.every(cue => validCue(cue, plan.assets.find(asset => asset.id === cue?.assetId)));
  if (!valid) throw new Error('The sound plan is invalid. Its file was preserved.');
  return plan;
}

function isInside(folder, file) {
  const rel = relative(folder, file);
  return rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

async function assetFolder(root) {
  const base = await realpath(root);
  let folder = base;
  for (const segment of ['05-sound', 'assets']) {
    folder = join(folder, segment);
    await mkdir(folder).catch(error => { if (error.code !== 'EEXIST') throw error; });
    if (!isInside(base, await realpath(folder))) throw new Error('Choose a sound asset folder inside this film.');
  }
  return folder;
}

export async function soundView(root, existingPlan) {
  const plan = existingPlan || await readSoundPlan(root);
  const base = await realpath(root);
  return { ...plan, assets: await Promise.all(plan.assets.map(async asset => {
    const file = join(root, '05-sound', 'assets', asset.id + '.' + asset.ext);
    let available = false;
    try { available = isInside(base, await realpath(file)) && (await stat(file)).isFile(); } catch { /* Missing media stays in the plan. */ }
    return { ...asset, file: available ? file : '', missing: !available };
  })) };
}

const writes = new Map();
async function update(root, revision, change) {
  const operation = (writes.get(root) || Promise.resolve()).catch(() => {}).then(async () => {
    const plan = await readSoundPlan(root);
    if (plan.revision !== revision) throw new Error('The sound plan changed. Reload it and try again.');
    const next = await change(plan);
    const dest = join(root, FILE);
    await atomicWrite(dest, JSON.stringify({ ...next, revision: revision + 1 }, null, 2), { backup: true });
    return soundView(root);
  });
  writes.set(root, operation);
  try { return await operation; }
  finally { if (writes.get(root) === operation) writes.delete(root); }
}

/** Copies an audio file into the film as a project sound. name: optional, e.g. a spoken take's name (issue #78). */
export async function importSound(root, revision, source, info, name = '') {
  const ext = extname(source).slice(1).toLowerCase();
  if (!SOUND_EXTENSIONS.includes(ext)) throw new Error('Choose a WAV, MP3, or M4A audio file.');
  let copied;
  let committed = false;
  try {
    return await update(root, revision, async plan => {
      if (plan.assets.length >= 500) throw new Error('This film already has 500 sound sources.');
      const id = randomUUID();
      copied = join(await assetFolder(root), id + '.' + ext);
      await copyFile(source, copied, constants.COPYFILE_EXCL);
      const measured = await info(copied);
      const asset = { id, ext, name: String(name || basename(source, extname(source))).slice(0, 80) || 'Imported sound', durationMs: Math.round(measured.seconds * 1000) };
      if (!validAsset(asset) || !measured.audio || measured.video) throw new Error('This file has no readable audio-only stream.');
      return { ...plan, assets: [...plan.assets, asset] };
    }).then(result => { committed = true; return result; });
  } finally {
    if (copied && !committed) {
      const stored = await readSoundPlan(root).catch(() => null);
      if (stored && !stored.assets.some(asset => basename(copied) === asset.id + '.' + asset.ext)) await rm(copied, { force: true }).catch(() => {});
    }
  }
}

async function trashAssetFile(root, asset, { trashFn, allowPermanentFallback } = {}) {
  const assetFile = join(root, '05-sound', 'assets', `${asset.id}.${asset.ext}`);
  const present = !!(await stat(assetFile).catch(() => null));
  if (!present) return;
  if (!(await isInsideReal(root, assetFile))) throw new Error('Choose a sound asset inside this film.');
  if (typeof trashFn === 'function' || allowPermanentFallback === false) {
    const res = await trashOrDelete(assetFile, { trashFn, allowPermanentFallback: allowPermanentFallback === true });
    if (!res.trashed && !res.permanent) throw new Error(res.error || 'Could not move that sound asset to the Recycle Bin.');
  } else {
    await rm(assetFile, { force: true });
  }
}

export function changeSoundPlan(root, revision, command = {}, { trashFn, allowPermanentFallback } = {}) {
  return update(root, revision, async plan => {
    if (command.op === 'picture-sound' && typeof command.enabled === 'boolean') return { ...plan, pictureSound: command.enabled };
    if (command.op === 'remove-asset') {
      const asset = plan.assets.find(a => a.id === command.id);
      if (!asset) throw new Error('That sound source has already been removed.');
      if (plan.cues.some(cue => cue.assetId === asset.id)) throw new Error('Remove the cues using this sound source first.');
      await trashAssetFile(root, asset, { trashFn, allowPermanentFallback });
      return { ...plan, assets: plan.assets.filter(a => a.id !== asset.id) };
    }
    if (command.op === 'remove') {
      const removed = plan.cues.find(cue => cue.id === command.id);
      if (!removed) throw new Error('This cue has already been removed.');
      const nextCues = plan.cues.filter(cue => cue.id !== command.id);
      let nextAssets = plan.assets;
      const shouldCleanAsset = command.cleanAsset !== false && (typeof trashFn === 'function' || allowPermanentFallback === false || command.cleanAsset === true);
      if (shouldCleanAsset && !nextCues.some(cue => cue.assetId === removed.assetId)) {
        const asset = plan.assets.find(a => a.id === removed.assetId);
        if (asset) {
          await trashAssetFile(root, asset, { trashFn, allowPermanentFallback });
          nextAssets = plan.assets.filter(a => a.id !== asset.id);
        }
      }
      return { ...plan, assets: nextAssets, cues: nextCues };
    }
    if (!['add', 'edit'].includes(command.op) || !command.cue) throw new Error('Choose a sound cue action.');
    const prior = command.op === 'edit' ? plan.cues.find(item => item.id === command.id) : null;
    if (command.op === 'edit' && !prior) throw new Error('This cue has been removed.');
    if (!prior && plan.cues.length >= 250) throw new Error('This film already has 250 sound cues.');
    const { assetId, name, track, scope, target, offsetMs, inMs, outMs, volume } = command.cue;
    const cue = { id: prior?.id || randomUUID(), assetId, name: typeof name === 'string' ? name.trim() : '', track,
      scope, target: scope === 'film' ? '' : target, offsetMs, inMs, outMs, volume };
    if (!validCue(cue, plan.assets.find(asset => asset.id === cue.assetId))) throw new Error('Check the cue name, assignment, times, and volume.');
    if (scope !== 'film') {
      const board = await readFilmBoard(root);
      const shot = board.shots.find(item => item.id === target);
      if (scope === 'scene' ? !board.scenes.some(scene => scene.scene === target) : !shot) {
        throw new Error('Choose a scene or shot that is still in this film.');
      }
      if (track === 'dialogue' && scope === 'shot' && command.cue.lineIndex != null) {
        const index = command.cue.lineIndex;
        const line = Number.isSafeInteger(index) && index >= 0 ? shot.lines?.[index] : null;
        if (!line) throw new Error('That dialogue line is no longer in the shot.');
        const previous = prior?.line;
        if (previous && previous.shotId === target && previous.index === index && !command.cue.reviewLine) cue.line = previous;
        else {
          if (line.speaker !== command.cue.lineSpeaker || line.line !== command.cue.lineText) throw new Error('The storyboard line changed. Reopen the cue and review it against the new line.');
          const duplicate = plan.cues.find(item => item.id !== prior?.id && item.line?.shotId === target && item.line.index === index);
          if (duplicate) throw new Error('This dialogue line already has a cue. Edit that cue to select a different take.');
          cue.line = { id: previous?.shotId === target && previous.index === index ? previous.id : randomUUID(),
            shotId: target, index, speaker: line.speaker, text: line.line };
        }
        cue.performance = Object.fromEntries(['emotion', 'delivery', 'intensity', 'pace', 'notes'].map(key => [
          key, typeof command.cue.performance?.[key] === 'string' ? command.cue.performance[key].slice(0, key === 'notes' ? 1000 : 80) : '',
        ]));
      }
    }
    return { ...plan, cues: prior ? plan.cues.map(item => item.id === prior.id ? cue : item) : [...plan.cues, cue] };
  });
}

export function dialogueNeedsReview(cue, shot) {
  if (!cue.line) return false;
  const current = shot?.lines?.[cue.line.index];
  return !current || current.speaker !== cue.line.speaker || current.line !== cue.line.text;
}

export function resolveSoundCues(plan, parts) {
  const end = parts.at(-1);
  const totalMs = Math.round(((end?.start || 0) + (end?.seconds || 0)) * 1000);
  const shots = new Map(parts.map(part => [part.id, part]));
  const scenes = new Map();
  for (const part of parts) if (!scenes.has(part.scene)) scenes.set(part.scene, part);
  const assets = new Map(plan.assets.map(asset => [asset.id, asset]));
  return plan.cues.map(cue => {
    const source = assets.get(cue.assetId);
    if (!source?.file) throw new Error('Sound source missing for “' + cue.name + '”. Replace the source or remove the cue.');
    const anchor = cue.scope === 'shot' ? shots.get(cue.target) : cue.scope === 'scene' ? scenes.get(cue.target) : { start: 0 };
    if (!anchor) throw new Error('The anchor for “' + cue.name + '” is no longer in the cut.');
    const startMs = Math.round(anchor.start * 1000) + cue.offsetMs;
    if (dialogueNeedsReview(cue, shots.get(cue.line?.shotId))) throw new Error('The dialogue for “' + cue.name + '” changed. Review its take before export.');
    if (startMs >= totalMs) throw new Error('“' + cue.name + '” starts after the end of the cut.');
    return { id: cue.id, name: cue.name, track: cue.track, kind: 'audio', path: source.file,
      startMs, durationMs: source.durationMs, inMs: cue.inMs, outMs: Math.min(cue.outMs, cue.inMs + totalMs - startMs), volume: cue.volume };
  });
}

export function soundAssembly(name, parts, cues, pictureSound) {
  return { version: 1, name: (name + ' sound edit').slice(0, 80), clips: [
    ...parts.map(part => {
      const durationMs = Math.round(part.seconds * 1000);
      return { id: randomUUID(), name: part.number || basename(part.file), kind: 'video', path: part.file,
        durationMs, inMs: 0, outMs: durationMs, startMs: 0, volume: pictureSound ? 1 : 0 };
    }),
    ...cues.map(({ track, ...clip }) => ({ ...clip, id: randomUUID(), name: track[0].toUpperCase() + track.slice(1) + ' · ' + clip.name })),
  ] };
}

export function waveformPeaks(pcm, bins = 96) {
  const samples = Math.floor(pcm.length / 2);
  if (!samples) return [];
  const peaks = Array(Math.min(bins, samples)).fill(0);
  for (let index = 0; index < samples; index++) {
    const bin = Math.floor(index * peaks.length / samples);
    peaks[bin] = Math.max(peaks[bin], Math.abs(pcm.readInt16LE(index * 2)));
  }
  return peaks.map(peak => peak / 32768);
}
