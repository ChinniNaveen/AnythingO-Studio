import test from 'node:test';
import assert from 'node:assert/strict';
import { toneLock, toneShift } from '../electron/colour-lock.mjs';

const W = 160; const H = 96;
const picture = (paint) => { const data = new Uint8Array(W * H * 4); for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const [r, g, b] = paint(x, y); const i = (y * W + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; } return data; };
const at = (data, x, y) => { const i = (y * W + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
const box = (x, y) => x >= 60 && x < 100 && y >= 40 && y < 80;
const WALL = [150, 150, 150];

test('a brighter edit goes back to the first frame\'s light', () => {
  const first = picture(() => WALL); const edit = picture(() => WALL.map((v) => v + 15));
  assert.deepEqual(at(toneLock(first, edit, W, H), 10, 10), WALL);
});

test('what really changed keeps its own colour, and only shares the overall shift', () => {
  const first = picture((x, y) => (box(x, y) ? [20, 40, 200] : WALL));
  const edit = picture((x, y) => (box(x, y) ? [200, 180, 60] : WALL.map((v) => v + 10)));
  const out = toneLock(first, edit, W, H);
  assert.deepEqual(at(out, 10, 10), WALL);
  assert.deepEqual(at(out, 80, 60), [190, 170, 50], 'the new sleeve is not repainted with the old blue');
});

test('alpha is untouched, and values stay in range', () => {
  const first = picture(() => [0, 0, 0]); const edit = picture(() => [20, 20, 20]);
  const out = toneLock(first, edit, W, H);
  assert.equal(out[3], 255); assert.equal(out[0], 0);
});

test('a big change of light is left alone, as is anything that cannot be compared', () => {
  assert.equal(toneLock(picture(() => [20, 20, 20]), picture(() => [200, 200, 200]), W, H), null);
  assert.equal(toneLock(new Uint8Array(8), new Uint8Array(4), 2, 1), null);
  assert.equal(toneLock(new Uint8Array(8), new Uint8Array(8), 3, 3), null);
});

test('matching pictures come back the same', () => {
  const first = picture((x, y) => [x % 256, y * 2, (x + y) % 256]);
  assert.deepEqual(toneLock(first, new Uint8Array(first), W, H), first);
  assert.equal(toneShift(first, first, W, H, 0), 0);
});
