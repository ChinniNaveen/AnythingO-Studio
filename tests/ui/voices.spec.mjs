import { test, expect } from '@playwright/test';
// Voices that fit the story: a narrator's tags, the 2 or 3 voices that fit a script (hear a line, use it), and the film's
// and a scene's narrator, suggested from the story.

const theme = (page, name) => page.evaluate((dark) => { const app = document.querySelector('.app'); app.classList.toggle('dark', dark); app.classList.toggle('light', !dark); }, name === 'dark');

test('a script gets the voices that fit it, with why; Hear a line narrates one sentence in that voice and Use picks it', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/narrate.html');
  const script = page.getByRole('textbox', { name: 'Script' });
  await script.fill('A detective finds a clue: the lantern did not vanish by itself. Someone in the village keeps a secret.');
  const fit = page.getByRole('region', { name: /Voices that fit/ });
  await expect(fit.getByRole('heading')).toHaveText('Voices that fit (it is a mystery)');
  await expect(fit.locator('li').first()).toContainText('Low');
  await expect(fit.locator('li').first()).toContainText('It suits mystery, its voice is deep, mysterious and calm');
  await expect(fit.locator('li')).toHaveCount(2); // Low and Teacher (calm); Bright's tags match nothing in a mystery
  for (const name of ['dark', 'light']) { await theme(page, name); await page.locator('.narrate-form').screenshot({ path: testInfo.outputPath(`voices-suggest-${name}.png`) }); }
  await fit.locator('li').first().getByRole('button', { name: 'Hear a line' }).click();
  await expect.poll(() => page.evaluate(() => window.narrations.at(-1))).toEqual({ narrator: 'Low', lang: 'en', script: 'A detective finds a clue: the lantern did not vanish by itself.', name: 'Sample Low' });
  await fit.locator('li').first().getByRole('button', { name: 'Use this voice' }).click();
  await expect(page.getByRole('combobox').first()).toHaveText(/Low: man, adult/);
  // A kids' story fits another voice.
  await script.fill('A funny bedtime story for kids about a silly puppy who loses his ball.');
  await expect(fit.locator('li').first()).toContainText('Bright');
  // Only voices whose tags match are called fitting: a voice that only reads English is not listed.
  await expect(fit.locator('li')).toHaveCount(1);
  // A story no narrator is tagged for: Studio says so, and shows the narrators as just that.
  await script.fill('The quarterly tax rules for small shops, step by step, with every form you need.');
  const mine = page.getByRole('region', { name: 'Your narrators' });
  await expect(mine).toContainText('None of your narrators is tagged for this kind of story');
  await expect(mine.locator('li')).toHaveCount(3);
});

test('a narrator\'s tags are chips that save as they change, and a new narrator can have them', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto('/tests/ui-fixtures/narrate.html');
  await page.getByRole('combobox').first().click();
  await page.getByRole('option', { name: /^New voice/ }).click();
  await expect(page.locator('.narrate-voice .hint').first()).toHaveText('man');
  await page.getByText('Tags for New voice').click();
  const tags = page.locator('.narrate-tags');
  await tags.getByRole('group', { name: 'Age' }).getByRole('radio', { name: 'Older' }).check();
  await expect.poll(() => page.evaluate(() => window.tagged.at(-1)?.tags.age)).toBe('old');
  await tags.getByRole('group', { name: 'Sounds' }).getByRole('checkbox', { name: 'warm' }).check();
  await tags.getByRole('group', { name: 'Suits' }).getByRole('checkbox', { name: 'drama' }).check();
  await expect.poll(() => page.evaluate(() => window.tagged.at(-1)?.tags.suits)).toEqual(['drama']);
  await expect(page.locator('.narrate-voice .hint').first()).toHaveText('man, older, warm, for drama');
  // Keyboard: Tab reaches the chips and Space ticks one.
  await tags.getByRole('group', { name: 'Reads well' }).getByRole('checkbox', { name: 'Telugu' }).focus();
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.tagged.at(-1)?.tags.languages)).toEqual(['te']);
  await tags.screenshot({ path: testInfo.outputPath('voices-tags.png') });
  // Nothing spills sideways at laptop width.
  const box = await tags.boundingBox(); const form = await page.locator('.narrate-form').boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(form.x + form.width + 1);
  // The Add a narrator form has the same tags.
  await page.locator('.narrate-add > summary').click();
  await expect(page.locator('.narrate-add .voice-tags')).toBeVisible();
});

test('Made with has the film\'s narrator, the voices that fit the film first; a scene can have its own', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3&voices');
  await page.evaluate(() => window.finishFilmLoad());
  const panels = page.locator('details.board-panels:not(.remake-bar)').first();
  if (!(await panels.evaluate((d) => d.open))) await panels.locator(':scope > summary').click();
  const film = page.getByRole('combobox', { name: 'Narrator for the film' });
  await expect(film).toHaveText(/Choose when narrating/);
  await expect(page.locator('.film-makers')).toContainText('Fits this story: Low.');
  await film.click();
  await expect(page.getByRole('option').nth(1)).toHaveText(/^Low: man, adult, deep, mysterious and calm, for mystery and horror · fits this story/);
  await page.getByRole('option', { name: /^Low/ }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges?.findLast((c) => c.makers)?.makers?.narrator)).toBe('Low');
  await expect(page.locator('.film-makers')).toContainText('It suits mystery');
  await page.locator('.film-makers').screenshot({ path: testInfo.outputPath('voices-made-with.png') });
});

test('a scene can have its own narrator in Scene details, or go back to the film\'s', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3&voices');
  await page.evaluate(() => window.finishFilmLoad());
  await page.getByRole('button', { name: /^Scene \S+ details$/ }).first().click();
  const pick = page.getByRole('combobox', { name: 'Narrator for this scene' });
  await expect(pick).toHaveText(/The film's/);
  await pick.click();
  await page.getByRole('option', { name: /^Bright/ }).click();
  const change = () => page.evaluate(() => window.detailChanges?.findLast((c) => c.sceneNarrator)?.sceneNarrator);
  await expect.poll(change).toMatchObject({ narrator: 'Bright' });
  await expect(pick).toHaveText(/^Bright/);
  await pick.click();
  await page.getByRole('option', { name: "The film's" }).click();
  await expect.poll(change).toMatchObject({ narrator: '' });
  const box = await pick.boundingBox(); const dialog = await page.getByRole('dialog').boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(dialog.x + dialog.width + 1);
});
