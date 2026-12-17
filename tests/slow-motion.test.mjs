// Build order item 3 (Naveen, 19 Nov 2026): smooth slow motion for any shot, whatever made it, with a film default.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { writeFile, readFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RIFE_MEMORY_GB, SLOW_CHOICES, cleanSlow, normalOf, rifeFits, slowBlock, slowFfmpegArgs, slowFor, slowGraph, slowName, slowOf, slowOfFile, slowScaleArgs } from '../src/slow-motion.mjs';
import { existsSync } from 'node:fs';
import { madeWithChange, madeWithView } from '../electron/made-with.mjs';

test('a shot\'s own slow motion wins, else the film\'s, else normal speed; bad values are refused in words', () => {
  assert.deepEqual(SLOW_CHOICES.map((c) => c.value), [1, 2, 4]);
  assert.deepEqual(slowOf({}, {}), { factor: 1, from: 'normal' });
  assert.deepEqual(slowOf({}, { makers: { slow: '2' } }), { factor: 2, from: 'film' });
  assert.deepEqual(slowOf({ slow: 4 }, { makers: { slow: '2' } }), { factor: 4, from: 'shot' });
  assert.deepEqual(slowOf({ slow: 1 }, { makers: { slow: '2' } }), { factor: 1, from: 'shot' }); // this shot at normal speed in a slow film
  assert.deepEqual(slowOf({ slow: 0 }, { makers: { slow: '4' } }), { factor: 4, from: 'film' }); // 0 is "the film's"
  assert.deepEqual([cleanSlow(''), cleanSlow('2x'), cleanSlow(4), cleanSlow('film')], [0, 2, 4, 0]);
  assert.throws(() => cleanSlow(3), /1 \(normal speed\), 2 \(half speed\) or 4/);
  assert.equal(slowBlock({ lines: [{ speaker: 'Sky', line: 'Hi' }] }, 2), 'Talking shots keep normal speed, so the voice still matches the mouths.');
  assert.equal(slowBlock({ lines: [] }, 2), '');
  assert.equal(slowName('D:/f/06-video/1.1/1.1-v002-1080p32.mp4', 2), 'D:/f/06-video/1.1/1.1-v002-slow2x-1080p32.mp4');
  assert.equal(slowName('C:\\clips\\take.mp4', 4), 'C:\\clips\\take-slow4x.mp4');
});

test('RIFE draws at work size and ffmpeg scales back, so no frame is held at full size; too long for memory goes to the processor', () => {
  const graph = slowGraph({ video: 'flows-photoreal-x.mp4', factor: 4, fps: 32, prefix: 'shot-1-slow4x', work: { width: 1280, height: 720 } });
  assert.equal(graph.load.inputs.file, 'flows-photoreal-x.mp4');
  assert.deepEqual([graph.down.inputs.width, graph.down.inputs.height], [1280, 720]);
  assert.deepEqual(graph.rife.inputs.frames, ['down', 0]);
  assert.equal(graph.rife.inputs.multiplier, 4);
  assert.deepEqual(graph.made.inputs, { images: ['rife', 0], fps: 32 });
  assert.equal(graph.up, undefined, 'never scaled up inside ComfyUI');
  assert.match(slowScaleArgs('a-work.mp4', 'a.mp4', { width: 1920, height: 1080 }).join(' '), /scale=1920:1080:flags=lanczos -an/);
  const work = { width: 1280, height: 720 };
  assert.equal(rifeFits(5, 4, work), true); // 640 frames at 720p is about 7 GB
  assert.equal(rifeFits(5, 2, work), true);
  assert.equal(rifeFits(10, 4, work), false); // 1280 frames would be about 14 GB
  // The clip read in at the film's size counts too: 5 s at 1080p is about 4 GB more.
  const full = { width: 1920, height: 1080 };
  assert.equal(rifeFits(5, 4, work, 32, full), true); // about 11 GB
  assert.equal(rifeFits(10, 2, work, 32, full), false); // about 15 GB
  assert.equal(RIFE_MEMORY_GB, 12);
  // A talking shot is at normal speed for agents too, with the reason.
  assert.deepEqual(slowFor({ lines: [{ speaker: 'Sky', line: 'Hi' }] }, { makers: { slow: '2' } }), { factor: 1, from: 'talking', why: 'Talking shots keep normal speed, so the voice still matches the mouths.' });
  assert.deepEqual(slowFor({ lines: [] }, { makers: { slow: '2' } }), { factor: 2, from: 'film' });
  assert.deepEqual([slowOfFile('x/1.1-v002-slow4x-1080p32.mp4'), slowOfFile('x/1.1-v002-1080p32.mp4'), slowOfFile('')], [4, 1, 1]);
  assert.equal(normalOf('x/1.1-v002-slow2x-1080p32.mp4'), 'x/1.1-v002-1080p32.mp4');
});

test('Made with keeps the film\'s slow motion for agents and the screen', () => {
  assert.deepEqual(madeWithChange({}, { slow_motion: 2 }).change, { makers: { slow: '2' } });
  assert.deepEqual(madeWithChange({}, { slow_motion: 1 }).change, { makers: { slow: '1' } });
  assert.throws(() => madeWithChange({}, { slow_motion: 8 }), /1 \(normal speed\), 2 \(half speed\) or 4/);
  assert.equal(madeWithView({ makers: { slow: '4' } }).slow_motion, 4);
  assert.match(madeWithView({}).slow_motion_label, /Normal speed/);
});

test('the film keeps a shot\'s slow motion and the film\'s default; a bad one is refused', async () => {
  const { readFilmBoard, updateFilmDetails } = await import('../electron/film-board.mjs');
  const root = await mkdtemp(join(tmpdir(), 'slow-board-'));
  try {
    await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Leap', lines: [] }] }));
    await updateFilmDetails(root, { shotDetails: { id: '1.1', slow: 4 } });
    await updateFilmDetails(root, { makers: { slow: '2' } });
    let board = await readFilmBoard(root);
    assert.deepEqual([board.shots[0].slow, board.makers.slow], [4, '2']);
    await updateFilmDetails(root, { shotDetails: { id: '1.1', slow: '' } });
    board = await readFilmBoard(root);
    assert.deepEqual(slowOf(board.shots[0], board), { factor: 2, from: 'film' });
    await assert.rejects(updateFilmDetails(root, { shotDetails: { id: '1.1', slow: 3 } }), /2 \(half speed\)/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a scene run slows an H3 shot with RIFE when ComfyUI has it, a Wan shot on the processor when it has not, re-speeds a made clip, and keeps the clip when slowing fails', async () => {
  const { runScene } = await import('../electron/film-scene.mjs');
  const { readFilmBoard, updateFilmDetails } = await import('../electron/film-board.mjs');
  const root = await mkdtemp(join(tmpdir(), 'slow-run-'));
  try {
    const sheet = join(root, 'sky sheet.png'); const place = join(root, 'room.png'); const a = join(root, 'a.png'); const b = join(root, 'b.png');
    for (const f of [sheet, place, a, b]) await writeFile(f, 'x');
    await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }],
      cast: [{ name: 'Sky', image: sheet, description: 'Young woman, red scarf.' }],
      shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Close', characters: 'Sky', action: 'Sky turns.', camera: 'Close-up', location: 'Her room', duration: 5, lines: [] },
        { id: '1.2', number: '1.2', scene: '1', title: 'Rain', characters: 'Sky', action: 'Sky runs through the rain.', camera: 'Wide', location: 'Street', lines: [] }] }));
    await updateFilmDetails(root, { makers: { h3: 'on', slow: '2' } });
    await updateFilmDetails(root, { scenePicture: { scene: '1', number: 1, file: place } });
    await updateFilmDetails(root, { shotFrame: { id: '1.2', kind: 'frame1', file: a } });
    await updateFilmDetails(root, { shotFrame: { id: '1.2', kind: 'frame2', file: b } });
    await updateFilmDetails(root, { shotDetails: { id: '1.2', slow: 4 } });
    const jobs = []; const ran = []; const said = []; const sent = [];
    const fetcher = async (url, options) => {
      if (url.endsWith('/prompt')) { jobs.push(JSON.parse(options.body).prompt); return { ok: true, json: async () => ({ prompt_id: String(jobs.length) }) }; }
      const id = url.split('/').pop();
      return { ok: true, json: async () => ({ [id]: { status: { completed: true }, outputs: { 1: { images: [{ filename: `c${id}.mp4`, subfolder: '', type: 'output' }] } } } }) };
    };
    const template = JSON.parse(await readFile(new URL('../src/video-graph.json', import.meta.url), 'utf8'));
    const tools = (extra) => ({ fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, template, upload: async (file) => ({ filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }),
      save: async (url, file) => { await writeFile(file, url); return file; }, join: async (parts, list, final) => { await copyFile(parts[0], final); },
      finishSheet: async (raw, out) => { await copyFile(raw, out); }, seconds: async () => 4.5, emit: (e) => said.push(e.text),
      uploadVideo: async (file) => { sent.push(file); return `flows-photoreal-1-${file.split(/[\\/]/).pop()}`; },
      ffmpeg: async (args) => { ran.push(args); await writeFile(args.at(-1), 'slowed'); }, ...extra });
    // H3 shot, RIFE set up: the film's 2× is drawn by RIFE.
    await runScene(root, '1', 'videos', tools({ only: '1.1', rifeReady: async () => true }));
    let board = await readFilmBoard(root);
    const rife = jobs.find((job) => job.rife);
    assert.ok(rife, 'a RIFE job was sent');
    assert.equal(rife.rife.inputs.multiplier, 2);
    assert.match(sent[0], /-1080p32\.mp4$/); // the finished clip at normal speed goes in, as a video
    assert.match(rife.load.inputs.file, /^flows-photoreal-1-.*-1080p32\.mp4$/);
    assert.match(board.shots[0].picked, /-slow2x-1080p32\.mp4$/);
    assert.ok(existsSync(normalOf(board.shots[0].picked)), 'the clip at normal speed stays next to it');
    assert.match(ran.at(-1).join(' '), /-work\.mp4 -vf scale=\d+:\d+:flags=lanczos/); // scaled back by ffmpeg
    assert.ok(said.some((t) => /Slowing it down 2× with RIFE/.test(t)));
    assert.ok(!existsSync(board.shots[0].picked.replace(/\.mp4$/, '-work.mp4')), 'the work-size clip is not kept');
    assert.ok(existsSync(`${board.shots[0].picked}.take.json`), 'the slowed clip keeps the note of how it was made');
    // Its last frame was saved, and another shot started from it.
    const end = join(root, 'end.png'); await writeFile(end, 'x');
    await updateFilmDetails(root, { lastFrame: { id: '1.1', video: board.shots[0].picked, file: end } });
    await updateFilmDetails(root, { continuity: { id: '1.2', used: { video: board.shots[0].picked, file: end } } });
    // Changed to normal speed after it was made: the clip at normal speed is used again, nothing is made.
    await updateFilmDetails(root, { shotDetails: { id: '1.1', slow: 1 } });
    const jobsBefore = jobs.length;
    await runScene(root, '1', 'videos', tools({ only: '1.1', rifeReady: async () => true }));
    board = await readFilmBoard(root);
    assert.match(board.shots[0].picked, /-v\d+-1080p32\.mp4$/);
    assert.doesNotMatch(board.shots[0].picked, /-slow\dx/);
    assert.equal(jobs.length, jobsBefore);
    assert.ok(said.includes('Back at normal speed.'));
    // Slow motion only stretches the clip: the same last frame stays its end, and the shot that started from it is current.
    assert.equal(board.shots[0].clipEnd, end);
    assert.equal(board.shots[1].continued.video, board.shots[0].picked);
    // And to 2× again: the slowed clip made before is used again.
    await updateFilmDetails(root, { shotDetails: { id: '1.1', slow: 2 } });
    await runScene(root, '1', 'videos', tools({ only: '1.1', rifeReady: async () => true }));
    assert.match((await readFilmBoard(root)).shots[0].picked, /-slow2x-1080p32\.mp4$/);
    assert.equal(jobs.length, jobsBefore);
    // Wan shot, its own 4×, no RIFE: made on the processor.
    await runScene(root, '1', 'videos', tools({ only: '1.2', rifeReady: async () => false }));
    board = await readFilmBoard(root);
    assert.match(board.shots[1].picked, /-slow4x-1080p32\.mp4$/);
    assert.match(ran.at(-1).join(' '), /setpts=4\*PTS,minterpolate=fps=32/);
    assert.ok(said.some((t) => /on the processor \(RIFE is not set up/.test(t)));
    // A re-speed that fails (4× to 2×) keeps the 4× clip it had, and says why.
    const failing = async () => { throw new Error('ffmpeg ran out of memory'); };
    await updateFilmDetails(root, { shotDetails: { id: '1.2', slow: 2 } });
    await runScene(root, '1', 'videos', tools({ only: '1.2', rifeReady: async () => false, ffmpeg: failing }));
    board = await readFilmBoard(root);
    assert.match(board.shots[1].picked, /-slow4x-1080p32\.mp4$/);
    assert.ok(said.some((t) => /could not be slowed down, so it stays at 4× slow motion: ffmpeg ran out of memory/.test(t)));
    // A clip at normal speed that cannot be slowed stays the shot's video at normal speed.
    await updateFilmDetails(root, { shotDetails: { id: '1.2', slow: 1 } });
    await runScene(root, '1', 'videos', tools({ only: '1.2', rifeReady: async () => false }));
    await updateFilmDetails(root, { shotDetails: { id: '1.2', slow: 2 } });
    await runScene(root, '1', 'videos', tools({ only: '1.2', rifeReady: async () => false, ffmpeg: failing }));
    board = await readFilmBoard(root);
    assert.match(board.shots[1].picked, /-v\d+-1080p32\.mp4$/);
    assert.doesNotMatch(board.shots[1].picked, /-slow\dx/);
    assert.ok(said.some((t) => /could not be slowed down, so it stays at normal speed: ffmpeg ran out of memory/.test(t)));
  } finally { await rm(root, { recursive: true, force: true }); }
});

// With a real ffmpeg: the processor way really makes the clip twice as long and keeps it smooth (twice the frames).
const FFMPEG = (() => { try { execFileSync('ffmpeg', ['-hide_banner', '-filters'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().includes('minterpolate'); return 'ffmpeg'; } catch { return ''; } })();
const probe = (file) => new Promise((ok) => execFile(FFMPEG, ['-hide_banner', '-i', file], (_e, _o, err) => ok(String(err))));
test('with real ffmpeg: 2× slow motion on the processor makes a 1 s clip 2 s long at the same frame rate', { skip: !FFMPEG && 'no ffmpeg here', timeout: 120000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'slow-real-'));
  try {
    const clip = join(dir, 'clip-1080p32.mp4');
    execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=32:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
    const out = slowName(clip, 2);
    execFileSync(FFMPEG, slowFfmpegArgs(clip, out, 2));
    const text = await probe(out);
    const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
    const seconds = Number(m[3]);
    assert.ok(seconds > 1.8 && seconds < 2.2, `about 2 s: ${seconds}`);
    assert.match(text, /32 fps/);
    assert.doesNotMatch(text, /Audio:/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
