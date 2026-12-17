import { test, expect } from '@playwright/test';
// #278 (release gate): one chooser per shot, in plain goals, seen the way a new user sees it. Every way is listed, the
// ones that can't be used yet greyed with the reason and one fix, MiniMax H3 only after its licence, and the film's
// choice first with a way back to it.

const open = async (page, query) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/tests/ui-fixtures/film-loading.html?large&shell&h3${query}`); // shell: inside the app's own frame, as people see it
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').first().evaluate((el) => el.click()); // the bare app frame here has no page layout around it
  return page.locator('.shot-drawer .shot-chooser');
};
// Since 0.6.228 the chooser is one line until Change opens its list (Naveen: 10 models would fill the screen).
const list = async (chooser) => { const toggle = chooser.locator('.model-pick-change').first(); await toggle.waitFor(); if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click(); };
const theme = (page, name) => page.evaluate((dark) => { const app = document.querySelector('.app'); app.classList.toggle('dark', dark); app.classList.toggle('light', !dark); }, name === 'dark');

test('a new film: every way listed with its price and time, H3 and online greyed with the reason and the fix', async ({ page }, testInfo) => {
  const chooser = await open(page, '');
  await expect(chooser.locator('.model-pick-now')).toContainText("Use the film's choice");
  await expect(chooser.getByRole('radio')).toHaveCount(0);
  await list(chooser);
  await expect(chooser.getByRole('radio', { name: "Use the film's choice", exact: true })).toBeChecked();
  await expect(chooser.getByRole('radio', { name: 'Start exactly on my picture', exact: true })).toBeEnabled();
  await expect(chooser.getByRole('radio', { name: 'Start exactly on my picture, online', exact: true })).toBeDisabled();
  await expect(chooser.getByRole('radio', { name: 'Same faces as the cast', exact: true })).toBeDisabled();
  await expect(chooser.getByRole('radio', { name: "Like my picture, with the cast's faces", exact: true })).toBeDisabled();
  await expect(chooser).toContainText('Needs your fal key. You pay fal for each clip.');
  await expect(chooser).toContainText('MiniMax H3 is off for this film. Its licence needs your OK first.');
  await expect(chooser.getByRole('radio', { name: 'Start exactly on my picture, online', exact: true })).toHaveAccessibleDescription(/Wan 3\.0 on fal\. about \$/);
  await expect(chooser).not.toContainText(/RTX|4070|Like the Rain/);
  for (const name of ['dark', 'light']) { await theme(page, name); await chooser.screenshot({ path: testInfo.outputPath(`chooser-new-film-${name}.png`) }); }
  // The fal fix opens AI models and keys.
  await page.evaluate(() => { window.openedPlugins = 0; window.addEventListener('flows-open-plugins', () => { window.openedPlugins += 1; }); });
  await chooser.getByRole('button', { name: 'Add a fal key' }).click();
  await expect.poll(() => page.evaluate(() => window.openedPlugins)).toBe(1);
  // The H3 fix shows the licence; nothing is switched on until "I agree".
  await chooser.getByRole('button', { name: 'Read the licence' }).first().click();
  const ask = chooser.locator('.h3-licence');
  await expect(ask).toContainText('Not for use in the EU, the UK, the US or South Korea.');
  await expect(ask).toContainText('download it from AI models and keys');
  await ask.screenshot({ path: testInfo.outputPath('chooser-h3-licence.png') });
  expect(await page.evaluate(() => (window.detailChanges || []).some((c) => c.makers?.h3 === 'on'))).toBe(false);
  await ask.getByRole('button', { name: 'Not now' }).click();
  await expect(ask).toHaveCount(0);
  await chooser.getByRole('button', { name: 'Read the licence' }).first().click();
  await chooser.getByRole('button', { name: 'I agree, switch it on' }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.find((c) => c.makers?.h3 === 'on')?.makers?.h3Licence)).toMatch(/^agreed /);
  await expect(chooser.getByRole('radio', { name: 'Same faces as the cast', exact: true })).toBeEnabled();
});

test('with a fal key and H3 on: a shot picks online by itself, shows its own choice, and goes back to the film\'s', async ({ page }, testInfo) => {
  const chooser = await open(page, '&h3on&falkey');
  await list(chooser);
  const online = chooser.getByRole('radio', { name: 'Start exactly on my picture, online', exact: true });
  await expect(online).toBeEnabled();
  await online.click();
  await expect(chooser.getByRole('radio')).toHaveCount(0);
  await expect(chooser.locator('.model-pick-now')).toContainText('Start exactly on my picture, online');
  await expect.poll(() => page.evaluate(() => window.detailChanges?.at(-1)?.shotDetails)).toEqual({ id: '1.1', videoModel: 'fal-wan3' });
  await expect(chooser.locator('.shot-chooser-own')).toHaveText("This shot's own choice");
  await expect(chooser.locator('[role="status"]')).toContainText('You chose Wan 3.0 on fal (online, about $');
  for (const name of ['dark', 'light']) { await theme(page, name); await chooser.screenshot({ path: testInfo.outputPath(`chooser-own-online-${name}.png`) }); }
  await list(chooser);
  await chooser.getByRole('radio', { name: "Like my picture, with the cast's faces", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.at(-1)?.shotDetails)).toEqual({ id: '1.1', videoModel: 'h3-picture' });
  await chooser.getByRole('button', { name: "Use the film's choice" }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.at(-1)?.shotDetails)).toEqual({ id: '1.1', videoModel: '' });
  await expect(chooser.locator('.shot-chooser-own')).toHaveCount(0);
});

for (const width of [900, 1920]) test(`at ${width} px wide the chooser fits and nothing runs off the card`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 1000 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&shell&h3');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').first().evaluate((el) => el.click());
  const chooser = page.locator('.shot-drawer .shot-chooser');
  await expect(chooser).toBeVisible();
  expect((await chooser.locator('.model-pick-now').boundingBox()).height).toBeLessThan(130);
  await list(chooser);
  const over = await chooser.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).length);
  expect(over).toBe(0);
  if (width === 1920) await chooser.screenshot({ path: testInfo.outputPath('chooser-1920.png') });
});

test('closed, the chooser is one line with Change; open, the list is grouped, Escape closes it and focus goes back to Change', async ({ page }, testInfo) => {
  const chooser = await open(page, '&h3on&falkey');
  const change = chooser.getByRole('button', { name: 'Change', exact: true });
  await expect(change).toHaveAttribute('aria-expanded', 'false');
  for (const name of ['dark', 'light']) { await theme(page, name); await chooser.screenshot({ path: testInfo.outputPath(`chooser-closed-${name}.png`) }); }
  await change.click();
  await expect(chooser.getByRole('button', { name: 'Close', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(chooser.getByRole('group', { name: 'On this computer' }).getByRole('radio')).toHaveCount(3);
  await expect(chooser.getByRole('group', { name: 'Online, you pay' }).getByRole('radio')).toHaveCount(1);
  for (const name of ['dark', 'light']) { await theme(page, name); await chooser.screenshot({ path: testInfo.outputPath(`chooser-open-${name}.png`) }); }
  // Opening moves focus to the chosen row; Escape closes the list, never the shot card.
  await expect(chooser.getByRole('radio', { name: "Use the film's choice", exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(chooser.getByRole('radio')).toHaveCount(0);
  await expect(change).toBeFocused();
  await expect(page.locator('.shot-drawer')).toBeVisible();
  // Escape with focus still on Close (opened by mouse, then focus moved back) closes only the list too.
  await change.click();
  await chooser.getByRole('button', { name: 'Close', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(chooser.getByRole('radio')).toHaveCount(0);
  await expect(page.locator('.shot-drawer')).toBeVisible();
  // Arrow keys move through the list and keep it open; Enter picks and closes.
  await change.click();
  await page.keyboard.press('ArrowDown');
  await expect(chooser.getByRole('radio', { name: 'Start exactly on my picture', exact: true })).toBeFocused();
  await expect(chooser.getByRole('radio', { name: 'Start exactly on my picture', exact: true })).toBeChecked();
  await page.keyboard.press('ArrowDown');
  await expect(chooser.getByRole('radio', { name: 'Same faces as the cast', exact: true })).toBeChecked();
  await page.keyboard.press('Enter');
  await expect(chooser.getByRole('radio')).toHaveCount(0);
  await expect(change).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.at(-1)?.shotDetails)).toEqual({ id: '1.1', videoModel: 'h3' });
  await expect(chooser.locator('.model-pick-now')).toContainText('Same faces as the cast');
});
