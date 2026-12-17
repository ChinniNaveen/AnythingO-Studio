// #301: the On top lane takes see-through videos, and an animation page (window.DUR, window.seek(t)) is drawn
// see-through and laid on it. Naveen, 19 Nov: "Play our overlay kit as a layer in the Editor", "generalize them".
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { edit, newCut } from '../src/cut-model.mjs';
import { createCutTools, videoAlpha } from '../electron/cut-tools.mjs';
import { exportArgs, fontFinder, frameArgs, overlayInput } from '../electron/cut-render.mjs';
import { motionRoute, animationEncodeArguments, animationName, animationProblem, ANIMATION_CSP, fileType, folderFile, folderListing, insideFolder, folderSignature, readyScript, refusedNote, studioFontFaces, withFonts, STUDIO_FONT_PATH } from '../electron/motion-render.mjs';
import * as fsp from 'node:fs/promises';

const make = (commands, media) => commands.reduce((cut, command) => edit(cut, command, { media }).cut, newCut({ width: 1080, height: 1920 }));
const io = { fontFile: () => 'f.ttf', textFile: () => 't.txt' };
const MEDIA = {
  'anim.webm': { seconds: 6, audio: false, video: true, still: false, alpha: true, codec: 'vp9' },
  'kit.mov': { seconds: 4, audio: false, video: true, still: false, alpha: true, codec: 'prores' },
  'clip.mp4': { seconds: 8, audio: true, video: true, still: false },
  'logo.png': { seconds: 0, audio: false, video: true, still: true, alpha: true },
};
const on = (cut) => cut.lanes.find((l) => l.id === 'overlay').items;

test('ffmpeg\'s own words tell a see-through video from a plain one', () => {
  assert.deepEqual(videoAlpha('  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv, progressive), 320x240, 30 fps\n    Metadata:\n      alpha_mode      : 1\n'), { alpha: true, codec: 'vp9' });
  assert.deepEqual(videoAlpha('  Stream #0:0[0x1]: Video: prores (4444) (ap4h / 0x68347061), yuva444p12le(progressive), 320x240'), { alpha: true, codec: 'prores' });
  assert.deepEqual(videoAlpha('  Stream #0:0[0x1]: Video: qtrle (rle  / 0x20656C72), argb(progressive), 320x240'), { alpha: true, codec: 'qtrle' });
  assert.deepEqual(videoAlpha('  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv, progressive), 320x240'), { alpha: false, codec: 'vp9' });
  assert.deepEqual(videoAlpha('  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1920x1080\n  Stream #0:1: Audio: aac'), { alpha: false, codec: 'h264' });
  assert.deepEqual(videoAlpha(''), { alpha: false, codec: '' });
  // alpha_mode of another stream (a second picture track) does not make the first one see-through.
  assert.deepEqual(videoAlpha('  Stream #0:0: Video: vp9, yuv420p, 320x240\n    Metadata:\n      title: a\n  Stream #0:1: Video: vp9, yuv420p\n    Metadata:\n      alpha_mode : 1\n'), { alpha: false, codec: 'vp9' });
});

test('the On top lane takes a see-through video with its length and in point, and refuses a plain clip in plain words', () => {
  const cut = make([{ command: 'addItem', lane: 'overlay', start: 2, path: 'anim.webm' }, { command: 'addItem', start: 10, path: 'kit.mov', place: { width: 1 } }], MEDIA);
  const [anim, kit] = on(cut);
  assert.deepEqual([anim.start, anim.length, anim.in, anim.sourceLength, anim.codec], [2, 6, 0, 6, 'vp9']);
  assert.equal(kit.codec, undefined); // only VP9 needs its own decoder
  // No lane named: a see-through video goes on top, like a see-through picture.
  const auto = make([{ command: 'addItem', start: 0, path: 'anim.webm' }], MEDIA);
  assert.equal(on(auto).length, 1);
  // ProRes 4444 is often solid even with an alpha channel: with no lane named it stays a clip on the video lane.
  const solid = make([{ command: 'addItem', start: 0, path: 'kit.mov' }], MEDIA);
  assert.deepEqual([on(solid).length, solid.lanes.find((l) => l.id === 'video').items.length], [0, 1]);
  assert.throws(() => make([{ command: 'addItem', lane: 'overlay', start: 0, path: 'clip.mp4' }], MEDIA), /not a picture or a see-through video.*Put a normal clip on a video lane/);
  assert.throws(() => make([{ command: 'addItem', lane: 'overlay', start: 0, path: 'anim.webm', length: 9 }], MEDIA), /only 6 s long/);
  assert.throws(() => make([{ command: 'addItem', lane: 'overlay', start: 0, path: 'anim.webm', speed: 2 }], MEDIA), /On top lane has no speed/);
  const trimmed = make([{ command: 'addItem', lane: 'overlay', start: 0, path: 'anim.webm', in: 2 }], MEDIA);
  assert.deepEqual([on(trimmed)[0].in, on(trimmed)[0].length], [2, 4]);
});

test('the export reads a VP9 video with libvpx from its in point, at the cut\'s frame rate, under the words', () => {
  const cut = make([{ command: 'addItem', lane: 'overlay', start: 2, path: 'anim.webm', in: 1, place: { width: 1 } }, { command: 'addItem', lane: 'title', start: 0, length: 3, text: 'Hi' }], MEDIA);
  const item = on(cut)[0];
  assert.deepEqual(overlayInput(item, cut), ['-c:v', 'libvpx-vp9', '-ss', '1', '-t', '5', '-i', 'anim.webm']);
  assert.deepEqual(overlayInput(item, cut, 0.5), ['-c:v', 'libvpx-vp9', '-ss', '1.5', '-i', 'anim.webm']);
  assert.deepEqual(overlayInput(on(make([{ command: 'addItem', lane: 'overlay', start: 0, path: 'logo.png' }], MEDIA))[0], cut), ['-loop', '1', '-framerate', '30', '-t', '3', '-i', 'logo.png']);
  const args = exportArgs(cut, 'out.mp4', io).args; const graph = args.join(' ');
  const at = args.indexOf('anim.webm');
  assert.deepEqual(args.slice(at - 7, at + 1), ['-c:v', 'libvpx-vp9', '-ss', '1', '-t', '5', '-i', 'anim.webm']);
  assert.match(graph, /setpts=PTS-STARTPTS,fps=30,trim=duration=5,format=rgba,scale=1080:-1/);
  assert.ok(graph.indexOf('overlay=x=') < graph.indexOf('drawtext'), 'the animation is under the words');
  // A frame 3 s in reads the video 1 s after its start, plus its in point.
  assert.match(frameArgs(cut, 3, 'f.png', io).join(' '), /-c:v libvpx-vp9 -ss 2 -i anim\.webm/);
});

test('an animation page may read only its own folder and Studio\'s fonts, and nothing from the network', () => {
  const folder = path.resolve('/films/kit');
  assert.equal(folderFile(folder, 'common.js'), path.join(folder, 'common.js'));
  assert.equal(folderFile(folder, 'fonts/Caveat.ttf'), path.join(folder, 'fonts', 'Caveat.ttf'));
  assert.equal(folderFile(folder, 'fonts%2FCaveat.ttf'), path.join(folder, 'fonts', 'Caveat.ttf'));
  for (const bad of ['../secret.txt', '..%2F..%2Fkeys.txt', 'fonts/../../x.js', '/etc/passwd', 'C:/Windows/win.ini', 'c:%5Cboot.ini', '', '%E0%A4%A', '\\\\server\\share']) assert.equal(folderFile(folder, bad), null, bad);
  // The page itself, by its own name however the address writes it (a space is %20 in the address).
  const page = { name: 'End card.html', folder, fonts: path.resolve('/studio/fonts') };
  assert.deepEqual(motionRoute(page, 'End%20card.html'), { page: true });
  assert.deepEqual(motionRoute(page, ''), { page: true });
  assert.deepEqual(motionRoute(page, 'pics/logo%20big.png'), { file: path.join(folder, 'pics', 'logo big.png'), type: 'image/png', fonts: false });
  assert.deepEqual(motionRoute(page, '__studio-fonts/Inter-SemiBold.ttf'), { file: path.join(page.fonts, 'Inter-SemiBold.ttf'), type: 'font/ttf', fonts: true });
  assert.deepEqual(motionRoute(page, '..%2Fsecret.png'), { refused: '../secret.png' });
  assert.deepEqual(motionRoute(page, 'notes.env'), { refused: 'notes.env' });
  assert.deepEqual(motionRoute({ name: '', folder: '' }, 'x.js'), {}); // a Motion Short page reads nothing else
  assert.equal(fileType('a.js'), 'text/javascript; charset=utf-8');
  assert.equal(fileType('f.TTF'), 'font/ttf');
  assert.equal(fileType('keys.env'), ''); // a kind it may not load
  assert.match(ANIMATION_CSP, /default-src 'none'/);
  assert.doesNotMatch(ANIMATION_CSP, /https?:|\*/);
});

test('Studio\'s fonts are given under the names kit pages ask for, before the page\'s own', () => {
  const css = studioFontFaces([{ family: 'Bebas Neue', file: 'BebasNeue-Regular.ttf' }]);
  assert.match(css, /font-family:"Inter";src:url\(__studio-fonts\/Inter-SemiBold\.ttf\);font-weight:100 699/);
  assert.match(css, /font-family:"Inter";src:url\(__studio-fonts\/Inter-ExtraBold\.ttf\);font-weight:700 900/);
  assert.match(css, /font-family:"JetBrains Mono";src:url\(__studio-fonts\/JetBrainsMono-Medium\.ttf\)/);
  assert.match(css, /font-family:"Bebas Neue";src:url\(__studio-fonts\/BebasNeue-Regular\.ttf\)/);
  assert.equal(STUDIO_FONT_PATH, '__studio-fonts');
  const page = withFonts('<!doctype html><html><head><meta charset="utf-8"><style>own</style></head><body></body></html>', '<style>studio</style>');
  assert.ok(page.indexOf('studio') < page.indexOf('own'));
  assert.equal(withFonts('<canvas></canvas>', '<style>s</style>'), '<style>s</style><canvas></canvas>');
  assert.match(readyScript(5), /window\.READY/);
  assert.match(readyScript(5), /FLOWS_READY/);
  assert.ok(readyScript(5).includes('[...document.fonts].map((f) => f.load()')); // every declared font, before the first frame
});

test('a page that can\'t be drawn says why: not ready, no seek or DUR, too long, its own error and files it may not have', () => {
  assert.match(animationProblem({ ready: false }), /did not get ready within a minute\. It must set window\.DUR and window\.seek\(t\)/);
  assert.match(animationProblem({ ready: false, errors: ['Uncaught ReferenceError: drawHud is not defined'] }), /The page's own error: Uncaught ReferenceError: drawHud is not defined/);
  assert.match(animationProblem({ ready: true, duration: null }), /needs window\.seek\(t\) and window\.DUR/);
  assert.match(animationProblem({ ready: true, duration: 0.5 }), /0\.5 s long\. It must be 1 to 180 seconds/);
  assert.match(animationProblem({ ready: true, duration: 600 }), /600 s long/);
  assert.match(animationProblem({ ready: false, refused: ['../logo.png'] }), /asked for "\.\.\/logo\.png", which is not in its own folder/);
  assert.equal(animationProblem({ ready: true, duration: 57 }), '');
  assert.match(refusedNote(['a', 'b', 'c', 'd', 'e']), /"a", "b", "c" and 2 more, which are not/);
});

test('the saved name changes when any file of the page\'s folder changes, so an edited page never writes over the old video', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-anim-folder-'));
  try {
    await mkdir(path.join(base, 'fonts'), { recursive: true });
    await writeFile(path.join(base, 'index.html'), 'x'); await writeFile(path.join(base, 'common.js'), 'a'); await writeFile(path.join(base, 'fonts', 'A.ttf'), 'f');
    await writeFile(path.join(base, 'kit-1080x1920-abc.webm'), 'old video'); // Studio's own output is not part of it
    // A page saved in a film's folder: the cut, clips and a stopped drawing's frames change often and are left out.
    await writeFile(path.join(base, 'My film.cut.json'), '{}'); await writeFile(path.join(base, 'shot.mp4'), 'v');
    await mkdir(path.join(base, 'media', 'x.webm.frames'), { recursive: true }); await writeFile(path.join(base, 'media', 'x.webm.frames', 'f000001.png'), 'p');
    const one = await folderListing(base, fsp);
    assert.deepEqual(one.map((f) => f.rel), ['common.js', 'fonts/A.ttf', 'index.html']);
    await writeFile(path.join(base, 'common.js'), 'a longer script');
    assert.notEqual(folderSignature(await folderListing(base, fsp)), folderSignature(one));
    assert.deepEqual(await folderListing(path.join(base, 'missing'), fsp), []);
    const two = folderSignature(await folderListing(base, fsp));
    await writeFile(path.join(base, 'media', 'x.webm.frames', 'f000002.png'), 'p'); await writeFile(path.join(base, 'My film.cut.json'), '{"edited":1}');
    assert.equal(folderSignature(await folderListing(base, fsp)), two);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('after links are followed, a real file name with % or spaces is still inside its folder; one above it is not', () => {
  const root = path.resolve('kit');
  assert.equal(insideFolder(root, path.join(root, '50%off.png')), true);
  assert.equal(insideFolder(root, path.join(root, 'fonts', 'My Font.ttf')), true);
  assert.equal(insideFolder(root, path.join(root, '..', 'secret.png')), false);
  assert.equal(insideFolder(root, root), false);
});

test('the frames are saved as a see-through VP9 WebM at the cut\'s size, fitted, never stretched', () => {
  const args = animationEncodeArguments({ framesDir: 'fr', fps: 25, output: 'a.webm', width: 1920, height: 1080 });
  assert.deepEqual(args.slice(args.indexOf('-framerate'), args.indexOf('-framerate') + 2), ['-framerate', '25']);
  const vf = args[args.indexOf('-vf') + 1];
  assert.match(vf, /scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:\(ow-iw\)\/2:\(oh-ih\)\/2:color=black@0/);
  assert.deepEqual(args.slice(args.indexOf('-c:v'), args.indexOf('-c:v') + 6), ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0']);
  assert.equal(animationName(path.join('D:', 'Kit', 'realfootage-hammer', 'index.html')), 'realfootage-hammer');
  assert.equal(animationName(path.join('D:', 'Kit', 'End card.html')), 'End-card');
});

test('cut_add_animation draws the page at the cut\'s size into the film\'s media/animations and lays it on top, full frame', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-anim-'));
  try {
    const film = path.join(base, 'Film'); const kit = path.join(film, 'kit');
    await mkdir(kit, { recursive: true });
    const page = path.join(kit, 'index.html'); await writeFile(page, '<canvas></canvas>');
    const asked = [];
    const renderAnimation = async (options) => { asked.push(options); const file = path.join(options.folder, `${options.base}-${options.width}x${options.height}-0123456789.webm`); await mkdir(options.folder, { recursive: true }); await writeFile(file, 'webm'); return { file, seconds: 6, reused: asked.length > 1 }; };
    const info = async (file) => (file.endsWith('.webm') ? { seconds: 6, audio: false, video: true, probe: 'Stream #0:0: Video: vp9 (Profile 0), yuv420p\n alpha_mode : 1' } : { seconds: 0 });
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: async () => {}, fontFile: () => 'f.ttf', readBoard: async () => ({ shots: [] }), renderAnimation });
    await tools.run('cut_new', { name: 'short', vertical: true });
    const got = await tools.run('cut_add_animation', { cut: 'short', page, start: 1.5 });
    assert.equal(asked[0].width, 1080); assert.equal(asked[0].height, 1920); assert.equal(asked[0].fps, 30);
    assert.equal(asked[0].folder, path.join(film, 'media', 'animations'));
    assert.equal(asked[0].base, 'kit');
    assert.deepEqual([got.state, got.seconds, got.drawn_again], ['added', 6, true]);
    const { lanes } = await tools.run('cut_read', { cut: 'short' });
    const item = lanes.find((l) => l.lane === 'overlay').items[0];
    assert.deepEqual([item.start, item.length], [1.5, 6]);
    // The same page again is the same file; a page outside the film is refused to an agent.
    const again = await tools.run('cut_add_animation', { cut: 'short', page, start: 8 });
    assert.equal(again.drawn_again, false);
    await assert.rejects(tools.run('cut_add_animation', { cut: 'short', page: path.join(base, 'elsewhere.html') }), /outside the folders/);
    await assert.rejects(tools.run('cut_add_animation', { cut: 'short', page: path.join(kit, 'notes.txt') }), /\.html file/);
    const noApp = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: async () => {}, fontFile: () => 'f.ttf', readBoard: async () => ({ shots: [] }) });
    await assert.rejects(noApp.run('cut_add_animation', { cut: 'short', page }), /drawn by the Studio app/);
    // A long drawing: an agent's call comes back saying so, and the same call again adds it once it is drawn.
    let finish; const slow = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: async () => {}, fontFile: () => 'f.ttf', readBoard: async () => ({ shots: [] }), animationWait: 20,
      renderAnimation: (options) => new Promise((resolve) => { finish = () => resolve({ file: path.join(film, 'media', 'animations', 'kit-1080x1920-0123456789.webm'), seconds: 6, reused: false }); }) });
    const first = await slow.run('cut_add_animation', { cut: 'short', page, start: 20 });
    assert.equal(first.state, 'drawing'); assert.match(first.note, /Call cut_add_animation again with the same page/);
    finish();
    const second = await slow.run('cut_add_animation', { cut: 'short', page, start: 20 });
    assert.equal(second.state, 'added');
    assert.equal((await slow.run('cut_read', { cut: 'short' })).lanes.find((l) => l.lane === 'overlay').items.length, 3);
    // A drawing that failed while nobody waited is not handed to a later call once it is old: the page may be fixed.
    let tries = 0; const stale = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info, ffmpeg: async () => {}, fontFile: () => 'f.ttf', readBoard: async () => ({ shots: [] }), animationWait: 5, animationKeep: 0,
      renderAnimation: async () => { tries += 1; if (tries === 1) { await new Promise((r) => setTimeout(r, 30)); throw new Error('old page error'); } return { file: path.join(film, 'media', 'animations', 'kit-1080x1920-0123456789.webm'), seconds: 6, reused: false }; } });
    assert.equal((await stale.run('cut_add_animation', { cut: 'short', page })).state, 'drawing');
    await new Promise((r) => setTimeout(r, 60));
    const fixed = await stale.run('cut_add_animation', { cut: 'short', page });
    assert.deepEqual([fixed.state, tries], ['added', 2]);
  } finally { if (!process.env.KEEP) await rm(base, { recursive: true, force: true }); }
});

// With a real ffmpeg that has libvpx: a half see-through green WebM over a red clip comes out as their mix.
const candidates = [path.resolve(import.meta.dirname, '../node_modules/ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'), 'ffmpeg'];
const FFMPEG = candidates.find((file) => { try { const ok = (file === 'ffmpeg' || existsSync(file)); const enc = execFileSync(file, ['-hide_banner', '-encoders'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); const fil = execFileSync(file, ['-hide_banner', '-filters'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); return ok && /libvpx-vp9/.test(enc) && / drawtext /.test(fil); } catch { return false; } });
const run = (args) => new Promise((ok, no) => execFile(FFMPEG, args, { windowsHide: true, maxBuffer: 1 << 26 }, (e, _o, err) => (e ? no(new Error(String(err).slice(-800))) : ok(String(err)))));
const probe = (file) => new Promise((ok) => execFile(FFMPEG, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, err) => ok(String(err))));
const realInfo = async (file) => { const text = await probe(file); const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(text); return { seconds: m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0, audio: /Stream #.*Audio:/.test(text), video: /Stream #.*Video:/.test(text), probe: text }; };

test('with real ffmpeg: a see-through WebM on top mixes with the clip under it in the frame and the export', { skip: !FFMPEG && 'no ffmpeg with libvpx and drawtext here', timeout: 180000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-anim-real-'));
  try {
    const film = path.join(base, 'Film'); await mkdir(path.join(film, 'media'), { recursive: true });
    const clip = path.join(film, 'media', 'red.mp4'); const anim = path.join(film, 'media', 'green.webm');
    await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=540x960:r=30:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
    await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00FF00@0.5:s=540x960:r=30:d=3,format=rgba', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', anim]);
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info: realInfo, ffmpeg: run, fontFile: await fontFinder(), readBoard: async () => ({ shots: [] }) });
    await tools.run('cut_new', { name: 'mix', width: 540, height: 960 });
    await tools.run('cut_edit', { cut: 'mix', edit: { command: 'batch', commands: [{ command: 'addItem', lane: 'video', start: 0, path: clip }, { command: 'addItem', start: 0.5, path: anim, place: { width: 1 } }] } });
    const { lanes } = await tools.run('cut_read', { cut: 'mix' });
    assert.equal(lanes.find((l) => l.lane === 'overlay').items.length, 1); // found see-through by its own words
    const pixel = async (png) => { const f = path.join(base, 'f.png'); await writeFile(f, png); return [...execFileSync(FFMPEG, ['-v', 'error', '-i', f, '-vf', 'format=rgb24,crop=1:1:iw/2:ih/2', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])]; };
    const near = (got, want) => got.every((v, i) => Math.abs(v - want[i]) < 40);
    const before = await pixel(Buffer.from((await tools.run('cut_frame', { cut: 'mix', time: 0.2 })).image, 'base64'));
    const during = await pixel(Buffer.from((await tools.run('cut_frame', { cut: 'mix', time: 1.5 })).image, 'base64'));
    assert.ok(near(before, [255, 0, 0]), `before: ${before}`);
    assert.ok(near(during, [128, 128, 0]), `during: ${during}`); // half green over red, not solid green
    const job = await tools.run("cut_export", { cut: "mix", encoder: "processor" });
    let status; for (let i = 0; i < 600; i += 1) { status = await tools.run('cut_export_status', { job: job.job }); if (status.state !== 'running') break; await new Promise((r) => setTimeout(r, 200)); }
    assert.equal(status.state, 'done', status.error);
    const mid = [...execFileSync(FFMPEG, ['-v', 'error', '-ss', '2', '-i', status.file, '-frames:v', '1', '-vf', 'format=rgb24,crop=1:1:iw/2:ih/2', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])];
    assert.ok(near(mid, [128, 128, 0]), `export at 2 s: ${mid}`);
  } finally { if (!process.env.KEEP) await rm(base, { recursive: true, force: true }); }
});

test('with real ffmpeg: a ProRes 4444, QuickTime Animation or VP8 see-through video put on top is saved once as a VP9 WebM copy that Play shows', { skip: !FFMPEG && 'no ffmpeg with libvpx and drawtext here', timeout: 180000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-anim-copy-'));
  try {
    const film = path.join(base, 'Film'); await mkdir(path.join(film, 'media'), { recursive: true });
    const clip = path.join(film, 'media', 'red.mp4');
    await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x240:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
    const green = ['-f', 'lavfi', '-i', 'color=c=0x00FF00@0.5:s=320x240:r=30:d=2,format=rgba'];
    const kinds = {
      prores: [...green, '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', path.join(film, 'media', 'logo-prores.mov')],
      qtrle: [...green, '-c:v', 'qtrle', '-pix_fmt', 'argb', path.join(film, 'media', 'logo-qtrle.mov')],
      vp8: [...green, '-c:v', 'libvpx', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', path.join(film, 'media', 'logo-vp8.webm')],
    };
    let calls = 0;
    const counted = (args) => { calls += 1; return run(args); };
    const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info: realInfo, ffmpeg: counted, fontFile: await fontFinder(), readBoard: async () => ({ shots: [] }) });
    await tools.run('cut_new', { name: 'copies', width: 320, height: 240 });
    await tools.run('cut_edit', { cut: 'copies', edit: { command: 'addItem', lane: 'video', start: 0, path: clip } });
    for (const [codec, args] of Object.entries(kinds)) {
      await run(['-v', 'error', '-y', ...args]);
      const source = args.at(-1);
      assert.equal(videoAlpha((await realInfo(source)).probe).codec, codec);
      if (codec !== 'vp8') { // with no lane named, ProRes and QuickTime stay clips on the video lane, not copied
        const plain = await tools.run('cut_edit', { cut: 'copies', edit: { command: 'addItem', start: 0, path: source } });
        assert.match(plain.added[0].lane, /^video/); assert.equal(plain.copied, undefined); // a video track (a new one, as 0 s is taken)
        await tools.run('cut_undo', { cut: 'copies' });
      }
      const got = await tools.run('cut_edit', { cut: 'copies', edit: { command: 'addItem', ...(codec === 'vp8' ? {} : { lane: 'overlay' }), start: 0, path: source } }); // a VP8 WebM goes on top by itself
      assert.match(got.copied[0], new RegExp(`${path.basename(source).replace('.', '\\.')} is on top as a see-through WebM copy \\(media/see-through/`));
    }
    const { lanes } = await tools.run('cut_read', { cut: 'copies' });
    const onTop = lanes.find((l) => l.lane === 'overlay').items;
    assert.equal(onTop.length, 3);
    for (const item of onTop) {
      assert.match(item.file, /[\\/]media[\\/]see-through[\\/]logo-(prores|qtrle|vp8)-[0-9a-f]{10}\.webm$/);
      assert.deepEqual(videoAlpha((await realInfo(item.file)).probe), { alpha: true, codec: 'vp9' });
    }
    // The copy keeps the see-through part: half green over red in the still frame.
    const f = path.join(base, 'f.png'); await writeFile(f, Buffer.from((await tools.run('cut_frame', { cut: 'copies', time: 1 })).image, 'base64'));
    const px = [...execFileSync(FFMPEG, ['-v', 'error', '-i', f, '-vf', 'format=rgb24,crop=1:1:iw/2:ih/2', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])];
    assert.ok(px[0] < 120 && px[1] > 150, `three half-green layers over red: ${px}`); // not solid black, not plain red
    // The same file again uses the copy it already made.
    const before = calls;
    await tools.run('cut_edit', { cut: 'copies', edit: { command: 'addItem', lane: 'overlay', start: 1, path: kinds.prores.at(-1) } });
    assert.equal(calls, before);
  } finally { if (!process.env.KEEP) await rm(base, { recursive: true, force: true }); }
});
