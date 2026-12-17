import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

test.use({ channel: 'chrome' });

const SHOT_DIR = path.resolve('test-results', 'wave3-visual');

test('Wave 3 Editor: Find beats, onset markers, Snap clips to beats, and Auto-captions from narration timings', async ({ page }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript(() => {
    localStorage.setItem('flows-setup', JSON.stringify({ choice: 'pc', at: '2026-11-22' }));
    localStorage.setItem('flows-welcome-seen', '1');

    // Stateful mock Cut backend backing cut_list, cut_get, cut_beats, cut_timings, and cut_edit.
    let changed = 100;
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
            { id: 'v1', path: 'D:/Film/shot-1.mp4', start: 0.09, length: 1.9, in: 0, speed: 1, volume: 1, audio: false },
            { id: 'v2', path: 'D:/Film/shot-2.mp4', start: 2.11, length: 2.0, in: 0, speed: 1, volume: 1, audio: false },
          ],
        },
        { id: 'title', kind: 'title', items: [] },
        { id: 'caption', kind: 'caption', items: [] },
        {
          id: 'sound',
          kind: 'sound',
          items: [
            { id: 's1', path: 'D:/Film/score.mp3', start: 0, length: 6.0, in: 0, speed: 1, volume: 1, audio: true },
          ],
        },
        { id: 'songs', kind: 'sound', items: [] },
        {
          id: 'dialogue',
          kind: 'sound',
          items: [
            { id: 's2', path: 'D:/Film/narration-v001.mp3', start: 0.5, length: 3.6, in: 0, speed: 1, volume: 1, audio: true },
          ],
        },
        { id: 'effects', kind: 'sound', items: [] },
        { id: 'ambience', kind: 'sound', items: [] },
        { id: 'overlay', kind: 'overlay', items: [] },
      ],
      history: { undo: [], redo: [] },
    };

    const sampleTimings = {
      version: 1,
      narrator: 'Clara',
      lang: 'en',
      audioFile: 'narration-v001.mp3',
      totalSeconds: 3.6,
      segments: [
        {
          index: 0,
          text: 'The harbour mist cleared at dawn.',
          start: 0,
          end: 2.0,
          duration: 2.0,
          pauseAfter: 0.4,
          words: [
            { word: 'The', offset: 0, start: 0, end: 0.3 },
            { word: 'harbour', offset: 0.3, start: 0.3, end: 0.7 },
            { word: 'mist', offset: 0.7, start: 0.7, end: 1.0 },
            { word: 'cleared', offset: 1.0, start: 1.0, end: 1.4 },
            { word: 'at', offset: 1.4, start: 1.4, end: 1.6 },
            { word: 'dawn.', offset: 1.6, start: 1.6, end: 2.0 },
          ],
        },
        {
          index: 1,
          text: 'Set sail now.',
          start: 2.4,
          end: 3.6,
          duration: 1.2,
          pauseAfter: 0,
          words: [
            { word: 'Set', offset: 0, start: 2.4, end: 2.8 },
            { word: 'sail', offset: 0.4, start: 2.8, end: 3.2 },
            { word: 'now.', offset: 0.8, start: 3.2, end: 3.6 },
          ],
        },
      ],
    };

    window.__cutEdits = [];
    const applyOne = (cmd) => {
      if (cmd.command === 'batch') {
        for (const sub of cmd.commands || []) applyOne(sub);
        return;
      }
      if (cmd.command === 'move') {
        for (const lane of cutState.lanes) {
          const item = lane.items.find((i) => i.id === cmd.id);
          if (item) item.start = cmd.start;
        }
      } else if (cmd.command === 'addItem') {
        const lane = cutState.lanes.find((l) => l.id === (cmd.lane || 'caption'));
        if (lane) {
          const id = `c${cutState.nextId++}`;
          lane.items.push({ id, start: cmd.start, length: cmd.length, text: cmd.text, style: cmd.style || {}, highlight: cmd.highlight });
        }
      }
    };

    window.desktop = {
      platform: 'win32',
      cutRun: async (name, args = {}) => {
        if (name === 'cut_list') return { cuts: [{ cut: 'trailer', file: 'D:/Film/07-export/trailer.cut.json' }] };
        if (name === 'cut_film') return { root: 'D:/Film', name: 'Harbour Dawn', shots: [], shape: 'wide', music: 'D:/Film/score.mp3', tempo: 0 };
        if (name === 'cut_get') return { cut: 'trailer', file: 'D:/Film/07-export/trailer.cut.json', data: structuredClone(cutState), changed };
        if (name === 'cut_changed') return { changed };
        if (name === 'cut_frame') return { image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=' };
        if (name === 'cut_wave') return { seconds: 6, peaks: Array.from({ length: 120 }, (_, i) => 0.25 + 0.5 * Math.abs(Math.sin(i * 0.4))) };
        if (name === 'cut_strip') return { image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', frames: 4, seconds: 2 };
        if (name === 'cut_versions') return { versions: [], stems: [] };
        if (name === 'cut_beats') {
          return {
            seconds: 6.0,
            bpm: 120,
            onsets: [
              { time: 0.0, strength: 1.0 },
              { time: 0.5, strength: 0.8 },
              { time: 1.0, strength: 0.9 },
              { time: 1.5, strength: 0.8 },
              { time: 2.0, strength: 1.0 },
              { time: 2.5, strength: 0.8 },
              { time: 3.0, strength: 0.9 },
            ],
          };
        }
        if (name === 'cut_timings') {
          if (String(args.path || '').includes('narration')) return { found: true, path: 'D:/Film/narration-v001.timings.json', timings: sampleTimings };
          return { found: false, path: '', timings: null };
        }
        if (name === 'cut_edit') {
          window.__cutEdits.push(args.edit);
          applyOne(args.edit);
          changed += 1;
          return { cut: 'trailer', file: 'D:/Film/07-export/trailer.cut.json', data: structuredClone(cutState), changed };
        }
        return {};
      },
      soundLibrary: async () => ({ folder: 'D:/Sounds', items: [] }),
      pluginStatus: async () => ({ providers: [] }),
      brainRead: async () => ({ studio: { version: 1, facts: [], rules: [], verdicts: [], decisions: [] }, film: null }),
    };
  });

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Editor', exact: true }).click();
  await expect(page.locator('.cut-editor')).toBeVisible();
  await expect(page.locator('.cut-lane.video .cut-item')).toHaveCount(2);

  // 1. Click Find beats -> BPM auto-fills to 120 and onset markers appear on the ruler.
  await page.getByRole('button', { name: 'Find beats', exact: true }).click();
  await expect(page.getByLabel('Beats per minute')).toHaveValue('120');
  await expect(page.locator('.cut-beat-onset')).toHaveCount(7);

  // 2. Click Snap clips to beats -> both video clips snap in one batch command.
  await page.getByRole('button', { name: 'Snap clips to beats', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__cutEdits.length)).toBeGreaterThanOrEqual(1);
  const snapBatch = await page.evaluate(() => window.__cutEdits[0]);
  expect(snapBatch.command).toBe('batch');
  expect(snapBatch.commands).toEqual([
    { command: 'move', id: 'v1', start: 0 },
    { command: 'move', id: 'v2', start: 2 },
  ]);

  // 3. Select the narration audio clip -> Auto-captions (2 lines) appears and spawns timed captions.
  await page.locator('.cut-lane.dialogue .cut-item').first().click();
  const autoCapBtn = page.getByRole('button', { name: /Auto-captions \(2 lines\)/ });
  await expect(autoCapBtn).toBeVisible();
  await autoCapBtn.click();
  await expect(page.locator('.cut-lane.caption .cut-item')).toHaveCount(2);

  await page.screenshot({ path: path.join(SHOT_DIR, 'editor-beats-captions-dark.png') });
  expect(errors).toEqual([]);
});

test('Wave 3 H3 FL2VA exact first-frame toggle, Chat Save to Brain, and Studio Brain cues across Sound & 3D Studio (Dark & Light)', async ({ page }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => {
    localStorage.setItem('flows-setup', JSON.stringify({ choice: 'pc', at: '2026-11-22' }));
    localStorage.setItem('flows-welcome-seen', '1');
    localStorage.setItem('flows-video-maker', 'h3-picture');
    localStorage.setItem('flows-h3-licence', 'agreed 2026-11-22');

    window.__brainSaves = [];
    let chatListener = null;
    const studioBrain = {
      version: 1,
      facts: [
        { id: 'f1', text: 'Warm acoustic cello and soft piano for evening scenes.', area: 'music', about: '', source: 'You', date: '2026-11-22' },
        { id: 'f2', text: 'Keep 35mm cinema lens height around eye level (1.6 m).', area: '3d', about: '', source: 'You', date: '2026-11-22' },
      ],
      rules: [],
      verdicts: [],
      decisions: [],
    };

    window.desktop = {
      platform: 'win32',
      h3Licence: async () => ({ agreed: true }),
      h3LicenceAgree: async () => ({ agreed: true }),
      pluginStatus: async () => ({ providers: [] }),
      soundLibrary: async () => ({ folder: 'D:/Sounds', items: [] }),
      soundMake: async () => ({ library: { folder: 'D:/Sounds', items: [] } }),
      songReady: async () => ({ stems: true, problem: '' }),
      songMake: async () => ({ library: { folder: 'D:/Sounds', items: [] } }),
      narrators: async () => ({ folder: 'D:/Sounds', narrators: [] }),
      narrate: async () => ({ item: {}, library: { folder: 'D:/Sounds', items: [] } }),
      brainRead: async () => ({ studio: structuredClone(studioBrain), film: null, root: '', filmName: '' }),
      brainChange: async (req) => {
        window.__brainSaves.push(req);
        if (req?.add?.text) {
          studioBrain.facts.push({
            id: `f${studioBrain.facts.length + 1}`,
            text: req.add.text,
            area: req.add.area || 'all',
            about: '',
            source: req.add.source || 'From chat',
            date: '2026-11-22',
          });
        }
        return { scope: req.scope || 'studio', brain: structuredClone(studioBrain) };
      },
      chatBrains: async () => ({ claude: true, qwen: '', gpt: '', gemini: '' }),
      chatHistoryList: async () => [],
      chatHistoryNewId: async () => 'chat-wave3-1',
      chatHistorySave: async () => ({}),
      onChatEvent: (cb) => { chatListener = cb; return () => { chatListener = null; }; },
      chatSend: async ({ text }) => {
        chatListener?.({ kind: 'text', text: `Remember for ${text}: prefer warm golden key lighting with soft rain ambience.` });
        return { sessionId: 'sess-1' };
      },
      chatStop: async () => {},
      sceneSettings: async () => ({ executable: '', outputRoot: 'D:/Scenes' }),
      sceneList: async () => [],
      projectAssetsList: async () => ({ items: [] }),
      polyhavenModels: async () => [],
      cutRun: async () => ({ onsets: [], bpm: 0, peaks: [], seconds: 0 }),
      pickFiles: async () => [],
    };
  });

  await page.goto('/');

  // 1. Image & Video -> Video tab: verify MiniMax H3 "Start exactly on my picture" FL2VA toggle.
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Image & Video', exact: true }).click();
  await page.getByRole('tab', { name: 'Video', exact: true }).click();
  const exactToggle = page.locator('.h3-exact-toggle');
  await expect(exactToggle).toBeVisible();
  await expect(exactToggle).toContainText('Start exactly on my picture');
  await expect(exactToggle).toContainText('Reference-guided mode');
  await exactToggle.locator('input[type="checkbox"]').check();
  await expect(exactToggle).toContainText('Pins frame 0 directly to your picture');
  await page.screenshot({ path: path.join(SHOT_DIR, 'videomaker-h3-fl2va-dark.png') });

  // 2. ChatPanel: send a prompt, click 1-click Save to Brain on the AI reply, verify toast & brainChange call.
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  const chatInput = page.getByLabel('Your message');
  await expect(chatInput).toBeVisible();
  await chatInput.fill('evening lighting');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const saveBrainBtn = page.getByRole('button', { name: 'Save to Brain', exact: true });
  await expect(saveBrainBtn).toBeVisible();
  await saveBrainBtn.click();
  await expect(page.locator('.chat-brain-toast')).toContainText('Saved to Studio Brain.');
  await expect(page.getByRole('button', { name: 'Saved to Brain', exact: true })).toBeDisabled();
  const saves = await page.evaluate(() => window.__brainSaves);
  expect(saves.length).toBe(1);
  expect(saves[0].scope).toBe('studio');
  expect(saves[0].add.text).toMatch(/warm golden key lighting/i);
  await page.screenshot({ path: path.join(SHOT_DIR, 'chat-save-to-brain-dark.png') });
  await page.getByRole('button', { name: 'Close the chat', exact: true }).click();

  // 3. Sound -> Music: verify Studio Brain cue bar in Dark & Light modes.
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Sound', exact: true }).click();
  const brainBar = page.locator('.sound-studio .brain-cue-bar').first();
  await expect(brainBar).toBeVisible();
  await expect(brainBar).toContainText('Studio Brain');
  await expect(brainBar).toContainText(/active note/);

  // Toggle to Light mode via Settings so we verify Light theme visual quality too!
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  await page.screenshot({ path: path.join(SHOT_DIR, 'sound-brain-light.png') });

  expect(errors).toEqual([]);
});
