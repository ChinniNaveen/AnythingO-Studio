// #255: agents choose Made with, and a shot that asked for MiniMax H3 but gets Wan is never silent.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FREE_MAKERS, madeWithChange, madeWithView, setMadeWith } from '../electron/made-with.mjs';
import { applyChanges, createBoardUndo } from '../src/board-undo.mjs';
import { fallbackLine, pickShotModel } from '../src/shot-model.mjs';
import { patchFilmDetails, readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { runScene } from '../electron/film-scene.mjs';
import { TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

const sky = { name: 'Sky', image: 'sky.png' };
const shot = { id: '1.1', number: '1.1', characters: 'Sky', camera: 'Close-up', location: 'Her room', action: 'Sky smiles.', videoModel: 'h3' };

test('a shot set to H3 while H3 is off is a fallback with a plain line; with H3 on, its own pick beats the film going online (#278)', () => {
  const off = pickShotModel(shot, { cast: [sky], makers: {} });
  assert.deepEqual([off.model, off.fallback], ['wan', true]);
  assert.equal(fallbackLine(off), 'This shot asked for MiniMax H3, but MiniMax H3 is switched off under Made with: making it with Wan between frames instead.');
  assert.equal(pickShotModel(shot, { cast: [sky], makers: { video: 'seedance' } }).fallback, true, 'H3 off and the film online: still a fallback, said');
  // #278 (changed on purpose): it was a fallback to Wan. The shot's own pick now wins over the film's online videos.
  const online = pickShotModel(shot, { cast: [sky], makers: { h3: 'on', video: 'seedance' } });
  assert.deepEqual([online.model, online.fallback, online.source], ['h3', undefined, 'shot']);
  assert.equal(fallbackLine(online), '');
  // Not a fallback: H3 on, Auto picking Wan, or Wan chosen.
  assert.equal(pickShotModel(shot, { cast: [sky], makers: { h3: 'on' } }).fallback, undefined);
  assert.equal(pickShotModel({ ...shot, videoModel: '' }, { cast: [sky], makers: {} }).fallback, undefined);
  assert.equal(pickShotModel({ ...shot, videoModel: 'wan' }, { cast: [sky], makers: {} }).fallback, undefined);
  assert.equal(fallbackLine(pickShotModel({ ...shot, videoModel: 'wan' }, { cast: [sky], makers: {} })), '');
});

test('set_made_with switches H3, picks free makers, and refuses paid makers and a missing H3', () => {
  // #278 (changed on purpose): the first switch-on is the person's, after the licence on screen; then an agent may.
  assert.throws(() => madeWithChange({ makers: {} }, { h3: true }, { installed: true }), /only be switched on by the person/);
  const board = { makers: { h3Licence: 'agreed 2026-11-18' } };
  assert.deepEqual(madeWithChange(board, {}), { change: null, warnings: [] });
  const on = madeWithChange(board, { h3: true }, { installed: true });
  assert.deepEqual(on.change, { makers: { h3: 'on' } });
  assert.match(on.warnings.join(' '), /MiniMax H3 licence/);
  assert.match(madeWithChange(board, { h3: true }, { installed: null }).warnings[0], /could not check/);
  assert.throws(() => madeWithChange(board, { h3: true }, { installed: false }), /not installed on this PC/);
  assert.deepEqual(madeWithChange(board, { h3: false }).change, { makers: { h3: '' } });
  assert.throws(() => madeWithChange(board, { h3: 'yes' }), /h3 is true/);
  assert.deepEqual(madeWithChange(board, { image: 'local-qwen-2512', video: 'auto' }).change, { makers: { image: 'local-qwen-2512', video: 'auto' } });
  assert.throws(() => madeWithChange(board, { video: 'seedance' }), /costs money, so the person chooses it/);
  assert.throws(() => madeWithChange(board, { image: 'fal-nano-banana-pro' }), /costs money/);
  assert.throws(() => madeWithChange(board, { video: 'nope' }), /video is one of: local-wan, auto/);
  assert.match(madeWithChange({ makers: { video: 'seedance', h3Licence: 'agreed 2026-11-18' } }, { h3: true }, { installed: true }).warnings.join(' '), /made online, so MiniMax H3/);
  const view = madeWithView({ makers: { h3: 'on', autoPaid: 'yes' } });
  assert.deepEqual([view.h3, view.image, view.video, view.auto_may_spend], [true, 'local-qwen-2512', 'local-wan', true]);
  assert.deepEqual(view.choices, { image: FREE_MAKERS.image, video: FREE_MAKERS.video });
  const tool = TOOLS.find((t) => t.name === 'set_made_with');
  assert.ok(tool, 'agents see set_made_with');
  assert.deepEqual(tool.inputSchema.properties.video.enum, FREE_MAKERS.video);
  assert.deepEqual(tool.inputSchema.properties.image.enum, FREE_MAKERS.image);
});

test('set_made_with saves to the film as one undo step: Undo puts the makers back, Redo again', async () => {
  const root = await mkdtemp(join(tmpdir(), 'made-with-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], shots: [] }));
  const agreed = { h3Licence: 'agreed 2026-11-18' }; // #278: the person read the MiniMax H3 licence on screen
  await updateFilmDetails(root, { makers: agreed });
  const history = createBoardUndo();
  assert.equal((await setMadeWith(root, {}, { history })).changed, false);
  const reply = await setMadeWith(root, { h3: true, video: 'auto' }, { history, installed: true });
  assert.deepEqual([reply.changed, reply.h3, reply.video], [true, true, 'auto']);
  assert.deepEqual((await readFilmBoard(root)).makers, { ...agreed, h3: 'on', video: 'auto' });
  assert.equal(history.state(root).undo, 1);
  assert.equal(history.state(root).undoLabel, 'a setting change');
  const step = async (side) => patchFilmDetails(root, (details) => { const one = side === 'before' ? history.undo(root) : history.redo(root); return one ? applyChanges(details, one.changes, side) : null; });
  await step('before');
  assert.deepEqual((await readFilmBoard(root)).makers || {}, agreed, 'undo took it back');
  await step('after');
  assert.deepEqual((await readFilmBoard(root)).makers, { ...agreed, h3: 'on', video: 'auto' }, 'redo put it back');
  await assert.rejects(setMadeWith(root, { video: 'seedance' }, { history }), /costs money/);
  assert.equal(history.state(root).undo, 1, 'a refused change records nothing');
});

// The video run: the shot asked for H3, H3 is off. It is made with Wan and the run says why.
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
test('a video run says when a shot that asked for H3 is made with Wan, and gives it to the run log', async () => {
  const root = await mkdtemp(join(tmpdir(), 'made-with-run-'));
  const sheet = join(root, 'sky.png'); await writeFile(sheet, 'x');
  const a = join(root, 'a.png'); const b = join(root, 'b.png'); await writeFile(a, 'x'); await writeFile(b, 'x');
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], cast: [{ name: 'Sky', image: sheet }],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Smile', characters: 'Sky', camera: 'Close-up', location: 'Her room', action: 'Sky smiles.', videoPrompt: 'Look. 0-5s: she smiles.' }] }));
  await updateFilmDetails(root, { shotDetails: { id: '1.1', videoModel: 'h3' } });
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'start', file: a } });
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'end', file: b } });
  const board = await readFilmBoard(root);
  const s = board.shots[0];
  assert.ok(s.start && s.end, `the shot has 2 frames (${JSON.stringify({ start: s.start, end: s.end })})`);
  const template = JSON.parse(await readFile(new URL('../src/video-graph.json', import.meta.url), 'utf8'));
  const tools = (comfy, events) => ({ fetcher: comfy.fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, upload: async (file) => ({ filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }),
    save: async (url, file) => { await writeFile(file, url); return file; }, join: async (parts, list, final) => { await copyFile(parts[0], final); }, template, emit: (e) => events.push(e) });
  // The app runs one shot at a time with phase 'shot' (runFilm and the night run), and the plain scene run uses 'videos'.
  const line = 'This shot asked for MiniMax H3, but MiniMax H3 is switched off under Made with: making it with Wan between frames instead.';
  for (const phase of ['videos', 'shot']) {
    const comfy = fakeComfy(); const events = [];
    const result = await runScene(root, '1', phase, { ...tools(comfy, events), only: phase === 'shot' ? '1.1' : undefined });
    assert.ok(events.some((e) => e.text === line), `${phase}: ${events.map((e) => e.text).join(' | ')}`);
    assert.deepEqual(result.notes, [{ shot: '1.1', why: line }], `${phase}: the run log and the morning report get it`);
    assert.ok(comfy.jobs.some((job) => Object.values(job).some((n) => n.class_type === 'SaveVideo')), `${phase}: made with Wan`);
  }
  // A shot that already has its video is not made again, and says nothing about the model.
  const events = [];
  const again = await runScene(root, '1', 'videos', tools(fakeComfy(), events));
  assert.ok(events.some((e) => e.text === 'Already has a video.') && !events.some((e) => e.text === line));
  assert.equal(again.notes, undefined);
});

test('new films default to commercial-safe Apache-2.0 local-qwen-2512 and describeBoardProviders reflects commercial flag', async () => {
  const { createFilm } = await import('../electron/film-new.mjs');
  const { editOnlyFiles } = await import('../src/film-plan.mjs');
  const { describeBoardProviders } = await import('../electron/providers/index.mjs');
  const parent = await mkdtemp(join(tmpdir(), 'made-with-default-'));
  const root = await createFilm(parent, editOnlyFiles('Commercial Default'));
  const board = await readFilmBoard(root);
  assert.equal(madeWithView(board).image, 'local-qwen-2512');
  assert.equal(describeBoardProviders({}).image.commercial, true);
  assert.equal(describeBoardProviders({ image: 'local-qwen-2512' }).image.commercial, true);
  assert.equal(describeBoardProviders({ image: 'local-qwen' }).image.commercial, false);
});
