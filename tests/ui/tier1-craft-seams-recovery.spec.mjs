import { test, expect } from '@playwright/test';
import { join } from 'node:path';

const shotPath = (testInfo, name) => (
  process.env.TIER1_SHOT_DIR ? join(process.env.TIER1_SHOT_DIR, name) : testInfo.outputPath(name)
);

async function setTheme(page, name) {
  await page.evaluate((t) => {
    window.setTier1Theme?.(t);
    const app = document.querySelector('.app');
    if (app) {
      app.classList.toggle('dark', t === 'dark');
      app.classList.toggle('light', t !== 'dark');
    }
  }, name);
  await page.waitForTimeout(300);
}

test('Track 1A: Plan checks and Show prompt surface dialogue timing and contact-point warnings', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/tests/ui-fixtures/tier1.html?mode=prompt');
  await page.locator('.shot-tile').first().click();

  const drawer = page.locator('.shot-drawer');
  await expect(drawer).toBeVisible();
  const checks = drawer.getByRole('list', { name: 'Plan check' });
  await expect(checks).toBeVisible();
  await expect(checks).toContainText(/spoken lines need about/i);
  await expect(checks).toContainText(/contact point/i);

  await setTheme(page, 'dark');
  await page.screenshot({ path: shotPath(testInfo, 'tier1-prompt-dark.png') });
  await setTheme(page, 'light');
  await page.screenshot({ path: shotPath(testInfo, 'tier1-prompt-light.png') });

  await drawer.getByRole('button', { name: 'Next shot' }).click();
  const card = drawer.locator('.show-prompt');
  await expect(card).toBeVisible();
  const missing = card.getByRole('list', { name: 'Missing details' });
  await expect(missing).toContainText(/contact point/i);

  await card.getByText('Show prompt', { exact: true }).click();
  const text = card.locator('.show-prompt-text');
  await expect(text).toContainText('Sky');
  await expect(text).toContainText('Ravi');
});

test('Track 1B: Studio Cut export surfaces cut-seam warnings and Check jump buttons that seek playhead', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/tests/ui-fixtures/tier1.html?mode=cut');
  await expect(page.locator('.cut-lane.video .cut-item')).toHaveCount(2);

  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByLabel('Where is this video going?').getByRole('button', { name: 'Export MP4' }).click();

  const seams = page.locator('.cut-seams');
  await expect(seams).toBeVisible();
  await expect(seams).toContainText(/4 s/);
  const checkBtn = page.locator('.cut-seam-go', { hasText: 'Check 4 s' });
  await expect(checkBtn).toBeVisible();
  await checkBtn.click();
  await expect(page.locator('.cut-time')).toHaveText(/^0:04\.0/);

  await setTheme(page, 'dark');
  await page.screenshot({ path: shotPath(testInfo, 'tier1-seams-dark.png') });
  await setTheme(page, 'light');
  await page.screenshot({ path: shotPath(testInfo, 'tier1-seams-light.png') });
});

test('Track 1C: OnlineJobRecoveryBar recovers a finished fal file with Show in folder and cleanly dismisses jobs', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/tests/ui-fixtures/tier1.html?mode=recovery');

  const bar = page.getByRole('status', { name: 'Unfinished online jobs' });
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('Nano Banana Pro (fal)');
  await expect(bar).toContainText('Clip from picture (fal)');

  await setTheme(page, 'dark');
  await page.screenshot({ path: shotPath(testInfo, 'tier1-recovery-dark.png') });
  await setTheme(page, 'light');
  await page.screenshot({ path: shotPath(testInfo, 'tier1-recovery-light.png') });

  // Recover first pending job -> displays Saved recovered-hero.png + Show in folder button.
  await bar.getByRole('button', { name: 'Recover' }).first().click();
  await expect(bar).toContainText('Saved recovered-hero.png');
  const showBtn = bar.getByRole('button', { name: 'Show in folder' });
  await expect(showBtn).toBeVisible();
  await showBtn.click();
  await expect.poll(() => page.evaluate(() => window.shownFolders)).toEqual(['D:\\test-film\\outputs\\pictures']);

  // Dismiss remaining pending job and close the saved notice -> bar disappears cleanly.
  await bar.getByRole('button', { name: 'Dismiss' }).click();
  await expect.poll(() => page.evaluate(() => window.dismissedJobs)).toEqual(['rec-vid-2']);
  await bar.getByRole('button', { name: 'Close saved notice' }).click();
  await expect(bar).toHaveCount(0);
});
