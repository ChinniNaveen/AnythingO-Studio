import { test, expect } from '@playwright/test';
// Naveen, 18 Nov: "models selection will fill the screen if there are 10 models or apis" and "we need to give same details
// once selected or in a pick list value". With 12 makers the chooser is still one line; Change opens a grouped list that
// scrolls inside itself, with a search box, and the chosen line shows the same details as its row.

test('12 makers: one line closed, a grouped list with search when open, the same details on the chosen line', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/tests/ui-fixtures/model-picker.html');
  const chooser = page.getByRole('group', { name: 'How should this video be made?' });
  const now = chooser.locator('.model-pick-now');
  await expect(now).toContainText('Start exactly on my picture');
  expect((await chooser.boundingBox()).height, "closed height").toBeLessThan(170);
  await expect(chooser).toContainText('12 ways to make it, 2 need a step first. Change shows them.');
  await chooser.screenshot({ path: testInfo.outputPath('picker-12-closed.png') });
  await chooser.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(chooser.getByRole('group', { name: 'On this computer' }).getByRole('radio')).toHaveCount(4);
  await expect(chooser.getByRole('group', { name: 'Online, you pay' }).getByRole('radio')).toHaveCount(8);
  // The list scrolls inside itself, so the page below stays in reach.
  const box = await chooser.locator('.model-pick-list').boundingBox();
  expect(box.height).toBeLessThanOrEqual(421);
  await expect(page.getByText('Below the chooser')).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('picker-12-open.png') });
  // Search narrows it; no match says so.
  await chooser.getByRole('searchbox', { name: 'Find a model' }).fill('anime');
  await expect(chooser.getByRole('radio')).toHaveCount(1);
  await chooser.getByRole('searchbox', { name: 'Find a model' }).fill('zzz');
  await expect(chooser).toContainText('No model matches "zzz".');
  await chooser.getByRole('searchbox', { name: 'Find a model' }).fill('online');
  await expect(chooser.getByRole('radio', { name: 'Talking person online', exact: true })).toBeDisabled();
  await chooser.getByRole('button', { name: 'Add a fal key' }).first().click();
  await expect.poll(() => page.evaluate(() => window.keys)).toBe(1);
  // Picking closes the list; the chosen line shows exactly what its row showed.
  await chooser.getByRole('radio', { name: 'Anime online', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.picks)).toEqual(['online-5']);
  await expect(chooser.getByRole('radio')).toHaveCount(0);
  const line = (await now.locator('.maker-facts').innerText()).trim();
  await chooser.getByRole('button', { name: 'Change', exact: true }).click();
  const row = chooser.locator('.shot-chooser-row').filter({ has: page.getByRole('radio', { name: 'Anime online', exact: true }) });
  expect((await row.locator('.maker-facts').innerText()).trim()).toBe(line);
  expect(line).toContain('Online model 6 on fal');
  expect(line).toContain('about $0.70 a 5 s clip');
  // The search box is cleared after a pick.
  await expect(chooser.getByRole('searchbox', { name: 'Find a model' })).toHaveValue('');
});

for (const theme of ['dark', 'light']) test(`the open list at 900 px fits, ${theme}`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`/tests/ui-fixtures/model-picker.html?${theme}`);
  const chooser = page.getByRole('group', { name: 'How should this video be made?' });
  await chooser.getByRole('button', { name: 'Change', exact: true }).click();
  const over = await chooser.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).length);
  expect(over).toBe(0);
  await chooser.screenshot({ path: testInfo.outputPath(`picker-12-open-${theme}.png`) });
});
