import { test, expect } from '@playwright/test';
// #170 (+ #50 part 1): before a video run Studio shows free memory and the big programs to close, asks "Start anyway?"
// when too little is free, never closes anything itself, and Models for each job shows the graphics card and RAM.

const openPanels = async (page) => {
  const panels = page.locator('details.board-panels:not(.remake-bar)').first();
  if (!(await panels.evaluate((d) => d.open))) await panels.locator(':scope > summary').click();
};

test('Make it overnight shows the memory check with the programs to close, and asks to start anyway', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&mem');
  await page.evaluate(() => window.finishFilmLoad());
  await openPanels(page);
  await page.getByRole('button', { name: 'Make it overnight' }).click();
  const box = page.locator('.film-overnight .run-memory');
  await expect(box).toContainText('Only 9.0 GB of 32 GB is free');
  await expect(box).toContainText(/Close these to free about 15\.8 GB: python 9\.8 GB, claude \(10\) 4\.5 GB, chrome 1\.5 GB/);
  await expect(box).not.toContainText('AnythingO');
  await expect(box).toContainText('never closes anything');
  await expect(box.locator('.run-memory-warn')).toContainText('C: has 1.8 GB free');
  await page.locator('.film-overnight').screenshot({ path: testInfo.outputPath('overnight-memory.png') });
  await expect(page.getByRole('button', { name: 'Start anyway' })).toBeVisible();
  // A lower limit is enough: the same reading now says OK and the button is the usual one.
  await box.getByRole('spinbutton').fill('8');
  await expect(box).toContainText('OK: 9.0 GB free of 32 GB');
  await expect(page.getByRole('button', { name: 'Start the night' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('flows-ram-min'))).toBe('8');
});

test('Make all the videos asks first when memory is low, and starts straight away when it is fine', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&memvideo');
  await page.evaluate(() => { localStorage.removeItem('flows-ram-min'); window.finishFilmLoad(); });
  await openPanels(page);
  await page.getByRole('button', { name: 'Make all the videos' }).click();
  await expect(page.locator('.film-next .run-memory')).toContainText('Close these to free');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.film-next .run-memory')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Make all the videos' })).toBeVisible();
});

test('with enough memory the videos start without asking, and Models for each job names the card and RAM', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&memvideo&memok');
  await page.evaluate(() => { localStorage.removeItem('flows-ram-min'); window.finishFilmLoad(); });
  await openPanels(page);
  await page.getByRole('button', { name: 'Make all the videos' }).click();
  await expect(page.getByRole('button', { name: 'Start anyway' })).toHaveCount(0);
  await expect(page.locator('.run-memory-ok')).toContainText('OK: 20.0 GB free of 32 GB');
  await page.locator('details.film-jobs > summary').click();
  await expect(page.locator('.film-pc')).toHaveText('This PC: NVIDIA GeForce RTX 4070 with 12 GB of graphics memory, and 32 GB of RAM.');
});

test("a job that won't fit the card says so in Models for each job, and a smaller card than tested is told, not hidden", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&mem&smallcard');
  await page.evaluate(() => window.finishFilmLoad());
  await openPanels(page);
  const jobs = page.locator('details.film-jobs');
  await expect(jobs.locator('> summary')).toContainText("1 won't fit this PC");
  await jobs.locator('> summary').click();
  await expect(jobs.locator('.job-state.wontfit')).toHaveText("Won't fit this PC");
  await expect(jobs).toContainText('needs at least 6 GB of graphics memory and this card has 4 GB');
  await expect(jobs.locator('.job-fit')).toContainText('Not tested on an 8 GB card');
  await expect(jobs.locator('.job-state.ready')).toHaveText('Ready');
});

// #211: other kinds of computer. The fixture runs the real rules (src/pc-check.mjs) for each card.
const openJobs = async (page, query) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/tests/ui-fixtures/film-loading.html?large&mem&${query}`);
  await page.evaluate(() => window.finishFilmLoad());
  await openPanels(page);
  const jobs = page.locator('details.film-jobs');
  await jobs.locator('> summary').click();
  return jobs;
};

test('on a Mac, video is "Too slow on this Mac" with where to make it, pictures stay, and the line names the chip', async ({ page }, testInfo) => {
  const jobs = await openJobs(page, 'maccard');
  await expect(jobs.locator('> summary')).toContainText('1 to make online or on a rented GPU');
  await expect(page.locator('.film-pc')).toHaveText('This Mac: Apple M3 Pro with 36 GB of memory, shared with graphics. Pictures can be made here; video is made online or on a rented GPU.');
  await expect(jobs.locator('.job-state.wontfit')).toHaveText('Too slow on this Mac');
  await expect(jobs).toContainText('about 80 minutes on an M1 Max');
  await expect(jobs.locator('.job-fit')).toContainText('Not tested on a Mac');
  await expect(jobs.locator('.job-state.ready')).toHaveCount(2);
  await jobs.screenshot({ path: testInfo.outputPath('jobs-mac.png') });
});

test('with built-in graphics only, picture and video jobs say why and the line points to the online models', async ({ page }, testInfo) => {
  const jobs = await openJobs(page, 'builtin');
  await expect(jobs.locator('> summary')).toContainText("2 won't fit this PC");
  await expect(page.locator('.film-pc')).toHaveText('This PC: 8 GB of RAM. Built-in graphics only (Intel(R) UHD Graphics 620), so pictures and video are made with the online models.');
  await expect(jobs.locator('.job-state.wontfit')).toHaveCount(2);
  await expect(jobs).toContainText('built-in graphics only (Intel(R) UHD Graphics 620)');
  await expect(jobs.locator('.job-state.ready')).toHaveText('Ready');
  await jobs.screenshot({ path: testInfo.outputPath('jobs-builtin.png') });
});

test('an AMD card keeps every job and says it is not tested', async ({ page }, testInfo) => {
  const jobs = await openJobs(page, 'amdcard');
  await expect(jobs.locator('> summary')).toContainText('all ready');
  await expect(page.locator('.film-pc')).toContainText('AMD Radeon RX 7800 XT with 16 GB of graphics memory, and 32 GB of RAM. Studio is not tested on AMD cards yet.');
  await expect(jobs.locator('.job-state.wontfit')).toHaveCount(0);
  await expect(jobs.locator('.job-fit')).toHaveCount(2);
  await expect(jobs.locator('.job-fit').first()).toContainText('Not tested on AMD cards');
  await jobs.screenshot({ path: testInfo.outputPath('jobs-amd.png') });
});
