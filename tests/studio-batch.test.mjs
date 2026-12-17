import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';

import {
  STUDIO_BATCH_ALLOWED_TOOLS,
  STUDIO_BATCH_BLOCKED_TOOLS,
  STUDIO_BATCH_MAX_OPS,
  executeStudioBatch,
  validateStudioBatchArgs,
} from '../electron/agent-batch.mjs';
import {
  addScene,
  addShot,
  removeShot,
  setCharacterVoice,
  setShotFrames,
  setShotNote,
  splitShot,
} from '../electron/agent-shots.mjs';
import { createSoundAgent } from '../electron/agent-sound.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';
import { DETAILS_FILE, NOTES_FILE, EXPORT_FILE, readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { setMadeWith } from '../electron/made-with.mjs';
import { NARRATORS_FILE, readNarrators, tagNarrator } from '../electron/narrate.mjs';
import { createBoardUndo } from '../src/board-undo.mjs';
import { TOOLS as PLUGIN_TOOLS, STUDIO_BATCH_ALLOWED_TOOLS as PLUGIN_ALLOWED, STUDIO_BATCH_BLOCKED_TOOLS as PLUGIN_BLOCKED, STUDIO_BATCH_MAX_OPS as PLUGIN_MAX_OPS } from '../integrations/agent-plugin/server/tools.mjs';
import { GUIDE, INSTRUCTIONS } from '../integrations/agent-plugin/server/studio-guide.mjs';
import {
  executeStudioBatch as executePluginBatch,
  validateStudioBatchArgs as validatePluginBatchArgs,
} from '../integrations/agent-plugin/server/mcp-server.mjs';
import { registerAgentIpc } from '../electron/ipc/agent.mjs';

const require = createRequire(import.meta.url);
const { createAgentBridge } = require('../electron/agent-bridge.cjs');
const SERVER = join(dirname(fileURLToPath(import.meta.url)), '..', 'integrations', 'agent-plugin', 'server', 'mcp-server.mjs');

// #240: verify zero temp folders leak in os.tmpdir().
const PREFIXES = ['studio-batch-test-'];
const ours = () => readdirSync(tmpdir()).filter((name) => PREFIXES.some((prefix) => name.startsWith(prefix)));
const before = new Set(ours());
const made = [];
const temp = (prefix) => {
  const folder = mkdtempSync(join(tmpdir(), `studio-batch-test-${prefix}`));
  made.push(folder);
  return folder;
};
after(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
  assert.deepEqual(ours().filter((name) => !before.has(name)), [], 'studio-batch tests leaked temp folders');
});

function createFilmFixture() {
  const root = temp('film-');
  const soundDir = temp('sound-');
  const mediaDir = join(root, 'media');
  const exportDir = join(root, '07-export');
  const stillsSrcDir = temp('ext-stills-');
  mkdirSync(mediaDir, { recursive: true });
  mkdirSync(exportDir, { recursive: true });
  mkdirSync(join(soundDir, 'narrators', 's12-1000'), { recursive: true });

  const startImg = join(stillsSrcDir, 'hero-start.png');
  const endImg = join(stillsSrcDir, 'hero-end.png');
  const clipFile = join(mediaDir, 'clip1.mp4');
  const voiceFile = join(soundDir, 'maya-ref.wav');
  const calmWav = join(soundDir, 'narrators', 's12-1000', 'calm.wav');
  // Valid minimal PNG header so hasAlpha / stat recognize it cleanly.
  const pngBytes = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de', 'hex');
  writeFileSync(startImg, pngBytes);
  writeFileSync(endImg, pngBytes);
  writeFileSync(clipFile, 'fake-mp4');
  writeFileSync(voiceFile, 'fake-wav');
  writeFileSync(calmWav, 'fake-calm');

  writeFileSync(join(root, 'project.json'), JSON.stringify({ name: 'Batch Test Film', paths: { bible: 'bible.json' } }, null, 2));
  writeFileSync(join(root, 'bible.json'), JSON.stringify({
    look: { style: 'Cinematic 35mm realism' },
    characters: {
      maya: { name: 'Maya', description: 'Detective in a rain jacket' },
    },
    locations: {
      alley: { name: 'Rainy Alley', description: 'Neon wet pavement' },
    },
  }, null, 2));
  writeFileSync(join(root, EXPORT_FILE), JSON.stringify({
    scenes: [{ scene: '1', title: 'Opening' }],
    cast: [{ key: 'maya', name: 'Maya', description: 'Detective' }],
    sets: [{ key: 'alley', name: 'Rainy Alley', description: 'Neon wet pavement' }],
    shots: [
      {
        id: 'scene-1-1',
        number: '1.1',
        scene: '1',
        title: 'Establishing',
        action: 'Maya steps out of the car. Maya walks toward the neon alley.',
        characters: 'Maya',
        location: 'Rainy Alley',
        camera: 'Wide',
        duration: 4,
        takes: [],
        lines: [],
      },
    ],
  }, null, 2));
  writeFileSync(join(root, DETAILS_FILE), JSON.stringify({ filmName: 'Batch Test Film' }, null, 2));
  writeFileSync(join(root, NOTES_FILE), JSON.stringify({ shots: {}, scenes: {} }, null, 2));
  writeFileSync(join(soundDir, NARRATORS_FILE), JSON.stringify({
    narrators: [
      { id: 'narrator-1000', name: 'S12', gender: 'm', calm: calmWav, calmText: 'Hello world', tones: ['calm'] },
    ],
  }, null, 2));

  return { root, soundDir, exportDir, startImg, endImg, clipFile, voiceFile };
}

function createHarness(fixture) {
  let filmRefreshCount = 0;
  let soundRefreshCount = 0;
  let cutChangedCount = 0;
  const cutTools = createCutTools({
    filmRoot: () => fixture.root,
    portable: true,
    extraRoots: async () => [fixture.soundDir],
    info: async () => ({ seconds: 8, audio: true, video: true, probe: '' }),
    ffmpeg: async () => '',
    fontFile: '',
    readBoard: (root) => readFilmBoard(root),
    onCutChanged: () => { cutChangedCount += 1; },
  });
  const soundAgent = createSoundAgent({
    folder: async () => fixture.soundDir,
    makers: {
      readLibrary: async () => ({ items: [] }),
      readNarrators,
      addNarrator: async () => { throw new Error('unexpected addNarrator'); },
      narrate: async () => { throw new Error('blocked'); },
      makeSound: async () => { throw new Error('blocked'); },
      tagNarrator,
    },
    film: () => readFilmBoard(fixture.root),
    tools: async () => ({}),
    claim: () => {},
    release: () => {},
    refresh: () => { soundRefreshCount += 1; },
  });
  const boardUndo = createBoardUndo();

  const runTool = async (name, args, ctx = {}) => {
    if (name === 'add_scene') return addScene(fixture.root, args, { portable: true });
    if (name === 'add_shot') return addShot(fixture.root, args, { portable: true });
    if (name === 'remove_shot') return removeShot(fixture.root, args, { portable: true });
    if (name === 'split_shot') return splitShot(fixture.root, args, { portable: true });
    if (name === 'set_shot_frames') return setShotFrames(fixture.root, args, { portable: true, dryRun: !!ctx.dryRun, onCopied: ctx.onCopied });
    if (name === 'set_shot_note') return setShotNote(fixture.root, args);
    if (name === 'set_character_voice') return setCharacterVoice(fixture.root, args, { portable: true });
    if (name === 'set_shot') {
      const board = await readFilmBoard(fixture.root);
      const shot = board.shots.find((s) => s.id === String(args.id || '') || s.number === String(args.shot || ''));
      if (!shot) throw new Error('That shot could not be found. Use list_shots for the shot numbers.');
      const given = args.fields && typeof args.fields === 'object' ? args.fields : {};
      const patch = Object.fromEntries(
        ['action', 'characters', 'location', 'lighting', 'camera', 'cameraMove', 'emotion', 'continuesFrom', 'firstFrame', 'lastFrame', 'mustKeep', 'stillPrompt', 'videoPrompt', 'neverShow', 'physics', 'brief', 'inFrame', 'duration', 'propsStart', 'propsEnd']
          .filter((k) => Object.hasOwn(given, k))
          .map((k) => [k, given[k]]),
      );
      if (given.dialogue !== undefined) patch.dialogue = String(given.dialogue);
      if (args.edit_only !== undefined) patch.editOnly = !!args.edit_only;
      if (given.title !== undefined) await updateFilmDetails(fixture.root, { shotTitle: { id: shot.id, title: String(given.title) } }, { portable: true });
      if (Object.keys(patch).length) await updateFilmDetails(fixture.root, { shotDetails: { id: shot.id, ...patch } }, { portable: true });
      if (args.remake_reason) await updateFilmDetails(fixture.root, { remake: { id: shot.id, what: args.remake_what === 'video' ? 'video' : 'frames', why: String(args.remake_reason), from: 'agent' } }, { portable: true });
      return { saved: true, shot: shot.number, changed: [...Object.keys(patch), ...(given.title !== undefined ? ['title'] : [])] };
    }
    if (name === 'set_picture_size') {
      const board = await updateFilmDetails(fixture.root, { ...(args.size ? { makers: { pictures: args.size } } : {}), ...(args.shape ? { shape: args.shape } : {}) }, { portable: true });
      return { saved: true, size: board.makers?.pictures === 'fast' ? 'fast' : 'best', shape: board.shape };
    }
    if (name === 'set_made_with') {
      const narrators = ctx.dryRun && Array.isArray(ctx.narrators) ? ctx.narrators : (await readNarrators(fixture.soundDir)).narrators;
      return setMadeWith(fixture.root, args, { history: ctx.batch ? null : boardUndo, narrators });
    }
    if (name === 'tag_narrator') return soundAgent.run(name, args);
    if (name.startsWith('cut_')) return cutTools.run(name, args);
    throw new Error(`Unhandled test tool ${name}`);
  };

  return {
    cutTools,
    boardUndo,
    counts: () => ({ filmRefreshCount, soundRefreshCount, cutChangedCount }),
    env: {
      filmRoot: () => fixture.root,
      soundFolder: () => fixture.soundDir,
      cutTools: () => cutTools,
      boardUndo: () => boardUndo,
      runTool,
      onFilmRefresh: () => { filmRefreshCount += 1; },
      onSoundRefresh: () => { soundRefreshCount += 1; },
    },
  };
}

function mcpPlugin(folder, env = {}, client = 'claude') {
  const child = spawn(process.execPath, [SERVER, '--client', client], {
    env: { ...process.env, ANYTHINGO_DATA_DIR: folder, ANYTHINGO_SPARE_DIR: temp('spare-'), ...env },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const waiting = new Map();
  let rest = '';
  let next = 1;
  child.stdout.on('data', (chunk) => {
    rest += chunk;
    for (;;) {
      const at = rest.indexOf('\n');
      if (at < 0) break;
      const msg = JSON.parse(rest.slice(0, at));
      rest = rest.slice(at + 1);
      waiting.get(msg.id)?.(msg);
    }
  });
  return {
    call: (method, params) => new Promise((resolve) => {
      const id = next;
      next += 1;
      waiting.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    }),
    close: () => child.kill(),
  };
}

test('parity: tools.mjs, studio-guide.mjs, and electron/agent-batch.mjs share identical studio_batch rules', () => {
  assert.equal(STUDIO_BATCH_MAX_OPS, PLUGIN_MAX_OPS);
  assert.deepEqual([...STUDIO_BATCH_ALLOWED_TOOLS], [...PLUGIN_ALLOWED]);
  assert.deepEqual([...STUDIO_BATCH_BLOCKED_TOOLS], [...PLUGIN_BLOCKED]);
  assert.ok(PLUGIN_TOOLS.some((t) => t.name === 'studio_batch'));
  assert.ok(INSTRUCTIONS.includes('studio_batch'));
  assert.ok(INSTRUCTIONS.length < 1500);
  assert.ok(GUIDE.batching?.example?.ops?.length >= 3);
});

test('1. 16-op multi-shot studio_batch executes in 1 call, flushes once, records 1 undo step, and returns compact diff', async () => {
  const fixture = createFilmFixture();
  const harness = createHarness(fixture);

  const ops = [
    { tool: 'set_picture_size', args: { size: 'best', shape: 'tall' } },
    { tool: 'tag_narrator', args: { name: 'S12', tones: ['dramatic', 'serious'], suits: ['mystery'] } },
    { tool: 'set_made_with', args: { frames: 'given', narrator: 'S12' } },
    { tool: 'set_character_voice', args: { name: 'Maya', file: fixture.voiceFile } },
    { tool: 'add_scene', args: { title: 'Rooftop Chase', first_shot: 'Maya climbs onto the wet ledge.' } },
    { tool: 'add_shot', args: { scene: '2', title: 'Close-up breath', action: 'Maya catches her breath.', duration: 3 } },
    { tool: 'add_shot', args: { scene: '2', title: 'Look back', action: 'Maya spots headlights below.', duration: 4 } },
    { tool: 'set_shot', args: { shot: '2.1', fields: { camera: 'Wide low angle', lighting: 'Cool sodium streetlight' } } },
    { tool: 'set_shot', args: { shot: '2.2', fields: { camera: 'Close-up, 50mm', dialogue: 'Maya: "Too close."' } } },
    { tool: 'set_shot', args: { shot: '2.3', fields: { camera: 'Over shoulder', cameraMove: 'slow push in' } } },
    { tool: 'set_shot_frames', args: { shot: '2.1', start: fixture.startImg, end: fixture.endImg } },
    { tool: 'set_shot_note', args: { shot: '2.1', note: 'Anchor horizon low', mark: 'OK' } },
    { tool: 'set_shot_note', args: { shot: '2.2', note: 'Watch breath vapor', mark: 'TODO' } },
    { tool: 'cut_new', args: { name: 'chase-rough', vertical: true } },
    { tool: 'cut_edit', args: { cut: 'chase-rough', edit: { command: 'addItem', lane: 'video', start: 0, path: fixture.clipFile, length: 4 } } },
    { tool: 'cut_edit', args: { cut: 'chase-rough', edit: { command: 'addItem', lane: 'title', start: 0, length: 2, text: 'ACT II' } } },
  ];
  assert.ok(ops.length >= 15);

  const res = await executeStudioBatch({ ops }, harness.env);
  assert.equal(res.ok, true);
  assert.equal(res.execution_mode, 'native-atomic');
  assert.equal(res.dry_run, false);
  assert.equal(res.applied_count, 16);
  assert.deepEqual(res.changed_scenes, ['2']);
  assert.ok(res.changed_shots.includes('2.1'));
  assert.ok(res.changed_shots.includes('2.2'));
  assert.ok(res.changed_shots.includes('2.3'));
  assert.deepEqual(res.changed_cuts, ['chase-rough']);
  assert.equal(res.results.length, 16);
  for (const item of res.results) {
    assert.deepEqual(Object.keys(item).sort(), ['id', 'index', 'ok', 'summary', 'tool']);
    assert.equal(item.ok, true);
    assert.ok(item.summary.length > 0 && item.summary.length <= 120);
  }
  // Compact output size check (far smaller than 16 uncompacted responses).
  assert.ok(JSON.stringify(res).length < 2200);

  // Coalesced notifications + single undo step + single restore point per file.
  assert.equal(harness.counts().filmRefreshCount, 1);
  assert.equal(harness.counts().soundRefreshCount, 1);
  assert.equal(harness.counts().cutChangedCount, 1);
  assert.equal(harness.boardUndo.state(fixture.root).undo, 1);
  assert.match(harness.boardUndo.state(fixture.root).undoLabel, /batch \(16 ops\)/);

  const historyFiles = readdirSync(join(fixture.root, '.history'));
  assert.equal(historyFiles.filter((f) => f.startsWith(`${DETAILS_FILE}.`)).length, 1);
  assert.equal(historyFiles.filter((f) => f.startsWith(`${NOTES_FILE}.`)).length, 1);

  const board = await readFilmBoard(fixture.root);
  assert.equal(board.shape, 'tall');
  assert.equal(board.makers.frames, 'given');
  assert.equal(board.makers.narrator, 'S12');
  const shot21 = board.shots.find((s) => s.number === '2.1');
  const shot22 = board.shots.find((s) => s.number === '2.2');
  assert.ok(shot21.start && shot21.end);
  assert.equal(shot21.mark, 'OK');
  assert.equal(shot22.lines[0].line, 'Too close.');
  assert.equal(existsSync(join(fixture.exportDir, 'chase-rough.cut.json')), true);
});

test('2. atomic mid-batch failure on op #8 rolls back ops #0..#7 completely (byte-for-byte identical)', async () => {
  const fixture = createFilmFixture();
  const harness = createHarness(fixture);

  // Seed an existing cut before the batch to verify existing .cut.json is also untouched/restored.
  await harness.cutTools.run('cut_new', { name: 'existing-cut' });
  const beforeDetails = readFileSync(join(fixture.root, DETAILS_FILE));
  const beforeNotes = readFileSync(join(fixture.root, NOTES_FILE));
  const beforeExport = readFileSync(join(fixture.root, EXPORT_FILE));
  const beforeExistingCut = readFileSync(join(fixture.exportDir, 'existing-cut.cut.json'));
  const beforeNarrators = readFileSync(join(fixture.soundDir, NARRATORS_FILE));

  const ops = [
    { tool: 'set_picture_size', args: { size: 'fast', shape: 'tall' } }, // 0
    { tool: 'add_scene', args: { title: 'Ghost Scene', first_shot: 'Should roll back.' } }, // 1
    { tool: 'add_shot', args: { scene: '2', title: 'Shot B', action: 'Walks.' } }, // 2
    { tool: 'set_shot_frames', args: { shot: '2.1', start: fixture.startImg } }, // 3 (copies into 03-stills)
    { tool: 'set_shot_note', args: { shot: '1.1', note: 'Temporary note', mark: 'REDO' } }, // 4
    { tool: 'tag_narrator', args: { name: 'S12', tones: ['mysterious'] } }, // 5
    { tool: 'cut_edit', args: { cut: 'existing-cut', edit: { command: 'addItem', lane: 'title', start: 0, length: 2, text: 'TEMP' } } }, // 6
    { tool: 'cut_new', args: { name: 'should-not-exist' } }, // 7
    { tool: 'set_shot', args: { shot: '99.9', fields: { camera: 'Wide' } } }, // 8 -> FAILS
    { tool: 'set_shot_note', args: { shot: '1.1', note: 'Never reached' } }, // 9
  ];

  const res = await executeStudioBatch({ ops, atomic: true }, harness.env);
  assert.equal(res.ok, false);
  assert.equal(res.execution_mode, 'native-atomic');
  assert.equal(res.failed_index, 8);
  assert.equal(res.failed_tool, 'set_shot');
  assert.match(res.error, /could not be found/i);
  assert.equal(res.rolled_back, true);

  assert.deepEqual(readFileSync(join(fixture.root, DETAILS_FILE)), beforeDetails);
  assert.deepEqual(readFileSync(join(fixture.root, NOTES_FILE)), beforeNotes);
  assert.deepEqual(readFileSync(join(fixture.root, EXPORT_FILE)), beforeExport);
  assert.deepEqual(readFileSync(join(fixture.exportDir, 'existing-cut.cut.json')), beforeExistingCut);
  assert.deepEqual(readFileSync(join(fixture.soundDir, NARRATORS_FILE)), beforeNarrators);
  assert.equal(existsSync(join(fixture.exportDir, 'should-not-exist.cut.json')), false);
  assert.equal(existsSync(join(fixture.root, '03-stills', 'scenes', 'scene-02', 'hero-start.png')), false);
  assert.equal(existsSync(join(fixture.root, '.history')), false);
  assert.equal(harness.boardUndo.state(fixture.root).undo, 0);
  assert.equal(harness.counts().filmRefreshCount, 0);
});

test('3. dry_run: true validates chained ops, files, and cuts without mutating disk', async () => {
  const fixture = createFilmFixture();
  const harness = createHarness(fixture);

  const beforeDetails = readFileSync(join(fixture.root, DETAILS_FILE));
  const beforeNotes = readFileSync(join(fixture.root, NOTES_FILE));
  const beforeNarrators = readFileSync(join(fixture.soundDir, NARRATORS_FILE));

  const ops = [
    { tool: 'add_scene', args: { title: 'Dry Scene', first_shot: 'First action.' } },
    { tool: 'add_shot', args: { scene: '2', title: 'Second shot', action: 'Second action.' } },
    { tool: 'set_shot', args: { shot: '2.2', fields: { camera: 'Medium' } } },
    { tool: 'set_shot_frames', args: { shot: '2.2', start: fixture.startImg } },
    { tool: 'set_shot_note', args: { shot: '2.2', note: 'Dry note', mark: 'TODO' } },
    { tool: 'tag_narrator', args: { name: 'S12', suits: ['documentary'] } },
    { tool: 'set_made_with', args: { narrator: 'S12' } },
    { tool: 'cut_new', args: { name: 'dry-cut' } },
    { tool: 'cut_edit', args: { cut: 'dry-cut', edit: { command: 'addItem', lane: 'video', start: 0, path: fixture.clipFile, length: 3 } } },
  ];

  const okRes = await executeStudioBatch({ ops, dry_run: true }, harness.env);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.dry_run, true);
  assert.equal(okRes.applied_count, ops.length);
  assert.deepEqual(readFileSync(join(fixture.root, DETAILS_FILE)), beforeDetails);
  assert.deepEqual(readFileSync(join(fixture.root, NOTES_FILE)), beforeNotes);
  assert.deepEqual(readFileSync(join(fixture.soundDir, NARRATORS_FILE)), beforeNarrators);
  assert.equal(existsSync(join(fixture.exportDir, 'dry-cut.cut.json')), false);
  assert.equal(existsSync(join(fixture.root, '03-stills')), false);
  assert.equal(harness.counts().filmRefreshCount, 0);
  assert.equal(harness.counts().cutChangedCount, 0);

  // dry_run also catches runtime missing shot references cleanly without touching disk.
  const badRes = await executeStudioBatch({
    dry_run: true,
    ops: [
      { tool: 'add_scene', args: { title: 'Dry Scene' } },
      { tool: 'set_shot', args: { shot: '88.1', fields: { camera: 'Wide' } } },
    ],
  }, harness.env);
  assert.equal(badRes.ok, false);
  assert.equal(badRes.dry_run, true);
  assert.equal(badRes.failed_index, 1);
  assert.equal(badRes.rolled_back, false);
  assert.deepEqual(readFileSync(join(fixture.root, DETAILS_FILE)), beforeDetails);
});

test('4. rejects GPU/spend/export tools, studio3d_apply, nested studio_batch, and >60 ops upfront', async () => {
  const blocked = [
    'make_pictures', 'start_scene', 'start_overnight', 'remake_shots', 'finish_film',
    'make_voice', 'make_music', 'narrate', 'cut_export', 'code_short_render',
    'cut_multilang_build', 'music_under_narration_build',
  ];
  for (const tool of blocked) {
    const expected = new RegExp(`${tool} starts generation/rendering and cannot run inside studio_batch; call it explicitly after reviewing the board\\.`);
    assert.throws(() => validateStudioBatchArgs({ ops: [{ tool, args: {} }] }), expected);
    assert.throws(() => validatePluginBatchArgs({ ops: [{ tool, args: {} }] }), expected);
    await assert.rejects(executeStudioBatch({ ops: [{ tool, args: {} }] }, {}), expected);
  }

  for (const validator of [validateStudioBatchArgs, validatePluginBatchArgs]) {
    assert.throws(() => validator({ ops: [{ tool: 'studio_batch', args: { ops: [] } }] }), /cannot be nested/);
    assert.throws(() => validator({ ops: [{ tool: 'studio3d_apply', args: {} }] }), /3D Studio scenes separately/);
    assert.throws(() => validator({ ops: [] }), /1 to 60/);
    const tooMany = Array.from({ length: 61 }, () => ({ tool: 'set_picture_size', args: { size: 'best' } }));
    assert.throws(() => validator({ ops: tooMany }), /at most 60/);
  }
});

test('5. mcp-server.mjs handles both native-atomic and bridge-sequential-fallback (stdio + helper)', async (t) => {
  // 5A. Direct helper tests for fallback vs native-atomic vs non-unknown errors.
  const seqCalls = [];
  const legacyAsk = async (name, args) => {
    seqCalls.push({ name, args });
    if (name === 'studio_batch') throw new Error('There is no tool called studio_batch.');
    if (name === 'add_scene') return { saved: true, scene: '2', first_shot: { id: '2.1', shot: '2.1' } };
    if (name === 'add_shot') return { saved: true, id: 'u-2', shot: '2.2', scene: '2' };
    if (name === 'set_shot') return { saved: true, shot: '2.2', changed: ['camera'] };
    return { ok: true };
  };
  const fallbackRes = await executePluginBatch({
    ops: [
      { tool: 'add_scene', args: { title: 'Alley' } },
      { tool: 'add_shot', args: { scene: '2', title: 'Hero' } },
      { tool: 'set_shot', args: { shot: '2.2', fields: { camera: 'Wide' } } },
    ],
  }, { ask: legacyAsk });
  assert.equal(fallbackRes.ok, true);
  assert.equal(fallbackRes.execution_mode, 'bridge-sequential-fallback');
  assert.equal(fallbackRes.applied_count, 3);
  assert.deepEqual(seqCalls.map((c) => c.name), ['studio_batch', 'add_scene', 'add_shot', 'set_shot']);

  // Fallback halts on first error when atomic !== false and reports rolled_back: false honestly.
  const haltCalls = [];
  const haltRes = await executePluginBatch({
    ops: [
      { tool: 'add_scene', args: { title: 'Alley' } },
      { tool: 'set_shot', args: { shot: '99.9', fields: { camera: 'Wide' } } },
      { tool: 'set_shot_note', args: { shot: '1.1', note: 'Skipped' } },
    ],
  }, {
    ask: async (name) => {
      haltCalls.push(name);
      if (name === 'studio_batch') throw new Error('There is no tool called studio_batch.');
      if (name === 'set_shot') throw new Error('That shot could not be found.');
      return { saved: true, scene: '2' };
    },
  });
  assert.equal(haltRes.ok, false);
  assert.equal(haltRes.execution_mode, 'bridge-sequential-fallback');
  assert.equal(haltRes.failed_index, 1);
  assert.equal(haltRes.rolled_back, false);
  assert.deepEqual(haltCalls, ['studio_batch', 'add_scene', 'set_shot']);

  // Fallback dry_run validates without mutating via individual tools.
  const dryCalls = [];
  const dryFallback = await executePluginBatch({
    dry_run: true,
    ops: [{ tool: 'add_scene', args: { title: 'Dry' } }],
  }, {
    ask: async (name) => {
      dryCalls.push(name);
      if (name === 'studio_batch') throw new Error('There is no tool called studio_batch.');
      throw new Error('Must not execute mutating tool during dry_run');
    },
  });
  assert.equal(dryFallback.ok, true);
  assert.equal(dryFallback.execution_mode, 'bridge-sequential-fallback');
  assert.equal(dryFallback.dry_run, true);
  assert.deepEqual(dryCalls, ['studio_batch']);

  // Non-unknown error must NOT fall back to sequential execution.
  await assert.rejects(executePluginBatch({
    ops: [{ tool: 'add_scene', args: { title: 'Test' } }],
  }, {
    ask: async () => { throw new Error('Open a film in Studio first.'); },
  }), /Open a film in Studio first/);

  // 5B. Full stdio MCP server <-> mock /tool HTTP bridge (both fallback and native-atomic).
  const legacyDir = temp('mcp-legacy-');
  const legacyBridge = createAgentBridge({
    folder: legacyDir,
    run: async (name, args) => {
      if (name === 'studio_batch') throw new Error('There is no tool called studio_batch.');
      if (name === 'add_scene') return { saved: true, scene: '2', first_shot: { id: '2.1', shot: '2.1' } };
      if (name === 'set_shot_note') return { saved: true, shot: args.shot, id: '2.1', note: args.note };
      throw new Error(`Unexpected ${name}`);
    },
  });
  await legacyBridge.set('claude', true);
  t.after(() => legacyBridge.stop());
  const pLegacy = mcpPlugin(legacyDir);
  t.after(() => pLegacy.close());

  const fbMcp = await pLegacy.call('tools/call', {
    name: 'studio_batch',
    arguments: {
      ops: [
        { tool: 'add_scene', args: { title: 'Scene Two' } },
        { tool: 'set_shot_note', args: { shot: '2.1', note: 'Hold beat' } },
      ],
    },
  });
  assert.equal(fbMcp.result.isError, false);
  const fbPayload = JSON.parse(fbMcp.result.content[0].text);
  assert.equal(fbPayload.execution_mode, 'bridge-sequential-fallback');
  assert.equal(fbPayload.applied_count, 2);

  // Blocked GPU tool fails upfront via stdio MCP without touching Studio.
  const gpuMcp = await pLegacy.call('tools/call', {
    name: 'studio_batch',
    arguments: { ops: [{ tool: 'start_overnight', args: {} }] },
  });
  assert.equal(gpuMcp.result.isError, true);
  assert.match(gpuMcp.result.content[0].text, /start_overnight starts generation\/rendering/);

  // Native-atomic mode over stdio MCP -> /tool bridge.
  const nativeDir = temp('mcp-native-');
  const nativeBridge = createAgentBridge({
    folder: nativeDir,
    run: async (name, args) => {
      assert.equal(name, 'studio_batch');
      if (args.ops[0]?.args?.shot === 'missing') {
        return { ok: false, execution_mode: 'native-atomic', dry_run: false, failed_index: 0, failed_tool: 'set_shot', error: 'Not found', rolled_back: true };
      }
      return {
        ok: true,
        execution_mode: 'native-atomic',
        dry_run: false,
        applied_count: args.ops.length,
        changed_scenes: ['3'],
        changed_shots: ['3.1'],
        results: [{ index: 0, tool: args.ops[0].tool, ok: true, id: '3', summary: 'Added scene 3' }],
      };
    },
  });
  await nativeBridge.set('claude', true);
  t.after(() => nativeBridge.stop());
  const pNative = mcpPlugin(nativeDir);
  t.after(() => pNative.close());

  const natOk = await pNative.call('tools/call', {
    name: 'studio_batch',
    arguments: { ops: [{ tool: 'add_scene', args: { title: 'Three' } }] },
  });
  assert.equal(natOk.result.isError, false);
  const natOkPayload = JSON.parse(natOk.result.content[0].text);
  assert.equal(natOkPayload.execution_mode, 'native-atomic');
  assert.equal(natOkPayload.applied_count, 1);

  const natFail = await pNative.call('tools/call', {
    name: 'studio_batch',
    arguments: { ops: [{ tool: 'set_shot', args: { shot: 'missing', fields: { camera: 'Wide' } } }] },
  });
  assert.equal(natFail.result.isError, true);
  const natFailPayload = JSON.parse(natFail.result.content[0].text);
  assert.equal(natFailPayload.rolled_back, true);
});

test('6. electron/ipc/agent.mjs registerAgentIpc dispatches studio_batch end-to-end with 1 UI refresh & rollback', async (t) => {
  const fixture = createFilmFixture();
  const bridgeDir = temp('ipc-bridge-');
  const sentEvents = [];
  const fakeWin = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send: (channel, payload) => sentEvents.push({ channel, payload }),
    },
  };
  const handlers = new Map();
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  const cutTools = createCutTools({
    filmRoot: () => fixture.root,
    portable: true,
    extraRoots: async () => [fixture.soundDir],
    info: async () => ({ seconds: 8, audio: true, video: true, probe: '' }),
    ffmpeg: async () => '',
    fontFile: '',
    readBoard: (root) => readFilmBoard(root),
    onCutChanged: (p) => sentEvents.push({ channel: 'cut:changed', payload: p }),
  });
  const boardUndo = createBoardUndo();
  const state = {};
  const fn = {
    soundFolder: async () => fixture.soundDir,
    cutTools: async () => cutTools,
    boardUndo: async () => boardUndo,
    soundAgent: async () => createSoundAgent({
      folder: async () => fixture.soundDir,
      makers: { readLibrary: async () => ({ items: [] }), readNarrators, addNarrator: async () => {}, narrate: async () => {}, makeSound: async () => {}, tagNarrator },
      film: () => readFilmBoard(fixture.root),
      tools: async () => ({}),
      claim: () => {},
      release: () => {},
      refresh: () => sentEvents.push({ channel: 'sound-make-event', payload: { refresh: true } }),
    }),
    soundRefresh: () => sentEvents.push({ channel: 'sound-make-event', payload: { refresh: true } }),
    SOUND_TOOL_NAMES: new Set(['sound_list', 'add_narrator', 'narrate', 'tag_narrator', 'suggest_narrators', 'make_voice', 'make_music', 'sound_status', 'sound_stop']),
    WAVE4_TOOL_SET: new Set(),
  };
  const electronRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'electron');
  registerAgentIpc({
    app: { getVersion: () => '0.6.296', getPath: () => bridgeDir, isPackaged: false },
    BrowserWindow: { getAllWindows: () => [fakeWin], fromWebContents: () => fakeWin },
    dialog: {},
    ipcMain,
    Menu: {},
    protocol: {},
    shell: {},
    safeStorage: {},
    session: {},
    path: await import('node:path'),
    fs: await import('node:fs'),
    spawn,
    crypto: await import('node:crypto'),
    __dirname: electronRoot,
    requireElectron: (id) => (id === './agent-bridge.cjs'
      ? { createAgentBridge: ({ run }) => createAgentBridge({ folder: bridgeDir, run }), spareFolder: () => '' }
      : require(id)),
    loadModule: (rel) => import(new URL(`../electron/${rel.replace(/^\.\//, '')}`, import.meta.url).href),
    studioPaths: () => ({ in: () => join(bridgeDir, 'unused') }),
    normalizeLocalPath: (p) => p,
    filmSelection: { root: fixture.root },
    state,
    fn,
  });

  await fn.agentBridge().set('claude', true);
  t.after(() => fn.agentBridge().stop());
  const p = mcpPlugin(bridgeDir);
  t.after(() => p.close());

  const res = await p.call('tools/call', {
    name: 'studio_batch',
    arguments: {
      ops: [
        { tool: 'set_picture_size', args: { size: 'best', shape: 'tall' } },
        { tool: 'add_scene', args: { title: 'IPC Scene', first_shot: 'Wide street.' } },
        { tool: 'add_shot', args: { scene: '2', title: 'Reaction', action: 'Maya turns.' } },
        { tool: 'set_shot', args: { shot: '2.2', fields: { camera: 'Close-up', duration: 3 } } },
        { tool: 'set_shot_frames', args: { shot: '2.1', start: fixture.startImg } },
        { tool: 'set_shot_note', args: { shot: '2.2', note: 'Hold 1s', mark: 'OK' } },
        { tool: 'cut_new', args: { name: 'ipc-cut', vertical: true } },
        { tool: 'cut_edit', args: { cut: 'ipc-cut', edit: { command: 'addItem', lane: 'video', start: 0, path: fixture.clipFile, length: 3 } } },
      ],
    },
  });
  assert.equal(res.result.isError, false, res.result.content[0].text);
  const payload = JSON.parse(res.result.content[0].text);
  assert.equal(payload.ok, true);
  assert.equal(payload.execution_mode, 'native-atomic');
  assert.equal(payload.applied_count, 8);

  const filmRefreshes = sentEvents.filter((e) => e.channel === 'film-scene-event');
  const cutRefreshes = sentEvents.filter((e) => e.channel === 'cut:changed');
  assert.equal(filmRefreshes.length, 1, 'UI refresh coalesced to 1 event');
  assert.equal(cutRefreshes.length, 1, 'cut:changed coalesced to 1 event');

  // Verify rollback via real IPC handler too.
  sentEvents.length = 0;
  const beforeDetails = readFileSync(join(fixture.root, DETAILS_FILE));
  const failRes = await p.call('tools/call', {
    name: 'studio_batch',
    arguments: {
      ops: [
        { tool: 'add_shot', args: { scene: '2', title: 'Rolled back shot' } },
        { tool: 'set_shot', args: { shot: '999.9', fields: { camera: 'Wide' } } },
      ],
    },
  });
  assert.equal(failRes.result.isError, true);
  const failPayload = JSON.parse(failRes.result.content[0].text);
  assert.equal(failPayload.rolled_back, true);
  assert.equal(failPayload.failed_index, 1);
  assert.deepEqual(readFileSync(join(fixture.root, DETAILS_FILE)), beforeDetails);
  assert.equal(sentEvents.filter((e) => e.channel === 'film-scene-event').length, 0);
});
