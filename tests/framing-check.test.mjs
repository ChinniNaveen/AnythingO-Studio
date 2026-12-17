import test from 'node:test';
import assert from 'node:assert/strict';
import { framingFrames, LENS_FEELS, fovForMm, mmForFov, lensFeelFor } from '../src/framing-check.mjs';

// Issue #192: the framing check shows the first, middle and last frame of a shot,
// counted the same way as the shot clock (ShotTransport) and the Blender build (blender_scene.py).
test('framing frames are first, middle and last, like the Blender build', () => {
  const frames = framingFrames(4, 12); // 48 frames: 0..47
  assert.deepEqual(frames.map(f => f.label), ['Start', 'Middle', 'End']);
  assert.deepEqual(frames.map(f => f.frame), [0, 23, 47]);
  assert.deepEqual(frames.map(f => f.progress), [0, 23 / 47, 1]);
  assert.ok(Math.abs(frames[2].seconds - 47 / 12) < 1e-9);
  // Blender: end = start + max(1, floor(d*fps + 0.5) - 1); mid = (start + end) // 2
  for (const [duration, fps] of [[1, 12], [2.5, 24], [0.1, 12], [10, 24], [3.3, 12]]) {
    const end = Math.max(1, Math.floor(duration * fps + 0.5) - 1);
    assert.deepEqual(framingFrames(duration, fps).map(f => f.frame), [0, Math.floor(end / 2), end], `${duration}s at ${fps} fps`);
  }
  assert.deepEqual(framingFrames(undefined).map(f => f.frame), [0, 5, 11], 'missing duration counts as 1 s at 12 fps');
});

test('lens feel picks a focal length and the matching vertical field of view', () => {
  assert.deepEqual(LENS_FEELS.map(l => l.id), ['establishing', 'wide', 'story', 'hero', 'close', 'tele']);
  assert.deepEqual(LENS_FEELS.map(l => l.mm), [24, 28, 40, 85, 100, 135]);
  // Blender: lens = sensor_height / (2 tan(fov/2)), with a 24 mm sensor height
  assert.ok(Math.abs(fovForMm(24) - 53.13) < 0.01);
  assert.ok(Math.abs(fovForMm(85) - 16.07) < 0.01);
  for (const mm of [24, 50, 135]) assert.ok(Math.abs(mmForFov(fovForMm(mm)) - mm) < 1e-9);
  for (const feel of LENS_FEELS) {
    const fov = fovForMm(feel.mm);
    assert.ok(fov >= 10 && fov <= 110, `${feel.id} fits the 10-110° camera limit`);
    assert.equal(lensFeelFor(fov)?.id, feel.id);
  }
  assert.equal(lensFeelFor(45), null, 'a field of view between feels shows as Custom');
  assert.equal(lensFeelFor(fovForMm(85) + 0.3)?.id, 'hero', 'small rounding still counts');
});
