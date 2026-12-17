import { expect, test } from '@playwright/test';

// Issue #190: Rig this character. The desktop bridge is mocked; tests/rig-character.test.mjs runs the real Blender script.
test.use({ deviceScaleFactor: 2 });

const scene = { id: 'rig', title: 'Rig test', characters: [{ name: 'Surya', model: 'D:\\Models\\surya.glb' }],
  shots: [{ id: 'wide', title: 'Walk in', duration: 4, prompt: 'Surya walks in.' }] };

function mockDesktop(withBlender) {
  return [({ plan, withBlender }) => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify(plan));
    const picture = (fill) => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${fill}"/></svg>`);
    window.rigCalls = [];
    window.desktop = {
      sceneSettings: async () => ({ executable: withBlender ? 'C:\\Blender\\blender.exe' : '', outputRoot: 'D:\\Films\\scenes' }),
      pluginStatus: async () => ({ providers: [] }),
      onOnlineReferenceEvent: () => () => {}, onPhotorealEvent: () => () => {},
      modelInfo: async (file) => /-rig-v\d+/.test(file) ? { rigged: true, joints: 22, boneNames: [], clips: [], meshes: 1 }
        : { rigged: false, joints: 0, boneNames: [], clips: [], meshes: 1 },
      onRigCharacter: (callback) => { window.rigProgress = callback; return () => {}; },
      rigCharacter: async (job, file) => {
        window.rigCalls.push(file); window.lastRigJob = job;
        await new Promise((resolve) => { window.finishRig = resolve; });
        return { folder: 'D:\\Models\\surya-rig-v001', model: 'D:\\Models\\surya-rig-v001\\rigged.glb',
          report: { ok: true, bones: 22, points_with_no_bone: 0, bones_with_no_points: [], edges_over_2x_in_bend_pct: 0.4, foot_drift_when_hips_drop_pct_of_height: 0,
            walk_clip: { name: 'walk', stride_m: 0.92, planted_foot_slide_pct_of_height: 0 } },
          pictures: [picture('#8a9'), picture('#9ab'), picture('#abc')] };
      },
      cancelScene: async () => {},
    };
  }, { plan: scene, withBlender }];
}

async function openCharacters(page) {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.locator('[data-section-button="characters"]').click();
  return page.locator('[data-studio-panel="characters"]');
}

test('Rig this character makes a rigged copy, shows the Rig check, and can go back to the original', async ({ page }) => {
  await page.addInitScript(...mockDesktop(true));
  const card = await openCharacters(page);
  const rig = card.getByRole('button', { name: 'Rig this character' });
  await expect(rig).toBeEnabled();
  await rig.click();
  await expect(card.getByRole('button', { name: /Rigging/ })).toBeDisabled();
  await expect(card.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(card.getByRole('status')).toHaveText('Starting Blender…');
  await page.evaluate(() => window.rigProgress({ id: 'other-job', step: 1, total: 6, words: 'Nope' }));
  await expect(card.getByRole('status')).toHaveText('Starting Blender…');
  // Progress lines from this job show; an edit made while it runs is kept when the rig lands.
  const jobId = await page.evaluate(() => window.lastRigJob);
  expect(jobId).toBeTruthy();
  await page.evaluate((id) => window.rigProgress({ id, step: 2, total: 6, words: 'Skinning: giving every point a bone' }), jobId);
  await expect(card.getByRole('status')).toHaveText('Step 2 of 6: Skinning: giving every point a bone…');
  await card.getByLabel('Character 1 name').fill('Surya K');
  await page.evaluate(() => window.finishRig());

  const check = card.getByRole('group', { name: 'Rig check' });
  await expect(check.locator('img')).toHaveCount(3);
  await expect(check.locator('li')).toHaveText(['✓ Every point has a bone.', '✓ Every bone moves part of the body.',
    '✓ Stretch in bends: 0.4 % (good under 1 %).', '✓ Feet stay planted when the hips drop.']);
  await expect(card.getByText('Rigged: 22 bones · clips: walk')).toBeVisible();
  // It walks at once: the walk clip and its stride are filled in, so an actor path keeps the feet planted.
  await expect(card.getByLabel('GLB animation clip')).toHaveValue('walk');
  await expect(card.getByLabel('Stride (metres per clip loop)')).toHaveValue('0.92');
  await expect(card.getByText('surya-rig-v001\\rigged.glb')).toBeVisible();
  await expect(card.getByLabel('Character 1 name')).toHaveValue('Surya K');
  expect(await page.evaluate(() => window.rigCalls)).toEqual(['D:\\Models\\surya.glb']);
  await check.scrollIntoViewIfNeeded();
  await card.screenshot({ path: 'test-results/rig-check-card.png' });

  // The original is one click away (normalizeScenePlan keeps originalModel in the saved plan: tests/rig-character.test.mjs).
  await card.getByRole('button', { name: 'Use the model before rigging' }).click();
  await expect(card.getByText('Models\\surya.glb')).toBeVisible();
  await expect(card.getByLabel('GLB animation clip')).toHaveValue('');
  await expect(card.getByRole('button', { name: 'Rig this character' })).toBeEnabled();
});

test('Rig this character asks for Blender first', async ({ page }) => {
  await page.addInitScript(...mockDesktop(false));
  const card = await openCharacters(page);
  await expect(card.getByRole('button', { name: 'Rig this character' })).toBeDisabled();
  await expect(card.getByText('Choose Blender in Render first.')).toBeVisible();
});
