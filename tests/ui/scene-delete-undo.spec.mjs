import { expect, test } from '@playwright/test';

test.use({ channel: 'chrome' });

// Bug hunt, 25 Nov 2026: deleting an object picked in 3D Studio's list removed the focused row, so focus fell to the
// page and Ctrl+Z (undo) did nothing.
test('Ctrl+Z brings back an object deleted from the 3D Studio list', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 860 });
  const scene = JSON.stringify({ id: 's1', title: 'Rooftop', location: 'Roof', setting: 'exterior', characters: [{ name: 'Courier' }],
    props: [{ id: 'p1', kind: 'box', name: 'Water Tank', x: 0, y: 0 }, { id: 'p2', kind: 'box', name: 'Chimney', x: 2, y: 0 }],
    shots: [{ id: 'sh1', title: 'Shot 1', duration: 3 }] });
  await page.addInitScript(({ scene }) => {
    const calls = {
      sceneSettings: async () => ({ executable: '', outputRoot: 'D:/Scenes' }),
      projectRootSet: async (folder) => folder || '',
      projectDefaultScene: async (folder) => ({ file: `${folder}/scenes/rooftop.scene`, text: scene }),
      projectOpen: async () => ({ file: 'C:/Projects/Rooftop/Rooftop.anythingo', text: JSON.stringify({ app: 'AnythingO Studio', kind: 'project', version: 1, name: 'Rooftop', active: 0, workflows: [{ name: 'Main flow', nodes: [], edges: [] }] }) }),
      recentFiles: async () => [],
      defaultProjectFolder: async () => 'D:/Projects',
      defaultFlowFolder: async () => 'D:/Flows',
      studioFoldersGet: async () => ({ entries: [], values: {}, defaults: {} }),
      filmStudioAssets: async () => null,
      mediaHealthScan: async () => null,
    };
    window.desktop = new Proxy(calls, {
      get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null),
    });
  }, { scene });
  await page.goto('/');
  await page.waitForSelector('.app-shell-header');
  await page.locator('.project-pill').click();
  await page.getByRole('menuitem', { name: 'Open project…' }).click();
  await expect(page.locator('.project-pill')).toContainText('Rooftop');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  const rows = page.locator('.scene-studio.ss2 .ss-object-list .ss-object-row');
  await expect(rows).toHaveCount(2);
  await rows.filter({ hasText: 'Water Tank' }).click();
  await page.keyboard.press('Delete');
  await expect(rows).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Water Tank' })).toHaveCount(1);
  await page.keyboard.press('Control+Shift+z');
  await expect(rows).toHaveCount(1);
});
