import test from 'node:test';
import assert from 'node:assert/strict';
import { duplicateSelection, separateOverlappingSteps } from '../src/canvas-edit.mjs';

test('duplicates selected steps and only their internal connections', () => {
  const nodes = [
    { id: 'a', selected: true, position: { x: 0, y: 0 }, data: { stepType: 'script', details: [{ value: 'original' }] } },
    { id: 'b', selected: true, position: { x: 10, y: 20 }, data: { stepType: 'output' } },
    { id: 'c', position: { x: 30, y: 40 }, data: { stepType: 'output' } },
  ];
  const edges = [{ id: 'ab', source: 'a', target: 'b', sourceHandle: 'yes' }, { id: 'bc', source: 'b', target: 'c' }];
  let sequence = 0;
  const result = duplicateSelection(nodes, edges, () => `copy-${++sequence}`);
  assert.equal(result.nodes.length, 5);
  assert.deepEqual(result.nodes.filter((node) => node.selected).map((node) => node.id), ['copy-1', 'copy-2']);
  assert.deepEqual(result.edges.at(-1), { id: 'copy-3', source: 'copy-1', target: 'copy-2', sourceHandle: 'yes', selected: false });
  result.nodes[3].data.details[0].value = 'changed';
  assert.equal(nodes[0].data.details[0].value, 'original');
});

test('does not duplicate the unique Start step', () => {
  assert.throws(() => duplicateSelection([{ id: 's', selected: true, data: { stepType: 'start' } }], [], () => 'id'), /only one Start/);
});

test('separates expanding steps for display without changing saved positions', () => {
  const nodes = [
    { id: 'a', position: { x: 0, y: 0 }, measured: { width: 210, height: 240 } },
    { id: 'b', position: { x: 0, y: 180 }, measured: { width: 210, height: 160 } },
    { id: 'c', position: { x: 300, y: 180 }, measured: { width: 210, height: 160 } },
  ];
  const display = separateOverlappingSteps(nodes);
  assert.equal(display[1].position.y, 260);
  assert.equal(display[2].position.y, 180);
  assert.equal(nodes[1].position.y, 180);
});
