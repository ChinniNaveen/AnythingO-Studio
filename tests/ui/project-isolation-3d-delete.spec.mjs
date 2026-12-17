import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

test.use({ channel: 'chrome' });

const SHOT_DIR = path.resolve('test-results', 'fix-0256-visual');

test('3D Studio isolates scenes per project, shows accurate project pill state/tooltip without false dirty dot, and supports 1-click & keyboard asset Delete/Hide/Undo without toolbar clipping at 1280x720', async ({ page }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => {
    // Seed an unrelated global standalone 3D draft ("Scene 21 — Bridge Chase & Collapse")
    // that previously bled into every opened project.
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
      id: 'leaked-scene-21',
      title: 'Scene 21 — Bridge Chase & Collapse',
      location: 'Elevated glass footbridge',
      style: 'Rain & Neon',
      description: 'Leaked scene from another project',
      setting: 'exterior',
      characters: [{ name: 'Character A' }],
      props: [{ id: 'leaked-prop', kind: 'box', name: 'Leaked Fuel Tanker', x: 1, y: 1 }],
      shots: [{ id: 'shot-leaked', title: 'Leaked Shot', duration: 4 }],
    }));

    window.__projRoot = '';
    const calls = {
      sceneSettings: async () => ({ executable: '', outputRoot: 'D:/Scenes' }),
      projectRootSet: async (folder) => { window.__projRoot = folder || ''; return window.__projRoot; },
      projectDefaultScene: async (folder) => {
        if (/HarbourWatch$/i.test(String(folder || ''))) return null;
        if (/BeaconCove$/i.test(String(folder || ''))) {
          return {
            file: 'D:/Films/BeaconCove/scenes/beacon-opening.scene',
            text: JSON.stringify({
              id: 'beacon-scene-1',
              title: 'Beacon Cove — Opening Pier',
              location: 'Foggy stone jetty',
              setting: 'exterior',
              characters: [{ name: 'Lookout' }],
              props: [{ id: 'beacon-post', kind: 'box', name: 'Harbour Beacon', x: 0, y: 0 }],
              shots: [{ id: 'b-shot-1', title: 'Wide jetty', duration: 4 }],
            }),
          };
        }
        return null;
      },
      projectOpen: async () => {
        if (!window.__openSecondProject) {
          window.__openSecondProject = true;
          // Film without a .anythingo file yet (previously showed orange dirty dot + "Untitled project — click for project actions"!)
          return { file: '', film: 'D:/Films/HarbourWatch/HarbourWatch.films', root: 'D:/Films/HarbourWatch' };
        }
        return {
          file: 'D:/Films/BeaconCove/BeaconCove.anythingo',
          text: JSON.stringify({
            app: 'AnythingO Studio',
            kind: 'project',
            version: 1,
            name: 'Beacon Cove',
            film: 'BeaconCove.films',
            active: 0,
            workflows: [{ name: 'Main flow', nodes: [], edges: [] }],
          }),
        };
      },
      recentFiles: async () => ([]),
      defaultProjectFolder: async () => 'D:/Projects',
      defaultFlowFolder: async () => 'D:/Flows',
      studioFoldersGet: async () => ({
        entries: [],
        values: {},
        defaults: {},
      }),
      filmBoardRead: async (rootDir) => ({
        root: rootDir,
        name: rootDir.split(/[\\/]/).pop(),
        description: 'Film folder',
        cast: [],
        sets: [],
        scenes: [],
        shots: [],
        notes: {},
      }),
      filmStudioAssets: async () => null,
      mediaHealthScan: async () => null,
      saveScenePlan: async (json, opts) => opts?.filePath || 'D:/Films/HarbourWatch/scenes/scene-plan.scene',
    };
    window.desktop = new Proxy(calls, {
      get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null),
    });
  });

  await page.goto('/');
  await page.waitForSelector('.app-shell-header');

  // 1. Open Project 1 (HarbourWatch .films without .anythingo) via Project Pill menu
  const pill = page.locator('.project-pill');
  await pill.click();
  await page.getByRole('menuitem', { name: 'Open project…' }).click();

  await expect(pill).toContainText('HarbourWatch');
  await expect(pill).not.toHaveClass(/\bdirty\b/);
  const pillTitle = await pill.getAttribute('title');
  expect(pillTitle || '').not.toContain('Untitled project');
  expect(pillTitle || '').toContain('HarbourWatch');

  // 2. Open 3D Studio -> MUST NOT load leaked "Scene 21 — Bridge Chase & Collapse"
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  const studio = page.locator('.scene-studio.ss2');
  await expect(studio.locator('.ss-viewport canvas')).toBeVisible();
  await expect(studio.locator('.ss-workspace-side')).not.toContainText('Scene 21');
  await expect(studio.locator('.ss-workspace-side')).toContainText('HarbourWatch — 3D Scene');
  await expect(studio.locator('.ss-status-pill')).toHaveText('Saved');

  // Assert top-right add toolbar fits inside 1280px viewport with ZERO right-edge clipping
  const toolbarFit = await page.evaluate(() => {
    const tools = [...document.querySelectorAll('.scene-studio.ss2 .ss-add-tools button')];
    const maxRight = tools.reduce((m, el) => Math.max(m, el.getBoundingClientRect().right), 0);
    return { count: tools.length, maxRight, vw: window.innerWidth, scrollW: document.documentElement.scrollWidth };
  });
  expect(toolbarFit.count).toBeGreaterThanOrEqual(6);
  expect(toolbarFit.maxRight).toBeLessThanOrEqual(toolbarFit.vw + 1);
  expect(toolbarFit.scrollW).toBeLessThanOrEqual(toolbarFit.vw);

  // 3. Switch to Project 2 (BeaconCove) -> loads Beacon Cove's own .scene cleanly
  await pill.click();
  await page.getByRole('menuitem', { name: 'Open project…' }).click();
  await expect(pill).toContainText('Beacon Cove');
  await expect(studio.locator('.ss-workspace-side')).toContainText('Beacon Cove — Opening Pier');
  await expect(studio.locator('.ss-object-list')).toContainText('Harbour Beacon');
  await expect(studio.locator('.ss-object-list')).not.toContainText('Leaked Fuel Tanker');

  // 4. Delete, Undo, Hide/Show & Keyboard Delete on added 3D assets
  const objList = studio.locator('.ss-object-list');
  await studio.locator('.ss-add-tools').getByRole('button', { name: '+ Box' }).click();
  await studio.locator('.ss-add-tools').getByRole('button', { name: '+ Wall' }).click();
  await expect(objList.locator('.ss-object-row')).toHaveCount(3);

  await page.screenshot({ path: path.join(SHOT_DIR, '3d-toolbar-assets-dark-1280.png') });

  // Viewport toolbar Delete button deletes the currently selected object (Wall 3) and shows Undo toast
  await studio.locator('.ss-viewport-toolbar').getByRole('button', { name: 'Delete selected object' }).click();
  await expect(objList.locator('.ss-object-row')).toHaveCount(2);
  const undoToast = studio.locator('.ss-undo-toast');
  await expect(undoToast).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, '3d-deleted-undo-toast-dark-1280.png') });

  // 1-click Undo restores the deleted asset
  await undoToast.getByRole('button', { name: 'Undo' }).click();
  await expect(objList.locator('.ss-object-row')).toHaveCount(3);

  // Keyboard Delete key deletes selected object when canvas/workspace has focus
  await studio.locator('.ss-viewport').click();
  await page.keyboard.press('Delete');
  await expect(objList.locator('.ss-object-row')).toHaveCount(2);

  // Scene Tree inline Delete button deletes without needing Inspector open
  const secondRow = objList.locator('.ss-object-row').nth(1);
  await secondRow.hover();
  await secondRow.getByRole('button', { name: /^Delete / }).click();
  await expect(objList.locator('.ss-object-row')).toHaveCount(1);

  // Viewport toolbar Hide / Show button toggles hidden state
  await objList.locator('.ss-object-select').first().click();
  await studio.locator('.ss-viewport-toolbar').getByRole('button', { name: 'Hide selected object' }).click();
  await expect(objList.locator('.ss-object-row').first()).toHaveClass(/is-hidden/);
  await studio.locator('.ss-viewport-toolbar').getByRole('button', { name: 'Show selected object' }).click();
  await expect(objList.locator('.ss-object-row').first()).not.toHaveClass(/is-hidden/);

  // Light mode check at 1280x720
  await page.locator('.settings-btn').click();
  await page.getByRole('button', { name: /^Light$/i }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SHOT_DIR, '3d-toolbar-assets-light-1280.png') });

  expect(errors).toEqual([]);
});
