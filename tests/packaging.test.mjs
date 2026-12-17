import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

// The installed app only holds the source files package.json lists. A file left off works in testing and fails once installed.
const root = resolve(import.meta.dirname, '..');
const listed = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).build.files;
const imports = (file) => [...readFileSync(file, 'utf8').matchAll(/(?:from\s+|require\(|import\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => resolve(dirname(file), m[1]));

test('everything the desktop side loads from src is in the installed app', () => {
  const start = [];
  const collect = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory() && entry.name !== '__pycache__') collect(full);
      else if (/\.(mjs|cjs)$/.test(entry.name)) start.push(full);
    }
  };
  collect(join(root, 'electron'));
  const seen = new Set(); const needed = new Set(); const queue = [...start];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file) || !existsSync(file) || !/\.(mjs|cjs|js)$/.test(file)) continue;
    seen.add(file);
    for (const next of imports(file)) { if (relative(root, next).startsWith('src')) needed.add(relative(root, next).replaceAll('\\', '/')); queue.push(next); }
  }
  const missing = [...needed].filter((file) => !listed.includes(file));
  assert.deepEqual(missing, []);
});
