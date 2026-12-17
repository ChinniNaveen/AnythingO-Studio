import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// Issue #192: a framing check (start, middle, end) before any video is made, lens by feel, and the same strip for agents.
test.use({ deviceScaleFactor: 2 });

const scene = { id: 'collapse', title: 'Wall falls', characters: [{ name: 'Surya' }],
  shots: [{ id: 'wide', title: 'The wall falls', duration: 4, prompt: 'The wall topples toward the camera.' }] };

test('Check framing shows start, middle and end; lens feel sets the field of view', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.addInitScript((plan) => localStorage.setItem('anythingoflow-scene-plan', JSON.stringify(plan)), scene);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.locator('[data-section-button="camera"]').click();
  const card = page.locator('[data-studio-panel="camera"]');
  await card.getByRole('button', { name: 'Add camera' }).click();

  const feel = card.getByLabel('Lens feel');
  await expect(feel).toHaveValue(''); // a new camera at 45° is between feels: Custom
  await feel.selectOption('hero');
  await expect(card.getByLabel('Vertical field of view (°)')).toHaveValue('16.1');
  await expect(feel).toHaveValue('hero');
  await card.getByLabel('Camera assigned to shot').selectOption({ index: 1 });

  const strip = card.getByRole('group', { name: 'Framing check' });
  await expect(strip).toHaveCount(0);
  await expect.poll(async () => {
    await card.getByRole('button', { name: 'Check framing' }).click();
    return strip.locator('img').count();
  }).toBe(3);
  await expect(strip.locator('figcaption')).toHaveText(['Startframe 1', 'Middleframe 24', 'Endframe 48']);
  for (const img of await strip.locator('img').all()) await expect(img).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  await card.scrollIntoViewIfNeeded();
  await card.screenshot({ path: 'test-results/framing-check-camera.png' });

  // Changing the shot clears the old strip so it never shows a stale camera.
  await feel.selectOption('wide');
  await expect(strip).toHaveCount(0);
});

test('Render asks for the framing check before making video; Fix the camera opens Camera', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.addInitScript((plan) => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify(plan));
    const pixel = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="#678"/></svg>');
    window.sent = [];
    window.desktop = {
      sceneSettings: async () => ({ executable: 'C:\\Blender\\blender.exe', outputRoot: 'D:\\Films\\scenes' }),
      renderScene: async () => ({ directory: 'D:\\Films\\scenes\\collapse-v001', blendFile: 'D:\\Films\\scenes\\collapse-v001\\scene.blend',
        motionFile: 'D:\\Films\\scenes\\collapse-v001\\previs.mp4', shots: [{ frames: [pixel, pixel, pixel] }] }),
      pluginStatus: async () => ({ providers: [{ id: 'fal', hasKey: true }] }),
      onOnlineReferenceEvent: () => () => {}, onPhotorealEvent: () => () => {},
      onlineReferenceVideo: async (job) => { window.sent.push(job); return { video: 'D:\\x\\shot-01.mp4', name: 'Seedance 2.5', usd: 1 }; },
    };
  }, scene);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.locator('[data-section-button="render"]').click();
  await page.getByRole('button', { name: 'Build motion preview' }).click();

  const gate = page.getByRole('group', { name: 'Check the framing before making video' });
  await expect(gate.locator('img')).toHaveCount(3);
  await expect(gate.locator('figcaption')).toHaveText(['Startframe 1', 'Middleframe 24', 'Endframe 48']);
  const online = page.locator('.ss-online-ref');
  await online.getByLabel('I agree to pay this from my fal account').check();
  const make = online.getByRole('button', { name: 'Make with Seedance 2.5' });
  await expect(make).toBeDisabled();
  await expect(online.getByText(/Check the framing at the top of Render first/)).toBeVisible();
  await gate.scrollIntoViewIfNeeded();
  await page.locator('.ss-photoreal').screenshot({ path: 'test-results/framing-check-gate.png' });

  await gate.getByRole('button', { name: 'Fix the camera' }).click();
  await expect(page.locator('[data-studio-panel="camera"]')).toBeVisible();

  await page.locator('[data-section-button="render"]').click();
  await gate.getByRole('button', { name: 'Looks right, make it' }).click();
  await expect(gate).toHaveCount(0);
  await expect(page.getByText('Framing checked for this build.')).toBeVisible();
  await online.getByLabel('I agree to pay this from my fal account').check();
  await expect(make).toBeEnabled();
  await make.click();
  await expect.poll(() => page.evaluate(() => window.sent.length)).toBe(1);
});

test('agents get the framing strip as one picture with the frame numbers', async ({ page }, testInfo) => {
  await page.addInitScript((plan) => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify(plan));
    const listeners = new Set();
    let reply;
    window.studioCommand = (name, args = {}, client = 'chat') => new Promise(resolve => {
      reply = resolve;
      for (const listener of listeners) listener({ id: 'request', name, args, client });
    });
    window.desktop = { onAgentCommand: callback => { listeners.add(callback); return () => listeners.delete(callback); }, agentReply: (_, result) => reply(result) };
  }, scene);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Allow agent viewing', exact: true }).click();
  const call = (name, args = {}, client = 'claude') => page.evaluate(params => window.studioCommand(...params), [name, args, client]);
  await expect.poll(async () => (await call('studio3d_context')).capabilities?.captureShotCamera).toBe(true);
  const result = await call('studio3d_capture', { sceneId: 'collapse', strip: true });
  expect(result).toMatchObject({ status: 'completed', shotId: 'wide', strip: [{ label: 'Start', frame: 0 }, { label: 'Middle', frame: 23 }, { label: 'End', frame: 47 }] });
  expect(result.image).toMatch(/^\/9j\//);
  const file = testInfo.outputPath('framing-strip.jpg');
  const bytes = Buffer.from(result.image, 'base64');
  await writeFile(file, bytes);
  await writeFile('test-results/framing-strip-agent.jpg', bytes);
  // JPEG size from the SOF0 marker: three 426x240 frames side by side.
  const sof = bytes.indexOf(Buffer.from([0xff, 0xc0]));
  expect([bytes.readUInt16BE(sof + 7), bytes.readUInt16BE(sof + 5)]).toEqual([1278, 240]);
});
