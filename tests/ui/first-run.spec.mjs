import { test, expect } from '@playwright/test';
// #219 part 1 (release gate): Set up this computer, seen the way a new user sees it on a laptop screen. What this computer
// makes here and what goes online, job by job with the reason; then the free tools (each from its maker's own page, the
// models with their size and licence through AI models and keys) or online models with your own key. Nothing downloads.

const open = async (page, query = '', size = { width: 1366, height: 768 }) => {
  await page.setViewportSize(size);
  await page.goto(`/tests/ui-fixtures/first-run.html${query}`);
  const dialog = page.getByRole('dialog', { name: 'What this computer can make' });
  await expect(dialog.getByRole('status').filter({ hasText: 'This computer can' })).toBeVisible();
  return dialog;
};
const noOverflow = (dialog) => dialog.locator('.first-run').evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).length);

test('a 12 GB PC: every job here, the free tools from their makers, the models with size and licence, nothing downloads', async ({ page }, testInfo) => {
  for (const theme of ['', '?light']) {
    const dialog = await open(page, theme);
    await expect(dialog).toContainText('NVIDIA GeForce RTX 4070');
    await expect(dialog).toContainText('Everything can be made here, for free.');
    await expect(dialog.locator('.first-run-jobs li')).toHaveCount(7);
    await expect(dialog.locator('.first-run-jobs em.online')).toHaveCount(0);
    await dialog.getByRole('radio', { name: /Set up the free tools for me/ }).check();
    const tools = dialog.getByRole('region', { name: 'The free tools' });
    await expect(tools.getByRole('link', { name: 'Get it from its maker ↗' })).toHaveCount(3);
    await expect(tools.getByRole('link').first()).toHaveAttribute('href', 'https://comfy.org/download/');
    await expect(tools).toContainText('Licence: GPL-3.0.');
    await expect(tools).toContainText(/Models for the jobs above: .*GB\)/);
    await expect(tools).toContainText('Nothing downloads from here.');
    expect(await noOverflow(dialog)).toBe(0);
    await page.locator('.first-run').screenshot({ path: testInfo.outputPath(`first-run-12gb-${theme ? 'light' : 'dark'}.png`) });
    await tools.screenshot({ path: testInfo.outputPath(`first-run-free-tools-${theme ? 'light' : 'dark'}.png`) });
  }
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Choose the models' }).click();
  await expect.poll(() => page.evaluate(() => window.opened)).toBe(1);
  // The choice is kept, so the screen does not come back on its own; Settings opens it again.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('flows-setup')).choice)).toBe('free');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /Set up this computer/ }).click();
  await expect(page.getByRole('dialog').getByRole('radio', { name: /Set up the free tools/ })).toBeChecked();
});

test('an 8 GB card says slowly; ComfyUI already here is marked, not linked', async ({ page }) => {
  const dialog = await open(page, '?card8&comfy');
  await expect(dialog.locator('.first-run-jobs li').filter({ hasText: 'Video' }).first()).toContainText('Works on a 8 GB card, but slowly (tested on 12 GB).');
  await dialog.getByRole('radio', { name: /Set up the free tools/ }).check();
  await expect(dialog.getByRole('region', { name: 'The free tools' }).locator('li').first()).toContainText('Already on this computer');
});

test('no graphics card and 8 GB of memory: pictures and video online, with a rented card named, and online models', async ({ page }, testInfo) => {
  const dialog = await open(page, '?nocard');
  await expect(dialog).toContainText("This computer can't run the picture and video models itself.");
  await expect(dialog).toContainText('No graphics card could be read');
  await expect(dialog).toContainText('Online or a rented graphics card');
  await page.locator('.first-run').screenshot({ path: testInfo.outputPath('first-run-no-card-dark.png') });
  await dialog.getByRole('radio', { name: /Set up the free tools/ }).check();
  await expect(dialog.getByRole('region', { name: 'The free tools' })).not.toContainText('Models for the jobs above');
  await dialog.getByRole('radio', { name: /Use online models/ }).check();
  const online = dialog.getByRole('region', { name: 'Online models' });
  await expect(online).toContainText('Each model shows its price');
  await online.getByRole('button', { name: 'Add a key' }).click();
  await expect.poll(() => page.evaluate(() => window.opened)).toBe(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('flows-setup')).choice)).toBe('online');
});

test('a 16 GB Mac: pictures need 24 GB, video too slow, said plainly', async ({ page }, testInfo) => {
  const dialog = await open(page, '?mac&light');
  await expect(dialog).toContainText('it needs at least 24 GB');
  await expect(dialog).toContainText('Too slow on a Mac');
  await page.locator('.first-run').screenshot({ path: testInfo.outputPath('first-run-mac-light.png') });
});

test('too little free space is said before anything, and a failed check says why in plain words', async ({ page }) => {
  let dialog = await open(page, '?fulldisk');
  await dialog.getByRole('radio', { name: /Set up the free tools/ }).check();
  await expect(dialog.getByRole('alert')).toContainText('There is not enough free space for all of them.');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/tests/ui-fixtures/first-run.html?fail');
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toHaveText('This computer could not be checked: The card check timed out.');
  await dialog.getByRole('button', { name: 'Close set up' }).click();
  await expect(dialog).toHaveCount(0);
});

test('at 900 px wide nothing runs off the screen, dark and light', async ({ page }, testInfo) => {
  for (const theme of ['', '&light']) {
    const dialog = await open(page, `?card8${theme}`, { width: 900, height: 700 });
    await dialog.getByRole('radio', { name: /Set up the free tools/ }).check();
    expect(await noOverflow(dialog)).toBe(0);
    await page.locator('.first-run').screenshot({ path: testInfo.outputPath(`first-run-900-${theme ? 'light' : 'dark'}.png`) });
  }
});

test('closing without a choice is kept, so the screen shows only once', async ({ page }) => {
  const dialog = await open(page);
  expect(await page.evaluate(() => localStorage.getItem('flows-setup'))).toBeNull();
  await dialog.getByRole('button', { name: 'Close set up' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('flows-setup')).choice)).toBe('');
});
