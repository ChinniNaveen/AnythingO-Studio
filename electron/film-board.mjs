// Storyboard and progress for a film folder: shot cards with their stills, clips, dialogue and voices, plus the cast
// and sets from the film bible. Works for any film laid out like a Flows film project; nothing here names one film.
// Generated media is only read. The user's marks, notes and clip picks live in one overlay file, flows-board.json.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import { join, extname, basename, resolve } from 'node:path';
import { resolveProject } from '../src/film-project.mjs';
import { parseShotCard, shotId } from '../src/shot-card.mjs';
import { normalizeLook, lookForBible } from '../src/art-bible.mjs';
import { lookWithShape } from '../src/film-shape.mjs';
import { parseObjects } from '../src/shot-prompt.mjs';
import { composeLook } from '../src/character-look.mjs';
import { cleanH3Mode, cleanVideoModel } from '../src/shot-model.mjs';
import { storyPrint, staleOf, madeKinds } from '../src/story-stale.mjs';
import { readBrain, readStudioBrain } from './project-brain-store.mjs';
import { combineBrains, normalizeBrain } from '../src/project-brain.mjs';
import { cleanSlow } from '../src/slow-motion.mjs';
import { atomicWrite, readJsonSafe } from './safe-fs.mjs';
import { fromStoredPath, isUncPath, rebaseBoardNotes, rebaseFilmDetails, relativizeBoardNotes, relativizeFilmDetails, toStoredPath } from './path-rel.mjs';
import { saveRestorePoint } from './restore-points.mjs';
import { dropBoardIndex, readBoardIndex, readCachedShotCards, writeBoardIndex } from './studio-index.mjs';
import { describeBoardProviders } from './providers/index.mjs';

export { describeBoardProviders };

const PICTURES = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const PICTURE_EXT = (ext) => PICTURES.has(ext);
const toArray = (v) => (Array.isArray(v) ? v : []);
const toStringList = (v) => {
  if (Array.isArray(v)) return v.filter((item) => typeof item === 'string' && item.trim() !== '');
  if (typeof v === 'string') return v.trim() ? [v] : [];
  if (v && typeof v === 'object') {
    const out = [];
    for (const [k, val] of Object.entries(v)) {
      if (typeof val === 'boolean') {
        if (val && k.trim()) out.push(k);
      } else if (typeof val === 'string' && val.trim()) {
        out.push(val);
      }
    }
    return out;
  }
  return [];
};
const isPlainObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const MAX_LOCATION_ANGLES = 12;
const normalizeLocationAngles = (angles, resolveImage) => (Array.isArray(angles) ? angles : [])
  .filter((a) => a && typeof a === 'object')
  .slice(0, MAX_LOCATION_ANGLES)
  .map((a, idx) => ({
    id: String(a.id || `angle-${idx + 1}`).trim() || `angle-${idx + 1}`,
    label: String(a.label || '').trim().slice(0, 80),
    image: a.image ? (resolveImage(a.image) || '') : '',
  }));
const CLIPS = new Set(['.mp4', '.mov', '.webm', '.mkv']);
const SOUNDS = new Set(['.wav', '.mp3', '.m4a', '.ogg', '.flac']);
export const STAGES = ['story', 'still', 'video', 'done'];
export const STEPS = ['image', 'voice', 'clip', 'talk', 'approved'];
export const NOTES_FILE = 'flows-board.json';
export const DETAILS_FILE = 'flows-film-details.json';
export const EMPTY_NOTES = { shots: {}, scenes: {} };

async function mapConcurrent(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

/** Walks a directory tree with bounded Promise.all stat() concurrency (and records visited dirs for index invalidation). */
export async function walk(dir, depth = 4, { concurrency = 24, dirs = null } = {}) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return []; }
  dirs?.add(dir);
  const subdirs = [];
  const filePaths = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name.startsWith('_')) continue; // _replaced-*, .cache, .studio-index.sqlite
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0) subdirs.push(full);
    } else {
      filePaths.push(full);
    }
  }
  const [statted, nested] = await Promise.all([
    mapConcurrent(filePaths, concurrency, async (full) => {
      try {
        const { mtimeMs, size } = await stat(full);
        return { file: full, time: mtimeMs, size };
      } catch {
        return null;
      }
    }),
    subdirs.length
      ? mapConcurrent(subdirs, Math.min(8, concurrency), (sub) => walk(sub, depth - 1, { concurrency, dirs }))
      : Promise.resolve([]),
  ]);
  const files = statted.filter(Boolean);
  for (const list of nested) files.push(...list);
  return files;
}
const kind = (set) => (f) => set.has(extname(f.file).toLowerCase());
// "scene-14-1c.png", "scene-14-1c_take2.mp4" and "scene-14-1c-v3.png" belong to shot scene-14-1c; "scene-14-1cd.png" does not.
// The short id ("14.1c") works too, so files named like "14.1c-v2.png" are found.
const belongs = (f, ids) => { const name = basename(f.file).toLowerCase(); return ids.some((id) => name.startsWith(id) && !/[a-z0-9]/.test(name.charAt(id.length))); };
const newestFirst = (a, b) => b.time - a.time;
const order = (a, b) => a.number.localeCompare(b.number, undefined, { numeric: true });
const escRe = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const readJson = async (file, fallback) => (await readJsonSafe(file, { fallback: () => structuredClone(fallback), backup: true })).data;

/** 'Meera (on screen): "Who's there?" Arjun: "Run."' → [{ speaker, screen, line }] */
// 17 Nov 2026: a speaker may have small words in the name ("Rudra's girlfriend", "Voice below"); the old pattern
// wanted every word capitalised and silently dropped the line. A speaker starts at the beginning, a new line or
// after the closing quote of the line before, so words of an earlier line are never taken as a name.
export function parseDialogue(text = '') {
  const lines = [];
  const re = /(?:^|\n|[”"])\s*([A-Z][^:()“”"\n]{0,48}?)\s*(?:\(([^)]*)\))?\s*:\s*[“"]([^”"]+)[”"]/g;
  for (let m; (m = re.exec(text));) {
    lines.push({ speaker: m[1].trim(), screen: (m[2] || '').trim(), line: m[3].trim() });
    re.lastIndex -= 1; // the closing quote may start the next line's match
  }
  return lines;
}

/** True when a shot's location text names `name` (case-insensitive, word-boundary, hyphen/space tolerant). */
const locationSaid = (text, name) => !!name && new RegExp(`(^|[^a-z0-9])${escRe(name).replace(/[-_\s]+/g, '[-_\\s]+')}($|[^a-z0-9])`, 'i').test(text);

/**
 * B16: a film made by hand (shot cards) keeps its place pictures in the bible (locations.*.image), not in Studio's own
 * scene pictures. A scene with none of its own uses the bible picture of each place its shots name, so a night run never
 * tries to make place pictures the film already has.
 */
export function biblePlates(shots = [], sets = [], scene = '') {
  const places = {}; const pictures = [];
  for (const shot of shots.filter((s) => s.scene === scene)) {
    const where = String(shot.location || '').toLowerCase();
    const name = where.split(/[,.;]/)[0].replace(/\s+/g, ' ').trim(); // the same key pictureFor looks up
    if (!name) continue;
    const set = sets.find((s) => s.image && existsSync(s.image) && (locationSaid(where, String(s.name || '').trim()) || locationSaid(where, String(s.key || '').trim())));
    if (!set) continue;
    if (!places[name]) places[name] = set.image;
    if (!pictures.includes(set.image)) pictures.push(set.image);
  }
  return { places, pictures };
}

export const EXPORT_FILE = 'flows-storyboard.json';

/**
 * A film whose own scripts already know every shot's pictures and clips can write them to flows-storyboard.json
 * (format in docs/desktop-features.md). Flows then shows exactly that instead of matching files by name.
 */
function fromExport(data, root, notes) {
  const abs = (p) => (!p || typeof p !== 'string' ? null : fromStoredPath(root, p) || null);
  const shots = toArray(data?.shots).filter(isPlainObj).map((s) => {
    const mine = notes?.shots?.[s.id] || {};
    const takes = toArray(s.takes).filter(isPlainObj).map((t) => ({ file: abs(t.file), name: t.name || basename(String(t.file || '')), time: t.time || 0, mb: t.mb ?? null, final: !!t.final, talk: !!t.talk }));
    const lines = toArray(s.lines);
    const speakers = [...new Set(lines.map((l) => l?.speaker).filter(Boolean))];
    const picked = mine.pick || abs(s.picked) || takes[0]?.file || null;
    const start = abs(s.start);
    // voice and talk are worked out in withLook, once the voice picks are read, unless the file gives them.
    const steps = { image: !!start, voice: true, clip: takes.length > 0, talk: true, ...(isPlainObj(s.steps) ? s.steps : {}), approved: (mine.mark || s.mark) === 'OK' };
    const ownSteps = isPlainObj(s.steps) ? Object.keys(s.steps) : [];
    return { id: String(s.id), number: String(s.number ?? s.id), scene: String(s.scene), title: s.title || '', card: abs(s.card), ownSteps, stage: s.stage || (takes.some((t) => t.final) ? 'done' : takes.length ? 'video' : start ? 'still' : 'story'),
      steps, mark: mine.mark || s.mark || '', note: mine.note || s.note || '', ...(Array.isArray(mine.framePins) && mine.framePins.length ? { framePins: mine.framePins } : {}), start, between: toStringList(s.between).map(abs).filter(Boolean), end: abs(s.end), otherStills: toStringList(s.otherStills).map(abs).filter(Boolean), firstFrame: s.firstFrame || '', lastFrame: s.lastFrame || '', mustKeep: s.mustKeep || '', stillPrompt: s.stillPrompt || '', videoPrompt: s.videoPrompt || '',
      takes, picked, audio: toStringList(s.audio).map(abs).filter(Boolean), lines, speakers, characters: s.characters || '', action: s.action || '', emotion: s.emotion || '',
      camera: s.camera || '', cameraMove: s.cameraMove || '', sound: s.sound || '', location: s.location || '', lighting: s.lighting || '', continuesFrom: s.continuesFrom || '', talkLeft: s.talkLeft || '', talkRoute: s.talkRoute || '', videoModel: cleanVideoModel(s.videoModel), lineFeels: toArray(s.lineFeels), setting: s.setting || '', neverShow: s.neverShow || '', physics: s.physics || '', brief: s.brief || '', inFrame: s.inFrame || '', duration: Number(s.duration) || null };
  });
  const cast = toArray(data?.cast).filter(isPlainObj).map((c) => ({ key: c.key || c.name, name: c.name, kind: c.kind || '', model: abs(c.model), animation: c.animation || '', image: abs(c.image), description: c.description || '', subject: c.subject || '', hair: c.hair || '', wardrobe: c.wardrobe || '',
    voice: isPlainObj(c.voice) ? { status: c.voice.status || 'choosing', pick: c.voice.pick || '', pending: c.voice.pending || '', reference: abs(c.voice.reference) } : null,
    scenes: c.scenes != null ? toStringList(c.scenes) : [...new Set(shots.filter((s) => s.speakers.includes(c.name) || (c.name && new RegExp(`(^|[^a-z0-9])${escRe(c.name)}($|[^a-z0-9])`, 'i').test(s.characters))).map((s) => s.scene))] }));
  const sets = toArray(data?.sets).filter(isPlainObj).map((l) => ({ key: l.key || l.name, name: l.name, model: abs(l.model), image: abs(l.image), description: l.description || '', angles: normalizeLocationAngles(l.angles, abs) }));
  return { shots, cast, sets, titles: Object.fromEntries(toArray(data?.scenes).filter(isPlainObj).map((sc) => [String(sc.scene), sc.title || ''])) };
}

/** The board of a film, with its brain (#115, the Studio brain and the film's own) as board.brain. A brain that can't be read never stops the board. */
export async function readFilmBoard(target) {
  const board = await readBoard(target);
  // board.brain is what the film's steps read: the Studio brain and the film's own, each item marked with its scope.
  let own = normalizeBrain(null); let studio = normalizeBrain(null);
  const [ownRes, studioRes] = await Promise.allSettled([readBrain(board.root, board), readStudioBrain()]);
  if (ownRes.status === 'fulfilled') own = ownRes.value;
  else board.brainProblem = ownRes.reason?.message || String(ownRes.reason);
  if (studioRes.status === 'fulfilled') studio = studioRes.value;
  else board.brainProblem = [board.brainProblem, `The Studio brain: ${studioRes.reason?.message || studioRes.reason}`].filter(Boolean).join(' ');
  board.brain = combineBrains(studio, own);
  return board;
}

/** Reads a film folder (or its project.json) into scenes, shots, cast, sets and totals, with the saved overlay applied. */
async function readBoard(target) {
  // Fast path: check disposable `.studio-index.sqlite` WAL cache before reading project.json (~1-2 ms for 240 shots).
  // If target is a project.json path, its parent folder holds the index.
  const guessRoot = /\.json$/i.test(String(target || '')) ? join(String(target), '..') : String(target || '');
  const activeTx = guessRoot ? getFilmBoardTx(guessRoot) : null;
  if (!activeTx && guessRoot) {
    const fastHit = await readBoardIndex(guessRoot);
    if (fastHit) return fastHit;
  }

  const info = await stat(target);
  const projectFile = info.isDirectory() ? join(target, 'project.json') : target;
  let raw = {};
  try { raw = JSON.parse(await readFile(projectFile, 'utf8')); } catch (error) { if (!info.isDirectory()) throw error; }
  const project = resolveProject(raw, projectFile);
  const root = project.root;
  const tx = activeTx || getFilmBoardTx(root);
  const voicesFile = join(root, raw.paths?.voices || '05-voice/voice-picks.json');
  const notesFile = join(root, NOTES_FILE);
  const detailsFile = join(root, DETAILS_FILE);
  const exportFile = join(root, EXPORT_FILE);
  const manifestPaths = [projectFile, project.paths.bible, voicesFile, notesFile, detailsFile, exportFile];

  if (!tx && root !== guessRoot) {
    const cachedBoard = await readBoardIndex(root, manifestPaths);
    if (cachedBoard) return cachedBoard;
  }

  const [bible, picks, rawNotes, rawDetails] = await Promise.all([
    readJson(project.paths.bible, {}),
    readJson(voicesFile, {}),
    tx ? loadTxNotes(tx, root) : readJson(notesFile, EMPTY_NOTES),
    tx ? loadTxDetails(tx, root) : readJson(detailsFile, {}),
  ]);
  const notes = tx ? structuredClone(rawNotes) : rebaseBoardNotes(root, rawNotes);
  const details = tx ? structuredClone(rawDetails) : rebaseFilmDetails(root, rawDetails);
  const exported = await readJson(exportFile, null);
  const normal = normalizeLook(bible);
  // #125: a tall film's style text says 9:16, so no picture prompt asks for 16:9.
  const look = { ...normal, style: normal.style && lookWithShape(normal.style, details.shape), file: project.paths.bible };
  // The bible's people and places go to the page too, so the Story step can use their names.
  const brief = (kind) => Object.fromEntries(Object.entries(isPlainObj(bible?.[kind]) ? bible[kind] : {}).map(([k, v]) => [k, { name: v?.name || k, description: v?.description || '' }]));
  const withLook = (board) => {
    if (details.filmName) board.name = details.filmName;
    board.shots = toArray(board.shots);
    board.scenes = toArray(board.scenes);
    for (const shot of board.shots) { const said = toStringList(details.shotVoices?.[shot.id]); if (said.length) shot.audio = said; }
    const removed = new Set(toStringList(details.removedScenes));
    // B6: a deleted (hidden) shot keeps its place in the numbering, so hiding one card never renumbers the others and an
    // agent's "7.4" still means the same card. It is taken off the board after the numbers are given.
    const gone = new Set(toStringList(details.removedShots));
    board.shots = board.shots.filter(shot => !removed.has(details.shotMoves?.[shot.id]?.scene || shot.scene));
    board.scenes = board.scenes.filter(scene => !removed.has(scene.scene));

    for (const shot of board.shots) { const move = details.shotMoves?.[shot.id]; if (isPlainObj(move)) { shot.scene = move.scene; shot.number = move.number; } }
    for (const shot of board.shots) { const patch = details.shotDetails?.[shot.id]; if (isPlainObj(patch)) { Object.assign(shot, patch); shot.lines = toArray(shot.lines); shot.takes = toArray(shot.takes); shot.between = toStringList(shot.between); shot.otherStills = toStringList(shot.otherStills); shot.audio = toStringList(shot.audio); shot.speakers = [...new Set(shot.lines.map(line => line?.speaker).filter(Boolean))]; } }
    for (const shot of board.shots) if (typeof details.shotTitles?.[shot.id] === 'string' && details.shotTitles[shot.id]) shot.title = details.shotTitles[shot.id];
    for (const shot of board.shots) {
      const frames = details.shotFrames?.[shot.id];
      if (isPlainObj(frames)) {
        if (Object.hasOwn(frames, 'start')) shot.start = frames.start || null;
        shot.between = Object.keys(frames).filter((key) => /^between\d+$/.test(key)).sort((a, b) => a.slice(7) - b.slice(7)).map((key) => frames[key]).filter(Boolean); if (Object.hasOwn(frames, 'end')) shot.end = frames.end || null;
        shot.steps.image = !!shot.start;
        if (shot.stage === 'story' && shot.start) shot.stage = 'still';
      }
    }
    for (const shot of board.shots) { const file = typeof details.shotVideos?.[shot.id] === 'string' ? details.shotVideos[shot.id] : ''; if (file) { shot.takes = toArray(shot.takes); if (!shot.takes.some(t => t?.file === file)) shot.takes.unshift({ file, name: basename(file), time: 0, mb: null, final: false, talk: false }); shot.picked = file; shot.steps.clip = true; if (shot.stage === 'story' || shot.stage === 'still') shot.stage = 'video'; } }
    const sceneCounts = new Map();
    board.shots.sort((a, b) => {
      const sceneOrder = a.scene.localeCompare(b.scene, undefined, { numeric: true });
      if (sceneOrder) return sceneOrder;
      const orderList = toStringList(details.shotOrder?.[a.scene]);
      const rank = shot => { const index = orderList.indexOf(shot.id); return index < 0 ? orderList.length : index; };
      return rank(a) - rank(b) || a.number.localeCompare(b.number, undefined, { numeric: true });
    });
    for (const shot of board.shots) {
      const number = (sceneCounts.get(shot.scene) || 0) + 1;
      sceneCounts.set(shot.scene, number);
      shot.number = `${shot.scene}.${number}`;
    }
    board.shots = board.shots.filter(shot => !gone.has(shot.id));
    board = summarise(board.name, board.root, { ...board, titles: Object.fromEntries(board.scenes.map(s => [s.scene, s.title])) }, notes);
    const sceneRank = new Map(toStringList(details.sceneOrder).map((id, index) => [id, index]));
    const rankScene = id => sceneRank.get(id) ?? sceneRank.size;
    board.scenes.sort((a, b) => rankScene(a.scene) - rankScene(b.scene));
    board.shots.sort((a, b) => rankScene(a.scene) - rankScene(b.scene));
    board.studioId = details.studioId || null;
    board.recipe = details.recipe || ''; board.approvals = isPlainObj(details.approvals) ? details.approvals : {}; board.voiceGate = !!details.voiceGate;
    // The picture check's answers, the re-make list and each shot's route. See src/frame-check.mjs and src/overnight.mjs.
    // Continuity from the real last frame (#111): the saved end of each kept clip, and each continuing shot's choice. A last
    // frame only counts while it belongs to the kept clip, so picking another take or making it again needs a new one.
    for (const shot of board.shots) { const last = details.lastFrames?.[shot.id]; shot.clipEnd = last && shot.picked && last.video === shot.picked ? last.file : null; const c = details.continuity?.[shot.id]; shot.continueOff = !!c?.off; shot.continued = c?.used || null; }
    for (const shot of board.shots) { const check = details.frameChecks?.[shot.id]; shot.checks = isPlainObj(check?.files) ? check.files : {}; shot.checkFails = check?.fails || 0; shot.remake = details.remakes?.[shot.id] || null; shot.fix = isPlainObj(details.retryFixes?.[shot.id]) ? details.retryFixes[shot.id] : {}; const route = details.shotRoutes?.[shot.id]; shot.route = typeof route?.route === 'string' ? route.route : ''; shot.layout = toStringList(route?.layout);
      // #257: the frames Studio drew itself (not given), and why the picture check took one of its end frames off.
      const frames = new Set([shot.start, ...toStringList(shot.between), shot.end].filter(Boolean)); shot.drawn = toStringList(details.drawnFrames?.[shot.id]).filter((f) => frames.has(f)); shot.frameWarning = details.frameWarnings?.[shot.id]?.why || '';
      const drift = details.frameDrifts?.[shot.id]; shot.frameDrift = drift && (!drift.file || !shot.picked || drift.file === shot.picked) ? drift : null; }
    for (const shot of board.shots) {
      const startDrawn = Boolean(shot.start && shot.drawn?.includes(shot.start));
      shot.stale = staleOf(shot, details.madeFrom?.[shot.id], { framesGiven: details.makers?.frames === 'given' && !startDrawn });
    }
    const removedLocations = new Set(toStringList(details.removedLocations));
    const locProfiles = isPlainObj(details.locations) ? details.locations : {};
    const mergedSets = toArray(board.sets).map((s) => ({ ...s, ...(isPlainObj(locProfiles[s.key]) ? locProfiles[s.key] : {}), key: s.key }));
    for (const [key, l] of Object.entries(locProfiles)) if (isPlainObj(l) && !mergedSets.some((x) => x.key === key)) mergedSets.push({ ...l, key });
    const sets = mergedSets.filter((s) => !removedLocations.has(s.key)).map((s) => {
      const name = String(s.name || s.key || '');
      const scenes = [...new Set(board.shots.filter((shot) => {
        const where = String(shot.location || '');
        return where && (locationSaid(where, name.trim()) || locationSaid(where, String(s.key || '').trim()));
      }).map((shot) => shot.scene))];
      return { ...s, key: s.key, name, image: s.image || null, model: s.model || '', description: s.description || '', lighting: s.lighting || '', notes: s.notes || '', angles: normalizeLocationAngles(s.angles, (img) => fromStoredPath(root, img)), scenes };
    });
    board.sets = sets;
    for (const scene of board.scenes) { const profile = details.sceneProfiles?.[scene.scene]; if (isPlainObj(profile)) Object.assign(scene, profile); if (isPlainObj(details.sceneContinuity?.[scene.scene])) scene.continuity = details.sceneContinuity[scene.scene]; scene.studioId = details.studioScenes?.[scene.scene] || null; scene.narrator = typeof details.sceneNarrators?.[scene.scene] === 'string' ? details.sceneNarrators[scene.scene] : ''; scene.pictures = toStringList(details.scenePictures?.[scene.scene]); scene.places = isPlainObj(details.scenePlaces?.[scene.scene]) ? details.scenePlaces[scene.scene] : {}; if (!scene.pictures.length) { const plates = biblePlates(board.shots, board.sets || [], scene.scene); if (plates.pictures.length) { scene.pictures = plates.pictures; scene.places = { ...plates.places, ...scene.places }; scene.picturesFromBible = true; } } }
    const profiles = isPlainObj(details.characters) ? details.characters : {};
    const cast = toArray(board.cast).map(c => { const p = isPlainObj(profiles[c.key]) ? profiles[c.key] : {}; return { ...c, ...p, key: c.key, scenes: p.scenes != null ? toStringList(p.scenes) : toStringList(c.scenes) }; });
    const voicePickList = isPlainObj(details.voicePicks) ? details.voicePicks : {};
    for (const [key, c] of Object.entries(profiles)) if (isPlainObj(c) && !cast.some(x => x.key === key)) cast.push({ ...c, key, scenes: toStringList(c.scenes) });
    for (const c of cast) { const pick = voicePickList[c.name]; if (pick?.file) c.voice = { ...(isPlainObj(c.voice) ? c.voice : {}), status: 'picked', reference: pick.file }; }
    // A film from flows-storyboard.json (Studio's own plan films) has no voice or talking-clip step in the file, and both
    // counted as done, so Progress said "Voice picked 4/4, Talking shot 4/4" before any voice or clip was made. They are
    // worked out here, after the voice picks and shot changes, as for a film made from cards.
    if (exported) {
      const pickedVoice = (name) => cast.some((c) => [c.name, c.key].some((n) => String(n || '').toLowerCase() === String(name).toLowerCase()) && c.voice?.status === 'picked');
      for (const shot of board.shots) {
        const own = toStringList(shot.ownSteps);
        const lines = toArray(shot.lines).filter(isPlainObj);
        if (!own.includes('voice')) shot.steps.voice = [...new Set(lines.map((l) => l.speaker).filter(Boolean))].every(pickedVoice);
        if (!own.includes('talk')) shot.steps.talk = !lines.some((l) => !/voice ?over|v\.?o\.?|off/i.test(String(l.screen || ''))) || toArray(shot.takes).some((t) => t?.talk);
      }
      const tally = (list) => Object.fromEntries(STEPS.map((st) => [st, list.filter((x) => x.steps[st]).length]));
      board.steps = tally(board.shots);
      for (const scene of board.scenes) scene.steps = tally(board.shots.filter((x) => x.scene === scene.scene));
    }
    const bibleLocations = Object.fromEntries(Object.entries(brief('locations')).filter(([k]) => !removedLocations.has(k)));
    for (const s of sets) bibleLocations[s.key] = { name: s.name, description: s.description || '' };
    return ({ ...board, cast, sets, objectsText: typeof details.objects === 'string' ? details.objects : '', objects: parseObjects(typeof details.objects === 'string' ? details.objects : ''), makers: isPlainObj(details.makers) ? details.makers : {}, shape: details.shape === 'tall' ? 'tall' : 'wide', editOnly: !!details.editOnly, description: details.description || raw.description || '', look, bible: { characters: brief('characters'), locations: bibleLocations } }); };
  if (exported) {
    const extra = toArray(details.scenes).filter(isPlainObj);
    const data = { ...exported, scenes: [...toArray(exported.scenes), ...extra], shots: [...toArray(exported.shots), ...extra.flatMap(s => toArray(s.shots)), ...toArray(details.shots)] };
    const result = fromExport(data, root, notes);
    result.cast = result.cast.map(c => { const profile = Object.values(isPlainObj(bible.characters) ? bible.characters : {}).find(x => (x?.name || '').toLowerCase() === String(c.name || '').toLowerCase()) || {}; return { ...c, description: c.description || profile.description || '', storyNote: profile.story_note || '', emotions: profile.emotions || '' }; });
    const built = withLook(summarise(project.name, root, { ...result, problems: [], source: EXPORT_FILE }, notes));
    if (!tx) await writeBoardIndex(root, { board: built, trackedPaths: manifestPaths });
    return built;
  }
  const visitedDirs = new Set([project.paths.shots, project.paths.stills, project.paths.video, project.paths.edit, join(root, '05-voice')]);
  const [rawCards, rawStills, rawClips, rawEdits, rawAudio] = await Promise.all([
    walk(project.paths.shots, 4, { dirs: visitedDirs }),
    walk(project.paths.stills, 4, { dirs: visitedDirs }),
    walk(project.paths.video, 4, { dirs: visitedDirs }),
    walk(project.paths.edit, 4, { dirs: visitedDirs }),
    walk(join(root, '05-voice'), 4, { dirs: visitedDirs }),
  ]);
  const cards = rawCards.filter((f) => ['.txt', '.md'].includes(extname(f.file).toLowerCase()));
  const stills = rawStills.filter(kind(PICTURES));
  const clips = rawClips.filter(kind(CLIPS));
  const edits = rawEdits.filter(kind(CLIPS));
  const audio = rawAudio.filter(kind(SOUNDS));
  const voiceOf = (speaker) => {
    const key = Object.keys(picks).find((k) => !k.startsWith('_') && k.toLowerCase() === speaker.toLowerCase());
    return key ? picks[key] : null;
  };
  const cachedCards = readCachedShotCards(root, cards);
  const parsedCards = await mapConcurrent(cards, 24, async (entry) => {
    const hit = cachedCards.get(entry.file);
    if (hit) return { entry, ...hit };
    let text;
    try { text = await readFile(entry.file, 'utf8'); } catch (error) { return { entry, error: `${basename(entry.file)}: ${error.message}` }; }
    if (/^#.*(do not render|\(cut)/im.test(text)) return { entry, skip: true };
    try {
      const card = parseShotCard(text);
      const parsed = { card, meta: shotId(card.shot), lines: parseDialogue(card.dialogue) };
      return { entry, parsed };
    } catch (error) {
      return { entry, error: `${basename(entry.file)}: ${error.message}` };
    }
  });
  const shots = []; const problems = []; const cardsToCache = [];
  for (const item of parsedCards) {
    if (item.error) { problems.push(item.error); continue; }
    if (item.skip) { cardsToCache.push({ file: item.entry.file, time: item.entry.time, size: item.entry.size, parsed: { skip: true } }); continue; }
    cardsToCache.push({ file: item.entry.file, time: item.entry.time, size: item.entry.size, parsed: { parsed: item.parsed } });
    const { card, meta: { id, number, scene, title }, lines } = item.parsed;
    const file = item.entry.file;
    const ids = [id, number.toLowerCase()];
    const own = (list) => list.filter((f) => belongs(f, ids));
    const pictures = own(stills).sort(newestFirst);
    const ends = pictures.filter((f) => /[-_]end\b/i.test(basename(f.file)));
    const starts = pictures.filter((f) => !ends.includes(f));
    const finals = own(edits).sort(newestFirst);
    const takes = [...finals.map((f) => ({ ...f, final: true })), ...own(clips).sort(newestFirst)]
      .map((f) => ({ file: f.file, name: basename(f.file), time: f.time, mb: Math.round(f.size / 1e5) / 10, final: !!f.final, talk: /talk|lip|s2v/i.test(basename(f.file)) }));
    const speakers = [...new Set(lines.map((l) => l.speaker))];
    const mine = notes.shots?.[id] || {};
    const picked = takes.find((t) => t.file === mine.pick) || takes[0] || null;
    const steps = {
      image: starts.length > 0,
      voice: speakers.every((s) => voiceOf(s)?.status === 'picked'),
      clip: takes.length > 0,
      talk: !lines.some((l) => !/voice ?over|v\.?o\.?|off/i.test(l.screen)) || takes.some((t) => t.talk),
      approved: mine.mark === 'OK',
    };
    const stage = finals.length ? 'done' : takes.length ? 'video' : starts.length ? 'still' : 'story';
    shots.push({ id, number, scene, title, card: file, stage, steps, mark: mine.mark || '', note: mine.note || '',
      ...(Array.isArray(mine.framePins) && mine.framePins.length ? { framePins: mine.framePins } : {}),
      start: starts[0]?.file || null, between: [], end: ends[0]?.file || null, otherStills: starts.slice(1, 9).map((f) => f.file), stillPrompt: '', videoPrompt: '',
      takes, picked: picked?.file || null, audio: own(audio).map((f) => f.file),
      lines, speakers, characters: card.characters || '', action: card.action || '', emotion: card.emotion || '', camera: card.camera || '',
      cameraMove: card.cameraMove || '', sound: card.sound || '', location: card.location || '', lighting: card.lighting || '',
      continuesFrom: card.continuesFrom || '', duration: Number.parseFloat(card.duration) || null,
      // A4 for card films (Sky night run): the card's start and end positions and props reach the first and last frames.
      firstFrame: card.start || '', lastFrame: card.end || '', propsStart: card.propsStart || '', propsEnd: card.propsEnd || '' });
  }
  shots.sort(order);
  const cast = Object.entries(bible.characters || {}).map(([key, c]) => {
    const name = c.name || key; const voice = voiceOf(name) || voiceOf(key);
    return { key, name, model: typeof c.model === 'string' ? c.model : '', animation: c.animation || '', image: c.image ? join(root, c.image) : null, description: c.description || '',
      voice: voice ? { status: voice.status || 'choosing', pick: voice.pick || '', pending: voice.pending || '', reference: voice.reference ? join(root, voice.reference) : null } : null,
      scenes: [...new Set(shots.filter((s) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(`${s.characters} ${s.speakers.join(' ')}`)).map((s) => s.scene))] };
  });
  const sets = Object.entries(bible.locations || {}).map(([key, l]) => ({ key, name: l.name || key, model: typeof l.model === 'string' && l.model ? fromStoredPath(root, l.model) || '' : '', image: l.image ? fromStoredPath(root, l.image) || null : null, description: l.description || '', lighting: l.lighting || '', notes: l.notes || '', angles: normalizeLocationAngles(l.angles, (img) => fromStoredPath(root, img)) }));
  const extra = toArray(details.scenes).filter(isPlainObj);
  const additions = fromExport({ scenes: extra, shots: [...extra.flatMap(s => toArray(s.shots)), ...toArray(details.shots)] }, root, notes);
  const built = withLook(summarise(project.name, root, { shots: [...shots, ...additions.shots], cast, sets, problems, titles: additions.titles, source: 'folders' }, notes));
  const trackedPaths = [
    ...manifestPaths.map((p) => ({ path: p, kind: 'file' })),
    ...[...visitedDirs].map((p) => ({ path: p, kind: 'dir' })),
    ...cards.map((c) => ({ path: c.file, kind: 'card' })),
  ];
  if (!tx) await writeBoardIndex(root, { board: built, trackedPaths, shotCards: cardsToCache });
  return built;
}

function summarise(name, root, { shots, cast, sets, problems, titles, source }, notes) {
  shots.sort(order);
  const count = (list, fn) => list.filter(fn).length;
  const scenes = [...new Set([...Object.keys(titles), ...shots.map((s) => s.scene)])].map((scene) => {
    const list = shots.filter((s) => s.scene === scene);
    return { scene, title: titles[scene] || '', total: list.length, seconds: list.reduce((t, s) => t + (s.duration || 0), 0), note: notes.scenes?.[scene]?.note || '', sceneLook: notes.scenes?.[scene]?.look || '',
      ...Object.fromEntries(STAGES.map((st) => [st, count(list, (x) => x.stage === st)])),
      steps: Object.fromEntries(STEPS.map((st) => [st, count(list, (x) => x.steps[st])])) };
  });
  return { name, root, source, shots, scenes, cast, sets, problems,
    counts: Object.fromEntries(STAGES.map((st) => [st, count(shots, (x) => x.stage === st)])),
    steps: Object.fromEntries(STEPS.map((st) => [st, count(shots, (x) => x.steps[st])])) };
}

// CUT (16 Nov 2026): a shot taken out of the story. It keeps its card and files, but nothing draws, renders, checks or
// joins it (see src/edit-only.mjs), so cut shots no longer need "CUT - " typed into their titles.
export const MARKS = ['OK', 'REDO', 'TODO', 'CUT'];
// Every write of flows-board.json goes through one queue per film, so two saves never interleave.
const boardWrites = new Map();
const txKey = (root) => {
  const abs = resolve(String(root || ''));
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
};
const filmTxStore = new AsyncLocalStorage();
const getFilmBoardTx = (root) => {
  const tx = filmTxStore.getStore();
  if (!tx || !root) return null;
  return tx.rootKey === txKey(root) ? tx : null;
};
async function loadTxNotes(tx, root) {
  if (!tx.loadedNotes) {
    const res = await readJsonSafe(join(root, NOTES_FILE), { fallback: () => structuredClone(EMPTY_NOTES), backup: true });
    if (res.error) throw new Error('Board notes could not be read, so they were not overwritten.');
    const now = rebaseBoardNotes(root, res.data || EMPTY_NOTES);
    tx.initialNotes = structuredClone(now);
    tx.notes = structuredClone(now);
    tx.loadedNotes = true;
  }
  return tx.notes;
}
async function loadTxDetails(tx, root) {
  if (!tx.loadedDetails) {
    const data = await readDetailsFileFromDisk(root);
    tx.initialDetails = structuredClone(data);
    tx.details = structuredClone(data);
    tx.loadedDetails = true;
  }
  return tx.details;
}
const queueBoard = (root, job) => {
  const key = txKey(root);
  const write = (boardWrites.get(key) || Promise.resolve()).catch(() => {}).then(job);
  boardWrites.set(key, write);
  return write.finally(() => { if (boardWrites.get(key) === write) boardWrites.delete(key); });
};

/** Saves the user's marks, notes and clip picks next to the film, keeping the previous copy as flows-board.prev.json. */
export async function saveBoardNotes(root, notes) {
  const tx = getFilmBoardTx(root);
  if (tx) {
    await loadTxNotes(tx, root);
    const clean = normalizeBoardNotes(notes);
    tx.notes = clean;
    tx.notesDirty = true;
    return structuredClone(clean);
  }
  return queueBoard(root, () => writeBoardNotes(root, notes));
}

/**
 * Changes only the shots and scenes named in patch ({ shots: { id: { mark?, note?, pick? } }, scenes: { n: { note?, look? } } })
 * on the file as it is on disk now. A field given as '' or null is cleared; fields not given stay. Studio's board saves
 * this way, so a note written by the plugin, or by hand on disk while Studio is open, is no longer overwritten by the
 * board's older copy (16 Nov 2026).
 */
export async function mergeBoardNotes(root, patch = {}) {
  const applyMerge = (now) => {
    const next = { shots: { ...(now.shots || {}) }, scenes: { ...(now.scenes || {}) } };
    for (const [group, fields] of [['shots', ['mark', 'note', 'pick', 'framePins']], ['scenes', ['note', 'look']]]) {
      for (const [id, change] of Object.entries(patch?.[group] || {})) {
        if (!change || typeof change !== 'object') continue;
        const entry = { ...(next[group][id] || {}) };
        for (const key of fields) if (Object.hasOwn(change, key)) { if (change[key] === '' || change[key] == null || (Array.isArray(change[key]) && !change[key].length)) delete entry[key]; else entry[key] = change[key]; }
        next[group][id] = entry;
      }
    }
    return next;
  };
  const tx = getFilmBoardTx(root);
  if (tx) {
    const now = await loadTxNotes(tx, root);
    const clean = normalizeBoardNotes(applyMerge(now));
    tx.notes = clean;
    tx.notesDirty = true;
    return structuredClone(clean);
  }
  return queueBoard(root, async () => {
    const res = await readJsonSafe(join(root, NOTES_FILE), { fallback: () => structuredClone(EMPTY_NOTES), backup: true });
    if (res.error) throw new Error('Board notes could not be read, so they were not overwritten.');
    const now = rebaseBoardNotes(root, res.data || EMPTY_NOTES);
    return writeBoardNotes(root, applyMerge(now));
  });
}

function sanitizeBoardFramePins(pins) {
  if (!Array.isArray(pins)) return [];
  const round4 = (n) => Math.round(n * 1e4) / 10000;
  const round3 = (n) => Math.round(n * 1000) / 1000;
  const out = [];
  for (const p of pins) {
    if (!p || typeof p !== 'object') continue;
    const time = Number(p.time);
    const note = String(p.note ?? '').trim().slice(0, 500);
    const rawBox = p.bbox;
    if (!Number.isFinite(time) || time < 0 || !note || !rawBox || typeof rawBox !== 'object') continue;
    const fw = Number(rawBox.fw) > 0 ? Number(rawBox.fw) : 1;
    const fh = Number(rawBox.fh) > 0 ? Number(rawBox.fh) : 1;
    const x = Math.max(0, Math.min(0.995, (Number(rawBox.x) || 0) / fw));
    const y = Math.max(0, Math.min(0.995, (Number(rawBox.y) || 0) / fh));
    const w = Math.max(0.005, Math.min(1 - x, (Number(rawBox.w) || 0.05) / fw));
    const h = Math.max(0.005, Math.min(1 - y, (Number(rawBox.h) || 0.05) / fh));
    out.push({
      id: String(p.id || `pin${out.length + 1}`).slice(0, 40),
      time: round3(time),
      bbox: { x: round4(x), y: round4(y), w: round4(w), h: round4(h) },
      note,
      ...(p.resolved ? { resolved: true } : {}),
    });
    if (out.length >= 100) break;
  }
  return out.sort((a, b) => a.time - b.time);
}

function normalizeBoardNotes(notes) {
  const clean = { shots: {}, scenes: {} };
  for (const [id, n] of Object.entries(notes?.shots || {})) {
    const framePins = sanitizeBoardFramePins(n?.framePins);
    const entry = { ...(MARKS.includes(n.mark) ? { mark: n.mark } : {}), ...(n.note ? { note: String(n.note).slice(0, 4000) } : {}), ...(n.pick ? { pick: String(n.pick) } : {}), ...(framePins.length ? { framePins } : {}) };
    if (Object.keys(entry).length) clean.shots[id] = entry;
  }
  for (const [n, s] of Object.entries(notes?.scenes || {})) { const entry = { ...(s.note ? { note: String(s.note).slice(0, 4000) } : {}), ...(s.look ? { look: String(s.look).slice(0, 4000) } : {}) }; if (Object.keys(entry).length) clean.scenes[n] = entry; }
  return clean;
}

async function writeBoardNotes(root, notes) {
  const clean = normalizeBoardNotes(notes);
  const file = join(root, NOTES_FILE);
  const stored = relativizeBoardNotes(root, clean);
  // Snapshot the previous version into .history/ (non-blocking), then write atomically with .prev backup.
  try { await saveRestorePoint(file, { maxSnapshots: 10 }); } catch { /* snapshot failure never blocks saving */ }
  await atomicWrite(file, JSON.stringify({ ...stored, updated: new Date().toISOString() }, null, 2), { backup: true });
  await dropBoardIndex(root);
  return clean;
}

/** Saves the art bible into the film bible's look and avoid_always, keeping everything else and a bible.prev.json copy. */
export async function saveLook(bibleFile, look, { shape } = {}) {
  const res = await readJsonSafe(bibleFile, { fallback: () => ({}), backup: true });
  if (res.error) throw new Error(`The film bible could not be read, so it was not changed: ${res.error.message}`);
  const bible = res.data || {};
  // #125: a tall film's look is shown with 9:16 where the bible says 16:9. Saving it keeps the bible's own words, so the
  // film still says 16:9 when it is switched back to wide.
  const stored = normalizeLook(bible).style || '';
  const style = shape === 'tall' && /\b16\s*:\s*9\b/.test(stored) && look?.style ? String(look.style).replace(/\b9:16\b/g, '16:9') : look?.style;
  const next = { ...bible, ...lookForBible(look && style !== undefined ? { ...look, style } : look) };
  await atomicWrite(bibleFile, JSON.stringify(next, null, 2), { backup: true });
  await dropBoardIndex(join(bibleFile, '..')).catch(() => {});
  await dropBoardIndex(join(bibleFile, '..', '..')).catch(() => {});
  return { ...normalizeLook(next), file: bibleFile };
}

/** Writes new shot cards into <shots>/scene-NN/. Existing cards are never overwritten; they are listed as skipped. */
export async function saveShotCards(target, scene, cards, { draft = false } = {}) {
  const info = await stat(target);
  const projectFile = info.isDirectory() ? join(target, 'project.json') : target;
  let raw = {};
  try { raw = JSON.parse(await readFile(projectFile, 'utf8')); } catch { /* A folder without project.json uses the default layout. */ }
  const project = resolveProject(raw, projectFile);
  const tag = `scene-${String(scene).replace(/[^\w]/g, '').padStart(2, '0')}`;
  // A scene that already has cards gets the new ones in a _draft folder, which the board skips, so nothing is doubled.
  const folder = join(project.paths.shots, tag, ...(draft ? [`_draft-${new Date().toISOString().slice(0, 10)}`] : []));
  await mkdir(folder, { recursive: true });
  const written = []; const skipped = [];
  for (const card of cards) {
    const name = basename(String(card.name || '')).replace(/[^\w.-]/g, '-');
    if (!/\.(md|txt)$/i.test(name) || !String(card.text || '').trim()) continue;
    try { await writeFile(join(folder, name), String(card.text), { flag: 'wx' }); written.push(name); }
    catch (error) { if (error.code === 'EEXIST') skipped.push(name); else throw error; }
  }
  if (written.length) await dropBoardIndex(project.root);
  return { folder, written, skipped };
}

/** Add project details without changing the curated storyboard or existing media. */
const detailWrites = new Map();
/** Keeps what a shot's made files were made from, for each kind that has no record yet. */
function pinMadeFrom(details, shot) {
  if (!shot) return;
  const missing = madeKinds(shot).filter((kind) => !details.madeFrom?.[shot.id]?.[kind]);
  if (!missing.length) return;
  details.madeFrom ||= {};
  details.madeFrom[shot.id] = { ...details.madeFrom[shot.id], ...Object.fromEntries(missing.map((kind) => [kind, storyPrint(shot, kind)])) };
}

const queueDetail = (root, job) => {
  const key = txKey(root);
  const write = (detailWrites.get(key) || Promise.resolve()).catch(() => {}).then(job);
  detailWrites.set(key, write);
  return write.finally(() => { if (detailWrites.get(key) === write) detailWrites.delete(key); });
};

export async function updateFilmDetails(root, change, { track, portable = false } = {}) {
  // track(before, after): the details file around this one change, inside the queue, for the storyboard's undo (#132).
  if (getFilmBoardTx(root)) return writeFilmDetails(root, change, track, portable);
  return queueDetail(root, () => writeFilmDetails(root, change, track, portable));
}

async function readDetailsFileFromDisk(root) {
  const res = await readJsonSafe(join(root, DETAILS_FILE), { fallback: () => ({}), backup: true });
  if (res.error) throw new Error('Film details could not be read; nothing was changed.');
  return rebaseFilmDetails(root, res.data || {});
}

async function readDetailsFile(root) {
  const tx = getFilmBoardTx(root);
  if (tx) return structuredClone(await loadTxDetails(tx, root));
  return readDetailsFileFromDisk(root);
}

/**
 * #132: puts an undo or redo step into the details file as it is now (through the same queue as every other write),
 * using applyChanges from src/board-undo.mjs. Returns the board, or null when edit returns null (nothing written).
 */
export async function patchFilmDetails(root, edit, { portable = false } = {}) {
  const tx = getFilmBoardTx(root);
  if (tx) {
    const next = edit(structuredClone(await loadTxDetails(tx, root)));
    if (next === null) return null;
    tx.details = next;
    tx.detailsDirty = true;
    return readFilmBoard(root);
  }
  const job = async () => {
    const file = join(root, DETAILS_FILE);
    const next = edit(await readDetailsFileFromDisk(root));
    if (next === null) return null; // nothing to change
    const toDisk = portable ? relativizeFilmDetails(root, next) : next;
    try { await saveRestorePoint(file, { maxSnapshots: 10 }); } catch { /* snapshot failure never blocks saving */ }
    await atomicWrite(file, JSON.stringify(toDisk, null, 2), { backup: true });
    await dropBoardIndex(root);
    return readFilmBoard(root);
  };
  return queueDetail(root, job);
}

/**
 * Runs `task(tx)` in a staged in-memory transaction for `root`: reads see uncommitted staged mutations,
 * disk writes/restore points/SQLite drops are coalesced to a single flush on commit (when !dryRun),
 * and aborting leaves disk completely untouched.
 */
export async function withFilmBoardTransaction(root, { dryRun = false, portable = true } = {}, task) {
  const absRoot = resolve(String(root || ''));
  const tx = {
    rootKey: txKey(absRoot),
    root: absRoot,
    dryRun: !!dryRun,
    portable: !!portable,
    loadedDetails: false,
    detailsDirty: false,
    initialDetails: null,
    details: null,
    loadedNotes: false,
    notesDirty: false,
    initialNotes: null,
    notes: null,
  };
  return queueDetail(absRoot, () => queueBoard(absRoot, () => filmTxStore.run(tx, async () => {
    await task(tx);
    if (!tx.dryRun) {
      if (tx.detailsDirty) {
        const detailsFile = join(absRoot, DETAILS_FILE);
        const toDisk = tx.portable ? relativizeFilmDetails(absRoot, tx.details) : tx.details;
        try { await saveRestorePoint(detailsFile, { maxSnapshots: 10 }); } catch { /* snapshot failure never blocks saving */ }
        await atomicWrite(detailsFile, JSON.stringify(toDisk, null, 2), { backup: true });
      }
      if (tx.notesDirty) {
        await writeBoardNotes(absRoot, tx.notes);
      }
      if (tx.detailsDirty || tx.notesDirty) {
        await dropBoardIndex(absRoot);
      }
    }
    return tx;
  })));
}

/** Validates a location's optional image or 3D model path against UNC shares, extensions, and optional file existence. */
async function checkLocationMedia(file, validExt, badMessage, mustExist = false) {
  if (!file) return;
  if (isUncPath(file)) throw new Error('Network folders are not supported. Choose a file on this computer.');
  if (!validExt(extname(file).toLowerCase()) || (mustExist && !(await stat(file).catch(() => null))?.isFile())) {
    throw new Error(badMessage);
  }
}

async function writeFilmDetails(root, change, track, portable = false) {
  const file = join(root, DETAILS_FILE);
  const details = await readDetailsFile(root);
  if (!details || typeof details !== 'object' || Array.isArray(details) || (details.scenes && !Array.isArray(details.scenes))) throw new Error('Film details are invalid; nothing was changed.');
  const before = track ? structuredClone(details) : null; // #132: what this one change is measured against
  if (change.linkStudioScene) {
    const board = await readFilmBoard(root);
    const scene = board.scenes.find(s => s.scene === change.linkStudioScene);
    if (!scene) throw new Error('That scene is no longer in this film.');
    if (board.studioId && scene.studioId) return board;
    details.studioId ||= randomUUID();
    details.studioScenes ||= {};
    details.studioScenes[scene.scene] ||= randomUUID();
  }
  if (change.moveScene) {
    const board = await readFilmBoard(root);
    const { scene, beforeScene } = change.moveScene;
    if (!board.scenes.some(s => s.scene === scene)) throw new Error('Scene not found.');
    if (beforeScene === scene) return board;
    if (beforeScene != null && !board.scenes.some(s => s.scene === beforeScene)) throw new Error('Destination scene not found.');
    const order = board.scenes.filter(s => s.scene !== scene).map(s => s.scene);
    order.splice(beforeScene == null ? order.length : order.indexOf(beforeScene), 0, scene);
    details.sceneOrder = order;
  }
  if (Object.hasOwn(change, 'recipe')) details.recipe = String(change.recipe || '').slice(0, 40);
  if (change.approval) {
    const stop = String(change.approval.stop);
    if (!['shotList', 'stills'].includes(stop)) throw new Error('There is no such approval stop.');
    const approvals = { ...details.approvals };
    if (change.approval.on) approvals[stop] = new Date().toISOString(); else delete approvals[stop];
    details.approvals = approvals;
  }
  // #125: the film's shape. Anything but 'tall' is wide, so a film with nothing saved stays as it was.
  if (Object.hasOwn(change, 'shape')) details.shape = change.shape === 'tall' ? 'tall' : 'wide';
  if (Object.hasOwn(change, 'editOnly')) { if (change.editOnly) details.editOnly = true; else delete details.editOnly; } // #243: made with no plan
  if (change.makers) details.makers = { ...details.makers, ...Object.fromEntries(['image', 'video', 'autoPaid', 'pictures', 'h3', 'h3Licence', 'frames', 'slow', 'narrator'].filter((key) => Object.hasOwn(change.makers, key)).map((key) => [key, key === 'slow' ? String(cleanSlow(change.makers[key]) || 1) : String(change.makers[key]).slice(0, 80)])) };
  if (change.characterVoice) { details.characterVoices = { ...details.characterVoices, [String(change.characterVoice.name)]: String(change.characterVoice.file) }; details.characterVoiceDesigns = { ...details.characterVoiceDesigns, [String(change.characterVoice.name)]: String(change.characterVoice.design || '') }; }
  if (change.shotVoice) {
    details.shotVoices = { ...details.shotVoices, [String(change.shotVoice.id)]: (change.shotVoice.files || []).map(String) };
    const shot = (await readFilmBoard(root)).shots.find(s => s.id === String(change.shotVoice.id));
    if (shot && (change.shotVoice.files || []).length) { details.madeFrom ||= {}; details.madeFrom[shot.id] = { ...details.madeFrom[shot.id], voice: storyPrint(shot, 'voice') }; }
  }
  if (change.storyKeep) {
    // "Keep as it is": the shot's made files count as matching the story now (story_changes keep, the board's Keep).
    const board = await readFilmBoard(root);
    for (const id of [].concat(change.storyKeep.ids || []).map(String)) {
      const shot = board.shots.find(s => s.id === id); if (!shot) throw new Error(`Shot ${id} not found.`);
      details.madeFrom ||= {}; details.madeFrom[id] = { ...details.madeFrom[id], ...Object.fromEntries(madeKinds(shot).map((kind) => [kind, storyPrint(shot, kind)])) };
    }
  }
  if (change.storyPin) {
    // Remember what every made shot was made from, where Studio has no record yet (the first story_changes call).
    const board = await readFilmBoard(root);
    for (const shot of board.shots) pinMadeFrom(details, shot);
  }
  if (Object.hasOwn(change, 'voiceGate')) details.voiceGate = !!change.voiceGate;
  if (change.voicePick) {
    // A picked reference clip for a character (set_character_voice): counts as a picked voice.
    const name = String(change.voicePick.name || ''); const file = String(change.voicePick.file || '');
    details.voicePicks = { ...details.voicePicks };
    if (file) details.voicePicks[name] = { file, at: new Date().toISOString() };
    else { delete details.voicePicks[name]; if (details.characterVoices) delete details.characterVoices[name]; if (details.characterVoiceDesigns) delete details.characterVoiceDesigns[name]; }
  }
  if (String(change.filmName ?? '').trim()) details.filmName = String(change.filmName).trim().slice(0, 120);
  if (Object.hasOwn(change, 'objects')) details.objects = String(change.objects || '').slice(0, 4000);
  if (Object.hasOwn(change, 'description')) details.description = String(change.description || '').trim().slice(0, 1200);
  if (change.scene) {
    const board = await readFilmBoard(root);
    const id = String(change.scene.id || '').trim().toUpperCase();
    const title = String(change.scene.title || '').trim().slice(0, 120);
    const action = String(change.scene.action || '').trim().slice(0, 4000);
    if (!/^[1-9]\d{0,3}[A-Z]?$/.test(id)) throw new Error('Use a scene number such as 23 or 17B.');
    if (!title) throw new Error('Give your scene a title.');
    if (toStringList(details.removedScenes).includes(id) || board.scenes.some(s => s.scene.toUpperCase() === id)) throw new Error('That scene number is already in this film.');
    details.scenes = toArray(details.scenes);
    details.scenes.push({ scene: id, title, shots: [{ id: `${id}.1`, number: `${id}.1`, scene: id, title: 'First shot', action, takes: [], lines: [] }] });
  }
  if (change.shot) {
    const board = await readFilmBoard(root); const scene = String(change.shot.scene || '').trim().toUpperCase();
    const suffix = String(change.shot.suffix || (Math.max(0, ...board.shots.filter(s => s.scene === scene).map(s => parseInt(s.number.split('.').pop(), 10) || 0)) + 1)).trim().toLowerCase(); const title = String(change.shot.title || '').trim().slice(0, 120);
    if (!board.scenes.some(s => s.scene.toUpperCase() === scene)) throw new Error('Choose an existing scene.');
    if (!/^[1-9]\d{0,3}[a-z]?$/.test(suffix)) throw new Error('Use a shot number such as 1, 2 or 2a.');
    const number = `${scene}.${suffix}`;
    if (board.shots.some(s => s.number.toLowerCase() === number.toLowerCase())) throw new Error('That shot number is already in this scene.');
    if (!title) throw new Error('Give your shot a title.');
    const start = String(change.shot.start || ''); const video = String(change.shot.video || '');
    details.shots = toArray(details.shots); details.shots.push({ id: randomUUID(), number, scene, title, action: String(change.shot.action || '').trim().slice(0, 4000), start, picked: video, takes: video ? [{ file: video }] : [], lines: [] });
  }
  if (change.reviewedShots) {
    const incoming = change.reviewedShots;
    if (!Array.isArray(incoming) || !incoming.length || incoming.length > 200) throw new Error('Choose between 1 and 200 reviewed shots.');
    const board = await readFilmBoard(root);
    const known = new Set(board.shots.map(s => s.number.toLowerCase()));
    const additions = incoming.map(shot => {
      const number = String(shot.number || '').trim().toUpperCase();
      if (!/^[1-9]\d{0,3}[A-Z]?\.[1-9]\d{0,3}[A-Z]?$/.test(number)) throw new Error(`Invalid shot number: ${number}`);
      if (known.has(number.toLowerCase())) throw new Error(`Shot ${number} already exists. Your existing storyboard was not changed.`);
      known.add(number.toLowerCase());
      return { id: number, number, scene: number.split('.')[0], title: String(shot.title || '').slice(0, 120), action: String(shot.action || '').slice(0, 4000), characters: String(shot.characters || ''), location: String(shot.location || ''), lighting: String(shot.lighting || ''), camera: String(shot.camera || ''), cameraMove: String(shot.cameraMove || ''), emotion: String(shot.emotion || ''), sound: String(shot.sound || ''), duration: Number(shot.duration) || null, takes: [], lines: parseDialogue(shot.dialogue || '') };
    });
    details.shots = toArray(details.shots); details.shots.push(...additions);
  }
  if (change.removeScene) {
    const scene = String(change.removeScene);
    const board = await readFilmBoard(root);
    if (!board.scenes.some(s => s.scene === scene)) throw new Error('Scene not found.');
    details.removedScenes = [...new Set([...toStringList(details.removedScenes), scene])];
  }
  if (change.sceneDetails) {
    const board = await readFilmBoard(root); const value = change.sceneDetails;
    if (!board.scenes.some(s => s.scene === value.scene)) throw new Error('Scene not found.');
    const title = String(value.title || '').trim(); if (!title) throw new Error('Enter a scene title.');
    await mergeBoardNotes(root, { scenes: { [value.scene]: { look: String(value.look || '').slice(0,4000), note: String(value.note || '').slice(0,4000) } } });
    const prevSetting = details.sceneProfiles?.[value.scene]?.setting || {};
    const incomingSetting = value.setting && typeof value.setting === 'object' ? value.setting : {};
    details.sceneProfiles ||= {};
    details.sceneProfiles[value.scene] = {
      title: title.slice(0,120),
      description: String(value.description || '').slice(0,4000),
      note: String(value.note || '').slice(0,4000),
      setting: {
        ...(prevSetting.toneLock !== undefined ? { toneLock: !!prevSetting.toneLock } : {}),
        ...Object.fromEntries(['time','weather','light','wind','colours','sound','outfits'].map((key) => {
          const raw = Object.hasOwn(incomingSetting, key) ? incomingSetting[key] : (key === 'sound' ? prevSetting.sound : '');
          return [key, String(raw || '').slice(0, key === 'outfits' ? 2000 : 300)];
        })),
      },
    };
  }
  if (change.sceneContinuity) {
    const value = change.sceneContinuity;
    const board = await readFilmBoard(root);
    const sceneKey = String(value.sceneId ?? value.scene ?? '').trim();
    const targetScene = board.scenes.find((s) => s.scene === sceneKey);
    if (!targetScene) throw new Error('Scene not found.');
    details.sceneContinuity ||= {};
    const prevCont = details.sceneContinuity[sceneKey] || {};
    const nextCast = { ...(prevCont.cast || {}) };
    if (value.characterName && value.patch && typeof value.patch === 'object') {
      const charName = String(value.characterName).replace(/\s+/g, ' ').trim().slice(0, 80);
      if (charName) {
        nextCast[charName] = {
          ...(nextCast[charName] || {}),
          outfit: String(value.patch.outfit ?? '').slice(0, 500),
          physicalState: String(value.patch.physicalState ?? '').slice(0, 500),
          carriedProps: String(value.patch.carriedProps ?? '').slice(0, 500),
          ...(value.patch.variantSheet ? { variantSheet: String(value.patch.variantSheet).slice(0, 300) } : {}),
        };
      }
    }
    const nextProps = { ...(prevCont.props || {}) };
    if (value.propOverrides && typeof value.propOverrides === 'object') {
      for (const [k, v] of Object.entries(value.propOverrides)) {
        const propName = String(k).trim().slice(0, 80);
        if (propName) nextProps[propName] = String(v ?? '').slice(0, 400);
      }
    }
    details.sceneContinuity[sceneKey] = { cast: nextCast, props: nextProps };
    if (value.scenePatch && typeof value.scenePatch === 'object') {
      details.sceneProfiles ||= {};
      const prevProfile = details.sceneProfiles[sceneKey] || {
        title: targetScene.title || `Scene ${sceneKey}`,
        description: targetScene.description || '',
        note: targetScene.note || '',
        setting: targetScene.setting || {},
      };
      details.sceneProfiles[sceneKey] = {
        ...prevProfile,
        setting: {
          ...(prevProfile.setting || {}),
          ...(Object.hasOwn(value.scenePatch, 'lighting') ? { light: String(value.scenePatch.lighting || '').slice(0, 300) } : {}),
          ...(Object.hasOwn(value.scenePatch, 'toneLock') ? { toneLock: !!value.scenePatch.toneLock } : {}),
        },
      };
    }
  }
  if (change.sceneNarrator) {
    // Voices that fit the story: a scene can be read by another narrator than the film's (a flashback, a letter). '' is the film's.
    const value = change.sceneNarrator; const board = await readFilmBoard(root);
    if (!board.scenes.some(s => s.scene === String(value.scene))) throw new Error('Scene not found.');
    details.sceneNarrators ||= {};
    const name = String(value.narrator || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (name) details.sceneNarrators[String(value.scene)] = name; else delete details.sceneNarrators[String(value.scene)];
  }
  if (change.scenePicture) {
    const value = change.scenePicture; const board = await readFilmBoard(root);
    if (!board.scenes.some(s => s.scene === String(value.scene))) throw new Error('Scene not found.');
    const at = Number(value.number) - 1;
    if (!Number.isInteger(at) || at < 0) throw new Error('Choose a picture.');
    const file = String(value.file || '');
    if (file && (!PICTURES.has(extname(file).toLowerCase()) || !(await stat(file)).isFile())) throw new Error('Choose a valid picture file.');
    details.scenePictures ||= {};
    // A scene showing the bible's place pictures (B16) keeps them when one is changed: they become its own first.
    const shown = board.scenes.find(s => s.scene === String(value.scene));
    const existingPics = toStringList(details.scenePictures[value.scene]);
    const list = [...(existingPics.length ? existingPics : shown?.picturesFromBible ? toStringList(shown.pictures) : [])];
    if (shown?.picturesFromBible && !existingPics.length) { details.scenePlaces ||= {}; details.scenePlaces[value.scene] = { ...shown.places, ...details.scenePlaces[value.scene] }; }
    if (file) list[Math.min(at, list.length)] = file; else list.splice(at, 1);
    details.scenePictures[value.scene] = list;
    if (value.place && file) { details.scenePlaces ||= {}; details.scenePlaces[value.scene] = { ...details.scenePlaces[value.scene], [String(value.place).slice(0, 200)]: file }; }
  }
  if (change.removeShot) {
    const board = await readFilmBoard(root); const id = String(change.removeShot);
    if (!board.shots.some(s => s.id === id)) throw new Error('Shot not found.');
    details.removedShots = [...new Set([...toStringList(details.removedShots), id])];
  }
  if (change.shotDetails) {
    const value = change.shotDetails; const board = await readFilmBoard(root);
    if (!board.shots.some(s => s.id === value.id)) throw new Error('Shot not found.');
    // A story edit to a shot whose files were made before Studio kept fingerprints: keep what they were made from now,
    // so this edit shows them as stale (src/story-stale.mjs).
    pinMadeFrom(details, board.shots.find(s => s.id === value.id));
    const patch = {};
    for (const key of ['action','characters','location','lighting','camera','cameraMove','emotion','sound','continuesFrom','firstFrame','lastFrame','mustKeep','stillPrompt','videoPrompt','talkLeft','talkRoute','setting','neverShow','physics','brief','inFrame','propsStart','propsEnd']) if (Object.hasOwn(value, key)) patch[key] = String(value[key] || '').slice(0,4000);
    if (Object.hasOwn(value, 'videoModel')) patch.videoModel = cleanVideoModel(value.videoModel); // #187: '' is Auto; #278: every maker in VIDEO_MAKERS
    if (Object.hasOwn(value, 'h3Mode')) patch.h3Mode = cleanH3Mode(value.h3Mode); // Wave 3: 'fl2va' (exact frame 0) vs 'ref2va' (cast-sheet guided)
    if (Object.hasOwn(value, 'editOnly')) patch.editOnly = !!value.editOnly;
    if (Object.hasOwn(value, 'slow')) patch.slow = cleanSlow(value.slow); // build order item 3: 0 is the film's, else 1, 2 or 4
    if (Object.hasOwn(value, 'duration')) { const duration = Number(value.duration); if (!Number.isFinite(duration) || duration < 0 || duration > 86400) throw new Error('Duration must be between 0 and 86400 seconds.'); patch.duration = duration || null; }
    if (Array.isArray(value.lineFeels)) patch.lineFeels = value.lineFeels.slice(0, 50).map((f) => ({ emotion: String(f?.emotion || '').slice(0, 200), strength: ['soft', 'normal', 'strong'].includes(f?.strength) ? f.strength : 'normal' }));
    if (Object.hasOwn(value, 'dialogue')) patch.lines = parseDialogue(String(value.dialogue || ''));
    details.shotDetails ||= {}; details.shotDetails[value.id] = { ...details.shotDetails[value.id], ...patch };
  }
  if (change.shotTitle) {
    const board = await readFilmBoard(root); const value = change.shotTitle;
    if (!board.shots.some(s => s.id === value.id)) throw new Error('Shot not found.');
    const title = String(value.title || '').trim(); if (!title) throw new Error('Enter a shot title.');
    details.shotTitles ||= {}; details.shotTitles[value.id] = title.slice(0,120);
  }
  if (change.moveShot) {
    const board = await readFilmBoard(root);
    const shot = board.shots.find(s => s.id === change.moveShot.id);
    const scene = String(change.moveShot.scene || '').trim().toUpperCase();
    if (!shot || !board.scenes.some(s => s.scene === scene)) throw new Error('Choose an existing shot and scene.');
    if (change.moveShot.beforeId && !board.shots.some(s => s.id === change.moveShot.beforeId && s.scene === scene)) throw new Error('The destination shot could not be found.');
    details.shotOrder ||= {};
    const destination = board.shots.filter(s => s.scene === scene && s.id !== shot.id).map(s => s.id);
    const index = change.moveShot.beforeId ? destination.indexOf(change.moveShot.beforeId) : destination.length;
    destination.splice(index < 0 ? destination.length : index, 0, shot.id);
    details.shotOrder[scene] = destination;
    if (shot.scene !== scene) {
      details.shotOrder[shot.scene] = board.shots.filter(s => s.scene === shot.scene && s.id !== shot.id).map(s => s.id);
      const next = Math.max(0, ...board.shots.filter(s => s.scene === scene).map(s => parseInt(s.number.split('.').pop(), 10) || 0)) + 1;
      details.shotMoves ||= {}; details.shotMoves[shot.id] = { scene, number: `${scene}.${next}` };
    }
  }
  if (change.shotFrame) {
    const value = change.shotFrame;
    const board = await readFilmBoard(root);
    if (!board.shots.some(s => s.id === value.id)) throw new Error('Shot not found.');
    const numbered = /^frame([1-9]\d*)$/.exec(String(value.kind));
    if (!numbered && !['start', 'end'].includes(value.kind)) throw new Error('Choose a frame.');
    const file = String(value.file || '');
    if (file && (!PICTURES.has(extname(file).toLowerCase()) || !(await stat(file)).isFile())) throw new Error('Choose a valid picture file.');
    details.shotFrames ||= {};
    if (numbered) {
      const shot = board.shots.find(s => s.id === value.id);
      const list = [shot.start, ...toStringList(shot.between), shot.end].filter(Boolean);
      const at = Number(numbered[1]) - 1;
      if (file) list[Math.min(at, list.length)] = file; else list.splice(at, 1);
      const frames = { start: list[0] || '', end: list.length > 1 ? list.at(-1) : '' };
      list.slice(1, -1).forEach((f, i) => { frames[`between${i + 1}`] = f; });
      details.shotFrames[value.id] = frames;
    } else details.shotFrames[value.id] = { ...details.shotFrames[value.id], [value.kind]: file };
    // #257: which frames Studio drew itself. A frame given by a person or an agent clears the check's end-frame warning.
    if (file && value.drawn) { details.drawnFrames ||= {}; details.drawnFrames[value.id] = [...new Set([...toStringList(details.drawnFrames[value.id]), file])].slice(-20); }
    if (file && !value.drawn && details.frameWarnings?.[value.id]) delete details.frameWarnings[value.id];
    // A new first frame is made from the story as it is now (skip stamping when user supplies frames under frames: 'given').
    if (file && ['start', 'frame1'].includes(value.kind) && (value.drawn || details.makers?.frames !== 'given')) { details.madeFrom ||= {}; details.madeFrom[value.id] = { ...details.madeFrom[value.id], frames: storyPrint(board.shots.find(s => s.id === value.id), 'frames') }; }
  }
  if (change.frameCheck) {
    // One frame's check. A failed one adds to the shot's count of failures, which limits how often it is made again.
    const value = change.frameCheck; const id = String(value.id || '');
    details.frameChecks ||= {};
    const now = details.frameChecks[id] || { files: {}, fails: 0 };
    const file = String(value.file || '');
    // kept: the person looked and keeps the frame although the check failed it (17 Nov 2026). It is never made again for
    // that check, and a "frames" entry on the re-make list goes away.
    if (value.kept && file) {
      const before = now.files?.[file];
      now.files = { ...now.files, [file]: { ok: true, why: '', note: `You kept this frame${before?.why ? ` (the check had said: ${String(before.why).replace(/\.$/, '')})` : ''}`.slice(0, 400), kept: true, at: new Date().toISOString() } };
      now.fails = 0;
      if (details.remakes?.[id]?.what === 'frames') delete details.remakes[id];
      if (details.retryFixes?.[id]) { delete details.retryFixes[id].frames; delete details.retryFixes[id].framesWhy; }
    } else if (file) now.files = { ...now.files, [file]: { ok: !!value.ok, why: String(value.why || '').slice(0, 400), note: String(value.note || '').slice(0, 200), at: new Date().toISOString() } };
    if (!value.kept && value.ok === false && value.count !== false) now.fails = (now.fails || 0) + 1;
    if (value.reset) { now.fails = 0; if (details.retryFixes?.[id]) { delete details.retryFixes[id].frames; delete details.retryFixes[id].framesWhy; } } // Re-make starts afresh (#200)
    details.frameChecks[id] = now;
  }
  if (change.retryFix) {
    // #200: the line the next re-make of a shot is told, from its last failed check (src/retry-fix.mjs). frames and
    // video are kept apart; an empty value clears that one. Only that shot's re-makes use it: it is not a lasting rule.
    const value = change.retryFix; const id = String(value.id || '');
    details.retryFixes ||= {};
    const now = { ...(details.retryFixes[id] || {}) };
    for (const key of ['frames', 'framesWhy', 'video', 'videoWhy']) if (key in value) { const text = String(value[key] || '').slice(0, 400); if (text) now[key] = text; else delete now[key]; }
    if (Object.keys(now).length) details.retryFixes[id] = now; else delete details.retryFixes[id];
  }
  if (change.frameWarning) {
    // #257: the picture check took off an end frame Studio drew itself; the shot is made from the frames before it.
    const value = change.frameWarning; const id = String(value.id || '');
    details.frameWarnings ||= {};
    if (!value.why) delete details.frameWarnings[id];
    else details.frameWarnings[id] = { why: String(value.why).slice(0, 600), at: new Date().toISOString() };
  }
  if (change.frameDrift) {
    // Wave 3: CPU FFmpeg SSIM frame-0 drift measurement against the shot's start picture.
    const value = change.frameDrift; const id = String(value.id || '');
    details.frameDrifts ||= {};
    if (value.clear) delete details.frameDrifts[id];
    else details.frameDrifts[id] = {
      file: String(value.file || ''),
      score: Number.isFinite(Number(value.score)) ? Number(value.score) : null,
      level: ['ok', 'mild', 'drift', 'unknown'].includes(value.level) ? value.level : 'unknown',
      suggestRemake: !!value.suggestRemake,
      message: String(value.message || '').slice(0, 400),
      at: new Date().toISOString(),
    };
  }
  if (change.remake) {
    // The re-make list: what to make again and why. what: 'frames' or 'video'.
    const value = change.remake; const id = String(value.id || '');
    details.remakes ||= {};
    if (value.clear) delete details.remakes[id];
    else details.remakes[id] = { what: value.what === 'video' ? 'video' : 'frames', why: String(value.why || '').slice(0, 600), from: String(value.from || '').slice(0, 40), ...(Number(value.frame) > 0 ? { frame: Math.floor(Number(value.frame)) } : {}), at: new Date().toISOString() };
  }
  if (change.shotRoute) {
    // "Exact motion": the shot's frames are drawn over its 3D layout pictures, so the people stand where the layout puts them.
    const value = change.shotRoute; const id = String(value.id || '');
    const layout = (Array.isArray(value.layout) ? value.layout : []).map(String).filter(Boolean).slice(0, 3);
    for (const file of layout) if (!PICTURES.has(extname(file).toLowerCase()) || !(await stat(file).catch(() => null))?.isFile()) throw new Error('Choose the layout pictures again: one of them could not be found.');
    details.shotRoutes ||= {};
    details.shotRoutes[id] = { route: value.route === 'exact' ? 'exact' : '', layout };
  }
  if (change.lastFrame) {
    // The real last frame of a shot's clip (#111), saved beside the clip by electron/last-frame.mjs.
    const value = change.lastFrame; const id = String(value.id || '');
    const file = String(value.file || '');
    if (!file || !PICTURES.has(extname(file).toLowerCase()) || !(await stat(file).catch(() => null))?.isFile()) throw new Error('The last frame picture could not be found.');
    details.lastFrames ||= {};
    details.lastFrames[id] = { video: String(value.video || ''), file, at: new Date().toISOString() };
  }
  if (change.continuity) {
    // A continuing shot: off = draw its start frame anyway; used = the clip and last frame its first frame came from.
    const value = change.continuity; const id = String(value.id || '');
    details.continuity ||= {};
    const now = { ...details.continuity[id] };
    if (Object.hasOwn(value, 'off')) now.off = !!value.off;
    if (value.used === null) delete now.used;
    else if (value.used) now.used = { video: String(value.used.video || ''), file: String(value.used.file || ''), at: new Date().toISOString() };
    details.continuity[id] = now;
  }
  if (change.shotVideo) {
    const board = await readFilmBoard(root);
    const shot = board.shots.find(s => s.id === change.shotVideo.id);
    if (!shot) throw new Error('That shot could not be found.');
    const file = String(change.shotVideo.file || '');
    if (!CLIPS.has(extname(file).toLowerCase()) || !(await stat(file)).isFile()) throw new Error('Choose a valid video file.');
    details.shotVideos ||= {}; details.shotVideos[shot.id] = file;
    details.madeFrom ||= {}; details.madeFrom[shot.id] = { ...details.madeFrom[shot.id], video: storyPrint(shot, 'video') };
  }
  if (change.character) {
    const c = change.character; const board = await readFilmBoard(root);
    const name = String(c.name || '').trim().slice(0, 100); if (!name) throw new Error('Give the character a name.');
    const key = c.key ? String(c.key) : `character-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (c.key && !board.cast.some(x => x.key === key)) throw new Error('That character could not be found.');
    if (board.cast.some(x => x.key !== key && x.name.toLowerCase() === name.toLowerCase())) throw new Error('A character with that name already exists.');
    const prior = board.cast.find(x => x.key === key) || {};
    details.characters ||= {};
    details.characters[key] = { ...details.characters[key], name, ...(c.kind ? { kind: String(c.kind).slice(0, 40) } : {}), ...(['subject','hair','wardrobe'].some((part) => Object.hasOwn(c, part)) ? { subject: String(c.subject || '').slice(0,4000), hair: String(c.hair || '').slice(0,1000), wardrobe: String(c.wardrobe || '').slice(0,4000), description: composeLook(c).slice(0,6000) } : { description: String(c.description || '').slice(0,4000) }), storyNote: String(c.storyNote || '').slice(0,4000), profileEmotion: String(c.profileEmotion || '').slice(0,1000), image: String(c.image || ''), voice: { ...(prior.voice || {}), status: c.voicePick ? 'picked' : 'choosing', pick: String(c.voicePick || '').slice(0,300), reference: String(c.voiceReference || '') } };
  }
  if (change.location) {
    const l = change.location;
    const board = await readFilmBoard(root);
    const name = String(l.name || '').trim().slice(0, 100);
    if (!name) throw new Error('Give the location a name.');
    const key = l.key ? String(l.key) : `location-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (l.key && !board.sets.some((x) => x.key === key)) throw new Error('That location could not be found.');
    if (board.sets.some((x) => x.key !== key && String(x.name || '').trim().toLowerCase() === name.toLowerCase())) throw new Error('A location with that name already exists.');
    const prior = board.sets.find((x) => x.key === key) || {};
    const image = String(l.image === undefined ? (prior.image || '') : (l.image || '')).trim();
    await checkLocationMedia(image, (ext) => PICTURES.has(ext), 'Choose a valid picture file.');
    const model = String(l.model === undefined ? (prior.model || '') : (l.model || '')).trim();
    await checkLocationMedia(model, (ext) => ext === '.glb', 'Choose a valid 3D model (.glb) file.');
    details.locations ||= {};
    details.locations[key] = {
      ...details.locations[key],
      name,
      description: String(l.description ?? prior.description ?? '').slice(0, 4000),
      lighting: String(l.lighting ?? prior.lighting ?? '').slice(0, 1000),
      notes: String(l.notes ?? prior.notes ?? '').slice(0, 4000),
      image,
      model,
      ...(Array.isArray(details.locations[key]?.angles) ? {} : Array.isArray(prior.angles) && prior.angles.length ? { angles: prior.angles } : {}),
    };
    if (details.removedLocations != null) {
      const nextRemoved = toStringList(details.removedLocations).filter((k) => k !== key);
      if (nextRemoved.length) details.removedLocations = nextRemoved;
      else delete details.removedLocations;
    }
  }
  if (change.characterImage) {
    const { key, file: rawFile } = change.characterImage;
    const charKey = String(key || '');
    const board = await readFilmBoard(root);
    const prior = board.cast.find((x) => x.key === charKey);
    if (!prior) throw new Error('That character could not be found.');
    const file = String(rawFile || '').trim();
    await checkLocationMedia(file, (ext) => PICTURES.has(ext), 'Choose a valid picture file.', true);
    details.characters ||= {};
    details.characters[charKey] = {
      name: prior.name,
      ...(prior.kind ? { kind: prior.kind } : {}),
      ...(prior.subject !== undefined ? { subject: prior.subject } : {}),
      ...(prior.hair !== undefined ? { hair: prior.hair } : {}),
      ...(prior.wardrobe !== undefined ? { wardrobe: prior.wardrobe } : {}),
      description: prior.description || '',
      storyNote: prior.storyNote || '',
      profileEmotion: prior.profileEmotion || '',
      ...(prior.voice ? { voice: prior.voice } : {}),
      ...(details.characters[charKey] || {}),
      image: file,
    };
  }
  if (change.locationImage) {
    const { key, file: rawFile } = change.locationImage;
    const locKey = String(key || '');
    const board = await readFilmBoard(root);
    const prior = board.sets.find((x) => x.key === locKey);
    if (!prior) throw new Error('That location could not be found.');
    const file = String(rawFile || '').trim();
    await checkLocationMedia(file, (ext) => PICTURES.has(ext), 'Choose a valid picture file.', true);
    details.locations ||= {};
    details.locations[locKey] = {
      name: prior.name,
      description: prior.description || '',
      lighting: prior.lighting || '',
      notes: prior.notes || '',
      model: prior.model || '',
      ...(Array.isArray(prior.angles) && prior.angles.length ? { angles: prior.angles } : {}),
      ...(details.locations[locKey] || {}),
      image: file,
    };
  }
  if (change.locationAngle) {
    const la = change.locationAngle;
    if (!la || typeof la !== 'object') throw new Error('Choose a valid location angle action.');
    const action = String(la.action || '').trim();
    const locKey = String(la.key || '').trim();
    const board = await readFilmBoard(root);
    const prior = board.sets.find((x) => x.key === locKey);
    if (!prior || toStringList(details.removedLocations).includes(locKey)) {
      throw new Error('That location could not be found.');
    }
    details.locations ||= {};
    const existingLoc = details.locations[locKey] || {
      name: prior.name,
      description: prior.description || '',
      lighting: prior.lighting || '',
      notes: prior.notes || '',
      image: prior.image || '',
      model: prior.model || '',
      angles: prior.angles || [],
    };
    const angles = Array.isArray(existingLoc.angles)
      ? existingLoc.angles.map((a) => ({
        ...a,
        image: a?.image ? toStoredPath(root, String(a.image)) : '',
      }))
      : [];
    let nextAngles = angles;

    if (action === 'add') {
      if (angles.length >= MAX_LOCATION_ANGLES) throw new Error('You can add up to 12 angles per location.');
      const label = String(la.label || '').trim().slice(0, 80);
      if (!label) throw new Error('Give this angle a label.');
      const img = String(la.image || '').trim();
      await checkLocationMedia(img, PICTURE_EXT, 'Choose a valid picture file.');
      const rawId = String(la.angleId ?? la.id ?? '').trim();
      const cleanSlug = rawId.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
      const used = new Set(angles.map((a) => String(a.id)));
      let id = cleanSlug || randomUUID().slice(0, 8);
      while (used.has(id)) {
        id = `${cleanSlug ? `${cleanSlug.slice(0, 39)}-` : ''}${randomUUID().slice(0, 8)}`;
      }
      nextAngles = [...angles, { id, label, image: img ? toStoredPath(root, img) : '' }];
    } else if (action === 'rename') {
      const angleId = String(la.angleId ?? la.id ?? '').trim();
      const idx = angles.findIndex((a) => a.id === angleId);
      if (!angleId || idx < 0) throw new Error('That location angle could not be found.');
      const label = String(la.label || '').trim().slice(0, 80);
      if (!label) throw new Error('Give this angle a label.');
      nextAngles = angles.map((a, i) => (i === idx ? { ...a, label } : a));
    } else if (action === 'setImage') {
      const angleId = String(la.angleId ?? la.id ?? '').trim();
      const idx = angles.findIndex((a) => a.id === angleId);
      if (!angleId || idx < 0) throw new Error('That location angle could not be found.');
      const img = String(la.image ?? la.file ?? '').trim();
      if (img) await checkLocationMedia(img, PICTURE_EXT, 'Choose a valid picture file.');
      nextAngles = angles.map((a, i) => (i === idx ? { ...a, image: img ? toStoredPath(root, img) : '' } : a));
    } else if (action === 'remove') {
      const angleId = String(la.angleId ?? la.id ?? '').trim();
      if (!angleId || !angles.some((a) => a.id === angleId)) throw new Error('That location angle could not be found.');
      nextAngles = angles.filter((a) => a.id !== angleId);
    } else {
      throw new Error('Choose a valid location angle action.');
    }

    details.locations[locKey] = {
      ...existingLoc,
      angles: nextAngles,
    };
  }
  if (change.removeLocation) {
    const key = String(change.removeLocation?.key ?? change.removeLocation ?? '');
    const board = await readFilmBoard(root);
    if (!board.sets.some((x) => x.key === key)) throw new Error('That location could not be found.');
    details.removedLocations = [...new Set([...toStringList(details.removedLocations), key])];
  }
  const tx = getFilmBoardTx(root);
  if (tx) {
    tx.details = details;
    tx.detailsDirty = true;
    if (track) track(before, JSON.parse(JSON.stringify(details)));
    return readFilmBoard(root);
  }
  const toDisk = portable ? relativizeFilmDetails(root, details) : details;
  try { await saveRestorePoint(file, { maxSnapshots: 10 }); } catch { /* snapshot failure never blocks saving */ }
  await atomicWrite(file, JSON.stringify(toDisk, null, 2), { backup: true });
  await dropBoardIndex(root);
  if (track) track(before, JSON.parse(JSON.stringify(details)));
  return readFilmBoard(root);
}
