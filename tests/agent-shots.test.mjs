// 16 Nov 2026: plugin tools that change shots while Studio is open (electron/agent-shots.mjs), and the board's notes
// saving only what changed (mergeBoardNotes), so notes written on disk while Studio is open are no longer lost.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFilmBoard, saveBoardNotes, mergeBoardNotes, updateFilmDetails } from '../electron/film-board.mjs';
import { setShotFrames, setShotNote, addShot, removeShot, setCharacterSheet, setPlacePicture } from '../electron/agent-shots.mjs';
import { isEditOnly } from '../src/edit-only.mjs';
import { filmPlanProblems } from '../src/plan-check.mjs';

async function film() {
  const root = await mkdtemp(join(tmpdir(), 'agent-shots-'));
  const w = async (p, text = 'x') => { await mkdir(join(root, p, '..'), { recursive: true }); await writeFile(join(root, p), text); };
  const card = (n, t) => `SHOT: ${n} — ${t}\nCHARACTERS: Meera\nACTION: ${t}\nCAMERA: wide\nDURATION: 5\n`;
  await w('01-story/bible.json', JSON.stringify({ characters: { meera: { name: 'Meera' } } }));
  await w('01-story/shots/scene-03/3.1.md', card('3.1', 'Lecture'));
  await w('01-story/shots/scene-03/3.2.md', card('3.2', 'Glance'));
  await w('01-story/shots/scene-03/3.3.md', card('3.3', 'Pen'));
  return { root, w };
}
const notesOf = async (root) => JSON.parse(await readFile(join(root, 'flows-board.json'), 'utf8'));

test('the board saves only what changed, so a note written on disk while Studio is open is kept', async () => {
  const { root } = await film();
  await saveBoardNotes(root, { shots: { 'scene-3-1': { mark: 'OK', note: 'old' } } });
  // Someone (the plugin, or a person in a text editor) writes a note for 3.2 while Studio has the board open.
  const disk = await notesOf(root); disk.shots['scene-3-2'] = { note: 'written on disk' };
  await writeFile(join(root, 'flows-board.json'), JSON.stringify(disk));
  // Studio's board then saves its own change to 3.1 only.
  await mergeBoardNotes(root, { shots: { 'scene-3-1': { note: 'new' } } });
  const after = await notesOf(root);
  assert.deepEqual(after.shots['scene-3-2'], { note: 'written on disk' }, 'the disk note survives');
  assert.deepEqual(after.shots['scene-3-1'], { mark: 'OK', note: 'new' }, 'only the note changed; the mark stayed');
  await mergeBoardNotes(root, { shots: { 'scene-3-1': { mark: '' } } });
  assert.deepEqual((await notesOf(root)).shots['scene-3-1'], { note: 'new' }, '"" clears a field');
  const prev = JSON.parse(await readFile(join(root, 'flows-board.prev.json'), 'utf8'));
  assert.equal(prev.shots['scene-3-1'].mark, 'OK', 'the previous copy is kept');
  assert.ok(!(await readdir(root)).some((f) => f.endsWith('.tmp')), 'no temp file is left');
});

test('saves at the same moment never lose each other', async () => {
  const { root } = await film();
  await Promise.all(Array.from({ length: 12 }, (_, i) => mergeBoardNotes(root, { shots: { [`s${i}`]: { note: `n${i}` } } })));
  assert.equal(Object.keys((await notesOf(root)).shots).length, 12);
});

test('set_shot_note sets a note and a CUT mark; a cut shot is never made', async () => {
  const { root } = await film();
  await setShotNote(root, { shot: '3.2', note: 'first' });
  await setShotNote(root, { shot: '3.2', note: 'second', append: true, mark: 'CUT' });
  const board = await readFilmBoard(root);
  const cut = board.shots.find((s) => s.id === 'scene-3-2');
  assert.equal(cut.note, 'first\nsecond'); assert.equal(cut.mark, 'CUT');
  assert.equal(isEditOnly(cut), true, 'CUT is treated like an edit-only shot: never drawn, rendered, checked or joined');
  assert.ok(!filmPlanProblems(board).some((r) => r.id === 'scene-3-2'));
  await setShotNote(root, { scene: '3', note: 'Scene note' });
  assert.equal((await notesOf(root)).scenes['3'].note, 'Scene note');
  await assert.rejects(setShotNote(root, { shot: '3.2', mark: 'NOPE' }), /mark must be one of/);
  await assert.rejects(setShotNote(root, { shot: '9.9', note: 'x' }), /could not be found/);
});

test('set_shot_frames copies an outside picture into 03-stills and sets the start and end frames', async () => {
  const { root } = await film();
  const outside = await mkdtemp(join(tmpdir(), 'gpt-'));
  await writeFile(join(outside, '3.3-gpt-v001.png'), 'png');
  await writeFile(join(root, 'end.png'), 'png');
  const r = await setShotFrames(root, { id: 'scene-3-3', start: join(outside, '3.3-gpt-v001.png'), end: join(root, 'end.png') });
  assert.equal(r.start, join(root, '03-stills', 'scenes', 'scene-03', '3.3-gpt-v001.png'), 'copied in beside the scene stills');
  assert.equal(r.end, join(root, 'end.png'), 'a file already in the film folder is used where it is');
  const details = JSON.parse(await readFile(join(root, 'flows-film-details.json'), 'utf8'));
  assert.deepEqual(details.shotFrames['scene-3-3'], { start: r.start, end: r.end });
  const shot = (await readFilmBoard(root)).shots.find((s) => s.id === 'scene-3-3');
  assert.equal(shot.start, r.start); assert.equal(shot.end, r.end);
  // Again: the copy never overwrites the first one.
  const again = await setShotFrames(root, { shot: '3.3', start: join(outside, '3.3-gpt-v001.png') });
  assert.match(again.start, /3\.3-gpt-v001-2\.png$/);
  await setShotFrames(root, { shot: '3.3', end: '' });
  assert.equal((await readFilmBoard(root)).shots.find((s) => s.id === 'scene-3-3').end, null, '"" takes the end frame off');
  await assert.rejects(setShotFrames(root, { shot: '3.3', start: join(outside, 'missing.png') }), /could not be found/);
  await assert.rejects(setShotFrames(root, { shot: '3.3', start: 'relative.png' }), /full path/);
  await assert.rejects(setShotFrames(root, { shot: '3.3' }), /Give start, end or both/);
});

test('set_shot_frames keeps a details change made at the same time', async () => {
  const { root } = await film();
  await writeFile(join(root, 'a.png'), 'png');
  await Promise.all([setShotFrames(root, { shot: '3.1', start: join(root, 'a.png') }), updateFilmDetails(root, { shotDetails: { id: 'scene-3-2', action: 'changed' } })]);
  const details = JSON.parse(await readFile(join(root, 'flows-film-details.json'), 'utf8'));
  assert.equal(details.shotFrames['scene-3-1'].start, join(root, 'a.png'));
  assert.equal(details.shotDetails['scene-3-2'].action, 'changed');
});

test('add_shot puts a new shot after a given shot, remove_shot hides one and keeps the numbers', async () => {
  const { root } = await film();
  const made = await addShot(root, { scene: '3', title: 'Street insert', action: 'Rain on the street', dialogue: 'Meera: "Keep it safe for me."', after: '3.1' });
  assert.equal(made.shot, '3.2');
  assert.deepEqual(made.scene_order, ['3.1 Lecture', '3.2 Street insert', '3.3 Glance', '3.4 Pen']);
  const shot = (await readFilmBoard(root)).shots.find((s) => s.id === made.id);
  assert.equal(shot.action, 'Rain on the street'); assert.deepEqual(shot.lines.map((l) => l.speaker), ['Meera']);
  const end = await addShot(root, { scene: '3', title: 'Tail' });
  assert.equal(end.shot, '3.5');
  await removeShot(root, { id: 'scene-3-2' });
  const board = await readFilmBoard(root);
  assert.deepEqual(board.shots.map((s) => `${s.number} ${s.title}`), ['3.1 Lecture', '3.2 Street insert', '3.4 Pen', '3.5 Tail'], 'hidden shot keeps its place in the numbering');
  await assert.rejects(addShot(root, { scene: '9', title: 'x' }), /no scene 9/);
  await assert.rejects(addShot(root, { scene: '3' }), /title/);
});

test('set_shot_frames clears stale end frame when start is replaced unless keep_end is true', async () => {
  const { root } = await film();
  const outside = await mkdtemp(join(tmpdir(), 'agent-shots-'));
  const start1 = join(outside, 's1.png'); const end1 = join(outside, 'e1.png'); const start2 = join(outside, 's2.png');
  await writeFile(start1, 's1'); await writeFile(end1, 'e1'); await writeFile(start2, 's2');

  await setShotFrames(root, { shot: '3.1', start: start1, end: end1 });
  let s = (await readFilmBoard(root)).shots.find((x) => x.number === '3.1');
  assert.ok(s.start && s.end);

  const kept = await setShotFrames(root, { shot: '3.1', start: start2, keep_end: true });
  assert.equal(kept.cleared_stale_end, undefined);
  s = (await readFilmBoard(root)).shots.find((x) => x.number === '3.1');
  assert.ok(s.end, 'keep_end preserved end frame');

  const cleared = await setShotFrames(root, { shot: '3.1', start: start1 });
  assert.equal(cleared.cleared_stale_end, true);
  s = (await readFilmBoard(root)).shots.find((x) => x.number === '3.1');
  assert.equal(s.end, null, 'leftover stale end frame auto-cleared when replacing start');
});

test('set_character_sheet and set_place_picture copy and attach cast/place images into the film', async () => {
  const { root, w } = await film();
  await w('01-story/shots/scene-03/3.1.md', 'SHOT: 3.1 — Lecture\nCHARACTERS: Meera\nLOCATION: Lecture Room\nACTION: Lecture\nCAMERA: wide\nDURATION: 5\n');
  await w('01-story/bible.json', JSON.stringify({
    characters: { meera: { name: 'Meera' } },
    locations: { room: { name: 'Lecture Room' } },
  }));
  const outside = await mkdtemp(join(tmpdir(), 'agent-shots-'));
  const sheet = join(outside, 'meera-sheet.png'); const place = join(outside, 'room.png');
  await writeFile(sheet, 'meera'); await writeFile(place, 'room');

  const cRes = await setCharacterSheet(root, { character: 'Meera', path: sheet }, { portable: true });
  assert.equal(cRes.saved, true);
  assert.equal(cRes.copied, true);
  assert.match(cRes.path, /03-stills[\\/]from-flows/);

  const pRes = await setPlacePicture(root, { place: 'Lecture Room', path: place }, { portable: true });
  assert.equal(pRes.saved, true);
  assert.equal(pRes.copied, true);

  const board = await readFilmBoard(root);
  assert.ok(board.cast.find((c) => c.name === 'Meera').image);
  assert.ok(board.sets.find((s) => s.name === 'Lecture Room').image);
  assert.ok(board.scenes.find((sc) => sc.scene === '3').pictures.length >= 1);

  await assert.rejects(setCharacterSheet(root, { character: 'Nobody', path: sheet }), /No character called Nobody/);
  await assert.rejects(setPlacePicture(root, { place: 'Nowhere', path: place }), /No place or scene called Nowhere/);
});
