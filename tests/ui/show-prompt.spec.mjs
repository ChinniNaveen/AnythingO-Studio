import { test, expect } from '@playwright/test';
// #287: Show prompt on a shot's card. What MiniMax H3 (or Wan) is told, with the pictures, and the missing details that
// make a bad clip named above it, seen as a person sees it in the app.

const open = async (page, tile = 0, width = 1280) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&shell&h3on&askh3');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').nth(tile).evaluate((el) => el.click());
  return page.locator('.shot-drawer .show-prompt');
};
const theme = (page, name) => page.evaluate((dark) => { const app = document.querySelector('.app'); app.classList.toggle('dark', dark); app.classList.toggle('light', !dark); }, name === 'dark');

test('an H3 shot: missing place motion and sound are named, and the prompt shows the sheet, the order and the sound line', async ({ page }, testInfo) => {
  const card = await open(page);
  const missing = card.getByRole('list', { name: 'Missing details' });
  await expect(missing).toContainText('Nothing in the place moves');
  await expect(missing).toContainText('No sound is written');
  await card.getByText('Show prompt', { exact: true }).click();
  await expect(card).toContainText('What MiniMax H3 is told for this shot, with');
  await expect(card).toContainText('of 9 pictures');
  const text = card.locator('.show-prompt-text');
  await expect(text).toContainText('References: <Picture 1> is Sky');
  await expect(text).toContainText('In frame: One person in frame: Sky, and nobody else.');
  await expect(text).toContainText('No speech. No music.');
  await expect(card.locator('.show-prompt-pictures li').first()).toContainText('Picture 1 sky.png');
  for (const name of ['dark', 'light']) { await theme(page, name); await card.screenshot({ path: testInfo.outputPath(`show-prompt-h3-${name}.png`) }); }
});

test('a Wan shot (rain): only picture words, no sound warning', async ({ page }) => {
  const card = await open(page, 1);
  await expect(card).toBeVisible();
  await expect(card.getByText(/No sound is written/)).toHaveCount(0);
  await card.getByText('Show prompt', { exact: true }).click();
  await expect(card).toContainText('What Wan 2.2 is told for this shot.');
  await expect(card.locator('.show-prompt-text')).toContainText('ACTION:');
});

test('at 900 px wide the prompt wraps inside the card', async ({ page }, testInfo) => {
  const card = await open(page, 0, 900);
  await card.getByText('Show prompt', { exact: true }).click();
  const over = await card.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).length);
  expect(over).toBe(0);
  await card.screenshot({ path: testInfo.outputPath('show-prompt-900.png') });
});
