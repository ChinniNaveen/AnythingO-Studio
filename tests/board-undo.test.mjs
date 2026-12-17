// #132: undo and redo on the Films storyboard.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { diffJson, applyChanges, createBoardUndo, changeLabel, typingIn } from '../src/board-undo.mjs';

test('an edit is the list of places it changed, and can be put back either way', () => {
  const before = { shots: { '1.1': { title: 'Dawn', note: 'x' } }, order: ['1.1', '1.2'], keep: 1 };
  const after = { shots: { '1.1': { title: 'Sunrise' }, '1.3': { title: 'New' } }, order: ['1.2', '1.1'], keep: 1 };
  const changes = diffJson(before, after);
  assert.deepEqual(changes.map((c) => c.path.join('.')).sort(), ['order', 'shots.1.1.note', 'shots.1.1.title', 'shots.1.3']);
  assert.deepEqual(applyChanges(after, changes, 'before'), before);
  assert.deepEqual(applyChanges(before, changes, 'after'), after);
});

test('undo keeps what a run wrote after the edit (frames, checks)', () => {
  const before = { shots: { '1.1': { title: 'Dawn' } } };
  const after = { shots: { '1.1': { title: 'Sunrise' } } };
  const now = { shots: { '1.1': { title: 'Sunrise' } }, shotFrames: { '1.1': { frame1: 'f1.png' } } };
  const undone = applyChanges(now, diffJson(before, after), 'before');
  assert.deepEqual(undone, { shots: { '1.1': { title: 'Dawn' } }, shotFrames: { '1.1': { frame1: 'f1.png' } } });
});

test('undo, redo, a new edit clears redo, and another film starts a new history', () => {
  const undo = createBoardUndo();
  assert.equal(undo.record('A', { a: 1 }, { a: 1 }), false, 'nothing changed: nothing kept');
  undo.record('A', { a: 1 }, { a: 2 }, 'a shot change');
  undo.record('A', { a: 2 }, { a: 3 }, 'moving a shot');
  assert.deepEqual(undo.state('A'), { undo: 2, redo: 0, undoLabel: 'moving a shot', redoLabel: '' });
  assert.deepEqual(undo.undo('A').changes, [{ path: ['a'], before: 2, after: 3 }]);
  assert.equal(undo.state('A').redo, 1);
  assert.ok(undo.redo('A'));
  undo.undo('A');
  undo.record('A', { a: 2 }, { a: 9 });
  assert.equal(undo.state('A').redo, 0, 'a new edit ends redo');
  assert.equal(undo.undo('B'), null, 'another film has no history');
  assert.deepEqual(undo.state('A'), { undo: 0, redo: 0, undoLabel: '', redoLabel: '' }, 'and opening it emptied A');
});

test('a failed undo goes back on the list', () => {
  const undo = createBoardUndo();
  undo.record('A', { a: 1 }, { a: 2 });
  const step = undo.undo('A');
  undo.putBack('A', step, true);
  assert.equal(undo.state('A').undo, 1);
  assert.equal(undo.state('A').redo, 0);
});

test('labels and text fields', () => {
  assert.equal(changeLabel({ moveShot: {} }), 'moving a shot');
  assert.equal(changeLabel({ removeShot: '1.1' }), 'removing a shot');
  assert.equal(changeLabel({ shotDetails: {} }), 'a shot change');
  assert.equal(typingIn({ tagName: 'TEXTAREA' }), true);
  assert.equal(typingIn({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(typingIn({ tagName: 'BUTTON' }), false);
});

test('a tracked card edit on a real film can be undone without losing what a run wrote meanwhile', async () => {
  const { writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { updateFilmDetails, patchFilmDetails, readFilmBoard } = await import('../electron/film-board.mjs');
  const root = await mkdtemp(join(tmpdir(), 'undo-132-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], cast: [], shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Dawn', lines: [] }, { id: '1.2', number: '1.2', scene: '1', title: 'Noon', lines: [] }] }));
  const history = createBoardUndo();
  await updateFilmDetails(root, { shotTitle: { id: '1.1', title: 'Sunrise' } }, { track: (b, a) => history.record(root, b, a, 'a shot change') });
  assert.equal((await readFilmBoard(root)).shots.find((s) => s.id === '1.1').title, 'Sunrise');
  await updateFilmDetails(root, { frameCheck: { id: '1.2', file: 'f.png', ok: true, why: '' } }); // a run, not tracked
  assert.equal(history.state(root).undo, 1);
  const step = history.undo(root);
  const board = await patchFilmDetails(root, (d) => applyChanges(d, step.changes, 'before'));
  assert.equal(board.shots.find((s) => s.id === '1.1').title, 'Dawn');
  assert.ok(Object.keys(board.shots.find((s) => s.id === '1.2').checks || {}).length, 'the run\'s check is still there');
  const again = await patchFilmDetails(root, (d) => applyChanges(d, history.redo(root).changes, 'after'));
  assert.equal(again.shots.find((s) => s.id === '1.1').title, 'Sunrise');
});

test('looking at another film empties the history, even with no edit there', () => {
  const undo = createBoardUndo();
  undo.record('A', { a: 1 }, { a: 2 });
  assert.equal(undo.state('B').undo, 0);
  assert.equal(undo.state('A').undo, 0, 'back on A: the old history is gone');
});
