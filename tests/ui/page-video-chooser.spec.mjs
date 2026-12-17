import { test, expect } from '@playwright/test';
// Since 0.6.228 a model chooser is one line until Change opens its list (Naveen: 10 models would fill the screen).
const list = async (scope) => { const toggle = scope.locator('.model-pick-change').first(); await toggle.waitFor(); if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click(); };
// #281 part 1: Image & Video's Make a video offers the same plain-goal chooser as a film's shot card: on this PC or online
// with its price, a greyed row with its reason and one fix, and the last pick kept as this page's default.

const open = async (page, query = '', width = 1366) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/tests/ui-fixtures/video-maker.html${query}`);
  const chooser = page.getByRole('group', { name: 'How should this video be made?' });
  await expect(chooser).toBeVisible();
  return chooser;
};

test('no fal key: this PC is picked, online is greyed with the price, the reason and Add a fal key', async ({ page }, testInfo) => {
  const chooser = await open(page);
  await list(chooser);
  await expect(chooser.getByRole('radio', { name: 'Start exactly on my picture', exact: true })).toBeChecked();
  await list(chooser);
  const online = chooser.getByRole('radio', { name: 'Start exactly on my picture, online', exact: true });
  await expect(online).toBeDisabled();
  await expect(online).toHaveAccessibleDescription(/Wan 3\.0 on fal, from your picture\. about \$/);
  await expect(chooser).toContainText('Needs your fal key. You pay fal for each clip.');
  await expect(page.locator('.video-maker')).not.toContainText('Local Wan 2.2');
  await chooser.getByRole('button', { name: 'Add a fal key' }).click();
  await expect.poll(() => page.evaluate(() => window.opened)).toBe(1);
  for (const theme of ['dark', 'light']) {
    await page.evaluate((dark) => { const app = document.querySelector('.app'); app.classList.toggle('dark', dark); app.classList.toggle('light', !dark); }, theme === 'dark');
    await page.locator('.video-maker').screenshot({ path: testInfo.outputPath(`page-video-no-key-${theme}.png`) });
  }
});

test('with a fal key: online is picked, kept as the default, sent online with the picture, and says where it was saved', async ({ page }, testInfo) => {
  const chooser = await open(page, '?falkey');
  await list(chooser);
  const online = chooser.getByRole('radio', { name: 'Start exactly on my picture, online', exact: true });
  await online.click();
  expect(await page.evaluate(() => localStorage.getItem('flows-video-maker'))).toBe('fal-wan3');
  await expect(page.getByRole('combobox', { name: 'Duration' })).toBeDisabled();
  await expect(page.locator('.video-maker')).toContainText('Online clips are 5 seconds at 720p');
  await page.locator('.video-maker').screenshot({ path: testInfo.outputPath('page-video-online-dark.png') });
  await page.getByRole('textbox', { name: 'Movement and action' }).fill('Rain falls on the street.');
  await page.getByRole('button', { name: 'Generate video' }).click();
  await expect(page.locator('.video-maker')).toContainText('Video ready, made online with Wan 3.0 on fal.');
  const sent = await page.evaluate(() => window.videoCalls);
  expect(sent).toEqual([{ picture: { filename: 'street.png', subfolder: 'Flows', type: 'output' }, prompt: 'Rain falls on the street. Static camera, locked composition.' }]);
  // The pick is the page's default next time.
  await page.reload();
  await list(page);
  await expect(page.getByRole('radio', { name: 'Start exactly on my picture, online', exact: true })).toBeChecked();
});

test('a saved online pick without a key falls back to this PC, and says why on the greyed row', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('flows-video-maker', 'fal-wan3'));
  const chooser = await open(page);
  await list(chooser);
  await expect(chooser.getByRole('radio', { name: 'Start exactly on my picture', exact: true })).toBeChecked();
  await expect(chooser).toContainText('Needs your fal key.');
});

test('at 900 px wide the chooser fits, dark and light', async ({ page }, testInfo) => {
  for (const theme of ['', '&light']) {
    const chooser = await open(page, `?falkey${theme}`, 900);
    const over = await chooser.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).length);
    expect(over).toBe(0);
    await page.locator('.video-maker').screenshot({ path: testInfo.outputPath(`page-video-900-${theme ? 'light' : 'dark'}.png`) });
  }
});

test('frames sent from a film shot keep their own way: no page chooser, nothing sent online', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('flows-video-maker', 'fal-wan3'));
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/tests/ui-fixtures/video-maker.html?falkey&shot');
  await expect(page.getByRole('heading', { name: 'Make a video' })).toBeVisible();
  await expect(page.locator('.video-maker')).toContainText('One clip for each pair of frames');
  await expect(page.getByRole('group', { name: 'How should this video be made?' })).toHaveCount(0);
  expect(await page.evaluate(() => window.videoCalls.length)).toBe(0);
});

test('#281 part 2b: MiniMax H3 from your picture is listed, asks for its licence first, then makes a clip with sound on this PC', async ({ page }, testInfo) => {
  const chooser = await open(page);
  await list(chooser);
  const h3 = chooser.getByRole('radio', { name: 'Like my picture, with sound', exact: true });
  await expect(h3).toBeDisabled();
  await expect(h3).toHaveAccessibleDescription(/MiniMax H3 from your picture, on this PC\. Free/);
  await expect(chooser).toContainText('MiniMax H3 is off until you read its licence and agree.');
  await chooser.getByRole('button', { name: 'Read the licence' }).click();
  const ask = chooser.locator('.h3-licence');
  await expect(ask).toContainText('Not for use in the EU, the UK, the US or South Korea.');
  await ask.screenshot({ path: testInfo.outputPath('page-video-h3-licence.png') });
  await ask.getByRole('button', { name: 'Not now' }).click();
  await expect(h3).toBeDisabled();
  await chooser.getByRole('button', { name: 'Read the licence' }).click();
  await chooser.getByRole('button', { name: 'I agree, switch it on' }).click();
  await expect(h3).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem('flows-h3-licence'))).toMatch(/^agreed \d{4}-\d{2}-\d{2}$/);
  await expect(page.getByRole('combobox', { name: 'Duration' })).toBeDisabled();
  await expect(page.locator('.video-maker')).toContainText('MiniMax H3 clips are about 4.5 seconds');
  for (const theme of ['dark', 'light']) {
    await page.evaluate((dark) => { const app = document.querySelector('.app'); app.classList.toggle('dark', dark); app.classList.toggle('light', !dark); }, theme === 'dark');
    await page.locator('.video-maker').screenshot({ path: testInfo.outputPath(`page-video-h3-${theme}.png`) });
  }
  await page.getByRole('textbox', { name: 'Movement and action' }).fill('Rain falls on the street. We hear rain and distant traffic.');
  await page.getByRole('button', { name: 'Generate video' }).click();
  await expect(page.locator('.video-maker')).toContainText('Video ready, made with MiniMax H3.');
  const [job] = await page.evaluate(() => window.comfyJobs);
  expect(job.refs.class_type).toBe('MiniMaxH3ReferenceToVideo');
  expect(job.refs.inputs.prompt).toContain('<Picture 1> is your picture');
  expect(job.refs.inputs.prompt).toContain('We hear rain and distant traffic.'); // the sound is kept for H3
  expect([job.refs.inputs.width, job.refs.inputs.height, job.refs.inputs.length]).toEqual([1024, 576, 107]);
  expect(job.picture1.inputs.image).toBe('Flows/street.png [output]');
  expect(await page.evaluate(() => window.videoCalls.length)).toBe(0); // nothing went online
  // The yes is kept on this computer.
  await page.reload();
  await list(page);
  await expect(page.getByRole('radio', { name: 'Like my picture, with sound', exact: true })).toBeChecked();
});

test('longer videos: 15 seconds on this PC is 3 clips, each from the last frame of the one before, joined into one', async ({ page }, testInfo) => {
  await open(page);
  const length = page.getByRole('combobox', { name: 'Duration' });
  await expect(length.locator('option')).toHaveText(['3 seconds, one take', '5 seconds, one take', '8 seconds, one take', '10 seconds, 2 clips joined, about 8 min', '15 seconds, 3 clips joined, about 12 min', '30 seconds, 6 clips joined, about 24 min', '60 seconds, 12 clips joined, about 48 min']);
  await length.selectOption('15');
  await expect(page.locator('.video-maker')).toContainText('Each clip starts on the last frame of the one before');
  for (const theme of ['dark', 'light']) {
    await page.evaluate((dark) => { const app = document.querySelector('.app'); app.classList.toggle('dark', dark); app.classList.toggle('light', !dark); }, theme === 'dark');
    await page.locator('.video-maker').screenshot({ path: testInfo.outputPath(`page-video-15s-${theme}.png`) });
  }
  await page.getByRole('textbox', { name: 'Movement and action' }).fill('Warm dusk light. 0-4s: she walks in. 4-9s: she sits. 9-15s: she looks up.');
  await page.getByRole('button', { name: 'Generate video' }).click();
  await expect(page.locator('.video-maker')).toContainText('Video ready: 15 seconds from 3 clips');
  const jobs = await page.evaluate(() => window.comfyJobs);
  expect(jobs).toHaveLength(3);
  expect(jobs.map((j) => j['1'].inputs.image)).toEqual(['Flows/street.png [output]', 'Flows/video/last-frame-1.png [output]', 'Flows/video/last-frame-2.png [output]']);
  expect(jobs.map((j) => j['12'].inputs.length)).toEqual([81, 81, 81]);
  expect(jobs.map((j) => !!j.lastSave)).toEqual([true, true, false]);
  expect(jobs.map((j) => j['16'].inputs.images[0])).toEqual(['15', 'trim', 'trim']); // no frame twice at a join
  expect(jobs[0].lastFrame.inputs.batch_index).toBe(80);
  expect(jobs[0]['3'].inputs.text).toContain('0-4 s: she walks in. 4-5 s: she sits.');
  expect(jobs[2]['3'].inputs.text).toContain('0-5 s: she looks up. Continues from the first frame');
  expect(await page.evaluate(() => window.joined)).toHaveLength(3);
});

test('longer videos with a way that can\'t join: one take only, and it says why and what can', async ({ page }) => {
  const chooser = await open(page, '?falkey');
  await list(chooser);
  await chooser.getByRole('radio', { name: 'Start exactly on my picture, online', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Duration' })).toBeDisabled();
  await expect(page.getByRole('combobox', { name: 'Duration' }).locator('option')).toHaveText(['5 seconds, one take']);
  await expect(page.locator('.video-maker')).toContainText("Wan 3.0 on fal makes up to 5 seconds in one go, and it can't start exactly on the last frame of a clip");
  await expect(page.locator('.video-maker')).toContainText('Choose Wan 2.2 on this PC to join clips.');
});

test('longer videos: when joining fails it says so and where the clips are, not a ComfyUI error', async ({ page }) => {
  await open(page, '?joinfails');
  await page.getByRole('combobox', { name: 'Duration' }).selectOption('10');
  await page.getByRole('textbox', { name: 'Movement and action' }).fill('Rain falls on the street.');
  await page.getByRole('button', { name: 'Generate video' }).click();
  await expect(page.locator('.video-maker')).toContainText('The clips are saved in C:\\Users\\me\\Videos\\AnythingO Studio, but joining them failed.');
  await expect(page.locator('.video-maker')).not.toContainText('Check that ComfyUI is available');
  expect(await page.evaluate(() => window.comfyJobs.length)).toBe(2);
});
