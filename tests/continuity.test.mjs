import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previousShot, continuityOf, sharpestFrame, readBlur } from '../src/continuity.mjs';

const shot = (id, number, more = {}) => ({ id, number, start: null, between: [], end: null, picked: null, ...more });

test('a continuing shot finds the shot before by id or by number', () => {
  const a = shot('a', '2.1'); const b = shot('b', '2.2', { continuesFrom: 'a' }); const c = shot('c', '2.3', { continuesFrom: '2.2' });
  const board = { shots: [a, b, c] };
  assert.equal(previousShot(board, b), a);
  assert.equal(previousShot(board, c), b);
  assert.equal(previousShot(board, shot('d', '2.4')), null);
});

test('it waits in plain words while the shot before has no kept clip', () => {
  const a = shot('a', '2.1'); const b = shot('b', '2.2', { continuesFrom: 'a' });
  const s = continuityOf({ shots: [a, b] }, b);
  assert.equal(s.state, 'waiting');
  assert.match(s.words, /Waits for shot 2\.1: make and keep its video first/);
});

test('ready, then using the end of the kept clip, then stale when that shot is made or kept again', () => {
  const a = shot('a', '2.1', { picked: 'C:/f/a-v001.mp4', clipEnd: 'C:/f/a-v001-last.png' });
  const b = shot('b', '2.2', { continuesFrom: 'a' });
  assert.deepEqual([continuityOf({ shots: [a, b] }, b).state, continuityOf({ shots: [a, b] }, b).file], ['ready', 'C:/f/a-v001-last.png']);
  const using = { ...b, start: 'C:/f/a-v001-last.png', continued: { video: 'C:/f/a-v001.mp4', file: 'C:/f/a-v001-last.png' } };
  const u = continuityOf({ shots: [a, using] }, using);
  assert.equal(u.state, 'using');
  assert.equal(u.words, 'Starts from the end of shot 2.1.');
  const remade = { ...a, picked: 'C:/f/a-v002.mp4' };
  const s = continuityOf({ shots: [remade, using] }, using);
  assert.equal(s.state, 'stale');
  assert.match(s.words, /^Start frame is out of date/);
});

test('switched off, or a first frame picked by hand, is left alone', () => {
  const a = shot('a', '2.1', { picked: 'a.mp4' });
  assert.equal(continuityOf({ shots: [a] }, shot('b', '2.2', { continuesFrom: 'a', continueOff: true })).state, 'off');
  const hand = shot('b', '2.2', { continuesFrom: 'a', start: 'my-own.png', continued: { video: 'a.mp4', file: 'old.png' } });
  assert.equal(continuityOf({ shots: [a, hand] }, hand).state, 'ready');
  assert.equal(continuityOf({ shots: [a] }, shot('c', '2.3')).state, 'none');
});

test('the last frame is the least blurred of the last 6, not always the very last', () => {
  assert.equal(sharpestFrame([1, 1, 5, 4, 3, 2.5, 2.2, 6]), 6);
  assert.equal(sharpestFrame([0.1, 9, 9, 9, 9, 9, 9]), 6, 'only the last 6 count');
  assert.equal(sharpestFrame([NaN, NaN]), 1);
  assert.equal(sharpestFrame([]), -1);
});

test('blur values are read from ffmpeg metadata output', () => {
  const text = 'frame:0    pts:0       pts_time:0\nlavfi.blur=3.5\nframe:1    pts:1       pts_time:0.04\nlavfi.blur=7.25\nframe:2 pts:2\n';
  const out = readBlur(text);
  assert.deepEqual(out.slice(0, 2), [3.5, 7.25]);
  assert.ok(Number.isNaN(out[2]));
});
