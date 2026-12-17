import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createFilmFromPlan } from '../electron/agent-film.mjs';
import { readFilmBoard } from '../electron/film-board.mjs';
import { addMediaForAgent, bringMedia } from '../electron/film-media.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';

// #243 (Studio test, 18 Nov 2026): a real-footage edit needed a made-up one-shot plan, and the agent copied 13 files
// (150 MB) into the film by hand because clips outside it were refused.
const place = async () => { const base = await mkdtemp(path.join(tmpdir(), 'film-media-')); return { base, done: () => rm(base, { recursive: true, force: true }) }; };

test('a film can be made with no plan: edit only, tall or wide, with a media folder and no shots', async () => {
  const { base, done } = await place();
  try {
    const made = await createFilmFromPlan(base, { name: 'DART short', shape: 'tall', script: 'Real footage of the DART impact.' });
    assert.deepEqual([made.edit_only, made.shape, made.shots], [true, 'tall', 0]);
    assert.match(made.next, /add_media/);
    const board = await readFilmBoard(made.root);
    assert.deepEqual([board.editOnly, board.shape, board.shots.length, board.scenes.length], [true, 'tall', 0, 0]);
    assert.ok((await readdir(made.root)).includes('media'));
    await assert.rejects(createFilmFromPlan(base, { name: 'X', recipe: 'short-drama' }), /A recipe needs a plan/);
    // A film with a plan is not edit only.
    const planned = await createFilmFromPlan(base, { name: 'Planned', plan: { scenes: [{ title: 'One', description: 'A room.', shots: [{ title: 'A look', action: 'She looks up.', camera: 'close-up' }] }], characters: [], places: [] } });
    assert.equal((await readFilmBoard(planned.root)).editOnly, false);
  } finally { await done(); }
});

test('add media copies files from outside into the film after the person says yes, reuses a copy, and leaves film files where they are', async () => {
  const { base, done } = await place();
  try {
    const film = path.join(base, 'Film'); const footage = path.join(base, 'Footage');
    await mkdir(film); await mkdir(footage);
    await writeFile(path.join(footage, 'impact.mp4'), 'x'.repeat(5000));
    await writeFile(path.join(footage, 'logo.png'), 'png');
    await mkdir(path.join(film, 'media')); await writeFile(path.join(film, 'media', 'logo.png'), 'a different picture'); // the same name, another file
    await writeFile(path.join(film, 'own.mp4'), 'in the film');
    const asked = [];
    const result = await addMediaForAgent(film, [path.join(footage, 'impact.mp4'), path.join(footage, 'logo.png'), path.join(film, 'own.mp4')], { ask: async (q) => { asked.push(q); return true; }, client: 'claude' });
    assert.equal(asked.length, 1, 'asked once for the whole set');
    assert.deepEqual([asked[0].files.length, asked[0].bytes, asked[0].folders], [2, 5003, [footage]]);
    assert.deepEqual(result.files.map((f) => [path.relative(film, f.file), f.copied]), [[path.join('media', 'impact.mp4'), true], [path.join('media', 'logo 2.png'), true], ['own.mp4', false]]);
    assert.equal(await readFile(path.join(film, 'media', 'impact.mp4'), 'utf8'), 'x'.repeat(5000));
    assert.equal(await readFile(path.join(film, 'media', 'logo.png'), 'utf8'), 'a different picture', 'the film\'s own file is never written over');
    // Again: the copy is used, nothing is copied twice, and a file in the film needs no question.
    const progress = [];
    const again = await bringMedia(film, [path.join(footage, 'impact.mp4')], { onProgress: (f) => progress.push(f) });
    assert.deepEqual([again.files[0].copied, path.basename(again.files[0].file)], [false, 'impact.mp4']);
    assert.equal(progress.at(-1), 1);
    assert.deepEqual((await readdir(path.join(film, 'media'))).sort(), ['impact.mp4', 'logo 2.png', 'logo.png'], 'no .part file is left');
    await addMediaForAgent(film, [path.join(film, 'own.mp4')], { ask: async () => { throw new Error('should not ask'); } });
  } finally { await done(); }
});

test('without the person\'s yes nothing is copied, and the refusal and bad paths say what to do', async () => {
  const { base, done } = await place();
  try {
    const film = path.join(base, 'Film'); const footage = path.join(base, 'Footage');
    await mkdir(film); await mkdir(footage);
    await writeFile(path.join(footage, 'impact.mp4'), 'clip');
    await assert.rejects(addMediaForAgent(film, [path.join(footage, 'impact.mp4')], { ask: async () => false }), /said no, so nothing was copied/);
    assert.deepEqual(await readdir(film), [], 'nothing copied, not even the media folder');
    await assert.rejects(addMediaForAgent('', [path.join(footage, 'impact.mp4')], { ask: async () => true }), /Open a film/);
    await assert.rejects(addMediaForAgent(film, ['impact.mp4'], { ask: async () => true }), /not a full path/);
    await assert.rejects(addMediaForAgent(film, [path.join(footage, 'gone.mp4')], { ask: async () => true }), /There is no file/);
    // Studio Cut's refusal names the fix.
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info: async () => ({ seconds: 4, audio: true, video: true }), ffmpeg: async () => {}, fontFile: () => 'f', readBoard: async () => ({ shots: [] }) });
    await tools.run('cut_new', { name: 'edit' });
    await assert.rejects(tools.run('cut_edit', { cut: 'edit', edit: { command: 'addSequence', clips: [{ path: path.join(footage, 'impact.mp4') }] } }), /call add_media with its full path \(Studio asks the person once/);
  } finally { await done(); }
});
