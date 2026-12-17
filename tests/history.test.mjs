import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistory, record, step, current, canUndo, canRedo, HISTORY_LIMIT } from '../src/history.mjs';

test('undo and redo move between recorded states', () => {
  let h = createHistory('a', 'A');
  h = record(h, 'b', 'B');
  h = record(h, 'c', 'C');
  h = step(h, -1);
  assert.equal(current(h).snapshot, 'B');
  assert.equal(canRedo(h), true);
  h = step(h, 1);
  assert.equal(current(h).snapshot, 'C');
  assert.equal(step(h, 1), h);
});

test('an unchanged state is not recorded and a new change drops redo', () => {
  let h = record(createHistory('a', 'A'), 'b', 'B');
  assert.equal(record(h, 'b', 'B again'), h);
  h = record(step(h, -1), 'x', 'X');
  assert.deepEqual(h.entries.map((e) => e.signature), ['a', 'x']);
  assert.equal(canRedo(h), false);
  assert.equal(canUndo(h), true);
});

test('history keeps only the most recent states', () => {
  let h = createHistory('0', 0);
  for (let i = 1; i <= HISTORY_LIMIT + 10; i++) h = record(h, String(i), i);
  assert.equal(h.entries.length, HISTORY_LIMIT);
  assert.equal(current(h).snapshot, HISTORY_LIMIT + 10);
});
