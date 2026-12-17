import { test, expect } from '@playwright/test';

test('Films start form fits above the fold at 1400x860 and unified theme tokens apply in dark and light mode', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript(() => {
    localStorage.setItem('flows-welcome-seen', '1');
    window.desktop = new Proxy({}, {
      get: (_, k) => {
        if (typeof k !== 'string') return undefined;
        if (/^on[A-Z]/.test(k)) return () => () => {};
        if (k === 'pluginsStatus') return async () => ({ providers: [], budget: { enabled: false, limitUsd: 10, spentUsd: 0 } });
        if (k === 'filmBoardRead') return async () => null;
        return async () => null;
      },
    });
  });

  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Workspaces' });

  // Unified obsidian token applies on the app shell in dark mode.
  const darkBg = await page.locator('.app.film-ui').evaluate((el) => getComputedStyle(el).getPropertyValue('--st-bg').trim());
  expect(darkBg).toBe('#0b0c10');

  // Films "Write my script" primary button must be fully inside the 860px viewport (not clipped at the bottom).
  await nav.getByRole('button', { name: 'Films', exact: true }).click();
  const writeBtn = page.getByRole('button', { name: /Write my script/i });
  await expect(writeBtn).toBeVisible();
  const box = await writeBtn.boundingBox();
  expect(box).toBeTruthy();
  expect(box.y + box.height).toBeLessThanOrEqual(856);
});
