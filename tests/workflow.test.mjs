import test from 'node:test';
import assert from 'node:assert/strict';
import { executeWorkflow, normalizeWorkflow, renderBody, runOrder, validateExecution } from '../src/workflow.mjs';

const node = (id, action = 'text', execution = {}) => ({ id, type: 'step', position: { x: 0, y: 0 },
  data: { title: id, stepType: 'custom', description: '', details: [], files: [], execution: { action, text: id, ...execution } } });
const edge = (source, target) => ({ id: `${source}-${target}`, source, target });
const run = (nodes, edges, overrides = {}) => executeWorkflow({ nodes, edges, ...overrides });

test('orders dependencies, joins, and disconnected steps', () => {
  const nodes = ['lonely', 'end', 'b', 'a'].map((id) => node(id));
  assert.deepEqual(runOrder(nodes, [edge('a', 'b'), edge('a', 'end'), edge('b', 'end')]).map((n) => n.id), ['a', 'b', 'end', 'lonely']);
});

test('rejects cycles, self loops, and missing endpoints', () => {
  assert.throws(() => runOrder([node('a'), node('b')], [edge('a', 'b'), edge('b', 'a')]), /cycle/);
  assert.throws(() => runOrder([node('a')], [edge('a', 'a')]), /cycle/);
  assert.throws(() => runOrder([node('a')], [edge('a', 'missing')]), /missing step/);
});

test('normalizes older files and rejects malformed imports', () => {
  const workflow = normalizeWorkflow({ nodes: [{ id: 'a', position: { x: 0, y: 0 }, data: {} }], edges: [] });
  assert.deepEqual(workflow.nodes[0].data.files, []);
  assert.deepEqual(workflow.nodes[0].data.details, []);
  assert.throws(() => normalizeWorkflow({ nodes: {}, edges: [] }), /arrays/);
  assert.throws(() => normalizeWorkflow({ nodes: [node('a'), node('a')], edges: [] }), /unique/);
  assert.throws(() => normalizeWorkflow({ nodes: [node('a')], edges: [edge('a', 'b')] }), /missing/);
  assert.throws(() => normalizeWorkflow({ nodes: [node('a', 'text', { text: {} })], edges: [] }), /execution field/);
  const sanitized = normalizeWorkflow({ nodes: [node('a', 'http', { token: 'should-not-be-saved' })], edges: [] });
  assert.equal(Object.hasOwn(sanitized.nodes[0].data.execution, 'token'), false);
});

test('JSON placeholders preserve types and safely escape text', () => {
  const input = { text: 'quote " and\nnewline', list: [1, 2] };
  const body = renderBody('{"object":"{{input}}","text":"{{input.text}}","prefix":"Value: {{input.text}}"}', { input });
  assert.deepEqual(JSON.parse(body), { object: input, text: input.text, prefix: `Value: ${input.text}` });
  assert.throws(() => renderBody('{"x":"{{input.missing}}"}', { input }), /Unknown template/);
});

test('runs text → API → review → output with actual data propagation', async () => {
  const nodes = [node('source', 'text', { text: 'Hello "world"' }),
    node('api', 'http', { url: 'https://example.test/generate', body: '{"prompt":"{{input}}"}' }),
    node('review', 'review'), node('end', 'output')];
  const events = [];
  let reviewed = false;
  const result = await run(nodes, [edge('source', 'api'), edge('api', 'review'), edge('review', 'end')], {
    request: async (config) => { assert.deepEqual(JSON.parse(config.body), { prompt: 'Hello "world"' }); return { text: 'Generated' }; },
    review: async (_, input) => { reviewed = true; assert.deepEqual(input, { text: 'Generated' }); return true; },
    onStep: (id, patch) => events.push([id, patch.status]),
  });
  assert.equal(result.status, 'done');
  assert.equal(reviewed, true);
  assert.deepEqual(result.outputs.end, { text: 'Generated' });
  assert.ok(events.some(([id, status]) => id === 'review' && status === 'waiting'));
});

test('joins receive all upstream outputs keyed by ID', async () => {
  const result = await run([node('a'), node('b'), node('join', 'text', { text: '{{inputs.a}} + {{inputs.b}}' })], [edge('a', 'join'), edge('b', 'join')]);
  assert.equal(result.outputs.join, 'a + b');
});

test('validates every step before making any API calls', async () => {
  let calls = 0;
  await assert.rejects(run([node('a', 'http', { url: 'https://example.test' }), node('bad', 'http')], [], { request: async () => calls++ }), /bad:/);
  assert.equal(calls, 0);
  assert.throws(() => validateExecution([], []), /at least one/);
});

test('a failure stops downstream steps and marks them skipped', async () => {
  const statuses = {};
  const result = await run([node('a', 'http', { url: 'https://example.test' }), node('b')], [edge('a', 'b')], {
    request: async () => { throw new Error("Error invoking remote method 'execute-http': Error: HTTP 500 Internal Server Error"); }, onStep: (id, patch) => { statuses[id] = patch.status; },
  });
  assert.equal(result.status, 'failed');
  assert.match(result.message, /service could not finish/);
  assert.doesNotMatch(result.message, /execute-http|HTTP 500/);
  assert.deepEqual(statuses, { a: 'failed', b: 'skipped' });
  assert.equal(Object.hasOwn(result.outputs, 'b'), false);
});

test('rejecting approval stops the run', async () => {
  const result = await run([node('review', 'review'), node('end', 'output')], [edge('review', 'end')], { review: async () => false });
  assert.equal(result.status, 'failed');
  assert.match(result.message, /Review rejected/);
});

test('stop during a request prevents downstream execution, even if transport resolves', async () => {
  const controller = new AbortController();
  const statuses = {};
  const result = await run([node('api', 'http', { url: 'https://example.test' }), node('end', 'output')], [edge('api', 'end')], {
    signal: controller.signal,
    request: async () => { controller.abort(); return 'late response'; },
    onStep: (id, patch) => { statuses[id] = patch.status; },
  });
  assert.equal(result.status, 'cancelled');
  assert.deepEqual(statuses, { api: 'cancelled', end: 'skipped' });
  assert.equal(Object.keys(result.outputs).length, 0);
});

test('each run starts with fresh results', async () => {
  const nodes = [node('source')];
  const first = await run(nodes, []);
  nodes[0].data.execution.text = 'Changed';
  const second = await run(nodes, []);
  assert.equal(first.outputs.source, 'source');
  assert.equal(second.outputs.source, 'Changed');
});

test('waits for a fal queue job, then fetches its result', async () => {
  const calls = [];
  const replies = [
    { request_id: 'r1', status_url: 'https://queue.fal.run/x/requests/r1/status', response_url: 'https://queue.fal.run/x/requests/r1' },
    { status: 'IN_QUEUE' }, { status: 'IN_PROGRESS' }, { status: 'COMPLETED' },
    { video: { url: 'https://v3.fal.media/clip.mp4' }, seed: 7 },
  ];
  const result = await run([node('wan', 'http', { url: 'https://queue.fal.run/x', method: 'POST', provider: 'fal', body: '{"prompt":"a lamp"}',
    checkUrl: '{{response.status_url}}', checkEvery: 1, maxWait: 30, resultTemplate: '{{ready.video.url}}' })], [], {
    request: async (req) => { calls.push(req.url); return replies.shift(); }, sleep: async () => {} });
  assert.equal(result.outputs.wan, 'https://v3.fal.media/clip.mp4');
  assert.equal(calls.at(-1), 'https://queue.fal.run/x/requests/r1');
});

test('stops when a fal queue job fails', async () => {
  const replies = [{ status_url: 's', response_url: 'r' }, { status: 'FAILED', error: 'bad image' }];
  const result = await run([node('wan', 'http', { url: 'https://queue.fal.run/x', method: 'POST', provider: 'fal', body: '{}',
    checkUrl: '{{response.status_url}}', checkEvery: 1, maxWait: 30 })], [], { request: async () => replies.shift(), sleep: async () => {} });
  assert.equal(result.status, 'failed');
  assert.match(result.message, /fal job FAILED: bad image/);
});

test('invalid request settings identify the step and offer a repair', () => {
  assert.throws(() => validateExecution([node('Speak it', 'http', { url: 'https://example.test', method: 'POST', body: '{bad' })], []), /Speak it: .*quick setup/);
});
