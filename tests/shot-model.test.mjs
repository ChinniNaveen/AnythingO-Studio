// #187: the shot video model. H3 Ref2VA makes a character shot from the sheets, with no start frame. It is off until the
// person switches it on under Made with; then Auto picks per shot and a per-shot choice wins.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { SHEET_FPS, SHOT_MODELS, h3On, pickShotModel, sheetFrames, sheetGraph, sheetPrompt, sheetRefs, sheetSize, slowDriveWarning } from '../src/shot-model.mjs';
import { filmPlan } from '../src/film-run.mjs';
import { shotRoutes } from '../src/model-profiles.mjs';

const cast = [{ name: 'Sky', image: 'C:\\Films\\Sky sheet.png', description: 'young woman, red scarf, braid' }, { name: 'Ravi', image: '', description: 'old man' }];
const card = (extra) => ({ id: 's1', number: '1', scene: '1', characters: 'Sky', camera: 'Medium shot', location: 'Street', action: 'Sky walks.', lines: [], ...extra });
const ON = { makers: { h3: 'on' }, cast };

// Six sample cards from the issue: three that H3 should make, three that stay on Wan.
const SIX = {
  closeUp: card({ camera: 'Close-up on her face', location: 'Market street at dusk' }),
  indoor: card({ location: 'INT. Sky\'s bedroom, night' }),
  character: card({ camera: 'Medium shot', action: 'Sky looks at the lantern and smiles, her eyes wet.' }),
  rain: card({ camera: 'Close-up', action: 'Sky stands in heavy rain.', location: 'Street' }),
  storm: card({ camera: 'Medium close-up', location: 'Beach', lighting: 'Thunderstorm, lightning flashes' }),
  height: card({ camera: 'High angle looking down', location: 'Rooftop edge of a tower', action: 'Sky looks down at the city.' }),
};

test('with H3 switched on, Auto picks H3 for close-up, indoor and character cards, and Wan for rain, storm and height', () => {
  for (const key of ['closeUp', 'indoor', 'character']) assert.equal(pickShotModel(SIX[key], ON).model, 'h3', key);
  for (const key of ['rain', 'storm', 'height']) assert.equal(pickShotModel(SIX[key], ON).model, 'wan', key);
  assert.match(pickShotModel(SIX.closeUp, ON).why, /close-up/i);
  assert.match(pickShotModel(SIX.indoor, ON).why, /indoor/i);
  assert.match(pickShotModel(SIX.rain, ON).why, /rain|weather/i);
  assert.match(pickShotModel(SIX.height, ON).why, /height/i);
  for (const key of Object.keys(SIX)) assert.ok(pickShotModel(SIX[key], ON).auto, `${key} is Auto's pick`);
});

test('with H3 off (the default for a new film), every card uses Wan, exactly as before', () => {
  assert.equal(h3On({}), false);
  assert.equal(h3On({ makers: {} }), false);
  for (const shot of Object.values(SIX)) {
    assert.equal(pickShotModel(shot, { cast }).model, 'wan');
    assert.equal(pickShotModel({ ...shot, videoModel: 'h3' }, { cast }).model, 'wan', 'a saved H3 choice does nothing while H3 is off');
  }
  assert.match(pickShotModel({ ...SIX.closeUp, videoModel: 'h3' }, { cast }).why, /switched off|Made with/i);
});

test('a film whose videos are made online keeps H3 out (H3 runs on this PC)', () => {
  const online = { makers: { h3: 'on', video: 'fal-wan3' }, cast };
  assert.equal(pickShotModel(SIX.closeUp, online).model, 'wan');
  assert.match(pickShotModel(SIX.closeUp, online).why, /online/);
  assert.equal(pickShotModel(SIX.closeUp, { makers: { h3: 'on', video: 'local-wan' }, cast }).model, 'h3');
  assert.equal(pickShotModel(SIX.closeUp, { makers: { h3: 'on', video: 'auto' }, cast }).model, 'h3');
});

test('a per-shot choice wins over Auto, both ways', () => {
  const forced = pickShotModel({ ...SIX.rain, videoModel: 'h3' }, ON);
  assert.equal(forced.model, 'h3'); assert.equal(forced.auto, false); assert.match(forced.why, /you chose/i);
  const wan = pickShotModel({ ...SIX.closeUp, videoModel: 'wan' }, ON);
  assert.equal(wan.model, 'wan'); assert.equal(wan.auto, false);
  assert.equal(pickShotModel({ ...SIX.closeUp, videoModel: 'nonsense' }, ON).model, 'h3', 'an unknown value is Auto');
});

test('Auto keeps Wan when H3 cannot make the shot well, and leaves talking, text and exact-motion shots alone', () => {
  assert.equal(pickShotModel(card({ characters: 'Ravi', camera: 'Close-up' }), ON).model, 'wan', 'no sheet yet');
  assert.match(pickShotModel(card({ characters: 'Ravi', camera: 'Close-up' }), ON).why, /sheet/i);
  assert.equal(pickShotModel(card({ characters: '', camera: 'Close-up', action: 'A lantern on a table.' }), ON).model, 'wan', 'nobody in it');
  assert.equal(pickShotModel(card({ camera: 'Wide shot', location: 'Valley', action: 'Sky crosses the valley far away.' }), ON).model, 'wan', 'unclear: keep Wan');
  assert.equal(pickShotModel(card({ route: 'exact', camera: 'Close-up' }), ON).model, 'wan', '3D layout frames');
  assert.equal(pickShotModel(card({ lines: [{ speaker: 'Sky', line: 'Hi', screen: 'on' }], camera: 'Close-up' }), ON).model, 'talk');
  assert.equal(pickShotModel(card({ editOnly: true }), ON).model, 'text');
  // A shot the person chose H3 for still can't run without a sheet: it says so instead of failing in ComfyUI.
  const noSheet = pickShotModel(card({ characters: 'Ravi', videoModel: 'h3' }), ON);
  assert.equal(noSheet.model, 'h3'); assert.match(noSheet.problem, /sheet/i);
});

test('every model the card can show has a label and words, and the H3 one names MiniMax H3 (its licence asks for it)', () => {
  for (const key of ['auto', 'h3', 'wan']) assert.ok(SHOT_MODELS[key].label && SHOT_MODELS[key].words, key);
  assert.match(SHOT_MODELS.h3.label + SHOT_MODELS.h3.words, /MiniMax H3/);
});

test('the references are each named person\'s sheet, then the place, at most 9, with a line saying who each is', () => {
  const refs = sheetRefs(card({ characters: 'Sky and Ravi' }), { cast, plate: 'C:\\Films\\street.png' });
  assert.deepEqual(refs.pictures, ['C:\\Films\\Sky sheet.png', 'C:\\Films\\street.png']);
  assert.match(refs.roles[0], /^Sky: young woman, red scarf, braid/);
  assert.match(refs.roles[1], /place/);
  const many = Array.from({ length: 12 }, (_, i) => ({ name: `P${i}`, image: `p${i}.png` }));
  assert.equal(sheetRefs({ characters: many.map((c) => c.name).join(', ') }, { cast: many, plate: 'x.png' }).pictures.length, 9);
});

test('the prompt names every picture, keeps faces and clothes, and joins the clip parts into one shot', () => {
  const text = sheetPrompt({ prompt: 'Sky turns. // She smiles.', roles: ['Sky: young woman', 'the place and colours'] });
  assert.match(text, /<Picture 1> is Sky: young woman\./);
  assert.match(text, /<Picture 2> is the place and colours\./);
  assert.match(text, /Faces, hair, clothes and the place stay exactly as in the pictures/);
  assert.doesNotMatch(text, /\/\//);
  assert.doesNotMatch(text, /control video/i, 'there is no control video in a sheet shot');
  assert.throws(() => sheetPrompt({ prompt: '  ', roles: [] }), /what the shot shows/);
});

test('length is the longest 17k+5 that fits the shot, and size follows the film shape', () => {
  assert.equal(SHEET_FPS, 24);
  assert.equal(sheetFrames(5), 107);
  assert.equal(sheetFrames(3), 56);
  assert.equal(sheetFrames(0), 107, 'no length set: the usual 5 s shot');
  assert.deepEqual(sheetSize('tall'), { width: 576, height: 1024 });
  assert.deepEqual(sheetSize('wide'), { width: 1024, height: 576 });
});

test('the graph is H3 Ref2VA with the tested settings, the pictures as references and no start frame or control', () => {
  const graph = sheetGraph({ pictures: ['sky.png', 'street.png'], prompt: 'References: <Picture 1> is Sky.\nSky turns.', width: 576, height: 1024, length: 107, seed: 7, prefix: 'shot-1' });
  const types = Object.values(graph).map((n) => n.class_type);
  assert.ok(types.includes('MiniMaxH3ReferenceToVideo'));
  for (const gone of ['MiniMaxH3ImageToVideo', 'MiniMaxH3FunControlNetApply', 'LoadVideo', 'Canny']) assert.ok(!types.includes(gone), gone);
  assert.equal(graph.base.inputs.unet_name, 'minimax_h3_ref2va_pruned_int8_convrot.safetensors');
  assert.equal(graph.lora.inputs.lora_name, 'pika_h3_flex_turbo_4step_ref2va_lite_r32.safetensors');
  assert.equal(graph.lora.inputs.strength_model, 1);
  assert.equal(graph.shift.inputs.shift_video, 12); assert.equal(graph.shift.inputs.shift_audio, 3);
  assert.equal(graph.sigmas.inputs.steps, 4); assert.equal(graph.sampler.inputs.sampler_name, 'euler'); assert.equal(graph.sigmas.inputs.scheduler, 'simple');
  assert.deepEqual(graph.guider.inputs.model, ['shift', 0], 'cfg 1: a plain guider straight on the shifted model');
  assert.deepEqual(graph.refs.inputs['ref_images.ref_image_0'], ['picture1', 0]);
  assert.deepEqual(graph.refs.inputs['ref_images.ref_image_1'], ['picture2', 0]);
  assert.equal(graph.picture2.inputs.image, 'street.png');
  assert.equal(graph.refs.inputs.width, 576); assert.equal(graph.refs.inputs.length, 107);
  assert.equal(graph.save.inputs.filename_prefix, 'shot-1');
  assert.throws(() => sheetGraph({ pictures: [], prompt: 'x', width: 576, height: 1024, length: 107 }), /sheet/);
  assert.throws(() => sheetGraph({ pictures: ['a.png'], prompt: 'x', width: 576, height: 1024, length: 100 }), /17k\+5/);
});

test('a model on a USB or SD drive gets a warning; NVMe, SATA and unknown drives do not', () => {
  assert.match(slowDriveWarning({ bus: 'USB', drive: 'E:' }), /E:.*USB/);
  assert.match(slowDriveWarning({ bus: 'SD', drive: 'G:' }), /G:/);
  for (const bus of ['NVMe', 'SATA', 'RAID', '', undefined]) assert.equal(slowDriveWarning({ bus, drive: 'D:' }), '', String(bus));
});

test('the night plan makes H3 shots with no frames: no frame or check steps, straight to the video', () => {
  const board = { makers: { h3: 'on' }, cast, scenes: [{ scene: '1', pictures: ['street.png'] }], shots: [
    { ...SIX.closeUp, id: 'a', number: '1' },
    { ...SIX.rain, id: 'b', number: '2' },
  ] };
  const first = filmPlan(board, { phased: true, checks: true });
  assert.deepEqual(first.steps.map((s) => [s.shot.id, s.phase]), [['b', 'first']], 'only the Wan shot needs a first frame');
  const later = filmPlan({ ...board, shots: [board.shots[0], { ...board.shots[1], start: 'b1.png', end: 'b2.png', checks: { 'b1.png': { ok: true }, 'b2.png': { ok: true } } }] }, { phased: true, checks: true });
  assert.equal(later.stage, 'videos');
  assert.deepEqual(later.steps.map((s) => [s.shot.id, s.phase]), [['a', 'shot'], ['b', 'shot']]);
  // With H3 off the same film is planned exactly as before.
  assert.deepEqual(filmPlan({ ...board, makers: {} }, { phased: true, checks: true }).steps.map((s) => s.shot.id), ['a', 'b']);
  // The plain (not phased) plan skips H3 shots' frames too.
  assert.deepEqual(filmPlan(board).steps.map((s) => s.shot.id), ['b']);
});

test('What Auto picks lists H3 shots on their own line, only when H3 is on', () => {
  const board = { makers: { h3: 'on' }, cast, scenes: [], shots: [{ ...SIX.closeUp, id: 'a', number: '1' }, { ...SIX.rain, id: 'b', number: '2' }] };
  const routes = shotRoutes(board);
  const sheet = routes.find((r) => r.route === 'sheet');
  assert.deepEqual(sheet.shots, ['1']); assert.equal(sheet.model, 'MiniMax H3');
  assert.deepEqual(routes.find((r) => r.route === 'video').shots, ['2']);
  assert.ok(!shotRoutes({ ...board, makers: {} }).some((r) => r.route === 'sheet'));
});

test('the per-shot choice and the film\'s H3 switch are saved and still there after reopening the film', async () => {
  const { writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { readFilmBoard, updateFilmDetails } = await import('../electron/film-board.mjs');
  const root = await mkdtemp(join(tmpdir(), 'shot-model-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'First', camera: 'Close-up', characters: 'Sky', lines: [] }] }));
  let board = await readFilmBoard(root);
  assert.equal(h3On(board), false, 'a new film has H3 off');
  assert.equal(board.shots[0].videoModel, '');
  await updateFilmDetails(root, { makers: { h3: 'on' } });
  await updateFilmDetails(root, { shotDetails: { id: '1.1', videoModel: 'wan' } });
  board = await readFilmBoard(root);
  assert.equal(h3On(board), true);
  assert.equal(board.shots[0].videoModel, 'wan');
  await updateFilmDetails(root, { shotDetails: { id: '1.1', videoModel: 'something else' } });
  assert.equal((await readFilmBoard(root)).shots[0].videoModel, '', 'anything else is Auto');
  await updateFilmDetails(root, { makers: { h3: '' } });
  assert.equal(h3On(await readFilmBoard(root)), false, 'switched off again');
});

test('a scene run makes an H3 shot from the sheet and the place, with no frames, and leaves Wan shots as they were', async () => {
  const { writeFile, readFile, copyFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { runScene } = await import('../electron/film-scene.mjs');
  const { readFilmBoard, updateFilmDetails } = await import('../electron/film-board.mjs');
  const root = await mkdtemp(join(tmpdir(), 'sheet-run-'));
  const sheet = join(root, 'sky sheet.png'); const place = join(root, 'room.png');
  await writeFile(sheet, 'x'); await writeFile(place, 'x');
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }],
    cast: [{ name: 'Sky', image: sheet, description: 'Young woman, red scarf.' }],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Close', characters: 'Sky', action: 'Sky smiles.', camera: 'Close-up', location: 'Her room', videoPrompt: '0-2s: she looks up. // 2-5s: she smiles.', duration: 5, lines: [] },
      { id: '1.2', number: '1.2', scene: '1', title: 'Rain', characters: 'Sky', action: 'Sky runs through the rain.', camera: 'Wide', location: 'Street', lines: [] }] }));
  await updateFilmDetails(root, { makers: { h3: 'on', frames: 'both' } }); // #257: the Wan shot keeps its 2 frames as before
  await updateFilmDetails(root, { scenePicture: { scene: '1', number: 1, file: place } });
  const jobs = [];
  const fetcher = async (url, options) => {
    if (url.endsWith('/prompt')) { jobs.push(JSON.parse(options.body).prompt); return { ok: true, json: async () => ({ prompt_id: String(jobs.length) }) }; }
    const id = url.split('/').pop();
    const video = Object.values(jobs[id - 1]).some((node) => node.class_type === 'SaveVideo');
    return { ok: true, json: async () => ({ [id]: { status: { completed: true }, outputs: { 1: { images: [{ filename: video ? `c${id}.mp4` : `p${id}.png`, subfolder: '', type: 'output' }] } } } }) };
  };
  const finished = []; const said = [];
  const template = JSON.parse(await readFile(new URL('../src/video-graph.json', import.meta.url), 'utf8'));
  const tools = (extra = {}) => ({ fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, upload: async (file) => ({ filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }),
    save: async (url, file) => { await writeFile(file, url); return file; }, join: async (parts, list, final) => { await copyFile(parts[0], final); },
    template,
    finishSheet: async (raw, out, shape) => { finished.push({ raw, out, shape }); await copyFile(raw, out); },
    h3Drive: async () => 'The MiniMax H3 model is on E: USB drive.', emit: (e) => said.push(e.text), ...extra });

  await runScene(root, '1', 'frames', tools());
  let board = await readFilmBoard(root);
  assert.equal(board.shots[0].start, null, 'the H3 shot gets no frames');
  assert.ok(board.shots[1].start && board.shots[1].end, 'the rain shot gets its 2 frames as before');
  assert.ok(said.some((t) => /needs no frames/.test(t)));
  const framesJobs = jobs.length;

  await runScene(root, '1', 'videos', tools());
  board = await readFilmBoard(root);
  const h3 = jobs.slice(framesJobs).find((job) => Object.values(job).some((n) => n.class_type === 'MiniMaxH3ReferenceToVideo'));
  assert.ok(h3, 'an H3 job was sent');
  assert.equal(h3.picture1.inputs.image, 'sky sheet.png');
  assert.equal(h3.picture2.inputs.image, 'room.png');
  assert.match(h3.refs.inputs.prompt, /<Picture 1> is Sky: Young woman, red scarf\./);
  assert.match(h3.refs.inputs.prompt, /0-1\.78 s: she looks up\. 1\.78-4\.46 s: she smiles/); // #287: the marks fit the real 107-frame take (about 4.46 s)
  assert.equal(h3.refs.inputs.length, 107); assert.equal(h3.refs.inputs.width, 1024);
  assert.ok(jobs.slice(framesJobs).some((job) => job[12]?.class_type === 'WanFirstLastFrameToVideo'), 'the rain shot still goes to Wan');
  assert.match(board.shots[0].picked, /-1080p32\.mp4$/);
  assert.equal(finished.length, 1); assert.match(finished[0].raw, /-h3-raw\.mp4$/);
  assert.equal(said.filter((t) => /USB/.test(t)).length, 1, 'the slow-drive warning is said once');

  // A per-shot choice of Wan sends the close-up back to frames.
  await updateFilmDetails(root, { shotDetails: { id: '1.1', videoModel: 'wan' } });
  const before = jobs.length;
  await runScene(root, '1', 'frames', tools({ only: '1.1' }));
  assert.equal(jobs.length - before, 2, 'now it gets its first and last frame');
});

test('review fixes: outdoor places are not indoors, INT. is, a chosen H3 shot with no sheet waits, and H3 shots count in the time left', async () => {
  assert.equal(pickShotModel(card({ camera: 'Wide shot', location: 'Outside the house, the road', action: 'Sky walks.' }), ON).model, 'wan');
  assert.equal(pickShotModel(card({ camera: 'Wide shot', location: 'Desert, studio lights off', action: 'Sky walks.' }), ON).model, 'wan');
  assert.equal(pickShotModel(card({ camera: 'Wide shot', location: 'INT. STATION - NIGHT', action: 'Sky walks.' }), ON).model, 'h3');
  const board = { makers: { h3: 'on' }, cast, scenes: [], shots: [{ ...card({ characters: 'Ravi', videoModel: 'h3' }), id: 'r', number: '4' }] };
  const plan = filmPlan(board, { phased: true });
  assert.deepEqual(plan.steps, []);
  assert.match(plan.waiting[0].why, /no character sheet/);
  const { estimateCost } = await import('../src/model-profiles.mjs');
  const one = { makers: { h3: 'on' }, cast, scenes: [], shots: [{ ...SIX.closeUp, id: 'a', number: '1' }] };
  const cost = estimateCost(one, one.makers);
  assert.ok(cost.minutes >= 1.5, `minutes ${cost.minutes}`);
  assert.ok(cost.lines.some((l) => /MiniMax H3/.test(l)));
});
