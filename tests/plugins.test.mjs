import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createPluginStore } = require('../electron/plugins.cjs');
const storage = { isEncryptionAvailable: () => true, encryptString: (value) => Buffer.from(`encrypted:${value}`),
  decryptString: (value) => value.toString().slice('encrypted:'.length) };

test('keys are encrypted on disk, never returned in status, and restricted to provider origin', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugins-'));
  const store = createPluginStore({ directory, safeStorage: storage });
  store.setKey('openai', 'test-secret-key');
  assert.ok(store.status().providers.find((p) => p.id === 'openai').hasKey);
  assert.ok(!JSON.stringify(store.status()).includes('test-secret-key'));
  assert.ok(!(await readFile(join(directory, 'plugins.json'), 'utf8')).includes('test-secret-key'));
  assert.throws(() => store.prepareRequest({ provider: 'openai', url: 'https://api.openai.com.evil.example/v1' }), /only be used/);
  assert.throws(() => store.prepareRequest({ provider: 'openai', url: 'http://api.openai.com/v1' }), /only be used/);
  assert.deepEqual(store.prepareRequest({ provider: 'openai', url: 'https://api.openai.com/v1' }), { Authorization: 'Bearer test-secret-key' });
  store.setEnabled('openai', false);
  assert.throws(() => store.prepareRequest({ provider: 'openai', url: 'https://api.openai.com/v1' }), /disabled/);
  store.deleteKey('openai');
  assert.equal(store.status().providers.find((p) => p.id === 'openai').hasKey, false);
});

test('budget reserves before requests and survives reopening; local calls remain free', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'budget-'));
  let store = createPluginStore({ directory, safeStorage: storage });
  store.setBudget(true, 0.1);
  assert.throws(() => store.prepareRequest({ url: 'https://example.com', estimateUsd: undefined }), /Estimated cost/);
  store.prepareRequest({ url: 'https://example.com', estimateUsd: 0.06 });
  assert.throws(() => store.prepareRequest({ url: 'https://example.com', estimateUsd: 0.05 }), /cap reached/);
  store.prepareRequest({ url: 'http://127.0.0.1:8188' });
  store = createPluginStore({ directory, safeStorage: storage });
  assert.equal(store.status().budget.reserved, 0.06);
  assert.throws(() => store.prepareRequest({ provider: 'ollama', url: 'https://example.com' }), /localhost/);
  store.resetBudget();
  assert.equal(store.status().budget.reserved, 0);
});

test('provider authentication headers and unavailable encryption are handled explicitly', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugins-'));
  const store = createPluginStore({ directory, safeStorage: storage });
  store.setKey('gemini', 'google-key'); store.setKey('claude', 'claude-key');
  assert.deepEqual(store.prepareRequest({ provider: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta' }), { 'x-goog-api-key': 'google-key' });
  assert.deepEqual(store.prepareRequest({ provider: 'claude', url: 'https://api.anthropic.com/v1/messages' }), { 'x-api-key': 'claude-key', 'anthropic-version': '2023-06-01' });
  const locked = createPluginStore({ directory, safeStorage: { ...storage, isEncryptionAvailable: () => false } });
  assert.throws(() => locked.setKey('openai', 'key'), /unavailable/);
  assert.throws(() => locked.prepareRequest({ provider: 'claude', url: 'https://api.anthropic.com/v1/messages' }), /unavailable/);
});

test('plugins install and uninstall like extensions; uninstall removes the key; older settings stay installed', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugins-'));
  const store = createPluginStore({ directory, safeStorage: storage });
  const find = (id) => store.status().providers.find((p) => p.id === id);
  assert.equal(find('fal').installed, false);
  assert.equal(find('comfyui').installed, true);
  store.setKey('openai', 'old-key');
  assert.equal(find('openai').installed, true);
  store.install('fal');
  assert.equal(find('fal').installed, true);
  store.setKey('fal', 'fal-key');
  store.uninstall('fal');
  assert.equal(find('fal').installed, false);
  assert.equal(find('fal').hasKey, false);
  assert.throws(() => store.prepareRequest({ provider: 'fal', url: 'https://queue.fal.run/x' }), /Install/);
  assert.throws(() => store.install('gemini-account'), /Invalid/);
});
