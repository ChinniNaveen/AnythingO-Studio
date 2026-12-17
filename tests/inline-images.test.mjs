import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const { inlineLocalImages } = createRequire(import.meta.url)('../electron/inline-images.cjs');

test('inlines local pictures in image_url fields and image_urls lists, dropping empty slots', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'flows-inline-'));
  const pic = path.join(dir, 'still.png');
  fs.writeFileSync(pic, Buffer.from([1, 2, 3]));
  const body = JSON.parse(inlineLocalImages(JSON.stringify({
    start_image_url: pic, reference_image_urls: [pic, '', 'https://x.test/a.png', '  '], prompt: pic,
  })));
  assert.equal(body.start_image_url, 'data:image/png;base64,AQID');
  assert.deepEqual(body.reference_image_urls, ['data:image/png;base64,AQID', 'https://x.test/a.png']);
  assert.equal(body.prompt, pic);
});

test('stops with a clear message when a picture is missing', () => {
  const missing = path.join(os.tmpdir(), 'flows-no-such-picture.png');
  assert.throws(() => inlineLocalImages(JSON.stringify({ start_image_url: missing })), /Picture not found/);
});
