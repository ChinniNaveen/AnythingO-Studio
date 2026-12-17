// #166 part E: stems out (one WAV per sound lane, the mix as a WAV) and a cue sheet beside the MP4.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { exportArgs, exportCut, mixGain, STEM_LANES } from '../electron/cut-render.mjs';
import { cueSheet, cueSheetCsv, cueSheetText } from '../src/cut-cues.mjs';
import { edit, newCut } from '../src/cut-model.mjs';

const text = { fontFile: () => 'font.ttf', textFile: () => 'text.txt' };
const media = { '/f/talk.mp4': { seconds: 10, audio: true, video: true }, '/f/theme.mp3': { seconds: 60, audio: true, video: false }, '/f/Song, "Rain".mp3': { seconds: 30, audio: true, video: false },
  '/m/blackout-stems/drums.wav': { seconds: 30, audio: true, video: false }, '/m/blackout-stems/melody.wav': { seconds: 30, audio: true, video: false }, '/f/line.wav': { seconds: 2, audio: true, video: false } };
function film() {
  let cut = edit(newCut({ width: 320, height: 180 }), { command: 'addSequence', clips: [{ path: '/f/talk.mp4' }] }, { media }).cut;
  return edit(cut, { command: 'batch', commands: [
    { command: 'addItem', lane: 'sound', start: 0, path: '/f/theme.mp3', length: 10 },
    { command: 'addItem', lane: 'sound', start: 0, path: '/f/theme.mp3', length: 10 },
    { command: 'addItem', lane: 'songs', start: 4, path: '/f/Song, "Rain".mp3', length: 6 },
    { command: 'addItem', lane: 'sound', start: 6, path: '/m/blackout-stems/drums.wav', length: 4, duck: false },
    { command: 'addItem', lane: 'sound', start: 6, path: '/m/blackout-stems/melody.wav', length: 3 },
    { command: 'addItem', lane: 'dialogue', start: 1, path: '/f/line.wav' },
    { command: 'setMix', duck: true },
  ] }, { media }).cut;
}

test('a stem is one lane\'s sound as a WAV, with the dips of the whole cut and the mix\'s gain, and no limiter of its own', () => {
  const cut = film();
  const songs = exportArgs(cut, 'songs.wav', text, { stem: { lanes: ['songs'], gain: -2.5 } });
  assert.equal(songs.sounds, 1);
  assert.equal(songs.args.filter((a) => a === '-i').length, 1, 'only the song is read');
  const graph = songs.args[songs.args.indexOf('-filter_complex') + 1];
  assert.match(graph, /volume=-2\.5dB\[aout\]/);
  assert.match(graph, /:eval=frame/, 'the song still dips under the clip and the line');
  assert.doesNotMatch(graph, /alimiter|loudnorm|overlay|color=/);
  assert.deepEqual(songs.args.slice(-7), ['-t', '10', '-c:a', 'pcm_s24le', '-ar', '48000', 'songs.wav'], 'a 24-bit WAV as long as the cut');
  assert.equal(exportArgs(cut, 'e.wav', text, { stem: { lanes: ['effects'] } }).sounds, 0, 'an empty lane has no stem');
  const clips = exportArgs(cut, 'c.wav', text, { stem: { lanes: ['video'] } });
  assert.equal(clips.sounds, 1, 'the clips\' own sound is a stem too');
  const mixed = exportArgs(cut, 'mix.wav', text, { measured: { input_i: -20, input_tp: -5, input_lra: 3, input_thresh: -30, target_offset: 0.2 }, stem: { lanes: null } });
  assert.match(mixed.args[mixed.args.indexOf('-filter_complex') + 1], /alimiter.*loudnorm=.*measured_I=-20/, 'the mix WAV is levelled like the MP4');
  assert.deepEqual(STEM_LANES.map(([, name]) => name), ['clips', 'score', 'songs', 'dialogue', 'effects', 'ambience']);
  assert.equal(mixGain({ input_i: -20, target_offset: 0.2 }), 6.2);
  assert.equal(mixGain(null), 0);
});

test('the cue sheet lists every music cue once, in time order, with the stems of a cue as one row', () => {
  const cut = film();
  const rows = cueSheet(cut, { '/f/theme.mp3': 'Main theme' });
  assert.deepEqual(rows.map((r) => [r.cue, r.title, r.lane, r.start, r.end, r.length, r.file]), [
    [1, 'Main theme', 'Score', '0:00.0', '0:10.0', '0:10.0', 'theme.mp3'],
    [2, 'Song, "Rain"', 'Songs', '0:04.0', '0:10.0', '0:06.0', 'Song, "Rain".mp3'],
    [3, 'blackout', 'Score', '0:06.0', '0:10.0', '0:04.0', 'blackout (stems)'],
  ]);
  assert.match(cueSheetText(rows, 'Sky'), /^Cue sheet: Sky\n\n1\. Main theme \(Score\): 0:00\.0 to 0:10\.0, 0:10\.0 long\./);
  assert.match(cueSheetText(rows, 'Sky'), /3 cues, 0:20\.0 of music in all\./);
  assert.equal(cueSheetCsv(rows).split('\r\n')[2], '2,"Song, ""Rain""",Songs,0:04.0,0:10.0,0:06.0,"Song, ""Rain"".mp3"');
  const muted = edit(cut, { command: 'setLane', lane: 'songs', muted: true }).cut;
  assert.equal(cueSheet(muted).length, 2, 'a muted lane is not in the sheet');
  assert.match(cueSheetText([], 'Sky'), /No music in this cut/);
});

test('exportCut with stems writes the mix first, gives the stems the gain the mix really got, then the cue sheet', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-stems-'));
  try {
    const calls = [];
    const ffmpeg = async (args) => {
      calls.push(args);
      const out = args.at(-1);
      if (out === '-') return args.includes('-i') && args[args.indexOf('-i') + 1].endsWith('mix.wav') ? '{ "input_i": "-14.9", "input_tp": "-3", "input_lra": "2", "input_thresh": "-25", "target_offset": "0" }' : '{ "input_i": "-21.4", "input_tp": "-8", "input_lra": "2", "input_thresh": "-31", "target_offset": "0.1" }';
      await (await import('node:fs/promises')).writeFile(out, 'x');
      return '';
    };
    const out = path.join(base, 'Sky.mp4');
    const done = await exportCut(film(), out, () => {}, { ffmpeg, fontFile: () => 'f' }, { stems: true, titles: { '/f/theme.mp3': 'Main theme' } });
    assert.equal(done.stems, path.join(base, 'Sky stems'));
    assert.deepEqual(done.stem_files, ['mix.wav', 'clips.wav', 'score.wav', 'songs.wav', 'dialogue.wav', 'cue sheet.txt', 'cue sheet.csv'], 'no effects or ambience stems: those lanes are empty');
    assert.equal(done.gain, 6.5, 'from -21.4 before levelling to -14.9 after');
    const score = calls.find((a) => a.at(-1).endsWith('score.wav'));
    assert.match(score[score.indexOf('-filter_complex') + 1], /volume=6\.5dB/);
    assert.match(await readFile(path.join(base, 'Sky stems', 'cue sheet.txt'), 'utf8'), /1\. Main theme \(Score\)/);
    assert.equal(done.cues, 3);
    const failing = async (args) => { if (String(args.at(-1)).endsWith('songs.wav')) throw new Error('disk full'); return ffmpeg(args); };
    await assert.rejects(exportCut(film(), path.join(base, 'Two.mp4'), () => {}, { ffmpeg: failing, fontFile: () => 'f' }, { stems: true }), /disk full/);
    assert.ok(!(await readdir(base)).includes('Two stems'), 'a failed stem leaves no half folder');
  } finally { await rm(base, { recursive: true, force: true }); }
});

let hasFfmpeg = true; try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }
test('with real ffmpeg: the stems are the cut\'s length and add up to the mix', { skip: !hasFfmpeg && 'no ffmpeg on the PATH', timeout: 120000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-stems-real-'));
  try {
    const ff = (args, _o, { signal } = {}) => new Promise((ok, no) => execFile('ffmpeg', args, { maxBuffer: 1 << 26, signal }, (e, _out, err) => (e ? no(new Error(String(err).slice(-300))) : ok(String(err)))));
    const a = path.join(base, 'theme.wav'); const b = path.join(base, 'song.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=8,volume=0.1', a]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=660:d=4,volume=0.1', b]);
    const m = { [a]: { seconds: 8, audio: true, video: false }, [b]: { seconds: 4, audio: true, video: false } };
    const cut = edit(newCut({ width: 160, height: 90 }), { command: 'batch', commands: [{ command: 'addItem', lane: 'sound', start: 0, path: a }, { command: 'addItem', lane: 'songs', start: 3, path: b }] }, { media: m }).cut;
    const done = await exportCut(cut, path.join(base, 'cut.mp4'), () => {}, { ffmpeg: ff, fontFile: () => 'f' }, { stems: true });
    const loud = async (file) => Number(/I:\s+(-?[\d.]+) LUFS/.exec((await ff(['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'])).split('Summary:').pop())[1]);
    const length = async (file) => Number(/Duration: \d+:\d+:([\d.]+)/.exec(await ff(['-hide_banner', '-i', file, '-f', 'null', '-']))[1]);
    const sum = path.join(base, 'sum.wav');
    await ff(['-v', 'error', '-y', '-i', path.join(done.stems, 'score.wav'), '-i', path.join(done.stems, 'songs.wav'), '-filter_complex', 'amix=inputs=2:normalize=0', sum]);
    const [mix, added] = [await loud(path.join(done.stems, 'mix.wav')), await loud(sum)];
    assert.ok(Math.abs(mix - added) <= 0.3, `the stems add up to ${added} LUFS, the mix is ${mix}`);
    for (const name of ['score.wav', 'songs.wav', 'mix.wav']) assert.ok(Math.abs(await length(path.join(done.stems, name)) - 8) < 0.05, `${name} is 8 s`);
  } finally { await rm(base, { recursive: true, force: true }); }
});
