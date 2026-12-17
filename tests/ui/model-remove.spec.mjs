import { test, expect } from '@playwright/test';
// #224: a model Studio installed can be removed from AI models and keys. The question takes the button's place, says
// how much is freed, and a model whose files were already on the computer has nothing to remove.

const open = async (page, query = '') => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/tests/ui-fixtures/models.html${query}`);
  await expect(page.getByText('MODELS ON THIS PC')).toBeVisible();
};
const detail = (page) => page.getByRole('main', { name: 'Plugin details' });

test('Remove asks once with the size, then the model shows as not installed', async ({ page }, testInfo) => {
  await open(page);
  await page.getByText('Wan 2.2', { exact: true }).click();
  await expect(detail(page).getByText('Installed', { exact: true })).toBeVisible();
  await detail(page).getByRole('button', { name: 'Remove', exact: true }).click();
  const ask = detail(page).getByRole('group', { name: 'Remove Wan 2.2' });
  await expect(ask).toContainText('This frees 24.0 GB');
  await expect(ask).toContainText('Only the files AnythingO Studio downloaded are deleted');
  await expect(ask.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('remove-ask.png') });
  expect(await page.evaluate(() => window.modelCalls)).toEqual([]); // nothing is deleted before the yes
  await ask.getByRole('button', { name: 'Yes, remove 24.0 GB' }).click();
  expect(await page.evaluate(() => window.modelCalls)).toEqual([['remove', 'wan22']]);
  await expect(page.getByText('Wan 2.2 was removed. 24.0 GB freed. One file was kept because InfiniteTalk needs it.')).toBeVisible();
  await expect(detail(page).getByRole('button', { name: /^Install/ })).toBeFocused(); // the keyboard is not left on nothing
  await expect(detail(page).getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
});

test('Keep it closes the question and deletes nothing', async ({ page }) => {
  await open(page);
  await page.getByText('Wan 2.2', { exact: true }).click();
  await detail(page).getByRole('button', { name: 'Remove', exact: true }).click();
  await detail(page).getByRole('button', { name: 'Keep it' }).click();
  await expect(detail(page).getByRole('group', { name: 'Remove Wan 2.2' })).toHaveCount(0);
  await expect(detail(page).getByRole('button', { name: 'Remove', exact: true })).toBeFocused();
  await expect(detail(page).getByText('Installed', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.modelCalls)).toEqual([]);
});

test('a model Studio has no record of has no Remove, and says why', async ({ page }) => {
  await open(page);
  await page.getByText('Qwen-Image Edit 2511', { exact: true }).click();
  await expect(detail(page).getByText('AnythingO Studio has no record of downloading these files, so it leaves them alone.')).toBeVisible();
  await expect(detail(page).getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
});

test('a download that stopped part way says how much is here, in light and at a small window', async ({ page }, testInfo) => {
  await open(page, '?light');
  await expect(page.getByText(/Stopped part way, .* to go/)).toBeVisible();
  await page.getByText('Qwen-Image 2.1', { exact: true }).click();
  await expect(detail(page).getByText('A download stopped part way: 3.2 GB is already here. Carry on downloads the rest.')).toBeVisible();
  await expect(detail(page).getByRole('button', { name: 'Carry on: 14.1 GB to go' })).toBeVisible();
  await detail(page).getByRole('button', { name: 'Remove', exact: true }).click();
  const ask = detail(page).getByRole('group', { name: 'Remove Qwen-Image 2.1' });
  await expect(ask).toContainText('This frees 3.2 GB');
  await expect(ask.getByRole('button', { name: /^Yes, remove/ })).toBeInViewport({ ratio: 1 });
  await expect(ask.getByRole('button', { name: /^Yes, remove/ })).toHaveCSS('background-color', 'rgb(185, 28, 28)');
  await page.screenshot({ path: testInfo.outputPath('part-light.png') });
  const box = await detail(page).boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(1366);
});
