import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.use({ channel: 'chrome' });

async function openEncounter(page) {
  await page.goto('/');
  await page.getByRole('button', { name: '3D Studio', exact: true }).click();
  const studio = page.locator('.scene-studio');
  await studio.getByRole('button', { name: 'Open 24 fps demo' }).click();
  return studio;
}

test('the read-only demo cuts to named cameras on frames 96 and 192', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const studio = await openEncounter(page);
  const transport = studio.getByRole('group', { name: 'Shot playback' });
  const frame = transport.getByRole('slider', { name: 'Shot frame' });
  const viewfinder = studio.locator('.ss-camera-preview');
  await expect(frame).toHaveAttribute('max', '287');
  await expect(frame).toHaveValue('0');
  await expect(studio.getByRole('button', { name: 'Save plan', exact: true })).toBeDisabled();
  await expect(viewfinder.getByText('Wide establishing', { exact: true })).toBeVisible();
  const canvas = viewfinder.locator('canvas');
  const original = await canvas.screenshot();
  await studio.getByRole('combobox', { name: 'Editor orientation' }).selectOption('top');
  expect((await canvas.screenshot()).equals(original)).toBe(true);
  for (const [nextFrame, title] of [[96, 'Side tracking'], [192, 'Medium follow']]) {
    await transport.getByRole('button', { name: 'Next shot' }).click();
    await expect(frame).toHaveValue(String(nextFrame));
    await expect(viewfinder.getByText(title, { exact: true })).toBeVisible();
    const shot = await canvas.screenshot();
    await transport.getByRole('button', { name: 'Previous frame' }).click();
    await expect(frame).toHaveValue(String(nextFrame - 1));
    await transport.getByRole('button', { name: 'Next frame' }).click();
    expect((await canvas.screenshot()).equals(shot)).toBe(true);
  }
});

test('metre stage edits and locked numeric prop transforms survive save and reopen', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const studio = await openEncounter(page);
  const button = name => studio.getByRole('button', { name, exact: true });
  await button('Make an editable copy').click();
  await button('Scene').click();
  const width = studio.getByRole('spinbutton', { name: 'Stage width (m)' });
  await width.fill('44');
  await width.press('Enter');
  await expect(studio.locator('.ss-stage-wrap').getByText('44 × 18 m · 1 m grid')).toBeVisible();
  await button('Assets').click();
  const card = studio.getByRole('textbox', { name: 'Prop 1 name', exact: true }).locator('../..');
  await card.getByText('Base transform', { exact: true }).click();
  const x = card.getByRole('spinbutton', { name: 'X (m)', exact: true });
  await x.fill('2.75');
  await x.press('Enter');
  await card.getByRole('checkbox', { name: 'Lock placement' }).check();
  await expect(x).toBeDisabled();
  await card.getByRole('button', { name: 'Duplicate prop' }).click();
  const downloading = page.waitForEvent('download');
  await button('Save plan').click();
  const file = await downloading;
  expect(file.suggestedFilename()).toMatch(/\.scene$/);
  const saved = JSON.parse(await readFile(await file.path(), 'utf8'));
  expect(saved.stage.width).toBe(44);
  expect(saved.props[0]).toMatchObject({ x: 2.75, locked: true });
  expect(saved.props.at(-1)).toMatchObject({ x: 3, name: saved.props[0].name + ' copy' });
  expect(saved.cameras).toHaveLength(3);
  expect(saved.shots.map(shot => shot.cameraId)).toEqual(saved.cameras.map(camera => camera.id));
  await studio.locator('.ss-head input[type=file]').setInputFiles({
    name: 'platform.scene', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)),
  });
  await expect(studio.locator('.ss-stage-wrap').getByText('44 × 18 m · 1 m grid')).toBeVisible();
  await button('Camera').click();
  await expect(studio.getByRole('combobox', { name: 'Camera assigned to shot' })).toHaveValue(saved.cameras[0].id);
});
