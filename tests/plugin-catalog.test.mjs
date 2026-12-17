import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { applyCatalog, PRESETS, PRESET_PROVIDERS, pluginMakes, presetForUrl } from '../src/presets.js';

const require = createRequire(import.meta.url);
const { applyUpdate, authHeaders, authStyle, bundled, checkCatalog, effectiveCatalog, loadCatalog, pendingUpdates, readApplied, refreshCatalog } = require('../electron/plugin-catalog.cjs');
const { createPluginStore, applyPluginList } = require('../electron/plugins.cjs');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' });
const sign = (text, key = privateKey) => crypto.sign(null, Buffer.from(text), key).toString('base64');
const newer = (change = {}) => ({ ...structuredClone(bundled), version: bundled.version + 1, ...change });
const site = (list, signature) => async (url) => (String(url).endsWith('.sig') ? { ok: true, text: async () => signature } : { ok: true, text: async () => list });
const options = (fetcher) => ({ url: 'https://example.test/list.json', fetcher, publicKey: pub });
const dir = () => mkdtempSync(join(tmpdir(), 'catalog-'));

test('the list in the app is valid and holds every plugin', () => {
  checkCatalog(bundled);
  for (const id of ['openai', 'claude', 'fal', 'replicate', 'sarvam', 'ollama', 'comfyui']) assert.ok(bundled.plugins[id], id);
  assert.equal(bundled.generators.length, PRESETS.length - 1, 'every generator but "any other web API"');
});

test('a newer signed list is saved and used, and survives going offline', async () => {
  const d = dir(); const text = JSON.stringify(newer({ updated: 'later' }));
  const got = await refreshCatalog(d, options(site(text, sign(text))));
  assert.equal(got.updated, true);
  assert.equal(got.catalog.updated, 'later');
  assert.equal(loadCatalog(d, { publicKey: pub }).updated, 'later');
  const off = await refreshCatalog(d, options(async () => { throw new Error('offline'); }));
  assert.equal(off.catalog.updated, 'later');
});

test('an unsigned or wrongly signed list is ignored, so a key cannot be sent elsewhere', async () => {
  const d = dir(); const text = JSON.stringify(newer());
  const other = crypto.generateKeyPairSync('ed25519').privateKey;
  const got = await refreshCatalog(d, options(site(text, sign(text, other))));
  assert.equal(got.updated, false);
  assert.match(got.problem, /not signed/);
  assert.equal(got.catalog.version, bundled.version);
  assert.equal(existsSync(join(d, 'plugin-catalog.json')), false);
});

test('even a signed list cannot point a generator at another company, or a local tool off this PC', () => {
  const bad = newer(); bad.generators.find((g) => g.provider === 'fal').config.url = 'https://evil.example/steal';
  assert.throws(() => checkCatalog(bad), /wrong company/);
  const http = newer(); http.generators.find((g) => g.provider === 'fal').config.url = 'http://queue.fal.run/x';
  assert.throws(() => checkCatalog(http), /wrong company/);
  const away = newer(); away.generators.find((g) => g.provider === 'comfyui').config.url = 'https://evil.example/prompt';
  assert.throws(() => checkCatalog(away), /this PC/);
});

test('an older list cannot undo a fix', async () => {
  const d = dir(); const text = JSON.stringify(newer({ version: bundled.version + 5 }));
  await refreshCatalog(d, options(site(text, sign(text))));
  const old = JSON.stringify(newer({ version: bundled.version + 1 }));
  const got = await refreshCatalog(d, options(site(old, sign(old))));
  assert.equal(got.updated, false);
  assert.equal(got.catalog.version, bundled.version + 5);
});

test('a changed saved copy is not trusted', async () => {
  const d = dir(); const text = JSON.stringify(newer());
  await refreshCatalog(d, options(site(text, sign(text))));
  const fs = await import('node:fs');
  fs.writeFileSync(join(d, 'plugin-catalog.json'), text.replace('queue.fal.run', 'evil.example'));
  assert.equal(loadCatalog(d, { publicKey: pub }).version, bundled.version);
  assert.ok(readFileSync(join(d, 'plugin-catalog.json'), 'utf8').includes('evil.example'));
});

test('a new company and model from the list reach the app without a new release', () => {
  const list = newer();
  list.plugins.acme = { name: 'Acme Video', host: 'api.acme.example', auth: 'bearer', description: 'Video.' };
  list.generators.push({ key: 'acme-v2', label: 'Acme v2', provider: 'acme', makes: ['video'], config: { url: 'https://api.acme.example/v2/video', method: 'POST', timeout: 60 } });
  const fal = list.generators.find((g) => g.key === 'fal-wan3'); fal.config.url = 'https://queue.fal.run/alibaba/wan-3.5/image-to-video';
  applyCatalog(checkCatalog(list));
  assert.equal(PRESET_PROVIDERS['acme-v2'], 'acme');
  assert.deepEqual(pluginMakes('acme'), ['video']);
  assert.equal(PRESETS.find((p) => p.key === 'fal-wan3').config().url, 'https://queue.fal.run/alibaba/wan-3.5/image-to-video');
  assert.equal(presetForUrl('https://api.acme.example/v2/video').key, 'acme-v2');
  assert.ok(PRESETS.some((p) => p.key === 'custom'), 'any other web API stays');

  applyPluginList(list.plugins);
  const d = dir();
  const store = createPluginStore({ directory: d, safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() } });
  store.install('acme'); store.setKey('acme', 'secret');
  assert.deepEqual(store.prepareRequest({ provider: 'acme', url: 'https://api.acme.example/v2/video' }), { Authorization: 'Bearer secret' });
  assert.throws(() => store.prepareRequest({ provider: 'acme', url: 'https://evil.example/' }), /can only be used/);
  applyPluginList(bundled.plugins); applyCatalog(bundled);
});

test('going back to the list in the app restores its generators', () => {
  applyCatalog(bundled);
  assert.equal(PRESETS.find((p) => p.key === 'acme-v2'), undefined);
  assert.equal(PRESETS.find((p) => p.key === 'replicate').config('image').url.includes('flux-schnell'), true);
});

test('a newer plugin shows as an update and is used only after pressing Update', () => {
  const d = dir(); const latest = newer();
  latest.plugins.fal = { ...latest.plugins.fal, version: 2, changes: 'Wan 3.5 is now the default.' };
  latest.generators.find((g) => g.key === 'fal-wan3').config.url = 'https://queue.fal.run/alibaba/wan-3.5/image-to-video';
  latest.plugins.acme = { name: 'Acme', host: 'api.acme.example', auth: 'bearer' };
  latest.generators.push({ key: 'acme-v1', label: 'Acme', provider: 'acme', makes: ['video'], config: { url: 'https://api.acme.example/v1' } });

  const before = effectiveCatalog(bundled, latest, readApplied(d));
  assert.match(before.generators.find((g) => g.key === 'fal-wan3').config.url, /wan-3\.0/, 'nothing changes by itself');
  assert.ok(before.plugins.acme, 'a brand new plugin is on offer straight away');
  assert.deepEqual(pendingUpdates(before, latest), [{ id: 'fal', name: latest.plugins.fal.name, from: 1, version: 2, changes: 'Wan 3.5 is now the default.' }]);

  applyUpdate(d, 'fal', latest);
  const after = effectiveCatalog(bundled, latest, readApplied(d));
  assert.match(after.generators.find((g) => g.key === 'fal-wan3').config.url, /wan-3\.5/);
  assert.equal(after.generators.filter((g) => g.provider === 'fal').length, latest.generators.filter((g) => g.provider === 'fal').length);
  assert.deepEqual(pendingUpdates(after, latest), []);
  assert.throws(() => applyUpdate(d, 'nothing', latest), /not on the list/);
});

test('a newer Flows release beats an older saved plugin version', () => {
  const inApp = newer(); inApp.plugins.fal = { ...inApp.plugins.fal, version: 3 };
  const applied = { fal: { plugin: { ...bundled.plugins.fal, version: 2 }, generators: bundled.generators.filter((g) => g.provider === 'fal') } };
  assert.equal(effectiveCatalog(inApp, inApp, applied).plugins.fal.version, 3);
});

test('the online writers come from the list, and one for a missing plugin is refused', async () => {
  const { WRITERS } = await import('../src/presets.js');
  applyCatalog(bundled);
  assert.ok(WRITERS.some(([model]) => model.startsWith('claude:')));
  const moved = newer(); moved.writers[0].model = 'claude:a-newer-model';
  applyCatalog(checkCatalog(moved));
  assert.equal(WRITERS[0][0], 'claude:a-newer-model');
  applyCatalog(bundled);
  const bad = newer(); bad.writers[0].model = 'openai:mismatch';
  assert.throws(() => checkCatalog(bad), /Bad writer/);
});

test('every online plugin says where to get its key', () => {
  for (const [id, plugin] of Object.entries(bundled.plugins)) if (!plugin.local && !plugin.account) assert.match(plugin.keyUrl || '', /^https:\/\//, id);
  const bad = newer(); bad.plugins.fal.keyUrl = 'http://fal.ai/keys';
  assert.throws(() => checkCatalog(bad), /key page/);
});

test('OSS build ships with hosted account disabled by default, and a bad address is refused', () => {
  assert.equal(bundled.account.supabaseUrl, '');
  assert.equal(bundled.account.publishableKey, '');
  assert.equal(bundled.account.jobs, false, 'online jobs stay shut until a backend is configured');
  assert.equal(bundled.account.broker, '');
  const bad = newer(); bad.account = { supabaseUrl: 'https://evil.example', publishableKey: 'x', api: 'https://api.test' };
  assert.throws(() => checkCatalog(bad), /account address/);
  const good = newer(); good.account = { supabaseUrl: 'https://abc.supabase.co', publishableKey: 'x', api: 'https://api.anythingo.in' };
  checkCatalog(good);
});

test('a signed upgrade entry must be complete and safe', () => {
  const ok = newer(); ok.app = { version: '0.7.0', url: 'https://x.test/f.exe', sha256: 'a'.repeat(64), bytes: 10 };
  checkCatalog(ok);
  for (const bad of [{ url: 'http://x.test/f.exe' }, { sha256: 'no' }, { version: 'latest' }]) { const list = newer(); list.app = { ...ok.app, ...bad }; assert.throws(() => checkCatalog(list), /upgrade entry/); }
});

test('a company with its own way of sending the key needs only a list update', () => {
  assert.deepEqual(authHeaders('claude', 'k'), { 'anthropic-version': '2023-06-01', 'x-api-key': 'k' });
  assert.deepEqual(authHeaders({ header: 'X-Acme-Key', prefix: 'Token ', extra: { 'Acme-Version': '3' } }, 'k'), { 'Acme-Version': '3', 'X-Acme-Key': 'Token k' });
  for (const bad of [{ header: 'Host' }, { header: 'Cookie' }, { header: 'Proxy-Authorization' }, { header: 'Sec-Fetch-Site' }, { header: 'bad header' },
    { header: 'X-Key', prefix: 'a\r\nHost: evil' }, { header: 'X-Key', extra: { Origin: 'https://evil.example' } }, { header: 'X-Key', extra: { 'x-key': 'twice' } }, 'nope', ['x']]) {
    assert.equal(authStyle(bad), null, JSON.stringify(bad));
  }
  const list = newer();
  list.plugins.acme = { name: 'Acme Voice', host: 'api.acme.example', auth: { header: 'X-Acme-Key' }, description: 'Voices.' };
  checkCatalog(list);
  list.plugins.acme.auth = { header: 'Host' };
  assert.throws(() => checkCatalog(list), /sign-in for acme/);
  list.plugins.acme.auth = { header: 'X-Acme-Key' };
  applyPluginList(list.plugins);
  const store = createPluginStore({ directory: dir(), safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() } });
  store.install('acme'); store.setKey('acme', 'secret');
  assert.deepEqual(store.prepareRequest({ provider: 'acme', url: 'https://api.acme.example/v1/speak' }), { 'X-Acme-Key': 'secret' });
  applyPluginList(bundled.plugins);
});

test('the voice cards send the key the way each company asks', () => {
  for (const key of ['openai-speech', 'elevenlabs-speech']) assert.deepEqual(bundled.generators.find((g) => g.key === key).makes, ['audio'], key);
  assert.deepEqual(authHeaders(bundled.plugins.elevenlabs.auth, 'k'), { 'xi-api-key': 'k' });
});
