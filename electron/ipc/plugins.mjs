// AnythingO Studio Main-Process IPC Domain: plugins
export function registerPluginsIpc(ctx) {
  const {
    app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell, safeStorage, session,
    path, fs, spawn, crypto, __dirname, requireElectron, loadModule,
    createQuitCleanup, createGpuClearer, measureSameness, comfyGpu,
    requests, httpModule, sceneModule, safeFs, isUnc, safeShellOpen,
    sceneSettings, sceneJobs, threeRenderJobs, studioPaths,
    authorizedMediaRoots, registerAuthorizedMediaRoot, getAllowedMediaRoots,
    normalizeLocalPath, isWorkspacePathInside, clearOutOfScopeWorkspaceState,
    projectPlace, inProject, filmSelection, flowArg,
    state, fn,
  } = ctx;
  const require = requireElectron;

const previews = new Map();
fn.previews = previews;
ipcMain.handle('preview-put', (_event, html) => {
  const id = require('node:crypto').randomUUID();
  previews.set(id, String(html).slice(0, 20 * 1024 * 1024));
  for (const old of previews.keys()) { if (previews.size <= 30) break; previews.delete(old); }
  return `flows-preview://page/${id}`;
});
const { createPluginStore, applyPluginList } = requireElectron('./plugins.cjs');
const pluginCatalog = requireElectron('./plugin-catalog.cjs');
const { createChatGptAccount } = requireElectron('./chatgpt-account.cjs');
const { createGoogleAccount } = requireElectron('./google-account.cjs');
let pluginStore;
let chatGptAccount;
let googleAccount;
function plugins() { return pluginStore ||= createPluginStore({ directory: app.getPath('userData'), safeStorage }); }
fn.plugins = plugins;
function chatgpt() { return chatGptAccount ||= createChatGptAccount({ directory: app.getPath('userData'), safeStorage, openExternal: (url) => shell.openExternal(url) }); }
function google() { return googleAccount ||= createGoogleAccount({ directory: app.getPath('userData'), safeStorage, openExternal: (url) => shell.openExternal(url) }); }
fn.google = google;
// The plugin list: the saved copy straight away, then the latest from the backend. Offline, Flows just keeps what it has.
// A newer version of a plugin waits for its Update button, like an editor's extensions.
let pluginState = null;
const pluginBox = { seal: (text) => { if (!safeStorage.isEncryptionAvailable()) throw new Error('Encrypted storage is unavailable on this device.'); return safeStorage.encryptString(text); }, open: (data) => safeStorage.decryptString(data) };
const usePluginList = (latest) => {
  // A list that can't be put together with what is installed must never stop Studio (#233).
  const { list, inUse } = pluginCatalog.listInUse(pluginCatalog.bundled, latest, () => pluginCatalog.readApplied(app.getPath('userData'), pluginBox), (words) => console.error(words));
  latest = list;
  applyPluginList(inUse.plugins);
  // #233: prices and model limits follow the list in use here too, so the spending limit holds the price people see.
  pluginCatalog.useProfiles(inUse).catch((error) => console.error('Prices from the plugin list could not be used:', error.message));
  pluginState = { latest, inUse, updates: pluginCatalog.pendingUpdates(inUse, latest) };
  return pluginState;
};
const currentPlugins = () => pluginState || usePluginList(pluginCatalog.loadCatalog(app.getPath('userData')));
fn.currentPlugins = currentPlugins;
const pluginView = () => ({ catalog: currentPlugins().inUse, updates: currentPlugins().updates });
ipcMain.handle('plugin-catalog', async () => {
  const { catalog } = await pluginCatalog.refreshCatalog(app.getPath('userData'));
  usePluginList(catalog);
  return pluginView();
});
const flowsAccount = () => requireElectron('./flows-account.cjs').createFlowsAccount({ directory: app.getPath('userData'), safeStorage, config: currentPlugins().inUse.account, openBrowser: (url) => shell.openExternal(url) });
fn.flowsAccount = flowsAccount;
ipcMain.handle('flows-account-status', () => flowsAccount().status());
ipcMain.handle('flows-account-sign-in', () => flowsAccount().signIn());
ipcMain.handle('flows-account-sign-out', () => flowsAccount().signOut());
ipcMain.handle('flows-account-buy', (_event, pack) => flowsAccount().buy(pack));
const appUpgrade = () => requireElectron('./app-update.cjs');
state.upgradeRun = null;
// Updates come from the signed plugin list or from an update folder the person picks (#122): the newer one wins.
const updateSourceFile = () => studioPaths().in('updateSource');
const updateFolder = () => { try { return String(JSON.parse(fs.readFileSync(updateSourceFile(), 'utf8')).folder || ''); } catch { return ''; } };
const saveUpdateFolder = (folder) => { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.writeFileSync(updateSourceFile(), JSON.stringify({ folder }, null, 2)); };
const currentUpgrade = async () => appUpgrade().pickUpgrade(appUpgrade().availableUpgrade(currentPlugins().latest, app.getVersion()), await appUpgrade().folderUpgrade(updateFolder(), app.getVersion()));
ipcMain.handle('app-upgrade-check', async () => { const upgrade = await currentUpgrade(); return upgrade ? { version: upgrade.version, bytes: upgrade.bytes, notes: upgrade.notes, folder: Boolean(upgrade.folder) } : null; });
ipcMain.handle('app-upgrade-source', () => ({ folder: updateFolder(), version: app.getVersion() }));
ipcMain.handle('app-upgrade-choose-folder', async () => {
  const result = await dialog.showOpenDialog({ title: 'Folder with AnythingO Studio updates', properties: ['openDirectory'], defaultPath: updateFolder() || undefined });
  if (result.canceled || !result.filePaths[0]) return { folder: updateFolder() };
  saveUpdateFolder(result.filePaths[0]);
  return { folder: result.filePaths[0] };
});
ipcMain.handle('app-upgrade-clear-folder', () => { saveUpdateFolder(''); return { folder: '' }; });
ipcMain.handle('app-upgrade-install', async (event) => {
  // The newest details are read here in the main side, never taken from the page.
  const upgrade = await currentUpgrade();
  if (!upgrade) throw new Error('AnythingO Studio is up to date.');
  if (state.upgradeRun) throw new Error('The upgrade is already downloading.');
  state.upgradeRun = new AbortController();
  try {
    const file = upgrade.folder
      ? await appUpgrade().checkFolderInstaller(upgrade)
      : await appUpgrade().downloadUpgrade(upgrade, studioPaths().in('upgrades'), { signal: state.upgradeRun.signal, onBytes: (done, total) => { if (!event.sender.isDestroyed()) event.sender.send('app-upgrade-event', { done, total }); } });
    const answer = await dialog.showMessageBox({ type: 'question', title: 'Upgrade AnythingO Studio', message: `AnythingO Studio ${upgrade.version} is ready.`, detail: 'AnythingO Studio closes, installs the upgrade and opens again. Your films stay as they are. Save your work first.', buttons: ['Install now', 'Not now'], defaultId: 0, cancelId: 1 });
    if (answer.response !== 0) return { ready: true };
    appUpgrade().runInstaller(file, process.execPath, { quit: () => appUpgrade().quitForInstall(app, () => BrowserWindow.getAllWindows(), { beforeExit: () => state.agentBridgeOne?.stop() }) });
    return { installing: true };
  } catch (error) { if (state.upgradeRun?.signal.aborted) return { stopped: true }; throw error; } finally { state.upgradeRun = null; }
});
ipcMain.handle('app-upgrade-stop', () => { state.upgradeRun?.abort(); return true; });
// Empty cache (#228): files Studio makes again by itself (electron/cache.mjs). Installers are skipped while one downloads.
ipcMain.handle('cache-status', async () => { const { cacheParts, cacheSize } = await import('../cache.mjs'); return cacheSize(cacheParts(studioPaths()), { skip: state.upgradeRun ? ['upgrades'] : [] }); });
ipcMain.handle('cache-empty', async () => {
  clearTimeout(state.mediaLengthTimer); state.mediaLengthTimer = null; state.mediaLengthCache = null;
  const { cacheParts, cacheSize, emptyCache } = await import('../cache.mjs');
  const skip = state.upgradeRun ? ['upgrades'] : [];
  const result = await emptyCache(cacheParts(studioPaths()), { skip });
  return { ...result, after: await cacheSize(cacheParts(studioPaths()), { skip }) };
});
// Update from GitHub inside Studio (#148): the git checkout the update folder sits in is checked for a newer main,
// and one click pulls, builds and installs it. See electron/source-update.cjs.
const sourceUpdate = () => requireElectron('./source-update.cjs');
state.sourceRun = null;
/** True while a ComfyUI that Studio started (on the usual port) is running: closing Studio stops it. */
const ownComfy = () => studio().startedUrls().some((url) => /^https?:\/\/(127\.0\.0\.1|localhost):8188\b/i.test(url));
fn.ownComfy = ownComfy;
const sourceStateFile = () => studioPaths().in('sourceUpdate');
const sourceState = () => { try { return JSON.parse(fs.readFileSync(sourceStateFile(), 'utf8')); } catch { return {}; } };
const saveSourceState = (patch) => { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.writeFileSync(sourceStateFile(), JSON.stringify({ ...sourceState(), ...patch }, null, 2)); };
const builtAlready = async (version) => { const offer = await appUpgrade().folderUpgrade(updateFolder(), app.getVersion()); return !!offer && !appUpgrade().isNewer(version, offer.version); };
// While an update runs, its steps live here, so closing and opening About shows them again (and never fetches
// alongside the update's own git steps).
let sourceProgress = null;
ipcMain.handle('app-source-check', async () => {
  if (state.sourceRun && sourceProgress) return { ...sourceProgress.found, building: true, progress: sourceProgress };
  const dir = sourceUpdate().buildFolder(updateFolder());
  if (!dir) return { noFolder: true };
  const missing = await sourceUpdate().missingTools(sourceUpdate().spawnRun);
  if (missing) return { missing };
  const found = await sourceUpdate().checkSource({ dir, current: app.getVersion(), run: sourceUpdate().spawnRun });
  if (!found) return { upToDate: true, version: app.getVersion(), current: app.getVersion() };
  return { ...found, current: app.getVersion(), built: await builtAlready(found.version), minutes: sourceUpdate().minutesText(sourceState().buildMs), building: !!state.sourceRun };
});
ipcMain.handle('app-source-update', async (event, options = {}) => {
  if (state.sourceRun) throw new Error('The update is already running.');
  const dir = sourceUpdate().buildFolder(updateFolder());
  if (!dir) throw new Error('Choose the update folder first (About > Updates).');
  // Events go to every window, so a reopened About card follows the same run.
  const send = (update) => {
    if (sourceProgress) { if (update.id === 'wait') { sourceProgress.waiting = update.reason; sourceProgress.canStopJob = !!update.canStopJob; } else if (update.id) sourceProgress.steps[update.id] = update; }
    for (const win of BrowserWindow.getAllWindows()) if (!win.webContents.isDestroyed()) win.webContents.send('app-source-event', update);
  };
  const persistUpdateLog = (result) => {
    try {
      const logsDir = studioPaths().in('logs');
      fs.mkdirSync(logsDir, { recursive: true });
      const header = `[${new Date().toISOString()}] version=${app.getVersion()} failed=${result?.failed || ''} error=${result?.error || ''} ready=${!!result?.ready} installing=${!!result?.installing}`;
      const body = [header, result?.message ? `message: ${result.message}` : '', Array.isArray(result?.failedTests) && result.failedTests.length ? `failedTests: ${result.failedTests.join('; ')}` : '', ...(Array.isArray(result?.log) ? result.log : [])].filter(Boolean).join('\n') + '\n';
      fs.writeFileSync(path.join(logsDir, 'source-update.log'), body, 'utf8');
    } catch { /* best-effort diagnostic log */ }
  };
  const finish = (result) => { persistUpdateLog(result); send({ final: result }); return result; };
  state.sourceRun = new AbortController();
  try {
    const found = await sourceUpdate().checkSource({ dir, current: app.getVersion(), run: sourceUpdate().spawnRun });
    if (!found) return finish({ upToDate: true });
    const built = await builtAlready(found.version);
    sourceProgress = { found: { ...found, current: app.getVersion(), built, minutes: sourceUpdate().minutesText(sourceState().buildMs) }, steps: {}, waiting: '' };
    // Building waits only while another build (the older auto-build task, or a program started from the build folder)
    // is using the same checkout, so npm ci doesn't trip over its files (Naveen, 14 Nov 2026). Never for ComfyUI or a
    // film run: it runs at low priority beside them (18 Nov 2026). The install waits for those, below.
    const busy = () => sourceUpdate().otherBuildBusy(dir, { run: sourceUpdate().spawnRun });
    const result = await sourceUpdate().runUpdate({ dir, run: sourceUpdate().spawnRun, busy, signal: state.sourceRun.signal, onStep: send, onWait: (reason) => send({ id: 'wait', reason }), alreadyBuilt: built, steps: sourceUpdate().stepsFor({ skipTests: !!options?.skipTests }) });
    if (!result.ready) return finish(result);
    if (!result.skipped) saveSourceState({ buildMs: result.buildMs, built: found.version, at: new Date().toISOString() });
    // Keep only the newest two installers in the release folder, so old ones don't pile up.
    sourceUpdate().pruneInstallers(updateFolder(), 2);
    // Closing Studio stops a film run and the ComfyUI Studio started, so only those hold the install up; the card offers
    // "Stop the job and update". A ComfyUI started outside Studio keeps running and never holds it up.
    const installBusy = () => sourceUpdate().installBusy({ film: fn.filmBusy() ? (state.filmPageBusy || 'film jobs') : '', ownComfy: ownComfy() });
    const free = await sourceUpdate().waitUntilFree(installBusy, { signal: state.sourceRun.signal, everyMs: 5e3, onWait: (reason) => send({ id: 'wait', reason, canStopJob: !!reason }) });
    if (!free) return finish({ stopped: true, log: result.log || [] });
    send({ id: 'install', state: 'running' });
    let upgrade = null; let file = '';
    try {
      upgrade = await appUpgrade().folderUpgrade(updateFolder(), app.getVersion());
      if (!upgrade) throw new Error('The build finished, but no new installer was found in the update folder.');
      file = await appUpgrade().checkFolderInstaller(upgrade);
    } catch (error) {
      send({ id: 'install', state: 'failed' });
      return finish({ failed: 'install', message: `"Close, install and open again" did not work: ${error.message} The Studio you have is unchanged.`, log: [...(result.log || []), String(error.message)] });
    }
    const answer = await dialog.showMessageBox({ type: 'question', title: 'Update AnythingO Studio', message: `AnythingO Studio ${upgrade.version} is built.`, detail: 'AnythingO Studio closes, installs the update and opens again. Your films and settings stay as they are. Save your work first.', buttons: ['Install now', 'Not now'], defaultId: 0, cancelId: 1 });
    if (answer.response !== 0) { send({ id: 'install', state: 'waiting' }); return finish({ ready: true, built: upgrade.version }); }
    finish({ installing: true });
    appUpgrade().runInstaller(file, process.execPath, { quit: () => appUpgrade().quitForInstall(app, () => BrowserWindow.getAllWindows(), { beforeExit: () => state.agentBridgeOne?.stop() }) });
    return { installing: true };
  } catch (error) { return finish({ error: String(error.message || error) }); }
  finally { state.sourceRun = null; sourceProgress = null; }
});
ipcMain.handle('app-source-stop', () => { state.sourceRun?.abort(); return true; });
// "Stop the job and update": stops the film run and what ComfyUI is making, so the waiting install goes ahead.
// ComfyUI's queue is cleared only when Studio started that ComfyUI; another program's jobs are never touched.
ipcMain.handle('app-source-stop-job', async () => {
  if (!state.sourceRun) return false;
  state.sceneStops += 1; state.sceneRun?.abort(); for (const run of fn.onlineRuns) run.abort(); state.filmPageBusy = '';
  if (ownComfy()) {
    const post = (url, body) => fetch(`http://127.0.0.1:8188${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(3000) }).catch(() => {});
    await Promise.all([post('/interrupt'), post('/queue', { clear: true })]);
  }
  return true;
});
ipcMain.handle('plugin-update', (_event, id) => {
  pluginCatalog.applyUpdate(app.getPath('userData'), String(id), currentPlugins().latest, pluginBox);
  usePluginList(currentPlugins().latest);
  return pluginView();
});
ipcMain.handle('plugins-status', () => { currentPlugins(); return plugins().status(); });
ipcMain.handle('plugins-install', (_event, id) => { if (currentPlugins().updates.some((u) => u.id === id)) { pluginCatalog.applyUpdate(app.getPath('userData'), String(id), currentPlugins().latest, pluginBox); usePluginList(currentPlugins().latest); } return plugins().install(id); });
ipcMain.handle('plugins-uninstall', (_event, id) => plugins().uninstall(id));
ipcMain.handle('plugins-enable', (_event, id, enabled) => plugins().setEnabled(id, enabled));
ipcMain.handle('plugins-set-key', (_event, id, key) => plugins().setKey(id, key));
ipcMain.handle('plugins-delete-key', (_event, id) => plugins().deleteKey(id));
ipcMain.handle('plugins-budget', (_event, enabled, limit) => plugins().setBudget(enabled, limit));
ipcMain.handle('plugins-reset-budget', () => plugins().resetBudget());
ipcMain.handle('sarvam-import-key', async () => {
  const result = await dialog.showOpenDialog({ title: 'Import SARVAM_API_KEY from your .env file', properties: ['openFile'] });
  if (result.canceled) return null;
  const file = result.filePaths[0];
  if (fs.statSync(file).size > 100_000) throw new Error('The environment file is too large.');
  const { readSarvamKey } = requireElectron('./sarvam.cjs');
  return plugins().setKey('sarvam', readSarvamKey(await fs.promises.readFile(file, 'utf8')));
});
ipcMain.handle('sarvam-test', async (_event, estimateUsd) => {
  const config = requireElectron('./sarvam.cjs').connectionTestConfig(estimateUsd);
  const authHeaders = plugins().prepareRequest(config);
  const { requestHttp } = await httpModule;
  const response = await requestHttp({ ...config, authHeaders });
  const reply = response?.choices?.[0]?.message?.content;
  if (typeof reply !== 'string' || !reply.trim()) throw new Error('Sarvam responded without a text reply.');
  return { reply: reply.slice(0, 500), checkedAt: new Date().toISOString() };
});
ipcMain.handle('chatgpt-status', () => chatgpt().status());
ipcMain.handle('chatgpt-connect', () => chatgpt().signIn());
ipcMain.handle('chatgpt-disconnect', () => chatgpt().disconnect());
ipcMain.handle('chatgpt-models', () => chatgpt().models());
ipcMain.handle('chatgpt-manage-usage', () => shell.openExternal('https://chatgpt.com/#settings/usage'));
ipcMain.handle('google-status', () => google().status());
ipcMain.handle('google-disconnect', () => google().disconnect());
ipcMain.handle('google-connect', async () => {
  const result = await dialog.showOpenDialog({ title: 'Choose your Google Cloud desktop OAuth client JSON', properties: ['openFile'],
    filters: [{ name: 'OAuth client', extensions: ['json'] }] });
  if (result.canceled) return null;
  if (fs.statSync(result.filePaths[0]).size > 100_000) throw new Error('OAuth client file is too large.');
  let config;
  try { config = JSON.parse(await fs.promises.readFile(result.filePaths[0], 'utf8')); }
  catch { throw new Error('Could not read the Google OAuth client JSON.'); }
  return google().signIn(config);
});
ipcMain.handle('google-oauth-guide', () => shell.openExternal('https://ai.google.dev/gemini-api/docs/oauth'));
// YouTube (#63, #64): its own sign-in (scopes youtube.upload + youtube.readonly, youtube-account.bin) and the post queue.
// The queue runs here in the main side, every 10 minutes, so it carries on with no window doing anything.
let youtubeAccount;
let youtubeChannel = null;
let youtubeBusy = null;
const youtube = () => youtubeAccount ||= createGoogleAccount({ ...requireElectron('./google-account.cjs').YOUTUBE, directory: app.getPath('userData'), safeStorage, openExternal: (url) => shell.openExternal(url) });
const youtubeApi = async () => (await import('../youtube-api.mjs')).createYouTubeApi({ headers: () => youtube().credentials() });
const youtubeQueueFile = () => studioPaths().in('youtubeQueue');
async function readYoutubeQueues() {
  try { const saved = JSON.parse(await fs.promises.readFile(youtubeQueueFile(), 'utf8')); return saved && typeof saved.channels === 'object' ? saved : { channels: {} }; }
  catch { return { channels: {} }; }
}
fn.readYoutubeQueues = readYoutubeQueues;
async function writeYoutubeQueues(saved) {
  const { atomicWrite } = await safeFs();
  await atomicWrite(youtubeQueueFile(), JSON.stringify(saved, null, 1), { backup: true });
}
async function youtubeStatus() {
  const status = youtube().status();
  if (!status.connected) { youtubeChannel = null; return { ...status, channel: null }; }
  if (!youtubeChannel) {
    try { youtubeChannel = await (await youtubeApi()).channel(); }
    catch (error) { return { ...status, channel: null, problem: error.message }; }
  }
  return { ...status, channel: youtubeChannel };
}
// Changes the signed-in channel's queue one at a time, so a timer pass and a button press never overwrite each other.
function changeYoutubeQueue(change) {
  const run = (youtubeBusy || Promise.resolve()).catch(() => {}).then(async () => {
    const status = await youtubeStatus();
    if (!status.channel) throw new Error(status.problem || 'Sign in with YouTube in Plugins first.');
    const q = await import('../../src/youtube-queue.mjs');
    const saved = await readYoutubeQueues();
    const queue = saved.channels[status.channel.id] || q.emptyQueue(status.channel.id);
    const next = await change(queue, q);
    saved.channels[status.channel.id] = next;
    await writeYoutubeQueues(saved);
    return { channel: status.channel, queue: next, report: q.queueReport(next) };
  });
  youtubeBusy = run;
  return run;
}
// One pass of the queue, then every open window hears about it. Uploads can take minutes, so buttons don't wait for it.
async function runYoutubeQueue() {
  const saved = await readYoutubeQueues();
  const active = Object.values(saved.channels).some((queue) => queue?.started || queue?.items?.some((item) => ['uploaded', 'scheduled'].includes(item.state)));
  if (!active || !youtube().status().connected) return;
  const api = await youtubeApi();
  const after = await changeYoutubeQueue(async (queue, q) => q.runQueue(queue, api, new Date()));
  BrowserWindow.getAllWindows().forEach((win) => { if (!win.isDestroyed()) win.webContents.send('youtube-queue-changed', after); });
}
async function youtubeTick() {
  try { await runYoutubeQueue(); } catch { /* The post queue shows the problem the next time it is opened. */ }
  const timer = setTimeout(youtubeTick, 10 * 60000);
  timer.unref?.();
}
fn.youtubeTick = youtubeTick;
ipcMain.handle('youtube-status', () => youtubeStatus());
ipcMain.handle('youtube-disconnect', () => { youtubeChannel = null; return youtube().disconnect(); });
ipcMain.handle('youtube-connect', async () => {
  const result = await dialog.showOpenDialog({ title: 'Choose your Google Cloud desktop OAuth client JSON', properties: ['openFile'],
    filters: [{ name: 'OAuth client', extensions: ['json'] }] });
  if (result.canceled) return null;
  if (fs.statSync(result.filePaths[0]).size > 100_000) throw new Error('OAuth client file is too large.');
  let config;
  try { config = JSON.parse(await fs.promises.readFile(result.filePaths[0], 'utf8')); }
  catch { throw new Error('Could not read the Google OAuth client JSON.'); }
  await youtube().signIn(config);
  youtubeChannel = null;
  return youtubeStatus();
});
ipcMain.handle('youtube-guide', (_event, which) => shell.openExternal(which === 'audit' ? 'https://support.google.com/youtube/contact/yt_api_form'
  : 'https://developers.google.com/youtube/v3/guides/auth/installed-apps'));
ipcMain.handle('youtube-open', (_event, url) => { if (/^https:\/\/(www\.)?youtube\.com\//.test(String(url))) shell.openExternal(String(url)); });
ipcMain.handle('youtube-queue', () => changeYoutubeQueue(async (queue) => queue));
// Adds Shorts by their post.json; the video is the folder's name + .mp4 next to it, the thumbnail inside it.
ipcMain.handle('youtube-queue-add', async () => {
  const result = await dialog.showOpenDialog({ title: 'Choose the post.json of each Short to add', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Short post', extensions: ['json'] }] });
  if (result.canceled) return null;
  return changeYoutubeQueue(async (queue, q) => {
    if (queue.started) throw new Error('Pause posting before adding Shorts.');
    let next = queue;
    for (const file of result.filePaths) {
      if (fs.statSync(file).size > 1_000_000) throw new Error('That post.json is too large.');
      let post;
      try { post = JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { throw new Error(`Could not read ${path.basename(file)}.`); }
      const folder = path.dirname(file);
      const candidates = [post.files?.video, post.video, `${folder}.mp4`].filter((one) => typeof one === 'string' && one);
      const video = candidates.find((one) => path.isAbsolute(one) && fs.existsSync(one) && /\.mp4$/i.test(one));
      const thumbnail = [post.files?.thumbnail, post.thumbnail, path.join(folder, 'thumbnail.jpg')].find((one) => typeof one === 'string' && path.isAbsolute(one) && /\.(jpe?g|png)$/i.test(one) && fs.existsSync(one)) || '';
      next = q.addToQueue(next, q.itemFromPost(post, { video, thumbnail }));
    }
    return next;
  });
});
ipcMain.handle('youtube-queue-change', (_event, action = {}) => changeYoutubeQueue(async (queue, q) => {
  if (action.type === 'move') return q.moveInQueue(queue, String(action.id), action.delta < 0 ? -1 : 1);
  if (action.type === 'remove') return q.removeFromQueue(queue, String(action.id));
  if (action.type === 'rhythm') {
    const rhythm = action.rhythm || {};
    const clean = rhythm.kind === 'interval' ? { kind: 'interval', minutes: Number(rhythm.minutes) }
      : rhythm.kind === 'weekly' ? { kind: 'weekly', time: String(rhythm.time || ''), days: (rhythm.days || []).map(Number) }
        : { kind: 'daily', time: String(rhythm.time || '') };
    q.slotTimes(clean, 1, new Date());
    return { ...queue, rhythm: clean, firstAt: typeof action.firstAt === 'string' ? action.firstAt : '' };
  }
  if (action.type === 'start') return q.startQueue(queue, new Date());
  if (action.type === 'pause') return q.pauseQueue(queue, new Date());
  if (action.type === 'run') return queue;
  throw new Error('Unknown post queue change.');
}).then((result) => {
  if (action.type === 'start' || action.type === 'run') runYoutubeQueue().catch(() => { /* Shown on the next pass. */ });
  return result;
}));
ipcMain.handle('chatgpt-generate', async (event, id, config) => {
  if (typeof id !== 'string' || !config || typeof config !== 'object') throw new Error('Invalid ChatGPT request.');
  const key = `${event.sender.id}:${id}`;
  if (requests.has(key)) throw new Error('Request is already running.');
  const controller = new AbortController(); requests.set(key, controller);
  try { return await chatgpt().generate(config, controller.signal); }
  finally { requests.delete(key); }
});
ipcMain.handle('plugins-open-console', (_event, id) => {
  const url = currentPlugins().inUse.plugins[id]?.keyUrl;
  if (!url) throw new Error('No provider console is available for this plugin.');
  return shell.openExternal(url);
});
const { inlineLocalImages } = requireElectron('./inline-images.cjs');
state.comfyWatch = undefined;
const comfyProgress = () => (state.comfyWatch ||= requireElectron('./comfy-progress.cjs').createComfyProgress());
fn.comfyProgress = comfyProgress;
ipcMain.handle('comfy-progress', (_e, promptId) => {
  const { progressText } = requireElectron('./comfy-progress.cjs');
  return state.comfyWatch && typeof promptId === 'string' ? progressText(state.comfyWatch.progress(promptId)) : '';
});
state.ollamaServiceInst = null;
let ollamaServicePromise = null;
async function ollamaService() {
  if (state.ollamaServiceInst) return state.ollamaServiceInst;
  if (!ollamaServicePromise) {
    ollamaServicePromise = import('../ollama-service.mjs').then(({ createOllamaService }) => {
      state.ollamaServiceInst = createOllamaService();
      return state.ollamaServiceInst;
    });
  }
  return ollamaServicePromise;
}
fn.ollamaService = ollamaService;
async function localComfyOfflineOptions() {
  const { comfyRootFromTools } = await import('../model-install.mjs');
  const tools = (() => { try { return studio().read().tools || []; } catch { return []; } })();
  const sameRoot = (a, b) => (process.platform === 'linux' ? path.resolve(a) === path.resolve(b) : path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase());
  const roots = [...comfyRootFromTools(tools, (p) => fs.existsSync(p))];
  const detected = fn.detectComfyDirForStorage();
  if (detected && fs.existsSync(detected) && !roots.some((r) => sameRoot(r, detected))) roots.push(detected);
  const extraCandidates = [
    modelsFolderFiles().configFile,
    ...roots.map((root) => path.join(root, 'extra_model_paths.yaml')),
  ];
  const extraPathsFiles = [];
  for (const file of extraCandidates) {
    if (typeof file === 'string' && file && fs.existsSync(file) && !extraPathsFiles.some((f) => sameRoot(f, file))) {
      extraPathsFiles.push(file);
    }
  }
  return { comfyRoots: roots, extraPathsFiles };
}
fn.localComfyOfflineOptions = localComfyOfflineOptions;
ipcMain.handle('execute-http', async (event, id, config) => {
  if (typeof id !== 'string' || !config || typeof config !== 'object') throw new Error('Invalid API request.');
  const key = `${event.sender.id}:${id}`;
  if (requests.has(key)) throw new Error('Request is already running.');
  const controller = new AbortController();
  requests.set(key, controller);
  try {
    let googleHeaders;
    if (config.provider === 'gemini-account') {
      const target = new URL(config.url);
      if (target.protocol !== 'https:' || target.hostname !== 'generativelanguage.googleapis.com' || (target.port && target.port !== '443')) throw new Error('Google account credentials can only be sent to the Gemini API.');
      googleHeaders = await google().credentials();
    }
    if (controller.signal.aborted) throw new DOMException('Run stopped.', 'AbortError');
    const authHeaders = { ...plugins().prepareRequest({ provider: config.provider || '', url: config.url, estimateUsd: config.estimateUsd }), ...googleHeaders };
    const { isOllamaUrl } = await import('../ollama-service.mjs');
    if (isOllamaUrl(config.url)) {
      await (await ollamaService()).ensureRunning({ timeoutMs: 8000, force: true, signal: controller.signal });
      if (controller.signal.aborted) throw new DOMException('Run stopped.', 'AbortError');
    }
    const { requestHttp } = await httpModule;
    const body = config.provider === 'fal' ? inlineLocalImages(config.body) : comfyProgress().prepare(config);
    if (String(config.method || 'GET').toUpperCase() === 'POST' && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]):8188\/prompt\b/i.test(String(config.url || ''))) {
      comfyGpu.markUsed();
    }
    return await requestHttp({ ...config, body, authHeaders }, controller.signal);
  } finally { requests.delete(key); }
});
ipcMain.handle('run-command', async (event, id, config) => {
  if (typeof id !== 'string' || !config || typeof config !== 'object') throw new Error('Invalid program settings.');
  const key = `${event.sender.id}:${id}`;
  if (requests.has(key)) throw new Error('Program is already running.');
  const controller = new AbortController();
  requests.set(key, controller);
  try {
    const { runCommand } = await import('../run.mjs'); // Loaded on first use.
    const bundledNode = config.command === 'anythingoflow-node';
    const ffmpegPath = requireElectron('./movie-editor.cjs').runtimePaths().ffmpeg;
    const resolved = bundledNode ? { ...config, command: process.execPath, bundledNode: true,
      ...(fs.existsSync(ffmpegPath) ? { ffmpegPath } : {}) } : { ...config, bundledNode: false };
    return await runCommand(resolved, controller.signal, (line) => {
      if (!event.sender.isDestroyed()) event.sender.send('command-output', id, line);
    });
  } finally { requests.delete(key); }
});
// Tools on this PC (issue #66): voice and speech tools are found on any drive, or chosen in Plugins > On this PC.
// Nothing is fixed to one person's folders. Choices are kept in tool-paths.json.
let toolPathsModule = null;
const toolPaths = () => (toolPathsModule ||= requireElectron('./tool-paths.cjs'));
// loaded on first use
const toolChoicesFile = () => studioPaths().in('toolPaths');
fn.toolChoicesFile = toolChoicesFile;
const toolChoices = () => { try { return JSON.parse(fs.readFileSync(toolChoicesFile(), 'utf8')) || {}; } catch { return {}; } };
fn.toolChoices = toolChoices;
const toolFs = { exists: (file) => fs.existsSync(file), list: (dir) => { try { return fs.readdirSync(dir).filter((name) => fs.statSync(path.join(dir, name)).isDirectory()); } catch { return []; } } };
state.toolRootsCache = null;
const toolRoots = () => {
  if (state.toolRootsCache && Date.now() - state.toolRootsCache.at < 60000) return state.toolRootsCache.roots;
  const tryPath = (read, sub) => { try { return read(); } catch { return path.join(app.getPath('home'), sub); } };
  const roots = toolPaths().searchRoots({ home: app.getPath('home'), appData: app.getPath('appData'), localAppData: process.env.LOCALAPPDATA || '',
    downloads: tryPath(() => app.getPath('downloads'), 'Downloads'), documents: tryPath(() => app.getPath('documents'), 'Documents'), drives: toolPaths().driveRoots(toolFs.exists) });
  state.toolRootsCache = { at: Date.now(), roots };
  return roots;
};
const findTool = (id) => toolPaths().findTool(id, { chosen: toolChoices()[id] || '', roots: toolRoots(), ...toolFs });
fn.findTool = findTool;
const needTool = (id) => { const found = findTool(id); if (!found.path) throw new Error(found.problem); return found.path; };
fn.needTool = needTool;
ipcMain.handle('tool-paths-status', () => { state.toolRootsCache = null; return toolPaths().TOOLS.map((tool) => ({ id: tool.id, name: tool.name, what: tool.what, pick: tool.pick, ...findTool(tool.id) })); });
ipcMain.handle('tool-paths-choose', async (event, id) => {
  const tool = toolPaths().toolInfo(String(id));
  if (!tool) throw new Error('Unknown tool.');
  const owner = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(owner, { title: `Choose ${tool.name}`, properties: [tool.pick === 'file' ? 'openFile' : 'openDirectory'],
    ...(tool.pick === 'file' && process.platform === 'win32' ? { filters: [{ name: 'Python', extensions: ['exe'] }] } : {}) });
  if (result.canceled || !result.filePaths[0]) return null;
  toolPaths().checkChoice(tool.id, result.filePaths[0], toolFs);
  const choices = toolChoices(); choices[tool.id] = result.filePaths[0];
  const { atomicWrite } = await safeFs();
  await atomicWrite(toolChoicesFile(), JSON.stringify(choices, null, 2), { backup: true });
  state.listener?.stop(); state.listener = null; // talking picks up a new Whisper choice
  return findTool(tool.id);
});
ipcMain.handle('tool-paths-forget', async (_event, id) => {
  const choices = toolChoices(); delete choices[String(id)];
  const { atomicWrite } = await safeFs();
  await atomicWrite(toolChoicesFile(), JSON.stringify(choices, null, 2), { backup: true });
  state.listener?.stop(); state.listener = null;
  return findTool(String(id));
});
// "Change a picture" (the Edit tab): upload to ComfyUI, check it, save a copy, and the microphone.
const pictureEdit = () => requireElectron('./picture-edit.cjs');
fn.pictureEdit = pictureEdit;
// loaded on first use
// #281 part 2: pictures made online (and pictures brought in to change online) live inside the open project's outputs/pictures, or Pictures/AnythingO Studio/online.
const onlinePictures = () => projectPlace('outputs/pictures') || path.join(studioPaths().pictures('pictures'), 'online');
fn.onlinePictures = onlinePictures;
const onlinePictureRoots = () => [...new Set([projectPlace('outputs/pictures'), path.join(studioPaths().pictures('pictures'), 'online')].filter(Boolean))];
fn.onlinePictureRoots = onlinePictureRoots;
const onlineVideoRoots = () => [...new Set([projectPlace('outputs/videos'), studioPaths().videos('videos')].filter(Boolean))];
state.listener = undefined;
function listen() {
  const script = app.isPackaged ? path.join(process.resourcesPath, 'film-pipeline', 'pipeline', 'listen.py') : path.join(__dirname, '..', 'pipeline', 'listen.py');
  const listenTools = requireElectron('./listen.cjs');
  return state.listener ||= listenTools.createListener({ script, find: () => listenTools.findListener({ extra: [findTool('whisper-python').path].filter(Boolean),
    roots: [findTool('whisper-models').path].filter(Boolean) }) });
}
ipcMain.handle('picture-edit-upload', (_e, file, base) => pictureEdit().uploadPicture(file, base));
ipcMain.handle('picture-edit-check', (_e, base) => pictureEdit().checkComfy(base));
ipcMain.handle('picture-edit-save', async (event, url, suggested) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const name = String(suggested || 'picture.png').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
  const defaultDir = projectPlace('outputs\\pictures') || studioPaths().pictures('pictures');
  const res = await dialog.showSaveDialog(owner, { title: 'Save this picture', defaultPath: path.join(defaultDir, name), filters: [{ name: 'PNG picture', extensions: ['png'] }] });
  fn.refocus(owner);
  if (res.canceled || !res.filePath) return '';
  return pictureEdit().saveCopy(url, res.filePath, fetch, { onlineFolder: onlinePictureRoots() });
});
async function freeSpaceFor(folder) {
  let probe = typeof folder === 'string' && folder.trim() ? path.resolve(folder) : '';
  while (probe) {
    try {
      const s = await fs.promises.statfs(probe);
      return Number(s.bavail) * Number(s.bsize);
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  }
  return null;
}
async function studioFoldersSnapshot() {
  const paths = studioPaths();
  paths.reload();
  const defaults = paths.defaults();
  const overrides = paths.overrides();
  const currentSound = await fn.soundFolder();
  let modelsPath = '';
  let modelsCustom = false;
  try {
    const { loadChoice } = await import('../models-folder.mjs');
    const choice = await loadChoice(modelsFolderFiles().choiceFile);
    if (choice?.folder) { modelsPath = choice.folder; modelsCustom = true; }
    else {
      const folders = await comfyFolders();
      const first = [...(Array.isArray(folders?.diffusion_models) ? folders.diffusion_models : []), ...(Array.isArray(folders?.unet) ? folders.unet : [])].find((d) => typeof d === 'string');
      if (first) modelsPath = path.dirname(first);
    }
  } catch {}
  const entries = [
    { key: 'projects', label: 'Projects', description: 'New projects and their workflows', path: paths.documents('projects'), defaultPath: defaults.projects, isCustom: !!overrides.projects },
    { key: 'films', label: 'Films', description: 'Standalone films outside a project', path: paths.documents('films'), defaultPath: defaults.films, isCustom: !!overrides.films },
    { key: 'media', label: 'Pictures & Videos', description: 'Standalone pictures and videos with no project open', path: paths.pictures('pictures'), videosPath: paths.videos('videos'), defaultPath: defaults.pictures, isCustom: !!(overrides.pictures || overrides.videos) },
    { key: 'sound', label: 'Sound', description: 'Standalone music, voices and narrations', path: currentSound, defaultPath: defaults.sound, isCustom: path.resolve(currentSound).toLowerCase() !== path.resolve(defaults.sound || currentSound).toLowerCase() },
    { key: 'models', label: 'Models', description: 'Local AI model files for ComfyUI and Studio', path: modelsPath, defaultPath: 'ComfyUI models folder', isCustom: modelsCustom },
  ];
  const roots = await Promise.all(entries.map(async (item) => ({ ...item, freeBytes: await freeSpaceFor(item.path) })));
  return { roots };
}
ipcMain.handle('studio-folders-get', () => studioFoldersSnapshot());
ipcMain.handle('studio-folders-set', async (event, id, folder) => {
  const key = String(id || '');
  const owner = BrowserWindow.fromWebContents(event.sender);
  let chosen = typeof folder === 'string' && folder.trim() ? folder.trim() : '';
  if (!chosen) {
    const snap = await studioFoldersSnapshot();
    const cur = snap.roots.find((r) => r.key === key);
    const res = await dialog.showOpenDialog(owner, {
      title: `Choose default folder for ${cur?.label || key}`,
      defaultPath: cur?.path || undefined,
      properties: ['openDirectory', 'createDirectory'],
    });
    fn.refocus(owner);
    if (res.canceled || !res.filePaths[0]) return { canceled: true, ...(await studioFoldersSnapshot()) };
    chosen = res.filePaths[0];
  }
  if (isUnc(chosen)) throw new Error('Network folders (\\\\server\\share) are not supported. Choose a folder on this computer.');
  if (key === 'models') {
    if (state.modelInstall) throw new Error('A model is installing. Let it finish or stop it first.');
    if (modelsMove) throw new Error('The models are being moved. Let that finish first.');
    if (modelRemoving) throw new Error('A model is being removed. Try again in a moment.');
    const { chooseFolder } = await import('../models-folder.mjs');
    await chooseFolder(chosen, { ...modelsFolderFiles(), settings: app.getPath('userData'), platform: process.platform });
    return { canceled: false, ...(await studioFoldersSnapshot()) };
  }
  const { writeFolderOverrides } = requireElectron('./studio-folders.cjs');
  const patch = key === 'media' ? { pictures: chosen, videos: chosen } : { [key]: chosen };
  await writeFolderOverrides(studioPaths().in('defaultFolders'), patch);
  studioPaths().reload();
  if (key === 'sound') {
    const { atomicWrite } = await safeFs();
    await atomicWrite(fn.soundFolderFile(), JSON.stringify({ folder: path.resolve(chosen) }), { backup: true });
  }
  return { canceled: false, ...(await studioFoldersSnapshot()) };
});
ipcMain.handle('studio-folders-reset', async (_event, id) => {
  const key = String(id || '');
  if (key === 'models') {
    if (state.modelInstall) throw new Error('A model is installing. Let it finish or stop it first.');
    if (modelsMove) throw new Error('The models are being moved. Let that finish first.');
    if (modelRemoving) throw new Error('A model is being removed. Try again in a moment.');
    await fs.promises.rm(modelsFolderFiles().choiceFile, { force: true }).catch(() => {});
    await fs.promises.rm(modelsFolderFiles().configFile, { force: true }).catch(() => {});
    return studioFoldersSnapshot();
  }
  const { writeFolderOverrides } = requireElectron('./studio-folders.cjs');
  const patch = key === 'media' ? { pictures: null, videos: null } : { [key]: null };
  await writeFolderOverrides(studioPaths().in('defaultFolders'), patch);
  studioPaths().reload();
  if (key === 'sound') {
    await fs.promises.rm(fn.soundFolderFile(), { force: true }).catch(() => {});
  }
  return studioFoldersSnapshot();
});
ipcMain.handle('save-media-to-project', async (_event, url, kind, suggested) => {
  const isVideo = kind === 'video';
  const folder = projectPlace(isVideo ? 'outputs/videos' : 'outputs/pictures');
  if (!folder) throw new Error('Open or save a project first.');
  await fs.promises.mkdir(folder, { recursive: true });
  const { safeFilename, safeRename } = await safeFs();
  const extDefault = isVideo ? '.mp4' : '.png';
  const parsed = path.parse(String(suggested || (isVideo ? 'video.mp4' : 'picture.png')));
  const rawExt = (parsed.ext || extDefault).toLowerCase();
  const ext = /^\.[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : extDefault;
  const stem = safeFilename(parsed.name, isVideo ? 'video' : 'picture', 70);
  let target = path.join(folder, `${stem}${ext}`);
  for (let n = 1; n < 10000; n += 1) {
    if (!fs.existsSync(target)) break;
    target = path.join(folder, `${stem}-v${String(n).padStart(3, '0')}${ext}`);
  }
  const source = new URL(String(url || ''));
  if (source.protocol === 'file:') {
    const { fileURLToPath } = require('node:url');
    const file = fileURLToPath(source);
    if (isUnc(file)) throw new Error('Network files cannot be copied here.');
    const roots = isVideo ? onlineVideoRoots() : onlinePictureRoots();
    const { inFolder } = pictureEdit();
    if (!inFolder(file, roots)) throw new Error('Only files made here can be saved to the project.');
    const real = await fs.promises.realpath(file).catch(() => '');
    const realRoots = await Promise.all(roots.map((dir) => fs.promises.realpath(dir).catch(() => dir)));
    if (!real || isUnc(real) || !inFolder(real, realRoots)) throw new Error('Only files made here can be saved to the project.');
    const part = `${target}.${require('node:crypto').randomUUID()}.part`;
    try {
      await fs.promises.copyFile(real, part);
      await safeRename(part, target);
    } catch (error) {
      await fs.promises.rm(part, { force: true }).catch(() => {});
      throw error;
    }
    return { file: target, folder, name: path.basename(target) };
  }
  await pictureEdit().saveCopy(String(url), target, fetch, { onlineFolder: onlinePictureRoots() });
  return { file: target, folder, name: path.basename(target) };
});
ipcMain.handle('show-comfy-output', async (_event, url) => {
  const raw = String(url || '').trim();
  if (!raw) return { ok: false, error: 'Nothing to show yet.' };
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'file:') {
      const { fileURLToPath } = require('node:url');
      const file = fileURLToPath(parsed);
      if (isUnc(file)) return { ok: false, error: 'Network files cannot be opened here.' };
      if (!fs.existsSync(file)) return { ok: false, error: 'That file is no longer on this computer.' };
      const { isInsideReal } = await safeFs();
      const allowedRoots = [...new Set([
        ...onlinePictureRoots(),
        ...onlineVideoRoots(),
        projectPlace(),
        filmSelection.root,
        studioPaths().pictures('pictures'),
        studioPaths().videos('videos'),
      ].filter(Boolean))];
      let allowed = false;
      for (const rootDir of allowedRoots) {
        if (await isInsideReal(rootDir, file)) { allowed = true; break; }
      }
      if (!allowed) return { ok: false, error: 'Only files inside Studio output folders can be shown here.' };
      shell.showItemInFolder(file);
      return { ok: true, file };
    }
    if (parsed.pathname === '/view') {
      const filename = parsed.searchParams.get('filename') || '';
      const subfolder = parsed.searchParams.get('subfolder') || '';
      const type = parsed.searchParams.get('type') || 'output';
      if (!filename || /[\\/]|\.\./.test(filename) || /\.\./.test(subfolder) || !['output', 'input', 'temp'].includes(type)) {
        return { ok: false, error: 'That file name could not be opened.' };
      }
      const tools = state.studioTool ? (await studio().status()).tools : studio().read().tools;
      const comfy = tools.find(isComfyTool);
      const comfyRoot = comfy?.cwd || (comfy?.command ? path.dirname(comfy.command) : '');
      if (comfyRoot && fs.existsSync(comfyRoot)) {
        const base = path.join(comfyRoot, type);
        const candidate = path.resolve(base, subfolder, filename);
        const { isInsideReal } = await safeFs();
        if (fs.existsSync(candidate) && await isInsideReal(base, candidate)) {
          shell.showItemInFolder(candidate);
          return { ok: true, file: candidate };
        }
      }
      return { ok: false, error: 'Save a copy first to see it in your project or Pictures/Videos folder.' };
    }
  } catch {}
  return { ok: false, error: 'Could not open that file location.' };
});
ipcMain.handle('listen-status', () => listen().status());
ipcMain.handle('listen-hear', (_e, wav) => listen().hear(wav instanceof Uint8Array ? wav : new Uint8Array(wav || [])));
state.studioTool = undefined;
// ComfyUI started by Studio gets Studio's models folder file (#228) when a folder is chosen; other tools start as saved.
const isComfyTool = (t) => /:8188\b/.test(t?.url || '') || /comfy/i.test(t?.name || '');
fn.isComfyTool = isComfyTool;
const modelsFolderFiles = () => ({ choiceFile: studioPaths().in('modelsFolder'), configFile: studioPaths().in('comfyModelPaths') });
fn.modelsFolderFiles = modelsFolderFiles;
async function comfyExtraArgs(tool) {
  // Only when Studio starts ComfyUI's own Python: a .bat or another program may not pass the argument on.
  if (!isComfyTool(tool) || !/^python(w)?(\.exe)?$/i.test(path.basename(tool.command || ''))) return tool.args;
  const { ensureConfig, withConfigArg } = await import('../models-folder.mjs');
  return (await ensureConfig(modelsFolderFiles())) ? withConfigArg(tool.args, modelsFolderFiles().configFile) : tool.args;
}
// #239: the reason a start failed, from the tool's log, and the busy-card check before ComfyUI is started.
let comfyReasons = null;
const loadReasons = () => (comfyReasons ? Promise.resolve(comfyReasons) : import('../../src/comfy-reason.mjs').then((m) => (comfyReasons = m)));
async function runningProcesses() {
  if (process.platform === 'win32') {
    try { const read = JSON.parse((await runQuiet('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PC_SCRIPT])) || '{}'); return [].concat(read.processes?.value ?? read.processes ?? []); } catch { return []; }
  }
  return (await runQuiet('ps', ['-eo', 'pid=,args='], 10000)).split('\n').map((line) => /^\s*(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map((m) => ({ pid: Number(m[1]), name: '', command: m[2] }));
}
async function comfyPreflight(tool) {
  if (!isComfyTool(tool)) return '';
  const { busyCard } = await loadReasons();
  const look = async () => { const [gpu, processes] = await Promise.all([readGpu().catch(() => null), runningProcesses()]); return busyCard({ gpu: gpu && Number.isFinite(gpu.usedGb) ? gpu : null, processes, tool }); };
  const first = await look();
  // A ComfyUI just stopped (a restart) can hold its memory a few seconds more: a full card with no other ComfyUI is looked at again once.
  if (!/^Your graphics card is busy: /.test(first)) return first;
  await new Promise((r) => setTimeout(r, 4000));
  return look();
}
function studio() {
  loadReasons().catch(() => {});
  return state.studioTool ||= requireElectron('./studio.cjs').createStudio(app.getPath('userData'), { extraArgs: comfyExtraArgs, logDir: studioPaths().in('logs'),
    reason: (text, name) => comfyReasons?.startFailReason(text, name) || '', preflight: comfyPreflight });
}
fn.studio = studio;
ipcMain.handle('studio-open-log', async (_event, id) => { const tool = (await studio().status()).tools.find((t) => t.id === String(id)); if (!tool?.log) return 'There is no log yet. It is written when Studio starts the tool.'; return shell.openPath(tool.log); });
ipcMain.handle('studio-status', () => studio().status());
ipcMain.handle('studio-save', (_event, settings) => studio().save(settings));
ipcMain.handle('studio-start', (_event, id) => studio().start(String(id)));
ipcMain.handle('studio-stop', (_event, id) => studio().stopOne(String(id)));
ipcMain.handle('studio-pick', async (_event, kind) => {
  const folder = kind === 'comfyui';
  const result = await dialog.showOpenDialog({ title: folder ? 'Choose your ComfyUI folder' : 'Choose the script that starts your tool',
    properties: [folder ? 'openDirectory' : 'openFile'], ...(folder ? {} : { filters: [{ name: 'Scripts', extensions: ['py', 'bat', 'cmd'] }] }) });
  if (result.canceled) return null;
  return requireElectron('./studio.cjs').detectTool(result.filePaths[0]);
});
ipcMain.handle('studio-open-external', (_event, id) => { const url = studio().urlOf(String(id)); if (url) return shell.openExternal(url); });
// #170 and #50 (part 1): free memory, the programs holding it, the page file and the graphics card, read before a video
// run (src/pc-check.mjs decides what to say). Read only: nothing is ever closed and no Windows setting is touched.
const runQuiet = (file, args, timeout = 20000) => new Promise((resolve) => require('node:child_process').execFile(file, args, { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 }, (error, out) => resolve(error ? '' : String(out))));
fn.runQuiet = runQuiet;
const PC_SCRIPT = [
  "$cmd = @{}; Get-CimInstance Win32_Process -Filter \"Name like 'python%'\" | ForEach-Object { $cmd[[int]$_.ProcessId] = $_.CommandLine }",
  "$p = @(Get-Process | Where-Object { $_.PrivateMemorySize64 -gt 100MB } | ForEach-Object { [pscustomobject]@{ pid = $_.Id; name = $_.ProcessName; bytes = $_.PrivateMemorySize64; command = $cmd[[int]$_.Id] } })",
  "$f = @(Get-CimInstance Win32_PageFileUsage | ForEach-Object { [pscustomobject]@{ name = $_.Name; usedMb = $_.CurrentUsage } })",
  "[pscustomobject]@{ processes = $p; pageFiles = $f } | ConvertTo-Json -Depth 3 -Compress",
].join('; ');
fn.PC_SCRIPT = PC_SCRIPT;
// #211: the graphics card on any computer. NVIDIA through its own tool first (measured numbers); otherwise the display
// adapters from the Windows registry (64-bit memory: Win32_VideoController.AdapterRAM stops at 4 GB), /sys/class/drm on
// Linux, or the Apple chip on a Mac. src/pc-check.mjs `pickGpu` decides which one counts. Read only.
const WIN_CARDS_SCRIPT = "@(Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | Where-Object { $_.DriverDesc } | ForEach-Object { [pscustomobject]@{ name = [string]$_.DriverDesc; bytes = [string]$_.'HardwareInformation.qwMemorySize' } }) | ConvertTo-Json -Compress";
async function readGpu() {
  const { appleChip, linuxCards, parseGpu, parseWinCards, pickGpu } = await import('../../src/pc-check.mjs');
  const nvidia = parseGpu(await runQuiet('nvidia-smi', ['--query-gpu=name,memory.total,memory.used', '--format=csv,noheader,nounits'], 10000));
  if (nvidia) return pickGpu({ nvidia });
  try {
    if (process.platform === 'win32') return pickGpu({ cards: parseWinCards(await runQuiet('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_CARDS_SCRIPT], 15000)) });
    if (process.platform === 'darwin') return pickGpu({ apple: appleChip(await runQuiet('sysctl', ['-n', 'machdep.cpu.brand_string'], 5000), require('node:os').totalmem()) });
    const drm = '/sys/class/drm';
    const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
    const names = fs.existsSync(drm) ? fs.readdirSync(drm).filter((n) => /^card\d+$/.test(n)) : [];
    return pickGpu({ cards: linuxCards(names.map((n) => ({ vendor: read(path.join(drm, n, 'device', 'vendor')), vramBytes: read(path.join(drm, n, 'device', 'mem_info_vram_total')) }))) });
  } catch { return null; }
}
fn.readGpu = readGpu;
state.modelInstall = null;
// one model pack at a time
const comfyFolders = async () => { try { const res = await fetch('http://127.0.0.1:8188/internal/folder_paths', { signal: AbortSignal.timeout(5000) }); return res.ok ? await res.json() : null; } catch { return null; } };
fn.comfyFolders = comfyFolders;
let modelRemoving = false;
let storeGpu = null;
// the card read for the model store, once
// The model list from online (#227): read from the saved copy at once, and fetched once per Studio session in the background.
let onlineModels = null, onlineModelsAsked = false;
const modelListFiles = () => ({ list: studioPaths().in('modelList'), sig: studioPaths().in('modelListSig') });
async function onlineAddons() {
  const { loadModelList, refreshModelList } = await import('../model-list.mjs');
  if (!onlineModels) onlineModels = await loadModelList(modelListFiles());
  if (!onlineModelsAsked) {
    onlineModelsAsked = true;
    // With no connection at the start, it is asked again later (at most every 10 minutes), not never.
    refreshModelList(modelListFiles()).then((next) => { if (next.updated) onlineModels = next; if (next.problem) { console.warn(`Model list: ${next.problem}`); setTimeout(() => { onlineModelsAsked = false; }, 10 * 60 * 1000).unref?.(); } }).catch(() => {});
  }
  return onlineModels.addons;
}
// The models folder (#228): the drives it can go on, the one chosen, and whether the running ComfyUI saves there.
const DISKS_SCRIPT = "Get-Partition | Where-Object DriveLetter | ForEach-Object { $d = Get-Disk -Number $_.DiskNumber; $m = (Get-PhysicalDisk | Where-Object DeviceId -eq $_.DiskNumber | Select-Object -First 1).MediaType; \"$($_.DriveLetter)|$($d.BusType)|$m\" }";
let disksRead = null, disksFailedAt = 0;
// the kind of each drive does not change while Studio is open
async function modelsFolderStatus() {
  const { loadChoice, placesFor, comfyUses, parseDiskLines } = await import('../models-folder.mjs');
  const os = require('node:os');
  const free = async (root) => { try { const st = await fs.promises.statfs(root); return Number(st.bavail) * Number(st.bsize); } catch { return null; } };
  let drives = [];
  if (process.platform === 'win32') {
    // Kept once read; a failed read is tried again, but at most every 5 minutes, so the page never waits each time.
    let kinds = disksRead || {};
    if (!disksRead && Date.now() - disksFailedAt > 5 * 60 * 1000) {
      kinds = parseDiskLines(await runQuiet('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', DISKS_SCRIPT], 15000));
      if (Object.keys(kinds).length) disksRead = kinds; else disksFailedAt = Date.now();
    }
    const letters = [...new Set(['C', ...Object.keys(kinds), ...'DEFGHIJ'])];
    drives = (await Promise.all(letters.map(async (letter) => { const root = `${letter}:\\`; const freeBytes = await free(root); return freeBytes === null ? null : { root, freeBytes, ...(kinds[letter] || {}) }; }))).filter(Boolean);
  } else {
    const freeBytes = await free(os.homedir());
    if (freeBytes !== null) drives = [{ root: os.homedir(), freeBytes }];
  }
  const choice = await loadChoice(modelsFolderFiles().choiceFile);
  const folders = await comfyFolders();
  const comfy = (state.studioTool ? (await studio().status()).tools : studio().read().tools).find(isComfyTool);
  const { folderSize } = await import('../models-folder.mjs');
  const size = choice ? await folderSize(choice.folder).catch(() => ({ files: 0, bytes: 0 })) : null;
  return { moving: !!modelsMove, chosen: choice ? { ...choice, freeBytes: await free(choice.folder), ...size } : null, places: placesFor(drives, { platform: process.platform, home: os.homedir() }),
    comfy: comfyUses(folders, choice?.folder, process.platform), comfyTool: comfy ? { id: comfy.id, started: !!comfy.started, canStart: !!comfy.command } : null,
    configFile: modelsFolderFiles().configFile };
}
ipcMain.handle('models-folder-status', () => modelsFolderStatus());
ipcMain.handle('models-folder-choose', async (_event, folder) => {
  if (state.modelInstall) throw new Error('A model is installing. Let it finish or stop it first.');
  if (modelsMove) throw new Error('The models are being moved. Let that finish first.');
  if (modelRemoving) throw new Error('A model is being removed. Try again in a moment.');
  const { chooseFolder } = await import('../models-folder.mjs');
  await chooseFolder(String(folder || ''), { ...modelsFolderFiles(), settings: app.getPath('userData'), platform: process.platform });
  return modelsFolderStatus();
});
// Move models to another drive (#228): copy, check every size, switch; the old copy stays until the person says delete.
let modelsMove = null;
ipcMain.handle('models-folder-move', async (event, to) => {
  if (state.modelInstall) throw new Error('A model is installing. Let it finish or stop it first.');
  if (modelRemoving) throw new Error('A model is being removed. Try again in a moment.');
  if (modelsMove) throw new Error('The models are already being moved.');
  const stop = new AbortController();
  modelsMove = { stop }; // set before anything is awaited, so Install, Remove and a second Move see it at once
  try {
    const { moveModels } = await import('../models-folder.mjs');
    const result = await moveModels(String(to || ''), { ...modelsFolderFiles(), records: studioPaths().in('models'), settings: app.getPath('userData'), platform: process.platform, signal: stop.signal,
      onProgress: (update) => { if (!event.sender.isDestroyed()) event.sender.send('models-folder-event', update); } });
    return { result, status: await modelsFolderStatus() };
  } finally { modelsMove = null; }
});
ipcMain.handle('models-folder-move-stop', () => { modelsMove?.stop.abort(); return true; });
ipcMain.handle('models-folder-delete-old', async (_event, from) => {
  if (state.modelInstall) throw new Error('A model is installing. Let it finish or stop it first.');
  if (modelRemoving) throw new Error('A model is being removed. Try again in a moment.');
  if (modelsMove) throw new Error('The models are being moved. Let that finish first.');
  modelsMove = { stop: new AbortController() };
  try {
    const { deleteOldCopy } = await import('../models-folder.mjs');
    const result = await deleteOldCopy({
      ...modelsFolderFiles(),
      trashFn: (x) => shell.trashItem(x),
      allowPermanentFallback: false,
      settings: app.getPath('userData'),
      platform: process.platform,
      from: typeof from === 'string' ? from.trim() : '',
    });
    modelsMove = null;
    return { result, status: await modelsFolderStatus() };
  } finally { modelsMove = null; }
});
ipcMain.handle('models-folder-pick', async () => {
  const result = await dialog.showOpenDialog({ title: 'Choose the folder for your models', properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? '' : result.filePaths[0];
});
ipcMain.handle('model-packs-status', async () => {
  const { packStatus, offlineFolders } = await import('../model-install.mjs');
  const { loadChoice } = await import('../models-folder.mjs');
  const folders = await comfyFolders();
  const choice = await loadChoice(modelsFolderFiles().choiceFile).catch(() => null);
  const modelsFolder = choice?.folder || '';
  const records = studioPaths().in('models');
  const offlineOpts = await localComfyOfflineOptions();
  const effectiveFolders = folders || await offlineFolders({ records, modelsFolder, ...offlineOpts });
  // The computer, for "Recommended for this computer" (#226): its card, RAM and the free space where models go.
  const list = (value) => (Array.isArray(value) ? value : []);
  const dirCandidates = [...list(effectiveFolders?.diffusion_models), ...list(effectiveFolders?.unet)].filter((d) => typeof d === 'string');
  const modelDir = dirCandidates.find((d) => fs.existsSync(d)) || dirCandidates[0] || modelsFolder;
  let freeBytes = null;
  let probeDir = modelDir;
  while (probeDir && !fs.existsSync(probeDir)) {
    const parent = path.dirname(probeDir);
    if (parent === probeDir) { probeDir = ''; break; }
    probeDir = parent;
  }
  if (probeDir) { try { const s = await fs.promises.statfs(probeDir); freeBytes = Number(s.bavail) * Number(s.bsize); } catch { /* unknown stays unknown */ } }
  // The card does not change while Studio is open, so it is read once: reading it can take seconds on a PC with no NVIDIA card.
  storeGpu ||= readGpu().catch(() => null);
  const computer = { platform: process.platform, gpu: await storeGpu, ramGb: Math.round(require('node:os').totalmem() / 2 ** 30), freeBytes };
  // #226: which licences the person already accepted, so the screen asks only for the rest.
  const { accepted } = await import('../model-licence.mjs');
  const licences = studioPaths().in('modelLicences');
  const packs = await Promise.all((await packStatus(folders, undefined, { records, modelsFolder, ...offlineOpts })).map(async (p) => ({ ...p, licenceAccepted: await accepted(licences, p.id, p.licence) })));
  return { installing: state.modelInstall?.id || '', packs, computer, online: await onlineAddons().catch(() => []) };
});
ipcMain.handle('first-run-check', async (_event, options = {}) => {
  const os = require('node:os');
  if (options?.refresh) storeGpu = null;
  storeGpu ||= readGpu().catch(() => null);
  const reach = async (url) => { try { return (await fetch(url, { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; } };
  const ollamaPromise = (async () => {
    await (await ollamaService()).ensureRunning({ timeoutMs: 6000 }).catch(() => null);
    return reach('http://127.0.0.1:11434/api/tags');
  })();
  const comfyTools = (await studio().status().catch(() => ({ tools: [] }))).tools || [];
  // ComfyUI counts as here when Studio knows it, or one already answers on its usual port (ComfyUI Desktop started by hand).
  const running = await comfyFolders().catch(() => null);
  const comfyui = !!running || comfyTools.some((t) => /comfy/i.test(`${t.id} ${t.name}`) && (t.running || t.command));
  const foundation = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Blender Foundation');
  let blender = Boolean(fn.findSavedBlender());
  if (!blender) { try { blender = fs.readdirSync(foundation).length > 0; } catch { blender = false; } }
  const { packStatus } = await import('../model-install.mjs');
  const { loadChoice } = await import('../models-folder.mjs');
  const choice = await loadChoice(modelsFolderFiles().choiceFile).catch(() => null);
  const statusList = await packStatus(running, undefined, {
    records: studioPaths().in('models'),
    modelsFolder: choice?.folder || '',
    ...(await localComfyOfflineOptions()),
  });
  const packs = statusList.some((p) => p.known)
    ? Object.fromEntries(statusList.map((p) => [p.id, p.installed]))
    : {};
  let freeBytes = null;
  try { const s = await fs.promises.statfs(app.getPath('userData')); freeBytes = Number(s.bavail) * Number(s.bsize); } catch { /* unknown */ }
  return { computer: { platform: process.platform, gpu: await storeGpu, ramGb: Math.round(os.totalmem() / 2 ** 30), freeBytes, have: { comfyui, ollama: await ollamaPromise, blender, packs } },
    tools: currentPlugins().inUse?.tools || pluginCatalog.bundled?.tools || {} }; // the signed list in use, else the one that ships
});
ipcMain.handle('first-run-locate', async (event, toolId) => {
  const id = String(toolId || '').trim().toLowerCase();
  const owner = BrowserWindow.fromWebContents(event.sender);
  if (id === 'comfyui') {
    const result = await dialog.showOpenDialog(owner, { title: 'Choose your ComfyUI folder', properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return { ok: false, located: false, canceled: true };
    const picked = result.filePaths[0];
    const detected = requireElectron('./studio.cjs').detectTool(picked);
    const existing = studio().read().tools || [];
    const next = existing.filter((t) => !/:8188\b/.test(t.url || '') && !/comfy/i.test(`${t.id} ${t.name}`));
    next.unshift({ id: 'comfyui', name: 'ComfyUI', autoStart: false, ...detected });
    studio().save({ tools: next });
    return { ok: true, located: true, id: 'comfyui', path: picked };
  }
  if (id === 'blender') {
    const result = await dialog.showOpenDialog(owner, {
      title: 'Choose Blender executable',
      properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'Blender', extensions: ['exe'] }] : undefined,
    });
    if (result.canceled || !result.filePaths[0]) return { ok: false, located: false, canceled: true };
    const executable = result.filePaths[0];
    if (!/^blender(?:\.exe)?$/i.test(path.basename(executable))) throw new Error('Choose the Blender executable named blender.exe.');
    if (!fs.statSync(executable).isFile()) throw new Error('Choose a Blender executable file.');
    sceneSettings.set(event.sender.id, { ...sceneSettings.get(event.sender.id), executable });
    const choices = toolChoices();
    choices.blender = executable;
    const { atomicWrite } = await safeFs();
    await atomicWrite(toolChoicesFile(), JSON.stringify(choices, null, 2), { backup: true });
    return { ok: true, located: true, id: 'blender', path: executable };
  }
  throw new Error('Choose ComfyUI or Blender to locate.');
});
ipcMain.handle('model-pack-install', async (event, id, answer) => {
  if (state.modelInstall) throw new Error('Another model is installing. Let it finish or stop it first.');
  if (modelRemoving) throw new Error('A model is being removed. Try again in a moment.');
  if (modelsMove) throw new Error('The models are being moved to another folder. Let that finish first.');
  const stop = new AbortController();
  state.modelInstall = { id: String(id), stop }; // set before anything is awaited, so a Move or a second Install sees it at once
  try {
    const folders = await comfyFolders();
    if (!folders) throw new Error('ComfyUI is not running, so AnythingO Studio cannot tell where models go.');
    // #228: with a models folder chosen, a ComfyUI still running with its old list would save the files somewhere else.
    const { loadChoice, comfyUses } = await import('../models-folder.mjs');
    const choice = await loadChoice(modelsFolderFiles().choiceFile);
    if (choice && comfyUses(folders, choice.folder, process.platform) !== 'using')
      throw new Error(`ComfyUI is still saving models in its own folders, not in ${choice.folder}. Open Plugins, then Where models go, and restart ComfyUI from there. Then press Install again.`);
    const { installPack } = await import('../model-install.mjs');
    const { checkFiles } = await import('../../src/model-addons.mjs');
    return await installPack(String(id), { folders, records: studioPaths().in('models'), fileCheck: checkFiles, licenceFile: studioPaths().in('modelLicences'), licenceAnswer: answer && typeof answer === 'object' ? { accept: answer.accept === true, licence: String(answer.licence || '') } : {}, signal: stop.signal, emit: (update) => { if (!event.sender.isDestroyed()) event.sender.send('model-pack-event', update); } });
  } catch (error) {
    if (stop.signal.aborted) return { stopped: true };
    throw error;
  } finally { state.modelInstall = null; }
});
ipcMain.handle('model-pack-stop', () => { state.modelInstall?.stop.abort(); return true; });
// Remove (#224): only the files Studio's own record lists for this model, and nothing another model still needs. Works offline too.
ipcMain.handle('model-pack-remove', async (_event, id) => {
  if (state.modelInstall) throw new Error('A model is installing. Let it finish or stop it first.');
  if (modelRemoving) throw new Error('Another model is being removed. Let it finish first.');
  if (modelsMove) throw new Error('The models are being moved to another folder. Let that finish first.');
  modelRemoving = true; // Install waits too, so it can't skip a shared file that this Remove is about to delete
  try {
    const { removePack } = await import('../model-install.mjs');
    const { loadChoice } = await import('../models-folder.mjs');
    const choice = await loadChoice(modelsFolderFiles().choiceFile).catch(() => null);
    return await removePack(String(id), {
      folders: await comfyFolders(),
      records: studioPaths().in('models'),
      modelsFolder: choice?.folder || '',
      ...(await localComfyOfflineOptions()),
    });
  } finally { modelRemoving = false; }
});
ipcMain.handle('app-about', async () => {
  const list = currentPlugins().latest;
  const upgrade = await currentUpgrade().catch(() => null);
  const ffmpeg = await fn.filmFfmpeg().catch(() => '');
  return { version: requireElectron('../package.json').version, author: 'Naveen Chinni', pluginList: list.version, pluginListDate: list.updated || 'unknown', upgrade: upgrade?.version || '', ffmpeg: ffmpeg ? (process.resourcesPath && ffmpeg.startsWith(process.resourcesPath) ? 'Included with AnythingO Studio' : 'Found on this PC') : '', platform: `${({ win32: 'Windows', darwin: 'macOS', linux: 'Linux' })[process.platform] || process.platform} ${require('node:os').release()}`, arch: process.arch, electron: process.versions.electron, chromium: process.versions.chrome, node: process.versions.node, settings: app.getPath('userData'), films: studioPaths().documents('films') };
});
ipcMain.handle('app-about-open', async (_event, which) => {
  const folder = which === 'settings' ? app.getPath('userData') : which === 'films' ? studioPaths().documents('films') : '';
  if (!folder) throw new Error('Unknown folder.');
  await fs.promises.mkdir(folder, { recursive: true });
  return shell.openPath(folder);
});
ipcMain.handle('app-notices', () => fs.promises.readFile(path.join(__dirname, '..', 'THIRD_PARTY_NOTICES.md'), 'utf8'));
ipcMain.handle('cancel-http', (event, id) => {
  requests.get(`${event.sender.id}:${id}`)?.abort();
});
}
