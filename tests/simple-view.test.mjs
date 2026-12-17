import test from 'node:test';
import assert from 'node:assert/strict';
import { simpleScreen, simpleAnswers, simpleResults, simpleStatus, groupFields, mediaName } from '../src/simple-view.mjs';

const node = (id, action, extra = {}) => ({ id, data: { title: id, stepType: action === 'screen' ? 'screen' : 'api', execution: { action, ...extra } } });

test('simpleScreen picks the first Screen step in run order', () => {
  const nodes = [node('start', 'start'), node('ask', 'screen', { prompt: 'Describe it', fields: [{ name: 'prompt', label: 'Prompt', type: 'long text', value: 'rain' }] }), node('ask2', 'screen', { fields: [] })];
  const s = simpleScreen(nodes);
  assert.equal(s.id, 'ask');
  assert.deepEqual(simpleAnswers(s, {}), { prompt: 'rain' });
  assert.deepEqual(simpleAnswers(s, { prompt: 'snow' }), { prompt: 'snow' });
  assert.equal(simpleScreen([node('start', 'start')]), null);
});

test('simpleResults lists each finished media once and simpleStatus says where the run is', () => {
  const nodes = [node('a', 'http'), node('b', 'http')];
  const media = (o) => (o ? [{ kind: 'image', src: o }] : []);
  const run = { status: 'running', steps: { a: { status: 'done', output: 'x.png' }, b: { status: 'running', output: 'x.png' } } };
  assert.deepEqual(simpleResults(run, nodes, media).map((m) => m.src), ['x.png']);
  assert.equal(simpleStatus(run, nodes), 'b (1 of 2 done)');
  assert.equal(simpleStatus({ status: 'idle' }, nodes), '');
});

test('simple view: a text step becomes one box, and the waiting message shows before any step starts', () => {
  const nodes = [{ id: 'i', data: { stepType: 'input', title: 'Describe the picture', execution: { action: 'text', text: 'a cat' } } }];
  const screen = simpleScreen(nodes);
  assert.equal(screen.input, true);
  assert.equal(screen.fields[0].value, '');
  assert.match(screen.fields[0].hint, /a cat/);
  assert.equal(simpleStatus({ status: 'running', message: 'Getting the picture maker ready…', steps: {} }, nodes), 'Getting the picture maker ready…');
});

test('picture questions next to each other share one row', () => {
  const f = (name, type) => ({ name, type });
  const groups = groupFields([f('p1', 'picture'), f('p2', 'picture'), f('idea', 'long text'), f('p3', 'picture')]);
  assert.deepEqual(groups.map((g) => g.map((x) => x.name)), [['p1', 'p2'], ['idea'], ['p3']]);
});

test('simpleResults leaves out the reference pictures and shows a ComfyUI picture and its saved copy once', () => {
  const nodes = [node('ask', 'screen', { fields: [] }), node('make', 'http'), node('save', 'http')];
  const media = (o) => (Array.isArray(o) ? o.map((src) => ({ kind: 'image', src })) : []);
  const run = { status: 'done', steps: {
    ask: { status: 'done', output: ['file:///D:/refs/meera.png', 'file:///D:/refs/surya.png'] },
    make: { status: 'done', output: ['file:///D:/refs/meera.png', 'http://127.0.0.1:8188/view?filename=pic_00001_.png&type=output'] },
    save: { status: 'done', output: ['file:///D:/film/from-flows/pic_00001_.png'] },
  } };
  assert.deepEqual(simpleResults(run, nodes, media).map((m) => m.src), ['file:///D:/film/from-flows/pic_00001_.png']);
  assert.equal(mediaName('C:\\a\\Shot.PNG'), 'shot.png');
});
