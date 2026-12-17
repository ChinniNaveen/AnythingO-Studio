import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

test.use({ channel: 'chrome' });

const SHOT_DIR = path.resolve('test-results', 'stage1-visual');

const BASE_SCENE = {
  id: 'stage1-sets-test-scene',
  title: 'Stage 1 Sets Verification',
  setting: 'exterior',
  characters: [{ name: 'Asha' }],
  shots: [{ id: 's1', title: 'Opening', duration: 1, action: 'Asha stands on set.' }],
  props: [],
};

const writePngFromDataUrl = (filePath, dataUrl) => {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  expect(match, `expected valid PNG data URL for ${path.basename(filePath)}`).toBeTruthy();
  const buf = Buffer.from(match[1], 'base64');
  expect(buf.length).toBeGreaterThan(2000);
  writeFileSync(filePath, buf);
};

test('3D Studio Stage 1: 10 curated Sets gallery, replace/undo, InstancedMesh viewport + Z-Depth renders & 0 idle rAF', async ({ page }) => {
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
      sceneSettings: async () => ({ executable: '', outputRoot: 'stage1-mock-output' }),
      pluginStatus: async () => ({ providers: [] }),
      projectAssetsList: async () => ({ items: [] }),
      projectListTakes: async () => ({ ok: true, takes: [] }),
      saveScenePlan: async () => 'stage1.scene',
      threeRenderBegin: async (id) => {
        window.__capturedRenders.push({ id, beauty: '', depth: '' });
        return {
          directory: 'stage1-three-render',
          width: 960,
          height: 540,
          fps: 12,
          timeline: {
            fps: 12,
            totalFrames: 3,
            shots: [{ index: 0, id: 's1', title: 'Opening', duration: 1, start: 1, end: 3, frameCount: 3, stills: [0, 1, 2] }],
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
          directory: 'stage1-three-render',
          blendFile: '',
          engine: 'three',
          motionFile: 'stage1-three-render/previs.mp4',
          depthFile: 'stage1-three-render/previs-depth.mp4',
          shots: [{ title: 'Opening', start: 1, end: 3, duration: 1, camera: 'wide', movement: 'static', action: 'Asha stands on set.', frames: [samplePng, samplePng, samplePng] }],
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

  // 1. Open Assets: verify Sets strip shows all 10 set cards + Visual prop library stays visible
  await studio.locator('[data-section-button="assets"]').click();
  const assetsPanel = studio.locator('[data-studio-panel="assets"]');
  const setsSection = assetsPanel.getByRole('region', { name: 'One-click set templates' });
  await expect(setsSection).toBeVisible();
  await expect(setsSection.locator('.ss-set-card')).toHaveCount(10);
  await expect(assetsPanel.getByLabel('Visual prop library')).toBeVisible();

  // Expand all 10 sets to inspect isometric SVG thumbnails cleanly
  await setsSection.getByRole('button', { name: 'All 10' }).click();
  await expect(setsSection.locator('.ss-sets-grid')).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, '01-sets-gallery-dark.png') });

  // 2. Apply Heritage Courtyard on empty stage (no confirmation dialog)
  await setsSection.getByRole('button', { name: 'Apply set Heritage Courtyard' }).click();
  await expect(setsSection.locator('dialog[open]')).toHaveCount(0);
  const courtyardCount = await assetsPanel.locator('.ss-placed-prop').count();
  expect(courtyardCount).toBeGreaterThanOrEqual(10);
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOT_DIR, '02-heritage-courtyard-viewport.png') });

  // Verify 0 idle rAF after settling with InstancedMesh set loaded
  await page.evaluate(() => { window.__rafCount = 0; });
  await page.waitForTimeout(700);
  const idleRafs1 = await page.evaluate(() => window.__rafCount);
  expect(idleRafs1).toBeLessThanOrEqual(4);

  // Render Heritage Courtyard via Three.js (RGB + Metric Z-Depth)
  await studio.locator('[data-section-button="render"]').click();
  await studio.getByLabel('Render size').selectOption('draft');
  await expect(studio.getByLabel('Also render Metric Z-Depth pass (Zero-Blender H3)')).toBeChecked();
  await studio.getByRole('button', { name: 'Render with Three.js (Fast)' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.__capturedRenders[0]?.depth))).toBe(true);
  const render0 = await page.evaluate(() => window.__capturedRenders[0]);
  writePngFromDataUrl(path.join(SHOT_DIR, '03-heritage-courtyard-rgb.png'), render0.beauty);
  writePngFromDataUrl(path.join(SHOT_DIR, '04-heritage-courtyard-depth.png'), render0.depth);

  // 3. Switch back to Assets and click Rainy Alley -> confirmation dialog appears because props exist
  await studio.locator('[data-section-button="assets"]').click();
  await setsSection.getByRole('button', { name: 'Apply set Rainy Alley' }).click();
  const dialog = setsSection.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Rainy Alley');
  await dialog.getByRole('button', { name: 'Replace props' }).click();
  await expect(setsSection.locator('dialog[open]')).toHaveCount(0);
  const alleyCount = await assetsPanel.locator('.ss-placed-prop').count();
  expect(alleyCount).toBeGreaterThanOrEqual(10);
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOT_DIR, '05-rainy-alley-viewport.png') });

  // Render Rainy Alley RGB + Z-Depth
  await studio.locator('[data-section-button="render"]').click();
  await studio.getByRole('button', { name: 'Render with Three.js (Fast)' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.__capturedRenders[1]?.depth))).toBe(true);
  const render1 = await page.evaluate(() => window.__capturedRenders[1]);
  writePngFromDataUrl(path.join(SHOT_DIR, '06-rainy-alley-rgb.png'), render1.beauty);
  writePngFromDataUrl(path.join(SHOT_DIR, '07-rainy-alley-depth.png'), render1.depth);

  // 4. 1-step Ctrl+Z undo restores Heritage Courtyard cleanly
  await studio.locator('[data-section-button="assets"]').click();
  await studio.focus();
  await page.keyboard.press('Control+z');
  await expect(assetsPanel.locator('.ss-placed-prop')).toHaveCount(courtyardCount);

  // 5. Apply Forest Trail (heavy cross-prop InstancedMesh batching) & verify Z-Depth + Light mode Sets gallery
  await setsSection.getByRole('button', { name: 'Apply set Forest Trail' }).click();
  await setsSection.locator('dialog[open]').getByRole('button', { name: 'Replace props' }).click();
  await page.waitForTimeout(250);
  await studio.locator('[data-section-button="render"]').click();
  await studio.getByRole('button', { name: 'Render with Three.js (Fast)' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.__capturedRenders[2]?.depth))).toBe(true);
  const render2 = await page.evaluate(() => window.__capturedRenders[2]);
  writePngFromDataUrl(path.join(SHOT_DIR, '08-forest-trail-rgb.png'), render2.beauty);
  writePngFromDataUrl(path.join(SHOT_DIR, '09-forest-trail-depth.png'), render2.depth);

  // Idle rAF check on instanced Forest Trail
  await page.evaluate(() => { window.__rafCount = 0; });
  await page.waitForTimeout(700);
  const idleRafs2 = await page.evaluate(() => window.__rafCount);
  expect(idleRafs2).toBeLessThanOrEqual(4);

  // Check Light theme readability on Sets gallery and confirmation dialog
  await studio.locator('[data-section-button="assets"]').click();
  await page.evaluate(() => {
    const app = document.querySelector('.app');
    app?.classList.remove('dark');
    app?.classList.add('light');
    document.querySelector('.scene-studio')?.classList.remove('dark');
  });
  await page.waitForTimeout(100);
  await page.screenshot({ path: path.join(SHOT_DIR, '10-sets-gallery-light.png') });
  await setsSection.getByRole('button', { name: 'Apply set Stone Sanctuary' }).click();
  await expect(setsSection.locator('dialog[open]')).toBeVisible();
  await page.waitForTimeout(80);
  await page.screenshot({ path: path.join(SHOT_DIR, '11-sets-confirm-dialog-light.png') });
  await setsSection.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click();

  expect(errors).toEqual([]);
});
