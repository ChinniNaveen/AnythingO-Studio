import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { buildAnimaticTimeline } from '../src/animatic.mjs';
import { analyzeContinuityIssues } from '../src/continuity-matrix.mjs';
import {
  assertLocalDialogPath,
  assertPathInWorkspaceRoots,
  createWave4Tools,
  WAVE4_REQUIRED_PACKAGED_SRC,
} from '../electron/wave4-tools.mjs';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

test('4A export_animatic embeds still preview even when a shot already has a picked video (#121 polish)', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'w4-still-vid-'));
  try {
    const filmRoot = path.join(dir, 'film');
    await mkdir(path.join(filmRoot, '03-stills'), { recursive: true });
    const stillFile = path.join(filmRoot, '03-stills', '1.1.png');
    await writeFile(stillFile, TINY_PNG);

    const film = {
      name: 'Night Ferry',
      root: filmRoot,
      scenes: [{ scene: '1', title: 'Pier' }],
      shots: [{
        id: 'shot-1-1',
        number: '1.1',
        scene: '1',
        title: 'Ferry departs',
        duration: 4,
        start: stillFile,
        picked: path.join(filmRoot, '06-video', '1.1.mp4'),
      }],
    };

    const tools = createWave4Tools({ brandDir: path.join(dir, 'brands'), engines: { buildAnimaticTimeline } });
    const res = await tools.dispatch('export_animatic', { film, filmRoot });
    assert.equal(res.embeddedFrames, 1, 'must embed seg.stillPath when mediaKind is video');
    const html = await readFile(res.file, 'utf8');
    assert.match(html, /data:image\/png;base64,/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('4C film-board persists sceneContinuity overrides (cast outfit/props + lighting/toneLock) across reload', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'w4-film-cont-'));
  try {
    await mkdir(path.join(dir, '01-story', 'shots'), { recursive: true });
    await writeFile(path.join(dir, 'project.json'), JSON.stringify({ name: 'Signal Tower' }));
    await writeFile(path.join(dir, '01-story', 'shots', '1.1.md'), 'SHOT: 1.1 — Rooftop\nACTION: Ana checks the antenna.\nCHARACTERS: Ana\n');

    const updated = await updateFilmDetails(dir, {
      sceneContinuity: {
        sceneId: '1',
        characterName: 'Ana',
        patch: { outfit: 'soaked silver poncho', physicalState: 'mud on boots', carriedProps: 'radio' },
        scenePatch: { lighting: 'stormy sodium glow', toneLock: true },
      },
    }, { portable: true });

    const scene1 = updated.scenes.find((s) => s.scene === '1');
    assert.ok(scene1, 'Scene 1 present');
    assert.equal(scene1.continuity?.cast?.Ana?.outfit, 'soaked silver poncho');
    assert.equal(scene1.continuity?.cast?.Ana?.carriedProps, 'radio');
    assert.equal(scene1.setting?.light, 'stormy sodium glow');
    assert.equal(scene1.setting?.toneLock, true);

    const reloaded = await readFilmBoard(dir);
    const reloadedScene1 = reloaded.scenes.find((s) => s.scene === '1');
    assert.equal(reloadedScene1.continuity?.cast?.Ana?.outfit, 'soaked silver poncho');
    assert.equal(reloadedScene1.setting?.toneLock, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Wave 4 packaging, CSS import, IPC security boundaries, and agent bridge wiring', async () => {
  const { readAllMainSources } = await import('./helpers/temp-dir.mjs');
  const [pkgRaw, mainJsx, preloadCjs] = await Promise.all([
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
    readFile(new URL('../src/main.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../electron/preload.cjs', import.meta.url), 'utf8'),
  ]);
  const mainCjs = readAllMainSources(path.resolve(import.meta.dirname, '..'));

  const pkg = JSON.parse(pkgRaw);
  for (const srcFile of WAVE4_REQUIRED_PACKAGED_SRC) {
    assert.ok(pkg.build.files.includes(srcFile), `package.json build.files includes ${srcFile}`);
  }
  assert.match(mainJsx, /import\s+['"]\.\/wave4-flagship\.css['"]/);

  for (const ipc of [
    'wave4-export-animatic',
    'wave4-import-review',
    'brand-list',
    'brand-save',
    'brand-delete',
    'brand-set-active',
    'wave4-add-motion-preset',
    'wave4-export-post-pack',
    'wave4-continuity-check',
    'wave4-send-to-remake',
  ]) {
    assert.ok(mainCjs.includes(`'${ipc}'`), `main.cjs handles ${ipc}`);
    assert.ok(preloadCjs.includes(`'${ipc}'`), `preload.cjs exposes ${ipc}`);
  }

  // Security: IPC wrappers use OS dialogs or isInsideReal(root, target) confinement and agentTool dispatches Wave 4 tools
  assert.match(mainCjs, /WAVE4_TOOL_NAMES/);
  assert.match(mainCjs, /assertWave4InsideWorkspace[\s\S]*assertPathInWorkspaceRoots/);
  assert.match(mainCjs, /wave4-export-animatic[\s\S]*isInsideReal\(root,\s*defaultFile\)/);
  assert.match(mainCjs, /wave4-export-animatic[\s\S]*showSaveDialog[\s\S]*assertWave4LocalDialogPath/);
  assert.match(mainCjs, /wave4-import-review[\s\S]*assertWave4LocalDialogPath/);
  assert.match(mainCjs, /wave4-add-motion-preset[\s\S]*assertWave4InsideWorkspace/);
  assert.match(mainCjs, /wave4-export-post-pack[\s\S]*assertWave4LocalDialogPath[\s\S]*assertWave4InsideWorkspace/);
});

test('P0 security: assertPathInWorkspaceRoots accepts children/root and rejects parent, sibling, outside, and UNC paths', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'w4-jail-'));
  try {
    const projectRoot = path.join(base, 'project');
    const siblingRoot = path.join(base, 'other-project');
    const nestedFile = path.join(projectRoot, 'edits', 'trailer.cut.json');
    await mkdir(path.dirname(nestedFile), { recursive: true });
    await mkdir(siblingRoot, { recursive: true });
    await writeFile(nestedFile, '{}');

    // Accepts child inside root and root itself
    assert.equal(await assertPathInWorkspaceRoots(nestedFile, [projectRoot], 'Cut file'), path.resolve(nestedFile));
    assert.equal(await assertPathInWorkspaceRoots(projectRoot, [projectRoot], 'Project'), path.resolve(projectRoot));

    // Rejects parent directory (would have passed with reversed isInsideReal args!)
    await assert.rejects(() => assertPathInWorkspaceRoots(base, [projectRoot], 'Parent'), /must stay inside/);
    await assert.rejects(() => assertPathInWorkspaceRoots(path.parse(projectRoot).root, [projectRoot], 'Drive root'), /must stay inside/);
    // Rejects sibling / outside path
    await assert.rejects(() => assertPathInWorkspaceRoots(path.join(siblingRoot, 'x.mp4'), [projectRoot], 'Sibling'), /must stay inside/);
    // Rejects UNC share paths
    await assert.rejects(() => assertPathInWorkspaceRoots('\\\\server\\share\\file.mp4', [projectRoot], 'UNC'), /network\/UNC/i);
    await assert.rejects(() => assertLocalDialogPath('\\\\server\\share\\review.json', 'Review file'), /network\/UNC/i);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('4A scene-filtered timeline & export_animatic preserve selected scene, 4B export_post_pack writes captions + brand, 4C continuity_check reads Wave 3 frameDrift.score', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'w4-qa-fixes-'));
  try {
    const filmRoot = path.join(dir, 'film');
    await mkdir(path.join(filmRoot, '07-export'), { recursive: true });
    const film = {
      name: 'Signal Tower',
      root: filmRoot,
      scenes: [
        { scene: '1', title: 'Pier' },
        { scene: '2', title: 'Catwalk' },
      ],
      shots: [
        { id: 's1', number: '1.1', scene: '1', title: 'Opening', duration: 3 },
        {
          id: 's2',
          number: '2.1',
          scene: '2',
          title: 'Storm',
          duration: 4,
          frameDrift: { file: '2.1.mp4', score: 0.71, level: 'drift', suggestRemake: true, at: '2026-11-22T00:00:00Z' },
        },
      ],
    };

    // 4A: buildAnimaticTimeline preserves `scene` and export_animatic honors scene filter
    const tl = buildAnimaticTimeline(film, { scene: '2' });
    assert.equal(tl.scene, '2');
    assert.equal(tl.segments.length, 1);
    assert.equal(tl.segments[0].shotNumber, '2.1');

    const tools = createWave4Tools({
      brandDir: path.join(dir, 'brands'),
      engines: { buildAnimaticTimeline, analyzeContinuityIssues },
    });
    const reel = await tools.dispatch('export_animatic', { film, filmRoot, scene: '2' });
    assert.equal(reel.shotCount, 1);

    // 4B: export_post_pack writes captions.txt, honors packName/title, and resolves brandId
    const savedBrand = await tools.dispatch('save_brand_kit', { name: 'Signal Studios', handle: '@signalstudios' });
    const outDir = path.join(dir, 'exports');
    const pack = await tools.dispatch('export_post_pack', {
      outputDir: outDir,
      packName: 'trailer-v1',
      title: 'Signal Tower Trailer',
      captionText: 'Line one\nLine two',
      brandId: savedBrand.brand.id,
    });
    assert.ok(pack.folder.endsWith('trailer-v1'), `expected folder ending in trailer-v1, got ${pack.folder}`);
    const captions = await readFile(path.join(pack.folder, 'captions.txt'), 'utf8');
    assert.match(captions, /Line one/);
    assert.match(captions, /Line two/);
    const manifest = JSON.parse(await readFile(pack.manifestFile, 'utf8'));
    assert.equal(manifest.title, 'Signal Tower Trailer');
    assert.equal(manifest.brand?.name, 'Signal Studios');

    // 4C: continuity_check harvests Wave 3 persisted shot.frameDrift.score automatically
    const check = await tools.dispatch('continuity_check', { film, filmRoot });
    assert.ok(
      check.issues.some((i) => i.shotId === 's2' && /0\.71/.test(i.message)),
      `expected continuity_check to flag shot s2 Wave 3 frameDrift.score=0.71, got ${JSON.stringify(check.issues)}`,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Wave 4 UI wiring: FilmBoard (4A/4C), FilmTabs (4C), SaveSettings/App (4B), CutEditor & CutThumbnail (4B)', async () => {
  const [filmBoard, filmTabs, saveSettings, appJsx, cutEditor, cutThumb] = await Promise.all([
    readFile(new URL('../src/FilmBoard.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/FilmTabs.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/SaveSettings.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/App.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/CutEditor.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/CutThumbnail.jsx', import.meta.url), 'utf8'),
  ]);

  // 4A + 4C in Films
  assert.match(filmBoard, /AnimaticPlayerModal/);
  assert.match(filmBoard, /Play animatic/);
  assert.match(filmBoard, /ContinuityMatrixPanel/);
  assert.match(filmBoard, /view === 'continuity'/);
  for (const tab of ['Story', 'Characters', 'Locations', 'Storyboard', 'Progress', 'Continuity']) {
    assert.ok(filmTabs.includes(`'${tab}'`), `FilmTabs includes ${tab}`);
  }

  // 4B in Settings, App, CutEditor & CutThumbnail
  assert.match(saveSettings, /Brand Kits/);
  assert.match(appJsx, /BrandKitModal/);
  assert.match(cutEditor, /BrandKitModal/);
  assert.match(cutEditor, /MotionPresetModal/);
  assert.match(cutEditor, /Motion preset/);
  assert.match(cutEditor, /Post pack/);
  assert.match(cutThumb, /activeBrand/);
});
