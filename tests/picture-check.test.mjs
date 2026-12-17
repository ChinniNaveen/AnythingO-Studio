import test from 'node:test';
import assert from 'node:assert/strict';
import { expectFor, frameQuestion, frameSchema, readFrameCheck, checkSentence, pickVisionModel } from '../src/frame-check.mjs';
import { planProblems, filmPlanProblems, thingsToAvoid } from '../src/plan-check.mjs';
import { visibleIn, withoutAbsent, absentThings, framingFor, shotPrompts } from '../src/shot-prompt.mjs';
import { remakeItems, remakeChanges } from '../src/remake-list.mjs';
import { filmPlan } from '../src/film-run.mjs';
import { firstFrameGraph, pictureSize } from '../electron/film-scene.mjs';

const cast = [
  { name: 'Arjun', subject: 'man of 30, lean, short beard', wardrobe: 'grey kurta' },
  { name: 'Meera', subject: 'woman of 28, braid on the left shoulder', wardrobe: 'blue sari' },
  { name: 'Walker', description: 'a gaunt man with milky white eyes' },
];

test('only the people seen in the first picture get look lines', () => {
  const shot = { characters: 'Arjun, Meera', firstFrame: 'Arjun sits alone at the table.', action: 'Meera walks in and sits down.', stillPrompt: '' };
  assert.deepEqual(visibleIn(shot, cast, { frame: 'first' }).map((c) => c.name), ['Arjun']);
  assert.deepEqual(visibleIn(shot, cast).map((c) => c.name), ['Arjun', 'Meera']);
  const { still } = shotPrompts(shot, { cast });
  assert.match(still, /grey kurta/);
  assert.doesNotMatch(still, /blue sari/, 'Meera is not in the first picture, so her look is not described');
});

test('someone only heard is never drawn', () => {
  const shot = { characters: 'Arjun, Meera (voice)', firstFrame: 'Arjun listens.' };
  assert.deepEqual(visibleIn(shot, cast).map((c) => c.name), ['Arjun']);
  assert.deepEqual(expectFor(shot, cast, 'later').names, ['Arjun']);
});

test('"no X" wording comes out of the prompts, and the check looks for it instead', () => {
  assert.equal(withoutAbsent('An empty street, no cars, no people.'), 'An empty street.');
  assert.equal(withoutAbsent('0-2s: a road with no cars 2-5s: a bus arrives.'), '0-2s: a road 2-5s: a bus arrives.');
  assert.equal(withoutAbsent('No one moves. He sits.'), 'No one moves. He sits.');
  assert.deepEqual(absentThings('A quiet lane, no cars, without a single lamp.'), ['cars', 'a single lamp']);
  const shot = { characters: 'Arjun', firstFrame: 'Arjun on an empty platform, no train.', neverShow: 'text, a second boat' };
  const { still, video } = shotPrompts(shot, { cast });
  assert.doesNotMatch(still, /train|boat/);
  assert.doesNotMatch(video, /boat/);
  assert.deepEqual(thingsToAvoid(shot), ['second boat', 'train']);
});

test('over-the-shoulder with one person is reframed, with two it is kept', () => {
  assert.equal(framingFor({ camera: 'Over-the-shoulder of Arjun', characters: 'Meera' }, cast), 'Medium close-up, three-quarter view');
  assert.equal(framingFor({ camera: 'Over-the-shoulder of Arjun', characters: 'Arjun, Meera' }, cast), 'Over-the-shoulder of Arjun');
  const [problem] = planProblems({ camera: 'Over-the-shoulder', characters: 'Meera' }, cast);
  assert.equal(problem.kind, 'shoulder');
  assert.equal(problem.fixed, true);
});

test('a direction that fights the action is reported, not guessed', () => {
  const kinds = (shot) => planProblems(shot, cast).filter((p) => p.kind === 'direction').map((p) => p.why);
  assert.equal(kinds({ camera: 'Wide shot from behind', characters: 'Arjun', action: 'Arjun smiles at the sea.' }).length, 1);
  assert.equal(kinds({ camera: 'Wide', characters: 'Meera', action: 'Meera walks to the left.', lastFrame: 'Meera stands on the right side.' }).length, 1);
  assert.equal(kinds({ camera: 'Wide', characters: 'Meera', action: 'Meera walks to the left.', cameraMove: 'slow pan right' }).length, 1);
  assert.deepEqual(kinds({ camera: 'Wide', characters: 'Meera', action: 'Meera walks to the left.', lastFrame: 'Meera near the left edge.', cameraMove: 'pan left' }), []);
  const rows = filmPlanProblems({ cast, shots: [{ id: 'a', number: '1.1', camera: 'from behind', characters: 'Arjun', action: 'Arjun looks at the camera.' }, { id: 'b', number: '1.2', camera: 'Wide', characters: 'Arjun', action: 'Arjun sits.' }] });
  assert.deepEqual(rows.map((r) => r.number), ['1.1']);
});

test('the frame check expects the right number of people', () => {
  const shot = { characters: 'Arjun, Meera', firstFrame: 'Arjun sits alone.', action: 'Meera walks in.' };
  assert.deepEqual([expectFor(shot, cast, 'first').min, expectFor(shot, cast, 'first').max], [1, 1]);
  assert.deepEqual([expectFor(shot, cast, 'later').min, expectFor(shot, cast, 'later').max], [2, 2]);
  assert.equal(expectFor({ characters: 'Arjun, a waiter' }, cast).max, 2, 'someone not in the cast counts');
  assert.equal(expectFor({ characters: 'Arjun, crowd of students' }, cast).max, Infinity, 'a crowd is not counted');
  assert.equal(expectFor({ characters: 'Arjun (hand)' }, cast).min, 0, 'a hand alone may not count as a person');
  assert.equal(expectFor({ characters: 'none' }, cast).max, 0);
  assert.equal(expectFor({ characters: 'Arjun, Meera', action: 'Meera walks out of the room.' }, cast, 'later').min, 1, 'someone who leaves may be gone');
});

test('the eyes are not checked when the story wants strange eyes', () => {
  assert.equal(expectFor({ characters: 'Arjun' }, cast).eyes, true);
  assert.equal(expectFor({ characters: 'Walker' }, cast).eyes, false);
  assert.match(frameQuestion(expectFor({ characters: 'Walker' }, cast)), /eyes_wrong: always false/);
});

test('a frame with an extra person or wrong eyes fails, in plain words', () => {
  const expect = expectFor({ characters: 'Arjun' }, cast, 'first');
  const schema = frameSchema({ ...expect, avoid: ['a second boat'] });
  assert.ok(schema.required.includes('people_count') && schema.required.includes('shows_1'));
  const bad = readFrameCheck({ people_count: 3, eyes_wrong: true, same_person_twice: false, melted_face_or_hands: true, writing: false }, expect);
  assert.equal(bad.ok, false);
  assert.equal(checkSentence(bad.why), '3 people in the picture, but the shot has 1 (Arjun); the eyes look wrong.');
  assert.match(bad.note, /melted/, 'melted hands are noted, not failed');
  assert.equal(readFrameCheck({ people_count: 1, eyes_wrong: false, same_person_twice: false, melted_face_or_hands: false, writing: true }, expect).ok, true);
  assert.equal(readFrameCheck({ people_count: 0 }, expect).ok, false);
});

test('the smallest Qwen vision model wins, and thinking is turned off when it can think', () => {
  const models = [{ name: 'qwen3.5:9b', size: 6e9, capabilities: ['completion', 'vision', 'thinking'] }, { name: 'qwen2.5vl:3b', size: 3.2e9, capabilities: ['completion', 'vision'] }, { name: 'llama3:8b', size: 4e9, capabilities: ['completion'] }];
  assert.deepEqual(pickVisionModel(models), { name: 'qwen2.5vl:3b', think: false });
  assert.deepEqual(pickVisionModel([models[0]]), { name: 'qwen3.5:9b', think: true });
  assert.equal(pickVisionModel([models[2]]), null);
});

test('the re-make list: each shot with its reason, and what the button changes', () => {
  const board = { shots: [
    { id: 'a', number: '1.1', start: 'a1.png', end: 'a2.png', picked: 'a.mp4', remake: { what: 'frames', frame: 2, why: 'Frame 2: 3 people in the picture, but the shot has 1.' } },
    { id: 'b', number: '1.2', start: 'b1.png', end: 'b2.png', picked: 'b.mp4', mark: 'REDO', note: 'His hand melts\nmore notes' },
    { id: 'c', number: '1.3', start: 'c1.png', end: 'c2.png', picked: 'c.mp4' },
  ] };
  const items = remakeItems(board);
  assert.deepEqual(items.map((i) => [i.number, i.what, i.why]), [['1.1', 'frames', 'Frame 2: 3 people in the picture, but the shot has 1.']], 'a Redo mark stays under the Redo filter: old notes are prompts, not reasons');
  assert.deepEqual(remakeChanges(items[0], board.shots[0]), [
    { shotFrame: { id: 'a', kind: 'frame2', file: '' } },
    { frameCheck: { id: 'a', reset: true } },
    { remake: { id: 'a', what: 'video', why: 'New frames, so a new video.', from: 'remake' } },
  ]);
  assert.deepEqual(remakeChanges({ id: 'b', what: 'video', why: 'Agent: the hand melts', from: 'agent' }, board.shots[1]), [{ remake: { id: 'b', what: 'video', why: 'Agent: the hand melts', from: 'agent' } }]);
});

test('the plan in phases: first frames, check, later frames, check, then videos', () => {
  // #257: the shots describe their last frame, so each asks for an end frame.
  const shot = (id, extra = {}) => ({ id, number: id, scene: '1', characters: 'Arjun', lines: [], audio: [], lastFrame: 'Arjun sits.', ...extra });
  const step = (board, options) => { const plan = filmPlan(board, { phased: true, checks: true, ...options }); return [plan.stage, plan.part || '', plan.steps.map((s) => `${s.shot.id} ${s.phase}`)]; };
  assert.deepEqual(step({ cast, shots: [shot('a'), shot('b', { start: 'b1' })] }), ['frames', 'first', ['a first']]);
  assert.deepEqual(step({ cast, shots: [shot('a', { start: 'a1' }), shot('b', { start: 'b1', checks: { b1: { ok: true } } })] }), ['frames', 'check', ['a check']]);
  assert.deepEqual(step({ cast, shots: [shot('a', { start: 'a1', checks: { a1: { ok: true } } })] }), ['frames', 'later', ['a later']]);
  assert.deepEqual(step({ cast, shots: [shot('a', { start: 'a1', end: 'a2', checks: { a1: { ok: true } } })] }), ['frames', 'check', ['a check']]);
  assert.deepEqual(step({ cast, shots: [shot('a', { start: 'a1', end: 'a2', checks: { a1: { ok: true }, a2: { ok: true } } })] }), ['videos', '', ['a shot']]);
  assert.deepEqual(step({ cast, shots: [shot('a', { start: 'a1', end: 'a2' })] }, { checks: false }), ['videos', '', ['a shot']], 'no vision model: no check steps');
  const held = filmPlan({ cast, shots: [shot('a', { start: 'a1', end: 'a2', remake: { what: 'frames', why: 'Frame 1: bad.' } })] }, { phased: true, checks: true });
  assert.deepEqual([held.steps.length, held.waiting[0].held], [0, true], 'a shot on the re-make list for its frames gets no video');
  const again = filmPlan({ cast, shots: [shot('a', { start: 'a1', end: 'a2', picked: 'a.mp4', remake: { what: 'video', why: 'x' } })] });
  assert.deepEqual(again.steps.map((s) => s.phase), ['shot'], 'a shot on the list for its video is made again');
  assert.deepEqual(filmPlan({ cast, shots: [shot('a'), shot('b')] }, { only: new Set(['b']) }).steps.map((s) => s.shot.id), ['b']);
});

test('Fast or Best sets the picture size', () => {
  assert.equal(pictureSize({ pictures: 'fast' }), 1024);
  assert.equal(pictureSize({}), 1536);
  const graph = firstFrameGraph({ prompt: 'x', images: [], seed: 1, steps: 8, prefix: 'p', resolution: 1024 });
  assert.equal(graph[6].inputs.resolution, 1024);
  assert.equal(firstFrameGraph({ prompt: 'x', images: [], seed: 1, steps: 8, prefix: 'p' })[6].inputs.resolution, 1536);
});
