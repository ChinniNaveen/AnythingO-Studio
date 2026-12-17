import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { MOTION_CSP, MOTION_SIZES, STUDIO_LIB_FILES, STUDIO_LIB_PATH, blockedRequest, encodeArguments, frameKey, frameList, motionRoute, motionSize, renderMotion, wavFile, withThreeSupport } from '../electron/motion-render.mjs';

test('one frame per 1/30 s, named in order', () => {
  const frames = frameList(1, 30);
  assert.equal(frames.length, 30);
  assert.deepEqual(frames[0], { index: 0, t: 0, name: 'f0000.png' });
  assert.equal(frames[29].name, 'f0029.png');
  assert.ok(Math.abs(frames[15].t - 0.5) < 1e-9);
  assert.equal(frameList(30, 30).length, 900);
  assert.equal(frameList(2.5, 30).length, 75);
});

test('lengths outside 1 s to 3 min are refused', () => {
  assert.throws(() => frameList(0, 30), /length/);
  assert.throws(() => frameList(Number.NaN, 30), /length/);
  assert.throws(() => frameList(181, 30), /length/);
});

test('sizes: vertical Short and 16:9', () => {
  assert.deepEqual(MOTION_SIZES.vertical, { width: 1080, height: 1920 });
  assert.deepEqual(MOTION_SIZES.wide, { width: 1920, height: 1080 });
  assert.deepEqual(motionSize('wide'), MOTION_SIZES.wide);
  assert.deepEqual(motionSize('anything else'), MOTION_SIZES.vertical);
});

test('ffmpeg joins frames and sound as H.264 + AAC that plays everywhere', () => {
  const args = encodeArguments({ framesDir: 'D:/out/frames', fps: 30, sound: 'D:/out/sound.wav', output: 'D:/out/short.mp4' });
  const at = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(at('-framerate'), '30');
  assert.equal(at('-i').replace(/\\/g, '/'), 'D:/out/frames/f%04d.png');
  assert.equal(at('-c:v'), 'libx264');
  assert.equal(at('-pix_fmt'), 'yuv420p');
  assert.equal(at('-crf'), '18');
  assert.equal(at('-c:a'), 'aac');
  assert.equal(at('-b:a'), '192k');
  assert.equal(at('-movflags'), '+faststart');
  assert.ok(args.includes('-shortest'));
  assert.equal(args.at(-1), 'D:/out/short.mp4');
  const silent = encodeArguments({ framesDir: 'D:/out/frames', fps: 30, sound: null, output: 'D:/out/short.mp4' });
  assert.ok(!silent.includes('-c:a') && !silent.includes('-shortest'));
});

test('a page can only reach itself: every network address is blocked', () => {
  for (const url of ['https://example.com/x.js', 'http://127.0.0.1:8188/prompt', 'ws://localhost:1/', 'file:///C:/Windows/win.ini', 'flows-preview://page/abc'])
    assert.equal(blockedRequest(url), true, url);
  for (const url of ['flows-preview://motion/1f0c2a9e-0000-4000-8000-000000000000', 'data:image/png;base64,AA', 'blob:flows-preview://motion/x'])
    assert.equal(blockedRequest(url), false, url);
  assert.match(MOTION_CSP, /default-src 'none'/);
  assert.match(MOTION_CSP, /sandbox allow-scripts/);
  assert.doesNotMatch(MOTION_CSP, /https:|http:|connect-src/);
});

test('WAV: 16-bit stereo with a correct header, values clipped', () => {
  const left = Float32Array.from([0, 1, -1, 2]); const right = Float32Array.from([0.5, -0.5, 0, -2]);
  const wav = wavFile([left, right], 44100);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt16LE(22), 2);
  assert.equal(wav.readUInt32LE(24), 44100);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), 4 * 2 * 2);
  assert.equal(wav.length, 44 + 16);
  assert.equal(wav.readInt16LE(44 + 4), 32767); // left[1] = 1
  assert.equal(wav.readInt16LE(44 + 8), -32767); // left[2] = -1
  assert.equal(wav.readInt16LE(44 + 12), 32767); // left[3] = 2, clipped
  assert.equal(wav.readInt16LE(44 + 14), -32767); // right[3] = -2, clipped
  const mono = wavFile([Float32Array.from([0.25, 0.25])], 48000);
  assert.equal(mono.readUInt16LE(22), 2); // mono is copied to both sides
  assert.equal(mono.readInt16LE(46), mono.readInt16LE(44));
});

const fakeTools = (existing = []) => {
  const files = new Set(existing); const captured = []; const ran = []; const removed = []; const progress = [];
  return {
    files, captured, ran, removed, progress,
    deps: {
      duration: 1, fps: 10, framesDir: 'out/frames', output: 'out/short.mp4', soundFile: 'out/sound.wav',
      capture: async (t) => { captured.push(t); return Buffer.from('png'); },
      makeSound: async () => [Float32Array.from([0, 0.1])],
      ffmpeg: async (args) => { ran.push(args); files.add('out/short.mp4'); },
      exists: async (file) => files.has(file.replace(/\\/g, '/')),
      writeFile: async (file) => { files.add(file.replace(/\\/g, '/')); },
      makeDir: async () => {},
      removeDir: async (dir) => { removed.push(dir); },
      onProgress: (p) => progress.push(p),
    },
  };
};

test('renders every frame, makes the sound, encodes, then deletes the frames', async () => {
  const tools = fakeTools();
  const result = await renderMotion(tools.deps);
  assert.equal(tools.captured.length, 10);
  assert.equal(tools.ran.length, 1);
  assert.ok(tools.ran[0].includes('out/sound.wav'));
  assert.deepEqual(tools.removed, ['out/frames']);
  assert.equal(result.sound, true);
  assert.equal(result.frames, 10);
  assert.equal(result.output, 'out/short.mp4');
  assert.deepEqual(tools.progress.at(-1), { stage: 'done', frame: 10, frames: 10 });
  assert.ok(tools.progress.some((p) => p.stage === 'frames' && p.frame === 5));
});

test('a re-run after a stop only makes the missing frames', async () => {
  const tools = fakeTools(['out/frames/f0000.png', 'out/frames/f0001.png', 'out/frames/f0002.png']);
  await renderMotion(tools.deps);
  assert.equal(tools.captured.length, 7);
  assert.ok(Math.abs(tools.captured[0] - 0.3) < 1e-9);
});

test('Stop ends the run between frames and keeps the frames made so far', async () => {
  const tools = fakeTools(); let n = 0;
  const result = await renderMotion({ ...tools.deps, stopped: () => ++n > 4 });
  assert.equal(result.stopped, true);
  assert.equal(tools.captured.length, 4);
  assert.equal(tools.ran.length, 0);
  assert.deepEqual(tools.removed, []);
});

test('a page with no sound makes a silent video and says so', async () => {
  const tools = fakeTools();
  const result = await renderMotion({ ...tools.deps, makeSound: async () => null });
  assert.equal(result.sound, false);
  assert.match(result.note, /no sound/i);
  assert.ok(!tools.ran[0].includes('-c:a'));
});

test('a sound that fails still gives the video, with the reason', async () => {
  const tools = fakeTools();
  const result = await renderMotion({ ...tools.deps, makeSound: async () => { throw new Error('sound() is not a function'); } });
  assert.equal(result.sound, false);
  assert.match(result.note, /sound\(\) is not a function/);
  assert.equal(tools.ran.length, 1);
});

test('frames are kept when ffmpeg fails, so the next run only encodes', async () => {
  const tools = fakeTools();
  await assert.rejects(renderMotion({ ...tools.deps, ffmpeg: async () => { throw new Error('ffmpeg broke'); } }), /ffmpeg broke/);
  assert.deepEqual(tools.removed, []);
});

test('the video is always the chosen size, and a short sound is padded to the video length', () => {
  const wide = encodeArguments({ framesDir: 'f', fps: 30, sound: 's.wav', output: 'o.mp4', width: 1920, height: 1080 });
  const filter = wide[wide.indexOf('-vf') + 1];
  assert.match(filter, /^scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:/);
  assert.equal(wide[wide.indexOf('-af') + 1], 'apad');
  const tall = encodeArguments({ framesDir: 'f', fps: 30, sound: null, output: 'o.mp4' });
  assert.match(tall[tall.indexOf('-vf') + 1], /^scale=1080:1920:/);
  assert.ok(!tall.includes('-af'));
});

test('frames of another page or size are thrown away, not reused', async () => {
  const tools = fakeTools(['out/frames', 'out/frames/f0000.png', 'out/frames/f0001.png']);
  const texts = { 'out/frames/frames-key.txt': 'old-page' };
  const key = frameKey('<canvas>new</canvas>', 1080, 1920, 10);
  assert.notEqual(key, frameKey('<canvas>new</canvas>', 1920, 1080, 10));
  await renderMotion({ ...tools.deps, key, readText: async (f) => texts[f.replace(/\\/g, '/')] ?? '',
    removeDir: async (dir) => { tools.removed.push(dir); for (const f of [...tools.files]) if (f.startsWith('out/frames')) tools.files.delete(f); } });
  assert.equal(tools.removed[0], 'out/frames');
  assert.equal(tools.captured.length, 10);
});

test('the same page carries on from its own frames', async () => {
  const tools = fakeTools(['out/frames', 'out/frames/f0000.png', 'out/frames/f0001.png']);
  await renderMotion({ ...tools.deps, key: 'same', readText: async () => 'same\n' });
  assert.equal(tools.captured.length, 8);
  assert.deepEqual(tools.removed, ['out/frames']); // only the clean-up after the encode
});

test('each frame is written whole: saved under .part, then renamed', async () => {
  const tools = fakeTools(); const renamed = [];
  await renderMotion({ ...tools.deps, rename: async (from, to) => { renamed.push([from, to]); tools.files.add(to.replace(/\\/g, '/')); } });
  assert.equal(renamed.length, 10);
  assert.ok(renamed[0][0].endsWith('f0000.png.part') && renamed[0][1].endsWith('f0000.png'));
});

test('Stop after the last frame skips the encode', async () => {
  const tools = fakeTools(); let calls = 0;
  const result = await renderMotion({ ...tools.deps, stopped: () => ++calls > 10 });
  assert.equal(result.stopped, true);
  assert.equal(tools.ran.length, 0);
});

test('bundled Three.js libs are routed read-only with whitelist, traversal protection, and offline importmap shim', () => {
  assert.equal(STUDIO_LIB_PATH, '__studio-libs');
  assert.ok(STUDIO_LIB_FILES['three.module.js']);
  assert.ok(STUDIO_LIB_FILES['three.core.js']);
  const libsDir = path.resolve('/app/resources/motion-libs');
  const motionPage = { name: '', folder: '', libs: libsDir };
  assert.deepEqual(motionRoute(motionPage, '__studio-libs/three.module.js'), {
    file: path.join(libsDir, 'three.module.js'),
    type: 'text/javascript; charset=utf-8',
    libs: true,
  });
  assert.deepEqual(motionRoute(motionPage, '__studio-libs/three.core.js'), {
    file: path.join(libsDir, 'three.core.js'),
    type: 'text/javascript; charset=utf-8',
    libs: true,
  });
  assert.deepEqual(motionRoute(motionPage, '__studio-libs/../secret.js'), { refused: '' });
  assert.deepEqual(motionRoute(motionPage, '__studio-libs/other.js'), { refused: '' });
  assert.deepEqual(motionRoute(motionPage, 'other.js'), {});

  const injected = withThreeSupport('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
  assert.match(injected, /type="importmap"/);
  assert.match(injected, /"\.\/__studio-libs\/three\.module\.js"/);
  assert.match(injected, /preserveDrawingBuffer:true/);
  // Idempotent when called a second time, and respects an existing custom importmap
  assert.equal(withThreeSupport(injected), injected);
  const customMap = '<html><head><script type="importmap">{"imports":{}}</script></head></html>';
  assert.equal(customMap.match(/importmap/gi).length, 1);
  assert.equal(withThreeSupport(customMap).match(/importmap/gi).length, 1);
});
