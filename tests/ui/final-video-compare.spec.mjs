import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ffmpegPath = require('ffmpeg-static');

test.use({ channel: 'chrome' });

let finalMp4Bytes = null;
let previewMp4Bytes = null;
let tmpDir = '';

test.beforeAll(() => {
  tmpDir = mkdtempSync(path.join(tmpdir(), 'flows-final-compare-'));
  const finalPath = path.join(tmpDir, 'final.mp4');
  const previewPath = path.join(tmpDir, 'preview.mp4');
  execFileSync(ffmpegPath, [
    '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=3.04',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', finalPath,
  ], { windowsHide: true });
  execFileSync(ffmpegPath, [
    '-y', '-f', 'lavfi', '-i', 'color=c=#1e3a5f:size=320x180:rate=24:duration=3.04',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', previewPath,
  ], { windowsHide: true });
  finalMp4Bytes = readFileSync(finalPath);
  previewMp4Bytes = readFileSync(previewPath);
});

test.afterAll(() => {
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

function boxesOverlap(a, b, margin = 0) {
  return !(
    a.x + a.width + margin <= b.x
    || b.x + b.width + margin <= a.x
    || a.y + a.height + margin <= b.y
    || b.y + b.height + margin <= a.y
  );
}

test('loads .scene envelope, renders 2D Stage Radar + non-overlapping Base+3D & Add-shot layout, and drives Final Video + 3D+Final compare views', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  await page.route('**/mock-media/**', (route) => {
    const url = route.request().url();
    const body = /preview|motion|depth/i.test(url) ? previewMp4Bytes : finalMp4Bytes;
    return route.fulfill({
      status: 200,
      headers: {
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(body.length),
      },
      body,
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });

  const wrappedScene = {
    app: 'AnythingO Studio',
    kind: 'scene',
    name: 'Rooftop Leap Envelope',
    data: {
      id: 'rooftop-envelope-scene',
      title: 'Rooftop Leap',
      fps: 24,
      setting: 'exterior',
      characters: [{ name: 'Courier' }],
      props: [{ id: 'ac-unit', kind: 'box', name: 'AC Unit', x: 1.5, y: 0.5 }],
      shots: [{ id: 's1', title: 'Leap', duration: 3.0416666666666665, action: 'Courier sprints across rooftop.' }],
    },
  };

  await page.addInitScript((envelope) => {
    const initialEmpty = {
      id: 'initial-empty',
      title: 'Empty start',
      characters: [{ name: 'Alex' }],
      shots: [{ id: 'init-1', title: 'Opening', duration: 2 }],
    };
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify(initialEmpty));

    const projectRoot = 'C:\\Projects\\RooftopLeap';
    const resultDir = 'C:\\Projects\\RooftopLeap\\threejs_render';
    const takesList = [
      {
        id: 'take-final-1',
        name: '06_final_threejs_h3_1080p.mp4',
        label: 'H3 Final Take 1',
        path: `${projectRoot}\\takes\\06_final_threejs_h3_1080p.mp4`,
        folder: `${projectRoot}\\takes`,
        kind: 'final',
        size: 1850000,
        mtimeMs: Date.now(),
        shotIndex: 0,
      },
      {
        id: 'take-preview-1',
        name: 'shot-01-motion.mp4',
        label: 'Shot 1 Three.js Preview',
        path: `${resultDir}\\shot-01-motion.mp4`,
        folder: resultDir,
        kind: 'preview',
        size: 420000,
        mtimeMs: Date.now() - 1000,
        shotIndex: 0,
      },
      {
        id: 'take-depth-1',
        name: 'shot-01-depth.mp4',
        label: 'Shot 1 Z-Depth Pass',
        path: `${resultDir}\\shot-01-depth.mp4`,
        folder: resultDir,
        kind: 'depth',
        size: 380000,
        mtimeMs: Date.now() - 2000,
        shotIndex: 0,
      },
    ];

    window.__externalOpened = [];
    window.__shownFolders = [];

    const api = {
      sceneSettings: async () => ({ executable: '', outputRoot: resultDir }),
      pluginStatus: async () => ({ providers: [] }),
      openScenePlan: async () => ({
        file: `${projectRoot}\\scenes\\Rooftop Leap.scene`,
        text: JSON.stringify(envelope),
      }),
      projectListTakes: async () => ({
        ok: true,
        takes: takesList.map((t) => ({
          ...t,
          url: `${window.location.origin}/mock-media/${encodeURIComponent(t.name)}`,
        })),
      }),
      mediaFileUrl: (p) => `${window.location.origin}/mock-media/${encodeURIComponent(String(p || '').split(/[\\/]/).pop())}`,
      openFile: async (p) => { window.__externalOpened.push(p); return ''; },
      showItemInFolder: async (p) => { window.__shownFolders.push(p); return ''; },
      showFolder: async (p) => { window.__shownFolders.push(p); return ''; },
      saveScenePlan: async () => `${projectRoot}\\scenes\\Rooftop Leap.scene`,
    };
    window.desktop = new Proxy(api, {
      get: (target, key) => (
        key in target
          ? target[key]
          : typeof key === 'string' && /^on[A-Z]/.test(key)
            ? () => () => {}
            : async () => null
      ),
    });
  }, wrappedScene);

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  const studio = page.locator('.scene-studio');

  // 1. Load wrapped .scene { kind: 'scene', data: ... } envelope cleanly without failing.
  await studio.getByRole('button', { name: 'Open plan', exact: true }).click();
  await expect(studio.locator('.scene-error')).toHaveCount(0);
  await expect(studio.locator('.ss-head .ss-title strong')).toHaveText('Rooftop Leap');
  await expect(studio.locator('.ss-workspace-side')).toContainText('1 characters · 1 shots');
  await expect(studio.locator('.ss-workspace-side')).toContainText('AC Unit');

  // Stage view starts on 3D View and shows 5th pill Final Video with crisp count badge.
  const stageModes = studio.getByLabel('Stage view');
  await expect(stageModes.getByRole('button', { name: '3D View', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const finalTab = stageModes.getByRole('button', { name: 'Final Video', exact: true });
  await expect(finalTab).toBeVisible();
  await expect(finalTab.locator('.ss-tab-badge')).toHaveText('1');

  // 2. Check Base + 3D layout: stage + tools stay strictly above ShotTransport, + Add shot clears .chat-fab, and 2D Stage Radar renders.
  await stageModes.getByRole('button', { name: 'Base + 3D', exact: true }).click();
  const split = studio.getByLabel('Base and 3D side by side');
  await expect(split.getByLabel('Top-down placement grid')).toBeVisible();
  await expect(split.locator('.ss-radar-fov-cone')).toBeVisible();
  await expect(split.getByText(/2D Stage Radar ·/)).toBeVisible();

  const stageToolsBox = await split.locator('.ss-stage-tools').boundingBox();
  const splitBox = await split.boundingBox();
  const transportBox = await studio.locator('.ss-transport').boundingBox();
  expect(splitBox.y + splitBox.height).toBeLessThanOrEqual(transportBox.y + 1);
  expect(stageToolsBox.y + stageToolsBox.height).toBeLessThanOrEqual(transportBox.y + 1);

  const addShotBox = await studio.getByRole('button', { name: 'Add shot', exact: true }).boundingBox();
  const chatFabBox = await page.locator('.chat-fab').boundingBox();
  expect(boxesOverlap(addShotBox, chatFabBox, 4)).toBe(false);

  // Check clean formatted timecode in ShotTransport (no raw long float like 3.0416666666666665).
  const transportMeta = studio.locator('.ss-transport-meta');
  await expect(transportMeta).toContainText(/\d{2}:\d{2}\.\d{2} \/ \d{2}:\d{2}\.\d{2} · Frame 0\/\d+ · 24 fps/);
  expect(await transportMeta.textContent()).not.toContain('3.041666');

  // 3. Switch to 3D View and verify 3D + Final auto-activates in Final Only layout AND switching to Split view works cleanly!
  await stageModes.getByRole('button', { name: '3D View', exact: true }).click();
  const viewportLayout = studio.getByRole('group', { name: 'Viewport layout' });
  const splitFinalBtn = viewportLayout.getByRole('button', { name: '3D + Final', exact: true });
  const splitViewBtn = viewportLayout.getByRole('button', { name: 'Split view', exact: true });
  await expect(splitFinalBtn).toBeVisible();
  await expect(splitFinalBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(studio.locator('.ss-viewport canvas')).toBeVisible();
  const compactCompare = studio.locator('.ss-compare.is-compact');
  await expect(compactCompare).toBeVisible();
  await expect(compactCompare.getByRole('button', { name: 'Final Only', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(compactCompare.locator('.ss-compare-pane-right video')).toHaveAttribute('src', /06_final_threejs_h3_1080p\.mp4/);
  const compactVideoBox = await compactCompare.locator('.ss-compare-stage').boundingBox();
  expect(compactVideoBox.width).toBeGreaterThan(220);
  expect(compactVideoBox.height).toBeGreaterThan(145);

  await splitViewBtn.click();
  await expect(splitViewBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(compactCompare).toBeHidden();
  await expect(studio.locator('.ss-camera-preview canvas')).toBeVisible();

  await splitFinalBtn.click();
  await expect(splitFinalBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(compactCompare).toBeVisible();

  // 4. Switch to Final Video stage view and verify Side-by-Side, Wipe, Final Only + PIP, 0.5x auto-mute, and star persistence!
  await finalTab.click();
  const compare = studio.locator('.ss-compare');
  await expect(compare).toBeVisible();
  await expect(compare.getByRole('button', { name: 'Side-by-Side', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(compare.locator('.ss-compare-pane-left')).toBeVisible();
  await expect(compare.locator('.ss-compare-pane-right video')).toBeVisible();
  await expect(compare.locator('.ss-compare-meta-pill')).toContainText(/320×180 · 24 fps · 00:03\.\d{2} · Final/);

  // Switch Left driver to Three.js Preview and Z-Depth Pass.
  const driverSelect = compare.getByLabel('Left driver');
  await driverSelect.selectOption('preview');
  await expect(compare.locator('.ss-compare-pane-left video')).toBeVisible();
  await driverSelect.selectOption('depth');
  await expect(compare.locator('.ss-compare-pane-left')).toContainText('Z-Depth Pass');

  // Before/After Wipe layout + slider updates clip-path.
  await compare.getByRole('button', { name: 'Before/After Wipe', exact: true }).click();
  const wipeRange = compare.getByLabel('Before and after wipe position');
  await expect(wipeRange).toBeVisible();
  await wipeRange.fill('30');
  await expect(compare.locator('.ss-compare-wipe-before')).toHaveCSS('clip-path', /inset\(0px 70% 0px 0px\)|inset\(0 70% 0 0\)/);

  // Final Only + 224x126 corner PIP.
  await compare.getByRole('button', { name: 'Final Only', exact: true }).click();
  const pip = compare.getByLabel('Left driver picture-in-picture');
  await expect(pip).toBeVisible();
  const pipBox = await pip.boundingBox();
  expect(Math.round(pipBox.width)).toBe(224);
  expect(Math.round(pipBox.height)).toBe(126);

  // 0.5x slow-motion toggle in ShotTransport auto-mutes final video with badge.
  const slowMoBtn = studio.locator('.ss-transport-slowmo');
  await slowMoBtn.click();
  await expect(slowMoBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(compare.locator('.ss-compare-mute-badge')).toContainText('Muted at 0.5×');
  expect(await compare.locator('.ss-compare-pane-right video').evaluate((el) => el.muted)).toBe(true);

  // Star winning take and verify persistence in localStorage.
  await compare.getByRole('button', { name: 'Side-by-Side', exact: true }).click();
  const starBtn = compare.getByRole('button', { name: /Star H3 Final Take 1/i });
  await starBtn.click();
  await expect(compare.getByRole('button', { name: /Unstar H3 Final Take 1/i })).toHaveAttribute('aria-pressed', 'true');
  const starredSaved = await page.evaluate(() => {
    const k = Object.keys(localStorage).find((key) => key.startsWith('anythingoflow-starred-takes:'));
    return k ? JSON.parse(localStorage.getItem(k)) : null;
  });
  expect(starredSaved && Object.values(starredSaved).some(Boolean)).toBe(true);

  // Play does NOT call external OS player; only clicking Open externally does.
  expect(await page.evaluate(() => window.__externalOpened.length)).toBe(0);

  expect(errors).toEqual([]);
});

test('opening Rooftop Leap ThreeJS.scene while unrelated project The Last Light is open discovers final video and fits 1280x800 with Inspector open', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  await page.route('**/mock-media/**', (route) => {
    const url = route.request().url();
    const body = /preview|motion|depth/i.test(url) ? previewMp4Bytes : finalMp4Bytes;
    return route.fulfill({
      status: 200,
      headers: {
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(body.length),
      },
      body,
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });

  const rooftopEnvelope = {
    app: 'AnythingO Studio',
    kind: 'scene',
    name: 'Rooftop Leap ThreeJS',
    data: {
      id: 'rooftop-leap-threejs-scene',
      title: 'Rooftop Leap ThreeJS',
      fps: 24,
      setting: 'exterior',
      characters: [
        {
          name: 'Courier',
          reference: 'D:/Projects/Rooftop Leap ThreeJS Studio/assets/ref1_3d_char_courier.png',
        },
      ],
      props: [{ id: 'ac-1', kind: 'box', name: 'Rooftop HVAC', x: 1.2, y: -0.4 }],
      shots: [{ id: 's1', title: 'Rooftop Sprint', duration: 3.04, action: 'Courier leaps across roof.' }],
    },
  };

  await page.addInitScript((envelope) => {
    const lastLightProject = {
      file: 'D:/Projects/The Last Light/The Last Light.anythingo',
      name: 'The Last Light',
      purpose: 'Drama short',
      created: '2026-11-24T10:00:00.000Z',
      film: '',
      scenes: [],
      edits: [],
    };
    localStorage.setItem('flows-open-project', JSON.stringify(lastLightProject));

    const rooftopRoot = 'D:/Projects/Rooftop Leap ThreeJS Studio';
    const lastLightRoot = 'D:/Projects/The Last Light';
    window.__listTakesCalls = [];

    const api = {
      projectOpenPath: async (filePath) => (
        String(filePath || '').includes('The Last Light') ? lastLightProject : null
      ),
      projectDefaultScene: async () => null,
      sceneSettings: async () => ({
        executable: '',
        outputRoot: `${lastLightRoot}/threejs_render`,
      }),
      pluginStatus: async () => ({ providers: [] }),
      openScenePlan: async () => ({
        file: `${rooftopRoot}/scenes/Rooftop Leap ThreeJS.scene`,
        text: JSON.stringify(envelope),
      }),
      projectListTakes: async (opts = {}) => {
        const requestedRoot = String(opts?.projectRoot || '');
        window.__listTakesCalls.push({
          projectRoot: requestedRoot,
          resultDir: String(opts?.resultDir || ''),
        });
        if (requestedRoot === rooftopRoot) {
          return {
            ok: true,
            takes: [
              {
                id: 'rooftop-final-1',
                name: '06_final_threejs_h3_1080p.mp4',
                label: '06_final_threejs_h3_1080p.mp4',
                path: `${rooftopRoot}/takes/06_final_threejs_h3_1080p.mp4`,
                folder: `${rooftopRoot}/takes`,
                kind: 'final',
                size: 16425754,
                mtimeMs: Date.now(),
                shotIndex: 0,
                url: `${window.location.origin}/mock-media/06_final_threejs_h3_1080p.mp4`,
              },
            ],
          };
        }
        return {
          ok: true,
          takes: [
            {
              id: 'last-light-old',
              name: 'last-light-old.mp4',
              label: 'last-light-old.mp4',
              path: `${lastLightRoot}/takes/last-light-old.mp4`,
              folder: `${lastLightRoot}/takes`,
              kind: 'final',
              size: 512000,
              mtimeMs: Date.now() - 5000,
              shotIndex: 0,
              url: `${window.location.origin}/mock-media/last-light-old.mp4`,
            },
          ],
        };
      },
      mediaFileUrl: (p) => `${window.location.origin}/mock-media/${encodeURIComponent(String(p || '').split(/[\\/]/).pop())}`,
    };

    window.desktop = new Proxy(api, {
      get: (target, key) => (
        key in target
          ? target[key]
          : typeof key === 'string' && /^on[A-Z]/.test(key)
            ? () => () => {}
            : async () => null
      ),
    });
  }, rooftopEnvelope);

  await page.goto('/');
  await expect(page.locator('.project-pill')).toContainText('The Last Light');

  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  const studio = page.locator('.scene-studio');
  await expect(studio.locator('.ss-viewport canvas')).toBeVisible();

  await studio.getByRole('button', { name: 'Open plan', exact: true }).click();
  await expect(studio.locator('.scene-error')).toHaveCount(0);
  await expect(studio.locator('.ss-head .ss-title strong')).toHaveText('Rooftop Leap ThreeJS');

  await expect.poll(async () => {
    const calls = await page.evaluate(() => window.__listTakesCalls);
    return calls.at(-1)?.projectRoot || '';
  }).toBe('D:/Projects/Rooftop Leap ThreeJS Studio');

  const stageModes = studio.getByLabel('Stage view');
  const finalTab = stageModes.getByRole('button', { name: 'Final Video', exact: true });
  await expect(finalTab.locator('.ss-tab-badge')).toHaveText('1');

  const viewportLayout = studio.getByRole('group', { name: 'Viewport layout' });
  const splitFinalBtn = viewportLayout.getByRole('button', { name: '3D + Final', exact: true });
  await expect(splitFinalBtn).toHaveAttribute('aria-pressed', 'true');

  const compactCompare = studio.locator('.ss-compare.is-compact');
  await expect(compactCompare).toBeVisible();
  await expect(compactCompare.getByRole('button', { name: 'Final Only', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(compactCompare.locator('.ss-compare-pane-right video')).toHaveAttribute('src', /06_final_threejs_h3_1080p\.mp4/);
  await expect(compactCompare).not.toContainText('last-light-old.mp4');

  // Open Inspector at 1280x800 and assert zero horizontal clipping across .ss-head, .ss-hud-top, and .ss-transport-meta
  await studio.getByRole('button', { name: 'Inspector', exact: true }).click();
  await expect(studio.locator('#ss-inspector')).toBeVisible();

  const layoutCheck = await page.evaluate(() => {
    const checkBox = (el) => {
      if (!el) return { missing: true };
      const rect = el.getBoundingClientRect();
      const children = [...el.querySelectorAll('button, .ss-title, .ss-view-modes, .ss-head-actions, .ss-hud-shot, .ss-hud-orient')]
        .filter((kid) => kid.offsetParent !== null)
        .map((kid) => {
          const r = kid.getBoundingClientRect();
          return {
            text: kid.textContent?.trim() || kid.getAttribute('aria-label') || kid.className,
            left: r.left,
            right: r.right,
            clippedLeft: r.left < rect.left - 1,
            clippedRight: r.right > rect.right + 1 || r.right > window.innerWidth + 1,
          };
        })
        .filter((item) => item.clippedLeft || item.clippedRight);
      return {
        missing: false,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        rectRight: rect.right,
        overflowsBox: el.scrollWidth > el.clientWidth + 1,
        overflowsViewport: rect.right > window.innerWidth + 1 || rect.left < -1,
        clippedChildren: children,
      };
    };
    return {
      vw: window.innerWidth,
      docOverflow: document.documentElement.scrollWidth > window.innerWidth,
      head: checkBox(document.querySelector('.scene-studio.ss2 .ss-head')),
      hudTop: checkBox(document.querySelector('.scene-studio.ss2 .ss-hud-top')),
      transportMeta: checkBox(document.querySelector('.scene-studio.ss2 .ss-transport-meta')),
    };
  });

  expect(layoutCheck.docOverflow).toBe(false);
  expect(layoutCheck.head.missing).toBe(false);
  expect(layoutCheck.head.overflowsBox).toBe(false);
  expect(layoutCheck.head.overflowsViewport).toBe(false);
  expect(layoutCheck.head.clippedChildren).toEqual([]);
  expect(layoutCheck.hudTop.missing).toBe(false);
  expect(layoutCheck.hudTop.overflowsBox).toBe(false);
  expect(layoutCheck.hudTop.overflowsViewport).toBe(false);
  expect(layoutCheck.hudTop.clippedChildren).toEqual([]);
  expect(layoutCheck.transportMeta.missing).toBe(false);
  expect(layoutCheck.transportMeta.overflowsBox).toBe(false);
  expect(layoutCheck.transportMeta.overflowsViewport).toBe(false);

  expect(errors).toEqual([]);
});
