import { test, expect } from '@playwright/test';

// The Editor tab is Studio Cut (#94). The stand-in desktop in tests/ui-fixtures/cut.jsx runs the real cut model.
const shot = (page, name) => page.screenshot({ path: `${process.env.TEMP || '/tmp'}/studio-cut-${name}.png` });
const items = (page, lane) => page.locator(`.cut-lane.${lane} .cut-item`);

test('a film opens in the editor with its shots on the timeline, and drags, titles and undo go through the cut', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(items(page, 'video')).toHaveCount(3);
  await expect(page.getByRole('combobox', { name: 'Cut' })).toHaveValue(/Bridge\.cut\.json$/);
  await expect(page.locator('.cut-shots li')).toHaveCount(3);
  await expect(page.getByRole('img', { name: /The frame at/ })).toBeVisible();
  await expect(page.locator('.cut-time')).toHaveText('0:00.0 / 0:15.0');
  await shot(page, 'opened');

  // Drag the second clip 2 s later (zoom 40 px a second): one move command.
  const second = items(page, 'video').nth(1);
  const box = await second.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 4 }); await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.cutCalls.filter(([t]) => t === 'cut_edit').map(([, a]) => a.edit))).toEqual([{ command: 'move', id: 'v2', start: 7 }]);
  await expect(page.getByLabel(/Video lamp\.mp4 from 0:07\.0 to 0:12\.0/)).toBeVisible();

  // Trim the first clip's end back by 1 s.
  const first = await items(page, 'video').first().boundingBox();
  await page.mouse.move(first.x + first.width - 2, first.y + first.height / 2); await page.mouse.down();
  await page.mouse.move(first.x + first.width - 42, first.y + first.height / 2, { steps: 5 }); await page.mouse.up();
  await expect(page.getByLabel(/Video arrival\.mp4 from 0:00\.0 to 0:04\.0/)).toBeVisible();

  // A title at the playhead, its words changed in the panel.
  await page.locator('.cut-ruler').click({ position: { x: 40, y: 10 } });
  await expect(page.locator('.cut-time')).toHaveText(/^0:01\.0/);
  await page.getByRole('button', { name: 'Title', exact: true }).click();
  await expect(items(page, 'title')).toHaveCount(1);
  await items(page, 'title').first().click();
  await page.getByRole('textbox', { name: 'Words' }).fill('The last light');
  await page.getByLabel('Starts at (s)').click();
  await expect(items(page, 'title').first()).toContainText('The last light');
  await page.getByLabel('Comes in with').count().then((n) => expect(n).toBe(0));
  await shot(page, 'title');

  // Undo takes back the words, then the title; redo brings the title back.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(items(page, 'title').first()).toContainText('Title');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(items(page, 'title')).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(items(page, 'title')).toHaveCount(1);

  // A dissolve on the third clip, then split it at the playhead.
  await items(page, 'video').nth(2).click();
  await page.getByLabel('Comes in with').selectOption('fade');
  await expect(page.locator('.cut-lane.video .cut-transition')).toHaveCount(1);
  await page.locator('.cut-ruler').click({ position: { x: 40 * 11, y: 10 } });
  await page.getByRole('button', { name: 'Split at playhead' }).click();
  await expect(items(page, 'video')).toHaveCount(4);

  // An agent's edit to the same cut shows without a reload.
  await page.evaluate(() => window.agentEdit({ command: 'addItem', lane: 'caption', start: 2, length: 3, text: 'From the agent' }));
  await expect(items(page, 'caption').first()).toContainText('From the agent', { timeout: 5000 });

  // A shot from the side list at the end, and a file from a folder.
  await page.getByRole('button', { name: 'Add shot 1.1 at the end' }).click();
  await expect(items(page, 'video')).toHaveCount(5);
  await page.getByRole('button', { name: 'Add media' }).click(); // #243: with a film open, files go through its media folder
  await expect(items(page, 'video')).toHaveCount(6);
  expect(await page.evaluate(() => window.brought)).toEqual([['D:/films/Bridge/extra.mp4']]);
  // A file dropped from another folder is brought in too, and the timeline uses its copy in the film's media folder.
  await page.locator('.cut-timeline').evaluate((el) => { const data = new DataTransfer(); data.items.add(new File(['x'], 'trip.mp4', { type: 'video/mp4' })); el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: el.getBoundingClientRect().left + 200, dataTransfer: data })); });
  await expect(items(page, 'video')).toHaveCount(7);
  expect(await page.evaluate(() => window.brought.at(-1))).toEqual(['D:/drop/trip.mp4']);
  await expect.poll(() => page.evaluate(() => window.cutCalls.some(([, a]) => JSON.stringify(a || {}).includes('D:/films/Bridge/media/trip.mp4')))).toBe(true);

  // Export: progress, then the MP4 plays in the page.
  // Export asks where the video is going first (#155), then starts.
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByLabel('Where is this video going?').getByRole('button', { name: 'Export MP4' }).click();
  await expect(page.getByText(/Exported Bridge-v001\.mp4/)).toBeVisible();
  await expect(page.getByLabel('Exported video')).toBeVisible();
  await page.getByRole('button', { name: 'Back to the frame' }).click();
  await shot(page, 'done');

  // Another film opened in Films: back in the Editor, that film's own cut, made from its shots.
  await page.evaluate(() => { window.showEditor(false); window.openOtherFilm(); });
  await page.evaluate(() => window.showEditor(true));
  await expect(page.getByRole('combobox', { name: 'Cut' })).toHaveValue(/Harbour\.cut\.json$/);
  await expect(items(page, 'video')).toHaveCount(2);
  await expect(page.locator('.cut-shots li')).toHaveCount(2);
});

test('with no film open, the editor offers a new cut and files from any folder', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/tests/ui-fixtures/cut.html?nofilm');
  await expect(page.getByText('Make a cut to start.')).toBeVisible();
  await expect(page.getByText(/Open a film in Films to see its shots here/)).toBeVisible();
  await page.getByRole('button', { name: 'New cut' }).click();
  await page.getByLabel('Name').fill('my-short');
  await page.getByRole('button', { name: 'Make it' }).click();
  await expect(page.getByRole('combobox', { name: 'Cut' })).toHaveValue(/my-short\.cut\.json$/);
  // A new cut is tall 1080 x 1920; the screen keeps that shape (#151 writes the ratio as one number, 0.5625).
  await expect.poll(() => page.locator('.cut-screen').evaluate((el) => { const r = el.getBoundingClientRect(); return Math.round((r.width / r.height) * 1000) / 1000; })).toBeCloseTo(1080 / 1920, 2);
  await page.getByRole('button', { name: 'Add files' }).click();
  await expect(items(page, 'video')).toHaveCount(1);
  await shot(page, 'nofilm');
});

test('Play runs the cut with the clips from their own files, and a clip can take another take of its shot', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(items(page, 'video')).toHaveCount(3);

  // Play: the playhead moves and the screen shows the clip's own video file; Pause stops it with the frame back.
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByLabel('Playing')).toBeVisible();
  await expect(page.locator('.cut-play-layer video')).toHaveAttribute('src', /arrival\.mp4$/);
  await expect.poll(async () => page.locator('.cut-time').textContent()).not.toMatch(/^0:00\.0/);
  await shot(page, 'playing');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByLabel('Playing')).toHaveCount(0);
  await expect(page.getByRole('img', { name: /The frame at/ })).toBeVisible();
  // Space plays too; a click on the ruler stops it there.
  await page.locator('.cut-ruler').click({ position: { x: 240, y: 10 } });
  await page.keyboard.press('Space');
  await expect(page.locator('.cut-play-layer video')).toHaveAttribute('src', /lamp\.mp4$/);
  await page.locator('.cut-ruler').click({ position: { x: 40, y: 10 } });
  await expect(page.getByLabel('Playing')).toHaveCount(0);
  // Home stops it too, and Play from the end starts again at the beginning.
  await page.keyboard.press('End');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('.cut-play-layer video')).toHaveAttribute('src', /arrival\.mp4$/);
  await page.keyboard.press('Home');
  await expect(page.getByLabel('Playing')).toHaveCount(0);

  // The second clip's shot has two takes: pick the older one in the panel.
  await items(page, 'video').nth(1).click();
  const take = page.getByLabel('Take of shot 1.2');
  await take.selectOption('D:/films/Bridge/06-video/lamp-take1.mp4');
  await expect(page.getByLabel(/Video lamp-take1\.mp4 from 0:05\.0 to 0:10\.0/)).toBeVisible();

  // The board picks a new take for 1.3: the editor offers to bring it in (1.2, picked by hand above, is left alone).
  await page.evaluate(() => { window.pickOnBoard('1.3', 'walk-take2.mp4'); window.showEditor(false); });
  await page.evaluate(() => window.showEditor(true));
  await expect(page.locator('.cut-outdated')).toContainText('Shot 1.3 has a different chosen take');
  await page.getByRole('button', { name: 'Use the chosen take' }).click();
  await expect(page.getByLabel(/Video walk-take2\.mp4 from 0:10\.0/)).toBeVisible();
  await expect(page.locator('.cut-outdated')).toHaveCount(0);
});

// #242: each clip has a fit (bars, fill, or a chosen part and zoom that can move), and a tall cut has Fill all.
test('a clip can fill the frame or show a chosen part with a slow push-in, and a tall cut has Fill all', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(items(page, 'video')).toHaveCount(3);
  const edits = () => page.evaluate(() => window.cutCalls.filter(([t]) => t === 'cut_edit').map(([, a]) => a.edit));
  // A wide cut: no Fill all.
  await expect(page.getByRole('button', { name: 'Fill all' })).toHaveCount(0);
  await items(page, 'video').first().click();
  const fits = page.getByLabel('Fits the frame');
  await expect(fits).toHaveValue('bars');
  await fits.selectOption('fill');
  await expect.poll(edits).toEqual([{ command: 'setFit', id: 'v1', mode: 'fill' }]);
  await fits.selectOption('custom');
  await expect(page.getByLabel('Picture zoom', { exact: true })).toBeVisible();
  // A slider is sent when it is let go: a click a sixth of the way along (1 to 4) is about 1.5x.
  const slide = async (label, fraction) => { const el = page.getByLabel(label, { exact: true }); await el.scrollIntoViewIfNeeded(); const box = await el.boundingBox(); await el.click({ position: { x: box.width * fraction, y: box.height / 2 } }); };
  const last = async () => (await edits()).at(-1);
  await expect.poll(async () => (await edits()).length).toBe(2); // the panel is drawn again after each change
  await slide('Picture zoom', 1 / 6);
  await expect.poll(async () => { const e = await last(); return e.command === 'setFit' && e.mode === 'custom' && e.zoom > 1.35 && e.zoom < 1.65; }).toBe(true);
  const started = (await last()).zoom;
  await page.getByLabel('Move slowly to another part by the end').check();
  await expect.poll(last).toMatchObject({ end: { x: 0.5, y: 0.5, zoom: Math.round((started + 0.2) * 100) / 100 } }); // a gentle push-in to start from
  await slide('Picture zoom at the end', 0.5);
  await expect.poll(async () => { const e = await last(); return e.zoom === started && e.end.zoom > 2.3 && e.end.zoom < 2.7; }).toBe(true);
  await shot(page, 'fit-custom');
  // Undo puts the last fit back.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByLabel('Picture zoom at the end')).toHaveValue(String(Math.round((started + 0.2) * 100) / 100));
  // A tall cut: Fill all fills every clip in one step.
  await page.evaluate(() => window.agentEdit({ command: 'setSize', width: 1080, height: 1920 }));
  await page.getByRole('button', { name: 'V1 Video', exact: true }).click(); // the video lane's panel
  const fillAll = page.getByRole('button', { name: 'Fill all' });
  await expect(fillAll).toBeVisible();
  await fillAll.click();
  await expect.poll(async () => (await edits()).at(-1)).toEqual({ command: 'setFit', all: true, mode: 'fill' });
  await expect(fillAll).toBeDisabled();
  await shot(page, 'fill-all');
});

// #244: a title can pop in and fade out, count down, and set the look new titles take; Play shows the number.
test('a title can pop in, count down and set the look new titles take', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(items(page, 'video')).toHaveCount(3);
  const edits = () => page.evaluate(() => window.cutCalls.filter(([t]) => t === 'cut_edit').map(([, a]) => a.edit));
  const last = async () => (await edits()).at(-1);
  await page.getByRole('button', { name: 'Title', exact: true }).click();
  await expect(items(page, 'title')).toHaveCount(1);
  await items(page, 'title').first().click();
  await page.getByLabel('Comes in').selectOption('pop');
  await expect.poll(last).toMatchObject({ command: 'setTextMotion', textIn: { kind: 'pop', length: 0.3 } });
  await page.getByLabel('Goes out').selectOption('fade');
  await expect.poll(last).toMatchObject({ command: 'setTextMotion', textOut: { kind: 'fade', length: 0.3 } });
  await page.getByLabel('Counts down or up').check();
  await expect.poll(last).toMatchObject({ command: 'setCounter', from: 3, to: 0 });
  await page.getByLabel('Shows').selectOption('tenths');
  await expect.poll(last).toMatchObject({ command: 'setCounter', format: 'tenths' });
  await expect(page.locator('.cut-inspect')).toContainText('Counts down over the 3 s it shows');
  await page.getByRole('button', { name: 'Use this look for new titles' }).click();
  await expect.poll(last).toMatchObject({ command: 'setLaneStyle', lane: 'title' });
  // The Titles lane says what new titles take, and can forget it.
  await page.getByRole('button', { name: 'Titles', exact: true }).click();
  await expect(page.locator('.cut-inspect')).toContainText("New titles take this lane's look: Arial");
  await page.getByRole('button', { name: "Forget the lane's look" }).click();
  await expect.poll(last).toEqual({ command: 'setLaneStyle', lane: 'title', clear: true });
});

// #244 part 2: a caption's box padding and corners, and lighting up each word in turn.
test('a caption can have a padded, round box and light up each word in turn, and Play shows the lit word', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(items(page, 'video')).toHaveCount(3);
  const edits = () => page.evaluate(() => window.cutCalls.filter(([t]) => t === 'cut_edit').map(([, a]) => a.edit));
  const last = async () => (await edits()).at(-1);
  await page.getByRole('button', { name: 'Caption', exact: true }).click();
  await items(page, 'caption').first().click();
  await expect(page.getByLabel('Box padding')).toBeVisible(); // a caption has a box
  await expect(page.getByLabel('Round corners')).toBeVisible();
  const slide = async (label, fraction) => { const el = page.getByLabel(label, { exact: true }); const box = await el.boundingBox(); await el.click({ position: { x: box.width * fraction, y: box.height / 2 } }); };
  await slide('Round corners', 0.9);
  await expect.poll(async () => { const e = await last(); return e.command === 'setStyle' && e.style.boxRadius > 0.8; }).toBe(true);
  await page.getByLabel('Light up each word in turn').check();
  await expect.poll(last).toEqual({ command: 'setHighlight', id: 'c4', colour: '#FFD400' });
  await expect(page.locator('.cut-inspect')).toContainText('spread evenly over the item');
  await expect(page.getByLabel('Counts down or up')).toHaveCount(0); // a lit caption can't also count
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('.cut-play-text .lit')).toHaveText('Caption', { timeout: 5000 });
});

// #244 part 3: a logo on top of the video, moved and faded in the panel, and drawn by Play where the export puts it.
test('a picture can go on top of the video, and its place, size, solidity and fades are set in its panel', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { window.pickLogo = true; });
  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(items(page, 'video')).toHaveCount(3);
  const edits = () => page.evaluate(() => window.cutCalls.filter(([t]) => t === 'cut_edit').map(([, a]) => a.edit));
  const last = async () => (await edits()).at(-1);
  await page.getByRole('button', { name: 'Picture on top' }).click();
  await expect.poll(last).toEqual({ command: 'batch', commands: [{ command: 'addItem', lane: 'overlay', start: 0, path: 'D:/films/Bridge/logo.png' }] });
  await expect(items(page, 'overlay')).toHaveCount(1);
  // The lane sits under the video lane on screen.
  const lanes = await page.locator('.cut-lane-name').allTextContents();
  expect(lanes.findIndex((t) => t.startsWith('On top'))).toBe(lanes.findIndex((t) => t.startsWith('V1 Video')) + 1);
  await items(page, 'overlay').first().click();
  const slide = async (label, fraction) => { const el = page.getByLabel(label, { exact: true }); const box = await el.boundingBox(); await el.click({ position: { x: box.width * fraction, y: box.height / 2 } }); };
  await slide('Across', 0.1);
  await expect.poll(async () => { const e = await last(); return e.command === 'setPlace' && e.x < 0.2; }).toBe(true);
  await slide('Solid', 0.5);
  await expect.poll(async () => { const e = await last(); return e.command === 'setPlace' && e.opacity > 0.4 && e.opacity < 0.6; }).toBe(true);
  await page.getByLabel('Fades in (s)').fill('0.5');
  await page.getByLabel('Fades in (s)').press('Enter');
  await expect.poll(last).toEqual({ command: 'setPlace', id: 'o4', fadeIn: 0.5 });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('img.cut-play-overlay')).toHaveCount(1);
  const box = await page.locator('img.cut-play-overlay').evaluate((el) => { const r = el.getBoundingClientRect(); const p = el.parentElement.getBoundingClientRect(); return { w: r.width / p.width }; });
  expect(Math.abs(box.w - 0.2)).toBeLessThan(0.02); // a fifth of the frame wide, as the export draws it
});

test('#270: only the tracks in use show; a clip over a busy video track gets Video 2 above it; tracks can be added, named, locked and removed', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(items(page, 'video')).toHaveCount(3);
  const names = () => page.locator('.cut-lane-names .cut-lane-pick .cut-track-name').allTextContents();
  // A film of clips: the video track and one audio track, not nine lanes.
  expect(await names()).toEqual(['V1 Video', 'A1 Score']);
  const edits = () => page.evaluate(() => window.cutCalls.filter(([t]) => t === 'cut_edit').map(([, a]) => a.edit));
  const last = async () => (await edits()).at(-1);
  // A clip added where the video is busy (here by an agent) goes on a new track drawn over it, shown above it.
  await page.evaluate(() => window.agentEdit({ command: 'addItem', start: 2, path: 'D:/films/Bridge/extra.mp4' }));
  await expect.poll(names, { timeout: 8000 }).toEqual(['V2 Video', 'V1 Video', 'A1 Score']);
  await expect(items(page, 'video-2')).toHaveCount(1);
  await shot(page, 'tracks');
  // + Audio adds an empty audio track that stays shown.
  await page.getByRole('button', { name: '+ Audio' }).click();
  await expect.poll(last).toEqual({ command: 'addLane', kind: 'sound', keep: true, role: 'music' });
  await expect.poll(names).toEqual(['V2 Video', 'V1 Video', 'A1 Score', 'A2 Music']);
  // Name and lock Video 2 in its panel.
  await page.locator('.cut-lane-pick', { hasText: 'V2 Video' }).click();
  await page.getByLabel('Track name').fill('B-roll');
  await page.getByLabel('Track name').press('Enter');
  await expect.poll(last).toEqual({ command: 'setLane', lane: 'video-2', name: 'B-roll' });
  await page.getByLabel(/Locked: nothing on it/).check();
  await expect.poll(last).toEqual({ command: 'setLane', lane: 'video-2', locked: true });
  await expect(page.locator('.cut-lane.video-2')).toHaveClass(/locked/);
  await expect(page.getByRole('button', { name: 'Unlock the V2 B-roll track' })).toHaveAttribute('aria-pressed', 'true');
  // The header's lock button unlocks and locks it again.
  await page.getByRole('button', { name: 'Unlock the V2 B-roll track' }).click();
  await expect.poll(last).toEqual({ command: 'setLane', lane: 'video-2', locked: false });
  await page.getByRole('button', { name: 'Lock the V2 B-roll track' }).click();
  await expect(page.locator('.cut-lane.video-2')).toHaveClass(/locked/);
  await page.getByLabel(/Hidden: not drawn/).check();
  await expect.poll(last).toEqual({ command: 'setLane', lane: 'video-2', hidden: true });
  await expect(page.locator('.cut-lane-name.hidden')).toHaveCount(1);
  // A track with something on it can't be removed; the empty added one can, and the panel closes.
  await expect(page.getByRole('button', { name: 'Remove this track' })).toHaveCount(0);
  await page.locator('.cut-lane-pick', { hasText: 'A2 Music' }).click();
  await page.getByLabel('Holds').selectOption('voice');
  await expect.poll(last).toEqual({ command: 'setLane', lane: 'audio-2', role: 'voice' });
  await expect.poll(names).toEqual(['V2 B-roll', 'V1 Video', 'A1 Score', 'A2 Voice']);
  await page.getByRole('button', { name: 'Remove this track' }).click();
  await expect.poll(last).toEqual({ command: 'removeLane', lane: 'audio-2' });
  await expect.poll(names).toEqual(['V2 B-roll', 'V1 Video', 'A1 Score']);
  await expect(page.getByText('Nothing selected')).toBeVisible();
  // Undo puts the removed track back.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(names).toEqual(['V2 B-roll', 'V1 Video', 'A1 Score', 'A2 Voice']);
});

test('#270 part 2: a big preview with the panel full height, the timeline height and each track height can be dragged, and the header hides a track', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(items(page, 'video')).toHaveCount(3);
  // The layout: the preview is the biggest thing, the panel runs the full height on the right, nothing scrolls sideways.
  const screen = await page.locator('.cut-screen').boundingBox();
  expect(screen.width).toBeGreaterThan(600);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1366);
  // The timeline height handle: arrow keys and a drag change it, Enter puts it back, and it is remembered.
  const split = page.getByRole('separator', { name: 'Timeline height' });
  const tl = () => page.locator('.cut-timeline-wrap').evaluate((e) => Math.round(e.getBoundingClientRect().height));
  const before = await tl();
  await split.focus();
  await split.press('ArrowUp'); await split.press('ArrowUp');
  await expect.poll(tl).toBeGreaterThan(before);
  const box = await split.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); await page.mouse.move(box.x + box.width / 2, box.y - 60, { steps: 4 }); await page.mouse.up();
  const dragged = await tl();
  expect(dragged).toBeGreaterThan(before + 40);
  expect(await page.evaluate(() => localStorage.getItem('cut-timeline-height'))).toBeTruthy();
  await page.reload();
  await expect(items(page, 'video')).toHaveCount(3);
  expect(Math.abs((await tl()) - dragged)).toBeLessThanOrEqual(2);
  await page.getByRole('separator', { name: 'Timeline height' }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(tl).toBeLessThan(dragged);
  // A track's own height handle.
  const lane = page.locator('.cut-lane.video');
  const h = () => lane.evaluate((e) => Math.round(e.getBoundingClientRect().height));
  const was = await h();
  const handle = page.getByRole('separator', { name: 'Video track height' });
  await handle.focus(); await handle.press('ArrowDown'); await handle.press('ArrowDown');
  await expect.poll(h).toBeGreaterThan(was);
  await handle.press('Enter');
  await expect.poll(h).toBe(was);
  // Hide in the track header.
  const edits = () => page.evaluate(() => window.cutCalls.filter(([t]) => t === 'cut_edit').map(([, a]) => a.edit));
  await page.getByRole('button', { name: 'Hide the V1 Video track' }).click();
  await expect.poll(async () => (await edits()).at(-1)).toEqual({ command: 'setLane', lane: 'video', hidden: true });
  await expect(page.getByRole('button', { name: 'Show the V1 Video track' })).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'layout');
});

for (const [w, h, theme] of [[1280, 720, 'dark'], [1280, 720, 'light'], [1920, 1080, 'light']]) {
  test(`#270 part 2: at ${w}x${h} (${theme}) nothing runs off the screen, even with a saved timeline height too tall for it`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.addInitScript(() => { try { localStorage.setItem('cut-timeline-height', '2000'); } catch { /* not kept */ } });
    await page.goto('/tests/ui-fixtures/cut.html');
    await expect(items(page, 'video')).toHaveCount(3);
    if (theme === 'light') await page.evaluate(() => { const a = document.querySelector('.app'); a.classList.remove('dark'); a.classList.add('light'); });
    await items(page, 'video').first().click();
    const sizes = await page.evaluate(() => { const r = (s) => document.querySelector(s)?.getBoundingClientRect(); return { docW: document.documentElement.scrollWidth, docH: document.documentElement.scrollHeight, panel: r('.cut-inspector'), tl: r('.cut-timeline-wrap'), screen: r('.cut-screen') }; });
    expect(sizes.docW).toBeLessThanOrEqual(w);
    expect(sizes.docH).toBeLessThanOrEqual(h);
    expect(sizes.tl.bottom).toBeLessThanOrEqual(h + 1);
    expect(sizes.panel.bottom).toBeLessThanOrEqual(h + 1);
    expect(sizes.screen.height).toBeGreaterThan(100); // the preview keeps room above the too-tall timeline
    await expect(page.getByRole('button', { name: /Export MP4/ })).toBeInViewport();
    // Keys on the handle are the handle's: Home makes the timeline tallest, and the playhead stays where it is.
    const split = page.getByRole('separator', { name: 'Timeline height' });
    await expect(split).toHaveAttribute('aria-valuemin', '110');
    await page.locator('.cut-ruler').click({ position: { x: 120, y: 5 } });
    const time = () => page.locator('span.cut-time').textContent();
    const at = await time();
    await split.focus(); await split.press('End'); await split.press('Home');
    expect(await time()).toBe(at);
    await shot(page, `layout-${w}-${theme}`);
  });
}

// #299 part 1: the house styles and the fonts that come with Studio, each shown in its own font in the list.
for (const theme of ['dark', 'light']) {
  test(`#299: a house style and a Studio font are picked from lists that show each look (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/tests/ui-fixtures/cut.html');
    await expect(items(page, 'video')).toHaveCount(3);
    if (theme === 'light') await page.evaluate(() => { const a = document.querySelector('.app'); a.classList.remove('dark'); a.classList.add('light'); });
    const edits = () => page.evaluate(() => window.cutCalls.filter(([t]) => t === 'cut_edit').map(([, a]) => a.edit));
    const last = async () => (await edits()).at(-1);
    await page.getByRole('button', { name: 'Title', exact: true }).click();
    await items(page, 'title').first().click();
    const house = page.getByLabel('House style');
    expect(await house.evaluate((el) => getComputedStyle(el).appearance)).toBe('base-select');
    // The open list: headings, each style's name in its own font with what it is for, and the closed box shows only the name.
    await house.click();
    const poster = page.locator('.cut-rich-pick option[value="poster"]');
    await expect(poster).toBeVisible();
    expect(await poster.locator('.cut-pick-name').evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Anton');
    await expect(poster).toContainText('classic YouTube shout');
    await expect(page.locator('.cut-rich-pick optgroup[label="Story"]').first()).toBeVisible();
    await page.waitForFunction(() => document.fonts.check('20px "Anton"') && document.fonts.check('20px "Cinzel"'));
    await shot(page, `house-styles-open-${theme}`);
    await poster.click();
    await expect.poll(last).toEqual({ command: 'setStyle', id: expect.any(String), style: { house: 'poster' } });
    await expect(house.locator('selectedcontent .cut-pick-name')).toHaveText('Poster yellow.');
    await expect(house.locator('selectedcontent .cut-pick-words')).toBeHidden();
    await expect(page.getByLabel('Font')).toHaveValue('Anton');
    // A font from Studio's own list, and the soft halo slider.
    await page.getByLabel('Font').selectOption('Cinzel');
    await expect.poll(last).toEqual({ command: 'setStyle', id: expect.any(String), style: { font: 'Cinzel' } });
    await expect(house.locator('selectedcontent')).toHaveText('Changed by hand, from Poster yellow');
    const halo = page.getByLabel('Soft halo'); const box = await halo.boundingBox();
    await halo.click({ position: { x: box.width * 0.5, y: box.height / 2 } });
    await expect.poll(async () => { const e = await last(); return e.style?.halo > 0.01; }).toBe(true);
    await shot(page, `house-styles-picked-${theme}`);
  });
}

// Build order item 4: letter spacing, line spacing and a drop shadow, sent as style changes and shown in Play.
for (const theme of ['dark', 'light']) {
  test(`text spacing: letter and line spacing and a drop shadow change the title in Play (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/tests/ui-fixtures/cut.html');
    await expect(items(page, 'video')).toHaveCount(3);
    if (theme === 'light') await page.evaluate(() => { const a = document.querySelector('.app'); a.classList.remove('dark'); a.classList.add('light'); });
    const last = () => page.evaluate(() => window.cutCalls.filter(([t]) => t === 'cut_edit').map(([, a]) => a.edit).at(-1));
    await page.getByRole('button', { name: 'Title', exact: true }).click();
    await items(page, 'title').first().click();
    const slide = async (label, share) => { const el = page.getByLabel(label, { exact: true }); await el.scrollIntoViewIfNeeded(); const box = await el.boundingBox(); await el.click({ position: { x: box.width * share, y: box.height / 2 } }); };
    await expect(page.getByLabel('Shadow colour')).toHaveCount(0); // only once there is a shadow
    await slide('Letter spacing', 0.6);
    await expect.poll(async () => (await last()).style?.letterSpacing > 0.1).toBe(true);
    await slide('Line spacing', 0.5);
    await expect.poll(async () => (await last()).style?.lineSpacing).toBeGreaterThan(1.5);
    await slide('Drop shadow', 0.5);
    await expect.poll(async () => (await last()).style?.shadow > 0.005).toBe(true);
    await expect(page.getByLabel('Shadow colour')).toBeVisible();
    // Keyboard: an arrow key moves a slider and sends the change.
    await page.getByLabel('Letter spacing', { exact: true }).focus(); await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await last()).style).toEqual({ letterSpacing: expect.any(Number) });
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    const text = page.locator('.cut-play-text').first();
    await expect(text).toBeVisible({ timeout: 5000 });
    const look = await text.evaluate((el) => { const c = getComputedStyle(el); return { spacing: parseFloat(c.letterSpacing), size: parseFloat(c.fontSize), line: parseFloat(c.lineHeight), shadow: c.textShadow }; });
    expect(look.spacing / look.size).toBeGreaterThan(0.1);
    expect(look.line / look.size).toBeGreaterThan(1.5);
    expect(look.shadow).toMatch(/rgba?\(0, 0, 0/);
    // A single line does not move or grow when the line spacing changes (its leading is trimmed, as in the export).
    const keeps = await text.evaluate((el) => { const a = el.getBoundingClientRect(); el.style.lineHeight = '3'; const b = el.getBoundingClientRect(); return [Math.round(b.top + b.height / 2 - (a.top + a.height / 2)), Math.round(b.height - a.height)]; });
    expect(keeps).toEqual([0, 0]);
    // Nothing in the panel spills sideways.
    const panel = await page.locator('.cut-section').filter({ hasText: 'Letter spacing' }).boundingBox();
    for (const label of ['Letter spacing', 'Line spacing', 'Drop shadow', 'Shadow colour']) { const b = await page.getByLabel(label, { exact: true }).boundingBox(); expect(b.x + b.width).toBeLessThanOrEqual(panel.x + panel.width + 1); }
    await shot(page, `text-spacing-${theme}`);
  });
}

// Build order item 4: every export is checked for flashing; a flash is said in words with Go to it, none is a quiet note.
for (const theme of ['dark', 'light']) {
  test(`flash check: an export that flashes says where, and Go to it moves the playhead there (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/tests/ui-fixtures/cut.html?flashing');
    await expect(items(page, 'video')).toHaveCount(3);
    if (theme === 'light') await page.evaluate(() => { const a = document.querySelector('.app'); a.classList.remove('dark'); a.classList.add('light'); });
    await page.getByRole('button', { name: 'Export MP4' }).click();
    await page.getByLabel('Where is this video going?').getByRole('button', { name: 'Export MP4' }).click();
    const bar = page.getByRole('status').filter({ hasText: 'Exported' });
    await expect(bar).toContainText('The picture flashes 5 times in one second around 6.2 s');
    const go = bar.getByRole('button', { name: 'Go to it (6.2 s)' });
    await go.click();
    await expect(page.locator('.cut-transport')).toContainText('0:06.2');
    // Nothing spills out of the bar at laptop width.
    const box = await bar.boundingBox();
    for (const el of await bar.locator('span, button').all()) { const b = await el.boundingBox(); expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 1); }
    await bar.screenshot({ path: `${process.env.TEMP || '/tmp'}/studio-cut-flash-${theme}.png` });
  });
}

test('flash check: an export with no flashing says so quietly, with no Go to it', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(items(page, 'video')).toHaveCount(3);
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByLabel('Where is this video going?').getByRole('button', { name: 'Export MP4' }).click();
  const bar = page.getByRole('status').filter({ hasText: 'Exported' });
  await expect(bar).toContainText('No flashing: at most 3 flashes in any second.');
  await expect(bar.getByRole('button', { name: /Go to it/ })).toHaveCount(0);
});

// Build order item 4: the thumbnail maker. The frame at the playhead, big words in a title style, a preview, then Save.
for (const theme of ['dark', 'light']) {
  test(`thumbnail: words and a title style over the frame at the playhead, previewed, then saved (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/tests/ui-fixtures/cut.html');
    await expect(items(page, 'video')).toHaveCount(3);
    if (theme === 'light') await page.evaluate(() => { const a = document.querySelector('.app'); a.classList.remove('dark'); a.classList.add('light'); });
    await page.getByRole('button', { name: 'Title', exact: true }).click(); // the cut's own title is left out of the thumbnail
    await page.getByRole('button', { name: 'Thumbnail', exact: true }).click();
    const box = page.getByRole('dialog', { name: 'Make a thumbnail' });
    await expect(box).toContainText('1280 x 720 for YouTube');
    await expect(box.getByLabel('Words')).toBeFocused();
    await expect(box.getByRole('button', { name: 'Save thumbnail' })).toBeDisabled();
    await page.keyboard.type('HE NEVER CAME BACK');
    await expect(box.getByRole('img', { name: 'Thumbnail preview: HE NEVER CAME BACK' })).toBeVisible();
    await box.getByLabel('Title style').selectOption({ label: 'Comic pop' });
    await box.getByRole('radio', { name: 'Top' }).check();
    await expect.poll(() => page.evaluate(() => window.thumbCalls.at(-1))).toMatchObject({ words: 'HE NEVER CAME BACK', house: 'comic', place: 'top' }); // a preview, not saved
    expect(await page.evaluate(() => window.thumbCalls.at(-1).save)).toBeUndefined();
    const calls = await page.evaluate(() => window.thumbCalls.length);
    expect(calls).toBeLessThanOrEqual(4); // typing waits for a pause; not one call a letter
    await box.getByRole('button', { name: 'Save thumbnail' }).click();
    await expect(box.getByRole('status')).toContainText('Saved Bridge thumbnail.jpg. 147 KB. Upload it as the video\'s thumbnail.');
    expect(await page.evaluate(() => window.thumbCalls.at(-1).save)).toBe(true);
    await expect(box.getByRole('button', { name: 'Show folder' })).toBeVisible();
    // Nothing spills sideways.
    const d = await box.boundingBox();
    for (const el of await box.locator('input, select, img, button').all()) { const b = await el.boundingBox(); if (b) expect(b.x + b.width).toBeLessThanOrEqual(d.x + d.width + 1); }
    await box.screenshot({ path: `${process.env.TEMP || '/tmp'}/studio-cut-thumbnail-${theme}.png` });
    await page.keyboard.press('Escape');
    await expect(box).toBeHidden();
  });
}

test('thumbnail: Save straight after a change still shows its result, and a reopened dialog draws again', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(items(page, 'video')).toHaveCount(3);
  await page.getByRole('button', { name: 'Thumbnail', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'Make a thumbnail' });
  await box.getByLabel('Words').fill('Quick save');
  await box.getByRole('radio', { name: 'Bottom' }).check();
  await box.getByRole('button', { name: 'Save thumbnail' }).click(); // within the half second before the preview
  await expect(box.getByRole('status')).toContainText('Saved Bridge thumbnail.jpg');
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => window.thumbCalls.filter((c) => !c.save).length)).toBe(0); // the waiting preview was dropped
  await expect(box.getByRole('status')).toContainText('Saved Bridge thumbnail.jpg');
  await page.keyboard.press('Escape');
  const before = await page.evaluate(() => window.thumbCalls.length);
  await page.getByRole('button', { name: 'Thumbnail', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.thumbCalls.length)).toBeGreaterThan(before);
});

test('thumbnail: too many words are refused in plain words, and Close shuts it', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(items(page, 'video')).toHaveCount(3);
  await page.getByRole('button', { name: 'Thumbnail', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'Make a thumbnail' });
  await box.getByLabel('Words').fill('one two three four five six seven');
  await expect(box.getByRole('alert')).toContainText('A thumbnail reads best with 2 to 4 big words; 7 is too many');
  await box.getByRole('button', { name: 'Close' }).click();
  await expect(box).toBeHidden();
});

// #301: an animation page (captions, countdown, HUD, end card drawn in code) is drawn see-through and laid on top.
for (const theme of ['dark', 'light']) {
  test(`#301: Animation draws a page and lays it on the On top lane, and Play plays it (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/tests/ui-fixtures/cut.html');
    await expect(items(page, 'video')).toHaveCount(3);
    if (theme === 'light') await page.evaluate(() => { const a = document.querySelector('.app'); a.classList.remove('dark'); a.classList.add('light'); });
    const button = page.getByRole('button', { name: 'Animation', exact: true });
    await expect(button).toHaveAttribute('title', /captions, countdown, HUD tags, an end card/);
    await page.evaluate(() => { window.noPage = true; });
    await button.click(); // cancelled: nothing happens
    expect(await page.evaluate(() => window.cutCalls.some(([t]) => t === 'cut_add_animation'))).toBe(false);
    await page.evaluate(() => { window.noPage = false; });
    await button.click();
    await expect(page.locator('.movie-message')).toContainText('frame 12 of 48 (25%)');
    await expect(page.locator('.movie-message').getByRole('button', { name: 'Stop' })).toBeVisible();
    await expect(button).toBeDisabled(); // one at a time
    await expect(page.locator('.movie-message')).toContainText('Animation added on top, 57 s');
    const call = await page.evaluate(() => window.cutCalls.find(([t]) => t === 'cut_add_animation')[1]);
    expect(call).toMatchObject({ page: 'D:/films/Bridge/kit/index.html', start: 0 });
    await expect(items(page, 'overlay')).toHaveCount(1);
    await shot(page, `animation-added-${theme}`);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.locator('.cut-play-layer video.cut-play-overlay')).toHaveCount(1);
  });
}

test('#301: Stop while an animation is drawing adds nothing and says so', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/tests/ui-fixtures/cut.html?animslow');
  await expect(items(page, 'video')).toHaveCount(3);
  await page.getByRole('button', { name: 'Animation', exact: true }).click();
  await expect(page.locator('.movie-message')).toContainText('frame 12 of 48');
  await page.locator('.movie-message').getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('.movie-message')).toHaveText('Stopped. Nothing was added.');
  await expect(items(page, 'overlay')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Animation', exact: true })).toBeEnabled();
  await shot(page, 'animation-stopped-dark');
});

test('#301: an animation page that fails says why in plain words', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tests/ui-fixtures/cut.html?animfails');
  await expect(items(page, 'video')).toHaveCount(3);
  await page.getByRole('button', { name: 'Animation', exact: true }).click();
  await expect(page.locator('.movie-message')).toContainText('did not get ready within a minute. It must set window.DUR and window.seek(t)');
  await expect(items(page, 'overlay')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Animation', exact: true })).toBeEnabled();
});

test('the timeline look (21 Nov): track numbers above names, clips named by what is in them, pale sound clips, the BPM by the ruler and the time on the playhead, dark and light', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/tests/ui-fixtures/cut.html');
  await expect(items(page, 'video')).toHaveCount(3);
  await page.evaluate(() => { window.agentEdit({ command: 'addItem', lane: 'sound', start: 0, path: 'D:/films/Bridge/media/night-theme.mp3' }); window.agentEdit({ command: 'addItem', lane: 'dialogue', start: 1, path: 'D:/films/Bridge/media/asha-narration.mp3' }); });
  const names = () => page.locator('.cut-lane-names .cut-track-name').allTextContents();
  await expect.poll(names, { timeout: 8000 }).toEqual(['V1 Video', 'A1 Score', 'A2 Dialogue']);
  await expect(page.getByRole('button', { name: 'A2 Dialogue', exact: true })).toBeVisible();
  // Clips say what is in them: the shot's title, the song's name, the words the narration speaks.
  await expect(items(page, 'video').first().locator('.cut-item-label')).toHaveText('1.1 Arrival');
  await expect(items(page, 'sound').first().locator('.cut-item-label')).toHaveText('Night theme');
  const voice = items(page, 'dialogue').first();
  await expect(voice.locator('.cut-item-label')).toHaveText('“The bridge was the last thing standing when the lights went out.”');
  await expect(voice).toHaveClass(/words/);
  await expect(page.getByLabel(/^A2 Dialogue asha-narration\.mp3 from 0:01\.0 to 0:06\.0, “The bridge was the last/)).toBeVisible();
  await expect(page.getByLabel(/^V1 Video arrival\.mp4 from 0:00\.0 to 0:05\.0, shot 1\.1 Arrival$/)).toBeVisible();
  // The BPM at the left of the ruler, the time on the playhead.
  await expect(page.locator('.cut-ruler-bpm')).toHaveCount(0);
  await page.getByLabel('Beats per minute').fill('140');
  await expect(page.locator('.cut-ruler-gap')).toHaveText('140 BPM');
  await expect(page.locator('.cut-playhead-time')).toHaveText('0:00.0');
  await expect(page.locator('.cut-playhead')).toHaveClass(/at-start/);
  await page.locator('.cut-ruler').click({ position: { x: 120, y: 10 } });
  await expect(page.locator('.cut-playhead-time')).toHaveText('0:03.0');
  await expect(page.locator('.cut-playhead')).not.toHaveClass(/at-start/);
  // What plays at the playhead is lit: the sounds under it, and the video clip under it (a white ring); the rest dimmed.
  await expect(items(page, 'dialogue').first()).toHaveClass(/live/);
  await expect(items(page, 'video').first()).toHaveClass(/live/);
  await expect(items(page, 'video').nth(1)).not.toHaveClass(/live/);
  // The narration began at 1 s: at 3 s about 2 of its 5 s are heard and drawn darker.
  const heard = await voice.evaluate((el) => { const played = el.querySelector('.cut-wave path.played'); return played ? played.getAttribute('d').split('M').length - 1 : 0; });
  expect(heard).toBeGreaterThan(80); expect(heard).toBeLessThan(120);
  // Sound clips under the playhead are pale with dark words, picture clips dark, in both themes; every sound's words and
  // the bubble's can be read.
  const look = () => page.evaluate(() => {
    const g2 = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    // Computed colours can be oklab(...) (color-mix): the canvas turns any CSS colour into its sRGB pixel.
    const lum = (css) => { g2.clearRect(0, 0, 1, 1); g2.fillStyle = css; g2.fillRect(0, 0, 1, 1); const [r, g, b] = [...g2.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const style = (sel) => getComputedStyle(document.querySelector(sel));
    const sound = style('.cut-lane.dialogue .cut-item'); const bubble = style('.cut-playhead-time');
    const words = Math.min(...[...document.querySelectorAll('.cut-item.sound')].map((el) => ratio(getComputedStyle(el.querySelector('.cut-item-label')).color, getComputedStyle(el).backgroundColor)));
    // The playhead's edge (the opposite colour of its line), and its line against the lanes.
    const head = style('.cut-playhead'); const edge = head.boxShadow.match(/^(rgba?\([^)]*\)|#\w+)/)?.[1] || head.boxShadow;
    return { sound: lum(sound.backgroundColor), video: lum(style('.cut-lane.video .cut-item').backgroundColor), words, bubble: ratio(bubble.color, bubble.backgroundColor), radius: parseFloat(sound.borderTopLeftRadius),
      // Over each lit clip, the line or its edge stands out (3:1 for a mark).
      seen: Math.min(...[sound.backgroundColor, style('.cut-lane.video .cut-item').backgroundColor].map((under) => Math.max(ratio(head.backgroundColor, under), ratio(edge, under)))), line: ratio(head.backgroundColor, style('.cut-timeline').backgroundColor) };
  });
  const dark = await look();
  expect(dark.sound).toBeGreaterThan(0.5); expect(dark.video).toBeLessThan(0.1); expect(dark.words).toBeGreaterThan(7); expect(dark.bubble).toBeGreaterThan(4.5); expect(dark.radius).toBe(8);
  expect(dark.seen).toBeGreaterThan(3); expect(dark.line).toBeGreaterThan(3);
  await shot(page, 'look-dark');
  await page.evaluate(() => { document.querySelector('.app').classList.replace('dark', 'light'); });
  const light = await look();
  expect(light.sound).toBeGreaterThan(0.6); expect(light.video).toBeLessThan(0.15); expect(light.words).toBeGreaterThan(7); expect(light.bubble).toBeGreaterThan(4.5);
  expect(light.seen).toBeGreaterThan(3); expect(light.line).toBeGreaterThan(3);
  await shot(page, 'look-light');
  // Past the sounds' end they are dimmed, and still readable, in light and dark.
  await page.locator('.cut-ruler').click({ position: { x: 360, y: 10 } });
  await expect(page.locator('.cut-playhead-time')).toHaveText('0:09.0');
  await expect(page.locator('.cut-item.sound.live')).toHaveCount(0);
  const dimLight = await look();
  expect(light.sound - dimLight.sound).toBeGreaterThan(0.12); expect(dimLight.words).toBeGreaterThan(7); // dimmed reads darker than lit
  await page.evaluate(() => { document.querySelector('.app').classList.replace('light', 'dark'); });
  const dimDark = await look();
  expect(dimDark.sound).toBeLessThan(0.1); expect(dark.sound - dimDark.sound).toBeGreaterThan(0.4); expect(dimDark.words).toBeGreaterThan(7);
});
