// 3D Studio speed & responsiveness: keep WebGL alive across tab switches, render on demand when idle,
// preload heavy workspace chunks, and avoid re-stringifying the scene plan on every playback tick.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const viewport = await readFile(new URL('../src/SceneViewport3D.jsx', import.meta.url), 'utf8');
const studio = await readFile(new URL('../src/SceneStudio.jsx', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('SceneViewport3D keeps its WebGL renderers alive when active toggles instead of rebuilding on every tab switch', () => {
  const deps = viewport.match(/\[\s*propModels\s*,\s*characterModels[^\]]*\]/);
  assert.ok(deps, 'WebGL setup effect lists model dependencies');
  assert.ok(!/\bactive\b/.test(deps[0]), `WebGL setup effect must not depend on active (${deps[0]})`);
});

test('SceneViewport3D renders on demand instead of calling requestAnimationFrame unconditionally every frame', () => {
  assert.doesNotMatch(viewport, /id = requestAnimationFrame\(render\);/);
  assert.match(viewport, /scheduleRender|scheduleFrame|requestDraw/);
});

test('App.jsx preloads workspace chunks on hover/focus and shows a workspace loading fallback', () => {
  assert.match(app, /preloadTab/);
  assert.match(app, /onPointerEnter=/);
  assert.match(app, /workspace-loading/);
});

test('SceneStudio memoizes plan serialization instead of calling JSON.stringify(plan) inline on every tick', () => {
  assert.match(studio, /useMemo\(\(\) => JSON\.stringify\(plan\), \[plan\]\)/);
});
