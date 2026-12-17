import { expect, test } from '@playwright/test';

// A 3D Studio shot made real on this PC: MiniMax H3 follows the motion preview, pictures set who and where.
// The desktop is mocked: nothing runs.
test.use({ deviceScaleFactor: 2 });

test('make real on this PC: pictures with roles, prompt sections, the H3 ComfyUI address, then make', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
      id: 'bridge', title: 'Bridge chase', characters: [{ name: 'Surya' }, { name: 'Arjun' }],
      shots: [{ id: 'run', title: 'Run across', duration: 4.5, action: 'Two men sprint across the bridge towards the camera.', prompt: 'Rainy night.' }],
    }));
    window.sent = [];
    window.desktop = {
      sceneSettings: async () => ({ executable: 'C:\\Blender\\blender.exe', outputRoot: 'D:\\Films\\scenes' }),
      renderScene: async () => ({ directory: 'D:\\Films\\scenes\\bridge-v001', blendFile: 'D:\\Films\\scenes\\bridge-v001\\scene.blend', motionFile: 'D:\\Films\\scenes\\bridge-v001\\previs.mp4',
        shots: [{ frames: ['', '', ''] }] }),
      pluginStatus: async () => ({ providers: [] }),
      pickFiles: async () => { window.picks = (window.picks || 0) + 1; return [{ path: window.picks === 1 ? 'D:\\Films\\sheets\\Surya Hero.png' : 'D:\\Films\\plates\\block.png' }]; },
      onOnlineReferenceEvent: () => () => {},
      onLocalReferenceEvent: () => () => {},
      onPhotorealEvent: () => () => {},
      localReferenceVideo: async (job) => { window.sent.push(job); return { video: 'D:\\Films\\scenes\\bridge-v001\\local\\shot-01-h3-local-v001\\take.mp4', folder: 'D:\\Films\\scenes\\bridge-v001\\local\\shot-01-h3-local-v001', seconds: 4.46 }; },
      saveScenePlan: async () => 'bridge.scene',
    };
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.locator('[data-section-button="render"]').click();
  await page.getByRole('button', { name: 'Build motion preview' }).click();
  const panel = page.locator('.ss-local-ref');
  await expect(panel.getByText('Make real on this PC (free)')).toBeVisible();
  await expect(panel.getByText('107 frames at 24 fps (4.46 s).')).toBeVisible();

  const make = panel.getByRole('button', { name: 'Make real on this PC' });
  await expect(make).toBeDisabled(); // framing not checked yet
  await page.getByRole('group', { name: 'Check the framing before making video' }).getByRole('button', { name: 'Looks right, make it' }).click();
  await expect(make).toBeEnabled(); // pictures are optional

  await panel.getByRole('button', { name: /Add the character sheet/ }).click();
  await panel.getByRole('button', { name: /Add another picture/ }).click();
  await panel.getByLabel(/Picture 1:/).fill('Surya: young Indian man, wavy black hair, black hoodie');
  await expect(panel.getByLabel(/Picture 2:/)).toHaveAttribute('placeholder', 'the place and colours');

  await panel.getByRole('button', { name: /Add the prompt sections/ }).click();
  const prompt = page.locator('.ss-photoreal > label textarea').first();
  await expect(prompt).toHaveValue(/^Rainy night\.\nSummary: Photoreal 35mm film\. Two men sprint/);
  await expect(prompt).toHaveValue(/Timeline: 0\.00-4\.50s:/);
  await expect(panel.getByLabel('Include timed camera brief')).toBeChecked();
  await expect(panel.locator('.hint', { hasText: 'Run across (4.50s)' })).toBeVisible();

  const address = panel.getByLabel('ComfyUI with H3');
  await address.fill('http://example.com');
  await expect(address).toHaveAttribute('aria-invalid', 'true');
  await expect(make).toBeDisabled();
  await address.fill('http://127.0.0.1:8189');
  await expect(make).toBeEnabled();

  const controlSelect = panel.getByLabel('Control guide');
  await expect(controlSelect).toHaveValue('canny');
  await expect(controlSelect.locator('option[value="depth"]')).toBeEnabled();
  const strengthSlider = panel.getByLabel('Control strength');
  await expect(strengthSlider).toHaveValue('1');
  await expect(panel.locator('output')).toHaveText('1.00');

  await panel.scrollIntoViewIfNeeded();
  await panel.screenshot({ path: 'test-results/local-reference-video.png' });

  await make.click();
  await expect(panel.locator('.ss-local-takes li')).toHaveCount(1);
  const [job] = await page.evaluate(() => window.sent);
  expect(job.comfy).toBe('http://127.0.0.1:8189');
  expect(job.pictures).toEqual(['D:\\Films\\sheets\\Surya Hero.png', 'D:\\Films\\plates\\block.png']);
  expect(job.roles[0]).toMatch(/^Surya/);
  expect(job.size).toBe('wide');
  expect(job.seconds).toBe(4.5);
  expect(job.controlMode).toBe('canny');
  expect(job.strength).toBe(1);
  expect(job.blendFile).toBe('D:\\Films\\scenes\\bridge-v001\\scene.blend');
  expect(job.cameraBrief?.shotSummary).toContain('Run across (4.50s)');
  expect(job.cameraBrief?.segments?.[0]?.timestamp).toBe('0.00-4.50s');
  expect(job.muteBlockoutVideo).toBe(false);
  expect(job.hasSeparateAudio).toBe(false);
});

test('depth control mode, custom strength slider, and blendFile fallback in LocalReferenceVideo', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
      id: 'bridge-depth', title: 'Bridge chase', characters: [{ name: 'Surya' }],
      shots: [{ id: 'run', title: 'Run across', duration: 4.5, action: 'He sprints.', prompt: 'Rainy night.' }],
    }));
    window.sent = [];
    window.hasBlend = true;
    window.desktop = {
      sceneSettings: async () => ({ executable: 'C:\\Blender\\blender.exe', outputRoot: 'D:\\Films\\scenes' }),
      renderScene: async () => ({
        directory: window.hasBlend ? 'D:\\Films\\scenes\\bridge-v001' : 'D:\\Films\\scenes\\bridge-v002',
        ...(window.hasBlend ? { blendFile: 'D:\\Films\\scenes\\bridge-v001\\scene.blend' } : {}),
        motionFile: window.hasBlend ? 'D:\\Films\\scenes\\bridge-v001\\previs.mp4' : 'D:\\Films\\scenes\\bridge-v002\\previs.mp4',
        shots: [{ frames: window.hasBlend ? ['', '', ''] : [] }],
      }),
      pluginStatus: async () => ({ providers: [] }),
      onOnlineReferenceEvent: () => () => {},
      onLocalReferenceEvent: () => () => {},
      onPhotorealEvent: () => () => {},
      localReferenceVideo: async (job) => { window.sent.push(job); return { video: 'D:\\Films\\scenes\\bridge-v001\\local\\shot-01-h3-local-v001\\take.mp4', folder: 'D:\\Films\\scenes\\bridge-v001\\local\\shot-01-h3-local-v001', seconds: 4.46 }; },
      saveScenePlan: async () => 'bridge.scene',
    };
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.locator('[data-section-button="render"]').click();
  await page.getByRole('button', { name: 'Build motion preview' }).click();
  await page.getByRole('group', { name: 'Check the framing before making video' }).getByRole('button', { name: 'Looks right, make it' }).click();

  const panel = page.locator('.ss-local-ref');
  const controlSelect = panel.getByLabel('Control guide');
  await controlSelect.selectOption('depth');
  await expect(controlSelect).toHaveValue('depth');

  const strengthSlider = panel.getByLabel('Control strength');
  await strengthSlider.fill('0.65');
  await expect(panel.locator('output')).toHaveText('0.65');

  await panel.getByRole('button', { name: 'Make real on this PC' }).click();
  await expect(panel.locator('.ss-local-takes li')).toHaveCount(1);
  const [depthJob] = await page.evaluate(() => window.sent);
  expect(depthJob.controlMode).toBe('depth');
  expect(depthJob.strength).toBe(0.65);
  expect(depthJob.blendFile).toBe('D:\\Films\\scenes\\bridge-v001\\scene.blend');

  // Rebuilding without blendFile disables Depth and falls back to Canny cleanly.
  await page.evaluate(() => { window.hasBlend = false; });
  await page.getByRole('button', { name: 'Build motion preview' }).click();
  await expect(controlSelect).toHaveValue('canny');
  await expect(controlSelect.locator('option[value="depth"]')).toBeDisabled();
  await expect(panel.locator('.hint', { hasText: 'Build the scene in Blender first to use Depth (Blender 3D).' })).toBeVisible();

  await panel.getByRole('button', { name: 'Make real on this PC' }).click();
  await expect.poll(() => page.evaluate(() => window.sent.length)).toBe(2);
  const [, fallbackJob] = await page.evaluate(() => window.sent);
  expect(fallbackJob.controlMode).toBe('canny');
  expect(fallbackJob.blendFile).toBe('');
});

test('unchecking timed camera brief omits cameraBrief and forwards hasSeparateAudio', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
      id: 'bridge-audio', title: 'Bridge chase', characters: [{ name: 'Surya' }],
      music: { file: 'D:\\Films\\audio\\chase.wav' },
      shots: [{ id: 'run', title: 'Run across', duration: 4.5, action: 'He sprints.', prompt: 'Rainy night.' }],
    }));
    window.sent = [];
    window.desktop = {
      sceneSettings: async () => ({ executable: 'C:\\Blender\\blender.exe', outputRoot: 'D:\\Films\\scenes' }),
      renderScene: async () => ({ directory: 'D:\\Films\\scenes\\bridge-v001', blendFile: 'D:\\Films\\scenes\\bridge-v001\\scene.blend', motionFile: 'D:\\Films\\scenes\\bridge-v001\\previs.mp4',
        shots: [{ frames: ['', '', ''] }] }),
      pluginStatus: async () => ({ providers: [] }),
      onOnlineReferenceEvent: () => () => {},
      onLocalReferenceEvent: () => () => {},
      onPhotorealEvent: () => () => {},
      localReferenceVideo: async (job) => { window.sent.push(job); return { video: 'D:\\Films\\scenes\\bridge-v001\\local\\shot-01-h3-local-v001\\take.mp4', folder: 'D:\\Films\\scenes\\bridge-v001\\local\\shot-01-h3-local-v001', seconds: 4.46 }; },
      saveScenePlan: async () => 'bridge.scene',
    };
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.locator('[data-section-button="render"]').click();
  await page.getByRole('button', { name: 'Build motion preview' }).click();
  await page.getByRole('group', { name: 'Check the framing before making video' }).getByRole('button', { name: 'Looks right, make it' }).click();

  const panel = page.locator('.ss-local-ref');
  const briefToggle = panel.getByLabel('Include timed camera brief');
  await expect(briefToggle).toBeChecked();
  await expect(panel.locator('.hint', { hasText: 'Muted blockout audio' })).toBeVisible();
  await briefToggle.uncheck();

  await panel.getByRole('button', { name: /Add the prompt sections/ }).click();
  const prompt = page.locator('.ss-photoreal > label textarea').first();
  await expect(prompt).toHaveValue(/Timeline: 0-1\.5s/);

  await panel.getByRole('button', { name: 'Make real on this PC' }).click();
  await expect(panel.locator('.ss-local-takes li')).toHaveCount(1);
  const [job] = await page.evaluate(() => window.sent);
  expect(job.cameraBrief).toBeNull();
  expect(job.muteBlockoutVideo).toBe(false);
  expect(job.hasSeparateAudio).toBe(true);
});
