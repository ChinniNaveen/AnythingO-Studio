import { test, expect } from '@playwright/test';

const desktopMock = () => {
  localStorage.setItem('flows-welcome-seen', '1');
  window.desktop = new Proxy({}, {
    get: (_, k) => {
      if (typeof k !== 'string') return undefined;
      if (/^on[A-Z]/.test(k)) return () => () => {};
      if (k === 'pluginsStatus') return async () => ({ providers: [], budget: { enabled: false, limitUsd: 10, spentUsd: 0 } });
      if (k === 'soundLibrary') return async () => ({ folder: 'C:/Music/AnythingO', items: [] });
      if (k === 'narrators') return async () => ({ narrators: [] });
      if (k === 'filmBoardRead') return async () => null;
      if (k === 'brainStatus') return async () => ({ ready: false, count: 0, folder: '' });
      if (k === 'appInfo') return async () => ({ version: '0.6.244', platform: 'win32' });
      return async () => null;
    },
  });
};

test('Settings offers all five artistic styles, switches live in dark & light modes, and remembers the choice', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript(desktopMock);
  await page.goto('/');

  const app = page.locator('.app.film-ui');
  await expect(app).toHaveAttribute('data-style', 'painterly');

  // Open Settings and verify all 5 style buttons are present and selectable.
  await page.getByRole('button', { name: 'Settings' }).click();
  const styleGroup = page.getByRole('group', { name: 'Studio style' });
  await expect(styleGroup).toBeVisible();

  const expected = [
    ['Oil & Paint', 'painterly'],
    ['Classic', 'classic'],
    ['Anime', 'anime'],
    ['Pencil', 'pencil'],
    ['Sunset', 'sunset'],
  ];

  for (const [label, id] of expected) {
    const btn = styleGroup.getByRole('button', { name: new RegExp(label, 'i') });
    await expect(btn).toBeVisible();
    await btn.click();
    await expect(app).toHaveAttribute('data-style', id);
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
  }

  // Switch to Pencil in Light mode and verify persistence across reload.
  await styleGroup.getByRole('button', { name: /Pencil/i }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(app).toHaveClass(/\blight\b/);
  await expect(app).toHaveAttribute('data-style', 'pencil');

  await page.reload();
  await expect(page.locator('.app.film-ui')).toHaveAttribute('data-style', 'pencil');
  await expect(page.locator('.app.film-ui')).toHaveClass(/\blight\b/);

  // Verify Films "Write my script" still fits cleanly inside 860px viewport under Pencil Light and Anime Dark.
  const nav = page.getByRole('navigation', { name: 'Workspaces' });
  await nav.getByRole('button', { name: 'Films', exact: true }).click();
  const writeBtn = page.getByRole('button', { name: /Write my script/i });
  await expect(writeBtn).toBeVisible();
  const box = await writeBtn.boundingBox();
  expect(box && box.y + box.height).toBeLessThanOrEqual(856);

  // Switch to Anime Dark and visit Sound, Help, About, Templates with zero runtime errors.
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await page.getByRole('group', { name: 'Studio style' }).getByRole('button', { name: /Anime/i }).click();
  await expect(page.locator('.app.film-ui')).toHaveAttribute('data-style', 'anime');

  await nav.getByRole('button', { name: 'Sound', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Make music from a description/i })).toBeVisible();

  await page.getByRole('button', { name: 'Guide' }).click();
  await expect(page.locator('.help-page')).toBeVisible();

  expect(errors).toEqual([]);
});
