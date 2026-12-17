import { test, expect } from '@playwright/test';
// #228: where models go. One folder for Studio and ComfyUI, picked once, with the drives and their free space.

const open = async (page, query = '?folder', size = { width: 1366, height: 768 }) => {
  await page.setViewportSize(size);
  await page.goto(`/tests/ui-fixtures/models.html${query}`);
  await expect(page.getByText('MODELS ON THIS PC')).toBeVisible();
};
const detail = (page) => page.getByRole('main', { name: 'Plugin details' });
const settled = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
const row = (page, name) => page.locator('.plugin-row').filter({ has: page.locator('strong').getByText(name, { exact: true }) });
const calls = (page) => page.evaluate(() => window.modelCalls);
const sideways = (page) => page.evaluate(() => [...document.querySelectorAll('.plugins-page, .plugins-page *')]
  .filter((el) => el.scrollWidth > el.clientWidth + 1 && !['visible', 'clip'].includes(getComputedStyle(el).overflowX) && !el.matches('.store-tabs'))
  .map((el) => el.className));

test('with no folder chosen, the drives are listed with free space and the best one is picked for you', async ({ page }, testInfo) => {
  await open(page);
  await expect(row(page, 'Where models go')).toContainText('Not chosen yet');
  await row(page, 'Where models go').click();
  const main = detail(page);
  await expect(main.getByRole('heading', { level: 2, name: 'Where models go' })).toBeVisible();
  await expect(main).toContainText("No folder chosen yet. Until you choose one, models go into ComfyUI's own folders.");
  const group = main.getByRole('group', { name: 'Choose a folder' });
  await expect(group.getByRole('radio')).toHaveCount(4);
  await expect(group.getByRole('radio', { name: /^C:\\AnythingO Models/ })).toBeChecked();
  await expect(group.locator('label').filter({ hasText: 'C:\\AnythingO Models' })).toContainText('109.0 GB free');
  await expect(group.locator('label').filter({ hasText: 'C:\\AnythingO Models' })).toContainText('Recommended');
  await expect(group.locator('label').filter({ hasText: 'E:\\AnythingO Models' })).toContainText('USB drive: models load slowly from it');
  await expect(group.locator('label').filter({ hasText: 'F:\\AnythingO Models' })).toContainText('Less than 30 GB free');
  await expect(main).toContainText("Models already in ComfyUI's folders stay where they are and keep working. Nothing is moved, copied or deleted.");
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('models-folder-dark.png') });
  await main.getByRole('button', { name: 'Use this folder' }).click();
  await expect(main.getByRole('status')).toHaveText('New models will be saved in C:\\AnythingO Models.');
  await expect(main.locator('.models-folder-now')).toContainText('C:\\AnythingO Models');
  await expect(main).toContainText('ComfyUI uses this folder the next time AnythingO Studio starts it.');
  await expect(main.getByRole('button', { name: 'Use this folder' })).toBeDisabled(); // nothing to change now
  await expect(row(page, 'Where models go')).toContainText('C:\\AnythingO Models');
  expect(await calls(page)).toEqual([['choose', 'C:\\AnythingO Models']]);
});

test('the first Install asks where models go, then Install works', async ({ page }) => {
  await open(page);
  await page.locator('.model-card').getByRole('button', { name: 'InfiniteTalk', exact: true }).click();
  await detail(page).getByRole('button', { name: /^Install/ }).click();
  const main = detail(page);
  await expect(main.getByRole('heading', { level: 2, name: 'Where models go' })).toBeVisible();
  await expect(main.getByRole('status')).toHaveText('Choose where models go first. Then press Install on InfiniteTalk again.');
  await main.getByRole('radio', { name: /^D:\\AnythingO Models/ }).check();
  await main.getByRole('button', { name: 'Use this folder' }).click();
  expect(await calls(page)).toEqual([['choose', 'D:\\AnythingO Models']]);
});

test('a folder of your own, with a very long name, fits and can be chosen', async ({ page }) => {
  await open(page, '?folder', { width: 1024, height: 600 });
  await row(page, 'Where models go').click();
  const main = detail(page);
  await main.getByRole('button', { name: 'Choose another folder…' }).click();
  const own = main.getByRole('radio', { name: /My very long folder name/ });
  await expect(own).toBeChecked();
  await expect(main.locator('label').filter({ hasText: 'My very long folder name' })).toContainText('your own folder');
  await settled(page);
  expect(await sideways(page)).toEqual([]);
  await main.getByRole('button', { name: 'Choose another folder…' }).click(); // cancelled: the choice stays
  await expect(own).toBeChecked();
  await main.getByRole('button', { name: 'Use this folder' }).click();
  expect((await calls(page)).at(-1)).toEqual(['choose', 'G:\\My very long folder name for all of the AI models on this computer\\Models']);
});

test('when ComfyUI is running from Studio, it is restarted so it saves in the new folder', async ({ page }, testInfo) => {
  await open(page, '?folder&chosen&tools&light', { width: 1024, height: 600 });
  await row(page, 'ComfyUI').click(); // start ComfyUI from its page first
  await detail(page).getByRole('button', { name: 'Start' }).click();
  await expect(detail(page).locator('.store-actions')).toContainText('Running');
  await detail(page).getByRole('tab', { name: 'Set up' }).click();
  await expect(detail(page).getByRole('tabpanel')).toContainText('D:\\AnythingO Models');
  await detail(page).getByRole('button', { name: 'Change where models go' }).click();
  const main = detail(page);
  await expect(main.getByRole('group', { name: 'Change the folder' })).toBeVisible();
  await expect(main.locator('label').filter({ hasText: 'D:\\AnythingO Models' })).toContainText('In use');
  await expect(main).toContainText('✓ ComfyUI saves new models here.');
  await main.getByRole('radio', { name: /^C:\\AnythingO Models/ }).check();
  await main.getByRole('button', { name: 'Use this folder' }).click();
  await expect(main).toContainText('ComfyUI is still running with its old list. Restart it so new models are saved here.');
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('models-folder-restart-light.png') });
  await main.getByRole('button', { name: 'Restart ComfyUI' }).click();
  await expect(main.getByRole('status')).toHaveText('ComfyUI is starting again with the new folder. It can take a minute.');
  await expect(main).toContainText('✓ ComfyUI saves new models here.');
  expect(await calls(page)).toEqual([['start', 'comfy'], ['choose', 'C:\\AnythingO Models'], ['stop', 'comfy'], ['start', 'comfy']]);
});

test('ComfyUI started by hand: the page says how to give it the folder', async ({ page }) => {
  await open(page, '?folder&chosen&comfyoutside');
  await row(page, 'Where models go').click();
  const main = detail(page);
  await main.getByRole('radio', { name: /^C:\\AnythingO Models/ }).check();
  await main.getByRole('button', { name: 'Use this folder' }).click();
  await expect(main).toContainText('ComfyUI was started outside AnythingO Studio, so it does not know this folder yet.');
  await expect(main.getByRole('button', { name: 'Restart ComfyUI' })).toHaveCount(0);
  await main.getByText('Or start it yourself with this folder').click();
  await expect(main.locator('.models-folder-state code')).toHaveText('--extra-model-paths-config "C:\\Users\\me\\AppData\\Roaming\\AnythingOFlow\\comfyui-model-paths.yaml"');
});

test('a folder that cannot be used says why, and nothing changes', async ({ page }) => {
  await open(page, '?folder&chosen&foldererror');
  await row(page, 'Where models go').click();
  const main = detail(page);
  await main.getByRole('radio', { name: /^C:\\AnythingO Models/ }).check();
  await main.getByRole('button', { name: 'Use this folder' }).click();
  await expect(main.getByRole('alert')).toHaveText('AnythingO Studio cannot save files in that folder (EACCES). Choose another one.');
  await expect(main.locator('.models-folder-now')).toContainText('D:\\AnythingO Models');
  await expect(main.getByRole('button', { name: 'Use this folder' })).toBeEnabled(); // another try
});

test('the drives can be chosen with the keyboard', async ({ page }) => {
  await open(page);
  await row(page, 'Where models go').focus();
  await page.keyboard.press('Enter');
  const main = detail(page);
  await main.getByRole('radio', { name: /^C:\\AnythingO Models/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(main.getByRole('radio', { name: /^D:\\AnythingO Models/ })).toBeChecked();
  await expect(main.getByRole('radio', { name: /^D:\\AnythingO Models/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(main).toHaveCount(0);
  await expect(row(page, 'Where models go')).toBeFocused();
});

test('changing a folder that holds models moves them, shows the progress, and deletes the old copy only on a yes', async ({ page }, testInfo) => {
  await open(page, '?folder&chosen&filled');
  await row(page, 'Where models go').click();
  const main = detail(page);
  await expect(main.locator('.models-folder-now')).toContainText('7 files · 40.2 GB · 52.0 GB free');
  await expect(main).toContainText('Changing the folder moves the 40.2 GB of models in it');
  await main.getByRole('radio', { name: /^C:\\AnythingO Models/ }).check();
  await main.getByRole('button', { name: 'Move 40.2 GB of models here' }).click();
  await expect(main.locator('.models-folder-move')).toContainText('Copying file 3 of 7 · 16.0 GB of 40.2 GB');
  await expect(main.getByRole('progressbar', { name: 'Moving the models' })).toHaveAttribute('value', '40');
  await expect(main.getByRole('radio', { name: /^D:\\AnythingO Models/ })).toBeDisabled(); // nothing else while it copies
  await expect(main.locator('.models-folder-move')).toHaveCount(0);
  await expect(main.getByRole('status').first()).toHaveText('Moved 7 files (40.2 GB) to C:\\AnythingO Models. New models are saved there too.');
  await expect(main.locator('.models-folder-now')).toContainText('C:\\AnythingO Models');
  const oldCopy = main.getByRole('group', { name: 'The old copy' });
  await expect(oldCopy).toContainText('The old copy in D:\\AnythingO Models is still there (40.2 GB).');
  await oldCopy.getByRole('button', { name: 'Delete the old copy' }).click();
  await expect(oldCopy).toContainText('Only the files that are now in C:\\AnythingO Models are deleted. Anything else in that folder stays.');
  await expect(oldCopy.getByRole('button', { name: 'Keep it' })).toBeFocused(); // the safe answer has the keyboard
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('models-folder-moved-dark.png') });
  await oldCopy.getByRole('button', { name: 'Keep it' }).click();
  await expect(oldCopy.getByRole('button', { name: 'Delete the old copy' })).toBeVisible();
  expect((await calls(page)).filter(([c]) => c === 'delete-old')).toEqual([]);
  await oldCopy.getByRole('button', { name: 'Delete the old copy' }).click();
  await oldCopy.getByRole('button', { name: 'Yes, delete the old copy' }).click();
  await expect(main.getByRole('status').first()).toHaveText('The old copy was deleted. 40.2 GB freed. One file that was not moved stays in D:\\AnythingO Models.');
  await expect(oldCopy).toHaveCount(0);
  expect(await calls(page)).toEqual([['move', 'C:\\AnythingO Models'], ['delete-old']]);
});

test('a move can be stopped, and the old folder stays in use', async ({ page }) => {
  await open(page, '?folder&chosen&filled&slowmove&light', { width: 1024, height: 600 });
  await row(page, 'Where models go').click();
  const main = detail(page);
  await main.getByRole('radio', { name: /^C:\\AnythingO Models/ }).check();
  await main.getByRole('button', { name: 'Move 40.2 GB of models here' }).click();
  await expect(main.getByRole('button', { name: 'Moving…' })).toBeDisabled();
  await settled(page);
  expect(await sideways(page)).toEqual([]);
  await main.locator('.models-folder-move').getByRole('button', { name: 'Stop' }).click();
  await expect(main.getByRole('alert')).toHaveText('Stopped. The models are still in the old folder, and it is still in use.');
  await expect(main.locator('.models-folder-now')).toContainText('D:\\AnythingO Models');
  await expect(main.locator('.models-folder-move')).toHaveCount(0);
  await expect(main.getByRole('group', { name: 'The old copy' })).toHaveCount(0);
});

test('the offer to delete the old copy is still there after leaving the page, and a file ComfyUI holds is reported', async ({ page }) => {
  await open(page, '?folder&chosen&filled&deletebusy');
  await row(page, 'Where models go').click();
  let main = detail(page);
  await main.getByRole('radio', { name: /^C:\\AnythingO Models/ }).check();
  await main.getByRole('button', { name: 'Move 40.2 GB of models here' }).click();
  await expect(main.getByRole('group', { name: 'The old copy' })).toBeVisible();
  await page.keyboard.press('Escape');
  await row(page, 'Where models go').click();
  main = detail(page);
  const oldCopy = main.getByRole('group', { name: 'The old copy' });
  await expect(oldCopy).toContainText('The old copy in D:\\AnythingO Models is still there (40.2 GB).');
  await oldCopy.getByRole('button', { name: 'Delete the old copy' }).click();
  await oldCopy.getByRole('button', { name: 'Yes, delete the old copy' }).click();
  await expect(main.getByRole('alert')).toHaveText('30.0 GB freed, but 2 files are still open in ComfyUI. Restart ComfyUI, then press Delete the old copy again. One file that was not moved stays in D:\\AnythingO Models.');
  await expect(oldCopy.getByRole('button', { name: 'Delete the old copy' })).toBeVisible(); // it can be tried again
});
