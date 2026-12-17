import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scanWorkspaceMedia } from '../electron/media-health.mjs';

const makeTemp = async (prefix = 'mh-fp-') => {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  return { dir, done: () => rm(dir, { recursive: true, force: true }) };
};

test('scene.characters[].reference ignores plain-text appearance notes but reports actual missing or present file paths', async () => {
  const { dir, done } = await makeTemp();
  try {
    const filmRoot = path.join(dir, 'Film');
    const lookCharsDir = path.join(filmRoot, '02-look', 'characters');
    const externalDir = path.join(dir, 'ExternalRefs');
    await mkdir(lookCharsDir, { recursive: true });
    await mkdir(externalDir, { recursive: true });

    const presentChar = path.join(lookCharsDir, 'present.png');
    const externalChar = path.join(externalDir, 'mentor.webp');
    await writeFile(presentChar, 'png');
    await writeFile(externalChar, 'webp');

    const result = scanWorkspaceMedia({
      filmRoot,
      sceneFile: path.join(filmRoot, '3d-scenes', 'scene-1.scene'),
      scene: {
        characters: [
          { name: 'NoteOnly1', reference: 'tall man in grey coat' },
          { name: 'NoteOnly2', reference: 'blue eyes, short beard' },
          { name: 'NoteOnly3', reference: 'Dr. Patel, warm tone v2.1' },
          { name: 'PresentPath', reference: '02-look/characters/present.png' },
          { name: 'ExternalPath', reference: externalChar },
          { name: 'MissingAbsPath', reference: 'C:\\missing\\hero.png' },
          { name: 'MissingRelPath', reference: '02-look/characters/missing.png' },
          { name: 'MissingFileName', reference: 'sidekick.png' },
        ],
      },
    });

    assert.equal(result.ok.length, 1);
    assert.equal(result.ok[0].resolvedPath, presentChar);
    assert.equal(result.external.length, 1);
    assert.equal(result.external[0].resolvedPath, externalChar);

    const missingRefs = result.missing.map((m) => m.storedPath);
    assert.ok(missingRefs.includes('C:\\missing\\hero.png'), 'absolute missing path reported');
    assert.ok(missingRefs.includes('02-look/characters/missing.png'), 'relative missing path reported');
    assert.ok(missingRefs.includes('sidekick.png'), 'bare image filename reported');
    assert.equal(result.missing.length, 3, 'plain-text appearance notes must never appear as missing files');
  } finally {
    await done();
  }
});

test('deleted shots, deleted scenes, and removed locations are skipped across filmDetails and board', async () => {
  const { dir, done } = await makeTemp();
  try {
    const filmRoot = path.join(dir, 'Film');
    await mkdir(path.join(filmRoot, '03-stills'), { recursive: true });
    const activeStill = path.join(filmRoot, '03-stills', 'active.png');
    await writeFile(activeStill, 'ok');

    const filmDetails = {
      removedShots: ['1.2'],
      removedScenes: ['2'],
      removedLocations: ['old-dock'],
      shotMoves: {
        '2.2': { scene: '1', number: '1.3' },
      },
      shotFrames: {
        '1.1': { start: '03-stills/active.png' },
        '1.2': { start: '03-stills/deleted-shot.png', end: '03-stills/deleted-shot-end.png' },
        '2.1': { start: '03-stills/deleted-scene-shot.png' },
        '2.2': { start: '03-stills/moved-from-scene2-missing.png' },
      },
      shotVideos: {
        '1.2': '06-video/deleted-shot.mp4',
        '2.1': '06-video/deleted-scene.mp4',
      },
      shotVoices: {
        '1.2': ['04-voice/deleted-shot.wav'],
        '2.1': ['04-voice/deleted-scene.wav'],
      },
      lastFrames: {
        '1.2': { video: '06-video/deleted-shot.mp4', file: '03-stills/deleted-last.png' },
        '2.1': { video: '06-video/deleted-scene.mp4', file: '03-stills/deleted-scene-last.png' },
      },
      continuity: {
        '1.2': { used: { video: '06-video/deleted-cont.mp4', file: '03-stills/deleted-cont.png' } },
        '2.1': { used: { video: '06-video/deleted-scene-cont.mp4', file: '03-stills/deleted-scene-cont.png' } },
      },
      shotRoutes: {
        '1.2': { layout: ['03-stills/deleted-layout.png'] },
        '2.1': { layout: ['03-stills/deleted-scene-layout.png'] },
      },
      scenePictures: {
        2: ['02-look/deleted-scene-pic.png'],
      },
      scenePlaces: {
        2: { Alley: '02-look/deleted-scene-place.png' },
      },
      locations: {
        'old-dock': { name: 'Old Dock', image: '02-look/old-dock.png', model: '3d-scenes/old-dock.glb' },
      },
    };

    const resultArrayBoard = scanWorkspaceMedia({
      filmRoot,
      filmDetails,
      board: {
        shots: [
          { id: '1.1', number: '1.1', scene: '1', start: '03-stills/active.png', between: [], audio: [] },
          { id: '1.2', number: '1.2', scene: '1', start: '03-stills/board-deleted-shot.png', picked: '06-video/board-deleted.mp4', between: ['03-stills/board-del-mid.png'], audio: ['04-voice/board-del.wav'] },
          { id: 'custom-in-scene-2', number: '2.9', scene: '2', start: '03-stills/board-deleted-scene.png', between: [], audio: [] },
        ],
        sets: [
          { key: 'old-dock', name: 'Old Dock', image: '02-look/old-dock.png', model: '3d-scenes/old-dock.glb' },
        ],
      },
    });

    assert.equal(resultArrayBoard.ok.length, 2);
    assert.ok(resultArrayBoard.ok.every((o) => o.resolvedPath === activeStill));
    assert.deepEqual(
      resultArrayBoard.missing.map((m) => m.storedPath),
      ['03-stills/moved-from-scene2-missing.png'],
      'only active moved shot missing frame should remain; deleted shots, scenes, and locations must be skipped',
    );

    const resultObjectBoard = scanWorkspaceMedia({
      filmRoot,
      filmDetails: {
        removedShots: ['1.2'],
        removedScenes: ['2'],
      },
      board: {
        shots: {
          1.2: { pick: '06-video/deleted-shot-obj.mp4' },
          2.1: { pick: '06-video/deleted-scene-obj.mp4' },
        },
      },
    });
    assert.equal(resultObjectBoard.missing.length, 0, 'object-map board.shots skips removed shots and scenes');
  } finally {
    await done();
  }
});

test('stale lastFrames entries whose video does not match current shotVideos are skipped while matching ones are inspected', async () => {
  const { dir, done } = await makeTemp();
  try {
    const filmRoot = path.join(dir, 'Film');
    await mkdir(path.join(filmRoot, '06-video'), { recursive: true });
    await mkdir(path.join(filmRoot, '03-stills'), { recursive: true });

    const currentVideoA = path.join(filmRoot, '06-video', '1.1-v2.mp4');
    const currentVideoB = path.join(filmRoot, '06-video', '1.2-v1.mp4');
    const matchEndFrame = path.join(filmRoot, '03-stills', '1.2-end.png');
    await writeFile(currentVideoA, 'mp4-v2');
    await writeFile(currentVideoB, 'mp4-b');
    await writeFile(matchEndFrame, 'png');

    const result = scanWorkspaceMedia({
      filmRoot,
      filmDetails: {
        shotVideos: {
          1.1: '06-video/1.1-v2.mp4',
          1.2: '06-video/1.2-v1.mp4',
        },
        lastFrames: {
          // Stale entry pointing to old v1 video & missing end frame -> must be skipped completely!
          1.1: { video: '06-video/1.1-v1-deleted.mp4', file: '03-stills/1.1-old-end.png' },
          // Matching entry pointing to current v1 video -> must be inspected!
          1.2: { video: currentVideoB, file: '03-stills/1.2-end.png' },
        },
      },
    });

    assert.equal(result.missing.length, 0, 'stale lastFrame video and end frame must not be reported as missing');
    assert.ok(result.ok.some((i) => i.refId === 'details:lastFrames:1.2:file' && i.resolvedPath === matchEndFrame));
    assert.ok(!result.ok.some((i) => i.refId.startsWith('details:lastFrames:1.1:')));
  } finally {
    await done();
  }
});

test('active details.locations entries inspect image (scene-picture) and model (model-3d) across present, missing, and external', async () => {
  const { dir, done } = await makeTemp();
  try {
    const filmRoot = path.join(dir, 'Film');
    const extDir = path.join(dir, 'SharedSets');
    await mkdir(path.join(filmRoot, '02-look'), { recursive: true });
    await mkdir(path.join(filmRoot, '3d-scenes'), { recursive: true });
    await mkdir(extDir, { recursive: true });

    const okImg = path.join(filmRoot, '02-look', 'alley.png');
    const okGlb = path.join(filmRoot, '3d-scenes', 'alley.glb');
    const extImg = path.join(extDir, 'harbor.png');
    const extGlb = path.join(extDir, 'harbor.glb');
    await writeFile(okImg, 'img');
    await writeFile(okGlb, 'glb');
    await writeFile(extImg, 'ext-img');
    await writeFile(extGlb, 'ext-glb');

    const result = scanWorkspaceMedia({
      filmRoot,
      filmDetails: {
        removedLocations: ['deleted-cafe'],
        locations: {
          alley: { name: 'Rainy Alley', image: '02-look/alley.png', model: '3d-scenes/alley.glb' },
          harbor: { name: 'Old Harbor', image: extImg, model: extGlb },
          lighthouse: { name: 'Lighthouse', image: '02-look/missing-lighthouse.png', model: '3d-scenes/missing-lighthouse.glb' },
          'deleted-cafe': { name: 'Deleted Cafe', image: '02-look/gone-cafe.png', model: '3d-scenes/gone-cafe.glb' },
        },
      },
    });

    assert.deepEqual(
      result.ok.map((i) => ({ refId: i.refId, kind: i.kind, resolvedPath: i.resolvedPath })),
      [
        { refId: 'details:locations:alley:image', kind: 'scene-picture', resolvedPath: okImg },
        { refId: 'details:locations:alley:model', kind: 'model-3d', resolvedPath: okGlb },
      ],
    );
    assert.deepEqual(
      result.external.map((i) => ({ refId: i.refId, kind: i.kind, resolvedPath: i.resolvedPath })),
      [
        { refId: 'details:locations:harbor:image', kind: 'scene-picture', resolvedPath: extImg },
        { refId: 'details:locations:harbor:model', kind: 'model-3d', resolvedPath: extGlb },
      ],
    );
    assert.deepEqual(
      result.missing.map((i) => ({ refId: i.refId, kind: i.kind, storedPath: i.storedPath })),
      [
        { refId: 'details:locations:lighthouse:image', kind: 'scene-picture', storedPath: '02-look/missing-lighthouse.png' },
        { refId: 'details:locations:lighthouse:model', kind: 'model-3d', storedPath: '3d-scenes/missing-lighthouse.glb' },
      ],
    );
  } finally {
    await done();
  }
});
