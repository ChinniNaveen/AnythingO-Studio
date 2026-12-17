// Edit tab playback and takes (the editor could not play the cut, and a clip could not be swapped for another take).
import test from 'node:test';
import assert from 'node:assert/strict';
import { edit, newCut } from '../src/cut-model.mjs';
import { fitStyle, mediaVolume, outdatedTakes, playAt, playFrom, playStep, shotOfClip, sourceTime, swapTakeCommand } from '../src/cut-preview.mjs';

const media = { '/f/a.mp4': { seconds: 5, video: true, audio: true }, '/f/b.mp4': { seconds: 6, video: true, audio: true }, '/f/b2.mp4': { seconds: 3, video: true, audio: true }, '/f/song.mp3': { seconds: 20, video: false, audio: true } };
const made = () => edit(newCut(), { command: 'batch', commands: [
  { command: 'addSequence', clips: [{ path: '/f/a.mp4', in: 1, length: 4 }, { path: '/f/b.mp4', speed: 2, length: 3 }] },
  { command: 'addItem', lane: 'sound', start: 0, path: '/f/song.mp3', volume: 3 },
  { command: 'addItem', lane: 'title', start: 2, length: 3, text: 'Sky' },
] }, { media }).cut;

test('playback shows the clip under the playhead at the right point of its own file, with the sounds and titles then', () => {
  const cut = made();
  const at1 = playAt(cut, 1);
  assert.equal(at1.video.path, '/f/a.mp4');
  assert.equal(sourceTime(at1.video, 1), 2, 'a clip starting 1 s into its file is 2 s in after 1 s');
  assert.equal(at1.sounds.length, 1); assert.equal(at1.texts.length, 0);
  const at5 = playAt(cut, 5);
  assert.equal(at5.video.path, '/f/b.mp4');
  assert.equal(sourceTime(at5.video, 5), 2, 'at speed 2, 1 s on the timeline is 2 s of the file');
  assert.equal(at5.texts.map((t) => t.text).join(), '', 'the title ended at 5 s');
  assert.deepEqual(playAt(cut, 3).texts.map((t) => [t.lane, t.text]), [['title', 'Sky']]);
  assert.equal(playAt(cut, 30).video, null);
  assert.equal(mediaVolume(at1.sounds[0]), 1, 'louder than recorded plays at full volume in the preview');
});

test('the play clock stops at the end, and Play at the end starts again from the beginning', () => {
  assert.deepEqual(playStep(2, 0.5, 7), { time: 2.5, ended: false });
  assert.deepEqual(playStep(6.9, 0.5, 7), { time: 7, ended: true });
  assert.equal(playFrom(7, 7), 0);
  assert.equal(playFrom(3, 7), 3);
});

test('a clip can be swapped for another take of its shot in the same place, and a newer chosen take is found', () => {
  const cut = made();
  const shots = [{ number: '1.1', chosen: '/f/a.mp4', picked: true, takes: [{ file: '/f/a.mp4' }] }, { number: '1.2', chosen: '/F/b2.mp4', picked: true, takes: [{ file: '/f/b2.mp4' }, { file: '/f/b.mp4' }] }];
  const clip = { ...cut.lanes[0].items[1], lane: 'video' };
  assert.equal(shotOfClip(shots, clip.path).number, '1.2');
  const old = outdatedTakes(cut, shots);
  assert.deepEqual(old.map((o) => [o.shot.number, o.item.id, o.file]), [['1.2', clip.id, '/F/b2.mp4']]);
  assert.throws(() => edit(cut, swapTakeCommand(clip, '/f/b2.mp4'), { media }), /only 3 s long/, 'the old length does not fit the shorter take');
  const swapped = edit(cut, swapTakeCommand(clip, '/f/b2.mp4', { keepLength: false }), { media }).cut;
  const item = swapped.lanes[0].items.find((i) => i.id === clip.id);
  assert.deepEqual([item.path, item.start, item.speed, item.in], ['/f/b2.mp4', 4, 2, 0]);
  assert.equal(outdatedTakes(swapped, [{ ...shots[1], chosen: '/f/b2.mp4' }]).length, 0);
});

// #151: the next clip is loaded before the playhead reaches it (no black blink at a cut), and a cut that is not the
// film's shape is noticed.
test('nextVideo is the clip that starts after the playhead, and cutShape names a cut\'s shape', async () => {
  const { nextVideo, cutShape } = await import('../src/cut-preview.mjs');
  const cut = made();
  assert.equal(nextVideo(cut, 1).path, '/f/b.mp4');
  assert.equal(nextVideo(cut, 5), null, 'nothing after the last clip');
  assert.equal(cutShape(cut), 'wide');
  assert.equal(cutShape({ size: { w: 1080, h: 1920 } }), 'tall');
});

// #152: transitions show while playing, Loop goes round, and L twice plays at double speed.
test('playLayers shows a dissolve over the clip under it and a fade from the background', async () => {
  const { playLayers } = await import('../src/cut-preview.mjs');
  const media2 = { '/f/a.mp4': { seconds: 10, video: true, audio: true }, '/f/b.mp4': { seconds: 10, video: true, audio: true } };
  const cut = edit(newCut(), { command: 'addSequence', clips: [{ path: '/f/a.mp4', length: 5 }, { path: '/f/b.mp4', length: 5 }], transition: { kind: 'dissolve', length: 2 } }, { media: media2 }).cut;
  const [a, b] = cut.lanes[0].items;
  assert.deepEqual(playLayers(cut, 1).map((l) => [l.item.id, l.opacity]), [[a.id, 1]]);
  const mid = playLayers(cut, b.start + 1);
  assert.deepEqual(mid.map((l) => [l.item.id, l.opacity]), [[a.id, 1], [b.id, 0.5]], 'half way through the dissolve both show');
  assert.equal(mid[0].fadingOut, 0.5, 'the clip underneath fades its sound out');
  assert.deepEqual(playLayers(cut, b.start + 2.5).map((l) => [l.item.id, l.opacity]), [[b.id, 1]]);
  const faded = edit(cut, { command: 'setTransition', id: b.id, kind: 'fade', length: 2 }, {}).cut;
  assert.deepEqual(playLayers(faded, b.start + 1).map((l) => [l.item.id, l.opacity]), [[b.id, 0.5]], 'a fade comes up from the background, nothing under it');
  assert.deepEqual(playLayers(cut, 99), []);
});

test('playTick stops at the end, goes round with Loop, and runs at double speed', async () => {
  const { playTick, loopRange } = await import('../src/cut-preview.mjs');
  const range = loopRange(10, null);
  assert.deepEqual(range, { from: 0, to: 10 });
  assert.deepEqual(playTick(9, 2, { range }), { time: 10, ended: true });
  assert.deepEqual(playTick(9, 2, { range, loop: true }), { time: 1, ended: false });
  assert.deepEqual(playTick(2, 1, { range, rate: 2 }), { time: 4, ended: false });
  const one = loopRange(10, { start: 3, length: 2 });
  assert.deepEqual(one, { from: 3, to: 5 });
  assert.deepEqual(playTick(4.5, 1, { range: one, loop: true }), { time: 3.5, ended: false });
});

// #242: Play draws a filled or moved clip where cut_frame and the export put it (the same fitRect).
test('Play places a fill or a push-in with the same layout as the export, and leaves bars to the stylesheet', () => {
  const frame = { w: 1080, h: 1920 }; const wide = { w: 1280, h: 720 };
  assert.equal(fitStyle({ start: 0, length: 3 }, wide, frame, 1), undefined, 'bars: object-fit contain, as before');
  assert.equal(fitStyle({ start: 0, length: 3, fit: { mode: 'fill' } }, null, frame, 1), undefined, 'size not known yet');
  const fill = fitStyle({ start: 0, length: 3, fit: { mode: 'fill' } }, wide, frame, 1);
  assert.deepEqual([fill.left, fill.top, fill.width, fill.objectFit], [`${(-1167 / 1080) * 100}%`, '0%', `${(3414 / 1080) * 100}%`, 'fill']);
  const push = { start: 10, length: 4, fit: { mode: 'custom', x: 0.5, y: 0.5, zoom: 1, end: { x: 0.5, y: 0.5, zoom: 2 } } };
  const [early, late] = [fitStyle(push, wide, frame, 10), fitStyle(push, wide, frame, 14)];
  assert.ok(parseFloat(late.width) > parseFloat(early.width) * 1.9, 'twice as close at the end');
});
