import { test, expect } from '@playwright/test';
// 16 Nov 2026: the Story changes panel, the voice gate switch, the Cut mark, and notes saved as a patch.
test('Story changes lists a stale shot, Keep as is clears it, and the voice gate can be switched on', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?large&stale');
  await page.evaluate(() => window.finishFilmLoad());
  const panel = page.locator('details.story-changes');
  await expect(panel.locator('summary')).toContainText('Story changes: 1 shot is out of date');
  await expect(page.locator('.shot-tile').nth(1).getByText('Story changed')).toBeVisible();
  await panel.locator('summary').click();
  await expect(panel.locator('li', { hasText: 'Shot 1.2' })).toContainText('Its frames were made before the action changed.');
  await expect(panel.getByText("Surya's voice is not picked yet")).toBeVisible();
  await panel.getByRole('checkbox', { name: /Talking shots wait until every speaker has a picked voice/ }).check();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.some((c) => c.voiceGate === true))).toBe(true);
  await panel.getByRole('button', { name: 'Keep as is' }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.find((c) => c.storyKeep)?.storyKeep.ids)).toEqual(['1.2']);
  await expect(panel.locator('summary')).toContainText('Lines need voices: 1 shot');
});

test('a shot can be marked Cut, and the board sends only that change', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?large');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').first().click();
  await page.locator('.shot-drawer .mark-row').getByRole('button', { name: 'Cut' }).click();
  await expect.poll(() => page.evaluate(() => window.savedNotes?.at(-1))).toEqual({ patch: { shots: { '1.1': { mark: 'CUT' } }, scenes: {} } });
});
