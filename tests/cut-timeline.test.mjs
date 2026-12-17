import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { addFilesCommand, clock, dragCommand, itemAt, laneForFile, rulerMarks, snap, snapPoints, toPx, toSeconds } from '../src/cut-timeline.mjs';
import { edit, movieCommands, newCut } from '../src/cut-model.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';

const media = { '/f/a.mp4': { seconds: 10, audio: true, video: true }, '/f/b.mp4': { seconds: 6, audio: true, video: true }, '/f/still.png': { seconds: 0, audio: false, video: true, still: true }, '/f/song.mp3': { seconds: 30, audio: true, video: false } };
const twoClips = () => edit(newCut(), { command: 'addSequence', clips: [{ path: '/f/a.mp4', in: 2, length: 4 }, { path: '/f/b.mp4', length: 5 }] }, { media }).cut;

test('time and pixels, the clock and the ruler', () => {
  assert.equal(toPx(2.5, 40), 100);
  assert.equal(toSeconds(100, 40), 2.5);
  assert.equal(clock(0), '0:00.0');
  assert.equal(clock(67.25), '1:07.3');
  const { step, marks } = rulerMarks(20, 40);
  assert.equal(step, 2, 'labels stay at least 70 px apart');
  assert.equal(marks[0], 0);
  assert.ok(marks.at(-1) >= 20);
});

test('a drag becomes one move or trim, snapped to edges and held inside the clip', () => {
  const cut = twoClips();
  const [a, b] = cut.lanes[0].items; // a: 0-4 from 2 s into a 10 s clip; b: 4-9, the whole 6 s clip from 0
  const points = snapPoints(cut, { except: b.id, playhead: 7 });
  assert.deepEqual(points.sort((x, y) => x - y), [0, 4, 7]);
  assert.equal(snap(4.1, points, 0.2), 4);
  assert.equal(snap(5, points, 0.2), 5);

  assert.deepEqual(dragCommand(b, 'move', 1.5), { command: 'move', id: b.id, start: 5.5 });
  assert.deepEqual(dragCommand(b, 'move', -10), { command: 'move', id: b.id, start: 0 }, 'never before 0');
  assert.deepEqual(dragCommand(b, 'move', 2.9, { points, within: 0.2 }), { command: 'move', id: b.id, start: 7 }, 'its start snaps to the playhead');
  assert.equal(dragCommand(b, 'move', 0.05, { points, within: 0.2 }), null, 'snapping back to where it was changes nothing');

  assert.deepEqual(dragCommand(b, 'end', -2), { command: 'trim', id: b.id, length: 3 });
  assert.deepEqual(dragCommand(b, 'end', 5), { command: 'trim', id: b.id, length: 6 }, 'b is only 6 s long, so it stops at 6');
  assert.deepEqual(dragCommand(a, 'end', 100), { command: 'trim', id: a.id, length: 8 }, 'a starts 2 s in, so 8 s is left');
  assert.deepEqual(dragCommand(b, 'end', -100), { command: 'trim', id: b.id, length: 0.04 }, 'at least one frame stays');

  assert.deepEqual(dragCommand(a, 'start', 1), { command: 'trim', id: a.id, start: 1, length: 3, in: 3 }, 'the left edge moves further into the clip');
  assert.deepEqual(dragCommand(b, 'start', -1), null, 'b already starts at the start of its clip');
  const later = edit(cut, { command: 'move', id: b.id, start: 6 }).cut.lanes[0].items[1];
  assert.deepEqual(dragCommand(a, 'start', -5), null, 'a cannot start before 0 on the timeline');
  assert.deepEqual(dragCommand(later, 'start', -3), null, 'b has no clip before its in point');

  // Every command a drag makes is one the cut takes.
  for (const command of [dragCommand(a, 'end', 100), dragCommand(b, 'end', 5), dragCommand(a, 'start', 1), dragCommand(b, 'move', 2.9, { points, within: 0.2 })]) {
    assert.doesNotThrow(() => edit(cut, command), JSON.stringify(command));
  }
  assert.equal(itemAt(cut.lanes[0], 4.5).id, b.id);
  assert.equal(itemAt(cut.lanes[0], 20), null);
});

test('text and pictures trim freely from the left; a title can grow without end', () => {
  let cut = edit(newCut(), { command: 'addItem', lane: 'title', start: 2, length: 3, text: 'Hi' }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 0, length: 4, path: '/f/still.png' }, { media }).cut;
  const title = cut.lanes.find((l) => l.id === 'title').items[0];
  const still = cut.lanes[0].items[0];
  assert.deepEqual(dragCommand(title, 'start', -1), { command: 'trim', id: title.id, start: 1, length: 4 });
  assert.deepEqual(dragCommand(title, 'end', 50), { command: 'trim', id: title.id, length: 53 });
  assert.deepEqual(dragCommand(still, 'end', 26), { command: 'trim', id: still.id, length: 30 });
  assert.doesNotThrow(() => edit(cut, dragCommand(still, 'end', 26)));
});

test('dropped or picked files go on the lane that fits them', () => {
  assert.equal(laneForFile('D:\\x\\a.MP4'), 'video');
  assert.equal(laneForFile('a.png'), 'video');
  assert.equal(laneForFile('a.wav'), 'sound');
  assert.equal(laneForFile('notes.txt'), '');
  // #270: the commands name no lane (Studio picks it from the file), so the check is where the files end up.
  assert.deepEqual(addFilesCommand(['/f/a.mp4'], 3), { command: 'addSequence', start: 3, clips: [{ path: '/f/a.mp4' }] });
  const both = addFilesCommand(['/f/a.mp4', '/f/song.mp3', 'x.txt', '/f/still.png'], 0);
  assert.equal(both.command, 'batch');
  const cut = edit(newCut(), both, { media }).cut;
  const laneOfPath = (p) => cut.lanes.find((l) => l.items.some((i) => i.path === p))?.id;
  assert.deepEqual(['/f/a.mp4', '/f/still.png', '/f/song.mp3'].map(laneOfPath), ['video', 'video', 'sound']);
  assert.equal(addFilesCommand(['x.txt'], 0), null);
});

test('a saved .movie.json assembly becomes a cut with the same order, trims and sound times', () => {
  const movie = { version: 1, name: 'Old', clips: [
    { id: 'a', path: '/f/a.mp4', name: 'a', kind: 'video', durationMs: 10000, inMs: 1000, outMs: 5000, startMs: 0, volume: 0.5 },
    { id: 's', path: '/f/song.mp3', name: 's', kind: 'audio', durationMs: 30000, inMs: 0, outMs: 8000, startMs: 2000, volume: 1 },
    { id: 'p', path: '/f/still.png', name: 'p', kind: 'image', durationMs: 0, inMs: 0, outMs: 3000, startMs: 0, volume: 1 },
    { id: 'b', path: '/f/b.mp4', name: 'b', kind: 'video', durationMs: 6000, inMs: 0, outMs: 6000, startMs: 0, volume: 1 },
  ] };
  const cut = edit(newCut(), { command: 'batch', commands: movieCommands(movie) }, { media }).cut;
  assert.deepEqual(cut.lanes[0].items.map((i) => [i.path, i.start, i.length, i.in ?? null]), [['/f/a.mp4', 0, 4, 1], ['/f/still.png', 4, 3, 0], ['/f/b.mp4', 7, 6, 0]]);
  assert.equal(cut.lanes[0].items[0].volume, 0.5);
  assert.deepEqual(cut.lanes.find((l) => l.id === 'sound').items.map((i) => [i.start, i.length]), [[2, 8]]);
  assert.deepEqual(movieCommands({ clips: [] }), []);
});

test('the Editor tab may use any file the person picks; an agent still may not, and no film means the default folder', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-screen-'));
  try {
    const film = path.join(base, 'Film'); const cuts = path.join(base, 'Cuts'); const elsewhere = path.join(base, 'Downloads', 'song.mp3');
    await mkdir(film, { recursive: true }); await mkdir(path.dirname(elsewhere), { recursive: true });
    const clip = path.join(film, 'a.mp4'); await writeFile(clip, ''); await writeFile(elsewhere, '');
    let open = film;
    const board = { name: 'Bridge', shots: [{ number: '1.1', title: 'Arrival', picked: '', takes: [{ file: clip }] }, { number: '1.2', picked: '', takes: [] }] };
    const tools = createCutTools({ filmRoot: () => open, defaultFolder: () => cuts, extraRoots: async () => [], info: async (f) => ({ seconds: 5, audio: true, video: !f.endsWith('.mp3') }), ffmpeg: async () => {}, fontFile: () => 'f', readBoard: async () => board });
    const shots = await tools.person('cut_film', {});
    assert.deepEqual(shots.shots.map((s) => [s.number, s.file, s.picked]), [['1.1', clip, false]], 'shots with a clip, the first take when none is chosen');
    assert.deepEqual([shots.shots[0].chosen, shots.shots[0].takes], ['', [{ file: clip, name: 'a.mp4' }]], 'each shot lists its takes for the Take picker');
    assert.deepEqual(shots.media, [], 'no media folder, no media');
    await mkdir(path.join(film, 'media'), { recursive: true });
    for (const name of ['b 10.mp4', 'b 2.mp4', 'voice.wav', 'notes.txt', '.hidden.mp4', 'big.part.mp4']) await writeFile(path.join(film, 'media', name), '');
    assert.deepEqual((await tools.person('cut_film', {})).media.map((f) => path.basename(f)), ['b 2.mp4', 'b 10.mp4', 'voice.wav'], 'footage brought into the film is listed, in number order, without other files or half-copied ones');
    const made = await tools.person('cut_new', { name: 'Bridge' });
    await assert.rejects(tools.run('cut_edit', { cut: 'Bridge', edit: { command: 'addItem', lane: 'sound', start: 0, path: elsewhere } }), /outside the folders/);
    await tools.person('cut_edit', { cut: made.file, edit: { command: 'addItem', lane: 'sound', start: 0, path: elsewhere } });
    const got = await tools.person('cut_get', { cut: made.file });
    assert.equal(got.data.lanes.find((l) => l.id === 'sound').items[0].path, elsewhere);
    assert.ok(got.changed > 0);
    assert.equal((await tools.person('cut_changed', { cut: made.file })).changed, got.changed);
    assert.equal((await tools.run('cut_read', { cut: 'Bridge' })).total, 5, 'the agent reads what the person made');
    assert.equal(tools.names.includes('cut_get'), false, 'the screen-only tools are not agent tools');
    await assert.rejects(tools.run('cut_get', { cut: 'Bridge' }), /no tool called cut_get/);
    open = '';
    const loose = await tools.person('cut_new', { name: 'loose' });
    assert.equal(path.dirname(loose.file), cuts, 'with no film open, cuts go to the default folder');
    assert.equal((await tools.run('cut_list', {})).cuts.length, 1);
  } finally { await rm(base, { recursive: true, force: true }); }
});
