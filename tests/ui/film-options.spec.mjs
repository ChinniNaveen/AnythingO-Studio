import { test, expect } from '@playwright/test';
// Since 0.6.228 a model chooser is one line until Change opens its list (Naveen: 10 models would fill the screen).
const list = async (scope) => { const toggle = scope.locator('.model-pick-change').first(); await toggle.waitFor(); if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click(); };
// Every option on the film page, clicked one by one (Naveen, 17 Nov 2026: "test every option we are providing"). Each one
// either saves exactly what it says, or, when it can't be used yet (a paid maker with no key), is greyed out and says why.
// The page must never break while switching.

const openPanels = async (page) => {
  const panels = page.locator('details.board-panels:not(.remake-bar)').first();
  if (!(await panels.evaluate((d) => d.open))) await panels.locator(':scope > summary').click();
};
const errors = (page) => { const seen = []; page.on('pageerror', (e) => seen.push(e.message)); return seen; };

test('every Made with choice: usable ones save, unusable ones are greyed out with the reason', async ({ page }) => {
  const seen = errors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3');
  await page.evaluate(() => window.finishFilmLoad());
  await openPanels(page);
  const saved = { 'Pictures made with': 'image', 'Videos made with': 'video', 'Film shape': 'shape', 'Picture size': 'pictures' };
  for (const [label, key] of Object.entries(saved)) {
    const trigger = page.getByRole('combobox', { name: label });
    await trigger.click();
    const count = await page.getByRole('option').count();
    expect(count, label).toBeGreaterThan(1);
    await page.keyboard.press('Escape');
    let picked = 0;
    for (let i = 0; i < count; i += 1) {
      await trigger.click();
      const option = page.getByRole('option').nth(i);
      const text = (await option.textContent()) || '';
      expect(text, `${label} option ${i}`).not.toMatch(/undefined|NaN/);
      if (await option.getAttribute('data-disabled') !== null) {
        expect(text, `${label}: a greyed-out choice says why`).toMatch(/Add your key in Plugins|not connected yet/);
        await page.keyboard.press('Escape');
        continue;
      }
      if (await option.getAttribute('data-state') === 'checked') { await page.keyboard.press('Escape'); continue; } // already chosen: nothing to save
      const before = await page.evaluate(() => (window.detailChanges || []).length);
      await option.click();
      await expect.poll(() => page.evaluate(() => (window.detailChanges || []).length), { message: `${label}: ${text}` }).toBeGreaterThan(before);
      const last = await page.evaluate(() => window.detailChanges.at(-1));
      expect(Object.keys(last.makers || last), `${label} saves ${key}`).toContain(key === 'shape' ? 'shape' : key);
      // What was saved is what was clicked: the box now shows that choice.
      await expect(trigger, `${label}: ${text}`).toContainText(text.split(' · ')[0].replace(/✓$/, '').trim());
      picked += 1;
    }
    expect(picked, `${label}: at least one other choice was picked and saved`).toBeGreaterThan(0);
  }
  // The MiniMax H3 switch, both ways. #278 (changed on purpose): switching on goes through its licence first.
  const h3 = page.getByRole('checkbox', { name: /Make character shots from their sheets with MiniMax H3/ });
  await h3.check();
  await page.locator('.film-h3').getByRole('button', { name: 'I agree, switch it on' }).click();
  await expect.poll(() => page.evaluate(() => window.detailChanges.at(-1)?.makers?.h3)).toBe('on');
  await h3.uncheck();
  await expect.poll(() => page.evaluate(() => window.detailChanges.at(-1)?.makers?.h3)).toBe('');
  expect(seen, 'no page errors').toEqual([]);
});

// #278 (changed on purpose): the card's Auto/H3/Wan row became the chooser of every maker, in plain goals.
test('every card choice: each maker in the chooser saves; a talking card never shows them but says how it is made', async ({ page }) => {
  const seen = errors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3&h3on&group');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').first().click();
  const drawer = page.locator('.shot-drawer');
  const seg = drawer.locator('.shot-chooser');
  for (const [name, value] of [['Same faces as the cast', 'h3'], ["Like my picture, with the cast's faces", 'h3-picture'], ['Start exactly on my picture', 'wan'], ["Use the film's choice", '']]) {
    await list(seg);
    await seg.getByRole('radio', { name, exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.detailChanges.at(-1)?.shotDetails?.videoModel)).toBe(value);
  }
  await list(seg);
  await expect(seg.getByRole('radio', { name: 'Start exactly on my picture, online', exact: true })).toBeDisabled(); // no fal key here
  // Card 4 talks: it has no Made with row, but says how it is made.
  await page.keyboard.press('Escape');
  await page.locator('.shot-tile', { hasText: 'All three talk' }).first().click();
  await expect(drawer).toContainText('All three talk');
  await expect(drawer.locator('.shot-chooser')).toHaveCount(0);
  await expect(drawer.locator('.shot-method')).toContainText('Made with:');
  expect(seen, 'no page errors').toEqual([]);
});

test('the memory limit box keeps any typed value inside 4 to 128 GB', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&mem');
  await page.evaluate(() => { localStorage.removeItem('flows-ram-min'); window.finishFilmLoad(); });
  await openPanels(page);
  await page.getByRole('button', { name: 'Make it overnight' }).click();
  const box = page.locator('.film-overnight .run-memory').getByRole('spinbutton');
  for (const [typed, kept] of [['0', '14'], ['2', '4'], ['500', '128'], ['9.6', '10'], ['24', '24']]) {
    await box.fill(typed);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('flows-ram-min')), { message: typed }).toBe(kept);
  }
  await expect(page.locator('.film-overnight .run-memory')).toContainText('a video run wants 24 GB');
});

// 17 Nov 2026 (Naveen: "test screen also"): the rest of the film page's options, clicked on screen.
const openOptions = async (page) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&memvideo&options');
  await page.evaluate(() => { localStorage.removeItem('flows-ram-min'); localStorage.removeItem('flows-board-panels'); window.finishFilmLoad(); });
};
const last = (page) => page.evaluate(() => window.detailChanges?.at(-1));

test('recipe approval stops: each ticks on and off, and the videos wait until both are approved', async ({ page }) => {
  const seen = errors(page);
  await openOptions(page);
  await openPanels(page);
  const stops = page.getByRole('region', { name: 'Approval stops' });
  const videos = page.getByRole('button', { name: 'Make all the videos' });
  await expect(stops).toContainText('Short drama: approval needed');
  await expect(videos).toBeDisabled();
  await expect(videos).toHaveAttribute('title', /Shot list needs your approval first/);
  await stops.getByRole('checkbox', { name: /^Shot list/ }).check();
  await expect.poll(() => last(page)).toEqual({ approval: { stop: 'shotList', on: true } });
  await expect(videos).toHaveAttribute('title', /Stills needs your approval first/);
  await stops.getByRole('checkbox', { name: /^Stills/ }).check();
  await expect.poll(() => last(page)).toEqual({ approval: { stop: 'stills', on: true } });
  await expect(stops).toContainText('Short drama: all approved');
  await expect(videos).toBeEnabled();
  await stops.getByRole('checkbox', { name: /^Stills/ }).uncheck();
  await expect.poll(() => last(page)).toEqual({ approval: { stop: 'stills', on: false } });
  await expect(stops).toContainText('approval needed');
  await expect(videos).toBeDisabled();
  expect(seen, 'no page errors').toEqual([]);
});

test('Let Auto spend my credits saves yes and back; the voice wait switch saves on and off', async ({ page }) => {
  const seen = errors(page);
  await openOptions(page);
  await openPanels(page);
  const spend = page.getByRole('checkbox', { name: /Let Auto spend my credits/ });
  await expect(spend).not.toBeChecked();
  await spend.check();
  await expect.poll(async () => (await last(page))?.makers).toEqual({ autoPaid: 'yes' });
  await expect(spend).toBeChecked();
  await spend.uncheck();
  await expect.poll(async () => (await last(page))?.makers).toEqual({ autoPaid: '' });
  await expect(spend).not.toBeChecked();

  await page.goto('/tests/ui-fixtures/film-loading.html?large&stale');
  await page.evaluate(() => window.finishFilmLoad());
  const panel = page.locator('details.story-changes');
  await panel.locator('summary').click();
  const gate = panel.getByRole('checkbox', { name: /Talking shots wait until every speaker has a picked voice/ });
  await gate.check();
  await expect.poll(async () => (await last(page))?.voiceGate).toBe(true);
  await gate.uncheck();
  await expect.poll(async () => (await last(page))?.voiceGate).toBe(false);
  await expect(gate).not.toBeChecked();
  expect(seen, 'no page errors').toEqual([]);
});

test('card choices: How it moves, layout pictures, how the mouths move, edit only, how long, rename, move and delete', async ({ page }) => {
  const seen = errors(page);
  await openOptions(page);
  const drawer = page.locator('.shot-drawer');
  await page.locator('.shot-tile').first().click();
  const moves = drawer.getByRole('radiogroup', { name: 'How it moves' });
  await moves.getByRole('radio', { name: 'Exact motion' }).click();
  await expect.poll(async () => (await last(page))?.shotRoute).toEqual({ id: '1.1', route: 'exact', layout: [] });
  await expect(drawer).toContainText('Choose 2 or 3 pictures of this shot');
  await drawer.getByRole('button', { name: 'Choose layout pictures' }).click();
  await expect.poll(async () => (await last(page))?.shotRoute?.layout).toEqual(['D:/test-film/l1.png', 'D:/test-film/l2.png']);
  await expect(drawer).toContainText('2 layout pictures. The frames are drawn over them, in order: start, end.');
  await moves.getByRole('radio', { name: 'Normal' }).click();
  await expect.poll(async () => (await last(page))?.shotRoute?.route).toBe('');
  await expect(moves.getByRole('radio', { name: 'Normal' })).toHaveAttribute('aria-checked', 'true');

  // The talking card: both ways the mouths can move.
  await page.keyboard.press('Escape');
  await page.locator('.shot-tile', { hasText: 'Sky speaks' }).first().click();
  await expect(drawer).toContainText('Sky speaks');
  const h3 = drawer.getByRole('button', { name: 'MiniMax H3, any number of people' });
  const lips = drawer.getByRole('button', { name: 'InfiniteTalk' });
  await expect(lips).toHaveAttribute('aria-pressed', 'true');
  await h3.click();
  await expect.poll(async () => (await last(page))?.shotDetails).toEqual({ id: '1.3', talkRoute: 'h3' });
  await expect(h3).toHaveAttribute('aria-pressed', 'true');
  await lips.click();
  await expect.poll(async () => (await last(page))?.shotDetails).toEqual({ id: '1.3', talkRoute: '' });
  await expect(lips).toHaveAttribute('aria-pressed', 'true');

  // Edit only and How long, saved together; an edit-only card has no How it moves.
  await page.keyboard.press('Escape');
  await page.locator('.shot-tile').nth(3).click();
  await expect(drawer.getByRole('radiogroup', { name: 'How it moves' })).toHaveCount(1);
  await drawer.getByRole('button', { name: 'Edit', exact: true }).click();
  await drawer.getByRole('checkbox', { name: /Edit only/ }).check();
  await drawer.getByLabel('Duration in seconds').fill('8');
  await drawer.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => { const d = (await last(page))?.shotDetails; return d && { id: d.id, editOnly: d.editOnly, duration: d.duration }; }).toEqual({ id: '1.4', editOnly: true, duration: '8' });
  await expect(drawer).toContainText('Made in the edit. Studio never draws or renders this shot.');
  await expect(drawer.getByRole('radiogroup', { name: 'How it moves' })).toHaveCount(0);

  // Rename, move to another scene, delete (after the "are you sure" question).
  await drawer.locator('summary', { hasText: 'Shot settings' }).click();
  const title = drawer.getByLabel('Shot title');
  await title.fill('Black frame');
  await title.blur();
  await expect.poll(async () => (await last(page))?.shotTitle).toEqual({ id: '1.4', title: 'Black frame' });
  await drawer.getByRole('combobox', { name: 'Move shot to scene' }).click();
  await page.getByRole('option', { name: /^Scene 2 · / }).click();
  await expect.poll(async () => (await last(page))?.moveShot).toEqual({ id: '1.4', scene: '2' });
  page.once('dialog', (d) => d.accept());
  await drawer.getByRole('button', { name: 'Delete shot' }).click();
  await expect.poll(async () => (await last(page))?.removeShot).toBe('1.4');
  expect(seen, 'no page errors').toEqual([]);
});

test('Finish the film: subtitles on and off, music added and removed, vertical, and files for Resolve', async ({ page }) => {
  const seen = errors(page);
  await openOptions(page);
  await openPanels(page);
  const finish = page.getByRole('region', { name: 'Finish the film' });
  const exports = () => page.evaluate(() => window.exports?.at(-1));
  const subtitles = finish.getByRole('checkbox', { name: 'Subtitles' });
  await expect(subtitles).toBeChecked();
  await finish.getByRole('button', { name: 'Finish the film' }).click();
  await expect.poll(exports).toEqual({ music: '', subtitles: true, vertical: false });
  await expect(finish).toContainText('Finished: 5 seconds from 1 clips. Left out: shots 1.2.');
  await subtitles.uncheck();
  await finish.getByRole('button', { name: 'Add music' }).click();
  await expect(finish.getByRole('button', { name: 'Music: rain song.mp3' })).toBeVisible();
  await finish.getByRole('button', { name: 'Finish the film' }).click();
  await expect.poll(exports).toEqual({ music: 'D:/music/rain song.mp3', subtitles: false, vertical: false });
  await subtitles.check();
  await finish.getByRole('button', { name: 'Vertical for Shorts' }).click();
  await expect.poll(exports).toEqual({ music: 'D:/music/rain song.mp3', subtitles: false, vertical: true }); // a vertical cut never burns subtitles
  await expect(finish).toContainText('Finished (vertical)');
  await finish.getByRole('button', { name: 'No music' }).click();
  await expect(finish.getByRole('button', { name: 'Add music' })).toBeVisible();
  await finish.getByRole('button', { name: 'Finish the film' }).click();
  await expect.poll(exports).toEqual({ music: '', subtitles: true, vertical: false });
  await finish.getByRole('button', { name: 'Open the film' }).click();
  await expect.poll(() => page.evaluate(() => window.opened?.at(-1))).toBe('D:/test-film/film.mp4');
  await finish.getByRole('button', { name: 'Files for Resolve or Premiere' }).click();
  await expect(finish).toContainText('Saved 1 clips as FCPXML and OTIO for Resolve, and EDL for Premiere.');
  await finish.getByRole('button', { name: 'Open the folder' }).click();
  await expect.poll(() => page.evaluate(() => window.opened?.at(-1))).toBe('D:/test-film/edit');
  expect(seen, 'no page errors').toEqual([]);
});

test('new film: every recipe, length, picture style and writer can be picked, and each says what it means', async ({ page }) => {
  const seen = errors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?empty');
  await expect(page.getByRole('heading', { name: 'Start a new film' })).toBeVisible();
  await page.getByLabel('Film name').fill('The Keeper');
  await page.getByLabel('What is your film about?').fill('A keeper finds a robot.');
  const pick = async (label, i) => { await page.getByRole('combobox', { name: label }).click(); const option = page.getByRole('option').nth(i); const text = ((await option.textContent()) || '').replace(/✓$/, '').trim(); await option.click(); return text; };
  const count = async (label) => { await page.getByRole('combobox', { name: label }).click(); const n = await page.getByRole('option').count(); await page.keyboard.press('Escape'); return n; };
  const recipes = await count('Recipe');
  expect(recipes).toBeGreaterThan(4);
  for (let i = 1; i < recipes; i += 1) {
    const name = await pick('Recipe', i);
    await expect(page.getByRole('combobox', { name: 'Recipe' })).toContainText(name);
    await expect(page.locator('.film-new')).toContainText('It will stop for your approval:');
    await expect(page.getByRole('combobox', { name: 'Picture style' })).not.toContainText('Let the AI choose'); // a recipe sets the look
  }
  await pick('Recipe', 0);
  await expect(page.locator('.film-new')).not.toContainText('It will stop for your approval');
  const sizes = [];
  for (let i = 0; i < await count('How long'); i += 1) {
    const name = await pick('How long', i);
    await expect(page.getByRole('combobox', { name: 'How long' })).toContainText(name);
    sizes.push(await page.locator('.film-new .hint', { hasText: /^About \d+ scenes/ }).textContent());
  }
  expect(new Set(sizes).size, 'each length plans a different number of shots').toBe(sizes.length);
  for (let i = 0; i < await count('Picture style'); i += 1) {
    const name = await pick('Picture style', i);
    await expect(page.getByRole('combobox', { name: 'Picture style' })).toContainText(name);
  }
  const writers = await count('Written by');
  expect(writers).toBeGreaterThan(0);
  for (let i = 0; i < writers; i += 1) {
    const name = await pick('Written by', i);
    expect(name, `writer ${i}`).not.toMatch(/undefined|NaN/);
    await expect(page.getByRole('combobox', { name: 'Written by' })).toContainText(name.slice(0, 20));
    // Either it can write now, or it says a key is needed and the button waits.
    const write = page.getByRole('button', { name: 'Write my script' });
    if (await page.getByText('Add a key to start').count()) await expect(write).toBeDisabled();
    else await expect(write).toBeEnabled();
  }
  expect(seen, 'no page errors').toEqual([]);
});

// #255: a card set to MiniMax H3 while H3 is off says so plainly, instead of quietly showing Wan.
test('a card that asks for MiniMax H3 while it is off says it will be made with Wan', async ({ page }) => {
  const seen = errors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3&group&askh3');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').first().click();
  const drawer = page.locator('.shot-drawer');
  await expect(drawer.locator('.shot-fallback')).toHaveText('This shot asked for MiniMax H3, but MiniMax H3 is switched off under Made with: making it with Wan between frames instead.');
  // Switching H3 on clears it: the shot is now made the way it asked.
  await page.keyboard.press('Escape');
  await openPanels(page);
  await page.getByRole('checkbox', { name: /Make character shots from their sheets with MiniMax H3/ }).check();
  await page.locator('.film-h3').getByRole('button', { name: 'I agree, switch it on' }).click(); // #278: the licence first
  await page.locator('.shot-tile').first().click();
  await expect(drawer.locator('.shot-fallback')).toHaveCount(0);
  expect(seen, 'no page errors').toEqual([]);
});

test('#257: Frames Studio draws saves the film\'s frame rule, and a card shows the check\'s end-frame warning', async ({ page }) => {
  const seen = errors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3&framewarn');
  await page.evaluate(() => window.finishFilmLoad());
  await openPanels(page);
  const pick = page.getByRole('combobox', { name: 'Frames Studio draws' });
  await expect(pick).toHaveText(/Start frames, and an end frame only when the shot says what its last frame shows/);
  await pick.click();
  await expect(page.getByRole('option')).toHaveCount(3);
  for (const name of ['Start frames, and an end frame only when the shot says what its last frame shows', 'Start and end frames for every shot made between frames', 'Only the frames I give: Studio draws none']) await expect(page.getByRole('option', { name, exact: true })).toBeVisible();
  await page.getByRole('option', { name: 'Only the frames I give: Studio draws none' }).click();
  await expect(pick).toHaveText(/Only the frames I give/);
  await expect.poll(() => page.evaluate(() => (window.detailChanges || []).filter((c) => c.makers?.frames !== undefined).map((c) => c.makers.frames))).toEqual(['given']);
  await page.locator('.shot-tile').first().click();
  await expect(page.locator('.shot-drawer .frame-warning')).toHaveText(/^Frame 2, which Studio drew itself without being asked, failed its check/);
  expect(seen, 'no page errors').toEqual([]);
});

test('#257: a shot with only its start frame can be made from the card; one that asks for an end frame says so', async ({ page }) => {
  const seen = errors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&h3&startonly');
  await page.evaluate(() => window.finishFilmLoad());
  await page.locator('.shot-tile').nth(1).click();
  const drawer = page.locator('.shot-drawer');
  await expect(drawer.getByRole('button', { name: 'Generate video' })).toBeEnabled();
  await expect(drawer.getByRole('button', { name: 'Generate video' })).toHaveAttribute('title', /from this start frame/);
  await page.keyboard.press('Escape');
  await openPanels(page);
  const pick = page.getByRole('combobox', { name: 'Frames Studio draws' });
  await pick.click();
  await page.getByRole('option', { name: 'Start and end frames for every shot made between frames', exact: true }).click();
  await page.locator('.shot-tile').nth(1).click();
  await expect(drawer.getByRole('button', { name: 'Generate video' })).toBeDisabled();
  await expect(drawer.getByRole('button', { name: 'Generate video' })).toHaveAttribute('title', 'Add its end frame first');
  expect(seen, 'no page errors').toEqual([]);
});

test('#258: pictures from the stills folder show a notice with Undo; a wrong name says how to name it', async ({ page }) => {
  const seen = errors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/tests/ui-fixtures/film-loading.html?large&stills');
  const open = page.getByRole('button', { name: 'Stills folder' });
  await expect(open).toBeVisible();
  await expect(open).toHaveAttribute('title', /1\.2\.png becomes shot 1\.2's start frame, 1\.2-end\.png its end frame/);
  await open.click();
  await expect.poll(() => page.evaluate(() => window.stillsOpened)).toBe(1);
  await expect(page.getByText(/Stills folder: D:\/test-film\/stills\. Save a picture as the shot number/)).toBeVisible();
  const notices = page.getByRole('status', { name: 'Pictures from the stills folder' });
  await page.evaluate(() => window.stillSend({ id: 'a', name: '1.1.png', file: 'D:/test-film/stills/1.1.png', shot: '1.1', shotId: '1.1', kind: 'start', before: '', hadVideo: true }));
  await page.evaluate(() => window.stillSend({ id: 'b', name: '9.9.png', file: 'D:/test-film/stills/9.9.png', problem: '9.9.png: this film has no shot 9.9. Name it after a shot number, like 1.2.png for the start frame or 1.2-end.png for the end frame.' }));
  await page.evaluate(() => window.stillSend({ id: 'changed', name: '1.2-end.png', file: 'D:/test-film/stills/1.2-end.png', shot: '1.2', shotId: '1.2', kind: 'end', before: '' }));
  await page.evaluate(() => window.stillSend({ id: 'other', root: 'D:/another-film', name: '1.3.png', shot: '1.3', kind: 'start', before: '' }));
  const items = notices.locator('.stills-notice');
  await expect(items).toHaveCount(3); // the notice for another film is not shown
  await expect(items.nth(0)).toContainText('Shot 1.1: start frame set from stills/1.1.png. Its video was made from the old frame: put the shot on the re-make list to make it again.');
  await expect(items.nth(1)).toContainText('this film has no shot 9.9. Name it after a shot number');
  await expect(items.nth(1)).toHaveClass(/problem/);
  await expect(items.nth(1).getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await expect(items.nth(2)).toContainText('Shot 1.2: end frame set from stills/1.2-end.png.');
  // Undo by keyboard.
  await items.nth(0).getByRole('button', { name: 'Undo' }).focus();
  await page.keyboard.press('Enter');
  await expect(items.nth(0)).toContainText('Shot 1.1 has its old start frame back.');
  await expect(items.nth(0).getByRole('button', { name: 'Undo' })).toHaveCount(0);
  // An undo that can't be done says why and offers no second try.
  await items.nth(2).getByRole('button', { name: 'Undo' }).click();
  await expect(items.nth(2)).toContainText('was changed after 1.2.png was put on it, so nothing was undone');
  await expect(items.nth(2).getByRole('button', { name: 'Undo' })).toHaveCount(0);
  expect(await page.evaluate(() => window.stillUndos)).toEqual(['a', 'changed']);
  // Close, and a long file name wraps instead of widening the page.
  await items.nth(1).getByRole('button', { name: 'Close: 9.9.png' }).click();
  await expect(items).toHaveCount(2);
  const long = 'x'.repeat(240) + '.png';
  await page.evaluate((name) => window.stillSend({ id: 'long', name, problem: `${name}: this film has no shot ${name.slice(0, -4)}. Name it after a shot number.` }), long);
  for (const width of [1280, 1024]) {
    await page.setViewportSize({ width, height: 720 });
    const wide = await page.evaluate(() => [...document.querySelectorAll('.stills-notice')].some((n) => n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().right > window.innerWidth));
    expect(wide, `nothing wider than the page at ${width}`).toBe(false);
  }
  // A picture saved again over itself has nothing to undo, and a folder spelt another way is still this film.
  await page.evaluate(() => window.stillSend({ id: 'again', root: 'd:\\test-film\\', name: '1.4.png', shot: '1.4', shotId: '1.4', kind: 'start', before: 'D:/test-film/stills/1.4.png', resaved: true }));
  const again = items.filter({ hasText: 'stills/1.4.png' });
  await expect(again).toContainText('Shot 1.4: start frame updated, because stills/1.4.png was saved again.');
  await expect(again.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  // Only the last five are kept.
  for (let i = 0; i < 6; i += 1) await page.evaluate((n) => window.stillSend({ id: `n${n}`, name: `1.${n}.png`, shot: `1.${n}`, shotId: `1.${n}`, kind: 'start', before: '' }), i + 1);
  await expect(items).toHaveCount(5);
  expect(seen, 'no page errors').toEqual([]);
});
