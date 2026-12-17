import test from 'node:test';
import assert from 'node:assert/strict';
import { availableValues } from '../src/workflow.mjs';

const step = (id, stepType, title, x, execution) => ({ id, type: 'step', position: { x, y: 0 },
  data: { stepType, title, description: '', status: 'todo', details: [], files: [], ...(execution ? { execution } : {}) } });

test('only values that exist for the step are offered', () => {
  const nodes = [
    step('start', 'start', 'Start', 0, { variables: [{ name: 'topic', value: 'x' }, { name: 'scenes', value: '[1,2]' }] }),
    step('ask', 'screen', 'Ask', 100, { fields: [{ name: 'mood', label: 'Mood', type: 'text', options: '', value: '' }] }),
    step('loop', 'loop', 'For each scene', 200, { collection: '{{vars.scenes}}' }),
    step('img', 'image', 'Scene image', 300),
    step('out', 'output', 'Output', 400),
  ];
  const edges = [{ id: 'a', source: 'start', target: 'ask' }, { id: 'b', source: 'ask', target: 'loop' },
    { id: 'c', source: 'loop', sourceHandle: 'each', target: 'img' }, { id: 'd', source: 'img', target: 'loop', targetHandle: 'next' },
    { id: 'e', source: 'loop', sourceHandle: 'done', target: 'out' }];
  const inLoop = availableValues(nodes, edges, 'img').map((v) => v.value);
  assert.deepEqual(inLoop, ['{{input}}', '{{item}}', '{{index}}', '{{vars.topic}}', '{{vars.scenes}}', '{{vars.mood}}', '{{steps.ask}}', '{{steps.loop}}']);
  const after = availableValues(nodes, edges, 'out').map((v) => v.value);
  assert.ok(!after.includes('{{item}}'), 'item is only offered inside the loop');
  assert.ok(after.includes('{{steps.img}}'));
  const first = availableValues(nodes, edges, 'start').map((v) => v.value);
  assert.ok(!first.includes('{{input}}'), 'the first step has no previous result');
  assert.ok(!first.some((v) => v.startsWith('{{steps.')));
});

test('a question with fixed choices offers exactly those answers', () => {
  const nodes = [step('ask', 'screen', 'Ask', 0, { fields: [{ name: 'kind', label: 'Kind', type: 'choice', options: 'image, video , audio', value: '' }] }),
    step('d', 'decision', 'Which kind?', 100)];
  const kind = availableValues(nodes, [{ id: 'e', source: 'ask', target: 'd' }], 'd').find((v) => v.value === '{{vars.kind}}');
  assert.deepEqual(kind.choices, ['image', 'video', 'audio']);
});
