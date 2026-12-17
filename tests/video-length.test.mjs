// Longer videos on Make a video (Naveen, 19 Nov: "long videos"; 18 Nov: "at one go ... only if it supports").
import test from 'node:test';
import assert from 'node:assert/strict';
import { clipWords, joins, lengthChoices, longestTake, planClips } from '../src/video-length.mjs';

test('each way offers what it makes in one go; only Wan on this PC joins clips for longer', () => {
  assert.equal(longestTake('wan'), 8);
  assert.equal(longestTake('h3-picture'), 4.5);
  assert.equal(longestTake('fal-wan3'), 5, 'from the signed list');
  assert.deepEqual(lengthChoices('wan').map((l) => [l.seconds, l.ready]), [[3, true], [5, true], [8, true], [10, true], [15, true], [30, true], [60, true]]);
  assert.equal(lengthChoices('wan').find((l) => l.seconds === 30).label, '30 seconds, 6 clips joined, about 24 min');
  for (const maker of ['h3-picture', 'fal-wan3']) {
    const rows = lengthChoices(maker);
    assert.deepEqual(rows.filter((l) => l.ready).map((l) => l.clips), [1], maker);
    assert.ok(rows.filter((l) => !l.ready).every((l) => /can't start exactly on the last frame/.test(l.reason)), maker);
    assert.equal(joins(maker), false);
  }
  assert.match(lengthChoices('fal-wan3').at(-1).reason, /^Wan 3\.0 on fal makes up to 5 seconds in one go/);
  assert.deepEqual(lengthChoices('wan', { shot: true }).map((l) => l.seconds), [3, 5], 'a film shot keeps its own clip lengths');
});

test('a length becomes one take when it fits, else equal 5-second clips, and never another maker', () => {
  assert.deepEqual(planClips(8, 'wan'), [8]);
  assert.deepEqual(planClips(15, 'wan'), [5, 5, 5]);
  assert.equal(planClips(60, 'wan').length, 12);
  assert.deepEqual(planClips(15, 'fal-wan3'), []);
  assert.deepEqual(planClips(0, 'wan'), []);
});

test('timed beats go to the clip they fall in, with that clip\'s own times; the look goes to every clip', () => {
  const text = 'Warm dusk light. 0-4s: she walks in. 4-9s: she sits. 9-15s: she looks up and smiles.';
  assert.equal(clipWords(text, 0, 3), 'Warm dusk light. 0-4 s: she walks in. 4-5 s: she sits.');
  assert.equal(clipWords(text, 1, 3), 'Warm dusk light. 0-4 s: she sits. 4-5 s: she looks up and smiles. Continues from the first frame, already in motion, no pause.');
  assert.equal(clipWords(text, 2, 3), 'Warm dusk light. 0-5 s: she looks up and smiles. Continues from the first frame, already in motion, no pause.');
  assert.equal(clipWords('Rain falls.', 1, 2), 'Rain falls. Continues from the first frame, already in motion, no pause.');
  assert.equal(clipWords('Rain falls.', 0, 1), 'Rain falls.');
});
