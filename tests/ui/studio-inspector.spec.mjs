import { openLegacyStudioFixture } from './studio-legacy-fixture.mjs';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

test.use({ channel: 'chrome' });
test.beforeEach(async ({ page }) => { await openLegacyStudioFixture(page); });

const source = '/';
const screenshots = process.env.STUDIO_SCREENSHOTS;

async function openStudio(page) {
  await page.goto(source);
  await page.getByRole('button', { name: '3D Studio', exact: true }).click();
  return page.locator('.scene-studio');
}

const button = (root, name) => root.getByRole('button', { name, exact: true });
const fitsHorizontally = element => element.scrollWidth <= element.clientWidth + 1;
const loadPlan = (studio, plan) => studio.locator('.ss-head input[type=file]').setInputFiles({
  name: 'test-scene.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(plan)),
});

for (const [width, height, scale] of [[1366, 768, 1], [1920, 1080, 1], [1093, 614, 1.25], [680, 768, 1]]) {
  for (const theme of ['dark', 'light']) {
    test(`Studio docks fit at ${width}×${height} ${theme} with scale ${scale}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, reducedMotion: 'reduce' });
      try {
        const page = await context.newPage();
        await openLegacyStudioFixture(page);
        await page.addInitScript(value => localStorage.setItem('flows-theme', value), theme);
        const studio = await openStudio(page);
        const panel = studio.locator('#ss-inspector');
        const scene = studio.getByLabel('Interactive 3D scene');
        const transport = studio.getByRole('group', { name: 'Shot playback' });
        const firstShotText = studio.locator('.ss-shot-select span').first();
        expect(await firstShotText.evaluate(element => element.clientWidth)).toBeGreaterThan(60);
        const sections = ['Scene', 'Characters', 'Assets', 'Shots', 'Camera', 'Music', 'Render', 'Storyboard'];
        for (const section of sections) {
          await button(studio, section).click();
          const scroller = panel.locator('.ss-panel-scroll:visible');
          await expect(scroller).toHaveCount(1);
          expect(await scroller.evaluate(fitsHorizontally), section).toBe(true);
          expect(await panel.evaluate(fitsHorizontally), section).toBe(true);
          await expect(scene).toBeVisible();
          const header = await panel.locator('.ss-panel-top').boundingBox();
          const body = await scroller.boundingBox();
          const controls = await transport.boundingBox();
          expect(body.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
          expect(controls.y + controls.height).toBeLessThanOrEqual(height);
          expect(await studio.locator('.ss-body').evaluate(fitsHorizontally)).toBe(true);
          if (section === 'Shots') {
            await expect(panel.getByRole('textbox', { name: 'Shot 1 name' })).toBeVisible();
            await expect(panel.getByRole('textbox', { name: 'Shot 2 name' })).toHaveCount(0);
            if (screenshots && width >= 1093) await page.screenshot({ path: join(screenshots, `after-${width}-${theme}.png`) });
          }
          await button(page, 'Settings').click();
          await expect(page.getByRole('group', { name: 'Settings' })).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(button(page, 'Settings')).toBeFocused();
          await button(panel, 'Close section').click();
          await expect(panel).toBeHidden();
          await expect(button(studio, section)).toBeFocused();
        }
      } finally {
        await context.close();
      }
    });
  }
}

test('selected shot edits, scroll position and IDs survive switching, reordering and save/reopen', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const studio = await openStudio(page);
  const panel = studio.locator('#ss-inspector');
  await button(studio, 'Shots').click();
  const name = 'Bridge crossing with rain and a long title '.repeat(2).slice(0, 80);
  const prompt = 'Rain hits the steel rail. '.repeat(65);
  await panel.getByRole('textbox', { name: 'Shot 1 name' }).fill(name);
  await button(panel, 'Longer').click();
  await expect(panel.getByRole('spinbutton', { name: 'Duration (seconds)' })).toHaveValue('4');
  await panel.getByRole('textbox', { name: 'What happens' }).fill('Arjun crosses the bridge.');
  await panel.getByText('Advanced · Video prompt', { exact: true }).click();
  await panel.getByRole('textbox', { name: 'Video prompt' }).fill(prompt);
  const scroller = panel.locator('.ss-panel-scroll:visible');
  const scroll = await scroller.evaluate(el => { el.scrollTop = el.scrollHeight; return el.scrollTop; });
  expect(scroll).toBeGreaterThan(0);
  expect(await scroller.evaluate(fitsHorizontally)).toBe(true);
  await button(studio, 'Assets').click();
  await button(studio, 'Shots').click();
  expect(await scroller.evaluate(el => el.scrollTop)).toBe(scroll);
  await button(panel, 'Close section').click();
  await button(studio, 'Shots').click();
  expect(await scroller.evaluate(el => el.scrollTop)).toBe(scroll);

  await button(studio, '2. The encounter').click();
  expect(await scroller.evaluate(el => el.scrollTop)).toBe(0);
  await expect(panel.getByRole('textbox', { name: 'Shot 2 name' })).toHaveValue('The encounter');
  await studio.getByRole('button', { name: /^1\. Bridge crossing/ }).click();
  await button(panel, 'Duplicate shot').click();
  await expect(panel.getByRole('textbox', { name: 'Shot 2 name' })).toHaveValue(name);

  const handle = button(studio, 'Reorder shot 2');
  await studio.getByRole('button', { name: /^1\. Bridge crossing/ }).focus();
  await page.keyboard.press('Tab');
  await expect(handle).toBeFocused();
  await expect(handle).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Alt+ArrowRight');
  await expect(panel.getByRole('textbox', { name: 'Shot 3 name' })).toHaveValue(name);
  await button(studio, 'Reorder shot 3').dragTo(button(studio, '2. The encounter'));
  await expect(panel.getByRole('textbox', { name: 'Shot 2 name' })).toHaveValue(name);

  page.once('dialog', dialog => dialog.dismiss());
  await button(panel, 'Delete shot').click();
  await expect(panel.getByRole('textbox', { name: 'Shot 2 name' })).toHaveValue(name);
  page.once('dialog', dialog => dialog.accept());
  await button(panel, 'Delete shot').click();
  await expect(panel.getByRole('textbox', { name: 'Shot 2 name' })).toHaveValue('The encounter');

  const downloadReady = page.waitForEvent('download');
  await button(studio, 'Save plan').click();
  const download = await downloadReady;
  const savedPlan = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(new Set(savedPlan.shots.map(shot => shot.id)).size).toBe(3);
  expect(savedPlan.shots[0]).toMatchObject({ title: name, duration: 4, action: 'Arjun crosses the bridge.', prompt });
  await expect(studio.locator('.ss-title')).toContainText('Saved');
  await loadPlan(studio, savedPlan);
  await expect(panel.getByRole('textbox', { name: 'Shot 1 name' })).toHaveValue(name);
  await panel.getByText('Advanced · Video prompt', { exact: true }).click();
  await expect(panel.getByRole('textbox', { name: 'Video prompt' })).toHaveValue(prompt);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(button(studio, 'Shots')).toBeFocused();
});

test('long cast, empty and invalid shots, and the Set dropdown remain usable in the narrow dock', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const studio = await openStudio(page);
  const panel = studio.locator('#ss-inspector');
  const characters = Array.from({ length: 6 }, (_, i) => ({ name: `Cast ${i} ${'name '.repeat(13)}`, details: 'Wardrobe '.repeat(180) }));
  await loadPlan(studio, { characters, shots: [] });
  const error = studio.getByRole('alert');
  await expect(error).toContainText('Add at least one shot');
  await button(error, 'Dismiss').click();
  const saved = page.waitForEvent('download');
  await button(studio, 'Save plan').click();
  await saved;
  await loadPlan(studio, { characters, shots: [{ duration: 1 }] });
  await button(studio, 'Characters').click();
  const scroller = panel.locator('.ss-panel-scroll:visible');
  expect(await scroller.evaluate(fitsHorizontally)).toBe(true);
  await panel.getByLabel('Character 6 name').scrollIntoViewIfNeeded();
  await expect(panel.getByLabel('Character 6 name')).toBeInViewport();
  await button(studio, 'Shots').click();
  await expect(button(panel, 'Delete shot')).toBeDisabled();
  await expect(panel.getByText('Framing sketch', { exact: true })).toBeVisible();
  await button(studio, 'Add shot').click();
  await expect(panel.getByRole('textbox', { name: 'Shot 2 name' })).toHaveValue('');
  expect(await scroller.evaluate(fitsHorizontally)).toBe(true);

  await button(studio, 'Scene').click();
  const divider = studio.getByRole('separator', { name: 'Resize inspector' });
  await divider.focus();
  for (let i = 0; i < 16; i++) await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '240');
  const set = panel.getByRole('combobox', { name: 'Set' });
  await set.scrollIntoViewIfNeeded();
  await set.click();
  await expect(page.getByRole('option', { name: 'Exterior' })).toBeInViewport();
  await page.getByRole('option', { name: 'Exterior' }).click();
  await expect(set).toContainText('Exterior');
  await set.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(panel).toBeVisible();
  expect(await scroller.evaluate(fitsHorizontally)).toBe(true);
});

test('resizing and toggling the dock leaves the shared actor and camera preview running', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const studio = await openStudio(page);
  const panel = studio.locator('#ss-inspector');
  const transport = studio.getByRole('group', { name: 'Shot playback' });
  const frame = transport.getByRole('slider', { name: 'Shot frame' });
  const camera = studio.locator('.ss-camera-preview canvas');
  const editor = studio.getByLabel('Interactive 3D scene').locator('canvas');
  const canvas = await editor.elementHandle();
  await button(studio, 'Shots').click();
  await panel.getByRole('radio', { name: 'Push in' }).click();
  await panel.getByRole('spinbutton', { name: 'Duration (seconds)' }).fill('10');
  const divider = studio.getByRole('separator', { name: 'Resize inspector' });
  const box = await divider.boundingBox();
  await button(transport, 'Play').click();
  await expect.poll(async () => Number(await frame.inputValue())).toBeGreaterThan(1);
  await page.mouse.move(box.x + box.width / 2, box.y + 30);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 30, box.y + 30, { steps: 4 });
  await page.mouse.up();
  await expect(divider).toHaveAttribute('aria-valuenow', '414');
  const afterResize = Number(await frame.inputValue());
  await button(panel, 'Close section').click();
  await button(studio, 'Shots').click();
  await expect.poll(async () => Number(await frame.inputValue())).toBeGreaterThan(afterResize);
  await button(transport, 'Pause').click();
  const paused = await frame.inputValue();
  expect(await canvas.evaluate(el => el.isConnected)).toBe(true);
  const pausedActor = await editor.screenshot();
  const pausedCamera = await camera.screenshot();
  await expect(frame).toHaveValue(paused);
  await frame.focus();
  await page.keyboard.press('End');
  expect((await editor.screenshot()).equals(pausedActor)).toBe(false);
  expect((await camera.screenshot()).equals(pausedCamera)).toBe(false);
});

test('desktop Render and window controls fit and a missing rendered still falls back to the sketch', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(() => {
    window.desktop = {
      windowControl: async () => ({ platform: 'win32', maximized: false }),
      sceneSettings: async () => ({
        executable: 'C:/Program Files/Blender Foundation/Blender 4.5/blender.exe',
        outputRoot: 'D:/Studio Tests/' + 'Long output folder name '.repeat(4),
      }),
      renderScene: async (_id, plan) => ({
        directory: 'D:/Studio Tests',
        shots: plan.shots.map(shot => ({ ...shot, frames: ['/missing-render-test.png', '/missing-render-test.png', '/missing-render-test.png'] })),
      }),
    };
  });
  await page.route('**/missing-render-test.png', route => route.fulfill({ status: 404 }));
  const studio = await openStudio(page);
  const panel = studio.locator('#ss-inspector');
  const windowButtons = page.getByRole('group', { name: 'Window', exact: true });
  await expect(button(windowButtons, 'Minimise')).toBeVisible();
  await expect(button(windowButtons, 'Maximise')).toBeVisible();
  await expect(button(windowButtons, 'Close')).toBeVisible();
  const controls = await windowButtons.boundingBox();
  expect(controls.y).toBe(0);
  expect(controls.x + controls.width).toBe(1366);
  await button(studio, 'Render').click();
  await expect(panel.getByRole('button', { name: /Build blockout and storyboard/ })).toBeEnabled();
  await panel.getByRole('button', { name: /Build blockout and storyboard/ }).click();
  await button(studio, 'Shots').click();
  await expect(panel.getByText('Framing sketch', { exact: true })).toBeVisible();
  await button(studio, 'Storyboard').click();
  expect(await panel.locator('.ss-panel-scroll:visible').evaluate(fitsHorizontally)).toBe(true);
});
