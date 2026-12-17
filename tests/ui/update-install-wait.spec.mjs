import { test, expect } from '@playwright/test';

// 18 Nov 2026: the build never waits for ComfyUI; only the install waits, for a film run or the ComfyUI Studio started,
// and the card offers Stop the job and update. A plain wait (another build in the folder) has no such button.
const desktopWaitingToInstall = () => {
  window.__stopJob = 0;
  const calls = {
    appAbout: async () => ({ version: '0.6.216', pluginList: 3, pluginListDate: '18 Nov 2026', upgrade: '', ffmpeg: '', platform: 'win32', arch: 'x64' }),
    appUpgradeSource: async () => ({ folder: 'D:\\Builds\\AnythingOFlow\\release' }),
    appUpgradeCheck: async () => null,
    appSourceCheck: async () => ({ version: '0.6.217', current: '0.6.216', commit: 'abc1234', news: [{ version: '0.6.217', title: 'Update now no longer waits' }], dirty: false, dir: 'D:\\Builds\\AnythingOFlow' }),
    appSourceUpdate: async () => {
      window.__emit({ id: 'wait', reason: 'The older "Studio auto-build" task is building in the same folder right now. The update waits until it is done.' });
      window.__emit({ id: 'wait', reason: '' });
      for (const id of ['get', 'parts', 'test', 'build']) window.__emit({ id, state: 'done', ms: 1000 });
      window.__emit({ id: 'wait', reason: 'The ComfyUI that Studio started is making something (1 job). Closing Studio to install would stop it, so the install waits until it is done.', canStopJob: true });
    },
    appSourceStopJob: async () => { window.__stopJob += 1; window.__emit({ id: 'wait', reason: '' }); window.__emit({ final: { installing: true } }); return true; },
    onAppSource: (cb) => { window.__emit = cb; return () => {}; },
  };
  window.desktop = new Proxy(calls, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null) });
};

test('the install waits for the ComfyUI Studio started, says so, and Stop the job and update goes ahead', async ({ page }, testInfo) => {
  await page.addInitScript(desktopWaitingToInstall);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByRole('button', { name: 'About AnythingO Studio' }).click();
  const dialog = page.getByRole('dialog', { name: 'About AnythingO Studio' });
  await expect(dialog.getByText(/builds at low priority beside whatever ComfyUI is doing/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Update now' }).click();
  await expect(dialog.getByText(/The ComfyUI that Studio started is making something \(1 job\)/)).toBeVisible();
  await expect(dialog.getByText('4 of 5')).toBeVisible(); // built; the fifth step, the install, is what waits
  const stopJob = dialog.getByRole('button', { name: 'Stop the job and update' });
  await expect(stopJob).toBeVisible();
  const box = await stopJob.boundingBox(); const card = await dialog.locator('.update-wait').boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width + 1); // the button stays inside the wait line
  await page.screenshot({ path: testInfo.outputPath('update-install-wait.png') });
  await stopJob.click();
  expect(await page.evaluate(() => window.__stopJob)).toBe(1);
  await expect(dialog.getByText(/Installing\. AnythingO Studio opens again/)).toBeVisible();
});

test('a wait for another build in the folder has no Stop the job button', async ({ page }) => {
  await page.addInitScript(() => {
    window.desktop = new Proxy({
      appAbout: async () => ({ version: '0.6.216', pluginList: 3, platform: 'win32', arch: 'x64' }),
      appUpgradeSource: async () => ({ folder: 'D:\\Builds\\AnythingOFlow\\release' }),
      appUpgradeCheck: async () => null,
      appSourceCheck: async () => ({ version: '0.6.217', current: '0.6.216', news: [], dirty: false }),
      appSourceUpdate: async () => { window.__emit({ id: 'wait', reason: 'node.exe is running from your build folder. The update waits until it closes.' }); },
      onAppSource: (cb) => { window.__emit = cb; return () => {}; },
    }, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null) });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'About AnythingO Studio' }).click();
  const dialog = page.getByRole('dialog', { name: 'About AnythingO Studio' });
  await dialog.getByRole('button', { name: 'Update now' }).click();
  await expect(dialog.getByText(/node\.exe is running from your build folder/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Stop the job and update' })).toHaveCount(0);
});
