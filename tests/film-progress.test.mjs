import test from 'node:test';
import assert from 'node:assert/strict';
import { progressTracker, progressWords, comfyResult } from '../electron/film-scene.mjs';

test('progress: queued, loading, steps as a percent that only goes up, then saving', () => {
  const track = progressTracker({ 1: { class_type: 'KSampler', inputs: { steps: 20 } } });
  assert.deepEqual(track(null), { stage: 'queued', percent: 0 });
  assert.deepEqual(track({ started: true, value: 0, max: 0 }), { stage: 'loading', percent: 0 });
  assert.equal(track({ started: true, value: 5, max: 20 }).percent, 25);
  assert.equal(track({ started: true, value: 0, max: 0 }).percent, 25, 'a node with no steps keeps the percent');
  assert.equal(track({ started: true, value: 20, max: 20 }).percent, 99, '100 only once the file is saved');
  assert.deepEqual(track({ done: true }), { stage: 'saving', percent: 100 });
  assert.equal(progressWords({ stage: 'making', percent: 42 }), '42%');
  assert.equal(progressWords({ stage: 'queued', percent: 0 }), 'waiting for ComfyUI');
});

test('progress: two samplers (Wan 2.2 high and low noise) each count for half', () => {
  const track = progressTracker({ 1: { class_type: 'KSamplerAdvanced', inputs: { steps: 8 } }, 2: { class_type: 'KSamplerAdvanced', inputs: { steps: 8 } }, 3: { class_type: 'VAEDecode', inputs: {} } });
  assert.equal(track({ value: 4, max: 4 }).percent, 50);
  assert.equal(track({ value: 2, max: 4 }).percent, 75, 'counting from 0 again is the second sampler');
  assert.equal(track({ value: 1, max: 4 }).percent, 75, 'never goes back, never past the last part');
});

test('comfyResult adds the client id and reports progress while it waits', async () => {
  const sent = []; const seen = []; let polls = 0;
  const steps = [null, { started: true, value: 0, max: 0 }, { started: true, value: 10, max: 40 }, { started: true, value: 30, max: 40 }];
  const watch = { prepare: (config) => JSON.stringify({ ...JSON.parse(config.body), client_id: 'flows-test' }), progress: () => steps[Math.min(seen.length + polls, steps.length - 1)] };
  const fetcher = async (url, options) => {
    if (url.endsWith('/prompt')) { sent.push(JSON.parse(options.body)); return { ok: true, json: async () => ({ prompt_id: 'p1' }) }; }
    polls += 1;
    return { ok: true, json: async () => (polls < 3 ? {} : { p1: { status: { completed: true }, outputs: { 9: { images: [{ filename: 'a.png', subfolder: '', type: 'output' }] } } } }) };
  };
  const url = await comfyResult({ 1: { class_type: 'KSampler', inputs: { steps: 40 } } }, 'a picture', { fetcher, base: 'http://127.0.0.1:8188', pollMs: 3, watch, onProgress: (p) => seen.push(p) });
  assert.match(url, /a\.png/);
  assert.equal(sent[0].client_id, 'flows-test');
  assert.ok(sent[0].prompt[1], 'the graph is still sent');
  assert.equal(seen[0].stage, 'queued');
  assert.ok(seen.some((p) => p.stage === 'making' && p.percent > 0));
  for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i].percent >= seen[i - 1].percent);
});
