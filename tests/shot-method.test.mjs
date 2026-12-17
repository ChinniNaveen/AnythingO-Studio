// #53 part 1: every shot gets one method and a one-line reason, the same everywhere (card, What Auto picks, the night
// plan, list_shots). Talking shots with three or more faces go the H3 way by themselves when the film has H3 on, so a
// night run no longer stops on them. Fights, crowds and contact get a "split into shorter shots" suggestion with a
// one-click split, and a paid model only ever appears as a suggestion with its price.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { shotMethod, talkH3For, splitPlan, SHOT_METHODS } from '../src/shot-model.mjs';
import { filmPlan } from '../src/film-run.mjs';
import { shotRoutes } from '../src/model-profiles.mjs';

const cast = ['Sky', 'Ravi', 'Meera'].map((name) => ({ name, image: `${name}.png`, description: name }));
const card = (extra) => ({ id: 's', number: '1', scene: '1', characters: 'Sky', camera: 'Medium shot', location: 'Street', action: 'Sky walks.', lines: [], duration: 5, ...extra });
const ON = { makers: { h3: 'on' }, cast };
const OFF = { makers: {}, cast };
const say = (who) => who.map((speaker) => ({ speaker, screen: 'on', line: 'Hi.' }));

test('every shot gets a method with a label and a reason', () => {
  const cases = [
    [card({ editOnly: true }), OFF, 'text'],
    [card({ lines: say(['Sky']) }), OFF, 'talk'],
    [card({ characters: 'Sky, Ravi and Meera', lines: say(['Sky']) }), OFF, 'talk-waits'],
    [card({ characters: 'Sky, Ravi and Meera', lines: say(['Sky']) }), ON, 'talk-h3'],
    [card({ lines: say(['Sky']), talkRoute: 'h3' }), OFF, 'talk-h3'],
    [card({ camera: 'Close-up' }), ON, 'h3'],
    [card({ camera: 'Close-up' }), OFF, 'wan'],
    [card({ route: 'exact', layout: ['a.png', 'b.png'] }), ON, 'exact'],
    [card({ action: 'Sky runs through heavy rain.', camera: 'Close-up' }), ON, 'wan'],
  ];
  for (const [shot, board, method] of cases) {
    const got = shotMethod(shot, board);
    assert.equal(got.method, method, JSON.stringify(shot));
    assert.ok(SHOT_METHODS[method]?.label, method);
    assert.ok(got.why.length > 5, method);
  }
  assert.match(shotMethod(card({ characters: 'Sky, Ravi and Meera', lines: say(['Sky']) }), ON).why, /three or more|3 or more|more than two/i);
});

test('talking shots with 3 or more faces use H3 by themselves only when H3 is on; with it off they still wait, as today', () => {
  const group = card({ characters: 'Sky, Ravi and Meera', lines: say(['Sky', 'Ravi']) });
  assert.equal(talkH3For(group, ON), true);
  assert.equal(talkH3For(group, OFF), false);
  assert.equal(talkH3For(card({ characters: 'Sky and Ravi', lines: say(['Sky']) }), ON), false, 'two faces keep real lip sync');
  assert.equal(talkH3For({ ...group, talkRoute: 'h3' }, OFF), true, 'a chosen H3 talk works as before');
  const board = (makers) => ({ makers, cast, scenes: [], voiceGate: false, shots: [{ ...group, id: 'g', number: '1', start: 'g.png', audio: ['a.wav', 'b.wav'] }] });
  const on = filmPlan(board({ h3: 'on' }), { phased: true });
  assert.deepEqual(on.steps.map((s) => s.phase), ['talk'], 'the night makes it instead of stopping');
  const off = filmPlan(board({}), { phased: true });
  assert.equal(off.steps.length, 0);
  assert.match(off.waiting[0].why, /more than two people/);
});

test('fights, contact and crowds get a split suggestion; a short shot or a part already split does not', () => {
  for (const action of ['Sky and Ravi fight on the bridge.', 'Ravi punches the guard and they wrestle.', 'A crowd surges toward Sky.', 'Sky drags Ravi out of the car.']) {
    const got = shotMethod(card({ characters: 'Sky and Ravi', action: `${action} Then they stop.` }), ON);
    const split = got.suggest.find((s) => s.kind === 'split');
    assert.ok(split, action);
    assert.match(split.why, /shorter shots/);
  }
  assert.ok(!shotMethod(card({ action: 'Sky smiles.' }), ON).suggest.some((s) => s.kind === 'split'));
  assert.ok(!shotMethod(card({ action: 'They fight.', duration: 2 }), ON).suggest.some((s) => s.kind === 'split'), 'already short');
  assert.ok(!shotMethod(card({ action: 'They fight.', title: 'Bridge fight (part 2)' }), ON).suggest.some((s) => s.kind === 'split'));
  // One sentence and no timed beats: nothing to share between two shots, so no split (the paid suggestion still shows).
  const one = shotMethod(card({ characters: 'Sky and Ravi', action: 'Sky and Ravi fight on the bridge.' }), ON);
  assert.ok(!one.suggest.some((s) => s.kind === 'split'));
  assert.ok(one.suggest.some((s) => s.kind === 'paid'));
  assert.ok(!shotMethod(card({ action: 'A quiet talk in a crowded cafe. Sky sips her tea.' }), ON).suggest.length, 'crowded is not a crowd scene');
});

test('a paid model is only a suggestion with its price, never the method', () => {
  const got = shotMethod(card({ characters: 'Sky and Ravi', action: 'Sky and Ravi fight on the bridge.' }), ON);
  assert.notEqual(got.method, 'paid');
  const paid = got.suggest.find((s) => s.kind === 'paid');
  assert.ok(paid);
  assert.match(paid.why, /\$\d+\.\d\d/);
  assert.match(paid.why, /Seedance/);
  assert.match(paid.why, /only if you choose/i);
  for (const shot of [card({ action: 'They fight.' }), card({ camera: 'Close-up' })]) for (const board of [ON, OFF]) assert.ok(!/paid|online/i.test(shotMethod(shot, board).method));
});

test('the split plan halves the timed beats, keeps the plan, and names the parts', () => {
  const shot = card({ title: 'Bridge fight', action: 'Sky and Ravi fight.', duration: 6, videoPrompt: 'Night bridge. 0-2s: Ravi swings. 2-4s: Sky ducks. 4-6s: Sky shoves him back.' });
  const plan = splitPlan(shot);
  assert.equal(plan.first.title, 'Bridge fight (part 1)');
  assert.equal(plan.second.title, 'Bridge fight (part 2)');
  assert.equal(plan.first.duration + plan.second.duration, 6);
  assert.match(plan.first.videoPrompt, /Ravi swings/); assert.doesNotMatch(plan.first.videoPrompt, /shoves/);
  assert.match(plan.second.videoPrompt, /0-\d+s: .*shoves/); assert.doesNotMatch(plan.second.videoPrompt, /swings/);
  assert.match(plan.second.videoPrompt, /^Night bridge\./, 'the lead line stays on both');
  assert.equal(plan.second.characters, 'Sky');
  // No timed beats: the action's sentences are shared out instead.
  const plain = splitPlan(card({ title: 'Brawl', action: 'Ravi swings. Sky ducks. Sky shoves him back. He falls.', duration: 5 }));
  assert.equal(plain.first.action, 'Ravi swings. Sky ducks.');
  assert.equal(plain.second.action, 'Sky shoves him back. He falls.');
  assert.equal(plain.first.duration, 3); assert.equal(plain.second.duration, 2);
  // The old prompt told the whole action, so neither part keeps it; a one-sentence action can't be split.
  const prompted = splitPlan(card({ action: 'Ravi swings. Sky ducks.', videoPrompt: 'Ravi swings and Sky ducks, fast.' }));
  assert.equal(prompted.first.videoPrompt, ''); assert.equal(prompted.second.videoPrompt, '');
  assert.equal(splitPlan(card({ action: 'Sky and Ravi fight on the bridge.' })), null);
  // Beats past the end of the shot are not trusted: the sentences decide and no part is longer than the shot.
  const long = splitPlan(card({ action: 'Ravi swings. Sky ducks. Sky shoves.', duration: 5, videoPrompt: '0-3s: Ravi swings. 3-6s: Sky ducks. 6-8s: Sky shoves.' }));
  assert.ok(long.first.duration < 5 && long.second.duration < 5 && long.first.duration + long.second.duration === 5);
  // Part 2 keeps what the person set by hand on the card.
  const handSet = splitPlan(card({ action: 'Ravi swings. Sky ducks.', videoModel: 'wan', neverShow: 'no blood', route: 'exact', layout: ['a.png'] }));
  assert.equal(handSet.second.videoModel, 'wan'); assert.equal(handSet.second.neverShow, 'no blood'); assert.equal(handSet.second.route, 'exact');
});

test('What Auto picks lists the H3 talking shots on their own line', () => {
  const board = { makers: { h3: 'on' }, cast, scenes: [], shots: [{ ...card({ characters: 'Sky, Ravi and Meera', lines: say(['Sky']) }), id: 'g', number: '3' }] };
  const routes = shotRoutes(board);
  assert.deepEqual(routes.find((r) => r.route === 'talk-h3')?.shots, ['3']);
  assert.ok(!routes.some((r) => r.route === 'person'));
  assert.match(routes.find((r) => r.route === 'talk-h3').why['3'], /3 people are in it/, 'each shot keeps its own reason');
  const fight = shotRoutes({ ...board, shots: [{ ...card({ action: 'Ravi punches Sky. They wrestle.', characters: 'Sky and Ravi' }), id: 'f', number: '4' }] });
  assert.deepEqual(fight.find((r) => r.route === 'split')?.shots, ['4']);
});

test('split_shot makes two cards in order and leaves the files of the first', async () => {
  const { writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { splitShot } = await import('../electron/agent-shots.mjs');
  const { readFilmBoard } = await import('../electron/film-board.mjs');
  const root = await mkdtemp(join(tmpdir(), 'split-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], shots: [
    { id: '1.1', number: '1.1', scene: '1', title: 'Bridge fight', characters: 'Sky and Ravi', camera: 'Wide', location: 'Bridge', action: 'Ravi swings. Sky ducks. Sky shoves him back.', duration: 6, videoPrompt: '0-2s: Ravi swings. 2-4s: Sky ducks. 4-6s: Sky shoves him back.', lines: [] },
    { id: '1.2', number: '1.2', scene: '1', title: 'After', action: 'Quiet.', lines: [] }] }));
  const result = await splitShot(root, { shot: '1.1' });
  const board = await readFilmBoard(root);
  assert.deepEqual(board.shots.map((s) => s.title), ['Bridge fight (part 1)', 'Bridge fight (part 2)', 'After']);
  const [a, b] = board.shots;
  assert.equal(a.duration + b.duration, 6);
  assert.equal(b.characters, 'Sky and Ravi'); assert.equal(b.location, 'Bridge'); assert.equal(b.camera, 'Wide');
  assert.match(b.videoPrompt, /shoves/); assert.doesNotMatch(a.videoPrompt, /shoves/);
  assert.equal(result.parts.length, 2);
});

test('split_shot is one undo step, and a one-sentence shot is refused with nothing changed', async () => {
  const { writeFile, readFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { splitShot } = await import('../electron/agent-shots.mjs');
  const { readFilmBoard, DETAILS_FILE } = await import('../electron/film-board.mjs');
  const root = await mkdtemp(join(tmpdir(), 'split-undo-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], shots: [
    { id: '1.1', number: '1.1', scene: '1', title: 'Brawl', characters: 'Sky', action: 'Ravi swings. Sky ducks.', duration: 4, lines: [] },
    { id: '1.2', number: '1.2', scene: '1', title: 'Scuffle', characters: 'Sky', action: 'They scuffle.', duration: 4, lines: [] }] }));
  const steps = [];
  await splitShot(root, { shot: '1.1' }, { track: (before, after) => steps.push({ before, after }) });
  assert.equal(steps.length, 1, 'one step for the whole split');
  assert.notDeepEqual(steps[0].before, steps[0].after);
  const was = await readFile(join(root, DETAILS_FILE), 'utf8');
  await assert.rejects(splitShot(root, { shot: '1.2' }), /one action sentence/);
  assert.equal(await readFile(join(root, DETAILS_FILE), 'utf8'), was);
  assert.equal((await readFilmBoard(root)).shots.length, 3);
});

test('a failed split takes back only its own changes, and keeps what another writer saved meanwhile', async () => {
  const { writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { splitShot } = await import('../electron/agent-shots.mjs');
  const { readFilmBoard, patchFilmDetails } = await import('../electron/film-board.mjs');
  const root = await mkdtemp(join(tmpdir(), 'split-back-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], shots: [
    { id: '1.1', number: '1.1', scene: '1', title: 'Brawl', characters: 'Sky', action: 'Ravi swings. Sky ducks.', duration: 4, lines: [] }] }));
  let other = null;
  const track = () => { other = patchFilmDetails(root, (d) => ({ ...d, voiceGate: true })); throw new Error('stop here'); };
  await assert.rejects(splitShot(root, { shot: '1.1' }, { track }), /stop here/);
  await other;
  const board = await readFilmBoard(root);
  assert.deepEqual(board.shots.map((s) => s.title), ['Brawl']);
  assert.equal(board.shots[0].duration, 4);
  assert.equal(board.voiceGate, true, 'the other write stays');
});
