import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { exportArgs, exportFilm, exportSoundAssembly, subtitleText } from '../electron/film-export.mjs';
import { changeSoundPlan, importSound, soundView } from '../electron/film-sound.mjs';
import { movieCommands } from '../src/cut-model.mjs';
import { updateFilmDetails } from '../electron/film-board.mjs';

const FFMPEG = resolve(import.meta.dirname, '../node_modules/ffmpeg-static/ffmpeg.exe');
const haveFfmpeg = existsSync(FFMPEG);
const run = (args) => new Promise((ok, no) => execFile(FFMPEG, args, { windowsHide: true, maxBuffer: 1 << 26 }, (e, _o, err) => (e ? no(new Error(String(err).slice(-600))) : ok())));
const probe = (file) => new Promise((ok) => execFile(FFMPEG, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, err) => ok(String(err))));
const info = async (file) => { const text = await probe(file); const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(text); return { seconds: m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0, audio: /Stream #.*Audio:/.test(text) }; };
const seconds = (text) => { const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(text); return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]); };
const makeClip = (file, size, fps, length, sound) => run(['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=s=${size}:r=${fps}:d=${length}`, ...(sound ? ['-f', 'lavfi', '-i', `sine=f=440:d=${length}`, '-c:a', 'aac'] : []), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);

async function film(shots, directory = tmpdir()) {
  await mkdir(directory, { recursive: true });
  const root = await mkdtemp(join(directory, 'export-'));
  await writeFile(join(root, 'project.json'), JSON.stringify({ name: 'My: Film/Test' }));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ name: 'My: Film/Test', scenes: [{ scene: '1', title: 'One' }], cast: [], shots: shots.map((s, i) => ({ id: `1.${i + 1}`, number: `1.${i + 1}`, scene: '1', title: `S${i}`, takes: [], otherStills: [], audio: [], ...s })) }));
  return root;
}

test('subtitles follow the plan, in order, inside their shots', () => {
  const srt = subtitleText([
    { start: 0, seconds: 5, talking: false, lines: [] },
    { start: 5, seconds: 4, talking: true, lines: [{ line: 'No! My boat!' }, { line: 'Come\nback.' }] },
    { start: 9, seconds: 2, talking: true, lines: [{ line: 'A very long line that would run far past the end of this short shot if nothing stopped it from going on' }] },
  ]);
  const rows = srt.trim().split('\n\n');
  assert.equal(rows.length, 3);
  assert.match(rows[0], /^1\n00:00:05,400 --> 00:00:06,600\nNo! My boat!$/);
  assert.match(rows[1], /Come back\.$/);
  assert.match(rows[2], /00:00:09,400 --> 00:00:11,000/, 'a line never runs into the next shot');
  assert.equal(subtitleText([{ start: 0, seconds: 5, lines: [] }]), '');
});

test('a line that no longer fits in its shot is left out', () => {
  const srt = subtitleText([{ start: 0, seconds: 1, talking: true, lines: [{ line: 'One two three four five' }, { line: 'Never shown' }] }]);
  assert.ok(!srt.includes('Never shown'));
});

test('without music or subtitles the job stays plain', () => {
  const args = exportArgs([{ file: 'a.mp4', seconds: 2, audio: false }], { out: 'o.mp4', total: 2 });
  const text = args.join(' ');
  assert.ok(!text.includes('sidechain'));
  assert.ok(!text.includes('mov_text'));
  assert.ok(text.includes('anullsrc'), 'a silent clip still gets a silent track');
});

test('it needs at least one clip, and says which shots are missing', async () => {
  const root = await film([{ title: 'No clip' }]);
  await assert.rejects(exportFilm(root, {}, { ffmpeg: async () => {}, info: async () => ({ seconds: 1, audio: false }) }), /no finished clips/);
});

test('a clip that cannot be read, or lost music, is said plainly', async () => {
  const root = await film([{}]);
  const clip = join(root, 'c.mp4'); await writeFile(clip, 'x');
  await updateFilmDetails(root, { shotVideo: { id: '1.1', file: clip } });
  await assert.rejects(exportFilm(root, {}, { ffmpeg: async () => {}, info: async () => ({ seconds: 0, audio: false }) }), /could not be read/);
  await assert.rejects(exportFilm(root, { music: join(root, 'gone.mp3') }, { ffmpeg: async () => {}, info: async () => ({ seconds: 1, audio: false }) }), /music file could not be found/);
});

test('a real film: mixed clips, music and subtitles, under new names', { skip: !haveFfmpeg && 'needs ffmpeg' }, async () => {
  const root = await film([{ lines: [] }, { lines: [{ speaker: 'A', line: 'Hello there.' }], audio: ['x'] }, { title: 'Missing' }]);
  const a = join(root, 'a.mp4'); const b = join(root, 'b-talk-1080p32.mp4'); const music = join(root, 'm.wav');
  await makeClip(a, '1280x720', 16, 1, false);
  await makeClip(b, '960x544', 25, 2, true);
  await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=1', music]);
  await updateFilmDetails(root, { shotVideo: { id: '1.1', file: a } });
  await updateFilmDetails(root, { shotVideo: { id: '1.2', file: b } });
  const tools = { ffmpeg: run, info };
  const made = await exportFilm(root, { music }, tools);
  assert.deepEqual(made.missing, ['1.3']);
  assert.equal(made.clips, 2);
  assert.match(made.file, /07-export[\\/]My Film Test-v001\.mp4$/);
  const text = await probe(made.file);
  assert.ok(Math.abs(seconds(text) - 3) < 0.25, text.slice(0, 200));
  assert.match(text, /1920x1080/);
  assert.match(text, /32 fps/);
  assert.match(text, /Audio: aac/);
  assert.match(text, /Subtitle: mov_text/);
  assert.match(readFileSync(made.subtitles, 'utf8'), /Hello there\./);
  const again = await exportFilm(root, { subtitles: false }, tools);
  assert.match(again.file, /-v002\.mp4$/, 'an earlier export is never replaced');
  assert.equal(again.subtitles, '');
  assert.doesNotMatch(await probe(again.file), /Subtitle:/);
  execFileSync(FFMPEG, ['-v', 'error', '-i', again.file, '-f', 'null', '-'], { windowsHide: true });
});

test('a vertical cut fills 1080x1920 from the centre of each clip', () => {
  const args = exportArgs([{ file: 'a.mp4', seconds: 2, audio: false }], { out: 'o.mp4', total: 2, vertical: true });
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.match(graph, /scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920/);
  assert.doesNotMatch(graph, /pad=1920:1080/);
});

test('three shots render a continuous rain cue and a shot-timed door cue with editable audio', { skip: !haveFfmpeg && 'needs ffmpeg' }, async () => {
  const evidence = process.env.FLOWS_SOUND_EVIDENCE;
  const root = await film([{ lines: [{ speaker: 'Surya', line: 'Go now.' }] }, {}, {}], evidence);
  const editor = createRequire(import.meta.url)('../electron/movie-editor.cjs');
  const inspect = async file => {
    const media = await editor.inspectMedia(file);
    return { seconds: media.durationMs / 1000, audio: media.hasAudio };
  };
  const readMedia = evidence ? inspect : info;
  for (let index = 1; index <= 3; index++) {
    const clip = join(root, 'shot-' + index + '.mp4');
    await makeClip(clip, '160x90', 32, 0.5, false);
    await updateFilmDetails(root, { shotVideo: { id: '1.' + index, file: clip } });
  }
  const source = join(root, 'test-tone.wav');
  await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', source]);
  let plan = await importSound(root, 0, source, readMedia);
  const assetId = plan.assets[0].id;
  const cue = { assetId, name: 'Rain stand-in', track: 'ambience', scope: 'scene', target: '1', offsetMs: 100, inMs: 0, outMs: 1000, volume: .6 };
  plan = await changeSoundPlan(root, plan.revision, { op: 'add', cue });
  plan = await changeSoundPlan(root, plan.revision, { op: 'add', cue: { ...cue, name: 'Door stand-in', track: 'effects', scope: 'shot', target: '1.3', offsetMs: 250, outMs: 200, volume: .5 } });
  plan = await changeSoundPlan(root, plan.revision, { op: 'add', cue: { ...cue, name: 'Voice stand-in', track: 'dialogue', scope: 'shot',
    target: '1.1', offsetMs: 220, outMs: 120, lineIndex: 0, lineSpeaker: 'Surya', lineText: 'Go now.' } });
  const voice = plan.cues.at(-1);
  await updateFilmDetails(root, { shotDetails: { id: '1.1', dialogue: 'Surya: "Run now."' } });
  await assert.rejects(exportSoundAssembly(root, { info: readMedia }, plan.revision), /changed.*Review its take/);
  plan = await changeSoundPlan(root, plan.revision, { op: 'edit', id: voice.id, cue: { ...voice, lineIndex: 0,
    lineSpeaker: 'Surya', lineText: 'Run now.', reviewLine: true } });
  assert.equal(plan.cues.at(-1).line.id, voice.line.id, 'review preserves the line binding ID');
  assert.equal((await soundView(root)).cues.length, 3);
  await assert.rejects(changeSoundPlan(root, 0, { op: 'picture-sound', enabled: false }), /sound plan changed/);
  const tools = { info: readMedia, ffmpeg: run };
  const review = await exportFilm(root, { preview: true, subtitles: false, revision: plan.revision }, tools);
  assert.equal(review.clips, 3);
  const [rain, door] = review.placements;
  assert.equal(rain.startMs, 100);
  assert.ok(rain.startMs + rain.outMs > 1000, 'a single ambience cue crosses both cuts');
  assert.ok(Math.abs(door.startMs - 1250) < 40, 'the door starts after the third shot begins');
  const final = await exportFilm(root, { subtitles: false }, tools);
  assert.ok(Math.abs(final.seconds - 1.5) < .07);
  assert.equal(final.cueCount, 3);
  for (const result of [review, final]) {
    const pcm = execFileSync(FFMPEG, ['-v', 'error', '-i', result.file, '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { windowsHide: true });
    const peak = (from, to) => {
      let max = 0;
      for (let i = Math.round(from * 8000) * 2; i < Math.min(pcm.length, Math.round(to * 8000) * 2); i += 2) max = Math.max(max, Math.abs(pcm.readInt16LE(i)));
      return max;
    };
    assert.ok(peak(0, .05) < 200);
    assert.ok(peak(.45, .55) > 800);
    assert.ok(peak(.97, 1.05) > 800);
    assert.ok(peak(1.15, 1.20) < 200);
    assert.ok(peak(1.31, 1.37) > 800);
  }
  let partial;
  await assert.rejects(exportFilm(root, { preview: true, subtitles: false }, { ...tools, ffmpeg: async (args) => {
    partial = args.at(-1);
    await writeFile(partial, 'partial review');
    throw new Error('Sound review cancelled.');
  } }), /cancelled/);
  assert.equal(existsSync(partial), false);
  assert.equal(existsSync(final.file), true);
  assert.equal((await soundView(root)).cues.length, 3);
  const assembly = await exportSoundAssembly(root, { info: readMedia }, plan.revision);
  // The assembly opens as a Studio Cut (#94): the shots on the video lane, each cue on the sound lane at its own time.
  const commands = movieCommands(assembly);
  assert.equal(commands[0].clips.length, 3);
  assert.deepEqual(commands.slice(1).map((c) => Math.round(c.start * 1000)), [rain.startMs, door.startMs, 220]);
  if (evidence) {
    console.log('Sound evidence', JSON.stringify({ film: root, review: review.file, export: final.file }));
  }
});
