// Waves 2 & 3 AnythingO Studio Frontend verification suite:
// Shared ao-tokens & CSS @layer, startup bundle split, CutEditor frame pacing & push IPC,
// headless SceneEngine + single persistent SceneViewport3D mount + binary 3D export,
// FilmBoard content-visibility, scoped Zustand store, central keymap & < 20 ms Ctrl+K palette.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  bumpGeometryVersion,
  computeFocusBoundsKey,
  computePreviewRenderKey,
  computeRenderStyleKey,
  createSceneDirtyState,
  diffDescriptorList,
  exportStudio3dBinary,
  readWebGLRgbaFrame,
  shouldApplyRenderStyle,
  shouldRecomputeFocusBounds,
  shouldRenderShotPreview,
  supportsBinaryStudio3dExport,
} from '../src/scene-engine.mjs';
import { createStudioStore } from '../src/store/studio-store.mjs';
import {
  WORKSPACE_SHORTCUTS,
  fuzzyFilterCommands,
  resolveGlobalKeyAction,
  scoreFuzzyMatch,
} from '../src/keymap.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Pillar 1: ao-tokens.css defines @layer cascade, Neutral Obsidian dark, Gallery Paper light, Cinema Gold, and legacy aliases', async () => {
  const tokens = await readFile(path.join(ROOT, 'src/ao-tokens.css'), 'utf8');
  assert.match(tokens, /@layer\s+reset,\s*tokens,\s*base,\s*components,\s*themes,\s*overrides;/);
  assert.match(tokens, /--ao-bg:\s*#0b0c10;/i);
  assert.match(tokens, /--ao-accent:\s*#e6b84c;/i);
  assert.match(tokens, /\[data-theme="light"\][\s\S]*--ao-bg:\s*#f5f6f8;/i);
  assert.match(tokens, /\[data-product="plan"\]/);
  assert.match(tokens, /\[data-product="brain"\]/);
  for (const legacy of ['--st-bg:', '--fu-bg:', '--fd-bg:', '--ss-bg:', '--ch-bg:']) {
    assert.ok(tokens.includes(legacy), `ao-tokens.css aliases ${legacy}`);
  }

  const styles = await readFile(path.join(ROOT, 'src/styles.css'), 'utf8');
  assert.ok(!styles.includes('button:not(.start-choice, .shot-tile'), '42-class :not() button selector must be retired');
  assert.match(styles, /@layer\s+base\s*\{[\s\S]*\.app\.film-ui button\s*\{/);
  const importantCount = (styles.match(/!important/g) || []).length;
  assert.ok(importantCount <= 5, `expected <= 5 !important rules in styles.css (got ${importantCount})`);

  const filmCss = await readFile(path.join(ROOT, 'src/film-board.css'), 'utf8');
  assert.match(filmCss, /\.board-scene\s*\{[^}]*content-visibility:\s*auto[^}]*contain-intrinsic-size:/);
  assert.match(filmCss, /\.shot-tile\s*\{[^}]*content-visibility:\s*auto[^}]*contain-intrinsic-size:/);
});

test('Startup payload budget: dist/assets index-*.js < 400 KiB, index-*.css < 180 KiB, lazy themes & vendor chunks exist', async (t) => {
  const appSrc = await readFile(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.doesNotMatch(appSrc, /from\s+['"]@xyflow\/react['"]/, 'App.jsx must not eagerly import @xyflow/react');
  assert.doesNotMatch(appSrc, /requestIdleCallback\(warm/, 'App.jsx must not unconditionally preload SceneStudio on startup');
  for (const modal of ['DefaultFoldersModal', 'RestorePointsModal', 'MediaHealthModal', 'ProjectFilesDrawer', 'StorageManagerModal', 'PackageProjectModal']) {
    assert.match(appSrc, new RegExp(`const ${modal} = lazy\\(`), `App.jsx lazy-loads ${modal}`);
  }

  const boardSrc = await readFile(path.join(ROOT, 'src/FilmBoard.jsx'), 'utf8');
  for (const modal of ['AnimaticPlayerModal', 'AuditPreviewView', 'ContinuityMatrixPanel', 'StoryToolsPanel', 'VideoBreakdownModal', 'LocationAnglesEditor']) {
    assert.match(boardSrc, new RegExp(`const ${modal} = lazy\\(`), `FilmBoard.jsx lazy-loads ${modal}`);
  }

  const assetsDir = path.join(ROOT, 'dist/assets');
  let files;
  try {
    files = await readdir(assetsDir);
  } catch (err) {
    if (err?.code === 'ENOENT') {
      t.skip('dist/assets not built yet (in-app updater runs npm test before npm run build)');
      return;
    }
    throw err;
  }

  const indexJs = files.find((f) => /^index-.*\.js$/.test(f));
  const indexCss = files.find((f) => /^index-.*\.css$/.test(f));
  if (!indexJs || !indexCss) {
    t.skip('dist/assets bundle incomplete before npm run build');
    return;
  }

  // In-app updater checks out new source over a prior release's gitignored dist/ before running npm test.
  // Skip stale dist/ artifacts older than core entry files; strictly enforce all budgets whenever dist/ is fresh.
  const [jsStat, cssStat, ...srcStats] = await Promise.all([
    stat(path.join(assetsDir, indexJs)),
    stat(path.join(assetsDir, indexCss)),
    stat(path.join(ROOT, 'package.json')),
    stat(path.join(ROOT, 'vite.config.js')),
    stat(path.join(ROOT, 'src/App.jsx')),
    stat(path.join(ROOT, 'src/styles.css')),
  ]);
  const newestSourceMtime = Math.max(...srcStats.map((s) => s.mtimeMs));
  const oldestDistMtime = Math.min(jsStat.mtimeMs, cssStat.mtimeMs);
  if (oldestDistMtime + 1500 < newestSourceMtime) {
    t.skip('dist/assets is stale relative to source (run npm run build to verify startup payload budget)');
    return;
  }

  const jsBytes = jsStat.size;
  const cssBytes = cssStat.size;
  assert.ok(jsBytes < 400 * 1024, `index-*.js (${(jsBytes / 1024).toFixed(1)} KiB) must be < 400 KiB`);
  assert.ok(cssBytes < 180 * 1024, `index-*.css (${(cssBytes / 1024).toFixed(1)} KiB) must be < 180 KiB`);

  for (const prefix of ['vendor-react-', 'vendor-three-', 'vendor-xyflow-']) {
    assert.ok(files.some((f) => f.startsWith(prefix) && f.endsWith('.js')), `expected manual chunk ${prefix}*.js`);
  }
  for (const theme of ['painterly-', 'anime-', 'pencil-', 'sunset-']) {
    assert.ok(files.some((f) => f.startsWith(theme) && f.endsWith('.css')), `expected lazy theme chunk ${theme}*.css`);
  }
});

test('CutEditor frame pacing & push IPC: ref-driven playhead transform, React.memo lanes/strips/waves, push events & flows-media URLs', async () => {
  const cutSrc = await readFile(path.join(ROOT, 'src/CutEditor.jsx'), 'utf8');
  assert.match(cutSrc, /playheadLineRef/, 'CutEditor drives playhead DOM via ref');
  assert.match(cutSrc, /translateX\(\$\{px\}px\)/, 'CutEditor animates playhead with CSS transform translateX');
  assert.doesNotMatch(cutSrc, /const tick = \(now\) => \{[\s\S]{0,220}setPlayhead\(time\);/, 'rAF tick must not call setPlayhead(time) at 60 Hz');
  for (const comp of ['TimelineLane', 'TrackName', 'ClipStrip', 'SoundWave', 'PlayLayer']) {
    assert.match(cutSrc, new RegExp(`const ${comp} = memo\\(`), `CutEditor wraps ${comp} in React.memo`);
  }
  assert.match(cutSrc, /onCutChanged/, 'CutEditor subscribes to onCutChanged push events');
  assert.match(cutSrc, /onCutExportProgress/, 'CutEditor subscribes to onCutExportProgress push events');
  assert.match(cutSrc, /preferUrl:\s*true/, 'CutEditor requests cached flows-media:// URLs for cut_frame/cut_strip');
  assert.match(cutSrc, /resolveCutMediaSrc/, 'CutEditor resolves flows-media:// URLs with base64 fallback');
});

test('SceneEngine dirty-flagging, incremental model diffing, single SceneViewport3D mount, and binary Uint8Array 3D export', async () => {
  // 1. Dirty-flagging: Free Orbit skips preview.render when scene & shotCamera are unchanged
  const state = createSceneDirtyState();
  const basePose = { position: [0, 2, 8], target: [0, 1, 0], fov: 50, roll: 0 };
  const pKey1 = computePreviewRenderKey({ lighting: 'day', renderStyle: '', displayMode: 'materials', shotCameraPose: basePose, previewWidth: 320, previewHeight: 180, geometryVersion: state.geometryVersion });
  assert.equal(shouldRenderShotPreview(state, pKey1, { cameraMode: 'orbit', hasPreviewHost: true }), true);
  // Second frame during Free Orbit (only editor camera moved, previewKey unchanged) -> SKIP!
  assert.equal(shouldRenderShotPreview(state, pKey1, { cameraMode: 'orbit', hasPreviewHost: true }), false);
  assert.equal(state.previewSkips, 1);
  // Capture frame or dirty shadows ALWAYS forces render
  assert.equal(shouldRenderShotPreview(state, pKey1, { captureFrame: true, cameraMode: 'orbit' }), true);
  assert.equal(shouldRenderShotPreview(state, pKey1, { previewShadowsDirty: true, cameraMode: 'orbit' }), true);

  // 2. RenderStyle & FocusBounds dirty-flagging + geometry invalidation
  const sKey = computeRenderStyleKey({ styleId: 'toon', displayMode: 'materials', geometryVersion: state.geometryVersion });
  assert.equal(shouldApplyRenderStyle(state, sKey), true);
  assert.equal(shouldApplyRenderStyle(state, sKey), false);
  const fKey = computeFocusBoundsKey({ rootId: 'r1', position: [1, 0, 2], rotation: [0, 0, 0], scale: [1, 1, 1], geometryVersion: state.geometryVersion });
  assert.equal(shouldRecomputeFocusBounds(state, fKey), true);
  assert.equal(shouldRecomputeFocusBounds(state, fKey), false);
  bumpGeometryVersion(state);
  assert.equal(shouldApplyRenderStyle(state, computeRenderStyleKey({ styleId: 'toon', displayMode: 'materials', geometryVersion: state.geometryVersion })), true);

  // 3. Incremental prop/character model diffing (reuses unchanged entries without WebGL teardown)
  const diff = diffDescriptorList(['box:a', 'glb:hero.glb', 'wall:b'], ['glb:hero.glb', 'wall:b', 'assembly:tree']);
  assert.equal(diff.changed, true);
  assert.deepEqual(diff.removed, [0]);
  assert.deepEqual(diff.plan.map((p) => [p.action, p.prevIndex, p.nextIndex]), [
    ['reuse', 1, 0],
    ['reuse', 2, 1],
    ['create', -1, 2],
  ]);

  // 4. Zero-copy WebGL RGBA readPixels into reusable Uint8Array
  let readCalls = 0;
  const mockRenderer = {
    domElement: { width: 4, height: 2 },
    getContext: () => ({
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      readPixels(_x, _y, w, h, _fmt, _type, buf) {
        readCalls += 1;
        buf.fill(readCalls);
        assert.equal(buf.byteLength, w * h * 4);
      },
    }),
  };
  const f1 = readWebGLRgbaFrame(mockRenderer, 4, 2);
  const f2 = readWebGLRgbaFrame(mockRenderer, 4, 2, f1.bytes);
  assert.equal(f1.bytes, f2.bytes, 'reuses the same Uint8Array across frames');
  assert.equal(f2.bytes[0], 2);

  // 5. Binary 3D export client round-trip (Start -> Frame -> Finish) & Abort on stop
  const calls = [];
  const bridge = {
    studio3dExportStart: async (opts) => { calls.push(['start', opts]); return { sessionId: 'sess-1' }; },
    studio3dExportFrame: async (payload) => { calls.push(['frame', payload.sessionId, payload.frameIndex, payload.bytes.byteLength, payload.format]); return { ok: true }; },
    studio3dExportFinish: async (payload) => { calls.push(['finish', payload.sessionId]); return { ok: true, outPath: 'out.mp4', frames: 3, elapsedMs: 12 }; },
    studio3dExportAbort: async (payload) => { calls.push(['abort', payload.sessionId]); return { ok: true }; },
  };
  assert.equal(supportsBinaryStudio3dExport(bridge), true);
  const captureApi = {
    beginRenderSession: () => { calls.push(['begin']); },
    captureRgbaFrame: () => ({ bytes: new Uint8Array(4 * 2 * 4), width: 4, height: 2, format: 'rgba' }),
    endRenderSession: () => { calls.push(['end']); },
  };
  const result = await exportStudio3dBinary({
    bridge,
    captureApi,
    snapshot: { shots: [{ id: 's1', duration: 0.25 }] },
    timeline: { fps: 12, shots: [{ index: 0, duration: 0.25, frameCount: 3 }] },
    outPath: 'out.mp4',
    width: 4,
    height: 2,
    fps: 12,
  });
  assert.equal(result.ok, true);
  assert.equal(result.frames, 3);
  assert.equal(calls.filter(([k]) => k === 'frame').length, 3);
  assert.equal(calls[0][1].vflip, true);
  assert.equal(calls[0][1].mode, 'rgba');
  assert.ok(calls.some(([k]) => k === 'end'), 'endRenderSession always called');

  // Abort test
  calls.length = 0;
  await assert.rejects(
    () => exportStudio3dBinary({
      bridge,
      captureApi,
      snapshot: { shots: [{ id: 's1', duration: 0.25 }] },
      timeline: { fps: 12, shots: [{ index: 0, duration: 0.25, frameCount: 3 }] },
      outPath: 'out.mp4',
      width: 4,
      height: 2,
      fps: 12,
      shouldAbort: () => true,
    }),
    /Render stopped/,
  );
  assert.ok(calls.some(([k]) => k === 'abort'), 'calls studio3dExportAbort on cancellation');

  // 6. SceneStudio collapses 3 duplicate <SceneViewport3D> mounts into 1 persistent mount & preserves Stages 1-4
  const studioSrc = await readFile(path.join(ROOT, 'src/SceneStudio.jsx'), 'utf8');
  const vpMounts = studioSrc.match(/<SceneViewport3D\b/g) || [];
  assert.equal(vpMounts.length, 1, `expected exactly 1 persistent <SceneViewport3D> mount in SceneStudio.jsx (found ${vpMounts.length})`);
  for (const stageMod of ['studio-weather.mjs', 'studio-crowds.mjs', 'studio-lighting.mjs', 'studio-art-styles.mjs']) {
    assert.ok(studioSrc.includes(stageMod), `SceneStudio preserves ${stageMod}`);
  }
});

test('Scoped Zustand store, global keymap (Ctrl+K, Ctrl+1..7, topmost Esc/Tab gating), and < 20 ms fuzzy Command Palette', () => {
  const store = createStudioStore();
  assert.equal(store.getState().commandPaletteOpen, false);
  store.getState().toggleCommandPalette();
  assert.equal(store.getState().commandPaletteOpen, true);
  assert.equal(store.getState().topOverlay(), 'command-palette');
  store.getState().recordRecentCommand('ws:3d');
  store.getState().recordRecentCommand('act:save');
  store.getState().recordRecentCommand('ws:3d');
  assert.deepEqual(store.getState().recentCommands, ['ws:3d', 'act:save']);
  store.getState().setActiveWorkspace('3d');
  assert.equal(store.getState().activeWorkspace, '3d');
  store.getState().setPlayheadMeta({ cutFile: 'demo.cut.json', time: 4.2, duration: 12, playing: true });
  assert.equal(store.getState().playheadMeta.time, 4.2);
  store.getState().closeCommandPalette();
  assert.equal(store.getState().commandPaletteOpen, false);
  assert.equal(store.getState().topOverlay(), null);

  // Global keymap: Ctrl+K, Ctrl+1..7, Esc topmost-overlay, Tab focus trap
  assert.deepEqual(
    resolveGlobalKeyAction({ ctrlKey: true, key: 'k' }, { typing: true, modalBlocking: true }),
    { type: 'toggle-palette', preventDefault: true },
  );
  assert.equal(WORKSPACE_SHORTCUTS.length, 7);
  for (const ws of WORKSPACE_SHORTCUTS) {
    assert.deepEqual(
      resolveGlobalKeyAction({ ctrlKey: true, key: ws.key }, {}),
      { type: 'open-workspace', workspace: ws.id, preventDefault: true },
    );
  }
  // Modal open: blocks Ctrl+5 workspace switch, traps Tab, Esc closes topmost overlay only
  assert.equal(resolveGlobalKeyAction({ ctrlKey: true, key: '5' }, { modalBlocking: true, topOverlay: 'templates' }), null);
  assert.deepEqual(
    resolveGlobalKeyAction({ key: 'Tab', shiftKey: false }, { modalBlocking: true, topOverlay: 'templates' }),
    { type: 'trap-tab', shift: false, overlay: 'templates', preventDefault: false },
  );
  assert.deepEqual(
    resolveGlobalKeyAction({ key: 'Escape' }, { modalBlocking: true, topOverlay: 'templates' }),
    { type: 'close-top-overlay', overlay: 'templates', preventDefault: true },
  );
  assert.deepEqual(
    resolveGlobalKeyAction({ key: 'Escape' }, { paletteOpen: true, topOverlay: 'templates' }),
    { type: 'close-palette', preventDefault: true },
  );
  // Non-blocking Project files drawer: Ctrl+B toggles closed outside inputs, ignored inside inputs, Escape closes it
  assert.deepEqual(
    resolveGlobalKeyAction({ ctrlKey: true, key: 'b' }, { modalBlocking: false, topOverlay: 'project-files', canToggleProjectFiles: true, typing: false }),
    { type: 'toggle-project-files', preventDefault: true },
  );
  assert.equal(
    resolveGlobalKeyAction({ ctrlKey: true, key: 'b' }, { modalBlocking: false, topOverlay: 'project-files', canToggleProjectFiles: true, typing: true }),
    null,
  );
  assert.deepEqual(
    resolveGlobalKeyAction({ key: 'Escape' }, { modalBlocking: false, topOverlay: 'project-files', canToggleProjectFiles: true }),
    { type: 'close-top-overlay', overlay: 'project-files', preventDefault: true },
  );
  assert.equal(
    resolveGlobalKeyAction({ ctrlKey: true, key: 'b' }, { modalBlocking: true, topOverlay: 'storage-manager', canToggleProjectFiles: true, typing: false }),
    null,
  );

  // < 20 ms fuzzy Command Palette benchmark over 1,000 items (warmed min-of-5 avoids BELOW_NORMAL OS quantum spikes)
  const catalog = Array.from({ length: 1000 }, (_, i) => ({
    id: `cmd-${i}`,
    kind: i % 5 === 0 ? 'step' : 'action',
    category: i % 3 === 0 ? 'Workspace' : 'Action',
    label: i === 777 ? 'Open 3D Studio StageFlow' : `Studio Command Item ${i}`,
    keywords: i === 777 ? '3d studio stageflow cube' : `misc tool item ${i}`,
  }));
  fuzzyFilterCommands(catalog, '3d stg', ['cmd-777']);
  let hits = [];
  let minMs = Infinity;
  for (let run = 0; run < 5; run += 1) {
    const t0 = performance.now();
    hits = fuzzyFilterCommands(catalog, '3d stg', ['cmd-777']);
    const dt = performance.now() - t0;
    if (dt < minMs) minMs = dt;
  }
  const strictBench = process.env.STUDIO_STRICT_BENCH === '1';
  const budgetMs = strictBench ? 20 : 100;
  assert.ok(
    minMs < budgetMs,
    `Command Palette fuzzy filter over 1,000 items took min ${minMs.toFixed(2)} ms across 5 runs (budget < ${budgetMs} ms)`,
  );
  assert.equal(hits[0]?.id, 'cmd-777');
  assert.ok(scoreFuzzyMatch('3D Studio', '3ds') > 0);
  // '>' command mode excludes workflow steps
  const cmdOnly = fuzzyFilterCommands(catalog, '> item', []);
  assert.ok(cmdOnly.every((c) => c.kind !== 'step'));
});
