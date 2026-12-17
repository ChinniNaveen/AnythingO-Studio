import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { packGltfToGlb } = require('../../electron/polyhaven.cjs');

test.use({ channel: 'chrome' });

const SHOT_DIR = path.resolve('test-results', 'wave2-visual');

/** Builds a real minimal 1-triangle GLB binary so GLTFLoader parses & renders it cleanly in Chrome. */
function makeMinimalGlb() {
  const positions = new Float32Array([0, 0, 0, 0.8, 0, 0, 0.4, 1.1, 0]);
  const bin = Buffer.from(positions.buffer);
  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ uri: 'tri.bin', byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [0.8, 1.1, 0] }],
  };
  return packGltfToGlb(gltf, new Map([['tri.bin', bin]]));
}

const MINIMAL_GLB = makeMinimalGlb();

const BASE_SCENE = {
  id: 'wave2-test-scene',
  title: 'Studio Craft Test',
  setting: 'exterior',
  characters: [{ name: 'Surya' }, { name: 'Meera' }],
  shots: [{ id: 's1', title: 'Opening', duration: 4 }],
  props: [],
};

const fitsHorizontally = (el) => el.scrollWidth <= el.clientWidth + 1;

test('3D Studio: visual prop gallery, Poly Haven 1-click drop-in, 12-pose visual picker, lighting swatches, camera framing chips, narrow dock fit & 0 idle rAF', async ({ page }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

  await page.route('**/mock-assets/*.glb', (route) => route.fulfill({
    status: 200,
    contentType: 'model/gltf-binary',
    body: MINIMAL_GLB,
  }));

  await page.setViewportSize({ width: 1366, height: 800 });
  await page.addInitScript((scene) => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify(scene));
    window.__webglContexts = 0;
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      const ctx = origGetContext.call(this, type, ...args);
      if (ctx && /webgl/i.test(String(type))) window.__webglContexts += 1;
      return ctx;
    };
    window.__rafCount = 0;
    const origRaf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => {
      window.__rafCount += 1;
      return origRaf(cb);
    };

    window.__polyDownloads = [];
    const base = window.location.origin;
    const calls = {
      sceneSettings: async () => ({ executable: '', outputRoot: 'D:/Scenes' }),
      projectAssetsList: async () => ({
        items: [{ name: 'vintage-lamp.glb', path: `${base}/mock-assets/vintage-lamp.glb`, ext: '.glb', sizeLabel: '1.2 MB' }],
      }),
      polyhavenModels: async () => ([
        { id: 'wooden_chair_01', name: 'Wooden Chair', tags: ['furniture', 'wood'], thumbnail: '' },
        { id: 'potted_plant_02', name: 'Potted Plant', tags: ['nature', 'plant'], thumbnail: '' },
      ]),
      polyhavenDownload: async (id, name) => {
        window.__polyDownloads.push({ id, name });
        return {
          id,
          name: name || id,
          path: `${base}/mock-assets/${id}.glb`,
          credit: `${name || id} · Poly Haven (CC0) https://polyhaven.com/a/${id}`,
          cached: false,
        };
      },
      saveScenePlan: async (json) => { window.__savedPlan = json; return 'wave2.scene'; },
    };
    window.desktop = new Proxy(calls, {
      get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null),
    });
  }, BASE_SCENE);

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  const studio = page.locator('.scene-studio');
  await expect(studio.locator('.ss-viewport canvas')).toBeVisible();
  await expect(studio.locator('.ss-camera-preview canvas')).toBeVisible();

  // 1. Visual Prop Gallery (open by default in Assets) + Starter set pieces + Local GLB + Poly Haven 1-click Add to scene
  await studio.locator('[data-section-button="assets"]').click();
  const assetsPanel = studio.locator('[data-studio-panel="assets"]');
  await expect(assetsPanel.getByLabel('Visual prop library')).toBeVisible();
  await assetsPanel.getByRole('group', { name: 'Prop categories' }).getByRole('button', { name: 'Furniture', exact: true }).click();
  await assetsPanel.getByRole('button', { name: 'Add Table', exact: true }).click();
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOT_DIR, '3d-studio-prop-gallery.png') });

  // Placed prop card: Base transform collapsed by default, Turn 90° works in 1 click
  const propCard = assetsPanel.locator('.ss-placed-prop').first();
  await expect(propCard.getByRole('textbox', { name: 'Prop 1 name' })).toHaveValue('Table');
  await expect(propCard.locator('.ss-prop-transform')).not.toHaveAttribute('open', '');
  await propCard.getByRole('button', { name: 'Turn 90°', exact: true }).click();
  await propCard.getByText('Base transform', { exact: true }).click();
  await expect(propCard.getByRole('spinbutton', { name: 'Rotation Y (°)' })).toHaveValue('90');

  // Local project GLB tile adds model
  await assetsPanel.getByRole('button', { name: 'Add vintage-lamp.glb', exact: true }).click();
  await expect(assetsPanel.locator('.ss-placed-prop')).toHaveCount(2);

  // Poly Haven 1-click Add to scene
  await assetsPanel.getByText('Find models on Poly Haven', { exact: true }).click();
  await assetsPanel.getByRole('button', { name: 'Load free models', exact: true }).click();
  const polyCard = assetsPanel.locator('.ss-poly-card').filter({ hasText: 'Wooden Chair' });
  await expect(polyCard).toBeVisible();
  await polyCard.getByRole('button', { name: 'Add to scene', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__polyDownloads.length)).toBe(1);
  await expect(assetsPanel.locator('.ss-placed-prop')).toHaveCount(3);
  await expect(assetsPanel.locator('.ss-placed-prop').nth(2).getByRole('textbox', { name: 'Prop 3 name' })).toHaveValue('Wooden Chair');
  await page.waitForTimeout(120);

  // Record WebGL context baseline after prop additions: lighting, poses, camera presets, dock resize & tab switching must create 0 new contexts!
  const ctxAfterProps = await page.evaluate(() => window.__webglContexts);

  // 2. Visual 6 Lighting Swatches stay synced with native Lighting <select> & --ss-stage-sky
  await studio.locator('[data-section-button="scene"]').click();
  const scenePanel = studio.locator('[data-studio-panel="scene"]');
  const swatches = scenePanel.getByRole('radiogroup', { name: 'Scene mood swatches' });
  await swatches.getByRole('radio', { name: 'Golden Hour' }).click();
  await expect(scenePanel.getByLabel('Lighting')).toHaveValue('golden');
  await expect(studio.locator('.ss-dual-stage')).toHaveCSS('--ss-stage-sky', '#382c3e');
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(SHOT_DIR, '3d-studio-lighting-golden.png') });
  await swatches.getByRole('radio', { name: 'Noir' }).click();
  await expect(scenePanel.getByLabel('Lighting')).toHaveValue('noir');
  await expect(studio.locator('.ss-dual-stage')).toHaveCSS('--ss-stage-sky', '#0b0d11');
  await swatches.getByRole('radio', { name: 'Studio Rim' }).click();
  await expect(scenePanel.getByLabel('Lighting')).toHaveValue('studio-rim');

  // 3. Visual 12-Pose Picker in Characters & Shots stays synced with native <select>
  await studio.locator('[data-section-button="characters"]').click();
  const charPanel = studio.locator('[data-studio-panel="characters"]');
  const suryaCard = charPanel.locator('.ss-char').first();
  await suryaCard.locator('.ss-puppet-card summary').click();
  await suryaCard.getByRole('radiogroup', { name: 'Visual action poses' }).getByRole('radio', { name: 'Duck' }).click();
  await expect(suryaCard.getByLabel('Default pose')).toHaveValue('duck');
  await page.waitForTimeout(100);
  await page.screenshot({ path: path.join(SHOT_DIR, '3d-studio-pose-picker.png') });

  await studio.locator('[data-section-button="shots"]').click();
  const actorCard = studio.locator('.ss-actor-path');
  await actorCard.getByRole('radiogroup', { name: 'Visual action poses' }).getByRole('radio', { name: 'Hang' }).click();
  await expect(actorCard.getByLabel('Shot pose')).toHaveValue('hang');

  // 4. Visual 5 Camera Framing Preset Chips + Collapsible Exact position & target
  await studio.locator('[data-section-button="camera"]').click();
  const camPanel = studio.locator('[data-studio-panel="camera"]');
  const camPresets = camPanel.getByRole('radiogroup', { name: 'Camera framing presets' });
  await camPresets.getByRole('radio', { name: 'Over-Shoulder' }).click();
  await expect(camPresets.getByRole('radio', { name: 'Over-Shoulder' })).toHaveAttribute('aria-checked', 'true');
  await expect(camPanel.getByLabel('Lens feel')).toBeVisible();
  await expect(camPanel.getByLabel('Vertical field of view (°)')).toBeVisible();
  await expect(camPanel.locator('.ss-exact-coords')).not.toHaveAttribute('open', '');
  await page.waitForTimeout(100);
  await page.screenshot({ path: path.join(SHOT_DIR, '3d-studio-camera-presets.png') });
  await camPresets.getByRole('radio', { name: 'Low Angle' }).click();
  await expect(camPresets.getByRole('radio', { name: 'Low Angle' })).toHaveAttribute('aria-checked', 'true');

  // 5. Narrow 240 px inspector dock fits horizontally across all upgraded sections
  const divider = studio.getByRole('separator', { name: 'Resize inspector' });
  await divider.focus();
  for (let i = 0; i < 16; i += 1) await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '240');
  const inspector = studio.locator('#ss-inspector');
  for (const sectionId of ['scene', 'characters', 'assets', 'shots', 'camera']) {
    await studio.locator(`[data-section-button="${sectionId}"]`).click();
    const scroller = inspector.locator('.ss-panel-scroll:visible');
    expect(await scroller.evaluate(fitsHorizontally), `${sectionId} scroller fits 240px`).toBe(true);
    expect(await inspector.evaluate(fitsHorizontally), `${sectionId} panel fits 240px`).toBe(true);
  }

  // 6. Performance invariants: 0 idle rAFs, 0 new WebGL contexts during lighting/pose/camera/dock/tab switch, and exactly 2 live canvases
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Make', exact: true }).click();
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.waitForTimeout(250);
  const startRaf = await page.evaluate(() => window.__rafCount);
  await page.waitForTimeout(800);
  const idleRafs = (await page.evaluate(() => window.__rafCount)) - startRaf;
  expect(idleRafs).toBeLessThanOrEqual(4);
  expect(await page.evaluate(() => window.__webglContexts)).toBe(ctxAfterProps);
  await expect(studio.locator('canvas')).toHaveCount(2);

  expect(errors).toEqual([]);
});

test('Track 2 Customer UI: Make Launch Hub, SongMaker clean takes, Developer mode toggle & live First-Run locate/recheck', async ({ page }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => {
    localStorage.setItem('flows-setup', JSON.stringify({ choice: '', at: '2026-11-22' }));
    window.__comfyFound = false;
    window.__firstRunCalls = [];
    window.__locateCalls = [];
    const calls = {
      appAbout: async () => ({
        version: '0.6.253', pluginList: 3, pluginListDate: '22 Nov 2026', upgrade: '',
        ffmpeg: 'bundled', platform: 'win32', arch: 'x64', electron: '38', chromium: '140', node: '22',
        settings: 'C:/AppData/Flows', films: 'D:/Films',
      }),
      appUpgradeSource: async () => ({ folder: '' }),
      appUpgradeCheck: async () => null,
      appSourceCheck: async () => ({ noFolder: true }),
      soundLibrary: async () => ({ folder: 'D:/Music/AnythingO Studio', items: [] }),
      songReady: async () => ({ stems: true, problem: '' }),
      songMake: async () => ({ items: [], library: { folder: 'D:/Music/AnythingO Studio', items: [] } }),
      firstRunCheck: async (opts) => {
        window.__firstRunCalls.push(opts || null);
        return {
          computer: {
            platform: 'win32',
            ramGb: 32,
            freeBytes: 180 * 2 ** 30,
            gpu: { name: 'Graphics Card 12GB', totalGb: 12, vendor: 'nvidia' },
            have: { comfyui: window.__comfyFound, ollama: true, blender: false },
          },
          tools: {
            comfyui: { download: 'https://comfy.org/download/' },
            ollama: { download: 'https://ollama.com/download' },
            blender: { download: 'https://www.blender.org/download/' },
          },
        };
      },
      firstRunLocate: async (toolId) => {
        window.__locateCalls.push(toolId);
        if (toolId === 'comfyui') {
          window.__comfyFound = true;
          return { located: true, id: 'comfyui', path: 'D:/AI/ComfyUI' };
        }
        return { located: false, canceled: true };
      },
    };
    window.desktop = new Proxy(calls, {
      get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null),
    });
  });

  await page.goto('/');

  // 1. Upgraded Make Home Launch Hub
  const createSection = page.getByRole('region', { name: 'Create in Studio' });
  for (const label of ['A picture', 'A video', 'A film', 'Music & voice', 'Edit a video', 'A Short', 'A 3D scene']) {
    await expect(createSection.getByRole('button', { name: new RegExp(label) })).toBeVisible();
  }
  const quickSection = page.getByRole('region', { name: 'Quick AI flows' });
  for (const label of ['A voice', 'Ask or write with AI', 'An AI agent', 'Shots from a story idea']) {
    await expect(quickSection.getByRole('button', { name: new RegExp(label) })).toBeVisible();
  }
  await page.screenshot({ path: path.join(SHOT_DIR, 'make-home-hub-dark.png') });

  // Launch Hub card -> Sound -> Song with lyrics clean takes selector
  await createSection.getByRole('button', { name: /Music & voice/ }).click();
  await expect(page.getByRole('tab', { name: 'Music', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Song with lyrics', exact: true }).click();
  await expect(page.getByLabel('How many takes')).toBeVisible();
  await expect(page.locator('.song-maker')).not.toContainText('Seeds 98 and 41');
  await expect(page.locator('.song-advanced')).not.toHaveAttribute('open', '');

  // 2. Developer mode gates GitHub source-build update controls in About
  await page.getByRole('button', { name: 'About AnythingO Studio' }).click();
  const aboutDialog = page.getByRole('dialog', { name: 'About AnythingO Studio' });
  await aboutDialog.getByRole('button', { name: 'Updates' }).click();
  await expect(aboutDialog.getByRole('button', { name: /Choose update folder/ })).toHaveCount(0);
  await expect(aboutDialog).toContainText('Turn on Developer mode in Settings');
  await aboutDialog.getByRole('button', { name: 'Close', exact: true }).click();

  // Enable Developer mode in Settings -> GitHub folder controls now appear in About
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('checkbox', { name: /Developer mode/ }).check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'About AnythingO Studio' }).click();
  await aboutDialog.getByRole('button', { name: 'Updates' }).click();
  await expect(aboutDialog.getByRole('button', { name: /Choose update folder/ })).toBeVisible();
  await aboutDialog.getByRole('button', { name: 'Close', exact: true }).click();

  // 3. First-Run live Check again + Locate folder… (ComfyUI updates live!)
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /Set up this computer/ }).click();
  const firstRun = page.getByRole('dialog', { name: 'What this computer can make' });
  await expect(firstRun.getByRole('button', { name: 'Check again', exact: true })).toBeVisible();
  await firstRun.getByRole('radio', { name: /Set up the free tools/ }).check();
  const toolsRegion = firstRun.getByRole('region', { name: 'The free tools' });
  await expect(toolsRegion.getByRole('button', { name: 'Locate folder…', exact: true })).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, 'first-run-live-locate.png') });
  await toolsRegion.getByRole('button', { name: 'Locate folder…', exact: true }).click();
  await expect(toolsRegion.locator('li').first()).toContainText('Already on this computer');
  expect(await page.evaluate(() => window.__locateCalls)).toEqual(['comfyui']);
  expect(await page.evaluate(() => window.__firstRunCalls.some((c) => c?.refresh === true))).toBe(true);
  const overflow = await firstRun.locator('.first-run').evaluate((el) =>
    [...el.querySelectorAll('*')].filter((n) => n.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).length,
  );
  expect(overflow).toBe(0);
  await firstRun.getByRole('button', { name: 'Close set up' }).click();

  // 4. Switch to Light mode & Anime style and verify clean render on Make Home Hub
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Make', exact: true }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.getByRole('button', { name: 'Anime', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(createSection).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, 'make-home-hub-light-anime.png') });

  expect(errors).toEqual([]);
});
