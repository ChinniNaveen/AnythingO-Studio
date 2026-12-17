import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { addRecent, recentFiles } = createRequire(import.meta.url)('../electron/recent-files.cjs');

test('recent list puts the newest first, drops repeats and keeps ten', () => {
  let list = [];
  for (let i = 0; i < 12; i += 1) list = addRecent(list, `/f/${i}.flow`);
  list = addRecent(list, '/f/5.flow');
  assert.equal(list.length, 10);
  assert.equal(list[0], path.resolve('/f/5.flow'));
  assert.equal(list.filter((p) => p.endsWith('5.flow')).length, 1);
});

test('recent files are saved, read back, and missing ones are marked', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'recent-'));
  const store = path.join(dir, 'recent-files.json');
  const a = path.join(dir, 'Scene 14.flow');
  fs.writeFileSync(a, '{}');
  const r = recentFiles(store);
  r.remember(a); r.remember(path.join(dir, 'gone.flow.json'));
  const items = recentFiles(store).items();
  assert.deepEqual(items.map((i) => [i.name, i.missing]), [['gone', true], ['Scene 14', false]]);
  assert.equal(items[0].modified, null);
  assert.equal(typeof items[1].modified, 'number');
  r.forget(path.join(dir, 'gone.flow.json'));
  assert.equal(recentFiles(store).items().length, 1);
});
