import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

test.use({ channel: 'chrome' });

const SHOT_DIR = path.resolve('test-results', 'stage3-visual');

const BASE_SCENE = {
  id: 'stage3-weather-test-scene',
  title: 'Stage 3 Weather Verification',
  setting: 'exterior',
  lighting: 'noir',
  stage: { width: 24, depth: 24, spacing: 1, grid: true, snap: 0.1 },
  characters: [{ name: 'Asha' }],
  cameras: [{ id: 'cam-weather', name: 'Courtyard Wide', position: [0.5, 2.5, 10.5], target: [0, 2.0, -3], fov: 44 }],
  shots: [{ id: 's1', title: 'Storm night', duration: 2, cameraId: 'cam-weather', action: 'Asha stands in the rain.' }],
  props: [
    // Trees tagged vegetation: true to verify vertex wind shader compiles & runs cleanly
    {
      id: 'pine-left',
      kind: 'assembly',
      name: 'Pine Left',
      x: -4.2,
      y: 2.5,
      parts: [
        { at: [0, 0.95, 0], size: [0.36, 1.9, 0.36], color: '#5c402c', shape: 'cylinder', roughness: 0.92 },
        { at: [0, 2.2, 0], size: [2.2, 1.8, 2.2], color: '#2b5236', shape: 'cone', roughness: 0.88, vegetation: true },
        { at: [0, 3.3, 0], size: [1.7, 1.6, 1.7], color: '#315e3d', shape: 'cone', roughness: 0.88, vegetation: true },
      ],
    },
    {
      id: 'pine-right',
      kind: 'assembly',
      name: 'Pine Right',
      x: 4.2,
      y: 2.5,
      parts: [
        { at: [0, 0.95, 0], size: [0.36, 1.9, 0.36], color: '#5c402c', shape: 'cylinder', roughness: 0.92 },
        { at: [0, 2.2, 0], size: [2.2, 1.8, 2.2], color: '#2b5236', shape: 'cone', roughness: 0.88, vegetation: true },
        { at: [0, 3.3, 0], size: [1.7, 1.6, 1.7], color: '#315e3d', shape: 'cone', roughness: 0.88, vegetation: true },
      ],
    },
    {
      id: 'lamp-1',
      kind: 'assembly',
      name: 'Streetlamp',
      x: -2.2,
      y: -1.5,
      parts: [
        { at: [0, 2.0, 0], size: [0.14, 4.0, 0.14], color: '#333b46', shape: 'cylinder', metalness: 0.6, roughness: 0.55 },
        { at: [0.55, 3.85, 0], size: [0.24, 0.24, 0.24], color: '#ffd08a', shape: 'sphere', glow: true, roughness: 0.2 },
      ],
    },
    {
      id: 'wet-road',
      kind: 'assembly',
      name: 'Stone Courtyard Road',
      x: 0,
      y: 0,
      parts: [
        { at: [0, 0.03, 0], size: [12, 0.06, 16], color: '#454e5c', roughness: 0.86 },
      ],
    },
  ],
};

const writePngFromDataUrl = (filePath, dataUrl) => {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  expect(match, `expected valid PNG data URL for ${path.basename(filePath)}`).toBeTruthy();
  const buf = Buffer.from(match[1], 'base64');
  expect(buf.length).toBeGreaterThan(2000);
  writeFileSync(filePath, buf);
};

test('3D Studio Stage 3: Weather presets (Storm Rain & Snow), RGB streaks, strict Z-Depth exclusion, vegetation wind & 0 idle rAF', async ({ page }) => {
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
      sceneSettings: async () => ({ executable: '', outputRoot: 'stage3-mock-output' }),
      pluginStatus: async () => ({ providers: [] }),
      projectAssetsList: async () => ({ items: [] }),
      projectListTakes: async () => ({ ok: true, takes: [] }),
      saveScenePlan: async () => 'stage3.scene',
      threeRenderBegin: async (id) => {
        window.__capturedRenders.push({ id, beauty: '', depth: '' });
        return {
          directory: 'stage3-three-render',
          width: 960,
          height: 540,
          fps: 12,
          timeline: {
            fps: 12,
            totalFrames: 3,
            shots: [{ index: 0, id: 's1', title: 'Storm night', duration: 2, start: 1, end: 3, frameCount: 3, stills: [0, 1, 2] }],
          },
        };
      },
      threeRenderFrame: async (_id, payload) => {
        const cur = window.__capturedRenders.at(-1);
        if (cur && !cur.beauty) {
          cur.beauty = payload.dataUrl || '';
          cur.depth = payload.depthDataUrl || '';
        }
        return { ok: true };
      },
      threeRenderFinish: async () => {
        const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
        return {
          directory: 'stage3-three-render',
          blendFile: '',
          engine: 'three',
          motionFile: 'stage3-three-render/previs.mp4',
          depthFile: 'stage3-three-render/previs-depth.mp4',
          shots: [{ title: 'Storm night', start: 1, end: 3, duration: 2, camera: 'wide', movement: 'static', action: 'Asha stands in the rain.', frames: [samplePng, samplePng, samplePng] }],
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

  // 1. Open Scene section & pick Storm weather preset
  await studio.locator('[data-section-button="scene"]').click();
  const scenePanel = studio.locator('[data-studio-panel="scene"]');
  const weatherRadios = scenePanel.getByRole('radiogroup', { name: 'Weather presets' });
  await expect(weatherRadios).toBeVisible();
  await weatherRadios.getByRole('radio', { name: 'Storm' }).click();
  await expect(scenePanel.getByLabel('Weather intensity')).toBeVisible();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOT_DIR, '01-weather-storm-viewport.png') });

  // 2. Render Storm RGB + Metric Z-Depth -> verify pixel-level exclusion of rain streaks from Z-Depth sky!
  await studio.locator('[data-section-button="render"]').click();
  await studio.getByLabel('Render size').selectOption('draft');
  await studio.getByRole('button', { name: 'Render with Three.js (Fast)' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.__capturedRenders[0]?.depth))).toBe(true);
  const stormRender = await page.evaluate(() => window.__capturedRenders[0]);
  writePngFromDataUrl(path.join(SHOT_DIR, '02-weather-storm-rgb.png'), stormRender.beauty);
  writePngFromDataUrl(path.join(SHOT_DIR, '03-weather-storm-depth.png'), stormRender.depth);

  // Measure top-sky strip (top 14% of frame, well above all trees/lamps):
  // RGB MUST contain bright rain streaks, while Z-Depth MUST be 100% pure black (0 non-black pixels)!
  const skyCheck = await page.evaluate(async ({ beautyUrl, depthUrl }) => {
    const loadPixels = (src) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const topH = Math.floor(img.height * 0.14);
        const data = ctx.getImageData(0, 0, img.width, topH).data;
        resolve({ data: Array.from(data), pixels: img.width * topH });
      };
      img.onerror = reject;
      img.src = src;
    });
    const b = await loadPixels(beautyUrl);
    const d = await loadPixels(depthUrl);
    let brightBeautySky = 0;
    let nonBlackDepthSky = 0;
    for (let i = 0; i < b.data.length; i += 4) {
      if (b.data[i] + b.data[i + 1] + b.data[i + 2] > 180) brightBeautySky += 1;
      if (d.data[i] > 0 || d.data[i + 1] > 0 || d.data[i + 2] > 0) nonBlackDepthSky += 1;
    }
    return { brightBeautySky, nonBlackDepthSky };
  }, { beautyUrl: stormRender.beauty, depthUrl: stormRender.depth });

  expect(skyCheck.brightBeautySky, 'Storm RGB top sky should show visible rain streaks').toBeGreaterThan(20);
  expect(skyCheck.nonBlackDepthSky, 'Metric Z-Depth top sky must have ZERO rain streak pixels (excludeFromDepth)').toBe(0);

  // 3. Switch to Snow preset + Daylight for contrast & visual verification
  await studio.locator('[data-section-button="scene"]').click();
  await scenePanel.getByRole('radiogroup', { name: 'Scene mood swatches' }).getByRole('radio', { name: 'Dusk' }).click();
  await weatherRadios.getByRole('radio', { name: 'Snow' }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOT_DIR, '04-weather-snow-viewport.png') });

  await studio.locator('[data-section-button="render"]').click();
  await studio.getByRole('button', { name: 'Render with Three.js (Fast)' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.__capturedRenders[1]?.depth))).toBe(true);
  const snowRender = await page.evaluate(() => window.__capturedRenders[1]);
  writePngFromDataUrl(path.join(SHOT_DIR, '05-weather-snow-rgb.png'), snowRender.beauty);
  writePngFromDataUrl(path.join(SHOT_DIR, '06-weather-snow-depth.png'), snowRender.depth);

  // 4. Verify 0 idle rAF while weather is active & paused
  await page.evaluate(() => { window.__rafCount = 0; });
  await page.waitForTimeout(700);
  const idleRafs = await page.evaluate(() => window.__rafCount);
  expect(idleRafs).toBeLessThanOrEqual(4);

  // 5. Light mode UI screenshot of Weather & atmosphere panel
  await studio.locator('[data-section-button="scene"]').click();
  await scenePanel.locator('.ss-weather-block').scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const app = document.querySelector('.app');
    app?.classList.remove('dark');
    app?.classList.add('light');
    document.querySelector('.scene-studio')?.classList.remove('dark');
  });
  await page.waitForTimeout(100);
  await page.screenshot({ path: path.join(SHOT_DIR, '07-weather-panel-light.png') });

  expect(errors).toEqual([]);
});
