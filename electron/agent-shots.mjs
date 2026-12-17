// Plugin tools that change shots while Studio is open (16 Nov 2026): set a shot's start and end pictures, write card
// notes and marks, add and remove shots. Everything goes through film-board.mjs's queued writers, which read the file
// as it is on disk at the moment of the change, so nothing written by Studio, a person or another agent is lost.
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { basename, extname, join, relative, isAbsolute, resolve } from 'node:path';
import { readFilmBoard, updateFilmDetails, patchFilmDetails, mergeBoardNotes, MARKS } from './film-board.mjs';
import { safeFilename } from './safe-fs.mjs';

const PICTURES = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const foldPath = (p) => (process.platform === 'win32' ? resolve(String(p)).toLowerCase() : resolve(String(p)));
const slug = (text, fallback = 'picture') => safeFilename(String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), fallback, 40);

/** The shot named by id or number, or an error that says how to find it. */
export function findShot(board, args = {}) {
  const id = String(args.id || ''); const number = String(args.shot || '');
  const shot = board.shots.find((s) => (id && s.id === id) || (number && s.number === number));
  if (!shot) throw new Error('That shot could not be found. Use list_shots for the shot ids and numbers.');
  return shot;
}

const inside = (root, file) => { const rel = relative(resolve(root), resolve(file)); return rel && !rel.startsWith('..') && !isAbsolute(rel); };

/** Copies a picture from outside the film into folderRel without overwriting existing files. Returns its path. */
async function bringPictureInto(folderRel, root, file, prefix = '') {
  const folder = join(root, ...folderRel);
  await mkdir(folder, { recursive: true });
  const ext = extname(file);
  const rawStem = basename(file, ext);
  const stem = prefix ? `${prefix}-${rawStem}` : rawStem;
  for (let n = 1; n < 1000; n += 1) {
    const target = join(folder, n === 1 ? `${stem}${ext}` : `${stem}-${n}${ext}`);
    try { await stat(target); } catch { await copyFile(file, target, 1 /* COPYFILE_EXCL */); return target; }
  }
  throw new Error(`Too many copies of ${basename(file)} in ${folder}.`);
}

/** Validates and imports an external picture into the film (or preserves paths already inside root). */
async function resolveFilmPictureInput(root, rawPath, label, destParts, prefix, { dryRun = false, onCopied = null } = {}) {
  const given = String(rawPath ?? '').trim();
  if (!given) return { file: '', copied: false };
  if (!isAbsolute(given)) throw new Error(`Give the ${label} as a full path.`);
  if (!PICTURES.has(extname(given).toLowerCase())) throw new Error(`The ${label} must be a .png, .jpg, .jpeg or .webp file.`);
  const info = await stat(given).catch(() => null);
  if (!info?.isFile()) throw new Error(`The ${label} could not be found: ${given}`);
  if (inside(root, given) || dryRun) return { file: given, copied: false };
  const target = await bringPictureInto(destParts, root, given, prefix);
  onCopied?.(target);
  return { file: target, copied: true };
}

/** set_shot_frames: { id|shot, start?, end?, keep_end? }. '' takes a frame off. */
export async function setShotFrames(root, args = {}, { portable = false, dryRun = false, onCopied = null } = {}) {
  const board = await readFilmBoard(root);
  const shot = findShot(board, args);
  const kinds = ['start', 'end'].filter((k) => args[k] !== undefined);
  if (!kinds.length) throw new Error('Give start, end or both.');
  const sceneFolder = ['03-stills', 'scenes', `scene-${String(shot.scene).replace(/[^\w]/g, '').padStart(2, '0')}`];
  const set = {};
  for (const kind of kinds) {
    const resolved = await resolveFilmPictureInput(root, args[kind], `${kind} picture`, sceneFolder, '', { dryRun, onCopied });
    set[kind] = resolved.file;
  }
  const clearedStaleEnd = Boolean(
    args.end === undefined &&
    !args.keep_end &&
    shot.start &&
    shot.end &&
    set.start &&
    foldPath(shot.start) !== foldPath(set.start)
  );
  if (clearedStaleEnd) set.end = '';
  for (const kind of Object.keys(set)) await updateFilmDetails(root, { shotFrame: { id: shot.id, kind, file: set[kind] } }, { portable });
  return {
    saved: true,
    shot: shot.number,
    id: shot.id,
    ...set,
    copied: kinds.filter((k) => set[k] && set[k] !== String(args[k]).trim()),
    ...(clearedStaleEnd ? { cleared_stale_end: true } : {}),
    note: 'Frames are set. A video already made from the old frames stays until the shot is made again; put it on the re-make list (set_shot remake_reason, remake_what video) to make it from the new frames.',
  };
}

/** Normalizes and validates a circle-on-frame pin `{ time, bbox, note }` for `set_shot_note`. */
function normalizeShotPin(raw, fallbackNote = '') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('pin must be { time, bbox: { x, y, w, h }, note }.');
  const time = Number(raw.time);
  if (!Number.isFinite(time) || time < 0) throw new Error('pin.time must be a non-negative number in seconds.');
  const box = raw.bbox;
  if (!box || typeof box !== 'object' || Array.isArray(box)) throw new Error('pin.bbox must be { x, y, w, h }.');
  const fw = box.fw === undefined ? 1 : Number(box.fw);
  const fh = box.fh === undefined ? 1 : Number(box.fh);
  if (!(Number.isFinite(fw) && fw > 0 && Number.isFinite(fh) && fh > 0)) throw new Error('pin.bbox fw/fh must be positive.');
  const rx = Number(box.x) / fw; const ry = Number(box.y) / fh;
  const rw = Number(box.w) / fw; const rh = Number(box.h) / fh;
  if (![rx, ry, rw, rh].every(Number.isFinite) || rx < 0 || ry < 0 || rw <= 0 || rh <= 0) throw new Error('pin.bbox requires valid non-negative x, y and positive w, h.');
  if (box.fw === undefined && (rx > 1 || rw > 1)) throw new Error('Normalized pin.bbox x/w must be <= 1 (or pass fw, fh).');
  if (box.fh === undefined && (ry > 1 || rh > 1)) throw new Error('Normalized pin.bbox y/h must be <= 1 (or pass fw, fh).');
  const note = String(raw.note ?? fallbackNote ?? '').trim().slice(0, 500);
  if (!note) throw new Error('pin requires a note.');
  const r4 = (n) => Math.round(n * 1e4) / 10000;
  const r3 = (n) => Math.round(n * 1000) / 1000;
  const x = Math.max(0, Math.min(0.995, rx));
  const y = Math.max(0, Math.min(0.995, ry));
  const w = Math.max(0.005, Math.min(1 - x, rw));
  const h = Math.max(0.005, Math.min(1 - y, rh));
  return {
    ...(raw.id ? { id: String(raw.id).trim().slice(0, 40) } : {}),
    time: r3(time),
    bbox: { x: r4(x), y: r4(y), w: r4(w), h: r4(h) },
    note,
    ...(raw.resolved ? { resolved: true } : {}),
  };
}

const formatPinClock = (sec) => {
  const m = Math.floor(sec / 60);
  return `${m}:${(sec - m * 60).toFixed(1).padStart(4, '0')}`;
};

/** set_shot_note: a shot's note, mark and optional circle-on-frame pin `{ time, bbox, note }`, or a scene's note. Only what is given changes. */
export async function setShotNote(root, args = {}) {
  if (args.mark !== undefined && args.mark !== '' && !MARKS.includes(args.mark)) throw new Error(`mark must be one of ${MARKS.join(', ')} or "".`);
  const board = await readFilmBoard(root);
  if (args.scene !== undefined && args.id === undefined && args.shot === undefined) {
    const scene = String(args.scene);
    const known = board.scenes.find((s) => s.scene === scene);
    if (!known) throw new Error(`This film has no scene ${scene}.`);
    if (args.note === undefined) throw new Error('Give the scene note.');
    const note = args.append && known.note && args.note ? `${known.note}\n${args.note}` : String(args.note);
    await mergeBoardNotes(root, { scenes: { [scene]: { note } } });
    return { saved: true, scene, note };
  }
  const shot = findShot(board, args);
  const change = {};
  if (args.note !== undefined) change.note = args.append && shot.note && args.note ? `${shot.note}\n${args.note}` : String(args.note);
  if (args.mark !== undefined) change.mark = args.mark;
  if (args.clear_pins) change.framePins = [];
  if (args.pin !== undefined) {
    const pin = normalizeShotPin(args.pin, args.note);
    const existing = Array.isArray(shot.framePins) ? [...shot.framePins] : [];
    const pinId = pin.id || `pin${1 + Math.max(0, ...existing.map((p) => Number(String(p.id).replace(/\D/g, '')) || 0))}`;
    const savedPin = { ...pin, id: pinId };
    const idx = existing.findIndex((p) => p.id === pinId);
    if (idx >= 0) existing[idx] = savedPin; else existing.push(savedPin);
    change.framePins = existing;
    if (args.note === undefined) {
      const summary = `[${formatPinClock(savedPin.time)} @ ${Math.round(savedPin.bbox.x * 100)}%,${Math.round(savedPin.bbox.y * 100)}%] ${savedPin.note}`;
      change.note = shot.note ? `${shot.note}\n${summary}` : summary;
    }
  }
  if (!Object.keys(change).length) throw new Error('Give a note, a mark, or a pin.');
  await mergeBoardNotes(root, { shots: { [shot.id]: change } });
  return { saved: true, shot: shot.number, id: shot.id, ...change };
}

/**
 * add_scene (build order item 4: "There's no add-scene tool"): a new scene with its first shot, numbered after the last
 * scene unless a free number is given, at the end or after a given scene. The same change as the film screen's Add a scene.
 */
export async function addScene(root, args = {}, { track, portable = false } = {}) {
  const title = String(args.title || '').trim();
  if (!title) throw new Error('Give the scene a title.');
  const before = await readFilmBoard(root);
  // Scene numbers compare as numbers too, so "02" is scene 2.
  const norm = (x) => String(x).trim().toUpperCase().replace(/^0+(?=\d)/, '');
  const taken = new Set(before.scenes.map((s) => norm(s.scene)));
  let id = norm(args.scene || '');
  if (!id) { let n = Math.max(0, ...before.scenes.map((s) => parseInt(s.scene, 10) || 0)) + 1; while (taken.has(String(n))) n += 1; id = String(n); }
  if (taken.has(id)) throw new Error(`Scene ${id} is already in this film. Leave scene out and Studio picks the next free number.`);
  const after = args.after !== undefined && args.after !== '' ? norm(args.after) : '';
  if (after && !taken.has(after)) throw new Error(`This film has no scene ${after}. Use list_scenes.`);
  let board = await updateFilmDetails(root, { scene: { id, title, action: String(args.first_shot || args.description || '') } }, { track, portable });
  const made = board.scenes.find((s) => norm(s.scene) === id);
  if (!made) throw new Error('The scene was not added.');
  if (args.description) board = await updateFilmDetails(root, { sceneDetails: { scene: made.scene, title, description: String(args.description), look: '', note: '', setting: {} } }, { track, portable });
  if (after) {
    const order = board.scenes.map((s) => s.scene);
    const next = order[order.indexOf(board.scenes.find((s) => norm(s.scene) === after).scene) + 1];
    if (next && next !== made.scene) board = await updateFilmDetails(root, { moveScene: { scene: made.scene, beforeScene: next } }, { track, portable });
  }
  const shot = board.shots.find((s) => s.scene === made.scene);
  return { saved: true, scene: made.scene, title, first_shot: shot ? { id: shot.id, shot: shot.number } : null,
    scene_order: board.scenes.map((s) => `${s.scene} ${s.title}`), note: 'add_shot adds more shots to it; set_shot sets each shot\'s camera, people and place.' };
}

/** add_shot: a new shot in a scene, after a given shot or at the end. */
export async function addShot(root, args = {}, { track, portable = false } = {}) {
  const scene = String(args.scene || '').trim().toUpperCase();
  const title = String(args.title || '').trim();
  if (!scene) throw new Error('Give the scene number.');
  if (!title) throw new Error('Give the shot a title.');
  const before = await readFilmBoard(root);
  if (!before.scenes.some((s) => s.scene.toUpperCase() === scene)) throw new Error(`This film has no scene ${scene}. Use list_scenes.`);
  const after = args.after ? findShot(before, { id: args.after, shot: args.after }) : null;
  if (after && after.scene.toUpperCase() !== scene) throw new Error(`Shot ${after.number} is not in scene ${scene}.`);
  const known = new Set(before.shots.map((s) => s.id));
  // The details file's own shot numbers are never shown (the board numbers shots in order), so a free suffix is enough.
  const used = new Set(before.shots.filter((s) => s.scene.toUpperCase() === scene).map((s) => s.number.split('.').pop().toLowerCase()));
  let n = Math.max(0, ...[...used].map((x) => parseInt(x, 10) || 0)) + 1; while (used.has(String(n))) n += 1;
  let board = await updateFilmDetails(root, { shot: { scene, suffix: String(n), title, action: String(args.action || '') } }, { track, portable });
  const made = board.shots.find((s) => !known.has(s.id));
  if (!made) throw new Error('The shot was not added.');
  const patch = {};
  for (const key of ['characters', 'location', 'camera']) if (args[key] !== undefined) patch[key] = String(args[key]);
  if (args.dialogue !== undefined) patch.dialogue = String(args.dialogue);
  if (args.duration !== undefined) patch.duration = Number(args.duration);
  if (Object.keys(patch).length) board = await updateFilmDetails(root, { shotDetails: { id: made.id, ...patch } }, { track, portable });
  const inScene = board.shots.filter((s) => s.scene.toUpperCase() === scene);
  const beforeId = after ? inScene[inScene.findIndex((s) => s.id === after.id) + 1]?.id : '';
  if (after && beforeId && beforeId !== made.id) board = await updateFilmDetails(root, { moveShot: { id: made.id, scene, beforeId } }, { track, portable });
  const shot = board.shots.find((s) => s.id === made.id);
  return { saved: true, id: shot.id, shot: shot.number, scene: shot.scene, title: shot.title,
    scene_order: board.shots.filter((s) => s.scene.toUpperCase() === scene).map((s) => `${s.number} ${s.title}`) };
}

/**
 * split_shot (#53): one shot as two shorter ones, for fights, contact and crowds. The first keeps its id, files and lines
 * and gets the first half; part 2 is a new card right after it with the rest, the same people, place and camera.
 */
export async function splitShot(root, args = {}, { track, portable = false } = {}) {
  const { splitPlan } = await import('../src/shot-model.mjs');
  const { applyChanges, diffJson } = await import('../src/board-undo.mjs');
  const board = await readFilmBoard(root);
  const shot = findShot(board, args);
  const plan = splitPlan(shot);
  if (!plan) throw new Error(`Shot ${shot.number} has one action sentence and no timed beats, so there is nothing to share between two shots. Write its moves as two or more sentences first.`);
  // The whole split is one step made only of its own changes: each write reports what it changed, and those are put
  // together, so anything a run or another agent writes in between is neither undone with it nor lost if it fails.
  let start = null; const changes = [];
  const own = { portable, track: (before, after) => { start ??= before; changes.push(...diffJson(before, after)); } };
  const mine = () => (start ? diffJson(start, applyChanges(start, changes, 'after')) : []);
  const { first, second } = plan;
  const { route, layout, ...rest } = second;
  try {
    await updateFilmDetails(root, { shotTitle: { id: shot.id, title: first.title } }, own);
    await updateFilmDetails(root, { shotDetails: { id: shot.id, duration: first.duration, action: first.action, videoPrompt: first.videoPrompt } }, own);
    const added = await addShot(root, { scene: shot.scene, after: shot.id, title: rest.title, action: rest.action, duration: rest.duration }, own);
    const { title: _t, duration: _d, ...details } = rest;
    await updateFilmDetails(root, { shotDetails: { id: added.id, ...details } }, own);
    // The exact-motion layout is copied only while its pictures are still there; without them part 2 is an ordinary card.
    let note = 'Part 1 keeps the frames, video and lines it had; make its frames again if they show the whole action. Part 2 is new and has no frames yet.';
    if (route === 'exact' && layout?.length) {
      try { await updateFilmDetails(root, { shotRoute: { id: added.id, route, layout } }, own); } catch { note += ' Its 3D layout pictures could not be found, so part 2 is not on exact motion.'; }
    }
    if (track) { const step = mine(); if (step.length) track(start, applyChanges(start, step, 'after')); }
    return { saved: true, parts: [{ id: shot.id, title: first.title, seconds: first.duration }, { id: added.id, title: rest.title, seconds: rest.duration }], note };
  } catch (error) {
    const step = mine();
    if (step.length) await patchFilmDetails(root, (now) => applyChanges(now, step, 'before'), { portable }).catch(() => {});
    throw error;
  }
}

/** remove_shot: hides the shot (details.removedShots). Files stay. */
export async function removeShot(root, args = {}, { portable = false } = {}) {
  const board = await readFilmBoard(root);
  const shot = findShot(board, args);
  await updateFilmDetails(root, { removeShot: shot.id }, { portable });
  return { saved: true, removed: shot.number, id: shot.id, note: 'Hidden from the board; its card, frames and clips are still on disk.' };
}

/**
 * story_changes: which shots' made frames, videos or voices no longer match their story, by scene. The first call
 * remembers what every made shot was made from where Studio had no record yet. keep: shot ids or numbers whose files
 * are fine as they are.
 */
export async function storyChanges(root, args = {}, { portable = false } = {}) {
  const { staleWords } = await import('../src/story-stale.mjs');
  let board = await updateFilmDetails(root, { storyPin: true }, { portable });
  const keep = [].concat(args.keep || []).map(String).filter(Boolean);
  if (keep.length) board = await updateFilmDetails(root, { storyKeep: { ids: keep.map((k) => findShot(board, { id: k, shot: k }).id) } }, { portable });
  const stale = board.shots.filter((s) => s.stale);
  const scenes = [...new Set(stale.map((s) => s.scene))].map((scene) => ({ scene, title: board.scenes.find((x) => x.scene === scene)?.title || '',
    shots: stale.filter((s) => s.scene === scene).map((s) => ({ id: s.id, shot: s.number, title: s.title, stale: { frames: !!s.stale.frames, video: !!s.stale.video, voice: !!s.stale.voice }, changed: s.stale.fields, words: staleWords(s.stale) })) }));
  return { film: board.root, stale_shots: stale.length, scenes, kept: keep,
    how: stale.length ? 'Re-make what changed with set_shot remake_reason (remake_what frames or video), or keep a shot as it is with story_changes keep. Nothing is made again by itself.' : 'Every made frame, video and voice matches its story (Studio compares from the first time it saw each one).' };
}

/** lines_need_voices: lines whose speaker has no picked voice, and voices made before their lines changed. gate turns the film's voice gate on or off. */
export async function linesNeedVoicesTool(root, args = {}, { portable = false } = {}) {
  const { linesNeedVoices } = await import('../src/voice-gate.mjs');
  let board = await readFilmBoard(root);
  if (args.gate !== undefined) board = await updateFilmDetails(root, { voiceGate: !!args.gate }, { portable });
  const scenes = linesNeedVoices(board);
  return { film: board.root, gate: !!board.voiceGate, scenes,
    how: `${board.voiceGate ? 'The voice gate is on: talking shots wait and no voice is designed by itself until each speaker has a picked voice.' : 'The voice gate is off: Studio designs a voice by itself for a speaker with none picked. Pass gate: true to make talking shots wait.'} Pick voices in Studio (Cast) or in 05-voice/voice-picks.json (status "picked").` };
}

const SOUNDS = new Set(['.wav', '.mp3', '.flac', '.ogg', '.m4a']);
/**
 * set_character_voice (17 Nov 2026): a character's picked reference clip. Talking shots speak with it instead of
 * designing a new voice (characterVoices + characterVoiceDesigns, read by makeShotVoices), and the character counts as
 * having a picked voice for the voice gate (details.voicePicks). file '' takes the pick off.
 */
export async function setCharacterVoice(root, args = {}, { portable = false } = {}) {
  const { voiceDesign } = await import('./film-voice.mjs');
  const board = await readFilmBoard(root);
  const name = String(args.name || '').trim();
  const person = board.cast.find((c) => String(c.name || '').toLowerCase() === name.toLowerCase());
  if (!person) throw new Error(`No character called ${name || '(none)'} in this film. Characters: ${board.cast.map((c) => c.name).join(', ') || 'none'}.`);
  const file = String(args.file ?? '').trim();
  if (!file) { await updateFilmDetails(root, { voicePick: { name: person.name, file: '' } }, { portable }); return { saved: true, character: person.name, file: '', note: 'The pick is off; the character has no picked voice now.' }; }
  if (!isAbsolute(file)) throw new Error('Give the voice clip as a full path.');
  if (!SOUNDS.has(extname(file).toLowerCase())) throw new Error('The voice clip must be a .wav, .mp3, .flac, .ogg or .m4a file.');
  if (!(await stat(file).catch(() => null))?.isFile()) throw new Error(`The voice clip could not be found: ${file}`);
  await updateFilmDetails(root, { characterVoice: { name: person.name, file, design: voiceDesign(person) } }, { portable });
  await updateFilmDetails(root, { voicePick: { name: person.name, file } }, { portable });
  const speaks = board.shots.filter((s) => (s.lines || []).some((l) => String(l.speaker).toLowerCase() === person.name.toLowerCase()));
  return { saved: true, character: person.name, file, shots_with_lines: speaks.map((s) => s.number),
    note: 'Talking shots now speak with this clip instead of designing a voice. Voices already made stay; put a shot on the re-make list (video) or make its voice again to use the new clip.' };
}

/** set_character_sheet: assigns (and copies into 03-stills/from-flows) a character's approved picture sheet. */
export async function setCharacterSheet(root, args = {}, { portable = false, dryRun = false, onCopied = null } = {}) {
  const board = await readFilmBoard(root);
  const query = String(args.character || args.name || '').trim();
  const qLower = query.toLowerCase();
  const person = (board.cast || []).find((c) => c.key === query || String(c.name || '').toLowerCase() === qLower);
  if (!person) {
    throw new Error(`No character called ${query || '(none)'} in this film. Characters: ${(board.cast || []).map((c) => c.name).join(', ') || 'none'}.`);
  }
  if (args.path === undefined) throw new Error('Give the character sheet path (or "" to clear it).');
  const resolved = await resolveFilmPictureInput(root, args.path, 'character sheet', ['03-stills', 'from-flows'], `cast-${slug(person.name, 'character')}`, { dryRun, onCopied });
  await updateFilmDetails(root, { characterImage: { key: person.key, file: resolved.file } }, { portable });
  return {
    saved: true,
    character: person.name,
    key: person.key,
    path: resolved.file,
    copied: resolved.copied,
    note: resolved.file
      ? 'Character sheet saved in Studio. Scenes with this character can now start or make frames from their sheet.'
      : 'Character sheet cleared.',
  };
}

/** set_place_picture: assigns (and copies into 03-stills/from-flows) a place or scene establishing picture. */
export async function setPlacePicture(root, args = {}, { portable = false, dryRun = false, onCopied = null } = {}) {
  const board = await readFilmBoard(root);
  const query = String(args.place || args.location || args.scene || '').trim();
  const qLower = query.toLowerCase();
  const setMatch = (board.sets || []).find((s) => s.key === query || String(s.name || '').trim().toLowerCase() === qLower);
  const firstPlace = (loc = '') => String(loc || '').trim().split(/[,.;]/)[0].trim().toLowerCase();
  const matchingScenes = (board.scenes || []).filter((sc) =>
    sc.scene.toLowerCase() === qLower ||
    String(sc.title || '').trim().toLowerCase() === qLower ||
    (board.shots || []).some((sh) => sh.scene === sc.scene && firstPlace(sh.location) === qLower) ||
    (setMatch && (setMatch.scenes || []).includes(sc.scene))
  );
  if (!setMatch && !matchingScenes.length) {
    const known = [...new Set([...(board.sets || []).map((s) => s.name), ...(board.scenes || []).map((sc) => sc.title || sc.scene)].filter(Boolean))];
    throw new Error(`No place or scene called ${query || '(none)'} in this film. Places: ${known.join(', ') || 'none'}.`);
  }
  if (args.path === undefined) throw new Error('Give the place picture path (or "" to clear it).');
  const labelName = setMatch?.name || matchingScenes[0]?.title || query;
  const resolved = await resolveFilmPictureInput(root, args.path, 'place picture', ['03-stills', 'from-flows'], `place-${slug(labelName, 'place')}`, { dryRun, onCopied });
  if (setMatch) {
    await updateFilmDetails(root, { locationImage: { key: setMatch.key, file: resolved.file } }, { portable });
  }
  const updatedBoard = setMatch ? await readFilmBoard(root) : board;
  const updatedScenes = [];
  for (const sc of matchingScenes) {
    const refreshed = (updatedBoard.scenes || []).find((s) => s.scene === sc.scene);
    const alreadyLinkedByBible = Boolean(setMatch && resolved.file && refreshed?.picturesFromBible && refreshed.pictures?.some((p) => foldPath(p) === foldPath(resolved.file)));
    if (!setMatch || !alreadyLinkedByBible) {
      const placeTag = setMatch ? String(setMatch.name || '').trim().toLowerCase() : qLower;
      await updateFilmDetails(root, { scenePicture: { scene: sc.scene, number: 1, file: resolved.file, ...(placeTag && sc.scene.toLowerCase() !== qLower ? { place: placeTag } : {}) } }, { portable });
    }
    updatedScenes.push(sc.scene);
  }
  return {
    saved: true,
    place: labelName,
    ...(setMatch ? { key: setMatch.key } : {}),
    scenes: updatedScenes,
    path: resolved.file,
    copied: resolved.copied,
    note: resolved.file
      ? 'Place picture saved in Studio.'
      : 'Place picture cleared.',
  };
}
