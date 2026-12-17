import { expect, test } from '@playwright/test';
import { edit, newCut } from '../../src/cut-model.mjs';

test.use({ channel: 'chrome' });

// Valid 1x1 PNG pixels in distinct colours (red for Project A, blue for Project C) so <img> decodes cleanly.
const RED_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const BLUE_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC';
const HERO_PNG_BYTES = Buffer.from(RED_PNG_B64, 'base64');

function buildCutA() {
  const base = newCut({ width: 1920, height: 1080 });
  return edit(base, {
    command: 'addSequence',
    lane: 'video',
    clips: [{ path: 'D:/Projects/The Last Light/06-video/bridge.mp4' }],
  }, {
    media: { 'D:/Projects/The Last Light/06-video/bridge.mp4': { seconds: 5, video: true, audio: true } },
  }).cut;
}

function buildCutC() {
  const base = newCut({ width: 1920, height: 1080 });
  return edit(base, {
    command: 'addSequence',
    lane: 'video',
    clips: [{ path: 'D:/Projects/Harbour/06-video/boats.mp4' }],
  }, {
    media: { 'D:/Projects/Harbour/06-video/boats.mp4': { seconds: 4, video: true, audio: true } },
  }).cut;
}

function makeProjectText({ name, film = '' }) {
  return JSON.stringify({
    app: 'AnythingO Studio',
    kind: 'project',
    version: 1,
    name,
    film,
    active: 0,
    workflows: [{ name: 'Workflow 1', nodes: [], edges: [] }],
    scenes: [],
    edits: [],
  });
}

async function installSwitchMock(page, queueFiles) {
  const projects = {
    'D:/Projects/The Last Light/The Last Light.anythingo': {
      file: 'D:/Projects/The Last Light/The Last Light.anythingo',
      text: makeProjectText({ name: 'The Last Light', film: 'The Last Light.films' }),
    },
    'D:/Projects/testing/testing.anythingo': {
      file: 'D:/Projects/testing/testing.anythingo',
      text: makeProjectText({ name: 'testing', film: '' }),
    },
    'D:/Projects/Harbour/Harbour.anythingo': {
      file: 'D:/Projects/Harbour/Harbour.anythingo',
      text: makeProjectText({ name: 'Harbour', film: 'Harbour.films' }),
    },
  };

  const cutsByRoot = {
    'D:/Projects/The Last Light': {
      film: {
        root: 'D:/Projects/The Last Light',
        name: 'The Last Light',
        shots: [{ number: '1.1', title: 'Bridge', file: 'D:/Projects/The Last Light/06-video/bridge.mp4', picked: true, skip: false }],
      },
      cuts: new Map([
        ['D:/Projects/The Last Light/07-export/The-Last-Light.cut.json', {
          cut: 'The-Last-Light',
          file: 'D:/Projects/The Last Light/07-export/The-Last-Light.cut.json',
          data: buildCutA(),
          changed: 1001,
          frameB64: RED_PNG_B64,
        }],
      ]),
    },
    'D:/Projects/testing': {
      film: { root: '', name: '', shots: [] },
      cuts: new Map(),
    },
    'D:/Projects/Harbour': {
      film: {
        root: 'D:/Projects/Harbour',
        name: 'Harbour',
        shots: [{ number: '2.1', title: 'Boats', file: 'D:/Projects/Harbour/06-video/boats.mp4', picked: true, skip: false }],
      },
      cuts: new Map([
        ['D:/Projects/Harbour/07-export/Harbour.cut.json', {
          cut: 'Harbour',
          file: 'D:/Projects/Harbour/07-export/Harbour.cut.json',
          data: buildCutC(),
          changed: 2001,
          frameB64: BLUE_PNG_B64,
        }],
      ]),
    },
  };

  await page.route('http://127.0.0.1:8188/view*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/png', body: HERO_PNG_BYTES });
  });

  // Serialize Maps cleanly into plain objects for addInitScript.
  const serialRoots = Object.fromEntries(
    Object.entries(cutsByRoot).map(([root, entry]) => [
      root,
      {
        film: entry.film,
        cuts: [...entry.cuts.values()],
      },
    ]),
  );

  await page.addInitScript(({ projects, serialRoots, queueFiles, redPngB64 }) => {
    localStorage.setItem('flows-setup', 'done');
    window.__projRoot = '';
    const queue = [...queueFiles];
    const roots = serialRoots;
    const exportJobs = new Map();

    const findCut = (cutFile) => {
      const entry = roots[window.__projRoot];
      if (!entry) return null;
      return entry.cuts.find((c) => c.file === cutFile) || null;
    };

    const calls = {
      defaultProjectFolder: async () => 'D:/Projects',
      defaultFlowFolder: async () => 'D:/Flows',
      studioFoldersGet: async () => ({ entries: [], values: {}, defaults: {} }),
      firstRunCheck: async () => ({ ok: true }),
      recentFiles: async () => [],
      recentList: async () => [],
      pluginStatus: async () => ({ providers: [] }),
      studioStatus: async () => ({
        tools: [{ id: 'comfy', name: 'ComfyUI', command: 'run.bat', url: 'http://127.0.0.1:8188', running: true }],
      }),
      onlineJobsPending: async () => [],
      h3Licence: async () => ({ agreed: true }),
      confirmSave: async () => 'discard',
      projectRootSet: async (folder) => {
        // Delay slightly to prove CutEditor resynchronizes once main process finishes updating projectRoot.
        await new Promise((r) => setTimeout(r, 40));
        window.__projRoot = folder || '';
        return window.__projRoot;
      },
      projectOpen: async () => {
        const nextFile = queue.shift();
        return nextFile ? projects[nextFile] || null : null;
      },
      projectOpenPath: async (file) => projects[file] || null,
      filmBoardRead: async (rootDir) => {
        const cleanRoot = String(rootDir || '').replace(/[\\/][^\\/]*\.films$/i, '');
        const entry = roots[cleanRoot];
        return entry?.film?.root ? entry.film : { root: '', name: '', shots: [], cast: [], sets: [], scenes: [], notes: {}, look: {} };
      },
      filmBoardClear: async () => true,
      mediaHealthScan: async () => ({ missingCount: 0, externalCount: 0, issues: [] }),
      soundLibrary: async () => ({ folder: 'D:/Sounds', items: [] }),
      brandList: async () => ({ brands: [], activeId: '' }),
      pickFiles: async () => [{ path: 'D:/Projects/The Last Light/media/hero.png', name: 'hero.png' }],
      pictureEditUpload: async () => ({ filename: 'hero-bridge.png', subfolder: 'flows', type: 'input' }),
      cutRun: async (tool, args = {}) => {
        const entry = roots[window.__projRoot] || { film: { root: '', name: '', shots: [] }, cuts: [] };
        if (tool === 'cut_film') return structuredClone(entry.film);
        if (tool === 'cut_list') {
          return {
            cuts: entry.cuts.map((c) => ({
              cut: c.cut,
              file: c.file,
              size: `${c.data.size.w}x${c.data.size.h}`,
              changed: new Date(c.changed).toISOString(),
            })),
          };
        }
        if (tool === 'cut_get') {
          const hit = findCut(args.cut);
          if (!hit) throw new Error('There is no such cut.');
          return { cut: hit.cut, file: hit.file, data: structuredClone(hit.data), changed: hit.changed };
        }
        if (tool === 'cut_changed') {
          const hit = findCut(args.cut);
          return { changed: hit?.changed || 0 };
        }
        if (tool === 'cut_frame') {
          const hit = findCut(args.cut);
          if (!hit) throw new Error('There is no such cut.');
          return { mimeType: 'image/png', image: hit.frameB64 };
        }
        if (tool === 'cut_wave') return { seconds: 5, peaks: [0.2, 0.5, 0.3] };
        if (tool === 'cut_strip') return { seconds: 5, frames: 5, image: redPngB64 };
        if (tool === 'cut_export') {
          const id = `job-${exportJobs.size + 1}`;
          const file = `${String(args.cut || 'out').replace(/\.cut\.json$/, '')}-v001.mp4`;
          const job = { job: id, file, state: 'running', progress: 0 };
          exportJobs.set(id, job);
          return job;
        }
        if (tool === 'cut_export_status') {
          const job = exportJobs.get(args.job);
          if (!job) return { state: 'failed', error: 'missing' };
          return { ...job, state: 'done', progress: 1, took: 0.5 };
        }
        return {};
      },
    };

    window.desktop = new Proxy(calls, {
      get: (target, key) => {
        if (key in target) return target[key];
        if (typeof key === 'string' && /^on[A-Z]/.test(key)) return () => () => {};
        return async () => null;
      },
    });
  }, { projects, serialRoots, queueFiles, redPngB64: RED_PNG_B64 });
}

test('switching projects clears previous Editor preview images/exports and Image & Video state', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.setViewportSize({ width: 1280, height: 800 });
  await installSwitchMock(page, [
    'D:/Projects/The Last Light/The Last Light.anythingo',
    'D:/Projects/testing/testing.anythingo',
    'D:/Projects/The Last Light/The Last Light.anythingo',
    'D:/Projects/Harbour/Harbour.anythingo',
  ]);

  await page.goto('/');
  await page.waitForSelector('.app-shell-header');

  const openNextProject = async () => {
    await page.locator('.file-menu-btn').click();
    await page.getByRole('menuitem', { name: 'Open project…' }).click();
  };

  const nav = page.getByRole('navigation', { name: 'Workspaces' });
  const pill = page.locator('.project-pill-name');

  // 1. Open Project A ("The Last Light"), visit Editor -> cut + red frame image show.
  await openNextProject();
  await expect(pill).toHaveText('The Last Light');

  await nav.getByRole('button', { name: 'Editor', exact: true }).click();
  const cutSelect = page.getByRole('combobox', { name: 'Cut' });
  await expect(cutSelect).toHaveValue(/The-Last-Light\.cut\.json$/);
  const frameImg = page.locator('.cut-screen img');
  await expect(frameImg).toBeVisible();
  await expect(frameImg).toHaveAttribute('src', `data:image/png;base64,${RED_PNG_B64}`);

  // Also load an image into Image & Video while in Project A.
  await nav.getByRole('button', { name: 'Image & Video', exact: true }).click();
  const pe = page.locator('.picture-editor');
  await expect(pe).toBeVisible();
  await pe.getByRole('button', { name: 'Choose a picture' }).click();
  const peImg = pe.locator('.pe-stage img');
  await expect(peImg).toBeVisible();
  await expect(peImg).toHaveAttribute('src', /hero-bridge\.png/);

  // 2. Switch to Project B ("testing", no film and no cuts) -> neither Editor nor Image & Video leaks Project A's image!
  await openNextProject();
  await expect(pill).toHaveText('testing');

  // Opening Image & Video should start completely clean on "Drop a picture here".
  await expect(pe.getByRole('heading', { name: 'Drop a picture here' })).toBeVisible();
  await expect(peImg).toHaveCount(0);

  // Opening Editor on "testing" must show "No cut yet", "Make a cut to start.", and ZERO <img> / <video>.
  await nav.getByRole('button', { name: 'Editor', exact: true }).click();
  await expect(cutSelect).toHaveValue('');
  await expect(page.locator('.cut-screen .cut-empty-stage')).toContainText('Make a cut to start.');
  await expect(frameImg).toHaveCount(0);
  await expect(page.locator('.cut-screen video')).toHaveCount(0);

  // 3. Re-open Project A, trigger Export MP4 so exported video shows, then switch directly to Project C ("Harbour")
  // while Editor stays visible -> Project C's blue frame replaces Project A's exported video & frame!
  await openNextProject();
  await expect(pill).toHaveText('The Last Light');
  await expect(cutSelect).toHaveValue(/The-Last-Light\.cut\.json$/);
  await expect(frameImg).toHaveAttribute('src', `data:image/png;base64,${RED_PNG_B64}`);

  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByLabel('Where is this video going?').getByRole('button', { name: 'Export MP4' }).click();
  await expect(page.getByLabel('Exported video')).toBeVisible();

  await openNextProject();
  await expect(pill).toHaveText('Harbour');
  await expect(page.locator('.cut-screen video')).toHaveCount(0);
  await expect(cutSelect).toHaveValue(/Harbour\.cut\.json$/);
  await expect(frameImg).toBeVisible();
  await expect(frameImg).toHaveAttribute('src', `data:image/png;base64,${BLUE_PNG_B64}`);

  expect(pageErrors).toEqual([]);
});
