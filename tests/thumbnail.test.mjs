// Build order item 4 (Naveen, 19 Nov 2026), "thumbnail maker": a frame of the cut with 2 to 4 big words in a title
// style, at YouTube's size, saved beside the cut (never over an earlier one, under 2 MB).
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { edit, newCut, HOUSE_STYLES } from '../src/cut-model.mjs';
import { THUMB_HOUSES, jpegArgs, pictureOnly, thumbSize, thumbWords, thumbnailCut } from '../electron/cut-thumbnail.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';
import { fontFinder } from '../electron/cut-render.mjs';
import { CUT_TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

const hasFfmpeg = (() => { try { return / drawtext /.test(execFileSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return false; } })();

test('the words are 1 to 6 (best 2 to 4) and at most 40 letters, refused in plain words otherwise', () => {
  assert.equal(thumbWords('  HE   NEVER came back '), 'HE NEVER came back');
  assert.throws(() => thumbWords(''), /Type the words for the thumbnail: 2 to 4 big words work best/);
  assert.throws(() => thumbWords('one two three four five six seven'), /7 is too many \(at most 6\)/);
  assert.throws(() => thumbWords('Supercalifragilisticexpialidocious and more'), /40 letters or fewer/);
});

test('the size is YouTube\'s for the cut\'s shape, and the cut\'s own titles and captions are left out of the frame', () => {
  assert.deepEqual(thumbSize(newCut({ width: 1920, height: 1080 })), { w: 1280, h: 720 });
  assert.deepEqual(thumbSize(newCut({ width: 1080, height: 1080 })), { w: 1280, h: 720 });
  assert.deepEqual(thumbSize(newCut({ width: 1080, height: 1920 })), { w: 1080, h: 1920 });
  let cut = edit(newCut(), { command: 'addItem', lane: 'title', start: 0, length: 2, text: 'Title' }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'caption', start: 0, length: 2, text: 'Caption' }).cut;
  const only = pictureOnly(cut);
  assert.equal(only.lanes.flatMap((l) => l.items).length, 0);
  assert.equal(cut.lanes.flatMap((l) => l.items).length, 2, 'the cut itself is not changed');
});

test('the thumbnail is the frame filling the picture with the words big in a title style, where asked', () => {
  const cut = newCut({ width: 1920, height: 1080 });
  const thumb = thumbnailCut(cut, '/t/frame.png', { words: 'Wait for it', house: 'comic', place: 'top' });
  assert.deepEqual(thumb.size, { w: 1280, h: 720 });
  const [picture] = thumb.lanes.find((l) => l.id === 'video').items;
  assert.equal(picture.path, '/t/frame.png'); assert.equal(picture.sourceLength, null); assert.equal(picture.fit.mode, 'fill');
  const [words] = thumb.lanes.find((l) => l.id === 'title').items;
  assert.equal(words.text, 'Wait for it');
  assert.equal(words.style.font, HOUSE_STYLES.comic.style.font);
  assert.equal(words.style.size, 0.15); // a headline, far bigger than the style's 0.07 in a video
  assert.equal(words.style.y, 0.2);
  assert.equal(thumbnailCut(newCut({ width: 1080, height: 1920 }), '/f.png', { words: 'Hi' }).lanes.find((l) => l.id === 'title').items[0].style.house, 'poster');
  assert.throws(() => thumbnailCut(cut, '/f.png', { words: 'Hi', house: 'tag' }), /A thumbnail uses a title style: Hook title/);
  assert.throws(() => thumbnailCut(cut, '/f.png', { words: 'Hi', place: 'left' }), /top, the middle or the bottom/);
  assert.ok(!THUMB_HOUSES.includes('hud') && !THUMB_HOUSES.includes('caption') && THUMB_HOUSES.includes('poster'));
  assert.deepEqual(jpegArgs('a.png', 'b.jpg', 4).slice(-7), ['-frames:v', '1', '-update', '1', '-q:v', '4', 'b.jpg']);
});

test('agents get cut_thumbnail with the same title styles as Studio', () => {
  const tool = CUT_TOOLS.find((t) => t.name === 'cut_thumbnail');
  assert.deepEqual(tool.inputSchema.properties.house.enum, [...THUMB_HOUSES]);
  assert.deepEqual(tool.inputSchema.required, ['cut', 'time', 'words']);
});

test('with real ffmpeg: cut_thumbnail shows the picture, then saves a JPEG at 1280x720 beside the cut, never over one', { skip: !hasFfmpeg && 'no ffmpeg with drawtext', timeout: 120000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-thumb-test-'));
  try {
    const film = path.join(base, 'film'); await mkdir(film);
    const clip = path.join(film, 'clip.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=3', '-pix_fmt', 'yuv420p', clip]);
    const seen = [];
    const ffmpeg = (args, onStdout) => { seen.push(args.join(' ')); return run(args, onStdout); };
    const run = (args, onStdout) => new Promise((ok, no) => { const c = execFile('ffmpeg', args, { maxBuffer: 1 << 26 }, (e, _o, err) => (e ? no(new Error(String(err).slice(-400))) : ok(String(err)))); if (onStdout) c.stdout.on('data', onStdout); });
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info: async () => ({ seconds: 3, audio: false, video: true }), ffmpeg, fontFile: await fontFinder(), readBoard: async () => ({ shots: [] }) });
    const made = await tools.run('cut_new', { name: 'My film' });
    await assert.rejects(tools.run('cut_thumbnail', { cut: made.file, time: 0, words: 'Hi' }), /The cut is empty/);
    await tools.run('cut_edit', { cut: made.file, edit: { command: 'addItem', lane: 'video', start: 0, path: clip } });
    const look = await tools.run('cut_thumbnail', { cut: made.file, time: 1, words: 'HE NEVER CAME BACK' });
    assert.deepEqual([look.width, look.height, look.mimeType, look.file], [1280, 720, 'image/png', undefined]);
    assert.equal(Buffer.from(look.image, 'base64').subarray(1, 4).toString(), 'PNG');
    const saved = await tools.run('cut_thumbnail', { cut: made.file, time: 1, words: 'HE NEVER CAME BACK', save: true });
    assert.equal(path.basename(saved.file), 'My-film thumbnail.jpg');
    assert.ok(saved.bytes > 1000 && saved.bytes < 2 * 1024 * 1024, `${saved.bytes} bytes`);
    const probe = await new Promise((ok) => execFile('ffmpeg', ['-hide_banner', '-i', saved.file], (_e, _o, err) => ok(String(err))));
    assert.match(probe, /mjpeg.*1280x720/);
    // The cut's own caption is not in the frame: the first drawing (the frame) has no text at all.
    await tools.run('cut_edit', { cut: made.file, edit: { command: 'addItem', lane: 'caption', start: 0, length: 3, text: 'Not on the thumbnail' } });
    seen.length = 0;
    await tools.run('cut_thumbnail', { cut: made.file, time: 1, words: 'Look' });
    assert.equal(seen.length, 2, seen.join('\n'));
    assert.doesNotMatch(seen[0], /drawtext/); assert.match(seen[1], /drawtext/);
    const again = await tools.run('cut_thumbnail', { cut: made.file, time: 2, words: 'Wait', house: 'comic', save: true });
    assert.equal(path.basename(again.file), 'My-film thumbnail 2.jpg');
    assert.ok((await readdir(path.dirname(saved.file))).includes('My-film thumbnail.jpg'), 'the first is kept');
    // Two saves at once each get their own name.
    const both = await Promise.all([1, 2].map(() => tools.run('cut_thumbnail', { cut: made.file, time: 1, words: 'Twin', save: true })));
    assert.deepEqual(both.map((b) => path.basename(b.file)).sort(), ['My-film thumbnail 3.jpg', 'My-film thumbnail 4.jpg']);
    // A tall cut saves a 1080x1920 JPEG.
    const tall = await tools.run('cut_new', { name: 'Tall', vertical: true });
    await tools.run('cut_edit', { cut: tall.file, edit: { command: 'addItem', lane: 'video', start: 0, path: clip } });
    const t = await tools.run('cut_thumbnail', { cut: tall.file, time: 1, words: 'Wait for it', place: 'top', save: true });
    assert.ok(t.bytes < 2 * 1024 * 1024);
    assert.match(await new Promise((ok) => execFile('ffmpeg', ['-hide_banner', '-i', t.file], (_e, _o, err) => ok(String(err)))), /mjpeg.*1080x1920/);
    assert.equal((await readdir(tmpdir())).filter((f) => f.startsWith('studio-thumb-') && !f.startsWith('studio-thumb-test-')).length, 0, 'no work folder left');
  } finally { await rm(base, { recursive: true, force: true }); }
});
