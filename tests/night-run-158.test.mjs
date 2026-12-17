// Night run bugs, part 2 (issue #158, found in the Sky night run of 13-14 Nov 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { continuityOf } from '../src/continuity.mjs';
import { isEditOnly } from '../src/edit-only.mjs';
import { remakeItems } from '../src/remake-list.mjs';
import { filmPlanProblems, planProblems } from '../src/plan-check.mjs';
import { parseShotCard, planShot } from '../src/shot-card.mjs';
import { shotPrompts } from '../src/shot-prompt.mjs';
import { REACH } from '../src/automation-reach.mjs';

const shot = (id, number, more = {}) => ({ id, number, start: null, between: [], end: null, picked: null, ...more });

test('B18: a continuing shot waits while the shot before is on the re-make list', () => {
  const a = shot('a', '4.1', { picked: 'C:/f/a-v001.mp4', clipEnd: 'C:/f/a-v001-last.png', remake: { what: 'video', why: 'The lantern never went out.' } });
  const b = shot('b', '4.2', { continuesFrom: 'a' });
  const s = continuityOf({ shots: [a, b] }, b);
  assert.equal(s.state, 'waiting');
  assert.match(s.words, /Waits for shot 4\.1: it is on the re-make list \(The lantern never went out\)/);
  // Off the list again (re-made and kept): it starts from the new end.
  const fixed = { ...a, remake: null, picked: 'C:/f/a-v002.mp4', clipEnd: 'C:/f/a-v002-last.png' };
  assert.deepEqual([continuityOf({ shots: [fixed, b] }, b).state, continuityOf({ shots: [fixed, b] }, b).file], ['ready', 'C:/f/a-v002-last.png']);
});

test('B5: Edit only shots are never drawn, listed for re-make or plan-checked, and the old NO RENDER note still works', () => {
  assert.equal(isEditOnly({ editOnly: true }), true);
  assert.equal(isEditOnly({ note: 'NO RENDER: title card' }), true);
  assert.equal(isEditOnly({ note: 'redo the light' }), false);
  assert.equal(isEditOnly(null), false);
  const title = shot('t', '1.1', { editOnly: true, remake: { what: 'frames', why: 'x' }, camera: 'Over-the-shoulder', characters: 'Sky' });
  assert.deepEqual(remakeItems({ shots: [title] }), []);
  assert.deepEqual(filmPlanProblems({ shots: [title], cast: [{ name: 'Sky' }] }), []);
});

test('B5: every place that skipped NO RENDER shots now uses isEditOnly', async () => {
  for (const file of ['src/remake-list.mjs', 'src/film-run.mjs', 'src/model-profiles.mjs', 'src/FilmBoard.jsx', 'src/plan-check.mjs', 'electron/film-scene.mjs', 'electron/cut-tools.mjs', 'electron/film-music.mjs', 'electron/film-export.mjs']) {
    const code = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.ok(!/\/\^NO RENDER\/\.test/.test(code), `${file} still tests the note by itself`);
    assert.match(code, /isEditOnly/, file);
  }
});

const BIBLE = {
  characters: { sky: { name: 'Sky', image: 'C:\\b\\sky.png', description: 'girl of about 8, red scarf' }, boy: { name: 'Boy', image: 'C:\\b\\boy.png', description: 'boy of about 9' } },
  locations: { street: { name: 'rainy street', image: 'C:\\b\\street.png', description: 'a wet street at night' } },
};

test('A6/A9: props at the start and at the end of a shot reach the still, the last frame and the motion', () => {
  const card = parseShotCard('SHOT: 4.1 - The lantern wakes\nLOCATION: rainy street\nCHARACTERS: Sky\nPROPS AT START: the lantern is dark\nPROPS AT END: the lantern glows blue-white\nACTION: Sky blows on the lantern.');
  assert.equal(card.propsStart, 'the lantern is dark');
  const plan = planShot(card, BIBLE, { stillsDir: 'S' });
  assert.match(plan.stillPrompt, /Props at the start: The lantern is dark\./);
  assert.ok(!/glows/.test(plan.stillPrompt), 'the end state is not drawn in the first frame');
  assert.match(plan.endPrompt, /^Edit image 1\..*Change only the props: Props at the end: The lantern glows blue-white\./);
  assert.match(plan.motionText, /At the start the lantern is dark; by the end the lantern glows blue-white\./);
  // The same props all through: no end picture is needed for them.
  const same = planShot(parseShotCard('SHOT: 4.2 - Walk\nCHARACTERS: Sky\nPROPS AT START: lantern glowing\nPROPS AT END: lantern glowing'), BIBLE, {});
  assert.equal(same.endPrompt, '');
});

test('A6/A9: Studio\'s own still and video prompts say the props', () => {
  const p = shotPrompts({ action: 'Sky blows on the lantern.', camera: 'Medium shot', propsStart: 'lantern dark', propsEnd: 'lantern glowing' });
  assert.match(p.still, /Props at the start: lantern dark\./);
  assert.ok(!/glowing/.test(p.still));
  assert.match(p.video, /PROPS: at the start lantern dark; by the end lantern glowing\./);
  assert.match(shotPrompts({ action: 'Walk.', propsStart: 'lantern glowing' }).video, /PROPS: lantern glowing, all through the shot\./);
  assert.ok(!/PROPS/.test(shotPrompts({ action: 'Walk.' }).video), 'nothing is added when no props are given');
});

test('A6/A9 and A4: card films carry start and end positions and props, and the details save them', async () => {
  const board = await readFile(new URL('../electron/film-board.mjs', import.meta.url), 'utf8');
  assert.match(board, /firstFrame: card\.start \|\| '', lastFrame: card\.end \|\| '', propsStart: card\.propsStart \|\| '', propsEnd: card\.propsEnd \|\| ''/);
  assert.match(board, /'inFrame','propsStart','propsEnd'\]/);
  assert.match(board, /patch\.editOnly = !!value\.editOnly/);
  const scene = await readFile(new URL('../electron/film-scene.mjs', import.meta.url), 'utf8');
  assert.match(scene, /Props now: /);
});

test('A8: with a small reference budget the people go first and the place is said in words', () => {
  const card = parseShotCard('SHOT: 2.1 - Ledge\nLOCATION: rainy street\nCHARACTERS: Sky and Boy\nREFERENCE: rainy street, character sheets');
  const four = planShot(card, BIBLE, {});
  assert.equal(four.refs, 'C:\\b\\street.png,C:\\b\\sky.png,C:\\b\\boy.png', 'FLUX keeps all three, place first, as before');
  const two = planShot(card, BIBLE, { maxRefs: 2 });
  assert.equal(two.refs, 'C:\\b\\sky.png,C:\\b\\boy.png');
  assert.ok(two.unresolved.includes('rainy street (more than 2 references)'));
  assert.match(two.stillPrompt, /A wet street at night\./);
});

test('B4: a shot that asks for FFGO is flagged; B13: "behind and to the side, three-quarter" is not a camera behind them', () => {
  const ffgo = planProblems({ action: 'Use FFGO for both girls.', characters: 'Sky' }, []);
  assert.deepEqual(ffgo.map((p) => [p.kind, p.fixed]), [['method', false]]);
  assert.match(ffgo[0].why, /FFGO, which Studio does not have ready yet/);
  const side = planProblems({ camera: 'Low, from behind and to the side of Sky, three-quarter', action: 'Sky smiles.', characters: 'Sky' }, []);
  assert.deepEqual(side.filter((p) => p.kind === 'direction'), []);
  const behind = planProblems({ camera: 'From behind her', action: 'She smiles.', characters: 'Sky' }, []);
  assert.equal(behind.filter((p) => p.kind === 'direction').length, 1, 'a real camera behind still warns');
});

test('B15, B8: list_shots shows continuity and props, set_shot takes props and edit_only and says when it re-makes', async () => {
  const { readAllMainSources } = await import('./helpers/temp-dir.mjs');
  const { fileURLToPath } = await import('node:url');
  const main = readAllMainSources(fileURLToPath(new URL('..', import.meta.url)));
  assert.match(main, /continues_from: s\.continuesFrom \|\| '', continuity: s\.continuesFrom \?/);
  assert.match(main, /props_at_start: s\.propsStart \|\| '', props_at_end: s\.propsEnd \|\| '', edit_only: isEditOnly\(s\)/);
  assert.match(main, /'duration', 'propsStart', 'propsEnd'\]/);
  assert.match(main, /patch\.editOnly = !!args\.edit_only/);
  assert.match(main, /It is on the re-make list \(/);
  const { TOOLS } = await import('../integrations/agent-plugin/server/tools.mjs');
  const setShot = TOOLS.find((t) => t.name === 'set_shot');
  assert.equal(setShot.inputSchema.properties.edit_only.type, 'boolean');
  assert.match(setShot.inputSchema.properties.fields.description, /propsStart and propsEnd/);
});

test('B11: with Studio closed the report says the night is not running; B3: tall films are no longer "not ready"', async () => {
  const server = await readFile(new URL('../integrations/agent-plugin/server/mcp-server.mjs', import.meta.url), 'utf8');
  assert.match(server, /Studio is closed, so this night is not running/);
  assert.match(server, /running: false, words/);
  const notReady = REACH.find((r) => r.level === 'Not ready yet').items.join(' ');
  assert.ok(!/vertical|tall/i.test(notReady));
  assert.ok(REACH.find((r) => r.level === 'Runs by itself').items.some((item) => /Tall 9:16/.test(item)));
});
