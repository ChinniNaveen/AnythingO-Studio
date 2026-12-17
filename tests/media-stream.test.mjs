import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  MEDIA_MIME_TYPES,
  extractMediaPath,
  hasTraversalSegment,
  mediaFileUrl,
  mimeTypeForPath,
  parseByteRange,
  resolveMediaRequest,
} from '../electron/media-stream.mjs';

test('mimeTypeForPath maps supported video, image, and audio extensions and rejects others', () => {
  assert.equal(MEDIA_MIME_TYPES['.mp4'], 'video/mp4');
  assert.equal(mimeTypeForPath('D:\\takes\\shot-01.MP4'), 'video/mp4');
  assert.equal(mimeTypeForPath('/tmp/clip.webm'), 'video/webm');
  assert.equal(mimeTypeForPath('/tmp/clip.mov'), 'video/quicktime');
  assert.equal(mimeTypeForPath('/tmp/frame.png'), 'image/png');
  assert.equal(mimeTypeForPath('/tmp/still.JPG'), 'image/jpeg');
  assert.equal(mimeTypeForPath('/tmp/audio.wav'), 'audio/wav');
  assert.equal(mimeTypeForPath('/tmp/music.mp3'), 'audio/mpeg');
  assert.equal(mimeTypeForPath('/tmp/script.js'), '');
  assert.equal(mimeTypeForPath('/tmp/page.html'), '');
  assert.equal(mimeTypeForPath('/tmp/plan.scene'), '');
  assert.equal(mimeTypeForPath('/tmp/noext'), '');
  assert.equal(mimeTypeForPath(''), '');
});

test('mediaFileUrl and extractMediaPath round-trip local paths and reject wrong scheme/host', () => {
  const winPath = 'C:\\Users\\Demo\\My Project\\takes\\take 01.mp4';
  const url = mediaFileUrl(winPath);
  assert.equal(url, `flows-media://local?path=${encodeURIComponent(winPath)}`);
  assert.equal(extractMediaPath(url), winPath);
  assert.equal(mediaFileUrl(''), '');
  assert.equal(extractMediaPath('https://local?path=C:/a.mp4'), '');
  assert.equal(extractMediaPath('flows-media://other?path=C:/a.mp4'), '');
  assert.equal(extractMediaPath('not-a-url'), '');
});

test('parseByteRange handles full, bounded, open-ended, suffix, and invalid/416 ranges', () => {
  assert.deepEqual(parseByteRange('', 1000), { hasRange: false, valid: true, status: 200, start: 0, end: 999 });
  assert.deepEqual(parseByteRange(null, 0), { hasRange: false, valid: true, status: 200, start: 0, end: -1 });
  assert.deepEqual(parseByteRange('items=0-5', 1000), { hasRange: false, valid: true, status: 200, start: 0, end: 999 });

  assert.deepEqual(parseByteRange('bytes=0-99', 1000), { hasRange: true, valid: true, status: 206, start: 0, end: 99 });
  assert.deepEqual(parseByteRange('bytes=500-', 1000), { hasRange: true, valid: true, status: 206, start: 500, end: 999 });
  assert.deepEqual(parseByteRange('bytes=900-5000', 1000), { hasRange: true, valid: true, status: 206, start: 900, end: 999 });
  assert.deepEqual(parseByteRange('bytes=-250', 1000), { hasRange: true, valid: true, status: 206, start: 750, end: 999 });
  assert.deepEqual(parseByteRange('bytes=-5000', 1000), { hasRange: true, valid: true, status: 206, start: 0, end: 999 });

  for (const bad of ['bytes=1000-1005', 'bytes=500-100', 'bytes=-0', 'bytes=0-1,2-3', 'bytes=abc-def', 'bytes=']) {
    assert.equal(parseByteRange(bad, 1000).status, 416, `expected 416 for ${bad}`);
    assert.equal(parseByteRange(bad, 1000).valid, false);
  }
  assert.equal(parseByteRange('bytes=0-0', 0).status, 416);
});

test('hasTraversalSegment detects parent directory segments across Windows and POSIX separators', () => {
  assert.equal(hasTraversalSegment('D:\\proj\\..\\secret.mp4'), true);
  assert.equal(hasTraversalSegment('/tmp/../secret.mp4'), true);
  assert.equal(hasTraversalSegment('..'), true);
  assert.equal(hasTraversalSegment('D:\\proj\\takes\\take..01.mp4'), false);
});

test('resolveMediaRequest streams 200/206/416 and blocks UNC, traversal, outside roots, and unsupported extensions', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'media-stream-'));
  try {
    const allowedRoot = path.join(dir, 'project');
    const outsideRoot = path.join(dir, 'outside');
    await mkdir(path.join(allowedRoot, 'takes'), { recursive: true });
    await mkdir(outsideRoot, { recursive: true });

    const sampleBytes = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');
    const mp4Path = path.join(allowedRoot, 'takes', 'clip.mp4');
    const txtPath = path.join(allowedRoot, 'takes', 'notes.txt');
    const outsideMp4 = path.join(outsideRoot, 'secret.mp4');
    await writeFile(mp4Path, sampleBytes);
    await writeFile(txtPath, 'not media');
    await writeFile(outsideMp4, sampleBytes);

    // 200 full
    const full = await resolveMediaRequest({ url: mediaFileUrl(mp4Path), allowedRoots: [allowedRoot] });
    assert.equal(full.status, 200);
    assert.equal(full.start, 0);
    assert.equal(full.end, sampleBytes.length - 1);
    assert.equal(full.size, sampleBytes.length);
    assert.equal(full.headers['Content-Type'], 'video/mp4');
    assert.equal(full.headers['Accept-Ranges'], 'bytes');
    assert.equal(full.headers['Content-Length'], String(sampleBytes.length));

    // 206 partial
    const partial = await resolveMediaRequest({
      url: mediaFileUrl(mp4Path),
      rangeHeader: 'bytes=10-19',
      allowedRoots: [allowedRoot],
    });
    assert.equal(partial.status, 206);
    assert.equal(partial.start, 10);
    assert.equal(partial.end, 19);
    assert.equal(partial.headers['Content-Range'], `bytes 10-19/${sampleBytes.length}`);
    assert.equal(partial.headers['Content-Length'], '10');
    assert.equal(sampleBytes.subarray(partial.start, partial.end + 1).toString('utf8'), 'abcdefghij');

    // 416 out of range
    const oob = await resolveMediaRequest({
      url: mediaFileUrl(mp4Path),
      rangeHeader: 'bytes=999-1005',
      allowedRoots: [allowedRoot],
    });
    assert.equal(oob.status, 416);
    assert.equal(oob.headers['Content-Range'], `bytes */${sampleBytes.length}`);

    // 404 missing inside allowed root
    const missing = await resolveMediaRequest({
      url: mediaFileUrl(path.join(allowedRoot, 'takes', 'missing.mp4')),
      allowedRoots: [allowedRoot],
    });
    assert.equal(missing.status, 404);

    // 403 security denials
    for (const badPath of [
      '\\\\server\\share\\clip.mp4',
      '//server/share/clip.mp4',
      '/\\server/share/clip.mp4',
      '\\\\?\\UNC\\server\\share\\clip.mp4',
      `${allowedRoot}\\takes\\..\\..\\outside\\secret.mp4`,
      outsideMp4,
      txtPath,
      'takes/clip.mp4',
      `${mp4Path}\0.mp4`,
    ]) {
      const denied = await resolveMediaRequest({
        url: mediaFileUrl(badPath),
        allowedRoots: [allowedRoot],
      });
      assert.equal(denied.status, 403, `expected 403 for ${badPath}`);
    }

    // Empty allowedRoots -> 403
    const noRoots = await resolveMediaRequest({ url: mediaFileUrl(mp4Path), allowedRoots: [] });
    assert.equal(noRoots.status, 403);

    // Symlink escape -> 403 (skip only if OS denies symlink creation without privilege)
    const linkPath = path.join(allowedRoot, 'takes', 'escape.mp4');
    let linked = false;
    try {
      await symlink(outsideMp4, linkPath, 'file');
      linked = true;
    } catch {
      linked = false;
    }
    if (linked) {
      const symDenied = await resolveMediaRequest({ url: mediaFileUrl(linkPath), allowedRoots: [allowedRoot] });
      assert.equal(symDenied.status, 403);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
