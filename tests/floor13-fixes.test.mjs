// Floor-13 / v0.6.297 integration tests: disk pre-flight + create_film folder, set_character_sheet /
// set_place_picture in studio_batch & IPC, frames: 'given' start_scene unblock, and rollback.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';

import { registerAgentIpc } from '../electron/ipc/agent.mjs';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { executeStudioBatch } from '../electron/agent-batch.mjs';
import { setCharacterSheet, setPlacePicture } from '../electron/agent-shots.mjs';

const require = createRequire(import.meta.url);
const PREFIX = 'floor13-test-';
const before = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith(PREFIX)));
const made = [];
const temp = (tag) => {
  const dir = mkdtempSync(join(tmpdir(), `${PREFIX}${tag}`));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(
    readdirSync(tmpdir()).filter((n) => n.startsWith(PREFIX) && !before.has(n)),
    [],
    'floor13-fixes tests leaked temp folders',
  );
});

function createFilmFixture() {
  const root = temp('film-');
  const ext = temp('ext-');
  const pngBytes = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de', 'hex');
  const sheet = join(ext, 'hero-sheet.png');
  const place = join(ext, 'rooftop-place.png');
  const start = join(ext, 'shot-1.png');
  writeFileSync(sheet, pngBytes);
  writeFileSync(place, pngBytes);
  writeFileSync(start, pngBytes);

  writeFileSync(join(root, 'project.json'), JSON.stringify({ name: 'Floor 13 Film' }));
  writeFileSync(join(root, 'flows-storyboard.json'), JSON.stringify({
    name: 'Floor 13 Film',
    scenes: [{ scene: '1', title: 'Rooftop' }],
    cast: [{ key: 'aria', name: 'Aria', description: 'Detective in coat' }],
    sets: [{ key: 'rooftop', name: 'Rooftop', description: 'Rainy skyscraper roof', scenes: ['1'] }],
    shots: [
      { id: 'scene-1-1', number: '1.1', scene: '1', title: 'Opening', action: 'Aria scans the street.', characters: 'Aria', location: 'Rooftop', duration: 4 },
    ],
  }));
  return { root, ext, sheet, place, start };
}

async function setupAgentHarness({ root, freeGb = 50, boardActions = [] }) {
  const bridgeDir = temp('bridge-');
  const fakeWin = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send: (ch, payload) => {
        if (ch === 'agent-command') {
          boardActions.push(payload);
          const replyFn = handlers.get('agent-reply');
          let result = { started: true };
          if (payload.name === 'status') result = { films_tab: true, making: '', running: null };
          else if (payload.name === 'open-film') result = { opened: true };
          else if (payload.name === 'start-scene') result = { started: true, stage: 'videos', steps: 1 };
          else if (payload.name === 'start-overnight') result = { started: true, stage: 'frames' };
          setImmediate(() => replyFn({ sender: fakeWin.webContents }, payload.id, result, null));
        }
      },
    },
  };
  const handlers = new Map();
  const ipcMain = { handle: (ch, handler) => handlers.set(ch, handler) };
  const electronRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'electron');
  const defaultParent = temp('default-parent-');
  const fsMod = await import('node:fs');
  const pathMod = await import('node:path');
  const filmSelection = { root };
  const freeBytes = freeGb * 1024 ** 3;
  const statfsFn = async () => ({ bsize: 4096, bavail: Math.floor(freeBytes / 4096) });

  const state = {};
  const fn = {
    newFilmParent: () => ({ parent: defaultParent, inProject: false }),
    filmEstimates: async (scene) => ({
      scene: scene || '1',
      paid: false,
      usd_likely: 0,
      price_not_confirmed: [],
      pc_minutes: 4,
      scenes: [{ scene: '1', paid: false, usd_likely: 0, price_not_confirmed: [], pc_minutes: 4 }],
    }),
    boardUndo: async () => null,
    soundFolder: async () => '',
    cutTools: async () => null,
    SOUND_TOOL_NAMES: new Set(),
    WAVE4_TOOL_SET: new Set(),
  };

  registerAgentIpc({
    app: { getVersion: () => '0.6.297', getPath: () => bridgeDir, isPackaged: false },
    BrowserWindow: { getAllWindows: () => [fakeWin], fromWebContents: () => fakeWin },
    dialog: {},
    ipcMain,
    Menu: {},
    protocol: {},
    shell: {},
    safeStorage: {},
    session: {},
    path: pathMod,
    fs: fsMod,
    spawn: () => {},
    crypto: await import('node:crypto'),
    __dirname: electronRoot,
    statfsFn,
    requireElectron: (id) => (id === './agent-bridge.cjs'
      ? {
        createAgentBridge: ({ run }) => ({ run, set: async () => {}, stop: () => {}, studio3dWrite: () => false }),
        spareFolder: () => '',
      }
      : require(id)),
    loadModule: (rel) => import(new URL(`../electron/${rel.replace(/^\.\//, '')}`, import.meta.url).href),
    studioPaths: () => ({ in: () => join(bridgeDir, 'unused') }),
    normalizeLocalPath: (p) => p,
    filmSelection,
    state,
    fn,
  });

  const bridge = fn.agentBridge();
  return {
    run: (name, args = {}) => bridge.run(name, args, 'claude'),
    defaultParent,
    stop: () => bridge.stop(),
  };
}

test('create_film folder param creates film in target folder and warns <12GB while hard-blocking <5GB on renders', async () => {
  const targetParent = join(temp('custom-drive-'), 'AnythingO-Shorts');

  // 8 GB free -> create_film, estimate_scene, studio_status succeed WITH low_disk_warning naming 8.00 GB and F:/E:
  const warnHarness = await setupAgentHarness({ root: createFilmFixture().root, freeGb: 8 });
  const created = await warnHarness.run('create_film', { name: 'Custom Target Short', shape: 'tall', folder: targetParent });
  assert.ok(created.root.startsWith(targetParent), `expected root inside ${targetParent}, got ${created.root}`);
  assert.match(created.low_disk_warning, /8\.00 GB free/);
  assert.match(created.low_disk_warning, /F:|E:/);

  const statusWarn = await warnHarness.run('studio_status');
  assert.match(statusWarn.low_disk_warning, /8\.00 GB free/);
  assert.equal(statusWarn.studio_version, '0.6.297');

  const estWarn = await warnHarness.run('estimate_scene', { scene: '1' });
  assert.match(estWarn.low_disk_warning, /8\.00 GB free/);

  // Relative or UNC folder rejected cleanly
  await assert.rejects(warnHarness.run('create_film', { name: 'Bad', folder: 'relative/path' }), /full path/);
  await assert.rejects(warnHarness.run('create_film', { name: 'BadUNC', folder: '\\\\server\\share\\Films' }), /Network folders/);

  // < 5 GB free -> start_scene & start_overnight hard-block with ENOSPC
  const lowFixture = createFilmFixture();
  await updateFilmDetails(lowFixture.root, { makers: { frames: 'given' } });
  const lowHarness = await setupAgentHarness({ root: lowFixture.root, freeGb: 3.5 });
  await assert.rejects(lowHarness.run('start_scene', { scene: '1' }), /Not enough free disk space.*3\.50? GB/);
  await assert.rejects(lowHarness.run('start_overnight', {}), /Not enough free disk space.*3\.50? GB/);
});

test('frames: given unblocks start_scene even without character/place sheets, and valid start frame also unblocks', async () => {
  const f1 = createFilmFixture();
  const hBlocked = await setupAgentHarness({ root: f1.root, freeGb: 50 });
  await assert.rejects(hBlocked.run('start_scene', { scene: '1' }), /Run make_pictures first/);

  await updateFilmDetails(f1.root, { makers: { frames: 'given' } });
  const resGiven = await hBlocked.run('start_scene', { scene: '1' });
  assert.equal(resGiven.started, true);

  // Valid start file present on every active shot in scene 1 without frames: 'given'
  const f2 = createFilmFixture();
  await updateFilmDetails(f2.root, { shotFrame: { id: 'scene-1-1', kind: 'start', file: f2.start } });
  const hValidStarts = await setupAgentHarness({ root: f2.root, freeGb: 50 });
  const resStart = await hValidStarts.run('start_scene', { scene: '1' });
  assert.equal(resStart.started, true);
});

test('set_character_sheet and set_place_picture work via studio_batch and roll back external copies on failure', async () => {
  const f = createFilmFixture();
  const h = await setupAgentHarness({ root: f.root, freeGb: 50 });

  const okBatch = await h.run('studio_batch', {
    ops: [
      { tool: 'set_character_sheet', args: { character: 'Aria', path: f.sheet } },
      { tool: 'set_place_picture', args: { place: 'Rooftop', path: f.place } },
    ],
  });
  assert.equal(okBatch.ok, true);
  assert.equal(okBatch.applied_count, 2);

  let board = await readFilmBoard(f.root);
  assert.ok(existsSync(board.cast[0].image));
  assert.ok(existsSync(board.sets[0].image));

  // Verify direct execution rollback via executeStudioBatch when op 2 fails
  const ext = temp('rb-');
  const pngBytes = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de', 'hex');
  const newSheet = join(ext, 'aria-v2.png');
  writeFileSync(newSheet, pngBytes);
  const f2 = createFilmFixture();
  const rb = await executeStudioBatch(
    {
      atomic: true,
      ops: [
        { tool: 'set_character_sheet', args: { character: 'Aria', path: newSheet } },
        { tool: 'set_place_picture', args: { place: 'MissingPlace', path: newSheet } },
      ],
    },
    {
      filmRoot: () => f2.root,
      soundFolder: async () => '',
      cutTools: async () => null,
      boardUndo: async () => null,
      runTool: async (tool, args, opts) => {
        if (tool === 'set_character_sheet') return setCharacterSheet(f2.root, args, { portable: true, ...opts });
        if (tool === 'set_place_picture') return setPlacePicture(f2.root, args, { portable: true, ...opts });
        throw new Error(`Unexpected tool ${tool}`);
      },
    },
  );
  assert.equal(rb.ok, false);
  assert.equal(rb.rolled_back, true);
  board = await readFilmBoard(f2.root);
  assert.ok(!board.cast[0].image, 'character image rolled back on batch failure');
});
