// 18 Nov 2026: Update now on Windows stopped three times in a day on tests that only failed there. One cause is
// checked here: a file URL's pathname is "/D:/..." on Windows, so tests turn file URLs into paths with fileURLToPath.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

test('no test turns a file URL into a path with .pathname (it breaks on Windows)', async () => {
  const folder = fileURLToPath(new URL('.', import.meta.url));
  const files = [];
  const walk = async (dir) => { for (const e of await readdir(dir, { withFileTypes: true })) { if (e.isDirectory()) await walk(join(dir, e.name)); else if (/\.(mjs|js|cjs)$/.test(e.name)) files.push(join(dir, e.name)); } };
  await walk(folder);
  const bad = [];
  for (const file of files) if (/import\.meta\.url\)\.pathname/.test(await readFile(file, 'utf8'))) bad.push(file);
  assert.deepEqual(bad, [], 'use fileURLToPath(new URL(..., import.meta.url))');
});
