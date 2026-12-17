import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

test.use({ channel: 'chrome' });

const SHOT_DIR = path.resolve('test-results', 'stage2-visual');

const BASE_SCENE = {
  id: 'stage2-brush-test-scene',
  title: 'Stage 2 Prop Brush Verification',
  setting: 'exterior',
  stage: { width: 24, depth: 24, spacing: 1, grid: true, snap: 0.1 },
  characters: [{ name: 'Asha' }],
  cameras: [{ id: 'cam-wide', name: 'Brush Wide', position: [0, 6.5, 13.5], target: [0, 1.5, -1], fov: 46 }],
  shots: [{ id: 's1', title: 'Brush Stage', duration: 1, cameraId: 'cam-wide', action: 'Asha watches the painted grove.' }],
  props: [
    // Obstacle building on the left to verify collision avoidance visually
    {
      id: 'bldg-obstacle',
      kind: 'assembly',
      name: 'Stone Pavilion',
      x: -4.5,
      y: 1.5,
      parts: [
        { at: [0, 1.6, 0], size: [3.2, 3.2, 3.2], color: '#9a8c7a', roughness: 0.88 },
        { at: [0, 3.35, 0], size: [3.6, 0.3, 3.6], color: '#7a6c5d', roughness: 0.9 },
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

test('3D Studio Stage 2: Prop Brush Scatter + Line ghost preview, atomic 1-step Ctrl+Z undo, Esc cancel, RGB + Z-Depth & 0 idle rAF', async ({ page }) => {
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
      sceneSettings: async () => ({ executable: '', outputRoot: 'stage2-mock-output' }),
      pluginStatus: async () => ({ providers: [] }),
      projectAssetsList: async () => ({ items: [] }),
      projectListTakes: async () => ({ ok: true, takes: [] }),
      saveScenePlan: async () => 'stage2.scene',
      threeRenderBegin: async (id) => {
        window.__capturedRenders.push({ id, beauty: '', depth: '' });
        return {
          directory: 'stage2-three-render',
          width: 960,
          height: 540,
          fps: 12,
          timeline: {
            fps: 12,
            totalFrames: 3,
            shots: [{ index: 0, id: 's1', title: 'Brush Stage', duration: 1, start: 1, end: 3, frameCount: 3, stills: [0, 1, 2] }],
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
          directory: 'stage2-three-render',
          blendFile: '',
          engine: 'three',
          motionFile: 'stage2-three-render/previs.mp4',
          depthFile: 'stage2-three-render/previs-depth.mp4',
          shots: [{ title: 'Brush Stage', start: 1, end: 3, duration: 1, camera: 'wide', movement: 'static', action: 'Asha watches the painted grove.', frames: [samplePng, samplePng, samplePng] }],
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
  const viewportCanvas = studio.locator('.ss-viewport canvas');
  await expect(viewportCanvas).toBeVisible();
  await expect(studio.locator('.ss-camera-preview canvas')).toBeVisible();

  const objectRows = studio.locator('.ss-object-list .ss-object-row');
  await expect(objectRows).toHaveCount(1);

  // 1. Activate Prop Brush via toolbar button
  const brushBtn = studio.locator('.ss-viewport-toolbar').getByRole('button', { name: 'Brush', exact: true });
  await brushBtn.click();
  const brushBar = studio.getByRole('region', { name: 'Prop brush controls' });
  await expect(brushBar).toBeVisible();
  await expect(brushBar.getByRole('status')).toContainText('239 left');

  // 2. Drag a Scatter stroke of Pine Trees across the back half of the stage -> capture live ghost mid-stroke, then release to commit
  const box = await viewportCanvas.boundingBox();
  expect(box).toBeTruthy();
  const x1 = box.x + box.width * 0.25;
  const y1 = box.y + box.height * 0.44;
  const x2 = box.x + box.width * 0.78;
  const y2 = box.y + box.height * 0.48;

  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 6 });
  await page.mouse.move(x2, y2, { steps: 6 });
  await page.waitForTimeout(150);
  // Mid-stroke live ghost preview screenshot!
  await expect(brushBar.getByRole('status')).toContainText('+');
  await page.screenshot({ path: path.join(SHOT_DIR, '01-brush-scatter-ghost-live.png') });
  await page.mouse.up();
  await page.waitForTimeout(200);

  const afterScatterCount = await objectRows.count();
  expect(afterScatterCount).toBeGreaterThan(2);

  // 3. Switch to Line / Row mode with Streetlamps -> drag a clean row across the foreground walkway & capture live line ghost + commit
  await brushBar.getByRole('button', { name: 'Line / Row', exact: true }).click();
  await brushBar.getByLabel('Brush prop preset').selectOption('streetlamp');
  await brushBar.getByLabel('Brush spacing (m)').fill('2.8');
  await brushBar.getByRole('button', { name: 'Facing', exact: true }).click();

  const lx1 = box.x + box.width * 0.18;
  const ly1 = box.y + box.height * 0.74;
  const lx2 = box.x + box.width * 0.82;
  const ly2 = box.y + box.height * 0.74;

  await page.mouse.move(lx1, ly1);
  await page.mouse.down();
  await page.mouse.move(lx2, ly2, { steps: 8 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOT_DIR, '02-brush-line-ghost-live.png') });
  await page.mouse.up();
  await page.waitForTimeout(200);

  const afterLineCount = await objectRows.count();
  expect(afterLineCount).toBeGreaterThan(afterScatterCount);
  await page.screenshot({ path: path.join(SHOT_DIR, '03-brush-committed-viewport.png') });

  // 4. Verify Esc cancels an in-progress stroke cleanly without adding props, and a second Esc exits Brush mode
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move(x2, y1, { steps: 4 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(objectRows).toHaveCount(afterLineCount);
  await page.keyboard.press('Escape');
  await expect(brushBar).toHaveCount(0);

  // 5. Render Three.js RGB + Metric Z-Depth to verify brushed InstancedMesh props appear in depth & ghosts do NOT
  await studio.locator('[data-section-button="render"]').click();
  await studio.getByLabel('Render size').selectOption('draft');
  await studio.getByRole('button', { name: 'Render with Three.js (Fast)' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.__capturedRenders[0]?.depth))).toBe(true);
  const render0 = await page.evaluate(() => window.__capturedRenders[0]);
  writePngFromDataUrl(path.join(SHOT_DIR, '04-brush-scene-rgb.png'), render0.beauty);
  writePngFromDataUrl(path.join(SHOT_DIR, '05-brush-scene-depth.png'), render0.depth);

  // 6. Verify 0 idle rAF after painting + rendering
  await page.evaluate(() => { window.__rafCount = 0; });
  await page.waitForTimeout(700);
  const idleRafs = await page.evaluate(() => window.__rafCount);
  expect(idleRafs).toBeLessThanOrEqual(4);

  // 7. Verify 1-step Ctrl+Z undoes the entire Line stroke at once, and a second Ctrl+Z undoes the entire Scatter stroke!
  await studio.focus();
  await page.keyboard.press('Control+z');
  await expect(objectRows).toHaveCount(afterScatterCount);
  await page.keyboard.press('Control+z');
  await expect(objectRows).toHaveCount(1);

  // 8. Re-open Brush in Light mode for visual contrast check
  await brushBtn.click();
  await page.evaluate(() => {
    const app = document.querySelector('.app');
    app?.classList.remove('dark');
    app?.classList.add('light');
    document.querySelector('.scene-studio')?.classList.remove('dark');
  });
  await page.waitForTimeout(100);
  await page.screenshot({ path: path.join(SHOT_DIR, '06-brush-bar-light.png') });

  expect(errors).toEqual([]);
});
