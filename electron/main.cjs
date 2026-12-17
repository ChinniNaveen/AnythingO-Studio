// AnythingO Studio Electron Main Process (modularized core shell).
// Domain IPC handlers live under electron/ipc/{plugins,project,film,sound,studio3d,cut,agent}.mjs.
const state = {};
const fn = {};

const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell, safeStorage, session } = require('electron');
// Generated games and pages run here, on their own address, so they get their own rules and never touch Flows.
protocol?.registerSchemesAsPrivileged?.([
  { scheme: 'flows-preview', privileges: { standard: true, secure: true } },
  { scheme: 'flows-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const crypto = require('crypto');
const { createQuitCleanup, createGpuClearer, measureSameness } = require(path.join(__dirname, 'quit-cleanup.cjs'));
const comfyGpu = createGpuClearer();
const requests = new Map();
const httpModule = import('./http.mjs');
const sceneModule = import('./scene-plan.mjs');
let safeFsMod;
const safeFs = () => (safeFsMod ||= import('./safe-fs.mjs'));
const isUnc = (p) => {
  if (typeof p !== 'string') return false;
  const s = p.trimStart();
  if (/^[\\/]{2}\?[\\/]UNC[\\/]/i.test(s)) return true;
  if (/^[\\/]{2}\?[\\/][A-Za-z]:[\\/]/.test(s)) return false;
  return /^[\\/]{2}/.test(s);
};
async function safeShellOpen(target) {
  const { classifyOpenTarget } = await safeFs();
  const decision = await classifyOpenTarget(target);
  if (decision.action === 'reject') return decision.reason;
  if (decision.action === 'reveal') { shell.showItemInFolder(decision.path); return ''; }
  return shell.openPath(decision.path);
}
const sceneSettings = new Map();
const sceneJobs = new Map();
const threeRenderJobs = new Map();
// Preserve existing settings, OAuth credentials, recovery data and budget across the rename. A --user-data-dir flag
// (test runs) wins, and then the logs go there too, so a test never touches the real profile (#133).
const studioProfile = require(path.join(__dirname, 'profile-folder.cjs')).profileFolder(process.argv, app.getPath('appData'));
app.setPath('userData', studioProfile.folder);
// Every folder Studio writes outside a film comes from one list (electron/studio-folders.cjs, docs/folders.md).
const tryKnownPath = (read, fallback) => () => {
  try { return read(); }
  catch { return path.join(os.homedir(), fallback); }
};
let studioFolderSet;
const studioPaths = () => (studioFolderSet ||= require('./studio-folders.cjs').studioFolders({
  settings: app.getPath('userData'),
  documents: tryKnownPath(() => app.getPath('documents'), 'Documents'),
  music: tryKnownPath(() => app.getPath('music'), 'Music'),
  pictures: tryKnownPath(() => app.getPath('pictures'), 'Pictures'),
  videos: tryKnownPath(() => app.getPath('videos'), 'Videos'),
}));
if (studioProfile.fromFlag) app.setAppLogsPath(require('./studio-folders.cjs').studioFolders({ settings: studioProfile.folder }).in('logs'));
require('./movie-editor.cjs').registerMovieEditor({ ipcMain, dialog, app, projectPlace: (sub) => projectPlace(sub) });
function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'AnythingO Studio',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    // Our top bar is the title bar. On Windows and Linux the window has no frame and Studio draws its own minimise,
    // maximise and close buttons (src/WindowControls.jsx), so they match the app in light and dark mode. macOS keeps its own.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden' } : { frame: false }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: true },
  });
  win.setMenuBarVisibility(false);
  // Right-click: spelling suggestions for a misspelt word, Add to dictionary, Cut, Copy, Paste (electron/context-menu.cjs).
  require('./context-menu.cjs').attachContextMenu(win.webContents, { Menu });
  // The window only ever shows Flows. Web links open in the person's browser, and nothing else can open or take it over.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^(https:\/\/|mailto:)/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event, url) => { if (url !== win.webContents.getURL() && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) event.preventDefault(); });
  win.webContents.session.setPermissionRequestHandler((_contents, permission, allow) => allow(['media', 'clipboard-sanitized-write', 'fullscreen'].includes(permission)));
  let closeReady = false;
  let closePending = false;
  let allowClose = false;
  let filmAsked = false;
  const ready = (event) => { if (event.sender === win.webContents) closeReady = true; };
  const resolved = (event, shouldClose) => {
    if (event.sender !== win.webContents) return;
    closePending = false;
    if (shouldClose === true && !win.isDestroyed()) { allowClose = true; win.close(); }
    else filmAsked = false;
  };
  ipcMain.on('close-handler-ready', ready);
  ipcMain.on('close-handler-result', resolved);
  win.on('close', (event) => {
    if (allowClose) return;
    if (fn.filmBusy() && !filmAsked) {
      event.preventDefault();
      if (closePending) return;
      closePending = true;
      dialog.showMessageBox(win, { type: 'question', noLink: true, buttons: ['Keep making', 'Stop and close'], defaultId: 0, cancelId: 0,
        title: 'Your film is still being made', message: 'Studio is still making your film. Closing stops it.',
        detail: `${state.filmPageBusy ? `${state.filmPageBusy}\n\n` : ''}The picture or video being made now is lost. Everything already made stays in the film, and next time Make carries on from where it stopped. Studio can't keep making the film while it is closed.` })
        .then(async ({ response }) => {
          closePending = false;
          if (response !== 1 || win.isDestroyed()) return;
          filmAsked = true;
          await stopFilmForClose();
          if (!win.isDestroyed()) win.close();
        }, () => { closePending = false; });
      return;
    }
    if (!closeReady) return;
    event.preventDefault();
    if (!closePending) { closePending = true; win.webContents.send('request-app-close'); }
  });
  const sendState = () => { if (!win.isDestroyed()) win.webContents.send('window-state', { maximized: win.isMaximized(), fullScreen: win.isFullScreen() }); };
  for (const name of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(name, sendState);
  win.on('closed', () => {
    ipcMain.removeListener('close-handler-ready', ready);
    ipcMain.removeListener('close-handler-result', resolved);
  });
  const senderId = win.webContents.id;
  win.webContents.on('destroyed', () => {
    for (const [key, controller] of requests) {
      if (key.startsWith(`${senderId}:`)) { controller.abort(); requests.delete(key); }
    }
    for (const [key, job] of sceneJobs) {
      if (key.startsWith(`${senderId}:`)) { job.cancelled = true; job.child?.kill(); sceneJobs.delete(key); }
    }
    for (const [key, job] of threeRenderJobs) {
      if (key.startsWith(`${senderId}:`)) { job.cancelled = true; job.child?.kill(); threeRenderJobs.delete(key); }
    }
    sceneSettings.delete(senderId);
    state.filmPageBusy = '';
  });
  win.webContents.on('did-start-navigation', (details) => { if (details?.isMainFrame !== false && !details?.isSameDocument) state.filmPageBusy = ''; });
  if (process.env.VITE_DEV_URL) win.loadURL(process.env.VITE_DEV_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}
// Windows sometimes leaves text boxes unable to take typing after a dialog (Electron issue with confirm()).
// Moving focus out of the window and back fixes it.
function refocus(win) { if (!win || win.isDestroyed()) return; win.blur(); win.focus(); win.webContents.focus(); }
fn.refocus = refocus;
// The open project's folder and main file. Files Studio makes while a project is open go in it (see projectPlace).
let projectRoot = '';
let projectFile = '';
let lastSceneFile = '';
Object.defineProperties(state, {
  projectRoot: { enumerable: true, get: () => projectRoot, set: (v) => { projectRoot = v; } },
  projectFile: { enumerable: true, get: () => projectFile, set: (v) => { projectFile = v; } },
  lastSceneFile: { enumerable: true, get: () => lastSceneFile, set: (v) => { lastSceneFile = v; } },
});
const authorizedMediaRoots = new Set();
function registerAuthorizedMediaRoot(folder) {
  if (typeof folder !== 'string' || !folder.trim() || isUnc(folder) || !path.isAbsolute(folder)) return;
  try {
    const real = fs.realpathSync(folder);
    if (!isUnc(real) && fs.statSync(real).isDirectory()) authorizedMediaRoots.add(real);
  } catch { /* Ignore missing or unreadable folders. */ }
}
function getAllowedMediaRoots() {
  const roots = new Set();
  const add = (dir) => {
    if (typeof dir !== 'string' || !dir.trim() || isUnc(dir) || !path.isAbsolute(dir)) return;
    roots.add(dir);
  };
  add(state.projectRoot);
  add(filmSelection.root);
  if (state.lastSceneFile) {
    const sceneDir = path.dirname(state.lastSceneFile);
    add(/^(scenes|3d-scenes)$/i.test(path.basename(sceneDir)) ? path.dirname(sceneDir) : sceneDir);
  }
  for (const s of sceneSettings.values()) {
    if (s?.outputRoot) add(s.outputRoot);
  }
  for (const dir of authorizedMediaRoots) add(dir);
  return [...roots];
}
function normalizeLocalPath(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}
function isWorkspacePathInside(rootDir, targetPath, { allowEqual = true } = {}) {
  if (typeof rootDir !== 'string' || typeof targetPath !== 'string' || !rootDir || !targetPath) return false;
  if (isUnc(rootDir) || isUnc(targetPath)) return false;
  const rel = path.relative(normalizeLocalPath(rootDir), normalizeLocalPath(targetPath));
  if (rel === '') return allowEqual;
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}
function clearOutOfScopeWorkspaceState(nextRoot) {
  if (state.lastSceneFile && (!nextRoot || !isWorkspacePathInside(nextRoot, state.lastSceneFile, { allowEqual: false }))) {
    state.lastSceneFile = '';
  }
  if (filmSelection.root && (!nextRoot || !isWorkspacePathInside(nextRoot, filmSelection.root, { allowEqual: true }))) {
    filmSelection.clear();
    fn.followStills(null);
  }
  for (const dir of [...authorizedMediaRoots]) {
    if (!nextRoot || !isWorkspacePathInside(nextRoot, dir, { allowEqual: true })) {
      authorizedMediaRoots.delete(dir);
    }
  }
  if (nextRoot) registerAuthorizedMediaRoot(nextRoot);
}
// A folder inside the open project (made if needed), or '' when no project is open.
function projectPlace(sub = '') {
  if (!state.projectRoot || !fs.existsSync(state.projectRoot)) return '';
  const folder = sub ? path.join(state.projectRoot, sub) : state.projectRoot;
  try { fs.mkdirSync(folder, { recursive: true }); return folder; } catch { return state.projectRoot; }
}
const inProject = (sub, name) => { const folder = projectPlace(sub); return folder ? (name ? path.join(folder, name) : folder) : name; };
const filmSelection = require(path.join(__dirname, 'film-selection.cjs')).createFilmSelection();
/** Stops the film run and what ComfyUI is making for it, so nothing keeps the graphics card busy after Studio closes. */
async function stopFilmForClose() {
  state.sceneStops += 1; state.sceneRun?.abort(); for (const run of fn.onlineRuns) run.abort(); state.filmPageBusy = '';
  if (!fn.ownComfy()) return;
  const post = (url, body) => fetch(`http://127.0.0.1:8188${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(3000) }).catch(() => {});
  await Promise.all([post('/interrupt'), post('/queue', { clear: true })]);
  await post('/free', { unload_models: true, free_memory: true }); // its models held about 11.7 GB of the 12 GB card while idle
}
// Double-clicking a .flow file starts Flows with its path, or hands it to the window that is already open.
const flowArg = (argv) => argv.slice(1).find((arg) => /\.(flow|anythingo|films|scene)$/i.test(arg) && fs.existsSync(arg));
state.pendingFlow = flowArg(process.argv);

const workspaceSafetyCtx = (...args) => fn.workspaceSafetyCtx(...args);
const readProjectOrFilm = (...args) => fn.readProjectOrFilm(...args);

function loadModule(rel) {
  const withVmFallback = (thunk) => {
    try {
      return Promise.resolve(thunk()).catch((err) => (
        err?.code === 'ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING'
          ? Promise.resolve(require(path.join(__dirname, rel)))
          : Promise.reject(err)
      ));
    } catch (err) {
      if (err?.code === 'ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING') {
        return Promise.resolve(require(path.join(__dirname, rel)));
      }
      throw err;
    }
  };
  switch (rel) {
    case './http.mjs': return httpModule;
    case './scene-plan.mjs': return sceneModule;
    case './safe-fs.mjs': return withVmFallback(() => safeFs());
    case './workspace-safety.mjs': return withVmFallback(() => import('./workspace-safety.mjs'));
    case './path-rel.mjs': return withVmFallback(() => import('./path-rel.mjs'));
    case './restore-points.mjs': return withVmFallback(() => import('./restore-points.mjs'));
    case './project-store.mjs': return withVmFallback(() => import('./project-store.mjs'));
    case './film-board.mjs': return withVmFallback(() => import('./film-board.mjs'));
    case './film-scene.mjs': return withVmFallback(() => import('./film-scene.mjs'));
    case './stills-watch.mjs': return withVmFallback(() => import('./stills-watch.mjs'));
    case './agent-connect.mjs': return withVmFallback(() => import('./agent-connect.mjs'));
    case './agent-batch.mjs': return withVmFallback(() => import('./agent-batch.mjs'));
    case './agent-shots.mjs': return withVmFallback(() => import('./agent-shots.mjs'));
    case './made-with.mjs': return withVmFallback(() => import('./made-with.mjs'));
    case './local-reference-run.mjs': return withVmFallback(() => import('./local-reference-run.mjs'));
    case './photoreal.mjs': return withVmFallback(() => import('./photoreal.mjs'));
    default: return withVmFallback(() => import(rel));
  }
}

const photorealFfmpeg = async () => {
  const ffmpegPath = await fn.filmFfmpeg();
  const { execFile } = require('node:child_process');
  return (args) => new Promise((resolve, reject) => execFile(ffmpegPath, args, { windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    (error, _out, stderr) => (error ? reject(new Error(`ffmpeg: ${String(stderr || error.message).slice(-400)}`)) : resolve())));
};

const ipcCtx = {
  app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell, safeStorage, session,
  path, fs, spawn, crypto, __dirname,
  requireElectron: (id) => require(id),
  loadModule, photorealFfmpeg,
  createQuitCleanup, createGpuClearer, measureSameness, comfyGpu,
  requests, httpModule, sceneModule, safeFs, isUnc, safeShellOpen,
  sceneSettings, sceneJobs, threeRenderJobs, studioPaths,
  authorizedMediaRoots, registerAuthorizedMediaRoot, getAllowedMediaRoots,
  normalizeLocalPath, isWorkspacePathInside, clearOutOfScopeWorkspaceState,
  projectPlace, inProject, filmSelection, flowArg,
  state, fn,
};

require(path.join(__dirname, 'ipc', 'plugins.mjs')).registerPluginsIpc(ipcCtx);
require(path.join(__dirname, 'ipc', 'project.mjs')).registerProjectIpc(ipcCtx);
require(path.join(__dirname, 'ipc', 'film.mjs')).registerFilmIpc(ipcCtx);
require(path.join(__dirname, 'ipc', 'sound.mjs')).registerSoundIpc(ipcCtx);
require(path.join(__dirname, 'ipc', 'studio3d.mjs')).registerStudio3dIpc(ipcCtx);
require(path.join(__dirname, 'ipc', 'cut.mjs')).registerCutIpc(ipcCtx);
require(path.join(__dirname, 'ipc', 'multilang-codeshorts.mjs')).registerMultilangCodeShortsIpc(ipcCtx);
require(path.join(__dirname, 'ipc', 'agent.mjs')).registerAgentIpc(ipcCtx);

const cleanupOnQuit = createQuitCleanup(() => ({
  studioTool: state.studioTool,
  comfyWatch: state.comfyWatch,
  listener: state.listener,
  agentBridgeOne: state.agentBridgeOne,
  chatJob: state.chatJob,
  chatAsks: fn.chatAsks,
  soundJob: state.soundJob,
  notesJob: state.notesJob,
  motionJob: state.motionJob,
  motionWindows: fn.motionWindows,
  cutToolsOne: state.cutToolsOne,
  stillsWatch: state.stillsWatch,
  clearStillsWatch: () => { state.stillsWatch = null; fn.stillsDone.clear(); },
  overnightBlock: state.overnightBlock,
  stopPowerSaveBlocker: (id) => { require('electron').powerSaveBlocker.stop(id); state.overnightBlock = null; },
  sourceRun: state.sourceRun,
  modelInstall: state.modelInstall,
  sceneRun: state.sceneRun,
  onlineRuns: fn.onlineRuns,
  pageVideoRuns: fn.pageVideoRuns,
  onlineReferenceRuns: fn.onlineReferenceRuns,
  soundJobs: fn.soundJobs,
  sceneJobs,
  studio3dExporter: state.studio3dExporter,
  requests,
  mediaLengthTimer: state.mediaLengthTimer,
}));
app.on('will-quit', () => {
  cleanupOnQuit();
  try { state.ollamaServiceInst?.stop?.(); } catch {}
});
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_event, argv) => {
    const win = BrowserWindow.getAllWindows()[0];
    // A Studio left running with no window (17 Nov 2026, after an update restart) opens one when started again,
    // instead of ignoring the desktop icon forever.
    if (!win) { if (app.isReady()) createWindow(); return; }
    if (win.isMinimized()) win.restore();
    win.focus();
    const file = flowArg(argv);
    if (file) { state.pendingFlow = file; win.webContents.send('file-opened'); }
  });
  app.whenReady().then(() => {
    fn.brainStore().catch(() => {}); // the Studio brain's folder, before any film step reads its board
    protocol?.handle?.('flows-preview', (request) => {
      const html = fn.previews.get(new URL(request.url).pathname.slice(1));
      if (html === undefined) return new Response('', { status: 404 });
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob: https:; media-src data: blob: https:; font-src data:; sandbox allow-scripts" } });
    });
    protocol?.handle?.('flows-media', async (request) => {
      try {
        const { Readable } = require('node:stream');
        const { resolveMediaRequest } = await import('./media-stream.mjs');
        const resolved = await resolveMediaRequest({
          url: request.url,
          rangeHeader: request.headers?.get?.('range') || '',
          allowedRoots: getAllowedMediaRoots(),
        });
        if (resolved.status !== 200 && resolved.status !== 206) {
          return new Response('', { status: resolved.status, headers: resolved.headers });
        }
        if (String(request.method || 'GET').toUpperCase() === 'HEAD') {
          return new Response(null, { status: resolved.status, headers: resolved.headers });
        }
        if (resolved.size === 0) {
          return new Response(new Uint8Array(0), { status: resolved.status, headers: resolved.headers });
        }
        const nodeStream = fs.createReadStream(resolved.filePath, { start: resolved.start, end: resolved.end });
        const webStream = Readable.toWeb(nodeStream);
        return new Response(webStream, { status: resolved.status, headers: resolved.headers });
      } catch {
        return new Response('', { status: 403 });
      }
    });
    // Let Studio's frame open local tools that refuse "cross-site" requests (ComfyUI shows a white page otherwise).
    const { isStudioFrame, isLocalResult } = require(path.join(__dirname, 'studio.cjs'));
    session?.defaultSession?.webRequest.onBeforeSendHeaders({ urls: ['http://127.0.0.1/*', 'http://localhost/*', 'http://[::1]/*', 'http://127.0.0.1:*/*', 'http://localhost:*/*', 'http://[::1]:*/*'] }, (details, done) => {
      try {
        const parent = details.frame?.parent;
        const topLevelFrame = !!parent && !parent.parent;
        const fromFlowsPage = !!details.frame && !details.frame.parent; // Flows' own page, not a page inside a frame
        if (isLocalResult({ url: details.url, resourceType: details.resourceType, fromFlowsPage })
          || (details.resourceType === 'subFrame' && topLevelFrame && isStudioFrame({ url: details.url, resourceType: details.resourceType, topLevelFrame }, fn.studio().read().tools))) {
          delete details.requestHeaders['Sec-Fetch-Site'];
        }
      } catch { /* Never block a request because of this check. */ }
      done({ requestHeaders: details.requestHeaders });
    });
    createWindow();
    { const timer = setTimeout(fn.youtubeTick, 60000); timer.unref?.(); }
    fn.agentBridge().resume().catch(() => { /* The switch in AI models and keys shows it is off. */ });
    if (app.isPackaged) require('./file-icon.cjs').registerFlowFiles(process.execPath).catch(() => { /* Icons are a nicety; never block start-up. */ });
    try { fn.studio().startAll().catch(() => { /* The Studio tab shows the problem when opened. */ }); }
    catch { /* A broken studio setting must never stop AnythingO Studio from opening. */ }
  });
}
app.on('window-all-closed', () => app.quit());
