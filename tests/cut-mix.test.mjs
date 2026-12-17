// Studio Cut sound mix (#154): volume and fades, the music dip under talking, muted lanes and the loudness level.
// Play (soundLevel) and the export (exportArgs) read the same settings, so both are checked from the same cut.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { commandSchemas, duckLevel, duckRanges, edit, fadeLevel, mixOf, newCut, soundLevel, undo } from '../src/cut-model.mjs';
import { duckFilter, exportArgs } from '../electron/cut-render.mjs';
import { swapTakeCommand } from '../src/cut-preview.mjs';

const media = { '/f/talk.mp4': { seconds: 10, audio: true, video: true }, '/f/quiet.mp4': { seconds: 10, audio: false, video: true }, '/f/song.mp3': { seconds: 60, audio: true, video: false } };
function film() {
  let cut = newCut();
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 0, path: '/f/quiet.mp4', length: 4 }, { media }).cut; // v1, no sound
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 4, path: '/f/talk.mp4', length: 4 }, { media }).cut; // v2, talking
  cut = edit(cut, { command: 'addItem', lane: 'sound', start: 0, path: '/f/song.mp3', length: 12 }, { media }).cut; // s3, music
  return cut;
}
const tools = { fontFile: () => 'font.ttf', textFile: () => 'text.txt' };
const graph = (cut) => { const { args } = exportArgs(cut, 'x.mp4', tools); return args[args.indexOf('-filter_complex') + 1]; };
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.01, `${what}: ${a} is not ${b}`);

test('setSound sets volume and fades, refuses fades longer than the item, and undo puts them back', () => {
  let cut = film();
  const before = JSON.stringify(cut.lanes);
  cut = edit(cut, { command: 'setSound', id: 's3', volume: 0.5, fadeIn: 2, fadeOut: 3 }).cut;
  const music = cut.lanes.find((l) => l.id === 'sound').items[0];
  assert.deepEqual([music.volume, music.fadeIn, music.fadeOut], [0.5, 2, 3]);
  assert.throws(() => edit(cut, { command: 'setSound', id: 'v2', fadeOut: 5 }), /at most 4 s/);
  assert.throws(() => edit(cut, { command: 'setSound', id: 's3', volume: 5 }), /at most 4/);
  assert.throws(() => edit(cut, { command: 'setSound', id: 's3' }), /needs volume, fadeIn or fadeOut/);
  cut = edit(cut, { command: 'setSound', id: 's3', fadeIn: 0 }).cut;
  assert.equal('fadeIn' in cut.lanes.find((l) => l.id === 'sound').items[0], false, 'a fade of 0 is no fade');
  cut = undo(undo(cut).cut).cut;
  assert.equal(JSON.stringify(cut.lanes), before);
  for (const name of ['setSound', 'setLane', 'setMix']) assert.ok(commandSchemas().some((s) => s.title === name), `agents see ${name}`);
});

test('fades shape the level the same way in Play and in the export', () => {
  let cut = edit(film(), { command: 'setSound', id: 's3', fadeIn: 2, fadeOut: 4 }).cut;
  const music = cut.lanes.find((l) => l.id === 'sound').items[0];
  near(fadeLevel(music, 0), 0, 'silent at the start'); near(fadeLevel(music, 1), 0.5, 'half way up'); near(fadeLevel(music, 5), 1, 'full in the middle'); near(fadeLevel(music, 10), 0.5, 'half way down');
  assert.match(graph(cut), /afade=t=in:st=0:d=2,afade=t=out:st=8:d=4,volume=1,adelay=0\|0/);
  // Split keeps the fade in on the first part and gives the fade out to the second; undo brings both back.
  const whole = JSON.stringify(cut.lanes);
  cut = edit(cut, { command: 'split', id: 's3', at: 6 }).cut;
  const [a, b] = cut.lanes.find((l) => l.id === 'sound').items;
  assert.deepEqual([a.fadeIn, a.fadeOut, b.fadeIn, b.fadeOut], [2, undefined, undefined, 4]);
  assert.equal(JSON.stringify(undo(cut).cut.lanes), whole);
  // Swapping a take keeps the clip's fades.
  assert.equal(swapTakeCommand({ ...music, lane: 'sound' }, '/f/other.mp3').commands[1].fadeOut, 4);
});

test('the music dips only where a video clip plays its own sound, with the same curve in Play and the export', () => {
  let cut = film();
  assert.deepEqual(duckRanges(cut), [], 'off until it is turned on');
  assert.equal(mixOf(cut).loudness, true, 'loudness levelling is on by default');
  cut = edit(cut, { command: 'setMix', duck: true }).cut;
  assert.deepEqual(duckRanges(cut), [{ from: 4, to: 8 }], 'the quiet clip does not dip the music');
  const music = cut.lanes.find((l) => l.id === 'sound').items[0];
  const talk = cut.lanes[0].items[1];
  near(soundLevel(cut, music, 2), 1, 'full before the talking');
  near(soundLevel(cut, music, 6), 10 ** (-10 / 20), '10 dB down during it');
  near(soundLevel(cut, music, 3.85), 1 - (1 - 10 ** (-0.5)) * 0.5, 'half way down the ramp before it');
  near(soundLevel(cut, talk, 6), 1, 'the talking itself is not dipped');
  assert.ok(graph(cut).includes(duckFilter([{ from: 4, to: 8 }], 10)), 'the export dips the music at the same place');
  near(duckLevel([{ from: 4, to: 8 }], 20, 6), 0.1, '20 dB is a tenth');
  cut = edit(cut, { command: 'setMix', duckAmount: 20 }).cut;
  assert.equal(mixOf(cut).duckAmount, 20);
  cut = undo(cut).cut;
  assert.equal(mixOf(cut).duckAmount, 10);
});

test('a muted lane is silent in Play and adds no sound to the export, and stops dipping the music', () => {
  let cut = edit(film(), { command: 'setMix', duck: true }).cut;
  assert.match(graph(cut), /\[1:a\]/, 'the talking clip is heard');
  cut = edit(cut, { command: 'setLane', lane: 'video', muted: true }).cut;
  assert.equal(soundLevel(cut, cut.lanes[0].items[1], 6), 0);
  assert.doesNotMatch(graph(cut), /\[1:a\]/, 'the talking clip is not mixed in');
  assert.deepEqual(duckRanges(cut), [], 'nothing to dip under');
  assert.match(graph(cut), /overlay/, 'its pictures still show');
  cut = edit(cut, { command: 'setLane', lane: 'sound', muted: true }).cut;
  assert.match(graph(cut), /\[silence\]anull\[aout\]/, 'with both lanes muted the export is silent');
  assert.throws(() => edit(cut, { command: 'setLane', lane: 'title', muted: true }), /video and sound/);
  cut = undo(undo(cut).cut).cut;
  assert.equal(cut.lanes.some((l) => l.muted), false);
});

test('the export is levelled to about -14 LUFS unless loudness is turned off', () => {
  let cut = film();
  assert.match(graph(cut), /loudnorm=I=-14:TP=-1.5:LRA=11,alimiter=limit=0\.794:level=0:attack=1:release=50,aresample=48000\[aout\]/); // #245: then a peak limiter
  cut = edit(cut, { command: 'setMix', loudness: false }).cut;
  assert.doesNotMatch(graph(cut), /loudnorm/);
});

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
test('with real ffmpeg: the dip filter is read by ffmpeg and lowers the sound by the amount asked', { skip: !hasFfmpeg && 'no ffmpeg on the PATH' }, () => {
  const filter = duckFilter([{ from: 1, to: 2 }], 10);
  const out = execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=3', '-filter_complex', `[0:a]${filter},asetnsamples=22050,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-[o]`, '-map', '[o]', '-f', 'null', '-'], { encoding: 'utf8' });
  const rms = [...out.matchAll(/RMS_level=(-?[\d.]+)/g)].map((m) => Number(m[1]));
  assert.ok(rms.length >= 6, out);
  near(Math.round(rms[0] - rms[3]), 10, 'the middle of the dip is 10 dB below the start');
});

// #245 (bug 16): the dip under narration, measured on a real export rather than read from the graph.
test('with real ffmpeg: music dips by the set amount while narration plays, and comes back after', { skip: !hasFfmpeg && 'no ffmpeg on the PATH', timeout: 120000 }, async () => {
  const { rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { exportCut } = await import('../electron/cut-render.mjs');
  const { presetPlan } = await import('../src/cut-presets.mjs');
  const base = await mkdtemp(path.join(tmpdir(), 'studio-duck-'));
  try {
    const music = path.join(base, 'music.wav'); const talk = path.join(base, 'talk.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=440:d=9:r=48000,volume=0.3', '-ac', '2', music]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=1500:d=3:r=48000,volume=0.3', '-ac', '2', talk]);
    const files = { [music]: { seconds: 9, audio: true, video: false }, [talk]: { seconds: 3, audio: true, video: false } };
    let cut = newCut({ width: 320, height: 180 });
    for (const command of [{ command: 'addItem', lane: 'sound', start: 0, path: music }, { command: 'addItem', lane: 'dialogue', start: 3, path: talk }, { command: 'setMix', duck: true, duckAmount: 7 }]) cut = edit(cut, command, { media: files }).cut;
    const ff = (args, _o, { signal } = {}) => new Promise((ok, no) => execFile('ffmpeg', args, { maxBuffer: 1 << 26, signal }, (e, _out, err) => (e ? no(new Error(String(err).slice(-300))) : ok(String(err)))));
    const out = path.join(base, 'out.mp4');
    const result = await exportCut(cut, out, () => {}, { ffmpeg: ff, fontFile: () => 'font.ttf' }, { plan: presetPlan(cut, 'best') });
    assert.equal(result.loudness, 'two-pass', 'levelled as usual, so the dip is checked after loudnorm too');
    // The level of one tone (music 440 Hz, narration 1500 Hz) over one second of the export.
    const level = async (hz, from) => Number(/mean_volume:\s*(-?[\d.]+) dB/.exec(await ff(['-hide_banner', '-nostats', '-ss', String(from), '-t', '1', '-i', out, '-vn', '-af', `bandpass=f=${hz}:width_type=q:w=8,volumedetect`, '-f', 'null', '-']))[1]);
    const before = await level(440, 1); const during = await level(440, 4.2); const after = await level(440, 7.5);
    assert.ok(await level(1500, 4.2) > (await level(1500, 1)) + 20, 'the narration plays from 3 s to 6 s');
    assert.ok(Math.abs(before - during - 7) <= 1, `the music dipped by ${(before - during).toFixed(2)} dB, not 7`);
    assert.ok(Math.abs(after - before) <= 0.5, `the music came back to its level after the narration (${(after - before).toFixed(2)} dB)`);
  } finally { await rm(base, { recursive: true, force: true }); }
});
