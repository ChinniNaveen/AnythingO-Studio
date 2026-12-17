// Declarative atomic multi-shot & cut batch runner for AnythingO Studio (studio_batch).
// Pre-validates all ops against a strict whitelist and blocklist (zero GPU/spend/render/recursion),
// captures pre-batch JSON snapshots, runs inside staged film-board + cut transactions, rolls back
// cleanly on any mid-batch failure when atomic !== false, and returns a compact summary.
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from './safe-fs.mjs';
import { DETAILS_FILE, EXPORT_FILE, NOTES_FILE, withFilmBoardTransaction } from './film-board.mjs';
import { dropBoardIndex } from './studio-index.mjs';
import { NARRATORS_FILE, readNarrators } from './narrate.mjs';
import { checkNarrator } from '../src/narration.mjs';
import { cleanVoiceTags } from '../src/voice-fit.mjs';

export const STUDIO_BATCH_MAX_OPS = 60;

export const STUDIO_BATCH_ALLOWED_TOOLS = Object.freeze([
  'add_scene',
  'add_shot',
  'remove_shot',
  'split_shot',
  'set_shot',
  'set_shot_frames',
  'set_shot_note',
  'set_character_voice',
  'set_character_sheet',
  'set_place_picture',
  'set_picture_size',
  'set_made_with',
  'add_narrator',
  'tag_narrator',
  'cut_new',
  'cut_edit',
  'cut_add_animation',
]);

export const STUDIO_BATCH_BLOCKED_TOOLS = Object.freeze([
  'make_pictures',
  'start_scene',
  'start_overnight',
  'remake_shots',
  'finish_film',
  'make_voice',
  'make_music',
  'narrate',
  'cut_export',
  'code_short_render',
  'cut_multilang_build',
  'music_under_narration_build',
]);

const ALLOWED_SET = new Set(STUDIO_BATCH_ALLOWED_TOOLS);
const BLOCKED_SET = new Set(STUDIO_BATCH_BLOCKED_TOOLS);
const VALID_MARKS = new Set(['OK', 'REDO', 'TODO', 'CUT', '']);
const SOUND_EXTS = new Set(['.wav', '.mp3', '.flac', '.ogg', '.m4a']);
const FILM_OPS = new Set([
  'add_scene', 'add_shot', 'remove_shot', 'split_shot',
  'set_shot', 'set_shot_frames', 'set_shot_note',
  'set_character_voice', 'set_character_sheet', 'set_place_picture', 'set_picture_size', 'set_made_with',
]);
const SOUND_OPS = new Set(['add_narrator', 'tag_narrator']);
const CUT_OPS = new Set(['cut_new', 'cut_edit', 'cut_add_animation']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonEmptyStr = (v) => String(v ?? '').trim();

function assertHasShotRef(args, prefix) {
  if (!nonEmptyStr(args.id) && !nonEmptyStr(args.shot)) {
    throw new Error(`${prefix} requires "id" or "shot".`);
  }
}

function validateOpArgs(tool, rawArgs, index) {
  const prefix = `op #${index} (${tool})`;
  if (rawArgs !== undefined && !isPlainObject(rawArgs)) {
    throw new Error(`${prefix}: args must be an object.`);
  }
  const args = rawArgs || {};

  if (tool === 'add_scene') {
    if (!nonEmptyStr(args.title)) throw new Error(`${prefix} requires a non-empty "title".`);
  } else if (tool === 'add_shot') {
    if (!nonEmptyStr(args.scene)) throw new Error(`${prefix} requires "scene".`);
    if (!nonEmptyStr(args.title)) throw new Error(`${prefix} requires a non-empty "title".`);
  } else if (tool === 'remove_shot' || tool === 'split_shot') {
    assertHasShotRef(args, prefix);
  } else if (tool === 'set_shot') {
    assertHasShotRef(args, prefix);
    if (args.fields !== undefined && !isPlainObject(args.fields)) {
      throw new Error(`${prefix}: "fields" must be an object.`);
    }
    if (args.fields && Object.hasOwn(args.fields, 'title') && !nonEmptyStr(args.fields.title)) {
      throw new Error(`${prefix}: fields.title cannot be empty.`);
    }
    const hasUpdate = (args.fields && Object.keys(args.fields).length > 0)
      || args.route !== undefined
      || args.layout_pictures !== undefined
      || args.remake_reason !== undefined
      || args.edit_only !== undefined;
    if (!hasUpdate) {
      throw new Error(`${prefix} requires fields, route, layout_pictures, remake_reason, or edit_only.`);
    }
  } else if (tool === 'set_shot_frames') {
    assertHasShotRef(args, prefix);
    if (args.start === undefined && args.end === undefined) {
      throw new Error(`${prefix} requires "start", "end", or both.`);
    }
    if (args.keep_end !== undefined && typeof args.keep_end !== 'boolean') {
      throw new Error(`${prefix}: keep_end must be a boolean.`);
    }
  } else if (tool === 'set_shot_note') {
    if (args.mark !== undefined && !VALID_MARKS.has(args.mark)) {
      throw new Error(`${prefix}: mark must be one of OK, REDO, TODO, CUT, or "".`);
    }
    if (args.scene !== undefined && args.id === undefined && args.shot === undefined) {
      if (!nonEmptyStr(args.scene)) throw new Error(`${prefix}: "scene" cannot be empty.`);
      if (args.note === undefined) throw new Error(`${prefix} requires "note" when targeting a scene.`);
    } else {
      assertHasShotRef(args, prefix);
      if (args.note === undefined && args.mark === undefined) {
        throw new Error(`${prefix} requires "note", "mark", or both.`);
      }
    }
  } else if (tool === 'set_character_voice') {
    if (!nonEmptyStr(args.name)) throw new Error(`${prefix} requires "name".`);
    if (typeof args.file !== 'string') throw new Error(`${prefix} requires string "file" (or "" to clear).`);
  } else if (tool === 'set_character_sheet') {
    if (!nonEmptyStr(args.character) && !nonEmptyStr(args.name)) throw new Error(`${prefix} requires "character".`);
    if (typeof args.path !== 'string') throw new Error(`${prefix} requires string "path" (or "" to clear).`);
  } else if (tool === 'set_place_picture') {
    if (!nonEmptyStr(args.place) && !nonEmptyStr(args.location) && !nonEmptyStr(args.scene)) throw new Error(`${prefix} requires "place".`);
    if (typeof args.path !== 'string') throw new Error(`${prefix} requires string "path" (or "" to clear).`);
  } else if (tool === 'set_picture_size') {
    if (args.size === undefined && args.shape === undefined) {
      throw new Error(`${prefix} requires "size", "shape", or both.`);
    }
    if (args.size !== undefined && !['fast', 'best'].includes(String(args.size))) {
      throw new Error(`${prefix}: size must be "fast" or "best".`);
    }
    if (args.shape !== undefined && !['wide', 'tall'].includes(String(args.shape))) {
      throw new Error(`${prefix}: shape must be "wide" or "tall".`);
    }
  } else if (tool === 'set_made_with') {
    if (args.h3 !== undefined && typeof args.h3 !== 'boolean') {
      throw new Error(`${prefix}: h3 must be a boolean.`);
    }
    if (args.frames !== undefined && !['auto', 'both', 'given'].includes(String(args.frames))) {
      throw new Error(`${prefix}: frames must be "auto", "both", or "given".`);
    }
    if (args.image !== undefined && !['local-qwen-2512', 'local-qwen', 'auto'].includes(String(args.image))) {
      throw new Error(`${prefix}: image must be "local-qwen-2512", "local-qwen", or "auto".`);
    }
    if (args.video !== undefined && !['local-wan', 'auto'].includes(String(args.video))) {
      throw new Error(`${prefix}: video must be "local-wan" or "auto".`);
    }
    if (args.slow_motion !== undefined && ![1, 2, 4].includes(Number(args.slow_motion))) {
      throw new Error(`${prefix}: slow_motion must be 1, 2, or 4.`);
    }
  } else if (tool === 'add_narrator') {
    if (!nonEmptyStr(args.name)) throw new Error(`${prefix} requires "name".`);
    if (!['man', 'woman', 'm', 'f'].includes(String(args.gender || '').toLowerCase())) {
      throw new Error(`${prefix}: gender must be "man" or "woman".`);
    }
    if (!nonEmptyStr(args.sample)) throw new Error(`${prefix} requires "sample".`);
    if (!nonEmptyStr(args.sample_words)) throw new Error(`${prefix} requires "sample_words".`);
  } else if (tool === 'tag_narrator') {
    if (!nonEmptyStr(args.name)) throw new Error(`${prefix} requires "name".`);
    const hasTag = ['gender', 'age', 'tones', 'suits', 'languages'].some((k) => args[k] !== undefined);
    if (!hasTag) throw new Error(`${prefix} requires at least one of gender, age, tones, suits, languages.`);
  } else if (tool === 'cut_new') {
    if (!nonEmptyStr(args.name)) throw new Error(`${prefix} requires "name".`);
  } else if (tool === 'cut_edit') {
    if (!nonEmptyStr(args.cut)) throw new Error(`${prefix} requires "cut".`);
    if (!isPlainObject(args.edit) || !nonEmptyStr(args.edit.command)) {
      throw new Error(`${prefix} requires an "edit" object with a "command".`);
    }
  } else if (tool === 'cut_add_animation') {
    if (!nonEmptyStr(args.cut)) throw new Error(`${prefix} requires "cut".`);
    if (!nonEmptyStr(args.page)) throw new Error(`${prefix} requires "page".`);
  }
  return args;
}

/** Validates studio_batch arguments upfront before mutating any state. */
export function validateStudioBatchArgs(raw = {}) {
  if (!isPlainObject(raw)) {
    throw new Error('studio_batch expects an object with ops: [{ tool, args }].');
  }
  if (raw.atomic !== undefined && typeof raw.atomic !== 'boolean') {
    throw new Error('studio_batch "atomic" must be a boolean.');
  }
  if (raw.dry_run !== undefined && typeof raw.dry_run !== 'boolean') {
    throw new Error('studio_batch "dry_run" must be a boolean.');
  }
  const atomic = raw.atomic !== false;
  const dryRun = raw.dry_run === true;
  if (!Array.isArray(raw.ops) || raw.ops.length < 1) {
    throw new Error('studio_batch requires "ops": a non-empty array of 1 to 60 { tool, args } items.');
  }
  if (raw.ops.length > STUDIO_BATCH_MAX_OPS) {
    throw new Error(`studio_batch supports at most ${STUDIO_BATCH_MAX_OPS} operations per call (got ${raw.ops.length}).`);
  }

  const ops = raw.ops.map((entry, index) => {
    if (!isPlainObject(entry)) {
      throw new Error(`op #${index} must be a { tool, args } object.`);
    }
    const tool = nonEmptyStr(entry.tool);
    if (!tool) {
      throw new Error(`op #${index} is missing a "tool" name.`);
    }
    if (tool === 'studio_batch') {
      throw new Error(`op #${index}: studio_batch cannot be nested inside studio_batch.`);
    }
    if (BLOCKED_SET.has(tool)) {
      throw new Error(`${tool} starts generation/rendering and cannot run inside studio_batch; call it explicitly after reviewing the board.`);
    }
    if (tool.startsWith('studio3d_')) {
      throw new Error(`${tool} manages 3D Studio scenes separately and cannot run inside studio_batch; call ${tool} directly.`);
    }
    if (!ALLOWED_SET.has(tool)) {
      throw new Error(`op #${index}: "${tool}" is not allowed inside studio_batch.`);
    }
    const args = validateOpArgs(tool, entry.args, index);
    return { tool, args };
  });

  return { ops, atomic, dryRun };
}

function sceneFromShotRef(shotRef) {
  const m = /^([1-9]\d{0,3}[A-Z]?)\./i.exec(nonEmptyStr(shotRef));
  return m ? m[1].toUpperCase() : '';
}

function addUnique(list, value) {
  const text = nonEmptyStr(value);
  if (text && !list.includes(text)) list.push(text);
}

/** Converts any verbose per-op tool response into a compact ~15-25 token summary entry. */
export function compactBatchOpResult(index, tool, args = {}, raw = {}) {
  const scenes = [];
  const shots = [];
  const cuts = [];
  let id = '';
  let summary = '';

  if (tool === 'add_scene') {
    const sc = nonEmptyStr(raw.scene || args.scene);
    const firstShot = raw.first_shot?.shot || raw.first_shot?.id || (sc ? `${sc}.1` : '');
    id = sc || firstShot;
    summary = `Added scene ${sc || '?'} (${firstShot ? `shot ${firstShot}` : 'ready'})`;
    addUnique(scenes, sc);
    addUnique(shots, raw.first_shot?.shot || raw.first_shot?.id);
  } else if (tool === 'add_shot') {
    const shotNum = nonEmptyStr(raw.shot || raw.id);
    const sc = nonEmptyStr(raw.scene || args.scene || sceneFromShotRef(shotNum));
    id = shotNum || nonEmptyStr(raw.id);
    summary = `Added shot ${shotNum || id}${args.title ? ` "${String(args.title).slice(0, 32)}"` : ''}`;
    addUnique(scenes, sc);
    addUnique(shots, shotNum);
  } else if (tool === 'remove_shot') {
    const shotNum = nonEmptyStr(raw.removed || args.shot || raw.id || args.id);
    id = nonEmptyStr(raw.id || args.id || shotNum);
    summary = `Hidden shot ${shotNum || id}`;
    addUnique(scenes, sceneFromShotRef(shotNum));
    addUnique(shots, shotNum);
  } else if (tool === 'split_shot') {
    const parts = Array.isArray(raw.parts) ? raw.parts : [];
    id = nonEmptyStr(parts[0]?.id || args.id || args.shot);
    summary = parts.length === 2
      ? `Split into ${parts[0].id} (${parts[0].seconds}s) + ${parts[1].id} (${parts[1].seconds}s)`
      : `Split shot ${id}`;
    for (const p of parts) {
      addUnique(shots, p?.id);
      addUnique(scenes, sceneFromShotRef(p?.id));
    }
    if (!parts.length) addUnique(shots, id);
  } else if (tool === 'set_shot') {
    const shotNum = nonEmptyStr(raw.shot || args.shot || args.id);
    id = shotNum;
    const changed = Array.isArray(raw.changed) ? raw.changed : Object.keys(args.fields || {});
    const parts = [];
    if (changed.length) parts.push(`Set ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ` +${changed.length - 5}` : ''}`);
    if (args.route) parts.push(`route=${args.route}`);
    if (args.remake_reason) parts.push(`remake(${args.remake_what === 'video' ? 'video' : 'frames'})`);
    summary = parts.join('; ') || `Updated shot ${shotNum}`;
    addUnique(scenes, sceneFromShotRef(shotNum));
    addUnique(shots, shotNum);
  } else if (tool === 'set_shot_frames') {
    const shotNum = nonEmptyStr(raw.shot || args.shot || raw.id || args.id);
    id = nonEmptyStr(raw.id || shotNum);
    const kinds = ['start', 'end'].filter((k) => args[k] !== undefined);
    summary = `Set ${kinds.join('+') || 'frames'} frame(s) on ${shotNum}${raw.warning ? ' (no sheet yet)' : ''}`;
    addUnique(scenes, sceneFromShotRef(shotNum));
    addUnique(shots, shotNum);
  } else if (tool === 'set_shot_note') {
    if (raw.scene !== undefined || (args.scene !== undefined && args.id === undefined && args.shot === undefined)) {
      const sc = nonEmptyStr(raw.scene ?? args.scene);
      id = `scene:${sc}`;
      summary = `Set note on scene ${sc}`;
      addUnique(scenes, sc);
    } else {
      const shotNum = nonEmptyStr(raw.shot || args.shot || raw.id || args.id);
      id = nonEmptyStr(raw.id || shotNum);
      const bits = [];
      if (args.mark !== undefined) bits.push(`mark=${args.mark || '""'}`);
      if (args.note !== undefined) bits.push('note');
      summary = `Set ${bits.join(' & ') || 'note'} on ${shotNum}`;
      addUnique(scenes, sceneFromShotRef(shotNum));
      addUnique(shots, shotNum);
    }
  } else if (tool === 'set_character_voice') {
    id = nonEmptyStr(raw.character || args.name);
    summary = args.file ? `Voice clip set for ${id}` : `Cleared voice clip for ${id}`;
    for (const s of raw.shots_with_lines || []) {
      addUnique(shots, s);
      addUnique(scenes, sceneFromShotRef(s));
    }
  } else if (tool === 'set_character_sheet') {
    id = nonEmptyStr(raw.character || args.character || args.name);
    summary = raw.path ? `Character sheet set for ${id}` : `Cleared sheet for ${id}`;
  } else if (tool === 'set_place_picture') {
    id = nonEmptyStr(raw.place || args.place || args.location || args.scene);
    summary = raw.path ? `Place picture set for ${id}` : `Cleared place picture for ${id}`;
    for (const sc of raw.scenes || []) addUnique(scenes, sc);
  } else if (tool === 'set_picture_size') {
    const size = nonEmptyStr(raw.size || args.size);
    const shape = nonEmptyStr(raw.shape || args.shape);
    id = [size, shape].filter(Boolean).join('/');
    summary = `Picture ${[size, shape].filter(Boolean).join(' ')}`.trim();
  } else if (tool === 'set_made_with') {
    const sc = nonEmptyStr(args.scene);
    id = sc ? `scene:${sc}` : 'film';
    summary = raw.changed === false ? 'No maker changes' : `Updated made_with${sc ? ` (scene ${sc})` : ''}`;
    addUnique(scenes, sc);
  } else if (tool === 'add_narrator') {
    id = nonEmptyStr(raw.narrator || args.name);
    summary = `Added narrator ${id}`;
  } else if (tool === 'tag_narrator') {
    id = nonEmptyStr(raw.narrator?.name || args.name);
    summary = `Tagged narrator ${id}`;
  } else if (tool === 'cut_new') {
    id = nonEmptyStr(raw.cut || args.name);
    summary = `Created cut ${id}`;
    addUnique(cuts, id);
  } else if (tool === 'cut_edit') {
    id = nonEmptyStr(raw.cut || args.cut);
    const total = raw.total !== undefined ? ` (${raw.total}s)` : '';
    summary = `Edited cut ${id}${total}`;
    addUnique(cuts, id);
  } else if (tool === 'cut_add_animation') {
    id = nonEmptyStr(raw.cut || args.cut);
    const sec = raw.seconds !== undefined ? ` (${raw.seconds}s)` : '';
    summary = `Added animation to ${id}${sec}`;
    addUnique(cuts, id);
  }

  return {
    entry: { index, tool, ok: true, id, summary },
    scenes,
    shots,
    cuts,
  };
}

class BatchStepError extends Error {
  constructor(index, tool, cause) {
    super(String(cause?.message || cause || 'Operation failed.'));
    this.index = index;
    this.tool = tool;
    this.cause = cause;
  }
}

async function captureFileSnapshot(file) {
  try {
    const bytes = await readFile(file);
    return { file, existed: true, bytes };
  } catch (error) {
    if (error?.code === 'ENOENT') return { file, existed: false, bytes: null };
    throw error;
  }
}

async function restoreFileSnapshots(snapshots) {
  for (const snap of snapshots) {
    if (snap.existed) {
      await atomicWrite(snap.file, snap.bytes, { backup: false });
    } else {
      await rm(snap.file, { force: true }).catch(() => {});
    }
  }
}

async function listDirNames(dir) {
  try {
    return new Set(await readdir(dir));
  } catch {
    return new Set();
  }
}

function makeNarratorInput(args = {}) {
  const gender = args.gender === 'woman' || args.gender === 'f'
    ? 'f'
    : args.gender === 'man' || args.gender === 'm'
      ? 'm'
      : '';
  const tags = Object.fromEntries([
    ['gender', gender || undefined],
    ['age', args.age],
    ['tones', args.tones],
    ['suits', args.suits],
    ['languages', args.languages],
  ].filter(([, v]) => v !== undefined));
  return {
    name: args.name,
    gender,
    calm: args.sample,
    calmText: args.sample_words,
    tense: args.tense_sample || '',
    tenseText: args.tense_words || '',
    telugu: !!args.reads_telugu,
    ...tags,
  };
}

async function validateNarratorDryRun(tool, args, soundDir, stagedNarrators) {
  if (!soundDir) {
    throw new Error('Studio has no sound folder yet. Open Sound in Studio once and choose where to keep sounds.');
  }
  if (tool === 'add_narrator') {
    const mapped = makeNarratorInput(args);
    const asked = checkNarrator(mapped);
    if (stagedNarrators.some((n) => n.name.toLowerCase() === asked.name.toLowerCase())) {
      throw new Error(`There is already a narrator called ${asked.name}. Choose another name.`);
    }
    for (const [label, file] of [['calm', asked.calm], ...(asked.tense ? [['tense', asked.tense]] : [])]) {
      if (!path.isAbsolute(file) || !SOUND_EXTS.has(path.extname(file).toLowerCase())) {
        throw new Error(`The ${label} clip must be a full path to a WAV, MP3, FLAC, M4A or OGG file.`);
      }
      const info = await stat(file).catch(() => null);
      if (!info?.isFile()) {
        throw new Error(`The ${label} clip could not be found: ${file}`);
      }
    }
    stagedNarrators.push({
      name: asked.name,
      gender: asked.gender,
      age: asked.age || '',
      tones: asked.tones || [],
      suits: asked.suits || [],
      languages: asked.languages || [],
      calm: asked.calm,
      tense: asked.tense || '',
      telugu: !!asked.telugu,
    });
    return {
      saved: true,
      dry_run: true,
      narrator: asked.name,
      narrators: stagedNarrators.map((n) => n.name),
    };
  }
  if (tool === 'tag_narrator') {
    const wanted = nonEmptyStr(args.name).toLowerCase();
    const at = stagedNarrators.findIndex((n) => n.name.toLowerCase() === wanted);
    if (at < 0) {
      throw new Error(stagedNarrators.length
        ? `There is no narrator called "${args.name}". Saved narrators: ${stagedNarrators.map((n) => n.name).join(', ')}.`
        : 'No narrator is saved yet.');
    }
    const rawTags = {};
    if (args.gender !== undefined) {
      const g = args.gender === 'woman' || args.gender === 'f' ? 'f' : args.gender === 'man' || args.gender === 'm' ? 'm' : String(args.gender);
      if (!['m', 'f'].includes(g)) throw new Error('gender is m (a man) or f (a woman).');
      rawTags.gender = g;
    }
    for (const k of ['age', 'tones', 'suits', 'languages']) {
      if (args[k] !== undefined) rawTags[k] = args[k];
    }
    const next = { ...stagedNarrators[at], ...cleanVoiceTags({ ...stagedNarrators[at], ...rawTags }), ...(rawTags.gender ? { gender: rawTags.gender } : {}) };
    stagedNarrators[at] = next;
    return { saved: true, dry_run: true, narrator: { name: next.name } };
  }
  throw new Error(`Unsupported sound dry-run op: ${tool}`);
}

/**
 * Executes a validated `studio_batch` payload atomically against Studio's open film, cuts, and sound library.
 * Captures pre-batch snapshots, stages board and cut mutations in memory for 1 disk flush + 1 restore point + 1 UI refresh,
 * and rolls back immediately if any op fails when atomic !== false.
 */
export async function executeStudioBatch(rawArgs = {}, env = {}) {
  const { ops, atomic, dryRun } = validateStudioBatchArgs(rawArgs);
  const filmRoot = String(env.filmRoot?.() || '');
  const cutToolsInst = env.cutTools ? await env.cutTools() : null;
  const hasSoundOps = ops.some((o) => SOUND_OPS.has(o.tool));
  const needsSoundDir = hasSoundOps || ops.some((o) => o.tool === 'set_made_with' && o.args.narrator);
  const soundDir = needsSoundDir && env.soundFolder ? String((await env.soundFolder()) || '') : '';

  // Seed in-memory narrators list for dry_run chaining (add_narrator -> tag_narrator -> set_made_with).
  let stagedNarrators = null;
  if (dryRun && needsSoundDir && soundDir) {
    try {
      stagedNarrators = (await readNarrators(soundDir)).narrators;
    } catch {
      stagedNarrators = [];
    }
  }

  // Capture disk snapshots before mutating when !dryRun.
  const snapshots = [];
  const seenSnapFiles = new Set();
  const trackSnapshot = async (file) => {
    const abs = path.resolve(String(file));
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
    if (seenSnapFiles.has(key)) return;
    seenSnapFiles.add(key);
    snapshots.push(await captureFileSnapshot(abs));
  };

  let existingNarratorDirs = new Set();
  const narratorsBaseDir = soundDir ? path.join(soundDir, 'narrators') : '';
  if (!dryRun) {
    if (filmRoot) {
      await trackSnapshot(path.join(filmRoot, DETAILS_FILE));
      await trackSnapshot(path.join(filmRoot, NOTES_FILE));
      await trackSnapshot(path.join(filmRoot, EXPORT_FILE));
    }
    if (cutToolsInst?.resolveCutFile) {
      for (const op of ops) {
        if (!CUT_OPS.has(op.tool)) continue;
        const ref = op.tool === 'cut_new' ? op.args.name : op.args.cut;
        try {
          const cutPath = await cutToolsInst.resolveCutFile(ref);
          if (cutPath) await trackSnapshot(cutPath);
        } catch {
          // Invalid cut ref will be caught during execution with its clear tool error.
        }
      }
    }
    if (hasSoundOps && soundDir) {
      await trackSnapshot(path.join(soundDir, NARRATORS_FILE));
      existingNarratorDirs = await listDirNames(narratorsBaseDir);
    }
  }

  const copiedFiles = [];
  const results = [];
  const changedScenes = [];
  const changedShots = [];
  const changedCuts = [];
  let ranFilmOps = false;
  let ranSoundOps = false;
  let failedCount = 0;
  let firstFail = null;

  const runWithFilmTx = (task) => (
    filmRoot
      ? withFilmBoardTransaction(filmRoot, { dryRun, portable: true }, task)
      : task(null)
  );
  const runWithCutTx = (task) => (
    cutToolsInst?.withTransaction
      ? cutToolsInst.withTransaction({ dryRun }, task)
      : task(null)
  );

  let filmTxMeta = null;
  try {
    await runWithFilmTx(async (filmTx) => {
      filmTxMeta = filmTx;
      await runWithCutTx(async () => {
        for (let index = 0; index < ops.length; index += 1) {
          const { tool, args } = ops[index];
          try {
            let raw;
            if (dryRun && SOUND_OPS.has(tool)) {
              raw = await validateNarratorDryRun(tool, args, soundDir, stagedNarrators || []);
            } else {
              raw = await env.runTool(tool, args, {
                batch: true,
                dryRun,
                onCopied: (target) => {
                  if (target) copiedFiles.push(target);
                },
                narrators: dryRun ? stagedNarrators : null,
              });
            }
            if (FILM_OPS.has(tool)) ranFilmOps = true;
            if (SOUND_OPS.has(tool)) ranSoundOps = true;
            const compact = compactBatchOpResult(index, tool, args, raw);
            results.push(compact.entry);
            for (const sc of compact.scenes) addUnique(changedScenes, sc);
            for (const sh of compact.shots) addUnique(changedShots, sh);
            for (const ct of compact.cuts) addUnique(changedCuts, ct);
          } catch (error) {
            if (atomic) throw new BatchStepError(index, tool, error);
            failedCount += 1;
            const errMsg = String(error?.message || error || 'Operation failed.');
            if (!firstFail) firstFail = { index, tool, error: errMsg };
            results.push({ index, tool, ok: false, id: '', error: errMsg });
          }
        }
      });
    });
  } catch (error) {
    if (!dryRun) {
      for (const file of copiedFiles) {
        await rm(file, { force: true }).catch(() => {});
      }
      if (hasSoundOps && narratorsBaseDir) {
        const afterDirs = await listDirNames(narratorsBaseDir);
        for (const name of afterDirs) {
          if (!existingNarratorDirs.has(name)) {
            await rm(path.join(narratorsBaseDir, name), { recursive: true, force: true }).catch(() => {});
          }
        }
      }
      await restoreFileSnapshots(snapshots);
      if (filmRoot) await dropBoardIndex(filmRoot).catch(() => {});
      if (ranSoundOps) env.onSoundRefresh?.();
    }

    if (error instanceof BatchStepError) {
      return {
        ok: false,
        execution_mode: 'native-atomic',
        dry_run: dryRun,
        failed_index: error.index,
        failed_tool: error.tool,
        error: error.message,
        rolled_back: !dryRun,
      };
    }
    throw error;
  }

  // Record a single unified storyboard undo step once the batch commits cleanly.
  if (!dryRun && filmRoot && filmTxMeta?.detailsDirty && filmTxMeta.initialDetails && env.boardUndo) {
    try {
      const history = await env.boardUndo();
      history?.record?.(
        filmRoot,
        filmTxMeta.initialDetails,
        filmTxMeta.details,
        `batch (${results.filter((r) => r.ok).length} ops)`,
      );
    } catch {
      // Undo history failure never fails an already-committed save.
    }
  }

  if (!dryRun) {
    if (ranFilmOps) env.onFilmRefresh?.();
  }

  const appliedCount = results.filter((r) => r.ok).length;
  return {
    ok: failedCount === 0,
    execution_mode: 'native-atomic',
    dry_run: dryRun,
    applied_count: appliedCount,
    ...(failedCount ? {
      failed_count: failedCount,
      failed_index: firstFail.index,
      failed_tool: firstFail.tool,
      error: firstFail.error,
      rolled_back: false,
    } : {}),
    changed_scenes: changedScenes,
    changed_shots: changedShots,
    ...(changedCuts.length ? { changed_cuts: changedCuts } : {}),
    results,
  };
}
