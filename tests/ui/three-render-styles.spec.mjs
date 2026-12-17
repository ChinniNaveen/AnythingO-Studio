import { expect, test } from '@playwright/test';

test.use({ channel: 'chrome' });

test('3D look style swatches update the WebGL view and Three.js renders without Blender installed', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
      id: 'three-lookdev-test',
      title: 'Clay alley sprint',
      characters: [{ name: 'Courier' }],
      props: [{ id: 'crate', kind: 'box', name: 'Crate', x: 1.2, y: 0.4 }],
      shots: [{ id: 's1', title: 'Sprint', duration: 1, action: 'Courier dashes past crate.' }],
    }));
    window.__threeCalls = { begin: [], frames: [], finish: [] };
    window.desktop = {
      sceneSettings: async () => ({ executable: '', outputRoot: 'D:\\Films\\scenes' }),
      pluginStatus: async () => ({ providers: [{ id: 'fal', hasKey: true }] }),
      onOnlineReferenceEvent: () => () => {},
      onLocalReferenceEvent: () => () => {},
      onPhotorealEvent: () => () => {},
      saveScenePlan: async () => 'clay.scene',
      threeRenderBegin: async (id, plan, options) => {
        window.__threeCalls.begin.push({ id, renderStyle: plan.renderStyle, options });
        return {
          directory: 'D:\\Films\\scenes\\Flows-three-001',
          width: 960,
          height: 540,
          fps: 12,
          timeline: {
            fps: 12,
            totalFrames: 12,
            shots: [{ index: 0, id: 's1', title: 'Sprint', duration: 1, start: 1, end: 12, frameCount: 12, stills: [0, 5, 11] }],
          },
        };
      },
      threeRenderFrame: async (id, payload) => {
        window.__threeCalls.frames.push({
          id,
          shotIndex: payload.shotIndex,
          frameOffset: payload.frameOffset,
          stillNumbers: payload.stillNumbers,
          isPng: /^data:image\/png;base64,[A-Za-z0-9+/=]{100,}$/.test(payload.dataUrl),
        });
        return { ok: true };
      },
      threeRenderFinish: async (id, payload) => {
        window.__threeCalls.finish.push({ id, sampleCount: payload.cameraSamplesByShot?.[0]?.length || 0 });
        const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
        return {
          directory: 'D:\\Films\\scenes\\Flows-three-001',
          blendFile: '',
          engine: 'three',
          motionFile: 'D:\\Films\\scenes\\Flows-three-001\\previs.mp4',
          shots: [{ title: 'Sprint', start: 1, end: 12, duration: 1, camera: 'wide', movement: 'static', action: 'Courier dashes past crate.', frames: [samplePng, samplePng, samplePng] }],
        };
      },
      localReferenceVideo: async (job) => ({ video: 'D:\\Films\\scenes\\Flows-three-001\\local.mp4', folder: 'D:\\Films\\scenes\\Flows-three-001', seconds: 1, job }),
    };
  });

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  const studio = page.locator('.scene-studio');
  const cameraCanvas = studio.locator('.ss-camera-preview canvas');
  const defaultShot = await cameraCanvas.screenshot();

  // Switch 3D look style in Scene panel and verify both select + WebGL canvas change visually.
  await studio.locator('[data-section-button="scene"]').click();
  const styleRadios = studio.getByRole('radiogroup', { name: '3D look style swatches' });
  const styleSelect = studio.locator('.ss-style-block select');
  await styleRadios.getByRole('radio', { name: 'Cel / Anime' }).click();
  await expect(styleSelect).toHaveValue('cel');
  expect((await cameraCanvas.screenshot()).equals(defaultShot)).toBe(false);

  await styleRadios.getByRole('radio', { name: 'Noir Sculpt' }).click();
  await expect(styleSelect).toHaveValue('noir-sculpt');
  expect((await cameraCanvas.screenshot()).equals(defaultShot)).toBe(false);

  // Switch to Render: Three.js works WITHOUT Blender, while Blender buttons stay disabled.
  await studio.locator('[data-section-button="render"]').click();
  await expect(studio.getByRole('button', { name: 'Build blockout and storyboard' })).toBeDisabled();
  const threeBtn = studio.getByRole('button', { name: 'Render with Three.js (Fast)' });
  await expect(threeBtn).toBeEnabled();
  const sizeSelect = studio.getByLabel('Render size');
  await expect(sizeSelect.locator('option[value="h3"]')).toHaveText('1152×640 (H3 Native)');
  await expect(studio.getByLabel('Also render Metric Z-Depth pass (Zero-Blender H3)')).toBeChecked();
  await sizeSelect.selectOption('draft');
  await threeBtn.click();

  // Confirm Three.js message in Photoreal/Local H3 and unlock Make real via FramingStrip first (while in Render).
  await expect(studio.getByText(/Rendered with Three\.js: Local H3 \(Edges\) and Online models below are ready/)).toBeVisible();

  const calls = await page.evaluate(() => window.__threeCalls);
  expect(calls.begin.length).toBe(1);
  expect(calls.begin[0].renderStyle).toBe('noir-sculpt');
  expect(calls.begin[0].options).toEqual({ motion: true, quality: 'draft', includeDepth: true });
  expect(calls.frames.length).toBe(12);
  expect(calls.frames.every((f) => f.isPng)).toBe(true);
  expect(calls.frames[0].stillNumbers).toEqual([1]);
  expect(calls.frames[5].stillNumbers).toEqual([2]);
  expect(calls.frames[11].stillNumbers).toEqual([3]);
  expect(calls.finish[0].sampleCount).toBeGreaterThanOrEqual(3);

  const localMake = studio.locator('.ss-local-ref').getByRole('button', { name: 'Make real on this PC' });
  await expect(localMake).toBeDisabled();
  await studio.getByRole('group', { name: 'Check the framing before making video' }).getByRole('button', { name: 'Looks right, make it' }).click();
  await expect(localMake).toBeEnabled();
  await expect(studio.locator('.ss-local-ref').getByLabel('Control guide').locator('option[value="depth"]')).toBeDisabled();

  // Switch to Storyboard section and confirm Storyboard appeared without "Open .blend".
  await studio.locator('[data-section-button="storyboard"]').click();
  await expect(studio.locator('.ss-board')).toBeVisible();
  await expect(studio.getByRole('button', { name: 'Open .blend' })).toHaveCount(0);
});

test('1152×640 (H3 Native) preset and Metric Z-Depth pass unlock Depth (3D Z-Depth) without Blender', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
      id: 'three-h3-depth-test',
      title: 'Rooftop leap',
      characters: [{ name: 'Courier' }],
      props: [{ id: 'crate', kind: 'box', name: 'Crate', x: 1.0, y: 0.2 }],
      shots: [{ id: 's1', title: 'Leap', duration: 1, action: 'Courier leaps across gap.' }],
    }));
    window.__threeDepthCalls = { begin: [], frames: [], localJobs: [] };
    window.desktop = {
      sceneSettings: async () => ({ executable: '', outputRoot: 'D:\\Films\\scenes' }),
      pluginStatus: async () => ({ providers: [] }),
      onOnlineReferenceEvent: () => () => {},
      onLocalReferenceEvent: () => () => {},
      onPhotorealEvent: () => () => {},
      saveScenePlan: async () => 'leap.scene',
      projectListTakes: async () => ({ ok: true, takes: [] }),
      threeRenderBegin: async (id, plan, options) => {
        window.__threeDepthCalls.begin.push({ id, options });
        const h3 = options?.quality === 'h3';
        return {
          directory: 'D:\\Films\\scenes\\Flows-three-h3',
          width: h3 ? 1152 : 1280,
          height: h3 ? 640 : 720,
          fps: 12,
          timeline: {
            fps: 12,
            totalFrames: 12,
            shots: [{ index: 0, id: 's1', title: 'Leap', duration: 1, start: 1, end: 12, frameCount: 12, stills: [0, 5, 11] }],
          },
        };
      },
      threeRenderFrame: async (id, payload) => {
        window.__threeDepthCalls.frames.push({
          hasBeauty: /^data:image\/png;base64,[A-Za-z0-9+/=]{50,}$/.test(payload.dataUrl || ''),
          hasDepth: /^data:image\/png;base64,[A-Za-z0-9+/=]{50,}$/.test(payload.depthDataUrl || ''),
        });
        return { ok: true };
      },
      threeRenderFinish: async () => {
        const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
        return {
          directory: 'D:\\Films\\scenes\\Flows-three-h3',
          blendFile: '',
          engine: 'three',
          motionFile: 'D:\\Films\\scenes\\Flows-three-h3\\previs.mp4',
          depthFile: 'D:\\Films\\scenes\\Flows-three-h3\\previs-depth.mp4',
          shots: [{
            title: 'Leap',
            start: 1,
            end: 12,
            duration: 1,
            camera: 'wide',
            movement: 'static',
            action: 'Courier leaps across gap.',
            frames: [samplePng, samplePng, samplePng],
            depthFile: 'D:\\Films\\scenes\\Flows-three-h3\\shot-01-depth.mp4',
          }],
        };
      },
      localReferenceVideo: async (job) => {
        window.__threeDepthCalls.localJobs.push(job);
        return { video: 'D:\\Films\\scenes\\Flows-three-h3\\local.mp4', folder: 'D:\\Films\\scenes\\Flows-three-h3', seconds: 1 };
      },
    };
  });

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  const studio = page.locator('.scene-studio');
  await studio.locator('[data-section-button="render"]').click();

  await studio.getByLabel('Render size').selectOption('h3');
  const depthToggle = studio.getByLabel('Also render Metric Z-Depth pass (Zero-Blender H3)');
  await expect(depthToggle).toBeChecked();

  await studio.getByRole('button', { name: 'Render with Three.js (Fast)' }).click();
  await expect(studio.getByRole('group', { name: 'Check the framing before making video' })).toBeVisible();

  const calls = await page.evaluate(() => window.__threeDepthCalls);
  expect(calls.begin[0].options).toEqual({ motion: true, quality: 'h3', includeDepth: true });
  expect(calls.frames).toHaveLength(12);
  expect(calls.frames.every((f) => f.hasBeauty && f.hasDepth)).toBe(true);

  await studio.getByRole('group', { name: 'Check the framing before making video' }).getByRole('button', { name: 'Looks right, make it' }).click();
  const controlSelect = studio.locator('.ss-local-ref').getByLabel('Control guide');
  await expect(controlSelect.locator('option[value="depth"]')).toBeEnabled();
  await controlSelect.selectOption('depth');
  await expect(controlSelect).toHaveValue('depth');
  await expect(studio.locator('.ss-local-ref').getByText(/Three\.js Metric 1\/z Depth/)).toBeVisible();

  await depthToggle.uncheck();
  await expect(depthToggle).not.toBeChecked();
});
