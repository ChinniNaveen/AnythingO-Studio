// AnythingO Studio Main-Process IPC Domain: Multi-Language Audio Tracks, Code-Drawn Shorts Runner & Under-Narration Score Preset (0.6.293).
// Connects renderer IPC handlers and MCP agent tools to:
//   - electron/multilang-runner.mjs (cut_multilang_build, cut_multilang_verify)
//   - electron/code-short-runner.mjs (code_short_preview, code_short_render, code_short_verify)
//   - electron/under-narration-runner.mjs (music_under_narration_build)

export const MULTILANG_CODESHORTS_TOOL_NAMES = Object.freeze([
  'cut_multilang_build',
  'cut_multilang_verify',
  'code_short_preview',
  'code_short_render',
  'code_short_verify',
  'music_under_narration_build',
]);

export function registerMultilangCodeShortsIpc(ctx) {
  const {
    ipcMain, path,
    studioPaths, registerAuthorizedMediaRoot,
    filmSelection, state, fn,
  } = ctx;

  const activeProjectDir = () => filmSelection.root || state.projectRoot || '';

  // Share Studio's single-GPU queue when available so Maya 2 / VC / Wav2Vec2 never collide with ComfyUI or other GPU jobs.
  const onGpu = (work) => {
    const base = state.sceneQueue || Promise.resolve();
    const queued = base.then(work);
    state.sceneQueue = fn.filmJob ? fn.filmJob(queued).catch(() => {}) : queued.catch(() => {});
    return queued;
  };

  const authorizeDirs = (...dirs) => {
    for (const dir of dirs) {
      if (typeof dir === 'string' && dir.trim()) registerAuthorizedMediaRoot?.(dir);
    }
  };

  const getFfmpegPath = async () => (typeof fn.filmFfmpeg === 'function' ? fn.filmFfmpeg() : '');

  async function buildMultilangHandlers() {
    const { createMultilangMcpHandlers } = await import('../multilang-runner.mjs');
    const ffmpegPath = await getFfmpegPath().catch(() => '');
    return createMultilangMcpHandlers({
      filmRoot: activeProjectDir,
      ffmpeg: ffmpegPath || null,
      onGpu,
      getToolChoices: () => (typeof fn.readToolChoices === 'function' ? fn.readToolChoices() : {}),
    });
  }

  async function buildCodeShortHandlers() {
    const { createCodeShortToolHandlers } = await import('../code-short-runner.mjs');
    const { fontFinder } = await import('../cut-render.mjs');
    const [ffmpegPath, fontFile] = await Promise.all([
      getFfmpegPath().catch(() => ''),
      fontFinder().catch(() => null),
    ]);
    return createCodeShortToolHandlers({
      ffmpeg: ffmpegPath || undefined,
      fontFile: fontFile || undefined,
      onGpu,
    });
  }

  async function buildUnderNarrationHandler() {
    const { createMusicUnderNarrationToolHandler } = await import('../under-narration-runner.mjs');
    return createMusicUnderNarrationToolHandler({
      getProjectDir: activeProjectDir,
      getSkillBase: () => studioPaths().in('musicSkill'),
    });
  }

  const runTool = async (name, args = {}) => {
    const payload = args && typeof args === 'object' ? args : {};
    if (name === 'cut_multilang_build' || name === 'cut_multilang_verify') {
      const handlers = await buildMultilangHandlers();
      const res = await handlers[name](payload);
      authorizeDirs(res?.projectDir, res?.languagesDir);
      return res;
    }
    if (name === 'code_short_preview' || name === 'code_short_render' || name === 'code_short_verify') {
      const handlers = await buildCodeShortHandlers();
      const res = await handlers[name](payload);
      authorizeDirs(res?.sceneDir, res?.outputDir, res?.workDir, res?.file ? path.dirname(res.file) : '');
      return res;
    }
    if (name === 'music_under_narration_build') {
      const handler = await buildUnderNarrationHandler();
      const res = await handler.handle(payload);
      authorizeDirs(res?.masterPath ? path.dirname(res.masterPath) : '', payload.projectDir || activeProjectDir());
      return res;
    }
    throw new Error(`Unknown multi-language / code-short tool: ${name}`);
  };

  fn.MULTILANG_CODESHORTS_TOOL_SET = new Set(MULTILANG_CODESHORTS_TOOL_NAMES);
  fn.runMultilangCodeShortsTool = runTool;

  // Renderer IPC channels (exposed on window.desktop via electron/preload.cjs)
  ipcMain.handle('multilang-build', (_event, opts) => runTool('cut_multilang_build', opts));
  ipcMain.handle('multilang-verify', (_event, opts) => runTool('cut_multilang_verify', opts));
  ipcMain.handle('code-short-preview', (_event, opts) => runTool('code_short_preview', { includeInlineImages: false, ...(opts || {}) }));
  ipcMain.handle('code-short-render', (_event, opts) => runTool('code_short_render', opts));
  ipcMain.handle('code-short-verify', (_event, opts) => runTool('code_short_verify', opts));
  ipcMain.handle('music-under-narration-build', (_event, opts) => runTool('music_under_narration_build', opts));
}
