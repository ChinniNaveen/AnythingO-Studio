import { expect, test } from '@playwright/test';

test.use({ channel: 'chrome' });

test('cold startup -> open large film -> Story edit & save script draft avoids startup root-reset race and recovers if cleared', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.setViewportSize({ width: 1280, height: 800 });

  await page.addInitScript(() => {
    localStorage.setItem('flows-setup', 'done');
    const FILM_ROOT = 'D:/Films/LargeStartupFilm';
    const LARGE_SHOTS = Array.from({ length: 40 }, (_, i) => ({
      id: `shot-${i + 1}`,
      scene: String(Math.floor(i / 4) + 1),
      number: `${Math.floor(i / 4) + 1}.${(i % 4) + 1}`,
      title: `Shot ${i + 1}`,
      duration: 4,
      camera: 'Medium',
      location: 'Relay Rooftop',
      characters: '',
      action: 'Establishing beat.',
      start: '',
      end: '',
      between: [],
      otherStills: [],
      takes: [],
      audio: [],
      lines: [],
      speakers: [],
      steps: {},
      stage: 'story',
    }));
    const LARGE_SCENES = Array.from({ length: 10 }, (_, i) => ({
      scene: String(i + 1),
      title: `Scene ${i + 1}`,
      description: 'Large startup film scene',
      total: 4,
      seconds: 16,
      pictures: [],
    }));

    window.__trace = {
      projectRootCalls: [],
      filmClearCalls: 0,
      filmReadCalls: [],
      savedScripts: {},
      selectedFilmRoot: null,
      injectClearOnce: true,
    };

    const calls = {
      defaultProjectFolder: async () => 'D:/Projects',
      defaultFlowFolder: async () => 'D:/Flows',
      studioFoldersGet: async () => ({ entries: [], values: {}, defaults: {} }),
      firstRunCheck: async () => ({ ok: true }),
      recentFiles: async () => [],
      recentList: async () => [],
      pluginStatus: async () => ({ providers: [] }),
      onlineJobsPending: async () => [],
      mediaHealthScan: async () => ({ missingCount: 0, externalCount: 0, issues: [] }),
      projectRootSet: async (folder) => {
        window.__trace.projectRootCalls.push(folder || '');
        if (!folder) window.__trace.selectedFilmRoot = null;
        return folder || '';
      },
      filmBoardClear: async () => {
        window.__trace.filmClearCalls += 1;
        window.__trace.selectedFilmRoot = null;
        return true;
      },
      filmBoardChoose: async () => FILM_ROOT,
      filmBoardRead: async (target) => {
        window.__trace.filmReadCalls.push(String(target || ''));
        // Delay slightly like reading a large 40-shot storyboard from disk.
        await new Promise((r) => setTimeout(r, 40));
        window.__trace.selectedFilmRoot = FILM_ROOT;
        return {
          root: FILM_ROOT,
          name: 'LargeStartupFilm',
          shape: 'wide',
          description: 'Large multi-scene test film',
          makers: { h3: 'on', image: 'auto', video: 'h3' },
          cast: [],
          sets: [],
          scenes: LARGE_SCENES,
          shots: LARGE_SHOTS,
          problems: [],
          counts: {},
          steps: {},
          notes: {},
          look: {},
          bible: { characters: {}, locations: {} },
        };
      },
      filmBoardUndoState: async () => ({ undo: 0, redo: 0, undoLabel: '', redoLabel: '' }),
      filmNewWhere: async () => ({ parent: 'D:/Films', inProject: false }),
      executeHttp: async (_id, req) => {
        if (String(req?.url || '').includes('11434/api/tags')) return { models: [] };
        return {
          message: { content: 'SCENE 1: Rooftop Beacon\nMaya lights the lantern.\n' },
        };
      },
      filmBoardSaveScript: async (text) => {
        // Verify that opening the external film did NOT cause App to fire projectRootSet('') or clear the film.
        if (window.__trace.injectClearOnce) {
          // Simulate an unexpected cleared selection once to verify StoryPage auto-re-syncs via filmBoardRead.
          window.__trace.injectClearOnce = false;
          window.__trace.selectedFilmRoot = null;
        }
        if (!window.__trace.selectedFilmRoot) throw new Error('Open a film folder first.');
        const out = `${window.__trace.selectedFilmRoot}/script-draft.md`;
        window.__trace.savedScripts[out] = String(text);
        return out;
      },
    };

    window.desktop = new Proxy(calls, {
      get: (target, key) => {
        if (key in target) return target[key];
        if (typeof key === 'string' && /^on[A-Z]/.test(key)) return () => () => {};
        return async () => null;
      },
    });
  });

  await page.goto('/');
  await page.waitForSelector('.app-shell-header');
  await page.waitForTimeout(100);

  // Cold startup with no film selected must not spam filmBoardClear or projectRootSet('').
  const startupTrace = await page.evaluate(() => ({
    filmClearCalls: window.__trace.filmClearCalls,
    projectRootCalls: window.__trace.projectRootCalls,
  }));
  expect(startupTrace.filmClearCalls).toBe(0);
  expect(startupTrace.projectRootCalls).toEqual([]);

  // Open Films and load the large external film, then immediately switch to Story.
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Films', exact: true }).click();
  await page.getByRole('button', { name: 'Open a film' }).click();
  await expect(page.locator('.board-film')).toContainText('LargeStartupFilm');

  await page.getByRole('tab', { name: 'Story', exact: true }).click();
  await page.getByLabel('Your idea').fill('A storm hits the coastal relay tower.');
  await page.getByRole('button', { name: 'Create script' }).click();

  const reviewBox = page.getByLabel('Review your script');
  await expect(reviewBox).toBeVisible();
  await reviewBox.fill('SCENE 1: Rooftop Beacon\nMaya lights the edited lantern draft.\n');

  await page.getByRole('button', { name: 'Save script and choose scenes' }).click();
  await expect(page.locator('.story-page').getByRole('status')).toContainText('Script saved.');

  const finalTrace = await page.evaluate(() => window.__trace);
  // Untitled project adopts the opened film's folder as projectHome without ever resetting projectRoot to ''.
  expect(finalTrace.projectRootCalls).toEqual(['D:/Films/LargeStartupFilm']);
  expect(finalTrace.filmClearCalls).toBe(0);
  expect(finalTrace.savedScripts['D:/Films/LargeStartupFilm/script-draft.md']).toBe(
    'SCENE 1: Rooftop Beacon\nMaya lights the edited lantern draft.\n',
  );
  expect(errors).toEqual([]);
});
