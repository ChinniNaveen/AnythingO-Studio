import { test, expect } from '@playwright/test';

test('header menus never overlap and dismiss consistently', async ({ page }) => {
  // The top bar has File and Settings as menus (the old More menu became the Templates, Plugins and Guide buttons).
  await page.goto('/');
  const file = page.getByRole('button', { name: 'File', exact: true });
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await file.click();
  await expect(file).toHaveAttribute('aria-expanded', 'true');
  await settings.click();
  await expect(file).toHaveAttribute('aria-expanded', 'false');
  await expect(settings).toHaveAttribute('aria-expanded', 'true');
  await file.click();
  await expect(settings).toHaveAttribute('aria-expanded', 'false');
  await expect(file).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(file).toHaveAttribute('aria-expanded', 'false');
  await settings.click();
  await page.getByRole('heading', { name: /What do you want to make/i }).click();
  await expect(settings).toHaveAttribute('aria-expanded', 'false');
});

test('settings exposes persistent light and dark themes without a redundant close button', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Close settings' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(page.locator('.app')).toHaveClass(/light/);
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(page.locator('.app')).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator('.app')).toHaveClass(/dark/);
});
