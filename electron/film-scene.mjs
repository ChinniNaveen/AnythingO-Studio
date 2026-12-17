// Make this scene: makes every shot's frames, stops for a check, then makes the videos, one ComfyUI job at a time.
// It writes the scene's flow first, one connected card per shot, and keeps each card's status current, so a technical
// person can open it under Advanced and see what ran. Finished work is skipped, so a run can carry on after a restart.
import { existsSync } from 'node:fs';
import { mkdir, access, writeFile, readFile, stat, unlink } from 'node:fs/promises';
import { join, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { atomicWrite, escapeFfmpegConcatPath, safeFilename, safeRename } from './safe-fs.mjs';
import { readFilmBoard, updateFilmDetails as writeFilmDetails } from './film-board.mjs';
const updateFilmDetails = (root, change, opts = {}) => writeFilmDetails(root, change, { portable: true, ...opts });
import { cameraFitsPlace, shotPrompts, shotRules, needsVoice, withoutSound, partOnly, usesSceneBoxes, visibleIn, withoutAbsent } from '../src/shot-prompt.mjs';
import { expectFor, frameQuestion, frameSchema, readFrameCheck, checkSentence, FRAME_REMAKES, ARM_SIDES, needsArmLook, armSideQuestion, armSideSchema, readArmSides, ARMS_NOTE } from '../src/frame-check.mjs';
import { faceUse, lookLine, outfitFor, sheetUse, wearing } from '../src/character-look.mjs';
import { loadImageName, viewUrl, COMFY_URL } from '../src/picture-edit.mjs';
import { styleImageOf, withStyle } from '../src/style-lock.mjs';
import { lookLine as bibleLookLine } from '../src/art-bible.mjs';
import { continuityOf } from '../src/continuity.mjs';
import { makeShotVoices, talkGraph, talkFrames, talkProblem, talkSides } from './film-voice.mjs';
import { isH3Talk, talkH3Frames, talkH3Graph, talkH3Prompt, talkH3Size } from '../src/talk-h3.mjs';
import { VIDEO_MAKERS, placePicture, endWanted, fallbackLine, framesNeeded, fromSheets, isExactH3Mode, isPiH3Mode, pickShotModel, startsGiven, talkH3For, sheetFrames, sheetGraph, sheetPrompt as h3Prompt, sheetRefs, sheetSize, shotH3Graph, fl2vaFrames, fl2vaSize, pih3Size } from '../src/shot-model.mjs';
import { checkFrameZeroDrift } from './last-frame.mjs';
import { shapeSizes } from '../src/film-shape.mjs';
import { markUsed } from './project-brain-store.mjs';
import { isEditOnly } from '../src/edit-only.mjs';
import { lostWatch, lostMessage } from './comfy-lost.mjs';
import { frameFixLine, sameFailure, withFix } from '../src/retry-fix.mjs';
import { h3PromptFor } from '../src/prompt-builder.mjs';
import { drawCount, isGroup } from '../src/cast-kind.mjs';
import { normalOf, rifeFits, slowBlock, slowFfmpegArgs, slowFor, slowGraph, slowName, slowOf, slowOfFile, slowScaleArgs } from '../src/slow-motion.mjs';
import {
  PICTURE_SIZES,
  QWEN_2512_GGUF,
  buildQwen21FirstFrameGraph,
  buildQwen2512CommercialGraph,
  buildQwenEdit2511Graph,
  buildWan22ClipGraph,
  defaultProviderRegistry,
  pollComfyGraph,
  progressTracker,
  submitComfyGraph,
} from './providers/index.mjs';

const exists = async (file) => { try { await stat(file); return true; } catch { return false; } };
const words = (text) => String(text || '').replace(/\s+/g, ' ').trim();
/** The written prompts number their pictures; here the pictures are named instead, so those marks come out. */
const withoutPictureMarks = (text) => words(String(text || '').replace(/\s*\((?:Image )?\d(?:, [^)]*)?\)/g, '').replace(/\bImages? \d\b/g, ''));
export const framesOf = (shot) => [shot.start, ...(shot.between || []), shot.end].filter(Boolean);
export const clipLength = (seconds) => (seconds <= 3 ? 3 : 5); // A clip is 3 s or 5 s, with 2 pictures.
export const isTextCard = (shot) => isEditOnly(shot);
export { needsVoice };
export const stepsFor = (shot) => (/close|macro|tight/i.test(shot.camera || '') ? 100 : 80); // Close shots show skin, eyes and hands.

/** Cuts a timed prompt into clips: up to 5 s is one clip; longer is two, at a time mark near the middle if one fits. */
export function planClips(text) {
  // The lines after the action belong to every clip, not just the last one.
  const all = String(text || '').replaceAll(' // ', ' ');
  const tailAt = all.search(/\s(?:PHYSICS|IN FRAME|HOLD):/);
  const body = tailAt < 0 ? all : all.slice(0, tailAt);
  const tail = tailAt < 0 ? '' : ` ${all.slice(tailAt).trim()}`;
  const pieces = body.split(/(?<![\d-])(\d+)-(\d+)s:\s*/);
  const head = pieces[0].trim();
  const blocks = [];
  for (let i = 1; i + 2 < pieces.length + 1 && pieces[i + 2] !== undefined; i += 3) blocks.push({ from: Number(pieces[i]), to: Number(pieces[i + 1]), text: pieces[i + 2].trim().replace(/^(?:new clip, |new clip: |talking clip: )/i, '') });
  if (!blocks.length) return { clips: [{ text: words(text), seconds: 5 }], middle: '', last: words(body.split('ACTION:').at(-1)) };
  const total = blocks.at(-1).to;
  const timed = (list, off) => words(`${head} ${list.map((b) => `${b.from - off}-${b.to - off}s: ${b.text}`).join(' ')}${tail}`);
  const last = blocks.at(-1).text;
  if (total <= 5) return { clips: [{ text: timed(blocks, 0), seconds: clipLength(total) }], middle: '', last };
  const cuts = blocks.slice(0, -1).map((b) => b.to).filter((to) => to <= 5 && total - to <= 5);
  if (cuts.length) {
    const cut = cuts.reduce((best, to) => (Math.abs(to - total / 2) < Math.abs(best - total / 2) ? to : best));
    const one = blocks.filter((b) => b.to <= cut); const two = blocks.filter((b) => b.to > cut);
    return { clips: [{ text: timed(one, 0), seconds: clipLength(cut) }, { text: timed(two, cut), seconds: clipLength(total - cut) }], middle: one.at(-1).text, last };
  }
  const whole = blocks.map((b) => b.text).join(' ');
  return { clips: [{ text: words(`${head} The first half of this action: ${whole}${tail}`), seconds: clipLength(total / 2) }, { text: words(`${head} The second half of this action, ending as it finishes: ${whole}${tail}`), seconds: clipLength(total / 2) }], middle: `Halfway through this action: ${whole}`, last };
}

// ---- ComfyUI graphs. Settings as tested on 2026-11-04.
// How alike two frames can be before the video between them suffers, compared small and blurred so rain and texture don't count.
// Measured on The Paper Boat: a big move 0.71, small hand moves 0.96 and 0.98, and a man who never stood up 0.99.
export const TOO_ALIKE = 0.985;

/** Fast or Best under Made with: the size Qwen-Image 2.1 works at. Fast is quicker; Best keeps faces sharper. */
export { PICTURE_SIZES, QWEN_2512_GGUF, defaultProviderRegistry, progressTracker };
export const pictureSize = (makers = {}) => PICTURE_SIZES[makers.pictures] || PICTURE_SIZES.best;

export function firstFrameGraph(params) {
  return buildQwen21FirstFrameGraph(params);
}

// Pictures that are free for commercial use, for showcase films (Made with: Qwen-Image 2512). Qwen-Image 2.1 is research-only.
export function commercialFirstFrameGraph(params) {
  return buildQwen2512CommercialGraph(params);
}

export function nextFrameGraph(params) {
  return buildQwenEdit2511Graph(params);
}

/** #257: what a shot still needs before its video: its start frame, or (when it asked for one) its end frame too. */
export const needsFramesWords = (shot, board) => (framesOf(shot).length ? 'Needs its end frame too.' : 'Needs its start frame.');

export function clipGraph(params) {
  return buildWan22ClipGraph(params);
}

// ---- The flow in the back end.
export const sceneFlowFile = (root, scene) => join(root, 'flows', 'generated', `scene-${String(scene).replace(/[^\w-]/g, '-')}.flow`);

export function sceneFlow(root, scene, title, shots, status) {
  const card = (id, n, stepType, name, description, execution = {}) => ({ id, position: { x: 360 * (n % 4), y: 300 * Math.floor(n / 4) }, data: { stepType, title: name, description, execution } });
  const nodes = [card('start', 0, 'start', `Scene ${scene}${title ? `: ${title}` : ''}`, 'Written automatically from the details in Films. Each card shows where that shot is.', { variables: [] })];
  shots.forEach((shot, i) => {
    const frames = framesOf(shot);
    nodes.push(card(`shot-${i + 1}`, i + 1, 'video', `Shot ${shot.number}: ${shot.title || ''}`.trim(),
      [status[shot.id] || 'Waiting', frames.length ? `Frames: ${frames.join(' | ')}` : 'Frames: none yet', shot.picked ? `Video: ${shot.picked}` : '', `Prompt: ${words(shot.videoPrompt || shot.action).slice(0, 400)}`].filter(Boolean).join('\n'), { action: 'output' }));
  });
  nodes.push(card('end', shots.length + 1, 'end', 'End', ''));
  const edges = nodes.slice(1).map((node, i) => ({ id: `${nodes[i].id}-${node.id}`, source: nodes[i].id, target: node.id }));
  return { app: 'Flows', version: 1, name: `Scene ${scene}${title ? `: ${title}` : ''}`, filmProject: join(root, 'project.json'), generated: true, nodes, edges };
}

/** Sends one job to ComfyUI and waits for its file. */
/** Plain words for a job's progress: "45%", "waiting for ComfyUI", "loading the model", "saving". */
export const progressWords = ({ stage, percent, words }) => words || ({ queued: 'waiting for ComfyUI', loading: 'loading the model', saving: 'saving', stopped: 'stopped' }[stage] || `${percent}%`);

/**
 * Sends a graph and waits for its file through the shared ComfyUI provider adapter lifecycle.
 */
export async function comfyResult(graph, label, { fetcher = fetch, base = COMFY_URL, signal, pollMs, onQueued, watch, onProgress }) {
  const submitted = await submitComfyGraph({ graph, label }, { fetcher, base, watch, onQueued });
  return pollComfyGraph(submitted, { fetcher, base, signal, pollMs, watch, onProgress });
}

const firstSentence = (text) => words(text).split(/(?<=[.!?])\s+/)[0] || '';

/** What a film still needs pictures of: people with no sheet, and places that scenes have no picture for. */
const placeName = (location, fallback = '') => words(location).split(/[,.;]/)[0] || fallback;
/** The empty picture of where this shot happens, so an indoor shot is never given the street. */
export const pictureFor = (shot, scene) => placePicture(shot, scene); // one rule with Auto's shotPicture (#267)

/** What made a picture or clip, read from its graph, so a good take can be made again and a test can be fair. */
export function describeTake(graph) {
  const take = { seed: null, steps: null, models: [], prompt: '' };
  for (const node of Object.values(graph || {})) {
    const i = node?.inputs || {};
    for (const key of ['seed', 'noise_seed']) if (typeof i[key] === 'number') take.seed = i[key];
    if (typeof i.steps === 'number') take.steps = i.steps;
    for (const key of ['unet_name', 'ckpt_name', 'lora_name', 'vae_name', 'clip_name', 'model_name']) if (typeof i[key] === 'string') take.models.push(i[key]);
    // #287: H3's prompt is on its reference node, not a text encoder.
    if (/TextEncode|ReferenceToVideo/.test(node?.class_type || '')) { const text = i.prompt ?? i.text; if (typeof text === 'string' && !take.prompt) take.prompt = text; }
  }
  return take;
}

export function missingPictures(board) {
  const people = board.cast.filter((c) => !c.image);
  const places = new Map();
  for (const scene of board.scenes) {
    if (scene.pictures?.length) continue;
    const inScene = board.shots.filter((s) => s.scene === scene.scene && !isTextCard(s));
    if (!inScene.length) continue;
    // A film with scene boxes gets a picture for each place in each scene, in that scene's time and light. An older film keeps one per scene.
    const boxes = usesSceneBoxes(scene.setting);
    const here = boxes ? [...new Map(inScene.map((s) => [placeName(s.location, scene.title).toLowerCase(), s])).values()] : inScene.slice(0, 1);
    here.forEach((shot, at) => {
      const name = placeName(shot.location, scene.title);
      const key = boxes ? `${scene.scene}|${name.toLowerCase()}` : name.toLowerCase();
      const set = (board.sets || []).find((s) => s.name?.toLowerCase() === name.toLowerCase());
      const light = [scene.setting?.time, scene.setting?.weather, scene.setting?.light].map((bit) => words(bit).replace(/[.\s]+$/, '')).filter(Boolean).map((bit) => `${bit}.`);
      if (!places.has(key)) places.set(key, { name, description: set?.description || words(shot.location), look: [firstSentence(scene.sceneLook), ...light].filter(Boolean).join(' '), scenes: [], number: at + 1, tagged: boxes });
      places.get(key).scenes.push(scene.scene);
    });
  }
  return { people, places: [...places.values()] };
}

/**
 * Agent guide (18 Nov 2026): agents drew start frames before the characters existed, so faces and places were made up
 * and changed shot to shot. Studio's own rule before a scene (FilmBoard's start-scene): every character has a picture,
 * and the scene has its place pictures. This names what is missing, so the agent is told exactly what to make.
 */
export function scenePicturesMissing(board = {}, scene, { exists = existsSync } = {}) {
  if (startsGiven(board)) return { people: [], places: [] };
  const targetShots = (board.shots || []).filter((s) => String(s.scene) === String(scene) && !isEditOnly(s) && s.mark !== 'CUT');
  if (targetShots.length && targetShots.every((s) => {
    const f = String(s.start || '').trim();
    if (!f) return false;
    const full = board.root && !isAbsolute(f) ? join(board.root, f) : f;
    try { return exists(full); } catch { return false; }
  })) return { people: [], places: [] };
  const people = (board.cast || []).filter((c) => !c.image).map((c) => c.name || 'a character');
  const here = (board.scenes || []).find((s) => String(s.scene) === String(scene));
  return { people, places: here && !here.pictures?.length ? [here.title || `scene ${scene}`] : [] };
}

/** The warning for start frames given to a shot whose people have no character sheet yet, or '' (agent guide). */
export function framesBeforeSheets(board, shot) {
  if (!shot) return '';
  const text = `${shot.characters || ''} ${shot.action || ''}`.toLowerCase();
  const missing = (board.cast || []).filter((c) => c.name && !c.image && new RegExp(`(^|[^a-z0-9])${c.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(text)).map((c) => c.name);
  return missing.length ? `${missing.join(' and ')} ${missing.length > 1 ? 'have' : 'has'} no character sheet yet, so these frames can't be matched to one and later shots may show a different face. The usual order is make_pictures first, then frames (studio_guide).` : '';
}

const NOT_HUMAN = /\b(robot|android|droid|machine|mechanical|creature|monster|alien|animal|dog|cat|horse|bird|dragon|toy|puppet)\b/i;
export const sheetPrompt = (person, look) => {
  const human = person.kind ? /person|human|man|woman|child|boy|girl/i.test(person.kind) : !NOT_HUMAN.test(person.description);
  return words(`${look} Character reference sheet of one character on a plain light grey studio background, even soft light: the same character shown whole from the front, from the side and from the back, and a close-up of the ${human ? 'face' : 'head'}. ${person.subject || person.hair || person.wardrobe ? lookLine(person) : `${person.name}: ${person.description}`} ${human ? 'Same face and same clothes in every view.' : 'It is not a person: no human body, no human face, no clothes, and nobody inside it. The same design in every view.'} No text, no labels, nothing else in the picture.`);
};
/** Models draw every noun they read, so a place's prompt keeps only the look's style words, not who the film is about. */
export const lookForPlace = (look, cast = []) => {
  const names = cast.map((c) => String(c.name || '').trim()).filter(Boolean).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const about = names.length ? new RegExp(`\\b(${names.join('|')})\\b`, 'i') : null;
  return words(look).replace(/\.$/, '').split(/,\s+/).filter((part) => !/^\w+ing\b/i.test(part) && !(about && about.test(part))).join(', ');
};
export const placePrompt = (place, look, cast = []) => { const style = lookForPlace(look, cast); return words(`${style ? `${style}.` : ''} Wide establishing view of ${place.name}: ${place.description}. Show the whole space clearly, with its layout and light. Only the place itself, completely empty. No text.`); };

/** Makes the pictures a film is missing, one at a time, and saves each as it's made, so a stop keeps what's done. */
export async function makeFilmPictures(root, tools) {
  const { save, emit = () => {}, signal, fetcher = fetch, base = COMFY_URL, only } = tools;
  const firstGraph = tools.commercial ? commercialFirstFrameGraph : firstFrameGraph;
  const stills = join(root, '03-stills', 'from-flows');
  const seed = () => Math.floor(Math.random() * 2147483647);
  const slug = (text) => safeFilename(String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), 'picture', 40);
  const nextFile = async (stem) => {
    await mkdir(stills, { recursive: true });
    for (let n = 1; n < 10000; n += 1) { const file = join(stills, `${stem}-v${String(n).padStart(3, '0')}.png`); if (!await exists(file)) return file; }
    throw new Error('Too many versions.');
  };
  const say = (text, extra = {}) => emit({ pictures: true, text, ...extra });
  // Live progress for the picture being made: its own percent, and how far the whole batch is.
  const making = (name, key) => {
    const line = `Making a picture of ${name} (${done + 1} of ${total})`;
    say(`${line}…`, { making: key, percent: 0, overall: Math.round((done / total) * 100) });
    return (p) => say(`${line}: ${progressWords(p)}`, { making: key, percent: p.percent, overall: Math.round(((done + p.percent / 100) / total) * 100) });
  };
  const live = { fetcher, base, signal, pollMs: tools.pollMs, watch: tools.watch };
  // With an online picture maker under Made with, the cast and place pictures are made there too (no references: from words).
  const online = tools.online?.image ? tools.online : null;
  const draw = async (graph, label, prompt, onProgress, files = []) => (online ? online.picture({ prompt, files, onState: (w) => onProgress({ stage: 'online', percent: 0, words: w }) }) : comfyResult(graph, label, { ...live, onProgress }));
  const keepPicture = (url, file) => (online && /^https:/i.test(url) ? online.save(url, file) : save(url, file));
  let board = await readFilmBoard(root);
  const all = missingPictures(board);
  const look = firstSentence(board.scenes[0]?.sceneLook);
  const onlySetKey = typeof only === 'string' && only.startsWith('set:') ? only.slice(4) : '';
  const people = only ? (onlySetKey ? [] : board.cast.filter((c) => c.key === only)) : all.people;
  const targetSet = onlySetKey ? (board.sets || []).find((s) => s.key === onlySetKey) : null;
  const places = only ? (targetSet ? [{ key: targetSet.key, name: targetSet.name, description: targetSet.description || targetSet.name, look: [targetSet.lighting, look].filter(Boolean).join('. '), scenes: [] }] : []) : all.places;
  const total = people.length + places.length;
  let done = 0;
  // Style lock: the film's style picture goes with every cast and place picture (issue #104). Locally it needs the upload tool.
  const styleFile = styleImageOf({ look: board.look }, root);
  const style = styleFile && await exists(styleFile) ? styleFile : '';
  const styleLine = style ? bibleLookLine({ look: board.look }) : ''; // the film's look in words goes with the style picture
  let styleSaid = false;
  const styled = async (prompt) => {
    // Showcase pictures (Qwen-Image 2512) draw cast and places from words: a picture would switch them to the edit model.
    const out = withStyle({ prompt, files: [], style, styleLine, limit: online ? (online.imageRefs ?? 0) : (tools.upload && !tools.commercial ? 1 : 0) });
    if (out.note && !styleSaid) { styleSaid = true; say(tools.commercial && !online ? 'Showcase pictures are drawn from words with Qwen-Image 2512, so the style picture is given in words only.' : out.note); }
    return { ...out, images: online ? [] : await Promise.all(out.files.map(async (file) => loadImageName(await tools.upload(file)))) };
  };
  try {
    for (const person of people) {
      if (signal?.aborted) break;
      const onProgress = making(person.name, `cast:${person.key}`);
      const job = await styled(sheetPrompt(person, look));
      const url = await draw(firstGraph({ prompt: job.prompt, images: job.images, seed: seed(), steps: 80, prefix: `cast-${slug(person.name)}` }), `the picture of ${person.name}`, job.prompt, onProgress, job.files);
      const file = await keepPicture(url, await nextFile(`cast-${slug(person.name)}`));
      await updateFilmDetails(root, { character: { key: person.key, name: person.name, description: person.description, storyNote: person.storyNote || '', profileEmotion: person.profileEmotion || '', image: file, voicePick: person.voice?.pick || '', voiceReference: person.voice?.reference || '' } });
      done += 1; say(`${person.name} is done.`, { refresh: true });
    }
    for (const place of places) {
      if (signal?.aborted) break;
      const onProgress = making(place.name, place.key ? `set:${place.key}` : `place:${place.name}`);
      const job = await styled(placePrompt(place, place.look || look, board.cast));
      const url = await draw(firstGraph({ prompt: job.prompt, images: job.images, seed: seed(), steps: 80, prefix: `place-${slug(place.name)}` }), `the picture of ${place.name}`, job.prompt, onProgress, job.files);
      const file = await keepPicture(url, await nextFile(`place-${slug(place.name)}`));
      if (place.key) await updateFilmDetails(root, { locationImage: { key: place.key, file } }, { portable: true });
      else for (const scene of place.scenes) await updateFilmDetails(root, { scenePicture: { scene, number: place.number || 1, file, ...(place.tagged ? { place: place.name.toLowerCase() } : {}) } });
      done += 1; say(`${place.name} is done.`, { refresh: true });
    }
  } catch (error) { if (!signal?.aborted) throw error; }
  say(signal?.aborted ? 'Stopped. Press again to carry on.' : 'Pictures finished.', { done: true, refresh: true });
  return { made: done, total };
}

const shotStates = (shots) => Object.fromEntries(shots.map((s) => [s.id, isTextCard(s) ? 'Text card: made in the edit.' : s.picked ? 'Has a video.' : framesOf(s).length ? `${framesOf(s).length} ${framesOf(s).length === 1 ? 'frame' : 'frames'} ready.` : 'Not made yet.']));

/** Keeps the scenes' flows matching the details in Films. Nothing is rendered here. Returns the files written. */
export async function writeSceneFlows(root, only) {
  const board = await readFilmBoard(root);
  const files = [];
  for (const { scene, title } of board.scenes) {
    if (only && scene !== String(only)) continue;
    const shots = board.shots.filter((s) => s.scene === scene);
    const status = shotStates(shots);
    const file = sceneFlowFile(root, scene);
    await atomicWrite(file, JSON.stringify(sceneFlow(root, scene, title, shots, status), null, 2));
    files.push(file);
  }
  return files;
}

/**
 * phase 'shot' with tools.only: Generate video inside a shot. It makes a new video from the frames already there and keeps it. It never makes frames, and never runs with fewer than 2.
 * phase 'frames': makes what's missing, then stops so people can check. phase 'videos': makes a video for each shot with
 * 2 or more frames and no chosen video (or one marked Redo). Talking shots get their picture only, until voices are in.
 * tools: { upload(file) -> ComfyUI picture, save(url, file), join(parts, list, final), emit(event), signal, fetcher, base, template }
 */
export async function runScene(root, scene, phase, tools) {
  const { upload, save, join: joinClips, emit = () => {}, signal, fetcher = fetch, base = COMFY_URL, template } = tools;
  const status = {};
  // Issue #125: a tall film (9:16) makes every picture and clip tall; older boards are wide.
  const shape = (await readFilmBoard(root)).shape;
  const read = async () => {
    const board = await readFilmBoard(root);
    const sceneInfo = board.scenes.find((s) => s.scene === scene);
    if (!sceneInfo) throw new Error('Scene not found.');
    return { board, sceneInfo, shots: board.shots.filter((s) => s.scene === scene) };
  };
  const writeFlow = async () => {
    const { sceneInfo, shots } = await read();
    const file = sceneFlowFile(root, scene);
    await atomicWrite(file, JSON.stringify(sceneFlow(root, scene, sceneInfo.title, shots, { ...shotStates(shots), ...status }), null, 2));
    return file;
  };
  const say = async (shot, text, extra = {}) => { if (shot) status[shot.id] = text; const flow = await writeFlow(); emit({ scene, phase, shot: shot?.id || '', number: shot?.number || '', text, flow, ...extra }); };
  let take = null;
  const noteTake = async (saving) => { const file = await saving; if (take && typeof file === 'string') await writeFile(`${file}.take.json`, JSON.stringify({ ...take, madeAt: new Date().toISOString() }, null, 2)).catch(() => {}); return file; };
  // Progress is sent straight to the page, about once a second: say() also rewrites the scene's flow file, which is too much that often.
  const tell = (shot, label) => (p) => { if (shot) emit({ scene, phase, shot: shot.id, number: shot.number || '', text: `Making ${label}: ${progressWords(p)}`, percent: p.percent }); };
  const run = (graph, label, shot) => { take = describeTake(graph); return comfyResult(graph, label, { fetcher, base, signal, pollMs: tools.pollMs, watch: tools.watch, onProgress: tell(shot, label), onQueued: () => say(shot, `Making ${label}…`, { percent: 0 }) }); };
  // Each frame shows in Films as soon as it is saved, not only when the whole shot is done (asked 7 Nov 2026).
  // drawn: Studio drew it (not a frame given, nor the end of the clip before), so the picture check treats it as its own (#257).
  const frameReady = async (shot, number, file, drawn = true) => { await updateFilmDetails(root, { shotFrame: { id: shot.id, kind: `frame${number}`, file, ...(drawn ? { drawn: true } : {}) } }); await say(shot, `Frame ${number} is ready.`, { refresh: true, percent: 100 }); };
  const seed = () => Math.floor(Math.random() * 2147483647);
  const name = async (image) => loadImageName(await upload(image));
  // Online is chosen under Made with. Nothing local is touched for a job that goes online, and the reverse.
  const online = tools.online;
  // makesVideo, and clip(), are the online video job; older callers named both "video", where the job overwrote the flag.
  const onlineVideo = !!(online && (online.makesVideo ?? online.video));
  const onlineClip = online && (online.clip || online.video);
  const onlineWords = (shot, label) => (words) => { if (shot) emit({ scene, phase, shot: shot.id, number: shot.number || '', text: `Making ${label}: ${words}` }); };
  const keep = (url, file) => (online && /^https:/i.test(url) ? online.save(url, file) : noteTake(save(url, file)));
  // Style lock (issue #104): a first frame also gets the film's style picture when there is a free slot. Locally that is the
  // usual cap of 2 pictures (3 took minutes and duplicated people); otherwise the style stays in words and the run says so once.
  let styleFile = null;
  let styleLine = '';
  let styleSaid = false;
  const withFilmStyle = async (prompt, files, shot, { picture = true } = {}) => {
    if (styleFile === null) { const { look } = await readFilmBoard(root); const file = styleImageOf({ look }, root); styleFile = file && await exists(file) ? file : ''; styleLine = styleFile ? bibleLookLine({ look }) : ''; }
    // Showcase first frames with no pictures stay on Qwen-Image 2512; a picture would switch them to the edit model.
    const local = tools.commercial && !files.length ? 0 : 2;
    const out = withStyle({ prompt, files, style: styleFile, styleLine, limit: !picture ? 0 : online?.image ? (online.imageRefs ?? 0) : local });
    if (out.note && picture && !styleSaid) { styleSaid = true; await say(shot, out.note); }
    return out;
  };
  // options.picture false: a last frame drawn again from words keeps the style in words only, like every edit.
  const drawFirst = async (rawPrompt, rawFiles, shot, label, prefix, options) => { const { prompt, files } = await withFilmStyle(rawPrompt, rawFiles, shot, options); return drawFirstPlain(prompt, files, shot, label, prefix); };
  // #200: a frame drawn again after a failed check is told what went wrong (shot.fix.frames, from src/retry-fix.mjs).
  const drawFirstPlain = async (rawPrompt, files, shot, label, prefix) => { const prompt = withFix(rawPrompt, shot?.fix?.frames); return (online?.image ? online.picture({ prompt, files, shape, onState: onlineWords(shot, label) }) : run((tools.commercial ? commercialFirstFrameGraph : firstFrameGraph)({ prompt, images: await Promise.all(files.map(name)), seed: seed(), steps: stepsFor(shot), prefix, resolution: tools.pictureSize || PICTURE_SIZES.best, shape }), label, shot)) };
  const drawEdit = async (rawPrompt, files, shot, label, prefix) => { const prompt = withFix(rawPrompt, shot?.fix?.frames); return (online?.image ? online.picture({ prompt, files, shape, onState: onlineWords(shot, label) }) : run(nextFrameGraph({ prompt, images: await Promise.all(files.map(name)), seed: seed(), prefix, shape }), label, shot)) };
  const nextPath = async (folder, stem, ext) => {
    await mkdir(folder, { recursive: true });
    for (let n = 1; n < 10000; n += 1) { const file = join(folder, `${stem}-v${String(n).padStart(3, '0')}${ext}`); if (!await exists(file)) return file; }
    throw new Error('Too many versions.');
  };
  // Things drifted in edits (a blue envelope went white), so each thing the shot names is held by its look, and never added.
  const objectsHold = (shot, objects = []) => { const said = `${shot.action} ${shot.firstFrame} ${shot.lastFrame} ${shot.videoPrompt}`.toLowerCase(); return objects.filter((o) => new RegExp(`(^|[^a-z0-9])${o.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(said)).map((o) => `If the ${o.name} is in image 1 it stays exactly the same: ${words(o.look)}.`).join(' '); };
  // Only the people who can be seen get a reference sheet: a sheet for someone only mentioned drew them into the frame.
  const peopleIn = (shot, cast, frame = '') => visibleIn(shot, cast, { frame }).filter((c) => c.image);

  // One view of a person, cut from their sheet. Several views on one sheet got drawn as several people. If it can't be cut, the sheet is used.
  // A group's picture is never cut down to one person (build order item 4).
  const oneView = async (person, wanted) => (wanted && tools.frontView && !isGroup(person) ? tools.frontView(person.image).catch(() => person.image) : person.image);
  // "Exact motion": the shot's 3D layout pictures (from Scene studio's Blender blockout) fix where everyone stands and
  // how they're posed at the start, middle and end. Each frame is drawn over its layout picture by the edit model, and
  // the video then moves between them, so the people go exactly where the layout says.
  const exactFrames = async (shot, board, sceneInfo, { prompts, frames, people, part, stills }) => {
    const layout = shot.layout.slice(0, 3);
    for (const file of layout) if (!await exists(file)) throw new Error(`A layout picture is missing: ${file}. Choose the layout pictures again.`);
    const style = lookForPlace(sceneInfo.sceneLook, board.cast);
    const outfit = (c) => outfitFor(c.name, sceneInfo.setting?.outfits);
    if (!frames.length) {
      const sheets = people.slice(0, 2);
      const sheetFiles = await Promise.all(sheets.map((c) => oneView(c, true)));
      const notes = sheets.map((c, i) => `Image ${i + 2} shows how ${c.name} looks: ${faceUse(c, outfit(c))}. ${drawCount(c).replace(/^d/, 'D')}.`).join(' ');
      const who = people.length ? `The grey figures are ${people.map((c) => c.name).join(' and ')}, and there is nobody else.` : 'There are no people in it.';
      const prompt = words(`Image 1 is a grey 3D layout of this shot. Turn it into the finished film frame. Keep the camera, the framing, and the place, size and pose of every grey figure exactly as in image 1, and draw each figure as a real person. ${who} ${style ? `Picture style: ${style}.` : ''} ${withoutPictureMarks(prompts.still)} ${notes}`);
      const url = await drawEdit(prompt, [layout[0], ...sheetFiles], shot, 'the first frame', `shot-${shot.id}-first`);
      const file = await keep(url, await nextPath(stills, `shot-${shot.id}-first`, '.png'));
      await frameReady(shot, 1, file);
      frames = [file];
    }
    if (part === 'first' || needsVoice(shot)) return;
    for (let i = frames.length; i < layout.length; i += 1) {
      const which = i === layout.length - 1 ? 'last' : 'cut';
      const prompt = words(`Image 1 is a grey 3D layout of a later moment in this shot. Image 2 is the finished first frame. Draw this later moment as a real film frame: the same place, light, colours, picture style, people, faces and clothes as image 2, with the camera, the framing and every figure placed and posed exactly as in image 1. Nobody is added, removed or duplicated. ${objectsHold(shot, board.objects)}`);
      const url = await drawEdit(prompt, [layout[i], frames[0]], shot, `the ${which} frame`, `shot-${shot.id}-${which}`);
      const file = await keep(url, await nextPath(stills, `shot-${shot.id}-${which}`, '.png'));
      if (tools.steadyLight) await tools.steadyLight(frames[0], file).catch(() => {});
      frames = [...frames, file];
      await frameReady(shot, frames.length, file);
    }
  };

  // The real last frame of a shot's kept clip: the one saved beside it, or taken out of the clip now (#111).
  const endOf = async (from) => {
    if (from.clipEnd && await exists(from.clipEnd)) return from.clipEnd;
    if (!from.picked || !await exists(from.picked)) throw new Error(`Shot ${from.number} has no kept clip to start from.`);
    if (!tools.lastFrame) throw new Error(`The last frame of shot ${from.number} could not be read on this PC.`);
    const { file } = await tools.lastFrame(from.picked);
    await updateFilmDetails(root, { lastFrame: { id: from.id, video: from.picked, file } });
    return file;
  };
  // After a clip is made: save its last frame for the shot that continues it, and say which continuing shots now start
  // from an older end. They are only told, never made again by themselves.
  const saveEnd = async (shot, video) => {
    if (tools.lastFrame) {
      try { const { file } = await tools.lastFrame(video); await updateFilmDetails(root, { lastFrame: { id: shot.id, video, file } }); } catch (error) { await say(shot, `The clip is kept, but its last frame could not be saved: ${error.message}`); }
    }
    const { board: after } = await read().catch(() => ({ board: null }));
    for (const next of after?.shots || []) if (continuityOf(after, next).state === 'stale' && continuityOf(after, next).from?.id === shot.id) await say(next, continuityOf(after, next).words, { refresh: true });
  };

  // part: 'first' makes only the first frame, 'later' only the frames after it, '' both. Overnight makes every shot's
  // first frame, then every shot's later frames, so ComfyUI keeps one picture model loaded instead of swapping each shot.
  const makeFrames = async (shot, board, sceneInfo, previous, part = '') => {
    const stills = join(root, '03-stills', 'from-flows');
    const written = shotPrompts(shot, { look: sceneInfo.sceneLook || '', setting: sceneInfo.setting, cast: board.cast, objects: board.objects, brain: board.brain });
    markUsed(root, (written.brainUsed || []).filter((item) => item.kind === 'rules')).catch(() => {}); // the Brain page counts how often a rule was used (#115)
    const prompts = { still: withoutSound(written.still), video: withoutSound(written.video) };
    const plan = planClips(prompts.video);
    let frames = framesOf(shot);
    if (part === 'later' && !frames.length) return;
    const people = peopleIn(shot, board.cast); // everyone seen at some point in the shot
    const firstPeople = peopleIn(shot, board.cast, 'first'); // only those in its first picture
    // Continuity (#111): a shot that continues the shot before starts from the real last frame of its kept clip, not a new
    // drawing. It waits, in plain words, while that shot has no kept clip, and an out-of-date start is reported, never re-made.
    if (shot.continuesFrom && part !== 'later') {
      const continuity = continuityOf(board, shot);
      if (continuity.state === 'waiting' && !frames.length) { await say(shot, continuity.words, { refresh: true }); return 'waiting'; }
      if (continuity.state === 'stale') await say(shot, continuity.words, { refresh: true });
      if (continuity.state === 'ready' && !frames.length) {
        const file = await endOf(continuity.from);
        await updateFilmDetails(root, { shotFrame: { id: shot.id, kind: 'frame1', file } });
        await updateFilmDetails(root, { continuity: { id: shot.id, used: { video: continuity.from.picked, file } } });
        await frameReady(shot, 1, file, false);
        frames = [file];
      }
    }
    // #257: "only the frames I give": Studio draws no start frame.
    if (!frames.length && startsGiven(board)) { await say(shot, 'This film uses only the frames you give, so Studio draws no start frame. Add one to the card.', { refresh: true }); return 'waiting'; }
    if (shot.route === 'exact' && (shot.layout || []).length >= 2) { await exactFrames(shot, board, sceneInfo, { prompts, frames, people, part, stills }); return; }
    if (!frames.length) {
      const sheets = partOnly(shot) && usesSceneBoxes(sceneInfo.setting) ? [] : firstPeople.slice(0, 2); // a hands-only shot drew his chest and face when it was given his picture
      const wanted = pictureFor(shot, sceneInfo);
      const fits = !usesSceneBoxes(sceneInfo.setting) || cameraFitsPlace(shot);
      const chosen = fits ? (wanted && await exists(wanted) ? wanted : previous) : ''; // the place's own picture wins over the shot before
      // At most 2 pictures: 3 took 2 to 12 minutes and duplicated people (test of 4 Nov). With 2 people, the place goes in words.
      const place = chosen && sheets.length < 2 && !sheets.some((c) => c.image === chosen) ? [chosen] : [];
      const tightRefs = usesSceneBoxes(sceneInfo.setting);
      const sheetFiles = await Promise.all(sheets.map((c) => oneView(c, tightRefs)));
      const notes = [...sheets.map((c, i) => `<image${i + 1}> ${sheetFiles[i] !== c.image ? `shows ${c.name}'s face and shoulders: ${faceUse(c, outfitFor(c.name, sceneInfo.setting?.outfits))}` : `${isGroup(c) ? `shows the group ${c.name}` : `is a reference sheet with several views of one single ${c.name}`}: ${sheetUse(c, outfitFor(c.name, sceneInfo.setting?.outfits))}`}, and ${drawCount(c)}.`), ...place.map((_, i) => `<image${sheets.length + i + 1}> shows the place: copy the room only, not its people and not the camera position.`)].join(' ');
      const setWords = !place.length && (sheets.length >= 2 || !fits) ? words((board.sets || []).find((s) => s.name?.toLowerCase() === placeName(shot.location).toLowerCase())?.description) : '';
      const opening = plan.clips[0] ? `This frame is the very start of the shot, just before the action.${sheets.length ? ` Nobody appears twice, and there is nobody else.` : ''}` : '';
      const url = await drawFirst(words(`${withoutPictureMarks(prompts.still)} ${shot.firstFrame && !usesSceneBoxes(sceneInfo.setting) ? `This picture shows: ${shot.firstFrame}` : ''} ${setWords ? `The place looks like this: ${setWords}.` : ''} ${notes} ${opening}`), [...sheetFiles, ...place], shot, 'the first frame', `shot-${shot.id}-first`);
      const file = await keep(url, await nextPath(stills, `shot-${shot.id}-first`, '.png'));
      await frameReady(shot, 1, file);
      frames = [file];
    }
    if (part === 'first' || needsVoice(shot)) return;
    // #257: an end frame (and a middle one) only when asked; Wan then makes the clip from the start frame alone.
    if (frames.length < 2 && !endWanted({ ...shot, start: frames[0], end: null }, board)) return;
    // A shot of only a hand keeps its close framing: a full-body sheet would pull the camera back.
    const only = partOnly(shot);
    // With scene boxes an edit gets the frame only. A sheet beside it drew three of the same man, and the frame alone kept one (tests of 4 and 5 Nov).
    const sheets = only || people.length > 1 || usesSceneBoxes(sceneInfo.setting) ? [] : people.slice(0, 1);
    const edit = async (which, said) => {
      const written = withoutAbsent(said); // "no X" gets X drawn
      const moment = words(written).split(/(?<=[.!?])\s+/)[0]; // the action only: atmosphere words get drawn into the room
      // A6/A9: a prop that changes during the shot (the lantern dark, then glowing) is changed in the last frame too.
      const props = which === 'last' && shot.propsEnd && String(shot.propsEnd).trim().toLowerCase() !== String(shot.propsStart || '').trim().toLowerCase() ? ` Props now: ${words(shot.propsEnd).replace(/\.?$/, '.')}` : '';
      const source = frames.at(-1);
      const notes = sheets.map((c, i) => `Image ${i + 2} is a reference sheet of the ${c.name} already in image 1: ${sheetUse(c, outfitFor(c.name, sceneInfo.setting?.outfits))}, and never add another ${c.name} from it.`).join(' ');
      const style = lookForPlace(sceneInfo.sceneLook, board.cast);
      const looks = sheets.map((c) => lookLine(c, outfitFor(c.name, sceneInfo.setting?.outfits))).join(' ');
      // Short on purpose. A long list of what to keep drowned out the one change, and naming a lamp here added a second lamp.
      const shortEdit = words(`Edit image 1. Everyone in this shot is already in image 1, and there is exactly one of each person, with nobody added, removed or duplicated. Change only this: ${moment}${props} ${only} Keep the place, light, colours, picture style, faces and clothes exactly as they are in image 1. ${objectsHold(shot, board.objects)}`);
      const longEdit = words(`Edit image 1. Everyone in this shot is already in image 1. ${style ? `Keep this picture style exactly: ${style}. ` : ''}Keep the camera, framing, room, light, colours, picture style, faces, clothes and the exact number of people and things the same, with nobody added, removed or duplicated, and nobody's clothes or colours changed. ${shot.mustKeep ? `${shot.mustKeep} ` : ''}${shotRules(shot, board.objects, { editing: true })} ${only} ${notes} ${looks} Change only this: ${moment}${props}`);
      const prompt = usesSceneBoxes(sceneInfo.setting) ? shortEdit : longEdit;
      const url = await drawEdit(prompt, [source, ...sheets.map((c) => c.image)], shot, `the ${which} frame`, `shot-${shot.id}-${which}`);
      let file = await keep(url, await nextPath(stills, `shot-${shot.id}-${which}`, '.png'));
      // An edit told to keep everything can change almost nothing, and a video between two matching frames comes out with
      // ghosts. So a last frame that barely changed is drawn again from its words, with the first frame showing the place.
      // A small change is often what the shot wants. Drawing it again from nothing moved things around (test of 5 Nov), so films with scene boxes keep the edit.
      if (which === 'last' && !usesSceneBoxes(sceneInfo.setting) && tools.sameness && await tools.sameness(source, file).catch(() => 0) >= TOO_ALIKE) {
        await say(shot, 'The frames came out too alike, so the last one is being drawn again…');
        // The place comes from the scene's own empty picture. The first frame has the person in it, and they'd be drawn twice.
        const wantedPlace = pictureFor(shot, sceneInfo);
        const placePicture = people.length < 2 && wantedPlace && await exists(wantedPlace) ? [wantedPlace] : [];
        const redoFiles = await Promise.all(people.slice(0, 2).map((c) => oneView(c, usesSceneBoxes(sceneInfo.setting))));
        const refs = [...redoFiles, ...placePicture].slice(0, 2);
        const refNotes = [...people.slice(0, 2).map((c, i) => `<image${i + 1}> ${redoFiles[i] !== c.image ? `shows how ${c.name} looks` : `${isGroup(c) ? `shows the group ${c.name}` : `is a reference sheet with several views of one single ${c.name}`}`}: ${sheetUse(c, outfitFor(c.name, sceneInfo.setting?.outfits))}, and ${drawCount(c)}.`), ...placePicture.map(() => `<image${refs.length}> shows the place: copy its setting and colours.`)].join(' ');
        const redo = await drawFirst(words(`${style ? `${style}. ` : ''}This picture shows: ${words(written)} ${shot.camera ? `Framing: ${shot.camera}.` : ''} ${people.map((c) => `${c.name} wears exactly this, unchanged: ${wearing(c, outfitFor(c.name, sceneInfo.setting?.outfits))}.`).join(' ')} ${shotRules(shot, board.objects)} ${refNotes} Nobody appears twice, and there is nobody else.`), refs, shot, 'the last frame again', `shot-${shot.id}-last`, { picture: false });
        file = await keep(redo, await nextPath(stills, `shot-${shot.id}-last`, '.png'));
      }
      if (tools.steadyLight) await tools.steadyLight(source, file).catch(() => {}); // a failure here only means the light isn't matched
      frames = [...frames, file];
      await frameReady(shot, frames.length, file);
    };
    if (frames.length === 1 && plan.middle) await edit('cut', plan.middle);
    if (frames.length < (plan.middle ? 3 : 2)) await edit('last', shot.lastFrame || plan.last);
  };

  // Build order item 3: smooth slow motion for any shot, whatever made it. RIFE in ComfyUI where it is set up, else
  // ffmpeg's motion interpolation, so a film made only with online makers can slow a shot down too. The slowed clip is
  // the shot's video; the clip at normal speed stays next to it.
  const slowDown = async (shot, board, file, { keeps = 'normal speed' } = {}) => {
    const { factor } = slowOf(shot, board);
    if (factor <= 1) return file;
    const block = slowBlock(shot, factor);
    if (block) { await say(shot, block); return file; }
    const out = slowName(file, factor);
    if (await exists(out)) return out; // slowed before (a re-speed back and forth)
    // A slow-down that fails keeps the clip it had (at normal speed for a new clip) as the shot's video, and says why.
    try {
      const seconds = tools.seconds ? await tools.seconds(file).catch(() => 0) : 0;
      const { work, final: size } = shapeSizes(shape);
      const gpuTurn = tools.localTurn || ((work) => work()); // an online run waits for the graphics card like the picture check
      const rife = tools.uploadVideo && tools.rifeReady && await tools.rifeReady().catch(() => false);
      const fits = rifeFits(seconds, factor, work, 32, size);
      if (rife && fits && tools.ffmpeg) {
        await say(shot, `Slowing it down ${factor}× with RIFE (new frames drawn in between)…`);
        const small = out.replace(/\.mp4$/i, '-work.mp4');
        await gpuTurn(async () => noteTake(save(await run(slowGraph({ video: await tools.uploadVideo(file), factor, fps: 32, prefix: `shot-${shot.id}-slow${factor}x`, work }), `slow motion ${factor}×`, shot), small)));
        await tools.ffmpeg(slowScaleArgs(small, out, size));
        // Only the slowed clip at the film's size is kept, with the note of how it was made.
        await safeRename(`${small}.take.json`, `${out}.take.json`).catch(() => {});
        await unlink(small).catch(() => {});
      } else if (tools.ffmpeg) {
        const why = !rife ? 'RIFE is not set up in ComfyUI' : 'this clip is too long for RIFE in memory';
        await say(shot, `Slowing it down ${factor}× on the processor (${why}, so the in-between frames are made by motion). This takes a few minutes…`);
        await tools.ffmpeg(slowFfmpegArgs(file, out, factor));
      } else return file;
      return out;
    } catch (error) {
      if (signal?.aborted) throw error;
      await say(shot, `It could not be slowed down, so it stays at ${keeps}: ${String(error?.message || error).slice(0, 200)}`);
      return file;
    }
  };
  // Slow motion changed after the video was made: the clip at normal speed is slowed (or used again), with no remake.
  const respeed = async (shot, board) => {
    const want = slowFor(shot, board).factor;
    const has = slowOfFile(shot.picked);
    if (want === has) return false;
    const normal = normalOf(shot.picked);
    if (!await exists(normal)) return false;
    const kept = await slowDown(shot, board, normal, { keeps: has > 1 ? `${has}× slow motion` : 'normal speed' });
    if (kept === shot.picked) return false;
    if (want > 1 && kept === normal && has > 1) return false; // a failed 2× to 4× change keeps the 2× clip it had
    const old = shot.picked;
    await updateFilmDetails(root, { shotVideo: { id: shot.id, file: kept } });
    // Slow motion only stretches the clip: its last frame is the same picture, so the saved end and the shots that
    // started from it stay current, not "out of date".
    if (shot.clipEnd) await updateFilmDetails(root, { lastFrame: { id: shot.id, video: kept, file: shot.clipEnd } });
    for (const next of board.shots || []) {
      if (next.continued?.video === old) await updateFilmDetails(root, { continuity: { id: next.id, used: { ...next.continued, video: kept } } });
    }
    await say(shot, want > 1 && kept !== normal ? `Slowed down ${want}×.` : 'Back at normal speed.', { refresh: true });
    return true;
  };

  const makeVideo = async (shot, board, sceneInfo) => {
    const frames = framesOf(shot);
    const written = shotPrompts(shot, { look: sceneInfo.sceneLook || '', setting: sceneInfo.setting, cast: board.cast, objects: board.objects, brain: board.brain });
    markUsed(root, (written.brainUsed || []).filter((item) => item.kind === 'rules')).catch(() => {}); // the Brain page counts how often a rule was used (#115)
    const prompts = { still: withoutSound(written.still), video: withoutSound(written.video) };
    const plan = planClips(prompts.video);
    if (!frames.length) throw new Error('This shot has no start frame yet.');
    const count = Math.max(1, frames.length - 1); // #257: one frame makes one clip from the start frame alone
    const each = shot.route === 'exact' ? clipLength((shot.duration || 5) / count) : 5; // a layout's 3 pictures share the shot's length
    const clips = plan.clips.length === count ? plan.clips : Array.from({ length: count }, () => ({ text: words(prompts.video.replaceAll('//', ' ')), seconds: each }));
    const folder = join(root, '06-video', 'flow-shots', String(shot.id).replace(/[^\w.-]/g, '-'));
    const final = await nextPath(folder, shot.id, '-1080p32.mp4');
    const parts = [];
    // #278: the shot's own pick wins: an online maker it chose goes online, Wan it chose stays on this PC, else the film's way.
    const pick = pickShotModel(shot, board);
    const goOnline = pick.online ? true : pick.local ? false : onlineVideo;
    if (pick.online && !onlineClip) throw new Error(`This shot is set to "${VIDEO_MAKERS[pick.maker].goal}" (${VIDEO_MAKERS[pick.maker].model}), but that maker is not ready: add your ${VIDEO_MAKERS[pick.maker].provider} key under AI models and keys, or choose another way on the shot's card.`);
    // The online video job starts from a picture and has no end frame, so each clip is told what happens instead.
    const names = goOnline ? [] : await Promise.all(frames.map(name));
    for (let i = 0; i < count; i += 1) {
      if (goOnline) { parts.push(await online.save(await onlineClip({ prompt: withFix(clips[i].text, shot.fix?.video), first: frames[i], shape, ...(pick.online ? { model: pick.maker } : {}), onState: onlineWords(shot, `clip ${i + 1} of ${count}`) }), final.replace(/-1080p32\.mp4$/, `-clip-${i + 1}.mp4`))); continue; }
      const url = await run(clipGraph({ first: names[i], last: names[i + 1], prompt: withFix(clips[i].text, shot.fix?.video), seconds: clips[i].seconds, seed: seed(), prefix: `shot-${shot.id}`, template, shape }), `clip ${i + 1} of ${count}`, shot);
      parts.push(await noteTake(save(url, final.replace(/-1080p32\.mp4$/, `-clip-${i + 1}.mp4`))));
    }
    if (parts.length === 1) {
      await safeRename(parts[0], final);
      await safeRename(`${parts[0]}.take.json`, `${final}.take.json`).catch(() => {});
    } else await joinClips(parts, final.replace(/-1080p32\.mp4$/, '-join.txt'), final);
    const kept = await slowDown(shot, board, final);
    await updateFilmDetails(root, { shotVideo: { id: shot.id, file: kept } });
    await saveEnd(shot, kept);
    if (shot.remake?.what === 'video') await updateFilmDetails(root, { remake: { id: shot.id, clear: true } }); // it was on the re-make list
    if (shot.fix?.video) await updateFilmDetails(root, { retryFix: { id: shot.id, video: '', videoWhy: '' } }); // used once (#200)
  };

  // #187: a character shot made straight from the character sheets and the place picture with MiniMax H3 Ref2VA,
  // or pinned exactly to frame 0 (and optional end frame) via MiniMax H3 FL2VA (Wave 3).
  let driveSaid = false;
  const driftWarnings = [];
  const makeSheetVideo = async (shot, board, sceneInfo) => {
    const pick = pickShotModel(shot, board);
    if (pick.problem) throw new Error(pick.problem);
    if (!driveSaid && tools.h3Drive) { driveSaid = true; const warn = await Promise.resolve(tools.h3Drive()).catch(() => ''); if (warn) await say(shot, warn); }
    const exactStart = isExactH3Mode(pick.h3Mode);
    const piMode = isPiH3Mode(pick.h3Mode);
    let graph;
    let runLabel;
    if (exactStart) {
      const { width, height } = piMode ? pih3Size(shape) : fl2vaSize(shape);
      const firstFrame = await name(shot.start);
      const lastFrame = shot.end ? await name(shot.end) : '';
      const prompt = h3PromptFor(shot, board, sceneInfo, { fromPicture: true });
      graph = shotH3Graph({
        h3Mode: pick.h3Mode,
        firstFrame,
        lastFrame,
        prompt,
        width,
        height,
        length: fl2vaFrames(shot.duration || 5),
        seed: seed(),
        prefix: piMode ? `shot-${shot.id}-pih3` : `shot-${shot.id}-fl2va`,
      });
      runLabel = pick.h3Mode === 'pih3-hd-35mm'
        ? 'the video with pi-H3 1.5 HD + 35mm Cinema (MiniMax H3)'
        : piMode
          ? 'the video with pi-H3 1.5 HD (MiniMax H3)'
          : 'the video starting exactly on frame 0 (MiniMax H3)';
    } else {
      // #278 / #273: Like my picture: the shot's own start frame is the place picture H3 gets, with the cast's sheets.
      const { pictures, roles } = sheetRefs(shot, { cast: board.cast, plate: pick.fromPicture ? shot.start : pictureFor(shot, sceneInfo), fromPicture: !!pick.fromPicture, outfits: sceneInfo.setting?.outfits });
      const { width, height } = sheetSize(shape);
      // #287: one prompt from every field, in the template's order, with the sound kept (H3 makes the audio from it).
      const prompt = h3Prompt({ prompt: h3PromptFor(shot, board, sceneInfo, { fromPicture: !!pick.fromPicture }), roles });
      graph = sheetGraph({ pictures: await Promise.all(pictures.map(name)), prompt, width, height, length: sheetFrames(shot.duration), seed: seed(), prefix: `shot-${shot.id}-h3` });
      runLabel = pick.fromPicture ? 'the video from the shot\'s picture (MiniMax H3)' : 'the video from the sheets (MiniMax H3)';
    }
    const folder = join(root, '06-video', 'flow-shots', String(shot.id).replace(/[^\w.-]/g, '-'));
    const final = await nextPath(folder, shot.id, '-1080p32.mp4');
    const raw = await noteTake(save(await run(graph, runLabel, shot), final.replace(/-1080p32\.mp4$/, '-h3-raw.mp4')));
    if (tools.finishSheet) {
      await say(shot, pick.h3Mode === 'pih3-hd-35mm' ? 'Finishing to 1080p with 35mm cinema texture…' : 'Making it smooth and sharp…');
      await tools.finishSheet(raw, final, shape, pick.h3Mode);
    }
    else { await safeRename(raw, final); await safeRename(`${raw}.take.json`, `${final}.take.json`).catch(() => {}); }
    const kept = await slowDown(shot, board, final);
    await updateFilmDetails(root, { shotVideo: { id: shot.id, file: kept } });
    if (shot.start && tools.checkFrameDrift !== false && (tools.checkFrameDrift || tools.ffmpeg)) {
      const checkFn = typeof tools.checkFrameDrift === 'function'
        ? tools.checkFrameDrift
        : (vid, ref) => checkFrameZeroDrift(vid, ref, { ffmpeg: tools.ffmpeg });
      const checked = await Promise.resolve(checkFn(kept, shot.start)).catch(() => null);
      if (checked?.drift && checked.drift.level !== 'unknown') {
        await updateFilmDetails(root, {
          frameDrift: {
            id: shot.id,
            file: kept,
            score: checked.drift.score,
            level: checked.drift.level,
            suggestRemake: checked.drift.suggestRemake,
            message: checked.drift.message,
          },
        }).catch(() => {});
        if (checked.warning) {
          driftWarnings.push({ shot: shot.number, id: shot.id, score: checked.drift.score, message: checked.warning });
          await say(shot, checked.warning);
        }
      }
    }
    await saveEnd(shot, kept);
    if (shot.remake?.what === 'video') await updateFilmDetails(root, { remake: { id: shot.id, clear: true } });
    if (shot.fix?.video) await updateFilmDetails(root, { retryFix: { id: shot.id, video: '', videoWhy: '' } }); // used once (#200)
  };

  // The picture check. Each frame the shot has, not checked before, goes to the vision model. With remake, the first bad
  // frame and every frame after it (they were drawn from it) are taken off, so the next step draws them again. After
  // FRAME_REMAKES tries, or without remake, a bad frame stays and the shot goes on the re-make list with the reason.
  const checkShot = async (shot, board, { remake }) => {
    const frames = framesOf(shot);
    const results = [];
    let counted = false;
    for (let i = 0; i < frames.length; i += 1) {
      const file = frames[i];
      const before = shot.checks?.[file];
      if (before) { results.push({ frame: i + 1, file, ok: before.ok, why: before.why, earlier: true }); continue; }
      if (signal?.aborted) break;
      await say(shot, `Checking frame ${i + 1} of ${frames.length}…`);
      const expect = expectFor(shot, board.cast, i === 0 ? 'first' : 'later');
      const verdict = readFrameCheck(await tools.look(file, frameQuestion(expect), frameSchema(expect)), expect);
      // C1: a frame that passed gets a second look at the arms, side by side, when the tools can crop.
      if (verdict.ok && needsArmLook(expect) && tools.lookCrops) {
        const answers = [];
        for (const crop of ARM_SIDES) {
          if (signal?.aborted) break;
          answers.push({ side: crop.side, raw: await tools.look(file, armSideQuestion(), armSideSchema(), { crop }) });
        }
        const arms = readArmSides(answers);
        if (arms.why.length) { verdict.ok = false; verdict.why.push(...arms.why); }
      }
      if (verdict.ok && needsArmLook(expect)) verdict.note = [verdict.note, ARMS_NOTE].filter(Boolean).join('; ');
      const why = checkSentence(verdict.why);
      results.push({ frame: i + 1, file, ok: verdict.ok, why, note: verdict.note, counted: verdict.counted });
      await updateFilmDetails(root, { frameCheck: { id: shot.id, file, ok: verdict.ok, why, note: verdict.note, count: !verdict.ok && !counted } });
      if (!verdict.ok) counted = true;
    }
    const bad = results.find((r) => !r.ok && !r.earlier);
    // #200: the line the last redraw was told (if any), so the night can say whether it helped.
    const tried = results.some((r) => !r.earlier) ? shot.fix?.frames || '' : '';
    if (!bad) {
      if (tried) await updateFilmDetails(root, { retryFix: { id: shot.id, frames: '', framesWhy: '' } });
      return { results, dropped: 0, ...(tried ? { tried } : {}) };
    }
    // The same kind of failure after a redraw that was told what went wrong: more tries won't help (#200).
    const same = !!(shot.fix?.framesWhy && sameFailure(shot.fix.framesWhy, bad.why));
    // #257: a later frame Studio drew itself never holds the shot. Unasked, it is taken off at once; asked for, it is
    // drawn again as usual and taken off when the tries run out. The video is made from the frames before it, with a warning.
    const ownLater = bad.frame > 1 && (shot.drawn || []).includes(bad.file);
    const asked = ownLater && endWanted({ ...shot, end: null, frameWarning: '' }, board);
    if (ownLater && !(remake && asked && (shot.checkFails || 0) < FRAME_REMAKES && !same)) {
      for (let n = frames.length; n >= bad.frame; n -= 1) await updateFilmDetails(root, { shotFrame: { id: shot.id, kind: `frame${n}`, file: '' } });
      const warning = `Frame ${bad.frame}, which Studio drew itself${asked ? '' : ' without being asked'}, failed its check (${bad.why.replace(/\.$/, '')}). It was taken off, and the video is made from the frame${bad.frame > 2 ? 's' : ''} before it.`;
      await updateFilmDetails(root, { frameWarning: { id: shot.id, why: warning } });
      if (tried) await updateFilmDetails(root, { retryFix: { id: shot.id, frames: '', framesWhy: '' } });
      await say(shot, warning, { refresh: true });
      return { results, dropped: frames.length - bad.frame + 1, warned: warning, ...(tried ? { tried } : {}) };
    }
    // #257: with "only the frames I give" a given frame is never taken off to be redrawn (Studio can't draw it): it is held for the person.
    const givenOnly = startsGiven(board) && !(shot.drawn || []).includes(bad.file);
    const again = remake && (shot.checkFails || 0) < FRAME_REMAKES && !same && !givenOnly;
    if (again) {
      const fix = frameFixLine(bad.why);
      await updateFilmDetails(root, { retryFix: { id: shot.id, frames: fix, framesWhy: bad.why } });
      for (let n = frames.length; n >= bad.frame; n -= 1) await updateFilmDetails(root, { shotFrame: { id: shot.id, kind: `frame${n}`, file: '' } });
      await say(shot, `Frame ${bad.frame} failed its check (${bad.why.replace(/\.$/, '')}). Making it again${fix ? `, told: ${fix}` : '.'}`, { refresh: true });
      return { results, dropped: frames.length - bad.frame + 1, ...(fix ? { fix } : {}), ...(tried ? { tried } : {}) };
    }
    const why = same ? `Failed the same way twice: Frame ${bad.frame}: ${bad.why}` : `Frame ${bad.frame}: ${bad.why}`;
    await updateFilmDetails(root, { remake: { id: shot.id, what: 'frames', frame: bad.frame, why, from: 'check' } });
    await say(shot, `Frame ${bad.frame} failed its check${same ? ' the same way twice' : ''}: ${bad.why} It is on the re-make list.`, { refresh: true });
    return { results, dropped: 0, listed: true, ...(same ? { same } : {}), ...(tried ? { tried } : {}) };
  };

  const makeTalk = async (given, board) => {
    // #53: three or more faces go the H3 way by themselves when the film has H3 on.
    const shot = talkH3For(given, board) ? { ...given, talkRoute: 'h3' } : given;
    const problem = talkProblem(shot, board.cast);
    if (problem) throw new Error(problem);
    const folder = join(root, '06-video', 'flow-shots', String(shot.id).replace(/[^\w.-]/g, '-'));
    const final = await nextPath(folder, shot.id, '-talk-1080p32.mp4');
    const voice = final.replace(/-1080p32\.mp4$/, '-voice.wav');
    await tools.joinVoice(shot.audio, voice);
    // 17 Nov 2026: the Like the Rain way, for shots InfiniteTalk can't do (three or more faces). See src/talk-h3.mjs.
    if (isH3Talk(shot)) {
      const length = talkH3Frames(await tools.seconds(voice)); // says "split the shot" before anything is sent
      const { width, height } = talkH3Size(shape);
      const graph = talkH3Graph({ image: await name(shot.start), audio: await tools.uploadAudio(voice), prompt: talkH3Prompt(shot), width, height, length, seed: seed(), prefix: `talk-h3-${shot.id}` });
      const url = await run(graph, 'the talking video (H3)', shot);
      const raw = await noteTake(save(url, final.replace(/-1080p32\.mp4$/, '-raw.mp4')));
      await say(shot, 'Putting the real voice on it and making it smooth and sharp…');
      await tools.finishTalkVoice(raw, voice, final, shape);
      await updateFilmDetails(root, { shotVideo: { id: shot.id, file: final } });
      await saveEnd(shot, final);
      return;
    }
    const sides = talkSides(shot, board.cast);
    let audio = voice; let two;
    if (sides) {
      const file = (end) => final.replace(/-1080p32\.mp4$/, end);
      audio = file('-voice-left.wav');
      await tools.joinVoice(shot.audio, audio, sides.muteLeft);
      await tools.joinVoice(shot.audio, file('-voice-right.wav'), sides.muteRight);
      await tools.talkMask('left', file('-mask-left.png'), shape);
      await tools.talkMask('right', file('-mask-right.png'), shape);
      two = { maskLeft: await tools.uploadAudio(file('-mask-left.png')), maskRight: await tools.uploadAudio(file('-mask-right.png')), audioRight: await tools.uploadAudio(file('-voice-right.wav')), mix: await tools.uploadAudio(voice) };
    }
    const graph = talkGraph({ image: await name(shot.start), audio: await tools.uploadAudio(audio), two, prompt: withFix(words(`${shot.action} ${two ? 'Each person\'s mouth moves only when that person speaks.' : 'The person speaks naturally, the mouth moves with the words.'} The camera stays still. The background stays exactly as it is, and only the people in the picture move.`), shot.fix?.video), frames: talkFrames(await tools.seconds(voice)), seed: seed(), prefix: `talk-${shot.id}`, shape });
    const url = await run(graph, 'the talking video', shot);
    const raw = await noteTake(save(url, final.replace(/-1080p32\.mp4$/, '-raw.mp4')));
    await say(shot, 'Making it smooth and sharp…');
    await tools.finishTalk(raw, final, shape);
    await updateFilmDetails(root, { shotVideo: { id: shot.id, file: final } });
    await saveEnd(shot, final);
    if (shot.fix?.video) await updateFilmDetails(root, { retryFix: { id: shot.id, video: '', videoWhy: '' } }); // used once (#200)
  };
  if (phase === 'voice' || phase === 'talk') {
    const { board, shots } = await read();
    const shot = shots.find((s) => s.id === tools.only);
    if (!shot) throw new Error('Shot not found.');
    try {
      if (phase === 'voice') await makeShotVoices(root, shot.id, { design: tools.design, speak: tools.speak, emit: ({ text }) => say(shot, text) });
      else { await makeTalk(shot, board); await say(shot, 'Talking video made.'); }
      await say(null, 'Finished.', { done: true, refresh: true });
      return { made: 1, failed: 0 };
    } catch (error) { await say(shot, `Failed: ${error.message}`, { done: true, refresh: true }); throw error; }
  }
  if (phase === 'check') {
    if (!tools.look) return { skipped: 'There is no vision model on this PC, so the pictures were not checked.' };
    const { board, shots } = await read();
    const checks = [];
    for (const shot of shots) {
      if (signal?.aborted) break;
      if ((tools.only && shot.id !== tools.only) || isTextCard(shot) || !framesOf(shot).length) continue;
      checks.push({ shot: shot.id, number: shot.number, ...await checkShot(shot, board, { remake: !!tools.remake }) });
    }
    // #107: the vision model leaves the graphics card before Wan needs it.
    await Promise.resolve(tools.lookDone?.()).catch(() => {});
    await say(null, 'Pictures checked.', { done: true, refresh: true });
    return { made: 0, failed: 0, checks };
  }
  const making = ['frames', 'first', 'later'].includes(phase);
  await say(null, making ? 'Starting the frames.' : 'Starting the videos.');
  const { shots: planned } = await read();
  let previous = '';
  let made = 0; let failed = 0; const notes = [];
  for (const { id } of planned) {
    if (signal?.aborted) break;
    const { board, sceneInfo, shots } = await read();
    const shot = shots.find((s) => s.id === id);
    if (tools.only && id !== tools.only) { previous = shot.start || previous; continue; }
    if (isTextCard(shot)) { await say(shot, 'Text card: made in the edit.'); continue; }
    const sheet = fromSheets(shot, board); // #187
    // #278: Like my picture (H3) needs the shot's start frame: drawn in the frames step, then H3 makes the video from it.
    const fromPicture = sheet && !!pickShotModel(shot, board).fromPicture;
    // #255: a shot that asked for MiniMax H3 but gets Wan is said just before its video is made, and given back to the
    // run log and the morning report (notes).
    const fallback = !sheet ? fallbackLine(pickShotModel(shot, board)) : '';
    const makeIt = async (...args) => { if (fallback) { await say(shot, fallback); notes.push({ shot: shot.number, why: fallback }); } return (sheet ? makeSheetVideo : makeVideo)(...args); };
    try {
      if (phase === 'shot') {
        if (needsVoice(shot)) await say(shot, 'Waiting for its voice line.', { refresh: true });
        else if ((!sheet || fromPicture) && framesOf(shot).length < (fromPicture ? 1 : framesNeeded(shot, board))) await say(shot, needsFramesWords(shot, board), { refresh: true });
        else { await makeIt(shot, board, sceneInfo); await say((await read()).shots.find((s) => s.id === id), 'Video made.', { refresh: true }); made += 1; }
      } else if (making && sheet && !fromPicture) {
        await say(shot, 'Made from the character sheets with MiniMax H3, so it needs no frames.', { refresh: true });
      } else if (making) {
        const result = await makeFrames(shot, board, sceneInfo, previous, phase === 'frames' ? '' : phase);
        const after = (await read()).shots.find((s) => s.id === id);
        previous = after.start || previous;
        if (result !== 'waiting') await say(after, needsVoice(after) ? 'First frame ready. The video waits for its voice.' : phase === 'first' ? 'First frame ready.' : 'Frames ready to check.', { refresh: true });
      } else if (needsVoice(shot)) await say(shot, 'Waiting for its voice line.');
      else if ((!sheet || fromPicture) && framesOf(shot).length < (fromPicture ? 1 : framesNeeded(shot, board))) await say(shot, needsFramesWords(shot, board));
      else if (shot.picked && shot.mark !== 'REDO' && await exists(shot.picked)) { if (!await respeed(shot, board)) await say(shot, 'Already has a video.'); }
      else { await makeIt(shot, board, sceneInfo); await say((await read()).shots.find((s) => s.id === id), 'Video made.', { refresh: true }); made += 1; }
    } catch (error) {
      if (signal?.aborted) break;
      failed += 1;
      await say(shot, `Failed: ${error.message}`, { refresh: true });
    }
  }
  // A frames run started by hand checks what it made, and puts a bad frame on the re-make list rather than replacing it.
  if (phase === 'frames' && tools.look && !signal?.aborted && tools.checkAfter !== false) {
    try {
      const { board, shots } = await read();
      for (const shot of shots) if (!signal?.aborted && (!tools.only || shot.id === tools.only) && !isTextCard(shot) && framesOf(shot).length) await checkShot(shot, board, { remake: false });
    } catch (error) { if (!signal?.aborted) await say(null, `The pictures could not be checked: ${error.message}`); }
  }
  await say(null, signal?.aborted ? 'Stopped. Press again to carry on from here.' : phase === 'shot' ? (failed ? 'That shot failed.' : 'Shot finished.') : making ? `Frames finished${failed ? `, ${failed} failed` : ''}. Check them, then make the videos.` : `Videos finished: ${made} made${failed ? `, ${failed} failed` : ''}.`, { done: true, refresh: true });
  return { made, failed, ...(notes.length ? { notes } : {}), ...(driftWarnings.length ? { driftWarnings } : {}) };
}

/** The finished clips of a scene, in shot order, and which shots have none yet. */
export function sceneClips(board, scene) {
  const shots = board.shots.filter((s) => s.scene === scene && !isTextCard(s));
  return { clips: shots.filter((s) => s.picked).map((s) => s.picked), missing: shots.filter((s) => !s.picked).map((s) => s.number) };
}

/** Joins a scene's finished clips into one video. Clips come from different takes, so it encodes them to one size and speed. */
export async function combineScene(root, scene, ffmpeg) {
  const board = await readFilmBoard(root);
  const { clips, missing } = sceneClips(board, scene);
  const { final } = shapeSizes(board.shape);
  const usable = [];
  for (const clip of clips) if (await exists(clip)) usable.push(clip);
  if (!usable.length) throw new Error('This scene has no finished clips yet.');
  const folder = join(root, '06-video', 'flow-scenes');
  await mkdir(folder, { recursive: true });
  const stem = `scene-${String(scene).replace(/[^\w-]/g, '-')}`;
  let file = '';
  for (let n = 1; n < 10000 && !file; n += 1) { const next = join(folder, `${stem}-v${String(n).padStart(3, '0')}-1080p32.mp4`); if (!await exists(next)) file = next; }
  const list = file.replace(/\.mp4$/, '-list.txt');
  await atomicWrite(list, usable.map((p) => `file ${escapeFfmpegConcatPath(p)}`).join('\n'));
  await new Promise((resolve, reject) => execFile(ffmpeg, ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-vf', joinFilter(final), '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file], (error) => (error ? reject(new Error(`Joining the clips failed: ${error.message}`)) : resolve())));
  return { file, count: usable.length, missing };
}

/** Scales and pads every clip to the film's finished size (1920x1080 wide, 1080x1920 tall) at 32 fps. */
export const joinFilter = ({ width, height }) => `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,fps=32`;

/** The first ffmpeg that runs. Flows' own editor tools may not be set up, so it also looks on the PATH and in the usual folder. */
export async function findFfmpeg(candidates) {
  for (const candidate of [...candidates, process.env.FILM_FFMPEG_PATH, 'ffmpeg', 'C:/ffmpeg/bin/ffmpeg.exe'].filter(Boolean)) {
    const works = await new Promise((resolve) => execFile(candidate, ['-version'], (error) => resolve(!error)));
    if (works) return candidate;
  }
  throw new Error('AnythingO Studio needs ffmpeg to join clips, and could not find it. The clips are saved. Set up the video tools in Studio, then try again.');
}

export const videoTemplate = async () => JSON.parse(await readFile(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'video-graph.json'), 'utf8'));

export const concatClips = (ffmpeg) => async (parts, list, final) => {
  await atomicWrite(list, parts.map((p) => `file ${escapeFfmpegConcatPath(p)}`).join('\n'));
  await new Promise((resolve, reject) => execFile(ffmpeg, ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', final], (error) => (error ? reject(new Error(`The clips are saved, but joining them failed: ${error.message}`)) : resolve())));
  await access(final);
};
