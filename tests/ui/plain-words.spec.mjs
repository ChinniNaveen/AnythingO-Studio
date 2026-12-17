import { test, expect } from '@playwright/test';
// #279 (release gate): no raw program error on any page, even when the desktop answers nothing or fails every call with
// a program fault. Every workspace, its parts and the main windows are opened and their words read.

const WORKSPACES = ['Make', 'Steps', 'Image & Video', 'Films', '3D Studio', 'Sound', 'Editor'];
const PARTS = { '3D Studio': ['Scene', 'Characters', 'Assets', 'Shots', 'Camera', 'Render'], 'Image & Video': ['Image', 'Video'], Films: ['Story', 'Characters', 'Locations', 'Storyboard', 'Audit & Preview', 'Progress'], Sound: ['Music', 'Song with lyrics', 'Voice', 'Narrate a script', 'Film sound'] };
const WINDOWS = ['Settings', 'Guide', 'Plugins', 'Templates', 'Studio brain', 'About AnythingO Studio'];
const RAW = /Something on this page broke|Cannot read propert|Cannot set propert|is not a function|is not iterable|\bundefined\b|\[object Object\]|TypeError|ReferenceError|Error invoking remote method|\bNaN\b/;

const desktops = {
  // Every call answers nothing.
  empty: () => { window.desktop = new Proxy({}, { get: (_, k) => (typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null) }); },
  // Every call fails the way a program fault in the desktop side reaches the page.
  failing: () => { window.desktop = new Proxy({}, { get: (_, k) => (typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => { throw new Error(`Error invoking remote method '${String(k)}': TypeError: Cannot read properties of null (reading 'budget')`); }) }); },
};

for (const [kind, install] of Object.entries(desktops)) {
  test(`no raw program words on any page when the desktop ${kind === 'empty' ? 'answers nothing' : 'fails every call'}`, async ({ page }, testInfo) => {
    test.setTimeout(120000);
    await page.addInitScript(install);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/');
    const seen = [];
    const read = async (where) => {
      await page.waitForTimeout(250);
      const text = await page.locator('body').innerText();
      const hit = text.split('\n').find((line) => RAW.test(line));
      if (hit) { seen.push(`${where}: ${hit.slice(0, 160)}`); await page.screenshot({ path: testInfo.outputPath(`raw-${kind}-${where.replace(/\W+/g, '-')}.png`) }); }
    };
    const nav = page.getByRole('navigation', { name: 'Workspaces' });
    for (const name of WORKSPACES) {
      await nav.getByRole('button', { name, exact: true }).click();
      await read(name);
      for (const part of PARTS[name] || []) {
        const button = page.getByRole('button', { name: part, exact: true }).or(page.getByRole('tab', { name: part, exact: true })).filter({ visible: true }).first();
        if (await button.waitFor({ timeout: 3000 }).then(() => true, () => false)) { await button.click(); await read(`${name} > ${part}`); }
      }
    }
    for (const name of WINDOWS) {
      await page.goto('/');
      await page.getByRole('button', { name, exact: true }).first().click();
      await read(name);
      if (name === 'Plugins') await page.screenshot({ path: testInfo.outputPath(`plugins-${kind}.png`) });
    }
    expect(seen).toEqual([]);
  });
}
