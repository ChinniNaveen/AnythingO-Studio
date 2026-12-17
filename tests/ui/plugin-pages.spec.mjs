import { test, expect } from '@playwright/test';
// #226 part 2: an online plugin and an account have the same page as a model: a head with a picture and the main
// button, tabs, and facts down the side. Escape closes the page first and the keyboard goes back to where it was.

const open = async (page, query = '?plugins', size = { width: 1366, height: 768 }) => {
  await page.setViewportSize(size);
  await page.goto(`/tests/ui-fixtures/models.html${query}`);
  await expect(page.getByText('MODELS ON THIS PC')).toBeVisible();
};
const detail = (page) => page.getByRole('main', { name: 'Plugin details' });
const settled = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
const row = (page, name) => page.locator('.plugin-row').filter({ hasText: name }).last(); // a plugin with an update is also listed under Updates

test('an online plugin says what you get, what it costs and what changed', async ({ page }, testInfo) => {
  await open(page);
  await row(page, 'GPT / OpenAI').click();
  const main = detail(page);
  await expect(main.getByRole('heading', { level: 2, name: 'GPT / OpenAI' })).toBeVisible();
  await expect(main.locator('.store-head svg.job-art')).toBeVisible();
  await expect(main.locator('.store-by')).toHaveText('Online plugin · uses your own API key · talks to api.openai.com');
  await expect(main.getByRole('tab')).toHaveText(['Details', 'Set up', 'Changes']);
  await expect(main.locator('.store-gens li')).toHaveCount(3);
  await expect(main.getByRole('tabpanel')).toContainText('You pay the company directly, through your own key.');
  const facts = main.getByRole('complementary', { name: 'Facts' });
  await expect(facts).toContainText('Online plugin');
  await expect(facts).toContainText('Pictures, Voice and music, Writing');
  await expect(facts).toContainText('Saved on this PC');
  await expect(main.getByRole('status')).toContainText('Update ready: version 3');
  await main.getByRole('tab', { name: 'Changes' }).click();
  await expect(main.getByRole('tabpanel')).toContainText('Version 3 is ready');
  await expect(main.getByRole('tabpanel')).toContainText('A newer picture model.');
  await expect(main.getByRole('tabpanel')).toContainText('Version 2');
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('plugin-dark.png') });
});

test('a plugin that needs a key has Add your key in its head, which opens Set up', async ({ page }, testInfo) => {
  await open(page);
  await row(page, 'fal (Wan 3.0').click();
  const main = detail(page);
  await expect(main.locator('.store-actions')).toContainText('Needs key');
  await expect(main.getByRole('complementary', { name: 'Facts' })).toContainText('Needed');
  await main.getByRole('button', { name: 'Add your key' }).click();
  await expect(main.getByRole('tab', { name: 'Set up' })).toHaveAttribute('aria-selected', 'true');
  await expect(main.getByPlaceholder('Paste API key')).toBeFocused(); // the keyboard follows the button that went away
  await main.getByPlaceholder('Paste API key').fill('a-key-for-the-test');
  await main.getByRole('button', { name: 'Save key' }).click();
  expect(await page.evaluate(() => window.modelCalls)).toEqual([['key', 'fal']]);
  await expect(main.locator('.store-actions')).toContainText('Ready');
  await expect(main.getByRole('button', { name: 'Add your key' })).toHaveCount(0);
  await expect(main.getByRole('complementary', { name: 'Facts' })).toContainText('Saved on this PC');
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('plugin-setup.png') });
});

test('a plugin that is not installed has Install in its head and no Set up tab', async ({ page }) => {
  await open(page);
  await row(page, 'ElevenLabs').click();
  const main = detail(page);
  await expect(main.getByRole('tab')).toHaveText(['Details', 'Changes']);
  await expect(main.getByRole('tabpanel')).toContainText('Install adds it to your list. You then paste your key on the Set up tab.');
  await main.getByRole('button', { name: 'Install', exact: true }).click();
  expect(await page.evaluate(() => window.modelCalls)).toEqual([['install-plugin', 'elevenlabs']]);
  await expect(main.getByRole('tab')).toHaveText(['Details', 'Set up', 'Changes']);
});

test('a tool on this computer says it is free and needs no key', async ({ page }) => {
  await open(page);
  await row(page, 'Ollama').click();
  const main = detail(page);
  await expect(main.locator('.store-by')).toContainText('Runs on this computer · no key');
  await expect(main.getByRole('tabpanel')).toContainText('Free. It runs on this computer.');
  await expect(main.getByRole('complementary', { name: 'Facts' })).toContainText('Not needed');
  await expect(main.getByRole('button', { name: /key/i })).toHaveCount(0);
});

test('an account has the same page', async ({ page }, testInfo) => {
  await open(page, '?plugins&light', { width: 1280, height: 720 });
  await row(page, 'ChatGPT account').click();
  const main = detail(page);
  await expect(main.getByRole('heading', { level: 2, name: 'ChatGPT account' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Continue with ChatGPT' })).toBeInViewport({ ratio: 1 });
  await expect(main.getByRole('tab')).toHaveText(['Details']);
  await expect(main.getByRole('complementary', { name: 'Facts' })).toContainText('Your sign-in, encrypted on this PC');
  await settled(page);
  expect(await page.evaluate(() => [...document.querySelectorAll('.plugins-page, .plugins-page *')].filter((el) => el.scrollWidth > el.clientWidth + 1 && !['visible', 'clip'].includes(getComputedStyle(el).overflowX) && !el.matches('.store-tabs')).map((el) => el.className))).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('account-light.png') });
});

test('Escape closes the page first, then Plugins, and the keyboard goes back to the row', async ({ page }) => {
  await open(page);
  await row(page, 'GPT / OpenAI').focus();
  await page.keyboard.press('Enter');
  await expect(detail(page)).toBeFocused(); // the keyboard is in the page, not behind it
  await page.keyboard.press('Escape');
  await expect(detail(page)).toHaveCount(0);
  await expect(page.getByText('MODELS ON THIS PC')).toBeVisible(); // Plugins itself stayed open
  await expect(row(page, 'GPT / OpenAI')).toBeFocused();
});

// #233: "What it costs" is a table of the company's models, each with its price and the day it was read.
const costs = (page) => detail(page).getByRole('region', { name: 'What it costs' });
const at = (page, day) => page.clock.install({ time: new Date(`${day}T10:00:00Z`) });

test('a plugin page has a cost table with the price, the day it was read and the price page', async ({ page }, testInfo) => {
  await at(page, '2026-11-20');
  await open(page);
  await row(page, 'fal (Wan 3.0').click();
  const table = costs(page);
  await expect(table.getByRole('columnheader')).toHaveText(['Model', 'Price', 'Checked']);
  await expect(table.getByRole('rowheader')).toHaveText(['Nano Banana 2.1 on fal', 'Nano Banana Pro on fal', 'Wan 3.0 on fal', 'Wan 3.0 from reference pictures on fal']);
  const wan = table.getByRole('row', { name: /^Wan 3\.0 on fal/ });
  await expect(wan).toContainText('$0.10 a second at 720p');
  await expect(wan).toContainText('$0.05 at 480p, $0.20 at 1080p');
  await expect(wan).toContainText('17 Nov');
  await expect(wan.getByRole('link', { name: "Wan 3.0 on fal: the company's price page" })).toHaveAttribute('href', 'https://fal.ai/models/alibaba/wan-3.0/image-to-video');
  await expect(table).not.toContainText('May have changed');
  await expect(detail(page).getByRole('tabpanel')).toContainText("We read each price on the company's own page on the day shown.");
  // the table never makes the page scroll sideways
  expect(await detail(page).evaluate((el) => [...el.querySelectorAll('*'), el].filter((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX !== 'visible').map((n) => n.className))).toEqual([]);
  await costs(page).scrollIntoViewIfNeeded();
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('cost-table-dark.png') });
});

test('a price nobody could confirm says so and gives no amount', async ({ page }) => {
  await at(page, '2026-11-20');
  await open(page);
  await row(page, 'GPT / OpenAI').click();
  const table = costs(page);
  await expect(table.getByRole('rowheader')).toHaveText(['OpenAI images', 'GPT-4o mini']);
  await expect(table.getByRole('row', { name: /^OpenAI images/ })).toContainText('Price not confirmed');
  await expect(table).not.toContainText('$');
});

test('a newer list changes the price on the page without a new Studio', async ({ page }) => {
  await at(page, '2026-11-20');
  await open(page, '?plugins&newprice');
  await row(page, 'fal (Wan 3.0').click();
  const wan = costs(page).getByRole('row', { name: /^Wan 3\.0 on fal/ });
  await expect(wan).toContainText('$0.12 a second at 720p');
  await expect(wan).toContainText('19 Nov');
  await expect(costs(page).getByRole('row', { name: /^Nano Banana Pro/ })).toContainText('17 Nov'); // the others keep their own
});

test('after 60 days every price says it may have changed, in the light theme and on a small laptop', async ({ page }, testInfo) => {
  await at(page, '2027-02-01');
  await open(page, '?plugins&light', { width: 1024, height: 600 });
  await row(page, 'fal (Wan 3.0').click();
  const table = costs(page);
  await expect(table.getByText('May have changed')).toHaveCount(4);
  await expect(table.getByRole('row', { name: /^Wan 3\.0 on fal/ })).toContainText('17 Nov 2026'); // the year shows once it has changed
  const box = await table.boundingBox(); const main = await detail(page).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(main.x); expect(box.x + box.width).toBeLessThanOrEqual(main.x + main.width + 1);
  await costs(page).scrollIntoViewIfNeeded();
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('cost-table-light-stale.png') });
});

test('a tool on this computer and a plugin with no prices read have no cost table', async ({ page }) => {
  await open(page);
  await row(page, 'Ollama').click();
  await expect(costs(page)).toHaveCount(0);
});

test('the cost table can be reached and scrolled with the keyboard', async ({ page }) => {
  await at(page, '2026-11-20');
  await open(page);
  await row(page, 'fal (Wan 3.0').click();
  await costs(page).focus();
  await expect(costs(page)).toBeFocused();
});
