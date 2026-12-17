import { openLegacyStudioFixture } from './studio-legacy-fixture.mjs';
import { expect, test } from '@playwright/test';

test.use({ channel: 'chrome' });
test.beforeEach(async ({ page }) => { await openLegacyStudioFixture(page); });

test('Studio Settings reopens after section, shot and playback changes', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByRole('button', { name: '3D Studio', exact: true }).click();
  const studio = page.locator('.scene-studio');
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  const menu = page.getByRole('group', { name: 'Settings', exact: true });
  await settings.click();
  await expect(menu).toBeVisible();
  await menu.getByRole('button', { name: 'Light' }).click();
  await expect(menu.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(settings).toBeFocused();

  await studio.getByRole('button', { name: 'Assets', exact: true }).click();
  await settings.click();
  await menu.getByRole('button', { name: 'Dark' }).click();
  // 0.6.273 moved the section buttons into the right rail, under the open Settings menu, so close the menu first (Escape,
  // which changes nothing else in 3D Studio), then the section changes.
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await studio.getByRole('button', { name: 'Scene tree', exact: true }).click();
  await studio.getByRole('button', { name: 'Close section' }).click();
  await studio.getByRole('button', { name: /2\. The encounter/ }).click();
  const transport = studio.getByRole('group', { name: 'Shot playback' });
  await transport.getByRole('button', { name: 'Play', exact: true }).click();
  await settings.click();
  await expect(menu).toBeVisible();
  await settings.click();
  await expect(menu).toBeHidden();
  await transport.getByRole('button', { name: 'Pause', exact: true }).click();
  await settings.click();
  await expect(menu).toBeVisible();
  expect(errors).toEqual([]);
});
