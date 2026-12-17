import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createFilmSelection } from '../electron/film-selection.cjs';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('createFilmSelection keeps the open film across .films, project.json, and mixed-case re-reads', async () => {
  const select = createFilmSelection();
  const rootPath = path.resolve('/tmp/films/LargeFilm');
  await select.load(async () => ({ root: rootPath }), rootPath);

  let finishReread;
  const reread = select.load(
    () => new Promise((resolve) => { finishReread = resolve; }),
    path.join(rootPath, 'LargeFilm.films'),
  );
  assert.equal(select.root, rootPath, 're-read by .films path must not blank filmSelection.root mid-read');

  if (process.platform === 'win32') {
    const toggled = rootPath[0].toLowerCase() + rootPath.slice(1).toUpperCase();
    let finishCase;
    const caseRead = select.load(
      () => new Promise((resolve) => { finishCase = resolve; }),
      path.join(toggled, 'project.json'),
    );
    assert.equal(select.root, rootPath, 'mixed-case project.json re-read on Windows must keep root');
    finishCase({ root: rootPath });
    await caseRead;
  }

  finishReread({ root: rootPath });
  await reread;
  assert.equal(select.root, rootPath);

  // Switching to a genuinely different film still clears the old selection immediately.
  let finishOther;
  const other = select.load(() => new Promise((resolve) => { finishOther = resolve; }), path.resolve('/tmp/films/OtherFilm'));
  assert.equal(select.root, null);
  finishOther({ root: path.resolve('/tmp/films/OtherFilm') });
  await other;
  assert.equal(select.root, path.resolve('/tmp/films/OtherFilm'));
});

test('film-board-save-script succeeds during concurrent film-board-read re-reads without "Open a film folder first"', async () => {
  const userDataDir = await mkdtemp(path.join(tmpdir(), 'studio-film-save-'));
  try {
    const filmRoot = path.join(userDataDir, 'ExternalFilm');
    await mkdir(filmRoot, { recursive: true });
    const filmsFile = path.join(filmRoot, 'ExternalFilm.films');
    const draftPath = path.join(filmRoot, 'script-draft.md');
    await writeFile(filmsFile, '{}', 'utf8');

    const handlers = new Map();
    const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn), on: () => {} };
    class FakeWindow extends EventEmitter {
      constructor() {
        super();
        this.webContents = new EventEmitter();
        this.webContents.isDestroyed = () => false;
        this.webContents.send = () => {};
        this.webContents.setWindowOpenHandler = () => {};
        this.webContents.getURL = () => '';
        this.webContents.session = { setPermissionRequestHandler() {} };
      }
      setMenuBarVisibility() {}
      loadFile() {}
      loadURL() {}
      isDestroyed() { return false; }
      static fromWebContents() { return null; }
    }
    const fakeElectron = {
      app: {
        isPackaged: false,
        getPath: () => userDataDir,
        setPath() {},
        whenReady: () => Promise.resolve(),
        requestSingleInstanceLock: () => true,
        on() {},
        quit() {},
        addRecentDocument() {},
      },
      BrowserWindow: FakeWindow,
      ipcMain,
      shell: { openPath: async () => '', showItemInFolder() {}, trashItem: async () => {} },
      dialog: {
        showMessageBox: async () => ({ response: 0 }),
        showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
        showSaveDialog: async () => ({ canceled: false, filePath: draftPath }),
      },
    };

    const [safeFsMod, workspaceSafetyMod, pathRelMod, restorePointsMod, projectStoreMod] = await Promise.all([
      import('../electron/safe-fs.mjs'),
      import('../electron/workspace-safety.mjs'),
      import('../electron/path-rel.mjs'),
      import('../electron/restore-points.mjs'),
      import('../electron/project-store.mjs'),
    ]);

    let releaseSlowRead;
    let slowRead = false;
    const filmBoardStub = {
      readFilmBoard: async (target) => {
        if (slowRead) await new Promise((resolve) => { releaseSlowRead = resolve; });
        return {
          root: fs.statSync(target).isDirectory() ? target : path.dirname(target),
          shots: [],
          scenes: [],
        };
      },
    };

    const source = fs.readFileSync(path.join(repoRoot, 'electron', 'main.cjs'), 'utf8')
      .replaceAll("import('./http.mjs')", 'Promise.resolve({})')
      .replaceAll("import('./scene-plan.mjs')", 'Promise.resolve({})')
      .replaceAll("import('./safe-fs.mjs')", 'Promise.resolve(__safeFs)')
      .replaceAll("import('./workspace-safety.mjs')", 'Promise.resolve(__workspaceSafety)')
      .replaceAll("import('./path-rel.mjs')", 'Promise.resolve(__pathRel)')
      .replaceAll("import('./restore-points.mjs')", 'Promise.resolve(__restorePoints)')
      .replaceAll("import('./project-store.mjs')", 'Promise.resolve(__projectStore)')
      .replaceAll("import('./film-board.mjs')", 'Promise.resolve(__filmBoard)')
      .replaceAll("import('./stills-watch.mjs')", 'Promise.resolve({ watchStills: () => ({ stop() {} }) })');

    const context = {
      require: (name) => (name === 'electron' ? fakeElectron
        : name === './agent-bridge.cjs' ? { createAgentBridge: () => ({ resume: async () => {}, stop() {} }), spareFolder: () => '' }
        : name === './movie-editor.cjs' ? { registerMovieEditor() {} }
        : name === './plugin-catalog.cjs' ? {}
        : name === './plugins.cjs' ? { createPluginStore() {} }
        : name === './chatgpt-account.cjs' ? { createChatGptAccount() {} }
        : name === './google-account.cjs' ? { createGoogleAccount() {} }
        : name === './inline-images.cjs' ? { inlineLocalImages: (b) => b }
        : name === './context-menu.cjs' ? { attachContextMenu() {} }
        : name === './limiter.cjs' ? require('../electron/limiter.cjs')
        : name.startsWith('./') ? require(path.join(repoRoot, 'electron', name.slice(2)))
        : require(name)),
      __safeFs: safeFsMod,
      __workspaceSafety: workspaceSafetyMod,
      __pathRel: pathRelMod,
      __restorePoints: restorePointsMod,
      __projectStore: projectStoreMod,
      __filmBoard: filmBoardStub,
      __dirname: path.join(repoRoot, 'electron'),
      process, Buffer, setTimeout, clearTimeout,
    };
    vm.runInNewContext(source, context);
    await Promise.resolve();

    const readHandler = handlers.get('film-board-read');
    const saveScriptHandler = handlers.get('film-board-save-script');
    assert.equal(typeof readHandler, 'function');
    assert.equal(typeof saveScriptHandler, 'function');

    await readHandler({}, filmRoot);
    slowRead = true;
    const pendingReread = readHandler({}, filmsFile);
    const savedFile = await saveScriptHandler({}, 'SCENE 1: Rooftop Beacon\nMaya checks the lantern.\n');
    releaseSlowRead?.();
    await pendingReread;

    assert.equal(savedFile, draftPath);
    assert.equal(await readFile(draftPath, 'utf8'), 'SCENE 1: Rooftop Beacon\nMaya checks the lantern.\n');
  } finally {
    await rm(userDataDir, { recursive: true, force: true });
  }
});
