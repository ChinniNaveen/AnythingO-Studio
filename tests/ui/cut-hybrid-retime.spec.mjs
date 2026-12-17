import { test, expect } from '@playwright/test';

const items = (page, lane) => page.locator(`.cut-lane.${lane} .cut-item`);

test.describe('Studio Cut Wave 2: Opt-in Hybrid Speech & Picture Retiming', () => {
  test('Sound/Picture Inspector shows Hybrid readout, fits 6.0s speech + 4.0s video + captions, Undo restores, Dark & Light 1440x900 & 1280x720 zero overflow', async ({ page }, testInfo) => {
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      if (/Not allowed to load local resource: file:\/\/\//i.test(text)) return;
      if (/Failed to load resource: the server responded with a status of 404/i.test(text)) return;
      consoleErrors.push(text);
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/tests/ui-fixtures/cut.html?hybrid');
    await expect(items(page, 'video')).toHaveCount(1);
    await expect(items(page, 'dialogue')).toHaveCount(1);
    await expect(items(page, 'caption')).toHaveCount(1);
    await expect(page.locator('.cut-time')).toHaveText('0:00.0 / 0:06.0');

    // 1. Select dialogue audio clip -> Hybrid box in Sound section shows 1.25x speech & 0.83x / 1.20x pts picture
    await items(page, 'dialogue').first().click();
    const inspector = page.locator('.cut-inspector');
    const hybridBox = inspector.getByTestId('hybrid-retime-box');
    await expect(hybridBox).toBeVisible();
    await expect(hybridBox).toContainText('1.25x');
    await expect(hybridBox).toContainText('0.83x');
    await expect(hybridBox).toContainText('1.20x pts');
    const fitBtn = hybridBox.getByRole('button', { name: 'Fit speech & picture (Hybrid)' });
    await expect(fitBtn).toBeEnabled();

    // 2. Select paired video clip -> Hybrid box also appears in Picture section with identical planned rates
    await items(page, 'video').first().click();
    await expect(hybridBox).toBeVisible();
    await expect(hybridBox).toContainText('1.25x');
    await expect(hybridBox).toContainText('0.83x');
    await expect(hybridBox).toContainText('1.20x pts');

    // Verify zero horizontal overflow at 1440x900
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    // 3. Click "Fit speech & picture (Hybrid)" -> atomic batch sets audio 1.25x (4.8s), video 0.83x (4.8s), scales caption
    await fitBtn.click();
    await expect(page.locator('.cut-time')).toHaveText('0:00.0 / 0:04.8');
    await expect(hybridBox).toContainText('Fitted');
    await expect(fitBtn).toBeDisabled();

    const fittedCut = await page.evaluate(() => window.__getCurrentCut());
    const v1Fitted = fittedCut.lanes.find((l) => l.id === 'video').items[0];
    const s2Fitted = fittedCut.lanes.find((l) => l.id === 'dialogue').items[0];
    const c3Fitted = fittedCut.lanes.find((l) => l.id === 'caption').items[0];
    expect(s2Fitted.speed).toBe(1.25);
    expect(s2Fitted.length).toBe(4.8);
    expect(v1Fitted.speed).toBeCloseTo(4 / 4.8, 5);
    expect(v1Fitted.length).toBe(4.8);
    expect(c3Fitted.length).toBe(4.8);
    expect(c3Fitted.highlight.times).toEqual([0, 0.64, 1.28, 2, 2.64, 3.28, 4]);

    await hybridBox.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('hybrid-retime-fitted-dark-1440.png') });

    // 4. Undo restores exact pre-fit audio/video/caption lengths and highlight times
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.cut-time')).toHaveText('0:00.0 / 0:06.0');
    await expect(fitBtn).toBeEnabled();

    const undoneCut = await page.evaluate(() => window.__getCurrentCut());
    const v1Undone = undoneCut.lanes.find((l) => l.id === 'video').items[0];
    const s2Undone = undoneCut.lanes.find((l) => l.id === 'dialogue').items[0];
    const c3Undone = undoneCut.lanes.find((l) => l.id === 'caption').items[0];
    expect(s2Undone.speed).toBe(1);
    expect(s2Undone.length).toBe(6);
    expect(v1Undone.speed).toBe(1);
    expect(v1Undone.length).toBe(4);
    expect(c3Undone.length).toBe(6);
    expect(c3Undone.highlight.times).toEqual([0, 0.8, 1.6, 2.5, 3.3, 4.1, 5.0]);

    // 5. Re-fit and verify 1280x720 Dark & Light themes with zero horizontal overflow
    await fitBtn.click();
    await expect(page.locator('.cut-time')).toHaveText('0:00.0 / 0:04.8');

    await page.setViewportSize({ width: 1280, height: 720 });
    await hybridBox.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await page.screenshot({ path: testInfo.outputPath('hybrid-retime-1280-dark.png') });

    await page.evaluate(() => {
      const app = document.querySelector('.app');
      app.classList.remove('dark');
      app.classList.add('light');
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await page.screenshot({ path: testInfo.outputPath('hybrid-retime-1280-light.png') });

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
