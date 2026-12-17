import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

test.use({ channel: 'chrome' });

// Screenshots go in the ignored test-results folder on any computer (never a fixed folder on one PC); FLOWS_SHOT_DIR overrides.
const ARTIFACT_DIR = process.env.FLOWS_SHOT_DIR || path.resolve('test-results', 'locations-edit');

function svgDataUrl(title, bg1, bg2, accent) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs>`
    + `<rect width="640" height="360" fill="url(#g)"/>`
    + `<circle cx="480" cy="110" r="54" fill="${accent}" opacity="0.32"/>`
    + `<rect x="44" y="250" width="552" height="66" rx="12" fill="rgba(8,10,16,0.72)"/>`
    + `<text x="64" y="291" fill="#f4f6fb" font-family="sans-serif" font-size="24" font-weight="700">${title}</text>`
    + `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const COMFY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">`
  + `<rect width="640" height="360" fill="#182235"/>`
  + `<circle cx="320" cy="150" r="68" fill="#e6b84c" opacity="0.4"/>`
  + `<text x="64" y="300" fill="#f0f2f6" font-family="sans-serif" font-size="26" font-weight="700">Generated Location Frame</text>`
  + `</svg>`;

test('Media Health hides external-only top bar, shows hints on modal tabs, and Films Locations supports full CRUD + PictureEditor + Undo', async ({ page }) => {
  mkdirSync(ARTIFACT_DIR, { recursive: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  await page.route('http://127.0.0.1:8188/view*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: COMFY_SVG });
  });

  const existingPic = svgDataUrl('Old Harbor Pier', '#16243b', '#0b1019', '#e6b84c');
  const pickedPic = svgDataUrl('Rainy Alleyway', '#1c2a3a', '#0c1118', '#5eead4');
  const keptGeneratedPic = svgDataUrl('Alleyway Concept', '#2a213b', '#120f1c', '#f5b544');

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(({ existingPicUrl, pickedPicUrl, keptGeneratedPicUrl }) => {
    localStorage.setItem('flows-setup', JSON.stringify({ choice: 'pc', at: '2026-11-23' }));
    localStorage.setItem('flows-welcome-seen', '1');
    localStorage.setItem('flows-film-folder', 'D:/Films/HarborStory');
    localStorage.setItem('flows-theme', 'dark');
    localStorage.setItem('flows-studio-style', 'classic');

    window.__healthMode = 'external-only';
    window.__calls = {
      updates: [],
      picks: [],
      keepPicture: [],
      picturesRun: [],
      undo: [],
    };

    const initialSets = [
      {
        key: 'harbor',
        name: 'Old Harbor',
        description: 'Weathered timber pier with swaying sodium lamps.',
        lighting: 'Blue-hour fog with warm dock lanterns.',
        notes: 'Keep wet planks reflective on low wide shots.',
        image: existingPicUrl,
        model: 'D:/Films/HarborStory/3d-scenes/harbor.glb',
        scenes: ['1', '3'],
      },
    ];

    const boardState = {
      name: 'Harbor Story',
      root: 'D:/Films/HarborStory',
      shape: 'wide',
      description: 'A quiet coastal mystery.',
      look: { style: 'Moody coastal realism', palette: 'slate blue, amber sodium' },
      problems: [],
      cast: [
        { key: 'mina', name: 'Mina', description: 'Harbor watchkeeper', image: null, scenes: ['1'], voice: {} },
      ],
      sets: structuredClone(initialSets),
      scenes: [
        { scene: '1', title: 'The Pier', total: 1, seconds: 4, pictures: [], places: {} },
      ],
      shots: [
        {
          id: '1.1',
          number: '1.1',
          scene: '1',
          title: 'Lantern check',
          action: 'Mina walks out onto the fogged pier.',
          location: 'Old Harbor',
          characters: 'Mina',
          lines: [],
          speakers: [],
          otherStills: [],
          takes: [],
          steps: {},
          stage: 'story',
        },
      ],
      makers: { image: 'auto', video: 'auto' },
      bible: { characters: {}, locations: { harbor: { name: 'Old Harbor', description: initialSets[0].description } } },
    };

    const undoStack = [];
    const redoStack = [];
    const undoStateOf = () => ({
      undo: undoStack.length,
      redo: redoStack.length,
      undoLabel: undoStack.at(-1)?.label || '',
      redoLabel: redoStack.at(-1)?.label || '',
    });

    const applyBoardChange = (change) => {
      if (change.location) {
        const l = change.location;
        const name = String(l.name || '').trim();
        if (!name) throw new Error('Give the location a name.');
        const key = l.key || `location-${boardState.sets.length + 1}`;
        const existingIdx = boardState.sets.findIndex((s) => s.key === key);
        const nextItem = {
          key,
          name,
          description: l.description || '',
          lighting: l.lighting || '',
          notes: l.notes || '',
          image: l.image || '',
          model: l.model || '',
          scenes: existingIdx >= 0 ? (boardState.sets[existingIdx].scenes || []) : [],
        };
        if (existingIdx >= 0) boardState.sets[existingIdx] = nextItem;
        else boardState.sets.push(nextItem);
      }
      if (change.locationImage) {
        const target = boardState.sets.find((s) => s.key === change.locationImage.key);
        if (target) target.image = change.locationImage.file || '';
      }
      if (change.removeLocation) {
        boardState.sets = boardState.sets.filter((s) => s.key !== change.removeLocation);
      }
    };

    const buildHealth = () => {
      const external = Array.from({ length: 5 }, (_, i) => ({
        refId: `ext:${i + 1}`,
        kind: 'scene-picture',
        label: `External reference ${i + 1}`,
        storedPath: `D:/ExternalRefs/ref-${i + 1}.png`,
        resolvedPath: `D:/ExternalRefs/ref-${i + 1}.png`,
        sourceFile: 'D:/Films/HarborStory/flows-film-details.json',
      }));
      if (window.__healthMode === 'external-only') {
        return {
          ok: [],
          missing: [],
          external,
          brokenCuts: [],
          summary: {
            total: 5,
            okCount: 0,
            missingCount: 0,
            externalCount: 5,
            brokenCutCount: 0,
            hasIssues: true,
            headline: '5 files live outside this project',
          },
        };
      }
      return {
        ok: [],
        missing: [
          {
            refId: 'miss:1',
            kind: 'scene-picture',
            label: 'Lighthouse reference',
            storedPath: 'E:/OldDrive/lighthouse.png',
            resolvedPath: 'E:/OldDrive/lighthouse.png',
            sourceFile: 'D:/Films/HarborStory/flows-film-details.json',
          },
          {
            refId: 'miss:2',
            kind: 'model-3d',
            label: 'Lighthouse 3D set',
            storedPath: 'E:/OldDrive/lighthouse.glb',
            resolvedPath: 'E:/OldDrive/lighthouse.glb',
            sourceFile: 'D:/Films/HarborStory/flows-film-details.json',
          },
        ],
        external,
        brokenCuts: [],
        summary: {
          total: 7,
          okCount: 0,
          missingCount: 2,
          externalCount: 5,
          brokenCutCount: 0,
          hasIssues: true,
          headline: "2 files couldn't be found · 5 files live outside this project",
        },
      };
    };

    window.desktop = {
      platform: 'win32',
      recentFiles: async () => [],
      movieStatus: async () => ({}),
      pluginStatus: async () => ({ providers: [] }),
      narrators: async () => ({ narrators: [] }),
      brainRead: async () => ({ studio: { version: 1, facts: [], rules: [], verdicts: [], decisions: [] }, film: null }),
      studioStatus: async () => ({ tools: [{ id: 'comfy', name: 'ComfyUI', url: 'http://127.0.0.1:8188/', command: 'python.exe', running: true }] }),
      comfyReachable: async () => true,
      comfyProgress: async () => '',
      pictureEditCheck: async () => '',
      pictureEditUpload: async () => ({ filename: 'loc-upload.png', subfolder: '', type: 'input' }),
      executeHttp: async (_id, req) => {
        if (req?.method === 'POST' && /\/prompt$/.test(req?.url || '')) return { prompt_id: 'loc-job-1' };
        if (req?.method === 'GET' && /\/history\/loc-job-1/.test(req?.url || '')) {
          return {
            'loc-job-1': {
              outputs: { 99: { images: [{ filename: 'loc-generated.png', subfolder: '', type: 'output' }] } },
            },
          };
        }
        return {};
      },
      mediaHealthScan: async () => buildHealth(),
      filmBoardChoose: async () => 'D:/Films/HarborStory',
      filmBoardRead: async () => structuredClone(boardState),
      filmBoardSave: async () => true,
      filmBoardUndoState: async () => undoStateOf(),
      filmBoardUndo: async (which) => {
        window.__calls.undo.push(which);
        if (which === 'undo' && undoStack.length) {
          const prev = undoStack.pop();
          redoStack.push({ sets: structuredClone(boardState.sets), label: prev.label });
          boardState.sets = prev.sets;
          return { board: structuredClone(boardState), state: undoStateOf(), did: `Undid ${prev.label}` };
        }
        if (which === 'redo' && redoStack.length) {
          const next = redoStack.pop();
          undoStack.push({ sets: structuredClone(boardState.sets), label: next.label });
          boardState.sets = next.sets;
          return { board: structuredClone(boardState), state: undoStateOf(), did: `Redid ${next.label}` };
        }
        return { board: structuredClone(boardState), state: undoStateOf(), did: '' };
      },
      filmBoardUpdateDetails: async (change, opts = {}) => {
        window.__calls.updates.push({ change: structuredClone(change), opts });
        const snap = structuredClone(boardState.sets);
        applyBoardChange(change);
        if (opts?.undoable) {
          const label = change.removeLocation ? 'removing a location' : 'a location change';
          undoStack.push({ sets: snap, label });
          redoStack.length = 0;
        }
        return structuredClone(boardState);
      },
      filmBoardPickMedia: async (kind) => {
        window.__calls.picks.push(kind);
        if (kind === 'image') return pickedPicUrl;
        if (kind === 'model') return 'D:/Films/HarborStory/3d-scenes/rainy-alley.glb';
        return '';
      },
      filmPicturesRun: async (only) => {
        window.__calls.picturesRun.push(only);
        return true;
      },
      filmBoardKeepPicture: async (url, id, kind) => {
        window.__calls.keepPicture.push({ url, id, kind });
        return keptGeneratedPicUrl;
      },
    };
  }, { existingPicUrl: existingPic, pickedPicUrl: pickedPic, keptGeneratedPicUrl: keptGeneratedPic });

  await page.goto('/');

  // 1) External-only mediaHealthScan must NOT show .media-health-bar at the top
  await expect(page.locator('.media-health-bar')).toHaveCount(0);

  // Switch mock scan to include missing files and open Media Health via File -> Check project files…
  await page.evaluate(() => { window.__healthMode = 'missing'; });
  await page.locator('.file-menu-btn').click();
  await page.getByRole('menuitem', { name: /Check project files…/i }).click();

  const mhModal = page.getByRole('dialog', { name: /Project file health/i });
  await expect(mhModal).toBeVisible();
  await expect(page.locator('.media-health-bar')).toBeVisible();

  // Verify plain-word explanatory hints on BOTH Missing and External tabs
  await mhModal.getByRole('tab', { name: /Missing files/i }).click();
  await expect(mhModal).toContainText(
    "Studio checked the file paths saved inside this project on your PC and couldn't find these files where they used to be. Locate one file from a moved folder to relink the rest together.",
  );
  await mhModal.getByRole('tab', { name: /External files/i }).click();
  await expect(mhModal).toContainText(
    'These files live in other folders on this PC, outside your project folder. They work fine here — copy them into the project only if you want to move, back up, or share this project on another computer.',
  );
  await page.keyboard.press('Escape');
  await expect(mhModal).toBeHidden();
  await page.locator('.media-health-bar .media-health-dismiss').click();
  await expect(page.locator('.media-health-bar')).toHaveCount(0);

  // 2) Films -> Open a film -> Locations tab
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Films', exact: true }).click();
  await page.getByRole('button', { name: 'Open a film' }).click();
  await page.getByRole('tab', { name: 'Locations', exact: true }).click();

  await expect(page.getByRole('button', { name: /Add location/i })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit location', exact: true })).toBeVisible();
  await expect(page.getByText('3D set: harbor.glb')).toBeVisible();
  await expect(page.getByText('Used in scenes: 1, 3')).toBeVisible();

  // Add a new location with name, description, lighting, notes, picture & 3D GLB model
  await page.getByRole('button', { name: /Add location/i }).click();
  const addDialog = page.getByRole('dialog', { name: 'Add location' });
  await expect(addDialog).toBeVisible();
  await addDialog.getByLabel('Location name').fill('Rainy Alleyway');
  await addDialog.getByLabel('Visual description').fill('Narrow brick passage with overflowing drains and neon signage.');
  await addDialog.getByLabel('Lighting and atmosphere').fill('Midnight drizzle, magenta and cyan shop reflections.');
  await addDialog.getByLabel('Notes').fill('Avoid showing main street intersection on reverse angle.');
  await addDialog.getByRole('button', { name: 'Choose picture' }).click();
  await addDialog.getByRole('button', { name: 'Choose 3D model (GLB)' }).click();
  await expect(addDialog.getByText('rainy-alley.glb')).toBeVisible();
  await addDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(addDialog).toBeHidden();

  const alleyCard = page.locator('.location-profile', { hasText: 'Rainy Alleyway' });
  await expect(alleyCard).toBeVisible();
  await expect(alleyCard.getByText('Narrow brick passage with overflowing drains and neon signage.')).toBeVisible();
  await expect(alleyCard.getByText('Midnight drizzle, magenta and cyan shop reflections.')).toBeVisible();
  await expect(alleyCard.getByText('3D set: rainy-alley.glb')).toBeVisible();
  await expect(alleyCard.getByText('Used in scenes: Not recorded')).toBeVisible();
  await expect(alleyCard.locator('.location-picture img')).toBeVisible();

  // Assert zero layout overflow at 1280x720 and capture dark locations screenshot
  const dismissAfterFilm = page.locator('.media-health-bar .media-health-dismiss');
  if (await dismissAfterFilm.isVisible()) await dismissAfterFilm.click();
  const darkMetrics = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    scrollH: document.documentElement.scrollHeight,
    innerH: window.innerHeight,
  }));
  expect(darkMetrics.scrollW).toBeLessThanOrEqual(darkMetrics.innerW);
  expect(darkMetrics.scrollH).toBeLessThanOrEqual(darkMetrics.innerH);
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'locations-dark.png') });

  // 3) Edit location: verify onBlur moving focus directly to Close does NOT save, and moving directly to Save DOES save (not swallowed!)
  const harborCard = page.locator('.location-profile', { hasText: 'Old Harbor' });
  await harborCard.getByRole('button', { name: 'Edit location', exact: true }).click();
  const editDialog = page.getByRole('dialog', { name: 'Edit location' });
  await expect(editDialog).toBeVisible();
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'locations-dialog-dark.png') });

  const updatesBeforeClose = await page.evaluate(() => window.__calls.updates.length);
  await editDialog.getByLabel('Location name').fill('Discarded Harbor Edit');
  await editDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(editDialog).toBeHidden();
  expect(await page.evaluate(() => window.__calls.updates.length)).toBe(updatesBeforeClose);
  await expect(page.locator('.location-profile', { hasText: 'Old Harbor' })).toBeVisible();
  await expect(page.locator('.location-profile', { hasText: 'Discarded Harbor Edit' })).toHaveCount(0);

  // Edit description directly and click Save immediately (no prior blur)
  await harborCard.getByRole('button', { name: 'Edit location', exact: true }).click();
  await editDialog.getByLabel('Visual description').fill('Timber pier rebuilt with rusted iron bollards.');
  await editDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editDialog).toBeHidden();
  await expect(harborCard.getByText('Timber pier rebuilt with rusted iron bollards.')).toBeVisible();

  // 4) Remove picture & Remove model on Rainy Alleyway, then Generate in Image -> Use this for the location
  await alleyCard.getByRole('button', { name: 'Edit location', exact: true }).click();
  await expect(editDialog.getByRole('button', { name: 'Improve in Image' })).toBeVisible();
  await editDialog.getByRole('button', { name: 'Remove picture' }).click();
  await expect(editDialog.getByText('No picture selected')).toBeVisible();
  await expect(editDialog.getByRole('button', { name: 'Generate in Image' })).toBeVisible();
  await editDialog.getByRole('button', { name: 'Remove model' }).click();
  await expect(editDialog.getByText('No 3D model selected')).toBeVisible();

  // Click Generate in Image -> opens PictureEditor with locationKey -> generate -> Use this for the location
  await editDialog.getByRole('button', { name: 'Generate in Image' }).click();
  await expect(editDialog).toBeHidden();
  const frameBanner = page.locator('.pe-frame-request');
  await expect(frameBanner).toBeVisible();
  await expect(frameBanner).toContainText('Making the reference picture for location Rainy Alleyway');
  await expect(frameBanner.getByRole('button', { name: 'Back to locations' })).toBeVisible();
  await frameBanner.getByRole('button', { name: 'Make another option' }).click();
  const useLocationBtn = frameBanner.getByRole('button', { name: 'Use this for the location' });
  await expect(useLocationBtn).toBeEnabled();
  await useLocationBtn.click();

  // Returned to Locations tab with updated picture saved via locationImage
  await expect(frameBanner).toBeHidden();
  await expect(alleyCard.locator('.location-picture img')).toBeVisible();
  const locationImageCalls = await page.evaluate(() => window.__calls.updates.filter((u) => u.change?.locationImage));
  expect(locationImageCalls.length).toBeGreaterThanOrEqual(1);
  expect(locationImageCalls[0].change.locationImage.key).toBe('location-2');

  // Verify Improve in Image flow opens PictureEditor and Back to locations returns cleanly
  await alleyCard.getByRole('button', { name: 'Edit location', exact: true }).click();
  await expect(editDialog.getByRole('button', { name: 'Improve in Image' })).toBeVisible();
  await editDialog.getByRole('button', { name: 'Improve in Image' }).click();
  await expect(frameBanner).toBeVisible();
  await frameBanner.getByRole('button', { name: 'Back to locations' }).click();
  await expect(frameBanner).toBeHidden();

  // 5) Delete location (confirm accepted) -> removes card -> Undo restores it
  await alleyCard.getByRole('button', { name: 'Edit location', exact: true }).click();
  page.once('dialog', (d) => d.accept());
  await editDialog.getByRole('button', { name: 'Delete location' }).click();
  await expect(editDialog).toBeHidden();
  await expect(page.locator('.location-profile', { hasText: 'Rainy Alleyway' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Undo edit', exact: true }).click();
  await expect(page.locator('.location-profile', { hasText: 'Rainy Alleyway' })).toBeVisible();

  // 6) Switch to Light mode, wait 300ms for transitions, verify zero overflow, capture locations-light.png
  await page.locator('.settings-btn').click();
  await page.getByRole('button', { name: /^Light$/i }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.app.film-ui')).toHaveClass(/\blight\b/);
  await page.waitForTimeout(300);

  const lightMetrics = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    scrollH: document.documentElement.scrollHeight,
    innerH: window.innerHeight,
  }));
  expect(lightMetrics.scrollW).toBeLessThanOrEqual(lightMetrics.innerW);
  expect(lightMetrics.scrollH).toBeLessThanOrEqual(lightMetrics.innerH);
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'locations-light.png') });

  expect(errors).toEqual([]);
});
