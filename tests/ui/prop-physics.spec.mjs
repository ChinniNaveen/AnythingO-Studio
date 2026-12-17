import { expect, test } from '@playwright/test';

// Issue #191: Physics and cloth on a prop. Blender bakes them (tests/prop-physics.test.mjs); this checks the controls.
test.use({ deviceScaleFactor: 2 });

const scene = { id: 'physics', title: 'Wall falls', characters: [{ name: 'Surya' }],
  shots: [{ id: 'one', title: 'Calm', duration: 2, prompt: 'Calm.' }, { id: 'two', title: 'The wall falls', duration: 4, prompt: 'The wall falls.' }] };

test('a block wall falls at a time with a push; a box becomes a flag in the wind; solid and cloth exclude each other', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.addInitScript((plan) => localStorage.setItem('anythingoflow-scene-plan', JSON.stringify(plan)), scene);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.locator('[data-section-button="assets"]').click();
  const panel = page.locator('[data-studio-panel="assets"]');
  await panel.getByRole('button', { name: '+ Block wall' }).click();
  const wall = panel.locator('.ss-card').filter({ has: page.getByRole('textbox', { name: 'Prop 1 name' }) });
  await expect(wall.getByRole('textbox', { name: 'Prop 1 name' })).toHaveValue('Block wall');

  await wall.getByText('Physics and cloth', { exact: true }).click();
  await expect(wall.getByLabel('Prop 1 cloth')).toHaveCount(0); // separate blocks can't be cloth
  await wall.getByLabel('Prop 1 physics').selectOption('falls');
  await expect(wall.getByText('Physics and cloth · Falls (solid)')).toBeVisible();
  await expect(wall.getByText(/With no push a stack usually just stands there/)).toBeVisible();
  await wall.getByLabel('Starts in').selectOption('two');
  await wall.getByLabel('Starts at (seconds)').fill('1');
  await wall.getByLabel('Push').selectOption('strong');
  await wall.getByRole('combobox', { name: 'Falls', exact: true }).selectOption('left');
  await expect(wall.getByText(/With no push/)).toHaveCount(0);
  await expect(wall.getByLabel('Starts at (seconds)')).toHaveValue('1');
  await wall.getByLabel('Starts at (seconds)').fill('5');
  await expect(wall.getByText('That is after the last shot ends (4 s), so it never falls on screen.')).toBeVisible();
  await wall.getByLabel('Starts in').selectOption('one');
  await expect(wall.getByText('That is after this shot ends (2 s), so it falls in a later shot.')).toBeVisible();
  await wall.getByLabel('Starts in').selectOption('two');
  await wall.getByLabel('Starts at (seconds)').fill('1');
  await wall.locator('.ss-prop-motion').scrollIntoViewIfNeeded();
  await wall.screenshot({ path: 'test-results/prop-physics-wall.png' });

  await panel.getByRole('button', { name: '+ Box' }).click();
  const box = panel.locator('.ss-card').filter({ has: page.getByRole('textbox', { name: 'Prop 2 name' }) });
  await box.getByText('Physics and cloth', { exact: true }).click();
  await box.getByLabel('Prop 2 cloth').selectOption('flag');
  await box.getByLabel('Wind').selectOption('strong');
  await expect(box.getByText('Physics and cloth · Flag cloth')).toBeVisible();
  await expect(box.getByText(/settles for 2 seconds before the first shot/)).toBeVisible();
  await box.getByLabel('Pinned at').selectOption('character');
  await expect(box.getByText(/moves with the nearest character/)).toBeVisible();
  await box.locator('.ss-prop-motion').scrollIntoViewIfNeeded();
  await box.screenshot({ path: 'test-results/prop-physics-cloth.png' });

  // A prop is a solid or a cloth: choosing a physics clears the cloth.
  await box.getByLabel('Prop 2 physics').selectOption('static');
  await expect(box.getByLabel('Prop 2 cloth')).toHaveValue('');
  await expect(box.getByText('Physics and cloth · Floor or wall (does not move)')).toBeVisible();
  // The wall keeps its settings.
  await expect(wall.getByLabel('Push')).toHaveValue('strong');
  await expect(wall.getByLabel('Starts in')).toHaveValue('two');
});
