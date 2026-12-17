import { test, expect } from '@playwright/test';
// #212: a job that won't fit this computer, or is not tested on its card, offers a way forward instead of only a warning,
// and the film says so above the storyboard before anything fails. Fixtures: a 4 GB card (video won't fit, pictures "not
// tested on 8 GB"), built-in graphics with no account, and a Mac.

const open = async (page, query) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/tests/ui-fixtures/film-loading.html?large&mem&${query}`);
  await page.evaluate(() => window.finishFilmLoad());
};
const openJobs = async (page) => {
  const panels = page.locator('details.board-panels:not(.remake-bar)').first();
  if (!(await panels.evaluate((d) => d.open))) await panels.locator(':scope > summary').click();
  const jobs = page.locator('details.film-jobs');
  await jobs.locator('> summary').click();
  return jobs;
};

test('small card: the film says what can\'t be made here before anything fails, and one click sends videos online', async ({ page }, testInfo) => {
  await open(page, 'smallcard&acctopen');
  const notice = page.locator('.film-fit-notice');
  await expect(notice).toContainText("These can't be made on this computer: Videos between frames.");
  await expect(notice.getByRole('button')).toHaveText(/^Use an online model: Wan 3\.0 \(/);
  await page.screenshot({ path: testInfo.outputPath('notice-small-card.png') });
  const jobs = await openJobs(page);
  // Both the job that won't fit and the one that is only "not tested" get the button, each for its own kind.
  await expect(jobs.getByRole('button', { name: /Use an online model: Wan 3\.0/ })).toHaveCount(1);
  await expect(jobs.getByRole('button', { name: /Use an online model: Nano Banana 2\.1/ })).toHaveCount(1);
  await expect(jobs.getByRole('button', { name: /lighter|rented/i })).toHaveCount(0);
  await jobs.screenshot({ path: testInfo.outputPath('jobs-small-card.png') });
  await jobs.getByRole('button', { name: /Use an online model: Wan 3\.0/ }).click();
  await expect.poll(() => page.evaluate(() => (window.detailChanges || []).at(-1))).toEqual({ makers: { video: 'flows-online' } });
  await expect(jobs).toContainText('Videos are made online for this film.');
  await expect(page.locator('.film-fit-notice')).toHaveCount(0);
  await expect(page.getByLabel('Videos made with')).toContainText('AnythingO Studio online');
});

test('built-in graphics and no account: the button opens AI models and keys, and changes nothing in the film', async ({ page }) => {
  await open(page, 'builtin');
  await page.evaluate(() => window.addEventListener('flows-open-plugins', () => { window.pluginsOpened = (window.pluginsOpened || 0) + 1; }));
  const notice = page.locator('.film-fit-notice');
  await expect(notice).toContainText("These can't be made on this computer");
  await notice.getByRole('button', { name: 'Use an online model: add your fal key in AI models and keys' }).click();
  expect(await page.evaluate(() => window.pluginsOpened)).toBe(1);
  expect(await page.evaluate(() => (window.detailChanges || []).length)).toBe(0);
});

test('Mac with an account: videos are offered online from the start; pictures keep their note and their own button', async ({ page }, testInfo) => {
  await open(page, 'maccard&acctopen');
  await expect(page.locator('.film-fit-notice')).toContainText('Videos between frames');
  const jobs = await openJobs(page);
  await expect(jobs.locator('.job-state.wontfit')).toHaveText('Too slow on this Mac');
  await expect(jobs.getByRole('button', { name: /Use an online model/ })).toHaveCount(2);
  await jobs.screenshot({ path: testInfo.outputPath('jobs-mac-choices.png') });
});

test('a 12 GB card: no notice and no buttons', async ({ page }) => {
  await open(page, 'acctopen');
  await expect(page.locator('.film-fit-notice')).toHaveCount(0);
  const jobs = await openJobs(page);
  await expect(jobs.getByRole('button', { name: /Use an online model/ })).toHaveCount(0);
});

test('a real 4 GB card with a fal key: pictures and videos both say so above the film, and each button uses the fal maker', async ({ page }, testInfo) => {
  await open(page, 'card4&falkey');
  const notice = page.locator('.film-fit-notice');
  await expect(notice).toContainText("These can't be made on this computer: First frames, Videos between frames.");
  await expect(notice.getByRole('button')).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('notice-4gb-fal.png') });
  await notice.getByRole('button', { name: /Wan 3\.0 on fal .*on your fal key/ }).click();
  await expect.poll(() => page.evaluate(() => (window.detailChanges || []).at(-1))).toEqual({ makers: { video: 'fal-wan3' } });
  await expect(notice).toContainText("These can't be made on this computer: First frames.");
  await notice.getByRole('button', { name: /Nano Banana 2\.1 on fal/ }).click();
  await expect.poll(() => page.evaluate(() => (window.detailChanges || []).at(-1))).toEqual({ makers: { image: 'fal-nano-banana-21' } });
  await expect(page.locator('.film-fit-notice')).toHaveCount(0);
});

test('a real 8 GB card: nothing is stopped, so no notice; each "Not tested" job still has its button', async ({ page }, testInfo) => {
  await open(page, 'card8&acctopen');
  await expect(page.locator('.film-fit-notice')).toHaveCount(0);
  const jobs = await openJobs(page);
  await expect(jobs.locator('.job-state.wontfit')).toHaveCount(0);
  await expect(jobs.locator('.job-fit')).toHaveCount(2);
  await expect(jobs.getByRole('button', { name: /Use an online model/ })).toHaveCount(2);
  await jobs.screenshot({ path: testInfo.outputPath('jobs-8gb.png') });
});
