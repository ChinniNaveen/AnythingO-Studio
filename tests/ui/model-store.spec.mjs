import { test, expect } from '@playwright/test';

// #226: the model store inside AI models and keys. Each local model is a card with a picture, the cards are grouped by
// job with the best for this computer first, and a model's page has a head, tabs and a side column of facts.

// Our pictures folder answers "not there" unless a test says otherwise, so a picture uploaded later can't change a result.
test.beforeEach(async ({ page }) => { await page.route('https://studio-assets.example.invalid/**', (route) => route.fulfill({ status: 404, body: '' })); });

const open = async (page, query = '', size = { width: 1366, height: 768 }) => {
  await page.setViewportSize(size);
  await page.goto(`/tests/ui-fixtures/models.html${query}`);
  await expect(page.getByText('MODELS ON THIS PC')).toBeVisible();
};
const store = (page) => page.getByRole('region', { name: 'Models on this PC' });
const detail = (page) => page.getByRole('main', { name: 'Plugin details' });
const card = (page, name) => store(page).getByRole('article').filter({ has: page.getByRole('button', { name, exact: true }) });
// The page slides in over 0.2 s: wait for it to stop before a picture or a measurement.
const settled = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
// Plugins is a fixed page, so the document never grows: look at every box that can scroll.
const noSideScroll = async (page) => { await settled(page); expect(await page.evaluate(() => [...document.querySelectorAll('.plugins-page, .plugins-page *')].filter((el) => el.scrollWidth > el.clientWidth + 1 && !['visible', 'clip'].includes(getComputedStyle(el).overflowX) && !el.matches('.store-tabs')).map((el) => el.className))).toEqual([]); };

test('cards are grouped by job, with a picture, a badge and the size, best for this computer first', async ({ page }, testInfo) => {
  await open(page);
  await expect(store(page).getByRole('heading', { level: 5 })).toHaveText(['Pictures', 'Changing a picture', 'Video', 'Talking shots']);
  const wan = card(page, 'Wan 2.2');
  await expect(wan.locator('svg.job-art')).toBeVisible();
  await expect(wan.locator('.fit-badge')).toHaveText('Recommended for this computer');
  await expect(wan).toContainText('Installed');
  // On a 12 GB NVIDIA card the tested model comes before its smaller, untested versions.
  const video = store(page).locator('.model-group').filter({ has: page.getByRole('heading', { name: 'Video', exact: true }) });
  const names = await video.getByRole('button').allTextContents();
  expect(names.indexOf('Wan 2.2')).toBe(0);
  expect(names.indexOf('Wan 2.2')).toBeLessThan(names.indexOf('Wan 2.2, lighter (Q4)'));
  await expect(store(page).getByText('The pictures are drawings for each kind of model, not samples.')).toBeVisible();
  await noSideScroll(page);
  await page.screenshot({ path: testInfo.outputPath('cards-dark.png') });
});

test('the filter shows what fits this computer, or what is installed', async ({ page }, testInfo) => {
  await open(page, '?card8');
  const all = await store(page).getByRole('article').count();
  await expect(card(page, 'Qwen-Image Edit 2511, for Mac').locator('.fit-badge')).toHaveText("Won't fit");
  await store(page).getByRole('button', { name: 'Fits this computer' }).click();
  await expect(store(page).getByRole('button', { name: 'Fits this computer' })).toHaveAttribute('aria-pressed', 'true');
  expect(await store(page).getByRole('article').count()).toBeLessThan(all);
  await expect(store(page).locator('.fit-badge.wontfit')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('fits-8gb.png') });
  await store(page).getByRole('button', { name: 'Installed' }).click();
  await expect(store(page).getByRole('article').getByRole('button')).toHaveText(['Qwen-Image Edit 2511', 'Wan 2.2']);
  await store(page).getByRole('button', { name: 'All', exact: true }).click();
  expect(await store(page).getByRole('article').count()).toBe(all);
});

test('a model page has the main button in its head, three tabs and a side column of facts', async ({ page }, testInfo) => {
  await open(page);
  await card(page, 'InfiniteTalk').getByRole('button').click();
  const main = detail(page);
  await expect(main.getByRole('heading', { level: 2, name: 'InfiniteTalk' })).toBeVisible();
  await expect(main.getByRole('button', { name: /^Install \d/ })).toBeVisible();
  const tabs = main.getByRole('tablist', { name: 'About InfiniteTalk' });
  await expect(tabs.getByRole('tab')).toHaveText(['Details', 'What you need', 'Changes']);
  await expect(tabs.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true');
  await expect(main.getByRole('img', { name: 'A drawing for talking shots models' })).toBeVisible();
  await expect(main.getByText('A drawing for this kind of model, not a sample of what it makes.')).toBeVisible();
  const facts = main.getByRole('complementary', { name: 'Facts' });
  await expect(facts).toContainText('Talking shots');
  await expect(facts).toContainText('Last checked');
  await expect(facts.getByRole('link', { name: 'Model page and licence' })).toHaveAttribute('href', /^https:\/\/huggingface\.co\//);
  await expect(facts).toContainText('ComfyUI, on this computer');
  await expect(main.locator('.store-fit')).toContainText('We ran it on a 12 GB NVIDIA card.');
  await settled(page);
  await noSideScroll(page);
  await page.screenshot({ path: testInfo.outputPath('detail-dark.png') });
});

test('the tabs work from the keyboard: arrows move and show, Home and End jump', async ({ page }) => {
  await open(page);
  await card(page, 'Wan 2.2').getByRole('button').click();
  const tabs = detail(page).getByRole('tablist');
  await tabs.getByRole('tab', { name: 'Details' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: 'What you need' })).toBeFocused();
  await expect(tabs.getByRole('tab', { name: 'What you need' })).toHaveAttribute('aria-selected', 'true');
  await expect(detail(page).getByRole('tabpanel')).toContainText('Graphics memory');
  await expect(detail(page).getByRole('tabpanel')).toContainText('52.0 GB is free where models go');
  await expect(detail(page).getByRole('tabpanel').locator('.pack-files li')).not.toHaveCount(0);
  await page.keyboard.press('End');
  await expect(tabs.getByRole('tab', { name: 'Changes' })).toBeFocused();
  await expect(detail(page).getByRole('tabpanel')).toContainText('5 Nov 2026');
  await page.keyboard.press('ArrowRight'); // wraps round
  await expect(tabs.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(tabs.getByRole('tab', { name: 'Details' })).toBeFocused();
  await expect(tabs.getByRole('tab', { name: 'Changes' })).toHaveAttribute('tabindex', '-1'); // Tab leaves the row
});

test('a model that is not ready says Coming soon and has nothing to download', async ({ page }, testInfo) => {
  await open(page, '?card8');
  await expect(card(page, 'Wan 2.2, lighter (Q4)')).toContainText('Coming soon');
  await card(page, 'Wan 2.2, lighter (Q4)').getByRole('button').click();
  const main = detail(page);
  await expect(main.getByRole('note')).toContainText("AnythingO Studio can't make with this model yet, so there is nothing to download.");
  await expect(main.getByRole('button', { name: /Install|Carry on|Remove/ })).toHaveCount(0);
  await expect(main.getByRole('complementary', { name: 'Facts' })).toContainText('Not available yet');
  await page.getByRole('button', { name: 'Close details' }).click();
  await card(page, 'Wan 2.2', ).getByRole('button').click();
  await expect(detail(page).locator('.store-fit')).toContainText('Not tested on an 8 GB card (we ran it on 12 GB): it may be very slow or stop part way.');
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('coming-8gb.png') });
});

test('the reason is shown in words for each computer: Mac, no card, and a full disk', async ({ page }, testInfo) => {
  await open(page, '?mac');
  await expect(card(page, 'Wan 2.2').locator('.fit-badge')).toHaveText("Won't fit");
  await card(page, 'Wan 2.2').getByRole('button').click();
  await expect(detail(page).locator('.store-fit')).toContainText('It is made for Windows and Linux, not a Mac.');
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('mac.png') });

  await open(page, '?nocard');
  await card(page, 'InfiniteTalk').getByRole('button').click();
  await expect(detail(page).locator('.store-fit')).toContainText("We couldn't read this computer's graphics card");

  await open(page, '?fulldisk');
  await card(page, 'InfiniteTalk').getByRole('button').click();
  await expect(detail(page).locator('.store-disk')).toHaveText('It needs 28 GB on the drive and 5 GB is free.');
  await page.getByRole('button', { name: 'Close details' }).click();
  await card(page, 'Wan 2.2, lighter (Q4)').getByRole('button').click(); // nothing to download, so no disk line
  await expect(detail(page).getByRole('note')).toContainText('Coming soon');
  await expect(detail(page).locator('.store-disk')).toHaveCount(0);
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('fulldisk.png') });
});

test('the store fits a small laptop window and a big screen, in light too', async ({ page }, testInfo) => {
  await open(page, '?light', { width: 1280, height: 720 });
  await noSideScroll(page);
  await page.screenshot({ path: testInfo.outputPath('cards-light.png') });
  await card(page, 'Qwen-Image 2.1').getByRole('button').click();
  await expect(detail(page).getByRole('button', { name: /^Carry on/ })).toBeInViewport({ ratio: 1 });
  await noSideScroll(page);
  // The page slides in, so wait until it has stopped before measuring it.
  await expect.poll(async () => { const box = await detail(page).boundingBox(); return box.x >= 0 && box.x + box.width <= 1280; }).toBe(true);
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('detail-light.png') });

  for (const [query, size] of [['', { width: 1280, height: 720 }], ['?light', { width: 1920, height: 1080 }]]) {
    await open(page, query, size);
    await noSideScroll(page);
    await card(page, 'Wan 2.2').getByRole('button').click();
    await settled(page);
    await noSideScroll(page);
  }

  await open(page, '', { width: 1920, height: 1080 });
  await card(page, 'Wan 2.2').getByRole('button').click();
  await expect(detail(page).getByRole('complementary', { name: 'Facts' })).toBeVisible();
  await noSideScroll(page);
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('detail-1920.png') });
});

// #227: models from our signed list online are shown with the ones that come with Studio. They cannot be downloaded
// until Studio can make with them, and one that needs a ComfyUI node says which, with a link.
test('a model from the list online is listed, and one that needs a node says which', async ({ page }, testInfo) => {
  await open(page, '?online');
  await expect(card(page, 'Wan 2.2 small (5B)')).toContainText('Coming soon');
  await expect(card(page, 'Wan 2.2 small, with a node')).toContainText('Needs a ComfyUI node');
  await card(page, 'Wan 2.2 small, with a node').getByRole('button').click();
  const main = detail(page);
  await expect(main.getByRole('note')).toContainText("Needs this node in ComfyUI: ComfyUI-GGUF. AnythingO Studio does not install nodes, so this model can't be chosen yet.");
  await expect(main.getByRole('note').getByRole('link', { name: 'ComfyUI-GGUF' })).toHaveAttribute('href', 'https://github.com/city96/ComfyUI-GGUF');
  await expect(main.getByRole('button', { name: /Install|Carry on|Remove/ })).toHaveCount(0);
  await expect(main.getByRole('complementary', { name: 'Facts' })).toContainText('From our list online');
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('online-node.png') });
  await page.getByRole('button', { name: 'Close details' }).click();
  await card(page, 'Wan 2.2').getByRole('button').click();
  await expect(detail(page).getByRole('complementary', { name: 'Facts' })).toContainText('Comes with AnythingO Studio');
});

// Store pictures come from our own storage. The test answers for the storage itself: one picture is there, one is not.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
test('a picture from our storage is laid over the drawing and marked Sample; a missing one leaves the drawing', async ({ page }, testInfo) => {
  const asked = [];
  await page.route('https://studio-assets.example.invalid/**', (route) => { asked.push(route.request().url()); return route.request().url().endsWith('/wan22-5b.png') ? route.fulfill({ status: 200, contentType: 'image/png', body: PNG }) : route.fulfill({ status: 404, body: '' }); });
  await open(page, '?online');
  const withPicture = card(page, 'Wan 2.2 small (5B)');
  await withPicture.scrollIntoViewIfNeeded();
  await expect(withPicture.locator('img.shown')).toBeVisible();
  await expect(withPicture.locator('.picture-kind')).toHaveText('Sample');
  await expect(store(page).getByText('Only a picture marked Sample was made by that model.')).toBeVisible();
  const missing = card(page, 'Wan 2.2 small, with a node');
  await missing.scrollIntoViewIfNeeded();
  await expect(missing.locator('img')).toHaveCount(0); // it failed to load, so it is taken away
  await expect(missing.locator('.picture-kind')).toHaveCount(0);
  await expect(missing.locator('svg.job-art')).toBeVisible();
  // A model that comes with Studio asks for its maker's logo in our folder. Here it is not there, so its drawing stays.
  await card(page, 'Wan 2.2').scrollIntoViewIfNeeded();
  await expect.poll(() => asked.some((url) => url.endsWith('/pictures/wan.webp'))).toBe(true);
  await expect(card(page, 'Wan 2.2').locator('img')).toHaveCount(0);
  await expect(card(page, 'Wan 2.2').locator('svg.job-art')).toBeVisible();
  expect(asked.every((url) => url.startsWith('https://studio-assets.example.invalid/pictures/'))).toBe(true);
  await withPicture.getByRole('button').click();
  await expect(detail(page).getByRole('img', { name: 'A picture made with Wan 2.2 small (5B)' })).toBeVisible();
  await expect(detail(page).locator('figcaption')).toHaveText('Sample: made with this model. Without a connection, a drawing is shown.');
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('picture.png') });
});
test('a maker\'s logo is shown without the Sample tag and says it is a logo', async ({ page }) => {
  await page.route('https://studio-assets.example.invalid/**', (route) => (route.request().url().endsWith('/wan22-5b.png') ? route.fulfill({ status: 200, contentType: 'image/png', body: PNG }) : route.fulfill({ status: 404, body: '' })));
  await open(page, '?online&logo');
  const withLogo = card(page, 'Wan 2.2 small (5B)');
  await withLogo.scrollIntoViewIfNeeded();
  await expect(withLogo.locator('img.shown')).toBeVisible();
  await expect(withLogo.locator('.picture-kind')).toHaveCount(0);
  await expect(store(page).getByText("Logos are the maker's own.")).toBeVisible();
  await withLogo.getByRole('button').click();
  await expect(detail(page).getByRole('img', { name: 'The logo of Wan 2.2 small (5B)' })).toBeVisible();
  await expect(detail(page).locator('figcaption')).toHaveText('The logo of the company that made this model. Without a connection, a drawing is shown.');
});
