// AnythingO Studio Main-Process IPC Domain: studio3d
export function registerStudio3dIpc(ctx) {
  const {
    app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell, safeStorage, session,
    path, fs, spawn, crypto, __dirname, requireElectron, loadModule, photorealFfmpeg,
    createQuitCleanup, createGpuClearer, measureSameness, comfyGpu,
    requests, httpModule, sceneModule, safeFs, isUnc, safeShellOpen,
    sceneSettings, sceneJobs, threeRenderJobs, studioPaths,
    authorizedMediaRoots, registerAuthorizedMediaRoot, getAllowedMediaRoots,
    normalizeLocalPath, isWorkspacePathInside, clearOutOfScopeWorkspaceState,
    projectPlace, inProject, filmSelection, flowArg,
    state, fn,
  } = ctx;
  const require = requireElectron;

ipcMain.handle('save-scene-plan', async (_e, json, options = {}) => {
  const opts = options && typeof options === 'object' ? options : {};
  let target = '';
  if (typeof opts.filePath === 'string' && opts.filePath.trim() && !opts.saveAs && !isUnc(opts.filePath)) {
    target = path.resolve(opts.filePath);
    if (!/\.(scene|json)$/i.test(target)) throw new Error('Scene plans can only be saved as .scene or .json files.');
  } else {
    const fallback = (typeof opts.filePath === 'string' && opts.filePath.trim() && !isUnc(opts.filePath))
      ? opts.filePath
      : inProject('scenes', 'scene-plan.scene');
    const result = await dialog.showSaveDialog({ defaultPath: fallback, filters: [{ name: 'AnythingO Scene', extensions: ['scene'] }] });
    if (result.canceled || !result.filePath) return null;
    target = result.filePath;
  }
  let out = String(json || '');
  try {
    const parsed = JSON.parse(out);
    const { relativizeScene } = await loadModule('./path-rel.mjs');
    out = JSON.stringify(relativizeScene(path.dirname(target), parsed), null, 2);
  } catch { /* Non-JSON input is written verbatim. */ }
  const { atomicWrite } = await safeFs();
  try { const { saveRestorePoint } = await loadModule('./restore-points.mjs'); await saveRestorePoint(target, { maxSnapshots: 10 }); } catch { /* snapshot failure never blocks saving */ }
  await atomicWrite(target, out, { backup: true });
  state.lastSceneFile = target;
  fn.rememberFlow(target);
  return target;
});
async function readPortableSceneFile(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim() || isUnc(filePath)) throw new Error('Choose a local .scene file on this computer.');
  const target = path.resolve(filePath);
  if (!/\.(scene|json)$/i.test(target)) throw new Error('Only .scene or .json plan files can be opened here.');
  if (!fs.existsSync(target)) throw new Error(`The scene plan is gone: ${target}.`);
  const raw = fs.readFileSync(target, 'utf8');
  let text = raw;
  try {
    const parsed = JSON.parse(raw);
    const { rebaseScene, unwrapScenePlan } = await loadModule('./path-rel.mjs');
    text = JSON.stringify(rebaseScene(path.dirname(target), unwrapScenePlan(parsed)));
  } catch { /* Keep raw so SceneStudio reports any parse error cleanly. */ }
  state.lastSceneFile = target;
  const sceneDir = path.dirname(target);
  registerAuthorizedMediaRoot(/^(scenes|3d-scenes)$/i.test(path.basename(sceneDir)) ? path.dirname(sceneDir) : sceneDir);
  fn.rememberFlow(target);
  return { file: target, text };
}
fn.readPortableSceneFile = readPortableSceneFile;
ipcMain.handle('open-scene-plan', async () => {
  const res = await dialog.showOpenDialog({
    title: 'Open 3D scene plan',
    defaultPath: projectPlace('scenes') || undefined,
    filters: [{ name: 'AnythingO Scene', extensions: ['scene', 'json'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths[0]) return null;
  return readPortableSceneFile(res.filePaths[0]);
});
ipcMain.handle('open-scene-path', async (_e, filePath) => readPortableSceneFile(filePath));
// #219 part 1: what the first-run screen needs to say what this computer can do. Read only: nothing is installed.
const findSavedBlender = () => {
  const saved = fn.toolChoices().blender;
  if (typeof saved === 'string' && saved && /^blender(?:\.exe)?$/i.test(path.basename(saved))) {
    try { if (fs.statSync(saved).isFile()) return saved; } catch {}
  }
  const bundled = path.join(__dirname, '..', '.tools', 'blender-4.5.15-windows-x64', 'blender.exe');
  try { if (fs.statSync(bundled).isFile()) return bundled; } catch {}
  const foundation = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Blender Foundation');
  try {
    for (const name of fs.readdirSync(foundation).sort().reverse()) {
      const candidate = path.join(foundation, name, 'blender.exe');
      try { if (fs.statSync(candidate).isFile()) return candidate; } catch {}
    }
  } catch { /* Blender may not be installed in the standard folder. */ }
  return '';
};
fn.findSavedBlender = findSavedBlender;
// Motion Short (issue #60): a page drawn in code becomes an mp4 with no graphics card. The page runs in a hidden window
// with no preload, no Node, its own session that cancels every network request, and a CSP with no network, so a page
// written by an AI can't reach the PC or the internet. Its sound is made inside the same page.
const motionPages = new Map();
const motionWindows = new Set();
fn.motionWindows = motionWindows;
state.motionJob = null;
const studioLibFolder = () => {
  if (app.isPackaged) return path.join(process.resourcesPath, 'motion-libs');
  const threeDir = path.join(__dirname, '..', 'node_modules', 'three', 'build');
  const motionKitDir = path.join(__dirname, '..', 'vendor', 'motion-kit');
  return {
    'three.module.js': threeDir,
    'three.core.js': threeDir,
    'anime.min.js': motionKitDir,
    'rough.js': motionKitDir,
    'motion-kit.js': motionKitDir,
    'glsl-studies-pack.js': motionKitDir,
  };
};
state.motionSessionReady = null;
// The page's own session: its own handler for flows-preview://motion/ (the app's handler lives on the default session),
// and every other request cancelled.
const motionSession = (motion) => {
  if (state.motionSessionReady) return state.motionSessionReady;
  const motionSes = session.fromPartition('motion-render');
  motionSes.protocol.handle('flows-preview', (request) => {
    const address = new URL(request.url);
    // flows-preview://motion/<id>/ is the page; an animation page (#301) is at <id>/<its name> and may also read files
    // from its own folder (<id>/<file>), Studio's own fonts (<id>/__studio-fonts/<file>), and Studio's bundled libs (<id>/__studio-libs/<file>).
    const [id, ...rest] = address.pathname.slice(1).split('/');
    const page = address.host === 'motion' ? motionPages.get(id) : undefined;
    if (page === undefined) return new Response('', { status: 404 });
    const route = motion.motionRoute(page, rest.join('/'));
    if (route.page) return new Response(page.html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': page.csp } });
    const refuse = (name = route.refused) => { if (name) page.refused?.add(name); return new Response('', { status: 404 }); };
    if (!route.file) return refuse();
    const { file, type } = route;
    const allowedRoot = route.libs
      ? motion.studioLibRoot(page, rest.join('/'))
      : route.fonts ? page.fonts : page.folder;
    if (!allowedRoot) return refuse();
    const hideRefusal = Boolean(route.fonts || route.libs);
    // A link inside the folder must not lead out of it: the real place is checked again.
    return Promise.all([fs.promises.realpath(file), fs.promises.realpath(allowedRoot)])
      .then(([real, root]) => (motion.insideFolder(root, real) ? fs.promises.readFile(real) : Promise.reject(new Error('outside'))))
      .then((bytes) => new Response(bytes, { headers: { 'Content-Type': type } }), (error) => (error?.message === 'outside' ? refuse(hideRefusal ? '' : path.basename(file)) : new Response('', { status: 404 }))); // a missing file (an optional timings.js) is not a refusal
  });
  motionSes.webRequest.onBeforeRequest((details, done) => done({ cancel: motion.blockedRequest(details.url) }));
  motionSes.setPermissionRequestHandler((_c, _p, allow) => allow(false));
  motionSes.setPermissionCheckHandler(() => false);
  state.motionSessionReady = motionSes;
  return motionSes;
};
// A page in the locked window: { inPage(code, seconds), close() }. Used for the Short itself and for its thumbnail.
const openMotionPage = async (motion, page, width, height, { folder = '', name = '', fonts = '', libs = '' } = {}) => {
  const id = crypto.randomUUID();
  const entry = folder ? { html: page, csp: motion.ANIMATION_CSP, folder, name, fonts, libs, refused: new Set(), errors: [] } : { html: page, csp: motion.MOTION_CSP, libs };
  motionPages.set(id, entry);
  const win = new BrowserWindow({ show: false, width, height, useContentSize: true,
    webPreferences: { session: motionSession(motion), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false, spellcheck: false } });
  const close = () => { motionWindows.delete(close); motionPages.delete(id); if (!win.isDestroyed()) win.destroy(); };
  motionWindows.add(close);
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (navigation) => navigation.preventDefault());
    // #301: an animation page's own errors, so a page that fails says why.
    if (folder) win.webContents.on('console-message', (event) => { if (event.level === 'error' && entry.errors.length < 5) entry.errors.push(String(event.message || '').slice(0, 300)); });
    await win.loadURL(folder ? `flows-preview://motion/${id}/${encodeURIComponent(name)}` : `flows-preview://motion/${id}/`);
  } catch (error) { close(); throw error; }
  const inPage = (code, seconds = 30) => { let timer;
    return Promise.race([win.webContents.executeJavaScript(code, true),
      new Promise((_r, reject) => { timer = setTimeout(() => reject(new Error(`The page took longer than ${seconds} s.`)), seconds * 1000); })])
      .finally(() => clearTimeout(timer)); };
  return { inPage, close, entry };
};
// The person's logo for the end card: read here and given to the page as a data: URL (the page can't read files).
const motionLogo = async (motion, logo) => {
  if (!logo) return '';
  if (typeof logo !== 'string' || !path.isAbsolute(logo)) throw new Error('Choose the logo picture again.');
  let bytes;
  try { bytes = await fs.promises.readFile(logo); } catch { throw new Error(`The logo was not found: ${logo}`); }
  return motion.logoDataUrl(bytes, logo);
};
/**
 * #301: an animation page (window.DUR, window.seek(t)) drawn see-through at a size and saved as a VP9 WebM with alpha.
 * The same locked window as a Motion Short; the page may read its own folder and Studio's fonts. A page drawn before at
 * the same size, from the same words, is not drawn again. Returns { file, seconds, reused }.
 */
const renderAnimation = async ({ page, width, height, fps = 30, folder: outFolder, base, onProgress = () => {} }) => {
  if (state.motionJob) throw new Error('Studio is already drawing an animation or a Motion Short. Wait for it to finish.');
  const job = { stop: false, child: null };
  state.motionJob = job;
  let opened = null;
  try {
    const motion = await import('../motion-render.mjs');
    const { execFile } = require('node:child_process');
    const { STUDIO_FONTS } = await import('../../src/cut-model.mjs');
    const { studioFontFolder, fontFinder } = await import('../cut-render.mjs');
    let html;
    try { html = await fs.promises.readFile(page, 'utf8'); } catch { throw new Error(`The animation page was not found: ${page}`); }
    if (html.length > 20 * 1024 * 1024) throw new Error('The animation page is over 20 MB. Keep pictures and fonts as files in its folder.');
    const fontRoot = studioFontFolder();
    const find = await fontFinder([fontRoot]);
    const faces = motion.studioFontFaces(STUDIO_FONTS.map((family) => ({ family, file: path.basename(find(family)) })));
    const drawn = motion.withMotionKitSupport(motion.withThreeSupport(motion.withFonts(html, faces)));
    // The name holds what it was drawn from: the page, its folder's files and the size. An edited page gets a new file,
    // so a cut that uses the old one keeps it, and a file that is open in Play is never written over.
    const listing = await motion.folderListing(path.dirname(page), fs.promises);
    const key = motion.frameKey(`${path.resolve(page)}\n${drawn}\n${motion.folderSignature(listing)}`, width, height, fps);
    const output = path.join(outFolder, `${base}-${width}x${height}-${key.slice(0, 10)}.webm`);
    const secondsFile = `${output}.seconds.txt`;
    if (fs.existsSync(output)) {
      const seconds = Number((await fs.promises.readFile(secondsFile, 'utf8').catch(() => '0')).trim());
      if (seconds > 0) return { file: output, seconds, reused: true };
    }
    opened = await openMotionPage(motion, drawn, width, height, { folder: path.dirname(page), name: path.basename(page), fonts: fontRoot, libs: studioLibFolder() });
    job.close = opened.close;
    const { inPage, entry } = opened;
    const ready = await inPage(motion.readyScript(60), 70);
    const duration = ready ? await inPage(motion.durationScript) : null;
    const problem = motion.animationProblem({ ready, duration, refused: [...entry.refused], errors: entry.errors });
    if (problem) throw new Error(problem);
    const ffmpegPath = await fn.filmFfmpeg();
    await fs.promises.mkdir(path.dirname(output), { recursive: true });
    const part = output.replace(/\.webm$/i, '.part.webm');
    await motion.renderMotion({ duration, fps, width, height, key, framesDir: `${output}.frames`, output: part, soundFile: '',
      encode: motion.animationEncodeArguments,
      capture: async (t) => motion.pngFromDataUrl(await inPage(motion.captureScript(t))),
      makeSound: async () => null,
      ffmpeg: (args) => new Promise((resolve, reject) => { job.child = execFile(ffmpegPath, args, { windowsHide: true, maxBuffer: 1 << 26 }, (error, _o, stderr) => {
        job.child = null;
        if (job.stop) reject(new Error('Stopped. Nothing was added.'));
        else if (error) reject(new Error(`The animation could not be saved as a video: ${String(stderr).trim().split('\n').pop().slice(0, 300)}`)); else resolve(); }); }),
      exists: async (file) => fs.existsSync(file),
      writeFile: (file, data) => fs.promises.writeFile(file, data),
      readText: (file) => fs.promises.readFile(file, 'utf8'),
      rename: (from, to) => fs.promises.rename(from, to),
      makeDir: (dir) => fs.promises.mkdir(dir, { recursive: true }),
      removeDir: (dir) => fs.promises.rm(dir, { recursive: true, force: true }),
      onProgress, stopped: () => job.stop });
    if (job.stop || !fs.existsSync(part)) { await fs.promises.rm(part, { force: true }).catch(() => {}); throw new Error('Stopped. Nothing was added.'); }
    await fs.promises.rename(part, output);
    await fs.promises.writeFile(secondsFile, String(duration));
    const late = [...entry.refused];
    return { file: output, seconds: duration, reused: false, ...(late.length ? { note: motion.refusedNote(late) } : {}) };
  } finally {
    state.motionJob = null;
    opened?.close();
  }
};
fn.renderAnimation = renderAnimation;
ipcMain.handle('motion-render', async (event, { html, outDir, name = 'motion-short', format = 'vertical', logo = '' } = {}) => {
  if (state.motionJob) throw new Error('A Motion Short is already being made. Wait for it or press Stop.');
  if (typeof html !== 'string' || !html.trim()) throw new Error('There is no page to make the video from.');
  if (typeof outDir !== 'string' || !path.isAbsolute(outDir)) throw new Error('Choose a folder for the video first.');
  const job = { stop: false, child: null };
  state.motionJob = job; // taken before any await, so a second click can't start a second render
  let opened = null;
  try {
    const motion = await import('../motion-render.mjs');
    const { execFile } = require('node:child_process');
    const safeName = motion.motionName(name);
    const { width, height } = motion.motionSize(format);
    const page = motion.withMotionKitSupport(motion.withThreeSupport(motion.withLogo(html.slice(0, 20 * 1024 * 1024), await motionLogo(motion, logo))));
    opened = await openMotionPage(motion, page, width, height, { libs: studioLibFolder() });
    job.close = opened.close;
    const { inPage } = opened;
    await inPage(motion.readyScript(15), 20);
    const duration = await inPage(motion.durationScript);
    if (duration === null) throw new Error('The page needs window.seek(t) and window.DUR (its length in seconds).');
    const ffmpegPath = await fn.filmFfmpeg();
    const root = path.join(outDir, safeName);
    const send = (progress) => { if (!event.sender.isDestroyed()) event.sender.send('motion-render-progress', { name: safeName, ...progress }); };
    return await motion.renderMotion({ duration, width, height, key: motion.frameKey(page, width, height, motion.MOTION_FPS),
      framesDir: path.join(root, 'frames'), output: path.join(outDir, `${safeName}.mp4`), soundFile: path.join(root, 'sound.wav'),
      capture: async (t) => motion.pngFromDataUrl(await inPage(motion.captureScript(t))),
      makeSound: async () => { const list = await inPage(motion.soundScript(motion.MOTION_RATE), 120); return list ? motion.channelsFromPage(list) : null; },
      ffmpeg: (args) => new Promise((resolve, reject) => { job.child = execFile(ffmpegPath, args, { windowsHide: true, maxBuffer: 1 << 26 }, (error, _o, stderr) => {
        job.child = null;
        if (job.stop) reject(new Error('Stopped.'));
        else if (error) reject(new Error(`The video could not be joined: ${String(stderr).trim().split('\n').pop().slice(0, 300)}`));
        else resolve(); }); }),
      exists: async (file) => fs.existsSync(file),
      writeFile: (file, data) => fs.promises.writeFile(file, data),
      readText: (file) => fs.promises.readFile(file, 'utf8'),
      rename: (from, to) => fs.promises.rename(from, to),
      makeDir: (dir) => fs.promises.mkdir(dir, { recursive: true }),
      removeDir: (dir) => fs.promises.rm(dir, { recursive: true, force: true }),
      onProgress: send, stopped: () => job.stop });
  } finally {
    state.motionJob = null;
    opened?.close();
  }
});
// The checks after a Short is made (issue #62): the brightness of every frame (for the flashing check) and the contact
// sheet the writer looks at, saved as <name>/contact-sheet.jpg. Only ffmpeg runs; the page is not needed.
ipcMain.handle('motion-check', async (_event, { outDir, name, sheet = true } = {}) => {
  if (typeof outDir !== 'string' || !path.isAbsolute(outDir)) throw new Error('Choose a folder for the video first.');
  const motion = await import('../motion-render.mjs');
  const { execFile } = require('node:child_process');
  const safeName = motion.motionName(name);
  const video = path.join(outDir, `${safeName}.mp4`);
  if (!fs.existsSync(video)) throw new Error('The Short has to be made before it is checked.');
  const ffmpegPath = await fn.filmFfmpeg();
  const text = await new Promise((resolve, reject) => execFile(ffmpegPath, motion.brightnessArguments(video), { windowsHide: true, maxBuffer: 1 << 26 },
    (error, stdout, stderr) => (error ? reject(new Error(`The flashing check could not read the video: ${String(stderr).trim().split('\n').pop()}`)) : resolve(String(stdout)))));
  const lumas = motion.parseBrightness(text);
  let image = null; let sheetFile = '';
  if (sheet) {
    const { makeContactSheet } = await import('../contact-sheet.mjs');
    const made = await makeContactSheet(ffmpegPath, video);
    const root = path.join(outDir, safeName);
    await fs.promises.mkdir(root, { recursive: true });
    sheetFile = path.join(root, 'contact-sheet.jpg');
    await fs.promises.copyFile(made.image, sheetFile);
    await fs.promises.rm(made.image, { force: true }); await fs.promises.rm(made.info, { force: true });
    image = (await fs.promises.readFile(sheetFile)).toString('base64');
  }
  return { lumas, fps: motion.MOTION_FPS, sheet: image, sheetFile };
});
// The thumbnail (a frame of the finished Short with a 2-line headline, drawn by Flows' own page in the locked window)
// and post.json beside it.
ipcMain.handle('motion-finish', async (_event, { outDir, name, format = 'vertical', at = 0, lines = [], post = {} } = {}) => {
  if (typeof outDir !== 'string' || !path.isAbsolute(outDir)) throw new Error('Choose a folder for the video first.');
  const motion = await import('../motion-render.mjs');
  const { execFile } = require('node:child_process');
  const safeName = motion.motionName(name);
  const video = path.join(outDir, `${safeName}.mp4`);
  const root = path.join(outDir, safeName);
  if (!fs.existsSync(video)) throw new Error('The Short has to be made before its thumbnail.');
  await fs.promises.mkdir(root, { recursive: true });
  const ffmpegPath = await fn.filmFfmpeg();
  const framePng = path.join(root, 'thumbnail-frame.png');
  await new Promise((resolve, reject) => execFile(ffmpegPath, motion.frameAtArguments(video, at, framePng), { windowsHide: true },
    (error, _o, stderr) => (error ? reject(new Error(`The thumbnail frame could not be taken: ${String(stderr).trim().split('\n').pop()}`)) : resolve())));
  const { width, height } = motion.motionSize(format);
  const frame = `data:image/png;base64,${(await fs.promises.readFile(framePng)).toString('base64')}`;
  const opened = await openMotionPage(motion, motion.thumbnailPage({ frame, lines: Array.isArray(lines) ? lines.slice(0, 2).map((l) => String(l).slice(0, 60)) : [], width, height }), width, height);
  const thumbnail = path.join(root, 'thumbnail.jpg');
  try { await fs.promises.writeFile(thumbnail, motion.jpegFromDataUrl(await opened.inPage(motion.stillScript, 60))); }
  finally { opened.close(); await fs.promises.rm(framePng, { force: true }); }
  const postFile = path.join(root, 'post.json');
  const contactSheet = path.join(root, 'contact-sheet.jpg');
  await fs.promises.writeFile(postFile, JSON.stringify({ ...(post && typeof post === 'object' ? post : {}), video, thumbnail,
    contactSheet: fs.existsSync(contactSheet) ? contactSheet : '', story: path.join(root, 'STORY.md'), page: path.join(root, 'page.html') }, null, 2));
  return { thumbnail, post: postFile };
});
// The Short's story and page, saved beside its video so it can be changed and made again.
ipcMain.handle('motion-save', async (_event, { outDir, name, story = '', html = '' } = {}) => {
  if (typeof outDir !== 'string' || !path.isAbsolute(outDir)) throw new Error('Choose a folder for the video first.');
  const { motionName } = await import('../motion-render.mjs');
  const root = path.join(outDir, motionName(name));
  await fs.promises.mkdir(root, { recursive: true });
  await fs.promises.writeFile(path.join(root, 'STORY.md'), String(story));
  await fs.promises.writeFile(path.join(root, 'page.html'), String(html));
  return root;
});
const unpackedDir = () => (app.isPackaged ? __dirname.replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked') : __dirname);
fn.unpackedDir = unpackedDir;
// Stop: checked between frames, and it also ends a running ffmpeg encode.
ipcMain.handle('motion-render-stop', () => { if (!state.motionJob) return false; state.motionJob.stop = true; state.motionJob.child?.kill(); return true; });
ipcMain.handle('choose-blender', async (event) => {
  const result = await dialog.showOpenDialog({ title: 'Choose Blender executable', properties: ['openFile'],
    filters: process.platform === 'win32' ? [{ name: 'Blender', extensions: ['exe'] }] : undefined });
  if (result.canceled) return null;
  const executable = result.filePaths[0];
  if (!/^blender(?:\.exe)?$/i.test(path.basename(executable))) throw new Error('Choose the Blender executable named blender.exe.');
  if (!fs.statSync(executable).isFile()) throw new Error('Choose a Blender executable file.');
  sceneSettings.set(event.sender.id, { ...sceneSettings.get(event.sender.id), executable });
  try {
    const choices = fn.toolChoices();
    choices.blender = executable;
    const { atomicWrite } = await safeFs();
    await atomicWrite(fn.toolChoicesFile(), JSON.stringify(choices, null, 2), { backup: true });
  } catch { /* non-blocking persistence */ }
  return executable;
});
ipcMain.handle('scene-settings', async (event) => {
  const existing = sceneSettings.get(event.sender.id) || {};
  if (!existing.executable) {
    existing.executable = findSavedBlender() || undefined;
    sceneSettings.set(event.sender.id, existing);
  }
  const topview = topviewSettings(event);
  // With a project open and no folder picked, 3D scenes are saved in the project's scenes folder.
  if ((!existing.outputRoot || existing.outputFromProject) && projectPlace()) { existing.outputRoot = path.join(state.projectRoot, 'scenes'); existing.outputFromProject = true; sceneSettings.set(event.sender.id, existing); }
  return { executable: existing.executable || '', outputRoot: existing.outputRoot || '', topview: topview.topview || '' };
});
ipcMain.handle('choose-scene-folder', async (event) => {
  const start = projectPlace('scenes');
  const result = await dialog.showOpenDialog({ title: 'Choose where to save scene projects', properties: ['openDirectory', 'createDirectory'], ...(start ? { defaultPath: start } : {}) });
  if (result.canceled) return null;
  const outputRoot = result.filePaths[0];
  sceneSettings.set(event.sender.id, { ...sceneSettings.get(event.sender.id), outputRoot, outputFromProject: false });
  return outputRoot;
});
// Topview is an optional, separately installed local application. Keep executable
// and project selection in the main process, rather than accepting commands from the UI.
function topviewSettings(event) {
  const settings = sceneSettings.get(event.sender.id) || {};
  if (!settings.topview && process.env.LOCALAPPDATA) {
    const candidate = path.join(process.env.LOCALAPPDATA, 'topview-3d-cli', 'venv', 'Scripts', 'topview-3d-cli.exe');
    if (fs.existsSync(candidate)) settings.topview = candidate;
  }
  sceneSettings.set(event.sender.id, settings);
  return settings;
}
function runTopview(executable, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (data) => { out = (out + data).slice(-1000000); });
    child.stderr.on('data', (data) => { err = (err + data).slice(-100000); });
    const timeout = setTimeout(() => child.kill(), 5 * 60 * 1000);
    child.once('error', (error) => { clearTimeout(timeout); reject(error); });
    child.once('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        let message = err.trim();
        try { const result = JSON.parse(message); message = `${result.code || 'Error'}: ${result.error || message}`; } catch {}
        return reject(new Error(message || `Topview exited with code ${code}.`));
      }
      try { resolve(JSON.parse(out)); } catch { reject(new Error('Topview returned an invalid response.')); }
    });
  });
}
ipcMain.handle('choose-topview', async (event) => {
  const result = await dialog.showOpenDialog({ title: 'Choose topview-3d-cli executable', properties: ['openFile'],
    filters: process.platform === 'win32' ? [{ name: 'Topview CLI', extensions: ['exe'] }] : undefined });
  if (result.canceled) return null;
  const executable = result.filePaths[0];
  if (!/^topview-3d-cli(?:\.exe)?$/i.test(path.basename(executable)) || !fs.statSync(executable).isFile()) throw new Error('Choose the topview-3d-cli executable.');
  topviewSettings(event).topview = executable;
  return executable;
});
ipcMain.handle('choose-topview-project', async (event) => {
  const result = await dialog.showOpenDialog({ title: 'Choose a Topview project folder', properties: ['openDirectory'] });
  if (result.canceled) return null;
  const directory = result.filePaths[0];
  if (!fs.existsSync(path.join(directory, '.topview-3d', 'metadata.json'))) throw new Error('This folder does not contain a Topview project.');
  topviewSettings(event).topviewProject = directory;
  return directory;
});
ipcMain.handle('create-topview-project', async (event, rawPlan) => {
  const settings = topviewSettings(event);
  if (!settings.topview || !settings.outputRoot) throw new Error('Choose the Topview CLI and output folder first.');
  const { normalizeScenePlan } = await sceneModule;
  const plan = normalizeScenePlan(rawPlan);
  const directory = path.join(settings.outputRoot, `Flows-topview-${crypto.randomUUID()}`);
  await fs.promises.mkdir(directory, { recursive: true });
  await fs.promises.writeFile(path.join(directory, 'scene-plan.json'), JSON.stringify(plan, null, 2), 'utf8');
  await runTopview(settings.topview, ['project', 'init', directory]);
  settings.topviewProject = directory;
  return directory;
});
ipcMain.handle('open-topview-studio', async (event) => {
  const { topview, topviewProject } = topviewSettings(event);
  if (!topview || !topviewProject) throw new Error('Choose Topview and a project first.');
  const result = await runTopview(topview, ['studio', 'open', topviewProject]);
  let url;
  try { url = new URL(result.url); } catch { throw new Error('Topview did not return a Studio address.'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.port !== '3002') throw new Error('Topview returned an unexpected Studio address.');
  await shell.openExternal(url.href);
});
ipcMain.handle('render-topview', async (event) => {
  const { topview, topviewProject } = topviewSettings(event);
  if (!topview || !topviewProject) throw new Error('Choose Topview and a project first.');
  await runTopview(topview, ['render', topviewProject]);
  const image = await runTopview(topview, ['renders', 'show', topviewProject, '--frame', '0']);
  const imagePath = image.path || image.image?.path;
  if (typeof imagePath !== 'string') throw new Error('Topview did not return a frame path.');
  const root = path.resolve(topviewProject, '.topview-3d', 'renders');
  const relative = path.relative(root, path.resolve(imagePath));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Topview returned a frame outside the project.');
  const bytes = await fs.promises.readFile(imagePath);
  if (bytes.length > 5000000) throw new Error('The rendered image is too large to preview.');
  return { path: imagePath, src: `data:image/png;base64,${bytes.toString('base64')}` };
});
ipcMain.handle('polyhaven-models', () => {
  fn.currentPlugins();
  const provider = fn.plugins().status().providers.find((p) => p.id === 'polyhaven');
  if (!provider?.installed || !provider.enabled) throw new Error('Install and enable Poly Haven in Plugins first.');
  return requireElectron('./polyhaven.cjs').listModels();
});
ipcMain.handle('polyhaven-download', async (_event, id, name = '') => {
  fn.currentPlugins();
  const provider = fn.plugins().status().providers.find((p) => p.id === 'polyhaven');
  if (!provider?.installed || !provider.enabled) throw new Error('Install and enable Poly Haven in Plugins first.');
  const destDir = projectPlace('assets/3d/polyhaven') || studioPaths().in('polyhavenModels');
  return requireElectron('./polyhaven.cjs').downloadModel(String(id || ''), destDir, { name: String(name || '') });
});
ipcMain.handle('generate-scene-asset', async (event, file, graph) => {
  const { outputRoot } = sceneSettings.get(event.sender.id) || {};
  if (!outputRoot) throw new Error('Choose a 3D Studio output folder first.');
  comfyGpu.markUsed();
  return requireElectron('./scene-asset.cjs').generateSceneAsset(file, graph, outputRoot);
});
ipcMain.handle('render-scene', async (event, id, rawPlan, motion = false) => {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw new Error('Invalid scene job ID.');
  const key = `${event.sender.id}:${id}`;
  if (sceneJobs.has(key)) throw new Error('A scene job with this ID is already running.');
  const { executable, outputRoot } = sceneSettings.get(event.sender.id) || {};
  if (!executable || !outputRoot) throw new Error('Choose Blender and an output folder first.');
  const job = { child: null, cancelled: false };
  sceneJobs.set(key, job);
  let timeout;
  try {
    const { normalizeScenePlan } = await sceneModule;
    const plan = normalizeScenePlan(rawPlan);
    if (job.cancelled) throw new Error('Render stopped.');
    const directory = path.join(outputRoot, `Flows-scene-${crypto.randomUUID()}`);
    await fs.promises.mkdir(directory, { recursive: true });
    const planPath = path.join(directory, 'scene-plan.json');
    await fs.promises.writeFile(planPath, JSON.stringify(plan, null, 2), 'utf8');
    if (job.cancelled) throw new Error('Render stopped.');
    // Blender cannot read inside an ASAR archive. Studio ships unpacked since 0.6.132 (#119); this keeps older packed builds working.
    const scriptDir = app.isPackaged ? __dirname.replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked') : __dirname;
    const script = path.join(scriptDir, 'blender_scene.py');
    const child = spawn(executable, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', script, '--', planPath, directory, ...(motion === true ? ['--motion'] : [])],
      { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    job.child = child;
    let log = '';
    const collect = (chunk) => { log = (log + chunk.toString()).slice(-12000); };
    // blender_rig.py prints "RIG-STEP n/6 words" before each step: pass it on as the progress line.
    child.stdout.on('data', (chunk) => {
      for (const [, step, total, words] of chunk.toString().matchAll(/RIG-STEP (\d+)\/(\d+) ([^\r\n]+)/g))
        if (!event.sender.isDestroyed()) event.sender.send('rig-character-event', { id, step: Number(step), total: Number(total), words });
    });
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    timeout = setTimeout(() => child.kill(), 10 * 60 * 1000);
    const exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    if (job.cancelled) throw new Error('Render stopped.');
    if (exitCode !== 0) throw new Error(`Blender did not finish (exit ${exitCode}). ${log.slice(-1200)}`);
    const report = JSON.parse(await fs.promises.readFile(path.join(directory, 'renders.json'), 'utf8'));
    if (!Array.isArray(report.shots) || report.shots.length !== plan.shots.length) throw new Error('Blender did not produce the expected shots.');
    const shots = await Promise.all(report.shots.map(async (shot, index) => {
      const frames = await Promise.all([1, 2, 3].map(async (n) => {
        const filename = `shot-${String(index + 1).padStart(2, '0')}-${String(n).padStart(2, '0')}.png`;
        const bytes = await fs.promises.readFile(path.join(directory, filename));
        if (bytes.length > 5_000_000) throw new Error('A rendered image is too large to preview.');
        return `data:image/png;base64,${bytes.toString('base64')}`;
      }));
      return { ...plan.shots[index], start: shot.start, end: shot.end, frames };
    }));
    const blendFile = path.join(directory, 'scene.blend');
    const settings = sceneSettings.get(event.sender.id) || {};
    settings.blendFiles = [...(settings.blendFiles || []), blendFile];
    sceneSettings.set(event.sender.id, settings);
    const motionFile = motion === true ? path.join(directory, 'previs.mp4') : '';
    if (motionFile && !(await fs.promises.stat(motionFile)).size) throw new Error('The motion preview is empty.');
    return { directory, blendFile, shots, motionFile };
  } finally { clearTimeout(timeout); sceneJobs.delete(key); }
});
ipcMain.handle('open-scene-blend', async (event, blendFile) => {
  const { executable, blendFiles = [] } = sceneSettings.get(event.sender.id) || {};
  if (!executable || !blendFiles.includes(blendFile)) throw new Error('Open a scene created during this session.');
  const child = spawn(executable, [blendFile], { detached: true, stdio: 'ignore', windowsHide: false });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.unref();
});
// ---- Rig this character (#190, electron/blender_rig.py) ----
// Reads only the head of a GLB to say whether it is rigged. The rig job reads the model and writes a new folder beside
// it (<name>-rig-vNNN), so the original file is never written.
ipcMain.handle('model-info', async (_event, file) => {
  if (typeof file !== 'string' || !/\.glb$/i.test(file)) throw new Error('Choose a .glb model.');
  const { glbInfo } = await import('../../src/glb-info.mjs');
  const handle = await fs.promises.open(file, 'r');
  try {
    const head = Buffer.alloc(20);
    await handle.read(head, 0, 20, 0);
    const length = head.readUInt32LE(12);
    if (head.readUInt32LE(0) !== 0x46546c67 || length > 64 * 1024 * 1024) throw new Error('This is not a GLB file.');
    const bytes = Buffer.alloc(20 + length);
    await handle.read(bytes, 0, bytes.length, 0);
    return glbInfo(bytes);
  } finally { await handle.close(); }
});
ipcMain.handle('rig-character', async (event, id, file) => {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw new Error('Invalid scene job ID.');
  if (typeof file !== 'string' || !/\.glb$/i.test(file) || !fs.existsSync(file)) throw new Error("Choose the character's .glb model first.");
  const key = `${event.sender.id}:${id}`;
  if (sceneJobs.has(key)) throw new Error('A scene job with this ID is already running.');
  const { executable } = sceneSettings.get(event.sender.id) || {};
  if (!executable) throw new Error('Choose Blender in Render first.');
  const job = { child: null, cancelled: false };
  sceneJobs.set(key, job);
  let timeout, folder;
  try {
    const base = path.basename(file, path.extname(file));
    let n = 1;
    do folder = path.join(path.dirname(file), `${base}-rig-v${String(n++).padStart(3, '0')}`); while (fs.existsSync(folder));
    await fs.promises.mkdir(folder, { recursive: true });
    const scriptDir = unpackedDir();
    const child = spawn(executable, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', path.join(scriptDir, 'blender_rig.py'), '--', file, folder],
      { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    job.child = child;
    let log = '';
    const collect = (chunk) => { log = (log + chunk.toString()).slice(-12000); };
    // blender_rig.py prints "RIG-STEP n/6 words" before each step: pass it on as the progress line.
    child.stdout.on('data', (chunk) => {
      for (const [, step, total, words] of chunk.toString().matchAll(/RIG-STEP (\d+)\/(\d+) ([^\r\n]+)/g))
        if (!event.sender.isDestroyed()) event.sender.send('rig-character-event', { id, step: Number(step), total: Number(total), words });
    });
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    timeout = setTimeout(() => child.kill(), 10 * 60 * 1000);
    const exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    if (job.cancelled) throw new Error('Rigging stopped.');
    if (exitCode !== 0) throw new Error(`Blender could not rig this model (exit ${exitCode}). ${log.slice(-1200)}`);
    const report = JSON.parse(await fs.promises.readFile(path.join(folder, 'report.json'), 'utf8'));
    const pictures = await Promise.all((report.bend_pictures || []).map(async (name) =>
      `data:image/png;base64,${(await fs.promises.readFile(path.join(folder, name))).toString('base64')}`));
    return { folder, model: path.join(folder, 'rigged.glb'), report, pictures };
  } catch (error) {
    // A stopped or failed rig leaves no half-made folder beside the model.
    if (folder) await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => {});
    throw error;
  } finally { clearTimeout(timeout); sceneJobs.delete(key); }
});
ipcMain.handle('cancel-scene', (event, id) => {
  const key = `${event.sender.id}:${id}`;
  const job = sceneJobs.get(key);
  if (job) { job.cancelled = true; job.child?.kill(); }
  const threeJob = threeRenderJobs.get(key);
  if (threeJob) { threeJob.cancelled = true; threeJob.child?.kill(); }
});
ipcMain.handle('three-render-begin', async (event, id, rawPlan, options = {}) => {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw new Error('Invalid scene job ID.');
  const key = `${event.sender.id}:${id}`;
  if (sceneJobs.has(key) || threeRenderJobs.has(key)) throw new Error('A scene job with this ID is already running.');
  const { outputRoot } = sceneSettings.get(event.sender.id) || {};
  if (!outputRoot) throw new Error('Choose a save folder first.');
  const { normalizeScenePlan } = await sceneModule;
  const { threeRenderPreset, threeRenderTimeline } = await import('../three-render.mjs');
  const plan = normalizeScenePlan(rawPlan);
  const preset = threeRenderPreset(options?.quality);
  const motion = options?.motion !== false;
  const includeDepth = options?.includeDepth !== false;
  const timeline = threeRenderTimeline(plan);
  const directory = path.join(outputRoot, `Flows-three-${crypto.randomUUID()}`);
  await fs.promises.mkdir(directory, { recursive: true });
  registerAuthorizedMediaRoot(directory);
  await fs.promises.writeFile(path.join(directory, 'scene-plan.json'), JSON.stringify(plan, null, 2), 'utf8');
  threeRenderJobs.set(key, {
    key,
    directory,
    plan,
    preset,
    motion,
    includeDepth,
    depthShots: new Set(),
    timeline,
    cancelled: false,
    child: null,
  });
  return { directory, width: preset.width, height: preset.height, fps: timeline.fps, timeline };
});
ipcMain.handle('three-render-frame', async (event, id, payload = {}) => {
  const key = `${event.sender.id}:${id}`;
  const job = threeRenderJobs.get(key);
  if (!job || job.cancelled) throw new Error('Render stopped.');
  const shotIndex = Number(payload?.shotIndex);
  const frameOffset = Number(payload?.frameOffset);
  const shotMeta = Number.isInteger(shotIndex) ? job.timeline.shots[shotIndex] : null;
  if (!shotMeta || !Number.isInteger(frameOffset) || frameOffset < 0 || frameOffset >= shotMeta.frameCount) {
    throw new Error('Invalid Three.js frame coordinates.');
  }
  const { pngBufferFromFrame } = await import('../three-render.mjs');
  const buffer = pngBufferFromFrame(payload?.bytes, payload?.dataUrl);
  const shotTag = String(shotIndex + 1).padStart(2, '0');
  const rawStills = Array.isArray(payload?.stillNumbers)
    ? payload.stillNumbers
    : (Number.isInteger(payload?.stillNumber) && payload.stillNumber > 0 ? [payload.stillNumber] : []);
  for (const num of rawStills) {
    if (num >= 1 && num <= 3) {
      await fs.promises.writeFile(path.join(job.directory, `shot-${shotTag}-0${num}.png`), buffer);
    }
  }
  if (job.motion) {
    const framesDir = path.join(job.directory, '_frames', `shot-${shotTag}`);
    await fs.promises.mkdir(framesDir, { recursive: true });
    await fs.promises.writeFile(path.join(framesDir, `f${String(frameOffset + 1).padStart(5, '0')}.png`), buffer);
    if (job.includeDepth && (payload?.depthBytes || payload?.depthDataUrl)) {
      const depthBuffer = pngBufferFromFrame(payload?.depthBytes, payload?.depthDataUrl);
      const depthFramesDir = path.join(job.directory, '_depth_frames', `shot-${shotTag}`);
      await fs.promises.mkdir(depthFramesDir, { recursive: true });
      await fs.promises.writeFile(path.join(depthFramesDir, `f${String(frameOffset + 1).padStart(5, '0')}.png`), depthBuffer);
      job.depthShots.add(shotIndex);
    }
  }
  return { ok: true };
});
ipcMain.handle('three-render-finish', async (event, id, payload = {}) => {
  const key = `${event.sender.id}:${id}`;
  const job = threeRenderJobs.get(key);
  if (!job) throw new Error('Render job not found.');
  const framesRoot = path.join(job.directory, '_frames');
  const depthFramesRoot = path.join(job.directory, '_depth_frames');
  try {
    if (job.cancelled) throw new Error('Render stopped.');
    const { buildThreeHandoff, threeConcatArgs, threeShotEncodeArgs } = await import('../three-render.mjs');
    const cameraSamplesByShot = Array.isArray(payload?.cameraSamplesByShot) ? payload.cameraSamplesByShot : [];
    const { execFile } = require('node:child_process');
    const ffmpegPath = job.motion ? await fn.filmFfmpeg() : '';
    const runFfmpeg = (args) => new Promise((resolve, reject) => {
      job.child = execFile(ffmpegPath, args, { windowsHide: true, maxBuffer: 1 << 26 }, (error, _o, stderr) => {
        job.child = null;
        if (job.cancelled) reject(new Error('Render stopped.'));
        else if (error) reject(new Error(`Three.js encode failed: ${String(stderr || error.message).trim().split('\n').pop().slice(0, 300)}`));
        else resolve();
      });
    });

    const shotsMeta = [];
    const shotClips = [];
    const depthClips = [];
    const shotDepthPaths = [];
    for (const shotItem of job.timeline.shots) {
      if (job.cancelled) throw new Error('Render stopped.');
      const shotTag = String(shotItem.index + 1).padStart(2, '0');
      const stillNames = [1, 2, 3].map((n) => `shot-${shotTag}-0${n}.png`);
      let shotDepthName = '';
      let shotDepthPath = '';
      if (job.motion) {
        const clipPath = path.join(job.directory, `shot-${shotTag}-motion.mp4`);
        const shotFramesDir = path.join(framesRoot, `shot-${shotTag}`);
        await runFfmpeg(threeShotEncodeArgs({ framesDir: shotFramesDir, fps: job.timeline.fps, output: clipPath }));
        shotClips.push(clipPath);
        if (job.includeDepth && job.depthShots?.has(shotItem.index)) {
          const depthClipPath = path.join(job.directory, `shot-${shotTag}-depth.mp4`);
          const shotDepthFramesDir = path.join(depthFramesRoot, `shot-${shotTag}`);
          await runFfmpeg(threeShotEncodeArgs({ framesDir: shotDepthFramesDir, fps: job.timeline.fps, output: depthClipPath }));
          depthClips.push(depthClipPath);
          shotDepthName = `shot-${shotTag}-depth.mp4`;
          shotDepthPath = depthClipPath;
        }
      }
      shotDepthPaths[shotItem.index] = shotDepthPath;
      shotsMeta.push({
        title: shotItem.title,
        start: shotItem.start,
        end: shotItem.end,
        frames: stillNames,
        ...(shotDepthName ? { depthFile: shotDepthName } : {}),
        cameraSamples: Array.isArray(cameraSamplesByShot[shotItem.index]) ? cameraSamplesByShot[shotItem.index] : [],
      });
    }

    let motionFile = '';
    if (job.motion) {
      motionFile = path.join(job.directory, 'previs.mp4');
      if (shotClips.length === 1) {
        await fs.promises.copyFile(shotClips[0], motionFile);
      } else if (shotClips.length > 1) {
        await fs.promises.mkdir(framesRoot, { recursive: true });
        const concatList = path.join(framesRoot, 'concat.txt');
        const lines = shotClips.map((clip) => `file '${clip.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
        await fs.promises.writeFile(concatList, lines, 'utf8');
        await runFfmpeg(threeConcatArgs({ listFile: concatList, output: motionFile }));
      }
      if (!(await fs.promises.stat(motionFile)).size) throw new Error('The motion preview is empty.');
    }

    let depthFile = '';
    if (job.motion && depthClips.length > 0) {
      depthFile = path.join(job.directory, 'previs-depth.mp4');
      if (depthClips.length === 1) {
        await fs.promises.copyFile(depthClips[0], depthFile);
      } else {
        await fs.promises.mkdir(depthFramesRoot, { recursive: true });
        const depthConcatList = path.join(depthFramesRoot, 'concat.txt');
        const depthLines = depthClips.map((clip) => `file '${clip.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
        await fs.promises.writeFile(depthConcatList, depthLines, 'utf8');
        await runFfmpeg(threeConcatArgs({ listFile: depthConcatList, output: depthFile }));
      }
      if (!(await fs.promises.stat(depthFile)).size) throw new Error('The Z-depth preview is empty.');
    }

    await fs.promises.rm(framesRoot, { recursive: true, force: true }).catch(() => {});
    await fs.promises.rm(depthFramesRoot, { recursive: true, force: true }).catch(() => {});
    const { handoff, renders } = buildThreeHandoff({
      plan: job.plan,
      shotsOutput: shotsMeta,
      fps: job.timeline.fps,
      width: job.preset.width,
      height: job.preset.height,
      includeDepth: Boolean(depthFile),
    });
    if (job.motion) {
      await fs.promises.writeFile(path.join(job.directory, 'shot-handoff.json'), JSON.stringify(handoff, null, 2), 'utf8');
    }
    await fs.promises.writeFile(path.join(job.directory, 'renders.json'), JSON.stringify(renders, null, 2), 'utf8');

    const shots = await Promise.all(shotsMeta.map(async (shotMeta, index) => {
      const frames = await Promise.all(shotMeta.frames.map(async (filename) => {
        const bytes = await fs.promises.readFile(path.join(job.directory, filename));
        if (bytes.length > 8_000_000) throw new Error('A rendered image is too large to preview.');
        return `data:image/png;base64,${bytes.toString('base64')}`;
      }));
      return {
        ...job.plan.shots[index],
        start: shotMeta.start,
        end: shotMeta.end,
        frames,
        ...(shotDepthPaths[index] ? { depthFile: shotDepthPaths[index] } : {}),
      };
    }));
    return { directory: job.directory, blendFile: '', engine: 'three', shots, motionFile, ...(depthFile ? { depthFile } : {}) };
  } catch (err) {
    await fs.promises.rm(framesRoot, { recursive: true, force: true }).catch(() => {});
    await fs.promises.rm(depthFramesRoot, { recursive: true, force: true }).catch(() => {});
    throw err;
  } finally {
    threeRenderJobs.delete(key);
  }
});

// Zero-copy binary Uint8Array -> FFmpeg stdin 3D export sessions (Wave 3)
let studio3dExporterPromise = null;
const getStudio3dExporter = async () => {
  if (!studio3dExporterPromise) {
    studio3dExporterPromise = import('../studio3d-export.mjs').then(({ createStudio3dExporter }) => {
      const inst = createStudio3dExporter({ getFfmpegPath: () => fn.filmFfmpeg() });
      state.studio3dExporter = inst;
      return inst;
    });
  }
  return studio3dExporterPromise;
};

ipcMain.handle('studio3d-export-start', async (event, opts = {}) => {
  const exporter = await getStudio3dExporter();
  const senderOutputRoot = sceneSettings.get(event.sender.id)?.outputRoot || '';
  let outPath = typeof opts?.outPath === 'string' ? opts.outPath.trim() : '';
  if (!outPath) {
    const baseDir = senderOutputRoot || projectPlace('renders') || studioPaths().videos('videos');
    outPath = path.join(baseDir, `studio3d-export-${Date.now()}.mp4`);
  }
  if (!path.isAbsolute(outPath) || isUnc(outPath)) {
    throw new Error('Export output path must be a local absolute path.');
  }
  const resolvedOut = path.resolve(outPath);
  const res = await exporter.start({ ...opts, outPath: resolvedOut });
  registerAuthorizedMediaRoot(path.dirname(resolvedOut));
  return res;
});

ipcMain.handle('studio3d-export-frame', async (_event, payload = {}) => {
  const exporter = await getStudio3dExporter();
  return exporter.writeFrame(payload);
});

ipcMain.handle('studio3d-export-finish', async (_event, payload = {}) => {
  const exporter = await getStudio3dExporter();
  return exporter.finish(payload);
});

ipcMain.handle('studio3d-export-abort', async (_event, payload = {}) => {
  const exporter = await getStudio3dExporter();
  return exporter.abort(payload);
});
// ---- Photoreal steps (electron/photoreal.mjs, electron/blender_photoreal.py) ----
// Depth and reference checks run Blender on a scene.blend that 3D Studio built in this session, into a new folder
// beside it. ComfyUI jobs (MoGe, Fun-Control) wait in the same queue as the other Flows ComfyUI jobs, one at a time.
const photorealBlend = (event, blendFile) => {
  const { executable, blendFiles = [] } = sceneSettings.get(event.sender.id) || {};
  if (!executable || !blendFiles.includes(blendFile)) throw new Error('Build the scene in Blender first, then try again.');
  return executable;
};
const runPhotorealBlender = async (event, id, blendFile, job) => {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw new Error('Invalid scene job ID.');
  const key = `${event.sender.id}:${id}`;
  if (sceneJobs.has(key)) throw new Error('A scene job with this ID is already running.');
  const executable = photorealBlend(event, blendFile);
  const entry = { child: null, cancelled: false };
  sceneJobs.set(key, entry);
  let timeout;
  try {
    await fs.promises.mkdir(job.out, { recursive: true });
    const jobPath = path.join(job.out, 'job.json');
    await fs.promises.writeFile(jobPath, JSON.stringify(job, null, 2), 'utf8');
    const scriptDir = app.isPackaged ? __dirname.replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked') : __dirname;
    const child = spawn(executable, ['--background', '--factory-startup', blendFile, '--python-exit-code', '1', '--python', path.join(scriptDir, 'blender_photoreal.py'), '--', jobPath],
      { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    entry.child = child;
    let log = '';
    const collect = (chunk) => { log = (log + chunk.toString()).slice(-12000); };
    // blender_rig.py prints "RIG-STEP n/6 words" before each step: pass it on as the progress line.
    child.stdout.on('data', (chunk) => {
      for (const [, step, total, words] of chunk.toString().matchAll(/RIG-STEP (\d+)\/(\d+) ([^\r\n]+)/g))
        if (!event.sender.isDestroyed()) event.sender.send('rig-character-event', { id, step: Number(step), total: Number(total), words });
    });
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    timeout = setTimeout(() => child.kill(), 60 * 60 * 1000);
    const exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    if (entry.cancelled) throw new Error('Render stopped.');
    if (exitCode !== 0) throw new Error(`Blender did not finish (exit ${exitCode}). ${log.slice(-1200)}`);
  } finally { clearTimeout(timeout); sceneJobs.delete(key); }
};
const pngPreview = async (file) => {
  const bytes = await fs.promises.readFile(file);
  return bytes.length > 8_000_000 ? '' : `data:image/png;base64,${bytes.toString('base64')}`;
};
ipcMain.handle('photoreal-depth', async (event, id, blendFile, shot, range) => {
  const { depthRange } = await loadModule('./photoreal.mjs');
  const { nextFree } = await import('../photoreal-run.mjs');
  const { near, far } = depthRange(range);
  const index = Number(shot);
  if (!Number.isInteger(index) || index < 0 || index > 11) throw new Error('Choose a shot.');
  photorealBlend(event, blendFile);
  const out = await nextFree(path.join(path.dirname(blendFile), 'photoreal'), `shot-${String(index + 1).padStart(2, '0')}-depth`);
  await runPhotorealBlender(event, id, blendFile, { mode: 'depth', shot: index, out, near, far, width: 1280, height: 720, fps: 16 });
  const depth = JSON.parse(await fs.promises.readFile(path.join(out, 'depth.json'), 'utf8'));
  const video = path.join(out, 'depth-16fps.mp4');
  await (await photorealFfmpeg())(['-v', 'error', '-y', '-framerate', '16', '-i', path.join(out, 'depth_%05d.png'), '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', video]);
  return { folder: out, video, frames: depth.frames.length, seconds: (depth.frames.length - 1) / 16, near, far,
    first: await pngPreview(path.join(out, depth.frames[0])) };
});
ipcMain.handle('photoreal-match', async (event, id, blendFile, shot, reference) => {
  const { nextFree } = await import('../photoreal-run.mjs');
  const index = Number(shot);
  if (!Number.isInteger(index) || index < 0 || index > 11) throw new Error('Choose a shot.');
  if (typeof reference !== 'string' || !/\.(png|jpe?g|webp|bmp)$/i.test(reference)) throw new Error('Choose the reference picture.');
  await fs.promises.access(reference);
  photorealBlend(event, blendFile);
  const out = await nextFree(path.join(path.dirname(blendFile), 'photoreal'), `shot-${String(index + 1).padStart(2, '0')}-match`);
  await runPhotorealBlender(event, id, blendFile, { mode: 'project', shot: index, out, reference, width: 1280 });
  const settings = sceneSettings.get(event.sender.id) || {};
  settings.blendFiles = [...(settings.blendFiles || []), path.join(out, 'projected.blend')]; // so "Open projected .blend" may open it
  sceneSettings.set(event.sender.id, settings);
  return { folder: out, compare: await pngPreview(path.join(out, 'compare.png')), projectedBlend: path.join(out, 'projected.blend') };
});
ipcMain.handle('photoreal-measure', (event, picture) => fn.videoChangeJob(async ({ signal }) => {
  const { outputRoot } = sceneSettings.get(event.sender.id) || {};
  if (!outputRoot) throw new Error('Choose a 3D Studio output folder first.');
  const { measureReference } = await import('../photoreal-run.mjs');
  return measureReference(String(picture), outputRoot, { signal });
}));
ipcMain.handle('photoreal-video', (event, job) => fn.videoChangeJob(async ({ signal }) => {
  const { outputRoot } = sceneSettings.get(event.sender.id) || {};
  const raw = typeof job?.folder === 'string' ? job.folder : '';
  const folder = raw ? path.resolve(raw) : '';
  const { isInsideReal } = await safeFs();
  if (!outputRoot || !raw || isUnc(raw) || !(await isInsideReal(outputRoot, folder, { allowEqual: true }))) throw new Error('Export the depth video from this 3D Studio first.');
  const { makePhotorealVideo } = await import('../photoreal-run.mjs');
  return makePhotorealVideo({ folder, prompt: String(job.prompt || ''), look: String(job.look || ''), seed: Number(job.seed) },
    { ffmpeg: await photorealFfmpeg(), signal, emit: (update) => { if (!event.sender.isDestroyed()) event.sender.send('photoreal-event', update); } });
}));
ipcMain.handle('photoreal-stop', () => { state.sceneStops += 1; state.sceneRun?.abort(); return true; });
const isPlainReferenceObject = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || (Object.getPrototypeOf(proto) === null && Object.prototype.toString.call(value) === '[object Object]');
};
const sanitizeReferenceValue = (value, depth = 0) => {
  if (value === null || value === undefined || depth > 6) return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') return value.slice(0, 32000);
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value.slice(0, 200)) {
      const clean = sanitizeReferenceValue(item, depth + 1);
      if (clean !== undefined) out.push(clean);
    }
    return out;
  }
  if (isPlainReferenceObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 100)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const clean = sanitizeReferenceValue(v, depth + 1);
      if (clean !== undefined) out[k] = clean;
    }
    return out;
  }
  return undefined;
};
const sanitizeCameraBrief = (raw) => {
  if (typeof raw === 'string') {
    const text = raw.trim().slice(0, 32000);
    return text || null;
  }
  if (!isPlainReferenceObject(raw)) return null;
  const clean = sanitizeReferenceValue(raw, 0);
  if (!clean || !Object.keys(clean).length) return null;
  if (Object.hasOwn(clean, 'promptBlock') && typeof clean.promptBlock !== 'string') delete clean.promptBlock;
  if (Object.hasOwn(clean, 'text') && typeof clean.text !== 'string') delete clean.text;
  if (Object.hasOwn(clean, 'shotSummary') && typeof clean.shotSummary !== 'string') delete clean.shotSummary;
  if (Object.hasOwn(clean, 'muteBlockoutVideo')) clean.muteBlockoutVideo = Boolean(clean.muteBlockoutVideo);
  if (Object.hasOwn(clean, 'duration') && typeof clean.duration !== 'number') delete clean.duration;
  return Object.keys(clean).length ? clean : null;
};
const referenceBriefExtras = (job) => {
  const cameraBrief = sanitizeCameraBrief(job?.cameraBrief);
  return {
    ...(cameraBrief !== null ? { cameraBrief } : job?.cameraBrief === null ? { cameraBrief: null } : {}),
    ...(typeof job?.muteBlockoutVideo === 'boolean' ? { muteBlockoutVideo: job.muteBlockoutVideo } : {}),
    ...(typeof job?.hasSeparateAudio === 'boolean' ? { hasSeparateAudio: job.hasSeparateAudio } : {}),
  };
};
// #188: one take of a 3D Studio shot on a paid model (fal, the person's own key), with the shot's motion preview as the
// reference video. Online only, so it doesn't wait for the graphics card. The key and spending limit come from Plugins.
const onlineReferenceRuns = new Set();
fn.onlineReferenceRuns = onlineReferenceRuns;
ipcMain.handle('online-reference-video', async (event, job) => {
  const { outputRoot } = sceneSettings.get(event.sender.id) || {};
  const raw = typeof job?.directory === 'string' ? job.directory : '';
  const directory = raw ? path.resolve(raw) : '';
  const { isInsideReal } = await safeFs();
  if (!outputRoot || !raw || isUnc(raw) || !(await isInsideReal(outputRoot, directory, { allowEqual: true }))) throw new Error('Build the motion preview in this 3D Studio first.');
  const index = Number(job?.shotIndex);
  if (!Number.isInteger(index) || index < 0 || index > 99) throw new Error('Choose a shot.');
  const video = path.join(directory, `shot-${String(index + 1).padStart(2, '0')}-motion.mp4`);
  if (!fs.existsSync(video)) throw new Error('This build has no motion video for the shot. Build the motion preview first.');
  const controller = new AbortController();
  onlineReferenceRuns.add(controller);
  try {
    const { makeOnlineReferenceTake } = await import('../online-reference-run.mjs');
    const store = await fn.onlineJobStore();
    return await makeOnlineReferenceTake({ model: String(job.model || ''), video, referenceSeconds: Number(job.referenceSeconds) || Number(job.seconds),
      pictures: (Array.isArray(job.pictures) ? job.pictures : []).map(String), prompt: String(job.prompt || ''), seconds: Number(job.seconds),
      resolution: String(job.resolution || ''), shape: job.shape === 'tall' ? 'tall' : 'wide', folder: path.join(directory, 'online'), shotIndex: index,
      ...referenceBriefExtras(job) },
    { signal: controller.signal, store, headers: fn.falHeaders,
      onState: (words) => { if (!event.sender.isDestroyed()) event.sender.send('online-reference-event', { model: job.model, words }); } });
  } finally { onlineReferenceRuns.delete(controller); }
});
ipcMain.handle('online-reference-stop', () => { for (const run of onlineReferenceRuns) run.abort(); return true; });
// Free, on this PC: the shot's motion preview as a Canny or Blender Z-depth control for MiniMax H3 Ref2VA + Fun ControlNet, with up to 9
// pictures for who is in it and where (src/local-reference-video.mjs). Waits in the same queue as the other ComfyUI jobs.
ipcMain.handle('local-reference-video', (event, job) => fn.videoChangeJob(async ({ signal }) => {
  const { outputRoot } = sceneSettings.get(event.sender.id) || {};
  const raw = typeof job?.directory === 'string' ? job.directory : '';
  const directory = raw ? path.resolve(raw) : '';
  const { isInsideReal } = await safeFs();
  if (!outputRoot || !raw || isUnc(raw) || !(await isInsideReal(outputRoot, directory, { allowEqual: true }))) throw new Error('Build the motion preview in this 3D Studio first.');
  const index = Number(job?.shotIndex);
  if (!Number.isInteger(index) || index < 0 || index > 99) throw new Error('Choose a shot.');
  const video = path.join(directory, `shot-${String(index + 1).padStart(2, '0')}-motion.mp4`);
  if (!fs.existsSync(video)) throw new Error('This build has no motion video for the shot. Build the motion preview first.');
  const controlMode = job?.controlMode === 'depth' ? 'depth' : 'canny';
  const finiteOpt = (value) => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (typeof value === 'string' && value.trim()) { const n = Number(value); return Number.isFinite(n) ? n : undefined; }
    return undefined;
  };
  const strength = finiteOpt(job?.strength);
  const endPercent = finiteOpt(job?.endPercent);
  const depthNear = finiteOpt(job?.depthNear);
  const depthFar = finiteOpt(job?.depthFar);
  let blendFile = '';
  let depthFile = '';
  let renderDepth;
  if (controlMode === 'depth') {
    const shotTag = String(index + 1).padStart(2, '0');
    const siblingDepth = path.join(directory, `shot-${shotTag}-depth.mp4`);
    const rawDepth = typeof job?.depthFile === 'string' ? job.depthFile.trim() : '';
    const candidateDepth = rawDepth && !isUnc(rawDepth)
      ? (path.isAbsolute(rawDepth) ? path.resolve(rawDepth) : path.resolve(directory, rawDepth))
      : '';
    const preferCandidate = candidateDepth && !/^previs-depth\.mp4$/i.test(path.basename(candidateDepth));
    if (preferCandidate && fs.existsSync(candidateDepth) && fs.statSync(candidateDepth).isFile() && await isInsideReal(outputRoot, candidateDepth)) {
      depthFile = candidateDepth;
    } else if (fs.existsSync(siblingDepth) && fs.statSync(siblingDepth).isFile() && await isInsideReal(outputRoot, siblingDepth)) {
      depthFile = siblingDepth;
    } else if (candidateDepth && fs.existsSync(candidateDepth) && fs.statSync(candidateDepth).isFile() && await isInsideReal(outputRoot, candidateDepth)) {
      depthFile = candidateDepth;
    } else {
      const rawBlend = typeof job?.blendFile === 'string' ? job.blendFile.trim() : '';
      if (rawBlend && isUnc(rawBlend)) throw new Error('Build the scene in Blender first, then try again.');
      blendFile = rawBlend ? path.resolve(rawBlend) : path.join(directory, 'scene.blend');
      if (!(await isInsideReal(outputRoot, blendFile))) throw new Error('Build the scene in Blender first, then try again.');
      photorealBlend(event, blendFile);
      const { depthRange } = await loadModule('./photoreal.mjs');
      renderDepth = async ({ shotIndex: depthShot = index, out, near: n, far: f, width, height, fps } = {}) => {
        const { near, far } = depthRange({ near: n, far: f });
        await runPhotorealBlender(event, `local-ref-depth-${Date.now().toString(36)}`, blendFile, {
          mode: 'depth', shot: depthShot, out, near, far, width, height, fps,
        });
      };
    }
  }
  const { makeLocalReferenceTake } = await loadModule('./local-reference-run.mjs');
  return makeLocalReferenceTake({ video, seconds: Number(job.seconds), pictures: (Array.isArray(job.pictures) ? job.pictures : []).map(String),
    roles: (Array.isArray(job.roles) ? job.roles : []).map(String), prompt: String(job.prompt || ''), size: String(job.size || 'wide'),
    seed: Number(job.seed), comfy: String(job.comfy || ''), folder: path.join(directory, 'local'), shotIndex: index,
    controlMode,
    ...(strength !== undefined ? { strength } : {}),
    ...(endPercent !== undefined ? { endPercent } : {}),
    ...(depthNear !== undefined ? { depthNear } : {}),
    ...(depthFar !== undefined ? { depthFar } : {}),
    ...(depthFile ? { depthFile } : {}),
    ...(blendFile ? { blendFile } : {}),
    ...referenceBriefExtras(job) },
  { ffmpeg: await photorealFfmpeg(), signal, ...(renderDepth ? { renderDepth } : {}), emit: (update) => { if (!event.sender.isDestroyed()) event.sender.send('local-reference-event', update); } });
}));
ipcMain.handle('save-scene-sheet', async (_event, dataUrl) => {
  if (typeof dataUrl !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(dataUrl) || dataUrl.length > 40_000_000) {
    throw new Error('Invalid storyboard image.');
  }
  const result = await dialog.showSaveDialog({ defaultPath: inProject('scenes', 'storyboard.png'), filters: [{ name: 'PNG image', extensions: ['png'] }] });
  if (result.canceled) return null;
  const { atomicWrite } = await safeFs();
  await atomicWrite(result.filePath, Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64'));
  return result.filePath;
});
}
