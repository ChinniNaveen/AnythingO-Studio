import { test, expect } from '@playwright/test';
// #131: the "Film draft changes · not saved" bar showed when a film opened, and on an empty Films page, with nothing edited.
test('an empty Films page shows no "not saved" bar', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?empty');
  await expect(page.getByRole('heading', { name: 'Start a new film' })).toBeVisible();
  await page.waitForTimeout(300); // the writer list comes back and Studio picks a writer
  await expect(page.getByText(/Film draft changes/)).toHaveCount(0);
  expect(await page.evaluate(() => window.filmCloseState?.dirty)).toBe(false);
});

test('opening a film shows no bar; a real edit shows it and saving clears it', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?tabs');
  await page.evaluate(() => window.finishFilmLoad());
  await expect(page.getByText('Large film test', { exact: true }).first()).toBeVisible();
  await page.getByRole('tab', { name: 'Story', exact: true }).click();
  await page.waitForTimeout(300);
  await expect(page.getByText(/Film draft changes/)).toHaveCount(0);
  await page.getByLabel('Your idea', { exact: true }).fill('A keeper meets a robot.');
  await expect(page.getByText(/Film draft changes · not saved/)).toBeVisible();
  await page.getByRole('button', { name: 'Save draft on this device' }).click();
  await expect(page.getByText(/Film draft changes/)).toHaveCount(0);
});

// #243: a film for footage that already exists: no plan, no shots, the shape picked here.
test('new film: "Make an edit-only film" makes a film with no plan in the shape picked', async ({ page }) => {
  const seen = []; page.on('pageerror', (e) => seen.push(e.message));
  await page.goto('/tests/ui-fixtures/film-loading.html?empty');
  await expect(page.getByRole('heading', { name: 'Start a new film' })).toBeVisible();
  const make = page.getByRole('button', { name: 'Make an edit-only film' });
  await expect(make).toBeDisabled(); // a film needs a name first
  await page.getByLabel('Film name').fill('Trip cut');
  await page.getByRole('combobox', { name: 'Shape of the edit' }).click();
  await page.getByRole('option', { name: /Tall/ }).click();
  await make.click();
  await expect.poll(() => page.evaluate(() => window.created?.length || 0)).toBe(1);
  const { files } = await page.evaluate(() => window.created[0]);
  expect(files.editOnly).toBe(true);
  expect(files.shape).toBe('tall');
  expect(files.storyboard.shots).toEqual([]);
  expect(seen).toEqual([]);
});
