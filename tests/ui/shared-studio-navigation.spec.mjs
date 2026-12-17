import { test, expect } from '@playwright/test';
import { join } from 'node:path';

const shots = [{ id: 'shot-a', scene: '1', number: '1.1', title: 'A wide shot', duration: 5, action: '', characters: '',
  lines: [], speakers: [], otherStills: [], takes: [{ file: 'D:/test-film/arrival.mp4' }], steps: {}, stage: 'story' }];
const board = { name: 'Platform Film', root: 'D:/test-film', shots, scenes: [{ scene: '1', title: 'Arrival', total: 1, seconds: 5 }],
  cast: [], sets: [], problems: [], counts: {}, steps: {}, look: {}, bible: { characters: {}, locations: {} } };

for (const [width, height, theme] of [[1366, 768, 'Dark'], [1920, 1080, 'Light']]) {
  test('shared workspaces retain the open film and playhead at ' + width + ' in ' + theme, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(board => {
      window.generationStarts = 0;
      window.filmReads = 0;
      let selectedFilm = false;
      let savedPlan;
      window.desktop = {
        filmBoardChoose: async () => board.root,
        filmBoardRead: async () => { selectedFilm = true; window.filmReads++; return board; },
        filmBoardActive: async () => selectedFilm ? board.root : '',
        movieStatus: async () => ({ editorReady: true }),
        filmStudioOpen: async () => ({
          link: { root: board.root, filmName: board.name, sceneName: 'Arrival', sceneKey: '1',
            filmId: 'film-id', sceneId: 'scene-id' },
          plan: savedPlan || { title: 'Arrival', description: '', location: '', style: '', setting: 'exterior', characters: [{ name: 'Traveler' }], props: [{ id: 'bench', kind: 'box', name: 'Bench', x: 1, y: 1 }], shots: [{ id: 'shot-a', title: 'A wide shot', duration: 5 }] },
          saved: !!savedPlan,
        }),
        filmStudioSave: async (_, plan) => { savedPlan = plan; window.savedPlan = plan; },
        executeHttp: async (_, request) => { if (request?.method === 'POST') window.generationStarts++; return {}; },
        studioStart: async () => { window.generationStarts++; },
      };
    }, board);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/');
    const workspaces = page.getByRole('navigation', { name: 'Workspaces' });
    const tab = name => workspaces.getByRole('button', { name, exact: true });
    expect(await workspaces.getByRole('button').allTextContents()).toEqual(['Make', 'Steps', 'Image & Video', 'Films', '3D Studio', 'Sound', 'Editor']);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: theme, exact: true }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Templates', exact: true }).click();
    await expect(page.locator('.gallery-backdrop')).toBeVisible();
    await page.keyboard.press('Escape');
    await tab('Steps').click();
    await expect(page.getByRole('group', { name: 'Workflow controls' }).getByRole('button', { name: 'Run', exact: true })).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Tools' }).getByRole('button', { name: /^(Undo|Redo|Run)$/ })).toHaveCount(0);
    await tab('Image & Video').click();
    await expect(page.getByRole('heading', { name: 'Image & Video' })).toBeVisible();
    await tab('Editor').click();
    await expect(page.getByText('Video editor', { exact: true })).toBeVisible();
    await expect(tab('Editor')).toHaveAttribute('aria-current', 'page');
    await tab('Films').click();
    await page.getByRole('button', { name: 'Open a film', exact: true }).click();
    await expect(page.getByText('Platform Film', { exact: true }).first()).toBeVisible();
    await page.getByRole('tab', { name: 'Progress', exact: true }).click();
    await page.getByRole('tab', { name: 'Locations', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Locations', exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Storyboard', exact: true }).click();
    await page.getByRole('button', { name: 'Create 3D scene', exact: true }).click();
    await expect(tab('3D Studio')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.ss-title strong')).toHaveText(/Platform Film.*Arrival/);
    await expect(page.getByRole('button', { name: 'Run', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Scene', exact: true }).click();
    await page.getByRole('textbox', { name: 'What happens', exact: true }).fill('The traveler notices the train.');
    await page.getByRole('button', { name: 'Next frame', exact: true }).click();
    const transport = page.getByRole('group', { name: 'Shot playback' });
    const before = await transport.locator('input[type=range]').inputValue();
    await tab('Editor').click();
    await expect(page.getByText('Video editor', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.filmReads)).toBe(1);
    await tab('3D Studio').click();
    await expect(transport.locator('input[type=range]')).toHaveValue(before);
    await expect(page.getByRole('textbox', { name: 'What happens', exact: true })).toHaveValue('The traveler notices the train.');
    await page.getByRole('button', { name: 'Close section', exact: true }).click();
    await page.getByRole('button', { name: 'Save plan', exact: true }).click();
    await expect(page.locator('.ss-title')).toContainText('Saved');
    await expect.poll(() => page.evaluate(() => window.savedPlan)).toMatchObject({
      description: 'The traveler notices the train.', shots: [{ id: 'shot-a' }],
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const evidence = process.env.FLOWS_EVIDENCE || testInfo.outputDir;
    await page.screenshot({ path: join(evidence, 'shared-studio-' + theme.toLowerCase() + '.png') });
    await page.getByRole('button', { name: 'Back to storyboard', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Open in 3D', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Start a new film' })).toHaveCount(0);
    await tab('Make').click();
    await page.getByRole('button', { name: 'Create 3D scene', exact: true }).click();
    await expect(page.locator('.ss-title strong')).toHaveText('3D Studio');
    expect(await page.evaluate(() => window.generationStarts)).toBe(0);
    expect(errors).toEqual([]);
  });
}

test('Templates and recent workflows open from the shared toolbar', async ({ page }) => {
  await page.addInitScript(() => {
    window.desktop = {
      recentFiles: async () => [{ name: 'Saved sample workflow', path: 'D:/saved.flow' }],
      openRecent: async () => JSON.stringify({ name: 'Saved sample workflow', nodes: [], edges: [] }),
    };
  });
  await page.goto('/');
  const workspaces = page.getByRole('navigation', { name: 'Workspaces' });
  const steps = workspaces.getByRole('button', { name: 'Steps', exact: true });
  await workspaces.getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Templates', exact: true }).click();
  await page.locator('.template-card').first().click();
  await expect(steps).toHaveAttribute('aria-current', 'page');
  await workspaces.getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.locator('.file-menu').getByRole('menuitem', { name: /Saved sample workflow/ }).click();
  await expect(steps).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('textbox', { name: 'Workflow name' })).toHaveValue('Saved sample workflow');
});
