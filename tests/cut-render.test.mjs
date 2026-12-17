import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { createCutTools } from '../electron/cut-tools.mjs';
import { exportArgs, ffColour, filterPath, fontFinder, progressReader, wrapText } from '../electron/cut-render.mjs';
import { edit, fitRect, newCut } from '../src/cut-model.mjs';

// The real ffmpeg Studio ships (ffmpeg-static), or the one on the PATH, if it can draw text. On Windows that is the
// bundled one; some Linux builds of ffmpeg-static have no drawtext, so the system ffmpeg is tried next.
const candidates = [path.resolve(import.meta.dirname, '../node_modules/ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'), 'ffmpeg'];
const FFMPEG = candidates.find((file) => { try { return (file === 'ffmpeg' || existsSync(file)) && / drawtext /.test(execFileSync(file, ['-hide_banner', '-filters'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return false; } });
const run = (args, onStdout) => new Promise((ok, no) => { const child = execFile(FFMPEG, args, { windowsHide: true, maxBuffer: 1 << 26 }, (e, _o, err) => (e ? no(new Error(String(err).slice(-800))) : ok())); if (onStdout) child.stdout.on('data', onStdout); });
const probe = (file) => new Promise((ok) => execFile(FFMPEG, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, err) => ok(String(err))));
const info = async (file) => { const text = await probe(file); const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(text); return { seconds: m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0, audio: /Stream #.*Audio:/.test(text), video: /Stream #.*Video:/.test(text) }; };

/** Width, height and the raw RGB rows of a PNG made by ffmpeg (8-bit RGB, no interlace). */
function readPng(buffer) {
  assert.equal(buffer.subarray(1, 4).toString(), 'PNG');
  let at = 8; let width = 0; let height = 0; const data = [];
  while (at < buffer.length) {
    const length = buffer.readUInt32BE(at); const type = buffer.subarray(at + 4, at + 8).toString();
    if (type === 'IHDR') { width = buffer.readUInt32BE(at + 8); height = buffer.readUInt32BE(at + 12); }
    if (type === 'IDAT') data.push(buffer.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  return { width, height, raw: inflateSync(Buffer.concat(data)) };
}

test('colours, paths, wrapping and progress are written the way ffmpeg reads them', () => {
  assert.equal(ffColour('#FFCC00'), '0xFFCC00');
  assert.equal(ffColour('#00000080'), '0x000000@0.502');
  assert.equal(filterPath('C:\\Windows\\Fonts\\arial.ttf'), "'C\\:/Windows/Fonts/arial.ttf'");
  assert.deepEqual(wrapText('one two three four five six seven eight nine ten', 100, 1080), ['one two three', 'four five six', 'seven eight nine', 'ten'], 'about 17 letters a line at this size');
  assert.deepEqual(wrapText('Short', 40, 1080), ['Short']);
  const seen = []; const feed = progressReader(10, (f) => seen.push(f));
  feed('frame=1\nout_time_us=2500000\nout_'); feed('time_us=5000000\nprogress=end\n');
  assert.deepEqual(seen, [0.25, 0.5, 1]);
  let cut = newCut();
  assert.throws(() => exportArgs(cut, 'x.mp4', { fontFile: () => 'f', textFile: () => 't' }), /empty/);
  cut = edit(cut, { command: 'addItem', lane: 'title', start: 0, length: 2, text: 'Hi' }).cut;
  const { args, total } = exportArgs(cut, 'x.mp4', { fontFile: () => 'font.ttf', textFile: () => 'text.txt' });
  assert.equal(total, 2);
  assert.match(args[args.indexOf('-filter_complex') + 1], /drawtext=fontfile='font.ttf':textfile='text.txt'.*enable='gte\(t,-0\.001\)\*lt\(t,1\.999\)'/);
});

test('with real ffmpeg: cut_export makes a 1080x1920 MP4 as long as cut_read says, and cut_frame shows the title', { skip: !FFMPEG && 'no ffmpeg with drawtext on this PC', timeout: 300000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-render-'));
  try {
    const film = path.join(base, 'Film');
    await mkdir(path.join(film, '06-video'), { recursive: true });
    const clips = [];
    for (const [n, colour] of ['red', 'green', 'blue'].entries()) {
      const file = path.join(film, '06-video', `shot-${n + 1}.mp4`);
      await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${colour}:s=1280x720:r=30:d=10`, '-f', 'lavfi', '-i', `sine=f=${300 + n * 100}:d=10`, '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file]);
      clips.push(file);
    }
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: run, fontFile: await fontFinder(), readBoard: async () => ({ shots: [] }) });
    await tools.run('cut_new', { name: 'short', vertical: true });
    await tools.run('cut_edit', { cut: 'short', edit: { command: 'batch', commands: [
      { command: 'addSequence', clips: clips.map((p) => ({ path: p, length: 8 })), transition: { kind: 'dissolve', length: 1 } },
      { command: 'addItem', lane: 'title', start: 0, length: 3, text: 'The last light', style: { y: 0.3, size: 0.08 } },
      { command: 'addItem', lane: 'caption', start: 4, length: 3, text: 'It was the last lamp on the street.' },
    ] } });
    const { total } = await tools.run('cut_read', { cut: 'short' });
    const job = await tools.run('cut_export', { cut: 'short' });
    for (let i = 0; i < 600; i += 1) { const status = await tools.run('cut_export_status', { job: job.job }); if (status.state !== 'running') break; await new Promise((r) => setTimeout(r, 250)); }
    const status = await tools.run('cut_export_status', { job: job.job });
    assert.equal(status.state, 'done', status.error);
    assert.match(path.basename(status.file), /^short-v001\.mp4$/);
    const text = await probe(status.file);
    assert.match(text, /Video: h264.*1080x1920/);
    const fps = 30;
    assert.ok(Math.abs((await info(status.file)).seconds - total) <= 1 / fps + 0.001, `length within 1 frame of ${total} s`);
    // A second export never writes over the first.
    const second = await tools.run('cut_export', { cut: 'short' });
    assert.match(path.basename(second.file), /^short-v002\.mp4$/);
    await tools.jobs.get(second.job).done;

    const framed = await tools.run('cut_frame', { cut: 'short', time: 2 });
    const titled = readPng(Buffer.from(framed.image, 'base64'));
    assert.deepEqual([titled.width, titled.height], [1080, 1920]);
    await tools.run('cut_edit', { cut: 'short', edit: { command: 'remove', id: 't4' } });
    const bare = readPng(Buffer.from((await tools.run('cut_frame', { cut: 'short', time: 2 })).image, 'base64'));
    assert.notDeepEqual(titled.raw, bare.raw, 'the title is drawn');
    // The frame matches the export at the same time (same picture path), to within compression.
    const fromVideo = path.join(base, 'frame.png');
    await run(['-v', 'error', '-y', '-ss', '7.5', '-i', status.file, '-frames:v', '1', fromVideo]);
    const exported = readPng(readFileSync(fromVideo));
    const previewed = readPng(Buffer.from((await tools.run('cut_frame', { cut: 'short', time: 7.5 })).image, 'base64'));
    const middle = (png) => { const row = png.width * 3 + 1; const at = row * Math.floor(png.height / 2) + 1 + Math.floor(png.width / 2) * 3; return [...png.raw.subarray(at, at + 3)]; };
    const [a, b] = [middle(exported), middle(previewed)];
    assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 24), `the dissolve looks the same in the export ${a} and the frame ${b}`);
    assert.ok(a[0] > 60 && a[1] > 60, 'half way through the dissolve both red and green show');
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('cut_from_film takes the chosen clips in board order and skips NO RENDER shots', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-film-'));
  try {
    const film = path.join(base, 'Film');
    await mkdir(film, { recursive: true });
    const a = path.join(film, 'a.mp4'); const b = path.join(film, 'b.mp4'); const c = path.join(film, 'c.mp4');
    for (const file of [a, b, c]) await writeFile(file, '');
    const board = { name: 'Bridge', shots: [{ number: '1.1', picked: b }, { number: '1.2', picked: a, note: 'NO RENDER: cut' }, { number: '1.3', picked: c }, { number: '1.4', picked: '' }] };
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info: async () => ({ seconds: 4, audio: false, video: true }), ffmpeg: async () => {}, fontFile: () => 'f', readBoard: async () => board });
    const made = await tools.run('cut_from_film', { vertical: true });
    assert.equal(made.cut, 'Bridge-vertical');
    assert.deepEqual(made.lanes.find((l) => l.lane === 'video').items.map((i) => [path.basename(i.file), i.start]), [['b.mp4', 0], ['c.mp4', 4]]);
    assert.deepEqual(made.missing, ['1.4']);
  } finally { await rm(base, { recursive: true, force: true }); }
});

// #151: a tall film got a wide cut, and the film's music was never in the cut, so Play and Export were silent.
test('cut_from_film follows a tall film\'s shape and puts the film\'s chosen music on the sound lane', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-tall-'));
  try {
    const film = path.join(base, 'Sky');
    await mkdir(film, { recursive: true });
    const a = path.join(film, 'a.mp4'); const b = path.join(film, 'b.mp4'); const song = path.join(film, 'song.mp3');
    for (const file of [a, b, song]) await writeFile(file, '');
    const board = { name: 'Sky', shape: 'tall', shots: [{ number: 1, picked: a }, { number: 2, picked: b }] };
    const info = async (f) => (f.endsWith('.mp3') ? { seconds: 30, audio: true, video: false } : { seconds: 4, audio: false, video: true });
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: async () => {}, fontFile: () => 'f', readBoard: async () => board, filmMusic: async () => song });
    const made = await tools.run('cut_from_film', {});
    assert.equal(made.size, '1080x1920', 'a tall film makes a tall cut');
    const sound = made.lanes.find((l) => l.lane === 'sound').items;
    assert.deepEqual(sound.map((i) => [path.basename(i.file), i.start, i.length]), [['song.mp3', 0, 8]], 'the music runs from 0 for as long as the picture');
    const wide = await tools.run('cut_from_film', { name: 'Sky-wide', vertical: false });
    assert.equal(wide.size, '1920x1080', 'vertical: false still makes a wide cut');
    const shown = await tools.person('cut_film', {});
    assert.equal(shown.shape, 'tall'); assert.equal(shown.music, song);
    // A cut made before (wide, silent) gets the music once, not twice.
    const old = await tools.run('cut_new', { name: 'old' });
    await tools.run('cut_edit', { cut: 'old', edit: { command: 'addSequence', clips: [{ path: a }] } });
    const added = await tools.person('cut_add_music', { cut: old.file });
    assert.equal(added.lanes.find((l) => l.lane === 'sound').items.length, 1);
    await assert.rejects(tools.person('cut_add_music', { cut: old.file }), /already/);
  } finally { await rm(base, { recursive: true, force: true }); }
});

// #153: the timeline's pictures and waves come from ffmpeg once and are kept in a cache folder next to the cuts.
test('cut_strip and cut_wave make their files once and read them from the cache after', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-strip-'));
  try {
    const film = path.join(base, 'Film'); await mkdir(film, { recursive: true });
    const clip = path.join(film, 'a.mp4'); await writeFile(clip, 'x');
    const calls = [];
    const ffmpeg = async (args) => {
      calls.push(args);
      const out = args.at(-1);
      if (out.endsWith('.jpg')) await writeFile(out, Buffer.from([0xff, 0xd8, 0xff]));
      else { const b = Buffer.alloc(8000 * 2 * 2); b.writeInt16LE(16384, 0); await writeFile(out, b); }
    };
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info: async () => ({ seconds: 2, audio: true, video: true }), ffmpeg, fontFile: () => 'f', readBoard: async () => ({ shots: [] }) });
    const strip = await tools.person('cut_strip', { path: clip });
    assert.equal(strip.frames, 4); assert.equal(strip.seconds, 2); assert.match(strip.image, /^\/9j/);
    assert.ok(calls[0].join(' ').includes('tile=4x1'), 'one picture holds the strip');
    await tools.person('cut_strip', { path: clip });
    assert.equal(calls.length, 1, 'the second ask comes from the cache');
    const wave = await tools.person('cut_wave', { path: clip });
    assert.equal(wave.peaks.length, 40); assert.equal(wave.peaks[0], 0.5);
    await tools.person('cut_wave', { path: clip });
    assert.equal(calls.length, 2);
    assert.ok((await readdir(path.join(film, '07-export', '.cut-cache'))).length >= 2);
  } finally { await rm(base, { recursive: true, force: true }); }
});

// #241 (Studio test, 18 Nov 2026): cut_frame was black for any clip with an in-point or a speed change, though the export
// was right. A seek that missed a key frame started a little after 0, so the frame showed only the background.
test('with real ffmpeg: cut_frame shows what the export shows for an in-point, a slow clip, a fast clip and a square still', { skip: !FFMPEG && 'no ffmpeg with drawtext on this PC', timeout: 300000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-render-'));
  try {
    const film = path.join(base, 'Film');
    await mkdir(path.join(film, 'media'), { recursive: true });
    // A moving picture, so a frame from the wrong moment looks different; a key frame only every 10 s.
    await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=40', '-c:v', 'libx264', '-g', '300', '-pix_fmt', 'yuv420p', path.join(film, 'media', 'moving.mp4')]);
    await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=1024x1024:d=1', '-frames:v', '1', path.join(film, 'media', 'square.png')]);
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: run, fontFile: await fontFinder(), readBoard: async () => ({ shots: [] }) });
    await tools.run('cut_new', { name: 'speeds', vertical: true });
    // Relative paths, as an agent wrote them in the test: they are inside the open film's folder.
    await tools.run('cut_edit', { cut: 'speeds', edit: { command: 'addSequence', clips: [
      { path: 'media/moving.mp4', in: 6.3, length: 3 }, // 0-3: an in-point
      { path: 'media/moving.mp4', in: 16.1, speed: 0.68, length: 3 }, // 3-6: slower
      { path: 'media/moving.mp4', in: 2.2, speed: 1.54, length: 3 }, // 6-9: faster
      { path: 'media/square.png', length: 2 }, // 9-11: a square still in a 9:16 cut
    ] } });
    const read = await tools.run('cut_read', { cut: 'speeds' });
    assert.ok(JSON.stringify(read).includes(JSON.stringify(path.join(film, 'media', 'moving.mp4')).slice(1, -1)), 'a relative path is kept as the full path in the film');
    const job = await tools.run('cut_export', { cut: 'speeds', encoder: 'processor' });
    await tools.jobs.get(job.job).done;
    const status = await tools.run('cut_export_status', { job: job.job });
    assert.equal(status.state, 'done', status.error);
    const difference = (a, b) => { let sum = 0; for (let i = 0; i < a.raw.length; i += 1) sum += Math.abs(a.raw[i] - b.raw[i]); return sum / a.raw.length; };
    const fromExport = async (time) => { const file = path.join(base, `export-${time}.png`); await run(['-v', 'error', '-y', '-ss', String(time), '-i', status.file, '-frames:v', '1', '-pix_fmt', 'rgb24', file]); return readPng(readFileSync(file)); };
    const fromFrame = async (time) => readPng(Buffer.from((await tools.run('cut_frame', { cut: 'speeds', time })).image, 'base64'));
    const black = await fromExport(10); // reused below for the still
    for (const time of [1.517, 4.517, 7.517]) {
      const [exported, framed] = [await fromExport(time), await fromFrame(time)];
      const off = await fromFrame(time + 0.75);
      assert.ok(difference(exported, framed) < 6, `at ${time} s the frame matches the export (difference ${difference(exported, framed).toFixed(2)})`);
      assert.ok(difference(exported, off) > difference(exported, framed) * 2, `at ${time} s a frame 0.75 s later looks clearly different, so the check can see a wrong moment`);
    }
    // The still: centred and full width in both, 1080 x 1080 from y 420 (1920 - 1080) / 2.
    const box = (png) => { const row = png.width * 3 + 1; let top = -1; let bottom = -1; let left = png.width; let right = -1;
      for (let y = 0; y < png.height; y += 1) for (let x = 0; x < png.width; x += 1) { const at = row * y + 1 + x * 3; if (png.raw[at] > 150 && png.raw[at + 1] < 80) { if (top < 0) top = y; bottom = y; left = Math.min(left, x); right = Math.max(right, x); } }
      return [left, top, right, bottom]; };
    const still = box(await fromFrame(10));
    const exportedStill = box(black);
    for (const [a, b] of [[still, [0, 420, 1079, 1499]], [exportedStill, [0, 420, 1079, 1499]]]) assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= 3), `the square still fills the width, centred: ${a}`);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('a relative clip path is found in the open film, and refused with no film open', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-render-'));
  try {
    const film = path.join(base, 'Film');
    await mkdir(path.join(film, 'media'), { recursive: true });
    await writeFile(path.join(film, 'media', 'x.mp4'), 'clip');
    let root = film;
    const tools = createCutTools({ filmRoot: () => root, defaultFolder: () => path.join(base, 'Cuts'), extraRoots: async () => [], info: async () => ({ seconds: 4, audio: false, video: true }), ffmpeg: async () => {}, fontFile: () => 'f', readBoard: async () => ({ shots: [] }) });
    await tools.run('cut_new', { name: 'rel' });
    await tools.run('cut_edit', { cut: 'rel', edit: { command: 'addSequence', clips: [{ path: 'media/x.mp4' }] } });
    const cut = JSON.parse(readFileSync(path.join(film, '07-export', 'rel.cut.json'), 'utf8'));
    assert.equal(cut.lanes[0].items[0].path, path.join(film, 'media', 'x.mp4'));
    root = '';
    await mkdir(path.join(base, 'Cuts'), { recursive: true });
    await tools.run('cut_new', { name: 'loose' });
    await assert.rejects(tools.run('cut_edit', { cut: 'loose', edit: { command: 'addSequence', clips: [{ path: 'media/x.mp4' }] } }), /not a full path, and no film is open/);
  } finally { await rm(base, { recursive: true, force: true }); }
});

// #242: fill, an off-centre crop and a Ken Burns push-in land in the same place in the Play screen's layout
// (fitRect), in cut_frame and in the export, at a few times.
test('with real ffmpeg: fill, an off-centre crop and a push-in are placed the same by the layout, cut_frame and the export', { skip: !FFMPEG && 'no ffmpeg with drawtext on this PC', timeout: 300000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-render-'));
  try {
    const film = path.join(base, 'Film');
    await mkdir(film, { recursive: true });
    // A wide picture with a white mark in the middle (0.5, 0.5) and a green one at (0.25, 0.5), as a 4 s clip and a still.
    const marks = 'drawbox=x=620:y=340:w=40:h=40:color=white:t=fill,drawbox=x=300:y=340:w=40:h=40:color=0x00FF00:t=fill';
    await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=1280x720:r=30:d=4', '-vf', marks, '-c:v', 'libx264', '-g', '300', '-pix_fmt', 'yuv420p', path.join(film, 'wide.mp4')]);
    await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=1280x720:d=1', '-vf', marks, '-frames:v', '1', path.join(film, 'wide.png')]);
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: run, fontFile: await fontFinder(), readBoard: async () => ({ shots: [] }) });
    await tools.run('cut_new', { name: 'fits', vertical: true });
    const fits = [
      { mode: 'fill' },
      { mode: 'custom', x: 0.25, y: 0.5, zoom: 1.5 },
      { mode: 'custom', x: 0.5, y: 0.5, zoom: 1, end: { x: 0.25, y: 0.5, zoom: 1.5 } },
    ];
    await tools.run('cut_edit', { cut: 'fits', edit: { command: 'addSequence', clips: [
      { path: 'wide.mp4', length: 3, fit: fits[0] }, // 0-3
      { path: 'wide.png', length: 3, fit: fits[1] }, // 3-6
      { path: 'wide.mp4', in: 0.5, length: 3, fit: fits[2] }, // 6-9: a push-in over 3 s
    ] } });
    const job = await tools.run('cut_export', { cut: 'fits', encoder: 'processor' });
    await tools.jobs.get(job.job).done;
    const status = await tools.run('cut_export_status', { job: job.job });
    assert.equal(status.state, 'done', status.error);
    const fromExport = async (time) => { const file = path.join(base, `e-${time}.png`); await run(['-v', 'error', '-y', '-ss', String(time), '-i', status.file, '-frames:v', '1', '-pix_fmt', 'rgb24', file]); return readPng(readFileSync(file)); };
    const fromFrame = async (time) => readPng(Buffer.from((await tools.run('cut_frame', { cut: 'fits', time })).image, 'base64'));
    /** The middle of the pixels of one mark's colour, or null when it is not in the frame. */
    const mark = (png, colour) => { const row = png.width * 3 + 1; let sx = 0; let sy = 0; let n = 0;
      for (let y = 0; y < png.height; y += 2) for (let x = 0; x < png.width; x += 2) { const at = row * y + 1 + x * 3; const [r, g, b] = [png.raw[at], png.raw[at + 1], png.raw[at + 2]];
        if (colour === 'white' ? r > 200 && g > 200 && b > 200 : g > 180 && r < 90 && b < 90) { sx += x; sy += y; n += 1; } }
      return n > 20 ? [sx / n, sy / n] : null; };
    const where = (fit, p, [mx, my]) => { const box = fitRect(fit, { w: 1280, h: 720 }, { w: 1080, h: 1920 }, p); return [box.x + mx * box.w, box.y + my * box.h]; };
    const cases = [[1.5, fits[0], 0], [4.5, fits[1], 0], [6.02, fits[2], 0.0067], [7.5, fits[2], 0.5], [8.95, fits[2], 0.983]];
    for (const [time, fit, p] of cases) {
      const shots = { frame: await fromFrame(time), export: await fromExport(time) };
      for (const [colour, point] of [['white', [0.5, 0.5]], ['green', [0.25, 0.5]]]) {
        const [ex, ey] = where(fit, p, point);
        const inside = ex > 60 && ex < 1020 && ey > 60 && ey < 1860;
        const outside = ex < -60 || ex > 1140 || ey < -60 || ey > 1980;
        if (!inside && !outside) continue; // a mark cut in half at the edge has no clear middle
        for (const [name, png] of Object.entries(shots)) {
          const seen = mark(png, colour);
          if (outside) { assert.equal(seen, null, `${colour} is out of the frame at ${time} s in the ${name}`); continue; }
          assert.ok(seen, `${colour} shows at ${time} s in the ${name}`);
          assert.ok(Math.abs(seen[0] - ex) < 12 && Math.abs(seen[1] - ey) < 12, `${colour} at ${time} s in the ${name} is at ${seen.map(Math.round)}, the layout says ${[ex, ey].map(Math.round)}`);
        }
      }
    }
  } finally { await rm(base, { recursive: true, force: true }); }
});

// #244: a counter, a fade and a pop are worked out by Play's sums in cut_frame and by ffmpeg's in the export. The two
// are compared frame by frame: the same bright pixels in the same place.
test('with real ffmpeg: counters, a fade, a pop and a % in the words look the same in cut_frame and the export', { skip: !FFMPEG && 'no ffmpeg with drawtext on this PC', timeout: 300000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-render-'));
  try {
    const film = path.join(base, 'Film');
    await mkdir(film, { recursive: true });
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: run, fontFile: await fontFinder(), readBoard: async () => ({ shots: [] }) });
    await tools.run('cut_new', { name: 'words' });
    const title = { command: 'addItem', lane: 'title', style: { size: 0.12, y: 0.5, outline: 0 } };
    await tools.run('cut_edit', { cut: 'words', edit: { command: 'batch', commands: [
      { command: 'setSize', width: 640, height: 360 },
      { ...title, start: 0, length: 5, counter: { from: 5, to: 0 } }, // 5 4 3 2 1
      { ...title, start: 5, length: 2, text: 'T-{n}', counter: { from: 2, to: 0, format: 'tenths' } },
      { ...title, start: 7, length: 2, counter: { from: 0, to: 90, format: 'mmss' } },
      { ...title, start: 9, length: 2, text: 'Fade', textIn: { kind: 'fade', length: 0.5 } },
      { ...title, start: 11, length: 2, text: 'Pop', textIn: { kind: 'pop', length: 0.4 }, textOut: { kind: 'fade', length: 0.5 } },
      { command: 'addItem', lane: 'caption', start: 13, length: 1, text: '100% \\ done', style: { outline: 0, box: false } },
      { command: 'addItem', lane: 'caption', start: 14, length: 1, text: 'Thin outline', style: { outline: 0.002, outlineColour: '#FF0000', box: false, size: 0.1 }, textOut: { kind: 'pop', length: 0.5 } },
    ] } });
    const job = await tools.run('cut_export', { cut: 'words', encoder: 'processor' });
    await tools.jobs.get(job.job).done;
    const status = await tools.run('cut_export_status', { job: job.job });
    assert.equal(status.state, 'done', status.error);
    const at = (frame) => String(frame / 30); // a frame's own time, so the export has a frame exactly there
    // The export is made at the cut's export size (1080 p here), so it is brought down to the frame's own size.
    const fromExport = async (time) => { const file = path.join(base, `e-${time}.png`); await run(['-v', 'error', '-y', '-ss', time, '-i', status.file, '-frames:v', '1', '-vf', 'scale=640:360:flags=area', '-pix_fmt', 'rgb24', file]); return readPng(readFileSync(file)); };
    const fromFrame = async (time) => readPng(Buffer.from((await tools.run('cut_frame', { cut: 'words', time: Number(time) })).image, 'base64'));
    /** How much light there is (white text on black), and where the bright pixels are. */
    const look = (png) => { const row = png.width * 3 + 1; let sum = 0; let box = [Infinity, Infinity, -1, -1];
      for (let y = 0; y < png.height; y += 1) for (let x = 0; x < png.width; x += 1) { const v = png.raw[row * y + 1 + x * 3 + 1]; if (v > 40) sum += v; if (v > 100) box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)]; }
      return { sum, box, png }; };
    /** Of the pixels bright in either picture, the share that is bright in only one: a different digit shows here. */
    const apart = (a, b) => { let either = 0; let one = 0;
      for (let i = 0; i < a.png.raw.length; i += 3) { const [x, y] = [a.png.raw[i + 1], b.png.raw[i + 1]]; if (x > 128 || y > 128) { either += 1; if ((x > 128) !== (y > 128) && Math.abs(x - y) > 90) one += 1; } }
      return either ? one / either : 0; };
    const same = (a, b, what) => {
      assert.ok(a.sum > 2000, `${what}: something shows`);
      assert.ok(Math.abs(a.sum - b.sum) / Math.max(a.sum, b.sum) < 0.08, `${what}: as bright in both (${a.sum} and ${b.sum})`);
      for (let i = 0; i < 4; i += 1) assert.ok(Math.abs(a.box[i] - b.box[i]) <= 3, `${what}: in the same place (${a.box} and ${b.box})`);
      assert.ok(apart(a, b) < 0.12, `${what}: the same shapes (${Math.round(apart(a, b) * 100)}% of the bright pixels differ)`);
    };
    const looks = {};
    for (const [frame, what] of [[15, '5 at 0.5 s'], [45, '4 at 1.5 s'], [135, '1 at 4.5 s'], [169, 'T-1.4 (tenths)'], [243, '00:49 (mm:ss)'], [276, 'the fade, part way'], [303, 'the fade, done'], [333, 'the pop, small'], [339, 'the pop, past full size'], [375, 'the pop, fading out'], [400, 'a % and a \\ in the words'], [435, 'a thin outline, popping out']]) {
      const [still, exported] = [look(await fromFrame(at(frame))), look(await fromExport(at(frame)))];
      same(still, exported, what);
      looks[frame] = still;
    }
    // A fade's first frame is clear in both (alpha 0 is written, not left out).
    for (const [still, exported] of [[look(await fromFrame(at(270))), look(await fromExport(at(270)))]]) assert.ok(still.sum < 2000 && exported.sum < 2000, `nothing shows on the fade's first frame (${still.sum} and ${exported.sum})`);
    // The thin outline shows: red pixels around the letters in both.
    const red = (png) => { let n = 0; for (let i = 0; i < png.raw.length; i += 1) { if ((i % (png.width * 3 + 1)) === 0) continue; } for (let y = 0; y < png.height; y += 1) for (let x = 0; x < png.width; x += 1) { const o = (png.width * 3 + 1) * y + 1 + x * 3; if (png.raw[o] > 150 && png.raw[o + 1] < 90 && png.raw[o + 2] < 90) n += 1; } return n; };
    const reds = [red(await fromFrame(at(425))), red(await fromExport(at(425)))];
    assert.ok(reds[0] > 150 && reds[1] > 100, `the outline shows (${reds} red pixels)`);
    // The checks can tell numbers apart: 5 and 4 do not look the same, and the fade part way is darker than done.
    assert.ok(apart(looks[15], looks[45]) > 0.3, 'a 5 and a 4 look different');
    assert.ok(looks[276].sum < looks[303].sum * 0.7, 'part way through the fade is darker');
    assert.ok(looks[333].box[2] - looks[333].box[0] < (looks[339].box[2] - looks[339].box[0]) * 0.9, 'the pop starts smaller');
  } finally { await rm(base, { recursive: true, force: true }); }
});

// #244 part 2: the box round a caption has padding and round corners, and the word being said is lit in place.
test('with real ffmpeg: a rounded, padded box and a lit word look the same in cut_frame and the export, and the lit word sits on its letters', { skip: !FFMPEG && 'no ffmpeg with drawtext on this PC', timeout: 300000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-render-'));
  try {
    const film = path.join(base, 'Film');
    await mkdir(film, { recursive: true });
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: run, fontFile: await fontFinder(), readBoard: async () => ({ shots: [] }) });
    await tools.run('cut_new', { name: 'box' });
    const style = { size: 0.08, y: 0.5, outline: 0, colour: '#FFFFFF' };
    await tools.run('cut_edit', { cut: 'box', edit: { command: 'batch', commands: [
      { command: 'setSize', width: 640, height: 360 },
      { command: 'addItem', lane: 'caption', start: 0, length: 2, text: 'one two three four', style: { ...style, box: true, boxColour: '#0000FF', boxPadding: 0.5, boxRadius: 0.5 } },
      { command: 'addItem', lane: 'caption', start: 2, length: 4, text: 'one two three four', style: { ...style, box: false }, highlight: { colour: '#FFD400' } },
      { command: 'addItem', lane: 'caption', start: 6, length: 1, text: 'one two three four', style: { ...style, box: false } },
    ] } });
    const job = await tools.run('cut_export', { cut: 'box', encoder: 'processor' });
    await tools.jobs.get(job.job).done;
    const status = await tools.run('cut_export_status', { job: job.job });
    assert.equal(status.state, 'done', status.error);
    const at = (frame) => String(frame / 30);
    const fromExport = async (time) => { const file = path.join(base, `e-${time}.png`); await run(['-v', 'error', '-y', '-ss', time, '-i', status.file, '-frames:v', '1', '-vf', 'scale=640:360:flags=area', '-pix_fmt', 'rgb24', file]); return readPng(readFileSync(file)); };
    const fromFrame = async (time) => readPng(Buffer.from((await tools.run('cut_frame', { cut: 'box', time: Number(time) })).image, 'base64'));
    const px = (png, x, y) => { const o = (png.width * 3 + 1) * y + 1 + x * 3; return [png.raw[o], png.raw[o + 1], png.raw[o + 2]]; };
    const pixels = (png, test) => { const out = []; for (let y = 0; y < png.height; y += 1) for (let x = 0; x < png.width; x += 1) if (test(px(png, x, y))) out.push([x, y]); return out; };
    const isBlue = ([r, g, b]) => b > 150 && r < 80 && g < 80; const isYellow = ([r, g, b]) => r > 180 && g > 150 && b < 50; const ink = ([r]) => r > 128; // white and the yellow have the same red, so their edges are cut the same
    const boxOf = (list) => list.reduce((m, [x, y]) => [Math.min(m[0], x), Math.min(m[1], y), Math.max(m[2], x), Math.max(m[3], y)], [Infinity, Infinity, -1, -1]);
    // The box: the same blue rectangle in both, wider than the words by the padding, with its corners cut round.
    const shots = { frame: await fromFrame(at(30)), export: await fromExport(at(30)) };
    const boxes = Object.fromEntries(Object.entries(shots).map(([k, png]) => [k, boxOf(pixels(png, isBlue))]));
    for (let i = 0; i < 4; i += 1) assert.ok(Math.abs(boxes.frame[i] - boxes.export[i]) <= 3, `the box is in the same place (${boxes.frame} and ${boxes.export})`);
    const words = boxOf(pixels(shots.frame, ([r, g, b]) => r > 200 && g > 200 && b > 200));
    assert.ok(words[0] - boxes.frame[0] >= 10 && boxes.frame[2] - words[2] >= 10, `there is room between the words and the box's sides (${words} in ${boxes.frame})`);
    for (const [name, png] of Object.entries(shots)) {
      const [x0, y0] = boxes[name];
      assert.ok(!isBlue(px(png, x0 + 1, y0 + 1)), `the ${name}'s box has a round corner`);
      assert.ok(isBlue(px(png, x0 + 30, y0 + 2)), `the ${name}'s box is filled along its top edge`);
    }
    // The lit word: yellow, one word after another left to right, the same in both, and on its own letters.
    const centres = [];
    for (const frame of [75, 105, 135, 165]) { // 2.5, 3.5, 4.5, 5.5 s: words 1 to 4
      const lit = { frame: pixels(await fromFrame(at(frame)), isYellow), export: pixels(await fromExport(at(frame)), isYellow) };
      assert.ok(lit.frame.length > 40 && lit.export.length > 40, `a word is lit at ${frame / 30} s (${lit.frame.length} and ${lit.export.length} yellow pixels)`);
      const middle = (list) => list.reduce((m, [x, y]) => [m[0] + x / list.length, m[1] + y / list.length], [0, 0]);
      const [a, b] = [middle(lit.frame), middle(lit.export)];
      assert.ok(Math.abs(a[0] - b[0]) <= 4 && Math.abs(a[1] - b[1]) <= 3, `the lit word at ${frame / 30} s is in the same place (${a.map(Math.round)} and ${b.map(Math.round)})`);
      centres.push(a[0]);
    }
    assert.ok(centres.every((c, i) => !i || c > centres[i - 1] + 20), `the lit word moves along the line (${centres.map(Math.round)})`);
    // Whichever word is lit, the letters are the same shapes in the same places: each word is drawn again exactly over
    // itself. (A line without a highlight is centred by ffmpeg's own width, so it can sit a pixel or two apart.)
    const shape = (png) => new Set(pixels(png, ink).map(([x, y]) => `${x},${y}`));
    const [litShape, plain] = [shape(await fromFrame(at(105))), shape(await fromFrame(at(165)))];
    // Each lit word is drawn over its plain letters, so their edges come out a little fuller: a pixel of give.
    const near = (set, key) => { const [x, y] = key.split(',').map(Number); for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) if (set.has(`${x + dx},${y + dy}`)) return true; return false; };
    let differ = 0; for (const p of litShape) if (!near(plain, p)) differ += 1; for (const p of plain) if (!near(litShape, p)) differ += 1;
    assert.ok(differ / plain.size < 0.02, `the line has the same letters with the second or the fourth word lit (${differ} of ${plain.size} pixels differ)`);
  } finally { await rm(base, { recursive: true, force: true }); }
});

// #244 review: twenty lit, popping captions make a graph far past a command line's length; it goes in a file.
test('with real ffmpeg: a minute of lit, popping captions with boxes exports, and a word lit at its own time matches cut_frame', { skip: !FFMPEG && 'no ffmpeg with drawtext on this PC', timeout: 300000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-render-'));
  try {
    const film = path.join(base, 'Film');
    await mkdir(film, { recursive: true });
    const seen = [];
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: (args, ...rest) => { seen.push(args); return run(args, ...rest); }, fontFile: await fontFinder(), readBoard: async () => ({ shots: [] }) });
    await tools.run('cut_new', { name: 'many' });
    const lines = Array.from({ length: 20 }, (_, i) => ({ command: 'addItem', lane: 'caption', start: i * 3, length: 3, text: `line ${i} has six words here`, style: { outline: 0, size: 0.07, boxColour: '#0000FF' }, textIn: { kind: 'pop', length: 0.3 }, textOut: { kind: 'pop', length: 0.3 },
      highlight: { colour: '#FFD400', ...(i === 1 ? { times: [0, 0.3, 0.6, 2, 2.5, 2.8] } : {}) } }));
    await tools.run('cut_edit', { cut: 'many', edit: { command: 'batch', commands: [{ command: 'setSize', width: 640, height: 360 }, ...lines] } });
    const job = await tools.run('cut_export', { cut: 'many', encoder: 'processor' });
    await tools.jobs.get(job.job).done;
    const status = await tools.run('cut_export_status', { job: job.job });
    assert.equal(status.state, 'done', status.error);
    assert.ok(seen.some((args) => args.includes('-filter_complex_script')), 'the graph was read from a file');
    assert.ok(seen.every((args) => args.join(' ').length < 30000), 'every command line is short enough for Windows');
    // Line 1's fourth word ("six") lights from 2 s into it (5.0 to 5.5 s); spread evenly it would be the fifth, "words".
    const time = String(157 / 30); // 5.23 s
    const exported = path.join(base, 'e.png');
    await run(['-v', 'error', '-y', '-ss', time, '-i', status.file, '-frames:v', '1', '-vf', 'scale=640:360:flags=area', '-pix_fmt', 'rgb24', exported]);
    const yellow = (png) => { const list = []; for (let y = 0; y < png.height; y += 1) for (let x = 0; x < png.width; x += 1) { const o = (png.width * 3 + 1) * y + 1 + x * 3; if (png.raw[o] > 180 && png.raw[o + 1] > 150 && png.raw[o + 2] < 50) list.push(x); } return list.length ? list.reduce((a, b) => a + b, 0) / list.length : null; };
    const [a, b] = [yellow(readPng(Buffer.from((await tools.run('cut_frame', { cut: 'many', time: Number(time) })).image, 'base64'))), yellow(readPng(readFileSync(exported)))];
    assert.ok(a !== null && b !== null && Math.abs(a - b) <= 4, `the word lit at its own time is in the same place (${a} and ${b})`);
    assert.ok(a > 270 && a < 345, `it is "six", near the middle, not "words" further right (${Math.round(a)})`);
  } finally { await rm(base, { recursive: true, force: true }); }
});

// #244 part 3: a picture on the overlay lane (a logo) sits above the video and below the words, the same in both.
test('with real ffmpeg: a logo on the overlay lane is placed, sized, faded and see-through the same in cut_frame and the export, under the titles', { skip: !FFMPEG && 'no ffmpeg with drawtext on this PC', timeout: 300000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-render-'));
  try {
    const film = path.join(base, 'Film');
    await mkdir(film, { recursive: true });
    await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x0000FF:s=1280x720:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(film, 'blue.mp4')]);
    await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xFF0000:s=200x100:d=1', '-frames:v', '1', path.join(film, 'logo.png')]);
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: run, fontFile: await fontFinder(), readBoard: async () => ({ shots: [] }) });
    await tools.run('cut_new', { name: 'logo' });
    await tools.run('cut_edit', { cut: 'logo', edit: { command: 'batch', commands: [
      { command: 'setSize', width: 640, height: 360 },
      { command: 'addItem', lane: 'video', start: 0, path: 'blue.mp4', length: 3 },
      { command: 'addItem', lane: 'overlay', start: 0, length: 3, path: 'logo.png', place: { x: 0.75, y: 0.25, width: 0.25 }, fadeIn: 1 },
      { command: 'addItem', lane: 'title', start: 2, length: 1, text: 'I', style: { x: 0.75, y: 0.25, size: 0.1, outline: 0, colour: '#00FF00' } },
    ] } });
    const job = await tools.run('cut_export', { cut: 'logo', encoder: 'processor' });
    await tools.jobs.get(job.job).done;
    const status = await tools.run('cut_export_status', { job: job.job });
    assert.equal(status.state, 'done', status.error);
    const fromExport = async (time) => { const file = path.join(base, `e-${time}.png`); await run(['-v', 'error', '-y', '-ss', time, '-i', status.file, '-frames:v', '1', '-vf', 'scale=640:360:flags=area', '-pix_fmt', 'rgb24', file]); return readPng(readFileSync(file)); };
    const fromFrame = async (time) => readPng(Buffer.from((await tools.run('cut_frame', { cut: 'logo', time: Number(time) })).image, 'base64'));
    const px = (png, x, y) => { const o = (png.width * 3 + 1) * y + 1 + x * 3; return [png.raw[o], png.raw[o + 1], png.raw[o + 2]]; };
    const reddish = (png) => { let n = 0; let sx = 0; let sy = 0; for (let y = 0; y < png.height; y += 1) for (let x = 0; x < png.width; x += 1) { const [r, , b] = px(png, x, y); if (r > 60 && r > b * 0.8) { n += 1; sx += x; sy += y; } } return { n, x: sx / n, y: sy / n }; };
    // 160 x 80 px (a quarter of 640 wide, its own shape), centred at 480, 90.
    for (const [time, what] of [['0.5', 'half faded in'], ['1.5', 'fully in']]) {
      const [a, b] = [reddish(await fromFrame(time)), reddish(await fromExport(time))];
      for (const [name, seen] of [['frame', a], ['export', b]]) {
        assert.ok(Math.abs(seen.n - 160 * 80) < 160 * 80 * 0.08, `the logo is 160 x 80 in the ${name} at ${time} s (${seen.n} pixels)`);
        assert.ok(Math.abs(seen.x - 480) < 3 && Math.abs(seen.y - 90) < 3, `the logo is centred at 480, 90 in the ${name} (${Math.round(seen.x)}, ${Math.round(seen.y)})`);
      }
      const [ra, rb] = [px(await fromFrame(time), 480, 90)[0], px(await fromExport(time), 480, 90)[0]];
      assert.ok(Math.abs(ra - rb) < 20, `${what}: as red in both (${ra} and ${rb})`);
      if (time === '0.5') assert.ok(ra > 100 && ra < 160, `half faded in, over blue (${ra})`);
      else assert.ok(ra > 230, `solid when fully in (${ra})`);
    }
    // The title is drawn over the logo.
    for (const png of [await fromFrame('2.5'), await fromExport('2.5')]) { const [r, g] = px(png, 480, 90); assert.ok(g > 200 && r < 120, `the title's green is on top of the logo (${r}, ${g})`); }
  } finally { await rm(base, { recursive: true, force: true }); }
});
