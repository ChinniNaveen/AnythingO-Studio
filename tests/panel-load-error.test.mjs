// Lazy-loaded tab chunk failures: React.lazy caches a rejected dynamic import, so Try again alone would show
// the same crash card forever. Detect module/chunk load failures and offer Reload Studio directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isLoadError, panelCrashCopy } from '../src/panel-boundary.mjs';

test('isLoadError identifies dynamic-import and chunk load errors without matching ordinary crashes', () => {
  assert.equal(isLoadError(new TypeError('Failed to fetch dynamically imported module: http://127.0.0.1/assets/SceneStudio.js')), true);
  assert.equal(isLoadError(new Error('Importing a module script failed.')), true);
  assert.equal(isLoadError(new Error('error loading dynamically imported module')), true);
  assert.equal(isLoadError(Object.assign(new Error('Loading chunk 42 failed.'), { name: 'ChunkLoadError' })), true);
  assert.equal(isLoadError(new Error('Loading CSS chunk 7 failed')), true);
  assert.equal(isLoadError(new TypeError("Cannot read properties of null (reading 'budget')")), false);
  assert.equal(isLoadError(new Error('Something broke')), false);
  assert.equal(isLoadError(null), false);
});

test('panelCrashCopy switches to reload guidance when a workspace file failed to load', () => {
  const loadErr = new TypeError('Failed to fetch dynamically imported module: /assets/Editor.js');
  const loadCopy = panelCrashCopy('Editor', loadErr);
  assert.equal(loadCopy.needsReload, true);
  assert.equal(loadCopy.heading, 'Editor could not load');
  assert.match(loadCopy.body, /reload Studio/i);
  assert.match(loadCopy.body, /saved files are safe/i);

  const normalCopy = panelCrashCopy('Editor', new Error('normal bug'));
  assert.equal(normalCopy.needsReload, false);
  assert.equal(normalCopy.heading, 'Editor ran into a problem');
});

test('PanelBoundary renders Reload Studio for load errors and repeated crashes', async () => {
  const src = await readFile(new URL('../src/PanelBoundary.jsx', import.meta.url), 'utf8');
  assert.match(src, /Reload Studio/);
  assert.match(src, /window\.location\.reload\(\)/);
  assert.match(src, /needsReload/);
});
