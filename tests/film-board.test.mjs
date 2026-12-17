import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFilmBoard, saveBoardNotes, parseDialogue, updateFilmDetails } from '../electron/film-board.mjs';

test('dialogue lines are read with speaker, screen note and line', () => {
  assert.deepEqual(parseDialogue('Meera (on screen): "Who is there?" Arjun (voiceover): "Run."'),
    [{ speaker: 'Meera', screen: 'on screen', line: 'Who is there?' }, { speaker: 'Arjun', screen: 'voiceover', line: 'Run.' }]);
});

test('film board links stills, clips, voices and marks to each shot', async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-'));
  const w = async (p, text = 'x') => { await mkdir(join(root, p, '..'), { recursive: true }); await writeFile(join(root, p), text); };
  const card = (n, t, extra = '') => `SHOT: ${n} — ${t}\nCHARACTERS: Meera\nACTION: something\nCAMERA: wide\nDURATION: 5\n${extra}`;
  await w('01-story/bible.json', JSON.stringify({ characters: { meera: { name: 'Meera', image: '02-look/characters/meera.png' } }, locations: { flat: { name: 'Flat', image: '02-look/locations/flat.png' } } }));
  await w('05-voice/voice-picks.json', JSON.stringify({ _note: 'x', Meera: { status: 'picked', pick: 'soft' } }));
  await w('01-story/shots/scene-14/14.1c.md', card('14.1c', 'Driver', 'DIALOGUE: Meera (on screen): "Stop!"'));
  await w('01-story/shots/scene-14/14.2b.md', card('14.2b', 'Impact'));
  await w('01-story/shots/scene-14/14.10.md', card('14.10', 'Last'));
  await w('01-story/shots/scene-14/14.3a.md', card('14.3a', 'Blast'));
  await w('01-story/shots/scene-14/14.9.md', '# 14.9 (CUT)\nSHOT: 14.9 — gone');
  await w('01-story/shots/scene-14/broken.txt', 'no shot line');
  await w('03-stills/scenes/scene-14-1c.png'); await w('03-stills/scenes/scene-14-1c-end.png'); await w('03-stills/scenes/14.2b-v2.png');
  await w('03-stills/scenes/_replaced/scene-14-3a.png');
  await w('06-video/scene-14/scene-14-1c.mp4'); await w('06-video/scene-14/local/scene-14-2b_take2.mp4');
  await w('07-edit/scene-14-1c.mp4');
  await w('flows-board.json', JSON.stringify({ shots: { 'scene-14-1c': { mark: 'OK', note: 'good' } } }));
  const board = await readFilmBoard(root);
  assert.deepEqual(board.shots.map((s) => [s.number, s.stage]), [['14.1', 'done'], ['14.2', 'video'], ['14.3', 'story'], ['14.4', 'story']]);
  const first = board.shots[0];
  assert.match(first.end, /scene-14-1c-end\.png$/); assert.match(first.start, /scene-14-1c\.png$/);
  assert.equal(first.takes.length, 2); assert.equal(first.takes[0].final, true);
  assert.deepEqual(first.steps, { image: true, voice: true, clip: true, talk: false, approved: true });
  assert.equal(first.note, 'good');
  assert.equal(board.shots[1].steps.voice, true); // No dialogue means nothing to voice.
  assert.equal(board.cast[0].voice.status, 'picked'); assert.deepEqual(board.cast[0].scenes, ['14']);
  assert.equal(board.sets[0].name, 'Flat');
  assert.deepEqual(board.counts, { story: 2, still: 0, video: 1, done: 1 });
  assert.equal(board.steps.approved, 1);
  assert.equal(board.problems.length, 1);
  await saveBoardNotes(root, { shots: { 'scene-14-2b': { mark: 'REDO', bogus: 1 }, x: { mark: 'nope' } } });
  assert.deepEqual(JSON.parse(await readFile(join(root, 'flows-board.json'), 'utf8')).shots, { 'scene-14-2b': { mark: 'REDO' } });
});

test('a plan film with no steps in flows-storyboard.json counts voices and talking clips only once they exist', async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ version: 1, scenes: [{ scene: '1', title: 'Beach' }],
    shots: [{ id: '1.1', scene: '1', title: 'Wide', takes: [], lines: [] },
      { id: '1.2', scene: '1', title: 'Talk', takes: [], lines: [{ speaker: 'Asha', screen: 'on-screen', line: 'Hello.' }] },
      { id: '1.3', scene: '1', title: 'Over', takes: [], lines: [{ speaker: 'Bolt', screen: 'voice-over', line: 'Beep.' }] }],
    cast: [{ name: 'Asha', voice: null }, { name: 'Bolt', voice: null }] }));
  let board = await readFilmBoard(root);
  assert.deepEqual(board.shots.map((s) => [s.id, s.steps.voice, s.steps.talk]), [['1.1', true, true], ['1.2', false, false], ['1.3', false, true]]);
  assert.deepEqual([board.steps.voice, board.steps.talk, board.scenes[0].steps.talk], [1, 2, 2]);
  await writeFile(join(root, 'flows-film-details.json'), JSON.stringify({ voicePicks: { Asha: { file: join(root, 'asha.wav') } } }));
  board = await readFilmBoard(root);
  assert.deepEqual(board.shots.map((s) => s.steps.voice), [true, true, false]);
});

test('a film that writes flows-storyboard.json is shown exactly as exported, with marks on top', async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ version: 1,
    scenes: [{ scene: '1', title: 'Rain' }],
    shots: [{ id: '1.2', scene: '1', title: 'B', start: 'stills/b.png', takes: [{ file: 'D:\\film\\b-final.mp4', final: true }], lines: [{ speaker: 'Ann', line: 'Hi' }], steps: { voice: false } },
      { id: '1.1', scene: '1', title: 'A', takes: [] }],
    cast: [{ name: 'Ann', image: 'cast/ann.png', voice: { status: 'picked' } }], sets: [{ name: 'Street', image: 'sets/street.png' }] }));
  await writeFile(join(root, 'flows-board.json'), JSON.stringify({ shots: { '1.2': { mark: 'OK' } } }));
  const board = await readFilmBoard(root);
  assert.equal(board.source, 'flows-storyboard.json');
  assert.deepEqual(board.shots.map((s) => [s.id, s.stage]), [['1.1', 'story'], ['1.2', 'done']]);
  const b = board.shots[1];
  assert.equal(b.start, join(root, 'stills/b.png')); assert.equal(b.takes[0].file, 'D:\\film\\b-final.mp4');
  assert.deepEqual([b.steps.voice, b.steps.approved, b.mark], [false, true, 'OK']);
  assert.equal(board.scenes[0].title, 'Rain'); assert.deepEqual(board.cast[0].scenes, ['1']);
});


test('adding a scene keeps the curated board unchanged and survives a reload', async () => {
 const root = await mkdtemp(join(tmpdir(), 'board-add-'));
 const original = JSON.stringify({ scenes: [{ scene: '14', title: 'Tanker' }], shots: [{ id: '14.1', scene: '14', title: 'Blast' }], cast: [], sets: [] });
 await writeFile(join(root, 'flows-storyboard.json'), original);
 await updateFilmDetails(root, { description: 'A rain-soaked survival film.' });
 let board = await updateFilmDetails(root, { scene: { id: '17b', title: 'The climb', action: 'The group climbs the stairs.' } });
 assert.equal(board.description, 'A rain-soaked survival film.');
 assert.equal(board.scenes.find(s => s.scene === '17B').title, 'The climb');
 assert.equal(board.shots.find(s => s.id === '17B.1').action, 'The group climbs the stairs.');
 await assert.rejects(updateFilmDetails(root, { scene: { id: '17B', title: 'Duplicate' } }), /already/);
 await assert.rejects(updateFilmDetails(root, { scene: { id: '../1', title: 'Invalid' } }), /scene number/);
 assert.equal(await readFile(join(root, 'flows-storyboard.json'), 'utf8'), original);
 board = await readFilmBoard(root); assert.equal(board.scenes.length, 2);
});


test('shots and character edits persist separately from the original film', async () => {
 const root=await mkdtemp(join(tmpdir(), 'board-edit-'));
 const original=JSON.stringify({scenes:[{scene:'1',title:'Opening'}],shots:[{id:'1.1',number:'1.1',scene:'1',title:'First'}],cast:[{name:'Surya',description:'Original'}],sets:[]});
 await writeFile(join(root,'flows-storyboard.json'),original);
 let board=await updateFilmDetails(root,{shot:{scene:'1',suffix:'2',title:'The escape',action:'They run.',start:'D:/still.png',video:'D:/clip.mp4'}});
 assert.equal(board.shots.find(s=>s.number==='1.2').action,'They run.'); assert.match(board.shots.find(s=>s.number==='1.2').start, /still.png$/); assert.match(board.shots.find(s=>s.number==='1.2').picked, /clip.mp4$/);
 await assert.rejects(updateFilmDetails(root,{shot:{scene:'1',suffix:'2',title:'Duplicate'}}),/already/);
 board=await updateFilmDetails(root,{character:{key:'Surya',name:'Surya',description:'Black hoodie',profileEmotion:'Protective',voicePick:'Urgent',voiceReference:'D:/voice.wav',image:'D:/surya.png'}});
 let c=board.cast.find(c=>c.name==='Surya'); assert.equal(c.profileEmotion,'Protective'); assert.equal(c.voice.pick,'Urgent');
 board=await updateFilmDetails(root,{character:{name:'New character',description:'A friend',voicePick:'',voiceReference:'',image:''}});
 assert.equal(board.cast.length,2); assert.equal((await readFilmBoard(root)).cast.find(c=>c.name==='Surya').description,'Black hoodie');
 assert.equal(await readFile(join(root,'flows-storyboard.json'),'utf8'),original);
});


test('scene order persists with stable shots and progress, while new scenes append', async () => {
 const root=await mkdtemp(join(tmpdir(),'board-scene-order-'));
 const original=JSON.stringify({scenes:[{scene:'1',title:'First'},{scene:'2',title:'Second'},{scene:'3',title:'Third'}],shots:[{id:'one',number:'1.1',scene:'1',title:'First shot'},{id:'two',number:'2.1',scene:'2',title:'Second shot'},{id:'three',number:'3.1',scene:'3',title:'Third shot'}],cast:[],sets:[]});
 await writeFile(join(root,'flows-storyboard.json'),original);
 const before=await readFilmBoard(root);
 let board=await updateFilmDetails(root,{moveScene:{scene:'3',beforeScene:'1'}});
 assert.deepEqual(board.scenes.map(s=>s.scene),['3','1','2']);
 assert.deepEqual(board.shots.map(s=>s.id),['three','one','two']);
 assert.deepEqual(board.scenes.find(s=>s.scene==='3'),before.scenes.find(s=>s.scene==='3'));
 assert.deepEqual((await readFilmBoard(root)).scenes.map(s=>s.scene),['3','1','2']);
 board=await updateFilmDetails(root,{moveScene:{scene:'3',beforeScene:null}});
 assert.deepEqual(board.scenes.map(s=>s.scene),['1','2','3']);
 await assert.rejects(updateFilmDetails(root,{moveScene:{scene:'missing',beforeScene:null}}),/Scene not found/);
 await assert.rejects(updateFilmDetails(root,{moveScene:{scene:'1',beforeScene:'missing'}}),/Destination/);
 assert.equal(await readFile(join(root,'flows-storyboard.json'),'utf8'),original);
});

test('a shot keeps its prompts, and its frames are a numbered list that can grow and shrink', async () => {
  const root = await mkdtemp(join(tmpdir(), 'film-prompts-'));
  const pic = async (name) => { const file = join(root, name); await writeFile(file, 'x'); return file; };
  const [a, b, c] = [await pic('a.png'), await pic('b.png'), await pic('c.png')];
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'First', lines: [] }] }));
  await updateFilmDetails(root, { shotDetails: { id: '1.1', stillPrompt: 'A rainy lane', videoPrompt: '0-5s: rain falls', physics: 'Wind from the left' } });
  const set = async (kind, file) => (await updateFilmDetails(root, { shotFrame: { id: '1.1', kind, file } })).shots.find((s) => s.id === '1.1');
  let shot = await set('frame1', a);
  assert.equal(shot.stillPrompt, 'A rainy lane');
  assert.equal(shot.videoPrompt, '0-5s: rain falls');
  assert.equal(shot.physics, 'Wind from the left', 'the movement line is saved and read back');
  await updateFilmDetails(root, { sceneDetails: { scene: shot.scene, title: 'A title', setting: { time: 'Dusk', wind: 'Still air', other: 'dropped' } } });
  const saved = (await readFilmBoard(root)).scenes.find((s) => s.scene === shot.scene);
  await updateFilmDetails(root, { sceneDetails: { scene: shot.scene, title: 'A title', setting: { outfits: 'Tom: red coat' } } });
  assert.equal((await readFilmBoard(root)).scenes.find((s) => s.scene === shot.scene).setting.outfits, 'Tom: red coat');
  assert.equal(saved.setting.time, 'Dusk'); assert.equal(saved.setting.wind, 'Still air'); assert.equal(saved.setting.other, undefined);
  assert.equal(shot.start, a); assert.equal(shot.end, null);
  shot = await set('frame2', b);
  assert.equal(shot.start, a); assert.equal(shot.end, b); assert.deepEqual(shot.between, []);
  shot = await set('frame3', c);
  assert.equal(shot.start, a); assert.deepEqual(shot.between, [b]); assert.equal(shot.end, c);
  shot = await set('frame2', '');
  assert.equal(shot.start, a); assert.deepEqual(shot.between, []); assert.equal(shot.end, c);
  shot = await set('frame1', '');
  assert.equal(shot.start, c); assert.equal(shot.end, null);
  await assert.rejects(updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'side', file: a } }), /Choose a frame/);
});

test('what a film is made with is chosen once and kept', async () => {
  const root = await mkdtemp(join(tmpdir(), 'film-makers-'));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], shots: [] }));
  await updateFilmDetails(root, { makers: { image: 'local-qwen' } });
  await updateFilmDetails(root, { makers: { video: 'local-wan' } });
  const board = await readFilmBoard(root);
  assert.deepEqual(board.makers, { image: 'local-qwen', video: 'local-wan' });
});

// Sky night run, 13-14 Nov 2026.
const cardFilm = async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-sky-'));
  const w = async (p, text = 'x') => { await mkdir(join(root, p, '..'), { recursive: true }); await writeFile(join(root, p), text); };
  const card = (n, t, where) => `SHOT: ${n} — ${t}\nLOCATION: ${where}\nCHARACTERS: Sky\nACTION: something\nCAMERA: wide\nDURATION: 3\n`;
  await w('01-story/bible.json', JSON.stringify({ characters: { sky: { name: 'Sky', image: '02-look/characters/sky.png' } },
    locations: { 'rainy-street': { name: 'Rainy street', image: '02-look/locations/rainy-street.png' }, bedroom: { name: 'Bedroom', image: '02-look/locations/missing.png' } } }));
  await w('02-look/characters/sky.png'); await w('02-look/locations/rainy-street.png');
  for (const [n, t, where] of [['7.1', 'Title', 'Black'], ['7.2', 'Run', 'Rainy street, by the cars'], ['7.3', 'Hide', 'Rainy street'], ['7.4', 'Slide under the arm', 'Rainy street'], ['7.5', 'Car roof', 'The rainy-street'], ['8.1', 'Bed', 'Bedroom']])
    await w(`01-story/shots/scene-${n.split('.')[0]}/${n}.md`, card(n, t, where));
  return root;
};

test('B6: hiding a card keeps the numbers of the other cards in its scene', async () => {
  const root = await cardFilm();
  let board = await readFilmBoard(root);
  const id = (number) => board.shots.find((s) => s.number === number)?.id;
  const before = id('7.4');
  board = await updateFilmDetails(root, { removeShot: id('7.1') });
  assert.ok(!board.shots.some((s) => s.number === '7.1'));
  assert.equal(board.shots.find((s) => s.number === '7.4')?.id, before);
  assert.equal(board.shots.find((s) => s.number === '7.4')?.title, 'Slide under the arm');
});

test('B16: a scene with no place picture of its own uses the bible picture of the place its shots name', async () => {
  const root = await cardFilm();
  const board = await readFilmBoard(root);
  const seven = board.scenes.find((s) => s.scene === '7');
  assert.deepEqual(seven.pictures, [join(root, '02-look/locations/rainy-street.png')]);
  assert.equal(seven.places['rainy street'], join(root, '02-look/locations/rainy-street.png'));
  assert.equal(seven.places['the rainy-street'], join(root, '02-look/locations/rainy-street.png'));
  assert.deepEqual(board.scenes.find((s) => s.scene === '8').pictures, [], 'a bible picture that is not on disk is not used');
});

test('B16: changing one of the bible place pictures of a scene keeps the others', async () => {
  const root = await cardFilm();
  await mkdir(join(root, '02-look', 'locations'), { recursive: true });
  await writeFile(join(root, '02-look/locations/new.png'), 'x');
  const board = await updateFilmDetails(root, { scenePicture: { scene: '7', number: 2, file: join(root, '02-look/locations/new.png') } });
  const seven = board.scenes.find((s) => s.scene === '7');
  assert.deepEqual(seven.pictures, [join(root, '02-look/locations/rainy-street.png'), join(root, '02-look/locations/new.png')]);
  assert.equal(seven.places['rainy street'], join(root, '02-look/locations/rainy-street.png'));
});
