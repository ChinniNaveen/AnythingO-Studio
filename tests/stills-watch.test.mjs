// #258: the stills watch folder. A picture saved in the film's stills folder as a shot number goes onto that card by
// itself; each can be undone; a wrong name says how to name it; half-saved pictures are never used.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { writeFile, readFile, mkdir, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { matchStill, watchStills, stillsFolder, undoStill, SEEN_FILE } from '../electron/stills-watch.mjs';
import { readFilmBoard, updateFilmDetails, patchFilmDetails } from '../electron/film-board.mjs';
import { createBoardUndo, applyChanges } from '../src/board-undo.mjs';

const shots = [{ id: '1.1', number: '1.1' }, { id: '1.2', number: '1.2' }, { id: 'g1', number: '12A.3' }];

test('names: a shot number is its start frame, -end its end frame, in any spelling a person would use', () => {
  const at = (name) => { const m = matchStill(name, shots); return m?.shot ? `${m.shot.number} ${m.kind}` : m; };
  assert.equal(at('1.2.png'), '1.2 start');
  assert.equal(at('1.2-end.png'), '1.2 end');
  assert.equal(at('1-2_END.JPG'), '1.2 end');
  assert.equal(at('Shot 1.2 start.webp'), '1.2 start');
  assert.equal(at('shot1.2.jpeg'), '1.2 start');
  assert.equal(at('1.2 last.png'), '1.2 end');
  assert.equal(at('12a-3.png'), '12A.3 start', 'letters in a number, any case');
  assert.equal(at('G1.png'), '12A.3 start', 'a shot\'s id works too');
  // Left alone: not pictures, hidden, half-saved downloads, Windows' own files.
  for (const name of ['notes.txt', '.hidden.png', '1.2.png.crdownload', '1.2.png.part', 'Thumbs.db', 'desktop.ini', SEEN_FILE, '~$1.2.png', '']) assert.equal(matchStill(name, shots), null, name);
});

test('a wrong name gets a clear message that says how to name it', () => {
  assert.match(matchStill('9.9.png', shots).problem, /this film has no shot 9\.9\. Name it after a shot number, like 1\.2\.png for the start frame or 1\.2-end\.png for the end frame/);
  assert.match(matchStill('end.png', shots).problem, /the name has no shot number/);
  assert.match(matchStill('1.2.heic', shots).problem, /HEIC picture\. Studio uses \.png, \.jpg, \.jpeg or \.webp/);
  assert.match(matchStill('1.2.gif', shots).problem, /GIF picture/);
  const twins = [{ id: 'a', number: '1.1' }, { id: 'b', number: '2.1' }, { id: '7', number: '3.1' }, { id: 'x', number: '7' }];
  assert.equal(matchStill('7.png', twins).shot.id, 'x', 'a shot number wins over another shot\'s id');
  const two = [{ id: '5', number: '1.1' }, { id: '5', number: '1.2' }];
  assert.match(matchStill('5.png', two).problem, /more than one shot \(1\.1, 1\.2\)/);
  assert.match(matchStill('x'.repeat(300) + '.png', shots).problem, /no shot/, 'a very long name');
});

async function film() {
  const root = await mkdtemp(join(tmpdir(), 'stills-watch-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], cast: [],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Walk', action: 'Walk.', lines: [] }, { id: '1.2', number: '1.2', scene: '1', title: 'Turn', action: 'Turn.', lines: [] }] }));
  return root;
}
const old = async (file) => { const t = new Date(Date.now() - 60_000); await utimes(file, t, t); };

function watcher(root, extra = {}) {
  const said = []; const history = createBoardUndo();
  const watch = watchStills(root, {
    every: 1e9,
    readBoard: () => readFilmBoard(root),
    apply: async ({ shot, kind, file, name }) => {
      await updateFilmDetails(root, { shotFrame: { id: shot.id, kind, file } }, { track: (b, a) => history.record(root, b, a, `the picture ${name}`) });
      return { before: (kind === 'end' ? shot.end : shot.start) || '' };
    },
    say: (e) => said.push(e),
    ...extra,
  });
  return { watch, said, history };
}

test('a saved picture goes onto its card as the start or end frame, once, and is remembered', async (t) => {
  const root = await film(); t.after(() => rm(root, { recursive: true, force: true }));
  const folder = await stillsFolder(root);
  assert.equal(resolve(folder), resolve(root, 'stills'));
  const { watch, said } = watcher(root); t.after(() => watch.stop());
  await writeFile(join(folder, '1.1.png'), 'start'); await writeFile(join(folder, '1.1-end.png'), 'end'); await writeFile(join(folder, '1.2.png'), 'x');
  await old(join(folder, '1.1.png')); await old(join(folder, '1.1-end.png'));
  await watch.look();
  let board = await readFilmBoard(root);
  const one = board.shots.find((s) => s.id === '1.1');
  assert.equal(resolve(one.start), resolve(folder, '1.1.png'));
  assert.equal(resolve(one.end), resolve(folder, '1.1-end.png'));
  assert.ok(!board.shots.find((s) => s.id === '1.2').start, 'a picture saved a moment ago waits for one more look (it may still be being saved)');
  await watch.look();
  board = await readFilmBoard(root);
  assert.equal(resolve(board.shots.find((s) => s.id === '1.2').start), resolve(folder, '1.2.png'), 'its size did not change, so now it is used');
  assert.deepEqual(said.map((e) => `${e.shot} ${e.kind}`).sort(), ['1.1 end', '1.1 start', '1.2 start']);
  assert.ok(said.every((e) => !e.problem && e.before === '' && e.id));
  const seen = JSON.parse(await readFile(join(folder, SEEN_FILE), 'utf8'));
  assert.equal(seen.files['1.2.png'].result, 'used');
  // Nothing new: nothing said again, and a new watcher (Studio opened again) does not put them on twice.
  await watch.look(); assert.equal(said.length, 3);
  const again = watcher(root); t.after(() => again.watch.stop());
  await again.watch.look(); await again.watch.look();
  assert.equal(again.said.length, 0);
});

test('a picture still being saved is not used until its size stops changing', async (t) => {
  const root = await film(); t.after(() => rm(root, { recursive: true, force: true }));
  const folder = await stillsFolder(root);
  const { watch, said } = watcher(root); t.after(() => watch.stop());
  await writeFile(join(folder, '1.1.png'), 'half');
  await watch.look();
  await writeFile(join(folder, '1.1.png'), 'half and the rest');
  await watch.look();
  assert.equal(said.length, 0, 'it grew between two looks');
  await watch.look();
  assert.equal(said.length, 1);
  assert.equal(await readFile((await readFilmBoard(root)).shots[0].start, 'utf8'), 'half and the rest');
});

test('a re-saved picture is put on again; a wrong name is said once and not again', async (t) => {
  const root = await film(); t.after(() => rm(root, { recursive: true, force: true }));
  const folder = await stillsFolder(root);
  const { watch, said } = watcher(root); t.after(() => watch.stop());
  await writeFile(join(folder, '9.png'), 'x'); await old(join(folder, '9.png'));
  await writeFile(join(folder, 'readme.txt'), 'x'); await old(join(folder, 'readme.txt'));
  await writeFile(join(folder, '1.1.png'), 'a'); await old(join(folder, '1.1.png'));
  await watch.look();
  assert.equal(said.length, 2);
  assert.match(said.find((e) => e.name === '9.png').problem, /this film has no shot 9\. Name it after a shot number/);
  await watch.look(); assert.equal(said.length, 2, 'not said again');
  await writeFile(join(folder, '1.1.png'), 'a new version'); const t2 = new Date(Date.now() - 30_000); await utimes(join(folder, '1.1.png'), t2, t2);
  await watch.look();
  assert.equal(said.length, 3, 'the re-saved picture is used again');
  assert.equal(said[2].shot, '1.1');
  assert.equal(said[2].resaved, true, 'saved over the same file: there is no old frame to go back to');
  assert.equal(said[0].resaved, false);
});

test('each picture can be undone: the board undo takes back exactly that frame', async (t) => {
  const root = await film(); t.after(() => rm(root, { recursive: true, force: true }));
  const earlier = join(root, 'mine.png'); await writeFile(earlier, 'mine');
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'start', file: earlier } });
  const folder = await stillsFolder(root);
  const { watch, said, history } = watcher(root); t.after(() => watch.stop());
  await writeFile(join(folder, '1.1.png'), 'new'); await old(join(folder, '1.1.png'));
  await watch.look();
  assert.equal(resolve(said[0].before), resolve(earlier), 'the notice knows the frame it replaced');
  assert.match(history.state(root).undoLabel, /the picture 1\.1\.png/);
  let step = null;
  await patchFilmDetails(root, (details) => { step = history.undo(root); return applyChanges(details, step.changes, 'before'); });
  assert.equal(resolve((await readFilmBoard(root)).shots[0].start), resolve(earlier), 'the old frame is back');
  await watch.look(); await watch.look();
  assert.equal(said.length, 1, 'an undone picture is not put back on the next look');
});

test('the first look at a folder made by hand fills only empty frames; a folder Studio made uses everything', async (t) => {
  const root = await film(); t.after(() => rm(root, { recursive: true, force: true }));
  const mine = join(root, 'mine.png'); await writeFile(mine, 'mine');
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'start', file: mine } });
  const folder = join(root, 'stills'); await mkdir(folder);
  for (const n of ['1.1', '1.2']) { await writeFile(join(folder, `${n}.png`), n); await old(join(folder, `${n}.png`)); }
  const { watch, said } = watcher(root); t.after(() => watch.stop());
  await watch.look();
  const board = await readFilmBoard(root);
  assert.equal(resolve(board.shots[0].start), resolve(mine), 'a frame chosen another way is kept');
  assert.equal(resolve(board.shots[1].start), resolve(folder, '1.2.png'));
  assert.match(said.find((e) => e.name === '1.1.png').problem, /already has a start frame, so it was left as it is\. Save the picture again to use it/);
  // Saving it again (a newer time) puts it on.
  await writeFile(join(folder, '1.1.png'), '1.1 again'); const t2 = new Date(Date.now() - 30_000); await utimes(join(folder, '1.1.png'), t2, t2);
  await watch.look();
  assert.equal(resolve((await readFilmBoard(root)).shots[0].start), resolve(folder, '1.1.png'));
});

test('no stills folder, a broken memory file, a failed write and a stopped watcher are all handled', async (t) => {
  const root = await film(); t.after(() => rm(root, { recursive: true, force: true }));
  const { watch, said } = watcher(root); t.after(() => watch.stop());
  await watch.look(); assert.equal(said.length, 0, 'no folder yet: nothing happens');
  const folder = await stillsFolder(root);
  await writeFile(join(folder, SEEN_FILE), '{ not json');
  await writeFile(join(folder, '1.2.png'), 'x'); await old(join(folder, '1.2.png'));
  await watch.look();
  assert.equal(said.length, 1, 'a broken memory file is treated as a new folder');
  // apply fails (the details file was busy): said, and tried again on the next look.
  const root2 = await film(); t.after(() => rm(root2, { recursive: true, force: true }));
  const f2 = await stillsFolder(root2);
  let fail = true;
  const bad = watcher(root2, { apply: async () => { if (fail) throw new Error('busy'); return { before: '' }; } }); t.after(() => bad.watch.stop());
  await writeFile(join(f2, '1.1.png'), 'x'); await old(join(f2, '1.1.png'));
  await bad.watch.look();
  assert.match(bad.said[0].problem, /1\.1\.png could not be put on shot 1\.1: busy/);
  fail = false; await bad.watch.look();
  assert.ok(bad.said[1] && !bad.said[1].problem, 'tried again');
  bad.watch.stop(); await writeFile(join(f2, '1.2.png'), 'x'); await old(join(f2, '1.2.png')); await bad.watch.look();
  assert.equal(bad.said.length, 2, 'a stopped watcher does nothing');
});

test('one picture\'s Undo: puts back the frame it replaced, refuses when the frame changed since or the picture was saved over it', async (t) => {
  const root = await film(); t.after(() => rm(root, { recursive: true, force: true }));
  const mine = join(root, 'mine.png'); await writeFile(mine, 'mine');
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'start', file: mine } });
  const folder = await stillsFolder(root);
  const { watch, said, history } = watcher(root); t.after(() => watch.stop());
  await writeFile(join(folder, '1.1.png'), 'new'); await writeFile(join(folder, '1.2-end.png'), 'end');
  await old(join(folder, '1.1.png')); await old(join(folder, '1.2-end.png'));
  await watch.look();
  const one = said.find((e) => e.name === '1.1.png'); const end = said.find((e) => e.name === '1.2-end.png');
  const record = (b, a, label) => history.record(root, b, a, label);
  // Works, and is a storyboard undo step of its own.
  const done = await undoStill(root, one, { record });
  assert.equal(done.did, 'Shot 1.1 has its old start frame back.');
  assert.equal(resolve((await readFilmBoard(root)).shots[0].start), resolve(mine));
  assert.match(history.state(root).undoLabel, /taking 1\.1\.png off shot 1\.1/);
  // A second Undo of the same picture: the frame is no longer that picture, so nothing changes.
  await assert.rejects(undoStill(root, one, { record }), /Shot 1\.1's start frame was changed after 1\.1\.png was put on it, so nothing was undone/);
  assert.equal(resolve((await readFilmBoard(root)).shots[0].start), resolve(mine));
  // Changed by hand since: refused, the hand-picked frame stays.
  const other = join(root, 'other.png'); await writeFile(other, 'o');
  await updateFilmDetails(root, { shotFrame: { id: '1.2', kind: 'end', file: other } });
  await assert.rejects(undoStill(root, end, { record }), /was changed after 1\.2-end\.png was put on it/);
  assert.equal(resolve((await readFilmBoard(root)).shots[1].end), resolve(other));
  // No frame before: Undo takes the picture off.
  await updateFilmDetails(root, { shotFrame: { id: '1.2', kind: 'end', file: end.file } });
  assert.equal((await undoStill(root, end, { record })).did, 'Took 1.2-end.png off shot 1.2.');
  assert.ok(!(await readFilmBoard(root)).shots[1].end);
  // The old frame was deleted from the PC meanwhile: taken off, and said.
  const gone = join(root, 'gone.png'); await writeFile(gone, 'g');
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'start', file: join(folder, '1.1.png') } });
  await rm(gone);
  assert.match((await undoStill(root, { ...one, before: gone }, { record })).did, /Its old frame is no longer on this PC, so the shot has no start frame now/);
  // Saved over itself: nothing to go back to.
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'start', file: join(folder, '1.1.png') } });
  await assert.rejects(undoStill(root, { ...one, before: join(folder, '1.1.png') }, { record }), /was saved over the picture that was on shot 1\.1 before, so there is no old frame to go back to/);
  assert.equal(resolve((await readFilmBoard(root)).shots[0].start), resolve(folder, '1.1.png'));
});

test('a failure is said once per version of the picture; a watcher for a film no longer open does nothing', async (t) => {
  const root = await film(); t.after(() => rm(root, { recursive: true, force: true }));
  const folder = await stillsFolder(root);
  const bad = watcher(root, { apply: async () => { throw new Error('Film details could not be read; nothing was changed.'); } }); t.after(() => bad.watch.stop());
  await writeFile(join(folder, '1.1.png'), 'x'); await old(join(folder, '1.1.png'));
  for (let i = 0; i < 4; i += 1) await bad.watch.look();
  assert.equal(bad.said.length, 1, 'said once, not every look');
  assert.match(bad.said[0].problem, /Studio tries again by itself/);
  await writeFile(join(folder, '1.1.png'), 'a new version'); const t2 = new Date(Date.now() - 30_000); await utimes(join(folder, '1.1.png'), t2, t2);
  await bad.watch.look();
  assert.equal(bad.said.length, 2, 'a new version that fails is said again');
  let open = false;
  const off = watcher(root, { active: () => open }); t.after(() => off.watch.stop());
  await off.watch.look();
  assert.equal(off.said.length, 0, 'another film is open: nothing is put on this one');
  open = true; await off.watch.look();
  assert.equal(off.said.length, 1);
});

test('two pictures for the same frame in one look: the newer is used and the other is said', async (t) => {
  const root = await film(); t.after(() => rm(root, { recursive: true, force: true }));
  const folder = await stillsFolder(root);
  const { watch, said } = watcher(root); t.after(() => watch.stop());
  await writeFile(join(folder, '1.2.png'), 'older'); await writeFile(join(folder, 'shot 1.2.png'), 'newer');
  const t1 = new Date(Date.now() - 90_000); const t2 = new Date(Date.now() - 60_000);
  await utimes(join(folder, '1.2.png'), t1, t1); await utimes(join(folder, 'shot 1.2.png'), t2, t2);
  await watch.look();
  assert.equal(await readFile((await readFilmBoard(root)).shots[1].start, 'utf8'), 'newer');
  assert.match(said.find((e) => e.name === '1.2.png').problem, /1\.2\.png and shot 1\.2\.png are both for shot 1\.2's start frame\. The newer one, shot 1\.2\.png, was used/);
  assert.equal(said.length, 2);
});

test('a stills folder whose memory file cannot be written still uses each picture only once in this run', async (t) => {
  const root = await film(); t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, 'stills'); await mkdir(folder);
  await mkdir(join(folder, SEEN_FILE)); // a folder where the memory file should be: every write fails
  await writeFile(join(folder, '1.2.png'), 'x'); await old(join(folder, '1.2.png'));
  const a = watcher(root); t.after(() => a.watch.stop());
  await a.watch.look();
  assert.equal(a.said.length, 1);
  a.watch.stop();
  const b = watcher(root); t.after(() => b.watch.stop()); // the film opened again in the same run
  await b.watch.look(); await b.watch.look();
  assert.equal(b.said.length, 0, 'not put on twice');
});

test('03-stills/ top-level dropped stills are watched while nested subdirs stay ignored', async (t) => {
  const root = await film(); t.after(() => rm(root, { recursive: true, force: true }));
  const dir03 = join(root, '03-stills');
  await mkdir(join(dir03, 'scenes', 'scene-01'), { recursive: true });
  await writeFile(join(dir03, '1.2.png'), 'dropped-03');
  await old(join(dir03, '1.2.png'));
  await writeFile(join(dir03, 'scenes', 'scene-01', '1.1.png'), 'nested-should-ignore');
  await old(join(dir03, 'scenes', 'scene-01', '1.1.png'));
  const { watch, said } = watcher(root); t.after(() => watch.stop());
  await watch.look();
  const board = await readFilmBoard(root);
  assert.equal(resolve(board.shots.find((s) => s.id === '1.2').start), resolve(dir03, '1.2.png'));
  assert.equal(board.shots.find((s) => s.id === '1.1').start || '', '');
  assert.equal(said.length, 1);
});
