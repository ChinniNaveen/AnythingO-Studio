import { test, expect } from '@playwright/test';

test('Write the notes: a raga from the mood, Blended on, and a cue sheet that shows its cues and bars', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const calls = {
      soundLibrary: async () => ({ folder: 'D:/Music/AnythingO Studio', items: [] }),
      musicSkillStatus: async () => ({ ready: true, usedBytes: 1e9, folder: 'C:/tools/music-skill' }),
      studioStatus: async () => ({ tools: [] }),
    };
    window.desktop = new Proxy(calls, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null) });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Sound', exact: true }).click();
  await page.getByLabel('Music model').click();
  await page.getByRole('option', { name: /Write the notes/ }).click();
  await page.getByRole('button', { name: 'Sad', exact: true }).click();
  await expect(page.getByLabel('Raga (from the feeling)')).toContainText('Shivaranjani');
  await expect(page.getByText(/^Shivaranjani \(Sa = D\): up D E F A B D/)).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Blended/ })).toBeChecked();
  await page.getByText('Score to picture').click();
  await page.locator('.music-secs input').fill('47');
  await page.getByLabel('Cue sheet').fill('0:00 title\n6 nurse enters\n21.5 she sings\n35 dawn\n43 logo');
  await expect(page.locator('.notes-cues summary small')).toHaveText('5 cues, 12 bars');
  await page.getByLabel('Cue sheet').fill('the turn');
  await expect(page.locator('.notes-cues summary small')).toContainText('needs a time');
  await page.screenshot({ path: testInfo.outputPath('score-to-picture.png'), fullPage: true });
});
