import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmSize, scriptMessages, reviseMessages, cleanScript, looksLikeScript, scriptRequest, splitScenes, outlineMessages, sceneMessages, parseOutline, parseShots, filmFiles, bestLocalWriter, localWriters, planRequest } from '../src/film-plan.mjs';
import { readFile } from 'node:fs/promises';
import { createFilm } from '../electron/film-new.mjs';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';

const outline = () => parseOutline('here you go {"description":"A keeper finds a robot.","look":"Photoreal 35mm film, cold blue.","characters":[{"name":"Tom","appearance":"Old man, grey beard, yellow raincoat.","personality":"Lonely."},{"name":"tom","appearance":"dup"}],"places":[{"name":"Lighthouse","description":"White tower on rocks."}],"scenes":[{"title":"The storm","description":"Tom sees a light.","place":"Lighthouse","look":"Night, rain."},{"title":"The robot","description":"Tom finds it.","place":"Lighthouse","look":"Dawn."}]}');
const shot = { title: 'He looks', characters: 'Tom', location: 'Lighthouse', lighting: 'Lamp', camera: 'Wide', cameraMove: 'static', emotion: 'Worry', sound: 'Rain', duration: 5, action: 'Tom looks out.', dialogue: [{ speaker: 'Tom', screen: 'on-screen', line: 'Who is there?' }], stillPrompt: 'Tom at the window.', videoPrompt: '0-2s: he leans. 2-5s: he stares.' };

test('a length becomes scenes and shots of about one clip each', () => {
  assert.deepEqual(filmSize(1), { scenes: 2, shotsPerScene: 6 });
  assert.ok(filmSize(10).scenes >= 10);
  assert.ok(scriptMessages({ name: 'A', idea: 'B', minutes: 1 })[0].content.includes('exactly 2 scenes'));
  assert.ok(outlineMessages({ name: 'A', script: 'SCENE 1: One\nx\nSCENE 2: Two\ny\nSCENE 3: Three\nz', minutes: 1 })[0].content.includes('exactly 3 scenes'));
});

test('the outline is read forgivingly and repeated people are dropped', () => {
  const o = outline();
  assert.equal(o.characters.length, 1);
  assert.equal(o.scenes.length, 2);
  assert.throws(() => parseOutline('no json here'), /right form/);
  assert.throws(() => parseOutline('{"scenes":[]}'), /no scenes/);
  const asked = sceneMessages(o, 1, { name: 'Film', shots: 4 });
  assert.ok(asked[0].content.includes('exactly 4 shots'));
  assert.ok(asked[1].content.includes('The storm'), 'each scene knows what came before');
  assert.ok(asked[1].content.includes('Old man, grey beard'));
  assert.ok(asked[0].content.includes('stop where it ends'));
  assert.ok(sceneMessages(o, 0, { name: 'Film', shots: 4, sceneText: 'Tom: "Hello"' })[1].content.includes('Tom: "Hello"'));
});

test('shots keep to 3 or 5 seconds and always have prompts with time marks', () => {
  const [a, b] = parseShots(JSON.stringify({ shots: [{ action: 'He runs.', duration: 2, dialogue: [{ speaker: 'Tom', screen: 'voice over', line: 'Run' }] }, { ...shot, duration: 9 }] }));
  assert.equal(a.duration, 3); assert.equal(b.duration, 5);
  assert.equal(a.videoPrompt, '0-3s: He runs.'); assert.equal(a.stillPrompt, 'He runs.');
  assert.equal(a.lines[0].screen, 'voice-over');
  assert.equal(b.videoPrompt, '0-2s: he leans. 2-5s: he stares.');
});

test('a script is cleaned of chat, split into scenes, and a change keeps the rest', () => {
  const clean = cleanScript('Sure! Here it is:\n```\nSCENE 1: One\nHe waits.\n\nSCENE 2: Two\nTom: "Go."\n```\n');
  assert.ok(clean.startsWith('SCENE 1: One'));
  assert.ok(!clean.includes('```'));
  assert.deepEqual(splitScenes(clean).map((s) => s.title), ['One', 'Two']);
  assert.equal(cleanScript('   '), '');
  assert.deepEqual(splitScenes('Just one long idea with no headings').map((s) => s.scene), ['1']);
  assert.ok(reviseMessages(clean, 'Sadder')[1].content.includes('The change I want: Sadder'));
});

test('a script call is plain writing, and a model error is never taken for a script', () => {
  assert.equal(JSON.parse(scriptRequest('ollama:big:2', [{ role: 'user', content: 'x' }]).body).format, undefined);
  assert.ok(looksLikeScript('SCENE 1: One\nHe waits.'));
  assert.ok(looksLikeScript('## Scene 1: One'));
  assert.ok(!looksLikeScript('{ "error": "Start each scene like: SCENE 1: The title" }'));
  assert.ok(!looksLikeScript('I cannot do that.'));
  assert.ok(!looksLikeScript(''));
});

test('the chosen picture style and the new fields reach the film', async () => {
  assert.ok(outlineMessages({ name: 'A', script: 'SCENE 1: One', minutes: 1, style: 'Drawn animation' })[0].content.includes('The picture style is fixed: Drawn animation'));
  const parent = await mkdtemp(join(tmpdir(), 'film-fields-'));
  const o = parseOutline('{"look":"x","characters":[{"name":"Unit","kind":"robot","voice":"Soft and metallic","appearance":"Small."}],"objects":[{"name":"Red lamp","look":"small and brass"}],"scenes":[{"title":"One"}]}');
  const shots = parseShots(JSON.stringify({ shots: [{ ...shot, firstFrame: 'He stands left.', lastFrame: 'He kneels.', mustKeep: 'Same camera.' }] }));
  const board = await readFilmBoard(await createFilm(parent, filmFiles('F', o, [shots])));
  assert.equal(board.shots[0].firstFrame, 'He stands left.');
  assert.equal(board.shots[0].lastFrame, 'He kneels.');
  assert.equal(board.shots[0].mustKeep, 'Same camera.');
  assert.equal(board.cast[0].kind, 'robot');
  assert.equal(board.cast[0].voice.pick, 'Soft and metallic');
  assert.ok(Array.isArray(board.shots[0].lineFeels));
  assert.deepEqual(board.objects, [{ name: 'Red lamp', look: 'small and brass' }], 'a new film keeps its objects');
  const renamed = await updateFilmDetails(board.root, { filmName: '  New name  ' });
  assert.equal(renamed.name, 'New name');
  assert.equal((await updateFilmDetails(board.root, { filmName: '   ', description: 'x' })).name, 'New name', 'a blank name is ignored');
  assert.equal((await readFilmBoard(board.root)).name, 'New name');
});

test('the writer is the largest text model, and local models are asked for JSON', () => {
  assert.equal(bestLocalWriter({ models: [{ name: 'small:1', size: 1 }, { name: 'qwen2.5vl:3b', size: 9 }, { name: 'big:2', size: 5 }] }), 'ollama:big:2');
  assert.equal(bestLocalWriter({ models: [] }), '');
});

test('a local writer chosen in Studio is used while Ollama still has it', () => {
  const tags = { models: [{ name: 'heretic:q6', size: 7 }, { name: 'cmp-b:latest', size: 5 }, { name: 'qwen2.5vl:3b', size: 3 }, { name: 'nomic-embed-text', size: 1 }] };
  assert.deepEqual(localWriters(tags), ['ollama:heretic:q6', 'ollama:cmp-b:latest']);
  assert.equal(bestLocalWriter(tags, 'cmp-b:latest'), 'ollama:cmp-b:latest');
  assert.equal(bestLocalWriter(tags, 'ollama:cmp-b:latest'), 'ollama:cmp-b:latest');
  assert.equal(bestLocalWriter(tags, 'gone:1'), 'ollama:heretic:q6');
  assert.equal(bestLocalWriter(tags, 'qwen2.5vl:3b'), 'ollama:heretic:q6');
  assert.equal(JSON.parse(planRequest('ollama:big:2', [{ role: 'user', content: 'x' }]).body).format, 'json');
});

test('a new film opens on the storyboard with every field filled, and never overwrites a folder', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'film-new-'));
  const o = outline();
  const files = filmFiles('The Keeper', o, [parseShots(JSON.stringify({ shots: [shot] })), parseShots(JSON.stringify({ shots: [{ ...shot, dialogue: [] }] }))]);
  const root = await createFilm(parent, { ...files, script: 'SCENE 1: One' });
  assert.equal(await readFile(join(root, 'script.md'), 'utf8'), 'SCENE 1: One');
  assert.equal(root, join(parent, 'The Keeper'));
  const board = await readFilmBoard(root);
  assert.equal(board.name, 'The Keeper');
  assert.equal(board.description, 'A keeper finds a robot.');
  assert.deepEqual(board.scenes.map((s) => [s.scene, s.title, s.total]), [['1', 'The storm', 1], ['2', 'The robot', 1]]);
  assert.match(board.scenes[0].sceneLook, /35mm.*Night, rain/);
  assert.equal(board.scenes[0].description, 'Tom sees a light.');
  const s = board.shots[0];
  for (const key of ['title', 'action', 'characters', 'location', 'lighting', 'camera', 'cameraMove', 'emotion', 'sound', 'stillPrompt', 'videoPrompt']) assert.ok(s[key], key);
  assert.equal(s.duration, 5);
  assert.equal(s.lines[0].line, 'Who is there?');
  assert.equal(board.cast[0].name, 'Tom');
  assert.match(board.cast[0].description, /yellow raincoat/);
  assert.equal(board.cast[0].profileEmotion, 'Lonely.');
  assert.equal(await createFilm(parent, files), join(parent, 'The Keeper 2'));
  await mkdir(join(parent, 'Bad'), { recursive: true });
  assert.ok((await createFilm(parent, { ...files, storyboard: { ...files.storyboard, name: 'a/b:c' } })).endsWith('a b c'));
});

test('the writer asks for the light, the movement and small acting, and the card keeps them', async () => {
  const { sceneMessages, parseShots } = await import('../src/film-plan.mjs');
  const outline = { scenes: [{ title: 'One', description: 'd', place: 'p', look: 'l' }], characters: [], places: [], objects: [], description: 'x', look: 'y' };
  const system = sceneMessages(outline, 0, { name: 'F', shots: 2 })[0].content;
  assert.match(system, /4-6 colours|"lighting": "empty/); assert.match(system, /"physics"/); assert.match(system, /small beats/); assert.match(system, /"inFrame"/); assert.match(system, /"brief"/);
  const [a, b] = parseShots(JSON.stringify({ shots: [{ action: 'He runs.', physics: 'Wind from the left, hair lags.' }, { action: 'He sits.', physics: 'None, nothing moves.' }] }));
  assert.equal(a.physics, 'Wind from the left, hair lags.');
  assert.equal(b.physics, '', 'none means no line in the prompt');
});

test('the writer fills the scene boxes, and they reach the film and the writing of each shot', async () => {
  const { parseOutline, filmFiles, sceneMessages } = await import('../src/film-plan.mjs');
  const outline = parseOutline(JSON.stringify({ scenes: [{ title: 'One', look: 'Quiet.', time: 'Dusk', weather: 'Rain', light: 'Lamp from the left', wind: 'Still air', colours: 'blue, brown' }] }));
  assert.deepEqual(outline.scenes[0].setting, { time: 'Dusk', weather: 'Rain', light: 'Lamp from the left', wind: 'Still air', colours: 'blue, brown', outfits: '' });
  assert.deepEqual(filmFiles('F', outline, [[]], '').sceneDetails[0].setting, outline.scenes[0].setting);
  assert.match(sceneMessages(outline, 0, { name: 'F', shots: 2 })[1].content, /Main light: Lamp from the left\nWind: Still air/);
});

test('the writer fills a look in sections, and an old answer with one appearance still works', async () => {
  const { parseOutline, filmFiles } = await import('../src/film-plan.mjs');
  const made = parseOutline(JSON.stringify({ scenes: [{ title: 'A', outfits: 'Tom: red coat' }], characters: [{ name: 'Tom', subject: 'A boy of 9', hair: 'Short', wardrobe: 'Blue shirt' }] }));
  const files = filmFiles('F', made, [[]], '');
  assert.equal(files.characters[0].wardrobe, 'Blue shirt');
  assert.equal(files.characters[0].description, 'A boy of 9. Hair: Short. Wearing: Blue shirt.');
  assert.equal(files.sceneDetails[0].setting.outfits, 'Tom: red coat');
  const old = parseOutline(JSON.stringify({ scenes: [{ title: 'A' }], characters: [{ name: 'Tom', appearance: 'A boy in blue.' }] }));
  assert.equal(old.characters[0].subject, 'A boy in blue.');
  assert.equal(old.scenes[0].setting.outfits, '');
});

test('the writer keeps light and mood out of the film look, and only names mistakes in Never show', async () => {
  const { outlineMessages, sceneMessages } = await import('../src/film-plan.mjs');
  assert.match(outlineMessages({ name: 'F', script: 'SCENE 1: A', minutes: 1 })[0].content, /Never name light, time of day, weather, mood/);
  const outline = { scenes: [{ title: 'One', description: 'd', place: 'p', look: 'l' }], characters: [], places: [], objects: [], description: 'x', look: 'y' };
  assert.match(sceneMessages(outline, 0, { name: 'F', shots: 2 })[0].content, /a named thing gets drawn/);
});

test('the writer asks for linked movements, a place for each turn to stop, and one camera move', async () => {
  const { sceneMessages } = await import('../src/film-plan.mjs');
  const outline = { scenes: [{ title: 'One', description: 'd', place: 'p', look: 'l' }], characters: [], places: [], objects: [], description: 'x', look: 'y' };
  const system = sceneMessages(outline, 0, { name: 'F', shots: 2 })[0].content;
  assert.match(system, /linked movements/); assert.match(system, /says where it stops/); assert.match(system, /one move for the clip/);
});

test('the script writer adds nobody the idea does not need', async () => {
  const { scriptMessages } = await import('../src/film-plan.mjs');
  assert.match(scriptMessages({ name: 'F', idea: 'x', minutes: 1 })[0].content, /add nobody it does not ask for/);
});

test('the writer gets one example plan from a different story', async () => {
  const { outlineMessages } = await import('../src/film-plan.mjs');
  const system = outlineMessages({ name: 'F', script: 'SCENE 1: A', minutes: 1 })[0].content;
  assert.match(system, /copy none of it/); assert.match(system, /Harbour wall/); assert.match(system, /only the people the story needs/);
});
