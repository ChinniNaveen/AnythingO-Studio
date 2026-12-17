import { expect, test } from '@playwright/test';

test.use({ channel: 'chrome' });

test('display modes change the look while preserving the scene and playhead', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByRole('button', { name: '3D Studio', exact: true }).click();
  const studio = page.locator('.scene-studio');
  const transport = studio.getByRole('group', { name: 'Shot playback' });
  const frame = transport.getByRole('slider', { name: 'Shot frame' });
  await transport.getByRole('button', { name: 'Next frame' }).click();
  await expect(frame).toHaveValue('1');

  const modes = studio.getByRole('group', { name: 'Display mode' });
  const editor = studio.getByLabel('Interactive 3D scene').locator('canvas');
  const camera = studio.locator('.ss-camera-preview canvas');
  const sameCanvas = await editor.elementHandle();
  const original = await editor.screenshot();
  const originalCamera = await camera.screenshot();
  for (const name of ['Blockout', 'Clay']) {
    const mode = modes.getByRole('button', { name, exact: true });
    await mode.click();
    await expect(mode).toHaveAttribute('aria-pressed', 'true');
    expect((await editor.screenshot()).equals(original)).toBe(false);
    expect((await camera.screenshot()).equals(originalCamera)).toBe(false);
    await expect(frame).toHaveValue('1');
    expect(await sameCanvas.evaluate(canvas => canvas.isConnected)).toBe(true);
  }
  await modes.getByRole('button', { name: 'Materials' }).click();
  expect((await editor.screenshot()).equals(original)).toBe(true);
  expect((await camera.screenshot()).equals(originalCamera)).toBe(true);
});
