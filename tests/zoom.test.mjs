import test from 'node:test';
import assert from 'node:assert/strict';
import { clampPan, fitSize, zoomAt, MAX_ZOOM } from '../src/zoom.mjs';

const sizes = { boxW: 1000, boxH: 600, imgW: 1000, imgH: 560 };

test('zooming keeps the point under the mouse in place', () => {
  const at = { x: 200, y: -100 };
  const next = zoomAt({ scale: 1, x: 0, y: 0 }, 2, at, sizes);
  assert.equal(next.scale, 2);
  // The picture point under the mouse was (200, -100) from the middle; at 2x it must still be under the mouse.
  assert.equal(next.x + 200 * 2, 200);
  assert.deepEqual([next.x, next.y], [-200, 100]);
});

test('zoom stays between fitted and the most, and fitted is centred', () => {
  assert.deepEqual(zoomAt({ scale: 3, x: 50, y: 20 }, 0.5, { x: 10, y: 10 }, sizes), { scale: 1, x: 0, y: 0 });
  assert.equal(zoomAt({ scale: 1, x: 0, y: 0 }, 100, { x: 0, y: 0 }, sizes).scale, MAX_ZOOM);
  assert.equal(zoomAt({ scale: 1, x: 0, y: 0 }, NaN, {}, sizes).scale, 1);
});

test('a zoomed picture cannot be dragged past its edges', () => {
  assert.deepEqual(clampPan({ scale: 2, x: 5000, y: -5000 }, sizes), { x: 500, y: -260 });
  assert.deepEqual(clampPan({ scale: 2, x: 120, y: 40 }, sizes), { x: 120, y: 40 });
  // Smaller than the window in one direction: no moving that way.
  assert.deepEqual(clampPan({ scale: 1.05, x: 30, y: 30 }, sizes), { x: 25, y: 0 });
});

test('the whole picture fits the window when it opens, tall or wide', () => {
  assert.deepEqual(fitSize(1024, 1536, 1074, 546), { w: 364, h: 546 }); // a tall character sheet in a short window
  assert.deepEqual(fitSize(1536, 864, 1074, 546), { w: 970, h: 546 });
  assert.deepEqual(fitSize(1536, 864, 1074, 876), { w: 1074, h: 604 });
  assert.deepEqual(fitSize(400, 300, 1074, 546), { w: 400, h: 300 }); // small pictures aren't blown up
  assert.deepEqual(fitSize(0, 0, 1000, 500), { w: 0, h: 0 });
});
