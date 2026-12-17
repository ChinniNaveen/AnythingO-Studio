import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  STANDALONE_SCENE_STORAGE,
  STANDALONE_SCENE_BASELINE,
  sceneStorageKeys,
  persistLastProject,
  restoreLastProject,
  clearSceneStorage,
} from '../src/scene-project-scope.mjs';
import { changeSceneCamera, changeSceneProp } from '../electron/scene-commands.mjs';

const root = resolve(import.meta.dirname, '..');

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    has: (key) => map.has(key),
    size: () => map.size,
  };
}

const EMPTY_PROJECT = {
  file: '',
  name: '',
  purpose: '',
  created: '',
  film: '',
  scenes: [],
  edits: [],
  missing: [],
};

test('persistLastProject and restoreLastProject survive restarts independent of auto-save', () => {
  const storage = makeMemoryStorage();
  const key = 'flows-open-project';

  // Absent key returns emptyProject
  assert.deepEqual(restoreLastProject(storage, key, EMPTY_PROJECT), EMPTY_PROJECT);

  // Project with file persists and restores cleanly even when auto-save is off
  const harbour = {
    file: 'D:/Projects/Harbour Film/Harbour Film.anythingo',
    name: 'Harbour Film',
    purpose: 'Feature rough blockout',
    created: '2026-11-23T10:00:00.000Z',
    film: 'Harbour.films',
    scenes: [{ name: 'Scene 1', file: 'scenes/s1.scene', data: { title: 'S1' } }],
    edits: [{ name: 'Cut 1', file: 'edits/c1.cut', data: { name: 'Cut 1' } }],
    missing: [{ key: 'workflows', name: 'Old', file: 'old.flow' }],
  };
  persistLastProject(storage, key, harbour);
  assert.equal(storage.has(key), true);

  const stored = JSON.parse(storage.getItem(key));
  assert.deepEqual(Object.keys(stored).sort(), ['created', 'edits', 'file', 'film', 'name', 'purpose', 'scenes']);

  const restored = restoreLastProject(storage, key, EMPTY_PROJECT);
  assert.equal(restored.file, harbour.file);
  assert.equal(restored.name, 'Harbour Film');
  assert.equal(restored.purpose, 'Feature rough blockout');
  assert.equal(restored.film, 'Harbour.films');
  assert.deepEqual(restored.scenes, harbour.scenes);
  assert.deepEqual(restored.edits, harbour.edits);
  assert.deepEqual(restored.missing, []);

  // Film-only project (no .anythingo file yet) also persists and restores
  persistLastProject(storage, key, { ...EMPTY_PROJECT, name: 'Dockside', film: 'D:/Films/Dockside/Dockside.films' });
  const restoredFilm = restoreLastProject(storage, key, EMPTY_PROJECT);
  assert.equal(restoredFilm.file, '');
  assert.equal(restoredFilm.film, 'D:/Films/Dockside/Dockside.films');
  assert.equal(restoredFilm.name, 'Dockside');

  // Empty project clears stored key
  persistLastProject(storage, key, EMPTY_PROJECT);
  assert.equal(storage.has(key), false);
  assert.deepEqual(restoreLastProject(storage, key, EMPTY_PROJECT), EMPTY_PROJECT);
});

test('restoreLastProject ignores corrupt, non-object, or empty-reference storage entries safely', () => {
  const key = 'flows-open-project';
  assert.deepEqual(restoreLastProject(makeMemoryStorage({ [key]: 'not-json{' }), key, EMPTY_PROJECT), EMPTY_PROJECT);
  assert.deepEqual(restoreLastProject(makeMemoryStorage({ [key]: '["array"]' }), key, EMPTY_PROJECT), EMPTY_PROJECT);
  assert.deepEqual(restoreLastProject(makeMemoryStorage({ [key]: 'null' }), key, EMPTY_PROJECT), EMPTY_PROJECT);
  assert.deepEqual(
    restoreLastProject(makeMemoryStorage({ [key]: JSON.stringify({ file: '   ', film: '' }) }), key, EMPTY_PROJECT),
    EMPTY_PROJECT
  );
});

test('clearSceneStorage removes both storage and baseline keys only for the target scope', () => {
  const standalone = sceneStorageKeys('');
  assert.equal(standalone.storage, STANDALONE_SCENE_STORAGE);
  assert.equal(standalone.baseline, STANDALONE_SCENE_BASELINE);
  assert.equal(standalone.scoped, false);
  assert.equal(standalone.scope, '');

  const projectKeys = sceneStorageKeys('D:\\Projects\\Harbour Film\\');
  const storage = makeMemoryStorage({
    [standalone.storage]: '{"title":"Standalone draft"}',
    [standalone.baseline]: '{"title":"Standalone saved"}',
    [projectKeys.storage]: '{"title":"Project draft"}',
    [projectKeys.baseline]: '{"title":"Project saved"}',
  });

  clearSceneStorage(storage, 'D:\\Projects\\Harbour Film\\');
  assert.equal(storage.has(projectKeys.storage), false);
  assert.equal(storage.has(projectKeys.baseline), false);
  assert.equal(storage.has(standalone.storage), true);
  assert.equal(storage.has(standalone.baseline), true);

  clearSceneStorage(storage, '');
  assert.equal(storage.has(standalone.storage), false);
  assert.equal(storage.has(standalone.baseline), false);
});

test('App.jsx restores and validates active project independent of auto-save and avoids resetting on null IPC', () => {
  const appSrc = readFileSync(join(root, 'src', 'App.jsx'), 'utf8');

  const loadIdx = appSrc.indexOf('function loadSession()');
  const loadBlock = appSrc.slice(loadIdx, appSrc.indexOf('function Editor()'));
  assert.match(loadBlock, /restoreLastProject\([^,]+,\s*PROJECT_KEY,\s*EMPTY_PROJECT\)/);
  assert.match(loadBlock, /return\s*\{\s*\.\.\.saved,\s*savedSignature:\s*undefined,\s*tabs:\s*\[tab\],\s*activeId:\s*tab\.id,\s*project/);

  assert.match(appSrc, /useEffect\(\(\)\s*=>\s*\{\s*persistLastProject\(localStorage,\s*PROJECT_KEY,\s*project\);\s*\},\s*\[project\]\)/);
  assert.match(appSrc, /desktop\.projectOpenPath\(savedFile\)/);
  assert.match(appSrc, /if\s*\(opened\s*===\s*null\s*\|\|\s*opened\s*===\s*undefined\)\s*return;/);
  assert.match(appSrc, /opened\?\.missing\s*===\s*true/);
  assert.match(appSrc, /setOpenedScenePlan\(\{\s*newScene:\s*true,\s*id:\s*Date\.now\(\)\s*\}\)/);
});

test('SceneStudio.jsx implements startEmptyScene, dirty new-scene prompt, recovery banner, and 3D viewport callbacks', () => {
  const studioSrc = readFileSync(join(root, 'src', 'SceneStudio.jsx'), 'utf8');

  assert.match(studioSrc, /clearSceneStorage\(localStorage,\s*projectHome\)/);
  assert.match(studioSrc, /const startEmptyScene = \(\{\s*clearStorage = true\s*\} = \{\}\) =>/);
  assert.match(studioSrc, /const switchFromSample = \(copy\) => \{\s*if \(!copy\) \{\s*startEmptyScene\(\{\s*clearStorage: true\s*\}\);\s*return;\s*\}/);
  assert.match(studioSrc, /settleBeforeOpen\('starting a new scene'\)/);
  assert.match(studioSrc, /recoveredDraftTitle/);
  assert.match(studioSrc, /<div className="ss-recovery-banner" role="status">/);
  assert.match(studioSrc, /Restored standalone draft:/);
  assert.match(studioSrc, /Start empty scene/);

  assert.match(studioSrc, /const transformProp = \(index, patch\) =>/);
  assert.match(studioSrc, /const updateCameraFromView = \(cameraId, pose\) =>/);

  const viewportMatches = studioSrc.match(/<SceneViewport3D\s+[^>]*>/g) || [];
  assert.ok(viewportMatches.length >= 1 && viewportMatches.length <= 3, `Expected 1..3 SceneViewport3D mounts, got ${viewportMatches.length}`);
  for (const tag of viewportMatches) {
    assert.match(tag, /\bonTransformProp=\{transformProp\}/);
    assert.match(tag, /\bonUpdateCamera=\{updateCameraFromView\}/);
    assert.match(tag, /\bonDeleteProp=\{deleteProp\}/);
    assert.match(tag, /\bonToggleHideProp=\{toggleHideProp\}/);
  }
});

test('changeSceneProp and changeSceneCamera enforce lock guards and update transforms cleanly', () => {
  const basePlan = {
    id: 'scene-1',
    title: 'Scene 1',
    props: [
      { id: 'p1', kind: 'box', name: 'Crate', x: 0, y: 0, elevation: 0 },
      { id: 'p2', kind: 'box', name: 'Locked Crate', x: 1, y: 1, elevation: 0, locked: true },
    ],
    cameras: [
      { id: 'c1', name: 'Cam 1', position: [6, 4, 8], target: [0, 1, 0], fov: 45, near: 0.1, far: 1000 },
      { id: 'c2', name: 'Locked Cam', position: [3, 3, 3], target: [0, 0, 0], fov: 45, near: 0.1, far: 1000, locked: true },
    ],
    shots: [{ id: 's1', title: 'Shot 1', duration: 3, cameraId: 'c1' }],
  };

  const moved = changeSceneProp(basePlan, 0, {
    x: 2.5,
    y: -1.5,
    elevation: 1.25,
    rotation: [0, 45, 0],
    scale: [1.5, 1.5, 1.5],
  });
  assert.equal(moved.props[0].x, 2.5);
  assert.equal(moved.props[0].y, -1.5);
  assert.equal(moved.props[0].elevation, 1.25);
  assert.deepEqual(moved.props[0].rotation, [0, 45, 0]);
  assert.deepEqual(moved.props[0].scale, [1.5, 1.5, 1.5]);
  assert.throws(() => changeSceneProp(basePlan, 1, { x: 4 }), /Unlock this object/);

  const camUpdated = changeSceneCamera(basePlan, 'c1', {
    position: [9, 6, 11],
    target: [1, 1.5, -2],
    fov: 38,
  });
  assert.deepEqual(camUpdated.cameras[0].position, [9, 6, 11]);
  assert.deepEqual(camUpdated.cameras[0].target, [1, 1.5, -2]);
  assert.equal(camUpdated.cameras[0].fov, 38);
  assert.throws(() => changeSceneCamera(basePlan, 'c2', { position: [1, 2, 3] }), /Unlock this camera/);
});
