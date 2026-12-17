import { openLegacyStudioFixture } from './studio-legacy-fixture.mjs';
import { expect, test } from '@playwright/test';

test.use({ channel: 'chrome' });
test.beforeEach(async ({ page }) => { await openLegacyStudioFixture(page); });

for (const viewport of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  test(`Studio docks sections and expands the scene in Focus at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await page.getByRole('button', { name: '3D Studio', exact: true }).click();
    await page.getByRole('button', { name: 'Assets', exact: true }).click();
    const scene = page.getByLabel('Interactive 3D scene');
    const panel = page.locator('.ss-panel-container');
    await expect(panel).toBeVisible();
    const divider = page.getByRole('separator', { name: 'Resize inspector' });
    const initialWidth = Number(await divider.getAttribute('aria-valuenow'));
    await divider.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(divider).toHaveAttribute('aria-valuenow', String(initialWidth + 10));
    const before = await scene.boundingBox();
    const dock = await panel.boundingBox();
    expect(before.x + before.width).toBeLessThanOrEqual(dock.x + 1);
    await page.getByRole('button', { name: 'Focus view' }).click();
    await expect(panel).toBeHidden();
    expect((await scene.boundingBox()).width).toBeGreaterThan(before.width);
    expect(await page.locator('.ss-body').evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBeTruthy();
    await page.getByRole('button', { name: 'Focus view' }).click();
    await expect(panel).toBeVisible();
  });
}

test('Studio transport steps at 12 fps and keeps its playhead across views', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByRole('button', { name: '3D Studio', exact: true }).click();
  const transport = page.getByRole('group', { name: 'Shot playback' });
  const frame = transport.getByRole('slider', { name: 'Shot frame' });
  await expect(frame).toHaveValue('0');
  await transport.getByRole('button', { name: 'Next frame' }).click();
  await expect(frame).toHaveValue('1');
  const canvas = await page.getByLabel('Interactive 3D scene').locator('canvas').elementHandle();
  await page.getByRole('button', { name: 'Assets', exact: true }).click();
  await expect(frame).toHaveValue('1');
  expect(await canvas.evaluate(el => el.isConnected)).toBeTruthy();
  await page.getByRole('button', { name: 'Base', exact: true }).click();
  await expect(frame).toHaveValue('1');
  await frame.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(frame).toHaveValue('0');
  await transport.getByRole('combobox', { name: 'Playback speed' }).selectOption('2');
  await transport.focus();
  await page.keyboard.press('Space');
  await expect.poll(async () => Number(await frame.inputValue())).toBeGreaterThan(1);
  await transport.getByRole('button', { name: 'Pause', exact: true }).click();
  const paused = await frame.inputValue();
  await expect.poll(() => frame.inputValue()).toBe(paused);
  await expect(frame).toHaveAttribute('max', '35');
  await transport.getByRole('button', { name: 'Go to start' }).click();
  await expect(frame).toHaveValue('0');
});

test('Studio plays three shots in storyboard order and stops at the endpoint', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByRole('button', { name: '3D Studio', exact: true }).click();
  const transport = page.getByRole('group', { name: 'Shot playback' });
  const frame = transport.getByRole('slider', { name: 'Shot frame' });
  await transport.getByRole('combobox', { name: 'Playback range' }).selectOption('all');
  await transport.getByRole('combobox', { name: 'Playback speed' }).selectOption('2');
  await expect(frame).toHaveAttribute('max', '107');
  await transport.getByRole('button', { name: 'Next shot' }).click();
  await expect(frame).toHaveValue('36');
  await transport.getByRole('button', { name: 'Previous shot' }).click();
  await expect(frame).toHaveValue('0');
  await transport.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByText('Shot 2 of 3', { exact: true })).toBeVisible();
  await expect(page.getByText('Shot 3 of 3', { exact: true })).toBeVisible();
  await expect(frame).toHaveValue('107');
  await expect(transport.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await frame.focus();
  await page.keyboard.press('Home');
  await expect(frame).toHaveValue('0');

  await transport.getByRole('combobox', { name: 'Playback range' }).selectOption('selected');
  await page.getByRole('checkbox', { name: 'Include shot 3 in playback' }).check();
  await expect(frame).toHaveAttribute('max', '71');
  await transport.getByRole('button', { name: 'Next shot' }).click();
  await expect(page.getByText('Shot 3 of 3', { exact: true })).toBeVisible();
  await expect(frame).toHaveValue('36');
  await transport.getByRole('button', { name: 'Stop and return to start' }).click();
  await expect(frame).toHaveValue('0');
});
