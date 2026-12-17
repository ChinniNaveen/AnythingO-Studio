import { expect, test } from '@playwright/test';

// #275 part 1a: the 3D Studio scene's music, its waveform, beat cues to the millisecond, and agents' set_music/set_cues.
test('a scene gets music, finds its beats, keeps cues to the millisecond, and agents set them too', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
      id: 'dance', title: 'Dance', characters: [], shots: [{ id: 'one', title: 'One', duration: 4 }, { id: 'two', title: 'Two', duration: 3 }],
    }));
    const listeners = new Set();
    let reply;
    window.calls = [];
    window.studioCommand = (name, args = {}) => new Promise(resolve => { reply = resolve; for (const l of listeners) l({ id: 'r', name, args, client: 'chat' }); });
    window.desktop = {
      onAgentCommand: callback => { listeners.add(callback); return () => listeners.delete(callback); },
      agentReply: (_, result) => reply(result),
      pickFiles: async kind => { window.calls.push(['pick', kind]); return [{ name: 'song.mp3', path: 'D:/music/song.mp3', size: 1 }]; },
      cutRun: async (name, args) => {
        window.calls.push([name, args.path]);
        if (name === 'cut_wave') return { seconds: 30, peaks: Array.from({ length: 600 }, (_, i) => (i % 10 === 0 ? 0.9 : 0.2)) };
        if (name === 'cut_beats') return { seconds: 30, bpm: 120, onsets: [{ time: 2.5 }, { time: 3 }, { time: 5.293 }, { time: 7.75 }] };
        throw new Error('unknown');
      },
    };
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  const studio = page.locator('.scene-studio');
  await studio.getByRole('button', { name: 'Music', exact: true }).click();
  const card = studio.locator('[data-studio-panel=music]');
  await card.getByRole('button', { name: 'Choose music' }).click();
  await expect(card.getByText('song.mp3')).toBeVisible();
  expect(await page.evaluate(() => window.calls[0])).toEqual(['pick', 'sound']);
  await expect.poll(() => card.locator('.ss-music-wave rect').count()).toBeGreaterThan(100);
  await expect(card.locator('.ss-music-shot')).toHaveCount(1); // the edge between shot 1 and shot 2
  await card.getByLabel('The scene starts this far into the music (s)').fill('2');
  await card.getByLabel('The scene starts this far into the music (s)').press('Enter');
  // A cue made by hand first; Find beats keeps it, and a second run replaces only the found ones.
  await card.getByRole('button', { name: 'Add cue at playhead' }).click();
  await card.getByLabel('Cue 1 label').fill('mine');
  await card.getByLabel('Cue 1 label').press('Enter');
  await card.getByRole('button', { name: 'Find beats' }).click();
  await expect(card.getByRole('status')).toContainText('Found 4 cues, about 120 BPM');
  await card.getByRole('button', { name: 'Find beats' }).click();
  await expect(card.getByRole('list', { name: 'Beat cues' }).getByRole('listitem')).toHaveCount(5);
  await expect(card.getByLabel('Cue 1 label')).toHaveValue('mine');
  await expect(card.getByLabel('Cue 1 time (s, in the music)')).toHaveValue('2');
  await expect(card.locator('.ss-music-cue.auto')).toHaveCount(4);
  await card.getByRole('button', { name: 'Remove cue 1' }).click();
  await expect(card.getByRole('list', { name: 'Beat cues' }).getByRole('listitem')).toHaveCount(4);
  // A cue moved by hand to the millisecond, and named.
  await card.getByLabel('Cue 3 time (s, in the music)').fill('5.3004');
  await card.getByLabel('Cue 3 time (s, in the music)').press('Enter');
  await card.getByLabel('Cue 3 label').fill('drop');
  await card.getByLabel('Cue 3 label').press('Enter');
  const context = () => page.evaluate(() => window.studioCommand('studio3d_context'));
  await expect.poll(async () => (await context()).music?.cues?.[2]).toEqual({ time: 5.3, scene_time: 3.3, label: 'drop' });
  expect((await context()).music).toMatchObject({ file: 'D:/music/song.mp3', offset: 2 });
  // Go to a cue: the playhead and the music go there.
  await card.getByRole('button', { name: 'Go to cue 3' }).click();
  // The playhead moves in frames (12 a second here), so 3.3 s in the scene lands on frame 40, 3.333 s.
  await expect(card.getByText('Music 5.333 s · scene 3.333 s')).toBeVisible();
  expect(await card.locator('audio').evaluate((a) => a.currentTime)).toBeCloseTo(5.333, 2);
  await page.screenshot({ path: testInfo.outputPath('scene-music.png') });
  // Add a cue at the playhead, then an agent replaces the cues; its batch can be undone.
  await card.getByRole('button', { name: 'Add cue at playhead' }).click();
  await expect(card.getByRole('list', { name: 'Beat cues' }).getByRole('listitem')).toHaveCount(5);
  await expect(card.getByLabel('Cue 4 time (s, in the music)')).toHaveValue('5.333');
  const ctx = await context();
  const applied = await page.evaluate((c) => window.studioCommand('studio3d_apply', { sceneId: c.sceneId, revision: c.revision, requestId: 'cues',
    commands: [{ op: 'set_cues', cues: [{ time: 1.25, label: 'intro' }, { time: 9.5 }] }] }), ctx);
  expect(applied).toMatchObject({ status: 'completed', results: [{ cues: 2 }] });
  await expect(card.getByLabel('Cue 1 label')).toHaveValue('intro');
  const again = await context();
  await page.evaluate((c) => window.studioCommand('studio3d_apply', { sceneId: c.sceneId, revision: c.revision, requestId: 'label',
    commands: [{ op: 'set_cues', cues: [{ time: 1.25, label: 'verse' }, { time: 9.5 }] }] }), again);
  await expect(card.getByLabel('Cue 1 label')).toHaveValue('verse');
  await card.getByLabel('Cue 1 label').focus(); await card.getByLabel('Cue 1 label').blur();
  expect((await context()).music.cues[0].label).toBe('verse');
  await expect(card.getByRole('list', { name: 'Beat cues' }).getByRole('listitem')).toHaveCount(2);
  const bad = await page.evaluate((c) => window.studioCommand('studio3d_apply', { sceneId: c.sceneId, revision: c.revision, requestId: 'bad',
    commands: [{ op: 'set_cues', cues: [{ time: -2 }] }] }), await context());
  expect(bad).toMatchObject({ status: 'failed' });
  expect(bad.message).toMatch(/Cue 1 needs a time/);
  await card.getByRole('button', { name: 'Remove music' }).click();
  await expect(card.getByRole('button', { name: 'Choose music' })).toBeVisible();
  expect((await context()).music).toBeNull();
});
