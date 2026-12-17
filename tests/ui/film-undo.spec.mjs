import { test, expect } from '@playwright/test';
// #132: undo and redo on the Films storyboard.
test('Undo button and Ctrl+Z undo a card edit; Ctrl+Z in a text field stays the field\'s own', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?large&undo');
  await page.evaluate(() => window.finishFilmLoad());
  const undo = page.getByRole('button', { name: 'Undo edit', exact: true });
  const redo = page.getByRole('button', { name: 'Redo edit', exact: true });
  await expect(undo).toBeEnabled();
  await expect(undo).toHaveAttribute('title', 'Undo moving a shot (Ctrl+Z)');
  await expect(redo).toBeDisabled();

  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await expect(page.getByText('Undid moving a shot')).toBeVisible();
  expect(await page.evaluate(() => window.undoCalls)).toEqual(['undo']);
  await expect(redo).toBeEnabled();
  await page.keyboard.press('Control+y');
  expect(await page.evaluate(() => window.undoCalls)).toEqual(['undo', 'redo']);

  // Typing: the field keeps its own undo, the storyboard is not asked.
  await page.evaluate(() => { const box = document.createElement('textarea'); box.setAttribute('aria-label', 'Scratch'); document.querySelector('.board-bar').append(box); });
  await page.getByLabel('Scratch').fill('abc');
  await page.getByLabel('Scratch').press('Control+z');
  expect(await page.evaluate(() => window.undoCalls)).toEqual(['undo', 'redo']);
});

test('with nothing to undo both buttons are off', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?large');
  await page.evaluate(() => window.finishFilmLoad());
  await expect(page.getByRole('button', { name: 'Undo edit', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Redo edit', exact: true })).toBeDisabled();
});

test('Undo right after marking a shot saves the mark first, so nothing is dropped', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?large&undo');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').first().click();
  await page.locator('.shot-drawer .shot-mark').first().click();
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => window.undoCalls)).toEqual(['save', 'undo']);
});
