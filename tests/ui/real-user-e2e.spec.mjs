import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { edit, itemsAt, newCut, redo, undo } from '../../src/cut-model.mjs';

test.use({ channel: 'chrome' });

// Screenshots go in the ignored test-results folder on any computer (never a fixed folder on one PC); E2E_SHOT_DIR overrides.
const SHOT_DIR = process.env.E2E_SHOT_DIR || path.resolve('test-results', 'real-user-e2e');

const PNG_1PX_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const PNG_1PX_URL = `data:image/png;base64,${PNG_1PX_B64}`;

const BRIDGE_SCENE = {
  id: 'bridge-scene-21',
  title: 'Scene 21 — Bridge Chase & Collapse',
  location: 'Suspended glass footbridge',
  style: 'Rain & Neon',
  description: 'Leaked standalone draft from an unrelated session',
  setting: 'exterior',
  characters: [{ name: 'Maya' }],
  props: [{ id: 'bridge-section', kind: 'box', name: 'Bridge Section', x: 0, y: 0, elevation: 18 }],
  shots: [{ id: 'shot-bridge-1', title: 'Bridge Collapse', duration: 4 }],
};

const SAMPLE_SCRIPT = [
  'SCENE 1: Rooftop Beacon',
  'Maya climbs to the relay mast as coastal fog rolls across the steel railing. Tariq checks the battery pack.',
  'MAYA: As you already know, this changes everything!!',
  'TARIQ: Keep your voice down and watch the harbour lights.',
  '',
  'SCENE 2: Flooded Dock',
  'Tariq wades along the timber pier carrying the signal case toward the boat.',
  'TARIQ: I feel so betrayed right now, Maya.',
  'MAYA: Save the lantern and climb aboard before the tide turns.',
].join('\n');

function svgCard(label, bg1, bg2, accent) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs>`
    + `<rect width="320" height="180" fill="url(#g)"/>`
    + `<circle cx="250" cy="52" r="28" fill="${accent}" opacity="0.36"/>`
    + `<rect x="18" y="122" width="284" height="40" rx="8" fill="rgba(8,10,16,0.72)"/>`
    + `<text x="28" y="147" fill="#f0f2f6" font-family="sans-serif" font-size="14" font-weight="700">${label}</text>`
    + `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function trackErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function assertNoHorizontalOverflow(page) {
  const metrics = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  }));
  expect(metrics.scrollW).toBeLessThanOrEqual(metrics.innerW);
}

async function shot(page, filename) {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, filename) });
}

async function installStudioMock(page, options = {}) {
  const {
    seedBridgeOnce = false,
    confirmSaveChoice = 'discard',
    openProjectData = null,
    filmBoard = null,
    hookRaf = false,
  } = options;

  await page.addInitScript(({ seedBridgeOnce, bridgeJson, confirmSaveChoice, openProjectData, filmBoard, pngUrl, hookRaf }) => {
    if (hookRaf) {
      window.__rafCount = 0;
      const origRaf = window.requestAnimationFrame;
      window.requestAnimationFrame = (cb) => {
        window.__rafCount += 1;
        return origRaf(cb);
      };
    }

    const PROJECT_STORE_KEY = '__e2e_mock_projects';
    const readProjectStore = () => {
      try { return JSON.parse(localStorage.getItem(PROJECT_STORE_KEY) || '{}') || {}; }
      catch { return {}; }
    };
    const writeProjectStore = (next) => {
      try { localStorage.setItem(PROJECT_STORE_KEY, JSON.stringify(next)); } catch {}
    };

    if (seedBridgeOnce && !sessionStorage.getItem('__e2e_bridge_seeded')) {
      sessionStorage.setItem('__e2e_bridge_seeded', '1');
      localStorage.setItem('anythingoflow-scene-plan', bridgeJson);
      localStorage.setItem('anythingoflow-scene-file-baseline', bridgeJson);
    }

    window.__e2eConfirmSaveCalls = [];
    window.__projRoot = '';

    const boardState = filmBoard ? JSON.parse(JSON.stringify(filmBoard)) : null;
    let angleSeq = 10;

    const calls = {
      defaultProjectFolder: async () => 'D:/Projects',
      defaultFlowFolder: async () => 'D:/Flows',
      studioFoldersGet: async () => ({ entries: [], values: {}, defaults: {} }),
      recentFiles: async () => ([]),
      recentList: async () => ([]),
      pluginStatus: async () => ({ providers: [] }),
      onlineJobsPending: async () => [],
      h3Licence: async () => ({ agreed: true }),
      sceneSettings: async () => ({ executable: '', outputRoot: 'D:/Scenes' }),
      projectRootSet: async (folder) => {
        window.__projRoot = folder || '';
        return window.__projRoot;
      },
      projectCreate: async (parent, name, json, inside = false) => {
        const clean = String(name || 'My project').replace(/[\\/:*?"<>|]/g, '').trim() || 'My project';
        const base = String(parent || 'D:/Projects').replace(/[\\/]+$/, '');
        const root = inside ? base : `${base}/${clean}`;
        const file = `${root}/${clean}.anythingo`;
        const store = readProjectStore();
        store[file.toLowerCase()] = { file, text: String(json) };
        writeProjectStore(store);
        return file;
      },
      projectSave: async (file, json) => {
        const store = readProjectStore();
        store[String(file).toLowerCase()] = { file, text: String(json) };
        writeProjectStore(store);
        return { file, workflows: [] };
      },
      projectOpenPath: async (file) => {
        const store = readProjectStore();
        const hit = store[String(file || '').toLowerCase()];
        if (hit) return hit;
        if (openProjectData && String(openProjectData.file || '').toLowerCase() === String(file || '').toLowerCase()) {
          return openProjectData;
        }
        return null;
      },
      projectOpen: async () => {
        if (openProjectData) {
          const store = readProjectStore();
          store[String(openProjectData.file || '').toLowerCase()] = openProjectData;
          writeProjectStore(store);
          return openProjectData;
        }
        return null;
      },
      projectDefaultScene: async () => null,
      saveScenePlan: async (json, opts) => opts?.filePath || 'D:/Projects/Harbour Film/scenes/scene-plan.scene',
      confirmSave: async (title, detail) => {
        window.__e2eConfirmSaveCalls.push({ title, detail });
        return confirmSaveChoice;
      },
      filmBoardRead: async (rootDir) => {
        if (boardState) return JSON.parse(JSON.stringify(boardState));
        return {
          root: rootDir || 'D:/Films/Default',
          name: String(rootDir || 'Default').split(/[\\/]/).pop(),
          description: 'Film folder',
          cast: [],
          sets: [],
          scenes: [],
          shots: [],
          notes: {},
          look: {},
          bible: { characters: {}, locations: {} },
        };
      },
      filmBoardUndoState: async () => ({ undo: 0, redo: 0, undoLabel: '', redoLabel: '' }),
      filmBoardSave: async () => true,
      filmBoardPickMedia: async (kind) => (kind === 'image' ? pngUrl : ''),
      filmBoardUpdateDetails: async (change) => {
        if (!boardState) return null;
        if (Object.hasOwn(change || {}, 'description')) {
          boardState.description = String(change.description || '');
        }
        if (change?.locationAngle) {
          const la = change.locationAngle;
          const loc = (boardState.sets || []).find((s) => s.key === la.key);
          if (loc) {
            loc.angles ||= [];
            if (la.action === 'add') {
              angleSeq += 1;
              loc.angles.push({ id: la.angleId || `angle-${angleSeq}`, label: la.label, image: la.image || '' });
            } else if (la.action === 'rename') {
              const target = loc.angles.find((a) => a.id === la.angleId);
              if (target) target.label = la.label;
            } else if (la.action === 'setImage') {
              const target = loc.angles.find((a) => a.id === la.angleId);
              if (target) target.image = la.image || '';
            } else if (la.action === 'remove') {
              loc.angles = loc.angles.filter((a) => a.id !== la.angleId);
            }
          }
        }
        if (change?.sceneContinuity && Array.isArray(boardState.scenes)) {
          const sc = boardState.scenes.find((s) => String(s.scene) === String(change.sceneContinuity.sceneId));
          if (sc) {
            sc.setting = { ...(sc.setting || {}), light: change.sceneContinuity.lighting || '', toneLock: !!change.sceneContinuity.toneLock };
            sc.continuity = { ...(sc.continuity || {}), cast: change.sceneContinuity.cast || {}, props: change.sceneContinuity.props || {} };
          }
        }
        return JSON.parse(JSON.stringify(boardState));
      },
      videoBreakdownPick: async () => 'D:/ref/chase-reference.mp4',
      videoBreakdownRun: async ({ file, threshold }) => ({
        fileName: String(file || '').split(/[\\/]/).pop() || 'chase-reference.mp4',
        shotCount: 4,
        duration: 9.2,
        avgShotSec: 2.3,
        minShotSec: 1.4,
        maxShotSec: 3.6,
        paceLabel: threshold <= 0.25 ? 'Fast action cut' : 'Brisk pacing',
        shots: [
          { label: 'Shot 1', start: 0, end: 2.1, length: 2.1 },
          { label: 'Shot 2', start: 2.1, end: 3.5, length: 1.4 },
          { label: 'Shot 3', start: 3.5, end: 7.1, length: 3.6 },
          { label: 'Shot 4', start: 7.1, end: 9.2, length: 2.1 },
        ],
        contactSheet: '',
        contactSheetUrl: pngUrl,
        file,
      }),
      soundLibrary: async () => ({ folder: 'D:/Sounds', items: [] }),
      filmSoundRead: async () => ({ revision: 1, pictureSound: true, assets: [], cues: [] }),
      filmStudioAssets: async () => null,
      mediaHealthScan: async () => null,
      cutRun: async (tool, args) => window.__e2eCutRun(tool, args || {}),
    };

    window.desktop = new Proxy(calls, {
      get: (target, key) => {
        if (key in target) return target[key];
        if (typeof key === 'string' && /^on[A-Z]/.test(key)) return () => () => {};
        return async () => null;
      },
    });
  }, {
    seedBridgeOnce,
    bridgeJson: JSON.stringify(BRIDGE_SCENE),
    confirmSaveChoice,
    openProjectData,
    filmBoard,
    pngUrl: PNG_1PX_URL,
    hookRaf,
  });
}

test('Journey 1: close/reopen project isolation, Bridge Scene recovery, and dirty standalone New scene discard', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await installStudioMock(page, { seedBridgeOnce: true, confirmSaveChoice: 'discard' });

  await page.goto('/');
  await page.waitForSelector('.app-shell-header');
  await assertNoHorizontalOverflow(page);

  expect(await page.evaluate(() => localStorage.getItem('anythingoflow-autosave-enabled'))).toBeNull();

  // 1A: Open 3D Studio -> verify recovery banner -> Start empty scene -> reload -> Bridge Scene stays gone
  const nav = page.getByRole('navigation', { name: 'Workspaces' });
  await nav.getByRole('button', { name: '3D Studio', exact: true }).click();
  const studio = page.locator('.scene-studio.ss2');
  await expect(studio.locator('.ss-viewport canvas')).toBeVisible();

  const recoveryBanner = studio.locator('.ss-recovery-banner');
  await expect(recoveryBanner).toBeVisible();
  await expect(recoveryBanner).toContainText('Scene 21 — Bridge Chase & Collapse');
  await shot(page, 'j1-recovery-banner-dark.png');

  await recoveryBanner.getByRole('button', { name: 'Start empty scene' }).click();
  await expect(recoveryBanner).toBeHidden();
  await expect(studio.locator('.ss-workspace-side')).not.toContainText('Scene 21');
  await expect(studio.locator('.ss-status-pill')).toHaveText('Saved');
  expect(await page.evaluate(() => [
    localStorage.getItem('anythingoflow-scene-plan'),
    localStorage.getItem('anythingoflow-scene-file-baseline'),
  ])).toEqual([null, null]);

  await page.reload();
  await page.waitForSelector('.app-shell-header');
  await nav.getByRole('button', { name: '3D Studio', exact: true }).click();
  await expect(studio.locator('.ss-viewport canvas')).toBeVisible();
  await expect(studio.locator('.ss-workspace-side')).not.toContainText('Scene 21');
  expect(await page.evaluate(() => [
    localStorage.getItem('anythingoflow-scene-plan'),
    localStorage.getItem('anythingoflow-scene-file-baseline'),
  ])).toEqual([null, null]);

  // 1B: Re-seed Bridge Scene -> New project... -> "Harbour Film" -> reload (auto-save off!) -> Harbour Film persists without Bridge Scene
  await page.evaluate((bridgeJson) => {
    localStorage.setItem('anythingoflow-scene-plan', bridgeJson);
    localStorage.setItem('anythingoflow-scene-file-baseline', bridgeJson);
  }, JSON.stringify(BRIDGE_SCENE));

  const pill = page.locator('.project-pill');
  await expect(pill).toContainText('Untitled project');
  await pill.click();
  await page.getByRole('menuitem', { name: 'New project…' }).click();

  const newProjForm = page.getByRole('form', { name: 'New project' });
  await expect(newProjForm).toBeVisible();
  await newProjForm.getByLabel('Project name').fill('Harbour Film');
  await newProjForm.getByRole('button', { name: 'Create project' }).click();
  await expect(newProjForm).toBeHidden();

  await expect(pill).toContainText('Harbour Film');
  await expect(pill).not.toHaveClass(/\bdirty\b/);
  await expect(studio.locator('.ss-workspace-side')).toContainText('Harbour Film — 3D Scene');
  await expect(studio.locator('.ss-workspace-side')).not.toContainText('Scene 21');
  await expect(studio.locator('.ss-status-pill')).toHaveText('Saved');
  await assertNoHorizontalOverflow(page);
  await shot(page, 'j1-harbour-film-dark.png');

  expect(await page.evaluate(() => localStorage.getItem('anythingoflow-autosave-enabled'))).toBeNull();
  await page.reload();
  await page.waitForSelector('.app-shell-header');
  await expect(pill).toContainText('Harbour Film');

  await nav.getByRole('button', { name: '3D Studio', exact: true }).click();
  await expect(studio.locator('.ss-viewport canvas')).toBeVisible();
  await expect(studio.locator('.ss-workspace-side')).toContainText('Harbour Film — 3D Scene');
  await expect(studio.locator('.ss-workspace-side')).not.toContainText('Scene 21');
  await expect(studio.locator('.ss-status-pill')).toHaveText('Saved');

  // 1C: Dirty standalone scene -> New scene -> discard -> clean 'Saved' state across reload
  await page.evaluate(() => {
    localStorage.removeItem('flows-open-project');
    localStorage.removeItem('anythingoflow-scene-plan');
    localStorage.removeItem('anythingoflow-scene-file-baseline');
  });
  await page.reload();
  await page.waitForSelector('.app-shell-header');
  await expect(pill).toContainText('Untitled project');

  await page.getByRole('button', { name: 'Create 3D scene' }).click();
  await expect(studio.locator('.ss-viewport canvas')).toBeVisible();
  await expect(studio.locator('.ss-status-pill')).toHaveText('Saved');

  await studio.locator('.ss-add-tools').getByRole('button', { name: '+ Box' }).click();
  await expect(studio.locator('.ss-object-list .ss-object-row')).toHaveCount(1);
  await expect(studio.locator('.ss-status-pill')).toHaveText('Unsaved changes');

  await studio.getByRole('button', { name: 'New scene', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__e2eConfirmSaveCalls.length)).toBeGreaterThan(0);
  await expect(studio.locator('.ss-object-list .ss-object-row')).toHaveCount(0);
  await expect(studio.locator('.ss-status-pill')).toHaveText('Saved');
  expect(await page.evaluate(() => [
    localStorage.getItem('anythingoflow-scene-plan'),
    localStorage.getItem('anythingoflow-scene-file-baseline'),
  ])).toEqual([null, null]);

  await page.reload();
  await page.waitForSelector('.app-shell-header');
  await page.getByRole('button', { name: 'Create 3D scene' }).click();
  await expect(studio.locator('.ss-viewport canvas')).toBeVisible();
  await expect(studio.locator('.ss-object-list .ss-object-row')).toHaveCount(0);
  await expect(studio.locator('.ss-status-pill')).toHaveText('Saved');
  await assertNoHorizontalOverflow(page);

  expect(errors).toEqual([]);
});

test('Journey 2: real-user 3D viewport controls, gizmos, orbit/pan/zoom, axis buttons, camera match, shortcuts, and idle RAF', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await installStudioMock(page, { hookRaf: true });

  await page.goto('/');
  await page.waitForSelector('.app-shell-header');
  await page.getByRole('button', { name: 'Create 3D scene' }).click();

  const studio = page.locator('.scene-studio.ss2');
  const canvas = studio.locator('.ss-viewport canvas');
  await expect(canvas).toBeVisible();

  // Add + Box and + Wall
  await studio.locator('.ss-add-tools').getByRole('button', { name: '+ Box' }).click();
  await studio.locator('.ss-add-tools').getByRole('button', { name: '+ Wall' }).click();
  const objRows = studio.locator('.ss-object-list .ss-object-row');
  await expect(objRows).toHaveCount(2);

  // Verify toolbars fit completely inside 1280px with zero horizontal overflow
  const fit = await page.evaluate(() => {
    const selectors = [
      '.scene-studio.ss2 .ss-viewport-toolbar button',
      '.scene-studio.ss2 .ss-add-tools button',
      '.scene-studio.ss2 .ss-stage-navigation button',
      '.scene-studio.ss2 .ss-stage-navigation select',
    ];
    const rects = selectors.flatMap((sel) => [...document.querySelectorAll(sel)].map((el) => ({
      sel,
      text: el.textContent?.trim() || el.getAttribute('aria-label') || '',
      right: el.getBoundingClientRect().right,
      left: el.getBoundingClientRect().left,
    })));
    return {
      vw: window.innerWidth,
      scrollW: document.documentElement.scrollWidth,
      clipped: rects.filter((r) => r.right > window.innerWidth + 1 || r.left < -1),
      toolbarCount: document.querySelectorAll('.scene-studio.ss2 .ss-viewport-toolbar button').length,
    };
  });
  expect(fit.toolbarCount).toBeGreaterThanOrEqual(13);
  expect(fit.clipped).toEqual([]);
  expect(fit.scrollW).toBeLessThanOrEqual(fit.vw);

  // Transform tools (Select, Move, Rotate, Scale, Snap)
  const toolGroup = studio.getByRole('group', { name: 'Transform tool' });
  const selectBtn = toolGroup.getByRole('button', { name: 'Select' });
  const moveBtn = toolGroup.getByRole('button', { name: 'Move' });
  const rotateBtn = toolGroup.getByRole('button', { name: 'Rotate' });
  const scaleBtn = toolGroup.getByRole('button', { name: 'Scale' });
  const snapBtn = studio.getByRole('button', { name: 'Snap transform' });

  await expect(selectBtn).toHaveAttribute('aria-pressed', 'true');
  await moveBtn.click();
  await expect(moveBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(selectBtn).toHaveAttribute('aria-pressed', 'false');
  await shot(page, 'j2-3d-viewport-dark.png');

  await rotateBtn.click();
  await expect(rotateBtn).toHaveAttribute('aria-pressed', 'true');
  await scaleBtn.click();
  await expect(scaleBtn).toHaveAttribute('aria-pressed', 'true');
  await selectBtn.click();
  await expect(selectBtn).toHaveAttribute('aria-pressed', 'true');

  await expect(snapBtn).toHaveAttribute('aria-pressed', 'false');
  await snapBtn.click();
  await expect(snapBtn).toHaveAttribute('aria-pressed', 'true');

  // X / Y / Z axis buttons & +/- zoom buttons
  const axes = studio.getByRole('group', { name: 'World axes' });
  const orientationSelect = studio.getByLabel('Editor orientation');
  await axes.getByRole('button', { name: 'X — Side view' }).click();
  await expect(orientationSelect).toHaveValue('side');
  await expect(axes.getByRole('button', { name: 'X — Side view' })).toHaveAttribute('aria-pressed', 'true');

  await axes.getByRole('button', { name: 'Z — Front view' }).click();
  await expect(orientationSelect).toHaveValue('front');

  await axes.getByRole('button', { name: 'Y — Top view' }).click();
  await expect(orientationSelect).toHaveValue('top');

  await axes.getByRole('button', { name: 'Zoom out (-)' }).click();
  await axes.getByRole('button', { name: 'Zoom in (+)' }).click();

  // Orbit left-drag (must switch orientation back from 'top' to 'perspective'), right-drag pan, wheel zoom
  const box = await canvas.boundingBox();
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.5;
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'left' });
  await page.mouse.move(cx + 80, cy + 45, { steps: 6 });
  await page.mouse.up({ button: 'left' });
  await expect(orientationSelect).toHaveValue('perspective');

  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(cx - 50, cy + 30, { steps: 5 });
  await page.mouse.up({ button: 'right' });

  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -180);
  await page.mouse.wheel(0, 120);

  // Focus selected, Frame scene, Reset
  const navBar = studio.getByLabel('Editor view controls');
  await navBar.getByRole('button', { name: 'Focus selected' }).click();
  await navBar.getByRole('button', { name: 'Frame scene' }).click();
  await navBar.getByRole('button', { name: 'Reset editor view' }).click();
  await expect(orientationSelect).toHaveValue('perspective');

  // Create camera from view -> assign camera to shot -> Match camera
  const matchBtn = navBar.getByRole('button', { name: 'Match camera' });
  await expect(matchBtn).toBeDisabled();
  await navBar.getByRole('button', { name: 'Create camera from view' }).click();
  const assignSelect = studio.getByLabel('Camera assigned to shot');
  await expect(assignSelect).toBeVisible();
  const camOptValue = await assignSelect.evaluate((sel) => sel.options[1]?.value || '');
  expect(camOptValue).toBeTruthy();
  await assignSelect.selectOption(camOptValue);
  await expect(matchBtn).toBeEnabled();

  await axes.getByRole('button', { name: 'X — Side view' }).click();
  await matchBtn.click();
  await expect(studio.locator('.ss-status-pill')).toHaveText('Unsaved changes');

  // Keyboard shortcuts (G/R/T/F/Arrows/Delete + Undo toast)
  await canvas.click({ position: { x: Math.round(box.width * 0.2), y: Math.round(box.height * 0.2) } });
  await page.keyboard.press('g');
  await expect(moveBtn).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('r');
  await expect(rotateBtn).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('t');
  await expect(scaleBtn).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('f');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('Delete');

  await expect(objRows).toHaveCount(1);
  const undoToast = studio.locator('.ss-undo-toast');
  await expect(undoToast).toBeVisible();
  await undoToast.getByRole('button', { name: 'Undo' }).click();
  await expect(objRows).toHaveCount(2);

  // Switch to Light mode at 1280x720 and verify zero overflow + screenshot, then switch back to Dark
  await page.locator('.settings-btn').click();
  await page.getByRole('button', { name: /^Light$/i }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await expect(page.locator('.app')).toHaveClass(/\blight\b/);
  await assertNoHorizontalOverflow(page);
  await shot(page, 'j2-3d-viewport-light.png');

  await page.locator('.settings-btn').click();
  await page.getByRole('button', { name: /^Dark$/i }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // Verify idle RAF count <= 4 over 800ms after interacting
  await page.waitForTimeout(450);
  await page.evaluate(() => { window.__rafCount = 0; });
  await page.waitForTimeout(800);
  const idleRafs = await page.evaluate(() => window.__rafCount);
  expect(idleRafs).toBeLessThanOrEqual(4);

  expect(errors).toEqual([]);
});

test('Journey 3: Full Studio commercial client walkthrough across all workspaces in Dark and Light modes at 1280x720', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });

  const filmRoot = 'D:/Films/HarborRelay';
  const shots = [
    {
      id: '1.1',
      scene: '1',
      number: '1.1',
      title: 'Dockside face-off',
      duration: 4,
      camera: 'From behind',
      location: 'Timber Pier',
      characters: 'Maya',
      action: 'Maya smiles straight into the camera as waves hit the dock.',
      lines: [{ speaker: 'Stranger', screen: 'on screen', line: 'Turn the beacon off now.' }],
      speakers: ['Stranger'],
      videoModel: 'h3',
      otherStills: [],
      takes: [],
      audio: [],
      steps: {},
      stage: 'story',
    },
    {
      id: '1.2',
      scene: '1',
      number: '1.2',
      title: 'Lantern warning',
      duration: 4,
      camera: 'Medium close',
      location: 'Timber Pier',
      characters: 'Maya, Tariq',
      action: 'Tariq stops 3 meters from the boat mooring.',
      lines: [{ speaker: 'Maya', screen: 'on screen', line: 'Stay by the railing.' }],
      speakers: ['Maya'],
      videoModel: 'h3',
      otherStills: [],
      takes: [],
      audio: [],
      steps: {},
      stage: 'story',
    },
  ];

  const filmBoard = {
    name: 'Harbor Relay',
    root: filmRoot,
    shape: 'wide',
    description: SAMPLE_SCRIPT,
    makers: { h3: 'on', image: 'auto', video: 'h3' },
    cast: [
      { key: 'maya', name: 'Maya', description: 'Signal engineer', image: PNG_1PX_URL, scenes: ['1', '2'], voice: { status: 'picked' } },
      { key: 'tariq', name: 'Tariq', description: 'Harbour pilot', image: PNG_1PX_URL, scenes: ['1', '2'], voice: { status: 'picked' } },
    ],
    sets: [
      {
        key: 'pier',
        name: 'Timber Pier',
        description: 'Wet cedar deck and sodium lamps along the quay.',
        lighting: 'Blue-hour drizzle with warm dock amber.',
        notes: 'Keep pilings visible on reverse angles.',
        image: svgCard('Timber Pier', '#18243a', '#0c111b', '#e6b84c'),
        model: '',
        scenes: ['1', '2'],
        angles: [{ id: 'rev-1', label: 'Reverse Angle', image: svgCard('Reverse Angle', '#1c2f36', '#0d151b', '#5eead4') }],
      },
    ],
    scenes: [
      { scene: '1', title: 'Rooftop Beacon', total: 2, seconds: 8, pictures: [], setting: { light: 'Blue-hour drizzle' } },
      { scene: '2', title: 'Flooded Dock', total: 0, seconds: 0, pictures: [], setting: { light: 'Sodium amber' } },
    ],
    shots,
    problems: [],
    counts: {},
    steps: {},
    look: { file: `${filmRoot}/01-story/look.json`, style: 'Coastal chiaroscuro' },
    bible: { characters: {}, locations: {} },
  };

  const openProjectData = {
    file: `${filmRoot}/HarborRelay.anythingo`,
    text: JSON.stringify({
      app: 'AnythingO Studio',
      kind: 'project',
      version: 1,
      name: 'Harbor Relay',
      film: 'HarborRelay.films',
      active: 0,
      workflows: [{ name: 'Main flow', nodes: [], edges: [] }],
    }),
  };

  const cuts = new Map();
  let cutClock = 1000;
  let lastCutFile = '';
  const fileOf = (ref) => (String(ref).includes('/') ? ref : `${filmRoot}/07-export/${ref}.cut.json`);
  const saveCut = (file, data) => { lastCutFile = file; cuts.set(file, { data, changed: ++cutClock }); };
  const cutName = (file) => file.split('/').pop().replace(/\.cut\.json$/, '');
  const mediaInfo = (p) => {
    if (/\.wav$/i.test(p)) return { seconds: 3.0, audio: true, video: false, still: false };
    if (/\.png$/i.test(p)) return { seconds: 4.0, audio: false, video: true, still: true };
    return { seconds: 4.0, audio: true, video: true, still: false };
  };
  const mediaFor = (cmd) => {
    const collect = (c) => (c.command === 'batch' ? c.commands.flatMap(collect) : c.clips ? c.clips.map((x) => x.path) : c.path ? [c.path] : []);
    return Object.fromEntries(collect(cmd).map((p) => [p, mediaInfo(p)]));
  };
  const cutTools = {
    cut_film: () => ({ root: filmRoot, name: 'Harbor', shots: [], shape: 'wide', music: '' }),
    cut_list: () => ({ cuts: [...cuts.entries()].map(([file, c]) => ({ cut: cutName(file), file, size: `${c.data.size.w}x${c.data.size.h}`, changed: new Date(c.changed).toISOString() })) }),
    cut_new: (a) => { const file = fileOf(a.name); saveCut(file, newCut({})); return { cut: a.name, file }; },
    cut_from_stills: (a) => {
      const made = cutTools.cut_new({ name: a.name || 'Harbor-stills' });
      const stillClips = [
        { path: 'https://studio.local/03-stills/shot-1-1.png', length: 3.4, fit: { mode: 'custom', x: 0.5, y: 0.5, zoom: 1, end: { x: 0.5, y: 0.5, zoom: 1.12 } } },
        { path: 'https://studio.local/03-stills/shot-1-2.png', length: 3.4, fit: { mode: 'custom', x: 0.5, y: 0.5, zoom: 1.12, end: { x: 0.5, y: 0.5, zoom: 1 } } },
      ];
      cutTools.cut_edit({ cut: made.file, edit: { command: 'addSequence', lane: 'video', clips: stillClips } });
      const vidItems = cuts.get(made.file).data.lanes.find((l) => l.id === 'video').items;
      cutTools.cut_edit({
        cut: made.file,
        edit: {
          command: 'batch',
          commands: [
            { command: 'addItem', lane: 'dialogue', start: 0, length: 3.0, path: `${filmRoot}/05-voice/maya-1.wav`, follows: vidItems[0].id },
            { command: 'addItem', lane: 'dialogue', start: 3.4, length: 3.0, path: `${filmRoot}/05-voice/tariq-2.wav`, follows: vidItems[1].id },
          ],
        },
      });
      return { ...made, missing: [], note: 'Every still is in, in board order. The spoken lines of 2 shots are on the dialogue lane.' };
    },
    cut_audible_spans: (a) => {
      const file = fileOf(a.cut || lastCutFile);
      const cut = cuts.get(file).data;
      const dialogue = cut.lanes.find((l) => l.id === 'dialogue')?.items || [];
      const spans = Object.fromEntries(dialogue.map((item) => [
        item.id,
        { start: 0.45, end: 2.35, duration: 1.9, totalSeconds: 3.0, trimmedLead: 0.45, trimmedTail: 0.65, silent: false },
      ]));
      return { spans };
    },
    cut_get: (a) => { const file = fileOf(a.cut); lastCutFile = file; const c = cuts.get(file); return { cut: cutName(file), file, data: structuredClone(c.data), changed: c.changed }; },
    cut_changed: (a) => ({ changed: cuts.get(fileOf(a.cut))?.changed || 0 }),
    cut_edit: (a) => { const file = fileOf(a.cut); const placed = []; saveCut(file, edit(cuts.get(file).data, a.edit, { media: mediaFor(a.edit), placed }).cut); return { done: true, placed }; },
    cut_undo: (a) => { const file = fileOf(a.cut); saveCut(file, undo(cuts.get(file).data).cut); return {}; },
    cut_redo: (a) => { const file = fileOf(a.cut); saveCut(file, redo(cuts.get(file).data).cut); return {}; },
    cut_wave: () => ({ seconds: 3, peaks: Array.from({ length: 150 }, (_, i) => 0.25 + 0.4 * Math.abs(Math.sin(i / 5))) }),
    cut_strip: () => ({ seconds: 4, frames: 4, image: PNG_1PX_B64 }),
    cut_frame: (a) => {
      const cut = cuts.get(fileOf(a.cut || lastCutFile))?.data;
      if (cut) itemsAt(cut, a.time || 0);
      return { mimeType: 'image/png', image: PNG_1PX_B64 };
    },
  };

  await page.route('https://studio.local/**', async (route) => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#23344d"/></svg>';
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg });
  });

  await page.exposeFunction('__e2eCutRun', async (tool, args) => {
    if (!cutTools[tool]) return {};
    return structuredClone(await cutTools[tool](args || {}));
  });

  await installStudioMock(page, { openProjectData, filmBoard });
  await page.goto('/');
  await page.waitForSelector('.app-shell-header');
  const nav = page.getByRole('navigation', { name: 'Workspaces' });

  // Open rich film project via Project Pill -> Open project…
  const pill = page.locator('.project-pill');
  await pill.click();
  await page.getByRole('menuitem', { name: 'Open project…' }).click();
  await expect(pill).toContainText('Harbor Relay');

  // 1. Make
  await nav.getByRole('button', { name: 'Make', exact: true }).click();
  await expect(page.getByRole('heading', { name: /What do you want to make/i })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create 3D scene' })).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await shot(page, 'j3-make-dark.png');

  // 2. Steps
  await nav.getByRole('button', { name: 'Steps', exact: true }).click();
  await expect(page.locator('.react-flow')).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Search steps' })).toBeVisible();
  await assertNoHorizontalOverflow(page);

  // 3. Image & Video (toggle Image / Video)
  await nav.getByRole('button', { name: 'Image & Video', exact: true }).click();
  const peDialog = page.locator('.picture-editor');
  await expect(peDialog).toBeVisible();
  const imgTab = peDialog.getByRole('tab', { name: 'Image', exact: true });
  const vidTab = peDialog.getByRole('tab', { name: 'Video', exact: true });
  await expect(imgTab).toHaveAttribute('aria-selected', 'true');
  await expect(peDialog.locator('.pe-drop')).toBeVisible();
  await vidTab.click();
  await expect(vidTab).toHaveAttribute('aria-selected', 'true');
  await expect(peDialog.locator('.pe-video-start')).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await imgTab.click();
  await expect(imgTab).toHaveAttribute('aria-selected', 'true');

  // 4. Films (Story Tools + VideoBreakdownModal, Multi-Angle Location Editor, PreflightBanner, and ContinuityMatrixPanel)
  await nav.getByRole('button', { name: 'Films', exact: true }).click();
  const filmTabs = page.locator('.movie-page .movie-tabs');
  await expect(filmTabs).toBeVisible();

  await filmTabs.getByRole('tab', { name: 'Story', exact: true }).click();
  const storyTools = page.locator('.story-tools-panel');
  await expect(storyTools).toBeVisible();
  await storyTools.locator('summary').click();
  await storyTools.getByRole('button', { name: 'Index long script' }).click();
  await expect(storyTools.locator('.story-tools-index-results')).toContainText('2 sections');
  await storyTools.getByRole('button', { name: 'Check natural dialogue' }).click();
  await expect(storyTools.locator('.story-tools-dialogue-results')).toContainText('exposition-filler');

  await storyTools.getByRole('button', { name: 'Reference video breakdown' }).click();
  const breakdownModal = page.getByRole('dialog', { name: 'Reference video pacing breakdown' });
  await expect(breakdownModal).toBeVisible();
  await breakdownModal.getByRole('button', { name: /Pick video/i }).click();
  await breakdownModal.getByRole('button', { name: 'Run breakdown' }).click();
  await expect(breakdownModal.locator('.video-breakdown-summary')).toContainText('Brisk pacing');
  await expect(breakdownModal.locator('.video-breakdown-table tbody tr')).toHaveCount(4);
  await breakdownModal.getByRole('button', { name: 'Send to Story' }).click();
  await expect(breakdownModal.locator('.video-breakdown-status')).toContainText('Sent pacing brief to Story.');
  await breakdownModal.getByRole('button', { name: 'Done' }).click();
  await expect(breakdownModal).toBeHidden();
  await assertNoHorizontalOverflow(page);

  await filmTabs.getByRole('tab', { name: 'Locations', exact: true }).click();
  const anglesEditor = page.locator('.location-angles-editor').first();
  await expect(anglesEditor).toBeVisible();
  await expect(anglesEditor).toContainText('1 / 12');
  await anglesEditor.getByLabel('Custom angle label').fill('Close Detail');
  await anglesEditor.getByRole('button', { name: 'Add angle' }).click();
  await expect(anglesEditor).toContainText('2 / 12');
  await anglesEditor.locator('.location-angle-row').nth(1).getByRole('button', { name: 'Remove' }).click();
  await expect(anglesEditor).toContainText('1 / 12');
  await assertNoHorizontalOverflow(page);

  await filmTabs.getByRole('tab', { name: 'Storyboard', exact: true }).click();
  const preflight = page.locator('.preflight-banner');
  await expect(preflight).toBeVisible();
  await expect(preflight).toContainText('Needs attention before rendering');
  await expect(preflight.locator('.preflight-badge.is-error')).toBeVisible();
  await expect(preflight.locator('.preflight-badge.is-warn')).toBeVisible();
  await preflight.locator('.preflight-shot-link').first().click();
  await expect(page.locator('.shot-drawer')).toBeVisible();
  await page.locator('.shot-drawer').getByRole('button', { name: 'Back to the storyboard' }).click();
  await expect(page.locator('.shot-drawer')).toBeHidden();
  await assertNoHorizontalOverflow(page);
  await shot(page, 'j3-films-storyboard-dark.png');

  // Continuity tab (verify ContinuityMatrixPanel renders cleanly with zero .filter crash)
  await filmTabs.getByRole('tab', { name: 'Continuity', exact: true }).click();
  await expect(filmTabs.getByRole('tab', { name: 'Continuity', exact: true })).toHaveAttribute('aria-selected', 'true');
  const continuityPanel = page.locator('.w4-continuity');
  await expect(continuityPanel).toBeVisible();
  await expect(continuityPanel).toContainText('Scene');
  await page.waitForTimeout(300);
  await assertNoHorizontalOverflow(page);
  await shot(page, 'j3-films-continuity-dark.png');

  // 5. Sound
  await nav.getByRole('button', { name: 'Sound', exact: true }).click();
  const soundTabs = page.getByRole('tablist', { name: 'Sound tools' });
  await expect(soundTabs).toBeVisible();
  await soundTabs.getByRole('tab', { name: 'Voice', exact: true }).click();
  await expect(soundTabs.getByRole('tab', { name: 'Voice', exact: true })).toHaveAttribute('aria-selected', 'true');
  await soundTabs.getByRole('tab', { name: 'Film sound', exact: true }).click();
  await expect(page.locator('.film-sound-page')).toBeVisible();
  await assertNoHorizontalOverflow(page);

  // 6. Editor (Studio Cut + Narrated Stills + J/L-cut Tighten dialogue + Undo)
  await nav.getByRole('button', { name: 'Editor', exact: true }).click();
  await expect(page.locator('.cut-editor')).toBeVisible();
  await page.getByRole('button', { name: 'From stills', exact: true }).click();
  await expect(page.locator('.cut-lane.video .cut-item')).toHaveCount(2);
  await expect(page.locator('.cut-lane.dialogue .cut-item')).toHaveCount(2);
  await page.getByRole('button', { name: 'Tighten dialogue', exact: true }).click();
  await expect(page.locator('.cut-editor .movie-message')).toContainText('Tightened dialogue');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await assertNoHorizontalOverflow(page);
  await shot(page, 'j3-editor-dark.png');

  // 7. Settings (Dark <-> Light mode)
  await page.locator('.settings-btn').click();
  await page.getByRole('button', { name: /^Light$/i }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await expect(page.locator('.app')).toHaveClass(/\blight\b/);
  await assertNoHorizontalOverflow(page);
  await shot(page, 'j3-editor-light.png');

  await nav.getByRole('button', { name: 'Films', exact: true }).click();
  await expect(page.locator('.w4-continuity')).toBeVisible();
  await page.waitForTimeout(300);
  await assertNoHorizontalOverflow(page);
  await shot(page, 'j3-films-continuity-light.png');

  await page.locator('.settings-btn').click();
  await page.getByRole('button', { name: /^Dark$/i }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await expect(page.locator('.app')).toHaveClass(/\bdark\b/);
  await assertNoHorizontalOverflow(page);

  expect(errors).toEqual([]);
});
