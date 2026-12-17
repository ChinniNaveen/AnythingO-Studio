import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { writeFile, readFile, copyFile, stat, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planClips, clipLength, needsVoice, stepsFor, runScene, sceneFlowFile, sceneClips, writeSceneFlows, makeFilmPictures, missingPictures, commercialFirstFrameGraph, QWEN_2512_GGUF, sheetPrompt, placePrompt } from '../electron/film-scene.mjs';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { shotPrompts, withoutSound } from '../src/shot-prompt.mjs';
import { talkFrames, talkGraph, talkProblem, talkSides } from '../electron/film-voice.mjs';

test('a clip is 3 s or 5 s, and a longer shot is two clips cut at a time mark', () => {
  assert.equal(clipLength(2), 3); assert.equal(clipLength(4), 5);
  const short = planClips('Look. 0-2s: he waits. 2-4s: he turns.');
  assert.equal(short.clips.length, 1); assert.equal(short.clips[0].seconds, 5); assert.equal(short.last, 'he turns.'); assert.equal(short.middle, '');
  const long = planClips('Look. 0-3s: she comes. // 3-6s: she sits.');
  assert.deepEqual(long.clips.map((c) => c.seconds), [3, 3]);
  assert.equal(long.clips[1].text, 'Look. 0-3s: she sits.');
  assert.equal(long.middle, 'she comes.');
  assert.equal(planClips('Just rain.').clips[0].seconds, 5);
});

test('talking and close shots are recognised', () => {
  assert.ok(needsVoice({ lines: [{ screen: 'on-screen', line: 'Hi' }] }));
  assert.ok(!needsVoice({ lines: [{ screen: 'voiceover', line: 'Hi' }] }));
  assert.equal(stepsFor({ camera: 'Macro close-up' }), 100);
  assert.equal(stepsFor({ camera: 'Wide' }), 80);
});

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
  const root = await mkdtemp(join(tmpdir(), 'film-scene-'));
  const sheet = join(root, 'surya.png');
  await writeFile(sheet, 'x');
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }],
    cast: [{ name: 'Surya', image: sheet, description: 'Wavy hair.' }],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Quiet', characters: 'Surya', action: 'He sits.', camera: 'Wide', videoPrompt: 'Look. 0-2s: he sits. 2-5s: he breathes.', stillPrompt: 'Surya (Image 1) sits.', lines: [] },
      { id: '1.2', number: '1.2', scene: '1', title: 'Talks', characters: 'Surya', action: 'He talks.', camera: 'Close-up', lines: [{ speaker: 'Surya', screen: 'on-screen', line: 'Hi' }] }] }));
  // #257: these tests are about start and end frames, so the film draws both (Studio's default draws an end frame only when asked).
  await updateFilmDetails(root, { makers: { frames: 'both' } });
  return root;
}
const tools = (root, comfy, extra = {}) => ({ fetcher: comfy.fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, upload: async (file) => ({ filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }),
  save: async (url, file) => { await writeFile(file, url); return file; }, join: async (parts, list, final) => { await copyFile(parts[0], final); },
  template: JSON.parse(await0.template), ...extra });
const await0 = { template: await readFile(new URL('../src/video-graph.json', import.meta.url), 'utf8') };

test('Make this scene makes frames, stops, then videos, skips what is done and writes one flow card per shot', async () => {
  const root = await film();
  const comfy = fakeComfy();
  const events = [];
  await runScene(root, '1', 'frames', tools(root, comfy, { emit: (e) => events.push(e) }));
  let board = await readFilmBoard(root);
  const quiet = board.shots.find((s) => s.id === '1.1'); const talks = board.shots.find((s) => s.id === '1.2');
  assert.ok(quiet.start && quiet.end, 'a quiet shot gets 2 frames');
  assert.ok(talks.start && !talks.end, 'a talking shot gets its picture only');
  assert.equal(comfy.jobs.length, 3, 'one first frame each, one last frame');
  assert.ok(comfy.jobs[0][6].inputs.prompt.includes('<image1> is a reference sheet with several views of one single Surya'));
  assert.equal(comfy.jobs[0][8].inputs.steps, 80);
  assert.equal(comfy.jobs[0][2].inputs.device, 'cpu', 'the reference cache is never left to switch itself off');
  assert.ok(!comfy.jobs[0][6].inputs.prompt.includes('(Image 1)'));
  assert.equal(comfy.jobs[1][13].inputs.steps, 8);
  assert.ok(comfy.jobs[1][7].inputs.prompt.includes('Change only this: he breathes.'));
  assert.equal(comfy.jobs[2][8].inputs.steps, 100, 'the close shot gets more steps');
  assert.equal(events.at(-1).done, true);
  assert.ok(!comfy.jobs.some((job) => Object.values(job).some((n) => n.class_type === 'SaveVideo')), 'no video before the check');

  await runScene(root, '1', 'frames', tools(root, comfy));
  assert.equal(comfy.jobs.length, 3, 'finished frames are not made again');

  await runScene(root, '1', 'videos', tools(root, comfy));
  board = await readFilmBoard(root);
  assert.ok(board.shots.find((s) => s.id === '1.1').picked.endsWith('-1080p32.mp4'));
  assert.ok(!board.shots.find((s) => s.id === '1.2').picked, 'a talking shot waits for its voice');
  const video = comfy.jobs.at(-1);
  assert.equal(video[12].class_type, 'WanFirstLastFrameToVideo');
  assert.equal(video[12].inputs.length, 81);
  assert.equal(video.scale.inputs.upscale_method, 'lanczos');
  assert.equal(video[16].inputs.fps, 32);

  const count = comfy.jobs.length;
  await runScene(root, '1', 'videos', tools(root, comfy));
  assert.equal(comfy.jobs.length, count, 'a shot with a video is not made again');

  const flow = JSON.parse(await readFile(sceneFlowFile(root, '1'), 'utf8'));
  assert.deepEqual(flow.nodes.map((n) => n.data.stepType), ['start', 'video', 'video', 'end']);
  assert.equal(flow.edges.length, 3);
  assert.match(flow.nodes[1].data.description, /Already has a video/);
  assert.match(flow.nodes[2].data.description, /Waiting for its voice/);
});

test('a scene picture guides the place of a new first frame, and can be removed', async () => {
  const root = await film();
  const place = join(root, 'place.png');
  await writeFile(place, 'x');
  await updateFilmDetails(root, { scenePicture: { scene: '1', number: 1, file: place } });
  assert.deepEqual((await readFilmBoard(root)).scenes[0].pictures, [place]);
  const comfy = fakeComfy();
  await runScene(root, '1', 'frames', tools(root, comfy, { only: '1.1' }));
  assert.equal(comfy.jobs[0].r2.inputs.image, 'place.png');
  assert.match(comfy.jobs[0][6].inputs.prompt, /<image2> shows the place/);
  await updateFilmDetails(root, { scenePicture: { scene: '1', number: 1, file: '' } });
  assert.deepEqual((await readFilmBoard(root)).scenes[0].pictures, []);
});

test('a scene flow is written from the details alone, renders nothing, and follows a change', async () => {
  const root = await film();
  const [file] = await writeSceneFlows(root, '1');
  assert.equal(file, sceneFlowFile(root, '1'));
  let flow = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(flow.nodes.map((n) => n.data.stepType), ['start', 'video', 'video', 'end']);
  assert.match(flow.nodes[1].data.description, /Not made yet/);
  assert.match(flow.nodes[1].data.description, /he sits/);
  await updateFilmDetails(root, { shotDetails: { id: '1.1', videoPrompt: 'Look. 0-5s: he stands.' } });
  await writeSceneFlows(root);
  flow = JSON.parse(await readFile(file, 'utf8'));
  assert.match(flow.nodes[1].data.description, /he stands/);
});

test('a new film gets a picture of each person and place, kept as they are made', async () => {
  const root = await mkdtemp(join(tmpdir(), 'film-pictures-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }, { scene: '2', title: 'Two' }, { scene: '3', title: 'Three' }],
    cast: [{ name: 'Tom', description: 'Grey beard.' }, { name: 'Ann', description: 'Red coat.' }], sets: [{ name: 'Tower', description: 'White stone.' }],
    shots: [{ id: '1.1', number: '1.1', scene: '1', location: 'Tower', lines: [] }, { id: '2.1', number: '2.1', scene: '2', location: 'Tower', lines: [] }, { id: '3.1', number: '3.1', scene: '3', location: 'The beach, at dusk', lines: [] }] }));
  let wanted = missingPictures(await readFilmBoard(root));
  assert.deepEqual(wanted.people.map((c) => c.name), ['Tom', 'Ann']);
  assert.deepEqual(wanted.places.map((p) => [p.name, p.scenes]), [['Tower', ['1', '2']], ['The beach', ['3']]]);
  const comfy = fakeComfy();
  const events = [];
  const stop = new AbortController();
  const save = async (url, file) => { await writeFile(file, url); return file; };
  await makeFilmPictures(root, { fetcher: comfy.fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, save, signal: stop.signal, emit: (e) => { events.push(e); if (e.text === 'Tom is done.') stop.abort(); } });
  let board = await readFilmBoard(root);
  assert.ok(board.cast.find((c) => c.name === 'Tom').image, 'kept before the stop');
  assert.ok(!board.cast.find((c) => c.name === 'Ann').image);
  assert.equal(events.at(-1).done, true);
  assert.equal(comfy.jobs.length, 1);
  assert.match(comfy.jobs[0][6].inputs.prompt, /Character reference sheet.*Tom: Grey beard/);
  await makeFilmPictures(root, { fetcher: comfy.fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, save });
  assert.equal(comfy.jobs.length, 4, 'carries on with what is left: Ann and two places');
  board = await readFilmBoard(root);
  assert.equal(board.scenes[0].pictures[0], board.scenes[1].pictures[0], 'scenes in one place share its picture');
  assert.notEqual(board.scenes[0].pictures[0], board.scenes[2].pictures[0]);
  wanted = missingPictures(board);
  assert.equal(wanted.people.length + wanted.places.length, 0);
  assert.equal(board.cast.find((c) => c.name === 'Tom').description, 'Grey beard.', 'details survive');
});

test('a robot is drawn as a robot, and a place picture has nobody in it', () => {
  assert.match(sheetPrompt({ name: 'Unit', description: 'Small boxy silver robot.' }, ''), /It is not a person: no human body/);
  assert.match(sheetPrompt({ name: 'Tom', description: 'Grey beard.' }, ''), /Same face and same clothes/);
  assert.doesNotMatch(sheetPrompt({ name: 'Tom', description: 'Grey beard.' }, ''), /not a person/);
  const place = placePrompt({ name: 'Beach', description: 'Grey sand' }, 'Moody black and white film, stark light, emphasizing the isolation of the keeper and the robot.', [{ name: 'Unit' }]);
  assert.match(place, /^Moody black and white film, stark light\. Wide establishing view of Beach: Grey sand\. /);
  assert.doesNotMatch(place, /robot|keeper/);
});

test('the frame descriptions and what must stay the same reach the pictures', async () => {
  const root = await film();
  await updateFilmDetails(root, { shotDetails: { id: '1.1', firstFrame: 'He stands at the door.', lastFrame: 'He sits on the floor.', mustKeep: 'Keep the red door.' } });
  const comfy = fakeComfy();
  await runScene(root, '1', 'frames', tools(root, comfy, { only: '1.1' }));
  assert.ok(comfy.jobs[0][6].inputs.prompt.includes('This picture shows: He stands at the door.'));
  assert.ok(comfy.jobs[1][7].inputs.prompt.includes('Keep the red door.'));
  assert.ok(comfy.jobs[1][7].inputs.prompt.endsWith('Change only this: He sits on the floor.'));
  assert.match(sheetPrompt({ name: 'Rex', kind: 'dog', description: 'Brown fur.' }, ''), /It is not a person/);
  assert.match(sheetPrompt({ name: 'Ann', kind: 'person', description: 'She has a robot arm.' }, ''), /Same face and same clothes/);
});

test('a talking shot gets voices first, keeps them, then a lip-synced clip', async () => {
  const root = await film();
  const comfy = fakeComfy();
  const designed = []; const spoken = [];
  const voiceTools = { design: async (d, l, out) => { designed.push(d); await writeFile(out, 'v'); }, speak: async (ref, text, emo, out) => { spoken.push([ref, text]); await writeFile(out, 's'); }, joinVoice: async (parts, out) => writeFile(out, 'j'), seconds: async () => 3.2, uploadAudio: async (f) => `flows-instant/${f.split(/[\\/]/).pop()}`, finishTalk: async (raw, out) => writeFile(out, 'f') };
  await assert.rejects(runScene(root, '1', 'talk', tools(root, comfy, { only: '1.2', ...voiceTools })), /first frame/);
  await runScene(root, '1', 'frames', tools(root, comfy, { only: '1.2' }));
  await assert.rejects(runScene(root, '1', 'talk', tools(root, comfy, { only: '1.2', ...voiceTools })), /voice first/);
  await runScene(root, '1', 'voice', tools(root, comfy, { only: '1.2', ...voiceTools }));
  assert.equal(designed.length, 1);
  assert.match(designed[0], /Wavy hair/);
  assert.equal(spoken[0][1], 'Hi');
  let board = await readFilmBoard(root);
  assert.equal(board.shots.find((s) => s.id === '1.2').audio.length, 1);
  await runScene(root, '1', 'voice', tools(root, comfy, { only: '1.2', ...voiceTools }));
  assert.equal(designed.length, 1, 'the character keeps the voice they have');
  const surya = board.cast.find((c) => c.name === 'Surya');
  await updateFilmDetails(root, { character: { key: surya.key, name: 'Surya', description: surya.description, image: surya.image, voicePick: 'A deep calm man' } });
  await runScene(root, '1', 'voice', tools(root, comfy, { only: '1.2', ...voiceTools }));
  assert.equal(designed.at(-1), 'A deep calm man', 'a new voice description makes a new voice');
  await updateFilmDetails(root, { shotDetails: { id: '1.2', lineFeels: [{ emotion: 'terrified, shouting', strength: 'strong' }] } });
  const felt = [];
  await runScene(root, '1', 'voice', tools(root, comfy, { only: '1.2', ...voiceTools, speak: async (ref, text, emo, out, strength) => { felt.push([emo, strength]); await writeFile(out, 's'); } }));
  assert.deepEqual(felt, [['terrified, shouting', 0.85]], 'each line can say how it is said');
  assert.equal(designed.length, 2);
  assert.equal(spoken.length, 3);
  const jobs = comfy.jobs.length;
  await runScene(root, '1', 'talk', tools(root, comfy, { only: '1.2', ...voiceTools }));
  const talk = comfy.jobs[jobs];
  assert.equal(talk[15].class_type, 'WanInfiniteTalkToVideo');
  assert.equal(talk[15].inputs.length, 81);
  board = await readFilmBoard(root);
  assert.match(board.shots.find((s) => s.id === '1.2').picked, /-talk-1080p32-?.*\.mp4$|talk-1080p32\.mp4$/);
  assert.throws(() => talkFrames(9), /about 6/);
  assert.equal(talkFrames(5), 129);
  const pair = [{ name: 'Tom' }, { name: 'Ann' }];
  const both = { start: 'a', audio: ['b', 'c'], characters: 'Tom, Ann', lines: [{ speaker: 'Tom' }, { speaker: 'ann' }] };
  assert.match(talkProblem(both, pair), /who is on the left/);
  assert.equal(talkProblem({ ...both, talkLeft: 'Ann' }, pair), '');
  assert.match(talkProblem({ ...both, talkLeft: 'Ann', audio: ['b'] }, pair), /voice again/);
  assert.match(talkProblem({ ...both, characters: 'Tom, Ann, Raj' }, [...pair, { name: 'Raj' }]), /up to two/);
  assert.deepEqual(talkSides({ ...both, talkLeft: 'Ann' }, pair), { muteLeft: [true, false], muteRight: [false, true] });
  assert.equal(talkSides({ ...both, characters: 'Tom' }, pair), null);
  const twoGraph = talkGraph({ image: 'i', audio: 'l', prompt: 'p', frames: 81, seed: 1, prefix: 'x', two: { maskLeft: 'ml', maskRight: 'mr', audioRight: 'r', mix: 'all' } });
  assert.equal(twoGraph[15].inputs.mode, 'two_speakers');
  assert.deepEqual(twoGraph[18].inputs.audio, ['34', 0], 'the clip plays both voices');
  assert.equal(twoGraph[34].inputs.audio, 'all');
});

test('sound never reaches a picture, a shot of a hand shows only the hand, and framing comes first', async () => {
  const shot = { camera: 'Close-up of the pocket', characters: 'Surya (hand)', stillPrompt: 'His hand moves.', action: 'x' };
  const still = shotPrompts(shot, { cast: [{ name: 'Surya', description: 'Black hoodie. His pen is always in his pocket.' }] }).still;
  assert.ok(still.startsWith('Framing: Close-up of the pocket. Only the hand is in frame. No face.'));
  assert.ok(still.includes('Black hoodie'));
  assert.ok(!still.includes('pen'));
  assert.equal(withoutSound("It slides in. Grey rain light. Surya's voiceover goes on top in the mix."), 'It slides in. Grey rain light.');
  const root = await film();
  await updateFilmDetails(root, { shotDetails: { id: '1.1', videoPrompt: "Look. 0-2s: he sits. 2-5s: he breathes. Surya's voiceover goes on top in the mix." } });
  const comfy = fakeComfy();
  await runScene(root, '1', 'frames', tools(root, comfy, { only: '1.1' }));
  assert.ok(!JSON.stringify(comfy.jobs).includes('voiceover'));
  const hand = await film();
  await updateFilmDetails(hand, { shotDetails: { id: '1.1', characters: 'Surya (hand)', videoPrompt: 'Look. 0-2s: he reaches. 2-5s: it slides in. Grey rain light.' } });
  const handComfy = fakeComfy();
  await runScene(hand, '1', 'frames', tools(hand, handComfy, { only: '1.1' }));
  const last = handComfy.jobs[1];
  assert.equal(Object.values(last).filter((n) => n.class_type === 'LoadImage').length, 1, 'a hand shot sends no full-body sheet to the edit');
  assert.ok(last[7].inputs.prompt.includes('Only the hand is in frame.'));
  assert.ok(last[7].inputs.prompt.endsWith('Change only this: it slides in.'));
});

test('Generate video uses the frames already there, and never runs without 2', async () => {
  const root = await film();
  const comfy = fakeComfy();
  await runScene(root, '1', 'shot', tools(root, comfy, { only: '1.1' }));
  assert.equal(comfy.jobs.length, 0, 'no frames, so nothing is made');
  assert.ok(!(await readFilmBoard(root)).shots.find((s) => s.id === '1.1').picked);
  await runScene(root, '1', 'frames', tools(root, comfy, { only: '1.1' }));
  assert.equal(comfy.jobs.length, 2, 'first frame and last frame, and no video');
  let board = await readFilmBoard(root);
  assert.ok(!board.shots.find((s) => s.id === '1.2').start, 'the other shot is untouched');
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'frame2', file: '' } });
  await runScene(root, '1', 'shot', tools(root, comfy, { only: '1.1' }));
  assert.equal(comfy.jobs.length, 2, 'one frame left, so still no video');
  await runScene(root, '1', 'frames', tools(root, comfy, { only: '1.1' }));
  assert.equal(comfy.jobs.length, 3, 'the missing frame only');
  await runScene(root, '1', 'shot', tools(root, comfy, { only: '1.1' }));
  assert.equal(comfy.jobs.length, 4, 'one clip');
  await runScene(root, '1', 'shot', tools(root, comfy, { only: '1.1' }));
  assert.equal(comfy.jobs.length, 5, 'pressing again keeps the frames and makes a new video');
  board = await readFilmBoard(root);
  assert.match(board.shots.find((s) => s.id === '1.1').picked, /-v002-1080p32\.mp4$/);
  assert.deepEqual(sceneClips(board, '1'), { clips: [board.shots.find((s) => s.id === '1.1').picked], missing: ['1.2'] });
  await runScene(root, '1', 'shot', tools(root, comfy, { only: '1.2' }));
  assert.equal(comfy.jobs.length, 5, 'a talking shot waits for its voice');
});

test('a last frame that barely changed is drawn again, and both are kept', async () => {
  const root = await film();
  const comfy = fakeComfy();
  const sayings = [];
  const runIt = (sameness) => runScene(root, '1', 'frames', tools(root, comfy, { only: '1.1', sameness, emit: (e) => sayings.push(e.text) }));
  await runIt(async () => 0.99);
  const board = await readFilmBoard(root);
  const shot = board.shots.find((s) => s.id === '1.1');
  assert.match(shot.end, /shot-1\.1-last-v002\.png$/, 'the redraw is used');
  assert.ok(await stat(join(root, '03-stills', 'from-flows', 'shot-1.1-last-v001.png')), 'the first try is kept');
  assert.ok(sayings.some((s) => /too alike/.test(s || '')));
  const redo = comfy.jobs.at(-1);
  assert.ok(JSON.stringify(redo).includes('This picture shows:'));
  assert.ok(!JSON.stringify(redo).includes('Edit image 1'));
});

test('frames that changed enough, or a check that fails, make no extra job', async () => {
  for (const sameness of [async () => 0.4, async () => { throw new Error('no ffmpeg'); }, undefined]) {
    const root = await film(); const comfy = fakeComfy();
    await runScene(root, '1', 'frames', tools(root, comfy, { only: '1.1', sameness }));
    assert.match((await readFilmBoard(root)).shots.find((s) => s.id === '1.1').end, /shot-1\.1-last-v001\.png$/);
  }
});

test('each edited frame gets its light matched, and a failure there stops nothing', async () => {
  const root = await film(); const comfy = fakeComfy(); const matched = [];
  await runScene(root, '1', 'frames', tools(root, comfy, { only: '1.1', steadyLight: async (first, file) => { matched.push([first, file]); throw new Error('no images'); } }));
  assert.equal(matched.length, 1);
  assert.match(matched[0][0], /first/); assert.match(matched[0][1], /last/);
  assert.match((await readFilmBoard(root)).shots.find((s) => s.id === '1.1').end, /last/);
});

test('a place picture is told the time, weather and light of its scene', () => {
  const { places } = missingPictures({ cast: [], sets: [], scenes: [{ scene: '1', title: 'One', sceneLook: 'Real film. Quiet.', pictures: [], setting: { time: 'Late afternoon', weather: 'just after rain', light: 'low warm sun from frame right' } }], shots: [{ id: '1.1', scene: '1', location: 'Beach', note: '' }] });
  assert.equal(places[0].look, 'Real film. Late afternoon. just after rain. low warm sun from frame right.');
  assert.match(placePrompt(places[0], places[0].look), /Late afternoon/);
});

test('each place in a scene gets its own picture, and a shot is given the right one', async () => {
  const { pictureFor } = await import('../electron/film-scene.mjs');
  const board = { cast: [], sets: [{ name: 'Room', description: 'A small room' }], scenes: [{ scene: '1', title: 'One', sceneLook: 'Real film.', pictures: [], setting: { time: 'Dusk', light: 'Low sun' } }], shots: [{ id: '1.1', scene: '1', location: 'Street, by the door', note: '' }, { id: '1.2', scene: '1', location: 'Street', note: '' }, { id: '1.3', scene: '1', location: 'Room', note: '' }] };
  const { places } = missingPictures(board);
  assert.deepEqual(places.map((p) => [p.name, p.number, p.tagged]), [['Street', 1, true], ['Room', 2, true]]);
  assert.equal(places[1].description, 'A small room');
  assert.match(places[1].look, /Dusk\. Low sun\./);
  const scene = { pictures: ['street.png', 'room.png'], places: { street: 'street.png', room: 'room.png' } };
  assert.equal(pictureFor(board.shots[2], scene), 'room.png', 'the indoor shot gets the room');
  assert.equal(pictureFor(board.shots[0], scene), 'street.png');
  assert.equal(pictureFor({ location: 'Nowhere' }, scene), 'street.png', 'a new place falls back to the scene picture');
  assert.equal(pictureFor({ location: 'Street' }, { pictures: ['old.png'] }), 'old.png', 'an older film keeps its one picture');
  const old = missingPictures({ ...board, scenes: [{ ...board.scenes[0], setting: undefined }] }).places;
  assert.equal(old.length, 1, 'an older film still gets one picture per scene');
});

test('a take records its seed, steps, models and prompt', async () => {
  const { describeTake, firstFrameGraph } = await import('../electron/film-scene.mjs');
  const take = describeTake(firstFrameGraph({ prompt: 'A boy.', images: [], seed: 42, steps: 80, prefix: 'x' }));
  assert.equal(take.seed, 42); assert.equal(take.steps, 80); assert.equal(take.prompt, 'A boy.');
  assert.ok(take.models.length > 0, JSON.stringify(take));
});

test('a first frame of two people sends two pictures and puts the place in words', async () => {
  const code = await readFile(new URL('../electron/film-scene.mjs', import.meta.url), 'utf8');
  assert.match(code, /sheets\.length < 2 && !sheets\.some/);
  assert.match(code, /The place looks like this:/);
  assert.match(code, /people\.length < 2 && wantedPlace/);
});

test('with scene boxes a person is one view, and an edit gets only the frame', async () => {
  const code = await readFile(new URL('../electron/film-scene.mjs', import.meta.url), 'utf8');
  assert.match(code, /people\.length > 1 \|\| usesSceneBoxes\(sceneInfo\.setting\) \? \[\]/);
  assert.match(code, /there is exactly one of each person/);
  assert.match(code, /tools\.frontView\(person\.image\)\.catch\(\(\) => person\.image\)/);
});

test('the picture rules from the writer comparison are in place, for films with scene boxes only', async () => {
  const code = await readFile(new URL('../electron/film-scene.mjs', import.meta.url), 'utf8');
  assert.ok(code.includes('faceUse(c,'));
  assert.match(code, /not the camera position/);
  assert.match(code, /partOnly\(shot\) && usesSceneBoxes\(sceneInfo\.setting\) \? \[\]/);
  assert.match(code, /which === 'last' && !usesSceneBoxes\(sceneInfo\.setting\) && tools\.sameness/);
});

test('commercial pictures: words alone use Qwen-Image 2512, references use Edit 2511 on an empty canvas', () => {
  const plain = commercialFirstFrameGraph({ prompt: 'a bus stop at night', seed: 1, prefix: 'p' });
  assert.equal(plain[1].inputs.unet_name, QWEN_2512_GGUF);
  assert.equal(plain[12].class_type, 'EmptySD3LatentImage');
  assert.ok(!JSON.stringify(plain).includes('qwen_image_2.1'), 'never the research-only model');
  const refs = commercialFirstFrameGraph({ prompt: 'Meera on the bench', images: ['a.png', 'b.png', 'c.png', 'd.png'], seed: 1, prefix: 'p' });
  assert.equal(refs[1].inputs.unet_name, 'qwen-image-edit-2511-Q4_K_M.gguf');
  assert.equal(refs[12].class_type, 'EmptySD3LatentImage');
  assert.equal(refs[11], undefined);
  assert.equal(refs[7].inputs.image3[0], 'r3');
  assert.equal(refs[7].inputs.image4, undefined, 'Edit 2511 takes at most three pictures');
});

test('a film made for showcase pictures gets its people and places from Qwen-Image 2512', async () => {
  const root = await mkdtemp(join(tmpdir(), 'film-commercial-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], cast: [{ name: 'Meera', description: 'Grey shawl.' }], sets: [{ name: 'Bus stop', description: 'Rain.' }],
    shots: [{ id: '1.1', number: '1.1', scene: '1', location: 'Bus stop', lines: [] }] }));
  const comfy = fakeComfy();
  const save = async (url, file) => { await writeFile(file, url); return file; };
  await makeFilmPictures(root, { commercial: true, fetcher: comfy.fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, save });
  assert.equal(comfy.jobs.length, 2);
  for (const job of comfy.jobs) { assert.equal(job[1].inputs.unet_name, QWEN_2512_GGUF); assert.ok(!JSON.stringify(job).includes('qwen_image_2.1')); }
  assert.match(comfy.jobs[0][7].inputs.text, /Meera: Grey shawl/);
});

// Style lock (#104): the film's style picture goes with cast, place and first-frame pictures, never with edits.
async function styledFilm() {
  const root = await film();
  await mkdir(join(root, '01-story'), { recursive: true });
  await mkdir(join(root, '02-look'), { recursive: true });
  await writeFile(join(root, '02-look', 'style.png'), 'x');
  await writeFile(join(root, '01-story', 'bible.json'), JSON.stringify({ look: { style: 'Stylised 3D animated film', styleImage: '02-look/style.png' } }));
  return root;
}

test('a first frame gets the style picture in a free slot, and the edit after it does not', async () => {
  const root = await styledFilm();
  const comfy = fakeComfy();
  await runScene(root, '1', 'frames', tools(root, comfy, { only: '1.1' }));
  const first = comfy.jobs[0];
  const images = Object.values(first).filter((n) => n.class_type === 'LoadImage').map((n) => n.inputs.image);
  assert.deepEqual(images, ['surya.png', 'style.png']);
  assert.match(first[6].inputs.prompt, /<image2> shows only the film's rendering style/);
  assert.match(first[6].inputs.prompt, /Stylised 3D animated film/);
  assert.ok(!JSON.stringify(comfy.jobs[1]).includes('style.png'), 'the edit starts from the first frame only');
});

test('cast pictures get the style picture too', async () => {
  const root = await styledFilm();
  const comfy = fakeComfy();
  const board = await readFilmBoard(root);
  const key = board.cast[0].key;
  await makeFilmPictures(root, { only: key, fetcher: comfy.fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, save: async (url, file) => { await writeFile(file, url); return file; },
    upload: async (file) => ({ filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }) });
  const job = comfy.jobs[0];
  assert.deepEqual(Object.values(job).filter((n) => n.class_type === 'LoadImage').map((n) => n.inputs.image), ['style.png']);
  assert.match(job[6].inputs.prompt, /Character reference sheet/);
  assert.match(job[6].inputs.prompt, /<image1> shows only the film's rendering style/);
  assert.match(job[6].inputs.prompt, /Stylised 3D animated film\. <image1>/, 'the bible look goes in words too');
});

test('showcase cast pictures keep Qwen-Image 2512 and get the style in words', async () => {
  const root = await styledFilm();
  const comfy = fakeComfy();
  const key = (await readFilmBoard(root)).cast[0].key;
  await makeFilmPictures(root, { only: key, commercial: true, fetcher: comfy.fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, save: async (url, file) => { await writeFile(file, url); return file; },
    upload: async (file) => ({ filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }) });
  assert.equal(comfy.jobs[0][1].inputs.unet_name, QWEN_2512_GGUF);
  assert.ok(!JSON.stringify(comfy.jobs[0]).includes('style.png'));
  assert.match(JSON.stringify(comfy.jobs[0]), /Stylised 3D animated film/);
});

test('without the upload tool the style stays in words and the run says so', async () => {
  const root = await styledFilm();
  const comfy = fakeComfy();
  const events = [];
  const key = (await readFilmBoard(root)).cast[0].key;
  await makeFilmPictures(root, { only: key, fetcher: comfy.fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, save: async (url, file) => { await writeFile(file, url); return file; }, emit: (e) => events.push(e) });
  assert.equal(Object.values(comfy.jobs[0]).filter((n) => n.class_type === 'LoadImage').length, 0);
  assert.ok(events.some((e) => /style is given in words only/.test(e.text)));
  assert.match(comfy.jobs[0][6].inputs.prompt, /Stylised 3D animated film/, 'the words really carry the style');
});

// Continuity from the real last frame (#111).
async function continuingFilm() {
  const root = await mkdtemp(join(tmpdir(), 'film-continue-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], cast: [],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Opens', action: 'The door opens.', camera: 'Wide', videoPrompt: 'The door opens.', lines: [] },
      { id: '1.2', number: '1.2', scene: '1', title: 'Steps in', action: 'She steps in.', camera: 'Wide', videoPrompt: 'She steps in.', continuesFrom: '1.1', lines: [] }] }));
  // #257: these tests are about start and end frames, so the film draws both (Studio's default draws an end frame only when asked).
  await updateFilmDetails(root, { makers: { frames: 'both' } });
  return root;
}
const lastFrameTool = (made) => async (video) => { const file = video.replace(/\.mp4$/, '-last.png'); await writeFile(file, `end of ${video}`); made.push(video); return { file }; };

test('a continuing shot waits for a kept clip, then starts from its real last frame instead of a new drawing', async () => {
  const root = await continuingFilm();
  const comfy = fakeComfy();
  const said = []; const ends = [];
  const t = (extra = {}) => tools(root, comfy, { emit: (e) => said.push(e.text), lastFrame: lastFrameTool(ends), ...extra });
  await runScene(root, '1', 'frames', t({ only: '1.2' }));
  assert.equal(comfy.jobs.length, 0, 'nothing drawn while shot 1.1 has no clip');
  assert.ok(said.some((s) => /Waits for shot 1\.1: make and keep its video first/.test(s)));
  assert.ok(!said.some((s) => /First frame ready|Frames ready/.test(s)), 'a waiting shot is not reported as ready');
  await runScene(root, '1', 'frames', t({ only: '1.1' }));
  await runScene(root, '1', 'shot', t({ only: '1.1' }));
  let board = await readFilmBoard(root);
  const before = board.shots.find((s) => s.id === '1.1');
  assert.deepEqual(ends, [before.picked], 'the kept clip had its last frame saved');
  assert.equal(before.clipEnd, before.picked.replace(/\.mp4$/, '-last.png'));
  const jobs = comfy.jobs.length;
  await runScene(root, '1', 'frames', t({ only: '1.2' }));
  board = await readFilmBoard(root);
  const next = board.shots.find((s) => s.id === '1.2');
  assert.equal(next.start, before.clipEnd, 'frame 1 is the saved last frame itself');
  assert.equal(await readFile(next.start, 'utf8'), `end of ${before.picked}`);
  assert.equal(comfy.jobs.length, jobs + 1, 'only the last frame was drawn, not a new first frame');
  assert.deepEqual(next.continued?.video, before.picked);
});

test('the video of a continuing shot starts from that last frame, locally and with an online maker', async () => {
  const root = await continuingFilm();
  const comfy = fakeComfy();
  const ends = []; const uploaded = []; const firsts = [];
  const t = (extra = {}) => tools(root, comfy, { lastFrame: lastFrameTool(ends), ...extra });
  await runScene(root, '1', 'frames', t({ only: '1.1' }));
  await runScene(root, '1', 'shot', t({ only: '1.1' }));
  await runScene(root, '1', 'frames', t({ only: '1.2' }));
  const end = (await readFilmBoard(root)).shots.find((s) => s.id === '1.1').clipEnd;
  await runScene(root, '1', 'shot', t({ only: '1.2', upload: async (file) => { uploaded.push(file); return { filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }; } }));
  assert.equal(uploaded[0], end, 'local Wan gets the saved last frame as its first frame');
  const clip = comfy.jobs.at(-1);
  const startName = end.split(/[\\/]/).pop();
  assert.ok(Object.values(clip).some((n) => n.class_type === 'LoadImage' && n.inputs.image === startName), 'the first-frame node loads it');
  // A paid maker, with a fake key: it is handed the same picture as its start.
  const online = { makesVideo: true, clip: async ({ first }) => { firsts.push(first); return 'https://example.test/clip.mp4'; }, save: async (url, file) => { await writeFile(file, url); return file; } };
  await runScene(root, '1', 'shot', t({ only: '1.2', online }));
  assert.equal(firsts[0], end);
});

test('making or keeping the shot before again marks the continuing shot out of date and never remakes it', async () => {
  const root = await continuingFilm();
  const comfy = fakeComfy();
  const said = []; const ends = [];
  const t = (extra = {}) => tools(root, comfy, { emit: (e) => said.push(`${e.shot}: ${e.text}`), lastFrame: lastFrameTool(ends), ...extra });
  await runScene(root, '1', 'frames', t({ only: '1.1' }));
  await runScene(root, '1', 'shot', t({ only: '1.1' }));
  await runScene(root, '1', 'frames', t({ only: '1.2' }));
  const start = (await readFilmBoard(root)).shots.find((s) => s.id === '1.2').start;
  const jobs = comfy.jobs.length;
  await runScene(root, '1', 'shot', t({ only: '1.1' }));
  assert.equal(comfy.jobs.length, jobs + 1, 'only the new clip of 1.1');
  assert.ok(said.some((s) => /^1\.2: Start frame is out of date/.test(s)));
  const board = await readFilmBoard(root);
  assert.equal(board.shots.find((s) => s.id === '1.2').start, start, 'the old start frame stays until the person makes it again');
  assert.equal(board.shots.find((s) => s.id === '1.1').clipEnd, board.shots.find((s) => s.id === '1.1').picked.replace(/\.mp4$/, '-last.png'));
});

test('a continuing shot switched off draws its own start frame', async () => {
  const root = await continuingFilm();
  const comfy = fakeComfy();
  await updateFilmDetails(root, { continuity: { id: '1.2', off: true } });
  await runScene(root, '1', 'frames', tools(root, comfy, { only: '1.2' }));
  assert.equal(comfy.jobs.length, 2, 'first and last frame drawn as usual');
});
