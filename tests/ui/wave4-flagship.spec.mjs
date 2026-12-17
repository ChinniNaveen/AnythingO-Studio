import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

test.use({ channel: 'chrome' });

const SHOT_DIR = path.resolve('test-results', 'wave4-visual');

function svgFrame(label, bg1, bg2, accent) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs>`
    + `<rect width="640" height="360" fill="url(#g)"/>`
    + `<circle cx="480" cy="110" r="56" fill="${accent}" opacity="0.28"/>`
    + `<rect x="44" y="248" width="552" height="68" rx="12" fill="rgba(8,10,16,0.68)"/>`
    + `<text x="64" y="290" fill="#f4f6fb" font-family="sans-serif" font-size="24" font-weight="700">${label}</text>`
    + `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

test('Wave 4A + 4C Films: Animatic player, offline review reel import/apply, and Continuity matrix audit + remake', async ({ page }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

  const frame1 = svgFrame('1.1 — Signal Tower Rooftop', '#1a2740', '#0c1220', '#e6b84c');
  const frame2 = svgFrame('1.2 — Radio Console', '#2b2038', '#110f1a', '#7da6ff');
  const frame3 = svgFrame('2.1 — Storm Catwalk', '#2c1e24', '#0e1118', '#ff8c42');

  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript(({ f1, f2, f3 }) => {
    localStorage.setItem('flows-setup', JSON.stringify({ choice: 'pc', at: '2026-11-22' }));
    localStorage.setItem('flows-welcome-seen', '1');
    localStorage.setItem('flows-film-folder', 'D:/Films/SignalTower');
    localStorage.setItem('flows-theme', 'dark');

    const boardState = {
      name: 'Signal Tower',
      root: 'D:/Films/SignalTower',
      shape: 'wide',
      description: 'Two radio engineers keep a coastal relay alive through a storm.',
      look: { style: 'Rain-soaked coastal drama', palette: 'deep slate, amber sodium glow' },
      problems: [],
      cast: [
        { key: 'ana', name: 'Ana', kind: 'person', wardrobe: 'navy wool coat', description: 'Lead radio engineer', image: f1, scenes: ['1', '2'] },
        { key: 'kian', name: 'Kian', kind: 'person', wardrobe: 'grey fleece jacket', description: 'Tower mechanic', image: f2, scenes: ['1', '2'] },
      ],
      sets: [
        { key: 'rooftop', name: 'Signal Rooftop', image: f1, description: 'Wind-swept relay tower deck.' },
      ],
      scenes: [
        {
          scene: '1',
          title: 'Relay Deck',
          total: 2,
          seconds: 7,
          pictures: [f1],
          setting: { time: 'Dusk', weather: 'Light mist', light: 'Warm tungsten desk lamp' },
          continuity: { cast: {}, props: {} },
        },
        {
          scene: '2',
          title: 'Storm Catwalk',
          total: 1,
          seconds: 4,
          pictures: [f3],
          setting: { time: 'Night', weather: 'Heavy rain', light: 'Harsh neon strobe' },
          continuity: {
            cast: { Ana: { outfit: 'yellow rain parka', physicalState: 'drenched hair', carriedProps: 'signal lantern' } },
            props: {},
          },
        },
      ],
      shots: [
        {
          id: 'shot-1-1',
          number: '1.1',
          scene: '1',
          title: 'Rooftop horizon',
          duration: 3.5,
          stage: 'still',
          mark: '',
          note: '',
          start: f1,
          between: [],
          end: null,
          otherStills: [],
          takes: [],
          picked: null,
          audio: [],
          characters: 'Ana',
          speakers: ['Ana'],
          lines: [{ speaker: 'Ana', line: 'The outer beacon just dropped.' }],
          action: 'Ana scans the darkening bay.',
          steps: { image: true, voice: true, clip: false, talk: false, approved: false },
        },
        {
          id: 'shot-1-2',
          number: '1.2',
          scene: '1',
          title: 'Console warning',
          duration: 3.5,
          stage: 'still',
          mark: '',
          note: '',
          start: f2,
          between: [],
          end: null,
          otherStills: [],
          takes: [],
          picked: null,
          audio: [],
          characters: 'Ana, Kian',
          speakers: ['Kian'],
          lines: [{ speaker: 'Kian', line: 'Switching to backup cells now.' }],
          action: 'Kian flips the copper breakers.',
          steps: { image: true, voice: true, clip: false, talk: false, approved: false },
        },
        {
          id: 'shot-2-1',
          number: '2.1',
          scene: '2',
          title: 'Catwalk crossing',
          duration: 4.0,
          stage: 'still',
          mark: '',
          note: '',
          start: f3,
          between: [],
          end: null,
          otherStills: [],
          takes: [],
          picked: null,
          audio: [],
          characters: 'Ana, Kian',
          speakers: [],
          lines: [],
          action: 'Ana crosses the slick catwalk in driving rain.',
          frameDrift: { file: '2.1.mp4', score: 0.78, level: 'drift', suggestRemake: true, message: 'Frame 0 shifted slightly', at: '2026-11-22T12:00:00Z' },
          steps: { image: true, voice: true, clip: false, talk: false, approved: false },
        },
      ],
    };

    window.__wave4Calls = [];

    window.desktop = {
      platform: 'win32',
      filmBoardChoose: async () => 'D:/Films/SignalTower',
      filmBoardRead: async () => structuredClone(boardState),
      filmBoardSave: async () => ({ ok: true }),
      filmBoardUndoState: async () => ({ undo: 0, redo: 0 }),
      filmBoardUpdateDetails: async (change) => {
        window.__wave4Calls.push({ kind: 'filmBoardUpdateDetails', change });
        if (change?.sceneContinuity) {
          const sc = boardState.scenes.find((s) => s.scene === String(change.sceneContinuity.sceneId));
          if (sc) {
            sc.continuity = sc.continuity || { cast: {}, props: {} };
            if (change.sceneContinuity.characterName && change.sceneContinuity.patch) {
              sc.continuity.cast[change.sceneContinuity.characterName] = { ...change.sceneContinuity.patch };
            }
            if (change.sceneContinuity.scenePatch) {
              sc.setting = {
                ...(sc.setting || {}),
                light: change.sceneContinuity.scenePatch.lighting ?? sc.setting?.light,
                toneLock: Boolean(change.sceneContinuity.scenePatch.toneLock),
              };
            }
          }
        }
        return structuredClone(boardState);
      },
      wave4ExportAnimatic: async (req) => {
        window.__wave4Calls.push({ kind: 'wave4ExportAnimatic', req });
        return {
          ok: true,
          file: 'D:/Films/SignalTower/07-export/signal-tower-review-reel.html',
          folder: 'D:/Films/SignalTower/07-export',
          shotCount: 3,
          totalSeconds: 11,
          embeddedFrames: 3,
        };
      },
      wave4ImportReview: async (req) => {
        window.__wave4Calls.push({ kind: 'wave4ImportReview', req });
        const review = {
          version: 1,
          filmName: 'Signal Tower',
          reviewer: 'Jordan',
          shots: [
            { shotId: 'shot-1-1', shotNumber: '1.1', status: 'approve', note: 'Great framing on the horizon.' },
            { shotId: 'shot-2-1', shotNumber: '2.1', status: 'remake', note: 'Hold wider on the rain catwalk.' },
          ],
        };
        if (req?.apply === true) {
          const s1 = boardState.shots.find((s) => s.id === 'shot-1-1');
          const s3 = boardState.shots.find((s) => s.id === 'shot-2-1');
          if (s1) { s1.mark = 'OK'; s1.note = '[Jordan] Great framing on the horizon.'; }
          if (s3) { s3.mark = 'REDO'; s3.note = '[Jordan] Hold wider on the rain catwalk.'; }
          return { ok: true, persisted: true, appliedCount: 2, board: structuredClone(boardState) };
        }
        return {
          ok: true,
          review,
          reviewer: 'Jordan',
          unmatched: [],
          entries: [
            { shotId: 'shot-1-1', shotNumber: '1.1', title: 'Rooftop horizon', currentMark: '', nextMark: 'OK', status: 'approve', note: 'Great framing on the horizon.' },
            { shotId: 'shot-2-1', shotNumber: '2.1', title: 'Catwalk crossing', currentMark: '', nextMark: 'REDO', status: 'remake', note: 'Hold wider on the rain catwalk.' },
          ],
        };
      },
      wave4ContinuityCheck: async () => {
        window.__wave4Calls.push({ kind: 'wave4ContinuityCheck' });
        return { ok: true, scannedSheets: ['02-cast/ana.png'] };
      },
      wave4SendToRemake: async (req) => {
        window.__wave4Calls.push({ kind: 'wave4SendToRemake', req });
        const s3 = boardState.shots.find((s) => s.id === 'shot-2-1');
        if (s3) s3.mark = 'REDO';
        return { ok: true, persisted: true, appliedCount: (req?.actions || []).length, board: structuredClone(boardState) };
      },
      pluginStatus: async () => ({ providers: [] }),
      narrators: async () => ({ narrators: [] }),
      brainRead: async () => ({ studio: { version: 1, facts: [], rules: [], verdicts: [], decisions: [] }, film: null }),
      showFolder: async () => true,
    };
  }, { f1: frame1, f2: frame2, f3: frame3 });

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Films', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Storyboard' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Continuity' })).toBeVisible();

  // Open the film via "Open a film" button
  await page.getByRole('button', { name: 'Open a film' }).click();

  // Storyboard tab -> Play animatic modal
  await page.getByRole('tab', { name: 'Storyboard' }).click();
  const playAnimBtn = page.getByRole('button', { name: 'Play animatic' });
  await expect(playAnimBtn).toBeVisible();
  await playAnimBtn.click();

  const animModal = page.getByRole('dialog', { name: 'Animatic player and client review' });
  await expect(animModal).toBeVisible();
  await expect(animModal).toContainText('Animatic preview — Signal Tower');
  await expect(animModal).toContainText('The outer beacon just dropped.');

  // Filter by Scene 2 -> export offline review reel -> verify scene='2' passed -> restore Whole film
  await animModal.getByLabel('Filter animatic by scene').selectOption('2');
  await animModal.getByRole('button', { name: 'Export review reel (.html)' }).click();
  await expect(animModal).toContainText('signal-tower-review-reel.html');
  const exportCall = await page.evaluate(() => window.__wave4Calls.find((c) => c.kind === 'wave4ExportAnimatic'));
  expect(exportCall?.req?.scene).toBe('2');
  await animModal.getByLabel('Filter animatic by scene').selectOption('');

  // Import client review JSON -> preview diff -> verify modal below header & stage NOT crushed -> capture screenshot -> apply feedback
  await animModal.getByRole('button', { name: 'Import client review (.review.json)' }).click();
  await expect(animModal).toContainText('Jordan');
  await expect(animModal).toContainText('Great framing on the horizon.');
  const animRect = await animModal.boundingBox();
  const headerRect = await page.locator('header.app-shell-header').boundingBox();
  const stageRect = await animModal.locator('.w4-animatic-stage').boundingBox();
  expect(animRect.y).toBeGreaterThanOrEqual(headerRect.y + headerRect.height - 1);
  expect(stageRect.height).toBeGreaterThanOrEqual(190);
  await page.screenshot({ path: path.join(SHOT_DIR, 'wave4-animatic-dark.png') });

  await animModal.getByRole('button', { name: /Apply feedback \(2\)/ }).click();
  await expect(animModal).toContainText('Applied client feedback to 2 shots');
  await animModal.getByRole('button', { name: 'Done' }).click();
  await expect(animModal).toBeHidden();

  // Verify storyboard tiles now reflect OK and REDO marks from applied client feedback
  await expect(page.locator('.shot-mark.ok')).toHaveCount(1);
  await expect(page.locator('.shot-mark.redo')).toHaveCount(1);

  // Switch to Continuity tab (Track 4C)
  await page.getByRole('tab', { name: 'Continuity' }).click();
  const contPanel = page.locator('.w4-continuity');
  await expect(contPanel).toBeVisible();
  await expect(contPanel).toContainText('Continuity matrix');
  await expect(contPanel).toContainText('yellow rain parka');

  // Edit an inline scene continuity override for Ana in Scene 2
  await contPanel.locator('td', { hasText: /yellow rain parka/i }).getByRole('button', { name: 'Edit' }).click();
  await expect(contPanel).toContainText('Edit Scene 2');
  await contPanel.getByLabel('Outfit override').fill('soaked silver poncho');
  await contPanel.getByLabel('Props carried').fill('signal lantern, coiled rope');
  await contPanel.getByLabel('Scene lighting').fill('stormy sodium glow');
  await contPanel.getByRole('button', { name: 'Save override' }).click();
  await expect(contPanel).toContainText('soaked silver poncho');

  // Run continuity check & send findings to re-make list
  await contPanel.getByRole('button', { name: 'Run continuity check' }).click();
  await page.screenshot({ path: path.join(SHOT_DIR, 'wave4-continuity-dark.png') });
  const sendRemakeBtn = contPanel.getByRole('button', { name: /Send to re-make list/ });
  await expect(sendRemakeBtn).toBeEnabled();
  await sendRemakeBtn.click();
  await expect(contPanel).toContainText('Sent');

  // Verify IPC calls recorded cleanly
  const calls = await page.evaluate(() => window.__wave4Calls.map((c) => c.kind));
  expect(calls).toContain('wave4ExportAnimatic');
  expect(calls).toContain('wave4ImportReview');
  expect(calls).toContain('filmBoardUpdateDetails');
  expect(calls).toContain('wave4ContinuityCheck');
  expect(calls).toContain('wave4SendToRemake');

  // Switch to Light mode at 1280x720 and check zero horizontal overflow
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(260);
  await page.screenshot({ path: path.join(SHOT_DIR, 'wave4-continuity-light-1280.png') });

  const overflow = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollW).toBeLessThanOrEqual(overflow.clientW + 2);
  expect(errors).toEqual([]);
});

test('Wave 4B Brand Kits (Settings & Editor), Motion Preset Picker, and Post Pack export across 1400x860 Dark & 1280x720 Light', async ({ page }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript(() => {
    localStorage.setItem('flows-setup', JSON.stringify({ choice: 'pc', at: '2026-11-22' }));
    localStorage.setItem('flows-welcome-seen', '1');
    localStorage.setItem('flows-theme', 'dark');

    let changed = 100;
    const brandsState = {
      activeId: '',
      brands: [],
    };
    const cutState = {
      version: 1,
      size: { w: 1920, h: 1080 },
      fps: 30,
      background: '#000000',
      nextId: 10,
      lanes: [
        {
          id: 'video',
          kind: 'video',
          items: [
            { id: 'v1', path: 'D:/Film/shot-1.mp4', start: 0, length: 3.0, in: 0, speed: 1, volume: 1, audio: false },
            { id: 'v2', path: 'D:/Film/shot-2.mp4', start: 3.0, length: 3.0, in: 0, speed: 1, volume: 1, audio: false },
          ],
        },
        { id: 'title', kind: 'title', items: [{ id: 't1', start: 0.2, length: 2.5, text: 'Signal Tower', style: {} }] },
        { id: 'caption', kind: 'caption', items: [{ id: 'c1', start: 0.5, length: 2.0, text: 'Watch till the end.', style: {} }] },
        { id: 'sound', kind: 'sound', items: [] },
        { id: 'overlay', kind: 'overlay', items: [] },
      ],
      history: { undo: [], redo: [] },
    };

    window.__w4bCalls = [];

    window.desktop = {
      platform: 'win32',
      studioFoldersGet: async () => ({ folders: [] }),
      brandList: async () => ({ ok: true, brands: structuredClone(brandsState.brands), activeId: brandsState.activeId }),
      brandCreate: async (draft) => {
        window.__w4bCalls.push({ kind: 'brandCreate', draft });
        const brand = { ...draft, id: 'brand-signal' };
        brandsState.brands.push(brand);
        return { ok: true, brand: structuredClone(brand), brands: structuredClone(brandsState.brands), activeId: brandsState.activeId };
      },
      brandUpdate: async (id, draft) => {
        window.__w4bCalls.push({ kind: 'brandUpdate', id, draft });
        const idx = brandsState.brands.findIndex((b) => b.id === id);
        if (idx >= 0) brandsState.brands[idx] = { ...brandsState.brands[idx], ...draft, id };
        return { ok: true, brand: structuredClone(brandsState.brands[idx]), brands: structuredClone(brandsState.brands), activeId: brandsState.activeId };
      },
      brandRemove: async (id) => {
        brandsState.brands = brandsState.brands.filter((b) => b.id !== id);
        if (brandsState.activeId === id) brandsState.activeId = '';
        return { ok: true, brands: structuredClone(brandsState.brands), activeId: brandsState.activeId };
      },
      brandSetActive: async (id) => {
        window.__w4bCalls.push({ kind: 'brandSetActive', id });
        brandsState.activeId = id;
        return { ok: true, brands: structuredClone(brandsState.brands), activeId: brandsState.activeId };
      },
      brandPickLogo: async () => 'D:/Brand/signal-logo.png',
      wave4AddMotionPreset: async (req) => {
        window.__w4bCalls.push({ kind: 'wave4AddMotionPreset', req });
        return { ok: true, file: 'D:/Film/07-export/motion/lower-third-wide.html', presetId: req.presetId, duration: req.duration };
      },
      wave4ExportPostPack: async (req) => {
        window.__w4bCalls.push({ kind: 'wave4ExportPostPack', req });
        return {
          ok: true,
          folder: 'D:/Exports/trailer-post-pack',
          manifestFile: 'D:/Exports/trailer-post-pack/post-pack.json',
          files: ['D:/Exports/trailer-post-pack/video.mp4', 'D:/Exports/trailer-post-pack/captions.txt', 'D:/Exports/trailer-post-pack/post-pack.json'],
        };
      },
      cutRun: async (name, args = {}) => {
        if (name === 'cut_list') return { cuts: [{ cut: 'trailer', file: 'D:/Film/07-export/trailer.cut.json', size: '1920x1080' }] };
        if (name === 'cut_film') return { root: 'D:/Film', name: 'Signal Tower', shots: [], shape: 'wide', music: '' };
        if (name === 'cut_get') return { cut: 'trailer', file: 'D:/Film/07-export/trailer.cut.json', data: structuredClone(cutState), changed };
        if (name === 'cut_changed') return { changed };
        if (name === 'cut_frame') return { mimeType: 'image/png', image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=' };
        if (name === 'cut_strip') return { image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', frames: 4, seconds: 3 };
        if (name === 'cut_versions') return { versions: [], stems: [] };
        if (name === 'cut_edit') {
          window.__w4bCalls.push({ kind: 'cut_edit', edit: args.edit });
          changed += 1;
          return { cut: 'trailer', file: 'D:/Film/07-export/trailer.cut.json', data: structuredClone(cutState), changed };
        }
        if (name === 'cut_add_animation') {
          window.__w4bCalls.push({ kind: 'cut_add_animation', args });
          cutState.lanes.find((l) => l.id === 'overlay').items.push({
            id: `ov${cutState.nextId++}`,
            path: args.page,
            start: args.start || 0,
            length: 4,
          });
          changed += 1;
          return { seconds: 4, drawn_again: true };
        }
        return {};
      },
      soundLibrary: async () => ({ folder: 'D:/Sounds', items: [] }),
      pluginStatus: async () => ({ providers: [] }),
      brainRead: async () => ({ studio: { version: 1, facts: [], rules: [], verdicts: [], decisions: [] }, film: null }),
    };
  });

  await page.goto('/');

  // 1. Open Brand Kits from Settings -> create "Signal Studios" -> set active
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /Brand Kits/ }).click();
  const brandModal = page.getByRole('dialog', { name: 'Brand kits' });
  await expect(brandModal).toBeVisible();
  await brandModal.getByLabel('Brand name').fill('Signal Studios');
  await brandModal.getByLabel('Channel handle').fill('@signalstudios');
  await brandModal.getByLabel('Call to action').fill('Subscribe for Episode 2');
  await brandModal.getByRole('button', { name: 'Create brand' }).click();
  await expect(brandModal).toContainText('Saved "Signal Studios"');
  await brandModal.getByRole('button', { name: 'Set as active' }).click();
  await expect(brandModal).toContainText('Active brand');
  await page.screenshot({ path: path.join(SHOT_DIR, 'wave4-brand-kit-dark.png') });
  await brandModal.getByRole('button', { name: 'Done' }).click();
  await expect(brandModal).toBeHidden();

  // 2. Open Editor -> verify Brand button is highlighted active -> Apply to current cut
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Editor', exact: true }).click();
  await expect(page.locator('.cut-editor')).toBeVisible();
  const brandToolbarBtn = page.locator('.cut-toolbar button.cut-brand-active');
  await expect(brandToolbarBtn).toBeVisible();
  await brandToolbarBtn.click();
  await expect(brandModal).toBeVisible();
  await brandModal.getByRole('button', { name: 'Apply to current cut' }).click();
  await expect(brandModal).toContainText('Applied "Signal Studios" styles');
  await brandModal.getByRole('button', { name: 'Done' }).click();

  // 3. Open Motion preset picker in Editor inspector -> pick Lower Third + 9:16 Vertical -> Add to timeline
  await page.getByRole('button', { name: 'Motion preset' }).click();
  const motionModal = page.getByRole('dialog', { name: 'Motion graphic presets' });
  await expect(motionModal).toBeVisible();
  await motionModal.getByRole('button', { name: /Lower Third/i }).click();
  await motionModal.getByRole('button', { name: /9:16/i }).click();
  await page.screenshot({ path: path.join(SHOT_DIR, 'wave4-motion-preset-dark.png') });
  await motionModal.getByRole('button', { name: 'Add to timeline' }).click();
  await expect(motionModal).toBeHidden();
  await expect(page.locator('.cut-lane.overlay .cut-item')).toHaveCount(1);

  // 4. Click Post pack in toolbar and verify aligned packName / title / captionText / brandId payload
  await page.getByRole('button', { name: 'Post pack', exact: true }).click();
  await expect(page.locator('.movie-message')).toContainText('Post pack saved');

  // Verify IPC sequence and exact Post Pack payload
  const calls = await page.evaluate(() => window.__w4bCalls.map((c) => c.kind));
  expect(calls).toContain('brandCreate');
  expect(calls).toContain('brandSetActive');
  expect(calls).toContain('cut_edit');
  expect(calls).toContain('wave4AddMotionPreset');
  expect(calls).toContain('cut_add_animation');
  expect(calls).toContain('wave4ExportPostPack');
  const postPackReq = await page.evaluate(() => window.__w4bCalls.find((c) => c.kind === 'wave4ExportPostPack')?.req);
  expect(postPackReq?.packName).toBe('trailer');
  expect(postPackReq?.title).toBe('trailer');
  expect(postPackReq?.captionText).toContain('Signal Tower');
  expect(postPackReq?.captionText).toContain('Watch till the end.');
  expect(postPackReq?.brandId).toBe('brand-signal');

  // 5. Verify 1280x720 Light mode Editor toolbar + Motion Preset modal have zero horizontal overflow
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(260);
  await page.screenshot({ path: path.join(SHOT_DIR, 'wave4-editor-light-1280.png') });

  const layoutCheck = await page.evaluate(() => {
    const toolbar = document.querySelector('.cut-toolbar');
    const tbRect = toolbar ? toolbar.getBoundingClientRect() : { right: 0 };
    const brandBtn = toolbar?.querySelector('button.cut-brand-active')?.getBoundingClientRect();
    const exportBtn = toolbar?.querySelector('button.primary')?.getBoundingClientRect();
    return {
      docScrollW: document.documentElement.scrollWidth,
      docClientW: document.documentElement.clientWidth,
      toolbarScrollW: toolbar ? toolbar.scrollWidth : 0,
      toolbarClientW: toolbar ? toolbar.clientWidth : 0,
      toolbarRight: tbRect.right,
      toolbarRowDelta: brandBtn && exportBtn ? Math.abs(exportBtn.top - brandBtn.top) : 0,
    };
  });
  expect(layoutCheck.docScrollW).toBeLessThanOrEqual(layoutCheck.docClientW + 2);
  expect(layoutCheck.toolbarScrollW).toBeLessThanOrEqual(layoutCheck.toolbarClientW + 2);
  expect(layoutCheck.toolbarRowDelta).toBeLessThanOrEqual(6);

  await page.getByRole('button', { name: 'Motion preset' }).click();
  await expect(motionModal).toBeVisible();
  const motionRect = await motionModal.boundingBox();
  const shellHead = await page.locator('header.app-shell-header').boundingBox();
  expect(motionRect.y).toBeGreaterThanOrEqual(shellHead.y + shellHead.height - 1);
  await page.screenshot({ path: path.join(SHOT_DIR, 'wave4-motion-preset-light-1280.png') });
  await motionModal.getByRole('button', { name: 'Cancel' }).click();

  expect(errors).toEqual([]);
});
