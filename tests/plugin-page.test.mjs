// #226 part 2: what a plugin's page in Plugins shows comes from the plugin list, so a list update changes it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { applyCatalog, PLUGIN_INFO, pluginGenerators, pluginMakes } from '../src/presets.js';

const { bundled } = createRequire(import.meta.url)('../electron/plugin-catalog.cjs');

test('a plugin page lists the models the plugin brings, by the names shown in a step', () => {
  applyCatalog(structuredClone(bundled));
  const fal = pluginGenerators('fal');
  assert.equal(fal.length, bundled.generators.filter((g) => g.provider === 'fal').length);
  for (const g of fal) { assert.ok(g.label, g.key); assert.ok(g.makes.length > 0, g.key); }
  assert.deepEqual([...new Set(fal.flatMap((g) => g.makes))], pluginMakes('fal'));
  assert.deepEqual(pluginGenerators('polyhaven'), [], 'a plugin with no ready-made model has an empty list');
  assert.deepEqual(pluginGenerators('nobody'), []);
});

test('version, notes and the address a plugin talks to come from the list, and a newer list replaces them', () => {
  applyCatalog(structuredClone(bundled));
  assert.deepEqual(PLUGIN_INFO.openai, { version: bundled.plugins.openai.version, changes: bundled.plugins.openai.changes, host: 'api.openai.com', picture: null });
  assert.deepEqual(PLUGIN_INFO.claude, { version: 0, changes: '', host: bundled.plugins.claude.host, picture: null }, 'no version in the list means none is shown');
  const next = structuredClone(bundled);
  next.plugins.openai = { ...next.plugins.openai, version: 9, changes: 'Something new.' };
  delete next.plugins.groq;
  applyCatalog(next);
  assert.equal(PLUGIN_INFO.openai.version, 9);
  assert.equal(PLUGIN_INFO.openai.changes, 'Something new.');
  assert.equal(PLUGIN_INFO.groq, undefined, 'a plugin dropped from the list is dropped here too');
  applyCatalog(structuredClone(bundled));
});

test('odd values in a list never reach the page as the wrong kind of thing', () => {
  const odd = structuredClone(bundled);
  odd.plugins.openai = { ...odd.plugins.openai, version: 'two', changes: { a: 1 }, host: 5, picture: { url: 'https://example.com/x.png', kind: 'sample' } };
  applyCatalog(odd);
  assert.deepEqual(PLUGIN_INFO.openai, { version: 0, changes: '', host: '', picture: null });
  applyCatalog(structuredClone(bundled));
});

test('a plugin picture reaches the page only from our own pictures folder (#227)', () => {
  const { checkCatalog, pictureOk, PICTURE_BASE } = createRequire(import.meta.url)('../electron/plugin-catalog.cjs');
  const list = structuredClone(bundled);
  list.plugins.openai = { ...list.plugins.openai, picture: { url: `${PICTURE_BASE}openai.webp`, kind: 'illustration' } };
  applyCatalog(checkCatalog(list));
  assert.deepEqual(PLUGIN_INFO.openai.picture, { url: `${PICTURE_BASE}openai.webp`, kind: 'illustration' });
  list.plugins.openai.picture = { url: 'https://example.com/openai.webp', kind: 'illustration' };
  assert.throws(() => checkCatalog(list), /Bad picture for openai/);
  assert.equal(pictureOk({ url: `${PICTURE_BASE}../secret.png`, kind: 'sample' }), false);
  applyCatalog(structuredClone(bundled));
});
