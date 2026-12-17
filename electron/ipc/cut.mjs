// AnythingO Studio Main-Process IPC Domain: cut
export function registerCutIpc(ctx) {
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

// Studio Cut (#92): the cut_* tools, in electron/cut-tools.mjs. Clips are read and cuts and exports written only in the
// open film's folder and the folders listed in cut-roots.json ({ "folders": [...] }, empty at first).
state.cutToolsOne = null;
const cutRootsFile = () => studioPaths().in('cutRoots');
const broadcastCut = (channel, payload) => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && win.webContents.session !== state.motionSessionReady) {
      win.webContents.send(channel, payload);
    }
  }
};
const cutTools = async () => {
  if (state.cutToolsOne) return state.cutToolsOne;
  const { createCutTools } = await import('../cut-tools.mjs');
  const { fontFinder } = await import('../cut-render.mjs');
  const { execFile } = require('node:child_process');
  const fonts = await fontFinder();
  state.cutToolsOne = createCutTools({
    filmRoot: () => filmSelection.root || '',
    portable: true,
    authorizeMediaRoot: (dir) => registerAuthorizedMediaRoot(dir),
    onCutChanged: (payload) => broadcastCut('cut:changed', payload),
    onCutExportProgress: (payload) => broadcastCut('cut:export-progress', payload),
    // Studio's own sound folder and the open project folder are allowed too.
    extraRoots: async () => { let list = []; try { const data = JSON.parse(await fs.promises.readFile(cutRootsFile(), 'utf8')); list = Array.isArray(data) ? data : data.folders; } catch { list = []; } return [...(Array.isArray(list) ? list : []), await fn.soundFolder(), projectPlace()].filter((f) => typeof f === 'string' && path.isAbsolute(f)); },
    info: async (file) => { const ffmpegPath = await fn.filmFfmpeg(); const text = await new Promise((resolve) => execFile(ffmpegPath, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, err) => resolve(String(err)))); const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(text); return { seconds: m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0, audio: /Stream #.*Audio:/.test(text), video: /Stream #.*Video:(?![^\n]*attached pic)/.test(text), probe: text.slice(0, 8000) }; }, // a song's cover art is not a picture track (#270); probe: see-through or not (#301)
    // Resolves with ffmpeg's stderr (the loudness pass reads its measurements there, #155); signal stops it (Stop).
    ffmpeg: async (args, onStdout, { signal } = {}) => { const ffmpegPath = await fn.filmFfmpeg(); return new Promise((resolve, reject) => { const child = execFile(ffmpegPath, args, { windowsHide: true, maxBuffer: 1 << 26, signal }, (error, _o, stderr) => (error ? reject(new Error(String(stderr || error.message).trim().split('\n').slice(-3).join(' ').slice(0, 500))) : resolve(String(stderr || '')))); if (onStdout) child.stdout.on('data', onStdout); }); },
    fontFile: fonts,
    readBoard: async (root) => (await loadModule('./film-board.mjs')).readFilmBoard(root),
    // The film's chosen music (Sound > Music), the same file Finish the film uses (#151).
    // The music picked in Sound > Music, else the music the film's own plan names (project.json or 01-story notes, #155).
    filmMusic: async (root) => (await (await import('../film-music.mjs')).readMusic(root)).chosen || (await (await import('../plan-music.mjs')).planMusic(root)).file,
    // The chosen music's tempo from its Music tab record, for the editor's beat grid (#153).
    filmTempo: async (root) => { const [{ readMusic }, { tempoOf }] = await Promise.all([import('../film-music.mjs'), import('../../src/cut-grid.mjs')]); const m = await readMusic(root); if (m.chosen) return tempoOf(m.cues, m.chosen); const plan = await (await import('../plan-music.mjs')).planMusic(root); return plan.bpm >= 40 && plan.bpm <= 240 ? plan.bpm : 0; },
    // The film's cue list from Sound > Music (#166 part C).
    filmCues: async (root) => (await (await import('../film-music.mjs')).readMusic(root)).placed,
    // The music's titles from Sound > Music, for the cue sheet (#166 part E).
    musicTitles: async (root) => { const m = await (await import('../film-music.mjs')).readMusic(root); return Object.fromEntries([...m.cues, ...m.placed].filter((c) => c.file && c.title).map((c) => [c.file, c.title])); },
    // With no film open, cuts go into the open project's edits/ folder, or Documents/AnythingO Studio Cuts.
    defaultFolder: () => projectPlace('edits') || studioPaths().documents('cuts'),
    // #301: an animation page drawn see-through for the On top lane (the locked Motion window).
    // How far it is goes to Studio's own windows (the Editor shows it, with Stop), whoever asked for the drawing.
    renderAnimation: (options) => fn.renderAnimation({ ...options, onProgress: (update) => {
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed() && win.webContents.session !== state.motionSessionReady) win.webContents.send('cut-animation-progress', update);
    } }),
  });
  return state.cutToolsOne;
};
fn.cutTools = cutTools;
// The Editor tab (#94) uses the same tools as the agent. The person picks their own files, so any folder is fine there.
ipcMain.handle('cut-run', async (_event, name, args) => (await cutTools()).person(String(name), args && typeof args === 'object' ? args : {}));
ipcMain.handle('cut-timings', async (_event, audioPath) => (await cutTools()).person('cut_timings', { path: String(audioPath || '') }));
ipcMain.handle('check-frame-zero-drift', async (_event, videoPath, firstFramePath) => {
  const { isUncPath } = await loadModule('./safe-fs.mjs');
  const safeInput = (raw) => {
    const text = String(raw || '').trim();
    if (!text || isUncPath(text)) return '';
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
      return /^http:\/\/127\.0\.0\.1:8188\/view\?/i.test(text) ? text : '';
    }
    return text;
  };
  const vid = safeInput(videoPath);
  const ref = safeInput(firstFramePath);
  const { checkFrameZeroDrift } = await import('../last-frame.mjs');
  const ffmpeg = await fn.filmFfmpeg();
  return checkFrameZeroDrift(vid, ref, { ffmpeg });
});
ipcMain.handle('cut-pick-media', async () => {
  const result = await dialog.showOpenDialog({ title: 'Add videos, pictures or sound', properties: ['openFile', 'multiSelections'],
    ...(filmSelection.root ? { defaultPath: filmSelection.root } : {}),
    filters: [{ name: 'Video, pictures and sound', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus'] }] });
  return result.canceled ? [] : result.filePaths;
});
// #301: an animation page for the On top lane (an .html that sets window.DUR and window.seek(t)).
ipcMain.handle('cut-pick-page', async () => {
  const result = await dialog.showOpenDialog({ title: 'Add an animation page', properties: ['openFile'],
    ...(filmSelection.root ? { defaultPath: filmSelection.root } : {}), filters: [{ name: 'Animation page', extensions: ['html', 'htm'] }] });
  return result.canceled ? '' : result.filePaths[0];
});
// Stage 1 (0.6.288): pick a .cube 3D LUT file (copied into the film's media folder when a film is open).
ipcMain.handle('cut-pick-lut', async () => {
  const result = await dialog.showOpenDialog({ title: 'Choose a .cube LUT', properties: ['openFile'],
    ...(filmSelection.root ? { defaultPath: filmSelection.root } : {}), filters: [{ name: '3D LUT (.cube)', extensions: ['cube'] }] });
  if (result.canceled || !result.filePaths?.[0]) return '';
  const picked = result.filePaths[0];
  if (!filmSelection.root) return picked;
  const { bringMedia } = await import('../film-media.mjs');
  const done = await bringMedia(filmSelection.root, [picked]);
  return done.files[0]?.file || picked;
});
// #243: files the person adds in the Editor from outside the open film are copied into its media folder first, with
// progress, so the film keeps everything it uses. With no film open they are used where they are.
ipcMain.handle('cut-bring-media', async (event, files) => {
  const list = Array.isArray(files) ? files.map(String) : [];
  if (!filmSelection.root || !list.length) return list;
  const { bringMedia } = await import('../film-media.mjs');
  const done = await bringMedia(filmSelection.root, list, { onProgress: (fraction, name) => { if (!event.sender.isDestroyed()) event.sender.send('cut-media-progress', { fraction, name }); } });
  return done.files.map((f) => f.file);
});
}
