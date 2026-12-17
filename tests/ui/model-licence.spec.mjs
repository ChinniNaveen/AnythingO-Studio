import { test, expect } from '@playwright/test';
// #226 (release gate): no model downloads before the person has seen what it makes, its size, whether it fits, where it
// comes from and its licence, and pressed "I accept". A licence accepted before is not asked again.

test.beforeEach(async ({ page }) => { await page.route('https://studio-assets.example.invalid/**', (route) => route.fulfill({ status: 404, body: '' })); });
const open = async (page, query = '', width = 1366) => {
  await page.setViewportSize({ width, height: 768 });
  await page.goto(`/tests/ui-fixtures/models.html${query}`);
  await expect(page.getByText('MODELS ON THIS PC')).toBeVisible();
};
const detail = (page) => page.getByRole('main', { name: 'Plugin details' });
const openModel = (page, name) => page.getByRole('region', { name: 'Models on this PC' }).getByRole('button', { name, exact: true }).click();
const calls = (page) => page.evaluate(() => window.modelCalls.filter((c) => c[0] === 'install'));
const theme = (page, dark) => page.evaluate((d) => { const app = document.querySelector('.app') || document.body; app.classList.toggle('dark', d); app.classList.toggle('light', !d); }, dark);

test('Install shows the licence first; Not now downloads nothing; I accept downloads with the yes', async ({ page }, testInfo) => {
  await open(page, '?folder&chosen'); // where models go is already chosen, so Install goes straight on
  await openModel(page, 'InfiniteTalk');
  const main = detail(page);
  await main.getByRole('button', { name: /^Install/ }).click();
  const ask = main.getByRole('group', { name: 'Before InfiniteTalk downloads' });
  await expect(ask).toBeVisible();
  for (const words of ['What it makes', 'Size', 'On this computer', 'Comes from', 'Licence', "we don't make it"]) await expect(ask).toContainText(words);
  await expect(ask.getByRole('link', { name: /Its makers' page/ })).toHaveAttribute('href', /^https:\/\//);
  for (const dark of [true, false]) { await theme(page, dark); await ask.screenshot({ path: testInfo.outputPath(`licence-ask-${dark ? 'dark' : 'light'}.png`) }); }
  await ask.getByRole('button', { name: 'Not now' }).click();
  await expect(ask).toHaveCount(0);
  expect(await calls(page)).toEqual([]);
  await main.getByRole('button', { name: /^Install/ }).click();
  await main.getByRole('button', { name: 'I accept, download it' }).click();
  await expect.poll(() => calls(page)).toHaveLength(1);
  const [[, id, answer]] = await calls(page);
  expect(id).toBe('infinitetalk');
  expect(answer.accept).toBe(true);
  expect(answer.licence.length).toBeGreaterThan(3);
});

test('a licence accepted before is not asked again: Carry on downloads straight away', async ({ page }) => {
  await open(page, '?folder&chosen&accepted');
  await openModel(page, 'Qwen-Image 2.1');
  const main = detail(page);
  await main.getByRole('button', { name: /^Carry on/ }).click();
  await expect(main.getByRole('group', { name: /downloads$/ })).toHaveCount(0);
  await expect.poll(() => calls(page)).toEqual([['install', 'qwen-image']]);
});

test('the licence step fits at 900 px; the keyboard starts on Not now, Escape closes it and goes back to Install', async ({ page }) => {
  await open(page, '?folder&chosen', 900);
  await openModel(page, 'InfiniteTalk');
  const install = detail(page).getByRole('button', { name: /^Install/ });
  await install.click();
  const ask = detail(page).getByRole('group', { name: 'Before InfiniteTalk downloads' });
  await expect(ask.getByRole('button', { name: 'Not now' })).toBeFocused();
  const box = await ask.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(901);
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(install).toBeFocused();
  expect(await calls(page)).toEqual([]);
});

test('Carry on after a download an older Studio started (no yes kept) asks first, with the size still to go', async ({ page }) => {
  await open(page, '?folder&chosen');
  await openModel(page, 'Qwen-Image 2.1');
  const main = detail(page);
  const carry = main.getByRole('button', { name: /^Carry on/ });
  const toGo = (await carry.textContent()).match(/Carry on: (.+) to go/)[1];
  await carry.click();
  const ask = main.getByRole('group', { name: 'Before Qwen-Image 2.1 downloads' });
  await expect(ask).toContainText(toGo);
  await expect(ask).toContainText('Personal use only');
  expect(await calls(page)).toEqual([]);
});

test('on a new computer the folder is asked first, and the licence only after it', async ({ page }) => {
  await open(page, '?folder');
  await openModel(page, 'InfiniteTalk');
  await detail(page).getByRole('button', { name: /^Install/ }).click();
  await expect(page.getByRole('group', { name: /downloads$/ })).toHaveCount(0);
  await expect(detail(page)).toContainText('Choose where models go first. Then press Install on InfiniteTalk again.');
});
