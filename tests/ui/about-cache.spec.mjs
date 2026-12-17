import { test, expect } from '@playwright/test';
// #228: About → This copy shows the cache, what is in it and Empty cache, which says how much it freed.

const desktopWithCache = (left) => {
  let cache = { bytes: 1.25e9, files: 4, parts: [{ key: 'upgrades', what: 'Downloaded Studio installers', bytes: 1.2e9 }, { key: 'filmTools', what: 'Short-lived files from finished jobs', bytes: 48e6 }, { key: 'mediaLengths', what: 'Remembered clip lengths', bytes: 2e6 }] };
  window.cacheCalls = 0;
  const calls = {
    appAbout: async () => ({ version: '0.6.199', pluginList: 4, pluginListDate: '17 Nov 2026', upgrade: '', ffmpeg: 'ffmpeg.exe', platform: 'win32', arch: 'x64', electron: '38', chromium: '140', node: '22', settings: 'C:\\Users\\someone\\AppData\\Roaming\\AnythingOFlow', films: 'D:\\Films' }),
    appUpgradeCheck: async () => null,
    cacheStatus: async () => cache,
    cacheEmpty: async () => { window.cacheCalls += 1; const freed = left ? 1.2e9 : cache.bytes; cache = left ? { bytes: 48e6, files: 1, parts: [cache.parts[1]] } : { bytes: 0, files: 0, parts: [] }; return { bytes: freed, files: 3, left, after: cache }; },
  };
  window.desktop = new Proxy(calls, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null) });
};

const openThisCopy = async (page) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'About AnythingO Studio' }).click();
  const dialog = page.getByRole('dialog', { name: 'About AnythingO Studio' });
  await dialog.getByRole('button', { name: 'This copy' }).click();
  return dialog;
};

test('Empty cache says what is in it, frees it, and says how much', async ({ page }, testInfo) => {
  await page.addInitScript(desktopWithCache, 0);
  await page.setViewportSize({ width: 1024, height: 640 });
  const dialog = await openThisCopy(page);
  const box = dialog.locator('.about-cache');
  await expect(box.getByRole('heading', { name: 'Cache' })).toBeVisible();
  await expect(box).toContainText('1.3 GB that AnythingO Studio makes again by itself when it needs it: downloaded Studio installers (1.2 GB), short-lived files from finished jobs (48 MB), remembered clip lengths (2 MB).');
  await expect(box).toContainText('Your keys, sign-ins, choices, films and models are not in the cache.');
  await box.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('about-cache.png') });
  await box.getByRole('button', { name: 'Empty cache (1.3 GB)' }).click();
  await expect(box.getByRole('status')).toHaveText('1.3 GB freed.');
  await expect(box).toContainText('The cache is empty.');
  await expect(box.getByRole('button', { name: 'Empty cache' })).toBeDisabled();
  expect(await page.evaluate(() => window.cacheCalls)).toBe(1);
  expect(await page.locator('.about-card').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test('a file in use stays, and the page says so', async ({ page }) => {
  await page.addInitScript(desktopWithCache, 1);
  const dialog = await openThisCopy(page);
  const box = dialog.locator('.about-cache');
  await box.getByRole('button', { name: /^Empty cache/ }).click();
  await expect(box.getByRole('status')).toHaveText('1.2 GB freed. One file is in use and stayed.');
  await expect(box.getByRole('button', { name: 'Empty cache (48 MB)' })).toBeEnabled();
});
