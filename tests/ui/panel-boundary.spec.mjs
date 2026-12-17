import { test, expect } from '@playwright/test';

test('a crashed workspace stays isolated, hides when switched away, recovers on Try again, and closes cleanly', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto('/tests/ui-fixtures/panel-boundary.html');

  // 3D Studio threw on mount: its crash card shows while the top bar stays interactive.
  const alert = page.locator('.panel-crashed-page[role="alert"]');
  await expect(alert).toBeVisible();
  await expect(alert.getByRole('heading', { name: '3D Studio ran into a problem' })).toBeVisible();
  await expect(alert).toContainText('Your saved files are safe on disk');

  // Switching to Editor hides the crashed 3D Studio panel and shows Editor intact.
  await page.getByRole('button', { name: 'Open Editor' }).click();
  await expect(alert).toBeHidden();
  await expect(page.getByTestId('editor-alive')).toBeVisible();

  // Returning to 3D Studio, fixing the fault, and pressing Try again recovers without reloading the page.
  await page.getByRole('button', { name: 'Open 3D Studio' }).click();
  await expect(alert).toBeVisible();
  await page.getByRole('button', { name: 'Fix 3D fault' }).click();
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByText('3D Studio is working')).toBeVisible();

  // Chat drawer crash stays inside the right-hand drawer while Editor remains usable.
  await page.getByRole('button', { name: 'Open Editor' }).click();
  await page.getByRole('button', { name: 'Open Chat' }).click();
  const drawerAlert = page.locator('.panel-crashed-drawer[role="alert"]');
  await expect(drawerAlert).toBeVisible();
  await expect(drawerAlert.getByRole('heading', { name: 'Chat ran into a problem' })).toBeVisible();
  await expect(page.getByTestId('editor-alive')).toBeVisible();
  await drawerAlert.getByRole('button', { name: 'Close' }).click();
  await expect(drawerAlert).toHaveCount(0);
});
