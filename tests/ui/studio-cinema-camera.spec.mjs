import { expect, test } from '@playwright/test';
import path from 'node:path';

const INITIAL_SCENE = {
  id: 'bridge-test',
  title: 'Bridge Collapse',
  setting: 'exterior',
  characters: [{ name: 'Surya' }, { name: 'Walker' }],
  shots: [{ id: 'collapse', title: 'The Collapse', duration: 4 }],
  props: [
    { id: 'deck', kind: 'box', name: 'Bridge Deck', x: 0, y: 0, elevation: 18, scale: [12, 0.4, 3] },
  ],
  music: {
    file: 'score.mp3',
    cues: [
      { time: 1.5, label: 'Drop' },
      { time: 3.0, label: 'Impact' },
    ],
  },
};

test('cinema camera keyframes, follow, shake, actor elevation/fallAt, hinged physics, moonlight and round-trip save/reload', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  const shotDir = process.env.STUDIO_SCREENSHOT_DIR || '';
  const shotPath = (name) => (shotDir ? path.join(shotDir, name) : testInfo.outputPath(name));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((scene) => {
    if (!localStorage.getItem('anythingoflow-scene-plan')) {
      localStorage.setItem('anythingoflow-scene-plan', JSON.stringify(scene));
    }
    window.desktop = {
      saveScenePlan: async (json) => {
        window.savedStudio = json;
        return 'bridge-test.scene';
      },
    };
  }, INITIAL_SCENE);

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await expect(page.locator('.ss-viewport canvas')).toBeVisible();
  await expect(page.locator('.ss-camera-preview canvas')).toBeVisible();

  // 1. Scene settings -> Moonlight (night)
  await page.locator('[data-section-button="scene"]').click();
  const scenePanel = page.locator('[data-studio-panel="scene"]');
  await expect(scenePanel).toBeVisible();
  await scenePanel.getByLabel('Lighting').selectOption('moonlight');
  await expect(scenePanel.getByLabel('Lighting')).toHaveValue('moonlight');

  // 2. Assets -> Hinged fall physics + Hinge edge
  await page.locator('[data-section-button="assets"]').click();
  const assetsPanel = page.locator('[data-studio-panel="assets"]');
  const deckCard = assetsPanel.locator('.ss-card').filter({ has: page.getByRole('textbox', { name: 'Prop 1 name' }) });
  await deckCard.getByText('Physics and cloth', { exact: true }).click();
  await deckCard.getByLabel('Prop 1 physics').selectOption('hinged');
  await expect(deckCard.getByText('Physics and cloth · Hinged fall (stays attached at one edge)')).toBeVisible();
  await deckCard.getByLabel('Hinge edge').selectOption('far');
  await deckCard.getByLabel('Starts at (seconds)').fill('1.2');
  await deckCard.getByLabel('Push').selectOption('strong');
  await deckCard.getByRole('combobox', { name: 'Falls', exact: true }).selectOption('front');
  await page.getByRole('button', { name: 'Frame scene', exact: true }).click();
  await page.waitForTimeout(150);
  await page.screenshot({ path: shotPath('studio-hinged-physics-moonlight.png') });

  // 3. Shots -> Actor path with Y elevation, Shot clip, and Falls at (s)
  await page.locator('[data-section-button="shots"]').click();
  const actorCard = page.locator('.ss-actor-path');
  await expect(actorCard.getByRole('heading', { name: 'Actor path' })).toBeVisible();
  await actorCard.getByLabel('Actor').selectOption({ label: 'Walker' });
  await actorCard.getByRole('button', { name: /Add keyframe at playhead/ }).click();
  const kf1 = actorCard.getByLabel('Keyframe 1');
  await kf1.getByLabel('X (m)').fill('-3');
  await kf1.getByLabel('X (m)').press('Enter');
  await kf1.getByLabel('Y (m)').fill('18');
  await kf1.getByLabel('Y (m)').press('Enter');
  await kf1.getByLabel('Z (m)').fill('0');
  await kf1.getByLabel('Z (m)').press('Enter');

  // Move playhead to 2.0 s (frame 24 at 12 fps) and add keyframe 2 (inherits Y=18)
  const scrubber = page.getByLabel('Shot frame');
  await scrubber.fill('24');
  await actorCard.getByRole('button', { name: /Add keyframe at playhead \(2 s\)/ }).click();
  const kf2 = actorCard.getByLabel('Keyframe 2');
  await expect(kf2.getByLabel('Y (m)')).toHaveValue('18');
  await kf2.getByLabel('X (m)').fill('2');
  await kf2.getByLabel('X (m)').press('Enter');
  await actorCard.getByLabel('Shot clip').fill('fall_loop');
  await actorCard.getByLabel('Falls at (s)').fill('1.2');

  // Verify Base view compatibility with 4-tuple elevated actor keys (drag preserves Y, new click inherits previous Y)
  await page.getByRole('button', { name: 'Base', exact: true }).click();
  const svg = page.getByLabel('Top-down placement grid');
  await expect(svg).toBeVisible();
  await page.getByLabel('Block actor').selectOption({ label: 'Walker' });
  const exactKeys = page.getByLabel('Exact keyframes');
  await expect(exactKeys).toBeVisible();
  await expect(exactKeys.getByLabel('Y (m)').first()).toHaveValue('18');
  // Drag keyframe 2 in Base view and verify Y=18 is preserved
  const kf2Dot = svg.getByLabel(/Walker keyframe 2 at 2 s/);
  const dotBox = await kf2Dot.boundingBox();
  await page.mouse.move(dotBox.x + dotBox.width / 2, dotBox.y + dotBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(dotBox.x + dotBox.width / 2 + 25, dotBox.y + dotBox.height / 2 - 20, { steps: 5 });
  await page.mouse.up();
  await expect(exactKeys.getByLabel('Y (m)').nth(1)).toHaveValue('18');
  // Restore exact X=2, Z=0 on keyframe 2 via Base view exact inputs
  await exactKeys.getByLabel('X (m)').nth(1).fill('2');
  await exactKeys.getByLabel('X (m)').nth(1).press('Enter');
  await exactKeys.getByLabel('Z (m)').nth(1).fill('0');
  await exactKeys.getByLabel('Z (m)').nth(1).press('Enter');
  // Click open floor (below the bridge footprint) at 3 s to add a 3rd keyframe inheriting previous Y=18, then double-click to remove it
  await scrubber.fill('36');
  const box = await svg.boundingBox();
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.82);
  await expect(svg.getByLabel(/Walker keyframe 3 at 3 s/)).toBeVisible();
  await expect(exactKeys.getByLabel('Y (m)').nth(2)).toHaveValue('18');
  await svg.getByLabel(/Walker keyframe 3 at 3 s/).dblclick();
  await expect(svg.getByLabel(/Walker keyframe 3/)).toHaveCount(0);
  await page.getByRole('button', { name: '3D View', exact: true }).click();
  await expect(page.locator('.ss-viewport canvas')).toBeVisible();

  await page.screenshot({ path: shotPath('studio-actor-elevation-moonlight.png') });

  // 4. Camera -> Camera keyframes (add, ease, snap to beat, jump, delete), Follow actor, Handheld shake
  await page.locator('[data-section-button="camera"]').click();
  const camPanel = page.locator('[data-studio-panel="camera"]');
  await expect(camPanel).toBeVisible();

  await scrubber.fill('0');
  await camPanel.getByRole('button', { name: /\+ Add keyframe at playhead \(0 s\)/ }).click();
  await scrubber.fill('15'); // 1.25 s at 12 fps
  await camPanel.getByRole('button', { name: /\+ Add keyframe at playhead \(1\.25 s\)/ }).click();
  await expect(camPanel.getByLabel(/^Camera keyframe \d+$/)).toHaveCount(2);

  const camKey2 = camPanel.getByLabel('Camera keyframe 2');
  await camKey2.getByLabel('Camera keyframe 2 ease').selectOption('ease-out');
  await camKey2.getByRole('button', { name: 'Snap to nearest beat' }).click();
  await expect(camKey2.getByLabel('Time (s)')).toHaveValue('1.5');

  // Add a 3rd key at 3 s and delete it to verify delete works cleanly
  await scrubber.fill('36');
  await camPanel.getByRole('button', { name: /\+ Add keyframe at playhead \(3 s\)/ }).click();
  await expect(camPanel.getByLabel(/^Camera keyframe \d+$/)).toHaveCount(3);
  await camPanel.getByRole('button', { name: 'Delete camera keyframe 3' }).click();
  await expect(camPanel.getByLabel(/^Camera keyframe \d+$/)).toHaveCount(2);

  // Jump back to Camera keyframe 1 (0 s)
  await camPanel.getByRole('button', { name: 'Jump to camera keyframe 1' }).click();
  await expect(scrubber).toHaveValue('0');

  // Follow actor -> Track actor + pick Walker + Offset Y
  await camPanel.getByRole('radiogroup', { name: 'Follow actor' }).getByRole('radio', { name: 'Track actor' }).click();
  await camPanel.getByLabel('Actor to follow').selectOption({ label: 'Walker' });
  await camPanel.getByLabel('Offset Y (m)').fill('2.5');
  await camPanel.getByLabel('Offset Y (m)').press('Enter');

  // Handheld shake -> Urgent + Impact at 1.2 s
  await camPanel.getByRole('radiogroup', { name: 'Handheld shake' }).getByRole('radio', { name: 'Urgent' }).click();
  await camPanel.getByLabel('Impact at (s)').fill('1.2');

  await page.screenshot({ path: shotPath('studio-cinema-camera-controls.png') });

  // 5. Scrub playhead and verify live shot camera preview updates with zero errors
  const previewCanvas = page.locator('.ss-camera-preview canvas');
  await scrubber.fill('0');
  await page.waitForTimeout(150);
  const frameStart = await previewCanvas.screenshot();
  await scrubber.fill('18');
  await page.waitForTimeout(100);
  await scrubber.fill('36');
  await page.waitForTimeout(150);
  const frameLate = await previewCanvas.screenshot();
  expect(frameLate.equals(frameStart)).toBe(false);
  await scrubber.fill('47');
  await page.waitForTimeout(100);

  // 6. Save plan and verify normalized payload
  await page.getByRole('button', { name: 'Save plan', exact: true }).click();
  const savedJson = await page.evaluate(() => window.savedStudio);
  expect(savedJson).toBeTruthy();
  const saved = JSON.parse(savedJson);

  expect(saved.lighting).toBe('moonlight');
  expect(saved.props[0].physics).toEqual({
    mode: 'hinged',
    hingeEdge: 'far',
    shot: 'collapse',
    at: 1.2,
    push: 'strong',
    toward: 'front',
  });
  expect(saved.shots[0].actorPaths).toEqual([
    {
      actor: 1,
      keys: [[0, -3, 18, 0], [2, 2, 18, 0]],
      clip: 'fall_loop',
      fallAt: 1.2,
    },
  ]);
  expect(saved.shots[0].cameraKeys).toHaveLength(2);
  expect(saved.shots[0].cameraKeys[0].time).toBe(0);
  expect(saved.shots[0].cameraKeys[1]).toMatchObject({ time: 1.5, ease: 'ease-out' });
  expect(saved.shots[0].cameraFollow).toEqual({ actor: 1, mode: 'track', offset: [0, 2.5, 3.5] });
  expect(saved.shots[0].cameraShake).toEqual({ preset: 'urgent', impactAt: 1.2 });

  // 7. Reload page from saved plan and verify full round-trip in UI
  await page.evaluate((json) => localStorage.setItem('anythingoflow-scene-plan', json), savedJson);
  await page.reload();
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await expect(page.locator('.ss-viewport canvas')).toBeVisible();

  await page.locator('[data-section-button="scene"]').click();
  await expect(page.locator('[data-studio-panel="scene"]').getByLabel('Lighting')).toHaveValue('moonlight');

  await page.locator('[data-section-button="assets"]').click();
  const reloadedDeck = page.locator('[data-studio-panel="assets"] .ss-card').filter({ has: page.getByRole('textbox', { name: 'Prop 1 name' }) });
  await expect(reloadedDeck.getByLabel('Prop 1 physics')).toHaveValue('hinged');
  await expect(reloadedDeck.getByLabel('Hinge edge')).toHaveValue('far');

  await page.locator('[data-section-button="shots"]').click();
  const reloadedActor = page.locator('.ss-actor-path');
  await reloadedActor.getByLabel('Actor').selectOption({ label: 'Walker' });
  await expect(reloadedActor.getByLabel('Keyframe 1').getByLabel('Y (m)')).toHaveValue('18');
  await expect(reloadedActor.getByLabel('Shot clip')).toHaveValue('fall_loop');
  await expect(reloadedActor.getByLabel('Falls at (s)')).toHaveValue('1.2');

  await page.locator('[data-section-button="camera"]').click();
  const reloadedCam = page.locator('[data-studio-panel="camera"]');
  await expect(reloadedCam.getByLabel(/^Camera keyframe \d+$/)).toHaveCount(2);
  await expect(reloadedCam.getByLabel('Camera keyframe 2').getByLabel('Time (s)')).toHaveValue('1.5');
  await expect(reloadedCam.getByLabel('Camera keyframe 2 ease')).toHaveValue('ease-out');
  await expect(reloadedCam.getByRole('radiogroup', { name: 'Follow actor' }).getByRole('radio', { name: 'Track actor' })).toHaveAttribute('aria-checked', 'true');
  await expect(reloadedCam.getByLabel('Offset Y (m)')).toHaveValue('2.5');
  await expect(reloadedCam.getByRole('radiogroup', { name: 'Handheld shake' }).getByRole('radio', { name: 'Urgent' })).toHaveAttribute('aria-checked', 'true');
  await expect(reloadedCam.getByLabel('Impact at (s)')).toHaveValue('1.2');

  expect(errors).toEqual([]);
});

const PUPPET_SCENE = {
  id: 'puppet-test',
  title: 'Articulated Blocking Check',
  setting: 'exterior',
  characters: [{ name: 'Surya' }, { name: 'Meera' }],
  cameras: [
    { id: 'cam-close', name: 'Blocking MCU', position: [1.5, 1.35, 3.6], target: [0, 0.95, 0], fov: 44 },
  ],
  shots: [{ id: 'rescue', title: 'Reach and duck', duration: 4, cameraId: 'cam-close' }],
};

test('articulated blocking puppet customization, per-shot poses (duck, reach, hang), playhead scrub, and save/reload round-trip', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  const shotDir = process.env.STUDIO_SCREENSHOT_DIR || '';
  const shotPath = (name) => (shotDir ? path.join(shotDir, name) : testInfo.outputPath(name));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((scene) => {
    if (!localStorage.getItem('anythingoflow-scene-plan')) {
      localStorage.setItem('anythingoflow-scene-plan', JSON.stringify(scene));
    }
    window.desktop = {
      saveScenePlan: async (json) => {
        window.savedStudio = json;
        return 'puppet-test.scene';
      },
    };
  }, PUPPET_SCENE);

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await expect(page.locator('.ss-viewport canvas')).toBeVisible();
  await expect(page.locator('.ss-camera-preview canvas')).toBeVisible();

  // 1. Characters -> Blocking puppet height, build, colors, default pose
  await page.locator('[data-section-button="characters"]').click();
  const charPanel = page.locator('[data-studio-panel="characters"]');
  await expect(charPanel).toBeVisible();

  const suryaCard = charPanel.locator('.ss-char').nth(0);
  await suryaCard.locator('.ss-puppet-card summary').click();
  await suryaCard.getByLabel('Height (m)').fill('1.88');
  await suryaCard.getByLabel('Height (m)').press('Enter');
  await suryaCard.getByLabel('Build').selectOption('broad');
  await suryaCard.getByLabel('Default pose').selectOption('duck');
  await suryaCard.getByLabel('Shirt').fill('#b75a3d');
  await suryaCard.getByLabel('Pants').fill('#222a36');
  await suryaCard.getByLabel('Skin').fill('#c48b6c');
  await suryaCard.getByLabel('Hair').fill('#1a1614');

  const meeraCard = charPanel.locator('.ss-char').nth(1);
  await meeraCard.locator('.ss-puppet-card summary').click();
  await meeraCard.getByLabel('Height (m)').fill('1.62');
  await meeraCard.getByLabel('Height (m)').press('Enter');
  await meeraCard.getByLabel('Build').selectOption('slim');
  await meeraCard.getByLabel('Default pose').selectOption('reach');
  await meeraCard.getByLabel('Shirt').fill('#2f6b70');
  await meeraCard.getByLabel('Pants').fill('#273238');
  await meeraCard.getByLabel('Skin').fill('#ca9476');
  await meeraCard.getByLabel('Hair').fill('#1a1614');

  await page.getByRole('button', { name: 'Frame scene', exact: true }).click();
  await page.waitForTimeout(180);
  await suryaCard.scrollIntoViewIfNeeded();
  await page.screenshot({ path: shotPath('studio-articulated-puppet-ui.png') });

  // 2. Shots -> Actor path per-shot poses (duck, reach, hang) and live camera change check
  await page.locator('[data-section-button="shots"]').click();
  const actorCard = page.locator('.ss-actor-path');
  await expect(actorCard).toBeVisible();
  const previewCanvas = page.locator('.ss-camera-preview canvas');

  await actorCard.getByLabel('Actor').selectOption({ label: 'Surya' });
  await actorCard.getByLabel('Shot pose').selectOption('duck');
  await page.waitForTimeout(120);
  const duckFrame = await previewCanvas.screenshot();

  await actorCard.getByLabel('Shot pose').selectOption('hang');
  await page.waitForTimeout(120);
  const hangFrame = await previewCanvas.screenshot();
  expect(hangFrame.equals(duckFrame)).toBe(false);

  await actorCard.getByLabel('Actor').selectOption({ label: 'Meera' });
  await actorCard.getByLabel('Shot pose').selectOption('reach');

  // Verify Base view drag preserves Shot pose alongside keys
  await page.getByRole('button', { name: 'Base', exact: true }).click();
  const svg = page.getByLabel('Top-down placement grid');
  await expect(svg).toBeVisible();
  await page.getByLabel('Block actor').selectOption({ label: 'Meera' });
  const meeraDot = svg.getByLabel(/Meera keyframe 1 at 0 s/);
  const dotBox = await meeraDot.boundingBox();
  await page.mouse.move(dotBox.x + dotBox.width / 2, dotBox.y + dotBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(dotBox.x + dotBox.width / 2 + 24, dotBox.y + dotBox.height / 2 - 12, { steps: 4 });
  await page.mouse.up();
  await page.getByRole('button', { name: '3D View', exact: true }).click();
  await expect(page.locator('.ss-viewport canvas')).toBeVisible();

  // 3. Scrub playhead across the shot with zero console/page errors
  const scrubber = page.getByLabel('Shot frame');
  for (const frame of ['0', '16', '32', '47']) {
    await scrubber.fill(frame);
    await page.waitForTimeout(60);
  }

  // 4. Save plan & assert puppet + per-shot poses persisted
  await page.getByRole('button', { name: 'Save plan', exact: true }).click();
  const savedJson = await page.evaluate(() => window.savedStudio);
  expect(savedJson).toBeTruthy();
  const saved = JSON.parse(savedJson);

  expect(saved.characters[0].puppet).toEqual({
    height: 1.88,
    build: 'broad',
    shirt: '#b75a3d',
    pants: '#222a36',
    skin: '#c48b6c',
    hair: '#1a1614',
    pose: 'duck',
  });
  expect(saved.characters[1].puppet).toEqual({
    height: 1.62,
    build: 'slim',
    shirt: '#2f6b70',
    pants: '#273238',
    skin: '#ca9476',
    hair: '#1a1614',
    pose: 'reach',
  });
  expect(saved.shots[0].actorPaths.find((p) => p.actor === 0)?.pose).toBe('hang');
  expect(saved.shots[0].actorPaths.find((p) => p.actor === 1)?.pose).toBe('reach');

  // 5. Reload from saved plan and verify full round-trip
  await page.evaluate((json) => localStorage.setItem('anythingoflow-scene-plan', json), savedJson);
  await page.reload();
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await expect(page.locator('.ss-viewport canvas')).toBeVisible();

  await page.locator('[data-section-button="characters"]').click();
  const reloadedSurya = page.locator('[data-studio-panel="characters"] .ss-char').nth(0);
  await expect(reloadedSurya.getByLabel('Height (m)')).toHaveValue('1.88');
  await expect(reloadedSurya.getByLabel('Build')).toHaveValue('broad');
  await expect(reloadedSurya.getByLabel('Default pose')).toHaveValue('duck');
  await expect(reloadedSurya.getByLabel('Shirt')).toHaveValue('#b75a3d');

  await page.locator('[data-section-button="shots"]').click();
  const reloadedActor = page.locator('.ss-actor-path');
  await reloadedActor.getByLabel('Actor').selectOption({ label: 'Surya' });
  await expect(reloadedActor.getByLabel('Shot pose')).toHaveValue('hang');
  await reloadedActor.getByLabel('Actor').selectOption({ label: 'Meera' });
  await expect(reloadedActor.getByLabel('Shot pose')).toHaveValue('reach');

  expect(errors).toEqual([]);
});
