import test from 'node:test';
import assert from 'node:assert/strict';
import { actionsFor } from '../src/workflow.mjs';
import { presetsFor } from '../src/presets.js';

const values = (list) => list.map((item) => item.value ?? item.key);

test('steps offer only the actions that fit them and work here', () => {
  assert.deepEqual(values(actionsFor('image', 'demo')), ['demo', 'http']);
  assert.deepEqual(values(actionsFor('image', 'demo', { desktop: true })), ['demo', 'http', 'run']);
  assert.deepEqual(values(actionsFor('script', 'text', { desktop: true })), ['text', 'http', 'run']);
  assert.deepEqual(values(actionsFor('script', 'text', { desktop: true, chatgpt: true })), ['text', 'http', 'chatgpt', 'run']);
  assert.deepEqual(values(actionsFor('review', 'review')), ['review']);
});

test('a step keeps showing an action it already uses', () => {
  assert.ok(values(actionsFor('image', 'run')).includes('run'));
  assert.ok(values(actionsFor('script', 'chatgpt')).includes('chatgpt'));
  assert.ok(values(actionsFor('image', 'text')).includes('text'));
});

test('generators fit the step and, in the app, only set-up services are listed', () => {
  assert.deepEqual(values(presetsFor('image')), ['comfyui', 'replicate', 'openai-image', 'fal-nano-banana-21', 'fal-nano-banana-pro', 'custom']);
  assert.deepEqual(values(presetsFor('audio')), ['sarvam-speech', 'elevenlabs-speech', 'comfyui', 'replicate', 'openai-speech', 'custom']);
  assert.ok(!values(presetsFor('script')).includes('comfyui'));
  assert.deepEqual(values(presetsFor('image', [{ id: 'comfyui', local: true }])), ['comfyui', 'custom']);
  assert.deepEqual(values(presetsFor('script', [])), ['custom']);
});

test('a step made from a ready-made generator is recognised and lists the pictures it sends', async () => {
  const { presetForUrl, detailsUsed, PRESETS } = await import('../src/presets.js');
  const wan = PRESETS.find((p) => p.key === 'fal-wan3-ref').config();
  assert.equal(presetForUrl(wan.url).key, 'fal-wan3-ref');
  assert.equal(presetForUrl('https://example.com/my-api'), null);
  assert.equal(presetForUrl(''), null);
  assert.deepEqual(detailsUsed(wan.body), ['ref1', 'ref2', 'ref3', 'ref4']);
  assert.deepEqual(detailsUsed('{"a":"{{ details.still }}","b":"{{input}}"}'), ['still']);
});
