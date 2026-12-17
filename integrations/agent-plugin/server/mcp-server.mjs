#!/usr/bin/env node
// AnythingO Studio's MCP plugin for AI coding agents and MCP clients. Talks to them over stdin and stdout (MCP), and
// passes requests to the Studio open on this PC. It has no other way in, and needs nothing installed besides Node.
import { readFileSync, realpathSync } from 'node:fs';
import { readFile, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { TOOLS, STUDIO_BATCH_MAX_OPS, STUDIO_BATCH_ALLOWED_TOOLS, STUDIO_BATCH_BLOCKED_TOOLS } from './tools.mjs';
import { GUIDE, INSTRUCTIONS } from './studio-guide.mjs';

const CLIENTS_LIST = JSON.parse(readFileSync(new URL('./clients.json', import.meta.url), 'utf8'));
const NAMES = Object.fromEntries(CLIENTS_LIST.map((c) => [c.id, c.name]));
const VALID_CLIENTS = new Set([...Object.keys(NAMES), 'chat']);

const dataFolder = process.env.ANYTHINGO_DATA_DIR || join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'AnythingOFlow');
// #240: Studio also writes its connection file here, in the home folder, which Windows never redirects. The Claude desktop
// app is an MSIX package: what it starts sees %APPDATA% merged with the package's own cache, where an old copy wins.
const spareFolder = process.env.ANYTHINGO_SPARE_DIR || join(homedir(), '.anythingo');
// Which AI this copy serves, from its setup command, so Studio can keep a separate switch for each.
const at = process.argv.indexOf('--client');
const CLIENT = at >= 0 && VALID_CLIENTS.has(process.argv[at + 1]) ? process.argv[at + 1] : '';

async function reportFromDisk() {
  const { root } = JSON.parse(await readFile(join(dataFolder, 'overnight-film.json'), 'utf8'));
  const state = JSON.parse(await readFile(join(root, 'flows-overnight.json'), 'utf8'));
  // B11 (Sky night run): with Studio closed nothing runs, even when the file still says active. Say so in plain words.
  const words = state.active ? 'Studio is closed, so this night is not running: it stopped before the end. Open Studio from the desktop icon and press Carry on to finish it.' : state.report?.stopped ? 'This night was stopped before the end. Studio is closed.' : 'Studio is closed. This is the last night\'s report.';
  return { film: root, studio_closed: true, active: !!state.active, running: false, words, report: state.report || null };
}

// 16 Nov 2026: the plugin said "not open, or its plugin switch is off" whenever Studio did not answer in 30 seconds, even
// with Studio open and the switch on (a busy night run, a long list_shots). Now it says what really happened: no
// connection file, switch off, Studio not running (a file left from an earlier run), or open but busy. It tries again
// once after reading the connection file afresh, in case Studio has just restarted on a new port.
const TIMEOUT_MS = Number(process.env.ANYTHINGO_TOOL_TIMEOUT_MS) || 180000;
const isPidDead = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error?.code === 'ESRCH';
  }
};

/** Offline film_plan_format helper working in both source repo and installed resources/agent-plugin/. */
async function offlineFilmPlanFormat(recipe = '') {
  const [{ outlineMessages, sceneMessages }, { RECIPES, addRules }] = await Promise.all([
    import('../../../src/film-plan.mjs').catch(() => import('../../app/src/film-plan.mjs')),
    import('../../../src/recipes.mjs').catch(() => import('../../app/src/recipes.mjs')),
  ]);
  const outline = { scenes: [{ title: 'Example', description: '' }], characters: [], places: [], objects: [] };
  const [outlineSystem] = addRules(outlineMessages({ name: 'Your film', script: 'SCENE 1: Example', minutes: 1 }), String(recipe || ''));
  const [shotSystem] = addRules(sceneMessages(outline, 0, { name: 'Your film', shots: 5 }), String(recipe || ''));
  return {
    how: 'Call create_film with name, script, recipe if any, and plan. plan has the fields from "outline", and each item in plan.scenes also has "shots", written as in "shots". Write as many scenes and shots as the film needs: the numbers in the examples are only examples.',
    recipes: RECIPES.map(({ id, name, minutes, hint, rules, stops }) => ({ id, name, minutes, hint, rules, stops })),
    outline: outlineSystem.content,
    shots: shotSystem.content,
  };
}

/** Every connection file found, newest first, pruning dead-PID crash leftovers automatically. */
async function readLinks() {
  const found = [];
  for (const place of [spareFolder, dataFolder]) {
    const file = join(place, 'agent-bridge.json');
    try {
      const link = JSON.parse(await readFile(file, 'utf8'));
      if (Number.isInteger(link?.pid) && link.pid > 0 && isPidDead(link.pid)) {
        await unlink(file).catch(() => {});
        continue;
      }
      if (Number.isInteger(link?.port) && link.port > 0 && !found.some((other) => other.port === link.port && other.token === link.token)) found.push({ ...link, file });
    } catch { /* Not there. */ }
  }
  return found.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
}
async function switchOn() {
  for (const place of [spareFolder, dataFolder]) {
    try { const saved = JSON.parse(await readFile(join(place, 'agent-bridge-settings.json'), 'utf8')); return saved.clients ? saved.clients[CLIENT] === true : saved.enabled === true; } catch { /* Try the next place. */ }
  }
  return null;
}
async function readStudio3dWrite() {
  for (const place of [spareFolder, dataFolder]) {
    try {
      const saved = JSON.parse(await readFile(join(place, 'agent-bridge-settings.json'), 'utf8'));
      return Boolean(saved?.studio3dWrite);
    } catch { /* Try the next place. */ }
  }
  return false;
}
/** Why Studio could not be reached, in plain words, and what to do. */
export async function whyNoAnswer(kind, { link, on, tried = link ? [link] : [] } = {}) {
  const name = NAMES[CLIENT] || 'this AI';
  if (kind === 'busy') return `AnythingO Studio is open and its plugin is on, but it did not answer within ${Math.round(TIMEOUT_MS / 1000)} seconds, probably because it is busy (a night run or a big film). Nothing is wrong with the plugin: try again in a minute.`;
  if (CLIENT !== 'chat' && on === false) return `The ${name} switch is off in AnythingO Studio. Open Studio, click Plugins, choose ${name}, and press Install.`;
  if (!tried.length) return 'AnythingO Studio is not open (its plugin connection file is missing). Open Studio from the desktop icon; the plugin works as soon as it is open.';
  const where = tried.map((one) => `port ${one.port}${one.file ? ` in ${one.file}` : ''}`).join(', and ');
  return `The connection file is stale: nothing answered on ${where} (a file left from an earlier run). Open Studio from the desktop icon, or if it is open, close it and open it again so it writes a fresh one.`;
}

async function callStudio(link, name, args) {
  const token = CLIENT === 'chat' ? process.env.ANYTHINGO_CHAT_TOKEN || '' : link.token;
  try {
    return { res: await fetch(`http://127.0.0.1:${link.port}/tool`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-AnythingO-Client': CLIENT }, body: JSON.stringify({ name, args }), signal: AbortSignal.timeout(TIMEOUT_MS) }) };
  } catch (error) { return { failed: error?.name === 'TimeoutError' || error?.cause?.name === 'TimeoutError' ? 'busy' : 'closed' }; }
}

async function askStudio(name, args) {
  // Try every connection file, newest first, until one answers. A file whose port is closed, or that another program
  // answers with a wrong secret, is stale. Read them again once at the end, in case Studio has just restarted.
  const tried = []; let got = { failed: 'closed' }; let refused = null;
  for (let round = 0; round < 2 && got.failed === 'closed'; round += 1) {
    for (const link of await readLinks()) {
      if (tried.some((one) => one.port === link.port && one.token === link.token)) continue;
      tried.push(link);
      got = await callStudio(link, name, args);
      if (got.res?.status === 401) { refused = got; got = { failed: 'closed' }; }
      if (got.failed !== 'closed') break;
    }
  }
  if (!got.res && got.failed === 'closed' && refused) got = refused; // Nothing better answered: say what that one said.
  if (!got.res) {
    // The report is a file, so it can still be read after a restart with Studio closed.
    if (got.failed === 'closed' && name === 'read_morning_report') { try { return await reportFromDisk(); } catch { /* Say how to open Studio instead. */ } }
    // studio_status answers even with Studio closed, so an agent can tell the person exactly what to do.
    const on = await switchOn();
    const words = await whyNoAnswer(got.failed, { link: tried[0], on, tried });
    if (name === 'studio_status') return { studio_open: got.failed === 'busy', plugin_reachable: false, switch_on: on, connection_file_stale: got.failed === 'closed' && tried.length > 0, tried: tried.map(({ file, port }) => ({ file, port })), words };
    throw new Error(words);
  }
  const { res } = got;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Studio could not do that.');
  if (name === 'studio_status' && body.result && typeof body.result === 'object') return { studio_open: true, plugin_reachable: true, switch_on: CLIENT === 'chat' ? null : true, ...body.result };
  return body.result;
}

const STUDIO_BATCH_ALLOWED_SET = new Set(STUDIO_BATCH_ALLOWED_TOOLS);
const STUDIO_BATCH_BLOCKED_SET = new Set(STUDIO_BATCH_BLOCKED_TOOLS);
const VALID_BATCH_MARKS = new Set(['OK', 'REDO', 'TODO', 'CUT', '']);
const isPlainObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonEmpty = (v) => String(v ?? '').trim();

function validateBatchOpArgs(tool, rawArgs, index) {
  const prefix = `op #${index} (${tool})`;
  if (rawArgs !== undefined && !isPlainObj(rawArgs)) throw new Error(`${prefix}: args must be an object.`);
  const args = rawArgs || {};
  const needShot = () => { if (!nonEmpty(args.id) && !nonEmpty(args.shot)) throw new Error(`${prefix} requires "id" or "shot".`); };
  if (tool === 'add_scene') {
    if (!nonEmpty(args.title)) throw new Error(`${prefix} requires a non-empty "title".`);
  } else if (tool === 'add_shot') {
    if (!nonEmpty(args.scene)) throw new Error(`${prefix} requires "scene".`);
    if (!nonEmpty(args.title)) throw new Error(`${prefix} requires a non-empty "title".`);
  } else if (tool === 'remove_shot' || tool === 'split_shot') {
    needShot();
  } else if (tool === 'set_shot') {
    needShot();
    if (args.fields !== undefined && !isPlainObj(args.fields)) throw new Error(`${prefix}: "fields" must be an object.`);
    if (args.fields && Object.hasOwn(args.fields, 'title') && !nonEmpty(args.fields.title)) throw new Error(`${prefix}: fields.title cannot be empty.`);
    const hasUpdate = (args.fields && Object.keys(args.fields).length > 0) || args.route !== undefined || args.layout_pictures !== undefined || args.remake_reason !== undefined || args.edit_only !== undefined;
    if (!hasUpdate) throw new Error(`${prefix} requires fields, route, layout_pictures, remake_reason, or edit_only.`);
  } else if (tool === 'set_shot_frames') {
    needShot();
    if (args.start === undefined && args.end === undefined) throw new Error(`${prefix} requires "start", "end", or both.`);
    if (args.keep_end !== undefined && typeof args.keep_end !== 'boolean') throw new Error(`${prefix}: keep_end must be a boolean.`);
  } else if (tool === 'set_shot_note') {
    if (args.mark !== undefined && !VALID_BATCH_MARKS.has(args.mark)) throw new Error(`${prefix}: mark must be one of OK, REDO, TODO, CUT, or "".`);
    if (args.scene !== undefined && args.id === undefined && args.shot === undefined) {
      if (!nonEmpty(args.scene)) throw new Error(`${prefix}: "scene" cannot be empty.`);
      if (args.note === undefined) throw new Error(`${prefix} requires "note" when targeting a scene.`);
    } else {
      needShot();
      if (args.note === undefined && args.mark === undefined) throw new Error(`${prefix} requires "note", "mark", or both.`);
    }
  } else if (tool === 'set_character_voice') {
    if (!nonEmpty(args.name)) throw new Error(`${prefix} requires "name".`);
    if (typeof args.file !== 'string') throw new Error(`${prefix} requires string "file" (or "" to clear).`);
  } else if (tool === 'set_character_sheet') {
    if (!nonEmpty(args.character) && !nonEmpty(args.name)) throw new Error(`${prefix} requires "character".`);
    if (typeof args.path !== 'string') throw new Error(`${prefix} requires string "path" (or "" to clear).`);
  } else if (tool === 'set_place_picture') {
    if (!nonEmpty(args.place) && !nonEmpty(args.location) && !nonEmpty(args.scene)) throw new Error(`${prefix} requires "place".`);
    if (typeof args.path !== 'string') throw new Error(`${prefix} requires string "path" (or "" to clear).`);
  } else if (tool === 'set_picture_size') {
    if (args.size === undefined && args.shape === undefined) throw new Error(`${prefix} requires "size", "shape", or both.`);
    if (args.size !== undefined && !['fast', 'best'].includes(String(args.size))) throw new Error(`${prefix}: size must be "fast" or "best".`);
    if (args.shape !== undefined && !['wide', 'tall'].includes(String(args.shape))) throw new Error(`${prefix}: shape must be "wide" or "tall".`);
  } else if (tool === 'set_made_with') {
    if (args.h3 !== undefined && typeof args.h3 !== 'boolean') throw new Error(`${prefix}: h3 must be a boolean.`);
    if (args.frames !== undefined && !['auto', 'both', 'given'].includes(String(args.frames))) throw new Error(`${prefix}: frames must be "auto", "both", or "given".`);
    if (args.image !== undefined && !['local-qwen-2512', 'local-qwen', 'auto'].includes(String(args.image))) throw new Error(`${prefix}: image must be "local-qwen-2512", "local-qwen", or "auto".`);
    if (args.video !== undefined && !['local-wan', 'auto'].includes(String(args.video))) throw new Error(`${prefix}: video must be "local-wan" or "auto".`);
    if (args.slow_motion !== undefined && ![1, 2, 4].includes(Number(args.slow_motion))) throw new Error(`${prefix}: slow_motion must be 1, 2, or 4.`);
  } else if (tool === 'add_narrator') {
    if (!nonEmpty(args.name)) throw new Error(`${prefix} requires "name".`);
    if (!['man', 'woman', 'm', 'f'].includes(String(args.gender || '').toLowerCase())) throw new Error(`${prefix}: gender must be "man" or "woman".`);
    if (!nonEmpty(args.sample)) throw new Error(`${prefix} requires "sample".`);
    if (!nonEmpty(args.sample_words)) throw new Error(`${prefix} requires "sample_words".`);
  } else if (tool === 'tag_narrator') {
    if (!nonEmpty(args.name)) throw new Error(`${prefix} requires "name".`);
    if (!['gender', 'age', 'tones', 'suits', 'languages'].some((k) => args[k] !== undefined)) throw new Error(`${prefix} requires at least one of gender, age, tones, suits, languages.`);
  } else if (tool === 'cut_new') {
    if (!nonEmpty(args.name)) throw new Error(`${prefix} requires "name".`);
  } else if (tool === 'cut_edit') {
    if (!nonEmpty(args.cut)) throw new Error(`${prefix} requires "cut".`);
    if (!isPlainObj(args.edit) || !nonEmpty(args.edit.command)) throw new Error(`${prefix} requires an "edit" object with a "command".`);
  } else if (tool === 'cut_add_animation') {
    if (!nonEmpty(args.cut)) throw new Error(`${prefix} requires "cut".`);
    if (!nonEmpty(args.page)) throw new Error(`${prefix} requires "page".`);
  }
  return args;
}

/** Validates studio_batch args upfront before talking to Studio. */
export function validateStudioBatchArgs(raw = {}) {
  if (!isPlainObj(raw)) throw new Error('studio_batch expects an object with ops: [{ tool, args }].');
  if (raw.atomic !== undefined && typeof raw.atomic !== 'boolean') throw new Error('studio_batch "atomic" must be a boolean.');
  if (raw.dry_run !== undefined && typeof raw.dry_run !== 'boolean') throw new Error('studio_batch "dry_run" must be a boolean.');
  const atomic = raw.atomic !== false;
  const dryRun = raw.dry_run === true;
  if (!Array.isArray(raw.ops) || raw.ops.length < 1) throw new Error('studio_batch requires "ops": a non-empty array of 1 to 60 { tool, args } items.');
  if (raw.ops.length > STUDIO_BATCH_MAX_OPS) throw new Error(`studio_batch supports at most ${STUDIO_BATCH_MAX_OPS} operations per call (got ${raw.ops.length}).`);
  const ops = raw.ops.map((entry, index) => {
    if (!isPlainObj(entry)) throw new Error(`op #${index} must be a { tool, args } object.`);
    const tool = nonEmpty(entry.tool);
    if (!tool) throw new Error(`op #${index} is missing a "tool" name.`);
    if (tool === 'studio_batch') throw new Error(`op #${index}: studio_batch cannot be nested inside studio_batch.`);
    if (STUDIO_BATCH_BLOCKED_SET.has(tool)) throw new Error(`${tool} starts generation/rendering and cannot run inside studio_batch; call it explicitly after reviewing the board.`);
    if (tool.startsWith('studio3d_')) throw new Error(`${tool} manages 3D Studio scenes separately and cannot run inside studio_batch; call ${tool} directly.`);
    if (!STUDIO_BATCH_ALLOWED_SET.has(tool)) throw new Error(`op #${index}: "${tool}" is not allowed inside studio_batch.`);
    return { tool, args: validateBatchOpArgs(tool, entry.args, index) };
  });
  return { ops, atomic, dryRun };
}

const scenePrefix = (ref) => (/^([1-9]\d{0,3}[A-Z]?)\./i.exec(nonEmpty(ref))?.[1] || '').toUpperCase();
const addUnique = (list, val) => { const s = nonEmpty(val); if (s && !list.includes(s)) list.push(s); };

/** Compacts any individual tool response into { entry: { index, tool, ok, id, summary }, scenes, shots, cuts }. */
export function compactBatchOpResult(index, tool, args = {}, raw = {}) {
  const scenes = []; const shots = []; const cuts = [];
  let id = ''; let summary = '';
  if (tool === 'add_scene') {
    const sc = nonEmpty(raw.scene || args.scene);
    const first = raw.first_shot?.shot || raw.first_shot?.id || (sc ? `${sc}.1` : '');
    id = sc || first;
    summary = `Added scene ${sc || '?'} (${first ? `shot ${first}` : 'ready'})`;
    addUnique(scenes, sc); addUnique(shots, raw.first_shot?.shot || raw.first_shot?.id);
  } else if (tool === 'add_shot') {
    const shotNum = nonEmpty(raw.shot || raw.id);
    id = shotNum || nonEmpty(raw.id);
    summary = `Added shot ${shotNum || id}${args.title ? ` "${String(args.title).slice(0, 32)}"` : ''}`;
    addUnique(scenes, nonEmpty(raw.scene || args.scene || scenePrefix(shotNum))); addUnique(shots, shotNum);
  } else if (tool === 'remove_shot') {
    const shotNum = nonEmpty(raw.removed || args.shot || raw.id || args.id);
    id = nonEmpty(raw.id || args.id || shotNum);
    summary = `Hidden shot ${shotNum || id}`;
    addUnique(scenes, scenePrefix(shotNum)); addUnique(shots, shotNum);
  } else if (tool === 'split_shot') {
    const parts = Array.isArray(raw.parts) ? raw.parts : [];
    id = nonEmpty(parts[0]?.id || args.id || args.shot);
    summary = parts.length === 2 ? `Split into ${parts[0].id} (${parts[0].seconds}s) + ${parts[1].id} (${parts[1].seconds}s)` : `Split shot ${id}`;
    for (const p of parts) { addUnique(shots, p?.id); addUnique(scenes, scenePrefix(p?.id)); }
    if (!parts.length) addUnique(shots, id);
  } else if (tool === 'set_shot') {
    const shotNum = nonEmpty(raw.shot || args.shot || args.id);
    id = shotNum;
    const changed = Array.isArray(raw.changed) ? raw.changed : Object.keys(args.fields || {});
    const parts = [];
    if (changed.length) parts.push(`Set ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ` +${changed.length - 5}` : ''}`);
    if (args.route) parts.push(`route=${args.route}`);
    if (args.remake_reason) parts.push(`remake(${args.remake_what === 'video' ? 'video' : 'frames'})`);
    summary = parts.join('; ') || `Updated shot ${shotNum}`;
    addUnique(scenes, scenePrefix(shotNum)); addUnique(shots, shotNum);
  } else if (tool === 'set_shot_frames') {
    const shotNum = nonEmpty(raw.shot || args.shot || args.id || args.id);
    id = nonEmpty(raw.id || shotNum);
    const kinds = ['start', 'end'].filter((k) => args[k] !== undefined);
    summary = `Set ${kinds.join('+') || 'frames'} frame(s) on ${shotNum}${raw.warning ? ' (no sheet yet)' : ''}`;
    addUnique(scenes, scenePrefix(shotNum)); addUnique(shots, shotNum);
  } else if (tool === 'set_shot_note') {
    if (raw.scene !== undefined || (args.scene !== undefined && args.id === undefined && args.shot === undefined)) {
      const sc = nonEmpty(raw.scene ?? args.scene);
      id = `scene:${sc}`; summary = `Set note on scene ${sc}`; addUnique(scenes, sc);
    } else {
      const shotNum = nonEmpty(raw.shot || args.shot || args.id || args.id);
      id = nonEmpty(raw.id || shotNum);
      const bits = [];
      if (args.mark !== undefined) bits.push(`mark=${args.mark || '""'}`);
      if (args.note !== undefined) bits.push('note');
      summary = `Set ${bits.join(' & ') || 'note'} on ${shotNum}`;
      addUnique(scenes, scenePrefix(shotNum)); addUnique(shots, shotNum);
    }
  } else if (tool === 'set_character_voice') {
    id = nonEmpty(raw.character || args.name);
    summary = args.file ? `Voice clip set for ${id}` : `Cleared voice clip for ${id}`;
    for (const s of raw.shots_with_lines || []) { addUnique(shots, s); addUnique(scenes, scenePrefix(s)); }
  } else if (tool === 'set_character_sheet') {
    id = nonEmpty(raw.character || args.character || args.name);
    summary = raw.path ? `Character sheet set for ${id}` : `Cleared sheet for ${id}`;
  } else if (tool === 'set_place_picture') {
    id = nonEmpty(raw.place || args.place || args.location || args.scene);
    summary = raw.path ? `Place picture set for ${id}` : `Cleared place picture for ${id}`;
    for (const sc of raw.scenes || []) addUnique(scenes, sc);
  } else if (tool === 'set_picture_size') {
    const size = nonEmpty(raw.size || args.size); const shape = nonEmpty(raw.shape || args.shape);
    id = [size, shape].filter(Boolean).join('/'); summary = `Picture ${[size, shape].filter(Boolean).join(' ')}`.trim();
  } else if (tool === 'set_made_with') {
    const sc = nonEmpty(args.scene); id = sc ? `scene:${sc}` : 'film';
    summary = raw.changed === false ? 'No maker changes' : `Updated made_with${sc ? ` (scene ${sc})` : ''}`;
    addUnique(scenes, sc);
  } else if (tool === 'add_narrator') {
    id = nonEmpty(raw.narrator || args.name); summary = `Added narrator ${id}`;
  } else if (tool === 'tag_narrator') {
    id = nonEmpty(raw.narrator?.name || args.name); summary = `Tagged narrator ${id}`;
  } else if (tool === 'cut_new') {
    id = nonEmpty(raw.cut || args.name); summary = `Created cut ${id}`; addUnique(cuts, id);
  } else if (tool === 'cut_edit') {
    id = nonEmpty(raw.cut || args.cut); summary = `Edited cut ${id}${raw.total !== undefined ? ` (${raw.total}s)` : ''}`; addUnique(cuts, id);
  } else if (tool === 'cut_add_animation') {
    id = nonEmpty(raw.cut || args.cut); summary = `Added animation to ${id}${raw.seconds !== undefined ? ` (${raw.seconds}s)` : ''}`; addUnique(cuts, id);
  }
  return { entry: { index, tool, ok: true, id, summary }, scenes, shots, cuts };
}

/** True only when a packaged Studio binary doesn't implement native studio_batch yet. */
export function isUnknownStudioBatchToolError(error) {
  const msg = String(error?.message || error || '');
  return /there is no tool called\s+studio_batch\b|unknown(?:\s+agent)?\s+tool\s+studio_batch\b/i.test(msg);
}

/**
 * Validates studio_batch args upfront, calls Studio's native atomic studio_batch first,
 * and falls back ONLY on unknown-tool errors (older packaged Studio builds) to sequential
 * askStudio calls with compact result aggregation.
 */
export async function executeStudioBatch(rawArgs = {}, { ask = askStudio } = {}) {
  const { ops, atomic, dryRun } = validateStudioBatchArgs(rawArgs);
  try {
    const result = await ask('studio_batch', { ops, atomic, dry_run: dryRun });
    if (result && typeof result === 'object' && !result.execution_mode) {
      return { ...result, execution_mode: 'native-atomic' };
    }
    return result;
  } catch (error) {
    if (!isUnknownStudioBatchToolError(error)) throw error;
  }

  // Legacy Studio fallback: dry_run validates upfront without mutating Studio over /tool.
  if (dryRun) {
    const scenes = []; const shots = []; const cuts = [];
    const results = ops.map((op, index) => {
      const compact = compactBatchOpResult(index, op.tool, op.args, {});
      for (const sc of compact.scenes) addUnique(scenes, sc);
      for (const sh of compact.shots) addUnique(shots, sh);
      for (const ct of compact.cuts) addUnique(cuts, ct);
      return { ...compact.entry, summary: `Validated ${op.tool} (dry-run schema check)` };
    });
    return {
      ok: true,
      execution_mode: 'bridge-sequential-fallback',
      dry_run: true,
      applied_count: results.length,
      changed_scenes: scenes,
      changed_shots: shots,
      ...(cuts.length ? { changed_cuts: cuts } : {}),
      results,
    };
  }

  const results = []; const changedScenes = []; const changedShots = []; const changedCuts = [];
  let failedCount = 0; let firstFail = null;
  for (let index = 0; index < ops.length; index += 1) {
    const { tool, args } = ops[index];
    try {
      const raw = await ask(tool, args);
      const compact = compactBatchOpResult(index, tool, args, raw);
      results.push(compact.entry);
      for (const sc of compact.scenes) addUnique(changedScenes, sc);
      for (const sh of compact.shots) addUnique(changedShots, sh);
      for (const ct of compact.cuts) addUnique(changedCuts, ct);
    } catch (opError) {
      const msg = String(opError?.message || opError || 'Operation failed.');
      if (atomic) {
        return {
          ok: false,
          execution_mode: 'bridge-sequential-fallback',
          dry_run: false,
          failed_index: index,
          failed_tool: tool,
          error: msg,
          rolled_back: false,
          applied_count: results.length,
          changed_scenes: changedScenes,
          changed_shots: changedShots,
          ...(changedCuts.length ? { changed_cuts: changedCuts } : {}),
          results,
          note: 'Legacy Studio build executed operations sequentially and halted at the first failure without atomic rollback.',
        };
      }
      failedCount += 1;
      if (!firstFail) firstFail = { index, tool, error: msg };
      results.push({ index, tool, ok: false, id: '', error: msg });
    }
  }
  const appliedCount = results.filter((r) => r.ok).length;
  return {
    ok: failedCount === 0,
    execution_mode: 'bridge-sequential-fallback',
    dry_run: false,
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

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

async function reply(id, method, params = {}) {
  if (method === 'initialize') return { protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'anythingo-studio', version: '1.0.0' }, instructions: INSTRUCTIONS };
  if (method === 'ping') return {};
  if (method === 'tools/list') {
    const canWrite3d = CLIENT === 'chat' || await readStudio3dWrite();
    return { tools: TOOLS.filter(tool => {
      if (CLIENT === 'chat') return process.env.ANYTHINGO_CHAT_SCENE_ONLY !== '1' || tool.name.startsWith('studio3d_');
      return canWrite3d || !['studio3d_apply', 'studio3d_undo'].includes(tool.name);
    }) };
  }
  if (method === 'tools/call') {
    if (!TOOLS.some((tool) => tool.name === params.name)) return { isError: true, content: [{ type: 'text', text: `There is no tool called ${params.name}.` }] };
    // The guide and film plan format need no Studio open, so an agent can read them before anything else.
    if (params.name === 'studio_guide') return { content: [{ type: 'text', text: JSON.stringify(GUIDE, null, 2) }] };
    if (params.name === 'film_plan_format') return { content: [{ type: 'text', text: JSON.stringify(await offlineFilmPlanFormat(params.arguments?.recipe), null, 2) }] };
    try {
      const result = params.name === 'studio_batch'
        ? await executeStudioBatch(params.arguments || {}, { ask: askStudio })
        : await askStudio(params.name, params.arguments || {});
      if (params.name === 'studio3d_capture' && result?.status === 'completed') {
        const { image, ...metadata } = result;
        return { content: [{ type: 'text', text: JSON.stringify(metadata) }, { type: 'image', data: image, mimeType: 'image/jpeg' }] };
      }
      if ((params.name === 'cut_frame' || params.name === 'cut_thumbnail') && result?.image) {
        const { image, mimeType, ...metadata } = result;
        return { content: [{ type: 'text', text: JSON.stringify(metadata) }, { type: 'image', data: image, mimeType: mimeType || 'image/png' }] };
      }
      if ((params.name === 'film_audit' || params.name === 'cut_audit' || params.name === 'code_short_preview') && Array.isArray(result?.inlineImages) && result.inlineImages.length) {
        const { inlineImages, ...metadata } = result;
        return {
          content: [
            { type: 'text', text: JSON.stringify(metadata, null, 2) },
            ...inlineImages.map((img) => ({ type: 'image', data: img.data, mimeType: img.mimeType || 'image/jpeg' })),
          ],
        };
      }
      const isErr = result?.status === 'failed' || (params.name === 'studio_batch' && result?.ok === false);
      return { isError: isErr, content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }
    catch (error) { return { isError: true, content: [{ type: 'text', text: error.message }] }; }
  }
  throw Object.assign(new Error(`Unknown method: ${method}`), { code: -32601 });
}

const isMainEntry = () => {
  if (!process.argv[1]) return false;
  try {
    const selfPath = realpathSync(fileURLToPath(import.meta.url));
    const argPath = realpathSync(resolve(process.argv[1]));
    return process.platform === 'win32' ? selfPath.toLowerCase() === argPath.toLowerCase() : selfPath === argPath;
  } catch {
    return resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
  }
};

if (isMainEntry()) {
  createInterface({ input: process.stdin }).on('line', async (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { send({ id: null, error: { code: -32700, message: 'Not JSON.' } }); return; }
    if (message.id === undefined) return; // A notification needs no answer.
    try { send({ id: message.id, result: await reply(message.id, message.method, message.params) }); }
    catch (error) { send({ id: message.id, error: { code: error.code || -32603, message: error.message } }); }
  });
}
