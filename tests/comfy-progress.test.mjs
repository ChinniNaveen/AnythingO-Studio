import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { createComfyProgress, isComfyPrompt, withClientId, applyMessage, progressText } = createRequire(import.meta.url)('../electron/comfy-progress.cjs');

test('only local ComfyUI /prompt posts get a client id', () => {
  assert.equal(isComfyPrompt({ method: 'POST', url: 'http://127.0.0.1:8188/prompt' }), true);
  assert.equal(isComfyPrompt({ method: 'GET', url: 'http://127.0.0.1:8188/prompt' }), false);
  assert.equal(isComfyPrompt({ method: 'POST', url: 'https://example.com/prompt' }), false);
  assert.equal(JSON.parse(withClientId('{"prompt":{}}', 'x')).client_id, 'x');
  assert.equal(withClientId('{"prompt":{},"client_id":"mine"}', 'x'), '{"prompt":{},"client_id":"mine"}');
  assert.equal(withClientId('not json', 'x'), 'not json');
});

test('progress messages become plain words', () => {
  const table = new Map();
  applyMessage(table, { type: 'execution_start', data: { prompt_id: 'p' } });
  assert.equal(progressText(table.get('p')), 'Making it: working on the next stage…');
  applyMessage(table, { type: 'progress', data: { prompt_id: 'p', value: 12, max: 20 } });
  assert.equal(progressText(table.get('p')), 'Making it: step 12 of 20 (60%)');
  applyMessage(table, { type: 'executing', data: { prompt_id: 'p', node: 'decode' } });
  assert.equal(progressText(table.get('p')), 'Making it: working on the next stage…');
  applyMessage(table, { type: 'executing', data: { prompt_id: 'p', node: null } });
  assert.equal(progressText(table.get('p')), 'Generation finished. Preparing the result…');
  assert.equal(progressText(null), '');
});

test('prepare opens one socket per ComfyUI and listens for its messages', () => {
  const opened = [];
  class FakeWs { constructor(url) { this.url = url; opened.push(this); } close() {} }
  const watch = createComfyProgress({ WebSocketImpl: FakeWs });
  const body = watch.prepare({ method: 'POST', url: 'http://127.0.0.1:8188/prompt', body: '{"prompt":{}}' });
  watch.prepare({ method: 'POST', url: 'http://127.0.0.1:8188/prompt', body: '{"prompt":{}}' });
  assert.equal(opened.length, 1);
  assert.match(opened[0].url, /^ws:\/\/127\.0\.0\.1:8188\/ws\?clientId=flows-/);
  assert.equal(JSON.parse(body).client_id, watch.clientId);
  opened[0].onmessage({ data: JSON.stringify({ type: 'progress', data: { prompt_id: 'a', value: 1, max: 4 } }) });
  assert.deepEqual(watch.progress('a'), { started: true, value: 1, max: 4 });
});
