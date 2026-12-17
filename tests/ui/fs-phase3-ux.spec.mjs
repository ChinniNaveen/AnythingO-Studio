import { test, expect } from '@playwright/test';

const buildPhase3Mock = () => {
  localStorage.setItem('flows-welcome-seen', '1');
  window.__p3Calls = {
    restoreApply: [],
    restoreSaveCopy: [],
    locate: [],
    relink: [],
    collect: [],
  };

  let restoreGroups = [
    {
      kind: 'project',
      label: 'Project',
      targetName: 'Starlight.anythingo',
      targetFile: 'D:\\Projects\\Starlight\\Starlight.anythingo',
      snapshots: [
        {
          file: 'D:\\Projects\\Starlight\\.history\\Starlight.anythingo.20261122T091500000Z-a1b2c3.json',
          name: 'Starlight.anythingo.20261122T091500000Z-a1b2c3.json',
          savedAt: '2026-11-22T09:15:00.000Z',
          displayTime: 'Today 09:15',
          originalName: 'Starlight.anythingo',
          summary: '2 workflows, 1 3D scene, 1 edit',
          bytes: 4320,
          sizeLabel: '4.2 KB',
        },
        {
          file: 'D:\\Projects\\Starlight\\.history\\Starlight.anythingo.20261121T183000000Z-d4e5f6.json',
          name: 'Starlight.anythingo.20261121T183000000Z-d4e5f6.json',
          savedAt: '2026-11-21T18:30:00.000Z',
          displayTime: 'Yesterday 18:30',
          originalName: 'Starlight.anythingo',
          summary: '1 workflow',
          bytes: 2150,
          sizeLabel: '2.1 KB',
        },
      ],
    },
    {
      kind: 'scene',
      label: '3D Scene',
      targetName: 'rooftop.scene',
      targetFile: 'D:\\Projects\\Starlight\\scenes\\rooftop.scene',
      snapshots: [
        {
          file: 'D:\\Projects\\Starlight\\scenes\\.history\\rooftop.scene.20261122T090500000Z-556677.json',
          name: 'rooftop.scene.20261122T090500000Z-556677.json',
          savedAt: '2026-11-22T09:05:00.000Z',
          displayTime: 'Today 09:05',
          originalName: 'rooftop.scene',
          summary: 'Restored Rooftop Scene',
          bytes: 3200,
          sizeLabel: '3.1 KB',
        },
      ],
    },
    {
      kind: 'cut',
      label: 'Editor Cut',
      targetName: 'trailer.cut.json',
      targetFile: 'D:\\Projects\\Starlight\\films\\Horizon\\07-export\\trailer.cut.json',
      snapshots: [
        {
          file: 'D:\\Projects\\Starlight\\films\\Horizon\\07-export\\.history\\trailer.cut.json.20261122T084500000Z-112233.json',
          name: 'trailer.cut.json.20261122T084500000Z-112233.json',
          savedAt: '2026-11-22T08:45:00.000Z',
          displayTime: 'Today 08:45',
          originalName: 'trailer.cut.json',
          summary: '8 timeline items',
          bytes: 6144,
          sizeLabel: '6 KB',
        },
      ],
    },
  ];

  let healthState = {
    ok: [{ refId: 'ok:1', kind: 'frame', label: 'Shot 1.1 start frame', storedPath: '03-stills/1.1.png', resolvedPath: 'D:\\Projects\\Starlight\\films\\Horizon\\03-stills\\1.1.png', sourceFile: 'D:\\Projects\\Starlight\\films\\Horizon\\flows-film-details.json' }],
    missing: [
      { refId: 'details:shotVideos:1.1', kind: 'video', label: 'Shot 1.1 video', storedPath: 'E:\\OldDrive\\Footage\\shot-1.1.mp4', resolvedPath: 'E:\\OldDrive\\Footage\\shot-1.1.mp4', sourceFile: 'D:\\Projects\\Starlight\\films\\Horizon\\flows-film-details.json' },
      { refId: 'details:shotVideos:1.2', kind: 'video', label: 'Shot 1.2 video', storedPath: 'E:\\OldDrive\\Footage\\shot-1.2.mp4', resolvedPath: 'E:\\OldDrive\\Footage\\shot-1.2.mp4', sourceFile: 'D:\\Projects\\Starlight\\films\\Horizon\\flows-film-details.json' },
    ],
    external: [
      { refId: 'cut:sound:a1', kind: 'audio', label: 'score-theme.mp3', storedPath: 'D:\\AudioLibrary\\score-theme.mp3', resolvedPath: 'D:\\AudioLibrary\\score-theme.mp3', sourceFile: 'D:\\Projects\\Starlight\\films\\Horizon\\07-export\\assembly.cut.json' },
      { refId: 'details:characters:hero:image', kind: 'character-image', label: 'Lead portrait', storedPath: 'D:\\ArtRefs\\lead-portrait.png', resolvedPath: 'D:\\ArtRefs\\lead-portrait.png', sourceFile: 'D:\\Projects\\Starlight\\films\\Horizon\\flows-film-details.json' },
    ],
    brokenCuts: [
      { file: 'D:\\Projects\\Starlight\\films\\Horizon\\07-export\\trailer.cut.json', name: 'trailer', reason: 'This timeline file is damaged or incomplete.', hasRestorePoints: true },
    ],
    workspace: {
      projectFile: 'D:\\Projects\\Starlight\\Starlight.anythingo',
      projectRoot: 'D:\\Projects\\Starlight',
      filmRoot: 'D:\\Projects\\Starlight\\films\\Horizon',
      destMediaDir: 'D:\\Projects\\Starlight\\films\\Horizon\\media',
    },
    summary: {
      total: 5,
      okCount: 1,
      missingCount: 2,
      externalCount: 2,
      brokenCutCount: 1,
      hasIssues: true,
      headline: '2 missing files · 2 files live outside this project · 1 damaged timeline',
    },
  };

  const recomputeSummary = () => {
    const missingCount = healthState.missing.length;
    const externalCount = healthState.external.length;
    const brokenCutCount = healthState.brokenCuts.length;
    const parts = [];
    if (missingCount) parts.push(`${missingCount} missing file${missingCount === 1 ? '' : 's'}`);
    if (externalCount) parts.push(`${externalCount} file${externalCount === 1 ? ' lives' : 's live'} outside this project`);
    if (brokenCutCount) parts.push(`${brokenCutCount} damaged timeline${brokenCutCount === 1 ? '' : 's'}`);
    healthState.summary = {
      total: healthState.ok.length + missingCount + externalCount,
      okCount: healthState.ok.length,
      missingCount,
      externalCount,
      brokenCutCount,
      hasIssues: parts.length > 0,
      headline: parts.length ? parts.join(' · ') : `All ${healthState.ok.length} files look good.`,
    };
  };

  window.desktop = new Proxy({}, {
    get: (_, k) => {
      if (typeof k !== 'string') return undefined;
      if (/^on[A-Z]/.test(k)) return () => () => {};
      if (k === 'recentFiles') return async () => [];
      if (k === 'restorePointsList') return async () => ({ groups: structuredClone(restoreGroups) });
      if (k === 'restorePointsApply') return async (req) => {
        window.__p3Calls.restoreApply.push(req);
        const matched = restoreGroups.find((g) => g.targetFile === req.targetFile);
        const kind = matched?.kind || 'project';
        restoreGroups = restoreGroups.map((g) => g.targetFile === req.targetFile ? {
          ...g,
          snapshots: [
            {
              file: `${g.targetFile}.prev-auto.json`,
              name: 'auto-backup.json',
              savedAt: '2026-11-22T09:50:00.000Z',
              displayTime: 'Today 09:50',
              originalName: g.targetName,
              summary: 'Saved before restoring an earlier version',
              bytes: 4400,
              sizeLabel: '4.3 KB',
            },
            ...g.snapshots,
          ],
        } : g);
        return { restored: true, kind, targetFile: req.targetFile, reloadHint: kind, previousSnapshot: { file: `${req.targetFile}.prev-auto.json` } };
      };
      if (k === 'openScenePath') return async (file) => ({
        file,
        text: JSON.stringify({
          id: 'scene-rooftop-v1',
          title: 'Restored Rooftop Chase',
          fps: 24,
          shots: [{ id: 'shot-1', title: 'Wide rooftop', duration: 3 }],
          characters: [],
          props: [],
          cameras: [],
        }),
      });
      if (k === 'restorePointsSaveCopy') return async (req) => {
        window.__p3Calls.restoreSaveCopy.push(req);
        return { saved: true, file: 'D:\\Projects\\Starlight\\Starlight-restored.anythingo' };
      };
      if (k === 'mediaHealthScan') return async () => structuredClone(healthState);
      if (k === 'mediaHealthLocate') return async (item) => {
        window.__p3Calls.locate.push(item);
        return {
          canceled: false,
          locatedPath: 'D:\\RecoveredFootage\\shot-1.1.mp4',
          item: { refId: item.refId, sourceFile: item.sourceFile, oldPath: item.resolvedPath || item.storedPath, storedPath: item.storedPath, label: item.label },
          siblingMatches: [
            {
              refId: 'details:shotVideos:1.2',
              label: 'Shot 1.2 video',
              oldPath: 'E:\\OldDrive\\Footage\\shot-1.2.mp4',
              storedPath: 'E:\\OldDrive\\Footage\\shot-1.2.mp4',
              newPath: 'D:\\RecoveredFootage\\shot-1.2.mp4',
              sourceFile: 'D:\\Projects\\Starlight\\films\\Horizon\\flows-film-details.json',
              matchType: 'sibling-basename',
            },
          ],
        };
      };
      if (k === 'mediaHealthRelink') return async ({ relinks }) => {
        window.__p3Calls.relink.push(relinks);
        const ids = new Set(relinks.map((r) => r.refId));
        const moved = healthState.missing.filter((m) => ids.has(m.refId));
        healthState.missing = healthState.missing.filter((m) => !ids.has(m.refId));
        healthState.ok = [...healthState.ok, ...moved];
        recomputeSummary();
        return { relinkedCount: relinks.length, updatedFiles: ['D:\\Projects\\Starlight\\films\\Horizon\\flows-film-details.json'], scan: structuredClone(healthState) };
      };
      if (k === 'mediaHealthCollect') return async () => {
        window.__p3Calls.collect.push(true);
        const collected = healthState.external;
        healthState.external = [];
        healthState.ok = [...healthState.ok, ...collected];
        recomputeSummary();
        return {
          copied: [{ from: 'D:\\AudioLibrary\\score-theme.mp3', to: 'D:\\Projects\\Starlight\\films\\Horizon\\media\\score-theme.mp3', relPath: 'media/score-theme.mp3', bytes: 4200000 }],
          reused: [{ from: 'D:\\ArtRefs\\lead-portrait.png', to: 'D:\\Projects\\Starlight\\films\\Horizon\\media\\lead-portrait.png', relPath: 'media/lead-portrait.png', bytes: 820000 }],
          skipped: [],
          bytesCopied: 4200000,
          updatedFiles: ['D:\\Projects\\Starlight\\films\\Horizon\\07-export\\assembly.cut.json'],
          destMediaDir: 'D:\\Projects\\Starlight\\films\\Horizon\\media',
          scan: structuredClone(healthState),
        };
      };
      if (k === 'pluginStatus' || k === 'pluginsStatus') return async () => ({ providers: [], budget: { enabled: false, limitUsd: 10, spentUsd: 0 } });
      if (k === 'soundLibrary') return async () => ({ folder: 'C:\\Users\\Demo\\Music\\AnythingO Studio', items: [] });
      if (k === 'narrators') return async () => ({ narrators: [] });
      if (k === 'filmBoardRead') return async () => null;
      if (k === 'brainRead') return async () => ({ root: '', film: null, studio: { items: [] }, problem: '' });
      if (k === 'appAbout') return async () => ({ version: '0.6.248', platform: 'Windows', settings: 'C:\\AppData', films: 'C:\\Films' });
      return async () => null;
    },
  });
};

test('Media Health Bar, auto-sibling relinker, Collect External Files, broken cut recovery, and Restore earlier version modal work across Dark & Light', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript(buildPhase3Mock);
  await page.goto('/');

  // 1. Calm dismissible in-flow Media Health Bar appears with summary + Fix files button
  const healthBar = page.locator('.media-health-bar');
  await expect(healthBar).toBeVisible();
  await expect(healthBar).toContainText(/2 missing files/i);
  await expect(healthBar).toContainText(/2 files live outside this project/i);

  // Fix 5 regression: verify in-flow Media Health Bar sits cleanly ABOVE Steps tabs & 3D Studio sub-header with ZERO overlap
  await page.getByRole('button', { name: 'Steps', exact: true }).click();
  const flowTabs = page.locator('.flow-tabs');
  await expect(flowTabs).toBeVisible();
  const barBoxSteps = await healthBar.boundingBox();
  const tabsBoxSteps = await flowTabs.boundingBox();
  expect(barBoxSteps.y + barBoxSteps.height).toBeLessThanOrEqual(tabsBoxSteps.y + 1);

  await page.getByRole('button', { name: '3D Studio', exact: true }).click();
  const ssHead = page.locator('.scene-studio.ss2 .ss-head');
  await expect(ssHead).toBeVisible();
  const barBox3d = await healthBar.boundingBox();
  const ssHeadBox = await ssHead.boundingBox();
  expect(barBox3d.y + barBox3d.height).toBeLessThanOrEqual(ssHeadBox.y + 1);

  // Fix 3 regression: restore a standalone 3D Scene from Restore earlier version while 3D Studio is open — must reload cleanly with zero pageerror
  await page.getByRole('button', { name: /^File$/i }).click();
  await page.getByRole('menuitem', { name: /Restore earlier version…/i }).click();
  const rpModalEarly = page.getByRole('dialog', { name: /Restore earlier version/i });
  await expect(rpModalEarly).toBeVisible();
  await rpModalEarly.getByRole('tab', { name: /3D Scene/i }).click();
  await rpModalEarly.getByRole('button', { name: /^Restore$/i }).first().click();
  await expect(rpModalEarly.getByText(/previous version was saved/i)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(rpModalEarly).toBeHidden();
  await expect(page.locator('.scene-studio.ss2')).toContainText('Restored Rooftop Chase');
  expect(errors).toEqual([]);

  // Return to Make for modal checks
  await page.getByRole('button', { name: 'Make', exact: true }).click();

  // Open Fix files modal
  await healthBar.getByRole('button', { name: /Fix files/i }).click();
  const mhModal = page.getByRole('dialog', { name: /Project file health/i });
  await expect(mhModal).toBeVisible();
  await expect(mhModal.getByText('Shot 1.1 video')).toBeVisible();
  await expect(mhModal.getByText('Shot 1.2 video')).toBeVisible();
  await expect(mhModal.getByText('Damaged timeline files', { exact: true })).toBeVisible();

  // Locate 1 missing file -> auto-sibling preview shows Shot 1.2 -> Relink all 2 matched files
  await mhModal.getByRole('button', { name: /Locate…/i }).first().click();
  await expect(mhModal.getByText(/Found 1 matching sibling/i)).toBeVisible();
  await mhModal.getByRole('button', { name: /Relink all 2 matched files/i }).click();
  await expect(mhModal.getByText(/Relinked 2 files/i)).toBeVisible();

  // Switch to External files tab -> 1-click Copy into project (media/)
  await mhModal.getByRole('tab', { name: /External files/i }).click();
  await expect(mhModal.getByText('score-theme.mp3', { exact: true })).toBeVisible();
  await mhModal.getByRole('button', { name: /Copy into project/i }).click();
  await expect(mhModal.getByText(/Copied 1 file/i)).toBeVisible();

  // Jump from damaged timeline directly into Restore earlier version modal
  await mhModal.getByRole('tab', { name: /Missing files/i }).click();
  await mhModal.getByRole('button', { name: /Restore earlier version/i }).click();
  const rpModal = page.getByRole('dialog', { name: /Restore earlier version/i });
  await expect(rpModal).toBeVisible();
  await expect(rpModal.getByText('8 timeline items')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(rpModal).toBeHidden();

  // 2. Open Restore earlier version from File menu + test Restore and Save copy…
  await page.getByRole('button', { name: /^File$/i }).click();
  await page.getByRole('menuitem', { name: /Restore earlier version…/i }).click();
  await expect(rpModal).toBeVisible();
  await expect(rpModal.getByText('2 workflows, 1 3D scene, 1 edit')).toBeVisible();
  await rpModal.getByRole('button', { name: /Save copy…/i }).first().click();
  await expect(rpModal.getByText(/Saved copy/i)).toBeVisible();
  await rpModal.getByRole('button', { name: /^Restore$/i }).first().click();
  await expect(rpModal.getByText(/previous version was saved/i)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(rpModal).toBeHidden();

  // 3. Project Pill popover includes Restore earlier version… & Check project files…
  await page.getByRole('button', { name: /Current project/i }).click();
  const pillMenu = page.getByRole('menu', { name: /Project actions/i });
  await expect(pillMenu.getByRole('menuitem', { name: /Restore earlier version…/i })).toBeVisible();
  await expect(pillMenu.getByRole('menuitem', { name: /Check project files…/i })).toBeVisible();
  await page.keyboard.press('Escape');

  // 4. Dismiss Media Health Bar and toggle Light mode with zero errors
  await healthBar.getByRole('button', { name: /Dismiss/i }).click();
  await expect(healthBar).toBeHidden();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(page.locator('.app.film-ui')).toHaveClass(/\blight\b/);
  expect(errors).toEqual([]);
});
