import { expect, test } from '@playwright/test';

test.use({ channel: 'chrome' });

async function openStudio(page) {
  await page.goto('/');
  await page.getByRole('button', { name: '3D Studio', exact: true }).click();
  return page.locator('.scene-studio');
}

test('first use opens the paused 15-second sample and can start an independent scene', async ({ page }) => {
  const studio = await openStudio(page);
  const frame = studio.getByRole('slider', { name: 'Shot frame' });
  await expect(studio.getByText('The Midnight Platform', { exact: true })).toBeVisible();
  await expect(studio.locator('.ss-camera-preview canvas')).toBeVisible();
  await expect(frame).toHaveAttribute('max', '179');
  await expect(frame).toHaveValue('0');
  await studio.getByRole('button', { name: 'Play demo' }).click();
  await expect.poll(async () => Number(await frame.inputValue())).toBeGreaterThan(0);
  await studio.getByRole('button', { name: 'Start empty' }).click();
  await expect(studio.getByText('Untitled scene', { exact: true })).toBeVisible();
  await expect(studio.getByText('Shot 1 of 1', { exact: true })).toBeVisible();
  await expect(studio.getByRole('button', { name: 'Play demo' })).toHaveCount(0);
});

test('returning users keep their saved scene instead of the sample', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('anythingoflow-scene-file-baseline', JSON.stringify({
    title: 'My existing project', characters: [], shots: [{ duration: 2 }], props: [],
  })));
  const studio = await openStudio(page);
  await expect(studio.getByText('My existing project', { exact: true })).toBeVisible();
  await expect(studio.getByRole('button', { name: 'Play demo' })).toHaveCount(0);
});
