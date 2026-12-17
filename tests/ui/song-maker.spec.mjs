import { test, expect } from '@playwright/test';

const LYRIC = `[verse]
Your mug still sits by the kettle
A ring of tea where your fingers held it
[chorus]
Window light, I leave it on
Past the rain, past the dawn
Every night until you're home
Window light
[post-chorus]
Oh, window light, window light
[verse]
Your coat still hangs behind the door
[chorus]
Window light, I leave it on
[bridge]
I never said I was scared of the quiet`;

test('Sound > Music > Song with lyrics: story first, live lyric checks, two takes, and a verdict on each take', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    let items = [];
    const calls = {
      soundLibrary: async () => ({ folder: 'D:/Music/AnythingO Studio', items }),
      songReady: async () => ({ stems: true, problem: '' }),
      studioStatus: async () => ({ tools: [{ id: 'comfyui', name: 'ComfyUI', running: true }] }),
      songMake: async (input) => {
        window.asked = input;
        items = ['A', 'B'].map((take, i) => ({ id: `song-1-${take}`, kind: 'music', name: `${input.title} · take ${take}`, model: 'ace-step:local', file: `D:/Music/take-${take}.mp3`,
          seconds: 150, seed: input.seeds[i], bpm: input.bpm, key: input.key, folder: `D:/Music/take-${take}`, parts: ['a_vocals.wav', 'a_bass.wav', 'a_vocals.mid'],
          song: { title: input.title, take, voiceAt: 2.7 + i * 0.4, share: i ? 0.81 : 0.64, lufs: -14 } }));
        return { items, library: { folder: 'D:/Music/AnythingO Studio', items } };
      },
      soundVerdict: async ({ id, verdict }) => { window.verdict = { id, verdict }; items = items.map((it) => (it.id === id ? { ...it, verdict } : it)); return { folder: 'D:/Music/AnythingO Studio', items }; },
    };
    window.desktop = new Proxy(calls, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : async () => null) });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Sound', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Music', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Song with lyrics', exact: true }).click();
  await page.getByLabel('Title (2 to 4 words)').fill('Window Light');
  await page.getByLabel(/^Story/).fill('She leaves a light on for him every night.');
  await page.getByLabel('The one feeling').fill('bittersweet longing turning to hope');
  await page.getByLabel(/^Lyrics, with/).fill(LYRIC);
  const checks = page.getByRole('list', { name: 'Lyric checks' });
  await expect(checks.getByText('The title "Window Light" is the first or last line of the chorus')).toBeVisible();
  await expect(checks.locator('li.ok')).toHaveCount(8);
  await expect(page.getByText('8 of 8 checks pass')).toBeVisible();
  await page.getByLabel('Sung in').click();
  await page.getByRole('option', { name: 'Telugu' }).click();
  await expect(checks.getByText(/Telugu words must be written or checked by you/)).toBeVisible();
  await page.getByLabel('Sung in').click();
  await page.getByRole('option', { name: 'English' }).click();
  await page.getByLabel(/^Raga colour/).click();
  await expect(page.getByRole('option', { name: 'Mechakalyani · suits this feeling' })).toBeVisible();
  await page.getByRole('option', { name: 'Mechakalyani · suits this feeling' }).click();
  await page.locator('#song-step-2').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('song-form.png') });
  await page.locator('.song-make').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('song-form-bottom.png') });
  await page.getByRole('button', { name: 'Make 2 takes', exact: true }).click();
  await expect(page.getByText(/^Take B · seed 41/)).toBeVisible();
  expect(await page.evaluate(() => window.asked)).toMatchObject({ title: 'Window Light', language: 'en', seeds: [98, 41], bpm: 98, key: 'D minor', emotion: 'bittersweet longing turning to hope', raga: 'mechakalyani' });
  await expect(page.getByText(/voice in front 64% \(in the range of your picks\)/)).toBeVisible();
  await expect(page.getByText(/voice in front 81% \(more than your picks\)/)).toBeVisible();
  const verdictA = page.getByRole('group', { name: 'Your verdict on Window Light · take A' });
  await verdictA.getByRole('button', { name: 'Love it' }).click();
  await expect(verdictA.getByRole('button', { name: 'Love it' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.verdict)).toEqual({ id: 'song-1-A', verdict: 'love' });
  await page.locator('.music-list').screenshot({ path: testInfo.outputPath('song-takes.png') });
  await page.locator('.music-make').screenshot({ path: testInfo.outputPath('song-form-full.png') });
});
