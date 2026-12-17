import { test, expect } from '@playwright/test';

// The Studio brain (#115). The stand-in desktop in tests/ui-fixtures/brain.jsx runs the real brain logic.
const shot = (page, name) => page.screenshot({ path: `${process.env.TEMP || '/tmp'}/brain-${name}.png`, fullPage: true });
const list = (page, name) => page.getByRole('region', { name });

test('the Studio brain shows the Studio and film brains, adds, edits, pauses, searches and deletes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tests/ui-fixtures/brain.html');
  const scopes = page.getByRole('tablist', { name: 'Which brain' });
  await expect(scopes.getByRole('tab', { name: /All of Studio/ })).toHaveAttribute('aria-selected', 'true');
  await expect(list(page, 'Verdicts')).toContainText('keep the band');
  await scopes.getByRole('tab', { name: /This film: Blackout - Sky/ }).click();
  await expect(list(page, 'Facts').locator('.brain-item')).toHaveCount(3);
  await expect(list(page, 'Facts')).toContainText('already in every prompt');
  await expect(list(page, 'Verdicts')).toContainText('shot 7 looked best');

  // + Add a rule for all of Studio while the film is shown: it lands in the Studio brain, and the page shows it there.
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('textbox', { name: 'Words' }).fill('Every person has exactly two arms; say what each hand holds.');
  await page.getByRole('combobox', { name: 'For', exact: true }).selectOption('pictures');
  await page.getByRole('combobox', { name: 'Keep for' }).selectOption('studio');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Saved for all of Studio');
  await expect(scopes.getByRole('tab', { name: /All of Studio/ })).toHaveAttribute('aria-selected', 'true');
  await expect(list(page, 'Rules').locator('.brain-item')).toHaveCount(1);
  expect(await page.evaluate(() => window.brainCalls.at(-1).scope)).toBe('studio');
  await shot(page, 'page');

  // Edit, pause, search, delete (in the Studio brain).
  await list(page, 'Rules').getByRole('button', { name: 'Edit' }).click();
  await list(page, 'Rules').getByRole('textbox', { name: 'Words' }).fill('Every person has exactly two arms.');
  await list(page, 'Rules').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(list(page, 'Rules')).toContainText('Every person has exactly two arms.');
  await list(page, 'Rules').getByRole('button', { name: 'Pause' }).click();
  await expect(list(page, 'Rules').locator('.brain-item.paused')).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Search' }).fill('band');
  await expect(page.locator('.brain-item')).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Search' }).fill('');
  await list(page, 'Rules').getByRole('button', { name: /Delete:/ }).click();
  await expect(list(page, 'Rules').locator('.brain-item')).toHaveCount(0);
  expect(await page.evaluate(() => window.brainCalls.every((c) => c.scope === 'studio'))).toBe(true);
  await page.locator('.brain-card-head h2').click(); // 0.6.164: the popup's own header holds the title now
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.brainClosed)).toBe(true);
});

test('Remember this on a shot saves to the film brain by default, the check\'s reason as the hint', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/brain.html?drawer');
  await page.getByRole('button', { name: 'Remember this' }).click();
  const drawer = page.getByLabel('Shot drawer');
  await expect(drawer).toContainText('The check said: Sky has three arms');
  await expect(drawer.getByLabel('About (optional)')).toHaveValue('Sky');
  await expect(drawer.getByRole('combobox', { name: 'Keep for' })).toHaveValue('film');
  await drawer.getByRole('textbox', { name: 'Words' }).fill('Sky has exactly two arms.');
  await page.getByRole('button', { name: 'Save in the brain' }).click();
  await expect.poll(() => page.evaluate(() => window.brainCalls.at(-1))).toMatchObject({ scope: 'film', kind: 'rules', add: { text: 'Sky has exactly two arms.', about: 'Sky', source: 'Shot 2.1' } });
});
