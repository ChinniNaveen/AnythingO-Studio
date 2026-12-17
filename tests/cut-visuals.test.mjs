// #153: the timeline shows pictures on clips, sound waves, scene marks and a beat grid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cacheName, peaks, stripCount } from '../src/cut-visuals.mjs';
import { beatTimes, clipShots, tempoOf } from '../src/cut-grid.mjs';

test('a clip gets 4 to 24 pictures, and its cache name changes only when the file changes', () => {
  assert.equal(stripCount(1), 4); assert.equal(stripCount(8), 12); assert.equal(stripCount(600), 24);
  const a = cacheName('strip', 'D:\\F\\a.mp4', { size: 10, mtimeMs: 5 });
  assert.equal(a, cacheName('strip', 'd:\\f\\A.mp4', { size: 10, mtimeMs: 5 }), 'Windows paths are the same file in any case');
  assert.notEqual(a, cacheName('strip', 'D:\\F\\a.mp4', { size: 11, mtimeMs: 5 }));
  assert.match(a, /^strip-[0-9a-f]{20}\.jpg$/); assert.match(cacheName('wave', 'x', { size: 1, mtimeMs: 1 }), /\.json$/);
});

test('peaks gives the loudest point of each part, 0 to 1', () => {
  const samples = Int16Array.from([0, 100, -16384, 0, 32767, 0, 0, 0]);
  assert.deepEqual(peaks(samples, 4), [0, 0.5, 1, 0]);
  assert.deepEqual(peaks(new Int16Array(0), 4), []);
});

test('beatTimes puts a beat every 60/bpm seconds and marks every 4th as a bar', () => {
  const beats = beatTimes(120, 0, 2);
  assert.deepEqual(beats.map((b) => b.time), [0, 0.5, 1, 1.5, 2]);
  assert.deepEqual(beats.map((b) => b.bar), [true, false, false, false, true]);
  assert.deepEqual(beatTimes(60, 1.5, 3.2).map((b) => b.time), [2, 3]);
  assert.deepEqual(beatTimes(0, 0, 10), []);
});

test('clipShots finds each clip\'s shot and marks where a scene starts', () => {
  const shots = [{ number: 1, scene: 1, file: '/f/a.mp4', takes: [{ file: '/f/a.mp4' }] }, { number: 2, scene: 1, file: '/f/b.mp4', takes: [] }, { number: 3, scene: 2, file: '/f/c.mp4', takes: [{ file: '/f/c2.mp4' }] }];
  const items = [{ id: 'v1', start: 0, path: '/f/a.mp4' }, { id: 'v2', start: 4, path: '/f/b.mp4' }, { id: 'v3', start: 8, path: '/f/c2.mp4' }, { id: 'v4', start: 12, path: '/f/other.mp4' }];
  const { byClip, marks } = clipShots(items, shots);
  assert.deepEqual(byClip.get('v3'), { number: 3, scene: 2 });
  assert.equal(byClip.has('v4'), false);
  assert.deepEqual(marks, [{ time: 0, scene: '1' }, { time: 8, scene: '2' }]);
  assert.equal(tempoOf([{ file: '/m/song.wav', bpm: 112 }], '/M/song.wav'), 112);
  assert.equal(tempoOf([], '/m/x.wav'), 0);
});
