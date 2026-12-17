import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile, writeFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);

// 1. Windows process tree-kill & in-memory studio.json caching (electron/studio.cjs)
test('killProcessTree uses taskkill /T /F on Windows and falls back to child.kill()', async () => {
  const studioMod = require('../electron/studio.cjs');
  assert.equal(typeof studioMod.killProcessTree, 'function', 'studio.cjs should export killProcessTree');

  const calls = [];
  let killed = 0;
  const fakeChild = { pid: 4242, kill: () => { killed += 1; } };

  // Sync Windows path: taskkill /pid 4242 /T /F
  studioMod.killProcessTree(fakeChild, {
    platform: 'win32',
    sync: true,
    execFileSync: (cmd, args, opts) => { calls.push({ cmd, args, opts }); },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'taskkill');
  assert.deepEqual(calls[0].args, ['/pid', '4242', '/T', '/F']);
  assert.equal(killed, 0);

  // Sync Windows fallback when taskkill throws
  studioMod.killProcessTree(fakeChild, {
    platform: 'win32',
    sync: true,
    execFileSync: () => { throw new Error('taskkill unavailable'); },
  });
  assert.equal(killed, 1);

  // Async Windows path: taskkill /pid 4242 /T /F
  const asyncCalls = [];
  await studioMod.killProcessTree(fakeChild, {
    platform: 'win32',
    sync: false,
    execFile: (cmd, args, opts, cb) => { asyncCalls.push({ cmd, args, opts }); cb(null); },
  });
  assert.equal(asyncCalls.length, 1);
  assert.deepEqual(asyncCalls[0].args, ['/pid', '4242', '/T', '/F']);
  assert.equal(killed, 1);

  // Async Windows fallback when taskkill fails
  await studioMod.killProcessTree(fakeChild, {
    platform: 'win32',
    sync: false,
    execFile: (_cmd, _args, _opts, cb) => cb(new Error('not found')),
  });
  assert.equal(killed, 2);

  // Non-Windows uses child.kill()
  await studioMod.killProcessTree(fakeChild, { platform: 'linux', sync: false });
  assert.equal(killed, 3);
});

test('createStudio caches studio.json in memory, invalidates on save(), and refreshes on external mtime change', async () => {
  const { createStudio } = require('../electron/studio.cjs');
  const dir = await mkdtemp(join(tmpdir(), 'studio-cache-'));
  const file = join(dir, 'studio.json');

  let reads = 0;
  const origReadFileSync = fs.readFileSync;
  fs.readFileSync = function patchedRead(target, ...rest) {
    if (String(target) === file) reads += 1;
    return origReadFileSync.call(this, target, ...rest);
  };
  try {
    const studio = createStudio(dir);
    // Missing file: should not spin readFileSync repeatedly
    assert.deepEqual(studio.read(), { tools: [] });
    assert.deepEqual(studio.read(), { tools: [] });
    assert.equal(reads, 0, 'missing studio.json should not call readFileSync');

    // save() primes cache immediately with zero extra readFileSync
    studio.save({ tools: [{ name: 'ComfyUI', url: 'http://127.0.0.1:8188/' }] });
    reads = 0;
    for (let i = 0; i < 25; i += 1) {
      const data = studio.read();
      assert.equal(data.tools.length, 1);
      assert.equal(data.tools[0].name, 'ComfyUI');
    }
    assert.equal(reads, 0, 'cached reads after save() must do zero sync readFileSync');

    // Fresh instance reads once then serves from cache
    const studio2 = createStudio(dir);
    assert.equal(studio2.read().tools[0].name, 'ComfyUI');
    assert.equal(studio2.read().tools[0].name, 'ComfyUI');
    assert.equal(studio2.read().tools[0].name, 'ComfyUI');
    assert.equal(reads, 1, 'fresh instance should readFileSync once and cache subsequent reads');

    // External modification changing size / mtime invalidates cache
    await writeFile(file, JSON.stringify({ tools: [{ name: 'Updated Tool', url: 'http://127.0.0.1:8189/' }] }, null, 2));
    const future = new Date(Date.now() + 5000);
    await utimes(file, future, future);
    assert.equal(studio2.read().tools[0].name, 'Updated Tool');
    assert.equal(reads, 2);
    assert.equal(studio2.read().tools[0].name, 'Updated Tool');
    assert.equal(reads, 2);
  } finally {
    fs.readFileSync = origReadFileSync;
  }
});

// 2. Unified will-quit cleanup, GPU clearer, and non-deadlocking sameness (electron/quit-cleanup.cjs + main.cjs)
test('createQuitCleanup tears down all active jobs, windows, watchers, powerSaveBlocker, and exports even if one throws', async () => {
  const { createQuitCleanup } = require('../electron/quit-cleanup.cjs');
  const stopped = [];
  const killedPids = [];
  let blockId = 99;
  const chatAsks = new Map([['a', (v) => stopped.push(`chatAsk:${v}`)]]);
  const motionWindows = new Set([() => stopped.push('extraMotionWin')]);
  const exportAbort = new AbortController();
  const sourceRun = new AbortController();
  const modelStop = new AbortController();
  const sceneRun = new AbortController();
  const onlineRun = new AbortController();
  const pageVideoRun = new AbortController();
  const reqAbort = new AbortController();

  const soundChild = { pid: 101, kill: () => stopped.push('soundKill') };
  const notesChild = { pid: 102, kill: () => stopped.push('notesKill') };
  const motionChild = { pid: 103, kill: () => stopped.push('motionKill') };
  const sceneChild = { pid: 104, kill: () => stopped.push('sceneKill') };

  const soundJob = { stop: false, child: soundChild };
  const notesJob = { stop: false, child: notesChild };
  const motionJob = { stop: false, child: motionChild, close: () => stopped.push('motionWin') };

  const cleanup = createQuitCleanup(() => ({
    studioTool: { stop: () => { stopped.push('studioTool'); throw new Error('boom'); } },
    comfyWatch: { stop: () => stopped.push('comfyWatch') },
    listener: { stop: () => stopped.push('listener') },
    agentBridgeOne: { stop: () => stopped.push('agentBridge') },
    chatJob: { stop: () => stopped.push('chatJob') },
    chatAsks,
    soundJob,
    notesJob,
    motionJob,
    motionWindows,
    cutToolsOne: { jobs: new Map([['j1', { state: 'running', stop: exportAbort }]]) },
    stillsWatch: { stop: () => stopped.push('stillsWatch') },
    clearStillsWatch: () => stopped.push('clearStillsWatch'),
    overnightBlock: blockId,
    stopPowerSaveBlocker: (id) => { stopped.push(`power:${id}`); blockId = null; },
    sourceRun,
    modelInstall: { id: 'wan', stop: modelStop },
    sceneRun,
    onlineRuns: new Set([onlineRun]),
    pageVideoRuns: new Set([pageVideoRun]),
    sceneJobs: new Map([['1:a', { cancelled: false, child: sceneChild }]]),
    requests: new Map([['1:r', reqAbort]]),
  }), {
    killChild: (child) => killedPids.push(child.pid),
  });

  cleanup();

  assert.ok(stopped.includes('studioTool'));
  assert.ok(stopped.includes('comfyWatch'));
  assert.ok(stopped.includes('listener'));
  assert.ok(stopped.includes('agentBridge'));
  assert.ok(stopped.includes('chatJob'));
  assert.ok(stopped.includes('chatAsk:false'));
  assert.equal(chatAsks.size, 0);
  assert.equal(soundJob.stop, true);
  assert.equal(notesJob.stop, true);
  assert.equal(motionJob.stop, true);
  assert.ok(stopped.includes('motionWin'));
  assert.ok(stopped.includes('extraMotionWin'));
  assert.deepEqual(killedPids.sort((a, b) => a - b), [101, 102, 103, 104]);
  assert.equal(exportAbort.signal.aborted, true);
  assert.ok(stopped.includes('stillsWatch'));
  assert.ok(stopped.includes('clearStillsWatch'));
  assert.ok(stopped.includes('power:99'));
  assert.equal(blockId, null);
  assert.equal(sourceRun.signal.aborted, true);
  assert.equal(modelStop.signal.aborted, true);
  assert.equal(sceneRun.signal.aborted, true);
  assert.equal(onlineRun.signal.aborted, true);
  assert.equal(pageVideoRun.signal.aborted, true);
  assert.equal(reqAbort.signal.aborted, true);
});

test('createGpuClearer frees ComfyUI VRAM once after ComfyUI runs and skips dead sleeps on repeated voice lines', async () => {
  const { createGpuClearer } = require('../electron/quit-cleanup.cjs');
  let posts = 0;
  const sleeps = [];
  let comfyReachable = true;
  const gpu = createGpuClearer({
    fetchFn: async () => {
      posts += 1;
      if (!comfyReachable) throw new Error('ECONNREFUSED');
      return { ok: true };
    },
    sleepFn: async (ms) => { sleeps.push(ms); },
    initialUsed: true,
  });

  // First voice line after ComfyUI ran: frees + sleeps once
  assert.equal(await gpu.clear(4000), true);
  assert.equal(posts, 1);
  assert.deepEqual(sleeps, [4000]);

  // Lines 2..5: ComfyUI did NOT run in between -> zero /free POSTs and zero sleeps!
  for (let i = 0; i < 4; i += 1) assert.equal(await gpu.clear(4000), false);
  assert.equal(posts, 1);
  assert.deepEqual(sleeps, [4000]);

  // ComfyUI runs again -> markUsed() re-arms exactly one clear
  gpu.markUsed();
  assert.equal(gpu.isUsed(), true);
  assert.equal(await gpu.clear(3000), true);
  assert.equal(posts, 2);
  assert.deepEqual(sleeps, [4000, 3000]);
  assert.equal(await gpu.clear(3000), false);
  assert.equal(posts, 2);

  // If ComfyUI is not running (fetch throws), skip dead 4 s sleep!
  comfyReachable = false;
  gpu.markUsed();
  assert.equal(await gpu.clear(4000), true);
  assert.equal(posts, 3);
  assert.deepEqual(sleeps, [4000, 3000], 'must not sleep 4 s when ComfyUI /free is unreachable');
});

test('measureSameness rejects cleanly when filmFfmpeg() fails instead of deadlocking', async () => {
  const { measureSameness } = require('../electron/quit-cleanup.cjs');
  await assert.rejects(
    () => measureSameness({ filmFfmpeg: async () => { throw new Error('ffmpeg missing'); }, execFile: () => {} }, 'a.png', 'b.png'),
    /ffmpeg missing/,
  );

  const score = await measureSameness({
    filmFfmpeg: async () => 'ffmpeg',
    execFile: (_bin, _args, _opts, cb) => {
      cb(null, '', '[Parsed_ssim_2] SSIM Y:0.96 U:0.98 V:0.98 All:0.9712 (15.4 dB)');
      return { once: () => {} };
    },
  }, 'a.png', 'b.png');
  assert.equal(score, 0.9712);
});

// 3. overnight.mjs guarded() never causes unhandledRejection when cancelled/stuck
test('runOvernight guarded() attaches .catch() on promise and still propagates direct step errors', async () => {
  const src = await readFile(join(root, 'src', 'overnight.mjs'), 'utf8');
  assert.match(src, /const guarded = \(promise, minutes\) => \{[\s\S]{0,300}\.catch\(\(\) => \{\}\)/, 'guarded() must attach .catch(() => {}) on promise');

  const { runOvernight } = await import('../src/overnight.mjs');
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    let stopNow = false;
    let rejectStep;
    const timers = [];
    const board = {
      cast: [{ name: 'Ana', image: 'ana.png' }],
      scenes: [{ scene: '1', pictures: ['p.png'] }],
      shots: [{ id: 's1', number: '1.1', scene: '1', title: 'Opening', action: 'Walks in', lines: [], takes: [] }],
    };
    const runPromise = runOvernight({
      now: () => '2026-11-22T00:00:00Z',
      clock: () => 0,
      ready: async () => '',
      read: async () => board,
      canCheck: async () => false,
      pictures: async () => {},
      runStep: () => new Promise((_resolve, reject) => { rejectStep = reject; }),
      cancel: async () => { rejectStep(new Error('late abort rejection')); },
      setLeft: async () => {},
      review: async () => null,
      say: () => {},
      save: async () => {},
      stopped: () => stopNow,
      timer: (fn, ms) => {
        const entry = { fn, ms, cleared: false };
        timers.push(entry);
        return () => { entry.cleared = true; };
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    stopNow = true;
    for (const t of [...timers]) if (!t.cleared && t.ms === 2000) t.fn();
    const report = await runPromise;
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(report.stopped, true);
    assert.deepEqual(unhandled, [], 'late rejection after STOPPED must not emit unhandledRejection');

    // Direct step failure before Stop must still be recorded in report.failed
    const failedReport = await runOvernight({
      now: () => '2026-11-22T00:00:00Z',
      clock: () => 0,
      ready: async () => '',
      read: async () => board,
      canCheck: async () => false,
      pictures: async () => {},
      runStep: () => Promise.reject(new Error('direct GPU failure')),
      setLeft: async () => {},
      review: async () => null,
      say: () => {},
      save: async () => {},
      stopped: () => false,
      timer: () => () => {},
    });
    assert.ok(failedReport.failed.some((f) => /direct GPU failure/.test(f.why)), 'direct step rejection must still propagate');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

// 4. electron/film-board.mjs preserves setting.sound on scene save
test('updateFilmDetails sceneDetails saves and preserves setting.sound for H3 audio prompts', async () => {
  const { updateFilmDetails, readFilmBoard } = await import('../electron/film-board.mjs');
  const rootDir = await mkdtemp(join(tmpdir(), 'film-sound-setting-'));
  await writeFile(join(rootDir, 'project.json'), JSON.stringify({ title: 'Test Film' }));
  await updateFilmDetails(rootDir, { scene: { id: '1', title: 'Rainy Roof', action: 'Ana looks up.' } });

  // Save sceneDetails WITH setting.sound
  const board1 = await updateFilmDetails(rootDir, {
    sceneDetails: {
      scene: '1',
      title: 'Rainy Roof',
      description: 'Night storm',
      look: 'Cool blue light',
      note: 'Keep wet sheen',
      setting: {
        time: 'Night',
        weather: 'Heavy rain',
        light: 'Moonlight',
        wind: 'Gusty',
        colours: 'Teal and amber',
        sound: 'Heavy rain on corrugated tin, distant thunder',
        outfits: 'Ana: dark raincoat',
      },
    },
  });
  assert.equal(board1.scenes[0].setting.sound, 'Heavy rain on corrugated tin, distant thunder');

  // Re-save sceneDetails WITHOUT passing setting.sound -> existing setting.sound MUST stay intact!
  const board2 = await updateFilmDetails(rootDir, {
    sceneDetails: {
      scene: '1',
      title: 'Rainy Roof Revised',
      description: 'Night storm',
      look: 'Cool blue light',
      note: 'Updated note',
      setting: {
        time: 'Midnight',
        weather: 'Heavy rain',
        light: 'Moonlight',
        wind: 'Gusty',
        colours: 'Teal and amber',
        outfits: 'Ana: dark raincoat',
      },
    },
  });
  assert.equal(board2.scenes[0].setting.sound, 'Heavy rain on corrugated tin, distant thunder');
  assert.equal((await readFilmBoard(rootDir)).scenes[0].setting.sound, 'Heavy rain on corrugated tin, distant thunder');
});

// 5. WebGL texture & context disposal (src/viewport-dispose.mjs + src/SceneViewport3D.jsx)
test('disposeObject3D disposes all GLTF material texture maps and disposeRenderer forces WebGL context loss', async () => {
  const { TEXTURE_SLOTS, disposeObject3D, disposeRenderer } = await import('../src/viewport-dispose.mjs');
  for (const slot of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'bumpMap', 'alphaMap']) {
    assert.ok(TEXTURE_SLOTS.includes(slot), `missing texture slot ${slot}`);
  }
  const disposed = [];
  const tex = (name) => ({ isTexture: true, dispose: () => disposed.push(`tex:${name}`) });
  const sharedMap = tex('sharedMap');
  const mat1 = {
    map: sharedMap,
    normalMap: tex('normal'),
    roughnessMap: tex('roughness'),
    metalnessMap: tex('metalness'),
    emissiveMap: tex('emissive'),
    aoMap: tex('ao'),
    bumpMap: tex('bump'),
    alphaMap: tex('alpha'),
    dispose: () => disposed.push('mat1'),
  };
  const mat2 = { map: sharedMap, dispose: () => disposed.push('mat2') };
  const geo = { dispose: () => disposed.push('geo') };
  const fakeRoot = {
    traverse(fn) {
      fn({ geometry: geo, material: [mat1, mat2] });
      fn({ geometry: geo, material: mat2 }); // duplicate shared geometry & material
    },
  };
  disposeObject3D(fakeRoot);

  assert.equal(disposed.filter((x) => x === 'tex:sharedMap').length, 1, 'shared texture disposed once');
  for (const name of ['normal', 'roughness', 'metalness', 'emissive', 'ao', 'bump', 'alpha']) {
    assert.ok(disposed.includes(`tex:${name}`), `should dispose ${name} texture`);
  }
  assert.equal(disposed.filter((x) => x === 'mat1').length, 1);
  assert.equal(disposed.filter((x) => x === 'mat2').length, 1);
  assert.equal(disposed.filter((x) => x === 'geo').length, 1);

  const rendererCalls = [];
  disposeRenderer({
    dispose: () => rendererCalls.push('dispose'),
    forceContextLoss: () => rendererCalls.push('forceContextLoss'),
    domElement: { remove: () => rendererCalls.push('remove') },
  });
  assert.deepEqual(rendererCalls, ['dispose', 'forceContextLoss', 'remove']);
});

// 6. Contract checks for main.cjs, App.jsx, MovieEditor.jsx, FilmBoard.jsx, CutEditor.jsx, SceneStudio.jsx, SceneViewport3D.jsx, SimpleView.jsx, VideoMaker.jsx
test('main.cjs has one unified will-quit cleanup, cached studio header check, no sameness deadlock, and gated clearGpu', async () => {
  const src = await readFile(join(root, 'electron', 'main.cjs'), 'utf8');
  const willQuitMatches = src.match(/app\.on\(['"]will-quit['"]/g) || [];
  assert.equal(willQuitMatches.length, 1, 'expected exactly one unified app.on("will-quit", ...) handler');
  assert.match(src, /createQuitCleanup/);
  assert.match(src, /createGpuClearer/);
  assert.doesNotMatch(src, /new Promise\(\s*async\s*\(/, 'must not use new Promise(async ...) deadlock pattern');
  assert.doesNotMatch(src, /const clearGpu\s*=\s*async\s*\(\)\s*=>\s*\{\s*await fetch\('http:\/\/127\.0\.0\.1:8188\/free'/, 'voice clearGpu must gate through comfyGpu instead of sleeping 4 s unconditionally');
});

test('App.jsx defers MovieEditor startup, debounces autosave with beforeunload flush, and fixes undo history deps', async () => {
  const src = await readFile(join(root, 'src', 'App.jsx'), 'utf8');
  assert.match(src, /const \[movieInitialized,\s*setMovieInitialized\]\s*=\s*useState\(false\)/, 'movieInitialized must start false');
  assert.doesNotMatch(src, /useLayoutEffect\(\(\)\s*=>\s*\{\s*if\s*\(!autoSave \|\| autosaveBlocked\) return;\s*try\s*\{\s*localStorage\.setItem\(STORAGE_KEY/, 'autosave must not run synchronously inside useLayoutEffect');
  assert.match(src, /beforeunload/, 'debounced autosave must flush on beforeunload');
  assert.doesNotMatch(src, /setTimeout\(\(\)\s*=>\s*setHistory\(recordCurrent\),\s*400\);\s*return\s*\(\)\s*=>\s*clearTimeout\(timer\);\s*\},\s*\[name,\s*nodes,\s*edges,\s*busy,\s*history\]/, 'undo timer effect must not include history in its dependency array');
});

test('MovieEditor & FilmBoard pause NewFilm 4 s pluginStatus polling when hidden', async () => {
  const movieSrc = await readFile(join(root, 'src', 'MovieEditor.jsx'), 'utf8');
  const boardSrc = await readFile(join(root, 'src', 'FilmBoard.jsx'), 'utf8');
  assert.match(movieSrc, /<FilmBoard[^>]*visible=/, 'MovieEditor must pass visible to FilmBoard');
  assert.match(boardSrc, /function NewFilm\(\{[^}]*visible/, 'NewFilm must accept visible prop');
  assert.match(boardSrc, /if\s*\(!visible\)\s*return undefined;[\s\S]{0,300}setInterval\(look,\s*4000\)/, 'NewFilm must pause 4 s polling when !visible');
});

test('CutEditor fixes export poll id/deps, scrub pointercancel/unmount cleanup, and keydown listener churn', async () => {
  const src = await readFile(join(root, 'src', 'CutEditor.jsx'), 'utf8');
  assert.match(src, /job\.id\s*\|\|\s*job\.job/, 'export poll must read job.id || job.job');
  assert.doesNotMatch(src, /setInterval\(async \(\) => \{[\s\S]{0,180}cut_export_status[\s\S]{0,180}\},\s*700\);\s*return \(\) => clearInterval\(timer\);\s*\},\s*\[job,\s*run\]/, 'export poll effect must not recreate interval on every job state update');
  assert.match(src, /pointercancel/, 'scrub must clean up window pointer listeners on pointercancel');
  assert.doesNotMatch(src, /window\.addEventListener\('keydown',\s*key\);\s*return \(\) => window\.removeEventListener\('keydown',\s*key\);\s*\}\);/, 'keydown effect must not run without a dependency array');
});

test('SceneStudio avoids dep-less useLayoutEffect calling commandSession.observe every frame', async () => {
  const src = await readFile(join(root, 'src', 'SceneStudio.jsx'), 'utf8');
  assert.doesNotMatch(src, /useLayoutEffect\(\(\)\s*=>\s*\{\s*const revision = commandSession\.observe\(plan\);[\s\S]*?\}\);\s*\n\s*useEffect\(\(\)\s*=>\s*desktop\?\.onAgentCommand/, 'SceneStudio useLayoutEffect must declare explicit deps instead of running on every frame');
  assert.match(src, /useLayoutEffect\(\(\)\s*=>\s*\{[\s\S]{0,120}commandSession\.observe\(plan\)[\s\S]{0,2500}\},\s*\[plan,\s*sceneId,\s*visible,\s*running\]\)/, 'commandSession.observe(plan) should only run when [plan, sceneId, visible, running] change');
});

test('createCutTools exposes stopAll() to abort active exports on quit', async () => {
  const { createCutTools } = await import('../electron/cut-tools.mjs');
  const tools = createCutTools({ filmRoot: () => '', extraRoots: async () => [] });
  assert.equal(typeof tools.stopAll, 'function');
  const c1 = new AbortController();
  const c2 = new AbortController();
  tools.jobs.set('j1', { state: 'running', stop: c1 });
  tools.jobs.set('j2', { state: 'done', stop: c2 });
  tools.stopAll();
  assert.equal(c1.signal.aborted, true);
  assert.equal(c2.signal.aborted, false);
});

test('SceneViewport3D disposes cancelled GLTF loads and calls disposeRenderer/forceContextLoss on teardown', async () => {
  const src = await readFile(join(root, 'src', 'SceneViewport3D.jsx'), 'utf8');
  assert.match(src, /if\s*\(cancelled\)\s*\{\s*disposeObject3D\(gltf\.scene\)/, 'cancelled GLTF loads must be disposed');
  assert.match(src, /disposeRenderer\(renderer\)/);
  assert.match(src, /disposeRenderer\(preview\)/);
});

test('SimpleView resets typed state whenever the chosen flow or card changes', async () => {
  const src = await readFile(join(root, 'src', 'SimpleView.jsx'), 'utf8');
  assert.match(src, /cardKey|flowKey/, 'SimpleView must key/reset typed state per flow/card');
});

test('VideoMaker provides Stop for local Wan/H3 renders and surfaces real preflight/GPU errors', async () => {
  const src = await readFile(join(root, 'src', 'VideoMaker.jsx'), 'utf8');
  assert.doesNotMatch(src, /'video-'\s*\+\s*Date\.now\(\)/, 'VideoMaker should use crypto.randomUUID() instead of Date.now()');
  assert.match(src, /busy\s*&&[\s\S]{0,200}>Stop<\/button>/, 'VideoMaker must render a Stop button for local Wan/H3 renders');
  assert.match(src, /pageVideoStop/, 'local Stop must wire to desktop.pageVideoStop');
  assert.doesNotMatch(src, /online \|\| h3 \|\| words\.startsWith\('Video'\)/, 'VideoMaker must not swallow real preflight/GPU errors into generic fallback');
});
