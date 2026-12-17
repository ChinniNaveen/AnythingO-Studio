// #200: in a real scene run, a frame that fails its check is drawn again with a fix line, the same failure twice puts
// the shot on the re-make list, and a clip re-make carries the video fix line once.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { writeFile, readFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runScene } from '../electron/film-scene.mjs';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';

const ARMS_FIX = 'Each person has exactly two arms and two hands, both arms joined at the shoulders.';
const good = { people_count: 1, most_arms_on_one_person: 2, most_hands_on_one_person: 2, same_person_twice: false, eyes_wrong: false, melted_face_or_hands: false, writing: false, person_1_matches: true, person_1_differs: '' };
const template = await readFile(new URL('../src/video-graph.json', import.meta.url), 'utf8');

function fakeComfy() {
  const jobs = [];
  const fetcher = async (url, options) => {
    if (url.endsWith('/prompt')) { jobs.push(JSON.parse(options.body).prompt); return { ok: true, json: async () => ({ prompt_id: String(jobs.length) }) }; }
    const id = url.split('/').pop();
    const video = Object.values(jobs[id - 1]).some((node) => node.class_type === 'SaveVideo');
    return { ok: true, json: async () => ({ [id]: { status: { completed: true }, outputs: { 1: { images: [{ filename: video ? `c${id}.mp4` : `p${id}.png`, subfolder: '', type: 'output' }] } } } }) };
  };
  return { jobs, fetcher };
}

async function film() {
  const root = await mkdtemp(join(tmpdir(), 'retry-fix-'));
  const sheet = join(root, 'sky.png'); await writeFile(sheet, 'x');
  const frame = join(root, 'f1.png'); await writeFile(frame, 'x');
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }],
    cast: [{ name: 'Sky', image: sheet, subject: 'girl of about 8' }],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Lantern', characters: 'Sky', action: 'Sky lifts the lantern.', camera: 'Wide', firstFrame: 'Sky holds a lantern.', videoPrompt: 'Look. 0-5s: Sky lifts the lantern.', lines: [] }] }));
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'frame1', file: frame } });
  return root;
}
const tools = (comfy, extra = {}) => ({ fetcher: comfy.fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, upload: async (file) => ({ filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }),
  save: async (url, file) => { await writeFile(file, url); return file; }, join: async (parts, _list, final) => { await copyFile(parts[0], final); },
  template: JSON.parse(template), lookDone: async () => {}, remake: async () => {}, ...extra });
const checkWith = (answer) => tools(fakeComfy(), { look: async () => answer });

test('#200: a frame with 3 arms is drawn again, and the redraw prompt carries the fix line', async () => {
  const root = await film();
  const result = await runScene(root, '1', 'check', checkWith({ ...good, most_arms_on_one_person: 3 }));
  let board = await readFilmBoard(root);
  const shot = board.shots[0];
  assert.ok(!shot.start, 'the bad frame was taken off');
  assert.equal(shot.fix.frames, ARMS_FIX);
  assert.match(shot.fix.framesWhy, /3 arms/);
  assert.equal(result.checks[0].fix, ARMS_FIX);
  const comfy = fakeComfy();
  await runScene(root, '1', 'first', tools(comfy, { only: '1.1' }));
  assert.ok(JSON.stringify(comfy.jobs[0]).includes(ARMS_FIX), 'the redraw is told what went wrong');
  board = await readFilmBoard(root);
  assert.ok(board.shots[0].start, 'a new first frame was drawn');
});

test('#200: the same failure after the fix puts the shot on the re-make list, with no third draw', async () => {
  const root = await film();
  await runScene(root, '1', 'check', checkWith({ ...good, most_arms_on_one_person: 3 }));
  await runScene(root, '1', 'first', tools(fakeComfy(), { only: '1.1' }));
  const again = await runScene(root, '1', 'check', checkWith({ ...good, most_arms_on_one_person: 4 }));
  const board = await readFilmBoard(root);
  const shot = board.shots[0];
  assert.ok(shot.start, 'the frame was kept, not drawn a third time');
  assert.equal(shot.checkFails, 2, 'one try left by the limit, not used');
  assert.match(shot.remake.why, /^Failed the same way twice: Frame 1: Someone has 4 arms/);
  assert.equal(again.checks[0].same, true);
  assert.equal(again.checks[0].tried, ARMS_FIX);
});

test('#200: a different failure after the fix gets the next redraw with its own line', async () => {
  const root = await film();
  await runScene(root, '1', 'check', checkWith({ ...good, most_arms_on_one_person: 3 }));
  await runScene(root, '1', 'first', tools(fakeComfy(), { only: '1.1' }));
  const again = await runScene(root, '1', 'check', checkWith({ ...good, people_count: 3 }));
  const board = await readFilmBoard(root);
  assert.ok(!board.shots[0].start, 'drawn again');
  assert.ok(!board.shots[0].remake, 'not on the re-make list yet');
  assert.equal(board.shots[0].fix.frames, 'Only Sky is in the frame, each one clearly visible.');
  assert.equal(again.checks[0].tried, ARMS_FIX);
});

test('#200: a frame that passes after the fix clears it and says it was tried', async () => {
  const root = await film();
  await runScene(root, '1', 'check', checkWith({ ...good, most_arms_on_one_person: 3 }));
  await runScene(root, '1', 'first', tools(fakeComfy(), { only: '1.1' }));
  const again = await runScene(root, '1', 'check', checkWith(good));
  const board = await readFilmBoard(root);
  assert.deepEqual(board.shots[0].fix, {});
  assert.equal(again.checks[0].tried, ARMS_FIX);
});

test('#200: Re-make from the list starts afresh, without the old fix', async () => {
  const root = await film();
  await runScene(root, '1', 'check', checkWith({ ...good, most_arms_on_one_person: 3 }));
  await updateFilmDetails(root, { frameCheck: { id: '1.1', reset: true } });
  assert.deepEqual((await readFilmBoard(root)).shots[0].fix, {});
});

test('#200: a clip re-make carries the video fix line once, then it is cleared', async () => {
  const root = await film();
  const last = join(root, 'f2.png'); await writeFile(last, 'x');
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'frame2', file: last } });
  const line = 'Clear, visible movement all through the shot: the action starts in the first second and keeps going to the end.';
  await updateFilmDetails(root, { retryFix: { id: '1.1', video: line, videoWhy: 'Almost no movement in this clip.' } });
  const comfy = fakeComfy();
  await runScene(root, '1', 'shot', tools(comfy, { only: '1.1' }));
  assert.ok(comfy.jobs.some((job) => JSON.stringify(job).includes(line)), 'the clip prompt has the fix line');
  const board = await readFilmBoard(root);
  assert.ok(board.shots[0].picked || board.shots[0].takes?.length, 'the clip was made');
  assert.equal(board.shots[0].fix.video, undefined, 'used once');
  const next = fakeComfy();
  await runScene(root, '1', 'shot', tools(next, { only: '1.1' }));
  assert.ok(!next.jobs.some((job) => JSON.stringify(job).includes(line)), 'the next clip is not told again');
});
