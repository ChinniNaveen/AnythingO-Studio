import test from 'node:test';
import assert from 'node:assert/strict';
import { isPerson } from '../src/cast-kind.mjs';
import { planShot } from '../src/shot-card.mjs';
import { expectFor } from '../src/frame-check.mjs';

const bible = { characters: {
  sky: { name: 'Sky', description: 'a little girl about 8 with a red scarf' },
  drone: { name: 'Drone', description: 'a small round gunmetal drone with violet eyes' },
  whale: { name: 'Star whale', kind: 'creature', description: 'a giant whale made of blue-white stars' },
} };

test('drones, machines and whales are not people; a kind in the bible wins', () => {
  assert.equal(isPerson({ name: 'Sky' }), true);
  assert.equal(isPerson({ name: 'Drone' }), false);
  assert.equal(isPerson({ name: 'Machine' }), false);
  assert.equal(isPerson({ name: 'Star whale' }), false);
  assert.equal(isPerson({ name: 'Rover', kind: 'person' }), true);
  assert.equal(isPerson({ name: 'Mira', kind: 'machine' }), false);
});

test('a picture prompt counts only people, and names creatures and machines apart', () => {
  const many = planShot({ shot: '3.2 — drones over roofs', characters: 'Drones', camera: 'Wide over the rooftops' }, bible);
  assert.doesNotMatch(many.stillPrompt, /in the frame|Nobody else|same person/);
  assert.match(many.stillPrompt, /Drones: a small round gunmetal drone/);
  const two = planShot({ shot: '8.3 — star whale', characters: 'Sky, Star whale', camera: 'Wide' }, bible);
  assert.match(two.stillPrompt, /Exactly 1 person in the frame\. Sky: a little girl/);
  assert.match(two.stillPrompt, /Also in the frame: Star whale: a giant whale/);
  assert.doesNotMatch(two.stillPrompt, /Star whale[^.]*same person/);
});

test('the picture check expects only the people, not the drone', () => {
  const cast = Object.values(bible.characters);
  const want = expectFor({ characters: 'Sky, Drone' }, cast);
  assert.equal(want.max, 1);
  assert.deepEqual(want.names, ['Sky']);
  assert.equal(expectFor({ characters: 'Drones' }, cast).max, 0);
});
