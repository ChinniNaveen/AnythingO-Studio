import { test, expect } from '@playwright/test';

test('switching to and from 3D Studio reuses its WebGL contexts and stops burning frames when idle', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript(() => {
    window.__webglCreates = 0;
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      if (type && String(type).includes('webgl')) window.__webglCreates += 1;
      return origGetContext.call(this, type, ...rest);
    };
    window.__rafCount = 0;
    const origRaf = window.requestAnimationFrame;
    window.requestAnimationFrame = (cb) => {
      window.__rafCount += 1;
      return origRaf(cb);
    };
  });

  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Workspaces' });

  // Open 3D Studio for the first time.
  await nav.getByRole('button', { name: '3D Studio', exact: true }).click();
  await expect(page.locator('.ss-viewport canvas')).toBeVisible();
  await page.waitForTimeout(250);
  const webglAfter1 = await page.evaluate(() => window.__webglCreates);
  expect(webglAfter1).toBeGreaterThan(0);

  // Sitting idle in 3D Studio must not spin a 60 fps requestAnimationFrame loop.
  await page.evaluate(() => { window.__rafCount = 0; });
  await page.waitForTimeout(800);
  const idleRafs = await page.evaluate(() => window.__rafCount);
  expect(idleRafs).toBeLessThanOrEqual(4);

  // Switch away to Make and Editor, then back to 3D Studio: zero new WebGL contexts should be created.
  await nav.getByRole('button', { name: 'Make', exact: true }).click();
  await nav.getByRole('button', { name: '3D Studio', exact: true }).click();
  await expect(page.locator('.ss-viewport canvas')).toBeVisible();

  await nav.getByRole('button', { name: 'Editor', exact: true }).click();
  await nav.getByRole('button', { name: '3D Studio', exact: true }).click();
  await expect(page.locator('.ss-viewport canvas')).toBeVisible();

  const webglAfterSwitches = await page.evaluate(() => window.__webglCreates);
  expect(webglAfterSwitches).toBe(webglAfter1);
});
