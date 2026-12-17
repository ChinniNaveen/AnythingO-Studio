import test from 'node:test';
import assert from 'node:assert/strict';
import { aboutTime, filmPlan } from '../src/film-run.mjs';

const cast = [{ name: 'Tom' }, { name: 'Ann' }, { name: 'Raj' }];
const line = [{ speaker: 'Tom', screen: 'on-screen', line: 'Hi' }];

test('frames and voices come before any video, and only what is missing', () => {
  const plan = filmPlan({ cast, shots: [
    // #257: these two describe their last frame, so they ask for an end frame (see the end-frame tests).
    { id: '1', number: '1', characters: 'Tom', lastFrame: 'Tom sits.' },
    { id: '2', number: '2', characters: 'Tom', start: 'a', lastFrame: 'Tom sits.' },
    { id: '3', number: '3', characters: 'Tom', start: 'a', end: 'b' },
    { id: '4', number: '4', characters: 'Tom', lines: line },
    { id: '5', number: '5', characters: 'Tom', lines: line, start: 'a', audio: ['v'] },
    { id: '6', number: '6', note: 'NO RENDER: title card' },
    { id: '7', number: '7', picked: 'clip.mp4' },
  ] });
  assert.equal(plan.stage, 'frames');
  assert.deepEqual(plan.steps.map((s) => `${s.shot.id} ${s.phase}`), ['1 frames', '2 frames', '4 frames', '4 voice']);
  assert.equal(plan.minutes, 7 + 3 + 4 + 2);
});

test('with everything ready it plans the videos, and sets aside what needs a person', () => {
  const plan = filmPlan({ cast, shots: [
    { id: '1', number: '1', characters: 'Tom', start: 'a', end: 'b' },
    { id: '2', number: '2', characters: 'Tom', lines: line, start: 'a', audio: ['v'] },
    { id: '3', number: '3', characters: 'Tom, Ann', lines: line, start: 'a', audio: ['v'] },
    { id: '4', number: '4', characters: 'Tom, Ann', lines: line, start: 'a', audio: ['v'], talkLeft: 'Ann' },
    { id: '5', number: '5', characters: 'Tom, Ann, Raj', lines: line, start: 'a', audio: ['v'] },
  ] });
  assert.equal(plan.stage, 'videos');
  assert.deepEqual(plan.steps.map((s) => `${s.shot.id} ${s.phase}`), ['1 shot', '2 talk', '4 talk']);
  assert.deepEqual(plan.waiting.map((w) => w.number), ['3', '5']);
  assert.match(plan.waiting[0].why, /left/);
});

test('a finished film has nothing left, and an empty one is not stuck', () => {
  assert.equal(filmPlan({ cast, shots: [{ id: '1', number: '1', picked: 'x.mp4' }] }).stage, 'done');
  assert.equal(filmPlan({ cast: [], shots: [] }).stage, 'done');
});

test('a run that only has waiting shots still says so', () => {
  const plan = filmPlan({ cast, shots: [{ id: '3', number: '3', characters: 'Tom, Ann', lines: line, start: 'a', audio: ['v'] }] });
  assert.equal(plan.stage, 'videos');
  assert.equal(plan.steps.length, 0);
  assert.equal(plan.waiting.length, 1);
});

test('times read plainly', () => {
  assert.equal(aboutTime(1), 'about 1 minute');
  assert.equal(aboutTime(40), 'about 40 minutes');
  assert.equal(aboutTime(60), 'about 1 hour');
  assert.equal(aboutTime(200), 'about 3.5 hours');
});

test('a continuing shot gets no frame step until the shot before has a kept clip (#111)', () => {
  const shots = [{ id: 'a', number: '1.1', scene: '1', lines: [], start: 'a1.png', end: 'a2.png' }, { id: 'b', number: '1.2', scene: '1', lines: [], continuesFrom: 'a' }];
  const plan = filmPlan({ cast: [], shots }, { phased: true });
  assert.equal(plan.stage, 'videos');
  assert.deepEqual(plan.steps.map((s) => s.shot.id), ['a']);
  assert.equal(plan.waiting[0].number, '1.2');
  assert.match(plan.waiting[0].why, /Waits for shot 1\.1/);
  assert.ok(plan.waiting[0].continuity);
  const after = filmPlan({ cast: [], shots: [{ ...shots[0], picked: 'a.mp4' }, shots[1]] }, { phased: true });
  assert.deepEqual([after.stage, after.part, after.steps.map((s) => s.shot.id)], ['frames', 'first', ['b']]);
  const unphased = filmPlan({ cast: [], shots: [{ ...shots[0], start: null, end: null }, shots[1]] });
  assert.deepEqual(unphased.steps.map((s) => s.shot.id), ['a'], 'not phased: the same');
});
