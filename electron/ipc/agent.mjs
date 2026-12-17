// AnythingO Studio Main-Process IPC Domain: agent
export function registerAgentIpc(ctx) {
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

// Supported AI MCP clients (Claude Code, Codex, Antigravity, Claude Desktop, Cursor, Windsurf, VS Code, Gemini CLI, etc.).
// What they may do is listed here and nowhere else. See electron/agent-bridge.cjs.
const agentWaiting = new Map();
ipcMain.handle('agent-reply', (_event, id, result, problem) => { const done = agentWaiting.get(id); if (done?.sender === _event.sender) { agentWaiting.delete(id); done.complete({ result, problem }); } return true; });
function askFilmBoard(name, args, client = '', sender = null) {
  const win = sender ? BrowserWindow.fromWebContents(sender) : BrowserWindow.getAllWindows()[0];
  if (!win) return Promise.reject(new Error('The Studio window is closed.'));
  const id = require('node:crypto').randomUUID();
  return new Promise((resolve, reject) => {
    // #256: the jobs that check (and may start) ComfyUI, or set up re-makes, before answering get longer than the 5
    // seconds that only show whether the Films tab is listening (the plugin itself waits 180 s).
    const slow = ['make-pictures', 'start-scene', 'start-overnight', 'remake'].includes(name);
    const late = setTimeout(() => { agentWaiting.delete(id); reject(new Error(name.startsWith('studio3d_') ? 'Open a scene in 3D Studio and try again.' : 'Open the Films tab in Studio, with your film showing, then try again.')); }, slow ? 60000 : 5000);
    agentWaiting.set(id, { sender: win.webContents, complete: ({ result, problem }) => { clearTimeout(late); if (problem) reject(new Error(problem)); else resolve(result); } });
    win.webContents.send('agent-command', { id, name, args, client });
  });
}
async function agentTool(name, args, client = '') {
  // Made first: start_scene and the film tools below use these two (0.6.225: start_scene used one before it was made).
  const needFilm = () => { if (!filmSelection.root) throw new Error('Open a film in Studio first.'); return filmSelection.root; };
  const readBoard = async () => (await loadModule('./film-board.mjs')).readFilmBoard(needFilm());
  if (['studio3d_context', 'studio3d_capture', 'studio3d_apply', 'studio3d_undo'].includes(name)) {
    if (client === 'chat' && !chatSceneScope) return { status: 'failed', message: 'Start this chat turn with the intended scene open in 3D Studio.' };
    const { _allowExternalEdit: _spoof, ...cleanArgs } = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const externalWrite = client !== 'chat' && agentBridge().studio3dWrite();
    if (client !== 'chat' && ['studio3d_apply', 'studio3d_undo'].includes(name) && !externalWrite) {
      return { status: 'failed', message: 'External agents have viewing access only. Turn on "Allow external AI to edit open 3D scenes" in Plugins to enable editing.' };
    }
    const forwardedArgs = client === 'chat'
      ? { ...cleanArgs, expectedSceneId: chatSceneScope }
      : (externalWrite && ['studio3d_context', 'studio3d_apply', 'studio3d_undo'].includes(name))
        ? { ...cleanArgs, _allowExternalEdit: true }
        : cleanArgs;
    const result = await askFilmBoard(name, forwardedArgs, client, client === 'chat' ? chatSender : null)
      .catch(error => ({ status: 'failed', message: error.message }));
    if (client === 'chat') {
      const completed = { studio3d_context: 'Read the active 3D scene.', studio3d_capture: 'Captured the shot camera.',
        studio3d_apply: 'Applied the scene changes.', studio3d_undo: 'Undid the last agent change.' };
      chatEmit(result.status === 'completed' ? { kind: 'tool', text: completed[name] } : { kind: 'error', text: result.message });
    }
    return result;
  }

  if (client === 'chat' && chatSceneOnly) return { status: 'failed', message: 'This chat turn is scoped to 3D Studio tools.' };
  // From Studio's chat panel, anything that uses the graphics card or money waits for the person's Allow.
  if (client === 'chat' && (await chatTools()).asksFirst.has(name)) await askInChat(name, args);
  if (name === 'studio_batch') {
    const { executeStudioBatch } = await loadModule('./agent-batch.mjs');
    return executeStudioBatch(args, {
      filmRoot: () => filmSelection.root || '',
      soundFolder: () => fn.soundFolder?.() || '',
      cutTools: () => fn.cutTools?.() || null,
      boardUndo: () => fn.boardUndo?.() || null,
      runTool: (opName, opArgs, ctx) => runAgentTool(opName, opArgs, client, ctx),
      onFilmRefresh: () => {
        const win = BrowserWindow.getAllWindows()[0];
        if (win && !win.webContents.isDestroyed()) win.webContents.send('film-scene-event', { refresh: true });
      },
      onSoundRefresh: () => fn.soundRefresh?.(),
    });
  }
  return runAgentTool(name, args, client);
}
async function runAgentTool(name, args, client = '', batchOpts = {}) {
  const needFilm = () => { if (!filmSelection.root) throw new Error('Open a film in Studio first.'); return filmSelection.root; };
  const readBoard = async () => (await loadModule('./film-board.mjs')).readFilmBoard(needFilm());
  const getSafeFs = async () => (safeFs?.checkDiskSpaceStatus ? safeFs : (loadModule ? loadModule('./safe-fs.mjs').catch(() => import('../safe-fs.mjs')) : import('../safe-fs.mjs')));
  const statfsOpt = () => (ctx.statfsFn ? { statfsFn: ctx.statfsFn } : {});
  const homeDir = () => { try { return app.getPath?.('home') || ''; } catch { return ''; } };
  const emitFilmRefresh = () => {
    if (batchOpts.batch) return;
    const win = BrowserWindow.getAllWindows()[0];
    if (win && !win.webContents.isDestroyed()) win.webContents.send('film-scene-event', { refresh: true });
  };
  if (name === 'studio_status') {
    const made = await askFilmBoard('status', {}).catch((error) => ({ note: error.message }));
    const targetDir = filmSelection.root || (typeof fn.newFilmParent === 'function' ? fn.newFilmParent('', '')?.parent : '') || homeDir();
    let disk = null;
    try { disk = await (await getSafeFs()).checkDiskSpaceStatus(targetDir, { systemDir: homeDir(), ...statfsOpt() }); } catch {}
    return {
      studio_version: app.getVersion(),
      film: filmSelection.root || '',
      ...made,
      ...(disk?.low_disk_warning ? { low_disk_warning: disk.low_disk_warning } : {}),
      ...(disk ? { disk_free: { target_drive: disk.targetDrive || '', target_free_gb: disk.targetFreeGb ?? null, system_drive: disk.systemDrive || '', system_free_gb: disk.systemFreeGb ?? null } } : {}),
    };
  }
  if (name === 'list_scenes') return fn.filmEstimates();
  if (name === 'estimate_scene') {
    const est = await fn.filmEstimates(args.scene);
    let low_disk_warning = '';
    try {
      const disk = await (await getSafeFs()).checkDiskSpaceStatus(filmSelection.root || homeDir(), { systemDir: homeDir(), ...statfsOpt() });
      low_disk_warning = disk.low_disk_warning;
    } catch {}
    return low_disk_warning ? { ...est, low_disk_warning } : est;
  }
  if (name === 'start_scene') {
    const estimate = await fn.filmEstimates(args.scene);
    // Agent guide: frames are drawn from the character and place pictures, so those come first.
    // The same rule Studio applies before a scene (every character has a picture, the scene has its place pictures), with names.
    const { scenePicturesMissing } = await loadModule('./film-scene.mjs');
    const board = await readBoard();
    const missing = scenePicturesMissing(board, estimate.scene);
    if (missing.people.length || missing.places.length) {
      const list = [...missing.people.map((n) => `${n} (character)`), ...(missing.places.length ? [`the place pictures of scene ${estimate.scene}`] : [])].join(', ');
      throw new Error(`Not started. Shots are made from the character and place pictures, and this film still needs: ${list}. Run make_pictures first (ask the person: it uses the graphics card), check the pictures, then start_scene again. studio_guide has the order.`);
    }
    const { fallbackLine, pickShotModel } = await import('../../src/shot-model.mjs');
    const fallbacks = board.shots.filter((s) => String(s.scene) === String(estimate.scene) && !s.picked).map((s) => ({ shot: s.number, why: fallbackLine(pickShotModel(s, board)) })).filter((f) => f.why);
    if (estimate.paid) {
      if (estimate.price_not_confirmed.length) throw new Error(`Not started. The price of ${estimate.price_not_confirmed.join(' and ')} is not confirmed.`);
      const allowed = Number(args.allow_spend_usd);
      if (!(allowed >= estimate.usd_likely)) throw new Error(`Not started. This scene is likely to cost about $${estimate.usd_likely.toFixed(2)}. Ask the person, then pass allow_spend_usd.`);
    }
    const sfs = await getSafeFs();
    await sfs.requireDiskSpace(needFilm(), sfs.HARD_BLOCK_DISK_BYTES, { label: `rendering scene ${estimate.scene}`, ...statfsOpt() });
    const disk = await sfs.checkDiskSpaceStatus(needFilm(), { systemDir: homeDir(), ...statfsOpt() }).catch(() => null);
    return { ...await askFilmBoard('start-scene', { scene: estimate.scene }), estimate, ...(fallbacks.length ? { fallbacks } : {}), ...(disk?.low_disk_warning ? { low_disk_warning: disk.low_disk_warning } : {}) };
  }
  if (name === 'film_plan_format') return (await import('../agent-film.mjs')).filmPlanGuide({ recipe: String(args.recipe || '') });
  if (name === 'what_runs_unattended') return (await import('../../src/automation-reach.mjs')).REACH;
  if (name === 'create_film') {
    const { createFilmFromPlan, validateFilmParentFolder } = await import('../agent-film.mjs');
    const customFolder = await validateFilmParentFolder(args.folder);
    // Bug hunt 25 Nov 2026: with a project open (and no explicit custom folder), the film goes in the project's films folder.
    const where = customFolder ? { parent: customFolder, inProject: false } : fn.newFilmParent('', '');
    if (where.inProject) { // one film per project, as on screen (+ New film is hidden in a project that has one)
      let linked = '';
      try { const film = String(JSON.parse(fs.readFileSync(state.projectFile, 'utf8')).film || ''); if (film) linked = path.resolve(path.dirname(state.projectFile), film.replace(/[\\/]/g, path.sep)); } catch {}
      const open = filmSelection.root && normalizeLocalPath(filmSelection.root).startsWith(normalizeLocalPath(state.projectRoot) + path.sep) ? filmSelection.root : '';
      const film = [linked, open].find((f) => f && fs.existsSync(f));
      if (film) throw new Error(`This project already has a film (${film}). A project holds one film: open that film with open_film, or ask the person to open or start another project first.`);
    }
    const sfs = await getSafeFs();
    await sfs.requireDiskSpace(where.parent, 64 * 1024 * 1024, { label: 'creating a film', ...statfsOpt() });
    const disk = await sfs.checkDiskSpaceStatus(where.parent, { systemDir: homeDir(), ...statfsOpt() }).catch(() => null);
    if (customFolder) await fs.promises.mkdir(customFolder, { recursive: true });
    const made = { ...await createFilmFromPlan(where.parent, args), in_project: where.inProject };
    const shown = await askFilmBoard('open-film', { root: made.root, ...(made.edit_only ? { openEditor: true } : {}) }).catch((error) => ({ note: error.message }));
    return { ...made, ...shown, ...(disk?.low_disk_warning ? { low_disk_warning: disk.low_disk_warning } : {}) };
  }
  if (name === 'add_media') {
    // #243: Studio asks the person once, on screen, before an agent copies files from outside the film.
    const { addMediaForAgent } = await import('../film-media.mjs');
    const { CLIENTS = {} } = requireElectron('./agent-bridge.cjs');
    const who = client === 'chat' ? "Studio's chat" : (CLIENTS[client] || 'An AI agent');
    const ask = async ({ files, bytes, folders }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const size = bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
      const options = { type: 'question', buttons: ['Copy them in', 'No'], defaultId: 1, cancelId: 1, noLink: true, title: 'Bring files into this film?',
        message: `${who} wants to copy ${files.length} file${files.length === 1 ? '' : 's'} (${size}) into this film's media folder.`,
        detail: `From ${folders.slice(0, 3).join(', ')}${folders.length > 3 ? ` and ${folders.length - 3} more folders` : ''}. The originals are not changed.` };
      const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
      return response === 0;
    };
    // The copy shows as a progress bar on the taskbar button and in the Editor, as a copy started there does.
    const show = (fraction, file) => { for (const win of BrowserWindow.getAllWindows()) { if (win.isDestroyed()) continue; win.setProgressBar(fraction < 1 ? fraction : -1); win.webContents.send('cut-media-progress', { fraction, name: file }); } };
    try { return await addMediaForAgent(filmSelection.root, Array.isArray(args.files) ? args.files.map(String) : [], { ask, client, onProgress: show }); }
    finally { show(1, ''); }
  }
  if (name === 'open_film') {
    const root = await (await import('../agent-film.mjs')).filmFolder(args.folder);
    return { film: root, ...await askFilmBoard('open-film', { root }) };
  }
  if (name === 'stop') return askFilmBoard('stop', {});
  // The rest let any supported AI MCP client run a whole film: look at every shot, fix the plan, start the night, re-make.
  if (name === 'list_shots') {
    const board = await readBoard();
    const { planProblems } = await import('../../src/plan-check.mjs');
    const { continuityOf } = await import('../../src/continuity.mjs');
    const { isEditOnly, isCut } = await import('../../src/edit-only.mjs');
    const { staleWords } = await import('../../src/story-stale.mjs');
    const { shotVoiceNeeds } = await import('../../src/voice-gate.mjs');
    const { VIDEO_MAKERS, makerCost, pickShotModel, shotMethod } = await import('../../src/shot-model.mjs');
    const { slowFor } = await import('../../src/slow-motion.mjs');
    const scene = args.scene === undefined ? '' : String(args.scene);
    const shots = board.shots.filter((s) => !scene || String(s.scene) === scene);
    if (scene && !shots.length) throw new Error(`This film has no shots in scene ${scene}.`);
    return { film: board.root, shape: board.shape, shots: shots.map((s) => {
      const frames = [s.start, ...(s.between || []), s.end].filter(Boolean);
      return { id: s.id, shot: s.number, scene: s.scene, title: s.title, characters: s.characters, camera: s.camera, camera_move: s.cameraMove, action: s.action, first_frame_shows: s.firstFrame, last_frame_shows: s.lastFrame, never_show: s.neverShow, duration: s.duration, props_at_start: s.propsStart || '', props_at_end: s.propsEnd || '', edit_only: isEditOnly(s), cut: isCut(s), stale: s.stale ? staleWords(s.stale) : '', voice_needs: shotVoiceNeeds(s, board.cast).map((n) => n.why),
        // B15: which shot this one continues, and where that stands (none, waiting, ready, using, stale, off).
        continues_from: s.continuesFrom || '', continuity: s.continuesFrom ? (({ state, words }) => ({ state, words }))(continuityOf(board, s)) : null,
        route: s.route || 'normal', slow_motion: (({ factor, from, why }) => ({ factor, chosen_by: from === 'shot' ? 'this shot' : from === 'film' ? 'the film' : 'normal speed', ...(why ? { why } : {}) }))(slowFor(s, board)), video_model: (({ model, why, auto, fallback, maker, source, online, problem }) => ({ model, why, auto, ...(maker ? { maker, goal: VIDEO_MAKERS[maker].goal } : {}), cost: maker ? makerCost(maker) : online ? 'online, the film\'s maker' : 'Free, on this PC', chosen_by: source === 'shot' ? 'this shot' : source === 'film' ? 'the film' : 'Auto', ...(online ? { online: true } : {}), ...(problem ? { problem } : {}), ...(fallback ? { fallback: true } : {}) }))(pickShotModel(s, board)), method: shotMethod(s, board), // #53: method, why, suggest (split, paid: never automatic)
        layout_pictures: s.layout, frames: frames.map((file) => ({ file, check: s.checks?.[file] || null, ...((s.drawn || []).includes(file) ? { drawn_by_studio: true } : {}) })), ...(s.frameWarning ? { frame_warning: s.frameWarning } : {}), video: s.picked || '', mark: s.mark, note: s.note, remake: s.remake, plan_problems: planProblems(s, board.cast) };
    }), note: 'frames are picture files on this PC: you can open and look at them. check is what the vision model said.' };
  }
  if (name === 'check_plan') {
    const board = await readBoard();
    const { filmPlanProblems, filmDirectingNotes } = await import('../../src/plan-check.mjs');
    const rows = filmPlanProblems(board);
    return { film: board.root, shots_with_problems: rows.length,
      to_fix: rows.filter((r) => r.problems.some((p) => !p.fixed)).map((r) => ({ shot: r.number, id: r.id, problems: r.problems.filter((p) => !p.fixed).map((p) => p.why) })),
      fixed_by_itself: rows.filter((r) => r.problems.some((p) => p.fixed)).map((r) => ({ shot: r.number, problems: r.problems.filter((p) => p.fixed).map((p) => p.why) })),
      directing_notes: filmDirectingNotes(board),
      how: 'Fix a shot with set_shot. Fixed-by-itself problems need nothing.' };
  }
  if (name === 'remake_list') {
    const board = await readBoard();
    const { remakeItems } = await import('../../src/remake-list.mjs');
    const items = remakeItems(board);
    const { staleWords } = await import('../../src/story-stale.mjs');
    const stale = board.shots.filter((s) => s.stale).map((s) => ({ shot: s.number, id: s.id, why: staleWords(s.stale) }));
    return { film: board.root, shots: items.map((i) => ({ shot: i.number, id: i.id, what: i.what, why: i.why })), story_changed: stale, how: items.length ? 'remake_shots makes them all again, or pass shots to choose. It uses the graphics card. Ask the person first.' : 'Nothing to make again.' };
  }
  if (name === 'set_shot') {
    const board = await readBoard();
    const shot = board.shots.find((s) => s.id === String(args.id || '') || s.number === String(args.shot || ''));
    if (!shot) throw new Error('That shot could not be found. Use list_shots for the shot numbers.');
    const { updateFilmDetails } = await loadModule('./film-board.mjs');
    const fields = ['action', 'characters', 'location', 'lighting', 'camera', 'cameraMove', 'emotion', 'continuesFrom', 'firstFrame', 'lastFrame', 'mustKeep', 'stillPrompt', 'videoPrompt', 'neverShow', 'physics', 'brief', 'inFrame', 'duration', 'propsStart', 'propsEnd'];
    const warnings = [];
    const given = args.fields && typeof args.fields === 'object' ? args.fields : {};
    const patch = Object.fromEntries(fields.filter((key) => Object.hasOwn(given, key)).map((key) => [key, given[key]]));
    if (args.edit_only !== undefined) patch.editOnly = !!args.edit_only; // B5: made in the edit, never drawn or rendered
    // 16 Nov 2026: the shot's lines (rewrites the dialogue; a voice made from the old lines then shows as stale) and title.
    if (given.dialogue !== undefined) patch.dialogue = String(given.dialogue);
    // 17 Nov 2026: who is on the left in a two-person talking shot (lip sync needs it). It must be a cast member.
    if (given.talkLeft !== undefined) {
      const left = String(given.talkLeft || '').trim();
      const person = left && (board.cast || []).find((c) => c.name && c.name.toLowerCase() === left.toLowerCase());
      if (left && !person) throw new Error(`talkLeft must be the name of someone in the film's cast, such as ${(board.cast || []).slice(0, 3).map((c) => c.name).join(', ')}.`);
      patch.talkLeft = person ? person.name : '';
    }
    // 17 Nov 2026: talkRoute 'h3' makes a talking shot the Like the Rain way (any number of faces); '' or 'infinitetalk' is real lip sync.
    if (given.talkRoute !== undefined) {
      const route = String(given.talkRoute || '').toLowerCase();
      if (!['', 'infinitetalk', 'h3'].includes(route)) throw new Error('talkRoute is "h3" (MiniMax H3 with the voice as a guide, any number of faces) or "infinitetalk" (real lip sync, up to two faces).');
      patch.talkRoute = route === 'h3' ? 'h3' : '';
    }
    // #187: which model makes the video. '' is Auto (MiniMax H3 from the sheets for close, indoor and character shots when
    // the film has H3 switched on; otherwise Wan between frames).
    if (given.videoModel !== undefined) {
      const { VIDEO_MAKERS, VIDEO_MAKER_IDS } = await import('../../src/shot-model.mjs');
      const model = String(given.videoModel || '').toLowerCase();
      if (!['', 'auto', ...VIDEO_MAKER_IDS].includes(model)) throw new Error(`videoModel is "" or "auto" (Studio picks), or one of: ${VIDEO_MAKER_IDS.map((id) => `"${id}" (${VIDEO_MAKERS[id].goal}: ${VIDEO_MAKERS[id].model})`).join(', ')}.`);
      patch.videoModel = model === 'auto' ? '' : model;
      // #255: H3 asked for while it is off was accepted and then ignored without a word. #278: and say what any pick needs.
      if (patch.videoModel) {
        const { fallbackLine, makerCost, pickShotModel } = await import('../../src/shot-model.mjs');
        const pick = pickShotModel({ ...shot, ...patch }, board);
        const line = fallbackLine(pick);
        if (line) warnings.push(`${line} set_made_with h3: true switches it on (the person must agree to the MiniMax H3 licence).`);
        if (pick.problem) warnings.push(pick.problem);
        if (VIDEO_MAKERS[patch.videoModel].online) warnings.push(`This shot is now made online, ${makerCost(patch.videoModel)}, with the person's ${VIDEO_MAKERS[patch.videoModel].provider} key. A run that spends money needs allow_spend_usd and the person's OK.`);
      }
    }
    // Build order item 3: smooth slow motion for this shot (1, 2 or 4; "" uses the film's).
    if (given.slowMotion !== undefined) {
      const { cleanSlow, slowBlock } = await import('../../src/slow-motion.mjs');
      patch.slow = cleanSlow(given.slowMotion);
      const block = slowBlock(shot, patch.slow);
      if (block) warnings.push(block);
    }
    if (given.title !== undefined) { if (!String(given.title).trim()) throw new Error('A shot title cannot be empty.'); await updateFilmDetails(filmSelection.root, { shotTitle: { id: shot.id, title: String(given.title) } }, { portable: true }); }
    if (Object.keys(patch).length) await updateFilmDetails(filmSelection.root, { shotDetails: { id: shot.id, ...patch } }, { portable: true });
    if (args.route !== undefined || args.layout_pictures !== undefined) await updateFilmDetails(filmSelection.root, { shotRoute: { id: shot.id, route: args.route === undefined ? shot.route : args.route, layout: Array.isArray(args.layout_pictures) ? args.layout_pictures : shot.layout } }, { portable: true });
    if (args.remake_reason) await updateFilmDetails(filmSelection.root, { remake: { id: shot.id, what: args.remake_what === 'video' ? 'video' : 'frames', why: String(args.remake_reason), from: 'agent' } }, { portable: true });
    const remade = args.remake_reason ? `It is on the re-make list (${args.remake_what === 'video' ? 'video' : 'frames'}): ${String(args.remake_reason)}` : '';
    emitFilmRefresh();
    // B8: the reply said the re-make reason was ignored even when it was saved. Say what happened.
    return { saved: true, shot: shot.number, changed: [...Object.keys(patch), ...(given.title !== undefined ? ['title'] : [])], ...(warnings.length ? { warnings } : {}), remake: remade || null, note: remade ? `${remade}. Re-make in Studio, or start_overnight, makes it again from the new plan.` : 'Frames already made are not changed. Put the shot on the re-make list (remake_reason) to make them again from the new plan.' };
  }
  // 16 Nov 2026: frames, notes and marks, and adding or removing shots, safely while Studio is open (electron/agent-shots.mjs).
  const shotTools = { set_shot_frames: 'setShotFrames', set_shot_note: 'setShotNote', add_scene: 'addScene', add_shot: 'addShot', remove_shot: 'removeShot', split_shot: 'splitShot', story_changes: 'storyChanges', lines_need_voices: 'linesNeedVoicesTool', set_character_voice: 'setCharacterVoice', set_character_sheet: 'setCharacterSheet', set_place_picture: 'setPlacePicture' };
  if (shotTools[name]) {
    const mod = await loadModule('./agent-shots.mjs');
    const shotOpts = {
      portable: true,
      ...(['set_shot_frames', 'set_character_sheet', 'set_place_picture'].includes(name) ? { dryRun: !!batchOpts.dryRun, onCopied: batchOpts.onCopied } : {}),
    };
    const result = await mod[shotTools[name]](needFilm(), args || {}, shotOpts);
    emitFilmRefresh();
    // Agent guide: own frames given before the character sheets exist can't match them; say so (the frames are kept).
    if (name === 'set_shot_frames' && result && typeof result === 'object') {
      const { framesBeforeSheets } = await loadModule('./film-scene.mjs');
      const board = await readBoard();
      const line = framesBeforeSheets(board, board.shots.find((s) => (args.id !== undefined ? s.id === String(args.id) : s.number === String(args.shot || ''))));
      if (line) return { ...result, warning: line };
    }
    return result;
  }
  if (name === 'set_picture_size') {
    const size = args.size === undefined ? '' : String(args.size);
    const shape = args.shape === undefined ? '' : String(args.shape);
    if (!size && !shape) throw new Error('Give a size (fast or best), a shape (wide or tall), or both.');
    if (size && !['fast', 'best'].includes(size)) throw new Error('Choose fast (1024) or best (1536).');
    if (shape && !['wide', 'tall'].includes(shape)) throw new Error('Choose wide (16:9) or tall (9:16).');
    const { updateFilmDetails } = await loadModule('./film-board.mjs');
    const board = await updateFilmDetails(needFilm(), { ...(size ? { makers: { pictures: size } } : {}), ...(shape ? { shape } : {}) }, { portable: true });
    emitFilmRefresh();
    const { shapeSizes } = await import('../../src/film-shape.mjs');
    return { saved: true, size: board.makers?.pictures === 'fast' ? 'fast' : 'best', pixels: board.makers?.pictures === 'fast' ? 1024 : 1536, shape: board.shape, frame: shapeSizes(board.shape).work, finished: shapeSizes(board.shape).final };
  }
  // #255: the film's Made with makers for agents (H3 on or off, the free makers, what a shot asking for an off model does).
  if (name === 'set_made_with') {
    const { setMadeWith } = await loadModule('./made-with.mjs');
    const narrators = batchOpts.dryRun && Array.isArray(batchOpts.narrators)
      ? batchOpts.narrators
      : (args.narrator ? (await (await import('../narrate.mjs')).readNarrators(await fn.soundFolder() || '')).narrators : null);
    const result = await setMadeWith(needFilm(), args, { history: batchOpts.batch ? null : await fn.boardUndo(), installed: args.h3 === true ? await fn.h3Installed() : null, narrators, licenceAgreed: args.h3 === true ? await fn.h3UserAgreed() : false });
    if (result.changed) emitFilmRefresh();
    return result;
  }
  if (name === 'make_pictures') return askFilmBoard('make-pictures', {});
  if (name === 'start_overnight') {
    const film = await fn.filmEstimates();
    const paid = film.scenes.filter((s) => s.paid);
    if (paid.length) {
      const unknown = paid.flatMap((s) => s.price_not_confirmed);
      if (unknown.length) throw new Error(`Not started. The price of ${[...new Set(unknown)].join(' and ')} is not confirmed.`);
      const likely = paid.reduce((sum, s) => sum + (s.usd_likely || 0), 0);
      if (!(Number(args.allow_spend_usd) >= likely)) throw new Error(`Not started. The film is likely to cost about $${likely.toFixed(2)}. Ask the person, then pass allow_spend_usd.`);
    }
    const sfs = await getSafeFs();
    await sfs.requireDiskSpace(needFilm(), sfs.HARD_BLOCK_DISK_BYTES, { label: 'overnight rendering', ...statfsOpt() });
    const disk = await sfs.checkDiskSpaceStatus(needFilm(), { systemDir: homeDir(), ...statfsOpt() }).catch(() => null);
    return { ...await askFilmBoard('start-overnight', {}), pc_minutes: film.scenes.reduce((sum, s) => sum + (s.pc_minutes || 0), 0), ...(disk?.low_disk_warning ? { low_disk_warning: disk.low_disk_warning } : {}) };
  }
  if (name === 'remake_shots') return askFilmBoard('remake', { shots: Array.isArray(args.shots) ? args.shots : [] });
  if (name === 'finish_film') return askFilmBoard('finish', { vertical: !!args.vertical });
  if (name === 'film_audit') {
    const { auditFilmBoard } = await import('../agent-film.mjs');
    const { fontFinder } = await import('../cut-render.mjs');
    return auditFilmBoard(needFilm(), args || {}, {
      ffmpeg: await fn.filmFfmpeg(),
      fontFile: await fontFinder(),
      includeInlineImages: true,
    });
  }
  if (fn.SOUND_TOOL_NAMES.has(name)) return (await fn.soundAgent()).run(name, args);
  if (fn.MULTILANG_CODESHORTS_TOOL_SET?.has(name)) return fn.runMultilangCodeShortsTool(name, args);
  if (name.startsWith('cut_')) return (await fn.cutTools()).run(name, args);
  if (fn.WAVE4_TOOL_SET.has(name)) return fn.runWave4AgentTool(name, args);
  if (name === 'read_morning_report') {
    // The YouTube post queue's report comes with it: posted, waiting, failed and locked Shorts (#64).
    let posting = [];
    try { const q = await import('../../src/youtube-queue.mjs'); posting = Object.values((await fn.readYoutubeQueues()).channels).flatMap((queue) => q.queueReport(queue)); } catch {}
    let root = filmSelection.root;
    if (!root) { try { root = JSON.parse(await fs.promises.readFile(fn.overnightIndex(), 'utf8')).root; } catch { root = ''; } }
    if (!root) return { report: null, note: 'No overnight run yet.', posting };
    let state;
    try { state = JSON.parse(await fs.promises.readFile(fn.overnightFile(root), 'utf8')); } catch { return { film: root, report: null, note: 'This film has had no overnight run yet.', posting }; }
    const { reportLines } = await import('../../src/overnight.mjs');
    return { film: root, active: !!state.active, lines: reportLines(state.report), report: state.report || null, posting };
  }
  throw new Error(`There is no tool called ${name}.`);
}
state.agentBridgeOne = null;
const agentBridge = () => (state.agentBridgeOne ||= requireElectron('./agent-bridge.cjs').createAgentBridge({ folder: app.getPath('userData'), spare: requireElectron('./agent-bridge.cjs').spareFolder(), run: agentTool }));
fn.agentBridge = agentBridge;
const agentPluginFolder = () => (app.isPackaged ? path.join(process.resourcesPath, 'agent-plugin') : path.join(__dirname, '..', 'integrations', 'agent-plugin'));
const agentServer = () => path.join(agentPluginFolder(), 'server', 'mcp-server.mjs');
// Runs Claude Code's own program directly, never through cmd.exe, which mangles the backslashes in a Windows path.
// A missing program is an error, so the page can say Claude Code isn't installed.
const claudeProgram = () => [
  path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
  path.join(require('node:os').homedir(), '.local', 'bin', 'claude.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'claude', 'claude.exe'),
].find((file) => fs.existsSync(file));
const agentRun = (command, args) => new Promise((resolve, reject) => {
  const program = command === 'claude' ? claudeProgram() : '';
  if (!program) { reject(new Error('missing')); return; }
  require('node:child_process').execFile(program, args.map(String), { windowsHide: true, timeout: 90000 }, (error, stdout, stderr) => {
    resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, out: `${stdout}${stderr}` });
  });
});
const agentConnector = async () => (await loadModule('./agent-connect.mjs')).agentConnect({ run: agentRun });
const agentBridgeStatus = async () => {
  const connector = await agentConnector();
  const clients = agentBridge().clients();
  await Promise.all(Object.keys(clients).map(async (id) => { if (clients[id].enabled) Object.assign(clients[id], await connector.status(id, agentServer())); }));
  return { clients, studio3dWrite: agentBridge().studio3dWrite(), running: agentBridge().running(), server: agentServer(), folder: agentPluginFolder() };
};
ipcMain.handle('agent-bridge-status', agentBridgeStatus);
ipcMain.handle('agent-bridge-studio3d-write', async (_event, on) => {
  await agentBridge().setStudio3dWrite(!!on);
  return agentBridgeStatus();
});
// Install turns on Studio's side and adds Studio to that AI. Uninstall does both the other way.
ipcMain.handle('agent-bridge-set', async (_event, client, on) => {
  const id = String(client);
  await agentBridge().set(id, !!on);
  const connector = await agentConnector();
  const result = on ? await connector.connect(id, agentServer()) : await connector.disconnect(id);
  const status = await agentBridgeStatus();
  if (on && !result.connected) Object.assign(status.clients[id], result);
  return status;
});
ipcMain.handle('agent-connect', async (_event, client) => {
  const id = String(client);
  const result = await (await agentConnector()).connect(id, agentServer());
  const status = await agentBridgeStatus();
  if (!result.connected) Object.assign(status.clients[id], result);
  return status;
});
// Studio's chat panel (src/ChatPanel.jsx, electron/film-chat.mjs). One answer at a time; Stop ends it.
const chatToolsFile = () => path.join(agentPluginFolder(), 'server', 'tools.mjs');
let chatToolList = null;
const chatTools = async () => {
  if (!chatToolList) { const mod = await import(require('node:url').pathToFileURL(chatToolsFile()).href); chatToolList = { tools: mod.TOOLS, asksFirst: new Set([...mod.ASKS_FIRST, ...(mod.MULTILANG_ASKS_FIRST || [])]) }; }
  return chatToolList;
};
const chatWords = (name, args) => {
  if (name === 'start_overnight') return 'start Make it overnight. It uses the graphics card for hours.';
  if (name === 'start_scene') return `start making scene ${args.scene || ''}. It uses the graphics card for a while.`;
  if (name === 'make_pictures') return 'make the missing character and place pictures. It uses the graphics card for a while.';
  if (name === 'remake_shots') return `re-make ${Array.isArray(args.shots) && args.shots.length ? `shots ${args.shots.join(', ')}` : 'every shot on the re-make list'}. It uses the graphics card.`;
  // Build order item 2: the sound makers say what they use, and an online one its likely cost.
  if (name === 'narrate') return `narrate a script in ${args.narrator || 'a narrator'}'s voice. It uses the graphics card for a few minutes.`;
  if (name === 'make_voice' || name === 'make_music') {
    const kind = name === 'make_music' ? 'music' : 'voice';
    const choice = String((kind === 'music' ? args.model : args.voice) || '');
    const online = choice && !/^(ace-step|chatterbox):/.test(choice);
    const what = kind === 'music' ? `make ${args.seconds || 30} s of music` : 'speak a line';
    return online ? `${what} online with ${choice.split(':')[0]}. It costs money with your key (up to $${Number(args.allow_spend_usd || 0).toFixed(2)}).` : `${what} on this PC. It uses the graphics card.`;
  }
  if (name === 'cut_multilang_build') return 'build multi-language narration tracks and mix them on this PC. It uses the graphics card.';
  if (name === 'code_short_render') return 'render the approved Code-Drawn Short at 1080x1920 30fps and run two-pass loudness mixing on this PC.';
  if (name === 'music_under_narration_build') return 'render an under-narration orchestral score on this PC and promote music/master.wav.';
  return `use ${name}.`;
};
const chatAsks = new Map();
fn.chatAsks = chatAsks;
let chatSender = null;
const chatEmit = (event) => { if (chatSender && !chatSender.isDestroyed()) chatSender.send('chat-event', event); };
function askInChat(name, args) {
  if (!chatSender || chatSender.isDestroyed()) return Promise.reject(new Error('The person is not at the chat panel, so this was not started.'));
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    chatAsks.set(id, (yes) => (yes ? resolve() : reject(new Error('The person said no, so it was not started.'))));
    chatEmit({ kind: 'ask', id, text: `The AI wants to ${chatWords(name, args)} Allow it?` });
  });
}
ipcMain.handle('chat-answer', (_event, id, yes) => { const done = chatAsks.get(String(id)); chatAsks.delete(String(id)); done?.(!!yes); return true; });
state.ollamaChatPick = null;
async function ollamaChatModel({ fresh = false } = {}) {
  if (!fresh && state.ollamaChatPick && (state.ollamaChatPick.model || state.ollamaChatPick.list?.length > 0) && Date.now() - state.ollamaChatPick.at < 60000) return state.ollamaChatPick.model;
  const { pickChatModel, chatModels } = await import('../film-chat.mjs');
  let model = null;
  let list = [];
  try {
    await (await fn.ollamaService()).ensureRunning({ timeoutMs: 8000, force: fresh }).catch(() => null);
    const tags = await (await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(5000) })).json();
    const shown = await Promise.all((tags?.models || []).slice(0, 40).map(async (m) => {
      try { const info = await (await fetch('http://127.0.0.1:11434/api/show', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m.name, name: m.name }), signal: AbortSignal.timeout(8000) })).json(); return { name: m.name, size: m.size, capabilities: info?.capabilities || [] }; } catch { return { name: m.name, size: m.size, capabilities: [] }; }
    }));
    model = pickChatModel(shown, fn.localWriter());
    list = chatModels(shown);
  } catch {
    model = null;
    list = [];
  }
  state.ollamaChatPick = (model || list.length > 0) ? { model, list, at: Date.now() } : null;
  return model;
}
// GPT and Gemini use the person's own key from Plugins (Gemini also a signed-in Google account). Each request goes through
// the Plugins budget cap like every other paid request.
const apiHeaders = async (provider, url, estimateUsd) => {
  if (provider === 'gemini') {
    const hasKey = fn.plugins().status().providers.find((p) => p.id === 'gemini')?.hasKey;
    if (!hasKey && fn.google().status().connected) return { ...fn.plugins().prepareRequest({ provider: 'gemini-account', url, estimateUsd }), ...await fn.google().credentials() };
  }
  return fn.plugins().prepareRequest({ provider, url, estimateUsd });
};
const apiJson = async (provider, url, body, signal) => {
  const res = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...await apiHeaders(provider, url, body ? 0.01 : 0.000001) }, body: body ? JSON.stringify(body) : undefined, signal: signal || AbortSignal.timeout(120000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${provider === 'openai' ? 'OpenAI' : 'Gemini'} said: ${data?.error?.message || res.status}`);
  return data;
};
const apiModels = {};
async function apiChatModel(provider) {
  if (apiModels[provider] && Date.now() - apiModels[provider].at < 10 * 60000) return apiModels[provider].model;
  const { pickApiModel } = await import('../film-chat.mjs');
  let model = '';
  try {
    const status = fn.plugins().status().providers.find((p) => p.id === provider);
    const ready = status && status.installed && status.enabled && (status.hasKey || (provider === 'gemini' && fn.google().status().connected));
    if (ready) {
      const list = provider === 'openai' ? (await apiJson('openai', 'https://api.openai.com/v1/models')).data?.map((m) => m.id)
        : (await apiJson('gemini', 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200')).models?.filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name);
      model = pickApiModel(provider, list || []);
    }
  } catch { model = ''; }
  apiModels[provider] = { model, at: Date.now() };
  return model;
}
ipcMain.handle('chat-brains', async (_event, options = {}) => {
  const [qwen, gpt, gemini] = await Promise.all([ollamaChatModel({ fresh: !!options?.fresh }), apiChatModel('openai'), apiChatModel('gemini')]);
  // locals: every model on this PC the chat can use, so the menu can offer each one (picking one saves it as the local writer).
  return { claude: !!claudeProgram(), qwen: qwen?.name || '', locals: state.ollamaChatPick?.list || [], gpt, gemini };
});
// Saved chats (History in the chat panel): with the open film, else the open project's _chats folder, else settings.
const chatsDir = () => (filmSelection.root ? path.join(filmSelection.root, '_chats') : projectPlace('_chats') || studioPaths().in('chats'));
const chatStore = () => import('../chat-history.mjs');
ipcMain.handle('chat-history-list', async () => (await chatStore()).listChats(chatsDir()));
ipcMain.handle('chat-history-load', async (_event, id) => (await chatStore()).loadChat(chatsDir(), String(id)));
ipcMain.handle('chat-history-save', async (_event, chat) => (await chatStore()).saveChat(chatsDir(), chat && typeof chat === 'object' ? chat : {}));
ipcMain.handle('chat-history-delete', async (_event, id) => (await chatStore()).deleteChat(chatsDir(), String(id), {
  trashFn: (x) => shell.trashItem(x),
  allowPermanentFallback: false,
}));
ipcMain.handle('chat-history-new-id', async () => (await chatStore()).newChatId());
let chatSceneScope = null;
let chatSceneOnly = false;
let chatStarting = false;
state.chatJob = null;
// { stop() }
ipcMain.handle('chat-stop', () => { state.chatJob?.stop(); chatAsks.forEach((done) => done(false)); chatAsks.clear(); return true; });
// One turn. Claude keeps the conversation itself (sessionId); for Qwen, GPT and Gemini the page passes it back each time.
ipcMain.handle('chat-send', async (event, { brain, text, sessionId = '', history = [], page = '' } = {}) => {
  if (state.chatJob || chatStarting) throw new Error('Wait for the answer, or press Stop.');
  chatStarting = true;
  chatSender = event.sender;
  let stopped = false;
  try {
    const chat = await import('../film-chat.mjs');
    chatSceneOnly = page === '3D Studio';
    chatSceneScope = chatSceneOnly ? (await askFilmBoard('studio3d_context', {}, 'chat', event.sender).catch(() => null))?.sceneId || null : null;
    // The film's project brain (#115) goes into every chat turn, and the panel says how much of it was used.
    let memory = [];
    {
      try {
        const [store, { recall, combineBrains }] = await Promise.all([fn.brainStore(), import('../../src/project-brain.mjs')]);
        memory = recall(combineBrains(await store.readStudioBrain(), await store.readBrain(fn.activeBrainRoot())), page === '3D Studio' ? '3d' : 'all', '', { cap: 200, skipSeeded: true, anyAbout: true }); // the chat may talk about anyone
      } catch { /* the chat works without it */ }
    }
    const system = chat.chatSystem({ page: String(page), film: page === '3D Studio' ? '' : filmSelection.root || '', memory });
    if (memory.length) chatEmit({ kind: 'memory', text: `Project brain used: ${memory.length} item${memory.length === 1 ? '' : 's'}`, list: memory.map((item) => item.text) });
    const chatToken = await agentBridge().openChat();
    if (brain === 'gpt' || brain === 'gemini') {
      const provider = brain === 'gpt' ? 'openai' : 'gemini';
      const model = await apiChatModel(provider);
      if (!model) throw new Error(`${brain === 'gpt' ? 'GPT' : 'Gemini'} is not set up. Open Plugins, install ${brain === 'gpt' ? 'GPT / OpenAI' : 'Gemini / Google'} and add your key.`);
      const controller = new AbortController();
      state.chatJob = { stop: () => { stopped = true; controller.abort(); } };
      const { tools } = await chatTools();
      const kept = await chat.runApiTurn({
        provider, model, system, text: String(text), history: chat.trimHistory(history, 40), tools: tools.filter(tool => tool.name !== 'studio3d_capture' && (!chatSceneOnly || tool.name.startsWith('studio3d_'))),
        call: (body) => (provider === 'openai'
          ? apiJson('openai', 'https://api.openai.com/v1/chat/completions', body, controller.signal)
          : apiJson('gemini', `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, body, controller.signal)),
        runTool: (name, args) => agentTool(name, args, 'chat'), emit: chatEmit, stopped: () => stopped,
      });
      return { history: chat.trimHistory(kept, 40), model, stopped };
    }
    if (brain === 'qwen') {
      const model = await ollamaChatModel({ fresh: !state.ollamaChatPick?.model });
      if (!model) throw new Error('There is no Qwen model in Ollama that can use tools. Start Ollama, or pick Claude Code.');
      const controller = new AbortController();
      state.chatJob = { stop: () => { stopped = true; controller.abort(); } };
      const { tools } = await chatTools();
      const messages = [{ role: 'system', content: system }, ...chat.trimHistory(history, 30), { role: 'user', content: String(text) }];
      const kept = await chat.runOllamaTurn({
        chat: async (body) => { const res = await fetch('http://127.0.0.1:11434/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal }); if (!res.ok) throw new Error(`Ollama said ${res.status}.`); return res.json(); },
        model, messages, tools: tools.filter(tool => tool.name !== 'studio3d_capture' && (!chatSceneOnly || tool.name.startsWith('studio3d_'))), runTool: (name, args) => agentTool(name, args, 'chat'), emit: chatEmit, stopped: () => stopped,
      });
      return { history: chat.trimHistory(kept.filter((m) => m.role !== 'system'), 30), model: model.name, stopped };
    }
    const program = claudeProgram();
    if (!program) throw new Error('Claude Code is not installed on this PC. Install it, or pick local Qwen.');
    const mcpFile = studioPaths().in('chatMcp');
    const node = app.isPackaged ? process.execPath : 'node';
    await fs.promises.writeFile(mcpFile, JSON.stringify(chat.chatMcpConfig({ node, server: agentServer(), dataDir: app.getPath('userData'), electron: app.isPackaged })));
    const child = require('node:child_process').spawn(program, chat.claudeChatArgs({ text: String(text), sessionId: String(sessionId || ''), mcpFile, system, sceneOnly: chatSceneOnly }), { cwd: filmSelection.root || app.getPath('documents'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ANYTHINGO_CHAT_TOKEN: chatToken, ANYTHINGO_CHAT_SCENE_ONLY: chatSceneOnly ? '1' : '', MCP_TOOL_TIMEOUT: '900000' } }); // a tool may wait for the person's Allow
    state.chatJob = { stop: () => { stopped = true; child.kill(); } };
    let rest = ''; let errText = ''; let session = String(sessionId || ''); let failed = '';
    child.stdout.on('data', (chunk) => {
      rest += chunk.toString('utf8');
      const lines = rest.split(/\r?\n/); rest = lines.pop();
      for (const line of lines) for (const ev of chat.readClaudeLine(line)) {
        if (ev.kind === 'session' || ev.kind === 'done') session = ev.sessionId || session;
        if (ev.kind === 'done') failed = ev.error; else if (ev.kind !== 'session') chatEmit(ev);
      }
    });
    child.stderr.on('data', (chunk) => { errText = `${errText}${chunk}`.slice(-2000); });
    const code = await new Promise((resolve) => { child.on('error', () => resolve(-1)); child.on('close', resolve); });
    if (!stopped && (failed || code !== 0)) throw new Error(failed || errText.trim().split('\n').pop() || 'Claude Code stopped.');
    return { sessionId: session, stopped };
  } finally {
    state.chatJob = null;
    chatSceneScope = null;
    chatSceneOnly = false;
    chatStarting = false;
    agentBridge().closeChat();
    chatAsks.forEach((done) => done(false)); chatAsks.clear();
  }
});
}
