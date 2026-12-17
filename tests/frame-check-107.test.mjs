// Issue #107: a start frame is checked for extra arms and hands and against each person's sheet before its video.
// 13 Nov 2026: Sky's shot 4 start frame had three arms, and the extra arm stayed for the whole clip.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expectFor, frameQuestion, frameSchema, readFrameCheck, videoWarning, ARM_SIDES, ARMS_NOTE, needsArmLook, readArmSides, waitUntilUnloaded } from '../src/frame-check.mjs';
import { runScene } from '../electron/film-scene.mjs';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';

const cast = [{ name: 'Sky', subject: 'girl of about 8, round face, single braid', hair: 'dark brown braid over the right shoulder', wardrobe: 'red scarf, cream dress with gold stars, brown boots' }];
const shot = { characters: 'Sky', firstFrame: 'Sky lifts the lantern.', action: 'Sky lifts the lantern.' };

test('the check asks how many arms and hands each person has, and whether each person matches their sheet', () => {
  const expect = expectFor(shot, cast, 'first');
  assert.equal(expect.sheets.length, 1);
  assert.match(expect.sheets[0].look, /red scarf/);
  assert.match(expect.sheets[0].look, /braid/);
  const schema = frameSchema(expect);
  for (const key of ['most_arms_on_one_person', 'most_hands_on_one_person', 'person_1_matches', 'person_1_differs']) assert.ok(schema.properties[key], key);
  assert.ok(schema.required.includes('most_arms_on_one_person'));
  const question = frameQuestion(expect);
  assert.match(question, /count the arms/);
  assert.match(question, /Sky looks like this: .*red scarf/);
});

const good = { people_count: 1, most_arms_on_one_person: 2, most_hands_on_one_person: 2, same_person_twice: false, eyes_wrong: false, melted_face_or_hands: false, writing: false, person_1_matches: true, person_1_differs: '' };

test('three arms fails the frame in plain words; a good frame passes', () => {
  const expect = expectFor(shot, cast, 'first');
  assert.deepEqual(readFrameCheck(good, expect), { ok: true, why: [], note: '', counted: 1 });
  const three = readFrameCheck({ ...good, most_arms_on_one_person: 3 }, expect);
  assert.equal(three.ok, false);
  assert.deepEqual(three.why, ['someone has 3 arms']);
  assert.deepEqual(readFrameCheck({ ...good, most_hands_on_one_person: 3 }, expect).why, ['someone has 3 hands']);
});

test('someone off their sheet fails, with what is different', () => {
  const expect = expectFor(shot, cast, 'first');
  const off = readFrameCheck({ ...good, person_1_matches: false, person_1_differs: 'the scarf is blue, not red.' }, expect);
  assert.deepEqual(off.why, ['Sky does not match the character sheet (the scarf is blue, not red)']);
});

test('Make video warns when a frame was never checked or failed, and is quiet when all passed', () => {
  const frames = ['a.png', 'b.png'];
  assert.match(videoWarning({ checks: {} }, frames), /^Frames 1 and 2 have not been checked/);
  assert.match(videoWarning({ checks: { 'a.png': { ok: true } } }, frames), /^Frame 2 has not been checked/);
  assert.match(videoWarning({ checks: { 'a.png': { ok: false, why: 'Someone has 3 arms.' }, 'b.png': { ok: true } } }, frames), /^Frame 1 failed the picture check \(Someone has 3 arms\)/);
  assert.equal(videoWarning({ checks: { 'a.png': { ok: true }, 'b.png': { ok: true } } }, frames), '');
});

test('the vision model is let go once the check is done, so Wan gets the graphics card', async () => {
  const root = await mkdtemp(join(tmpdir(), 'check-107-'));
  const frame = join(root, 'f1.png'); await writeFile(frame, 'x');
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], cast, shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Lantern', characters: 'Sky', action: 'Sky lifts the lantern.', start: frame, lines: [] }] }));
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'frame1', file: frame } });
  let looked = 0; let done = 0;
  const tools = { look: async () => { looked += 1; return { ...good, most_arms_on_one_person: 3 }; }, lookDone: async () => { done += 1; }, upload: async () => ({}), save: async () => '', join: async () => {}, template: {} };
  await runScene(root, '1', 'check', tools);
  assert.equal(looked, 1);
  assert.equal(done, 1, 'unloaded once, after the last frame');
  const board = await readFilmBoard(root);
  const check = Object.values(board.shots[0].checks)[0];
  assert.equal(check.ok, false);
  assert.match(check.why, /3 arms/);
});

test('C1: a frame that passes gets a second look at the arms, left and right, and fails on a third arm', async () => {
  const root = await mkdtemp(join(tmpdir(), 'check-c1-'));
  const frame = join(root, 'f1.png'); await writeFile(frame, 'x');
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], cast, shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Lantern', characters: 'Sky', action: 'Sky lifts the lantern.', start: frame, lines: [] }] }));
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'frame1', file: frame } });
  const crops = [];
  const tools = { lookCrops: true, look: async (_file, question, schema, how) => {
    if (!how?.crop) return good; // the whole-frame look misses it, like qwen2.5vl did
    crops.push(how.crop.side);
    assert.deepEqual(schema.required, ['third_arm', 'loose_hand']);
    assert.match(question, /more than two arms/);
    return { third_arm: how.crop.side === 'left', loose_hand: false };
  }, lookDone: async () => {}, upload: async () => ({}), save: async () => '', join: async () => {}, template: {} };
  await runScene(root, '1', 'check', tools);
  assert.deepEqual(crops, ['left', 'right']);
  const check = Object.values((await readFilmBoard(root)).shots[0].checks)[0];
  assert.equal(check.ok, false);
  assert.match(check.why, /3 arms \(left side of the picture\)/);
});

test('C1: a frame that passes both looks says the arm check is not a promise; a frame with nobody skips it', async () => {
  const sides = readArmSides([{ side: 'left', raw: { third_arm: false, loose_hand: false } }, { side: 'right', raw: { third_arm: false, loose_hand: true } }]);
  assert.deepEqual(sides.why, ['there is an arm or hand not joined to anybody (right side of the picture)']);
  assert.equal(needsArmLook({ max: 0 }), false);
  assert.equal(needsArmLook({ max: 1 }), true);
  assert.ok(ARM_SIDES[0].x + ARM_SIDES[0].width > ARM_SIDES[1].x, 'the two parts overlap, so a person in the middle is in both');

  const root = await mkdtemp(join(tmpdir(), 'check-c1b-'));
  const frame = join(root, 'f1.png'); await writeFile(frame, 'x');
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], cast, shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Lantern', characters: 'Sky', action: 'Sky lifts the lantern.', start: frame, lines: [] }] }));
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'frame1', file: frame } });
  const tools = { lookCrops: true, look: async (_f, _q, _s, how) => (how?.crop ? { third_arm: false, loose_hand: false } : good), lookDone: async () => {}, upload: async () => ({}), save: async () => '', join: async () => {}, template: {} };
  await runScene(root, '1', 'check', tools);
  const check = Object.values((await readFilmBoard(root)).shots[0].checks)[0];
  assert.equal(check.ok, true);
  assert.match(check.note, new RegExp(ARMS_NOTE));
});

test('C2: the unload waits until Ollama stops listing the model', async () => {
  const lists = [[{ name: 'qwen2.5vl:3b' }], [{ name: 'qwen2.5vl:3b' }], []];
  let asked = 0;
  const gone = await waitUntilUnloaded('qwen2.5vl:3b', async () => lists[Math.min(asked++, 2)], { sleep: async () => {} });
  assert.equal(gone, true);
  assert.equal(asked, 3);
  const stuck = await waitUntilUnloaded('m', async () => [{ model: 'm:latest' }], { wait: 1000, every: 500, sleep: async () => {} });
  assert.equal(stuck, false);
});
