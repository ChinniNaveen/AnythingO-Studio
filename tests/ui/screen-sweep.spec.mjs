import { test, expect } from '@playwright/test';

// Every workspace and every top-bar window at laptop and small window sizes (Naveen, 14 Nov 2026: "check all the screens
// and buttons also"). Each one must open without a page error, keep the page from scrolling sideways, and a window that
// opens must sit inside the screen and on top: its corners are not covered by the top bar or anything else.
const fakeDesktop = () => {
  const calls = {
    appAbout: async () => ({ version: '0.6.163', pluginList: 3, pluginListDate: '14 Nov 2026', upgrade: '', ffmpeg: 'C:\\Program Files\\AnythingO Studio\\resources\\app\\media-runtime\\node_modules\\ffmpeg-static\\ffmpeg.exe', platform: 'win32', arch: 'x64', electron: '38.8.6', chromium: '140', node: '22', settings: 'C:\\Users\\someone\\AppData\\Roaming\\AnythingOFlow', films: 'D:\\Films' }),
    appUpgradeSource: async () => ({ folder: 'D:\\Builds\\AnythingOFlow\\release' }),
    appSourceCheck: async () => ({ version: '0.6.164', current: '0.6.163', commit: 'abc1234', news: [{ version: '0.6.164', title: 'A long change title that wraps over more than one line in the update card on a small window' }], dirty: false, dir: 'D:\\Builds\\AnythingOFlow', minutes: 'about 2 minutes' }),
    movieStatus: async () => ({ editorReady: true }),
    // The Editor's calls answer like the real ones do with no film open.
    brainRead: async () => ({ root: '', filmName: '', studio: { version: 1, facts: [{ id: 'f1', text: 'Sky wears a red scarf', kind: 'fact' }], rules: [], verdicts: [], decisions: [] }, film: null, problem: '' }),
    sceneSettings: async () => ({ executable: '', outputRoot: '', topview: '' }),
    cutRun: async (name) => ({ cut_film: { root: '', name: '', shots: [] }, cut_list: { cuts: [] } }[name] ?? null),
  };
  window.desktop = new Proxy(calls, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null) });
};

const SIZES = [[1280, 720], [1024, 640]];
const WORKSPACES = ['Make', 'Steps', 'Image & Video', 'Films', '3D Studio', 'Sound', 'Editor'];
// The parts inside each workspace, as the buttons along its top read.
const PARTS = {
  'Image & Video': ['Image', 'Video'],
  Films: ['Story', 'Characters', 'Locations', 'Storyboard', 'Audit & Preview', 'Progress'],
  '3D Studio': ['Scene', 'Characters', 'Assets', 'Shots', 'Camera', 'Render', 'Storyboard', 'Scene tree', 'Inspector', 'Focus view'],
  Sound: ['Music', 'Song with lyrics', 'Voice', 'Narrate a script', 'Film sound'],
};
const WINDOWS = [
  ['Settings', 'group', 'Settings'],
  ['Guide', 'dialog', null],
  ['Plugins', 'dialog', 'Plugins'],
  ['Templates', 'dialog', null],
  ['Studio brain', 'dialog', 'Studio brain'],
  ['About AnythingO Studio', 'dialog', 'About AnythingO Studio'],
];

/** Named panels (aside/section with a label) that are drawn over each other, when neither holds the other. */
const overlaps = (page) => page.evaluate(() => {
  const panels = [...document.querySelectorAll('main aside[aria-label], main section[aria-label], .cut-editor aside[aria-label], .cut-editor section[aria-label]')]
    .filter((el, i, all) => all.indexOf(el) === i && el.getClientRects().length && getComputedStyle(el).position !== 'fixed');
  // What a panel really covers: its box, grown by anything inside that spills out of it (overflow left visible).
  const painted = (el) => {
    const box = el.getBoundingClientRect(); let { left, top, right, bottom } = box;
    if (getComputedStyle(el).overflow === 'visible') for (const kid of el.querySelectorAll('*')) {
      if (!kid.getClientRects().length) continue;
      const k = kid.getBoundingClientRect(); if (!k.width || !k.height) continue;
      left = Math.min(left, k.left); top = Math.min(top, k.top); right = Math.max(right, k.right); bottom = Math.max(bottom, k.bottom);
    }
    return { left, top, right, bottom };
  };
  const found = [];
  for (let i = 0; i < panels.length; i += 1) for (let j = i + 1; j < panels.length; j += 1) {
    const [a, b] = [panels[i], panels[j]];
    if (a.contains(b) || b.contains(a)) continue;
    const r = painted(a); const q = painted(b);
    const w = Math.min(r.right, q.right) - Math.max(r.left, q.left); const h = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top);
    if (w > 4 && h > 4) found.push(`${a.getAttribute('aria-label')} / ${b.getAttribute('aria-label')}`);
  }
  return found;
});
const noSideways = (page) => page.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);
/** The box must be inside the window, and the element on top at points just inside each corner must belong to it. */
async function onTopAndInside(page, locator, width, height) {
  const box = await locator.boundingBox();
  expect(box, 'the window is shown').toBeTruthy();
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.y).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(height + 1);
  const covered = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const inset = 12;
    const points = [[r.left + inset, r.top + inset], [r.right - inset, r.top + inset], [r.left + inset, r.bottom - inset], [r.right - inset, r.bottom - inset], [(r.left + r.right) / 2, r.top + inset]];
    return points.filter(([x, y]) => { const hit = document.elementFromPoint(x, y); return hit && !el.contains(hit) && !hit.contains(el); })
      .map(([x, y]) => { const hit = document.elementFromPoint(x, y); return `${Math.round(x)},${Math.round(y)} ${hit.tagName.toLowerCase()}.${String(hit.className).split(' ')[0]}`; });
  });
  expect(covered, 'nothing covers the window').toEqual([]);
}

for (const [width, height] of SIZES) {
  for (const name of WORKSPACES) {
    test(`${name} workspace fits at ${width}x${height}`, async ({ page }, testInfo) => {
      const errors = []; page.on('pageerror', (e) => errors.push(e.message));
      const timings = [];
      await page.addInitScript(fakeDesktop);
      await page.setViewportSize({ width, height });
      await page.goto('/');
      const nav = page.getByRole('navigation', { name: 'Workspaces' });
      const openStarted = Date.now();
      await test.step(`${name}: open workspace`, async () => {
        await nav.getByRole('button', { name, exact: true }).click();
        await page.waitForTimeout(300);
      });
      timings.push(`open=${Date.now() - openStarted}ms`);
      for (const part of PARTS[name] || []) {
        const partStarted = Date.now();
        await test.step(`${name} > ${part}`, async () => {
          const button = page.getByRole('button', { name: part, exact: true }).or(page.getByRole('tab', { name: part, exact: true })).filter({ visible: true }).first();
          if (!(await button.waitFor({ timeout: 5000 }).then(() => true, () => false))) { errors.push(`${name}: no ${part} button`); return; }
          await button.click();
          await page.waitForTimeout(200);
          expect(await noSideways(page), `${name} > ${part}: no sideways scroll`).toBeLessThanOrEqual(1);
          expect(await overlaps(page), `${name} > ${part}: panels drawn over each other`).toEqual([]);
          await page.screenshot({ path: testInfo.outputPath(`part-${name.replace(/\W+/g, '-')}-${part.replace(/\W+/g, '-')}-${width}.png`) });
        });
        timings.push(`${part}=${Date.now() - partStarted}ms`);
      }
      const finalStarted = Date.now();
      await test.step(`${name}: workspace fit and overlap`, async () => {
        await nav.getByRole('button', { name, exact: true }).click();
        await page.waitForTimeout(200);
        expect(await noSideways(page), `${name}: no sideways scroll`).toBeLessThanOrEqual(1);
        expect(await overlaps(page), `${name}: panels drawn over each other`).toEqual([]);
        const header = await page.locator('header.app-shell-header').boundingBox({ timeout: 3000 }).catch(() => { throw new Error(`${name}: no top bar`); });
        expect(header.x + header.width, `${name}: top bar inside`).toBeLessThanOrEqual(width + 1);
        await page.screenshot({ path: testInfo.outputPath(`workspace-${name.replace(/\W+/g, '-')}-${width}.png`) });
      });
      timings.push(`check=${Date.now() - finalStarted}ms`);
      testInfo.annotations.push({ type: 'timings', description: `${name} (${width}x${height}): ${timings.join(', ')}` });
      expect(errors).toEqual([]);
    });
  }

  for (const [button, role, name] of WINDOWS) {
    test(`${button} opens on top and inside at ${width}x${height}`, async ({ page }, testInfo) => {
      const errors = []; page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript(fakeDesktop);
      await page.setViewportSize({ width, height });
      await page.goto('/');
      await page.getByRole('button', { name: button, exact: true }).first().click();
      const shown = name ? page.getByRole(role, { name, exact: true }) : page.getByRole(role).first();
      await expect(shown).toBeVisible();
      await page.waitForTimeout(300);
      // A full-screen dialog is checked by its card when it has one.
      const card = shown.locator('.about-card, .brain-card, .film-dialog, .gallery').first();
      await page.screenshot({ path: testInfo.outputPath(`window-${button.replace(/\W+/g, '-')}-${width}.png`) });
      await onTopAndInside(page, (await card.count()) ? card : shown, width, height);
      expect(await noSideways(page)).toBeLessThanOrEqual(1);
      expect(errors).toEqual([]);
    });
  }
}
