// #267 part 1: with MiniMax H3 on, a shot with nobody from the cast in it (a landscape, a tunnel, a lantern) can be made by
// H3 from the shot's own picture (its start frame) or the place picture. Auto picks it when there is a picture;
// rain, storms and heights stay on Wan; Wan can always be chosen; nothing switches silently.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { writeFile, readFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pickShotModel, sheetRefs, sheetGraph, shotPicture, fromSheets, SHOT_MODELS } from '../src/shot-model.mjs';
import { filmPlan } from '../src/film-run.mjs';

const cast = [{ name: 'Sky', image: 'sky.png' }];
const empty = (extra) => ({ id: 'e', number: '2.1', scene: '2', characters: '', camera: 'Wide shot', location: 'Underground tunnel', action: 'Water drips in the dark tunnel.', lines: [], ...extra });
const withPlace = { makers: { h3: 'on' }, cast, scenes: [{ scene: '2', pictures: ['tunnel.png'], places: {} }] };
const bare = { makers: { h3: 'on' }, cast, scenes: [{ scene: '2', pictures: [], places: {} }] };

test('Auto: nobody in it and a picture to start from goes to H3, and says why', () => {
  const fromStart = pickShotModel(empty({ start: 'g1.png' }), bare);
  assert.deepEqual([fromStart.model, fromStart.auto], ['h3', true]);
  assert.match(fromStart.why, /Nobody from the cast is in it: MiniMax H3 makes it from the shot's picture/);
  assert.equal(pickShotModel(empty(), withPlace).model, 'h3', 'the place picture is enough');
  assert.equal(pickShotModel(empty(), { ...bare, scenes: [{ scene: '2', pictures: [], places: { 'underground tunnel': 'p.png' } }] }).model, 'h3', 'the picture of its named place too');
  assert.equal(pickShotModel(empty(), { ...bare, scenes: [{ scene: '2', pictures: [], places: { tunnel: 'p.png' } }] }).model, 'wan', 'a picture of another place is not the run\'s picture, so Wan (the run would have none)');
  const none = pickShotModel(empty(), bare);
  assert.equal(none.model, 'wan');
  assert.match(none.why, /no picture to start from yet, so Wan/);
  assert.equal(pickShotModel(empty(), { makers: { h3: 'on' }, cast }).model, 'wan', 'a board with no scenes listed');
  assert.ok(fromSheets(empty({ start: 'g1.png' }), bare), 'no frames to draw');
});

test('rain, storms, heights and exact motion stay on Wan, H3 off is Wan, and a choice wins both ways', () => {
  assert.equal(pickShotModel(empty({ start: 'g1.png', action: 'Rain pours into the tunnel.' }), bare).model, 'wan');
  assert.equal(pickShotModel(empty({ start: 'g1.png', camera: 'Aerial drone shot', location: 'Mountain top' }), bare).model, 'wan');
  assert.equal(pickShotModel(empty({ start: 'g1.png', route: 'exact' }), bare).model, 'wan');
  assert.equal(pickShotModel(empty({ start: 'g1.png' }), { ...bare, makers: {} }).model, 'wan', 'H3 off: Wan, as before');
  const chosenWan = pickShotModel(empty({ start: 'g1.png', videoModel: 'wan' }), bare);
  assert.deepEqual([chosenWan.model, chosenWan.auto], ['wan', false]);
  const rainH3 = pickShotModel(empty({ start: 'g1.png', action: 'Rain pours.', videoModel: 'h3' }), bare);
  assert.deepEqual([rainH3.model, rainH3.auto, rainH3.problem], ['h3', false, undefined], 'the person can choose H3 for a rain shot too');
  assert.match(rainH3.why, /You chose MiniMax H3 for this shot: nobody from the cast is in it, so it is made from the shot's picture/);
});

test('Wan keeps what H3 cannot honour: an end frame the person gave, continuing the clip before, and only given frames with no start', () => {
  const end = pickShotModel(empty({ start: 'g1.png', end: 'g2.png' }), withPlace);
  assert.equal(end.model, 'wan'); assert.match(end.why, /it has an end frame, so Wan between its frames/);
  const cont = pickShotModel(empty({ continuesFrom: '1.4' }), withPlace);
  assert.equal(cont.model, 'wan'); assert.match(cont.why, /continues the shot before from its real last frame/);
  const given = { ...withPlace, makers: { h3: 'on', frames: 'given' } };
  assert.equal(pickShotModel(empty(), given).model, 'wan', 'it waits for its start frame, as before');
  assert.match(filmPlan({ ...given, shots: [empty()] }, { phased: true }).waiting[0].why, /has no start frame, and this film uses only the frames you give/);
  assert.equal(pickShotModel(empty({ start: 'g1.png' }), given).model, 'h3', 'with its start frame given, H3 from it');
  // The person can still choose H3 for each of them.
  assert.equal(pickShotModel(empty({ start: 'g1.png', end: 'g2.png', videoModel: 'h3' }), withPlace).model, 'h3');
});

test('the card and the run agree: the same place picture rule', async () => {
  const { pictureFor } = await import('../electron/film-scene.mjs');
  for (const scene of [{ scene: '2', pictures: ['a.png'], places: {} }, { scene: '2', pictures: [], places: { 'underground tunnel': 'p.png' } }, { scene: '2', pictures: ['a.png'], places: { 'underground tunnel': 'p.png' } }, { scene: '2', pictures: [], places: { tunnel: 'p.png' } }]) {
    assert.equal(shotPicture(empty(), { scenes: [scene] }), pictureFor(empty(), scene), JSON.stringify(scene));
  }
});

test('H3 chosen with no picture at all says what is missing, and the shot waits instead of switching', () => {
  const pick = pickShotModel(empty({ videoModel: 'h3' }), bare);
  assert.equal(pick.model, 'h3');
  assert.match(pick.problem, /no start frame or place picture yet, so MiniMax H3 has nothing to make it from\. Give it a start frame \(on the card, or in the stills folder\), or make the place pictures first/);
  assert.equal(pick.fallback, undefined, 'not a silent fallback');
  const plan = filmPlan({ ...bare, shots: [empty({ videoModel: 'h3' })] }, { phased: true });
  assert.deepEqual(plan.steps, []);
  assert.match(plan.waiting[0].why, /nothing to make it from/);
  // With a start frame it goes straight to the video.
  const ready = filmPlan({ ...bare, shots: [empty({ start: 'g1.png' })] }, { phased: true });
  assert.deepEqual(ready.steps.map((s) => s.phase), ['shot']);
});

test('the pictures H3 gets: the shot\'s own picture first, then the place picture when it is another one', () => {
  assert.equal(shotPicture(empty({ start: 'g1.png' }), withPlace), 'g1.png');
  assert.equal(shotPicture(empty(), withPlace), 'tunnel.png');
  assert.equal(shotPicture(empty(), bare), '');
  const both = sheetRefs(empty({ start: 'g1.png' }), { cast, plate: 'tunnel.png' });
  assert.deepEqual(both.pictures, ['g1.png', 'tunnel.png']);
  assert.match(both.roles[0], /the shot itself/);
  assert.deepEqual(sheetRefs(empty({ start: 'same.png' }), { cast, plate: 'same.png' }).pictures, ['same.png'], 'the same picture once');
  assert.deepEqual(sheetRefs(empty(), { cast, plate: 'tunnel.png' }).pictures, ['tunnel.png']);
  // People in it: the old way, sheets then place.
  assert.deepEqual(sheetRefs(empty({ characters: 'Sky' }), { cast, plate: 'tunnel.png' }).pictures, ['sky.png', 'tunnel.png']);
  assert.throws(() => sheetGraph({ pictures: [], prompt: 'x' }), /needs at least one picture: a character sheet, the place picture or the shot's own picture/);
  assert.match(SHOT_MODELS.h3.words, /with nobody in it, from the shot's own picture/);
  assert.match(SHOT_MODELS.auto.words, /shots with nobody in them/);
});

test('a scene run makes the empty tunnel shot with H3 from its start frame and the place picture, with no frames drawn', async (t) => {
  const { runScene } = await import('../electron/film-scene.mjs');
  const { readFilmBoard, updateFilmDetails } = await import('../electron/film-board.mjs');
  const root = await mkdtemp(join(tmpdir(), 'h3-empty-')); t.after(() => rm(root, { recursive: true, force: true }));
  const start = join(root, 'g1.png'); const place = join(root, 'tunnel.png');
  await writeFile(start, 'x'); await writeFile(place, 'x');
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '2', title: 'Below' }], cast: [],
    shots: [{ id: '2.1', number: '2.1', scene: '2', title: 'Tunnel', characters: '', action: 'Water drips in the dark tunnel.', camera: 'Wide shot', location: 'Underground tunnel', videoPrompt: '0-5s: slow push in along the wet tunnel.', duration: 5, lines: [] },
      { id: '2.2', number: '2.2', scene: '2', title: 'Tunnel again', characters: '', action: 'A rat runs along the wet tunnel.', camera: 'Wide shot', location: 'Underground tunnel', duration: 5, lines: [] }] }));
  await updateFilmDetails(root, { makers: { h3: 'on' } });
  await updateFilmDetails(root, { scenePicture: { scene: '2', number: 1, file: place } });
  await updateFilmDetails(root, { shotFrame: { id: '2.1', kind: 'start', file: start } });
  const jobs = [];
  const fetcher = async (url, options) => {
    if (url.endsWith('/prompt')) { jobs.push(JSON.parse(options.body).prompt); return { ok: true, json: async () => ({ prompt_id: String(jobs.length) }) }; }
    const id = url.split('/').pop();
    return { ok: true, json: async () => ({ [id]: { status: { completed: true }, outputs: { 1: { images: [{ filename: `c${id}.mp4`, subfolder: '', type: 'output' }] } } } }) };
  };
  const template = JSON.parse(await readFile(new URL('../src/video-graph.json', import.meta.url), 'utf8'));
  const tools = { fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, upload: async (file) => ({ filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }),
    save: async (url, file) => { await writeFile(file, url); return file; }, join: async (parts, _l, final) => { await copyFile(parts[0], final); }, template };
  await runScene(root, '2', 'frames', tools);
  assert.equal(jobs.length, 0, 'nothing drawn, for either shot');
  await runScene(root, '2', 'videos', { ...tools, only: '2.1' });
  assert.equal(jobs.length, 1);
  const h3 = jobs[0];
  assert.equal(h3.refs?.class_type, 'MiniMaxH3ReferenceToVideo', 'H3, not Wan');
  assert.deepEqual([h3.picture1.inputs.image, h3.picture2.inputs.image], ['g1.png', 'tunnel.png']);
  assert.match(h3.refs.inputs.prompt, /<Picture 1> is the shot itself/);
  assert.match(h3.refs.inputs.prompt, /slow push in along the wet tunnel/);
  assert.match((await readFilmBoard(root)).shots[0].picked, /-1080p32\.mp4$/);
  // No start frame, only the scene's place picture: H3 from that picture alone.
  const board = await readFilmBoard(root);
  assert.equal(pickShotModel(board.shots[1], board).model, 'h3');
  await runScene(root, '2', 'videos', { ...tools, only: '2.2' });
  assert.equal(jobs.length, 2);
  const last = jobs.at(-1);
  assert.equal(last.refs?.class_type, 'MiniMaxH3ReferenceToVideo');
  assert.equal(last.picture1.inputs.image, 'tunnel.png');
  assert.equal(last.picture2, undefined);
});
