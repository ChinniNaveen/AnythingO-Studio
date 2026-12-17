import { test, expect } from '@playwright/test';
// Build order item 3: smooth slow motion, one switch per shot with a film default, for every way a video is made.

const open = async (page, width = 1280) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&shell&h3');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').first().evaluate((el) => el.click());
  return page.locator('.shot-drawer .shot-slow');
};
const theme = (page, name) => page.evaluate((dark) => { const app = document.querySelector('.app'); app.classList.toggle('dark', dark); app.classList.toggle('light', !dark); }, name === 'dark');

test('a shot picks its slow motion; the film\'s is the start, and the words say how long it plays and that it has no sound', async ({ page }, testInfo) => {
  const slow = await open(page);
  await expect(slow.getByRole('radio', { name: "The film's (Normal)" })).toBeChecked();
  await expect(slow.locator('.hint')).toHaveCount(0); // normal speed: nothing to explain
  await slow.getByRole('radio', { name: 'Slow 2×' }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.findLast((c) => c.shotDetails)?.shotDetails?.slow)).toBe(2);
  await expect(slow.getByRole('radio', { name: 'Slow 2×' })).toBeChecked();
  await expect(slow.locator('.hint')).toHaveText('half speed, so a 5 s clip plays 10 s, smooth, with new frames drawn in between. The slowed clip has no sound.');
  for (const name of ['dark', 'light']) { await theme(page, name); await slow.screenshot({ path: testInfo.outputPath(`slow-motion-shot-${name}.png`) }); }
  // Keyboard: the choices are buttons in order, reachable with Tab, and Enter picks.
  await slow.getByRole('radio', { name: 'Slow 4×' }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.detailChanges?.findLast((c) => c.shotDetails)?.shotDetails?.slow)).toBe(4);
  await expect(slow.locator('.hint')).toContainText('quarter speed, so a 5 s clip plays 20 s');
  await slow.getByRole('radio', { name: "The film's (Normal)" }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.findLast((c) => c.shotDetails)?.shotDetails?.slow)).toBe(0);
});

test('Made with sets the film\'s slow motion; a shot that follows the film says it came from Made with', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3'); // Made with sits in the board's panels
  await page.evaluate(() => window.finishFilmLoad());
  const panels = page.locator('details.board-panels:not(.remake-bar)').first();
  if (!(await panels.evaluate((d) => d.open))) await panels.locator(':scope > summary').click();
  const film = page.getByRole('combobox', { name: 'Slow motion for the film' });
  await expect(film).toHaveText(/Normal speed \(the usual\)/);
  await film.click();
  await expect(page.getByRole('option')).toHaveCount(3);
  await page.getByRole('option', { name: 'Slow motion: half speed, twice as long', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.findLast((c) => c.makers)?.makers?.slow)).toBe('2');
  await expect(film).toHaveText(/half speed/);
  await page.locator('.film-makers').screenshot({ path: testInfo.outputPath('slow-motion-made-with.png') });
  await page.locator('.shot-tile').first().click();
  const slow = page.locator('.shot-drawer .shot-slow');
  await expect(slow.getByRole('radio', { name: "The film's (Slow 2×)" })).toBeChecked();
  await expect(slow.locator('.hint')).toContainText('From Made with: half speed');
});

for (const width of [900, 1366]) test(`at ${width} px wide the slow motion choices fit inside the card`, async ({ page }) => {
  const slow = await open(page, width);
  const box = await slow.boundingBox();
  const card = await page.locator('.shot-drawer').boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width + 1);
  for (const button of await slow.getByRole('radio').all()) { const b = await button.boundingBox(); expect(b.x + b.width).toBeLessThanOrEqual(card.x + card.width + 1); }
});
