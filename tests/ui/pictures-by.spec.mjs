import { test, expect } from '@playwright/test';
// Since 0.6.228 a model chooser is one line until Change opens its list (Naveen: 10 models would fill the screen).
const list = async (scope) => { const toggle = scope.locator('.model-pick-change').first(); await toggle.waitFor(); if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click(); };
// #281 part 2: "Pictures by" on Image & Video, seen the way a new user sees it. This PC (free) or each online picture model
// with its price; without a fal key those stay listed, greyed, with the reason and one fix. Online pictures are made with
// the person's own key, never as they type, and the last pick is kept as this page's default.

const DOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const stand = ({ key = false, saved = '' } = {}) => ({ key, saved, DOT });
const boot = async (page, options = {}, width = 1366) => {
  await page.setViewportSize({ width, height: 1000 });
  await page.addInitScript(({ key, saved, DOT: dot }) => {
    if (saved) localStorage.setItem('flows-picture-maker', saved);
    window.calls = { online: [], imported: [], uploads: [], comfy: 0, opened: 0 };
    window.addEventListener('flows-open-plugins', () => { window.calls.opened += 1; });
    let events = null; let n = 0;
    window.desktop = {
      pluginStatus: async () => ({ providers: key ? [{ id: 'fal', installed: true, enabled: true, hasKey: true }] : [] }),
      onPagePictureEvent: (cb) => { events = cb; return () => { events = null; }; },
      pagePictureOnline: async (job) => { window.calls.online.push(job); events?.({ words: 'being made on fal' }); await new Promise((r) => setTimeout(r, 200)); n += 1; return { file: `C:\\Pictures\\AnythingO Studio\\online\\online-picture-${n}.png`, url: dot }; },
      pagePictureImport: async (file) => { window.calls.imported.push(file); return { file: 'C:\\Pictures\\AnythingO Studio\\online\\chosen-1.png', url: dot }; },
      pickFiles: async () => [{ path: 'C:\\Users\\me\\holiday.png' }],
      pictureEditUpload: async (file) => { window.calls.uploads.push(file); return { filename: 'holiday.png', type: 'input' }; },
      executeHttp: async (_id, req) => { if (/\/prompt$/.test(req?.url || '')) window.calls.comfy += 1; return {}; }, // a ComfyUI picture job
    };
  }, stand(options));
  await page.goto('/');
  await page.getByRole('button', { name: 'Image & Video', exact: true }).click();
  return page.getByRole('group', { name: 'Pictures by' }).first();
};
const theme = (page, name) => page.evaluate((dark) => { const app = document.querySelector('.app'); app.classList.toggle('dark', dark); app.classList.toggle('light', !dark); }, name === 'dark');

test('no fal key: this PC is picked, each online model is listed with its price, greyed with the reason and Add a fal key', async ({ page }, testInfo) => {
  const chooser = await boot(page);
  await list(chooser);
  await expect(chooser.getByRole('radio', { name: 'Make it on this computer', exact: true })).toBeChecked();
  await list(chooser);
  for (const name of ['Make it online', 'Make it online, with more detail']) await expect(chooser.getByRole('radio', { name, exact: true })).toBeDisabled();
  await list(chooser);
  await expect(chooser.getByRole('radio', { name: 'Make it online', exact: true })).toHaveAccessibleDescription(/Nano Banana 2\.1 on fal\. about \$[\d.]+ a picture \(price checked/);
  await expect(chooser).toContainText('Qwen-Image 2.1 on this PC, for personal use only');
  await expect(chooser).toContainText('Needs your fal key. You pay fal for each picture.');
  for (const name of ['dark', 'light']) { await theme(page, name); await chooser.screenshot({ path: testInfo.outputPath(`pictures-by-no-key-${name}.png`) }); }
  // Create from text on this PC keeps the quality choices and Change as I type.
  await page.getByRole('button', { name: 'Create a picture from text' }).click();
  await expect(page.getByRole('group', { name: 'Picture quality' }).getByRole('button', { name: 'Final', exact: true })).toBeEnabled();
  await expect(page.getByRole('checkbox', { name: 'Change as I type' })).toBeEnabled();
  // The fix opens AI models and keys (which then takes the place of this page).
  await list(page.getByRole('group', { name: 'Pictures by' }).first());
  await page.getByRole('group', { name: 'Pictures by' }).getByRole('button', { name: 'Add a fal key' }).first().click();
  await expect.poll(() => page.evaluate(() => window.calls.opened)).toBe(1);
});

test('with a fal key: online is picked and kept, one picture per press with the key, changed from the one shown', async ({ page }, testInfo) => {
  const chooser = await boot(page, { key: true });
  await list(chooser);
  await chooser.getByRole('radio', { name: 'Make it online', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('flows-picture-maker'))).toBe('fal-nano-banana-21');
  await page.getByRole('button', { name: 'Create a picture from text' }).click();
  const main = page.getByRole('group', { name: 'Pictures by' });
  await list(main);
  await expect(main.getByRole('radio', { name: 'Make it online', exact: true })).toBeChecked();
  // Paid pictures are never made while typing, and the ComfyUI-only quality choices are off.
  await expect(page.getByRole('checkbox', { name: 'Change as I type' })).toBeDisabled();
  await expect(page.getByRole('group', { name: 'Picture quality' }).getByRole('button', { name: 'Final', exact: true })).toBeDisabled();
  await expect(page.locator('.pe-quality-help').first()).toContainText('fal charges your key for it');
  await page.locator('#pe-instruction-text').fill('a teapot on a wooden table');
  await page.getByRole('button', { name: 'Make it', exact: true }).click();
  await expect(page.locator('.pe-version')).toHaveCount(1);
  await expect(page.locator('.pe-version').first()).toContainText('Online: a teapot on a wooden table');
  let calls = await page.evaluate(() => window.calls);
  expect(calls.online).toEqual([{ model: 'fal-nano-banana-21', prompt: 'a teapot on a wooden table', picture: null }]);
  expect(calls.comfy).toBe(0);
  await expect(page.locator('.pe-time')).toContainText('Made online in');
  await expect(page.getByRole('button', { name: 'Final quality' })).toBeDisabled();
  // Changing it sends the picture shown, with the other online model this time.
  await list(main);
  await main.getByRole('radio', { name: 'Make it online, with more detail', exact: true }).click();
  await page.locator('#pe-instruction-text').fill('make it night');
  await page.getByRole('button', { name: 'Change it', exact: true }).click();
  await expect(page.locator('.pe-version')).toHaveCount(2);
  calls = await page.evaluate(() => window.calls);
  expect(calls.online[1]).toEqual({ model: 'fal-nano-banana-pro', prompt: 'make it night', picture: { file: 'C:\\Pictures\\AnythingO Studio\\online\\online-picture-1.png', url: DOT } });
  for (const name of ['dark', 'light']) { await theme(page, name); await page.locator('.pe-main').screenshot({ path: testInfo.outputPath(`pictures-by-online-${name}.png`) }); }
});

test('online: a chosen picture is brought in without ComfyUI; a saved online pick without a key goes back to this PC', async ({ page }) => {
  await boot(page, { key: true, saved: 'fal-nano-banana-pro' });
  await page.getByRole('button', { name: 'Choose a picture', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Change picture' })).toBeVisible();
  const calls = await page.evaluate(() => window.calls);
  expect(calls.imported).toEqual(['C:\\Users\\me\\holiday.png']);
  expect(calls.uploads).toEqual([]);
  const page2 = await page.context().newPage();
  const chooser = await boot(page2, { key: false, saved: 'fal-nano-banana-pro' });
  await list(chooser);
  await expect(chooser.getByRole('radio', { name: 'Make it on this computer', exact: true })).toBeChecked();
  await list(chooser);
  await expect(chooser.getByRole('radio', { name: 'Make it online, with more detail', exact: true })).toBeDisabled();
});

test('at 900 px wide Pictures by fits and nothing runs off the card', async ({ page }, testInfo) => {
  const chooser = await boot(page, { key: true }, 900);
  const over = await chooser.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).length);
  expect(over).toBe(0);
  await chooser.screenshot({ path: testInfo.outputPath('pictures-by-900.png') });
});
