import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { buildAnimaticTimeline } from '../src/animatic.mjs';
import { buildMotionPresetHtml, presetCanvasSize } from '../src/motion-presets.mjs';
import { pageProblems } from '../src/motion-short.mjs';
import { buildContinuityMatrix, analyzeContinuityIssues, resolveVariantSheetPath } from '../src/continuity-matrix.mjs';
import { createWave4Tools, validateMotionPresetHtml, WAVE4_TOOL_NAMES, WAVE4_REQUIRED_PACKAGED_SRC } from '../electron/wave4-tools.mjs';

const ENGINES = {
  buildAnimaticTimeline,
  buildMotionPresetHtml,
  presetCanvasSize,
  pageProblems,
  buildContinuityMatrix,
  analyzeContinuityIssues,
  resolveVariantSheetPath,
};

// 1x1 transparent PNG bytes
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

const sampleFilm = (root) => ({
  name: 'Harbor Dawn',
  root,
  shape: 'wide',
  cast: [
    { name: 'Ana', wardrobe: 'yellow raincoat', image: '02-cast/ana.png' },
  ],
  objects: [
    { name: 'Lantern', look: 'brass oil lantern' },
  ],
  scenes: [
    { scene: '1', title: 'Dock Arrival', setting: { light: 'dawn mist' } },
    {
      scene: '2',
      title: 'Lighthouse Interior',
      setting: { light: 'warm tungsten' },
      continuity: { cast: { Ana: { outfit: 'dry wool sweater' } } },
    },
  ],
  shots: [
    {
      id: 'shot-1-1',
      number: '1.1',
      scene: '1',
      title: 'Empty dock',
      action: 'Fog rolls across wooden planks.',
      duration: 4,
      start: path.join(root, '03-stills', '1.1.png'),
      propsEnd: 'Lantern is lit',
      lines: [{ speaker: 'Ana', line: 'The boat is late.' }],
    },
    {
      id: 'shot-1-2',
      number: '1.2',
      scene: '1',
      title: 'Close on lantern',
      action: 'Ana lifts the lantern.',
      duration: 3,
      propsStart: 'Lantern is unlit',
    },
    {
      id: 'shot-2-1',
      number: '2.1',
      scene: '2',
      title: 'Inside lighthouse',
      action: 'Ana climbs the stairs.',
      duration: 5,
    },
  ],
});

test('4A export_animatic writes offline zero-network HTML with embedded stills and import_review persists marks to flows-board.json', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'w4-animatic-'));
  try {
    const filmRoot = path.join(dir, 'film');
    await mkdir(path.join(filmRoot, '03-stills'), { recursive: true });
    await writeFile(path.join(filmRoot, '03-stills', '1.1.png'), TINY_PNG);
    const film = sampleFilm(filmRoot);

    const tools = createWave4Tools({ brandDir: path.join(dir, 'brands'), engines: ENGINES });
    const exported = await tools.dispatch('export_animatic', { film, filmRoot });
    assert.equal(exported.ok, true);
    assert.ok(existsSync(exported.file));
    assert.equal(exported.shotCount, 3);
    assert.equal(exported.embeddedFrames, 1);

    const html = await readFile(exported.file, 'utf8');
    assert.match(html, /default-src 'none'/i);
    assert.match(html, /data:image\/png;base64,/);
    assert.match(html, /Harbor Dawn/);

    // Reject UNC output paths
    await assert.rejects(
      () => tools.dispatch('export_animatic', { film, filmRoot, outputPath: '\\\\server\\share\\reel.html' }),
      /network|UNC/i,
    );

    // Import client .review.json and persist to flows-board.json
    const reviewFile = path.join(dir, 'harbor-dawn.review.json');
    await writeFile(reviewFile, JSON.stringify({
      version: 1,
      filmName: 'Harbor Dawn',
      reviewer: 'Client A',
      shots: [
        { shotId: 'shot-1-1', status: 'approve', note: 'Love the mood' },
        { shotId: 'shot-1-2', status: 'remake', note: 'Keep lantern lit' },
      ],
    }));

    const imported = await tools.dispatch('import_review', { film, filmRoot, reviewPath: reviewFile });
    assert.equal(imported.ok, true);
    assert.equal(imported.appliedCount, 2);
    assert.equal(imported.persisted, true);
    assert.equal(imported.notesPatch['shot-1-1'].mark, 'OK');
    assert.equal(imported.notesPatch['shot-1-2'].mark, 'REDO');
    assert.equal(imported.remakeList.length, 1);

    const savedBoard = JSON.parse(await readFile(path.join(filmRoot, 'flows-board.json'), 'utf8'));
    assert.equal(savedBoard.shots['shot-1-1'].mark, 'OK');
    assert.match(savedBoard.shots['shot-1-1'].note, /Client A: Love the mood/);
    assert.equal(savedBoard.shots['shot-1-2'].mark, 'REDO');

    await assert.rejects(
      () => tools.dispatch('import_review', { film, filmRoot, reviewPath: '\\\\server\\share\\bad.review.json' }),
      /network|UNC/i,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('4B brand kit CRUD, add_motion_preset with pageProblems validation, and export_post_pack bundling', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'w4-brand-'));
  try {
    const tools = createWave4Tools({ brandDir: path.join(dir, 'brands'), engines: ENGINES });

    // Brand CRUD
    const created = await tools.dispatch('save_brand_kit', {
      brand: {
        name: 'North Star Media',
        handle: '@northstar',
        palette: { primary: '#E6B84C', background: '#0E1015', text: '#FFFFFF', accent: '#4FA3FF' },
      },
    });
    assert.equal(created.ok, true);
    assert.equal(created.brand.name, 'North Star Media');
    assert.ok(existsSync(path.join(dir, 'brands', 'brands.json')), 'persists brands.json directly inside brandDir');

    const activated = await tools.dispatch('set_active_brand_kit', { id: created.brand.id });
    assert.equal(activated.ok, true);
    assert.equal(activated.activeId, created.brand.id);

    const listed = await tools.dispatch('list_brand_kits');
    assert.equal(listed.ok, true);
    assert.equal(listed.brands.length, 1);
    assert.equal(listed.activeId, created.brand.id);

    // Motion preset generation + pageProblems validation + atomic write
    const motionDir = path.join(dir, 'motion');
    const added = await tools.dispatch('add_motion_preset', {
      presetId: 'lower-third',
      format: 'wide',
      title: 'Ana Rivera',
      subtitle: 'Harbor Master',
      outputDir: motionDir,
    });
    assert.equal(added.ok, true);
    assert.ok(existsSync(added.file));
    assert.equal(added.width, 1920);
    assert.equal(added.height, 1080);
    const presetHtml = await readFile(added.file, 'utf8');
    assert.deepEqual(pageProblems(presetHtml), []);
    assert.deepEqual(validateMotionPresetHtml(presetHtml), []);

    // Reject unsafe custom HTML with network call
    await assert.rejects(
      () => tools.dispatch('add_motion_preset', {
        presetId: 'hook-title',
        html: '<canvas></canvas><script>window.DUR=3;window.seek=()=>{};fetch("https://evil.test")</script>',
        outputDir: motionDir,
      }),
      /network|must not/i,
    );

    // Export Post Pack
    const fakeVideo = path.join(dir, 'final.mp4');
    const fakeThumb = path.join(dir, 'thumb.png');
    const fakeSrt = path.join(dir, 'subs.srt');
    await writeFile(fakeVideo, Buffer.from('FAKE_MP4'));
    await writeFile(fakeThumb, TINY_PNG);
    await writeFile(fakeSrt, '1\n00:00:00,000 --> 00:00:02,000\nHello\n');

    const pack = await tools.dispatch('export_post_pack', {
      outputDir: path.join(dir, 'exports'),
      packName: 'Harbor Dawn Launch',
      videoPath: fakeVideo,
      thumbnailPath: fakeThumb,
      captionsSrtPath: fakeSrt,
      captionText: 'Watch the harbor at dawn.',
      title: 'Harbor Dawn',
      hashtags: ['#shortfilm', '#indie'],
    });
    assert.equal(pack.ok, true);
    assert.ok(existsSync(pack.manifestFile));
    assert.ok(existsSync(path.join(pack.folder, 'captions.txt')));
    assert.equal(pack.files.length, 4); // video + thumb + srt + captions.txt
    const manifest = JSON.parse(await readFile(pack.manifestFile, 'utf8'));
    assert.equal(manifest.title, 'Harbor Dawn');
    assert.equal(manifest.brand?.name, 'North Star Media');

    // Delete brand kit
    const deleted = await tools.dispatch('delete_brand_kit', { id: created.brand.id });
    assert.equal(deleted.ok, true);
    assert.equal(deleted.brands.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('4C continuity_check scans 02-cast sheets + detects drift/prop gaps and send_to_remake persists REDO marks', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'w4-continuity-'));
  try {
    const filmRoot = path.join(dir, 'film');
    await mkdir(path.join(filmRoot, '02-cast'), { recursive: true });
    // Only bible sheet exists; ana-scene-2.png is missing!
    await writeFile(path.join(filmRoot, '02-cast', 'ana.png'), TINY_PNG);
    const film = sampleFilm(filmRoot);

    const tools = createWave4Tools({ brandDir: path.join(dir, 'brands'), engines: ENGINES });
    const report = await tools.dispatch('continuity_check', {
      film,
      filmRoot,
      ssimByShot: { 'shot-2-1': 0.71 },
    });
    assert.equal(report.ok, true);
    assert.ok(report.issues.some((i) => i.kind === 'missing-variant-sheet'), 'detects missing variant sheet even when bible sheet exists');
    assert.ok(report.issues.some((i) => i.kind === 'drift-critical'), 'detects SSIM drift below critical threshold');
    assert.ok(report.issues.some((i) => i.kind === 'prop-mismatch'), 'detects lit->unlit lantern carry-over mismatch');

    const sent = await tools.dispatch('send_to_remake', {
      film,
      filmRoot,
      actions: report.remakeActions,
    });
    assert.equal(sent.ok, true);
    assert.equal(sent.updatedCount, 1); // shot-2-1 critical drift remake
    assert.equal(sent.variantActions.length, 1); // make-variant-sheet for Ana Scene 2
    assert.equal(sent.persisted, true);

    const savedBoard = JSON.parse(await readFile(path.join(filmRoot, 'flows-board.json'), 'utf8'));
    assert.equal(savedBoard.shots['shot-2-1'].mark, 'REDO');
    assert.match(savedBoard.shots['shot-2-1'].note, /drifted/i);

    assert.ok(WAVE4_TOOL_NAMES.includes('export_animatic'));
    assert.ok(WAVE4_TOOL_NAMES.includes('send_to_remake'));
    assert.ok(WAVE4_REQUIRED_PACKAGED_SRC.includes('src/motion-presets.mjs'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ContinuityMatrixPanel QA polish (#114) and wave4-flagship.css 5-theme & select invariants', async () => {
  const [panelSrc, cssSrc] = await Promise.all([
    readFile(new URL('../src/ContinuityMatrixPanel.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/wave4-flagship.css', import.meta.url), 'utf8'),
  ]);

  // #114 QA polish: setLocalOverrides must run AFTER await onUpdateSceneContinuity succeeds (no stale optimistic state on save failure)
  const saveFn = panelSrc.match(/const handleSaveOverride[\s\S]*?\n  \};/);
  assert.ok(saveFn, 'handleSaveOverride exists');
  const awaitIdx = saveFn[0].indexOf('await onUpdateSceneContinuity');
  const setIdx = saveFn[0].indexOf('setLocalOverrides');
  assert.ok(awaitIdx > -1 && setIdx > awaitIdx, 'setLocalOverrides runs only after await onUpdateSceneContinuity resolves');

  // CSS invariants: covers all 4 surfaces, all 5 styles, bounded modal height, no --st-bg override, no background shorthand on select
  for (const selector of ['.w4-animatic', '.w4-brand-kit', '.w4-motion-presets', '.w4-continuity']) {
    assert.ok(cssSrc.includes(selector), `wave4-flagship.css styles ${selector}`);
  }
  for (const styleId of ['painterly', 'classic', 'anime', 'pencil', 'sunset']) {
    assert.ok(cssSrc.includes(`data-style="${styleId}"`), `wave4-flagship.css themes data-style="${styleId}"`);
  }
  const cssNoComments = cssSrc.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(cssNoComments, /max-height:\s*calc\(100vh\s*-/);
  assert.doesNotMatch(cssNoComments, /--st-bg\s*:/, 'must not override --st-bg');

  // Parse rule blocks and ensure no rule whose selector matches `select` uses `background:` shorthand
  const blocks = cssNoComments.matchAll(/([^{}]+)\{([^{}]+)\}/g);
  for (const [, sel, body] of blocks) {
    if (/\bselect\b/i.test(sel)) {
      assert.doesNotMatch(body, /(?:^|;)\s*background\s*:/i, `selector "${sel.trim()}" must use background-color, not background shorthand`);
    }
  }
});
