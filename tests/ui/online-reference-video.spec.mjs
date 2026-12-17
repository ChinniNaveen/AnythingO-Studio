import { expect, test } from '@playwright/test';

// Issue #188: a 3D Studio shot goes to a paid model with its motion preview as the reference video. Two models, a per-shot
// pick with a scene default, the price before the tick, and "Make both". The desktop is mocked: nothing is sent anywhere.
test.use({ deviceScaleFactor: 2 });

test('3D preview to an online model: switch model, see the price, tick, make both', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
      id: 'bridge', title: 'Bridge chase', characters: [{ name: 'Surya' }, { name: 'Arjun' }],
      shots: [{ id: 'run', title: 'Run across', duration: 5, prompt: 'Two men sprint across the rope bridge at dusk.' }, { id: 'grab', title: 'Grab', duration: 4 }],
    }));
    window.sent = [];
    window.desktop = {
      sceneSettings: async () => ({ executable: 'C:\\Blender\\blender.exe', outputRoot: 'D:\\Films\\scenes' }),
      renderScene: async () => ({ directory: 'D:\\Films\\scenes\\bridge-v001', blendFile: 'D:\\Films\\scenes\\bridge-v001\\scene.blend', motionFile: 'D:\\Films\\scenes\\bridge-v001\\previs.mp4',
        shots: [{ frames: ['', '', ''] }, { frames: ['', '', ''] }] }),
      pluginStatus: async () => ({ providers: [{ id: 'fal', hasKey: true }] }),
      pickFiles: async () => { window.picks = (window.picks || 0) + 1; return [{ path: `D:\\Films\\sheets\\sheet-${window.picks}.png` }]; },
      onOnlineReferenceEvent: () => () => {},
      onPhotorealEvent: () => () => {},
      onlineReferenceVideo: async (job) => { window.sent.push(job); return { video: `D:\\Films\\scenes\\bridge-v001\\online\\shot-01-${job.model}-v001.mp4`, name: job.model.startsWith('kling') ? 'Kling 3.0 Motion Control' : 'Seedance 2.5', usd: job.model.startsWith('kling') ? 0.84 : 1.24 }; },
      saveScenePlan: async (json) => { window.savedStudio = json; return 'bridge.scene'; },
    };
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.locator('[data-section-button="render"]').click();
  await page.getByRole('button', { name: 'Build motion preview' }).click();
  const panel = page.locator('.ss-online-ref');
  await expect(panel.getByText('Make with an online model')).toBeVisible();

  const model = panel.getByLabel(/^Model for shot 1/);
  await expect(model).toHaveValue('seedance-2.5-reference');
  await expect(panel.locator('.ss-online-price')).toContainText('$1.24'); // 480p draft by default
  await panel.getByLabel('Size').selectOption('720p');
  await expect(panel.locator('.ss-online-price')).toContainText('$2.78');
  await panel.getByLabel('Size').selectOption('480p');

  await model.selectOption('kling-3-motion-control');
  await expect(panel.locator('.ss-online-price')).toContainText('Kling 3.0 Motion Control: 5 s, about $0.84');
  await expect(panel.getByText(/one character picture/i).first()).toBeVisible();
  await panel.getByRole('button', { name: /Use Kling 3.0 Motion Control for every shot/ }).click();

  const make = panel.getByRole('button', { name: 'Make with Kling 3.0 Motion Control' });
  await expect(make).toBeDisabled(); // no tick, no picture, framing not checked
  // #192: the build's start, middle and end frames are confirmed before anything is sent.
  await page.getByRole('group', { name: 'Check the framing before making video' }).getByRole('button', { name: 'Looks right, make it' }).click();
  await panel.getByRole('button', { name: /Add character sheets/ }).click();
  await panel.getByRole('button', { name: /^Pictures \(1\)/ }).click();
  await expect(panel.getByLabel('I agree to pay this from my fal account')).not.toBeChecked();
  await panel.getByLabel('I agree to pay this from my fal account').check();
  await expect(make).toBeEnabled();
  await panel.scrollIntoViewIfNeeded();
  await panel.screenshot({ path: 'test-results/online-reference-video.png' });

  await panel.getByRole('button', { name: 'Make both' }).click();
  await expect(panel.locator('.ss-online-takes li')).toHaveCount(2);
  const sent = await page.evaluate(() => window.sent);
  expect(sent.map((job) => job.model)).toEqual(['seedance-2.5-reference', 'kling-3-motion-control']);
  expect(sent[0]).toMatchObject({ directory: 'D:\\Films\\scenes\\bridge-v001', shotIndex: 0, resolution: '480p', seconds: 5, prompt: 'Two men sprint across the rope bridge at dusk.' });
  expect(sent[0].pictures).toHaveLength(2);
  await expect(panel.getByLabel('I agree to pay this from my fal account')).not.toBeChecked(); // a tick covers one run

  await page.getByRole('button', { name: 'Save plan', exact: true }).click();
  const saved = JSON.parse(await page.evaluate(() => window.savedStudio));
  expect(saved.onlineModel).toBe('kling-3-motion-control');
  expect(saved.shots[0].onlineModel).toBe('kling-3-motion-control');
});

test('with no fal key the panel says how to add one and Make stays off', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({ id: 'k', title: 'Key', characters: [{ name: 'A' }], shots: [{ id: 's', title: 'S', duration: 5, prompt: 'A walks.' }] }));
    window.desktop = {
      sceneSettings: async () => ({ executable: 'C:\\Blender\\blender.exe', outputRoot: 'D:\\Films\\scenes' }),
      renderScene: async () => ({ directory: 'D:\\Films\\scenes\\k-v001', blendFile: 'D:\\Films\\scenes\\k-v001\\scene.blend', motionFile: 'D:\\Films\\scenes\\k-v001\\previs.mp4', shots: [{ frames: ['', '', ''] }] }),
      pluginStatus: async () => ({ providers: [{ id: 'fal', hasKey: false }] }),
      onOnlineReferenceEvent: () => () => {}, onPhotorealEvent: () => () => {},
      onlineReferenceVideo: async () => { window.sentAnyway = true; },
    };
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.locator('[data-section-button="render"]').click();
  await page.getByRole('button', { name: 'Build motion preview' }).click();
  const panel = page.locator('.ss-online-ref');
  await expect(panel.getByText(/Add your fal key in Plugins/)).toBeVisible();
  await panel.getByLabel('I agree to pay this from my fal account').check();
  await expect(panel.getByRole('button', { name: 'Make with Seedance 2.5' })).toBeDisabled();
  expect(await page.evaluate(() => window.sentAnyway)).toBeUndefined();
});
