import { test, expect } from '@playwright/test';
// Build order item 4 (Naveen, 19 Nov 2026): "H3 needs your licence click on each new film." The licence is read and
// agreed once on this computer; after that H3 switches on in any film, and on any shot card, with no ask.

const made = async (page) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const panels = page.locator('details.board-panels:not(.remake-bar)').first();
  if (!(await panels.evaluate((d) => d.open))) await panels.locator(':scope > summary').click();
  return page.getByRole('checkbox', { name: /Make character shots from their sheets with MiniMax H3/ });
};

test('not agreed yet: the licence shows once, and agreeing keeps the yes for this computer', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?large');
  await page.evaluate(() => window.finishFilmLoad());
  const h3 = await made(page);
  await h3.check();
  await expect(page.locator('.film-h3').getByText('Before you switch on MiniMax H3')).toBeVisible();
  await page.locator('.film-h3').getByRole('button', { name: 'I agree, switch it on' }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges.at(-1)?.makers?.h3)).toBe('on');
  await expect.poll(() => page.evaluate(() => window.h3Agreed)).toBe(1);
  // Off and on again in the same film: no second ask.
  await h3.uncheck();
  await h3.check();
  await expect(page.locator('.film-h3').getByText('Before you switch on MiniMax H3')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.detailChanges.at(-1)?.makers?.h3)).toBe('on');
});

test('agreed on this computer before: a new film switches H3 on with no licence ask', async ({ page }, testInfo) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3agreed');
  await page.evaluate(() => window.finishFilmLoad());
  const h3 = await made(page);
  await h3.check();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.at(-1)?.makers?.h3)).toBe('on');
  await expect(page.locator('.film-h3').getByText('Before you switch on MiniMax H3')).toHaveCount(0);
  await expect(h3).toBeChecked();
  await page.locator('.film-h3').screenshot({ path: testInfo.outputPath('h3-on-no-ask.png') });
});

test('agreed on this computer before: a shot card says so and switches H3 on in one click, with no licence ask', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&shell&h3&h3agreed');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').first().evaluate((el) => el.click());
  const chooser = page.locator('.shot-drawer .shot-chooser');
  const toggle = chooser.locator('.model-pick-change').first(); await toggle.waitFor();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(chooser).toContainText('You agreed to its licence before, so one click switches it on.');
  await expect(chooser.getByRole('button', { name: 'Read the licence' })).toHaveCount(0);
  await chooser.getByRole('button', { name: 'Switch MiniMax H3 on' }).first().click();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.find((c) => c.makers?.h3 === 'on')?.makers?.h3)).toBe('on');
  await expect(chooser.locator('.h3-licence')).toHaveCount(0);
  await chooser.screenshot({ path: testInfo.outputPath('h3-card-one-click.png') });
});
