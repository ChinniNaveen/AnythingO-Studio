// AnythingO Studio Main-Process IPC Domain: film
export function registerFilmIpc(ctx) {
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

// #256: is ComfyUI answering, for a ComfyUI that isn't set up in Studio (started by hand), before anything says "started".
ipcMain.handle('comfy-reachable', async () => { try { return (await fetch('http://127.0.0.1:8188/system_stats', { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } });
ipcMain.handle('film-board-choose', async () => {
  const result = await dialog.showOpenDialog({ title: 'Choose your film folder', properties: ['openDirectory'] });
  return result.canceled ? null : result.filePaths[0];
});
// Where a new film's folder goes: in a project, its films\ folder (films\<name>\<name>.films); otherwise the folder the
// person chose on New film, or Documents\AnythingO Studio Films. New film shows this before anything is saved.
const newFilmParent = (into, parent) => { const home = fn.realFolder(into) || projectPlace(); return home ? { parent: path.join(home, 'films'), inProject: true } : { parent: fn.realFolder(parent) || studioPaths().documents('films'), inProject: false }; };
fn.newFilmParent = newFilmParent;
ipcMain.handle('film-new-where', (_event, into, parent) => newFilmParent(into, parent));
ipcMain.handle('film-new-create', async (_event, files, into, parent) => {
  const { createFilm } = await import('../film-new.mjs');
  return createFilm(newFilmParent(into, parent).parent, files);
});
ipcMain.handle('film-board-clear', () => { filmSelection.clear(); followStills(null); return true; });
// the project has no film: nothing may use the last one
ipcMain.handle('film-board-read', async (_event, target) => {
  try {
    return await filmSelection.load(async () => {
      const { readFilmBoard } = await loadModule('./film-board.mjs');
      return readFilmBoard(String(target));
    }, String(target || ''));
  } finally { followStills(filmSelection.root); } // a failed read of another film stops the last film's watcher too
});
// #258: the open film's stills folder. A picture saved there as <shot number>.png goes onto that shot's card by itself
// (electron/stills-watch.mjs). Each one is an undo step, and its notice on the page has its own Undo.
state.stillsWatch = null;
const stillsDone = new Map();
fn.stillsDone = stillsDone;
// notice id -> what to put back
const sendFilmEvent = (update) => { const win = BrowserWindow.getAllWindows()[0]; if (win && !win.webContents.isDestroyed()) win.webContents.send('film-scene-event', update); };
function followStills(root) {
  if (state.stillsWatch && (!root || state.stillsWatch.root !== root)) { state.stillsWatch.stop(); state.stillsWatch = null; stillsDone.clear(); }
  if (!root || state.stillsWatch) return;
  const watch = { root, stop() {} }; state.stillsWatch = watch;
  loadModule('./stills-watch.mjs').then(({ watchStills }) => {
    if (state.stillsWatch !== watch) return; // another film was opened meanwhile
    const live = watchStills(root, {
      active: () => filmSelection.root === root && state.stillsWatch === watch,
      readBoard: async () => (await loadModule('./film-board.mjs')).readFilmBoard(root),
      apply: async ({ shot, kind, file, name }) => {
        const { updateFilmDetails } = await loadModule('./film-board.mjs');
        const history = await boardUndo();
        // The frame it replaces is read inside the write queue, so a frame chosen a moment ago is the one Undo puts back.
        let prior;
        await updateFilmDetails(root, { shotFrame: { id: shot.id, kind, file } }, { portable: true, track: (before, after) => { prior = before.shotFrames?.[shot.id]?.[kind]; history.record(root, before, after, `the picture ${name} from the stills folder`); } });
        loadModule('./film-scene.mjs').then(({ writeSceneFlows }) => writeSceneFlows(root)).catch(() => {});
        return { before: (prior ?? (kind === 'end' ? shot.end : shot.start)) || '' };
      },
      say: (event) => {
        if (state.stillsWatch !== watch) return;
        if (!event.problem) {
          for (const [id, done] of stillsDone) if (done.name === event.name) stillsDone.delete(id); // only the newest version of a picture can be undone
          stillsDone.set(event.id, { root, shotId: event.shotId, kind: event.kind, file: event.file, before: event.before, name: event.name, shot: event.shot });
        }
        if (stillsDone.size > 50) stillsDone.delete(stillsDone.keys().next().value);
        sendFilmEvent({ refresh: !event.problem, still: { ...event, root } });
      },
    });
    watch.stop = () => live.stop();
    live.look().catch(() => {});
  }).catch(() => { if (state.stillsWatch === watch) state.stillsWatch = null; });
}
fn.followStills = followStills;
ipcMain.handle('film-stills-open', async () => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const folder = await (await loadModule('./stills-watch.mjs')).stillsFolder(filmSelection.root);
  const problem = await shell.openPath(folder);
  return { folder, problem };
});
// One picture's own Undo: its frame goes back to what it was, only if nothing changed that frame since.
ipcMain.handle('film-still-undo', async (_event, id) => {
  const done = stillsDone.get(String(id || ''));
  if (!done || done.root !== filmSelection.root) throw new Error('That picture can no longer be undone here: it was saved again, or another film was opened. Use Undo at the top of the storyboard, or change the frame on the card.');
  const history = await boardUndo();
  const { undoStill } = await loadModule('./stills-watch.mjs');
  const result = await undoStill(done.root, done, { record: (before, after, label) => history.record(done.root, before, after, label) });
  stillsDone.delete(String(id));
  loadModule('./film-scene.mjs').then(({ writeSceneFlows }) => writeSceneFlows(done.root)).catch(() => {});
  return { ...result, state: history.state(done.root) };
});
const openedStudioFilms = new Set();
const studioFilmKey = (root, id) => JSON.stringify([root, id]);
ipcMain.handle('film-studio-open', async (_event, root, scene) => {
  const activeRoot = filmSelection.root;
  if (!activeRoot || typeof root !== 'string' || path.resolve(root) !== path.resolve(activeRoot)) throw new Error('Wait for this film to finish opening, then try again.');
  const { openFilmStudioScene } = await import('../film-studio.mjs');
  const result = await openFilmStudioScene(activeRoot, scene);
  openedStudioFilms.add(studioFilmKey(result.link.root, result.link.filmId));
  return result;
});
ipcMain.handle('film-studio-assets', async () => {
  if (!filmSelection.root) return null; // no film open: 3D Studio offers only its own characters and props
  const { filmStudioAssets } = await import('../film-studio.mjs');
  return filmStudioAssets(filmSelection.root);
});
ipcMain.handle('film-studio-save', async (_event, link, plan) => {
  const root = link?.root;
  if (!openedStudioFilms.has(studioFilmKey(root, link?.filmId))) throw new Error('Open the linked film scene before saving it.');
  const { saveFilmStudioScene } = await import('../film-studio.mjs');
  return saveFilmStudioScene(root, link, plan);
});
ipcMain.handle('film-board-save', async (_event, notes) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  // The board sends only what changed ({ patch }), merged into the file as it is on disk now, so notes the plugin or a
  // person wrote there while Studio was open are kept. A whole notes object (older pages) still saves as before.
  const { saveBoardNotes, mergeBoardNotes } = await loadModule('./film-board.mjs');
  return notes?.patch ? mergeBoardNotes(filmSelection.root, notes.patch) : saveBoardNotes(filmSelection.root, notes);
});
// The real last frame of a kept clip, saved beside it (#111, electron/last-frame.mjs).
const saveClipEnd = async (video) => (await import('../last-frame.mjs')).saveLastFrame(video, { ffmpeg: await filmFfmpeg() });
// #132: the storyboard's undo history. Only edits the page marks as undoable (card edits, moves, settings) are kept;
// what runs write (frames, checks) is never undone.
let boardUndoOne = null;
const boardUndo = async () => (boardUndoOne ||= (await import('../../src/board-undo.mjs')).createBoardUndo());
fn.boardUndo = boardUndo;
ipcMain.handle('film-board-undo-state', async () => (filmSelection.root ? (await boardUndo()).state(filmSelection.root) : { undo: 0, redo: 0, undoLabel: '', redoLabel: '' }));
ipcMain.handle('film-board-undo', async (_event, which) => {
  const root = filmSelection.root;
  if (!root) throw new Error('Open a film folder first.');
  const history = await boardUndo();
  const isUndo = which !== 'redo';
  const { patchFilmDetails } = await loadModule('./film-board.mjs');
  const { applyChanges } = await import('../../src/board-undo.mjs');
  // The step is taken inside the details write queue, so an edit still being written is undone, not the one before it.
  let step = null;
  try {
    const board = await patchFilmDetails(root, (details) => {
      step = isUndo ? history.undo(root) : history.redo(root);
      return step ? applyChanges(details, step.changes, isUndo ? 'before' : 'after') : null;
    }, { portable: true });
    if (!step) return { board: null, state: history.state(root) };
    loadModule('./film-scene.mjs').then(({ writeSceneFlows }) => writeSceneFlows(root)).catch(() => {});
    return { board, state: history.state(root), did: `${isUndo ? 'Undid' : 'Redid'} ${step.label}` };
  } catch (e) { if (step) history.putBack(root, step, isUndo); throw e; }
});
// #53: split a fight, contact or crowd shot into two shorter cards (electron/agent-shots.mjs splitShot).
ipcMain.handle('film-split-shot', async (_event, id) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const root = filmSelection.root;
  const { splitShot } = await import('../agent-shots.mjs');
  const history = await boardUndo();
  await splitShot(root, { id: String(id || '') }, { portable: true, track: (before, after) => history.record(root, before, after, 'splitting a shot') });
  loadModule('./film-scene.mjs').then(({ writeSceneFlows }) => writeSceneFlows(root)).catch(() => {}); // the flows follow the details
  return (await loadModule('./film-board.mjs')).readFilmBoard(root);
});
ipcMain.handle('film-board-update-details', async (_event, change, how) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { updateFilmDetails } = await loadModule('./film-board.mjs');
  const root = filmSelection.root;
  const history = how?.undoable ? await boardUndo() : null;
  const label = history ? (await import('../../src/board-undo.mjs')).changeLabel(change || {}) : '';
  let board = await updateFilmDetails(root, change || {}, history ? { portable: true, track: (before, after) => history.record(root, before, after, label) } : { portable: true });
  // A clip kept from the page (Video maker) gets its last frame saved too, for the shot that continues it. A failure
  // here only means that shot takes the frame out of the clip later.
  if (change?.shotVideo?.file) {
    try { const { file } = await saveClipEnd(String(change.shotVideo.file)); board = await updateFilmDetails(root, { lastFrame: { id: change.shotVideo.id, video: String(change.shotVideo.file), file } }, { portable: true }); } catch { /* see above */ }
  }
  loadModule('./film-scene.mjs').then(({ writeSceneFlows }) => writeSceneFlows(root)).catch(() => {}); // the flows follow the details; a failure here must not stop the save
  return board;
});
// The brain (#115, electron/project-brain-store.mjs): the Studio brain in Studio's data folder, for every project, and
// the open film or project's own brain, built from the film the first time. { scope: 'studio' | 'film' } picks which one.
const brainStore = async () => { const store = await import('../project-brain-store.mjs'); if (!store.studioBrainRoot()) store.setStudioBrainRoot(app.getPath('userData')); return store; };
fn.brainStore = brainStore;
const activeBrainRoot = () => filmSelection.root || projectPlace();
fn.activeBrainRoot = activeBrainRoot;
ipcMain.handle('brain-read', async () => {
  const store = await brainStore();
  const root = activeBrainRoot();
  const out = { root: root || '', film: null, studio: null, problem: '' };
  try { out.studio = await store.readStudioBrain(); } catch (error) { out.problem = `The Studio brain: ${error.message}`; }
  if (filmSelection.root) {
    const { readFilmBoard } = await loadModule('./film-board.mjs');
    const board = await readFilmBoard(filmSelection.root);
    out.filmName = board.name || path.basename(filmSelection.root);
    try { out.film = await store.readBrain(filmSelection.root, board); } catch (error) { out.problem = [out.problem, error.message].filter(Boolean).join(' '); }
  } else if (root) {
    out.filmName = path.basename(root);
    try { out.film = await store.readBrain(root); } catch (error) { out.problem = [out.problem, error.message].filter(Boolean).join(' '); }
  }
  return out;
});
ipcMain.handle('brain-change', async (_event, request) => {
  const { scope = 'film', ...change } = request && typeof request === 'object' ? request : {};
  const store = await brainStore();
  const targetRoot = scope === 'studio' ? store.studioBrainRoot() : activeBrainRoot();
  if (scope !== 'studio' && !targetRoot) throw new Error('Open a project or film first, or keep it for all of Studio.');
  const brain = await store.changeProjectBrain(targetRoot, change);
  const win = BrowserWindow.getAllWindows()[0];
  if (win && !win.webContents.isDestroyed()) win.webContents.send('film-scene-event', { refresh: true }); // prompts on the page follow the brain
  return { scope, brain };
});
// "Use the end of shot N" (#111): the shot's frames are replaced by the real last frame of the kept clip it continues.
ipcMain.handle('film-continue-shot', async (_event, shotId) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const root = filmSelection.root;
  const { readFilmBoard, updateFilmDetails } = await loadModule('./film-board.mjs');
  const { continuityOf } = await import('../../src/continuity.mjs');
  const board = await readFilmBoard(root);
  const shot = board.shots.find((s) => s.id === String(shotId));
  if (!shot) throw new Error('Shot not found.');
  const continuity = continuityOf(board, { ...shot, continueOff: false });
  const from = continuity.from;
  if (!from?.picked) throw new Error(continuity.words || 'This shot does not continue another shot.');
  let file = from.clipEnd && fs.existsSync(from.clipEnd) ? from.clipEnd : '';
  if (!file) { file = (await saveClipEnd(from.picked)).file; await updateFilmDetails(root, { lastFrame: { id: from.id, video: from.picked, file } }, { portable: true }); }
  const count = [shot.start, ...(shot.between || []), shot.end].filter(Boolean).length;
  for (let n = count; n >= 1; n -= 1) await updateFilmDetails(root, { shotFrame: { id: shot.id, kind: `frame${n}`, file: '' } }, { portable: true });
  await updateFilmDetails(root, { shotFrame: { id: shot.id, kind: 'frame1', file } }, { portable: true });
  return updateFilmDetails(root, { continuity: { id: shot.id, off: false, used: { video: from.picked, file } } }, { portable: true });
});
ipcMain.handle('film-board-keep-picture', async (_event, url, shotId, kind) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { mkdir, access } = require('node:fs/promises');
  const folder = path.join(filmSelection.root, '03-stills', 'from-flows');
  await mkdir(folder, { recursive: true });
  const rawId = String(shotId);
  const rawKind = String(kind);
  const prefix = rawId.startsWith('scene-') || rawId.startsWith('location-') || rawKind.startsWith('location') ? '' : 'shot-';
  const stem = `${prefix}${rawId.replace(/[^\w.-]/g, '-')}-${rawKind.replace(/[^\w-]/g, '')}`;
  for (let n = 1; n < 10000; n += 1) { // Never overwrites a picture kept earlier.
    const file = path.join(folder, `${stem}-pick-${String(n).padStart(3, '0')}.png`);
    try { await access(file); } catch { return fn.pictureEdit().saveCopy(String(url), file, fetch, { onlineFolder: fn.onlinePictureRoots() }); }
  }
  throw new Error('Too many pictures for this shot.');
});
ipcMain.handle('film-board-keep-clips', async (_event, urls, shotId) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { mkdir, access, writeFile } = require('node:fs/promises');
  const { execFile } = require('node:child_process');
  const id = String(shotId).replace(/[^\w.-]/g, '-');
  const folder = path.join(filmSelection.root, '06-video', 'flow-shots', id);
  await mkdir(folder, { recursive: true });
  let stem = '';
  for (let n = 1; n < 10000 && !stem; n += 1) { // Every take gets a new name; nothing is overwritten.
    const name = `${id}-v${String(n).padStart(3, '0')}`;
    try { await access(path.join(folder, `${name}-1080p32.mp4`)); } catch { stem = name; }
  }
  return joinClipFiles(urls, folder, stem, `${stem}-1080p32.mp4`);
});
// Saves each clip next to the others and joins them, in order, into one file (no re-encoding: the clips share one format).
async function joinClipFiles(urls, folder, stem, finalName) {
  const { execFile } = require('node:child_process');
  const final = path.join(folder, finalName);
  const listUrls = urls.map(String);
  if (listUrls.length === 1) return fn.pictureEdit().saveCopy(listUrls[0], final);
  const parts = [];
  for (const [i, url] of listUrls.entries()) parts.push(await fn.pictureEdit().saveCopy(url, path.join(folder, `${stem}-clip-${i + 1}.mp4`)));
  const { atomicWrite, escapeFfmpegConcatPath } = await safeFs();
  const list = path.join(folder, `${stem}-join.txt`);
  await atomicWrite(list, parts.map((p) => `file ${escapeFfmpegConcatPath(p)}`).join('\n'));
  const ffmpeg = await filmFfmpeg();
  await new Promise((resolve, reject) => execFile(ffmpeg, ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', final], (error) => (error ? reject(new Error(`The clips are saved in ${folder}, but joining them failed.`)) : resolve())));
  return final;
}
// Image & Video's longer videos: the clips Wan made one after another, joined into the open project's outputs/videos or Videos/AnythingO Studio.
ipcMain.handle('page-video-join', async (_event, urls) => {
  const list = Array.isArray(urls) ? urls.map(String).filter((u) => u.startsWith('http://127.0.0.1:8188/view?')) : [];
  if (list.length < 2 || list.length !== urls.length || list.length > 24) throw new Error('These clips could not be joined.');
  const { mkdir } = require('node:fs/promises');
  const folder = projectPlace('outputs/videos') || studioPaths().videos('videos');
  await mkdir(folder, { recursive: true });
  const { access } = require('node:fs/promises');
  const day = new Date().toISOString().slice(0, 10);
  let stem = '';
  for (let n = 1; n < 10000 && !stem; n += 1) { // a new name every time; nothing is overwritten
    const name = `joined-${day}-${String(n).padStart(3, '0')}`;
    try { await access(path.join(folder, `${name}.mp4`)); } catch { stem = name; }
  }
  if (!stem) throw new Error('These clips could not be joined: too many joined videos today.');
  const file = await joinClipFiles(list, folder, stem, `${stem}.mp4`);
  return { file, url: require('node:url').pathToFileURL(file).href };
});
// Image & Video pi-H3 1.5 HD + 35mm Cinema finish: 0-GPU FFmpeg 1080p Lanczos + 35mm CAS & subtle film grain, preserving audio.
ipcMain.handle('page-video-finish-cinema', async (_event, url, shape = 'wide') => {
  const safeUrl = String(url || '').trim();
  if (!safeUrl.startsWith('http://127.0.0.1:8188/view?')) throw new Error('This clip could not be finished.');
  const { access, mkdir, unlink } = require('node:fs/promises');
  const folder = projectPlace('outputs/videos') || studioPaths().videos('videos');
  await mkdir(folder, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  let stem = '';
  for (let n = 1; n < 10000 && !stem; n += 1) {
    const name = `h3-35mm-${day}-${String(n).padStart(3, '0')}`;
    try { await access(path.join(folder, `${name}.mp4`)); } catch { stem = name; }
  }
  if (!stem) throw new Error('Could not save finished video: too many videos today.');
  const raw = path.join(folder, `${stem}.raw.mp4`);
  const out = path.join(folder, `${stem}.mp4`);
  const { final } = (await import('../../src/film-shape.mjs')).shapeSizes(shape === 'tall' ? 'tall' : 'wide');
  const { PIH3_CINEMA_FILTER } = await import('../../src/fl2va-graph.mjs');
  const ffmpeg = await filmFfmpeg();
  await fn.pictureEdit().saveCopy(safeUrl, raw);
  try {
    await exec(ffmpeg, [
      '-v', 'error', '-y', '-i', raw,
      '-vf', `scale=${final.width}:${final.height}:flags=lanczos,${PIH3_CINEMA_FILTER}`,
      '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p',
      '-c:a', 'copy', '-map_metadata', '-1', '-movflags', '+faststart',
      out,
    ]);
  } finally {
    await unlink(raw).catch(() => {});
  }
  return { file: out, url: require('node:url').pathToFileURL(out).href };
});
state.sceneRun = null;
state.sceneQueue = Promise.resolve();
// One job at a time, so the graphics card only ever has one; later presses wait their turn.
state.sceneStops = 0;
// Film jobs waiting or running, and whether the Films page is in the middle of a run (overnight, Make the pictures…).
// Closing Studio stops them, so the window asks first (found 7 Nov 2026: a run stopped without a word when Studio closed).
let filmJobs = 0;
state.filmPageBusy = '';
const filmJob = (job) => { filmJobs += 1; job.then(() => { filmJobs -= 1; }, () => { filmJobs -= 1; }); return job; };
fn.filmJob = filmJob;
const filmBusy = () => filmJobs > 0 || !!state.filmPageBusy;
fn.filmBusy = filmBusy;
ipcMain.on('film-busy', (_event, text) => { state.filmPageBusy = typeof text === 'string' ? text.slice(0, 200) : ''; });
// Found once, then remembered: looking ran 'ffmpeg -version' for each place it might be, every time a page asked.
let ffmpegFound = '';
const filmFfmpeg = async () => { if (ffmpegFound) return ffmpegFound; const { findFfmpeg } = await loadModule('./film-scene.mjs'); ffmpegFound = await findFfmpeg([requireElectron('./movie-editor.cjs').runtimePaths().ffmpeg]); return ffmpegFound; };
fn.filmFfmpeg = filmFfmpeg;
// The picture check's vision model, through Ollama on this PC. ComfyUI is asked to free the graphics card first, once
// after each run of picture or video jobs, so both never fight over it. See src/frame-check.mjs.
let visionPick = null;
async function visionModel() {
  if (visionPick?.model && Date.now() - visionPick.at < 10 * 60000) return visionPick.model;
  const { pickVisionModel } = await import('../../src/frame-check.mjs');
  let model = null;
  try {
    await (await fn.ollamaService()).ensureRunning({ timeoutMs: 8000 }).catch(() => null);
    const tags = await (await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(5000) })).json();
    const shown = await Promise.all((tags?.models || []).slice(0, 40).map(async (m) => {
      try { const info = await (await fetch('http://127.0.0.1:11434/api/show', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m.name, name: m.name }), signal: AbortSignal.timeout(8000) })).json(); return { name: m.name, size: m.size, capabilities: info?.capabilities || [] }; } catch { return { name: m.name, size: m.size, capabilities: [] }; }
    }));
    model = pickVisionModel(shown);
  } catch { model = null; }
  visionPick = model ? { model, at: Date.now() } : null;
  return model;
}
// C1: one part of a picture, { x, width } as fractions of the width, as base64 PNG for the arm check's second look.
function croppedPicture(file, crop) {
  const { nativeImage } = require('electron');
  const picture = nativeImage.createFromPath(file);
  const { width, height } = picture.getSize();
  if (!width || !height) return null;
  const x = Math.max(0, Math.round(width * crop.x)); const w = Math.min(width - x, Math.round(width * crop.width));
  return w > 0 ? picture.crop({ x, y: 0, width: w, height }).toPNG().toString('base64') : null;
}
async function lookAtPicture(file, prompt, schema, { signal, crop } = {}) {
  const model = await visionModel();
  if (!model) throw new Error('There is no vision model in Ollama on this PC, so the pictures were not checked.');
  await comfyGpu.clear(3000);
  const image = (crop && croppedPicture(file, crop)) || (await fs.promises.readFile(file)).toString('base64');
  const body = { model: model.name, prompt, images: [image], stream: false, format: schema, keep_alive: '45s', options: { temperature: 0 }, ...(model.think ? { think: false } : {}) };
  const res = await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: signal || AbortSignal.timeout(180000) });
  if (!res.ok) throw new Error(`The vision model ${model.name} did not answer (${res.status}).`);
  const text = (await res.json())?.response || '';
  try { return JSON.parse(text); } catch { throw new Error('The vision model gave an answer that could not be read.'); }
}
// #107: unloads the vision model (keep_alive 0) once a check is done, so it doesn't hold the graphics card before Wan.
async function lookDone() {
  const model = visionPick?.model;
  if (!model) return;
  await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: model.name, keep_alive: 0 }), signal: AbortSignal.timeout(10000) }).catch(() => {});
  // C2: Ollama lists the model in /api/ps for a moment after keep_alive 0, so wait until it has really gone (up to 15 s).
  const { waitUntilUnloaded } = await import('../../src/frame-check.mjs');
  await waitUntilUnloaded(model.name, async () => (await (await fetch('http://127.0.0.1:11434/api/ps', { signal: AbortSignal.timeout(5000) })).json())?.models || []);
}
ipcMain.handle('film-vision-model', async () => (await visionModel())?.name || '');
// Two lines for film jobs (asked 7 Nov 2026). Local jobs share the graphics card, so they go one at a time in sceneQueue.
// Jobs that only use an online model with the person's own key (fal) don't touch the card: up to ONLINE_AT_ONCE run at once,
// beside the local line. A step such an online job needs from the card (the picture check) still waits in the local line.
const ONLINE_AT_ONCE = 3;
const onlineLine = requireElectron('./limiter.cjs').createLimiter(ONLINE_AT_ONCE);
const onlineRuns = new Set();
fn.onlineRuns = onlineRuns;
// their stop switches
const localTurn = (fn) => { const turn = state.sceneQueue.then(fn); state.sceneQueue = turn.catch(() => {}); return turn; };
let onlineJobStoreInst;
async function onlineJobStore() {
  if (!onlineJobStoreInst) {
    const { createOnlineJobStore } = await import('../online-job-store.mjs');
    onlineJobStoreInst = createOnlineJobStore({ directory: app.getPath('userData') });
  }
  return onlineJobStoreInst;
}
fn.onlineJobStore = onlineJobStore;
const falHeaders = async (url, usd) => fn.plugins().prepareRequest({ provider: 'fal', url, estimateUsd: Number(usd) || 0, recovery: usd === 0 });
fn.falHeaders = falHeaders;
/** The fal jobs for a film's Made with choices, or null when nothing is made on fal. The key and the spending limit come from Plugins. */
async function falOnline(makers, signal, shots = []) {
  const { falPicks, falJobs } = await import('../fal-jobs.mjs');
  const picks = falPicks(makers, shots);
  if (!picks.image && !picks.video && !picks.shots) return null;
  const store = await onlineJobStore();
  const jobs = falJobs({ picks, signal, store, headers: falHeaders });
  return Object.assign(jobs, { provider: 'fal', picks }); // the same object, so the run log reads lastVideo (#278)
}
/** 'online' when every model this phase uses is a fal choice, else 'local'. */
async function filmLane(root, phase) {
  const { makers = {}, shots = [] } = await (await loadModule('./film-board.mjs')).readFilmBoard(root);
  const { falPicks } = await import('../fal-jobs.mjs');
  const picks = falPicks(makers);
  if (phase === 'pictures') return picks.image ? 'online' : 'local';
  const video = phase === 'shot' || phase === 'videos';
  // #278: a shot that chose Wan or MiniMax H3 is made on this PC, so the video phase waits its turn in the local line.
  const { VIDEO_MAKERS } = await import('../../src/shot-model.mjs');
  if (video && shots.some((s) => VIDEO_MAKERS[s.videoModel]?.local)) return 'local';
  const picture = !video && !['voice', 'talk', 'check'].includes(phase);
  return (picture && picks.image) || (video && picks.video) ? 'online' : 'local';
}
/** Runs a film job in its line. run(controller, onlineLane) does the work. */
function inFilmLine(lane, asked, run) {
  if (lane === 'online') {
    const job = (async () => {
      const release = await onlineLine.turn();
      const controller = new AbortController();
      onlineRuns.add(controller);
      try { if (asked !== state.sceneStops) return { stopped: true }; return await run(controller, true); } finally { onlineRuns.delete(controller); release(); }
    })();
    filmJob(job).catch(() => {});
    return job;
  }
  const job = state.sceneQueue.then(async () => {
    if (asked !== state.sceneStops) return { stopped: true };
    state.sceneRun = new AbortController();
    try { return await run(state.sceneRun, false); } finally { state.sceneRun = null; }
  });
  state.sceneQueue = filmJob(job).catch(() => {});
  return job;
}
fn.inFilmLine = inFilmLine;
ipcMain.handle('film-scene-run', async (event, scene, phase, only, options = {}) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const asked = state.sceneStops;
  const root = filmSelection.root;
  const lane = await filmLane(root, String(phase)).catch(() => 'local');
  return inFilmLine(lane, asked, async (controller, onlineLane) => {
    const { runScene, videoTemplate, concatClips } = await loadModule('./film-scene.mjs');
    const { mkdir } = require('node:fs/promises');
      const { DESIGN_SCRIPT, SPEAK_SCRIPT, writeVoxcpmWordTimings } = await import('../film-voice.mjs');
      const fsp = require('node:fs/promises');
      const { execFile } = require('node:child_process');
      const exec = (file, args, options = {}) => new Promise((resolve, reject) => { const child = execFile(file, args, { windowsHide: true, maxBuffer: 1 << 26, ...options }, (error, stdout, stderr) => (error ? reject(new Error(String(stderr || error.message).trim().split('\n').slice(-3).join(' ').slice(0, 400))) : resolve(stdout))); controller.signal.addEventListener('abort', () => child.kill(), { once: true }); });
      const scratch = async (name, text) => { const file = studioPaths().in('filmTools', name); await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, text); return file; };
      const clearGpu = () => comfyGpu.clear(4000);
      const voiceStudio = () => fn.needTool('voxcpm-python');
      const voiceModel = () => fn.needTool('voxcpm-model');
      const voiceTools = {
        design: async (design, line, out) => { await clearGpu(); const probePath = `${out}.probe.json`; await exec(voiceStudio(), ['-I', await scratch('design.py', DESIGN_SCRIPT), voiceModel(), design, line, out, probePath]); await writeVoxcpmWordTimings({ wavPath: out, probePath, text: line }).catch(() => null); },
        speak: async (reference, text, emotion, out, strength = 0.6) => { await clearGpu(); await exec('uv', ['run', 'python', await scratch('speak.py', SPEAK_SCRIPT), reference, text, emotion, out, String(strength)], { cwd: fn.needTool('indextts'), env: { ...process.env, PYTHONPATH: fn.needTool('indextts') } }); },
        joinVoice: async (parts, out, mute = []) => { const inputs = parts.flatMap((p) => ['-i', p]); await exec(await filmFfmpeg(), ['-v', 'error', '-y', ...inputs, '-filter_complex', `${parts.map((_, i) => mute[i] ? `[${i}:a]volume=0[m${i}];` : '').join('')}${parts.map((_, i) => mute[i] ? `[m${i}]` : `[${i}:a]`).join('')}concat=n=${parts.length}:v=0:a=1,adelay=400:all=1,apad=pad_dur=0.5[a]`, '-map', '[a]', '-ar', '24000', '-ac', '1', out]); },
        seconds: async (file) => { const ffmpeg = await filmFfmpeg(); const text = await new Promise((resolve) => execFile(ffmpeg, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, stderr) => resolve(String(stderr)))); const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(text); if (!m) throw new Error('Could not read how long the voice is.'); return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]); },
        // Slow motion (#306): the finished clip goes to ComfyUI's input folder for LoadVideo (the picture upload takes pictures only),
        uploadVideo: async (file) => (await import('../photoreal-run.mjs')).uploadInput(file), // the same top-level input name LoadVideo reads for Fun Control
        uploadAudio: async (file) => { const form = new FormData(); form.append('image', new Blob([await fsp.readFile(file)]), path.basename(file)); form.append('subfolder', 'flows-instant'); form.append('type', 'input'); form.append('overwrite', 'true'); const res = await fetch('http://127.0.0.1:8188/upload/image', { method: 'POST', body: form }); if (!res.ok) throw new Error('The voice could not be sent to ComfyUI.'); const up = await res.json(); return up.subfolder ? `${up.subfolder}/${up.name}` : up.name; },
        lastFrame: async (video) => saveClipEnd(video), // continuity from the real last frame (#111)
        sameness: (a, b) => measureSameness({ filmFfmpeg, execFile }, a, b),
        frontView: async (sheet) => { const out = sheet.replace(/(\.[^.\\/]+)$/, '-face.png'); if (!fs.existsSync(out)) await exec(await filmFfmpeg(), ['-v', 'error', '-y', '-i', sheet, '-vf', 'crop=iw/4:ih*0.36:0:0', '-frames:v', '1', '-update', '1', out]); return out; },
        steadyLight: async (first, file) => {
          const { nativeImage } = require('electron');
          const { toneLock } = await import('../colour-lock.mjs');
          const a = nativeImage.createFromPath(first); const b = nativeImage.createFromPath(file);
          const size = b.getSize();
          if (a.isEmpty() || b.isEmpty() || a.getSize().width !== size.width || a.getSize().height !== size.height) return;
          const fixed = toneLock(a.toBitmap(), b.toBitmap(), size.width, size.height);
          if (fixed) await fsp.writeFile(file, nativeImage.createFromBitmap(Buffer.from(fixed), size).toPNG());
        },
        talkMask: async (side, out, shape) => { const { talkMaskArgs } = await import('../film-voice.mjs'); await exec(await filmFfmpeg(), talkMaskArgs(side, out, shape)); },
        finishTalk: async (raw, out, shape) => { const { final } = (await import('../../src/film-shape.mjs')).shapeSizes(shape); await exec(await filmFfmpeg(), ['-v', 'error', '-y', '-i', raw, '-vf', `trim=start_frame=5,setpts=PTS-STARTPTS,tpad=start_mode=clone:start_duration=0.2,minterpolate=fps=32,scale=${final.width}:${final.height}:flags=lanczos`, '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', out]); },
        // H3 talking shots (17 Nov 2026): H3's own sound is replaced by the real voice, which was pinned from frame 0.
        finishTalkVoice: async (raw, voice, out, shape) => { const { final } = (await import('../../src/film-shape.mjs')).shapeSizes(shape); await exec(await filmFfmpeg(), ['-v', 'error', '-y', '-i', raw, '-i', voice, '-map', '0:v', '-map', '1:a', '-vf', `minterpolate=fps=32,scale=${final.width}:${final.height}:flags=lanczos`, '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', out]); },
        // Build order item 3: slow motion with RIFE when ComfyUI answers and has the RIFE and video nodes, else ffmpeg.
        rifeReady: async () => { try { const res = await fetch('http://127.0.0.1:8188/object_info', { signal: AbortSignal.timeout(5000) }); if (!res.ok) return false; const info = await res.json(); return ['RIFE VFI', 'LoadVideo', 'GetVideoComponents', 'CreateVideo', 'SaveVideo'].every((node) => info[node]); } catch { return false; } },
        ffmpeg: async (args) => exec(await filmFfmpeg(), args),
        // #187: a MiniMax H3 shot from the sheets is 24 fps; the film's clips are 32 fps at the final size. H3's own sound is
        // dropped, like every other picture clip (the film's sound comes from Sound and the voices).
        finishSheet: async (raw, out, shape, mode) => {
          const { final } = (await import('../../src/film-shape.mjs')).shapeSizes(shape);
          const { PIH3_CINEMA_FILTER } = await import('../../src/fl2va-graph.mjs');
          const cinema = mode === 'pih3-hd-35mm';
          const vf = cinema
            ? `minterpolate=fps=32,scale=${final.width}:${final.height}:flags=lanczos,${PIH3_CINEMA_FILTER}`
            : `minterpolate=fps=32,scale=${final.width}:${final.height}:flags=lanczos`;
          await exec(await filmFfmpeg(), ['-v', 'error', '-y', '-i', raw, '-vf', vf, '-an', '-c:v', 'libx264', '-crf', cinema ? '14' : '16', '-pix_fmt', 'yuv420p', out]);
        },
      };
      const pickOnline = async () => {
          const { makers = {}, shots = [] } = await (await loadModule('./film-board.mjs')).readFilmBoard(root);
          // #278: shots that chose a fal maker get fal jobs; the film's own online way (fal or the account) still runs the rest.
          const fal = await falOnline(makers, controller.signal, ['shot', 'videos'].includes(phase) ? shots : []);
          if (fal && (fal.image || fal.makesVideo)) return fal;
          const account = fn.flowsAccount();
          const { onlineFlags, jobStates } = await import('../../src/model-profiles.mjs');
          const auto = makers.image === 'auto' || makers.video === 'auto';
          const { image, video } = onlineFlags(makers, auto ? { jobs: jobStates(await filmJobsCheck().catch(() => null)), account: account.configured() && !!(await account.session().catch(() => null)), allowPaid: makers.autoPaid === 'yes' } : {});
          if (!image && !video) return fal; // only single shots go online (fal), or nothing does
          if (!account.configured()) throw new Error('AnythingO Studio accounts are not open yet. Choose This PC under Made with.');
          const { onlineJobs } = await import('../online-jobs.mjs');
          const jobs = { image, video, makesVideo: video, ...onlineJobs({ api: fn.currentPlugins().inUse.account.api, token: async () => (await account.session())?.access, signal: controller.signal }) };
          return fal ? (await import('../fal-jobs.mjs')).withShotFal(jobs, fal) : jobs;
      };
      const online = await pickOnline();
      // Every file a run keeps is noted with its model and who paid.
      const { addGeneration, generationRecord } = await import('../generation-log.mjs');
      const account = online ? String((await fn.flowsAccount().status().catch(() => null))?.email || '') : '';
      const { makers: chosen = {} } = await (await loadModule('./film-board.mjs')).readFilmBoard(root);
      const commercial = !chosen.image || chosen.image === 'local-qwen-2512' || chosen.image === 'auto';
      const note = async (file, via = 'local') => { await addGeneration(root, generationRecord({ file, phase: String(phase), shot: only ? String(only) : '', scene: String(scene), online, account, commercial, via, at: new Date().toISOString() })); return file; };
      if (online?.save) { const saveOnline = online.save; online.save = async (url, file) => note(await saveOnline(url, file), 'online'); }
      const phaseNow = ['shot', 'videos', 'voice', 'talk', 'first', 'later', 'check'].includes(phase) ? phase : 'frames';
      if (phaseNow !== 'check' && phaseNow !== 'voice') {
        const sfs = await safeFs();
        await sfs.requireDiskSpace(root, sfs.HARD_BLOCK_DISK_BYTES, { label: `scene ${scene} ${phaseNow}` });
        comfyGpu.markUsed();
      }
      return await runScene(root, String(scene), phaseNow, { ...voiceTools,
        online, commercial, pictureSize: (await loadModule('./film-scene.mjs')).pictureSize(chosen),
        // An online job's picture check uses this PC's graphics card, so it waits its turn in the local line.
        lookDone,
        look: (await visionModel()) ? (file, prompt, schema, how) => (onlineLane ? localTurn(() => lookAtPicture(file, prompt, schema, how)) : lookAtPicture(file, prompt, schema, how)) : undefined,
        lookCrops: true,
        localTurn: onlineLane ? localTurn : undefined, // slow motion with RIFE on an online run waits its turn too
        h3Drive: h3DriveWarning, // #187: said once a run when the MiniMax H3 model is on a USB drive
        checkFrameDrift: async (vid, ref) => (await import('../last-frame.mjs')).checkFrameZeroDrift(vid, ref, { ffmpeg: await filmFfmpeg() }),
        remake: !!options?.remake,
        only: only ? String(only) : '', signal: controller.signal, watch: fn.comfyProgress(), template: await videoTemplate(), upload: (file) => fn.pictureEdit().uploadPicture(file, 'http://127.0.0.1:8188'),
        save: async (url, file) => { await mkdir(path.dirname(file), { recursive: true }); const saved = await fn.pictureEdit().saveCopy(url, file); await note(file); return saved; },
        join: async (parts, list, final) => concatClips(await filmFfmpeg())(parts, list, final),
        emit: (update) => { if (!event.sender.isDestroyed()) event.sender.send('film-scene-event', update); },
      });
  });
});
// #187: from a USB hard drive the MiniMax H3 base never got past step 1 (15 Nov 2026). Finds the drive the base sits on
// through ComfyUI's own folder list and asks Windows what kind of drive it is. '' when fine, not found or not Windows.
async function h3DriveWarning() {
  if (process.platform !== 'win32') return '';
  const { SHEET_MODELS, slowDriveWarning } = await import('../../src/shot-model.mjs');
  const folders = await fn.comfyFolders();
  const dirs = [...(folders?.diffusion_models || []), ...(folders?.unet || [])].filter((d) => typeof d === 'string');
  const file = dirs.map((d) => path.join(d, SHEET_MODELS.base)).find((f) => fs.existsSync(f));
  if (!file) return '';
  let real = file; try { real = fs.realpathSync(file); } catch { /* keep the path ComfyUI gave */ }
  const drive = path.win32.parse(real).root.slice(0, 1).toUpperCase();
  if (!/^[A-Z]$/.test(drive)) return '';
  const { execFile } = require('node:child_process');
  const bus = await new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Partition -DriveLetter ${drive} | Get-Disk).BusType`], { windowsHide: true, timeout: 15000 }, (error, out) => resolve(error ? '' : String(out).trim())));
  return slowDriveWarning({ bus, drive: `${drive}:` });
}
ipcMain.handle('film-h3-drive', () => h3DriveWarning().catch(() => ''));
/** #255: true when ComfyUI's model folders hold the MiniMax H3 model, false when they don't, null when ComfyUI can't be asked. */
async function h3Installed() {
  const { SHEET_MODELS } = await import('../../src/shot-model.mjs');
  let folders = await fn.comfyFolders();
  if (!folders) {
    const { offlineFolders } = await import('../model-install.mjs');
    const { loadChoice } = await import('../models-folder.mjs');
    const choice = await loadChoice(fn.modelsFolderFiles().choiceFile).catch(() => null);
    folders = await offlineFolders({
      records: studioPaths().in('models'),
      modelsFolder: choice?.folder || '',
      ...(await fn.localComfyOfflineOptions()),
    });
  }
  if (!folders) return null;
  const dirs = [...(folders.diffusion_models || []), ...(folders.unet || [])].flat().filter((d) => typeof d === 'string');
  return dirs.some((d) => fs.existsSync(path.join(d, SHEET_MODELS.base)));
}
fn.h3Installed = h3Installed;
async function pcCheck(minFreeGb) {
  const os = require('node:os');
  const { memoryCheck, pcLine, RAM_MIN_GB } = await import('../../src/pc-check.mjs');
  let processes = []; let pageFile = null; let pageDriveFreeBytes = null;
  if (process.platform === 'win32') {
    try {
      const read = JSON.parse((await fn.runQuiet('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', fn.PC_SCRIPT])) || '{}');
      // Windows PowerShell 5.1 can wrap a list as { value: [...], Count }.
      processes = [].concat(read.processes?.value ?? read.processes ?? []);
      const page = [].concat(read.pageFiles?.value ?? read.pageFiles ?? [])[0];
      if (page?.name) {
        const drive = path.win32.parse(String(page.name)).root.slice(0, 2).toUpperCase();
        pageFile = { drive, usedMb: Number(page.usedMb) || 0 };
        try { const st = await fs.promises.statfs(`${drive}\\`); pageDriveFreeBytes = Number(st.bavail) * Number(st.bsize); } catch { /* unknown: no warning */ }
      }
    } catch { /* PowerShell gave nothing: the check still has the free memory */ }
  }
  const gpu = await fn.readGpu();
  const totalBytes = os.totalmem();
  // raw goes back too, so the screen can apply a changed limit without reading the PC again.
  const raw = { totalBytes, freeBytes: os.freemem(), processes: processes.map(({ pid, name, bytes, command }) => ({ pid, name, bytes, command: command || '' })), ownPids: [process.pid, ...app.getAppMetrics().map((m) => m.pid)], pageFile, pageDriveFreeBytes };
  return { ...memoryCheck({ ...raw, minFreeGb: Number(minFreeGb) > 0 ? Number(minFreeGb) : RAM_MIN_GB }), raw, gpu, pc: pcLine({ gpu, totalBytes }) };
}
ipcMain.handle('pc-check', (_event, minFreeGb) => pcCheck(minFreeGb));
const videoChangeJob = (run) => {
  const asked = state.sceneStops;
  const job = state.sceneQueue.then(async () => {
    if (asked !== state.sceneStops) return null;
    const { mkdir } = require('node:fs/promises');
    state.sceneRun = new AbortController();
    comfyGpu.markUsed();
    try {
      return await run({ signal: state.sceneRun.signal, upload: (file) => fn.pictureEdit().uploadPicture(file, 'http://127.0.0.1:8188'),
        save: async (url, file) => { await mkdir(path.dirname(file), { recursive: true }); return fn.pictureEdit().saveCopy(url, file); } });
    } finally { state.sceneRun = null; }
  });
  state.sceneQueue = filmJob(job).catch(() => {});
  return job;
};
fn.videoChangeJob = videoChangeJob;
ipcMain.handle('video-change-frames', async (_event, video) => {
  const { pullFrames } = await import('../video-change.mjs');
  const { execFile } = require('node:child_process');
  const ffmpegPath = await filmFfmpeg();
  return pullFrames(String(video), {
    ffmpeg: (args) => new Promise((resolve, reject) => execFile(ffmpegPath, args, { windowsHide: true }, (error) => (error ? reject(new Error('Could not read this video.')) : resolve()))),
    seconds: (file) => new Promise((resolve) => execFile(ffmpegPath, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, stderr) => { const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(String(stderr)); resolve(m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 5); })),
  });
});
ipcMain.handle('video-change-frame', (_event, file, change) => videoChangeJob(async (tools) => {
  const { changeFrame } = await import('../video-change.mjs');
  return changeFrame(String(file), String(change), tools);
}));
ipcMain.handle('video-change-make', (_event, job) => videoChangeJob(async (tools) => {
  const { remakeClip } = await import('../video-change.mjs');
  const { videoTemplate } = await loadModule('./film-scene.mjs');
  return remakeClip(job, { ...tools, template: await videoTemplate() });
}));
async function filmExportTools(signal) {
  const ffmpegPath = await filmFfmpeg();
  const { execFile } = require('node:child_process');
  return {
    soundInfo: file => fn.soundInspect(file, 'video'),
    info: (file) => new Promise(resolve => execFile(ffmpegPath, ['-hide_banner', '-i', file], { windowsHide: true }, (_error, _out, stderr) => {
      const text = String(stderr);
      const duration = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
      resolve({ seconds: duration ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) : 0, audio: /Stream #.*Audio:/.test(text) });
    })),
    ffmpeg: (args) => new Promise((resolve, reject) => execFile(ffmpegPath, args, { windowsHide: true, maxBuffer: 1 << 26, signal }, (error, _out, stderr) => {
      if (!error) resolve();
      else if (signal?.aborted) reject(new Error('Sound review cancelled.'));
      else reject(new Error('Could not render the film mix. Check its picture and audio files. ' + String(stderr).trim().split('\n').pop().slice(0, 180)));
    })),
  };
}
fn.filmExportTools = filmExportTools;
ipcMain.handle('film-export', async (_event, options = {}) => {
  const root = filmSelection.root;
  if (!root) throw new Error('Open a film folder first.');
  const { exportFilm } = await import('../film-export.mjs');
  return exportFilm(root, { music: String(options.music || ''), subtitles: options.subtitles !== false, vertical: !!options.vertical }, await filmExportTools());
});
ipcMain.handle('film-audit', async (_event, options = {}) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { auditFilmBoard } = await import('../agent-film.mjs');
  const { fontFinder } = await import('../cut-render.mjs');
  return auditFilmBoard(filmSelection.root, options && typeof options === 'object' ? options : {}, {
    ffmpeg: await filmFfmpeg(),
    fontFile: await fontFinder(),
    includeInlineImages: false,
  });
});
ipcMain.handle('film-timeline-export', async () => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { exportTimeline } = await import('../film-export.mjs');
  const { execFile } = require('node:child_process');
  const ffmpegPath = await filmFfmpeg();
  return exportTimeline(filmSelection.root, { info: (file) => new Promise((resolve) => execFile(ffmpegPath, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, stderr) => { const text = String(stderr); const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(text); resolve({ seconds: m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0, audio: /Stream #.*Audio:/.test(text) }); })) });
});
// The run log of a film run, kept in the film's run-logs folder as .json and .md: the honest numbers for posts.
ipcMain.handle('film-run-log-save', async (_event, report, { kind = 'overnight' } = {}) => {
  if (!filmSelection.root || !report?.startedAt) return null;
  const { readGenerations } = await import('../generation-log.mjs');
  const { buildRunLog, runLogMarkdown, honestNumbers } = await import('../../src/run-log.mjs');
  const { rows } = await readGenerations(filmSelection.root);
  const log = buildRunLog(report, rows, { film: path.basename(filmSelection.root), kind: String(kind) });
  const folder = path.join(filmSelection.root, 'run-logs');
  await fs.promises.mkdir(folder, { recursive: true });
  const stamp = String(report.startedAt).replace(/[:.]/g, '-');
  const file = path.join(folder, `${stamp}-${String(kind).replace(/[^a-z0-9-]+/gi, '-')}`);
  await fs.promises.writeFile(`${file}.json`, JSON.stringify(log, null, 2));
  await fs.promises.writeFile(`${file}.md`, runLogMarkdown(log));
  return { file: `${file}.md`, honest: honestNumbers(log), counts: log.counts, cost: log.cost };
});
ipcMain.handle('film-generations', async () => { if (!filmSelection.root) return { rows: [], totals: [] }; return (await import('../generation-log.mjs')).readGenerations(filmSelection.root); });
const filmJobsCheck = async () => {
  const { checkFilmJobs } = await import('../film-jobs.mjs');
  const { videoTemplate } = await loadModule('./film-scene.mjs');
  const voxModel = fn.findTool('voxcpm-model').path;
  const indexDir = fn.findTool('indextts').path;
  const [gpu] = await Promise.all([
    fn.readGpu(),
    fn.ollamaService().then((svc) => svc.ensureRunning({ timeoutMs: 6000 })).catch(() => null),
  ]); // #50, #211
  return checkFilmJobs({ gpu, template: await videoTemplate(), writer: localWriter(), exists: async (file) => fs.existsSync(file), voxPython: fn.findTool('voxcpm-python').path, voxModel, indexDir: indexDir ? path.join(indexDir, 'checkpoints_2') : '', ffmpeg: await filmFfmpeg().catch(() => '') });
};
ipcMain.handle('film-jobs-check', filmJobsCheck);
// The local writing model picked in Studio (Films > New film > Written by). Without a choice, or when Ollama no longer has
// it, the largest text model is used. Kept in a small file so the main process (chat, model check) uses the same one.
const localWriterFile = () => studioPaths().in('localWriter');
function localWriter() { try { return String(JSON.parse(fs.readFileSync(localWriterFile(), 'utf8')).model || ''); } catch { return ''; } }
fn.localWriter = localWriter;
ipcMain.handle('local-writer-get', () => localWriter());
ipcMain.handle('local-writer-set', async (_event, model) => {
  const value = typeof model === 'string' ? model.replace(/^ollama:/, '').trim().slice(0, 200) : '';
  const { atomicWrite } = await safeFs();
  await atomicWrite(localWriterFile(), JSON.stringify({ model: value }));
  state.ollamaChatPick = null;
  return value;
});
ipcMain.handle('film-pictures-run', async (event, only) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const asked = state.sceneStops;
  const root = filmSelection.root;
  const lane = await filmLane(root, 'pictures').catch(() => 'local');
  return inFilmLine(lane, asked, async (controller) => {
    const { makeFilmPictures } = await loadModule('./film-scene.mjs');
    const { mkdir } = require('node:fs/promises');
    const { makers = {} } = await (await loadModule('./film-board.mjs')).readFilmBoard(root);
    const online = await falOnline(makers, controller.signal);
    if (online?.save) { const { addGeneration, generationRecord } = await import('../generation-log.mjs'); const saveOnline = online.save; online.save = async (url, file) => { const saved = await saveOnline(url, file); await addGeneration(root, generationRecord({ file, phase: 'pictures', online, at: new Date().toISOString() })); return saved; }; }
    if (!online) comfyGpu.markUsed();
    return makeFilmPictures(root, { only: only ? String(only) : '', signal: controller.signal, commercial: !makers.image || makers.image === 'local-qwen-2512' || makers.image === 'auto', watch: fn.comfyProgress(), online,
      upload: (file) => fn.pictureEdit().uploadPicture(file, 'http://127.0.0.1:8188'), // the film's style picture goes with each picture (#104)
      save: async (url, file) => { await mkdir(path.dirname(file), { recursive: true }); return fn.pictureEdit().saveCopy(url, file); },
      emit: (update) => { if (!event.sender.isDestroyed()) event.sender.send('film-scene-event', update); } });
  });
});
// The contact sheet and motion check for a clip. ffmpeg only, so it never touches the graphics card.
// Make it overnight: what it is doing is saved beside the film, so it can carry on after a shutdown.
state.overnightBlock = null;
const overnightFile = (root) => path.join(root, 'flows-overnight.json');
fn.overnightFile = overnightFile;
const overnightIndex = () => studioPaths().in('overnightFilm');
fn.overnightIndex = overnightIndex;
ipcMain.handle('film-overnight-get', async (_event, root) => { try { return JSON.parse(await fs.promises.readFile(overnightFile(String(root || filmSelection.root)), 'utf8')); } catch { return null; } });
// Studio opened by Windows after a restart during a night (the login item passes --carry-on-night) goes to the film and
// carries on by itself. Opened by a person, it starts on the first page and only says that a night stopped early.
const NIGHT_ARG = '--carry-on-night';
const startedForNight = process.argv.includes(NIGHT_ARG);
ipcMain.handle('film-overnight-pending', async () => {
  try {
    const { root } = JSON.parse(await fs.promises.readFile(overnightIndex(), 'utf8'));
    const state = JSON.parse(await fs.promises.readFile(overnightFile(root), 'utf8'));
    if (!state.active) return null;
    // A night that stopped more than a day ago is over: it is marked stopped (its report kept), so it never asks again.
    const began = Date.parse(state.report?.startedAt || '');
    if (!startedForNight && Number.isFinite(began) && Date.now() - began > 24 * 3600 * 1000) {
      const { atomicWrite } = await safeFs();
      await atomicWrite(overnightFile(root), JSON.stringify({ ...state, active: false, report: { ...(state.report || {}), stopped: true } }, null, 2), { backup: true });
      nightLogin(false);
      return null;
    }
    return { root, film: path.basename(root), auto: startedForNight };
  } catch { return null; }
});
ipcMain.handle('film-overnight-auto', () => startedForNight);
const nightLogin = (on) => { if (!app.isPackaged) return; app.setLoginItemSettings({ openAtLogin: on, args: [NIGHT_ARG] }); if (!on) app.setLoginItemSettings({ openAtLogin: false }); };
// the second clears an item from before 0.6.74
ipcMain.handle('film-overnight-set', async (_event, state, { reopen } = {}) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { atomicWrite } = await safeFs();
  await atomicWrite(overnightFile(filmSelection.root), JSON.stringify(state, null, 2), { backup: true });
  const { powerSaveBlocker } = require('electron');
  if (state.active) {
    await atomicWrite(overnightIndex(), JSON.stringify({ root: filmSelection.root }), { backup: true });
    if (state.overnightBlock === null) state.overnightBlock = powerSaveBlocker.start('prevent-app-suspension'); // the PC must not sleep during the run
    if (reopen) nightLogin(true);
  } else {
    if (state.overnightBlock !== null) { powerSaveBlocker.stop(state.overnightBlock); state.overnightBlock = null; }
    nightLogin(false); // only ever on during a run
  }
  return true;
});
ipcMain.handle('film-clip-review', async (_event, clip) => (await import('../contact-sheet.mjs')).makeContactSheet(await filmFfmpeg(), String(clip)));
ipcMain.handle('film-scene-stop', () => { state.sceneStops += 1; state.sceneRun?.abort(); for (const run of onlineRuns) run.abort(); return true; });
ipcMain.handle('film-scene-flow', async (_event, scene) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { writeSceneFlows } = await loadModule('./film-scene.mjs');
  const [file] = await writeSceneFlows(filmSelection.root, String(scene));
  if (!file) throw new Error('Scene not found.');
  return file;
});
ipcMain.handle('film-scene-combine', async (_event, scene) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { combineScene } = await loadModule('./film-scene.mjs');
  return combineScene(filmSelection.root, String(scene), await filmFfmpeg());
});
ipcMain.handle('film-board-pick-media', async (event, kind) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  if (!['image', 'audio', 'video', 'layout', 'model'].includes(kind)) throw new Error('Choose a picture, video, audio or 3D model file.');
  const owner = BrowserWindow.fromWebContents(event.sender);
  if (kind === 'layout') { // a shot's 3D layout pictures, for Exact motion: start, middle, end
    const chosen = await dialog.showOpenDialog(owner, { title: 'Choose 2 or 3 layout pictures: start, middle and end', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
    fn.refocus(owner); return chosen.canceled ? [] : chosen.filePaths.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).slice(0, 3);
  }
  const pickSpecs = {
    image: { title: 'Choose a picture', filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] },
    video: { title: 'Choose a video', filters: [{ name: 'Videos', extensions: ['mp4', 'mov', 'webm', 'mkv'] }] },
    audio: { title: 'Choose a voice recording', filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'm4a', 'ogg', 'flac'] }] },
    model: { title: 'Choose a 3D model (GLB)', filters: [{ name: '3D Models (GLB)', extensions: ['glb'] }] },
  };
  const result = await dialog.showOpenDialog(owner, { ...pickSpecs[kind], properties: ['openFile'] });
  fn.refocus(owner); return result.canceled ? null : result.filePaths[0];
});
ipcMain.handle('film-board-open', async (_event, file) => {
  if (!filmSelection.root) throw new Error('Open a film first.');
  const raw = String(file || '');
  if (!raw || isUnc(raw)) throw new Error('Network paths cannot be opened here.');
  const full = path.resolve(raw);
  const { isInsideReal, resolveReal } = await safeFs();
  const insideFilm = await isInsideReal(filmSelection.root, full, { allowEqual: true });
  if (!insideFilm) {
    const { readFilmBoard } = await loadModule('./film-board.mjs');
    const board = await readFilmBoard(filmSelection.root);
    const linked = [...board.shots.flatMap(s => [s.card, s.start, s.end, s.picked, ...s.otherStills, ...s.audio, ...s.takes.map(t => t.file)]), ...board.cast.flatMap(c => [c.image, c.voice?.reference]), ...board.sets.flatMap(s => [s.image, s.model, ...(Array.isArray(s.angles) ? s.angles.map(a => a?.image) : [])])].filter(Boolean);
    const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    const realTarget = fold(await resolveReal(full));
    const linkedReal = await Promise.all(linked.filter((p) => !isUnc(p)).map((p) => resolveReal(p).then(fold).catch(() => fold(path.resolve(p)))));
    if (!linkedReal.includes(realTarget)) throw new Error('This file is not linked to the open film.');
  }
  return safeShellOpen(full);
});
ipcMain.handle('film-board-look-save', async (_event, look) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { readFilmBoard, saveLook } = await loadModule('./film-board.mjs');
  const board = await readFilmBoard(filmSelection.root);
  const { file } = board.look; // The bible named by the film's own project.json, never a path from the page.
  const saved = await saveLook(file, look, { shape: board.shape });
  return { ...saved, style: (await readFilmBoard(filmSelection.root)).look.style };
});
ipcMain.handle('film-board-save-script', async (_event, text) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const result = await dialog.showSaveDialog({ title: 'Save your script', defaultPath: path.join(filmSelection.root, 'script-draft.md'), filters: [{ name: 'Markdown', extensions: ['md'] }] });
  if (result.canceled) return null;
  const { atomicWrite } = await safeFs();
  await atomicWrite(result.filePath, String(text).slice(0, 1000000));
  return result.filePath;
});
ipcMain.handle('film-board-pick-script', async () => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const result = await dialog.showOpenDialog({ title: 'Choose your script', defaultPath: filmSelection.root, properties: ['openFile'],
    filters: [{ name: 'Script', extensions: ['md', 'txt', 'fountain'] }] });
  if (result.canceled) return null;
  const file = result.filePaths[0];
  const { size } = await fs.promises.stat(file);
  if (size > 4 * 1024 * 1024) throw new Error('That script is over 4 MB. Choose a text or Markdown script.');
  return { file, text: await fs.promises.readFile(file, 'utf8') };
});
ipcMain.handle('film-board-save-cards', async (_event, scene, cards, options) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { saveShotCards } = await loadModule('./film-board.mjs');
  return saveShotCards(filmSelection.root, String(scene), Array.isArray(cards) ? cards.slice(0, 200) : [], { draft: !!options?.draft });
});
ipcMain.handle('film-runtime', () => app.isPackaged ? path.join(process.resourcesPath, 'film-pipeline') : path.join(__dirname, '..'));
// #281: Image & Video's "Start exactly on my picture, online": one 5-second clip on Wan 3.0 at fal from the picture shown
// (read back from ComfyUI's output), with the person's own key and the Plugins spending limit. Saved in Videos.
const pageVideoRuns = new Set();
fn.pageVideoRuns = pageVideoRuns;
ipcMain.handle('page-video-online', async (event, job) => {
  const controller = new AbortController();
  pageVideoRuns.add(controller);
  try {
    const { makePageVideo } = await import('../page-video.mjs');
    const store = await onlineJobStore();
    const folder = projectPlace('outputs/videos') || studioPaths().videos('videos');
    const { file } = await makePageVideo({ picture: job?.picture, prompt: job?.prompt }, { signal: controller.signal, folder, pictures: fn.onlinePictureRoots(), store,
      headers: falHeaders,
      onState: (words) => { if (!event.sender.isDestroyed()) event.sender.send('page-video-event', { words }); } });
    return { file, url: require('node:url').pathToFileURL(file).href };
  } finally { pageVideoRuns.delete(controller); }
});
ipcMain.handle('page-video-stop', async (_event, options = {}) => {
  for (const run of pageVideoRuns) run.abort();
  const promptId = typeof options?.promptId === 'string' && /^[a-zA-Z0-9-]{1,128}$/.test(options.promptId) ? options.promptId : '';
  if (promptId || options?.local) {
    const post = (endpoint, body) => fetch(`http://127.0.0.1:8188${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    }).catch(() => {});
    if (promptId) await post('/queue', { delete: [promptId] });
    await post('/interrupt', promptId ? { prompt_id: promptId } : {});
  }
  return true;
});
// #281 part 2: Image & Video's "Pictures by", online: one picture on Nano Banana at fal, from words or from the picture
// shown, with the person's own key and the Plugins spending limit. Saved in <project>/outputs/pictures or Pictures/AnythingO Studio/online.
ipcMain.handle('page-picture-online', async (event, job) => {
  const controller = new AbortController();
  const gone = () => controller.abort(); // the window closed: stop waiting on fal
  event.sender.once('destroyed', gone);
  try {
    const { makePagePicture } = await import('../page-picture.mjs');
    const store = await onlineJobStore();
    const { file } = await makePagePicture({ model: job?.model, prompt: job?.prompt, picture: job?.picture || null }, { signal: controller.signal, folder: fn.onlinePictures(), allowedFolders: fn.onlinePictureRoots(), store,
      headers: falHeaders,
      onState: (words) => { if (!event.sender.isDestroyed()) event.sender.send('page-picture-event', { words }); } });
    return { file, url: require('node:url').pathToFileURL(file).href };
  } finally { if (!event.sender.isDestroyed()) event.sender.removeListener('destroyed', gone); }
});
ipcMain.handle('page-picture-import', async (_event, source) => {
  const { importPicture } = await import('../page-picture.mjs');
  const { file } = await importPicture(String(source || ''), { folder: fn.onlinePictures() });
  return { file, url: require('node:url').pathToFileURL(file).href };
});
ipcMain.handle('online-jobs-pending', async () => (await onlineJobStore()).listRecoverable());
ipcMain.handle('online-jobs-recover', async (_event, id) => {
  const store = await onlineJobStore();
  const key = String(id || '');
  const rec = await store.get(key);
  const { recoverFalJob } = await import('../fal-jobs.mjs');
  const fallbackFolder = rec?.kind === 'picture' ? fn.onlinePictures() : (projectPlace('outputs/videos') || studioPaths().videos('videos'));
  const res = await recoverFalJob(key, {
    store,
    headers: falHeaders,
    saveFolder: rec?.saveFolder || fallbackFolder,
  });
  return res.file ? { ...res, url: require('node:url').pathToFileURL(res.file).href } : res;
});
ipcMain.handle('online-jobs-dismiss', async (_event, id) => {
  await (await onlineJobStore()).dismiss(String(id || ''));
  return true;
});
ipcMain.handle('video-breakdown-pick', async (event) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(owner, {
    title: 'Choose a reference video',
    properties: ['openFile'],
    filters: [{ name: 'Video files', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'] }],
  });
  fn.refocus(owner);
  return result.canceled ? '' : result.filePaths?.[0] || '';
});
ipcMain.handle('video-breakdown-run', async (_event, opts = {}) => {
  const file = typeof opts?.file === 'string' ? opts.file.trim() : '';
  if (!file) throw new Error('Choose a reference video file first.');
  const { ffmpeg: rtFfmpeg, ffprobe: rtFfprobe } = requireElectron('./movie-editor.cjs').runtimePaths();
  let ffmpeg = await filmFfmpeg().catch(() => '');
  if (!ffmpeg) {
    if (fs.existsSync(rtFfmpeg)) ffmpeg = rtFfmpeg;
    else { try { ffmpeg = require('ffmpeg-static') || ''; } catch { ffmpeg = ''; } }
  }
  let ffprobe = fs.existsSync(rtFfprobe) ? rtFfprobe : '';
  if (!ffprobe) {
    try { ffprobe = require('ffprobe-static')?.path || ''; } catch { ffprobe = ''; }
  }
  const { analyzeReferenceVideo } = await import('../video-breakdown.mjs');
  const res = await analyzeReferenceVideo(file, {
    ...(ffmpeg ? { ffmpeg } : {}),
    ...(ffprobe && fs.existsSync(ffprobe) ? { ffprobe } : {}),
    outDir: studioPaths().in('filmTools', 'breakdown'),
    threshold: opts?.threshold,
  });
  return {
    ...res,
    contactSheetUrl: res.contactSheet ? require('node:url').pathToFileURL(res.contactSheet).href : '',
  };
});
async function filmEstimates(sceneNumber) {
  if (!filmSelection.root) throw new Error('Open a film in Studio first.');
  const board = await (await loadModule('./film-board.mjs')).readFilmBoard(filmSelection.root);
  const { autoPlan, costSentence, estimateCost, jobStates } = await import('../../src/model-profiles.mjs');
  const makers = board.makers || {};
  let picks;
  if (makers.image === 'auto' || makers.video === 'auto') {
    const account = fn.flowsAccount();
    const plan = autoPlan({ jobs: jobStates(await filmJobsCheck().catch(() => null)), account: account.configured() && !!(await account.session().catch(() => null)), allowPaid: makers.autoPaid === 'yes' }).byStep;
    picks = Object.fromEntries([makers.image === 'auto' && ['picture', plan.picture], makers.video === 'auto' && ['video', plan.video]].filter((pair) => pair && pair[1].id));
  }
  const one = (scene) => { const cost = estimateCost(board, makers, { scene, picks }); return { scene, shots_left: cost.work.shots, summary: costSentence(cost), usd_if_every_try_works: cost.usd, usd_likely: cost.likely, tries_per_kept_shot: cost.tries, price_not_confirmed: cost.unknown, paid: cost.paid, pc_minutes: cost.minutes, prices_checked: cost.checked, details: cost.lines }; };
  if (sceneNumber === undefined) return { film: board.root, scenes: board.scenes.map((item) => one(item.scene)) };
  const scene = String(sceneNumber);
  if (!board.scenes.some((item) => String(item.scene) === scene)) throw new Error(`This film has no scene ${scene}.`);
  return one(scene);
}
fn.filmEstimates = filmEstimates;
// Wave 4 (0.6.255): Flagship tools (4A Animatic & Client Review Reel, 4B Brand Kits / Motion Presets / Post Pack, 4C Continuity Matrix).
const WAVE4_TOOL_SET = new Set([
  'export_animatic', 'import_review',
  'list_brand_kits', 'save_brand_kit', 'delete_brand_kit', 'set_active_brand_kit',
  'add_motion_preset', 'export_post_pack',
  'continuity_check', 'send_to_remake',
]);
fn.WAVE4_TOOL_SET = WAVE4_TOOL_SET;
let wave4ToolsOne = null;
const wave4Tools = async () => {
  if (wave4ToolsOne) return wave4ToolsOne;
  const [
    { createWave4Tools, WAVE4_TOOL_NAMES },
    { buildAnimaticTimeline },
    { buildMotionPresetHtml, presetCanvasSize },
    { pageProblems },
    { buildContinuityMatrix, analyzeContinuityIssues, resolveVariantSheetPath },
  ] = await Promise.all([
    import('../wave4-tools.mjs'),
    import('../../src/animatic.mjs'),
    import('../../src/motion-presets.mjs'),
    import('../../src/motion-short.mjs'),
    import('../../src/continuity-matrix.mjs'),
  ]);
  for (const n of WAVE4_TOOL_NAMES) WAVE4_TOOL_SET.add(n);
  wave4ToolsOne = createWave4Tools({
    brandDir: studioPaths().in('brands'),
    engines: {
      buildAnimaticTimeline,
      buildMotionPresetHtml,
      presetCanvasSize,
      pageProblems,
      buildContinuityMatrix,
      analyzeContinuityIssues,
      resolveVariantSheetPath,
    },
  });
  return wave4ToolsOne;
};
const wave4AllowedRoots = async () => {
  const ctx = fn.workspaceSafetyCtx();
  const list = [ctx.projectRoot, ctx.filmRoot, ctx.cutsDir, studioPaths().documents('cuts')];
  try { const sf = await fn.soundFolder(); if (sf) list.push(sf); } catch { /* optional */ }
  return [...new Set(list.filter((r) => typeof r === 'string' && r.trim()).map((r) => path.resolve(r)))];
};
const assertWave4LocalDialogPath = async (rawPath, label = 'Path') => {
  const { assertLocalDialogPath } = await import('../wave4-tools.mjs');
  return assertLocalDialogPath(rawPath, label);
};
const assertWave4InsideWorkspace = async (rawPath, label = 'File') => {
  const value = String(rawPath || '').trim();
  if (!value) return '';
  const { assertPathInWorkspaceRoots } = await import('../wave4-tools.mjs');
  return assertPathInWorkspaceRoots(value, await wave4AllowedRoots(), label);
};
const runWave4AgentTool = async (name, args = {}) => {
  const tools = await wave4Tools();
  const { readFilmBoard } = await loadModule('./film-board.mjs');
  if (name === 'export_animatic') {
    const root = needFilm();
    const film = await readFilmBoard(root);
    const outPath = args.outputPath ? await assertWave4InsideWorkspace(args.outputPath, 'Output file') : '';
    const outDir = !outPath && args.outputDir ? await assertWave4InsideWorkspace(args.outputDir, 'Output folder') : '';
    return tools.export_animatic({ film, filmRoot: root, scene: args.scene, kenBurns: args.kenBurns, embedFrames: args.embedFrames, title: args.title, ...(outPath ? { outputPath: outPath } : {}), ...(outDir ? { outputDir: outDir } : {}) });
  }
  if (name === 'import_review') {
    const root = needFilm();
    const film = await readFilmBoard(root);
    const reviewPath = args.reviewPath ? await assertWave4InsideWorkspace(args.reviewPath, 'Review file') : '';
    const res = await tools.import_review({ film, filmRoot: root, ...(reviewPath ? { reviewPath } : {}), ...(args.reviewJson !== undefined ? { reviewJson: args.reviewJson } : {}), appendNotes: args.appendNotes, onlySelectedIds: args.onlySelectedIds, apply: args.apply });
    if (res?.persisted) { const win = BrowserWindow.getAllWindows()[0]; if (win && !win.webContents.isDestroyed()) win.webContents.send('film-scene-event', { refresh: true }); }
    return res;
  }
  if (['list_brand_kits', 'save_brand_kit', 'delete_brand_kit', 'set_active_brand_kit'].includes(name)) {
    return tools.dispatch(name, args);
  }
  if (name === 'add_motion_preset') {
    const ctx = fn.workspaceSafetyCtx();
    const cutFile = args.cutFile ? await assertWave4InsideWorkspace(args.cutFile, 'Cut file') : '';
    const outputDir = cutFile ? path.join(path.dirname(cutFile), 'motion') : path.join(ctx.cutsDir || studioPaths().documents('cuts'), 'motion');
    return tools.add_motion_preset({ ...args, outputDir });
  }
  if (name === 'export_post_pack') {
    const ctx = fn.workspaceSafetyCtx();
    const outputDir = args.outputDir ? await assertWave4InsideWorkspace(args.outputDir, 'Export folder') : path.join(ctx.projectRoot || ctx.filmRoot || ctx.cutsDir || studioPaths().documents('cuts'), 'exports');
    const videoPath = args.videoPath ? await assertWave4InsideWorkspace(args.videoPath, 'Video file') : '';
    const thumbnailPath = args.thumbnailPath ? await assertWave4InsideWorkspace(args.thumbnailPath, 'Thumbnail file') : '';
    const captionsSrtPath = args.captionsSrtPath ? await assertWave4InsideWorkspace(args.captionsSrtPath, 'Captions file') : '';
    return tools.export_post_pack({ ...args, outputDir, videoPath, thumbnailPath, captionsSrtPath });
  }
  if (name === 'continuity_check') {
    const root = needFilm();
    const film = await readFilmBoard(root);
    return tools.continuity_check({ film, filmRoot: root, ssimByShot: args.ssimByShot, toneShiftsByShot: args.toneShiftsByShot });
  }
  if (name === 'send_to_remake') {
    const root = needFilm();
    const film = await readFilmBoard(root);
    const res = await tools.send_to_remake({ film, filmRoot: root, actions: args.actions, appendNotes: args.appendNotes });
    if (res?.persisted) { const win = BrowserWindow.getAllWindows()[0]; if (win && !win.webContents.isDestroyed()) win.webContents.send('film-scene-event', { refresh: true }); }
    return res;
  }
  throw new Error(`Unknown Wave 4 tool ${name}.`);
};
fn.runWave4AgentTool = runWave4AgentTool;
ipcMain.handle('wave4-export-animatic', async (event, req = {}) => {
  const root = filmSelection.root;
  if (!root) throw new Error('Open a film folder first.');
  const { readFilmBoard } = await loadModule('./film-board.mjs');
  const film = await readFilmBoard(root);
  const owner = BrowserWindow.fromWebContents(event.sender);
  const stem = String(req?.title || film.name || 'film').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'film';
  const defaultDir = path.join(root, '07-export');
  const defaultFile = path.join(defaultDir, `${stem}-review-reel.html`);
  let outputPath = '';
  if (req?.useDefault === true) {
    const { isInsideReal } = await safeFs();
    if (!await isInsideReal(root, defaultFile)) throw new Error('Export destination must stay inside the film folder.');
    outputPath = defaultFile;
  } else {
    const picked = await dialog.showSaveDialog(owner, {
      title: 'Export offline client review reel',
      defaultPath: defaultFile,
      filters: [{ name: 'HTML Review Reel', extensions: ['html'] }],
    });
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
    outputPath = await assertWave4LocalDialogPath(picked.filePath, 'Export destination');
  }
  return (await wave4Tools()).export_animatic({
    film,
    filmRoot: root,
    scene: req?.scene,
    kenBurns: req?.kenBurns !== false,
    embedFrames: req?.embedFrames !== false,
    title: req?.title || film.name,
    outputPath,
  });
});
ipcMain.handle('wave4-import-review', async (event, req = {}) => {
  const root = filmSelection.root;
  if (!root) throw new Error('Open a film folder first.');
  const { readFilmBoard } = await loadModule('./film-board.mjs');
  const film = await readFilmBoard(root);
  let reviewPath = '';
  if (req?.reviewJson === undefined || req?.reviewJson === null) {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const picked = await dialog.showOpenDialog(owner, {
      title: 'Import client review (.review.json)',
      defaultPath: path.join(root, '07-export'),
      properties: ['openFile'],
      filters: [{ name: 'Client Review JSON', extensions: ['json'] }],
    });
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true };
    reviewPath = await assertWave4LocalDialogPath(picked.filePaths[0], 'Review file');
  }
  const res = await (await wave4Tools()).import_review({
    film,
    filmRoot: root,
    ...(reviewPath ? { reviewPath } : { reviewJson: req.reviewJson }),
    appendNotes: req?.appendNotes !== false,
    onlySelectedIds: Array.isArray(req?.onlySelectedIds) ? req.onlySelectedIds : null,
    apply: req?.apply !== false,
  });
  if (res?.persisted && event?.sender && !event.sender.isDestroyed()) {
    event.sender.send('film-scene-event', { refresh: true });
  }
  return { ...res, board: res?.persisted ? await readFilmBoard(root) : null };
});
ipcMain.handle('brand-list', async () => (await wave4Tools()).list_brand_kits());
ipcMain.handle('brand-save', async (_event, payload = {}) => (await wave4Tools()).save_brand_kit(payload));
ipcMain.handle('brand-delete', async (_event, id) => (await wave4Tools()).delete_brand_kit({ id }));
ipcMain.handle('brand-set-active', async (_event, id) => (await wave4Tools()).set_active_brand_kit({ id }));
ipcMain.handle('brand-pick-logo', async (event) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const picked = await dialog.showOpenDialog(owner, {
    title: 'Choose brand logo image',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg'] }],
  });
  return picked.canceled || !picked.filePaths[0] ? '' : assertWave4LocalDialogPath(picked.filePaths[0], 'Logo picture');
});
ipcMain.handle('wave4-add-motion-preset', async (_event, req = {}) => {
  const ctx = fn.workspaceSafetyCtx();
  let outputDir = path.join(ctx.cutsDir || studioPaths().documents('cuts'), 'motion');
  if (req?.cutFile) {
    const safeCut = await assertWave4InsideWorkspace(req.cutFile, 'Cut file');
    if (safeCut) outputDir = path.join(path.dirname(safeCut), 'motion');
  }
  return (await wave4Tools()).add_motion_preset({
    presetId: req?.presetId,
    format: req?.format,
    duration: req?.duration,
    title: req?.title,
    subtitle: req?.subtitle,
    label: req?.label,
    handle: req?.handle,
    cta: req?.cta,
    countFrom: req?.countFrom,
    countTo: req?.countTo,
    brandId: req?.brandId,
    brand: req?.brand,
    html: req?.html,
    fileName: req?.fileName,
    outputDir,
  });
});
ipcMain.handle('wave4-export-post-pack', async (event, req = {}) => {
  const ctx = fn.workspaceSafetyCtx();
  const defaultRoot = ctx.projectRoot ? path.join(ctx.projectRoot, 'exports') : (ctx.filmRoot ? path.join(ctx.filmRoot, '07-export') : (ctx.cutsDir || studioPaths().documents('cuts')));
  let outputDir = '';
  if (req?.useDefault === true) {
    outputDir = defaultRoot;
  } else {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const picked = await dialog.showOpenDialog(owner, {
      title: 'Choose folder for Post Pack export',
      defaultPath: defaultRoot,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true };
    outputDir = await assertWave4LocalDialogPath(picked.filePaths[0], 'Export folder');
  }
  const videoPath = req?.videoPath ? await assertWave4InsideWorkspace(req.videoPath, 'Video file') : '';
  const thumbnailPath = req?.thumbnailPath ? await assertWave4InsideWorkspace(req.thumbnailPath, 'Thumbnail file') : '';
  const captionsSrtPath = req?.captionsSrtPath ? await assertWave4InsideWorkspace(req.captionsSrtPath, 'Captions file') : '';
  return (await wave4Tools()).export_post_pack({
    outputDir,
    packName: req?.packName || req?.name || req?.title || 'post-pack',
    videoPath,
    thumbnailPath,
    captionsSrtPath,
    captionText: req?.captionText ?? req?.captionsText ?? '',
    title: req?.title || req?.name || req?.packName || '',
    description: req?.description || '',
    hashtags: Array.isArray(req?.hashtags) ? req.hashtags : [],
    brandId: req?.brandId || '',
    brand: req?.brand || null,
  });
});
ipcMain.handle('wave4-continuity-check', async (_event, req = {}) => {
  const root = filmSelection.root;
  if (!root) throw new Error('Open a film folder first.');
  const { readFilmBoard } = await loadModule('./film-board.mjs');
  const film = await readFilmBoard(root);
  return (await wave4Tools()).continuity_check({
    film,
    filmRoot: root,
    ssimByShot: req?.ssimByShot || {},
    toneShiftsByShot: req?.toneShiftsByShot || {},
  });
});
ipcMain.handle('wave4-send-to-remake', async (event, req = {}) => {
  const root = filmSelection.root;
  if (!root) throw new Error('Open a film folder first.');
  const { readFilmBoard } = await loadModule('./film-board.mjs');
  const film = await readFilmBoard(root);
  const res = await (await wave4Tools()).send_to_remake({
    film,
    filmRoot: root,
    actions: Array.isArray(req?.actions) ? req.actions : [],
    appendNotes: req?.appendNotes !== false,
  });
  if (res?.persisted && event?.sender && !event.sender.isDestroyed()) {
    event.sender.send('film-scene-event', { refresh: true });
  }
  return { ...res, board: res?.persisted ? await readFilmBoard(root) : null };
});
}
