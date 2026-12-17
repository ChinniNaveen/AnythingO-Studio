import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCardField, cardAnswers, cardFields, isMissing } from '../src/card-fields.mjs';
import { executionConfig, validateExecution } from '../src/workflow.mjs';

const fill = (data) => cardFields(data).filter((f) => !f.advanced).map((f) => f.id);
const advanced = (data) => cardFields(data).filter((f) => f.advanced).map((f) => f.id);
const step = (stepType, execution, extra = {}) => ({ stepType, title: 'Step', description: '', files: [], details: [], ...(execution ? { execution } : {}), ...extra });

test('every Screen question goes on the card, and its message on Advanced', () => {
  const data = step('screen', { prompt: 'Hello', fields: [{ name: 'title', label: 'Name', type: 'text', value: '' }, { name: 'model', label: 'Look', type: 'choice', options: 'a, b', value: 'a' }] });
  assert.deepEqual(fill(data), ['field:0', 'field:1']);
  assert.deepEqual(advanced(data), ['exec:prompt', 'description']);
  assert.equal(isMissing(cardFields(data)[0]), true);
  assert.equal(isMissing(cardFields(data)[1]), false);
});

test('a new picture step has a prompt box that takes the step before until something is typed', () => {
  const data = step('image');
  const box = cardFields(data).find((f) => f.id === 'exec:text');
  assert.equal(box.advanced, false);
  assert.equal(box.value, '');
  assert.match(box.hint, /step before/);
  const typed = { ...data, ...applyCardField(data, 'exec:text', 'A rainy roof') };
  assert.equal(executionConfig(typed).text, 'A rainy roof');
  const cleared = { ...typed, ...applyCardField(typed, 'exec:text', '') };
  assert.equal(executionConfig(cleared).text, '{{input}}');
});

test('Start values: plain ones on the card; paths, models and seeds on Advanced', () => {
  const data = step('start', { variables: [{ name: 'topic', value: '' }, { name: 'project', value: 'D:\\Work' }, { name: 'model', value: 'x' }, { name: 'seed', value: '7' }] });
  assert.deepEqual(fill(data), ['var:0']);
  assert.deepEqual(advanced(data), ['var:1', 'var:2', 'var:3', 'description']);
  const next = applyCardField(data, 'var:0', 'robots');
  assert.equal(next.execution.variables[0].value, 'robots');
  assert.equal(next.execution.variables[1].value, 'D:\\Work');
});

test('a program step asks nothing on the card; its program is Advanced and flagged when empty', () => {
  const data = step('custom', { action: 'run', command: '', args: '-I' });
  assert.deepEqual(fill(data), []);
  const program = cardFields(data).find((f) => f.id === 'exec:command');
  assert.equal(program.advanced, true);
  assert.equal(isMissing(program), true);
  const next = applyCardField(data, 'exec:timeout', '90');
  assert.equal(next.execution.timeout, 90);
  assert.equal(next.execution.args, '-I');
});

test('details sort themselves: prompts and pictures on the card, the rest on Advanced, sizes as buttons', () => {
  const data = step('image', { action: 'demo', text: '{{details.prompt}}' }, { details: [{ key: 'prompt', value: 'rain' }, { key: 'still', value: '' }, { key: 'seed', value: '1' }, { key: 'size', value: '1280x720' }, { key: 'note', value: 'x' }] });
  assert.deepEqual(fill(data), ['detail:0', 'detail:1', 'detail:3']);
  assert.deepEqual(advanced(data), ['exec:text', 'detail:2', 'detail:4', 'description']);
  assert.equal(cardFields(data).find((f) => f.id === 'detail:3').type, 'chips');
  assert.equal(applyCardField(data, 'detail:2', '9').details[2].value, '9');
});

test('a request: its prompt on the card, its model and address on Advanced, body stays valid', () => {
  const body = JSON.stringify({ model: 'qwen', prompt: '{{input}}', stream: false });
  const data = step('script', { action: 'http', url: 'http://127.0.0.1:11434/api/generate', body });
  assert.deepEqual(fill(data), ['body:prompt']);
  assert.ok(advanced(data).includes('body:model') && advanced(data).includes('exec:url'));
  const typed = { ...data, ...applyCardField(data, 'body:prompt', 'Say "hi"') };
  assert.deepEqual(JSON.parse(typed.execution.body), { model: 'qwen', prompt: 'Say "hi"', stream: false });
  const model = { ...typed, ...applyCardField(typed, 'body:model', 'other') };
  assert.equal(JSON.parse(model.execution.body).model, 'other');
});

test('an agent: the goal on the card, the model on Advanced', () => {
  const data = step('agent', { prompt: 'Write a logline' });
  assert.deepEqual(fill(data), ['exec:prompt']);
  assert.ok(advanced(data).includes('exec:agentModel'));
});

test('steps edited on the card still pass the run check', () => {
  const start = step('start', { variables: [{ name: 'topic', value: '' }] });
  const image = step('image');
  const nodes = [{ id: 'a', position: { x: 0, y: 0 }, data: { ...start, ...applyCardField(start, 'var:0', 'robots') } },
    { id: 'b', position: { x: 1, y: 0 }, data: { ...image, ...applyCardField(image, 'exec:text', 'A roof') } }];
  assert.doesNotThrow(() => validateExecution(nodes, [{ id: 'e', source: 'a', target: 'b' }]));
});

test('an End step has no card fields, and an unknown box changes nothing', () => {
  assert.deepEqual(cardFields(step('end')), []);
  assert.deepEqual(applyCardField(step('image'), 'detail:9', 'x'), {});
});

test('a first question already filled in on the card is not asked again', () => {
  const fields = [{ name: 'a', value: '1' }, { name: 'b', value: '2' }];
  assert.deepEqual(cardAnswers({ id: 's', fields }), { id: 's', answers: { a: '1', b: '2' } });
  assert.equal(cardAnswers({ id: 's', fields: [{ name: 'a', value: '' }] }), null);
  assert.equal(cardAnswers({ id: 's', fields: [{ name: 'a', value: '1', source: 'voice-models' }] }), null);
  assert.equal(cardAnswers({ id: 's', input: true, fields }), null);
  assert.equal(cardAnswers(null), null);
});
