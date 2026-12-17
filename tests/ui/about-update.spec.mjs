import { test, expect } from '@playwright/test';

// About → Updates with the GitHub card after a failed Update now (Naveen, 14 Nov 2026: "the screen is also over flowsing").
// The card, its steps and the log must stay inside the window at laptop sizes, with the close button reachable.
const desktopWithFailedUpdate = () => {
  const log = Array.from({ length: 30 }, (_, i) => `npm error line ${i} C:\\Users\\someone\\AppData\\Local\\npm-cache\\_logs\\2026-11-14T15_23_37_759Z-debug-0.log`);
  const calls = {
    appAbout: async () => ({ version: '0.6.161', pluginList: 3, pluginListDate: '14 Nov 2026', upgrade: '', ffmpeg: 'C:\\Program Files\\AnythingO Studio\\resources\\app\\media-runtime\\node_modules\\ffmpeg-static\\ffmpeg.exe', platform: 'win32', arch: 'x64', electron: '38.8.6', chromium: '140', node: '22', settings: 'C:\\Users\\someone\\AppData\\Roaming\\Flows', films: 'D:\\Films' }),
    appUpgradeSource: async () => ({ folder: 'D:\\Builds\\AnythingOFlow\\release' }),
    appUpgradeCheck: async () => null,
    appSourceCheck: async () => ({ version: '0.6.162', current: '0.6.161', commit: '0d86965', news: [{ version: '0.6.162', title: 'Whole-Studio check: a crash, two small gaps, and every test green again' }], dirty: false, dir: 'D:\\Builds\\AnythingOFlow', minutes: 'about 2 minutes' }),
    appSourceUpdate: async () => { window.__emit({ id: 'get', state: 'done', ms: 2000 }); window.__emit({ id: 'parts', state: 'failed', ms: 23000 }); window.__emit({ final: { failed: 'parts', message: '"Install its parts" did not work, so the update stopped there. The Studio you have is unchanged.', log } }); },
    onAppSource: (cb) => { window.__emit = cb; return () => {}; },
  };
  window.desktop = new Proxy(calls, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null) });
};

for (const [width, height] of [[1280, 720], [1366, 768], [1024, 640], [1920, 1080]]) {
  test(`About with a failed update fits a ${width}x${height} window`, async ({ page }, testInfo) => {
    await page.addInitScript(desktopWithFailedUpdate);
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await page.getByRole('button', { name: 'About AnythingO Studio' }).click();
    const dialog = page.getByRole('dialog', { name: 'About AnythingO Studio' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Update now' }).click();
    await expect(dialog.getByText('did not work, so the update stopped there')).toBeVisible();
    const card = await page.locator('.about-card').boundingBox();
    expect(card.x).toBeGreaterThanOrEqual(0);
    expect(card.y).toBeGreaterThanOrEqual(0);
    expect(card.x + card.width).toBeLessThanOrEqual(width);
    expect(card.y + card.height).toBeLessThanOrEqual(height);
    // Nothing inside the card is wider than the card (no sideways scrolling).
    const sideways = await page.locator('.about-card').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath(`about-update-${width}x${height}.png`) });
  });
}

// 0.6.163 redesign (Naveen: "where is the close icon?"): the close button stays in the fixed header however far the
// update pane scrolls, and moving to another section and back keeps a running update's steps and its Stop button.
test('About keeps its close button in view and a running update across sections', async ({ page }) => {
  await page.addInitScript(desktopWithFailedUpdate);
  await page.addInitScript(() => {
    const was = window.desktop;
    window.desktop = new Proxy({}, { get: (_, k) => (k === 'appSourceUpdate' ? async () => { window.__emit({ id: 'get', state: 'done', ms: 2000 }); window.__emit({ id: 'parts', state: 'running' }); return new Promise(() => {}); } : was[k]) });
  });
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.goto('/');
  await page.getByRole('button', { name: 'About AnythingO Studio' }).click();
  const dialog = page.getByRole('dialog', { name: 'About AnythingO Studio' });
  await dialog.getByRole('button', { name: 'Update now' }).click();
  await expect(dialog.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await page.locator('.about-pane').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeInViewport();
  await dialog.getByRole('button', { name: 'This copy' }).click();
  await expect(dialog.getByText('Settings folder', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Updates' }).click();
  await expect(dialog.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

// 0.6.164, Naveen with a screenshot: "cant see this tick mark". The tick inside the green circle was drawn in the dim
// text colour (a span rule for the line beside it also caught the circle).
test('the up-to-date tick is white on green', async ({ page }) => {
  await page.addInitScript(desktopWithFailedUpdate);
  await page.addInitScript(() => { const was = window.desktop; window.desktop = new Proxy({}, { get: (_, k) => (k === 'appSourceCheck' ? async () => ({ upToDate: true, version: '0.6.163', current: '0.6.163' }) : was[k]) }); });
  await page.goto('/');
  await page.getByRole('button', { name: 'About AnythingO Studio' }).click();
  await page.getByRole('dialog', { name: 'About AnythingO Studio' }).getByRole('button', { name: 'Updates' }).click();
  const tick = page.locator('.about-ok .line-icon');
  await expect(tick).toBeVisible();
  expect(await tick.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 255, 255)');
});

// 0.6.164, Naveen: "in brain cross button". The brain is a popup like About: its × sits in the card's top-right corner.
test('the Studio brain close button sits in the corner of its window', async ({ page }) => {
  await page.addInitScript(desktopWithFailedUpdate);
  await page.addInitScript(() => { const was = window.desktop; window.desktop = new Proxy({}, { get: (_, k) => (k === 'brainRead' ? async () => ({ root: '', filmName: '', studio: { version: 1, facts: [], rules: [], verdicts: [], decisions: [] }, film: null, problem: '' }) : was[k]) }); });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Studio brain', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Studio brain' });
  const card = await dialog.locator('.brain-card').boundingBox();
  const close = await dialog.getByRole('button', { name: 'Close the brain' }).boundingBox();
  expect(card.x + card.width - (close.x + close.width)).toBeLessThan(30);
  expect(close.y - card.y).toBeLessThan(40);
  await dialog.getByRole('button', { name: 'Close the brain' }).click();
  await expect(dialog).toHaveCount(0);
});
