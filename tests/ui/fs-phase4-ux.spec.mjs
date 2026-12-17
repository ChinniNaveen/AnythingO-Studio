import { test, expect } from '@playwright/test';

const buildPhase4Mock = () => {
  localStorage.setItem('flows-welcome-seen', '1');
  window.__p4Calls = {
    revealed: [],
    opened: [],
    openFlow: [],
    openScene: [],
    filmStudioOpen: [],
    cleanCache: 0,
    pruneUnpicked: [],
    packageCalls: [],
    packageReveal: 0,
    showFolders: [],
  };

  const assetsData = {
    truncated: false,
    roots: [{ kind: 'project', path: 'D:\\Projects\\Aurora' }, { kind: 'film', path: 'D:\\Projects\\Aurora\\films\\Solstice' }],
    counts: { all: 8, film: 2, workflows: 1, scenes: 2, edits: 1, media: 1, exports: 1 },
    items: [
      {
        id: 'asset:1',
        name: 'shot-1.1-dawn.png',
        relPath: 'films/Solstice/03-stills/shot-1.1-dawn.png',
        path: 'D:\\Projects\\Aurora\\films\\Solstice\\03-stills\\shot-1.1-dawn.png',
        ext: '.png',
        category: 'film',
        categoryLabel: 'Film & Shots',
        bytes: 420000,
        sizeLabel: '410.2 KB',
        mtimeMs: Date.now() - 1000,
        isImage: true,
        isVideo: false,
        isAudio: false,
        openKind: 'external',
        thumbUrl: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="80" height="50"><rect width="80" height="50" fill="%23d4a853"/><circle cx="24" cy="20" r="9" fill="%23fff3c4"/></svg>',
      },
      {
        id: 'asset:2',
        name: 'flows-film-details.json',
        relPath: 'films/Solstice/flows-film-details.json',
        path: 'D:\\Projects\\Aurora\\films\\Solstice\\flows-film-details.json',
        ext: '.json',
        category: 'film',
        categoryLabel: 'Film & Shots',
        bytes: 18400,
        sizeLabel: '18 KB',
        mtimeMs: Date.now() - 2000,
        isImage: false,
        isVideo: false,
        isAudio: false,
        openKind: 'film',
      },
      {
        id: 'asset:3',
        name: 'poster-pipeline.flow',
        relPath: 'flows/poster-pipeline.flow',
        path: 'D:\\Projects\\Aurora\\flows\\poster-pipeline.flow',
        ext: '.flow',
        category: 'workflows',
        categoryLabel: 'Workflows',
        bytes: 9200,
        sizeLabel: '9 KB',
        mtimeMs: Date.now() - 3000,
        isImage: false,
        isVideo: false,
        isAudio: false,
        openKind: 'workflow',
      },
      {
        id: 'asset:4',
        name: 'courtyard.scene',
        relPath: 'scenes/courtyard.scene',
        path: 'D:\\Projects\\Aurora\\scenes\\courtyard.scene',
        ext: '.scene',
        category: 'scenes',
        categoryLabel: '3D Scenes',
        bytes: 31500,
        sizeLabel: '30.8 KB',
        mtimeMs: Date.now() - 4000,
        isImage: false,
        isVideo: false,
        isAudio: false,
        openKind: 'scene',
      },
      {
        id: 'asset:4b',
        name: '11111111-2222-3333-4444-555555555555.scene',
        relPath: 'films/Solstice/3d-scenes/11111111-2222-3333-4444-555555555555.scene',
        path: 'D:\\Projects\\Aurora\\films\\Solstice\\3d-scenes\\11111111-2222-3333-4444-555555555555.scene',
        ext: '.scene',
        category: 'scenes',
        categoryLabel: '3D Scenes',
        bytes: 28400,
        sizeLabel: '27.7 KB',
        mtimeMs: Date.now() - 4500,
        isImage: false,
        isVideo: false,
        isAudio: false,
        openKind: 'scene',
      },
      {
        id: 'asset:5',
        name: 'solstice-rough.cut.json',
        relPath: 'films/Solstice/07-export/solstice-rough.cut.json',
        path: 'D:\\Projects\\Aurora\\films\\Solstice\\07-export\\solstice-rough.cut.json',
        ext: '.json',
        category: 'edits',
        categoryLabel: 'Edits',
        bytes: 14200,
        sizeLabel: '13.9 KB',
        mtimeMs: Date.now() - 5000,
        isImage: false,
        isVideo: false,
        isAudio: false,
        openKind: 'cut',
      },
      {
        id: 'asset:6',
        name: 'key-art-ref.png',
        relPath: 'media/key-art-ref.png',
        path: 'D:\\Projects\\Aurora\\media\\key-art-ref.png',
        ext: '.png',
        category: 'media',
        categoryLabel: 'Media & Outputs',
        bytes: 890000,
        sizeLabel: '869.1 KB',
        mtimeMs: Date.now() - 6000,
        isImage: true,
        isVideo: false,
        isAudio: false,
        openKind: 'external',
        thumbUrl: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="80" height="50"><rect width="80" height="50" fill="%233a6ea5"/><rect x="10" y="28" width="60" height="16" fill="%2374b3ce"/></svg>',
      },
      {
        id: 'asset:7',
        name: 'solstice-master.mp4',
        relPath: 'films/Solstice/07-export/solstice-master.mp4',
        path: 'D:\\Projects\\Aurora\\films\\Solstice\\07-export\\solstice-master.mp4',
        ext: '.mp4',
        category: 'exports',
        categoryLabel: 'Exports',
        bytes: 48200000,
        sizeLabel: '46 MB',
        mtimeMs: Date.now() - 7000,
        isImage: false,
        isVideo: true,
        isAudio: false,
        openKind: 'external',
      },
    ],
  };

  let storageState = {
    totalBytes: 24980000000,
    sizeLabel: '23.3 GB',
    hasProject: true,
    projectRoot: 'D:\\Projects\\Aurora',
    filmRoot: 'D:\\Projects\\Aurora\\films\\Solstice',
    modelsFolder: 'D:\\AnythingO Models',
    safeCache: {
      totalBytes: 685000000,
      sizeLabel: '653.3 MB',
      fileCount: 44,
      items: [
        { key: 'cut-cache', label: 'Video editor preview cache', path: 'D:\\Projects\\Aurora\\films\\Solstice\\.cut-cache', bytes: 420000000, sizeLabel: '400.5 MB', files: 18 },
        { key: 'upgrades', label: 'Downloaded Studio installers', path: 'C:\\Users\\Studio\\AppData\\Roaming\\AnythingOFlow\\upgrades', bytes: 185000000, sizeLabel: '176.4 MB', files: 1 },
        { key: 'comfy-scratch', label: 'Temporary ComfyUI Studio uploads', path: 'D:\\ComfyUI\\input', bytes: 80000000, sizeLabel: '76.3 MB', files: 25 },
      ],
    },
    projectBreakdown: {
      totalBytes: 2450000000,
      sizeLabel: '2.28 GB',
      protectedCount: 28,
      keptFinals: { bytes: 1200000000, sizeLabel: '1.12 GB', count: 28, files: [] },
      intermediates: {
        bytes: 450000000,
        sizeLabel: '429.2 MB',
        count: 6,
        files: [{ path: 'D:\\Projects\\Aurora\\films\\Solstice\\06-video\\1.1-raw.mp4', relPath: '06-video/1.1-raw.mp4', bytes: 450000000, sizeLabel: '429.2 MB', kind: 'intermediate', reason: 'Raw intermediate clip' }],
      },
      unpickedTakes: {
        bytes: 800000000,
        sizeLabel: '762.9 MB',
        count: 9,
        files: [
          { path: 'D:\\Projects\\Aurora\\films\\Solstice\\06-video\\1.1-v1.mp4', relPath: '06-video/1.1-v1.mp4', bytes: 500000000, sizeLabel: '476.8 MB', kind: 'unpicked-take', reason: 'Unpicked take' },
          { path: 'D:\\Projects\\Aurora\\films\\Solstice\\06-video\\1.2-v1.mp4', relPath: '06-video/1.2-v1.mp4', bytes: 300000000, sizeLabel: '286.1 MB', kind: 'unpicked-take', reason: 'Unpicked take' },
        ],
      },
    },
    models: {
      totalBytes: 21845000000,
      sizeLabel: '20.3 GB',
      fileCount: 14,
      sources: [
        { key: 'studio-models', label: 'Studio models folder', path: 'D:\\AnythingO Models', bytes: 15400000000, sizeLabel: '14.3 GB', files: 6 },
        { key: 'comfy-models', label: 'ComfyUI models', path: 'D:\\ComfyUI\\models', bytes: 4200000000, sizeLabel: '3.91 GB', files: 4 },
        { key: 'ollama-models', label: 'Ollama local models', path: 'C:\\Users\\Studio\\.ollama\\models', bytes: 2245000000, sizeLabel: '2.09 GB', files: 4 },
      ],
      recordedPacks: [
        { id: 'wan22', name: 'Wan 2.2 Video', bytes: 15400000000, sizeLabel: '14.3 GB', fileCount: 3, missingCount: 0 },
      ],
    },
  };

  let healthState = {
    ok: [{ refId: 'ok:1', kind: 'frame', label: 'Shot 1.1', storedPath: '03-stills/1.1.png', resolvedPath: 'D:\\Projects\\Aurora\\films\\Solstice\\03-stills\\1.1.png', sourceFile: 'D:\\Projects\\Aurora\\films\\Solstice\\flows-film-details.json' }],
    missing: [
      { refId: 'miss:1', kind: 'video', label: 'Shot 2.1 video', storedPath: 'E:\\OldDrive\\shot-2.1.mp4', resolvedPath: 'E:\\OldDrive\\shot-2.1.mp4', sourceFile: 'D:\\Projects\\Aurora\\films\\Solstice\\flows-film-details.json' },
    ],
    external: [
      { refId: 'ext:1', kind: 'audio', label: 'theme-score.wav', storedPath: 'D:\\MusicVault\\theme-score.wav', resolvedPath: 'D:\\MusicVault\\theme-score.wav', sourceFile: 'D:\\Projects\\Aurora\\films\\Solstice\\07-export\\solstice-rough.cut.json' },
    ],
    brokenCuts: [],
    workspace: {
      projectFile: 'D:\\Projects\\Aurora\\Aurora.anythingo',
      projectRoot: 'D:\\Projects\\Aurora',
      filmRoot: 'D:\\Projects\\Aurora\\films\\Solstice',
      destMediaDir: 'D:\\Projects\\Aurora\\films\\Solstice\\media',
    },
    summary: {
      total: 3,
      okCount: 1,
      missingCount: 1,
      externalCount: 1,
      brokenCutCount: 0,
      hasIssues: true,
      headline: '1 missing file · 1 file lives outside this project',
    },
  };

  window.desktop = {
    recentFiles: async () => (Array.isArray(window.__p4Recent) ? window.__p4Recent : []),
    lastOpenedFlow: async () => null,
    takeOpenedFile: async () => null,
    onFileOpened: () => () => {},
    onCloseRequested: () => () => {},
    onWindowState: () => () => {},
    appAbout: async () => ({
      version: '0.6.249',
      pluginList: '1.0',
      pluginListDate: '2026-11-22',
      ffmpeg: 'Built in',
      platform: 'win32',
      arch: 'x64',
      electron: '35.0.0',
      chromium: '134.0.0',
      node: '22.0.0',
      settings: 'C:\\Users\\Studio\\AppData\\Roaming\\AnythingOFlow',
      films: 'D:\\Projects\\Aurora\\films',
    }),
    appUpgradeCheck: async () => null,
    appUpgradeSource: async () => ({ folder: '' }),
    appSourceCheck: async () => ({ upToDate: true, version: '0.6.249', current: '0.6.249' }),
    cacheStatus: async () => ({ bytes: 185000000, files: 1, parts: [{ key: 'upgrades', what: 'Downloaded Studio installers', bytes: 185000000 }] }),
    cacheEmpty: async () => ({ bytes: 185000000, files: 1, left: 0, after: { bytes: 0, files: 0, parts: [] } }),
    filmOvernightPending: async () => null,
    filmBoardRead: async () => ({ root: 'D:\\Projects\\Aurora\\films\\Solstice', filmName: 'Solstice', shots: [] }),
    studioStatus: async () => ({ tools: [] }),
    pluginStatus: async () => ({ providers: [], budget: { limit: 0, enabled: false, reserved: 0 } }),
    chatgptStatus: async () => ({ connected: false }),
    googleStatus: async () => ({ connected: false }),
    youtubeStatus: async () => ({ channel: null }),
    modelPacksStatus: async () => ({ installing: '', packs: [], computer: {}, online: [] }),
    modelsFolderStatus: async () => ({
      moving: false,
      chosen: { folder: 'D:\\AnythingO Models', chosen: '2026-11-20T00:00:00.000Z', freeBytes: 240e9, files: 6, bytes: 15.4e9 },
      places: [{ root: 'D:\\', folder: 'D:\\AnythingO Models', freeBytes: 240e9, slow: false, disk: 'ssd', suggested: true }],
      comfy: 'using',
      comfyTool: null,
      configFile: 'C:\\Users\\Studio\\AppData\\Roaming\\AnythingOFlow\\comfyui-model-paths.yaml',
    }),
    studioFoldersGet: async () => ({
      roots: [
        { key: 'projects', label: 'Projects', path: 'D:\\Projects', defaultPath: 'D:\\Projects', isCustom: false, freeBytes: 240e9 },
        { key: 'models', label: 'AI Models', path: 'D:\\AnythingO Models', defaultPath: 'D:\\AnythingO Models', isCustom: false, freeBytes: 240e9 },
      ],
    }),
    projectRootSet: async () => true,
    showFolder: async (folder) => { window.__p4Calls.showFolders.push(folder); return ''; },
    openFile: async (filePath) => { window.__p4Calls.opened.push(filePath); return true; },
    openFlowPath: async (filePath) => {
      window.__p4Calls.openFlow.push(filePath);
      return JSON.stringify({ app: 'Flows', version: 1, name: 'Poster Pipeline', nodes: [], edges: [] });
    },
    openScenePath: async (filePath) => {
      window.__p4Calls.openScene.push(filePath);
      return { file: filePath, text: JSON.stringify({ name: 'Courtyard', actors: [] }) };
    },
    filmStudioOpen: async (root, scene) => {
      window.__p4Calls.filmStudioOpen.push({ root, scene });
      return {
        link: {
          filmId: 'film-solstice',
          sceneId: scene?.sceneId,
          sceneKey: '1',
          filmName: 'Solstice',
          sceneName: 'Linked Alley',
          root,
          references: [],
          assets: { cast: [], sets: [] },
        },
        plan: {
          id: scene?.sceneId,
          title: 'Linked Alley',
          description: '',
          location: 'Alley',
          style: '',
          setting: 'street',
          timeOfDay: 'dusk',
          mood: 'cinematic',
          aspect: '16:9',
          characters: [],
          props: [],
          lights: [],
          shots: [{ id: 'shot-1', title: 'Opening', action: '', prompt: '', duration: 3, camera: 'wide', movement: 'static', approval: 'draft' }],
        },
        saved: true,
        warning: '',
      };
    },
    sceneSettings: async () => ({}),
    filmStudioAssets: async () => ({ cast: [], sets: [] }),
    cutRun: async (name) => {
      if (name === 'cut_list') return { cuts: [] };
      if (name === 'cut_open') return { cut: { name: 'Assembly', fps: 24, width: 1920, height: 1080, items: [], audio: [], titles: [], tracks: [] }, file: '' };
      return {};
    },
    projectOpenPath: async (filePath) => ({
      file: filePath,
      text: JSON.stringify({ name: 'Aurora', workflows: [{ name: 'Main', nodes: [], edges: [] }] }),
    }),
    mediaHealthScan: async () => JSON.parse(JSON.stringify(healthState)),
    restorePointsList: async () => ({ groups: [] }),
    projectAssetsList: async (opts = {}) => {
      const q = String(opts?.query || '').trim().toLowerCase();
      if (!q) return JSON.parse(JSON.stringify(assetsData));
      const items = assetsData.items.filter((i) => i.name.toLowerCase().includes(q) || i.relPath.toLowerCase().includes(q));
      const counts = { all: items.length, film: 0, workflows: 0, scenes: 0, edits: 0, media: 0, exports: 0 };
      for (const it of items) counts[it.category] = (counts[it.category] || 0) + 1;
      return { ...assetsData, items, counts };
    },
    projectAssetsReveal: async (filePath) => {
      window.__p4Calls.revealed.push(filePath);
      return true;
    },
    storageAnalyze: async () => JSON.parse(JSON.stringify(storageState)),
    storageCleanCache: async () => {
      window.__p4Calls.cleanCache += 1;
      const freedBytes = storageState.safeCache.totalBytes;
      storageState = {
        ...storageState,
        totalBytes: storageState.totalBytes - freedBytes,
        safeCache: { totalBytes: 0, sizeLabel: '0 B', fileCount: 0, items: [] },
      };
      return { freedBytes, sizeLabel: '653.3 MB', filesRemoved: 44, left: 0, analysis: JSON.parse(JSON.stringify(storageState)) };
    },
    storagePruneUnpicked: async (req = {}) => {
      window.__p4Calls.pruneUnpicked.push(req);
      const freedBytes = storageState.projectBreakdown.unpickedTakes.bytes;
      const trashedCount = storageState.projectBreakdown.unpickedTakes.count;
      storageState = {
        ...storageState,
        totalBytes: storageState.totalBytes - freedBytes,
        projectBreakdown: {
          ...storageState.projectBreakdown,
          totalBytes: storageState.projectBreakdown.totalBytes - freedBytes,
          sizeLabel: '1.54 GB',
          unpickedTakes: { bytes: 0, sizeLabel: '0 B', count: 0, files: [] },
        },
      };
      return { freedBytes, sizeLabel: '762.9 MB', trashedCount, skipped: [], analysis: JSON.parse(JSON.stringify(storageState)) };
    },
    projectPackage: async (req = {}) => {
      window.__p4Calls.packageCalls.push(req);
      const ext = req.zip ? '.zip' : '';
      return {
        canceled: false,
        destPath: `D:\\Exports\\Aurora-${req.mode || 'clean'}${ext}`,
        mode: req.mode || 'clean',
        zip: !!req.zip,
        filesCopied: req.mode === 'full' ? 42 : 29,
        externalCollected: 1,
        skippedCount: req.mode === 'full' ? 0 : 15,
        skippedBytes: req.mode === 'full' ? 0 : 1250000000,
        totalBytes: req.mode === 'full' ? 2450000000 : 1200000000,
        sizeLabel: req.mode === 'full' ? '2.28 GB' : '1.12 GB',
        missingFiles: [],
      };
    },
    projectPackageReveal: async () => {
      window.__p4Calls.packageReveal += 1;
      return true;
    },
  };
};

test.describe('Phase 4: Project Drawer, Storage Manager & Package Project UX', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(buildPhase4Mock);
    await page.setViewportSize({ width: 1400, height: 860 });
    await page.goto('/');
    await page.waitForSelector('.app-shell-header');
  });

  test('Unified Project & Asset Drawer opens via Project Pill and Ctrl+B, filters, stays below header, and ignores Ctrl+B in inputs', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // Open via Project Pill popover
    await page.locator('.project-pill').click();
    await page.getByRole('menuitem', { name: /^Project files/i }).click();

    const drawer = page.locator('.project-files-drawer');
    await expect(drawer).toBeVisible();

    // Verify drawer sits below header, has z-index < 110, AND File menu paints ON TOP of the open drawer
    const geometry = await page.evaluate(() => {
      const hdr = document.querySelector('.app-shell-header').getBoundingClientRect();
      const drw = document.querySelector('.project-files-drawer');
      const rect = drw.getBoundingClientRect();
      const z = Number(getComputedStyle(drw).zIndex) || 0;
      return { headerBottom: hdr.bottom, drawerTop: rect.top, zIndex: z };
    });
    expect(geometry.drawerTop).toBeGreaterThanOrEqual(geometry.headerBottom - 1);
    expect(geometry.zIndex).toBeLessThan(110);

    await page.locator('.file-menu-btn').click();
    const menuHit = await page.evaluate(() => {
      const menu = document.querySelector('.file-menu .menu-list[role="menu"]');
      const item = menu?.querySelector('[role="menuitem"]');
      if (!menu || !item) return { ok: false };
      const r = item.getBoundingClientRect();
      const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { ok: !!topEl?.closest('[role="menu"]') };
    });
    expect(menuHit.ok).toBe(true);
    await page.locator('.file-menu-btn').click();

    // All 8 items visible with thumbnails and draggable support
    await expect(drawer.locator('.pf-row')).toHaveCount(8);
    await expect(drawer.locator('.pf-thumb img').first()).toBeVisible();
    await expect(drawer.locator('.pf-row').first()).toHaveAttribute('draggable', 'true');

    // Opening a film-linked 3D scene (<film>/3d-scenes/<uuid>.scene) preserves its film storyboard link via filmStudioOpen
    await drawer.getByRole('tab', { name: /3D Scenes/i }).click();
    await expect(drawer.locator('.pf-row')).toHaveCount(2);
    await drawer.locator('.pf-row', { hasText: '11111111-2222-3333-4444-555555555555.scene' }).getByRole('button', { name: /^Open$/i }).click();
    const linkedCalls = await page.evaluate(() => window.__p4Calls.filmStudioOpen);
    expect(linkedCalls).toEqual([{ root: 'D:\\Projects\\Aurora\\films\\Solstice', scene: { sceneId: '11111111-2222-3333-4444-555555555555' } }]);

    // Plain-word category tabs work
    await drawer.getByRole('tab', { name: /Film & Shots/i }).click();
    await expect(drawer.locator('.pf-row')).toHaveCount(2);
    await drawer.getByRole('tab', { name: /Exports/i }).click();
    await expect(drawer.locator('.pf-row')).toHaveCount(1);
    await expect(drawer.locator('.pf-name', { hasText: 'solstice-master.mp4' })).toBeVisible();

    // Instant search works & Ctrl+B inside search input must NOT close drawer
    await drawer.getByRole('tab', { name: /^All/i }).click();
    const search = drawer.getByPlaceholder(/Search project files/i);
    await search.fill('courtyard');
    await expect(drawer.locator('.pf-row')).toHaveCount(1);
    await search.press('Control+b');
    await expect(drawer).toBeVisible();

    // Show in folder triggers secure IPC
    await drawer.locator('.pf-row').first().getByRole('button', { name: /Show in folder/i }).click();
    const revealed = await page.evaluate(() => window.__p4Calls.revealed);
    expect(revealed).toEqual(['D:\\Projects\\Aurora\\scenes\\courtyard.scene']);

    // Escape closes drawer, Ctrl+B toggles it open and closed again
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await page.keyboard.press('Control+b');
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Control+b');
    await expect(drawer).toBeHidden();

    expect(errors).toEqual([]);
  });

  test('Tiered Storage & Cleanup Manager cleans Tier 1 cache, recycles Tier 2 unpicked takes, and jumps to Models folder', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // Open from Settings -> Storage & cleanup
    await page.locator('.settings-btn').click();
    await page.getByRole('button', { name: /Storage & cleanup/i }).click();

    const modal = page.locator('.sm-modal');
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('heading', { name: 'Safe Cache' })).toBeVisible();
    await expect(modal.getByRole('heading', { name: 'Project & Film Space' })).toBeVisible();
    await expect(modal.getByRole('heading', { name: 'AI Models' })).toBeVisible();

    // Tier 1: Clean safe cache
    await modal.getByRole('button', { name: /Clean safe cache/i }).click();
    await expect(modal.getByText(/653\.3 MB freed/i)).toBeVisible();
    expect(await page.evaluate(() => window.__p4Calls.cleanCache)).toBe(1);

    // Tier 2: Move unpicked takes to Recycle Bin
    await expect(modal.getByText(/Protected \/ Kept/i)).toBeVisible();
    await modal.getByRole('button', { name: /Move unpicked takes to Recycle Bin/i }).click();
    await expect(modal.getByText(/762\.9 MB moved to Recycle Bin/i)).toBeVisible();
    expect(await page.evaluate(() => window.__p4Calls.pruneUnpicked.length)).toBe(1);

    // Tier 3: Models folder shortcut opens Plugins -> Where models go
    await expect(modal.getByText('Ollama local models')).toBeVisible();
    await modal.getByRole('button', { name: /Models folder/i }).click();
    await expect(modal).toBeHidden();
    await expect(page.getByRole('heading', { name: /Where models go/i })).toBeVisible();

    // Also reachable from About -> This copy -> Storage & cleanup
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /About AnythingO Studio/i }).click();
    await page.getByRole('button', { name: /This copy/i }).click();
    await page.getByRole('button', { name: /Storage & cleanup/i }).click();
    await expect(page.locator('.sm-modal')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('File -> Package project modal shows missing-file pre-check, switches modes, packages cleanly, and opens Media Health via Fix files', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.locator('.file-menu-btn').click();
    await page.getByRole('menuitem', { name: /Package project/i }).click();

    const modal = page.locator('.pk-modal');
    await expect(modal).toBeVisible();

    // Missing/external pre-check banner shown with Fix files shortcut
    await expect(modal.getByText(/1 missing file/i)).toBeVisible();
    await expect(modal.getByText(/1 external file/i)).toBeVisible();

    // Choose Full backup + Single .zip archive and package
    await modal.getByRole('radio', { name: /Full backup/i }).click();
    await modal.getByRole('radio', { name: /Single \.zip archive/i }).click();
    await modal.getByRole('button', { name: /Package project/i }).click();

    await expect(modal.getByText(/Package ready/i)).toBeVisible();
    await expect(modal.getByText(/Aurora-full\.zip/i)).toBeVisible();

    const calls = await page.evaluate(() => window.__p4Calls.packageCalls);
    expect(calls).toEqual([{ mode: 'full', zip: true }]);

    // Show in folder uses projectPackageReveal (so .zip archives highlight in Explorer instead of failing isDirectory)
    await modal.getByRole('button', { name: /Show in folder/i }).click();
    expect(await page.evaluate(() => window.__p4Calls.packageReveal)).toBe(1);

    // Fix files button opens Media Health modal
    await modal.getByRole('button', { name: /Fix files/i }).click();
    await expect(modal).toBeHidden();
    await expect(page.locator('.mh-modal')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('Phase 4 surfaces render cleanly in Light & Dark modes across Studio styles with zero errors', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // Switch to Light + Pencil
    await page.locator('.settings-btn').click();
    await page.getByRole('button', { name: /^Light$/i }).click();
    await page.getByRole('button', { name: /^Pencil$/i }).click();
    await page.keyboard.press('Escape');

    // Open Drawer in Pencil Light
    await page.keyboard.press('Control+b');
    await expect(page.locator('.project-files-drawer')).toBeVisible();
    await page.keyboard.press('Escape');

    // Open Storage Manager in Pencil Light
    await page.locator('.settings-btn').click();
    await page.getByRole('button', { name: /Storage & cleanup/i }).click();
    await expect(page.locator('.sm-modal')).toBeVisible();
    await page.keyboard.press('Escape');

    // Open Package Project in Oil & Paint Dark
    await page.locator('.settings-btn').click();
    await page.getByRole('button', { name: /^Dark$/i }).click();
    await page.getByRole('button', { name: /Oil & Paint/i }).click();
    await page.keyboard.press('Escape');

    await page.locator('.project-pill').click();
    await page.getByRole('menuitem', { name: /Package project/i }).click();
    await expect(page.locator('.pk-modal')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('Viewport scroll lock at 1280x720 on Editor (Anime Dark) with 12 recent items keeps header pinned and all menus/modals inside viewport', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      window.__p4Recent = Array.from({ length: 12 }, (_, idx) => ({
        path: `D:\\Projects\\Demo${idx + 1}\\Demo${idx + 1}.${idx % 4 === 0 ? 'anythingo' : idx % 4 === 1 ? 'films' : idx % 4 === 2 ? 'scene' : 'flow'}`,
        name: `Project Demo ${idx + 1}`,
        folder: `D:\\Projects\\Demo${idx + 1}`,
        kind: idx % 4 === 0 ? 'project' : idx % 4 === 1 ? 'film' : idx % 4 === 2 ? 'scene' : 'workflow',
        missing: idx === 2 || idx === 7,
      }));
    });

    // Switch to Anime Dark and open Editor workspace
    await page.locator('.settings-btn').click();
    await page.getByRole('button', { name: /^Dark$/i }).click();
    await page.getByRole('button', { name: /^Anime$/i }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Editor$/i }).click();

    const assertNoOuterScroll = async (label) => {
      const metrics = await page.evaluate(() => ({
        scrollH: document.documentElement.scrollHeight,
        innerH: window.innerHeight,
        scrollY: window.scrollY,
        headerY: document.querySelector('.app-shell-header')?.getBoundingClientRect()?.y ?? -1,
      }));
      expect(metrics.scrollH, `${label}: scrollHeight <= innerHeight`).toBeLessThanOrEqual(metrics.innerH);
      expect(metrics.scrollY, `${label}: window.scrollY === 0`).toBe(0);
      expect(Math.round(metrics.headerY), `${label}: header pinned at y === 0`).toBe(0);
    };

    // 1) File menu with 12 recent items (including 2 missing items) stays strictly inside 720px
    await page.locator('.file-menu-btn').click();
    const fileMenu = page.locator('.file-menu .menu-list');
    await expect(fileMenu).toBeVisible();
    const fileBox = await fileMenu.boundingBox();
    expect(fileBox.y + fileBox.height).toBeLessThanOrEqual(720);

    // Recent list scrolls internally without moving the outer window or header
    const recentScroll = page.locator('.file-menu-recent-scroll');
    await expect(recentScroll).toBeVisible();
    const recentMetrics = await recentScroll.evaluate((el) => ({
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    }));
    expect(recentMetrics.clientHeight).toBeLessThanOrEqual(212);
    expect(recentMetrics.scrollHeight).toBeGreaterThan(recentMetrics.clientHeight);

    await page.mouse.move(fileBox.x + fileBox.width / 2, fileBox.y + fileBox.height / 2);
    await page.mouse.wheel(0, 800);
    await assertNoOuterScroll('File menu after wheel scroll');
    await page.locator('.file-menu-btn').click();

    // 2) Project Pill menu fits inside 720px with zero outer scroll
    await page.locator('.project-pill').click();
    const pillBox = await page.locator('.project-pill-menu').boundingBox();
    expect(pillBox.y + pillBox.height).toBeLessThanOrEqual(720);
    await assertNoOuterScroll('Project Pill menu');
    await page.locator('.project-pill').click();

    // 3) Settings menu fits inside 720px with zero outer scroll
    await page.locator('.settings-btn').click();
    const settingsBox = await page.locator('.save-settings-menu').boundingBox();
    expect(settingsBox.y + settingsBox.height).toBeLessThanOrEqual(720);
    await assertNoOuterScroll('Settings menu');

    // 4) Phase 2/3/4 modals and Project files drawer fit cleanly inside 720px with zero outer scroll
    await page.getByRole('button', { name: /Storage & cleanup/i }).click();
    await expect(page.locator('.sm-modal')).toBeVisible();
    const smBox = await page.locator('.sm-modal').boundingBox();
    expect(smBox.y + smBox.height).toBeLessThanOrEqual(720);
    await assertNoOuterScroll('StorageManagerModal');
    await page.keyboard.press('Escape');

    await page.locator('.file-menu-btn').click();
    await page.getByRole('menuitem', { name: /Package project/i }).click();
    await expect(page.locator('.pk-modal')).toBeVisible();
    const pkBox = await page.locator('.pk-modal').boundingBox();
    expect(pkBox.y + pkBox.height).toBeLessThanOrEqual(720);
    await assertNoOuterScroll('PackageProjectModal');
    await page.keyboard.press('Escape');

    await page.keyboard.press('Control+b');
    await expect(page.locator('.project-files-drawer')).toBeVisible();
    await assertNoOuterScroll('ProjectFilesDrawer');
    await page.keyboard.press('Escape');

    // 5) Switching across all 7 main tabs keeps zero outer scroll at 1280x720
    for (const tabLabel of ['Make', 'Steps', 'Image & Video', 'Films', '3D Studio', 'Sound', 'Editor']) {
      await page.locator('.workspace-tabs').getByRole('button', { name: tabLabel, exact: true }).click();
      await assertNoOuterScroll(`Tab ${tabLabel}`);
    }

    // 6) Single-row header at 1280x720 has ZERO overlap across all 5 styles (header-left <= workspace-tabs <= header-right)
    for (const styleName of ['Anime', 'Pencil', 'Oil & Paint', 'Classic', 'Sunset']) {
      await page.locator('.settings-btn').click();
      await page.getByRole('button', { name: new RegExp(`^${styleName.replace('&', '\\&')}$`, 'i') }).click();
      await page.keyboard.press('Escape');
      const headerBoxes = await page.evaluate(() => {
        const left = document.querySelector('.app-shell-header .header-left')?.getBoundingClientRect();
        const tabs = document.querySelector('.app-shell-header .workspace-tabs')?.getBoundingClientRect();
        const right = document.querySelector('.app-shell-header .header-right')?.getBoundingClientRect();
        const editorTab = Array.from(document.querySelectorAll('.app-shell-header .workspace-tab')).pop()?.getBoundingClientRect();
        return {
          leftRight: left?.right ?? 0,
          tabsLeft: tabs?.left ?? 0,
          tabsRight: tabs?.right ?? 0,
          rightLeft: right?.left ?? 0,
          rightRight: right?.right ?? 0,
          editorRight: editorTab?.right ?? 0,
        };
      });
      expect(headerBoxes.leftRight, `${styleName}: header-left does not overlap workspace-tabs`).toBeLessThanOrEqual(headerBoxes.tabsLeft + 0.5);
      expect(headerBoxes.tabsRight, `${styleName}: workspace-tabs does not overlap header-right`).toBeLessThanOrEqual(headerBoxes.rightLeft + 0.5);
      expect(headerBoxes.editorRight, `${styleName}: Editor tab is not clipped`).toBeLessThanOrEqual(headerBoxes.rightLeft + 0.5);
      expect(headerBoxes.rightRight, `${styleName}: header-right fits inside 1280px`).toBeLessThanOrEqual(1280);
    }

    expect(errors).toEqual([]);
  });
});
