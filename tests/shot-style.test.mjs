import test from 'node:test';
import assert from 'node:assert/strict';
import { SHOT_GROUPS, chosen, toggleShot } from '../src/shot-style.mjs';

test('shot designer adds, swaps and removes phrases in a prompt', () => {
  const lens = SHOT_GROUPS[0];
  let t = toggleShot('A rainy street at night', lens, '35mm lens');
  assert.equal(t, 'A rainy street at night, 35mm lens');
  assert.equal(chosen(t, lens), '35mm lens');
  t = toggleShot(t, lens, '24mm wide-angle lens');
  assert.equal(t, 'A rainy street at night, 24mm wide-angle lens');
  t = toggleShot(t, lens, '24mm wide-angle lens');
  assert.equal(t, 'A rainy street at night');
});

test('shot designer reads well after a full stop', () => {
  assert.equal(toggleShot('Night street.', SHOT_GROUPS[0], '35mm lens'), 'Night street. 35mm lens');
});

test('shot designer finds and removes a phrase after a full stop', () => {
  const t = toggleShot('Night street.', SHOT_GROUPS[0], '35mm lens');
  assert.equal(chosen(t, SHOT_GROUPS[0]), '35mm lens');
  assert.equal(toggleShot(t, SHOT_GROUPS[0], '35mm lens'), 'Night street.');
});
