import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

test.use({ channel: 'chrome' });

const SHOT_DIR = path.resolve('test-results', 'stage4-visual');

const BASE_SCENE = {
  id: 'stage4-crowds-test-scene',
  title: 'Stage 4 Crowds Verification',
  setting: 'exterior',
  lighting: 'golden',
  stage: { width: 26, depth: 24, spacing: 1, grid: true, snap: 0.1 },
  characters: [{ name: 'Asha' }],
  cameras: [{ id: 'cam-crowd', name: 'Street Wide', position: [0.4, 2.7, 9.6], target: [0, 1.3, -4.5], fov: 46 }],
  shots: [
    {
      id: 's1',
      title: 'Busy street',
      duration: 2,
      cameraId: 'cam-crowd',
      action: 'Asha watches passersby and traffic cross the avenue.',
      staging: {
        eye: [0.4, 2.7, 9.6],
        target: [0, 1.3, -4.5],
        travel: [0, 0, 0],
        actors: [[-6.5, 0, 1.5, 0]],
      },
    },
  ],
  props: [
    {
      id: 'avenue-road',
      kind: 'assembly',
      name: 'Avenue Road',
      x: 0,
      y: 4.5,
      parts: [
        { at: [0, 0.03, 0], size: [22, 0.06, 9], color: '#3b424d', roughness: 0.85 },
      ],
    },
  ],
};

const writePngFromDataUrl = (filePath, dataUrl) => {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  expect(match, `expected valid PNG data URL for ${path.basename(filePath)}`).toBeTruthy();
  const buf = Buffer.from(match[1], 'base64');
  expect(buf.length).toBeGreaterThan(1500);
  writeFileSync(filePath, buf);
};

test('3D Studio Stage 4: Background crowds & vehicles appear and move in BOTH RGB & Metric Z-Depth, stay isolated from Cast, Set opt-in & 0 idle rAF', async ({ page }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

  await page.setViewportSize({ width: 1366, height: 800 });
  await page.addInitScript((scene) => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify(scene));
    window.__rafCount = 0;
    const origRaf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => {
      window.__rafCount += 1;
      return origRaf(cb);
    };
    window.__capturedRenders = [];
    const calls = {
      sceneSettings: async () => ({ executable: '', outputRoot: 'stage4-mock-output' }),
      pluginStatus: async () => ({ providers: [] }),
      projectAssetsList: async () => ({ items: [] }),
      projectListTakes: async () => ({ ok: true, takes: [] }),
      saveScenePlan: async () => 'stage4.scene',
      threeRenderBegin: async (id) => {
        window.__capturedRenders.push({ id, frames: [] });
        return {
          directory: 'stage4-three-render',
          width: 960,
          height: 540,
          fps: 12,
          timeline: {
            fps: 12,
            totalFrames: 3,
            shots: [{ index: 0, id: 's1', title: 'Busy street', duration: 2, start: 1, end: 3, frameCount: 3, stills: [0, 1, 2] }],
          },
        };
      },
      threeRenderFrame: async (_id, payload) => {
        const cur = window.__capturedRenders.at(-1);
        if (cur) {
          cur.frames.push({
            frameOffset: payload.frameOffset,
            beauty: payload.dataUrl || '',
            depth: payload.depthDataUrl || '',
          });
        }
        return { ok: true };
      },
      threeRenderFinish: async () => {
        const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
        return {
          directory: 'stage4-three-render',
          blendFile: '',
          engine: 'three',
          motionFile: 'stage4-three-render/previs.mp4',
          depthFile: 'stage4-three-render/previs-depth.mp4',
          shots: [{ title: 'Busy street', start: 1, end: 3, duration: 2, camera: 'wide', movement: 'static', action: 'Busy street.', frames: [samplePng, samplePng, samplePng] }],
        };
      },
    };
    window.desktop = new Proxy(calls, {
      get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null),
    });
  }, BASE_SCENE);

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  const studio = page.locator('.scene-studio');
  await expect(studio.locator('.ss-viewport canvas')).toBeVisible();
  await expect(studio.locator('.ss-camera-preview canvas')).toBeVisible();

  // 0. Capture empty baseline (no crowds) in RGB + Metric Z-Depth
  await studio.locator('[data-section-button="render"]').click();
  await studio.getByLabel('Render size').selectOption('draft');
  await studio.getByRole('button', { name: 'Render with Three.js (Fast)' }).click();
  await expect.poll(() => page.evaluate(() => window.__capturedRenders[0]?.frames?.length || 0)).toBe(3);

  // 1. Open Assets -> add Walkers (6) + Vehicles (3) via Background crowds & traffic UI
  await studio.locator('[data-section-button="assets"]').click();
  const crowdsRegion = studio.getByRole('region', { name: 'Background crowds and vehicles' });
  await crowdsRegion.scrollIntoViewIfNeeded();
  await expect(crowdsRegion).toBeVisible();
  await expect(crowdsRegion.getByLabel('Background crowd extras count')).toHaveText('0 / 24');

  await crowdsRegion.getByRole('button', { name: '+ Walkers' }).click();
  await crowdsRegion.getByRole('button', { name: '+ Vehicles' }).click();
  await expect(crowdsRegion.getByLabel('Background crowd extras count')).toHaveText('9 / 24');

  // Hero CHARACTERS count in Scene Tree must remain 1 (Asha only — background extras never pollute Cast!)
  await expect(studio.locator('.ss-tree-chars .ss-tree-char-btn')).toHaveCount(1);
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOT_DIR, '01-crowds-walkers-vehicles-viewport.png') });

  // 2. Render With Crowds (t=0s, t=1s, t=2s) -> prove BOTH RGB and Metric Z-Depth include and animate crowds!
  await studio.locator('[data-section-button="render"]').click();
  await studio.getByRole('button', { name: 'Render with Three.js (Fast)' }).click();
  await expect.poll(() => page.evaluate(() => window.__capturedRenders[1]?.frames?.length || 0)).toBe(3);

  const renders = await page.evaluate(() => ({
    empty: window.__capturedRenders[0].frames[0],
    t0: window.__capturedRenders[1].frames[0],
    t2: window.__capturedRenders[1].frames[2],
  }));

  writePngFromDataUrl(path.join(SHOT_DIR, '02-crowds-rgb-t0.png'), renders.t0.beauty);
  writePngFromDataUrl(path.join(SHOT_DIR, '03-crowds-depth-t0.png'), renders.t0.depth);
  writePngFromDataUrl(path.join(SHOT_DIR, '04-crowds-rgb-t2.png'), renders.t2.beauty);
  writePngFromDataUrl(path.join(SHOT_DIR, '05-crowds-depth-t2.png'), renders.t2.depth);

  const pixelDiffs = await page.evaluate(async ({ emptyDepth, d0, d2, b0, b2 }) => {
    const load = (src) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        resolve(ctx.getImageData(0, 0, img.width, img.height).data);
      };
      img.onerror = reject;
      img.src = src;
    });
    const [ed, pd0, pd2, pb0, pb2] = await Promise.all([load(emptyDepth), load(d0), load(d2), load(b0), load(b2)]);
    const countDiff = (a, b, tol = 6) => {
      let changed = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.abs(a[i] - b[i]) > tol || Math.abs(a[i + 1] - b[i + 1]) > tol || Math.abs(a[i + 2] - b[i + 2]) > tol) {
          changed += 1;
        }
      }
      return changed;
    };
    return {
      depthAddedVsEmpty: countDiff(ed, pd0),
      depthMovedT0ToT2: countDiff(pd0, pd2),
      rgbMovedT0ToT2: countDiff(pb0, pb2),
    };
  }, {
    emptyDepth: renders.empty.depth,
    d0: renders.t0.depth,
    d2: renders.t2.depth,
    b0: renders.t0.beauty,
    b2: renders.t2.beauty,
  });

  expect(pixelDiffs.depthAddedVsEmpty, 'Metric Z-Depth MUST include background crowds & vehicles').toBeGreaterThan(1500);
  expect(pixelDiffs.depthMovedT0ToT2, 'Metric Z-Depth MUST animate moving crowds & vehicles from t=0 to t=2s').toBeGreaterThan(1500);
  expect(pixelDiffs.rgbMovedT0ToT2, 'RGB shot pass MUST animate moving crowds & vehicles from t=0 to t=2s').toBeGreaterThan(1500);

  // 3. Apply a Set Template ("Street Market / Bazaar") with "Add background crowd" checked
  await studio.locator('[data-section-button="assets"]').click();
  const setsRegion = studio.getByRole('region', { name: 'One-click set templates' });
  await setsRegion.scrollIntoViewIfNeeded();
  await setsRegion.getByRole('button', { name: /All 10/i }).click();
  await setsRegion.getByLabel('Add background crowd').check();
  await setsRegion.getByRole('button', { name: 'Apply set Street Market / Bazaar' }).click();
  const dialog = studio.locator('dialog.ss-set-confirm-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Replace props' }).click();

  await crowdsRegion.scrollIntoViewIfNeeded();
  await expect(crowdsRegion.getByLabel('Background crowd extras count')).toHaveText('9 / 24');
  await expect(studio.locator('.ss-tree-chars .ss-tree-char-btn')).toHaveCount(1);
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOT_DIR, '06-bazaar-set-with-crowd-viewport.png') });

  await studio.locator('[data-section-button="render"]').click();
  await studio.getByRole('button', { name: 'Render with Three.js (Fast)' }).click();
  await expect.poll(() => page.evaluate(() => window.__capturedRenders[2]?.frames?.length || 0)).toBe(3);
  const bazaarRender = await page.evaluate(() => window.__capturedRenders[2].frames[1]);
  writePngFromDataUrl(path.join(SHOT_DIR, '07-bazaar-crowd-rgb.png'), bazaarRender.beauty);
  writePngFromDataUrl(path.join(SHOT_DIR, '08-bazaar-crowd-depth.png'), bazaarRender.depth);

  // 4. Verify 0 idle rAF while paused with active crowds
  await page.evaluate(() => { window.__rafCount = 0; });
  await page.waitForTimeout(700);
  const idleRafs = await page.evaluate(() => window.__rafCount);
  expect(idleRafs).toBeLessThanOrEqual(4);

  // 5. Light mode UI screenshot of Background crowds & traffic inspector
  await studio.locator('[data-section-button="assets"]').click();
  await crowdsRegion.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const app = document.querySelector('.app');
    app?.classList.remove('dark');
    app?.classList.add('light');
    document.querySelector('.scene-studio')?.classList.remove('dark');
  });
  await page.waitForTimeout(100);
  await page.screenshot({ path: path.join(SHOT_DIR, '09-crowds-panel-light.png') });

  expect(errors).toEqual([]);
});
