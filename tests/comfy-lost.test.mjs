import test from 'node:test';
import assert from 'node:assert/strict';
import { LOST_AFTER, missingFromQueue, lostWatch, lostMessage } from '../electron/comfy-lost.mjs';
import { comfyResult } from '../electron/film-scene.mjs';
import { runGraph } from '../electron/photoreal-run.mjs';

const reply = (body, ok = true) => ({ ok, json: async () => body });
const empty = { queue_running: [], queue_pending: [] };

// A fake ComfyUI: /prompt queues p1, /history and /queue answer from the given functions.
function comfy({ history = () => ({}), queue = () => empty }) {
  const calls = { history: 0, queue: 0, interrupt: 0 };
  const fetcher = async (url) => {
    if (url.endsWith('/prompt')) return reply({ prompt_id: 'p1' });
    if (url.endsWith('/interrupt')) { calls.interrupt += 1; return reply({}); }
    if (url.endsWith('/queue')) { calls.queue += 1; return reply(queue(calls.queue)); }
    calls.history += 1;
    return reply(history(calls.history));
  };
  return { fetcher, calls };
}

test('missingFromQueue: only a clear queue answer without the job counts as missing', async () => {
  const base = 'http://c';
  assert.equal(await missingFromQueue(async () => reply(empty), base, 'p1'), true);
  assert.equal(await missingFromQueue(async () => reply({ queue_running: [[0, 'p1', {}]], queue_pending: [] }), base, 'p1'), false, 'running');
  assert.equal(await missingFromQueue(async () => reply({ queue_running: [], queue_pending: [[3, 'p1', {}]] }), base, 'p1'), false, 'waiting');
  assert.equal(await missingFromQueue(async () => reply({}), base, 'p1'), false, 'odd answer is not proof');
  assert.equal(await missingFromQueue(async () => reply(empty, false), base, 'p1'), false, 'HTTP error is not proof');
  assert.equal(await missingFromQueue(async () => { throw new Error('down'); }, base, 'p1'), false, 'no answer is not proof');
});

test('lostWatch needs misses in a row, and seeing the job again starts over', async () => {
  const watch = lostWatch(async () => reply(empty), 'http://c', 'p1');
  for (let i = 1; i < LOST_AFTER; i += 1) assert.equal(await watch.check(), false);
  watch.seen();
  for (let i = 1; i < LOST_AFTER; i += 1) assert.equal(await watch.check(), false);
  assert.equal(await watch.check(), true);
});

test('comfyResult stops waiting when ComfyUI has lost the job (#172)', async () => {
  const { fetcher, calls } = comfy({});
  await assert.rejects(comfyResult({}, 'shot 1.1 video', { fetcher, base: 'http://c', pollMs: 1 }), (e) => e.message === lostMessage('shot 1.1 video'));
  assert.equal(calls.queue, LOST_AFTER);
});

test('comfyResult keeps waiting while the job is still in the queue', async () => {
  const done = { p1: { status: { completed: true }, outputs: { 9: { images: [{ filename: 'a.png' }] } } } };
  const { fetcher } = comfy({ history: (n) => (n > 6 ? done : {}), queue: () => ({ queue_running: [[0, 'p1', {}]], queue_pending: [] }) });
  assert.match(await comfyResult({}, 'a picture', { fetcher, base: 'http://c', pollMs: 1 }), /a\.png/);
});

test('comfyResult does not give up when /queue cannot be read', async () => {
  const done = { p1: { status: { completed: true }, outputs: { 9: { images: [{ filename: 'b.png' }] } } } };
  const { fetcher } = comfy({ history: (n) => (n > 6 ? done : {}), queue: () => ({}) });
  assert.match(await comfyResult({}, 'a picture', { fetcher, base: 'http://c', pollMs: 1 }), /b\.png/);
});

test('runGraph stops waiting when ComfyUI has lost the job (#172)', async () => {
  const { fetcher, calls } = comfy({});
  await assert.rejects(runGraph({}, 'MoGe measuring', { fetcher, base: 'http://c', pollMs: 1 }), /ComfyUI lost MoGe measuring/);
  assert.equal(calls.queue, LOST_AFTER);
});

test('runGraph still finishes a job that shows up after a miss', async () => {
  const done = { p1: { status: { completed: true, status_str: 'success' }, outputs: {} } };
  const { fetcher } = comfy({ history: (n) => (n > 2 ? done : {}) });
  assert.ok(await runGraph({}, 'piece 1', { fetcher, base: 'http://c', pollMs: 1 }));
});
