import test from 'node:test';
import assert from 'node:assert/strict';
import { executeWorkflow, normalizeWorkflow, runOrder, toList } from '../src/workflow.mjs';

const el = (id, stepType, execution = {}, x = 0) => ({ id, type: 'step', position: { x, y: 0 },
  data: { title: id, stepType, description: '', details: [], files: [], execution } });
const edge = (source, target, sourceHandle, targetHandle) => ({ id: `${source}-${sourceHandle || ''}-${target}-${targetHandle || ''}`, source, target,
  ...(sourceHandle ? { sourceHandle } : {}), ...(targetHandle ? { targetHandle } : {}) });

test('start variables, assignment and decision pick one path', async () => {
  const nodes = [
    el('start', 'start', { variables: [{ name: 'kind', value: 'video' }, { name: 'count', value: '2' }] }),
    el('more', 'assign', { assignments: [{ variable: 'count', op: 'add', value: '3' }] }),
    el('choose', 'decision', { outcomes: [{ id: 'img', label: 'Image', left: '{{vars.kind}}', op: 'equals', right: 'image' },
      { id: 'vid', label: 'Video', left: '{{vars.kind}}', op: 'equals', right: 'video' }] }),
    el('image', 'script', { action: 'text', text: 'image path' }),
    el('video', 'script', { action: 'text', text: 'video {{vars.count}}' }),
    el('done', 'output'),
  ];
  const edges = [edge('start', 'more'), edge('more', 'choose'), edge('choose', 'image', 'img'), edge('choose', 'video', 'vid'),
    edge('image', 'done'), edge('video', 'done')];
  const statuses = {};
  const result = await executeWorkflow({ nodes, edges, onStep: (id, p) => { statuses[id] = p.status; } });
  assert.equal(result.status, 'done');
  assert.equal(result.vars.count, 5);
  assert.equal(statuses.image, 'skipped');
  assert.equal(result.outputs.done, 'video 5');
});

test('decision falls back to the Otherwise path', async () => {
  const nodes = [el('d', 'decision', { outcomes: [{ id: 'x', label: 'X', left: 'a', op: 'equals', right: 'b' }] }),
    el('x', 'script', { action: 'text', text: 'x' }), el('other', 'script', { action: 'text', text: 'other' })];
  const result = await executeWorkflow({ nodes, edges: [edge('d', 'x', 'x'), edge('d', 'other', 'default')] });
  assert.deepEqual(Object.keys(result.outputs).sort(), ['d', 'other']);
});

test('loop runs its body for each item and collects results', async () => {
  const nodes = [
    el('start', 'start', { variables: [{ name: 'scenes', value: '["sunrise","forest","night"]' }] }),
    el('loop', 'loop', { collection: '{{vars.scenes}}' }),
    el('img', 'script', { action: 'text', text: '{{index}}:{{item}}' }),
    el('count', 'assign', { assignments: [{ variable: 'made', op: 'append', value: '{{input}}' }] }),
    el('end', 'output'),
  ];
  const edges = [edge('start', 'loop'), edge('loop', 'img', 'each'), edge('img', 'count'), edge('count', 'loop', null, 'next'), edge('loop', 'end', 'done')];
  assert.deepEqual(runOrder(nodes, edges).map((n) => n.id), ['start', 'loop', 'img', 'count', 'end']);
  const result = await executeWorkflow({ nodes, edges });
  assert.equal(result.status, 'done', result.message);
  assert.deepEqual(result.vars.made, ['0:sunrise', '1:forest', '2:night']);
  assert.equal(result.outputs.end.length, 3);
});

test('nested loops and number loops', async () => {
  const nodes = [el('outer', 'loop', { collection: '2' }), el('inner', 'loop', { collection: '["a","b"]' }),
    el('add', 'assign', { assignments: [{ variable: 'n', op: 'add', value: '1' }] })];
  const edges = [edge('outer', 'inner', 'each'), edge('inner', 'add', 'each'), edge('add', 'inner', null, 'next'), edge('inner', 'outer', 'done', 'next')];
  const result = await executeWorkflow({ nodes, edges });
  assert.equal(result.vars.n, 4);
});

test('cycles are only allowed through a loop', () => {
  const nodes = [el('a', 'script'), el('b', 'script')];
  assert.throws(() => runOrder(nodes, [edge('a', 'b'), edge('b', 'a')]), /cycle/);
  assert.throws(() => runOrder([el('l', 'loop'), el('x', 'script')], [edge('x', 'l', null, 'next')]), /Only steps inside/);
});

test('screen asks for values and stores them', async () => {
  const nodes = [el('brief', 'script', { action: 'text', text: 'A creative brief' }),
    el('ask', 'screen', { fields: [{ name: 'topic', label: 'Topic', type: 'text' }, { name: 'n', label: 'N', type: 'number' }] }),
    el('say', 'script', { action: 'text', text: '{{vars.topic}} x{{vars.n}}' })];
  const result = await executeWorkflow({ nodes, edges: [edge('brief', 'ask'), edge('ask', 'say')], screen: async (_node, form) => {
    assert.equal(form.input, 'A creative brief');
    return { topic: 'cats', n: '3' };
  } });
  assert.equal(result.outputs.say, 'cats x3');
});

test('demo steps make offline media', async () => {
  const nodes = ['image', 'audio', 'game', 'video'].map((t) => el(t, t, { action: 'demo', text: 'a red fox' }));
  const result = await executeWorkflow({ nodes, edges: [] });
  assert.match(result.outputs.image.url, /^data:image\/svg\+xml;base64,/);
  assert.match(result.outputs.audio.url, /^data:audio\/wav;base64,/);
  assert.match(result.outputs.game.html, /<canvas/);
});

test('HTTP step waits for an async job and picks the result', async () => {
  let checks = 0;
  const node = el('gen', 'image', { action: 'http', url: 'https://api.test/start', body: '{"prompt":"{{input}}"}',
    checkUrl: 'https://api.test/jobs/{{response.id}}', readyPath: 'output', checkEvery: 1, maxWait: 30, resultTemplate: '{{ready.0}}' });
  const result = await executeWorkflow({ nodes: [node], edges: [], sleep: async () => {},
    request: async (config) => {
      if (config.method === 'POST') return { id: 'job1' };
      assert.equal(config.url, 'https://api.test/jobs/job1');
      return ++checks < 3 ? { output: null } : { output: ['https://cdn.test/fox.png'] };
    } });
  assert.equal(result.outputs.gen, 'https://cdn.test/fox.png');
  assert.equal(checks, 3);
});

test('loop failure stops the run and marks the loop failed', async () => {
  const nodes = [el('loop', 'loop', { collection: '2' }), el('bad', 'script', { action: 'text', text: '{{nope}}' })];
  const statuses = {};
  const result = await executeWorkflow({ nodes, edges: [edge('loop', 'bad', 'each')], onStep: (id, p) => { statuses[id] = p.status; } });
  assert.equal(result.status, 'failed');
  assert.deepEqual(statuses, { loop: 'failed', bad: 'failed' });
});

test('saved files keep connection dots and logic settings', () => {
  const wf = normalizeWorkflow({ nodes: [el('d', 'decision', { outcomes: [{ id: 'a', label: 'A', op: 'equals', left: 1, right: 'x' }] }), el('b', 'script')],
    edges: [edge('d', 'b', 'a')] });
  assert.equal(wf.edges[0].sourceHandle, 'a');
  assert.equal(wf.nodes[0].data.execution.outcomes[0].left, '1');
  assert.deepEqual(toList('one\ntwo\n'), ['one', 'two']);
});

test('bundled examples run offline', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const file of ['script-to-video', 'story-to-pictures', 'ask-and-choose', 'starter']) {
    const wf = normalizeWorkflow(JSON.parse(await readFile(new URL(`../examples/${file}.flow.json`, import.meta.url), 'utf8')));
    const result = await executeWorkflow({ ...wf, review: async () => true, screen: async (_n, form) => Object.fromEntries(form.fields.map((f) => [f.name, f.name === 'kind' ? 'game' : f.value])) });
    assert.equal(result.status, 'done', `${file}: ${result.message}`);
    if (file === 'story-to-pictures') { assert.equal(result.vars.pictures, 3); assert.equal(result.outputs.done.length, 3); }
    if (file === 'script-to-video') { assert.equal(result.outputs.loop.length, 3); assert.equal(result.outputs.loop[0].type, 'upscale'); }
    if (file === 'ask-and-choose') assert.equal(result.outputs.result.type, 'game');
  }
});

test('film production carries approved references and manual clip into delivery', async () => {
  const { readFile } = await import('node:fs/promises');
  const wf = normalizeWorkflow(JSON.parse(await readFile(new URL('../examples/ai-film-production.flow.json', import.meta.url), 'utf8')));
  const result = await executeWorkflow({ ...wf, review: async () => true,
    screen: async (node, form) => ({ ...Object.fromEntries(form.fields.map((field) => [field.name, field.value])),
      ...(node.id === 'reference' ? { reference: 'https://assets.example/mira.png', reference_notes: 'Approved v2' } : {}),
      ...(node.id === 'previs' ? { scene_frame: 'station.png', video_method: 'Manual' } : {}),
      ...(node.id === 'manual_clip' ? { clip: 'shot.mp4' } : {}),
      ...(node.id === 'edit' ? { final_video: 'final-4k.mp4' } : {}) }) });
  assert.equal(result.status, 'done', result.message);
  assert.match(result.outputs.output, /https:\/\/assets\.example\/mira\.png/);
  assert.match(result.outputs.output, /station\.png/);
  assert.match(result.outputs.output, /shot\.mp4/);
  assert.match(result.outputs.output, /final-4k\.mp4/);
  assert.equal(result.outputs.api_video, undefined);
});

test('film production API path sends the approved reference and records the response', async () => {
  const { readFile } = await import('node:fs/promises');
  const wf = normalizeWorkflow(JSON.parse(await readFile(new URL('../examples/ai-film-production.flow.json', import.meta.url), 'utf8')));
  const result = await executeWorkflow({ ...wf, review: async () => true,
    screen: async (node, form) => ({ ...Object.fromEntries(form.fields.map((field) => [field.name, field.value])),
      ...(node.id === 'reference' ? { reference: 'https://assets.example/mira.png' } : {}),
      ...(node.id === 'previs' ? { video_method: 'API' } : {}) }),
    request: async (config) => {
      const body = JSON.parse(config.body);
      assert.equal(body.reference_image, 'https://assets.example/mira.png');
      assert.match(body.prompt, /Mira/);
      return 'https://assets.example/clip.mp4';
    } });
  assert.equal(result.status, 'done', result.message);
  assert.match(result.outputs.output, /https:\/\/assets\.example\/clip\.mp4/);
  assert.equal(result.outputs.manual_clip, undefined);
});

test('ComfyUI job failures stop polling with the execution error', async () => {
  const node = el('gen', 'video', { action: 'http', url: 'http://localhost:8188/prompt', body: '{}',
    checkUrl: 'http://localhost:8188/history/{{response.prompt_id}}', readyPath: '{{response.prompt_id}}.outputs', checkEvery: 1, maxWait: 30 });
  const result = await executeWorkflow({ nodes: [node], edges: [], request: async (config) => config.method === 'POST'
    ? { prompt_id: 'job1' } : { job1: { status: { status_str: 'error', messages: [['execution_error', { exception_message: 'Out of memory' }]] } } } });
  assert.equal(result.status, 'failed');
  assert.match(result.message, /ComfyUI generation failed: Out of memory/);
});

test('filmmaker preset collects separate language versions in the production handoff', async () => {
  const { readFile } = await import('node:fs/promises');
  const wf = normalizeWorkflow(JSON.parse(await readFile(new URL('../examples/filmmaker-standard.flow.json', import.meta.url), 'utf8')));
  const visited = [];
  const result = await executeWorkflow({ ...wf, review: async () => true,
    screen: async (node, form) => {
      const values = Object.fromEntries(form.fields.map((field) => [field.name, field.value]));
      if (node.id === 'project') values.project_title = 'The Last Light';
      if (node.id === 'language') {
        visited.push(values.language_name);
        values.language_export = `${values.language_name}.mp4`;
        values.subtitle_track = `${values.language_name}.srt`;
      }
      return values;
    } });
  assert.equal(result.status, 'done', result.message);
  assert.deepEqual(visited, ['English', 'Hindi']);
  assert.match(result.outputs.output, /The Last Light/);
  assert.match(result.outputs.output, /English\.mp4/);
  assert.match(result.outputs.output, /Hindi\.mp4/);
  assert.match(result.outputs.output, /Hindi\.srt/);
});
