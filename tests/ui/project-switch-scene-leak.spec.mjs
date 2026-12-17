import { expect, test } from '@playwright/test';

test.use({ channel: 'chrome' });

// Naveen, 25 Nov 2026: opening The Last Light showed another project's 3D scene ("Rooftop Leap") with its 27 files.
// The 3D scene draft of the project you leave must never be saved under the project you open, saved or not.
const sceneFile = (title, prop) => JSON.stringify({
  id: `${title}-id`, title, location: `${title} place`, setting: 'exterior',
  characters: [{ name: 'Courier' }], props: [{ id: `${prop}-id`, kind: 'box', name: prop, x: 0, y: 0 }],
  shots: [{ id: `${title}-shot`, title: `${title} shot`, duration: 3 }],
});

for (const edited of [false, true]) {
  test(`switching projects keeps each 3D scene in its own project (${edited ? 'unsaved change' : 'saved scene'})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.setViewportSize({ width: 1400, height: 860 });
    await page.addInitScript(({ rooftop, lastLight }) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('anythingoflow-autosave-enabled', 'true');
      // The Last Light was used before: Studio already holds its saved-scene baseline.
      localStorage.setItem('anythingoflow-project-scene-baseline:d:/films/the last light', lastLight);
      const projects = [
        { file: 'C:/Projects/Rooftop Leap/Rooftop Leap.anythingo', name: 'Rooftop Leap' },
        { file: 'D:/Films/The Last Light/The Last Light.anythingo', name: 'The Last Light' },
      ];
      let opened = 0;
      const calls = {
        sceneSettings: async () => ({ executable: '', outputRoot: 'D:/Scenes' }),
        projectRootSet: async (folder) => folder || '',
        projectDefaultScene: async (folder) => {
          if (/rooftop leap$/i.test(folder)) return { file: `${folder}/3d-scenes/rooftop.scene`, text: rooftop };
          if (/the last light$/i.test(folder)) return { file: `${folder}/3d-scenes/scene-21.scene`, text: lastLight };
          return null;
        },
        projectOpen: async () => {
          const p = projects[Math.min(opened++, projects.length - 1)];
          return { file: p.file, text: JSON.stringify({ app: 'AnythingO Studio', kind: 'project', version: 1, name: p.name, active: 0, workflows: [{ name: 'Main flow', nodes: [], edges: [] }] }) };
        },
        confirmSave: async () => 'discard',
        recentFiles: async () => [],
        defaultProjectFolder: async () => 'D:/Projects',
        defaultFlowFolder: async () => 'D:/Flows',
        studioFoldersGet: async () => ({ entries: [], values: {}, defaults: {} }),
        filmStudioAssets: async () => null,
        mediaHealthScan: async () => null,
        saveScenePlan: async (json, opts) => opts?.filePath || '',
      };
      window.desktop = new Proxy(calls, {
        get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null),
      });
    }, { rooftop: sceneFile('Rooftop Leap', 'Takeoff Townhouse'), lastLight: sceneFile('Bridge Chase', 'Bridge Section') });

    await page.goto('/');
    await page.waitForSelector('.app-shell-header');
    const pill = page.locator('.project-pill');
    const openNext = async (name) => {
      await pill.click();
      await page.getByRole('menuitem', { name: 'Open project…' }).click();
      await expect(pill).toContainText(name);
    };
    await openNext('Rooftop Leap');
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
    const studio = page.locator('.scene-studio.ss2');
    const objects = studio.locator('.ss-object-list');
    await expect(objects).toContainText('Takeoff Townhouse');
    if (edited) {
      await studio.locator('.ss-add-tools').getByRole('button', { name: '+ Box' }).click();
      await expect(objects.locator('.ss-object-row')).toHaveCount(2);
    }

    await openNext('The Last Light');
    await expect(objects).toContainText('Bridge Section');
    await expect(objects).not.toContainText('Takeoff Townhouse');
    const stored = await page.evaluate(() => localStorage.getItem('anythingoflow-project-scene:d:/films/the last light') || '');
    expect(stored).not.toContain('Rooftop Leap');

    // Opening The Last Light again (as after a restart) still shows its own scene.
    await page.reload();
    await page.waitForSelector('.app-shell-header');
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
    await expect(objects).toContainText('Bridge Section');
    await expect(objects).not.toContainText('Takeoff Townhouse');
    expect(errors).toEqual([]);
  });
}

test('a new project does not show the last project\'s video in Image & Video', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    // The last video made in another project, as Studio remembered it before 0.6.275.
    localStorage.setItem('flows-last-video', 'file:///C:/Projects/Rooftop%20Leap/outputs/rooftop-final.mp4');
    const calls = {
      projectCreate: async (parent, name) => `${parent}/${name}/${name}.anythingo`,
      projectSave: async (file) => ({ file, workflows: [] }),
      projectRootSet: async (folder) => folder || '',
      // ComfyUI's history holds the newest video it made, whichever project asked for it.
      executeHttp: async (id) => (id === 'recent-video'
        ? { job1: { outputs: { 9: { videos: [{ filename: 'rooftop-take.mp4', subfolder: 'Flows/video', type: 'output' }] } } } }
        : null),
      recentFiles: async () => [],
      defaultProjectFolder: async () => 'D:/Projects',
      defaultFlowFolder: async () => 'D:/Flows',
      studioFoldersGet: async () => ({ entries: [], values: {}, defaults: {} }),
      mediaHealthScan: async () => null,
    };
    window.desktop = new Proxy(calls, {
      get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null),
    });
  });
  await page.goto('/');
  await page.waitForSelector('.app-shell-header');
  await page.locator('.project-pill').click();
  await page.getByRole('menuitem', { name: 'New project…' }).click();
  const form = page.getByRole('form', { name: 'New project' });
  await form.getByLabel('Project name').fill('Fresh Film');
  await form.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('.project-pill')).toContainText('Fresh Film');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Image & Video', exact: true }).click();
  await page.getByRole('tab', { name: 'Video', exact: true }).click();
  await page.waitForTimeout(800);
  await expect(page.locator('video[src*="rooftop" i]')).toHaveCount(0);
});

test('a shot note typed just before another project opens is saved to its own film', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?large&switch');
  await page.locator('.shot-tile').first().click();
  await page.locator('.shot-drawer').getByLabel('Your note').fill('Brighter lantern');
  await page.evaluate(() => window.switchFilm());
  await expect.poll(() => page.evaluate(() => window.filmCalls.some((c) => c === 'read D:/other-film'))).toBe(true);
  await page.waitForTimeout(900);
  const calls = await page.evaluate(() => window.filmCalls);
  const saved = calls.findIndex((c) => c.startsWith('save') && c.includes('Brighter lantern'));
  expect(saved, calls.join('\n')).toBeGreaterThan(-1);
  expect(saved).toBeLessThan(calls.indexOf('read D:/other-film'));
});

// Bug hunt, 25 Nov 2026: a box added in 3D Studio was lost without a word when another project opened.
test('opening another project asks before dropping an unsaved 3D scene change', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript(({ rooftop }) => {
    window.asked = [];
    const calls = {
      sceneSettings: async () => ({ executable: '', outputRoot: 'D:/Scenes' }),
      projectRootSet: async (folder) => folder || '',
      projectDefaultScene: async (folder) => (/rooftop leap$/i.test(folder) ? { file: `${folder}/3d-scenes/rooftop.scene`, text: rooftop } : null),
      projectOpen: async () => ({ file: 'C:/Projects/Rooftop Leap/Rooftop Leap.anythingo', text: JSON.stringify({ app: 'AnythingO Studio', kind: 'project', version: 1, name: 'Rooftop Leap', active: 0, workflows: [{ name: 'Main flow', nodes: [], edges: [] }] }) }),
      confirmSave: async (title) => { window.asked.push(title); return 'cancel'; },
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
  }, { rooftop: sceneFile('Rooftop Leap', 'Takeoff Townhouse') });
  await page.goto('/');
  await page.waitForSelector('.app-shell-header');
  const pill = page.locator('.project-pill');
  await pill.click();
  await page.getByRole('menuitem', { name: 'Open project…' }).click();
  await expect(pill).toContainText('Rooftop Leap');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  const objects = page.locator('.scene-studio.ss2 .ss-object-list');
  await expect(objects).toContainText('Takeoff Townhouse');
  await page.locator('.ss-add-tools').getByRole('button', { name: '+ Box' }).click();
  await expect(objects.locator('.ss-object-row')).toHaveCount(2);

  await pill.click();
  await page.getByRole('menuitem', { name: 'Open project…' }).click();
  await expect.poll(() => page.evaluate(() => window.asked)).toEqual(['Save changes to the 3D scene before opening another project?']);
  // Cancel keeps you where you were, with the box still there.
  await expect(objects.locator('.ss-object-row')).toHaveCount(2);
});
