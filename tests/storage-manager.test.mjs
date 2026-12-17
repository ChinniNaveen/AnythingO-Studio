import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  analyzeStorage,
  pruneUnpickedTakes,
  packageProject,
} from '../electron/storage-manager.mjs';

const makeTemp = async (prefix = 'storage-mgr-') => {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  return { dir, done: () => rm(dir, { recursive: true, force: true }) };
};

async function createRichFixture(base) {
  const now = Date.parse('2026-11-22T12:00:00Z');
  const oldTime = new Date(now - 3 * 24 * 3600 * 1000);
  const freshTime = new Date(now - 60 * 1000);

  const appDataDir = path.join(base, 'AppData');
  const projectRoot = path.join(base, "O'Brien's Project");
  const filmRoot = path.join(projectRoot, 'films', "Sky's Film");
  const comfyDir = path.join(base, 'ComfyUI');
  const modelsDir = path.join(base, 'AnythingO Models');
  const hfDir = path.join(base, 'HF Cache');
  const ollamaDir = path.join(base, 'Ollama Models');
  const externalDir = path.join(base, 'External Assets');

  const write = async (file, content, time = null) => {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
    if (time) await utimes(file, time, time);
    return file;
  };

  // Tier 1: AppData caches + protected settings
  await write(path.join(appDataDir, 'upgrades', 'Setup.exe'), 'U'.repeat(500));
  await write(path.join(appDataDir, 'film-tools', 'old.py'), 'T'.repeat(200), oldTime);
  await write(path.join(appDataDir, 'film-tools', 'running.py'), 'R'.repeat(150), freshTime);
  await write(path.join(appDataDir, 'logs', 'old.log'), 'L'.repeat(100), oldTime);
  await write(path.join(appDataDir, 'Cache', 'blob.bin'), 'C'.repeat(300));
  await write(path.join(appDataDir, 'GPUCache', 'shader.bin'), 'G'.repeat(250));
  await write(path.join(appDataDir, 'media-lengths.json'), '{}');
  await write(path.join(appDataDir, 'plugins.json'), '{"secret":"keep"}'); // NEVER cache!

  // Tier 1: ComfyUI Studio scratch
  await write(path.join(comfyDir, 'input', 'flows-photoreal-12345.png'), 'P'.repeat(400));
  await write(path.join(comfyDir, 'input', 'flows-instant', 'edit.png'), 'I'.repeat(120));

  // Tier 1: Film caches
  await write(path.join(filmRoot, '07-export', '.cut-cache', 'strip.jpg'), 'S'.repeat(600));
  await write(path.join(filmRoot, '07-export', 'sound-review-abc', 'review.mp4'), 'V'.repeat(700));
  await write(path.join(filmRoot, '.frames', 'f001.png'), 'F'.repeat(180));

  // External file referenced by film details
  const extPortrait = await write(path.join(externalDir, "hero's portrait.png"), 'EXT-PORTRAIT-DATA');

  // Tier 2: Film files
  const pickedVideo = await write(path.join(filmRoot, '06-video', 'shot-1.1-v2.mp4'), 'K'.repeat(1000));
  const cutReferencedVideo = await write(path.join(filmRoot, '06-video', 'shot-1.1-alt-in-cut.mp4'), 'A'.repeat(900));
  const unpickedVideo = await write(path.join(filmRoot, '06-video', 'shot-1.1-v1-unpicked.mp4'), 'X'.repeat(1200));
  const rawIntermediate = await write(path.join(filmRoot, '06-video', 'shot-1.1-v2-raw.mp4'), 'W'.repeat(800));
  const clipIntermediate = await write(path.join(filmRoot, '06-video', 'shot-1.1-v2-clip-1.mp4'), 'M'.repeat(450));
  const pickedStill = await write(path.join(filmRoot, '03-stills', 'shot-1.1-start.png'), 'S'.repeat(300));
  const unpickedStill = await write(path.join(filmRoot, '03-stills', 'shot-1.1-rejected.png'), 'R'.repeat(350));
  const rawMusic = await write(path.join(filmRoot, '05-music', 'raw', 'score-v001-raw.flac'), 'Q'.repeat(550));
  const chosenMusic = await write(path.join(filmRoot, '05-music', 'score-v001.mp3'), 'B'.repeat(400));
  const exportMp4 = await write(path.join(filmRoot, '07-export', 'Sky-v001.mp4'), 'E'.repeat(2000));
  await write(path.join(filmRoot, '01-story', 'bible.json'), JSON.stringify({ look: { style: '35mm' } }));

  // Film metadata JSONs (using legacy absolute paths to verify storage-manager resolves & relativizes cleanly!)
  await write(path.join(filmRoot, 'flows-board.json'), JSON.stringify({
    shots: { '1.1': { mark: 'OK', pick: pickedVideo } },
    scenes: {},
  }, null, 2));
  await write(path.join(filmRoot, 'flows-film-details.json'), JSON.stringify({
    filmName: "Sky's Film",
    shotFrames: { '1.1': { start: pickedStill } },
    characters: { hero: { name: 'Hero', image: extPortrait } },
  }, null, 2));
  await write(path.join(filmRoot, 'flows-music.json'), JSON.stringify({
    chosen: chosenMusic,
    cues: [{ id: 'c1', file: chosenMusic, raw: rawMusic }],
    placed: [],
  }, null, 2));
  await write(path.join(filmRoot, '07-export', 'trailer.cut.json'), JSON.stringify({
    version: 1,
    size: { w: 1920, h: 1080 },
    fps: 30,
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [{ id: 'v1', start: 0, length: 4, path: cutReferencedVideo }],
    }],
    history: { undo: [], redo: [] },
  }, null, 2));

  // Project root files
  await write(path.join(projectRoot, "O'Brien's Project.anythingo"), JSON.stringify({
    app: 'AnythingO Studio',
    kind: 'project',
    version: 2,
    name: "O'Brien's Project",
    film: "films\\Sky's Film",
    workflows: [{ name: 'Main', file: 'flows\\Main.flow' }],
    scenes: [],
    edits: [],
  }, null, 2));
  await write(path.join(projectRoot, 'flows', 'Main.flow'), JSON.stringify({
    app: 'AnythingO Studio',
    version: 1,
    name: 'Main',
    filmProject: filmRoot,
    nodes: [{ id: 'n1', data: { files: [{ name: 'ext', path: extPortrait }] } }],
    edges: [],
  }, null, 2));

  // Tier 3: Models (ComfyUI, Studio modelsDir, offline models/*.json, music-skill, HF, Ollama)
  const modelInModelsDir = await write(path.join(modelsDir, 'diffusion_models', 'wan.safetensors'), 'D'.repeat(3000));
  await write(path.join(comfyDir, 'models', 'vae', 'vae.safetensors'), 'V'.repeat(1500));
  await write(path.join(appDataDir, 'models', 'wan-pack.json'), JSON.stringify({
    id: 'wan-pack',
    name: 'Wan 2.2',
    files: [{ path: modelInModelsDir, bytes: 3000 }],
  }));
  await write(path.join(appDataDir, 'tools', 'music-skill', 'demucs.bin'), 'M'.repeat(600));
  await write(path.join(hfDir, 'chatterbox.bin'), 'H'.repeat(800));
  await write(path.join(ollamaDir, 'qwen.gguf'), 'O'.repeat(1100));

  return {
    now,
    appDataDir,
    projectRoot,
    filmRoot,
    comfyDir,
    modelsDir,
    hfDir,
    ollamaDir,
    extPortrait,
    pickedVideo,
    cutReferencedVideo,
    unpickedVideo,
    rawIntermediate,
    clipIntermediate,
    pickedStill,
    unpickedStill,
    rawMusic,
    chosenMusic,
    exportMp4,
  };
}

test('analyzeStorage accurately computes Tier 1 cache, Tier 2 film breakdown (strictly protecting picked/details/cut/exports), and Tier 3 models', async () => {
  const { dir, done } = await makeTemp();
  try {
    const fx = await createRichFixture(dir);
    const report = await analyzeStorage({
      appDataDir: fx.appDataDir,
      projectRoot: fx.projectRoot,
      filmRoot: fx.filmRoot,
      comfyDir: fx.comfyDir,
      modelsDir: fx.modelsDir,
      extraModelDirs: [
        { key: 'huggingface', label: 'HuggingFace cache', path: fx.hfDir },
        { key: 'ollama', label: 'Ollama models', path: fx.ollamaDir },
      ],
      now: fx.now,
    });

    // Tier 1: Safe Cache (500 upgrades + 200 old film-tools + 100 old logs + 300 Cache + 250 GPUCache + 2 media-lengths + 600 .cut-cache + 700 sound-review + 180 .frames + 400 flows-photoreal + 120 flows-instant = 3352)
    // Note: running.py (fresh, 150) and plugins.json MUST NOT be counted!
    assert.equal(report.safeCache.totalBytes, 3352);
    assert.ok(report.safeCache.items.some((i) => i.key === 'upgrades' && i.bytes === 500));
    assert.ok(report.safeCache.items.some((i) => i.key === 'chromium-cache' && i.bytes === 550));
    assert.ok(report.safeCache.items.some((i) => i.key === 'cut-cache' && i.bytes === 600));
    assert.ok(report.safeCache.items.some((i) => i.key === 'sound-review' && i.bytes === 700));
    assert.ok(report.safeCache.items.some((i) => i.key === 'render-frames' && i.bytes === 180));
    assert.ok(report.safeCache.items.some((i) => i.key === 'comfy-scratch' && i.bytes === 520));

    // Tier 2: Film/Project breakdown
    const unpickedPaths = report.projectBreakdown.unpickedTakes.files.map((f) => f.path);
    const interPaths = report.projectBreakdown.intermediates.files.map((f) => f.path);
    const keptPaths = report.projectBreakdown.keptFinals.files.map((f) => f.path);

    // Unpicked takes: ONLY truly unpicked/unreferenced takes
    assert.deepEqual(unpickedPaths.sort(), [fx.unpickedStill, fx.unpickedVideo].sort());
    assert.equal(report.projectBreakdown.unpickedTakes.bytes, 1550);

    // Intermediates: *-raw.mp4, *-clip-1.mp4, 05-music/raw/*
    assert.deepEqual(interPaths.sort(), [fx.rawMusic, fx.clipIntermediate, fx.rawIntermediate].sort());
    assert.equal(report.projectBreakdown.intermediates.bytes, 1800);

    // Protected files MUST all be in keptFinals and NEVER in unpickedTakes or intermediates!
    for (const mustKeep of [fx.pickedVideo, fx.cutReferencedVideo, fx.pickedStill, fx.chosenMusic, fx.exportMp4]) {
      assert.ok(keptPaths.includes(mustKeep), `must protect ${path.basename(mustKeep)}`);
      assert.ok(!unpickedPaths.includes(mustKeep), `must NOT mark ${path.basename(mustKeep)} unpicked`);
      assert.ok(!interPaths.includes(mustKeep), `must NOT mark ${path.basename(mustKeep)} intermediate`);
    }

    // Tier 3: Models (3000 modelsDir + 1500 comfyDir/models + 600 music-skill + 800 HF + 1100 Ollama = 7000; NO double-counting of wan-pack.json!)
    assert.equal(report.models.totalBytes, 7000);
    assert.equal(report.models.recordedPacks.length, 1);
    assert.equal(report.models.recordedPacks[0].id, 'wan-pack');
    assert.equal(report.models.recordedPacks[0].bytes, 3000);
  } finally {
    await done();
  }
});

test('pruneUnpickedTakes moves ONLY safety-verified allowlisted takes/intermediates to Recycle Bin and blocks protected or export files', async () => {
  const { dir, done } = await makeTemp();
  try {
    const fx = await createRichFixture(dir);
    const report = await analyzeStorage({ filmRoot: fx.filmRoot, projectRoot: fx.projectRoot, now: fx.now });

    // Try passing valid unpicked/intermediates PLUS sneaky protected/export/UNC paths!
    const candidates = [
      ...report.projectBreakdown.unpickedTakes.files,
      ...report.projectBreakdown.intermediates.files,
      { path: fx.pickedVideo, filmRoot: fx.filmRoot, allowPrune: true },
      { path: fx.cutReferencedVideo, filmRoot: fx.filmRoot, allowPrune: true },
      { path: fx.exportMp4, filmRoot: fx.filmRoot, allowPrune: true },
      { path: '\\\\server\\share\\clip.mp4', filmRoot: fx.filmRoot, allowPrune: true },
    ];

    const trashed = [];
    const res = await pruneUnpickedTakes(candidates, {
      filmRoot: fx.filmRoot,
      projectRoot: fx.projectRoot,
      trashFn: async (p) => { trashed.push(p); await rm(p); },
    });

    // Exactly the 2 unpicked takes (1550) + 3 intermediates (1800) = 3350 bytes trashed!
    assert.equal(res.freedBytes, 3350);
    assert.equal(res.trashedCount, 5);
    assert.equal(res.permanentCount, 0);
    assert.equal(res.skipped.length, 4);

    // Every protected file & export is still alive on disk!
    for (const safeFile of [fx.pickedVideo, fx.cutReferencedVideo, fx.exportMp4, fx.pickedStill]) {
      assert.ok((await stat(safeFile)).isFile(), `${path.basename(safeFile)} must remain untouched`);
    }
  } finally {
    await done();
  }
});

test('packageProject creates self-contained portable packages in clean and full modes, collects external media, relativizes JSONs, and supports zip', async () => {
  const { dir, done } = await makeTemp();
  try {
    const fx = await createRichFixture(dir);

    // 1. Clean folder package
    const cleanDest = path.join(dir, "Packaged Clean O'Brien");
    const cleanRes = await packageProject({
      projectRoot: fx.projectRoot,
      filmRoot: fx.filmRoot,
      destPath: cleanDest,
      mode: 'clean',
      zip: false,
    });

    assert.equal(cleanRes.mode, 'clean');
    assert.equal(cleanRes.zip, false);
    assert.ok(cleanRes.externalCollected >= 1, 'external portrait copied into package media/');
    assert.ok(cleanRes.skippedCount >= 5, 'skipped unpicked takes, intermediates, and caches');

    const packedFilm = path.join(cleanDest, 'films', "Sky's Film");
    // Kept files & exports exist
    assert.ok((await stat(path.join(packedFilm, '06-video', 'shot-1.1-v2.mp4'))).isFile());
    assert.ok((await stat(path.join(packedFilm, '06-video', 'shot-1.1-alt-in-cut.mp4'))).isFile());
    assert.ok((await stat(path.join(packedFilm, '07-export', 'Sky-v001.mp4'))).isFile());

    // Unpicked takes, intermediates, and .cut-cache MUST NOT exist in clean package!
    await assert.rejects(() => stat(path.join(packedFilm, '06-video', 'shot-1.1-v1-unpicked.mp4')));
    await assert.rejects(() => stat(path.join(packedFilm, '06-video', 'shot-1.1-v2-raw.mp4')));
    await assert.rejects(() => stat(path.join(packedFilm, '03-stills', 'shot-1.1-rejected.png')));
    await assert.rejects(() => stat(path.join(packedFilm, '07-export', '.cut-cache')));
    await assert.rejects(() => stat(path.join(packedFilm, '07-export', 'sound-review-abc')));

    // JSON paths inside the package are 100% portable relative POSIX paths!
    const packedBoard = JSON.parse(await readFile(path.join(packedFilm, 'flows-board.json'), 'utf8'));
    assert.equal(packedBoard.shots['1.1'].pick, '06-video/shot-1.1-v2.mp4');

    const packedDetails = JSON.parse(await readFile(path.join(packedFilm, 'flows-film-details.json'), 'utf8'));
    assert.equal(packedDetails.shotFrames['1.1'].start, '03-stills/shot-1.1-start.png');
    assert.equal(packedDetails.characters.hero.image, "media/hero's portrait.png");
    assert.equal(await readFile(path.join(packedFilm, 'media', "hero's portrait.png"), 'utf8'), 'EXT-PORTRAIT-DATA');

    const packedCut = JSON.parse(await readFile(path.join(packedFilm, '07-export', 'trailer.cut.json'), 'utf8'));
    assert.equal(packedCut.lanes[0].items[0].path, '06-video/shot-1.1-alt-in-cut.mp4');

    const packedFlow = JSON.parse(await readFile(path.join(cleanDest, 'flows', 'Main.flow'), 'utf8'));
    assert.equal(packedFlow.filmProject, "films/Sky's Film");
    assert.equal(packedFlow.nodes[0].data.files[0].path, "media/hero's portrait.png");

    // Original external file untouched
    assert.equal(await readFile(fx.extPortrait, 'utf8'), 'EXT-PORTRAIT-DATA');

    // 2. Full folder package keeps unpicked takes and intermediates too
    const fullDest = path.join(dir, 'Packaged Full');
    const fullRes = await packageProject({
      projectRoot: fx.projectRoot,
      filmRoot: fx.filmRoot,
      destPath: fullDest,
      mode: 'full',
      zip: false,
    });
    assert.equal(fullRes.mode, 'full');
    assert.ok((await stat(path.join(fullDest, 'films', "Sky's Film", '06-video', 'shot-1.1-v1-unpicked.mp4'))).isFile());
    assert.ok((await stat(path.join(fullDest, 'films', "Sky's Film", '06-video', 'shot-1.1-v2-raw.mp4'))).isFile());

    // 3. Real .zip creation (with apostrophe & spaces in path!)
    const zipDest = path.join(dir, "O'Brien's Portable Pack.zip");
    const zipRes = await packageProject({
      projectRoot: fx.projectRoot,
      filmRoot: fx.filmRoot,
      destPath: zipDest,
      mode: 'clean',
      zip: true,
    });
    assert.equal(zipRes.zip, true);
    assert.equal(zipRes.destPath, zipDest);
    const zipStat = await stat(zipDest);
    assert.ok(zipStat.isFile() && zipStat.size > 100, 'zip archive created with real bytes');

    // 4. Rejects packing inside itself and rejects UNC paths
    await assert.rejects(
      () => packageProject({ projectRoot: fx.projectRoot, destPath: path.join(fx.projectRoot, 'sub-pack') }),
      /outside/i,
    );
    await assert.rejects(
      () => packageProject({ projectRoot: fx.projectRoot, destPath: '\\\\server\\share\\pack' }),
      /network/i,
    );
  } finally {
    await done();
  }
});

test('pruneUnpickedTakes prevents TOCTOU races when a take is picked after analysis, and junctions/symlinks are never traversed', async () => {
  const { dir, done } = await makeTemp();
  try {
    const fx = await createRichFixture(dir);

    // Create an external folder with a big secret file and mount a junction to it inside filmRoot/06-video & appData/upgrades
    const outsideTarget = path.join(dir, 'Outside Secret');
    await mkdir(outsideTarget, { recursive: true });
    await writeFile(path.join(outsideTarget, 'secret.mp4'), 'Z'.repeat(9999));
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    await symlink(outsideTarget, path.join(fx.filmRoot, '06-video', 'linked-dir'), linkType);
    await symlink(outsideTarget, path.join(fx.appDataDir, 'upgrades', 'linked-upgrades'), linkType);

    // Analyze storage BEFORE picking fx.unpickedVideo -> confirms junctions are ignored (0 bytes from secret.mp4)
    const before = await analyzeStorage({ appDataDir: fx.appDataDir, filmRoot: fx.filmRoot, projectRoot: fx.projectRoot, now: fx.now });
    assert.equal(before.safeCache.totalBytes, 3352 - 520, 'junction in upgrades must not be traversed');
    assert.ok(!before.projectBreakdown.unpickedTakes.files.some((f) => f.path.includes('secret.mp4')));

    // TOCTOU race: user picks unpickedVideo in flows-board.json AFTER analyzeStorage ran!
    await writeFile(path.join(fx.filmRoot, 'flows-board.json'), JSON.stringify({
      shots: { '1.1': { mark: 'OK', pick: fx.unpickedVideo } },
      scenes: {},
    }, null, 2));

    const trashed = [];
    const pruneRes = await pruneUnpickedTakes(before.projectBreakdown.unpickedTakes.files, {
      filmRoot: fx.filmRoot,
      projectRoot: fx.projectRoot,
      trashFn: async (p) => { trashed.push(p); await rm(p); },
    });

    // Only unpickedStill should be trashed; unpickedVideo was freshly protected and MUST survive!
    assert.deepEqual(trashed, [fx.unpickedStill]);
    assert.equal(pruneRes.skipped.length, 1);
    assert.ok((await stat(fx.unpickedVideo)).isFile(), 'newly picked take must NOT be trashed');

    // Standalone film packaging with moved legacy absolute path normalizes it cleanly to POSIX relative
    const legacyFilm = path.join(dir, 'Legacy Standalone Film');
    await mkdir(path.join(legacyFilm, '03-stills'), { recursive: true });
    await writeFile(path.join(legacyFilm, '03-stills', 's1.png'), 'IMG');
    await writeFile(path.join(legacyFilm, 'flows-film-details.json'), JSON.stringify({
      shotFrames: { '1.1': { start: 'Z:\\OldDrive\\OldName\\03-stills\\s1.png' } },
    }, null, 2));
    const standalonePack = path.join(dir, 'Standalone Pack');
    await packageProject({ filmRoot: legacyFilm, destPath: standalonePack, mode: 'clean' });
    const packedDetails = JSON.parse(await readFile(path.join(standalonePack, 'flows-film-details.json'), 'utf8'));
    assert.equal(packedDetails.shotFrames['1.1'].start, '03-stills/s1.png');
  } finally {
    await done();
  }
});

test('project-level edits/*.cut.json relative paths protect film takes, parent junctions are blocked in pruneUnpickedTakes, and external .films links remap cleanly', async () => {
  const { dir, done } = await makeTemp();
  try {
    const fx = await createRichFixture(dir);

    // 1. Project-level edits/*.cut.json referencing a film take relative to projectRoot ("films/Sky's Film/06-video/...")
    const projectEditClip = path.join(fx.filmRoot, '06-video', 'shot-2.1-used-in-project-edit.mp4');
    await writeFile(projectEditClip, 'P'.repeat(777));
    await mkdir(path.join(fx.projectRoot, 'edits'), { recursive: true });
    await writeFile(path.join(fx.projectRoot, 'edits', 'promo.cut.json'), JSON.stringify({
      version: 1,
      size: { w: 1920, h: 1080 },
      fps: 30,
      lanes: [{
        id: 'video',
        kind: 'video',
        items: [{ id: 'v1', start: 0, length: 4, path: "films/Sky's Film/06-video/shot-2.1-used-in-project-edit.mp4" }],
      }],
      history: { undo: [], redo: [] },
    }, null, 2));

    const analysis = await analyzeStorage({ projectRoot: fx.projectRoot, filmRoot: fx.filmRoot, now: fx.now });
    assert.ok(
      analysis.projectBreakdown.keptFinals.files.some((f) => f.path === projectEditClip),
      'project-level edits/*.cut.json relative reference must be in keptFinals',
    );
    assert.ok(
      !analysis.projectBreakdown.unpickedTakes.files.some((f) => f.path === projectEditClip),
      'project-level edits/*.cut.json relative reference must NOT be in unpickedTakes',
    );

    // 2. Parent-junction escape in pruneUnpickedTakes: mount a junction as a subfolder inside 06-video pointing outside filmRoot
    const outsideDir = path.join(dir, 'Outside Sensitive');
    await mkdir(outsideDir, { recursive: true });
    const outsideClip = path.join(outsideDir, 'precious-outside.mp4');
    await writeFile(outsideClip, 'DO-NOT-DELETE');
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    await symlink(outsideDir, path.join(fx.filmRoot, '06-video', 'escaped-sub'), linkType);
    const viaJunction = path.join(fx.filmRoot, '06-video', 'escaped-sub', 'precious-outside.mp4');

    const trashed = [];
    const pruneRes = await pruneUnpickedTakes(
      [
        { path: projectEditClip, filmRoot: fx.filmRoot },
        { path: viaJunction, filmRoot: fx.filmRoot },
      ],
      {
        projectRoot: fx.projectRoot,
        filmRoot: fx.filmRoot,
        trashFn: async (p) => { trashed.push(p); await rm(p); },
      },
    );
    assert.deepEqual(trashed, [], 'neither project-edit clip nor parent-junction clip may be trashed');
    assert.equal(pruneRes.skipped.length, 2);
    assert.ok((await stat(projectEditClip)).isFile());
    assert.ok((await stat(outsideClip)).isFile());

    // 3. External .films file link inside *.anythingo remaps cleanly to films/<name>/<name>.films on packageProject
    const extProj = path.join(dir, 'ProjWithExtFilm');
    const extFilm = path.join(dir, 'SeparateFilmFolder');
    await mkdir(path.join(extProj, 'flows'), { recursive: true });
    await mkdir(path.join(extFilm, '03-stills'), { recursive: true });
    const extFilmsFile = path.join(extFilm, 'SeparateFilm.films');
    await writeFile(extFilmsFile, JSON.stringify({ name: 'SeparateFilm' }));
    await writeFile(path.join(extFilm, '03-stills', 's1.png'), 'IMG');
    await writeFile(path.join(extProj, 'MyProj.anythingo'), JSON.stringify({
      app: 'AnythingO Studio',
      kind: 'project',
      version: 2,
      name: 'MyProj',
      film: extFilmsFile,
      workflows: [{ name: 'Main', file: 'flows\\Main.flow' }],
      scenes: [],
      edits: [],
    }, null, 2));
    await writeFile(path.join(extProj, 'flows', 'Main.flow'), JSON.stringify({
      app: 'AnythingO Studio',
      version: 1,
      name: 'Main',
      filmProject: extFilmsFile,
      nodes: [],
      edges: [],
    }, null, 2));

    const packDest = path.join(dir, 'PackedExtFilm');
    await packageProject({ projectRoot: extProj, filmRoot: extFilm, destPath: packDest, mode: 'clean' });
    const packedIdx = JSON.parse(await readFile(path.join(packDest, 'MyProj.anythingo'), 'utf8'));
    assert.equal(packedIdx.film, 'films/SeparateFilmFolder/SeparateFilm.films');
    const packedFlow = JSON.parse(await readFile(path.join(packDest, 'flows', 'Main.flow'), 'utf8'));
    assert.equal(packedFlow.filmProject, 'films/SeparateFilmFolder/SeparateFilm.films');
    assert.ok((await stat(path.join(packDest, 'films', 'SeparateFilmFolder', 'SeparateFilm.films'))).isFile());
  } finally {
    await done();
  }
});
