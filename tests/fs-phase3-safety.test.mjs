// Phase 3 TDD suite (0.6.248): rotating restore points, OS Recycle Bin wiring, missing-media health scan,
// broken .cut.json surfacing, auto-sibling relinker, and SHA-256-dedup external media collection.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { writeProject, readProjectFile } from '../electron/project-store.mjs';
import { updateFilmDetails, saveBoardNotes } from '../electron/film-board.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';
import { openFilmStudioScene, saveFilmStudioScene } from '../electron/film-studio.mjs';
import { saveChat, deleteChat } from '../electron/chat-history.mjs';
import { removeInstrument } from '../electron/music-instruments.mjs';
import { skillPaths } from '../electron/music-skill.mjs';
import { chooseFolder, moveModels, deleteOldCopy, listFiles } from '../electron/models-folder.mjs';
import { importSound, changeSoundPlan, soundView } from '../electron/film-sound.mjs';
import { listRestorePoints, saveRestorePoint } from '../electron/restore-points.mjs';
import {
  listWorkspaceRestorePoints,
  applyWorkspaceRestorePoint,
  readRestorePointData,
  scanActiveWorkspaceMedia,
  findWorkspaceSiblingMatches,
  relinkWorkspaceMedia,
  collectWorkspaceExternalMedia,
} from '../electron/workspace-safety.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tempDir = (prefix = 'fs-p3-') => mkdtemp(path.join(tmpdir(), prefix));

test('automatic rotating restore points save on overwrite across project, film, cut, and 3D scene without polluting initial project creation', async (t) => {
  const dir = await tempDir('rp-auto-');
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. Project (.anythingo): first write leaves root clean (no .history/), 2nd+ writes snapshot prior version.
  const projRoot = path.join(dir, 'MyProject');
  const projFile = path.join(projRoot, 'MyProject.anythingo');
  await writeProject(projFile, { name: 'MyProject', workflows: [{ name: 'Flow A', nodes: [], edges: [] }], scenes: [], edits: [] });
  assert.equal(existsSync(path.join(projRoot, '.history')), false, 'initial project creation must not pollute root with .history');

  await writeProject(projFile, { name: 'MyProject', workflows: [{ name: 'Flow A', nodes: [], edges: [] }, { name: 'Flow B', nodes: [], edges: [] }], scenes: [], edits: [] });
  const projPoints = await listRestorePoints(projFile);
  assert.equal(projPoints.length, 1, 'second write captures prior version in .history');

  // 2. Film details + board notes: 2nd write creates restore points in film/.history/
  const filmRoot = path.join(projRoot, 'films', 'Skyline');
  await mkdir(filmRoot, { recursive: true });
  await updateFilmDetails(filmRoot, { filmName: 'Skyline', scene: { id: '1', title: 'Opening' } }, { portable: true });
  await updateFilmDetails(filmRoot, { shotTitle: { id: '1.1', title: 'Wide shot' } }, { portable: true });
  const detailPoints = await listRestorePoints(path.join(filmRoot, 'flows-film-details.json'));
  assert.ok(detailPoints.length >= 1, 'flows-film-details.json saves rotating restore points');

  await saveBoardNotes(filmRoot, { shots: { '1.1': { mark: 'TODO', note: 'v1' } }, scenes: {} });
  await saveBoardNotes(filmRoot, { shots: { '1.1': { mark: 'OK', note: 'v2' } }, scenes: {} });
  const boardPoints = await listRestorePoints(path.join(filmRoot, 'flows-board.json'));
  assert.equal(boardPoints.length, 1, 'flows-board.json saves rotating restore points');

  // 3. Editor cut (07-export/*.cut.json)
  const cutTools = createCutTools({
    filmRoot: () => filmRoot,
    extraRoots: async () => [],
    info: async () => ({ seconds: 3, audio: true, video: true, still: false }),
    ffmpeg: async () => '',
    portable: true,
  });
  await cutTools.run('cut_new', { name: 'trailer' });
  const clip = path.join(filmRoot, '06-video', 'shot1.mp4');
  await mkdir(path.dirname(clip), { recursive: true });
  await writeFile(clip, 'mp4');
  await cutTools.run('cut_edit', { cut: 'trailer', edit: { command: 'addItem', lane: 'video', path: clip, start: 0, length: 3 } });
  const cutFile = path.join(filmRoot, '07-export', 'trailer.cut.json');
  const cutPoints = await listRestorePoints(cutFile);
  assert.ok(cutPoints.length >= 1, 'cut save captures prior version in 07-export/.history');

  // 4. 3D scene linked to film (3d-scenes/*.scene)
  const openedScene = await openFilmStudioScene(filmRoot, { sceneKey: '1' });
  await saveFilmStudioScene(filmRoot, openedScene.link, { ...openedScene.plan, title: 'Scene v1' });
  await saveFilmStudioScene(filmRoot, openedScene.link, { ...openedScene.plan, title: 'Scene v2' });
  const sceneFile = path.join(filmRoot, '3d-scenes', `${openedScene.link.sceneId}.scene`);
  const scenePoints = await listRestorePoints(sceneFile);
  assert.equal(scenePoints.length, 1, '3D scene save captures prior version in 3d-scenes/.history');
});

test('workspace restore points list, reversible apply, save-copy read, and strict containment guards', async (t) => {
  const dir = await tempDir('rp-ws-');
  t.after(() => rm(dir, { recursive: true, force: true }));

  const projRoot = path.join(dir, 'Proj');
  const projFile = path.join(projRoot, 'Proj.anythingo');
  const filmRoot = path.join(projRoot, 'films', 'Dawn');
  await mkdir(filmRoot, { recursive: true });
  await writeProject(projFile, { name: 'Proj', film: 'films\\Dawn', workflows: [{ name: 'W1', nodes: [], edges: [] }], scenes: [], edits: [] });
  await writeProject(projFile, { name: 'Proj', film: 'films\\Dawn', workflows: [{ name: 'W1', nodes: [], edges: [] }, { name: 'W2', nodes: [], edges: [] }], scenes: [], edits: [] });

  const listed = await listWorkspaceRestorePoints({ projectFile: projFile, projectRoot: projRoot, filmRoot });
  const projGroup = listed.groups.find((g) => g.kind === 'project');
  assert.ok(projGroup && projGroup.snapshots.length === 1, 'project restore point listed');

  // Read snapshot for Save copy… without modifying target
  const copyData = await readRestorePointData(
    { targetFile: projFile, snapshotFile: projGroup.snapshots[0].file },
    { projectFile: projFile, projectRoot: projRoot, filmRoot },
  );
  assert.equal(copyData.data.workflows.length, 1);

  // Reversible restore: restores W1-only version AND backs up the W1+W2 version first
  const applied = await applyWorkspaceRestorePoint(
    { targetFile: projFile, snapshotFile: projGroup.snapshots[0].file },
    { projectFile: projFile, projectRoot: projRoot, filmRoot },
  );
  assert.equal(applied.restored, true);
  assert.equal(applied.kind, 'project');
  assert.ok(applied.previousSnapshot?.file, 'current version backed up before restore');
  const afterRestore = await readProjectFile(projFile);
  assert.equal(afterRestore.workflows.length, 1);

  // Restore the auto-backup -> back to 2 workflows!
  await applyWorkspaceRestorePoint(
    { targetFile: projFile, snapshotFile: applied.previousSnapshot.file },
    { projectFile: projFile, projectRoot: projRoot, filmRoot },
  );
  const afterUndo = await readProjectFile(projFile);
  assert.equal(afterUndo.workflows.length, 2);

  // Security: reject UNC, outside target, and outside snapshot
  const outsideFile = path.join(dir, 'outside.anythingo');
  await writeFile(outsideFile, '{"kind":"project","workflows":[]}');
  await saveRestorePoint(outsideFile);
  const outSnaps = await listRestorePoints(outsideFile);
  await assert.rejects(
    applyWorkspaceRestorePoint({ targetFile: outsideFile, snapshotFile: outSnaps[0].file }, { projectFile: projFile, projectRoot: projRoot, filmRoot }),
    /inside|active|workspace/i,
  );
  await assert.rejects(
    applyWorkspaceRestorePoint({ targetFile: '\\\\evil\\share\\a.anythingo', snapshotFile: projGroup.snapshots[0].file }, { projectFile: projFile, projectRoot: projRoot, filmRoot }),
    /Network/i,
  );
  await assert.rejects(
    applyWorkspaceRestorePoint({ targetFile: projFile, snapshotFile: outSnaps[0].file }, { projectFile: projFile, projectRoot: projRoot, filmRoot }),
    /history folder/i,
  );
});

test('OS Recycle Bin (trashOrDelete) is wired into chat-history, music-instruments, models-folder, and film-sound without permanent fallback when trash fails', async (t) => {
  const dir = await tempDir('trash-bin-');
  t.after(() => rm(dir, { recursive: true, force: true }));

  const trashed = [];
  const okTrash = async (p) => { trashed.push(p); await rm(p, { recursive: true, force: true }); };
  const failTrash = async () => { throw new Error('Recycle Bin disabled'); };

  // 1. chat-history
  const chatDir = path.join(dir, '_chats');
  await saveChat(chatDir, { id: 'chat01-0001', items: [{ kind: 'you', text: 'Hello' }] }, 10);
  await assert.rejects(deleteChat(chatDir, 'chat01-0001', { trashFn: failTrash, allowPermanentFallback: false }), /Recycle Bin/);
  assert.equal(existsSync(path.join(chatDir, 'chat01-0001.json')), true, 'chat kept safe when Recycle Bin fails');
  await deleteChat(chatDir, 'chat01-0001', { trashFn: okTrash, allowPermanentFallback: false });
  assert.equal(existsSync(path.join(chatDir, 'chat01-0001.json')), false);
  assert.ok(trashed.some((p) => p.endsWith('chat01-0001.json')));

  // 2. music-instruments
  const msBase = path.join(dir, 'music-skill');
  const msPaths = skillPaths(msBase);
  const mineDir = path.join(msPaths.runtime, 'mine');
  await mkdir(mineDir, { recursive: true });
  const sf2 = path.join(mineDir, 'my_piano.sf2');
  await writeFile(sf2, 'sf2data');
  await writeFile(msPaths.config, JSON.stringify({ soundfonts: { my_piano: { path: sf2 } } }));
  await writeFile(path.join(msBase, 'my-instruments.json'), JSON.stringify([{ name: 'my_piano', display: 'Piano' }]));
  await assert.rejects(removeInstrument(msBase, 'my_piano', { trashFn: failTrash, allowPermanentFallback: false }), /Recycle Bin/);
  assert.equal(existsSync(sf2), true, 'soundbank kept safe when Recycle Bin fails');
  await removeInstrument(msBase, 'my_piano', { trashFn: okTrash, allowPermanentFallback: false });
  assert.equal(existsSync(sf2), false);
  assert.ok(trashed.some((p) => p.endsWith('my_piano.sf2')));

  // 3. models-folder deleteOldCopy
  const oldModels = path.join(dir, 'OldModels');
  const newModels = path.join(dir, 'NewModels');
  const settingsDir = path.join(dir, 'settings');
  const mfFiles = { choiceFile: path.join(settingsDir, 'models-folder.json'), configFile: path.join(settingsDir, 'comfyui.yaml'), settings: settingsDir };
  await chooseFolder(oldModels, mfFiles);
  await writeFile(path.join(oldModels, 'vae', 'demo.safetensors'), '1234567890');
  await moveModels(newModels, mfFiles);
  await assert.rejects(deleteOldCopy({ ...mfFiles, trashFn: failTrash, allowPermanentFallback: false }), /Recycle Bin|kept safe/i);
  assert.equal((await listFiles(oldModels)).length, 1, 'old model kept safe when Recycle Bin fails');
  const delRes = await deleteOldCopy({ ...mfFiles, trashFn: okTrash, allowPermanentFallback: false });
  assert.deepEqual(delRes, { files: 1, bytes: 10, kept: 0, busy: 0 });
  assert.ok(trashed.some((p) => p.endsWith('demo.safetensors')));

  // 4. film-sound: removing last cue referencing an asset trashes asset; shared asset stays
  const film = path.join(dir, 'SoundFilm');
  await mkdir(film, { recursive: true });
  const srcWav1 = path.join(dir, 'rain.wav');
  const srcWav2 = path.join(dir, 'wind.wav');
  await writeFile(srcWav1, 'RIFFrain');
  await writeFile(srcWav2, 'RIFFwind');
  let plan = await importSound(film, 0, srcWav1, async () => ({ seconds: 4, audio: true, video: false }), 'Rain');
  const a1 = plan.assets[0];
  plan = await importSound(film, plan.revision, srcWav2, async () => ({ seconds: 4, audio: true, video: false }), 'Wind');
  const a2 = plan.assets[1];
  plan = await changeSoundPlan(film, plan.revision, { op: 'add', cue: { assetId: a1.id, name: 'Rain A', track: 'ambience', scope: 'film', target: '', offsetMs: 0, inMs: 0, outMs: 2000, volume: 0.7 } });
  plan = await changeSoundPlan(film, plan.revision, { op: 'add', cue: { assetId: a1.id, name: 'Rain B', track: 'ambience', scope: 'film', target: '', offsetMs: 2000, inMs: 0, outMs: 2000, volume: 0.7 } });
  plan = await changeSoundPlan(film, plan.revision, { op: 'add', cue: { assetId: a2.id, name: 'Wind A', track: 'ambience', scope: 'film', target: '', offsetMs: 0, inMs: 0, outMs: 2000, volume: 0.5 } });
  const rainCueA = plan.cues.find((c) => c.name === 'Rain A');
  const windCueA = plan.cues.find((c) => c.name === 'Wind A');

  // Removing Rain A keeps a1 because Rain B still references a1
  plan = await changeSoundPlan(film, plan.revision, { op: 'remove', id: rainCueA.id }, { trashFn: okTrash, allowPermanentFallback: false });
  assert.equal(existsSync(a1.file), true, 'shared sound asset is NOT trashed while another cue uses it');

  // Removing Wind A when Recycle Bin fails keeps a2 safe and throws
  await assert.rejects(
    changeSoundPlan(film, plan.revision, { op: 'remove', id: windCueA.id }, { trashFn: failTrash, allowPermanentFallback: false }),
    /Recycle Bin/,
  );
  assert.equal(existsSync(a2.file), true, 'sound asset kept safe when Recycle Bin fails');

  // Removing Wind A with working Recycle Bin trashes the unreferenced asset file and removes it from plan
  plan = await changeSoundPlan(film, plan.revision, { op: 'remove', id: windCueA.id }, { trashFn: okTrash, allowPermanentFallback: false });
  assert.equal(existsSync(a2.file), false, 'unreferenced sound cue asset moved to Recycle Bin');
  assert.ok(trashed.some((p) => path.basename(p) === path.basename(a2.file)));
  assert.equal((await soundView(film)).assets.some((a) => a.id === a2.id), false);
});

test('media health scan surfaces missing, external, and broken .cut.json files; auto-sibling relinker and Collect External Files rewrite portable paths with restore points', async (t) => {
  const dir = await tempDir('mh-e2e-');
  t.after(() => rm(dir, { recursive: true, force: true }));

  const projRoot = path.join(dir, 'StudioProj');
  const projFile = path.join(projRoot, 'StudioProj.anythingo');
  const filmRoot = path.join(projRoot, 'films', 'Horizon');
  const cutsDir = path.join(filmRoot, '07-export');
  const extDir = path.join(dir, 'ExternalLibrary');
  const movedDir = path.join(dir, 'MovedFootage');
  await mkdir(cutsDir, { recursive: true });
  await mkdir(extDir, { recursive: true });
  await mkdir(movedDir, { recursive: true });

  // External files that exist outside project/film
  const extAudio = path.join(extDir, 'score.mp3');
  const extLogo = path.join(extDir, 'logo.png');
  await writeFile(extAudio, 'MP3-SCORE-BYTES');
  await writeFile(extLogo, 'PNG-LOGO-BYTES');

  // Moved footage (originally at D:\OldDrive\Footage\shot1.mp4 & shot2.mp4) now in movedDir
  const movedShot1 = path.join(movedDir, 'shot1.mp4');
  const movedShot2 = path.join(movedDir, 'shot2.mp4');
  await writeFile(movedShot1, 'MP4-SHOT-1');
  await writeFile(movedShot2, 'MP4-SHOT-2');

  const oldShot1 = path.join(dir, 'GoneFolder', 'shot1.mp4');
  const oldShot2 = path.join(dir, 'GoneFolder', 'shot2.mp4');

  // Create project + film details + healthy cut + broken cut (with restore point!)
  await writeProject(projFile, { name: 'StudioProj', film: 'films\\Horizon', workflows: [{ name: 'Main', nodes: [], edges: [] }], scenes: [], edits: [] });
  await writeFile(path.join(filmRoot, 'flows-film-details.json'), JSON.stringify({
    name: 'Horizon',
    shotVideos: { '1.1': oldShot1, '1.2': oldShot2 },
    characters: { hero: { name: 'Hero', image: extLogo } },
  }, null, 2));

  const goodCut = path.join(cutsDir, 'assembly.cut.json');
  await writeFile(goodCut, JSON.stringify({
    version: 1,
    name: 'assembly',
    size: { w: 1920, h: 1080 },
    fps: 24,
    lanes: [
      { id: 'video', kind: 'video', items: [{ id: 'v1', path: oldShot1, start: 0, in: 0, length: 4 }] },
      { id: 'sound', kind: 'sound', items: [{ id: 'a1', path: extAudio, start: 0, in: 0, length: 4 }] },
    ],
  }, null, 2));

  const brokenCut = path.join(cutsDir, 'damaged.cut.json');
  await writeFile(brokenCut, JSON.stringify({ version: 1, name: 'damaged', size: { w: 1920, h: 1080 }, fps: 24, lanes: [] }, null, 2));
  await saveRestorePoint(brokenCut, { summary: 'Working cut before crash' });
  await writeFile(brokenCut, '{ broken truncated json');

  const ctx = { projectFile: projFile, projectRoot: projRoot, filmRoot };
  const scan1 = await scanActiveWorkspaceMedia(ctx);
  assert.equal(scan1.missing.length, 3, 'two film details shots + one cut clip missing');
  assert.equal(scan1.external.length, 2, 'external character image + external cut audio');
  assert.equal(scan1.brokenCuts.length, 1, 'broken .cut.json surfaced instead of hidden');
  assert.equal(scan1.brokenCuts[0].name, 'damaged');
  assert.equal(scan1.brokenCuts[0].hasRestorePoints, true);
  assert.equal(scan1.summary.hasIssues, true);

  // Locate shot1 in movedDir -> auto-finds sibling shot2 AND matching cut clip!
  const firstMissing = scan1.missing.find((m) => m.storedPath === oldShot1);
  const siblings = findWorkspaceSiblingMatches(scan1.missing, firstMissing, movedShot1);
  assert.ok(siblings.some((s) => s.newPath === movedShot2), 'auto-sibling relinker finds shot2 in movedDir');

  // Relink all 3 missing references (shot1 in details, shot1 in cut, shot2 in details)
  const relinkPlan = [
    { refId: firstMissing.refId, sourceFile: firstMissing.sourceFile, oldPath: firstMissing.resolvedPath || firstMissing.storedPath, storedPath: firstMissing.storedPath, newPath: movedShot1 },
    ...siblings.map((s) => ({ refId: s.refId, sourceFile: s.sourceFile, oldPath: s.oldPath, storedPath: s.storedPath, newPath: s.newPath })),
  ];
  const relinked = await relinkWorkspaceMedia(relinkPlan, ctx);
  assert.ok(relinked.relinkedCount >= 2);
  assert.equal(relinked.scan.missing.length, 0, 'all missing files resolved after relink');
  assert.ok((await listRestorePoints(path.join(filmRoot, 'flows-film-details.json'))).length >= 1, 'snapshot saved before relink');

  // Collect all external files into filmRoot/media/ with SHA-256 dedup
  const collected = await collectWorkspaceExternalMedia(ctx);
  assert.ok(collected.copied.length >= 2, 'external files copied into media/');
  assert.equal(collected.scan.external.length, 0, 'no external files remain after Collect');
  assert.equal(existsSync(extAudio), true, 'original external audio untouched');
  assert.equal(existsSync(extLogo), true, 'original external logo untouched');

  // Verify rewritten JSON uses portable relative paths inside media/
  const updatedCut = JSON.parse(await readFile(goodCut, 'utf8'));
  assert.match(updatedCut.lanes[1].items[0].path, /^media\/score\.mp3$/);
  const updatedDetails = JSON.parse(await readFile(path.join(filmRoot, 'flows-film-details.json'), 'utf8'));
  assert.match(updatedDetails.characters.hero.image, /^media\/logo\.png$/);
});

test('Security & integrity: collectWorkspaceExternalMedia ignores arbitrary caller items and relinkWorkspaceMedia rejects non-path/unlisted targets & UNC paths', async (t) => {
  const dir = await tempDir('safety-sec-');
  t.after(() => rm(dir, { recursive: true, force: true }));

  const projRoot = path.join(dir, 'ProjSec');
  const filmRoot = path.join(projRoot, 'films', 'Horizon');
  const outsideDir = path.join(dir, 'Outside');
  await mkdir(filmRoot, { recursive: true });
  await mkdir(outsideDir, { recursive: true });

  const projFile = path.join(projRoot, 'ProjSec.anythingo');
  const detailsFile = path.join(filmRoot, 'flows-film-details.json');
  const secretFile = path.join(outsideDir, 'secret-keys.txt');
  const legitAudio = path.join(outsideDir, 'legit-theme.mp3');
  const realShot = path.join(outsideDir, 'real-shot.mp4');
  const missingShot = path.join(dir, 'MissingDrive', 'shot-1.mp4');

  await writeFile(secretFile, 'TOP-SECRET-CREDENTIALS');
  await writeFile(legitAudio, 'LEGIT-MP3-BYTES');
  await writeFile(realShot, 'REAL-MP4-BYTES');

  await writeProject(projFile, { name: 'ProjSec', film: 'films\\Horizon', workflows: [{ name: 'Main', nodes: [], edges: [] }], scenes: [], edits: [] });
  await writeFile(detailsFile, JSON.stringify({
    name: 'Horizon',
    notes: 'Horizon',
    shotVideos: { '1.1': missingShot },
    characters: { hero: { name: 'Hero', image: legitAudio } },
  }, null, 2));

  const ctx = { projectFile: projFile, projectRoot: projRoot, filmRoot };
  const initialScan = await scanActiveWorkspaceMedia(ctx);
  assert.equal(initialScan.missing.length, 1);
  assert.equal(initialScan.external.length, 1);

  // 1. P0 Security: collectWorkspaceExternalMedia ignores arbitrary renderer-supplied `items` and respects `refIds`
  const noneCollected = await collectWorkspaceExternalMedia(ctx, { refIds: ['nonexistent:ref'] });
  assert.equal(noneCollected.copied.length, 0);
  assert.equal(existsSync(path.join(filmRoot, 'media', 'secret-keys.txt')), false);

  const collected = await collectWorkspaceExternalMedia(ctx, {
    items: [{ refId: 'evil:secret', resolvedPath: secretFile, storedPath: secretFile, sourceFile: detailsFile }],
  });
  assert.equal(existsSync(path.join(filmRoot, 'media', 'secret-keys.txt')), false, 'unreferenced secret file MUST NEVER be copied into media/');
  assert.equal(collected.copied.length, 1, 'only authoritative scanned external file is copied');
  assert.equal(existsSync(path.join(filmRoot, 'media', 'legit-theme.mp3')), true);

  // 2. P1 Integrity: relinkWorkspaceMedia rejects arbitrary non-path string replacement (cannot rewrite shot/project names)
  await assert.rejects(
    () => relinkWorkspaceMedia([{ sourceFile: detailsFile, oldPath: 'Horizon', storedPath: 'Horizon', newPath: realShot }], ctx),
    /no longer listed in this workspace/i,
  );
  const afterBlockedRelink = JSON.parse(await readFile(detailsFile, 'utf8'));
  assert.equal(afterBlockedRelink.name, 'Horizon', 'project name must remain untouched');
  assert.equal(afterBlockedRelink.notes, 'Horizon', 'notes must remain untouched');

  // 3. P1 Security: relinkWorkspaceMedia rejects UNC target paths
  const missingEntry = initialScan.missing[0];
  await assert.rejects(
    () => relinkWorkspaceMedia([{
      refId: missingEntry.refId,
      sourceFile: detailsFile,
      oldPath: missingEntry.resolvedPath,
      storedPath: missingEntry.storedPath,
      newPath: '\\\\evil-server\\share\\shot.mp4',
    }], ctx),
    /Network folders/i,
  );
});

test('main.cjs registers Phase 3 IPCs and wires shell.trashItem into user deletes; preload exposes Phase 3 APIs', async (t) => {
  const dir = await tempDir('main-p3-');
  t.after(() => rm(dir, { recursive: true, force: true }));

  const mainPath = path.join(root, 'electron', 'main.cjs');
  const preloadSrc = readFileSync(path.join(root, 'electron', 'preload.cjs'), 'utf8');
  for (const method of [
    'restorePointsList',
    'restorePointsApply',
    'restorePointsSaveCopy',
    'mediaHealthScan',
    'mediaHealthLocate',
    'mediaHealthRelink',
    'mediaHealthCollect',
  ]) {
    assert.ok(preloadSrc.includes(`${method}:`), `preload.cjs exposes ${method}`);
  }

  const ipcMain = new EventEmitter();
  const handlers = new Map();
  ipcMain.handle = (name, fn) => handlers.set(name, fn);
  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      this.webContents = new EventEmitter();
      this.webContents.id = 21;
      this.webContents.send = () => {};
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.getURL = () => '';
      this.webContents.session = { setPermissionRequestHandler() {} };
    }
    setMenuBarVisibility() {}
    loadFile() {}
    loadURL() {}
    isDestroyed() { return false; }
    static fromWebContents() { return null; }
  }
  const fakeElectron = {
    app: { isPackaged: false, getPath: () => dir, setPath() {}, whenReady: () => Promise.resolve(), requestSingleInstanceLock: () => true, on() {}, quit() {} },
    BrowserWindow: FakeWindow,
    ipcMain,
    shell: { openPath: async () => '', showItemInFolder() {}, trashItem: async () => {} },
    dialog: { showMessageBox: async () => ({ response: 0 }), showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
  };
  const safeFsMod = await import('../electron/safe-fs.mjs');
  const workspaceSafetyMod = await import('../electron/workspace-safety.mjs');
  const pathRelMod = await import('../electron/path-rel.mjs');
  const restorePointsMod = await import('../electron/restore-points.mjs');
  const source = readFileSync(mainPath, 'utf8')
    .replaceAll("import('./http.mjs')", 'Promise.resolve({})')
    .replaceAll("import('./scene-plan.mjs')", 'Promise.resolve({})')
    .replaceAll("import('./safe-fs.mjs')", 'Promise.resolve(__safeFs)')
    .replaceAll("import('./workspace-safety.mjs')", 'Promise.resolve(__workspaceSafety)')
    .replaceAll("import('./path-rel.mjs')", 'Promise.resolve(__pathRel)')
    .replaceAll("import('./restore-points.mjs')", 'Promise.resolve(__restorePoints)');
  vm.runInNewContext(source, {
    require: (name) => name === 'electron' ? fakeElectron
      : name === './agent-bridge.cjs' ? { createAgentBridge: () => ({ resume: async () => {}, stop() {} }), spareFolder: () => '' }
      : name === './movie-editor.cjs' ? { registerMovieEditor() {} }
      : name === './plugin-catalog.cjs' ? {}
      : name === './plugins.cjs' ? { createPluginStore() {} }
      : name === './chatgpt-account.cjs' ? { createChatGptAccount() {} }
      : name === './google-account.cjs' ? { createGoogleAccount() {} }
      : name === './inline-images.cjs' ? { inlineLocalImages: (b) => b }
      : name === './context-menu.cjs' ? { attachContextMenu() {} }
      : name === './limiter.cjs' ? require('../electron/limiter.cjs')
      : require(name),
    __safeFs: safeFsMod,
    __workspaceSafety: workspaceSafetyMod,
    __pathRel: pathRelMod,
    __restorePoints: restorePointsMod,
    __dirname: path.dirname(mainPath),
    process, Buffer, setTimeout, clearTimeout,
  });
  await Promise.resolve();

  for (const channel of [
    'restore-points-list',
    'restore-points-apply',
    'restore-points-save-copy',
    'media-health-scan',
    'media-health-locate',
    'media-health-relink',
    'media-health-collect',
  ]) {
    assert.equal(typeof handlers.get(channel), 'function', `main.cjs registers ${channel}`);
  }

  const { readAllMainSources } = await import('./helpers/temp-dir.mjs');
  const allMain = readAllMainSources(root);
  assert.match(allMain, /chat-history-delete[\s\S]{0,300}shell\.trashItem/);
  assert.match(allMain, /music-instruments-remove[\s\S]{0,300}shell\.trashItem/);
  assert.match(allMain, /models-folder-delete-old[\s\S]{0,800}shell\.trashItem/);
  assert.match(allMain, /film-sound-change[\s\S]{0,300}shell\.trashItem/);

  // Fix 4 regression: switching or clearing projectRoot clears stale lastSceneFile so old project's scenes never leak into restore points
  const projA = path.join(dir, 'ProjA');
  const projB = path.join(dir, 'ProjB');
  await mkdir(path.join(projA, 'scenes'), { recursive: true });
  await mkdir(projB, { recursive: true });
  const sceneA = path.join(projA, 'scenes', 'hero.scene');
  await writeFile(sceneA, JSON.stringify({ title: 'Hero A', shots: [] }));
  await saveRestorePoint(sceneA, { summary: 'Scene A v1' });

  await handlers.get('project-root-set')({}, projA);
  // open-scene-path sets lastSceneFile to sceneA
  await handlers.get('open-scene-path')({}, sceneA);
  const listA = await handlers.get('restore-points-list')({});
  assert.ok(listA.groups.some((g) => g.targetFile.toLowerCase() === sceneA.toLowerCase()), 'Scene A appears while ProjA is active');

  // Switch to ProjB -> stale lastSceneFile from ProjA MUST be cleared!
  await handlers.get('project-root-set')({}, projB);
  const listB = await handlers.get('restore-points-list')({});
  assert.equal(listB.groups.some((g) => g.targetFile.toLowerCase() === sceneA.toLowerCase()), false, 'Stale Scene A must not leak into ProjB restore points');

  // Verify media-health-collect IPC strips arbitrary caller `items`
  const secretPath = path.join(dir, 'outside-secret.txt');
  await writeFile(secretPath, 'SECRET');
  const ipcCollect = await handlers.get('media-health-collect')({}, {
    items: [{ refId: 'evil', resolvedPath: secretPath, storedPath: secretPath, sourceFile: sceneA }],
  });
  assert.equal(ipcCollect.copied.length, 0, 'IPC must never copy arbitrary caller-supplied items');
  assert.equal(existsSync(path.join(projB, 'media', 'outside-secret.txt')), false);
});
