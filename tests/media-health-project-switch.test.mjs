import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function loadMainHarness(userDataDir) {
  const handlers = new Map();
  const ipcMain = {
    handle: (ch, fn) => handlers.set(ch, fn),
    on: () => {},
  };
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
      showSaveDialog: async () => ({ canceled: true }),
    },
  };

  const [safeFsMod, workspaceSafetyMod, pathRelMod, restorePointsMod, projectStoreMod] = await Promise.all([
    import('../electron/safe-fs.mjs'),
    import('../electron/workspace-safety.mjs'),
    import('../electron/path-rel.mjs'),
    import('../electron/restore-points.mjs'),
    import('../electron/project-store.mjs'),
  ]);

  const filmBoardStub = {
    readFilmBoard: async (target) => ({
      root: fs.statSync(target).isDirectory() ? target : path.dirname(target),
      shots: [],
      scenes: [],
    }),
  };

  const mainPath = path.join(repoRoot, 'electron', 'main.cjs');
  const source = fs.readFileSync(mainPath, 'utf8')
    .replaceAll("import('./http.mjs')", 'Promise.resolve({})')
    .replaceAll("import('./scene-plan.mjs')", 'Promise.resolve({})')
    .replaceAll("import('./safe-fs.mjs')", 'Promise.resolve(__safeFs)')
    .replaceAll("import('./workspace-safety.mjs')", 'Promise.resolve(__workspaceSafety)')
    .replaceAll("import('./path-rel.mjs')", 'Promise.resolve(__pathRel)')
    .replaceAll("import('./restore-points.mjs')", 'Promise.resolve(__restorePoints)')
    .replaceAll("import('./project-store.mjs')", 'Promise.resolve(__projectStore)')
    .replaceAll("import('./film-board.mjs')", 'Promise.resolve(__filmBoard)')
    .replaceAll("import('./stills-watch.mjs')", 'Promise.resolve({ watchStills: () => ({ stop() {} }) })')
    .concat('\n;globalThis.__testHooks = { workspaceSafetyCtx, filmSelection, readProjectOrFilm, getState: () => ({ projectRoot, projectFile, lastSceneFile, filmRoot: filmSelection.root }) };\n');

  const context = {
    require: (name) => name === 'electron' ? fakeElectron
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
      : require(name),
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

  return { handlers, hooks: context.__testHooks };
}

async function seedProjectWithMissingMedia(baseDir, name) {
  const projRoot = path.join(baseDir, name);
  const filmRoot = path.join(projRoot, 'films', name);
  const sceneFile = path.join(projRoot, 'scenes', 'chase.scene');
  await mkdir(filmRoot, { recursive: true });
  await mkdir(path.dirname(sceneFile), { recursive: true });

  await writeFile(path.join(filmRoot, `${name}.films`), JSON.stringify({ name }));
  await writeFile(path.join(filmRoot, 'flows-film-details.json'), JSON.stringify({
    filmName: name,
    shotFrames: { '1.1': { start: '03-stills/missing-frame.png' } },
  }, null, 2));
  await writeFile(sceneFile, JSON.stringify({
    title: `${name} Scene`,
    characters: [{ name: 'Lead', reference: '02-look/missing-lead.png' }],
    shots: [],
  }, null, 2));

  const projFile = path.join(projRoot, `${name}.anythingo`);
  await writeFile(projFile, JSON.stringify({
    app: 'AnythingO Studio',
    kind: 'project',
    version: 2,
    name,
    film: `films/${name}`,
    workflows: [],
    scenes: [],
    edits: [],
  }, null, 2));

  return { projRoot, projFile, filmRoot, sceneFile };
}

test('project-create and project-root-set (even when prevRoot === projectRoot) clear stale filmSelection and lastSceneFile', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mh-switch-create-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const { handlers, hooks } = await loadMainHarness(path.join(dir, 'AppData'));
  const projectsDir = path.join(dir, 'Projects');
  await mkdir(projectsDir, { recursive: true });

  // 1. Open "The Last Light" with missing film & scene media
  const lastLight = await seedProjectWithMissingMedia(projectsDir, 'The Last Light');
  await handlers.get('project-open-path')({}, lastLight.projFile);
  await handlers.get('film-board-read')({}, lastLight.filmRoot);
  await handlers.get('open-scene-path')({}, lastLight.sceneFile);

  const scanA = await handlers.get('media-health-scan')({});
  assert.ok(scanA.summary.missingCount >= 2, 'The Last Light reports its missing film & scene files');
  assert.equal(hooks.workspaceSafetyCtx().filmRoot, path.resolve(lastLight.filmRoot));
  assert.equal(hooks.workspaceSafetyCtx().sceneFile, path.resolve(lastLight.sceneFile));

  // 2. Switch to a brand new empty project "testing" via project-create
  const testingFile = await handlers.get('project-create')(
    {},
    projectsDir,
    'testing',
    JSON.stringify({ app: 'AnythingO Studio', kind: 'project', version: 2, name: 'testing' }),
    false,
  );
  const testingRoot = path.dirname(testingFile);

  // Immediately after project-create (BEFORE project-root-set), stale filmSelection & lastSceneFile must already be gone!
  assert.equal(hooks.filmSelection.root, null, 'project-create clears out-of-scope filmSelection');
  assert.equal(hooks.getState().lastSceneFile, '', 'project-create clears out-of-scope lastSceneFile');
  assert.equal(hooks.workspaceSafetyCtx().filmRoot, '');
  assert.equal(hooks.workspaceSafetyCtx().sceneFile, '');

  const scanBImmediate = await handlers.get('media-health-scan')({});
  assert.equal(scanBImmediate.summary.missingCount, 0, 'new empty project never inherits old project missing files');
  assert.equal(scanBImmediate.summary.externalCount, 0);

  // 3. Even if stale filmSelection or lastSceneFile existed while prevRoot === projectRoot, project-root-set still clears them!
  await handlers.get('film-board-read')({}, lastLight.filmRoot);
  await handlers.get('open-scene-path')({}, lastLight.sceneFile);
  assert.equal(hooks.getState().projectRoot, testingRoot);
  // prevRoot === projectRoot here!
  await handlers.get('project-root-set')({}, testingRoot);
  assert.equal(hooks.filmSelection.root, null, 'project-root-set clears out-of-scope filmSelection even when prevRoot === projectRoot');
  assert.equal(hooks.getState().lastSceneFile, '', 'project-root-set clears out-of-scope lastSceneFile even when prevRoot === projectRoot');

  const scanBAfterRootSet = await handlers.get('media-health-scan')({});
  assert.equal(scanBAfterRootSet.summary.missingCount, 0);

  // 4. Clearing projectRoot to '' (leaving project mode) also clears filmSelection and lastSceneFile
  const testingScene = path.join(testingRoot, 'scenes', 'local.scene');
  await mkdir(path.dirname(testingScene), { recursive: true });
  await writeFile(testingScene, JSON.stringify({ title: 'Local', shots: [] }));
  const testingFilm = path.join(testingRoot, 'films', 'testing');
  await mkdir(testingFilm, { recursive: true });
  await handlers.get('film-board-read')({}, testingFilm);
  await handlers.get('open-scene-path')({}, testingScene);
  assert.equal(hooks.filmSelection.root, path.resolve(testingFilm));
  assert.equal(hooks.getState().lastSceneFile, path.resolve(testingScene));

  await handlers.get('project-root-set')({}, '');
  assert.equal(hooks.filmSelection.root, null, 'project-root-set("") clears filmSelection');
  assert.equal(hooks.getState().lastSceneFile, '', 'project-root-set("") clears lastSceneFile');
});

test('readProjectOrFilm and project-save clear out-of-scope state while preserving in-scope state', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mh-switch-open-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const { handlers, hooks } = await loadMainHarness(path.join(dir, 'AppData'));
  const projectsDir = path.join(dir, 'Projects');
  const alpha = await seedProjectWithMissingMedia(projectsDir, 'Alpha');
  const beta = await seedProjectWithMissingMedia(projectsDir, 'Beta');
  const outsideFilm = path.join(dir, 'StandaloneFilm');
  await mkdir(outsideFilm, { recursive: true });
  await writeFile(path.join(outsideFilm, 'Standalone.films'), JSON.stringify({ name: 'Standalone' }));

  // Open Alpha and select its own film + scene
  await hooks.readProjectOrFilm(alpha.projFile);
  await handlers.get('film-board-read')({}, alpha.filmRoot);
  await handlers.get('open-scene-path')({}, alpha.sceneFile);
  assert.equal(hooks.filmSelection.root, path.resolve(alpha.filmRoot));
  assert.equal(hooks.getState().lastSceneFile, path.resolve(alpha.sceneFile));

  // Re-opening Alpha preserves its own in-scope film & scene
  await hooks.readProjectOrFilm(alpha.projFile);
  assert.equal(hooks.filmSelection.root, path.resolve(alpha.filmRoot), 'in-scope film preserved on same-project open');
  assert.equal(hooks.getState().lastSceneFile, path.resolve(alpha.sceneFile), 'in-scope scene preserved on same-project open');

  // Switching to Beta via readProjectOrFilm clears Alpha's film & scene
  await hooks.readProjectOrFilm(beta.projFile);
  assert.equal(hooks.filmSelection.root, null, 'readProjectOrFilm clears previous project filmSelection');
  assert.equal(hooks.getState().lastSceneFile, '', 'readProjectOrFilm clears previous project lastSceneFile');
  assert.equal(hooks.workspaceSafetyCtx().projectRoot, path.dirname(beta.projFile));

  // Opening a standalone .films (no .anythingo) clears Beta's projectFile, filmSelection, and lastSceneFile
  await handlers.get('film-board-read')({}, beta.filmRoot);
  await handlers.get('open-scene-path')({}, beta.sceneFile);
  const filmOnly = await hooks.readProjectOrFilm(path.join(outsideFilm, 'Standalone.films'));
  assert.equal(filmOnly.file, '');
  assert.equal(hooks.getState().projectFile, '', 'opening standalone .films clears prior projectFile');
  assert.equal(hooks.filmSelection.root, null, 'opening standalone .films clears prior project filmSelection');
  assert.equal(hooks.getState().lastSceneFile, '', 'opening standalone .films clears prior project lastSceneFile');

  // project-save into Alpha clears Beta's out-of-scope film & scene, while saving inside Alpha keeps Alpha's
  await handlers.get('film-board-read')({}, beta.filmRoot);
  await handlers.get('open-scene-path')({}, beta.sceneFile);
  await handlers.get('project-save')({}, alpha.projFile, JSON.stringify({
    app: 'AnythingO Studio',
    kind: 'project',
    version: 2,
    name: 'Alpha',
    film: 'films/Alpha',
    workflows: [],
    scenes: [],
    edits: [],
  }));
  assert.equal(hooks.filmSelection.root, null, 'project-save clears out-of-scope filmSelection');
  assert.equal(hooks.getState().lastSceneFile, '', 'project-save clears out-of-scope lastSceneFile');

  // Saving inside Alpha while Alpha's own film & scene are active preserves them
  await handlers.get('film-board-read')({}, alpha.filmRoot);
  await handlers.get('open-scene-path')({}, alpha.sceneFile);
  await handlers.get('project-save')({}, alpha.projFile, JSON.stringify({
    app: 'AnythingO Studio',
    kind: 'project',
    version: 2,
    name: 'Alpha',
    film: 'films/Alpha',
    workflows: [],
    scenes: [],
    edits: [],
  }));
  assert.equal(hooks.filmSelection.root, path.resolve(alpha.filmRoot));
  assert.equal(hooks.getState().lastSceneFile, path.resolve(alpha.sceneFile));
});

test('workspaceSafetyCtx defensively excludes out-of-scope paths and resists sibling prefix collisions', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mh-prefix-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const { handlers, hooks } = await loadMainHarness(path.join(dir, 'AppData'));
  const projShort = path.join(dir, 'test');
  const projLong = path.join(dir, 'testing');
  const filmInLong = path.join(projLong, 'films', 'Dawn');
  const sceneInLong = path.join(projLong, 'scenes', 'leak.scene');

  await mkdir(projShort, { recursive: true });
  await mkdir(path.join(filmInLong, '07-export'), { recursive: true });
  await mkdir(path.dirname(sceneInLong), { recursive: true });
  await writeFile(sceneInLong, JSON.stringify({ title: 'Leak', shots: [] }));

  // Activate project "test", then sneakily load film/scene from sibling "testing" (prefix trap!)
  await handlers.get('project-root-set')({}, projShort);
  await handlers.get('film-board-read')({}, filmInLong);
  await handlers.get('open-scene-path')({}, sceneInLong);

  const ctx = hooks.workspaceSafetyCtx();
  assert.equal(ctx.projectRoot, projShort);
  assert.equal(ctx.filmRoot, '', 'workspaceSafetyCtx excludes sibling prefix filmRoot');
  assert.equal(ctx.sceneFile, '', 'workspaceSafetyCtx excludes sibling prefix sceneFile');
  assert.notEqual(ctx.cutsDir, path.join(path.resolve(filmInLong), '07-export'), 'cutsDir must not inherit out-of-scope filmRoot');

  // Verify Windows case-insensitive path matching keeps valid in-scope film/scene
  if (process.platform === 'win32') {
    const filmInShort = path.join(projShort, 'films', 'Local');
    const sceneInShort = path.join(projShort, 'scenes', 'local.scene');
    await mkdir(filmInShort, { recursive: true });
    await mkdir(path.dirname(sceneInShort), { recursive: true });
    await writeFile(sceneInShort, JSON.stringify({ title: 'Local', shots: [] }));

    await handlers.get('project-root-set')({}, projShort.toUpperCase());
    await handlers.get('film-board-read')({}, filmInShort.toLowerCase());
    await handlers.get('open-scene-path')({}, sceneInShort.toLowerCase());

    const winCtx = hooks.workspaceSafetyCtx();
    assert.equal(winCtx.filmRoot.toLowerCase(), filmInShort.toLowerCase());
    assert.equal(winCtx.sceneFile.toLowerCase(), sceneInShort.toLowerCase());
  }
});
