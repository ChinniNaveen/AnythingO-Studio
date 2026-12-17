import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve('test-results/cut-stage1-visual');
const items = (page, lane) => page.locator(`.cut-lane.${lane} .cut-item`);

test.describe('Studio Cut Stage 1: Per-Clip Color Grading, .cube LUTs & Copy/Paste Grade', () => {
  test('look presets, sliders, .cube LUT, Copy/Paste grade, Apply to all, Play filter, Reset, Undo & Dark/Light screenshots', async ({ page }) => {
    mkdirSync(OUT_DIR, { recursive: true });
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
    await page.goto('/tests/ui-fixtures/cut.html');
    await expect(items(page, 'video')).toHaveCount(3);
    await expect(page.getByRole('img', { name: /The frame at/ })).toBeVisible();

    const edits = () => page.evaluate(() => window.cutCalls.filter(([t]) => t === 'cut_edit').map(([, a]) => a.edit));
    const lastEdit = async () => (await edits()).at(-1);

    // Select clip 1 and verify the Color section & 8 look presets
    await items(page, 'video').first().click();
    const colorSection = page.locator('.cut-inspector');
    await expect(colorSection.getByRole('heading', { name: 'Color' })).toBeVisible();
    const lookGroup = colorSection.getByRole('radiogroup', { name: 'Color look presets' });
    await expect(lookGroup.getByRole('radio')).toHaveCount(8);
    await expect(lookGroup.getByRole('radio', { name: 'Neutral' })).toHaveAttribute('aria-checked', 'true');
    await expect(colorSection.getByRole('button', { name: 'Reset color' })).toBeDisabled();
    await expect(colorSection.getByRole('button', { name: 'Paste grade' })).toBeDisabled();

    const beforeSrc = await page.getByRole('img', { name: /The frame at/ }).getAttribute('src');

    // Pick "Warm cinema" preset
    await lookGroup.getByRole('radio', { name: 'Warm cinema' }).click();
    await expect.poll(lastEdit).toEqual({ command: 'setGrade', id: 'v1', preset: 'warm-cinema' });
    await expect(lookGroup.getByRole('radio', { name: 'Warm cinema' })).toHaveAttribute('aria-checked', 'true');
    await expect(items(page, 'video').first().locator('.cut-grade-dot')).toHaveCount(1);
    await expect.poll(() => page.getByRole('img', { name: /The frame at/ }).getAttribute('src')).not.toBe(beforeSrc);

    // Load a .cube LUT and verify LUT filename + strength slider + Clear LUT appear
    await colorSection.getByRole('button', { name: 'Load .cube LUT' }).click();
    await expect.poll(lastEdit).toEqual({
      command: 'setGrade', id: 'v1', lut: 'D:/films/Bridge/media/warm-cinema.cube', lutStrength: 1,
    });
    await expect(colorSection.locator('.cut-lut-name')).toHaveText('warm-cinema.cube');
    await expect(colorSection.getByRole('slider', { name: 'LUT strength' })).toBeVisible();
    await expect(colorSection.getByRole('button', { name: 'Clear LUT' })).toBeVisible();

    // Capture Dark 1440x900 screenshot with Warm cinema + .cube LUT active
    await colorSection.getByRole('heading', { name: 'Color' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT_DIR, '01-color-panel-warm-cinema-dark.png') });

    // Adjust Exposure slider -> single setGrade command, drops preset highlight
    const expSlider = colorSection.getByRole('slider', { name: 'Exposure' });
    await expSlider.scrollIntoViewIfNeeded();
    const expBox = await expSlider.boundingBox();
    await expSlider.click({ position: { x: expBox.width * 0.72, y: expBox.height / 2 } });
    await expect.poll(async () => {
      const e = await lastEdit();
      return e?.command === 'setGrade' && e.id === 'v1' && e.exposure > 0.4;
    }).toBe(true);

    // Copy grade from v1 -> select v2 -> Paste grade via copyGrade command
    await colorSection.getByRole('button', { name: 'Copy grade' }).click();
    await items(page, 'video').nth(1).click();
    await expect(colorSection.getByRole('button', { name: 'Paste grade' })).toBeEnabled();
    await colorSection.getByRole('button', { name: 'Paste grade' }).click();
    await expect.poll(lastEdit).toEqual({ command: 'copyGrade', fromId: 'v1', toIds: ['v2'] });
    await expect(items(page, 'video').nth(1).locator('.cut-grade-dot')).toHaveCount(1);

    // Play applies live CSS filter on the video element
    await page.locator('.cut-ruler').click({ position: { x: 20, y: 10 } });
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.getByLabel('Playing')).toBeVisible();
    const playFilter = await page.locator('.cut-play-layer video').first().evaluate((el) => el.style.filter);
    expect(playFilter).toContain('brightness(');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(page.getByLabel('Playing')).toHaveCount(0);

    // Apply to all clips grades v3 in one atomic undoable step, and Undo takes it back cleanly
    await items(page, 'video').first().click();
    await colorSection.getByRole('button', { name: 'Apply to all clips' }).click();
    await expect.poll(async () => (await lastEdit())?.command === 'setGrade' && (await lastEdit())?.all === true).toBe(true);
    await expect(page.locator('.cut-lane.video .cut-grade-dot')).toHaveCount(3);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.cut-lane.video .cut-grade-dot')).toHaveCount(2);

    // Switch to Cool noir look and wait for debounced preview frame to update before capturing Dark preview
    const warmFrameSrc = await page.getByRole('img', { name: /The frame at/ }).getAttribute('src');
    await lookGroup.getByRole('radio', { name: 'Cool noir' }).click();
    await expect.poll(lastEdit).toEqual({ command: 'setGrade', id: 'v1', preset: 'cool-noir' });
    await colorSection.getByRole('button', { name: 'Clear LUT' }).click();
    await expect.poll(lastEdit).toEqual({ command: 'setGrade', id: 'v1', lut: '' });
    await expect(colorSection.locator('.cut-lut-name')).toHaveCount(0);
    await expect.poll(() => page.getByRole('img', { name: /The frame at/ }).getAttribute('src')).not.toBe(warmFrameSrc);
    await page.screenshot({ path: path.join(OUT_DIR, '02-color-panel-cool-noir-dark.png') });

    // Capture 1280x720 Dark & Light views and check zero horizontal overflow
    await page.setViewportSize({ width: 1280, height: 720 });
    await colorSection.getByRole('heading', { name: 'Color' }).scrollIntoViewIfNeeded();
    const darkOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(darkOverflow).toBe(false);
    await page.screenshot({ path: path.join(OUT_DIR, '03-color-panel-1280x720-dark.png') });

    await page.evaluate(() => {
      const app = document.querySelector('.app');
      app.classList.remove('dark');
      app.classList.add('light');
    });
    const lightOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(lightOverflow).toBe(false);
    await page.screenshot({ path: path.join(OUT_DIR, '04-color-panel-1280x720-light.png') });

    // Reset color on v1 and confirm neutral state
    await colorSection.getByRole('button', { name: 'Reset color' }).click();
    await expect.poll(lastEdit).toEqual({ command: 'setGrade', id: 'v1', clear: true });
    await expect(colorSection.getByRole('button', { name: 'Reset color' })).toBeDisabled();
    await expect(items(page, 'video').first().locator('.cut-grade-dot')).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
