import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { latestNotes, pieces, publishedList, PIECE_BYTES } from '../tools/publish-plugin-list.mjs';

const { bundled, checkCatalog, CATALOG_URL } = createRequire(import.meta.url)('../electron/plugin-catalog.cjs');
const offer = { version: '0.7.0', parts: ['https://x.supabase.co/a.part00', 'https://x.supabase.co/a.part01'], sha256: 'a'.repeat(64), bytes: 10, notes: '' };

test('OSS build leaves remote CATALOG_URL empty by default unless env-configured', () => {
  assert.equal(CATALOG_URL, '');
});

test('a published list is always newer than the one online, and keeps the upgrade offer unless a new one is given', () => {
  assert.equal(publishedList(bundled, null).version, bundled.version);
  assert.equal(publishedList(bundled, { version: bundled.version + 4 }).version, bundled.version + 5);
  assert.deepEqual(publishedList(bundled, { version: 1, app: offer }).app, offer);
  assert.equal(publishedList(bundled, { version: 1, app: offer }, { ...offer, version: '0.8.0' }).app.version, '0.8.0');
  assert.equal(publishedList(bundled, null).app, undefined);
  assert.throws(() => publishedList(bundled, null, { ...offer, parts: ['http://x.test/a'] }), /Bad upgrade entry/);
  assert.throws(() => checkCatalog({ ...structuredClone(bundled), app: { ...offer, parts: ['nonsense'] } }), /Bad upgrade entry/);
});

test('an installer is cut into pieces under the 50 MB file limit', () => {
  assert.deepEqual(pieces(10, 4), [[0, 4], [4, 8], [8, 10]]);
  assert.equal(pieces(120 * 1024 * 1024).length, 3);
  assert.ok(PIECE_BYTES < 50 * 1024 * 1024);
});

test('upgrade notes are the newest changelog section', () => {
  assert.equal(latestNotes('# Changelog\n\n## 0.6.98\n- New.\n\n## 0.6.97\n- Old.\n'), '- New.');
});
