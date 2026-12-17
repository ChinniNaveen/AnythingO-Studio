// Studio Cut export presets, fast encoders, Stop and exact loudness (#155), and the plan's music (night-run E1).
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PRESETS, defaultPreset, needsFit, presetPlan } from '../src/cut-presets.mjs';
import { TRUE_PEAK_MAX, encoderTestArgs, exportArgs, exportCut, loudnormFilter, outputFit, readLoudness, readTruePeak, videoCodecArgs } from '../electron/cut-render.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';
import { edit, newCut } from '../src/cut-model.mjs';
import { musicLine, planMusic } from '../electron/plan-music.mjs';

const tall = newCut({ width: 1080, height: 1920 });
const wide = newCut();
const media = { '/f/a.mp4': { seconds: 10, audio: true, video: true }, '/f/song.mp3': { seconds: 30, audio: true, video: false } };
const withClips = (cut) => edit(edit(cut, { command: 'addItem', lane: 'video', start: 0, path: '/f/a.mp4', length: 4 }, { media }).cut, { command: 'addItem', lane: 'sound', start: 0, path: '/f/song.mp3', length: 4 }, { media }).cut;
const text = { fontFile: () => 'font.ttf', textFile: () => 'text.txt' };
const graphOf = (args) => args[args.indexOf('-filter_complex') + 1];

test('each preset sets the size, quality, sound bitrate and loudness, and follows the cut\'s shape by default', () => {
  assert.deepEqual(PRESETS.map((p) => p.id), ['youtube', 'shorts', 'best', 'small']);
  assert.equal(defaultPreset(tall), 'shorts'); assert.equal(defaultPreset(wide), 'youtube');
  assert.deepEqual(presetPlan(tall, 'shorts'), { preset: 'shorts', w: 1080, h: 1920, fit: 'none', quality: 18, audio: '192k', loudness: true });
  assert.deepEqual(presetPlan(tall, 'youtube', 'fill'), { preset: 'youtube', w: 1920, h: 1080, fit: 'fill', quality: 18, audio: '192k', loudness: true });
  assert.equal(presetPlan(tall, 'youtube').fit, 'bars', 'bars unless fill is asked for');
  const small = presetPlan(tall, 'small');
  assert.deepEqual([small.w, small.h, small.quality, small.audio], [720, 1280, 26, '128k']);
  const best = presetPlan(wide, 'best');
  assert.deepEqual([best.w, best.h, best.quality, best.audio, best.loudness], [1920, 1080, 14, '320k', true]);
  assert.equal(presetPlan({ ...wide, mix: { loudness: false } }, 'best').loudness, false, 'Best quality follows the cut\'s Level for posting');
  assert.equal(presetPlan({ ...wide, mix: { loudness: false } }, 'youtube').loudness, true, 'online presets always level');
  assert.equal(needsFit(tall, 'youtube'), true); assert.equal(needsFit(tall, 'small'), false);
  assert.throws(() => presetPlan(wide, 'tiktok'), /no export preset/);
  assert.throws(() => presetPlan(wide, 'youtube', 'stretch'), /bars.*fill/);
});

test('a preset of another shape is fitted at the end of the picture, with bars or filled from the centre', () => {
  assert.equal(outputFit(tall, presetPlan(tall, 'shorts')), '', 'the cut\'s own frame needs nothing');
  assert.match(outputFit(tall, presetPlan(tall, 'youtube')), /^scale=1920:1080:force_original_aspect_ratio=decrease:flags=lanczos,pad=1920:1080:\(ow-iw\)\/2:\(oh-ih\)\/2:color=0x000000,setsar=1,$/);
  assert.match(outputFit(tall, presetPlan(tall, 'youtube', 'fill')), /force_original_aspect_ratio=increase.*crop=1920:1080/);
  assert.equal(outputFit(tall, presetPlan(tall, 'small')), 'scale=720:1280:flags=lanczos,setsar=1,');
  const { args } = exportArgs(withClips(tall), 'x.mp4', text, { plan: presetPlan(tall, 'youtube'), encoder: 'h264_nvenc' });
  assert.match(graphOf(args), /pad=1920:1080.*format=yuv420p\[vout\]/);
  assert.deepEqual(args.slice(args.indexOf('-c:v'), args.indexOf('-c:v') + 2), ['-c:v', 'h264_nvenc']);
  assert.equal(args[args.indexOf('-b:a') + 1], '192k');
});

test('every encoder gets its own quality settings from one number, and the 1 s test uses them', () => {
  assert.deepEqual(videoCodecArgs('libx264', 18), ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18']);
  assert.ok(videoCodecArgs('h264_nvenc', 18).join(' ').includes('-rc vbr -cq 19 -b:v 0'));
  assert.ok(videoCodecArgs('h264_amf', 18).join(' ').includes('-qp_i 18 -qp_p 20'));
  assert.ok(videoCodecArgs('h264_qsv', 18).join(' ').includes('-global_quality 20'));
  assert.ok(encoderTestArgs('h264_nvenc').join(' ').includes('-c:v h264_nvenc'));
  assert.equal(encoderTestArgs('h264_nvenc').at(-1), '-', 'the test writes nothing');
});

test('loudness is measured on the sound alone first, then levelled exactly in the second pass', () => {
  const cut = withClips(wide);
  const probe = exportArgs(cut, null, text, { plan: presetPlan(cut, 'youtube'), audioOnly: true });
  assert.equal(probe.loud, true);
  assert.doesNotMatch(graphOf(probe.args), /\[vout\]|overlay/, 'no picture work in the measuring pass');
  assert.match(graphOf(probe.args), /loudnorm=I=-14:TP=-1\.5:LRA=11:print_format=json/);
  assert.deepEqual(probe.args.slice(-3), ['-f', 'null', '-']);
  const out = 'noise\n[Parsed_loudnorm_3 @ 0x1]\n{\n\t"input_i" : "-20.31",\n\t"input_tp" : "-3.10",\n\t"input_lra" : "4.20",\n\t"input_thresh" : "-30.70",\n\t"output_i" : "-14.0",\n\t"target_offset" : "0.12"\n}\n';
  const measured = readLoudness(out);
  assert.deepEqual(measured, { input_i: -20.31, input_tp: -3.1, input_lra: 4.2, input_thresh: -30.7, target_offset: 0.12 });
  assert.equal(readLoudness('no numbers here'), null);
  assert.equal(loudnormFilter(measured), 'loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=-20.31:measured_TP=-3.1:measured_LRA=4.2:measured_thresh=-30.7:offset=0.12:linear=true');
  assert.match(graphOf(exportArgs(cut, 'x.mp4', text, { plan: presetPlan(cut, 'youtube'), measured }).args), /linear=true,alimiter=limit=0\.794:level=0:attack=1:release=50,aresample=48000\[aout\]/); // #245: the peak limiter after loudnorm
  assert.doesNotMatch(graphOf(probe.args), /alimiter=limit=0\.794/, 'the measuring pass measures the mix before the limiter');
  assert.doesNotMatch(graphOf(exportArgs({ ...cut, mix: { loudness: false } }, 'x.mp4', text, { plan: presetPlan({ ...cut, mix: { loudness: false } }, 'best') }).args), /loudnorm/);
});

// A film folder with one clip and a stand-in ffmpeg that records what it was asked to do.
async function studio(ffmpeg) {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-export-'));
  const film = path.join(base, 'Film'); await mkdir(film, { recursive: true });
  const clip = path.join(film, 'a.mp4'); await writeFile(clip, 'x');
  const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info: async () => ({ seconds: 4, audio: true, video: true }), ffmpeg, fontFile: () => 'f', readBoard: async () => ({ shots: [] }) });
  const made = await tools.run('cut_new', { name: 'test', vertical: true });
  await tools.run('cut_edit', { cut: made.file, edit: { command: 'addItem', lane: 'video', start: 0, path: clip } });
  return { base, film, tools, cut: made.file, done: () => rm(base, { recursive: true, force: true }) };
}
const wait = async (tools, job) => { for (let i = 0; i < 200; i += 1) { const s = await tools.run('cut_export_status', { job }); if (s.state !== 'running') return s; await new Promise((r) => setTimeout(r, 10)); } throw new Error('the export never ended'); };

test('the first graphics encoder that passes its 1 s test is used, and a failed real job falls back to x264', async () => {
  const calls = [];
  const s = await studio(async (args) => {
    calls.push(args);
    const codec = args[args.indexOf('-c:v') + 1];
    if (args.at(-1) === '-' && args.includes('lavfi')) { if (codec === 'h264_amf') return ''; throw new Error('no such encoder'); }
    if (args.at(-1) === '-') return '{"input_i":"-20","input_tp":"-2","input_lra":"3","input_thresh":"-30","target_offset":"0"}';
    if (codec === 'h264_amf') throw new Error('the card is busy');
    await writeFile(args.at(-1), 'mp4');
    return '';
  });
  try {
    const started = await s.tools.run('cut_export', { cut: s.cut, preset: 'shorts' });
    assert.equal(started.encoder, 'h264_amf', 'NVENC failed its test, AMF passed');
    assert.match(started.encoder_words, /AMD AMF/);
    const end = await wait(s.tools, started.job);
    assert.equal(end.state, 'done');
    assert.equal(end.encoder, 'libx264', 'the real job failed on the card, so x264 finished it');
    assert.equal(end.loudness, 'two-pass');
    assert.ok(existsSync(started.file));
    const tests = calls.filter((a) => a.includes('lavfi') && a.at(-1) === '-').length;
    await s.tools.run('cut_export', { cut: s.cut, preset: 'small' }).then((j) => wait(s.tools, j.job));
    assert.equal(calls.filter((a) => a.includes('lavfi') && a.at(-1) === '-').length, tests, 'the encoders are tested once per start of Studio');
  } finally { await s.done(); }
});

test('Stop ends the export and removes the half-made file', async () => {
  let part = '';
  const s = await studio((args, _out, { signal } = {}) => new Promise((resolve, reject) => {
    if (args.at(-1) === '-') return resolve('');
    part = args.at(-1);
    writeFile(part, 'half').then(() => signal?.addEventListener('abort', () => reject(new Error('killed'))));
  }));
  try {
    const started = await s.tools.run('cut_export', { cut: s.cut, encoder: 'processor' });
    assert.equal(started.encoder, 'libx264');
    for (let i = 0; i < 500 && !part; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.ok(existsSync(part), 'the half file is being written');
    const stopped = await s.tools.run('cut_export_stop', { job: started.job });
    assert.equal(stopped.state, 'stopped');
    assert.equal(existsSync(part), false, 'the half file is gone');
    assert.equal(existsSync(started.file), false);
    await assert.rejects(s.tools.run('cut_export_stop', {}), /No export is running/);
  } finally { await s.done(); }
});

test('the plan\'s music is found from project.json or the edit notes, with its tempo', async () => {
  assert.deepEqual(musicLine('# Notes\n\nMusic: blackout-superhero-fight.mp3, 150 BPM, one bar = 1.6 s.'), { file: 'blackout-superhero-fight.mp3', bpm: 150 });
  assert.deepEqual(musicLine('- **Music:** `theme.wav` (slow)'), { file: 'theme.wav', bpm: 0 });
  assert.equal(musicLine('No music named here.'), null);
  const base = await mkdtemp(path.join(tmpdir(), 'studio-plan-music-'));
  try {
    assert.deepEqual(await planMusic(base), { file: '', bpm: 0 }, 'nothing named, nothing found');
    await mkdir(path.join(base, '01-story'), { recursive: true }); await mkdir(path.join(base, '07-edit'), { recursive: true });
    await writeFile(path.join(base, '01-story', 'EDIT-NOTES.md'), 'Music: fight.mp3, 150 BPM, one bar = 1.6 s.');
    assert.equal((await planMusic(base)).file, '', 'named but not on disk yet');
    await writeFile(path.join(base, '07-edit', 'fight.mp3'), 'x');
    assert.deepEqual(await planMusic(base), { file: path.join(base, '07-edit', 'fight.mp3'), bpm: 150 }, 'a bare name is found in 07-edit');
    await writeFile(path.join(base, 'project.json'), JSON.stringify({ music: '07-edit/remix.mp3' }));
    await writeFile(path.join(base, '07-edit', 'remix.mp3'), 'x');
    assert.deepEqual(await planMusic(base), { file: path.join(base, '07-edit', 'remix.mp3'), bpm: 150 }, 'project.json comes first; the tempo still comes from the notes');
  } finally { await rm(base, { recursive: true, force: true }); }
});

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
test('with real ffmpeg: the two passes level a quiet mix to -14 LUFS', { skip: !hasFfmpeg && 'no ffmpeg on the PATH', timeout: 120000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-loud-'));
  try {
    const song = path.join(base, 'song.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=330:d=12,volume=0.05', song]);
    const ff = (args, _o, { signal } = {}) => new Promise((ok, no) => execFile('ffmpeg', args, { maxBuffer: 1 << 26, signal }, (e, _out, err) => (e ? no(new Error(String(err).slice(-300))) : ok(String(err)))));
    let cut = edit(newCut({ width: 320, height: 180 }), { command: 'addItem', lane: 'sound', start: 0, path: song }, { media: { [song]: { seconds: 12, audio: true, video: false } } }).cut;
    const plan = presetPlan(cut, 'best');
    const probe = exportArgs(cut, null, text, { plan, audioOnly: true });
    const measured = readLoudness(await ff(probe.args));
    assert.ok(measured && measured.input_i < -30, 'the song is quiet');
    const out = path.join(base, 'out.mp4');
    await ff(exportArgs(cut, out, text, { plan, measured }).args);
    const report = await ff(['-hide_banner', '-nostats', '-i', out, '-af', 'ebur128=framelog=quiet', '-f', 'null', '-']);
    const level = Number(/I:\s+(-?[\d.]+) LUFS/.exec(report.split('Summary:').pop())[1]);
    assert.ok(Math.abs(level + 14) <= 0.6, `levelled to ${level} LUFS`);
    assert.deepEqual((await readdir(base)).sort(), ['out.mp4', 'song.wav']);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('the true peak is read from ebur128\'s summary', () => {
  assert.equal(readTruePeak('[Parsed_ebur128_0] Summary:\n\n  Integrated loudness:\n    I:         -14.0 LUFS\n\n  True peak:\n    Peak:       -1.8 dBFS'), -1.8);
  assert.equal(readTruePeak('Summary:\n  True peak:\n    Peak:       -inf dBFS'), null);
  assert.equal(readTruePeak(''), null);
  assert.equal(TRUE_PEAK_MAX, -1.5);
});

// #245 (bug 13): a Shorts export came out at -14.0 LUFS but -1.4 dBFS true peak. Sharp drum hits over a bass and
// chord are the hard case: before the fix this one came out at -0.5 dBFS. The noise is ffmpeg's random(0), the same
// on every run.
test('with real ffmpeg: a Shorts export of sharp drum hits keeps its true peak at -1.5 dBFS or lower', { skip: !hasFfmpeg && 'no ffmpeg on the PATH', timeout: 180000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-peak-'));
  try {
    const drums = path.join(base, 'drums.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.8*(2*random(0)-1)*exp(-30*mod(t+0.25\\,0.5))+0.7*sin(2*PI*55*t)*exp(-10*mod(t\\,0.5))+0.12*sin(2*PI*220*t)+0.08*sin(2*PI*330*t)':s=48000:d=6", '-ac', '2', drums]);
    const ff = (args, _o, { signal } = {}) => new Promise((ok, no) => execFile('ffmpeg', args, { maxBuffer: 1 << 26, signal }, (e, _out, err) => (e ? no(new Error(String(err).slice(-300))) : ok(String(err)))));
    const cut = edit(newCut({ width: 1080, height: 1920 }), { command: 'addItem', lane: 'sound', start: 0, path: drums }, { media: { [drums]: { seconds: 6, audio: true, video: false } } }).cut;
    const steps = [];
    const out = path.join(base, 'out.mp4');
    const result = await exportCut(cut, out, () => {}, { ffmpeg: ff, fontFile: () => 'font.ttf' }, { plan: presetPlan(cut, 'shorts'), onStep: (step) => steps.push(step) });
    const report = (await ff(['-hide_banner', '-nostats', '-i', out, '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'])).split('Summary:').pop();
    const peak = readTruePeak(report); const level = Number(/I:\s+(-?[\d.]+) LUFS/.exec(report)[1]);
    assert.ok(peak <= -1.5, `true peak ${peak} dBFS`);
    assert.equal(result.true_peak, peak, 'the export reports the peak it measured');
    assert.ok(level >= -15.5, `still close to -14 LUFS: ${level}`);
    assert.equal(result.peak_note, undefined);
    assert.ok(steps.includes('loudness'), steps.join());
    assert.deepEqual((await readdir(base)).sort(), ['drums.wav', 'out.mp4'], 'no half file or mix left beside it');
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('cut_from_film puts each shot\'s spoken lines on the dialogue lane where its clip starts, not for talking clips', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-lines-'));
  try {
    const film = path.join(base, 'Film'); await mkdir(path.join(film, '05-voice'), { recursive: true });
    const file = async (name) => { const f = path.join(film, name); await writeFile(f, 'x'); return f; };
    const a = await file('a.mp4'); const b = await file('b-talk.mp4'); const c = await file('c.mp4');
    const l1 = await file('05-voice/line-1.wav'); const l2 = await file('05-voice/line-2.wav'); const l3 = await file('05-voice/line-3.wav');
    const info = async (f) => (f.endsWith('.wav') ? { seconds: 2, audio: true, video: false } : { seconds: 4, audio: true, video: true });
    const shots = [{ number: 1, picked: a, audio: [l1, l2] }, { number: 2, picked: b, audio: [l3] }, { number: 3, picked: c, audio: [path.join(film, 'gone.wav')] }];
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: async () => '', fontFile: () => 'f', readBoard: async () => ({ name: 'Film', shots }) });
    const made = await tools.run('cut_from_film', {});
    const dialogue = made.lanes.find((l) => l.lane === 'dialogue').items;
    assert.deepEqual(dialogue.map((i) => [path.basename(i.file), i.start]), [['line-1.wav', 0], ['line-2.wav', 2]], 'shot 1\'s two lines from 0 s; the talking clip and the missing file are left out');
    assert.match(made.note, /spoken lines of 1 shot are on the dialogue lane/);
  } finally { await rm(base, { recursive: true, force: true }); }
});
