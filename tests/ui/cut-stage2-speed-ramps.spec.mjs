import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve('test-results/cut-stage2-visual');
const items = (page, lane) => page.locator(`.cut-lane.${lane} .cut-item`);

test.describe('Studio Cut Stage 2: Smooth Keyframed Speed Ramps', () => {
  test('preset chips, interactive SVG curve, add/remove/ease points, Mute ramped audio, Play rate, Undo, Reset & Dark/Light previews', async ({ page }) => {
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

    // Select clip 1 and verify Speed ramp section + 6 preset chips + SVG curve
    await items(page, 'video').first().click();
    const inspector = page.locator('.cut-inspector');
    const heading = inspector.getByRole('heading', { name: 'Speed ramp' });
    await heading.scrollIntoViewIfNeeded();
    await expect(heading).toBeVisible();

    const presetGroup = inspector.getByRole('radiogroup', { name: 'Speed ramp presets' });
    await expect(presetGroup.getByRole('radio')).toHaveCount(6);
    await expect(presetGroup.getByRole('radio', { name: 'Normal' })).toHaveAttribute('aria-checked', 'true');
    await expect(inspector.getByRole('img', { name: 'Speed ramp curve' })).toBeVisible();
    await expect(inspector.getByRole('button', { name: 'Reset speed' })).toBeDisabled();

    // Pick "Slow-Mo Mid" preset
    await presetGroup.getByRole('radio', { name: 'Slow-Mo Mid' }).click();
    await expect.poll(lastEdit).toEqual({ command: 'setSpeedRamp', id: 'v1', preset: 'ease-slow-mid', muteAudio: true });
    await expect(presetGroup.getByRole('radio', { name: 'Slow-Mo Mid' })).toHaveAttribute('aria-checked', 'true');
    await expect(items(page, 'video').first().locator('.cut-ramp-dot')).toHaveCount(1);
    await expect(inspector.locator('.cut-ramp-summary')).toContainText('0.35x – 1.00x');
    await expect(inspector.getByLabel('Mute ramped audio')).toBeChecked();
    await expect(inspector.locator('.cut-ramp-handle')).toHaveCount(4);

    // Capture Dark 1440x900 preview with Slow-Mo Mid curve
    await heading.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT_DIR, '01-speed-ramp-slow-mo-dark.png') });

    // Add a keyframe point -> 5 handles, toggle Ease to Linear, adjust point speed slider
    await inspector.getByRole('button', { name: '+ Add point' }).click();
    await expect.poll(async () => (await lastEdit())?.points?.length).toBe(5);
    await expect(inspector.locator('.cut-ramp-handle')).toHaveCount(5);

    await inspector.getByRole('button', { name: /Ease: Smooth/ }).click();
    await expect.poll(async () => (await lastEdit())?.points?.some((p) => p.ease === 'linear')).toBe(true);
    await expect(inspector.getByRole('button', { name: /Ease: Linear/ })).toBeVisible();

    // Remove the added interior point -> back to 4 handles
    await inspector.getByRole('button', { name: 'Remove point' }).click();
    await expect.poll(async () => (await lastEdit())?.points?.length).toBe(4);
    await expect(inspector.locator('.cut-ramp-handle')).toHaveCount(4);

    // Pick "Hero Beat" preset and toggle Mute ramped audio off
    await presetGroup.getByRole('radio', { name: 'Hero Beat' }).click();
    await expect.poll(lastEdit).toEqual({ command: 'setSpeedRamp', id: 'v1', preset: 'hero-beat', muteAudio: true });
    await inspector.getByLabel('Mute ramped audio').uncheck();
    await expect.poll(lastEdit).toEqual({ command: 'setSpeedRamp', id: 'v1', muteAudio: false });
    await expect(inspector.locator('.cut-ramp-summary')).toContainText('0.35x – 1.80x');

    // Capture Dark 1440x900 Hero Beat curve preview
    await heading.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT_DIR, '02-speed-ramp-hero-beat-dark.png') });

    // Play uses instantaneous playbackRate from the speed ramp (~1.8x at t=0 for Hero Beat)
    await page.locator('.cut-ruler').click({ position: { x: 4, y: 10 } });
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.getByLabel('Playing')).toBeVisible();
    const rate = await page.locator('.cut-play-layer video').first().evaluate((el) => el.playbackRate);
    expect(rate).toBeGreaterThan(1.3);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(page.getByLabel('Playing')).toHaveCount(0);

    // Undo restores Mute ramped audio checked in 1 step
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(inspector.getByLabel('Mute ramped audio')).toBeChecked();

    // Capture 1280x720 Dark & Light previews with zero horizontal overflow
    await page.setViewportSize({ width: 1280, height: 720 });
    await heading.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await page.screenshot({ path: path.join(OUT_DIR, '03-speed-ramp-1280x720-dark.png') });

    await page.evaluate(() => {
      const app = document.querySelector('.app');
      app.classList.remove('dark');
      app.classList.add('light');
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await page.screenshot({ path: path.join(OUT_DIR, '04-speed-ramp-1280x720-light.png') });

    // Reset speed clears ramp and removes timeline dot
    await inspector.getByRole('button', { name: 'Reset speed' }).click();
    await expect.poll(lastEdit).toEqual({ command: 'setSpeedRamp', id: 'v1', clear: true });
    await expect(inspector.getByRole('button', { name: 'Reset speed' })).toBeDisabled();
    await expect(items(page, 'video').first().locator('.cut-ramp-dot')).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
