import { test, expect } from '@playwright/test';

// #203: Update now runs the tests on this PC before it builds. A failing test stops the update, names the test, and
// offers Update without the tests, which runs again with the test step left out.
const desktopWithFailingTests = () => {
  const runs = [];
  window.__runs = runs;
  const calls = {
    appAbout: async () => ({ version: '0.6.182', pluginList: 3, pluginListDate: '17 Nov 2026', upgrade: '', ffmpeg: '', platform: 'win32', arch: 'x64' }),
    appUpgradeSource: async () => ({ folder: 'D:\\Builds\\AnythingOFlow\\release' }),
    appUpgradeCheck: async () => null,
    appSourceCheck: async () => ({ version: '0.6.183', current: '0.6.182', commit: 'abc1234', news: [{ version: '0.6.183', title: 'Update now tests the new Studio on this PC first' }], dirty: false, dir: 'D:\\Builds\\AnythingOFlow' }),
    appSourceUpdate: async (options) => {
      runs.push(options || {});
      window.__emit({ id: 'get', state: 'done', ms: 2000 });
      window.__emit({ id: 'parts', state: 'done', ms: 40000 });
      if (options?.skipTests) { window.__emit({ id: 'build', state: 'done', ms: 90000 }); window.__emit({ final: { ready: true, built: '0.6.183' } }); return; }
      window.__emit({ id: 'test', state: 'failed', ms: 70000 });
      window.__emit({ final: { failed: 'test', canSkipTests: true, failedTests: ['narrating stops plainly'], message: 'The tests found a problem, so nothing was built or installed. The Studio you have is unchanged. Failed: narrating stops plainly. If you trust the change anyway, press Update without the tests.', log: ['..X..', '✖ narrating stops plainly (6ms)'] } });
    },
    onAppSource: (cb) => { window.__emit = cb; return () => {}; },
  };
  window.desktop = new Proxy(calls, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null) });
};

test('#203: a failing test stops the update, names it, and Update without the tests carries on', async ({ page }, testInfo) => {
  await page.addInitScript(desktopWithFailingTests);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByRole('button', { name: 'About AnythingO Studio' }).click();
  const dialog = page.getByRole('dialog', { name: 'About AnythingO Studio' });
  await expect(dialog.getByText('Test it on this PC')).toBeVisible();
  await dialog.getByRole('button', { name: 'Update now' }).click();
  await expect(dialog.getByText(/The tests found a problem, so nothing was built or installed/)).toBeVisible();
  await expect(dialog.getByText(/Failed: narrating stops plainly/)).toBeVisible();
  const skip = dialog.getByRole('button', { name: 'Update without the tests' });
  await expect(skip).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('update-test-failed.png') });
  await skip.click();
  await expect(dialog.getByText(/0\.6\.183 is built/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Update without the tests' })).toHaveCount(0);
  expect(await page.evaluate(() => window.__runs)).toEqual([{}, { skipTests: true }]);
  await expect(dialog.getByText('Left out this time (Update without the tests).')).toBeVisible();
});
