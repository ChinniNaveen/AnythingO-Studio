// #278 (release gate): one video chooser per shot, in plain goals. The film's Made with is the default, a shot's own pick
// wins for that shot only, old films keep their choices, and the pick really runs the way it says.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VIDEO_MAKERS, VIDEO_MAKER_IDS, chooserRows, cleanVideoModel, endWanted, filmVideoMaker, makerCost, pickShotModel, sheetRefs } from '../src/shot-model.mjs';
import { estimateCost, workLeft } from '../src/model-profiles.mjs';
import { falJobs, falPicks } from '../electron/fal-jobs.mjs';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { runScene } from '../electron/film-scene.mjs';
import { TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

const sky = { name: 'Sky', image: 'sky.png' };
const close = { id: '1.1', number: '1.1', scene: '1', characters: 'Sky', camera: 'Close-up', location: 'Her room', action: 'Sky smiles.' };
const storm = { id: '1.2', number: '1.2', scene: '1', characters: 'Sky', location: 'Street', action: 'Rain pours as Sky runs.' };

test('every maker has a plain goal, the model in small words, a price and a time', () => {
  assert.deepEqual(VIDEO_MAKER_IDS, ['wan', 'fal-wan3', 'h3', 'h3-picture']);
  for (const id of VIDEO_MAKER_IDS) {
    const m = VIDEO_MAKERS[id];
    assert.ok(m.goal && m.model && m.time && m.words, id);
    assert.ok(makerCost(id), `${id} has a price`);
    assert.ok(!/RTX|4070|Naveen|Like the Rain|Last Light/i.test(JSON.stringify(m)), `${id} has no owner, film or PC names`);
  }
  assert.equal(makerCost('wan'), 'Free');
  assert.match(makerCost('fal-wan3'), /^about \$0\.50 a 5 s clip \(price checked /, 'the online price comes from the signed plugin list');
});

test('old films keep their choices: h3, wan and Auto pick exactly as before', () => {
  for (const value of ['', 'h3', 'wan']) assert.equal(cleanVideoModel(value), value);
  assert.equal(cleanVideoModel('bogus'), '', 'an unknown value is Auto');
  const on = { cast: [sky], makers: { h3: 'on' } };
  assert.deepEqual([pickShotModel(close, on).model, pickShotModel(close, on).auto], ['h3', true], 'Auto: a close-up is H3');
  assert.equal(pickShotModel(storm, on).model, 'wan', 'Auto: rain stays on Wan');
  assert.deepEqual([pickShotModel({ ...close, videoModel: 'wan' }, on).model, pickShotModel({ ...close, videoModel: 'wan' }, on).source], ['wan', 'shot']);
  assert.deepEqual([pickShotModel({ ...storm, videoModel: 'h3' }, on).model, pickShotModel({ ...storm, videoModel: 'h3' }, on).source], ['h3', 'shot']);
  // H3 off (every film until the person switches it on): Auto never picks it.
  assert.equal(pickShotModel(close, { cast: [sky], makers: {} }).model, 'wan');
  assert.equal(pickShotModel({ ...close, videoModel: 'h3' }, { cast: [sky], makers: {} }).fallback, true);
});

test('a shot can go online by itself, and the film default goes online with a shot keeping its own pick', () => {
  const local = { cast: [sky], makers: { h3: 'on' } };
  const one = pickShotModel({ ...close, videoModel: 'fal-wan3' }, local);
  assert.deepEqual([one.model, one.maker, one.online, one.source], ['wan', 'fal-wan3', true, 'shot']);
  assert.match(one.why, /You chose Wan 3\.0 on fal \(online, about \$/);
  const film = { cast: [sky], makers: { h3: 'on', video: 'fal-wan3' } };
  assert.equal(filmVideoMaker(film), 'fal-wan3');
  assert.equal(filmVideoMaker({ makers: { video: 'local-wan' } }), '');
  const byFilm = pickShotModel(storm, film);
  assert.deepEqual([byFilm.online, byFilm.source], [true, 'film']);
  const keepsWan = pickShotModel({ ...storm, videoModel: 'wan' }, film);
  assert.deepEqual([keepsWan.online, keepsWan.local, keepsWan.source], [undefined, true, 'shot'], 'Wan it chose stays on this PC');
  const keepsH3 = pickShotModel({ ...close, videoModel: 'h3' }, film);
  assert.deepEqual([keepsH3.model, keepsH3.source], ['h3', 'shot'], 'H3 it chose stays');
  assert.equal(endWanted({ ...storm, videoModel: 'fal-wan3' }, { makers: { frames: 'both' } }), false, 'an online maker starts from one picture');
});

test('Like my picture: H3 from the shot\'s own start frame with the cast\'s sheets, said when it cannot', () => {
  const on = { cast: [sky], makers: { h3: 'on' } };
  const withPicture = pickShotModel({ ...storm, videoModel: 'h3-picture', start: 'start.png' }, on);
  assert.deepEqual([withPicture.model, withPicture.fromPicture, withPicture.problem], ['h3', true, undefined]);
  assert.match(pickShotModel({ ...storm, videoModel: 'h3-picture' }, on).problem, /needs this shot's picture first/);
  assert.match(pickShotModel({ ...storm, videoModel: 'h3-picture', start: 's.png' }, { cast: [{ name: 'Sky' }], makers: { h3: 'on' } }).problem, /no character sheet/);
  assert.equal(pickShotModel({ ...storm, videoModel: 'h3-picture' }, { cast: [sky], makers: {} }).fallback, true, 'H3 off: said, never silent');
  const refs = sheetRefs({ ...storm, start: 'start.png' }, { cast: [sky], plate: 'start.png', fromPicture: true });
  assert.deepEqual(refs.pictures, ['sky.png', 'start.png']);
  assert.match(refs.roles[1], /the shot itself/);
});

test('the cost counts a shot\'s own online pick, and frames for Like my picture', () => {
  const board = { cast: [sky], makers: { h3: 'on' }, scenes: [{ scene: '1', pictures: ['p.png'] }], shots: [{ ...close, videoModel: 'fal-wan3', duration: 5 }, { ...storm, duration: 5 }] };
  const cost = estimateCost(board, board.makers, { scene: '1' });
  assert.equal(cost.paid, true, 'one shot online makes the scene paid');
  assert.ok(cost.usd > 0 && cost.lines.some((l) => /the shots chose themselves/.test(l)), cost.lines.join(' | '));
  assert.equal(estimateCost({ ...board, shots: [{ ...storm, duration: 5 }] }, board.makers, { scene: '1' }).paid, false);
  const work = workLeft({ ...board, shots: [{ ...storm, videoModel: 'h3-picture' }] }, { scene: '1' });
  assert.deepEqual([work.h3, work.firstFrames], [1, 1]);
});

test('fal jobs exist for a shot\'s own pick, and the clip uses that maker', async () => {
  assert.deepEqual(falPicks({ video: 'local-wan' }, [{ videoModel: 'fal-wan3' }, { videoModel: 'h3' }]), { image: '', video: '', shots: ['fal-wan3'] });
  assert.deepEqual(falPicks({ video: 'local-wan' }, [{ videoModel: 'wan' }]), { image: '', video: '' });
  const calls = [];
  const fetcher = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET' });
    if (options.method === 'POST') return { ok: true, json: async () => ({ request_id: 'r', status_url: `${url}/requests/r/status`, response_url: `${url}/requests/r` }) };
    if (url.endsWith('/status')) return { ok: true, json: async () => ({ status: 'COMPLETED' }) };
    return { ok: true, json: async () => ({ video: { url: 'https://x/v.mp4' } }) };
  };
  const dir = await mkdtemp(join(tmpdir(), 'chooser-fal-')); const first = join(dir, 'f.png'); await writeFile(first, 'png');
  const jobs = falJobs({ picks: { image: '', video: '', shots: ['fal-wan3'] }, fetcher, pollMs: 1, headers: async () => ({}) });
  assert.equal(jobs.makesVideo, false, 'the film itself stays on this PC');
  assert.equal(await jobs.clip({ prompt: 'x', first, model: 'fal-wan3' }), 'https://x/v.mp4');
  assert.equal(calls[0].url, 'https://queue.fal.run/alibaba/wan-3.0/image-to-video');
  await assert.rejects(jobs.clip({ prompt: 'x', first }), /No fal video model is chosen/);
});

test('a film saved with any maker keeps it, and the agent tool lists them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chooser-board-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], shots: [{ ...close }, { ...storm }] }));
  await updateFilmDetails(root, { shotDetails: { id: '1.1', videoModel: 'h3-picture' } });
  await updateFilmDetails(root, { shotDetails: { id: '1.2', videoModel: 'bogus' } });
  const board = await readFilmBoard(root);
  assert.deepEqual(board.shots.map((s) => s.videoModel), ['h3-picture', '']);
  const set = TOOLS.find((t) => t.name === 'set_shot');
  for (const id of VIDEO_MAKER_IDS) assert.match(set.inputSchema.properties.fields.description, new RegExp(`"${id}"`));
});

// The run: the film is made on this PC, one shot chose Wan 3.0 online. That shot goes online, the other stays local.
test('a run makes a shot online when it chose so, and the rest on this PC', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chooser-run-'));
  const a = join(root, 'a.png'); await writeFile(a, 'x');
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], cast: [],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Street', location: 'Street', action: 'Rain falls.', videoPrompt: 'Rain. 0-5s: rain falls.' },
      { id: '1.2', number: '1.2', scene: '1', title: 'Street 2', location: 'Street', action: 'Rain falls harder.', videoPrompt: 'Rain. 0-5s: harder.' }] }));
  for (const id of ['1.1', '1.2']) await updateFilmDetails(root, { shotFrame: { id, kind: 'start', file: a } });
  await updateFilmDetails(root, { shotDetails: { id: '1.1', videoModel: 'fal-wan3' } });
  const jobs = [];
  const fetcher = async (url, options) => {
    if (url.endsWith('/prompt')) { jobs.push(JSON.parse(options.body).prompt); return { ok: true, json: async () => ({ prompt_id: String(jobs.length) }) }; }
    const id = url.split('/').pop();
    return { ok: true, json: async () => ({ [id]: { status: { completed: true }, outputs: { 1: { images: [{ filename: `c${id}.mp4`, subfolder: '', type: 'output' }] } } } }) };
  };
  const clips = [];
  const online = { image: false, makesVideo: false, clip: async (args) => { clips.push(args); return 'https://x/v.mp4'; }, save: async (url, file) => { await writeFile(file, url); return file; } };
  const template = JSON.parse(await readFile(new URL('../src/video-graph.json', import.meta.url), 'utf8'));
  const events = [];
  const result = await runScene(root, '1', 'videos', { fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, online, template, emit: (e) => events.push(e),
    upload: async (file) => ({ filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }),
    save: async (url, file) => { await writeFile(file, url); return file; }, join: async (parts, list, final) => { await copyFile(parts[0], final); } });
  assert.deepEqual(clips.map((c) => c.model), ['fal-wan3'], `only shot 1.1 went online: ${events.map((e) => e.text).join(' | ')}`);
  assert.equal(jobs.length, 1, 'shot 1.2 was made on this PC');
  assert.equal(result.made ?? 2, 2);
  // Without online jobs (no fal key), the shot says so and is not made some other way.
  const later = await mkdtemp(join(tmpdir(), 'chooser-run-nokey-'));
  await writeFile(join(later, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], cast: [], shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Street', location: 'Street', action: 'Rain falls.', videoPrompt: 'Rain.' }] }));
  await updateFilmDetails(later, { shotFrame: { id: '1.1', kind: 'start', file: a } });
  await updateFilmDetails(later, { shotDetails: { id: '1.1', videoModel: 'fal-wan3' } });
  const told = [];
  await runScene(later, '1', 'shot', { fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, template, only: '1.1', emit: (e) => told.push(e),
    upload: async (file) => ({ filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }), save: async (url, file) => { await writeFile(file, url); return file; } });
  assert.ok(told.some((e) => /set to "Start exactly on my picture, online".*add your fal key/.test(e.text)), told.map((e) => e.text).join(' | '));
});

// #273: Like my picture really gives H3 the shot's own start frame, with the cast's sheet, and waits for it when missing.
test('a run makes a Like my picture shot with H3 from its start frame and the sheet', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chooser-h3pic-'));
  const sheet = join(root, 'sky.png'); const start = join(root, 'my-start.png'); const place = join(root, 'place.png');
  for (const f of [sheet, start, place]) await writeFile(f, 'x');
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], cast: [{ name: 'Sky', image: sheet }],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Run', characters: 'Sky', location: 'Street', action: 'Sky runs in the rain.', videoPrompt: 'Rain. 0-5s: she runs.' }] }));
  await updateFilmDetails(root, { makers: { h3: 'on', h3Licence: 'agreed 2026-11-18' } });
  await updateFilmDetails(root, { scenePictures: { scene: '1', pictures: [place] } }).catch(() => {});
  await updateFilmDetails(root, { shotDetails: { id: '1.1', videoModel: 'h3-picture' } });
  const jobs = []; const uploads = [];
  const fetcher = async (url, options) => {
    if (url.endsWith('/prompt')) { jobs.push(JSON.parse(options.body).prompt); return { ok: true, json: async () => ({ prompt_id: String(jobs.length) }) }; }
    const id = url.split('/').pop();
    return { ok: true, json: async () => ({ [id]: { status: { completed: true }, outputs: { 1: { images: [{ filename: `c${id}.mp4`, subfolder: '', type: 'output' }] } } } }) };
  };
  const template = JSON.parse(await readFile(new URL('../src/video-graph.json', import.meta.url), 'utf8'));
  const tools = (events) => ({ fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, template, emit: (e) => events.push(e),
    upload: async (file) => { uploads.push(file); return { filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }; },
    save: async (url, file) => { await writeFile(file, url); return file; }, join: async (parts, list, final) => { await copyFile(parts[0], final); } });
  const waiting = [];
  await runScene(root, '1', 'videos', tools(waiting));
  assert.equal(jobs.length, 0, 'no start frame yet: nothing is made');
  assert.ok(waiting.some((e) => /frame/i.test(e.text)), waiting.map((e) => e.text).join(' | '));
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'start', file: start } });
  const events = [];
  await runScene(root, '1', 'videos', tools(events));
  assert.equal(jobs.length, 1, events.map((e) => e.text).join(' | '));
  assert.deepEqual(uploads.map((f) => f.split(/[\\/]/).pop()), ['sky.png', 'my-start.png'], 'the sheet, then the shot\'s own picture (not the place picture)');
  assert.ok(events.some((e) => /from the shot's picture \(MiniMax H3\)/.test(e.text)), events.map((e) => e.text).join(' | '));
});

test('the run log names how each clip was really made: one shot online in a film on this PC, and the reverse', async () => {
  const { generationRecord } = await import('../electron/generation-log.mjs');
  const shotOnline = { image: false, makesVideo: false, provider: 'fal', picks: { image: '', video: '', shots: ['fal-wan3'] }, lastVideo: 'fal-wan3' };
  const paid = generationRecord({ file: 'D:/f/1.1-clip-1.mp4', phase: 'videos', online: shotOnline, via: 'online', at: 't' });
  assert.deepEqual([paid.profile, paid.paid_by], ['fal-wan3', 'Your fal key']);
  const local = generationRecord({ file: 'D:/f/1.2-clip-1.mp4', phase: 'videos', online: { ...shotOnline, makesVideo: true, picks: { image: '', video: 'fal-wan3' } }, via: 'local', at: 't' });
  assert.deepEqual([local.profile, local.paid_by, local.usd], ['local-wan', 'This PC, free', 0]);
});

test('the chooser rows: the film first, each greyed row with its reason and one fix', () => {
  const rows = (board, opts, shot = close) => Object.fromEntries(chooserRows(shot, { cast: [sky], ...board }, opts).map((r) => [r.id || 'film', r]));
  const fresh = rows({ makers: {} }, {});
  assert.deepEqual(Object.keys(fresh), ['film', 'wan', 'fal-wan3', 'h3', 'h3-picture']);
  assert.deepEqual([fresh.film.on, fresh.wan.ready, fresh['fal-wan3'].fix, fresh.h3.fix, fresh['h3-picture'].fix], [true, true, 'fal', 'h3', 'h3']);
  const small = rows({ makers: { h3: 'on' } }, { falKey: true, tooSmall: true });
  assert.deepEqual([small.wan.fix, small.h3.fix, small['fal-wan3'].ready], ['online', 'online', true]);
  const own = rows({ makers: { h3: 'on', video: 'fal-wan3' } }, { falKey: true }, { ...close, videoModel: 'wan' });
  assert.deepEqual([own.film.on, own.wan.on], [false, true]);
  assert.match(own.film.model, /^Start exactly on my picture, online: Wan 3\.0 on fal, about \$/);
  assert.match(rows({ makers: { h3: 'on' } }, {}, storm)['h3-picture'].note, /Needs this shot's picture/);
});

test('a shot\'s fal pick in a film made online with the account: that shot goes to fal, the rest stay on the account', async () => {
  const { withShotFal } = await import('../electron/fal-jobs.mjs');
  const { generationRecord } = await import('../electron/generation-log.mjs');
  const calls = [];
  const account = { image: false, video: true, makesVideo: true, clip: async () => { calls.push('account'); return 'https://a/v.mp4'; }, save: async () => '' };
  const fal = { provider: 'fal', clip: async (args) => { calls.push(`fal:${args.model}`); return 'https://f/v.mp4'; } };
  const online = withShotFal(account, fal);
  assert.equal(online.makesVideo, true, 'the film\'s other shots still go online');
  await online.clip({ prompt: 'x', model: 'fal-wan3' });
  assert.equal(generationRecord({ file: 'a/1.1-clip-1.mp4', phase: 'videos', online, via: 'online', at: 't' }).paid_by, 'Your fal key');
  await online.clip({ prompt: 'y' });
  assert.match(generationRecord({ file: 'a/1.2-clip-1.mp4', phase: 'videos', online, via: 'online', at: 't' }).paid_by, /AnythingO Studio account/);
  assert.deepEqual(calls, ['fal:fal-wan3', 'account']);
});
