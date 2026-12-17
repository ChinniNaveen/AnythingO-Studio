import test from 'node:test';
import assert from 'node:assert/strict';
import { failureKinds, sameFailure, frameFixLine, motionFixLine, withFix } from '../src/retry-fix.mjs';
import { readFrameCheck, readArmSides, checkSentence } from '../src/frame-check.mjs';

// Real sentences, made by the picture check itself, so a change in its wording shows up here.
const expect = { min: 1, max: 1, names: ['Sky'], sheets: [{ name: 'Sky', look: 'red scarf' }], eyes: true, avoid: ['a phone'] };
const sentence = (raw) => checkSentence(readFrameCheck(raw, expect).why);
const arms = sentence({ people_count: 1, most_arms_on_one_person: 3 });
const crowd = sentence({ people_count: 3 });
const empty = sentence({ people_count: 0 });
const sheet = sentence({ people_count: 1, person_1_matches: false, person_1_differs: 'the scarf is blue, not red' });
const eyes = sentence({ people_count: 1, eyes_wrong: true });
const twice = checkSentence(readFrameCheck({ people_count: 1, same_person_twice: true }, expect).why);
const phone = sentence({ people_count: 1, shows_1: true });
const armSide = checkSentence(readArmSides([{ side: 'left', raw: { third_arm: true } }]).why);

test('a failing frame\'s reason becomes a positive fix line', () => {
  assert.equal(frameFixLine(arms), 'Each person has exactly two arms and two hands, both arms joined at the shoulders.');
  assert.equal(frameFixLine(armSide), 'Each person has exactly two arms and two hands, both arms joined at the shoulders.');
  assert.equal(frameFixLine(crowd), 'Only Sky is in the frame, each one clearly visible.');
  assert.equal(frameFixLine(empty), 'Only Sky is in the frame, each one clearly visible.');
  assert.equal(frameFixLine(twice), 'Each person appears once.');
  assert.equal(frameFixLine(eyes), 'Natural eyes with clear pupils, both looking the same way.');
  assert.equal(frameFixLine(`Frame 2: ${sheet}`), 'Sky looks exactly like the character sheet: the same hair, clothes and colours.');
});

test('fix lines never use "no", "not" or "without", and never name the wrong look', () => {
  for (const why of [arms, crowd, empty, sheet, eyes, twice, armSide]) {
    const line = frameFixLine(why);
    assert.ok(line, `a line for: ${why}`);
    assert.doesNotMatch(line, /\b(no|not|never|without|blue)\b/i, line);
  }
  assert.equal(frameFixLine(phone), '', 'saying what to leave out would draw it');
  assert.doesNotMatch(motionFixLine('still'), /\b(no|not|never|without)\b/i);
  assert.doesNotMatch(motionFixLine('jump'), /\b(no|not|never|without)\b/i);
});

test('several reasons give one line each', () => {
  const both = sentence({ people_count: 2, most_arms_on_one_person: 3 });
  const line = frameFixLine(both);
  assert.match(line, /Only Sky is in the frame/);
  assert.match(line, /exactly two arms/);
});

test('a people count with no names still says how many', () => {
  assert.equal(frameFixLine('3 people in the picture, but the shot has 2.'), 'Exactly 2 people in the frame, each one clearly visible.');
});

test('a motion check flag or note becomes its fix line', () => {
  assert.match(motionFixLine('still'), /^Clear, visible movement/);
  assert.match(motionFixLine('Almost no movement in this clip.'), /^Clear, visible movement/);
  assert.match(motionFixLine('jump'), /^Smooth, continuous motion/);
  assert.match(motionFixLine('A sudden jump at 2.40 s.'), /^Smooth, continuous motion/);
  assert.equal(motionFixLine(''), '');
});

test('the same kind of failure is the same, even when the numbers or the frame differ', () => {
  assert.ok(sameFailure(arms, armSide), '4 arms on the whole frame and 3 arms on one side are both arms');
  assert.ok(sameFailure(`Frame 1: ${crowd}`, `Frame 2: ${sentence({ people_count: 4 })}`));
  assert.ok(sameFailure('Almost no movement in this clip.', 'still'));
  assert.ok(sameFailure('A sudden jump at 1.00 s.', 'A sudden jump at 3.20 s.'));
  assert.ok(!sameFailure(arms, crowd));
  assert.ok(!sameFailure(crowd, empty), 'too many and too few are different');
  assert.ok(!sameFailure('still', 'jump'));
  assert.ok(!sameFailure(arms, sentence({ people_count: 2, most_arms_on_one_person: 3 })), 'arms alone and arms plus a crowd differ');
  assert.ok(!sameFailure('', ''), 'no reason is never the same failure');
});

test('failureKinds names each kind', () => {
  assert.deepEqual(failureKinds(arms), ['arms']);
  assert.deepEqual(failureKinds(sheet), ['sheet:sky']);
  assert.deepEqual(failureKinds(phone), ['shows:a phone']);
  assert.deepEqual(failureKinds('still'), ['motion:still']);
});

test('withFix adds the line at the end, and leaves the prompt alone with no line', () => {
  assert.equal(withFix('Sky walks.', 'Each person appears once.'), 'Sky walks. Each person appears once.');
  assert.equal(withFix('Sky walks.', ''), 'Sky walks.');
});
