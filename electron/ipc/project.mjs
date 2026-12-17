// AnythingO Studio Main-Process IPC Domain: project
export function registerProjectIpc(ctx) {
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

ipcMain.on('refocus', (event) => fn.refocus(BrowserWindow.fromWebContents(event.sender)));
ipcMain.handle('pick-files', async (event, kind) => {
  const pictures = kind === 'picture';
  const models = kind === 'glb';
  const sounds = kind === 'sound'; // #275: the 3D Studio scene's music
  const owner = BrowserWindow.fromWebContents(event.sender);
  const res = await dialog.showOpenDialog(owner, { title: pictures ? 'Choose a picture' : sounds ? 'Choose the scene\'s music' : undefined,
    properties: pictures || sounds ? ['openFile'] : ['openFile', 'multiSelections'],
    filters: pictures ? [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }, { name: 'All files', extensions: ['*'] }] : models ? [{ name: '3D models', extensions: ['glb'] }] : sounds ? [{ name: 'Music and sound', extensions: ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus'] }] : undefined });
  fn.refocus(owner);
  if (res.canceled) return [];
  return res.filePaths.map((p) => ({ name: path.basename(p), path: p, size: fs.statSync(p).size }));
});
// Workflows are saved as .flow files (JSON inside). Older .flow.json and .json files still open.
// With a known file (opened from or saved to before), Save writes straight to it; otherwise it asks where,
// starting in the folder picked in the new workflow's details.
ipcMain.handle('save-workflow', async (_e, json, name, options = {}) => {
  const { atomicWrite, safeFilename } = await safeFs();
  const base = safeFilename(name || 'workflow', 'workflow', 80);
  const known = typeof options?.path === 'string' && path.isAbsolute(options.path) && /\.flow$/i.test(options.path) ? options.path : '';
  if (known && fs.existsSync(path.dirname(known))) {
    await atomicWrite(known, json);
    rememberFlow(known);
    return known;
  }
  const folder = typeof options?.folder === 'string' && path.isAbsolute(options.folder) && fs.existsSync(options.folder) ? options.folder : '';
  const res = await dialog.showSaveDialog({
    defaultPath: folder ? path.join(folder, `${base}.flow`) : `${base}.flow`,
    filters: [{ name: 'AnythingO Studio workflow', extensions: ['flow'] }],
  });
  if (res.canceled) return null;
  await atomicWrite(res.filePath, json);
  rememberFlow(res.filePath);
  return res.filePath;
});
// Projects: one <name>.anythingo file per project folder, holding its workflows and a link to its film (.films).
const isProjectFile = (file) => typeof file === 'string' && path.isAbsolute(file) && /\.anythingo$/i.test(file);
ipcMain.handle('default-project-folder', () => {
    return studioPaths().documents('projects');
});
// Makes <parent>\<name> (or <name> 2, 3… if it exists) with <name>.anythingo in it. Never writes into an existing folder.
// With `inside`, the file goes straight into `parent` (an existing film folder getting its project file).
ipcMain.handle('project-create', async (_e, parent, name, json, inside = false) => {
  if (typeof parent !== 'string' || !path.isAbsolute(parent)) throw new Error('Pick a full folder path, for example D:\\AnythingO Projects.');
  const { safeFilename } = await safeFs();
  const safe = safeFilename(name, 'My project', 80);
  let root = path.join(parent, safe);
  if (inside === true) root = parent;
  else for (let n = 2; fs.existsSync(root); n += 1) root = path.join(parent, `${safe} ${n}`);
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, `${safe}.anythingo`);
  if (fs.existsSync(file)) throw new Error(`${file} already exists. Open it with Open project, or pick another name.`);
  const { writeProject } = await loadModule('./project-store.mjs');
  // Only the main file here: the window saves the project straight after (project-save), which writes flows\ and the rest.
  await writeProject(file, { ...JSON.parse(String(json)), workflows: [], scenes: [], edits: [], missing: [] });
  state.projectFile = file;
  state.projectRoot = root;
  clearOutOfScopeWorkspaceState(state.projectRoot);
  rememberFlow(file);
  return file;
});
ipcMain.handle('project-root-set', (_e, folder) => {
  state.projectRoot = typeof folder === 'string' && !isUnc(folder) && path.isAbsolute(folder) && fs.existsSync(folder) && fs.statSync(folder).isDirectory() ? folder : '';
  if (!state.projectRoot || (state.projectFile && normalizeLocalPath(path.dirname(state.projectFile)) !== normalizeLocalPath(state.projectRoot))) {
    state.projectFile = '';
  }
  clearOutOfScopeWorkspaceState(state.projectRoot);
  return state.projectRoot;
});
ipcMain.handle('project-keep-outputs', async (_e, workflow, sources, since) => {
  const { keepOutputs } = await import('../project-outputs.mjs');
  return keepOutputs(projectPlace(), String(workflow || ''), Array.isArray(sources) ? sources.filter((s) => typeof s === 'string').slice(0, 200) : [], { since: Number(since) || 0 });
});
// Saves the main .anythingo and each part in its folder (flows, scenes, edits). Returns where each part went.
ipcMain.handle('project-save', async (_e, file, json) => {
  if (!isProjectFile(file)) throw new Error('A project is saved as a .anythingo file.');
  if (!fs.existsSync(path.dirname(file))) throw new Error(`The project folder is gone: ${path.dirname(file)}. Use Save project as.`);
  const { writeProject } = await loadModule('./project-store.mjs');
  const saved = await writeProject(file, JSON.parse(String(json)));
  state.projectFile = file;
  state.projectRoot = path.dirname(file);
  clearOutOfScopeWorkspaceState(state.projectRoot);
  rememberFlow(file);
  return saved;
});
ipcMain.handle('project-open', async (event) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const res = await dialog.showOpenDialog(owner, { title: 'Open a project', filters: [{ name: 'AnythingO Studio project or film', extensions: ['anythingo', 'films', 'json'] }] });
  fn.refocus(owner);
  if (res.canceled) return null;
  return readProjectOrFilm(res.filePaths[0]);
});
ipcMain.handle('project-open-path', (_e, file) => readProjectOrFilm(file));
// A .films file opens the project in the same folder; a film without a project opens as a new, unsaved project.
async function readProjectOrFilm(file) {
  if (typeof file !== 'string' || isUnc(file)) throw new Error('Network folders (\\\\server\\share) are not supported. Choose a file on this computer.');
  if (!path.isAbsolute(file) || !/(\.anythingo|\.films|[\\/]project\.json)$/i.test(file)) throw new Error('Open a .anythingo project, a .films film, or an older film folder\'s project.json.');
  if (!fs.existsSync(file)) throw new Error(`The file is gone: ${file}`);
  if (/\.films$|project\.json$/i.test(file)) { // an older film folder has project.json and no .films yet
    const filmDir = path.dirname(file);
    const project = fs.readdirSync(filmDir).find((entry) => /\.anythingo$/i.test(entry));
    if (!project) {
      state.projectFile = '';
      state.projectRoot = filmDir;
      clearOutOfScopeWorkspaceState(state.projectRoot);
      return { file: '', film: file, root: filmDir };
    }
    file = path.join(filmDir, project);
  }
  const { readProjectFile } = await loadModule('./project-store.mjs');
  const whole = await readProjectFile(file); // the main file with every part from its folder read back in
  state.projectFile = file;
  state.projectRoot = path.dirname(file);
  clearOutOfScopeWorkspaceState(state.projectRoot);
  rememberFlow(file);
  return { file, text: JSON.stringify(whole) };
}
fn.readProjectOrFilm = readProjectOrFilm;
// Phase 3 (0.6.248): Rotating restore points (.history/) and Missing-Media Health / Auto-Sibling Relinker / Collect External Files.
function workspaceSafetyCtx() {
  const activeProjectFile = state.projectFile && state.projectRoot && isWorkspacePathInside(state.projectRoot, state.projectFile, { allowEqual: false })
    ? state.projectFile
    : '';
  const activeFilmRoot = filmSelection.root && (!state.projectRoot || isWorkspacePathInside(state.projectRoot, filmSelection.root, { allowEqual: true }))
    ? filmSelection.root
    : '';
  const activeSceneFile = state.lastSceneFile && (!state.projectRoot || isWorkspacePathInside(state.projectRoot, state.lastSceneFile, { allowEqual: false }))
    ? state.lastSceneFile
    : '';
  let cutsDir = '';
  try { cutsDir = activeFilmRoot ? path.join(activeFilmRoot, '07-export') : (projectPlace('edits') || studioPaths().documents('cuts')); } catch { cutsDir = ''; }
  return {
    projectFile: activeProjectFile,
    projectRoot: state.projectRoot,
    filmRoot: activeFilmRoot,
    cutsDir,
    sceneFile: activeSceneFile,
  };
}
fn.workspaceSafetyCtx = workspaceSafetyCtx;
ipcMain.handle('restore-points-list', async () => {
  const { listWorkspaceRestorePoints } = await loadModule('./workspace-safety.mjs');
  return listWorkspaceRestorePoints(workspaceSafetyCtx());
});
ipcMain.handle('restore-points-apply', async (event, req = {}) => {
  const { applyWorkspaceRestorePoint } = await loadModule('./workspace-safety.mjs');
  const res = await applyWorkspaceRestorePoint(
    { targetFile: String(req?.targetFile || ''), snapshotFile: String(req?.snapshotFile || '') },
    workspaceSafetyCtx(),
  );
  if (res?.kind === 'film' && event?.sender && !event.sender.isDestroyed()) event.sender.send('film-scene-event', { refresh: true });
  return res;
});
ipcMain.handle('restore-points-save-copy', async (event, req = {}) => {
  const { readRestorePointData } = await loadModule('./workspace-safety.mjs');
  const snap = await readRestorePointData(
    { targetFile: String(req?.targetFile || ''), snapshotFile: String(req?.snapshotFile || '') },
    workspaceSafetyCtx(),
  );
  const owner = BrowserWindow.fromWebContents(event.sender);
  const ext = path.extname(snap.originalName) || '.json';
  const stem = snap.originalName.slice(0, snap.originalName.length - ext.length) || 'restored';
  const defaultPath = path.join(path.dirname(snap.targetFile), `${stem}-restored${ext}`);
  const res = await dialog.showSaveDialog(owner, {
    title: 'Save a copy of this earlier version',
    defaultPath,
    filters: [{ name: 'Studio file', extensions: [ext.replace(/^\./, '') || 'json', 'json'] }],
  });
  fn.refocus(owner);
  if (res.canceled || !res.filePath) return { saved: false, canceled: true };
  if (isUnc(res.filePath)) throw new Error('Network folders (\\\\server\\share) are not supported. Choose a folder on this computer.');
  const { atomicWrite } = await safeFs();
  await atomicWrite(res.filePath, JSON.stringify(snap.data, null, 2));
  return { saved: true, file: res.filePath };
});
ipcMain.handle('media-health-scan', async () => {
  const { scanActiveWorkspaceMedia } = await loadModule('./workspace-safety.mjs');
  return scanActiveWorkspaceMedia(workspaceSafetyCtx());
});
ipcMain.handle('media-health-locate', async (event, item = {}) => {
  if (!item || typeof item !== 'object') throw new Error('Choose a missing file to locate.');
  const origPath = String(item.resolvedPath || item.storedPath || '');
  const baseName = origPath ? path.basename(origPath) : 'file';
  const ext = path.extname(baseName).replace(/^\./, '');
  const ctx = workspaceSafetyCtx();
  const startDir = [origPath ? path.dirname(origPath) : '', ctx.filmRoot, ctx.projectRoot]
    .find((d) => d && !isUnc(d) && fs.existsSync(d)) || undefined;
  const owner = BrowserWindow.fromWebContents(event.sender);
  const picked = await dialog.showOpenDialog(owner, {
    title: `Locate ${baseName}`,
    defaultPath: startDir,
    properties: ['openFile'],
    ...(ext ? { filters: [{ name: `${ext.toUpperCase()} files`, extensions: [ext] }, { name: 'All files', extensions: ['*'] }] } : {}),
  });
  fn.refocus(owner);
  if (picked.canceled || !picked.filePaths?.[0]) return { canceled: true };
  const locatedPath = picked.filePaths[0];
  if (isUnc(locatedPath)) throw new Error('Network folders (\\\\server\\share) are not supported. Choose a file on this computer.');
  try {
    const realLocated = fs.realpathSync(locatedPath);
    if (isUnc(realLocated)) throw new Error('Network folders (\\\\server\\share) are not supported. Choose a file on this computer.');
  } catch (err) {
    if (/Network folders/i.test(err?.message || '')) throw err;
  }
  const { scanActiveWorkspaceMedia, findWorkspaceSiblingMatches } = await loadModule('./workspace-safety.mjs');
  const scan = await scanActiveWorkspaceMedia(ctx);
  const siblingMatches = findWorkspaceSiblingMatches(scan.missing, item, locatedPath);
  return {
    canceled: false,
    locatedPath,
    item: {
      refId: String(item.refId || ''),
      label: String(item.label || baseName),
      sourceFile: String(item.sourceFile || ''),
      oldPath: origPath,
      storedPath: String(item.storedPath || ''),
    },
    siblingMatches,
  };
});
ipcMain.handle('media-health-relink', async (event, req = {}) => {
  const { relinkWorkspaceMedia } = await loadModule('./workspace-safety.mjs');
  const res = await relinkWorkspaceMedia(Array.isArray(req?.relinks) ? req.relinks : [], workspaceSafetyCtx());
  if (res?.updatedFiles?.length && event?.sender && !event.sender.isDestroyed()) event.sender.send('film-scene-event', { refresh: true });
  return res;
});
ipcMain.handle('media-health-collect', async (event, opts = {}) => {
  const { collectWorkspaceExternalMedia } = await loadModule('./workspace-safety.mjs');
  const refIds = Array.isArray(opts?.refIds) ? opts.refIds.map(String) : undefined;
  const res = await collectWorkspaceExternalMedia(workspaceSafetyCtx(), { refIds });
  if (res?.updatedFiles?.length && event?.sender && !event.sender.isDestroyed()) event.sender.send('film-scene-event', { refresh: true });
  return res;
});
// Phase 4 (0.6.249): Unified Project & Asset Drawer (Ctrl+B), Tiered Storage & Cleanup Manager, and Package project.
ipcMain.handle('project-assets-list', async (_event, opts = {}) => {
  const { indexProjectAssets } = await import('../project-assets.mjs');
  const ctx = workspaceSafetyCtx();
  return indexProjectAssets({
    projectRoot: ctx.projectRoot,
    filmRoot: ctx.filmRoot,
    query: typeof opts?.query === 'string' ? opts.query : '',
    maxFiles: 1500,
    maxDepth: 8,
  });
});
ipcMain.handle('project-assets-reveal', async (_event, filePath) => {
  const { assertAssetPathAllowed } = await import('../project-assets.mjs');
  const ctx = workspaceSafetyCtx();
  const check = await assertAssetPathAllowed(String(filePath || ''), {
    projectRoot: ctx.projectRoot,
    filmRoot: ctx.filmRoot,
  });
  if (!check.ok) throw new Error(check.error || 'That file cannot be shown here.');
  shell.showItemInFolder(check.realPath);
  return true;
});
ipcMain.handle('project-list-takes', async (event, opts = {}) => {
  const req = typeof opts === 'string' ? { projectRoot: opts } : (opts && typeof opts === 'object' ? opts : {});
  const requestedProject = typeof req.projectRoot === 'string' ? req.projectRoot.trim() : '';
  const requestedResult = typeof req.resultDir === 'string' ? req.resultDir.trim() : '';
  if ((requestedProject && isUnc(requestedProject)) || (requestedResult && isUnc(requestedResult))) {
    throw new Error('Network folders (\\\\server\\share) are not supported. Choose a folder on this computer.');
  }
  const { listProjectTakes, realFolder: realFolderAsync } = await import('../project-takes.mjs');
  const effectiveProject = requestedProject || state.projectRoot || '';
  const validProject = effectiveProject ? await realFolderAsync(effectiveProject) : '';
  const senderOutputRoot = sceneSettings.get(event.sender.id)?.outputRoot || '';
  const allowedRoots = [...new Set([
    ...getAllowedMediaRoots(),
    ...(validProject ? [validProject] : []),
    ...(senderOutputRoot ? [senderOutputRoot] : []),
  ])];
  const res = await listProjectTakes(
    { projectRoot: validProject || effectiveProject, resultDir: requestedResult },
    { allowedRoots, requireAllowedRoot: true },
  );
  if (validProject) registerAuthorizedMediaRoot(validProject);
  for (const take of res.takes || []) {
    if (take?.folder) registerAuthorizedMediaRoot(take.folder);
  }
  return res;
});
function detectComfyDirForStorage() {
  try {
    const tools = fn.studio().read().tools || [];
    const comfy = tools.find(fn.isComfyTool);
    if (!comfy) return '';
    const joined = `${comfy.command || ''} ${comfy.args || ''}`;
    const mainPy = joined.match(/([A-Za-z]:[\\/][^"'\r\n]+?[\\/]main\.py)/i);
    if (mainPy && fs.existsSync(mainPy[1])) return path.dirname(mainPy[1]);
    if (comfy.command && path.isAbsolute(comfy.command) && fs.existsSync(comfy.command)) {
      const parent = path.dirname(comfy.command);
      const siblingComfy = path.join(path.dirname(parent), 'ComfyUI');
      if (fs.existsSync(siblingComfy)) return siblingComfy;
      return parent;
    }
  } catch { /* optional */ }
  return '';
}
fn.detectComfyDirForStorage = detectComfyDirForStorage;
function detectExtraModelDirsForStorage() {
  const os = require('node:os');
  const home = os.homedir();
  const candidates = [
    {
      key: 'huggingface-cache',
      label: 'Hugging Face model cache',
      path: process.env.HF_HOME ? path.join(process.env.HF_HOME, 'hub') : path.join(home, '.cache', 'huggingface', 'hub'),
    },
    {
      key: 'ollama-models',
      label: 'Ollama local models',
      path: process.env.OLLAMA_MODELS || path.join(home, '.ollama', 'models'),
    },
  ];
  return candidates.filter((c) => c.path && !isUnc(c.path) && fs.existsSync(c.path));
}
async function runStorageAnalysis() {
  const { analyzeStorage } = await import('../storage-manager.mjs');
  const { loadChoice } = await import('../models-folder.mjs');
  const ctx = workspaceSafetyCtx();
  const choice = await loadChoice(fn.modelsFolderFiles().choiceFile).catch(() => null);
  const comfyDir = detectComfyDirForStorage();
  const extraModelDirs = detectExtraModelDirsForStorage();
  const analysis = await analyzeStorage({
    appDataDir: app.getPath('userData'),
    projectRoot: ctx.projectRoot,
    filmRoot: ctx.filmRoot,
    comfyDir,
    modelsDir: choice?.folder || '',
    extraModelDirs,
  });
  return {
    ...analysis,
    hasProject: !!(ctx.projectRoot || ctx.filmRoot),
    projectRoot: ctx.projectRoot || '',
    filmRoot: ctx.filmRoot || '',
    modelsFolder: choice?.folder || '',
    oldCopies: Array.isArray(choice?.oldCopies) ? choice.oldCopies : (choice?.oldCopy ? [choice.oldCopy] : []),
  };
}
ipcMain.handle('storage-analyze', async () => runStorageAnalysis());
ipcMain.handle('storage-clean-cache', async () => {
  clearTimeout(state.mediaLengthTimer); state.mediaLengthTimer = null; state.mediaLengthCache = null;
  const { cacheParts, emptyCache } = await import('../cache.mjs');
  const { formatBytes } = await loadModule('./restore-points.mjs');
  const skip = state.upgradeRun ? ['upgrades'] : [];
  // 1) Clean Studio app-data safe caches (upgrades, filmTools, mediaLengths, logs)
  const appRes = await emptyCache(cacheParts(studioPaths()), { skip });
  let freedBytes = appRes.bytes || 0;
  let filesRemoved = appRes.files || 0;
  let left = appRes.left || 0;

  // 2) Authoritatively clean server-verified workspace & ComfyUI scratch cache buckets
  const before = await runStorageAnalysis();
  const SAFE_EXTRA_KEYS = new Set(['cut-cache', 'sound-review', 'render-frames', 'comfy-scratch']);
  const ctx = workspaceSafetyCtx();
  const comfyDir = detectComfyDirForStorage();

  const removeFilesInDir = async (dirPath) => {
    let entries;
    try { entries = await fs.promises.readdir(dirPath, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      let info;
      try { info = await fs.promises.lstat(full); } catch { continue; }
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) {
        await removeFilesInDir(full);
        await fs.promises.rmdir(full).catch(() => {});
      } else if (info.isFile()) {
        try {
          await fs.promises.rm(full);
          freedBytes += info.size;
          filesRemoved += 1;
        } catch (err) {
          if (err?.code !== 'ENOENT') left += 1;
        }
      }
    }
  };

  // Discover exact safe cache directories authoritatively inside active roots
  const safeDirsToClean = [];
  const collectNamedDirs = async (root, matchFn, depth = 5) => {
    if (!root || isUnc(root) || depth < 0) return;
    let entries;
    try { entries = await fs.promises.readdir(root, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(root, entry.name);
      let info;
      try { info = await fs.promises.lstat(full); } catch { continue; }
      if (info.isSymbolicLink() || !info.isDirectory()) continue;
      if (matchFn(entry.name, full)) safeDirsToClean.push(full);
      else if (depth > 0) await collectNamedDirs(full, matchFn, depth - 1);
    }
  };

  const { isInsideReal, resolveReal } = await safeFs();

  for (const wRoot of [ctx.projectRoot, ctx.filmRoot].filter(Boolean)) {
    await collectNamedDirs(wRoot, (name) => name === '.cut-cache' || name === '.frames' || name.toLowerCase().startsWith('sound-review-'));
  }
  if (comfyDir && !isUnc(comfyDir)) {
    const realComfy = await resolveReal(comfyDir);
    if (!isUnc(realComfy)) {
      const inputDir = path.join(path.resolve(comfyDir), 'input');
      let inputInfo = null;
      try { inputInfo = await fs.promises.lstat(inputDir); } catch { inputInfo = null; }
      if (inputInfo && !inputInfo.isSymbolicLink() && inputInfo.isDirectory() && await isInsideReal(comfyDir, inputDir, { allowEqual: false })) {
        let entries = [];
        try { entries = await fs.promises.readdir(inputDir, { withFileTypes: true }); } catch { entries = []; }
        for (const entry of entries) {
          const lower = entry.name.toLowerCase();
          if (lower.startsWith('flows-photoreal-') || lower === 'flows-instant') {
            const full = path.join(inputDir, entry.name);
            let info;
            try { info = await fs.promises.lstat(full); } catch { continue; }
            if (info.isSymbolicLink()) continue;
            if (!await isInsideReal(comfyDir, full, { allowEqual: false })) continue;
            if (info.isDirectory()) safeDirsToClean.push(full);
            else if (info.isFile()) {
              try { await fs.promises.rm(full); freedBytes += info.size; filesRemoved += 1; } catch (err) { if (err?.code !== 'ENOENT') left += 1; }
            }
          }
        }
      }
    }
  }

  const allowedCacheRoots = [ctx.projectRoot, ctx.filmRoot, comfyDir].filter((r) => r && !isUnc(r));
  const seenDirs = new Set();
  for (const dirPath of safeDirsToClean) {
    if (!before.safeCache.items.some((i) => SAFE_EXTRA_KEYS.has(i.key))) continue;
    let contained = false;
    for (const root of allowedCacheRoots) {
      if (await isInsideReal(root, dirPath, { allowEqual: false })) { contained = true; break; }
    }
    if (!contained) continue;
    const key = process.platform === 'win32' ? path.resolve(dirPath).toLowerCase() : path.resolve(dirPath);
    if (seenDirs.has(key)) continue;
    seenDirs.add(key);
    await removeFilesInDir(dirPath);
    await fs.promises.rmdir(dirPath).catch(() => {});
  }

  const analysis = await runStorageAnalysis();
  return { freedBytes, sizeLabel: formatBytes(freedBytes), filesRemoved, left, analysis };
});
ipcMain.handle('storage-prune-unpicked', async (event, req = {}) => {
  const { pruneUnpickedTakes } = await import('../storage-manager.mjs');
  const ctx = workspaceSafetyCtx();
  // Authoritative server-side scan FIRST: never trust arbitrary renderer paths!
  const before = await runStorageAnalysis();
  const includeIntermediates = req?.includeIntermediates === true;
  const serverCandidates = [
    ...(before.projectBreakdown?.unpickedTakes?.files || []),
    ...(includeIntermediates ? (before.projectBreakdown?.intermediates?.files || []) : []),
  ];
  const norm = (p) => (process.platform === 'win32' ? path.resolve(String(p)).toLowerCase() : path.resolve(String(p)));
  const allowMap = new Map(serverCandidates.map((item) => [norm(item.path), item]));

  let verified = serverCandidates;
  if (Array.isArray(req?.paths) && req.paths.length > 0) {
    verified = req.paths
      .map((p) => (typeof p === 'string' && p.trim() && !isUnc(p) ? allowMap.get(norm(p)) : null))
      .filter(Boolean);
  }

  const result = await pruneUnpickedTakes(verified, {
    trashFn: (x) => shell.trashItem(x),
    allowPermanentFallback: false,
    filmRoot: ctx.filmRoot,
    projectRoot: ctx.projectRoot,
  });
  const analysis = await runStorageAnalysis();
  if (result.trashedCount > 0 && event?.sender && !event.sender.isDestroyed()) {
    event.sender.send('film-scene-event', { refresh: true });
  }
  return { ...result, analysis };
});
let lastPackagedDest = '';
ipcMain.handle('project-package', async (event, req = {}) => {
  const { packageProject } = await import('../storage-manager.mjs');
  const { isInsidePath } = await loadModule('./path-rel.mjs');
  const { isInsideReal, requireDiskSpace, resolveReal, safeFilename } = await safeFs();
  const ctx = workspaceSafetyCtx();
  if (!ctx.projectRoot && !ctx.filmRoot) {
    throw new Error('Open or save a project or film before packaging it.');
  }
  const mode = req?.mode === 'full' ? 'full' : 'clean';
  const zip = req?.zip === true;
  const sourceRoot = path.resolve(ctx.projectRoot || ctx.filmRoot);
  const baseName = safeFilename(path.basename(sourceRoot) || 'project', 'project', 60);
  const suffix = mode === 'full' ? 'full-backup' : 'handoff';
  const owner = BrowserWindow.fromWebContents(event.sender);

  // Destination ALWAYS comes from the native OS dialog (never an arbitrary path from the renderer).
  let destPath = '';
  if (zip) {
    const picked = await dialog.showSaveDialog(owner, {
      title: 'Save packaged project (.zip)',
      defaultPath: path.join(path.dirname(sourceRoot), `${baseName}-${suffix}.zip`),
      filters: [{ name: 'ZIP archive', extensions: ['zip'] }],
    });
    fn.refocus(owner);
    if (picked.canceled || !picked.filePath) return { canceled: true };
    destPath = path.resolve(picked.filePath);
    if (!destPath.toLowerCase().endsWith('.zip')) destPath = `${destPath}.zip`;
  } else {
    const picked = await dialog.showOpenDialog(owner, {
      title: 'Choose where to create the packaged project folder',
      defaultPath: path.dirname(sourceRoot),
      properties: ['openDirectory', 'createDirectory'],
    });
    fn.refocus(owner);
    if (picked.canceled || !picked.filePaths?.[0]) return { canceled: true };
    destPath = path.join(path.resolve(picked.filePaths[0]), `${baseName}-${suffix}`);
  }

  // Reject both lexical UNC paths AND junctions/symlinks whose real ancestor resolves to a UNC share.
  const realDest = await resolveReal(destPath);
  const realParent = await resolveReal(path.dirname(destPath));
  if (isUnc(destPath) || isUnc(realDest) || isUnc(realParent)) {
    throw new Error('Network folders (\\\\server\\share) are not supported. Choose a folder on this computer.');
  }
  if (isInsidePath(sourceRoot, destPath, { allowEqual: true }) || await isInsideReal(sourceRoot, destPath, { allowEqual: true })) {
    throw new Error('Choose a destination outside the project folder itself.');
  }
  if (ctx.filmRoot && (isInsidePath(ctx.filmRoot, destPath, { allowEqual: true }) || await isInsideReal(ctx.filmRoot, destPath, { allowEqual: true }))) {
    throw new Error('Choose a destination outside the film folder itself.');
  }

  // Verify free disk space on destination drive before copying
  const analysis = await runStorageAnalysis();
  const estimatedBytes = mode === 'full'
    ? (analysis.projectBreakdown?.totalBytes || 0)
    : (analysis.projectBreakdown?.keptFinals?.bytes || 0);
  await requireDiskSpace(path.dirname(destPath), estimatedBytes + 20 * 1024 * 1024, { label: 'packaging this project' });

  const result = await packageProject({
    projectRoot: ctx.projectRoot,
    filmRoot: ctx.filmRoot,
    destPath,
    mode,
    zip,
  });
  lastPackagedDest = result?.destPath ? path.resolve(result.destPath) : destPath;
  return { canceled: false, ...result };
});
ipcMain.handle('project-package-reveal', async () => {
  if (!lastPackagedDest || isUnc(lastPackagedDest)) {
    throw new Error('No packaged project is ready to show yet.');
  }
  let real;
  try {
    real = await fs.promises.realpath(lastPackagedDest);
  } catch {
    throw new Error('That packaged file or folder is no longer there.');
  }
  if (isUnc(real)) {
    throw new Error('Network folders (\\\\server\\share) cannot be opened here.');
  }
  const info = await fs.promises.stat(real);
  if (info.isDirectory()) {
    const problem = await shell.openPath(real);
    if (problem) throw new Error(problem);
  } else {
    shell.showItemInFolder(real);
  }
  return true;
});
// Asks Save / Don't Save / Cancel before a project with changes is closed or replaced.
ipcMain.handle('confirm-save', async (event, title, detail) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showMessageBox(parent, {
    type: 'question', buttons: ['Save', "Don't Save", 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
    title: 'Save changes', message: String(title || 'Save changes?').slice(0, 200), detail: String(detail || '').slice(0, 400),
  });
  fn.refocus(parent);
  return ['save', 'discard', 'cancel'][result.response] || 'cancel';
});
// New workflow details: where new .flow files go unless another folder is picked.
ipcMain.handle('default-flow-folder', () => {
  const inside = projectPlace('flows');
  if (inside) return inside;
  return studioPaths().documents('flows');
});
ipcMain.handle('pick-folder', async (event, title, start) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const res = await dialog.showOpenDialog(owner, { title: String(title || 'Choose a folder'), properties: ['openDirectory', 'createDirectory'],
    ...(typeof start === 'string' && fs.existsSync(start) ? { defaultPath: start } : {}) });
  fn.refocus(owner);
  return res.canceled ? null : res.filePaths[0];
});
ipcMain.handle('ensure-folder', (_e, folder) => {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Pick a full folder path, for example D:\\My flows.');
  fs.mkdirSync(folder, { recursive: true });
  return folder;
});
// Closing a workflow tab: it leaves the project, so ask first and offer a .flow copy.
ipcMain.handle('confirm-close-tab', async (event, title) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showMessageBox(parent, {
    type: 'question', buttons: ['Save a .flow copy', 'Take it out', 'Cancel'], defaultId: 1, cancelId: 2, noLink: true,
    title: 'Close workflow', message: `Take "${String(title || 'this workflow').slice(0, 120)}" out of this project?`,
    detail: 'It leaves the project when you save the project. Save a .flow copy keeps it as its own file first.',
  });
  fn.refocus(parent);
  return ['save', 'discard', 'cancel'][result.response] || 'cancel';
});
// Read-only lookup for a project's own newest valid .scene file without disturbing Recent files or lastSceneFile.
ipcMain.handle('project-default-scene', async (_e, folder) => {
  const root = realFolder(folder);
  if (!root) return null;
  const { isInsideReal } = await safeFs();
  const { rebaseScene, unwrapScenePlan } = await loadModule('./path-rel.mjs');
  let best = null;
  for (const sub of ['scenes', '3d-scenes']) {
    const dir = path.join(root, sub);
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isFile() || !/\.scene$/i.test(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      if (!await isInsideReal(root, fullPath)) continue;
      let mtime = 0;
      try { mtime = fs.statSync(fullPath).mtimeMs || 0; } catch { continue; }
      if (best && mtime <= best.mtime) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        const plan = unwrapScenePlan(parsed);
        if (!plan || typeof plan !== 'object' || Array.isArray(plan) || !Array.isArray(plan.shots)) continue;
        best = { file: fullPath, text: JSON.stringify(rebaseScene(path.dirname(fullPath), plan)), mtime };
      } catch { /* Ignore unreadable or partial scene files. */ }
    }
  }
  return best ? { file: best.file, text: best.text } : null;
});
ipcMain.handle('confirm-exit', async (event, options) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  const documents = [options?.workflow && 'workflow', options?.scene && 'scene plan', options?.movie && 'film work'].filter(Boolean).join(' and ');
  const running = !!options?.running;
  if (!documents && !running) return 'discard';
  const buttons = documents ? ['Save', "Don't Save", 'Cancel'] : ['Exit', 'Cancel'];
  const result = await dialog.showMessageBox(parent, {
    type: 'question', buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true,
    title: 'Before you exit',
    message: documents ? `Save changes to your ${documents} before exiting?` : 'A task is still running. Exit anyway?',
    detail: `${running ? 'Exiting stops the running task. ' : ''}Autosaved recovery copies are kept when auto-save is enabled. Film drafts are saved on this device; use Save script for a separate script file.`,
  });
  if (documents) return ['save', 'discard', 'cancel'][result.response] || 'cancel';
  return result.response === 0 ? 'discard' : 'cancel';
});
ipcMain.handle('open-workflow', async () => {
  const res = await dialog.showOpenDialog({ filters: [{ name: 'AnythingO Studio workflow', extensions: ['flow', 'json'] }] });
  if (res.canceled) return null;
  const text = fs.readFileSync(res.filePaths[0], 'utf8');
  rememberFlow(res.filePaths[0]);
  return text;
});
// File → Open recent. Windows also lists these when you right-click Flows on the taskbar.
let recentStore;
let lastOpenedFlow = '';
// the file behind the text last handed to the window, so its tab can save back to it
const recent = () => (recentStore ||= requireElectron('./recent-files.cjs').recentFiles(studioPaths().in('recentFiles')));
function rememberFlow(file) {
  lastOpenedFlow = file;
  try { recent().remember(file); app.addRecentDocument(file); } catch { /* Never block opening or saving. */ }
}
fn.rememberFlow = rememberFlow;
ipcMain.handle('recent-files', () => recent().items());
ipcMain.handle('last-opened-flow', () => lastOpenedFlow);
ipcMain.handle('open-recent', async (_e, file) => {
  const want = path.resolve(String(file || '')).toLowerCase();
  const match = recent().items().find((item) => path.resolve(item.path).toLowerCase() === want);
  if (!match) throw new Error('That file is not in the recent list.');
  if (!fs.existsSync(match.path)) {
    throw new Error(`The file is no longer at ${match.path}. Use Locate… to point to where it moved, or Remove to clear it.`);
  }
  if (/\.scene$/i.test(match.path)) {
    return (await fn.readPortableSceneFile(match.path)).text;
  }
  const text = fs.readFileSync(match.path, 'utf8');
  rememberFlow(match.path);
  return text;
});
ipcMain.handle('recent-relocate', async (event, oldPath) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const lower = String(oldPath || '').toLowerCase();
  const filters = lower.endsWith('.anythingo')
    ? [{ name: 'AnythingO Studio Project', extensions: ['anythingo'] }]
    : lower.endsWith('.films')
      ? [{ name: 'AnythingO Studio Film', extensions: ['films'] }]
      : lower.endsWith('.scene')
        ? [{ name: 'AnythingO Scene', extensions: ['scene', 'json'] }]
        : [{ name: 'AnythingO Studio Workflow', extensions: ['flow', 'json'] }];
  const res = await dialog.showOpenDialog(owner, {
    title: 'Locate moved file',
    properties: ['openFile'],
    filters,
  });
  fn.refocus(owner);
  if (res.canceled || !res.filePaths[0]) return { canceled: true, items: recent().items() };
  const picked = res.filePaths[0];
  if (isUnc(picked)) throw new Error('Network folders (\\\\server\\share) are not supported. Choose a file on this computer.');
  const items = recent().relocate(oldPath, picked);
  try { app.addRecentDocument(picked); } catch {}
  return { canceled: false, path: picked, items };
});
ipcMain.handle('recent-remove', (_e, file) => recent().forget(file) && recent().items());
// Start screen: link a choice ("A picture") to one of the user's own .flow files, then open it by path.
ipcMain.handle('pick-flow', async () => {
  const res = await dialog.showOpenDialog({ title: 'Choose the flow to use', filters: [{ name: 'AnythingO Studio workflow', extensions: ['flow'] }] });
  if (res.canceled) return null;
  rememberFlow(res.filePaths[0]);
  return { path: res.filePaths[0], name: path.basename(res.filePaths[0], '.flow') };
});
ipcMain.handle('open-flow-path', (_e, file) => {
  if (typeof file !== 'string' || isUnc(file)) throw new Error('Network folders (\\\\server\\share) are not supported. Choose a file on this computer.');
  if (path.extname(file).toLowerCase() !== '.flow') throw new Error('Only .flow files can be opened here.');
  if (!fs.existsSync(file)) throw new Error(`The flow is gone: ${file}. Link the choice to another flow.`);
  rememberFlow(file);
  return fs.readFileSync(file, 'utf8');
});
ipcMain.handle('open-file', (_e, p) => safeShellOpen(p));
const realFolder = (value) => {
  if (typeof value !== 'string' || !path.isAbsolute(value) || isUnc(value)) return '';
  try {
    const real = fs.realpathSync(value);
    if (isUnc(real)) return '';
    return fs.statSync(real).isDirectory() ? real : '';
  } catch { return ''; }
};
fn.realFolder = realFolder;
ipcMain.handle('show-folder', (_e, folder) => {
  if (isUnc(folder)) return 'Network paths cannot be opened here.';
  const dir = realFolder(folder);
  return dir ? shell.openPath(dir) : 'That folder is not there any more.';
});
ipcMain.handle('take-opened-file', () => {
  const file = state.pendingFlow;
  state.pendingFlow = null;
  if (!file) return null;
  const text = fs.readFileSync(file, 'utf8');
  if (/\.scene$/i.test(file)) return { scenePlan: text };
  rememberFlow(file);
  return text;
});
// Studio's own window buttons. Close goes through the normal close, so unsaved work is still asked about.
ipcMain.handle('window-control', (event, action) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return null;
  if (action === 'minimize') win.minimize();
  else if (action === 'maximize') { if (win.isMaximized()) win.unmaximize(); else win.maximize(); }
  else if (action === 'close') win.close();
  return { maximized: win.isMaximized(), fullScreen: win.isFullScreen(), platform: process.platform };
});
}
