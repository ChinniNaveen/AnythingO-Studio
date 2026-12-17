// Real ffmpeg on a made-up clip whose last two frames are blurred: the saved last frame must be, pixel for pixel, one of
// the sharp frames just before them (issue #111). Skipped when no ffmpeg can be found.
import { test } from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { saveLastFrame, lastFrameFile } from '../electron/last-frame.mjs';

const require = createRequire(import.meta.url);
const ffmpeg = (() => {
  try { const p = require('ffmpeg-static'); if (p && existsSync(p)) return p; } catch { /* not installed */ }
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return 'ffmpeg'; } catch { return ''; }
})();
const rgb = (input, extra = []) => execFileSync(ffmpeg, ['-v', 'error', '-i', input, ...extra, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 * 1024 * 1024 });

test('the last frame file sits beside the clip', () => {
  assert.equal(lastFrameFile('D:/Films/x/06-video/2.1-v001-1080p32.mp4'), 'D:/Films/x/06-video/2.1-v001-1080p32-last.png');
});

test('the saved last frame is a sharp end frame of the clip, not the blurred very last one', { skip: !ffmpeg && 'no ffmpeg' }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'last-frame-test-'));
  try {
    const clip = join(folder, 'shot-v001.mp4');
    // 25 frames of a moving test picture; frames 23 and 24 are blurred, like a soft ease-out. Lossless, so pixels compare.
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=1', '-vf', "boxblur=8:enable='gte(n,23)'", '-c:v', 'libx264rgb', '-qp', '0', '-pix_fmt', 'rgb24', clip]);
    const result = await saveLastFrame(clip, { ffmpeg });
    assert.equal(result.file, lastFrameFile(clip));
    assert.ok(existsSync(result.file));
    const saved = rgb(result.file);
    const size = 320 * 180 * 3;
    const all = rgb(clip);
    const frame = (n) => all.subarray(n * size, (n + 1) * size);
    assert.equal(all.length, 25 * size);
    assert.ok(!saved.equals(frame(24)), 'not the blurred last frame');
    const match = [19, 20, 21, 22].find((n) => saved.equals(frame(n)));
    assert.ok(match !== undefined, `the saved frame equals one of the sharp frames 19-22 (blur ${result.blur}, ${result.sharpness})`);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
