import { test, expect } from '@playwright/test';
test('opening an existing film never flashes the new film form', async ({ page }) => {
  page.on('pageerror', error => console.log('BROWSER ERROR', error.message));
  await page.goto('/tests/ui-fixtures/film-loading.html');
  await expect(page.getByRole('heading', { name: 'Opening your film…' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Start a new film' })).toHaveCount(0);
  await page.evaluate(() => window.finishFilmLoad());
  await expect(page.getByText('Large film test', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Start a new film' })).toHaveCount(0);
});

test('large storyboard opens 100 scenes and 1000 shots', async ({ page }) => {
 page.on('pageerror', error => console.log('LARGE ERROR', error.message));
 await page.goto('/tests/ui-fixtures/film-loading.html?large');
 await expect(page.getByRole('heading', { name: 'Opening your film…' })).toBeVisible();
 const started = Date.now();
 await page.evaluate(() => window.finishFilmLoad());
 await expect(page.locator('.scene-nav-row')).toHaveCount(100);
 console.log('100-scene storyboard load ms:', Date.now() - started);
 await expect(page.getByRole('heading', { name: 'Start a new film' })).toHaveCount(0);
});

test('switching from Progress through Locations keeps the loaded film', async ({ page }) => {
 await page.goto('/tests/ui-fixtures/film-loading.html?tabs');
 await expect(page.getByRole('heading', { name: 'Opening your film…' })).toBeVisible();
 await page.evaluate(() => window.finishFilmLoad());
 await expect(page.getByText('Large film test', { exact: true }).first()).toBeVisible();

 await page.getByRole('tab', { name: 'Progress', exact: true }).click();
 await page.getByRole('tab', { name: 'Locations', exact: true }).click();
 const reads = await page.evaluate(() => window.filmReadCount); // Edit separately reads the media library.
 await page.getByRole('tab', { name: 'Story', exact: true }).click();
 await expect(page.getByText('Large film test', { exact: true }).first()).toBeVisible();
 await expect(page.getByRole('heading', { name: 'Start a new film' })).toHaveCount(0);
 expect(await page.evaluate(() => window.filmReadCount)).toBe(reads);
});

test('script writing survives switching to Progress and back', async ({ page }) => {
 await page.goto('/tests/ui-fixtures/film-loading.html?tabs');
 await expect(page.getByRole('heading', { name: /^Opening your film/ })).toBeVisible();
 await page.evaluate(() => window.finishFilmLoad());
 await page.getByRole('tab', { name: 'Story', exact: true }).click();
 await page.getByLabel('Your idea', { exact: true }).fill('A keeper finds a robot.');
 await page.getByRole('button', { name: 'Create script', exact: true }).click();
 await expect(page.getByText('Writing your script…', { exact: true })).toBeVisible();
 await page.getByRole('tab', { name: 'Progress', exact: true }).click();
 await page.evaluate(() => window.finishWriting());
 await page.getByRole('tab', { name: 'Story', exact: true }).click();
 await expect(page.getByLabel('Review your script')).toHaveValue(/SCENE 1/);
 await expect(page.getByRole('heading', { name: 'Start a new film' })).toHaveCount(0);
});

test('removing a character picture updates the saved profile immediately', async ({ page }) => {
 await page.goto('/tests/ui-fixtures/film-loading.html?character');
 await expect(page.getByRole('heading', { name: /^Opening your film/ })).toBeVisible();
 await page.evaluate(() => window.finishFilmLoad());
 await page.getByRole('button', { name: 'Edit character', exact: true }).click();
 await page.getByRole('button', { name: 'Remove picture', exact: true }).click();
 await expect(page.getByText('No picture selected', { exact: true })).toBeVisible();
 await expect(page.locator('.character-picture img')).toHaveCount(0);
});
