import test from 'node:test';
import assert from 'node:assert/strict';
import { stepHint, fieldHint } from '../src/hints.mjs';

test('hints guide what to type', () => {
  assert.match(stepHint('image'), /Describe the picture/);
  assert.match(fieldHint({ name: 'prompt', label: 'Describe what you want' }), /Describe what you want to see/);
  assert.equal(fieldHint({ name: 'x', hint: 'Mine' }), 'Mine');
  assert.equal(fieldHint({ name: 'count', type: 'number' }), 'A number');
});

test('a number question never gets a picture hint', () => {
  assert.equal(fieldHint({ name: 'same', label: 'Same picture again? Type its number', type: 'number' }), 'A number');
});
