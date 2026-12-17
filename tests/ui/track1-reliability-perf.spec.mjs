import { test, expect } from '@playwright/test';

test('SimpleView resets typed answers when switching between Make cards', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');

  // Open "A voice" card and type text
  await page.getByRole('button', { name: /A voice/i }).click();
  const voiceBox = page.locator('.simple-form textarea, .simple-form input[type="text"]').first();
  await expect(voiceBox).toBeVisible();
  await voiceBox.fill('Hello from voice card');
  await expect(voiceBox).toHaveValue('Hello from voice card');

  // Go Back and open "Ask or write with AI" (which also uses field key "text")
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: /Ask or write with AI/i }).click();
  const askBox = page.locator('.simple-form textarea, .simple-form input[type="text"]').first();
  await expect(askBox).toBeVisible();
  await expect(askBox).toHaveValue('');
});

test('hidden MovieEditor does not initialize on startup and pauses NewFilm 4 s pluginStatus polling when hidden', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => {
    window.__pluginCalls = 0;
    window.desktop = {
      pluginStatus: async () => { window.__pluginCalls += 1; return { providers: [] }; },
      recentFiles: async () => [],
      filmOvernightPending: async () => null,
      filmNewWhere: async () => ({ parent: 'C:\\Films', inProject: false }),
      filmBoardClear: async () => true,
      executeHttp: async () => { throw new Error('offline'); },
      studioStatus: async () => ({ tools: [] }),
      onCloseRequested: () => () => {},
      onWindowState: () => () => {},
      onFileOpened: () => () => {},
      onAgentCommand: () => () => {},
      takeOpenedFile: async () => '',
      appAbout: async () => ({ version: '0.6.252' }),
      appUpgradeCheck: async () => null,
      appSourceCheck: async () => null,
      firstRunCheck: async () => null,
    };
  });

  await page.goto('/');
  await page.waitForTimeout(400);
  // Hidden FilmBoard / NewFilm must NOT mount on startup!
  const beforeFilms = await page.evaluate(() => window.__pluginCalls);
  expect(beforeFilms).toBe(0);

  // Open Films -> NewFilm mounts and checks pluginStatus
  const nav = page.getByRole('navigation', { name: 'Workspaces' });
  await nav.getByRole('button', { name: 'Films', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__pluginCalls)).toBeGreaterThan(0);

  // Switch away to Make -> polling pauses while hidden (zero calls across > 4.6 s)
  await nav.getByRole('button', { name: 'Make', exact: true }).click();
  await page.waitForTimeout(250);
  const afterHide = await page.evaluate(() => window.__pluginCalls);
  await page.waitForTimeout(4700);
  const afterWait = await page.evaluate(() => window.__pluginCalls);
  expect(afterWait).toBe(afterHide);
});

test('VideoMaker exposes local Stop wired to pageVideoStop and surfaces real preflight/GPU errors', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => {
    window.__videoStops = [];
    window.__comfyRunning = true;
    window.__preflightError = '';
    const objectInfo = {
      LoadImage: { input: { required: {} } },
      CLIPTextEncode: { input: { required: {} } },
      UNETLoader: { input: { required: {} } },
      UnetLoaderGGUF: { input: { required: {} } },
      CLIPLoader: { input: { required: {} } },
      VAELoader: { input: { required: {} } },
      LoraLoaderModelOnly: { input: { required: {} } },
      ModelSamplingSD3: { input: { required: {} } },
      WanImageToVideo: { input: { required: {} } },
      KSamplerAdvanced: { input: { required: {} } },
      VAEDecode: { input: { required: {} } },
      CreateVideo: { input: { required: {} } },
      SaveVideo: { input: { required: {} } },
    };
    window.desktop = {
      pluginStatus: async () => ({ providers: [] }),
      h3Licence: async () => ({ agreed: false }),
      recentFiles: async () => [],
      filmOvernightPending: async () => null,
      pickFiles: async () => [{ name: 'frame.png', path: 'C:\\tmp\\frame.png', size: 128 }],
      pictureEditUpload: async () => ({ name: 'frame.png', subfolder: '', type: 'input' }),
      studioStatus: async () => ({
        tools: [{ id: 'comfy', name: 'ComfyUI', url: 'http://127.0.0.1:8188/', command: 'python.exe', running: window.__comfyRunning }],
      }),
      studioStart: async () => {
        if (window.__preflightError) throw new Error(window.__preflightError);
        window.__comfyRunning = true;
        return { tools: [{ id: 'comfy', name: 'ComfyUI', url: 'http://127.0.0.1:8188/', command: 'python.exe', running: true }] };
      },
      brainRead: async () => ({ studio: [], film: [] }),
      executeHttp: async (_id, cfg) => {
        if (cfg.url.includes('/history?max_items=')) return {};
        if (cfg.url.endsWith('/object_info')) return objectInfo;
        if (cfg.url.endsWith('/prompt')) return { prompt_id: 'wan-job-123' };
        if (cfg.url.includes('/history/wan-job-123')) return {};
        return {};
      },
      cancelHttp: async () => true,
      comfyProgress: async () => 'Sampling (25%)',
      pageVideoStop: async (opts) => { window.__videoStops.push(opts); return true; },
      onCloseRequested: () => () => {},
      onWindowState: () => () => {},
      onFileOpened: () => () => {},
      onAgentCommand: () => () => {},
      takeOpenedFile: async () => '',
      appAbout: async () => ({ version: '0.6.252' }),
      appUpgradeCheck: async () => null,
      appSourceCheck: async () => null,
      firstRunCheck: async () => null,
    };
  });

  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Workspaces' });
  await nav.getByRole('button', { name: 'Image & Video', exact: true }).click();
  const editor = page.locator('.picture-editor');
  await editor.getByRole('button', { name: 'Choose a picture', exact: true }).click();
  await editor.getByRole('tab', { name: 'Video', exact: true }).click();

  const promptBox = editor.getByLabel('Movement and action');
  await promptBox.fill('Gentle rain falls over the street.');

  // 1. Local Wan render shows Stop button and wires to desktop.pageVideoStop({ local: true, promptId })
  await editor.getByRole('button', { name: 'Generate video', exact: true }).click();
  const stopBtn = editor.getByRole('button', { name: 'Stop', exact: true });
  await expect(stopBtn).toBeVisible();
  await expect(editor.getByText(/Video queued|Sampling/)).toBeVisible();
  await stopBtn.click();
  await expect(editor.getByText('Video generation stopped.')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__videoStops)).toEqual([{ local: true, promptId: 'wan-job-123' }]);

  // 2. Real preflight / GPU busy error is surfaced instead of swallowed into generic fallback
  await page.evaluate(() => {
    window.__comfyRunning = false;
    window.__preflightError = 'Your graphics card is busy with another ComfyUI (port 8189). Let it finish first.';
  });
  await editor.getByRole('button', { name: 'Generate video', exact: true }).click();
  await expect(editor.getByText('Your graphics card is busy with another ComfyUI (port 8189). Let it finish first.')).toBeVisible();
});

test('CutEditor avoids 60 fps keydown listener churn during playback and cleans up scrub on pointercancel', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    window.__keydownAdds = 0;
    window.__pointermoveAdds = 0;
    window.__pointermoveRemoves = 0;
    const origAdd = window.addEventListener.bind(window);
    const origRem = window.removeEventListener.bind(window);
    window.addEventListener = function (type, ...rest) {
      if (type === 'keydown') window.__keydownAdds += 1;
      if (type === 'pointermove') window.__pointermoveAdds += 1;
      return origAdd(type, ...rest);
    };
    window.removeEventListener = function (type, ...rest) {
      if (type === 'pointermove') window.__pointermoveRemoves += 1;
      return origRem(type, ...rest);
    };
  });

  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(page.locator('.cut-time')).toHaveText('0:00.0 / 0:15.0');

  // Start playback and let multiple rAF ticks run: keydown listener must NOT re-attach per frame
  await page.evaluate(() => { window.__keydownAdds = 0; });
  await page.keyboard.press('Space');
  await page.waitForTimeout(450);
  await page.keyboard.press('Space');
  const keydownAddsDuringPlay = await page.evaluate(() => window.__keydownAdds);
  expect(keydownAddsDuringPlay).toBe(0);

  // Pointerdown on ruler starts scrub, pointercancel cleans up window pointermove listener
  await page.evaluate(() => { window.__pointermoveAdds = 0; window.__pointermoveRemoves = 0; });
  const ruler = page.locator('.cut-ruler');
  const box = await ruler.boundingBox();
  await page.evaluate(({ x, y }) => {
    const el = document.querySelector('.cut-ruler');
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y }));
    window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
  }, { x: box.x + 60, y: box.y + 10 });

  const scrubCounts = await page.evaluate(() => ({ adds: window.__pointermoveAdds, removes: window.__pointermoveRemoves }));
  expect(scrubCounts.adds).toBeGreaterThan(0);
  expect(scrubCounts.removes).toBe(scrubCounts.adds);
});
