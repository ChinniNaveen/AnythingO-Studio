import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  normalizeProjectScope,
  sceneStorageKeys,
  isPathInsideScope,
  makeProjectEmptyPlan,
  nextSelectionAfterDelete,
} from '../src/scene-project-scope.mjs';

const root = resolve(import.meta.dirname, '..');

test('sceneStorageKeys isolates every open project from global standalone draft storage', () => {
  const standalone = sceneStorageKeys('');
  assert.equal(standalone.scoped, false);
  assert.equal(standalone.storage, 'anythingoflow-scene-plan');
  assert.equal(standalone.baseline, 'anythingoflow-scene-file-baseline');

  const a = sceneStorageKeys('D:\\Projects\\Alpha\\');
  const aSlash = sceneStorageKeys('d:/projects/alpha');
  const b = sceneStorageKeys('D:/Projects/Beta');

  assert.equal(a.scoped, true);
  assert.equal(a.storage, aSlash.storage);
  assert.equal(a.baseline, aSlash.baseline);
  assert.notEqual(a.storage, standalone.storage);
  assert.notEqual(a.storage, b.storage);
  assert.notEqual(a.baseline, b.baseline);
});

test('normalizeProjectScope & isPathInsideScope check boundaries safely on Windows and POSIX paths', () => {
  assert.equal(normalizeProjectScope('  D:\\Films\\Harbour\\  '), 'd:/films/harbour');
  assert.equal(isPathInsideScope('D:\\Films\\Harbour\\3d-scenes\\s1.scene', 'd:/films/harbour'), true);
  assert.equal(isPathInsideScope('D:\\Films\\Harbour', 'D:\\Films\\Harbour\\'), true);
  assert.equal(isPathInsideScope('D:\\Films\\Harbour Two\\s1.scene', 'D:\\Films\\Harbour'), false);
  assert.equal(isPathInsideScope('', 'D:\\Films\\Harbour'), false);
});

test('makeProjectEmptyPlan names the empty 3D scene after the open project', () => {
  const empty = () => ({ id: 'id-1', title: 'Untitled scene', props: [], shots: [{ id: 's1' }] });
  assert.equal(makeProjectEmptyPlan('Harbour Watch', empty).title, 'Harbour Watch — 3D Scene');
  assert.equal(makeProjectEmptyPlan('', empty).title, 'Untitled scene');
});

test('nextSelectionAfterDelete updates selected prop index accurately', () => {
  assert.equal(nextSelectionAfterDelete(null, 0, 2), null);
  assert.equal(nextSelectionAfterDelete(1, 1, 2), null);
  assert.equal(nextSelectionAfterDelete(2, 1, 2), 1);
  assert.equal(nextSelectionAfterDelete(0, 2, 2), 0);
  assert.equal(nextSelectionAfterDelete(0, 0, 0), null);
});

test('App.jsx project pill tooltip never says Untitled project when a project or film is open, and loadProject keeps clean dot until edited', () => {
  const appSrc = readFileSync(join(root, 'src', 'App.jsx'), 'utf8');
  const studioSrc = readFileSync(join(root, 'src', 'SceneStudio.jsx'), 'utf8');
  assert.doesNotMatch(
    appSrc,
    /title=\{project\.file \|\| 'Untitled project — click for project actions'\}/,
    'project-pill title must consider projectHome and project.name before falling back to Untitled project'
  );
  assert.match(appSrc, /projectHome=\{projectHome\}/);
  assert.match(appSrc, /projectName=\{project\.name\}/);
  assert.match(studioSrc, /projectDefaultScene/);

  const loadIdx = appSrc.indexOf('const loadProject = (opened) =>');
  const loadBlock = appSrc.slice(loadIdx, loadIdx + 700);
  const noFileBranch = loadBlock.slice(0, loadBlock.indexOf('const read = readProject'));
  assert.ok(!/setProjectChanged\(true\)/.test(noFileBranch), 'opening a film without .anythingo must not mark the project dirty immediately');
});

test('Electron main/preload expose project-default-scene and clear stale filmSelection on project switch', async () => {
  const { readAllMainSources } = await import('./helpers/temp-dir.mjs');
  const mainSrc = readAllMainSources(root);
  const preloadSrc = readFileSync(join(root, 'electron', 'preload.cjs'), 'utf8');
  assert.match(mainSrc, /ipcMain\.handle\('project-default-scene'/);
  assert.match(preloadSrc, /projectDefaultScene:\s*\(folder\)\s*=>\s*ipcRenderer\.invoke\('project-default-scene',\s*folder\)/);
  const rootSetIdx = mainSrc.indexOf("ipcMain.handle('project-root-set'");
  const rootSetBlock = mainSrc.slice(rootSetIdx, rootSetIdx + 600);
  assert.match(rootSetBlock, /clearOutOfScopeWorkspaceState/, 'project-root-set clears stale workspace state');
  const clearIdx = mainSrc.indexOf('function clearOutOfScopeWorkspaceState(');
  const clearBlock = mainSrc.slice(clearIdx, clearIdx + 800);
  assert.match(clearBlock, /filmSelection\.root/, 'clearOutOfScopeWorkspaceState checks stale filmSelection across project switches');
  assert.match(clearBlock, /filmSelection\.clear\(\)/);
});

test('SceneStudio, SceneViewport3D & CutEditor wire Delete/Backspace, Undo, Hide/Show, projectHome reload, and preserve CSS invariants', () => {
  const studioSrc = readFileSync(join(root, 'src', 'SceneStudio.jsx'), 'utf8');
  const vpSrc = readFileSync(join(root, 'src', 'SceneViewport3D.jsx'), 'utf8');
  const cutSrc = readFileSync(join(root, 'src', 'CutEditor.jsx'), 'utf8');
  const themeCss = readFileSync(join(root, 'src', 'studio-theme.css'), 'utf8');

  assert.match(studioSrc, /onDeleteProp/);
  assert.match(studioSrc, /onToggleHideProp/);
  assert.match(studioSrc, /Delete.*Backspace|Backspace.*Delete/);
  assert.match(vpSrc, /Delete selected object/);
  assert.match(cutSrc, /projectHome/);

  // Preserve CSS invariants in studio-theme.css
  assert.match(themeCss, /\.app\.film-ui\s*\{[^}]*--st-bg:\s*#0b0c10\s*;/);
  const stripped = themeCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const badSelect = [];
  for (const m of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    const body = m[2];
    if (/\bselect\b/.test(sel) && /(?:^|;)\s*background\s*:/.test(body)) badSelect.push(sel);
  }
  assert.deepEqual(badSelect, []);
});
