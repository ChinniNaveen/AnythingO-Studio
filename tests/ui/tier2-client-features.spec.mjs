import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

test.use({ channel: 'chrome' });

const shotPath = (testInfo, name) => {
  if (process.env.TIER2_SHOT_DIR) {
    mkdirSync(process.env.TIER2_SHOT_DIR, { recursive: true });
    return join(process.env.TIER2_SHOT_DIR, name);
  }
  return testInfo.outputPath(name);
};

async function setTheme(page, name) {
  await page.evaluate((t) => {
    window.setTier2Theme?.(t);
    const app = document.querySelector('.app');
    if (app) {
      app.classList.toggle('dark', t === 'dark');
      app.classList.toggle('light', t !== 'dark');
    }
  }, name);
  await page.waitForTimeout(300);
}

async function assertNoHorizontalOverflow(page) {
  const metrics = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  }));
  expect(metrics.scrollW).toBeLessThanOrEqual(metrics.innerW);
}

test('Track 2A & 2D: Story tools index script, check dialogue, and VideoBreakdownModal sends brief to Story', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/tests/ui-fixtures/tier2.html?mode=story');

  const panel = page.locator('.story-tools-panel');
  await expect(panel).toBeVisible();
  await panel.locator('summary').click();

  await panel.getByRole('button', { name: 'Index long script' }).click();
  const indexResults = panel.locator('.story-tools-index-results');
  await expect(indexResults).toBeVisible();
  await expect(indexResults).toContainText('2 sections');
  await expect(indexResults).toContainText('Rooftop Beacon');
  await expect(indexResults).toContainText('Flooded Dock');

  await panel.getByRole('button', { name: 'Check natural dialogue' }).click();
  const dialogueResults = panel.locator('.story-tools-dialogue-results');
  await expect(dialogueResults).toBeVisible();
  await expect(dialogueResults).toContainText('exposition-filler');
  await expect(dialogueResults).toContainText('melodrama-trope');

  await setTheme(page, 'dark');
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: shotPath(testInfo, 'tier2-story-tools-dark.png') });
  await setTheme(page, 'light');
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: shotPath(testInfo, 'tier2-story-tools-light.png') });

  // Open Reference video breakdown modal, pick, run, and Send to Story
  await panel.getByRole('button', { name: 'Reference video breakdown' }).click();
  const modal = page.getByRole('dialog', { name: 'Reference video pacing breakdown' });
  await expect(modal).toBeVisible();

  await modal.getByRole('button', { name: /Pick video/i }).click();
  await expect(modal.locator('.video-breakdown-file')).toContainText('chase-reference.mp4');
  await modal.getByRole('button', { name: 'Run breakdown' }).click();

  await expect(modal.locator('.video-breakdown-summary')).toContainText('4');
  await expect(modal.locator('.video-breakdown-summary')).toContainText('Brisk pacing');
  await expect(modal.locator('.video-breakdown-sheet img')).toBeVisible();
  await expect(modal.locator('.video-breakdown-table tbody tr')).toHaveCount(4);

  await setTheme(page, 'dark');
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: shotPath(testInfo, 'tier2-video-breakdown-dark.png') });
  await setTheme(page, 'light');
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: shotPath(testInfo, 'tier2-video-breakdown-light.png') });

  await modal.getByRole('button', { name: 'Send to Story' }).click();
  await expect(modal.locator('.video-breakdown-status')).toContainText('Sent pacing brief to Story.');
  await modal.getByRole('button', { name: 'Done' }).click();
  await expect(modal).toBeHidden();

  await expect(page.locator('.story-hero')).toContainText('Reference pacing brief (chase-reference.mp4)');
  expect(errors).toEqual([]);
});

test('Track 2B: Locations LocationAnglesEditor add/remove angles and Storyboard PreflightBanner jumps to blocker shot', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/tests/ui-fixtures/tier2.html?mode=locations');

  const anglesEditor = page.locator('.location-angles-editor').first();
  await expect(anglesEditor).toBeVisible();
  await expect(anglesEditor).toContainText('1 / 12');

  // Add angle via custom input and verify update payload + list update
  await anglesEditor.getByLabel('Custom angle label').fill('Close Detail');
  await anglesEditor.getByRole('button', { name: 'Add angle' }).click();
  await expect(anglesEditor).toContainText('2 / 12');
  await expect(anglesEditor.locator('.location-angle-row')).toHaveCount(2);

  // Pick image on new angle & verify Generate dispatches locationAngleId payload
  await anglesEditor.locator('.location-angle-row').nth(1).getByRole('button', { name: 'Pick image' }).click();
  await expect(anglesEditor.locator('.location-angle-row').nth(1).locator('img')).toBeVisible();
  await anglesEditor.locator('.location-angle-row').nth(1).getByRole('button', { name: 'Generate' }).click();
  await expect.poll(() => page.evaluate(() => window.__tier2GenerateEvents?.length || 0)).toBe(1);
  const genEvent = await page.evaluate(() => window.__tier2GenerateEvents[0]);
  expect(genEvent.locationKey).toBe('pier');
  expect(genEvent.locationAngleId).toBeTruthy();

  await setTheme(page, 'dark');
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: shotPath(testInfo, 'tier2-location-angles-dark.png') });
  await setTheme(page, 'light');
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: shotPath(testInfo, 'tier2-location-angles-light.png') });

  // Remove the added angle cleanly
  await anglesEditor.locator('.location-angle-row').nth(1).getByRole('button', { name: 'Remove' }).click();
  await expect(anglesEditor).toContainText('1 / 12');
  await expect(anglesEditor.locator('.location-angle-row')).toHaveCount(1);

  // Switch to Storyboard mode to verify PreflightBanner blocker vs craft note counts & shot jump
  await page.goto('/tests/ui-fixtures/tier2.html?mode=shots');
  const banner = page.locator('.preflight-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Needs attention before rendering');
  await expect(banner.locator('.preflight-badge.is-error')).toContainText('2 blockers');
  await expect(banner.locator('.preflight-badge.is-warn')).toContainText('1 craft note');
  await expect(banner.locator('.preflight-list')).toBeVisible();

  await setTheme(page, 'dark');
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: shotPath(testInfo, 'tier2-preflight-dark.png') });
  await setTheme(page, 'light');
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: shotPath(testInfo, 'tier2-preflight-light.png') });

  // Clicking blocker shot button jumps directly to that shot drawer
  await banner.locator('.preflight-shot-link').first().click();
  const drawer = page.locator('.shot-drawer');
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText('Dockside face-off');

  expect(errors).toEqual([]);
});

test('Track 2C: Studio Cut From stills builds narrated-stills cut and Tighten dialogue applies undoable J/L-cut batch', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

  await page.route('https://studio.local/**', async (route) => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#23344d"/></svg>';
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg });
  });

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/tests/ui-fixtures/tier2.html?mode=cut');

  const fromStillsBtn = page.getByRole('button', { name: 'From stills', exact: true });
  await expect(fromStillsBtn).toBeVisible();
  await expect(fromStillsBtn).toBeEnabled();
  await fromStillsBtn.click();

  await expect(page.locator('.cut-lane.video .cut-item')).toHaveCount(2);
  await expect(page.locator('.cut-lane.dialogue .cut-item')).toHaveCount(2);

  const beforeCut = await page.evaluate(() => window.__getTier2CutData());
  const beforeDlg = beforeCut.lanes.find((l) => l.id === 'dialogue').items;
  expect(beforeDlg[0].length).toBe(3);
  expect(beforeDlg[1].start).toBe(3.4);

  const tightenBtn = page.getByRole('button', { name: 'Tighten dialogue', exact: true });
  await expect(tightenBtn).toBeEnabled();
  await tightenBtn.click();

  await expect(page.locator('.cut-editor .movie-message')).toContainText('Tightened dialogue');
  const afterCut = await page.evaluate(() => window.__getTier2CutData());
  const afterDlg = afterCut.lanes.find((l) => l.id === 'dialogue').items;
  expect(afterDlg[0].in).toBe(0.45);
  expect(afterDlg[0].length).toBe(1.9);
  expect(afterDlg[1].in).toBe(0.45);
  expect(afterDlg[1].length).toBe(1.9);
  expect(afterDlg[1].start).toBeLessThan(afterDlg[0].start + afterDlg[0].length);

  await setTheme(page, 'dark');
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: shotPath(testInfo, 'tier2-cut-stills-jlcuts-dark.png') });
  await setTheme(page, 'light');
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: shotPath(testInfo, 'tier2-cut-stills-jlcuts-light.png') });

  // Undo restores original dialogue clips in a single step
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => {
    const restored = await page.evaluate(() => window.__getTier2CutData());
    const dlg = restored.lanes.find((l) => l.id === 'dialogue').items;
    return [dlg[0].in, dlg[0].length, dlg[1].start];
  }).toEqual([0, 3, 3.4]);

  expect(errors).toEqual([]);
});
