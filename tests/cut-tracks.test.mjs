// #270 part 1: multi-track. More video and sound lanes; Studio picks the lane from the file when none is named; lanes
// can be named, locked and hidden; upper video lanes are drawn over the ones under them (see-through round the clip).
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyCommand, cutChanges, cutSummary, duckRanges, edit, laneDip, laneName, newCut, readCut, redo, soundRole, undo } from '../src/cut-model.mjs';
import { exportArgs, exportCut, frameArgs, stemGroups } from '../electron/cut-render.mjs';
import { cueSheet } from '../src/cut-cues.mjs';
import { hasAlpha } from '../electron/cut-tools.mjs';
import { addFilesCommand as addFilesCommandFor } from '../src/cut-timeline.mjs';

const media = {
  '/f/a.mp4': { seconds: 6, audio: true, video: true }, '/f/b.mp4': { seconds: 4, audio: true, video: true },
  '/f/theme.mp3': { seconds: 60, audio: true, video: false }, '/f/voice-01.wav': { seconds: 3, audio: true, video: false },
  '/f/whoosh.wav': { seconds: 1, audio: true, video: false }, '/f/x.wav': { seconds: 2, audio: true, video: false },
  '/f/logo.png': { seconds: 0, audio: false, video: true, still: true, alpha: true }, '/f/photo.jpg': { seconds: 0, audio: false, video: true, still: true },
};
const lanesOf = (cut, kind) => cut.lanes.filter((l) => l.kind === kind);
const where = (cut, id) => cut.lanes.find((l) => l.items.some((i) => i.id === id)).id;

test('a sound file\'s role comes from its name, then its folder, then its length', () => {
  assert.equal(soundRole('/f/voice-01.wav', 3), 'voice');
  assert.equal(soundRole('D:/Film/05-voice/take3.wav', 3), 'voice', 'the folder');
  assert.equal(soundRole('/f/rain_ambience.wav', 30), 'ambience');
  assert.equal(soundRole('/f/door-sfx.wav', 9), 'effects');
  assert.equal(soundRole('/f/title song.mp3', 200), 'music', 'a song is music unless put on the songs lane');
  assert.equal(soundRole('/f/x.wav', 2), 'effects', 'short and no telling words: an effect');
  assert.equal(soundRole('/f/x.wav', 40), 'music');
  assert.equal(soundRole('/f/novoice.wav', 40), 'music', 'whole words only');
});

test('with no lane, Studio puts each file on the lane for it, and says where', () => {
  const placed = [];
  let cut = newCut();
  for (const command of [
    { command: 'addItem', start: 0, path: '/f/a.mp4' },
    { command: 'addItem', start: 0, path: '/f/theme.mp3' },
    { command: 'addItem', start: 1, path: '/f/voice-01.wav' },
    { command: 'addItem', start: 2, path: '/f/whoosh.wav' },
    { command: 'addItem', start: 0, path: '/f/logo.png', length: 2 },
    { command: 'addItem', start: 0, text: 'Hello', length: 2 },
    { command: 'addItem', start: 0, path: '/f/x.wav', role: 'ambience' },
  ]) cut = edit(cut, command, { media, placed }).cut;
  assert.deepEqual(cut.lanes.map((l) => l.items.length ? `${l.id}:${l.items.length}` : '').filter(Boolean), ['video:1', 'title:1', 'sound:1', 'dialogue:1', 'effects:1', 'ambience:1', 'overlay:1']);
  assert.equal(cut.lanes.length, 9, 'no new lanes: each one had room');
  assert.match(placed[0], /a\.mp4 went on Video\./);
  assert.match(placed[2], /voice-01\.wav went on Dialogue\./);
  // A plain photo goes on the video lane, not on top.
  cut = edit(cut, { command: 'addItem', start: 6, path: '/f/photo.jpg' }, { media }).cut;
  assert.equal(lanesOf(cut, 'video')[0].items.length, 2);
  assert.throws(() => edit(cut, { command: 'addItem', start: 0, path: '/f/a.mp4', role: 'voice' }, { media }), /role is for sound files/);
  assert.throws(() => edit(cut, { command: 'addItem', start: 0 }, { media }), /needs a path .* or text/);
});

test('a clip over a busy video lane goes on a new video lane above it; undo takes the lane away, redo makes the same one', () => {
  const placed = [];
  let cut = edit(newCut(), { command: 'addItem', start: 0, path: '/f/a.mp4' }, { media }).cut;
  const result = edit(cut, { command: 'addItem', start: 2, path: '/f/b.mp4' }, { media, placed });
  cut = result.cut;
  assert.deepEqual(lanesOf(cut, 'video').map((l) => [l.id, l.items.length]), [['video', 1], ['video-2', 1]]);
  assert.equal(cut.lanes.findIndex((l) => l.id === 'video-2'), 1, 'right after the first video lane');
  assert.equal(laneName(cut, cut.lanes[1]), 'Video 2');
  assert.match(placed[0], /b\.mp4 went on a new track, Video 2 \(every Video track is busy then\)\./);
  assert.equal(result.done.command, 'batch');
  const changes = cutChanges(edit(newCut(), { command: 'addItem', start: 0, path: '/f/a.mp4' }, { media }).cut, cut);
  assert.deepEqual(changes.lanes.map((l) => [l.lane, l.kind, l.name]), [['video-2', 'video', 'Video 2']], 'the reply names the new lane, and no other lane looks changed');
  const back = undo(cut).cut;
  assert.equal(back.lanes.some((l) => l.id === 'video-2'), false);
  const again = redo(back).cut;
  assert.deepEqual(again.lanes.map((l) => l.id), cut.lanes.map((l) => l.id));
  assert.equal(where(again, again.lanes[1].items[0].id), 'video-2');
  // After the first clip ends, the first lane is free again.
  cut = edit(cut, { command: 'addItem', start: 6, path: '/f/b.mp4' }, { media }).cut;
  assert.equal(lanesOf(cut, 'video')[0].items.length, 2);
  // A sequence with no lane and no start goes on the end of the first video lane.
  cut = edit(cut, { command: 'addSequence', clips: [{ path: '/f/a.mp4' }, { path: '/f/b.mp4' }] }, { media }).cut;
  assert.equal(lanesOf(cut, 'video')[0].items.length, 4);
  // Sounds only: on the lane for what they are.
  cut = edit(cut, { command: 'addSequence', start: 0, clips: [{ path: '/f/voice-01.wav' }, { path: '/f/voice-01.wav' }] }, { media }).cut;
  assert.equal(cut.lanes.find((l) => l.id === 'dialogue').items.length, 2);
});

test('addLane and removeLane: ids, names, places, and only empty added lanes go', () => {
  let cut = newCut();
  cut = edit(cut, { command: 'addLane', kind: 'sound', role: 'voice', name: 'Narrator', keep: true }).cut;
  const added = cut.lanes.find((l) => l.id === 'audio-2');
  assert.deepEqual([added.role, added.name, added.keep, laneName(cut, added)], ['voice', 'Narrator', true, 'Narrator']);
  assert.equal(cut.lanes.indexOf(added), cut.lanes.findIndex((l) => l.id === 'ambience') + 1, 'after the last sound lane');
  cut = edit(cut, { command: 'addLane', kind: 'sound', role: 'voice' }).cut;
  assert.equal(laneName(cut, cut.lanes.find((l) => l.id === 'audio-3')), 'Voice 3', 'Dialogue, Narrator, then Voice 3');
  assert.throws(() => edit(cut, { command: 'addLane', kind: 'video', role: 'voice' }), /Only sound lanes have a role/);
  assert.throws(() => edit(cut, { command: 'addLane', kind: 'sound', id: 'audio-2' }), /already a lane "audio-2"/);
  assert.throws(() => edit(cut, { command: 'removeLane', lane: 'dialogue' }), /one of Studio's own and stays/);
  cut = edit(cut, { command: 'addItem', lane: 'audio-2', start: 0, path: '/f/voice-01.wav' }, { media }).cut;
  assert.throws(() => edit(cut, { command: 'removeLane', lane: 'audio-2' }), /still has 1 item on it/);
  const before = cut;
  cut = edit(cut, { command: 'setLane', lane: 'audio-3', level: 0.5, muted: true }).cut;
  cut = edit(cut, { command: 'removeLane', lane: 'audio-3' }).cut;
  assert.equal(cut.lanes.some((l) => l.id === 'audio-3'), false);
  const back = undo(cut).cut;
  const lane = back.lanes.find((l) => l.id === 'audio-3');
  assert.deepEqual([lane.level, lane.muted, back.lanes.indexOf(lane)], [0.5, true, before.lanes.findIndex((l) => l.id === 'audio-3')], 'undo puts it back as it was, in its place');
  // A cut with added lanes opens with them, and the summary shows them.
  const opened = readCut(JSON.parse(JSON.stringify(back)));
  assert.ok(opened.lanes.some((l) => l.id === 'audio-2'));
  assert.deepEqual(cutSummary(opened).lanes.find((l) => l.lane === 'audio-2'), { lane: 'audio-2', track: 'A2', kind: 'sound', role: 'voice', name: 'Narrator', items: cutSummary(opened).lanes.find((l) => l.lane === 'audio-2').items });
});

test('an added lane works like Studio\'s own of the same role: talking dips the music, music dips, stems and cue sheet', () => {
  let cut = newCut();
  cut = edit(cut, { command: 'batch', commands: [
    { command: 'addLane', kind: 'sound', role: 'voice', id: 'narr' }, { command: 'addLane', kind: 'sound', role: 'music', id: 'music-2' },
    { command: 'addItem', lane: 'narr', start: 2, path: '/f/voice-01.wav' }, { command: 'addItem', lane: 'music-2', start: 0, path: '/f/theme.mp3', length: 8 },
    { command: 'setMix', duck: true },
  ] }, { media }).cut;
  assert.deepEqual(duckRanges(cut), [{ from: 2, to: 5 }], 'the added voice lane is talking');
  assert.equal(laneDip(cut, cut.lanes.find((l) => l.id === 'music-2')), 10, 'the added music lane dips');
  assert.equal(laneDip(cut, cut.lanes.find((l) => l.id === 'narr')), 0, 'a voice lane never dips');
  cut = edit(cut, { command: 'setLane', lane: 'music-2', dip: 4 }).cut;
  assert.throws(() => edit(cut, { command: 'setLane', lane: 'narr', dip: 4 }), /dip under talking/);
  const groups = Object.fromEntries(stemGroups(cut).map(([lanes, name]) => [name, lanes]));
  assert.deepEqual([groups.score, groups.dialogue, groups.clips], [['sound', 'music-2'], ['dialogue', 'narr'], ['video']]);
  assert.deepEqual(cueSheet(cut).map((row) => row.lane), ['Score'], 'the added music lane is in the cue sheet');
});

test('a locked lane: nothing on it changes and nothing new goes on it, until it is unlocked; undo still works', () => {
  let cut = edit(newCut(), { command: 'addItem', lane: 'video', start: 0, path: '/f/a.mp4', id: 'v1' }, { media }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'dialogue', start: 0, path: '/f/voice-01.wav', follows: 'v1', id: 's1' }, { media }).cut;
  cut = edit(cut, { command: 'setLane', lane: 'video', locked: true, name: 'Main' }).cut;
  assert.equal(cut.lanes[0].locked, true);
  assert.throws(() => edit(cut, { command: 'trim', id: 'v1', length: 2 }), /The Main lane is locked\. Unlock it first/);
  assert.throws(() => edit(cut, { command: 'remove', id: 'v1' }), /locked/);
  assert.throws(() => edit(cut, { command: 'addItem', lane: 'video', start: 7, path: '/f/b.mp4' }, { media }), /locked/);
  assert.throws(() => edit(cut, { command: 'batch', commands: [{ command: 'setMix', duck: true }, { command: 'remove', id: 'v1' }] }), /Command 2 .*locked/);
  // With no lane named, Studio skips the locked lane: the new clip goes on a new video lane.
  const auto = edit(cut, { command: 'addItem', start: 7, path: '/f/b.mp4' }, { media }).cut;
  assert.equal(lanesOf(auto, 'video')[1].items.length, 1);
  // setFit all leaves the locked lane's clips as they are.
  assert.equal(edit(auto, { command: 'setFit', all: true, mode: 'fill' }).cut.lanes[0].items[0].fit, undefined);
  // Undo the lock, and undo something done before the lock while it is locked.
  const unlocked = undo(cut).cut;
  assert.equal(unlocked.lanes[0].locked, undefined);
  assert.equal(unlocked.lanes[0].name, undefined);
  let locked = edit(edit(cut, { command: 'setLane', lane: 'video', locked: false }).cut, { command: 'trim', id: 'v1', length: 3 }).cut;
  locked = edit(locked, { command: 'setLane', lane: 'video', locked: true }).cut;
  locked.history.undo.splice(-1, 1); // as if the lock was set another way: the trim is the last step
  assert.equal(undo(locked).cut.lanes[0].items[0].length, 6, 'undo is not stopped by the lock');
  // A sound tied to a clip on a locked sound lane stays put when the clip moves.
  let tied = edit(cut, { command: 'setLane', lane: 'video', locked: false }).cut;
  tied = edit(tied, { command: 'setLane', lane: 'dialogue', locked: true }).cut;
  tied = edit(tied, { command: 'move', id: 'v1', start: 2 }).cut;
  assert.deepEqual([tied.lanes[0].items[0].start, tied.lanes.find((l) => l.id === 'dialogue').items[0].start], [2, 0]);
});

test('hide a picture lane: its pictures are not drawn and its sound still plays; sound lanes are muted instead', () => {
  let cut = edit(newCut({ width: 320, height: 180 }), { command: 'batch', commands: [{ command: 'addItem', lane: 'video', start: 0, path: '/f/a.mp4' }, { command: 'addItem', lane: 'title', start: 0, text: 'Hi', length: 2 }] }, { media }).cut;
  const text = { fontFile: () => 'f.ttf', textFile: () => 't.txt' };
  cut = edit(cut, { command: 'setLane', lane: 'video', hidden: true }).cut;
  const { args } = exportArgs(cut, 'out.mp4', text);
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.ok(args.includes('/f/a.mp4'), 'the clip is still read, for its sound');
  assert.doesNotMatch(graph, /\[v0\]/, 'but not drawn');
  assert.match(graph, /\[0:a\]/);
  cut = edit(cut, { command: 'setLane', lane: 'title', hidden: true }).cut;
  assert.doesNotMatch(exportArgs(cut, 'out.mp4', text).args.join(' '), /drawtext|t\.txt/);
  assert.throws(() => edit(cut, { command: 'setLane', lane: 'dialogue', hidden: true }), /no pictures to hide\. Mute it instead/);
  assert.throws(() => edit(cut, { command: 'setLane', lane: 'title', muted: true }), /Only the video and sound lanes have sound/);
  assert.throws(() => edit(cut, { command: 'setLane', lane: 'title' }), /needs muted, solo, level or dip, or name, locked, hidden or role/);
});

test('a see-through picture is found from its first bytes', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'alpha-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const png = (colourType, extra = Buffer.alloc(0)) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, colourType, 0, 0, 0]), Buffer.alloc(4), extra, Buffer.from([0, 0, 0, 0]), Buffer.from('IDAT')]);
  const files = { rgba: png(6), rgb: png(2), trns: png(3, Buffer.concat([Buffer.from([0, 0, 0, 1]), Buffer.from('tRNS'), Buffer.from([0]), Buffer.alloc(4)])), text: Buffer.from('not a picture') };
  for (const [name, bytes] of Object.entries(files)) await writeFile(path.join(dir, `${name}.png`), bytes);
  assert.deepEqual(await Promise.all(Object.keys(files).map((name) => hasAlpha(path.join(dir, `${name}.png`)))), [true, false, true, false]);
  assert.equal(await hasAlpha(path.join(dir, 'missing.png')), false);
});

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
test('with real ffmpeg: an upper video lane is drawn over the lower one, see-through round a narrower clip', { skip: !hasFfmpeg && 'no ffmpeg on the PATH', timeout: 120000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-tracks-'));
  try {
    const ff = (args) => new Promise((ok, no) => execFile('ffmpeg', args, { maxBuffer: 1 << 26 }, (e, _out, err) => (e ? no(new Error(String(err).slice(-400))) : ok(String(err)))));
    const red = path.join(base, 'red.mp4'); const blue = path.join(base, 'blue.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=160x90:d=3:r=30', '-pix_fmt', 'yuv420p', red]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=40x90:d=2:r=30', '-pix_fmt', 'yuv420p', blue]);
    const m = { [red]: { seconds: 3, audio: false, video: true }, [blue]: { seconds: 2, audio: false, video: true } };
    let cut = edit(newCut({ width: 160, height: 90 }), { command: 'addItem', start: 0, path: red }, { media: m }).cut;
    cut = edit(cut, { command: 'addItem', start: 0.5, path: blue }, { media: m }).cut;
    assert.equal(lanesOf(cut, 'video')[1].items.length, 1, 'the blue clip is on Video 2');
    const pixel = async (png, x) => { const raw = path.join(base, `p${x}.raw`); await ff(['-v', 'error', '-y', '-i', png, '-vf', `crop=1:1:${x}:45`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]); return [...await readFile(raw)]; };
    const reddish = ([r, g, b]) => r > 180 && g < 80 && b < 80; const bluish = ([r, g, b]) => b > 180 && r < 80 && g < 80;
    // The still frame (cut_frame) at 1 s.
    const still = path.join(base, 'frame.png');
    await ff(frameArgs(cut, 1, still, { fontFile: () => 'f', textFile: () => 't' }));
    assert.ok(bluish(await pixel(still, 80)), 'blue in the middle: Video 2 is on top');
    assert.ok(reddish(await pixel(still, 5)), 'red at the side: round the narrow clip Video 2 is see-through');
    // The export, at 1 s and at 2.8 s (after the blue clip ends).
    const done = await exportCut(cut, path.join(base, 'cut.mp4'), () => {}, { ffmpeg: (args) => ff(args), fontFile: () => 'f' }, {});
    const at = async (t) => { const png = path.join(base, `at${t}.png`); await ff(['-v', 'error', '-y', '-ss', String(t), '-i', done.file || path.join(base, 'cut.mp4'), '-frames:v', '1', png]); return png; };
    const one = await at(1);
    assert.ok(bluish(await pixel(one, 80)) && reddish(await pixel(one, 5)), 'the export is the same picture');
    assert.ok(reddish(await pixel(await at(2.8), 80)), 'after Video 2 ends, Video 1 shows');
    // Hidden: Video 2 is not drawn.
    const hidden = edit(cut, { command: 'setLane', lane: 'video-2', hidden: true }).cut;
    await ff(frameArgs(hidden, 1, still, { fontFile: () => 'f', textFile: () => 't' }));
    assert.ok(reddish(await pixel(still, 80)));
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('a cut made before multi-track exports the same', () => {
  const cut = edit(newCut({ width: 320, height: 180 }), { command: 'batch', commands: [{ command: 'addSequence', lane: 'video', clips: [{ path: '/f/a.mp4' }, { path: '/f/b.mp4' }], transition: { kind: 'dissolve', length: 1 } }, { command: 'addItem', lane: 'sound', start: 0, path: '/f/theme.mp3', length: 9 }] }, { media }).cut;
  const graph = exportArgs(cut, 'o.mp4', { fontFile: () => 'f', textFile: () => 't' }).args.join(' ');
  assert.match(graph, /color=c=0x000000:s=320x180/);
  assert.doesNotMatch(graph, /black@0/, 'the one video lane is padded with the background, as before');
  assert.equal(applyCommand(cut, { command: 'setLane', lane: 'video', level: 0.5 }).cut.lanes[0].level, 0.5);
});

test('agents can name a track by number: V1 is the bottom video lane, A1 the first sound lane', () => {
  let cut = edit(newCut(), { command: 'addLane', kind: 'video' }).cut;
  const result = edit(cut, { command: 'addItem', lane: 'V2', start: 0, path: '/f/a.mp4' }, { media });
  assert.equal(result.cut.lanes.find((l) => l.id === 'video-2').items.length, 1);
  assert.equal(result.done.lane, 'video-2', 'done with the lane\'s own id');
  cut = edit(result.cut, { command: 'addItem', lane: 'A1', start: 0, path: '/f/theme.mp3' }, { media }).cut;
  assert.equal(cut.lanes.find((l) => l.id === 'sound').items.length, 1);
  cut = edit(cut, { command: 'setLane', lane: 'v1', locked: true }).cut;
  assert.equal(cut.lanes[0].locked, true);
  assert.throws(() => edit(cut, { command: 'addItem', lane: 'V1', start: 9, path: '/f/b.mp4' }, { media }), /locked/);
  assert.throws(() => edit(cut, { command: 'addItem', lane: 'V9', start: 0, path: '/f/b.mp4' }, { media }), /There is no lane "V9"/);
});

test('a song with cover art is still a sound: it goes on a sound lane, never the video lane', () => {
  const songs = { '/f/score.mp3': { seconds: 60, audio: true, video: true }, '/f/Midnight Run.mp3': { seconds: 200, audio: true, video: true } };
  const cut = edit(newCut(), addFilesCommandFor(['/f/score.mp3', '/f/Midnight Run.mp3'], 0), { media: songs }).cut;
  assert.deepEqual(['/f/score.mp3', '/f/Midnight Run.mp3'].map((p) => cut.lanes.find((l) => l.items.some((i) => i.path === p)).id), ['sound', 'sound']);
  assert.throws(() => edit(newCut(), { command: 'addItem', lane: 'video', start: 0, path: '/f/score.mp3' }, { media: songs }), /no picture to put on the video lane/);
});

test('an added sound lane\'s role can change (voice dips the music), Studio\'s own lanes keep theirs, and V1 is never a lane id', () => {
  let cut = edit(newCut(), { command: 'batch', commands: [{ command: 'addLane', kind: 'sound', id: 'extra' }, { command: 'setLane', lane: 'extra', dip: 5 }, { command: 'addItem', lane: 'extra', start: 1, path: '/f/voice-01.wav' }, { command: 'setMix', duck: true }] }, { media }).cut;
  assert.deepEqual(duckRanges(cut), []);
  cut = edit(cut, { command: 'setLane', lane: 'extra', role: 'voice' }).cut;
  assert.deepEqual(duckRanges(cut), [{ from: 1, to: 4 }], 'now it is talking');
  assert.equal(cut.lanes.find((l) => l.id === 'extra').dip, undefined, 'a voice lane has no dip');
  const back = undo(cut).cut.lanes.find((l) => l.id === 'extra');
  assert.deepEqual([back.role, back.dip], ['music', 5], 'undo puts the role and the dip back');
  assert.throws(() => edit(cut, { command: 'setLane', lane: 'dialogue', role: 'music' }), /Studio's own, so what it holds is fixed/);
  assert.throws(() => edit(cut, { command: 'setLane', lane: 'video', role: 'voice' }), /Only sound lanes have a role/);
  assert.throws(() => edit(cut, { command: 'addLane', kind: 'sound', id: 'V1' }), /track number/);
});

test('Play draws the video lanes bottom to top, and a clip moves between video lanes', async () => {
  const { playAt, playLayers } = await import('../src/cut-preview.mjs');
  let cut = edit(newCut(), { command: 'batch', commands: [{ command: 'addItem', lane: 'video', start: 0, path: '/f/a.mp4', id: 'low' }, { command: 'addItem', start: 1, path: '/f/b.mp4', id: 'high' }] }, { media }).cut;
  assert.deepEqual(playLayers(cut, 2).map((l) => l.item.id), ['low', 'high']);
  assert.equal(playAt(cut, 2).video.id, 'high', 'the top clip is the one on the upper lane');
  cut = edit(cut, { command: 'setLane', lane: 'video-2', hidden: true }).cut;
  assert.deepEqual(playLayers(cut, 2).map((l) => l.item.id), ['low']);
  cut = edit(cut, { command: 'move', id: 'high', start: 6, lane: 'video' }).cut;
  assert.equal(where(cut, 'high'), 'video');
  assert.deepEqual(playLayers(cut, 7).map((l) => l.item.id), ['high']);
  assert.throws(() => edit(cut, { command: 'move', id: 'high', start: 0, lane: 'title' }), /can't go on the title lane/);
});
