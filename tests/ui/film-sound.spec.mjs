import { test, expect } from '@playwright/test';

test('Sound is its own workspace (not a Films tab), uses the film opened in Films, and allows a scene cue to be edited and reviewed', async ({ page }) => {
  await page.addInitScript(() => {
    const root = 'D:/sound-test';
    const board = { name: 'Sound test', root, scenes: [{ scene: '1', title: 'Bridge', total: 1, seconds: 3 }],
      shots: [{ id: 'shot-1', scene: '1', number: '1.1', title: 'Entrance', lines: [], speakers: [], otherStills: [], takes: [], steps: {}, stage: 'story' }],
      cast: [], sets: [], problems: [], counts: {}, steps: {}, look: {}, bible: { characters: {}, locations: {} } };
    let plan = { version: 1, revision: 0, assets: [], cues: [], pictureSound: true };
    window.desktop = {
      movieStatus: async () => ({}), filmBoardChoose: async () => root, filmBoardRead: async () => board,
      filmSoundRead: async () => plan,
      filmSoundImport: async () => {
        plan = { ...plan, revision: 1, assets: [{ id: 'rain', name: 'Rain', durationMs: 3000, file: 'D:/sound-test/rain.wav' }] };
        return plan;
      },
      filmSoundChange: async (_, revision, command) => {
        if (revision !== plan.revision) throw new Error('Stale sound plan');
        plan = { ...plan, revision: plan.revision + 1, cues: [{ id: 'cue', ...command.cue }] };
        window.savedSound = plan;
        return plan;
      },
      filmSoundReview: async () => ({ file: 'D:/sound-test/review.mp4', clips: 1, seconds: 3, cueCount: 1, placements: plan.cues.map(cue => ({ ...cue, startMs: cue.offsetMs })) }),
    };
  });
  await page.goto('/');
  const workspaces = page.getByRole('navigation', { name: 'Workspaces' });
  await workspaces.getByRole('button', { name: 'Films', exact: true }).click();
  await page.getByRole('button', { name: 'Open a film', exact: true }).click();
  await expect(page.getByText('Sound test', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Sound', exact: true })).toHaveCount(0);
  await workspaces.getByRole('button', { name: 'Sound', exact: true }).click();
  await page.getByRole('tab', { name: 'Film sound', exact: true }).click();
  await page.getByRole('button', { name: 'Ambience', exact: true }).click();
  await page.getByLabel('Show cues for').selectOption('1');
  await page.getByRole('button', { name: 'Choose audio file', exact: true }).click();
  await page.getByLabel('Start offset (s)').fill('0.125');
  await page.getByRole('button', { name: 'Save cue', exact: true }).click();
  await expect(page.getByText('Rain', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.savedSound.cues[0])).toMatchObject({ track: 'ambience', scope: 'scene', target: '1', offsetMs: 125 });
  await workspaces.getByRole('button', { name: 'Sound', exact: true }).click();
  await page.getByRole('button', { name: 'Mix & Review', exact: true }).click();
  await page.getByRole('button', { name: 'Render review', exact: true }).click();
  await expect(page.locator('.sound-review video')).toHaveCount(1);
  await expect(page.getByLabel('Ambience cue positions').getByText('Rain')).toBeVisible();
});

test('Speak this line makes a take in the character voice and saves it as the line take (issue #78)', async ({ page }) => {
  await page.addInitScript(() => {
    const root = 'D:/sound-test';
    const board = { name: 'Sound test', root, scenes: [{ scene: '1', title: 'Bridge', total: 1, seconds: 3 }],
      shots: [{ id: 'shot-1', scene: '1', number: '1.1', title: 'Entrance', lines: [{ speaker: 'Mira', line: 'Last stop.' }], speakers: ['Mira'], otherStills: [], takes: [], steps: {}, stage: 'story' }],
      cast: [{ key: 'Mira', name: 'Mira' }], sets: [], problems: [], counts: {}, steps: {}, look: {}, bible: { characters: {}, locations: {} } };
    let plan = { version: 1, revision: 0, assets: [], cues: [], pictureSound: true };
    let listener = null;
    window.desktop = {
      movieStatus: async () => ({}), filmBoardChoose: async () => root, filmBoardRead: async () => board,
      filmSoundRead: async () => plan,
      onFilmSoundSpeak: (callback) => { listener = callback; return () => { listener = null; }; },
      filmSoundSpeak: async (_, request) => {
        window.spoken = request;
        listener?.({ text: 'Making a voice for Mira…' });
        await new Promise(resolve => setTimeout(resolve, 300));
        const id = 'take-' + (plan.assets.length + 1);
        plan = { ...plan, revision: plan.revision + 1, assets: [...plan.assets, { id, name: 'Mira · 1.1 line 1 · ' + id, durationMs: 1400, file: 'D:/sound-test/' + id + '.wav' }] };
        return { view: plan, assetId: id };
      },
      filmSoundChange: async (_, revision, command) => {
        if (revision !== plan.revision) throw new Error('Stale sound plan');
        plan = { ...plan, revision: plan.revision + 1, cues: [{ id: 'cue', ...command.cue }] };
        window.savedSound = plan;
        return plan;
      },
    };
  });
  await page.goto('/');
  const workspaces = page.getByRole('navigation', { name: 'Workspaces' });
  await workspaces.getByRole('button', { name: 'Films', exact: true }).click();
  await page.getByRole('button', { name: 'Open a film', exact: true }).click();
  await expect(page.getByText('Sound test', { exact: true }).first()).toBeVisible();
  await workspaces.getByRole('button', { name: 'Sound', exact: true }).click();
  await page.getByRole('tab', { name: 'Film sound', exact: true }).click();
  await page.getByText('Read storyboard dialogue').click();
  await page.getByRole('button', { name: 'Speak this line', exact: true }).first().click();
  await expect(page.getByRole('status').filter({ hasText: 'Making a voice for Mira' })).toBeVisible();
  await expect(page.getByLabel('Sound source')).toHaveValue('take-1');
  await expect(page.getByLabel('Storyboard line')).toHaveValue('0');
  await page.getByText('Performance direction', { exact: true }).click();
  await page.getByLabel('Emotion').selectOption('Sad');
  await page.getByLabel('Intensity').selectOption('Low');
  await page.locator('.sound-cue-form').getByRole('button', { name: 'Speak this line', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.spoken)).toMatchObject({ shotId: 'shot-1', index: 0, performance: { emotion: 'Sad', intensity: 'Low' } });
  await page.getByRole('button', { name: 'Save cue', exact: true }).click();
  expect(await page.evaluate(() => window.savedSound.cues[0])).toMatchObject({ track: 'dialogue', scope: 'shot', target: 'shot-1', lineIndex: 0, assetId: 'take-2', lineSpeaker: 'Mira', lineText: 'Last stop.' });
});

test('Go to Storyboard from Sound with no film open shows the Storyboard instead of breaking', async ({ page }) => {
  await page.addInitScript(() => { window.desktop = { movieStatus: async () => ({}), filmSoundRead: async () => ({ version: 1, revision: 0, assets: [], cues: [] }) }; });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Sound', exact: true }).click();
  await page.getByRole('tab', { name: 'Film sound', exact: true }).click();
  await page.getByRole('button', { name: 'Go to Storyboard', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open a film', exact: true })).toBeVisible();
  await expect(page.getByText('Something on this page broke')).toHaveCount(0);
});

test('Sound makes music and voices with no film open, like Image & Video, with any model', async ({ page }) => {
  await page.addInitScript(() => {
    let library = { folder: 'D:/My Music/AnythingO Studio', items: [] };
    window.made = [];
    window.desktop = {
      movieStatus: async () => ({}), filmSoundRead: async () => ({ version: 1, revision: 0, assets: [], cues: [] }),
      soundLibrary: async () => library,
      soundMake: async (input) => {
        window.made.push(input);
        const item = { id: 'x' + window.made.length, kind: input.kind, name: input.name || input.prompt || input.text, model: input.choice, file: 'D:/My Music/AnythingO Studio/x.mp3', seconds: 20 };
        library = { ...library, items: [...library.items, item] };
        return { item, library };
      },
    };
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Sound', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Music', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Open a film in Storyboard')).toHaveCount(0);
  await page.getByLabel('Music model').click();
  await page.getByRole('option', { name: 'ElevenLabs Music' }).click();
  await page.getByLabel('Describe the music').fill('soft violin and rain');
  await page.getByLabel('Name (optional)').fill('Rain theme');
  await page.getByRole('button', { name: 'Make music', exact: true }).click();
  await expect(page.getByText('Rain theme', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.made[0])).toMatchObject({ kind: 'music', choice: 'elevenlabs:music_v1', prompt: 'soft violin and rain', seconds: 30 });
  await page.getByRole('tab', { name: 'Voice', exact: true }).click();
  await page.getByLabel('Voice model').click();
  await page.getByRole('option', { name: 'Another model…' }).click();
  await page.getByLabel('Voice (company:model:voice)').fill('openai:gpt-4o-mini-tts:alloy');
  await page.getByLabel('Words to speak').fill('Every light went out, except one.');
  await page.getByRole('button', { name: 'Speak it', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.made[1])).toMatchObject({ kind: 'voice', choice: 'openai:gpt-4o-mini-tts:alloy', text: 'Every light went out, except one.' });
  await expect(page.getByText('Saved in D:/My Music/AnythingO Studio')).toBeVisible();
});
