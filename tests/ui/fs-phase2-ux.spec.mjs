import { test, expect } from '@playwright/test';

const buildDesktopMock = () => {
  localStorage.setItem('flows-welcome-seen', '1');
  window.__calls = {
    showFolder: [],
    recentRelocate: [],
    recentRemove: [],
    studioFoldersSet: [],
    studioFoldersReset: [],
    saveScenePlan: [],
  };
  let recentState = [
    { path: 'D:\\Projects\\Starlight\\Starlight.anythingo', kind: 'project', name: 'Starlight', folder: 'D:\\Projects\\Starlight', missing: false, modified: Date.now() - 1000 },
    { path: 'D:\\Films\\Desert Wind\\Desert Wind.films', kind: 'film', name: 'Desert Wind', folder: 'D:\\Films\\Desert Wind', missing: false, modified: Date.now() - 2000 },
    { path: 'D:\\Flows\\Daily Poster.flow', kind: 'flow', name: 'Daily Poster', folder: 'D:\\Flows', missing: false, modified: Date.now() - 3000 },
    { path: 'D:\\Moved\\Old Scene.scene', kind: 'scene', name: 'Old Scene', folder: 'D:\\Moved', missing: true, modified: null },
  ];
  let foldersState = {
    roots: [
      { key: 'projects', label: 'Projects', description: 'New projects and their workflows', path: 'C:\\Users\\Demo\\Documents\\AnythingO Studio Projects', defaultPath: 'C:\\Users\\Demo\\Documents\\AnythingO Studio Projects', isCustom: false, freeBytes: 180e9 },
      { key: 'films', label: 'Films', description: 'Standalone films outside a project', path: 'C:\\Users\\Demo\\Documents\\AnythingO Studio Films', defaultPath: 'C:\\Users\\Demo\\Documents\\AnythingO Studio Films', isCustom: false, freeBytes: 180e9 },
      { key: 'media', label: 'Pictures & Videos', description: 'Standalone pictures and videos with no project open', path: 'C:\\Users\\Demo\\Pictures\\AnythingO Studio', defaultPath: 'C:\\Users\\Demo\\Pictures\\AnythingO Studio', isCustom: false, freeBytes: 180e9 },
      { key: 'sound', label: 'Sound', description: 'Standalone music, voices and narrations', path: 'C:\\Users\\Demo\\Music\\AnythingO Studio', defaultPath: 'C:\\Users\\Demo\\Music\\AnythingO Studio', isCustom: false, freeBytes: 180e9 },
      { key: 'models', label: 'Models', description: 'Local AI model files for ComfyUI and Studio', path: 'D:\\AnythingO Models', defaultPath: 'ComfyUI models folder', isCustom: true, freeBytes: 420e9, managedByModelsPage: true },
    ],
  };

  window.desktop = new Proxy({}, {
    get: (_, k) => {
      if (typeof k !== 'string') return undefined;
      if (/^on[A-Z]/.test(k)) return () => () => {};
      if (k === 'recentFiles') return async () => [...recentState];
      if (k === 'recentRelocate') return async (oldPath) => {
        window.__calls.recentRelocate.push(oldPath);
        const nextPath = 'D:\\Relocated\\Old Scene.scene';
        recentState = recentState.map((item) => item.path === oldPath ? { ...item, path: nextPath, folder: 'D:\\Relocated', missing: false, modified: Date.now() } : item);
        return { relocated: true, path: nextPath, items: [...recentState] };
      };
      if (k === 'recentRemove') return async (filePath) => {
        window.__calls.recentRemove.push(filePath);
        recentState = recentState.filter((item) => item.path !== filePath);
        return [...recentState];
      };
      if (k === 'studioFoldersGet') return async () => structuredClone(foldersState);
      if (k === 'studioFoldersSet') return async (key, folder) => {
        window.__calls.studioFoldersSet.push({ key, folder });
        foldersState.roots = foldersState.roots.map((r) => r.key === key ? { ...r, path: folder, isCustom: true } : r);
        return structuredClone(foldersState);
      };
      if (k === 'studioFoldersReset') return async (key) => {
        window.__calls.studioFoldersReset.push(key);
        foldersState.roots = foldersState.roots.map((r) => r.key === key ? { ...r, path: r.defaultPath, isCustom: false } : r);
        return structuredClone(foldersState);
      };
      if (k === 'pickFolder') return async () => 'D:\\Studio Custom';
      if (k === 'defaultFlowFolder') return async () => 'C:\\Users\\Demo\\Documents\\AnythingO Studio Flows';
      if (k === 'defaultProjectFolder') return async () => 'C:\\Users\\Demo\\Documents\\AnythingO Studio Projects';
      if (k === 'showFolder') return async (p) => { window.__calls.showFolder.push(p); return ''; };
      if (k === 'saveScenePlan') return async (json, opts) => {
        window.__calls.saveScenePlan.push(opts || {});
        return opts?.filePath && !opts?.saveAs ? opts.filePath : 'D:\\Projects\\Starlight\\scenes\\my-scene.scene';
      };
      if (k === 'pluginStatus' || k === 'pluginsStatus') return async () => ({ providers: [], budget: { enabled: false, limitUsd: 10, spentUsd: 0 } });
      if (k === 'soundLibrary') return async () => ({ folder: 'C:\\Users\\Demo\\Music\\AnythingO Studio', items: [] });
      if (k === 'narrators') return async () => ({ narrators: [] });
      if (k === 'filmBoardRead') return async () => null;
      if (k === 'brainRead') return async () => ({ root: '', film: null, studio: { items: [] }, problem: '' });
      if (k === 'appAbout') return async () => ({ version: '0.6.247', platform: 'Windows', settings: 'C:\\AppData', films: 'C:\\Films' });
      return async () => null;
    },
  });
};

test('Global Project Pill, Smart Recent Hub badges/filters/Locate, Settings Default Folders modal, and honest auto-save copy work across Dark & Light', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript(buildDesktopMock);
  await page.goto('/');

  // 1. Global Project Status Pill in header next to File
  const projectPill = page.getByRole('button', { name: /Current project/i });
  await expect(projectPill).toBeVisible();
  await projectPill.click();
  const pillMenu = page.getByRole('menu', { name: /Project actions/i });
  await expect(pillMenu).toBeVisible();
  await expect(pillMenu.getByRole('menuitem', { name: /Save project/i })).toBeVisible();
  await expect(pillMenu.getByRole('menuitem', { name: /Open project…/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pillMenu).toBeHidden();

  // 2. Smart Recent Hub in Make: badges, filter pills, Locate… and Remove for missing items
  const recentSection = page.locator('.start-recent-list');
  await expect(recentSection).toBeVisible();
  await expect(recentSection.getByText('Project', { exact: true }).first()).toBeVisible();
  await expect(recentSection.getByText('Film', { exact: true }).first()).toBeVisible();
  await expect(recentSection.getByText('Workflow', { exact: true }).first()).toBeVisible();
  await expect(recentSection.getByText('3D Scene', { exact: true }).first()).toBeVisible();

  // Filter pills: Projects & Films vs Workflows vs All
  await recentSection.getByRole('button', { name: 'Projects & Films', exact: true }).click();
  await expect(recentSection.getByText('Starlight')).toBeVisible();
  await expect(recentSection.getByText('Desert Wind')).toBeVisible();
  await expect(recentSection.getByText('Daily Poster')).toBeHidden();

  await recentSection.getByRole('button', { name: 'All', exact: true }).click();
  // Missing recent item offers Locate… and Remove instead of vanishing
  const locateBtn = recentSection.getByRole('button', { name: /Locate…/i });
  await expect(locateBtn).toBeVisible();
  await locateBtn.click();
  await expect(locateBtn).toBeHidden();

  // 3. Settings: honest auto-save copy + 2-min disk auto-save toggle + Default folders modal
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settingsMenu = page.getByRole('group', { name: 'Settings', exact: true });
  await expect(settingsMenu.getByText(/Crash & reload recovery/i)).toBeVisible();
  await expect(settingsMenu.getByText(/Auto-save saved projects to disk every 2 min/i)).toBeVisible();

  const foldersBtn = settingsMenu.getByRole('button', { name: /Default folders/i });
  await expect(foldersBtn).toBeVisible();
  await foldersBtn.click();

  const modal = page.getByRole('dialog', { name: /Default folders/i });
  await expect(modal).toBeVisible();
  for (const heading of ['Projects', 'Films', 'Pictures & Videos', 'Sound', 'Models']) {
    await expect(modal.getByText(heading, { exact: true })).toBeVisible();
  }
  // Change Projects folder and then Reset it
  const projectsRow = modal.locator('.df-row', { hasText: 'Projects' }).first();
  await projectsRow.getByRole('button', { name: /Change…/i }).click();
  await expect(projectsRow.getByText('D:\\Studio Custom')).toBeVisible();
  await projectsRow.getByRole('button', { name: /Reset/i }).click();
  await expect(projectsRow.getByText('C:\\Users\\Demo\\Documents\\AnythingO Studio Projects')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();

  // 4. Steps -> NewFlowDetails folder picker works (desktop is passed, not null!)
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Steps', exact: true }).click();
  await page.getByRole('button', { name: 'Details', exact: true }).click();
  const detailsForm = page.getByRole('form', { name: 'New workflow details' });
  await expect(detailsForm).toBeVisible();
  await expect(detailsForm.getByText(/Save in this folder/i)).toBeVisible();
  await detailsForm.getByRole('button', { name: 'Skip', exact: true }).click();

  // 5. Light mode verification with zero runtime errors
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(page.locator('.app.film-ui')).toHaveClass(/\blight\b/);
  expect(errors).toEqual([]);
});
