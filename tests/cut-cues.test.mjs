// #166 parts C and D: many music cues per film, placed at a shot or a time, sounds tied to a clip that move with it,
// versions of a cue and its stems.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cutSummary, duckRanges, edit, itemDip, newCut, redo, soundLevel, undo } from '../src/cut-model.mjs';
import { cueBase, isVersionName, stackRows, stemFolders, stemsCommand } from '../src/cut-cues.mjs';
import { exportArgs } from '../electron/cut-render.mjs';
import { musicPlan, placeCue, readMusic, unplaceCue, chooseMusic } from '../electron/film-music.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';

const media = { '/f/a.mp4': { seconds: 4, audio: true, video: true }, '/f/b.mp4': { seconds: 4, audio: true, video: true }, '/f/line.wav': { seconds: 2, audio: true, video: false }, '/f/theme.mp3': { seconds: 30, audio: true, video: false } };
const item = (cut, id) => cut.lanes.flatMap((l) => l.items).find((i) => i.id === id);

test('a sound tied to a clip moves with it, undo puts both back, and alone moves only the clip', () => {
  let cut = edit(newCut(), { command: 'addSequence', clips: [{ path: '/f/a.mp4' }, { path: '/f/b.mp4' }] }, { media }).cut;
  cut = edit(cut, { command: 'batch', commands: [
    { command: 'addItem', lane: 'dialogue', start: 4.5, path: '/f/line.wav', follows: 'v2', id: 'line' },
    { command: 'addItem', lane: 'songs', start: 4, path: '/f/theme.mp3', length: 4, follows: 'v2', id: 'song' },
    { command: 'addItem', lane: 'sound', start: 0, path: '/f/theme.mp3', length: 8, id: 'score' },
  ] }, { media }).cut;
  assert.equal(cutSummary(cut).lanes.find((l) => l.lane === 'dialogue').items[0].tied_to, 'v2');
  cut = edit(cut, { command: 'move', id: 'v2', start: 7 }).cut;
  assert.deepEqual([item(cut, 'line').start, item(cut, 'song').start, item(cut, 'score').start], [7.5, 7, 0], 'the tied line and song move 3 s; the score does not');
  const back = undo(cut).cut;
  assert.deepEqual([item(back, 'v2').start, item(back, 'line').start, item(back, 'song').start], [4, 4.5, 4], 'one undo puts the clip and its sounds back');
  assert.equal(item(redo(back).cut, 'line').start, 7.5, 'redo moves them again');
  cut = edit(cut, { command: 'move', id: 'v2', start: 0 }).cut;
  assert.deepEqual([item(cut, 'line').start, item(cut, 'song').start], [0.5, 0], 'moved back by 7 s');
  cut = edit(cut, { command: 'move', id: 'v1', start: 9, alone: true }).cut;
  cut = edit(cut, { command: 'move', id: 'v2', start: 2, alone: true }).cut;
  assert.equal(item(cut, 'line').start, 0.5, 'alone leaves the sounds');
  cut = edit(cut, { command: 'tie', id: 'line', to: '' }).cut;
  assert.equal(item(cut, 'line').follows, undefined);
  cut = edit(cut, { command: 'move', id: 'v2', start: 3 }).cut;
  assert.equal(item(cut, 'line').start, 0.5, 'an untied sound stays');
  assert.equal(item(undo(undo(cut).cut).cut, 'line').follows, 'v2', 'undo ties it again');
  assert.throws(() => edit(cut, { command: 'tie', id: 'v1', to: 'v2' }), /Only sounds/);
  assert.throws(() => edit(cut, { command: 'tie', id: 'line', to: 'score' }), /no video clip "score"/);
  assert.throws(() => edit(cut, { command: 'addItem', lane: 'title', start: 0, length: 1, text: 'Hi', follows: 'v1' }), /Only sounds/);
});

test('a moved clip never pushes its sounds before 0', () => {
  let cut = edit(newCut(), { command: 'addSequence', clips: [{ path: '/f/a.mp4' }, { path: '/f/b.mp4' }] }, { media }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'dialogue', start: 1, path: '/f/line.wav', follows: 'v2', id: 'line' }, { media }).cut;
  cut = edit(cut, { command: 'move', id: 'v2', start: 0 }).cut;
  assert.equal(item(cut, 'line').start, 0);
});

async function film() {
  const root = await mkdtemp(path.join(tmpdir(), 'cues-'));
  await writeFile(path.join(root, 'project.json'), JSON.stringify({ name: 'Sky' }));
  await writeFile(path.join(root, 'flows-storyboard.json'), JSON.stringify({ name: 'Sky', scenes: [{ scene: '1' }, { scene: '2' }], cast: [],
    shots: [{ id: '1.1', number: '1.1', scene: '1' }, { id: '2.1', number: '2.1', scene: '2' }].map((s) => ({ title: '', takes: [], otherStills: [], audio: [], ...s })) }));
  await mkdir(path.join(root, '05-music'));
  const theme = path.join(root, '05-music', 'theme.mp3'); const song = path.join(root, '05-music', 'song.mp3');
  await writeFile(theme, 'x'); await writeFile(song, 'x');
  await writeFile(path.join(root, 'flows-music.json'), JSON.stringify({ style: '', chosen: '', cues: [{ id: 'a', target: 'film', title: 'Main theme', file: theme }, { id: 'b', target: '2', title: 'Scene 2 song', file: song }] }));
  return { root, theme, song };
}

test('a film keeps a list of cues placed at a shot or a time, and Sound > Music lists them', async () => {
  const { root, theme, song } = await film();
  try {
    await placeCue(root, { file: theme, time: 0 });
    await placeCue(root, { file: song, lane: 'songs', shot: '2.1' });
    await assert.rejects(placeCue(root, { file: path.join(root, 'other.mp3') }), /not one of this film's music cues/);
    await assert.rejects(placeCue(root, { file: song, shot: '9.9' }), /no shot 9.9/);
    await assert.rejects(placeCue(root, { file: song, lane: 'effects' }), /Score .* or Songs/);
    await assert.rejects(placeCue(root, { file: song, time: -2 }), /0 seconds or later/);
    await chooseMusic(root, theme); // other saves keep the cue list
    const plan = await musicPlan(root);
    assert.deepEqual(plan.placed.map((c) => [c.title, c.lane, c.time ?? null, c.shot ?? null]), [['Main theme', 'sound', 0, null], ['Scene 2 song', 'songs', null, '2.1']]);
    assert.deepEqual(plan.shots.map((s) => s.number), ['1.1', '2.1']);
    const board = JSON.parse(await readFile(path.join(root, 'flows-storyboard.json'), 'utf8'));
    board.shots = board.shots.filter((s) => s.number !== '2.1');
    await writeFile(path.join(root, 'flows-storyboard.json'), JSON.stringify(board));
    assert.equal((await musicPlan(root)).placed[1].noShot, true, 'a cue whose shot was deleted is flagged');
    await unplaceCue(root, plan.placed[0].id);
    assert.deepEqual((await readMusic(root)).placed.map((c) => c.title), ['Scene 2 song']);
    await assert.rejects(unplaceCue(root, 'nope'), /not in the film's cue list/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('cut_from_film puts every cue on its lane at its place, tied to its shot, and the lines move with their shot', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-cues-'));
  try {
    const film = path.join(base, 'Film'); await mkdir(film);
    const file = async (name) => { const f = path.join(film, name); await writeFile(f, 'x'); return f; };
    const a = await file('a.mp4'); const b = await file('b.mp4'); const c = await file('c.mp4');
    const line = await file('line.wav'); const theme = await file('theme.mp3'); const song = await file('song.mp3'); const credits = await file('credits.mp3');
    const info = async (f) => (f.endsWith('.mp3') ? { seconds: 20, audio: true, video: false } : f.endsWith('.wav') ? { seconds: 2, audio: true, video: false } : { seconds: 4, audio: true, video: true });
    const shots = [{ number: '1.1', picked: a }, { number: '2.1', picked: b, audio: [line] }, { number: '3.1', picked: c }];
    const placed = [{ file: theme, title: 'Main theme', lane: 'sound', time: 0 }, { file: song, title: 'Song', lane: 'songs', shot: '2.1' },
      { file: credits, title: 'Credits', lane: 'sound', time: 30 }, { file: song, title: 'Gone shot', lane: 'songs', shot: '9.1' }];
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: async () => '', fontFile: () => 'f', readBoard: async () => ({ name: 'Film', shots }), filmCues: async () => placed, filmMusic: async () => theme });
    const made = await tools.run('cut_from_film', {});
    const at = (id) => made.lanes.find((l) => l.lane === id).items.map((i) => [path.basename(i.file), i.start, i.length, i.tied_to ?? null]);
    assert.deepEqual(at('sound'), [['theme.mp3', 0, 12, null]], 'the theme from 0, stopped at the end of the picture, once: it is also the piece In the film');
    assert.deepEqual(at('songs'), [['song.mp3', 4, 8, 'v2']], 'the song with shot 2.1, tied to its clip');
    assert.deepEqual(at('dialogue'), [['line.wav', 4, 2, 'v2']], 'the shot\'s line is tied to its clip too');
    assert.match(made.note, /1 music cue is placed/);
    assert.match(made.note, /Cues left out .*Credits, Gone shot/);
    const cut = (await tools.run('cut_list', {})).cuts[0].file;
    const moved = await tools.run('cut_edit', { cut, edit: { command: 'move', id: 'v2', start: 14 } });
    assert.deepEqual(moved.changed.map((i) => [i.lane, i.start]).sort(), [['dialogue', 14], ['songs', 14], ['video', 14]], 'the short reply (#245) lists the tied sounds that moved with the clip');
  } finally { await rm(base, { recursive: true, force: true }); }
});

// #166 part D: versions of a cue and its stems.

test('versions are the same cue\'s other files: Studio\'s numbered pieces and named remixes, not other cues', () => {
  assert.equal(cueBase('D:\\Film\\05-music\\scene-2-v003.mp3'), 'scene-2');
  assert.equal(cueBase('Blackout (Rock Bass Remix).mp3'), 'blackout');
  assert.ok(isVersionName('scene-2-v001.mp3', 'scene-2-v002.mp3'));
  assert.ok(isVersionName('/m/blackout.mp3', '/m/blackout-rock-bass-remix.mp3'));
  assert.ok(isVersionName('Arrival.mp3', 'Arrival (Modern Remix).wav'));
  assert.ok(!isVersionName('scene-1-v001.mp3', 'scene-10-v001.mp3'));
  assert.ok(!isVersionName('blackout.mp3', 'arrival.mp3'));
  assert.ok(stemFolders('/m/blackout.mp3').includes('blackout-stems'));
  assert.ok(stemFolders('/m/blackout.mp3').includes('stems/blackout'));
});

test('swapSound puts in another version in place, keeping start, volume, fades and tie, and undo puts the first back', () => {
  const m = { ...media, '/f/remix.mp3': { seconds: 6, audio: true, video: false }, '/f/clip.mp4': { seconds: 4, audio: false, video: true } };
  let cut = edit(newCut(), { command: 'addSequence', clips: [{ path: '/f/a.mp4' }, { path: '/f/b.mp4' }] }, { media: m }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'songs', start: 1, path: '/f/theme.mp3', length: 7, id: 'song', volume: 0.8, fadeIn: 1, fadeOut: 7, follows: 'v2', duck: false }, { media: m }).cut;
  cut = edit(cut, { command: 'swapSound', id: 'song', path: '/f/remix.mp3' }, { media: m }).cut;
  const s = item(cut, 'song');
  assert.deepEqual([s.path, s.start, s.length, s.volume, s.fadeIn, s.fadeOut, s.follows, s.duck], ['/f/remix.mp3', 1, 6, 0.8, 1, 6, 'v2', false], 'the 6 s remix shortens it to 6 s and the fade out with it');
  const back = item(undo(cut).cut, 'song');
  assert.deepEqual([back.path, back.length, back.fadeOut], ['/f/theme.mp3', 7, 7]);
  assert.throws(() => edit(cut, { command: 'swapSound', id: 'v1', path: '/f/remix.mp3' }, { media: m }), /not a sound/);
  assert.throws(() => edit(cut, { command: 'swapSound', id: 'song', path: '/f/clip.mp4' }, { media: m }), /has no sound/);
});

test('stems take the cue\'s place; drums and bass stay up under talking while the melody dips, in Play and the export', () => {
  const m = { ...media, '/s/drums.wav': { seconds: 30, audio: true, video: false }, '/s/bass.wav': { seconds: 30, audio: true, video: false }, '/s/melody.wav': { seconds: 20, audio: true, video: false } };
  let cut = edit(newCut(), { command: 'addSequence', clips: [{ path: '/f/a.mp4' }] }, { media: m }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'sound', start: 0, path: '/f/theme.mp3', in: 2, length: 25, id: 'cue', volume: 0.9, fadeOut: 2 }, { media: m }).cut;
  cut = edit(cut, { command: 'setMix', duck: true }).cut;
  const cue = { ...item(cut, 'cue'), lane: 'sound' };
  const command = stemsCommand(cue, [{ file: '/s/drums.wav', seconds: 30 }, { file: '/s/bass.wav', seconds: 30 }, { file: '/s/melody.wav', seconds: 20 }]);
  cut = edit(cut, command, { media: m }).cut;
  const parts = cut.lanes.find((l) => l.id === 'sound').items;
  assert.deepEqual(parts.map((p) => [p.path.split('/').pop(), p.start, p.in, p.length, p.volume, p.duck ?? true]), [['drums.wav', 0, 2, 25, 0.9, false], ['bass.wav', 0, 2, 25, 0.9, false], ['melody.wav', 0, 2, 18, 0.9, true]]);
  assert.equal(parts[0].id, 'cue', 'the first part keeps the cue\'s id');
  const ranges = duckRanges(cut);
  assert.equal(soundLevel(cut, parts[0], 2, ranges), 0.9, 'the drums do not dip');
  assert.ok(soundLevel(cut, parts[2], 2, ranges) < 0.3, 'the melody dips');
  assert.equal(itemDip(cut, cut.lanes.find((l) => l.id === 'sound'), parts[1]), 0);
  const { args } = exportArgs(cut, 'x.mp4', { fontFile: () => 'f.ttf', textFile: () => 't.txt' });
  assert.equal((args[args.indexOf('-filter_complex') + 1].match(/:eval=frame/g) || []).length, 1, 'only the melody gets the dip filter');
  assert.equal(cut.lanes.find((l) => l.id === 'sound').items.length, 3);
  assert.equal(undo(cut).cut.lanes.find((l) => l.id === 'sound').items.map((p) => p.path).join(), '/f/theme.mp3', 'one undo brings the mixed file back');
  cut = edit(cut, { command: 'setSound', id: parts[2].id, duck: false }).cut;
  assert.equal(soundLevel(cut, item(cut, parts[2].id), 2), 0.9, 'a sound set not to dip');
  assert.throws(() => stemsCommand(cue, [{ file: '/s/x.wav', seconds: 1 }]), /too short/);
});

test('cut_versions finds a cue\'s versions beside it and its stems folder', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'versions-'));
  try {
    for (const name of ['blackout.mp3', 'blackout-rock-bass-remix.mp3', 'arrival.mp3', 'notes.txt']) await writeFile(path.join(dir, name), 'x');
    await mkdir(path.join(dir, 'blackout-stems'));
    for (const name of ['drums.wav', 'melody.wav']) await writeFile(path.join(dir, 'blackout-stems', name), 'x');
    const tools = createCutTools({ filmRoot: () => '', extraRoots: async () => [], info: async () => ({ seconds: 10, audio: true }), ffmpeg: async () => '', fontFile: () => 'f', readBoard: async () => ({}) });
    const found = await tools.person('cut_versions', { path: path.join(dir, 'blackout.mp3') });
    assert.deepEqual(found.versions.map((v) => v.name), ['blackout-rock-bass-remix.mp3', 'blackout.mp3']);
    assert.deepEqual(found.stems.map((v) => [v.name, v.seconds]), [['drums.wav', 10], ['melody.wav', 10]]);
    const none = await tools.person('cut_versions', { path: path.join(dir, 'arrival.mp3') });
    assert.deepEqual([none.versions, none.stems], [[], []], 'a cue with no other version and no stems gets nothing');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('sounds that play at once on one lane get their own rows on the timeline, so each can be seen and picked', () => {
  const { rows, row } = stackRows([{ id: 'a', start: 0, length: 10 }, { id: 'b', start: 0, length: 10 }, { id: 'c', start: 10, length: 2 }, { id: 'd', start: 4, length: 2 }]);
  assert.equal(rows, 3);
  assert.deepEqual(['a', 'b', 'd', 'c'].map((id) => row.get(id)), [0, 1, 2, 0], 'c reuses the first row once a has ended');
  assert.equal(stackRows([]).rows, 1);
});
