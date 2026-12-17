import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan, MAX_BYTES } from '../tools/publish-pictures.mjs';
import { PICTURE_BASE } from '../src/model-addons.mjs';
import { readdirSync } from 'node:fs';

test('pictures go only into our folder, small, and never replace one online unless asked', () => {
  const steps = plan(['a/wan.webp', 'b/Bad Name.png', 'c/big.jpg', 'd/qwen-image.webp'], { online: new Set(['qwen-image.webp']), sizeOf: (f) => (f.includes('big') ? MAX_BYTES + 1 : 100) });
  assert.deepEqual(steps[0], { file: 'a/wan.webp', name: 'wan.webp', url: `${PICTURE_BASE}wan.webp`, type: 'image/webp', replaces: false });
  assert.match(steps[1].refused, /lower-case/);
  assert.match(steps[2].refused, /bigger/);
  assert.match(steps[3].refused, /already online/);
  assert.equal(plan(['d/qwen-image.webp'], { online: new Set(['qwen-image.webp']), replace: true })[0].replaces, true);
});

test('every logo a built-in model asks for is in tools/store-pictures', async () => {
  const { ADDONS } = await import('../src/model-addons.mjs');
  const have = new Set(readdirSync(new URL('../tools/store-pictures/', import.meta.url)));
  for (const a of ADDONS) assert.ok(have.has(a.picture.url.slice(PICTURE_BASE.length)), a.id);
});
