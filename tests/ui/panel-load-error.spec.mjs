import { test, expect } from '@playwright/test';

test('a failed lazy-loaded tab offers Reload Studio directly, and a repeated runtime crash adds Reload Studio after Try again', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto('/tests/ui-fixtures/panel-load-error.html');

  // Failed React.lazy import shows "could not load" with Reload Studio instead of a dead-end Try again button.
  const alert = page.locator('.panel-crashed-page[role="alert"]');
  await expect(alert).toBeVisible();
  await expect(alert.getByRole('heading', { name: '3D Studio could not load' })).toBeVisible();
  await expect(alert.getByRole('button', { name: 'Reload Studio' })).toBeVisible();
  await expect(alert.getByRole('button', { name: 'Try again' })).toHaveCount(0);

  await alert.getByRole('button', { name: 'Reload Studio' }).click();
  await expect(page.getByTestId('reloads')).toHaveText('Reloads: 1');

  // Back leaves the user in the unaffected Editor tab.
  await alert.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByTestId('editor-ok')).toBeVisible();

  // A normal persistent crash starts with Try again, then adds Reload Studio after Try again fails once.
  await page.getByRole('button', { name: 'Open Plugins' }).click();
  await expect(alert.getByRole('heading', { name: 'Plugins ran into a problem' })).toBeVisible();
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(alert.getByRole('button', { name: 'Reload Studio' })).toHaveCount(0);

  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(alert.getByRole('button', { name: 'Reload Studio' })).toBeVisible();
  await alert.getByRole('button', { name: 'Reload Studio' }).click();
  await expect(page.getByTestId('reloads')).toHaveText('Reloads: 2');
});
