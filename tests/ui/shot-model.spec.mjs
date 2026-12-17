import { test, expect } from '@playwright/test';
// Since 0.6.228 a model chooser is one line until Change opens its list (Naveen: 10 models would fill the screen).
const list = async (scope) => { const toggle = scope.locator('.model-pick-change').first(); await toggle.waitFor(); if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click(); };
// #187: MiniMax H3 is off for a film until switched on under Made with (with its licence shown). Then each card shows the
// model Auto picked and why, and a per-shot choice is sent to be saved.

test('Made with has the MiniMax H3 switch, off by default, with its licence, and a slow-drive warning once on', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3&usb');
  await page.evaluate(() => window.finishFilmLoad());
  const panels = page.locator('details.board-panels').first();
  if (!(await panels.evaluate((d) => d.open))) await panels.locator(':scope > summary').click();
  const box = page.getByRole('checkbox', { name: /Make character shots from their sheets with MiniMax H3/ });
  await expect(box).not.toBeChecked();
  await expect(page.locator('.film-h3')).toContainText('not for use in the EU, UK, US or South Korea');
  await expect(page.locator('.film-h3')).not.toContainText('USB');
  // #278 (changed on purpose): ticking it first shows the licence; nothing is switched on until the person agrees.
  await box.check();
  await expect(page.locator('.film-h3 .h3-licence')).toContainText('Not for use in the EU, the UK, the US or South Korea.');
  expect(await page.evaluate(() => window.detailChanges?.some((c) => c.makers?.h3 === 'on') || false)).toBe(false);
  await page.locator('.film-h3').getByRole('button', { name: 'I agree, switch it on' }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.find((c) => c.makers?.h3 === 'on')?.makers?.h3Licence)).toMatch(/^agreed \d{4}-\d\d-\d\d$/);
  await expect(page.locator('.film-h3 [role="alert"]')).toContainText('E: USB drive');
  await page.locator('.film-h3').scrollIntoViewIfNeeded();
  await page.locator('.film-makers').screenshot({ path: testInfo.outputPath('made-with-h3.png') });
});

test('with H3 on, a close-up card says H3 from the sheets and needs no frames; the rain card stays on Wan; a choice is saved', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3&h3on');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').first().click();
  const drawer = page.locator('.shot-drawer');
  const model = drawer.locator('.shot-model');
  await list(model);
  await expect(model.getByRole('radio', { name: "Use the film's choice", exact: true })).toBeChecked(); // #278: the chooser
  await expect(model).toContainText('Auto: A close-up: MiniMax H3 keeps the face from the sheet.');
  await expect(drawer).toContainText('Not needed: MiniMax H3 makes this shot from the character sheets');
  await expect(drawer.getByRole('button', { name: 'Generate video' })).toBeEnabled();
  await drawer.screenshot({ path: testInfo.outputPath('card-h3.png') });
  await list(model);
  await model.getByRole('radio', { name: 'Start exactly on my picture', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.at(-1)?.shotDetails)).toEqual({ id: '1.1', videoModel: 'wan' });
  await page.getByRole('button', { name: 'Next shot' }).click();
  await expect(drawer.locator('.shot-model')).toContainText('Rain or a storm');
  await expect(drawer.getByRole('button', { name: 'Generate video' })).toBeDisabled();
});

// #278 (changed on purpose): with H3 off the chooser is still there, H3 greyed with the reason and the licence to read.
test('with H3 off, the card shows every way, the H3 ones greyed with the reason, and works as before', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').first().click();
  const model = page.locator('.shot-drawer .shot-model');
  await list(model);
  await expect(model.getByRole('radio', { name: 'Same faces as the cast', exact: true })).toBeDisabled();
  await list(model);
  await expect(model.getByRole('radio', { name: 'Start exactly on my picture', exact: true })).toBeEnabled();
  await expect(model).toContainText('MiniMax H3 is off for this film. Its licence needs your OK first.');
  await expect(page.locator('.shot-drawer')).toContainText('Two frames side by side make one clip');
});

test('a scene whose only frameless shot is made by H3 does not ask for frames for it', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3&h3on');
  await page.evaluate(() => window.finishFilmLoad());
  const button = page.getByRole('button', { name: /Make frames for/ }).first();
  await expect(button).toHaveAttribute('title', /shots 1\.2, 1\.3/);
  await expect(button).not.toHaveAttribute('title', /1\.1,/);
});

test('#53: a fight card suggests splitting with one click and a paid model only with its price; a 3-person talk goes the H3 way', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3&h3on&group');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').nth(2).click();
  const drawer = page.locator('.shot-drawer');
  await expect(drawer.locator('.shot-suggest-split')).toContainText('shorter shots');
  await expect(drawer.locator('.shot-suggest-paid')).toContainText(/Seedance 2\.5 .*about \$\d+\.\d\d.*Used only if you choose it/);
  await drawer.screenshot({ path: testInfo.outputPath('card-fight.png') });
  await drawer.getByRole('button', { name: 'Split into 2 shots' }).click();
  await expect.poll(() => page.evaluate(() => window.splits)).toEqual(['1.3']);
  await page.getByRole('button', { name: 'Next shot' }).click();
  await expect(drawer.locator('.shot-method')).toContainText('MiniMax H3 (any number of people)');
  await expect(drawer.locator('.shot-method')).toContainText('3 people are in it');
});

test('#53: with H3 off the 3-person talk says it waits, and each card says how it is made', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3&group');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').nth(3).click();
  await expect(page.locator('.shot-drawer .shot-method')).toContainText('Talking, waits for you');
  await page.getByRole('button', { name: 'Previous shot' }).click();
  await expect(page.locator('.shot-drawer .shot-model [role="status"]')).toContainText('Wan between frames.'); // #278: the chooser says it
});

test('#267: a card with nobody in it says H3 makes it from the shot\'s picture, like the run, and can be switched to Wan', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3&h3on&h3nobody');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').nth(2).click();
  const drawer = page.locator('.shot-drawer');
  const model = drawer.locator('.shot-model');
  await expect(model).toContainText("Auto: Nobody from the cast is in it: MiniMax H3 makes it from the shot's picture.");
  await list(model);
  await expect(model.getByRole('radio', { name: 'Same faces as the cast', exact: true })).toBeEnabled();
  await expect(drawer).toContainText("Not needed: nobody from the cast is in it, so MiniMax H3 makes it from the shot's picture.");
  await expect(drawer.getByRole('button', { name: 'Generate video' })).toBeEnabled();
  await expect(drawer.getByRole('button', { name: 'Generate video' })).toHaveAttribute('title', /from the shot's picture/);
  await list(model);
  await model.getByRole('radio', { name: 'Start exactly on my picture', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.at(-1)?.shotDetails)).toEqual({ id: '1.3', videoModel: 'wan' });
});
