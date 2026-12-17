import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { rebaseFilmDetails, relativizeFilmDetails } from '../electron/path-rel.mjs';
import { analyzeContinuityIssues, buildContinuityMatrix } from '../src/continuity-matrix.mjs';

test('readFilmBoard and continuity-matrix succeed when flows-film-details.json holds malformed non-array values', async () => {
  const root = await mkdtemp(join(tmpdir(), 'film-resilience-'));
  try {
    const touch = async (rel, content = 'x') => {
      const full = join(root, ...rel.split('/'));
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, content);
    };
    await touch('02-look/s1.png');
    await touch('02-look/s2.png');
    await touch('03-stills/start.png');
    await touch('04-layout/a.png');
    await touch('05-voice/a.wav');

    await writeFile(join(root, 'project.json'), JSON.stringify({ name: 'Harbour Watch' }));
    await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({
      name: 'Harbour Watch',
      scenes: [
        { scene: '1', title: 'Dockside' },
        { scene: '2', title: 'Pier' },
      ],
      shots: [
        { id: 's1', number: '1.1', scene: '1', title: 'Arrival', start: '03-stills/start.png', takes: [], lines: [] },
        { id: 's2', number: '2.1', scene: '2', title: 'Departure', takes: [], lines: [] },
      ],
      cast: [{ name: 'Mira', wardrobe: 'Raincoat' }],
      sets: [{ name: 'Pier' }],
    }));

    await writeFile(join(root, 'flows-film-details.json'), JSON.stringify({
      scenePictures: {
        '1': '02-look/s1.png',
        '2': { '02-look/s2.png': true, '02-look/skip.png': false },
      },
      drawnFrames: {
        s1: { '03-stills/start.png': true, '03-stills/unused.png': false },
      },
      shotRoutes: {
        s1: { route: 'exact', layout: '04-layout/a.png' },
      },
      removedScenes: 'bad',
      removedShots: { nope: true },
      removedLocations: 'bad-loc',
      sceneOrder: {},
      shotOrder: { '1': 'bad' },
      shotVoices: { s1: '05-voice/a.wav' },
      scenes: 'not-an-array',
      shots: { bad: true },
    }));

    const board = await readFilmBoard(root);
    assert.equal(board.name, 'Harbour Watch');
    assert.equal(board.scenes.length, 2);
    assert.equal(board.shots.length, 2);

    const shot1 = board.shots.find((s) => s.id === 's1');
    const scene1 = board.scenes.find((s) => s.scene === '1');
    const scene2 = board.scenes.find((s) => s.scene === '2');

    assert.deepEqual(shot1.layout, [join(root, '04-layout', 'a.png')]);
    assert.deepEqual(shot1.drawn, [join(root, '03-stills', 'start.png')]);
    assert.deepEqual(shot1.audio, [join(root, '05-voice', 'a.wav')]);
    assert.deepEqual(scene1.pictures, [join(root, '02-look', 's1.png')]);
    assert.deepEqual(scene2.pictures, [join(root, '02-look', 's2.png')]);

    // Continuity matrix & issue audit work cleanly on both the loaded board and malformed objects
    const matrix = buildContinuityMatrix(board);
    assert.equal(matrix.scenes.length, 2);
    const analysis = analyzeContinuityIssues(board, { matrix, existingSheets: { '02-cast/mira.png': true } });
    assert.equal(Array.isArray(analysis.issues), true);
    assert.equal(Array.isArray(analysis.remakeActions), true);

    assert.doesNotThrow(() => buildContinuityMatrix(null));
    assert.doesNotThrow(() => analyzeContinuityIssues({ cast: 'bad', scenes: 'bad', shots: {}, objects: 12 }, { existingSheets: '02-cast/mira.png' }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rebaseFilmDetails and relativizeFilmDetails safely handle string, object, and array collections', async () => {
  const root = await mkdtemp(join(tmpdir(), 'path-rel-resilience-'));
  try {
    for (const rel of ['02-look/s1.png', '03-stills/start.png', '04-layout/a.png', '05-voice/a.wav']) {
      const full = join(root, ...rel.split('/'));
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, 'x');
    }

    const input = {
      scenePictures: {
        '1': '02-look/s1.png',
        '2': ['02-look/s1.png'],
      },
      shotVoices: {
        s1: '05-voice/a.wav',
        s2: { a: '05-voice/a.wav' },
      },
      shotRoutes: {
        s1: { route: 'exact', layout: '04-layout/a.png' },
      },
      drawnFrames: {
        s1: { '03-stills/start.png': true, '03-stills/ignored.png': false },
      },
    };
    const snapshot = JSON.stringify(input);

    const rebased = rebaseFilmDetails(root, input);
    assert.equal(JSON.stringify(input), snapshot, 'input should not be mutated');
    assert.equal(rebased.scenePictures['1'], join(root, '02-look', 's1.png'));
    assert.deepEqual(rebased.scenePictures['2'], [join(root, '02-look', 's1.png')]);
    assert.equal(rebased.shotVoices.s1, join(root, '05-voice', 'a.wav'));
    assert.deepEqual(rebased.shotVoices.s2, { a: join(root, '05-voice', 'a.wav') });
    assert.equal(rebased.shotRoutes.s1.layout, join(root, '04-layout', 'a.png'));
    assert.equal(rebased.drawnFrames.s1[join(root, '03-stills', 'start.png')], true);

    const rel = relativizeFilmDetails(root, rebased);
    assert.equal(rel.scenePictures['1'], '02-look/s1.png');
    assert.deepEqual(rel.scenePictures['2'], ['02-look/s1.png']);
    assert.equal(rel.shotVoices.s1, '05-voice/a.wav');
    assert.deepEqual(rel.shotVoices.s2, { a: '05-voice/a.wav' });
    assert.equal(rel.shotRoutes.s1.layout, '04-layout/a.png');
    assert.equal(rel.drawnFrames.s1['03-stills/start.png'], true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('updateFilmDetails updates cleanly when existing flows-film-details.json has malformed non-array fields', async () => {
  const root = await mkdtemp(join(tmpdir(), 'film-update-resilience-'));
  try {
    await mkdir(join(root, '02-look'), { recursive: true });
    await mkdir(join(root, '03-stills'), { recursive: true });
    await writeFile(join(root, '02-look', 's1.png'), 'x');
    await writeFile(join(root, '02-look', 's2.png'), 'x');
    await writeFile(join(root, '03-stills', 'start.png'), 'x');
    await writeFile(join(root, '03-stills', 'end.png'), 'x');

    await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({
      scenes: [{ scene: '1', title: 'Dock' }],
      shots: [{ id: 's1', number: '1.1', scene: '1', title: 'Open', takes: [], lines: [] }],
      cast: [],
      sets: [{ key: 'dock', name: 'Dock' }],
    }));

    await writeFile(join(root, 'flows-film-details.json'), JSON.stringify({
      removedScenes: 'bad',
      removedShots: 'bad',
      removedLocations: { gone: true },
      scenePictures: { '1': '02-look/s1.png' },
      drawnFrames: { s1: { '03-stills/start.png': true } },
    }));

    let board = await updateFilmDetails(root, {
      scenePicture: { scene: '1', number: 2, file: join(root, '02-look', 's2.png') },
    });
    assert.equal(board.scenes[0].pictures.length, 2);

    board = await updateFilmDetails(root, {
      shotFrame: { id: 's1', kind: 'end', file: join(root, '03-stills', 'end.png'), drawn: true },
    });
    assert.ok(board.shots[0].drawn.includes(join(root, '03-stills', 'end.png')));

    board = await updateFilmDetails(root, {
      location: { key: 'dock', name: 'Dock', description: 'Restored pier' },
    });
    assert.equal(board.sets[0].description, 'Restored pier');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
