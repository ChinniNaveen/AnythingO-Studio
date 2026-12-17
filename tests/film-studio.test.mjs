import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { openFilmStudioScene, saveFilmStudioScene } from '../electron/film-studio.mjs';

test('a linked 3D plan keeps its film and scene IDs through scene edits, reordering and reopen', async t => {
  const root = await mkdtemp(join(tmpdir(), 'film-studio-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await updateFilmDetails(root, { filmName: 'Platform Film', scene: { id: '1', title: 'Arrival' } });
  await updateFilmDetails(root, { scene: { id: '2', title: 'Departure' } });
  await updateFilmDetails(root, { shotTitle: { id: '1.1', title: 'Wide shot' }, shotDetails: { id: '1.1', action: 'The train arrives.', camera: 'wide', duration: 4 } });
  assert.equal((await readFilmBoard(root)).studioId, null);
  const [first, other] = await Promise.all([
    openFilmStudioScene(root, { sceneKey: '1' }),
    openFilmStudioScene(root, { sceneKey: '2' }),
  ]);
  assert.equal(first.link.filmId, other.link.filmId);
  assert.notEqual(first.link.sceneId, other.link.sceneId);
  assert.equal(first.saved, false);
  assert.equal(first.plan.shots[0].title, 'Wide shot');
  assert.equal(first.plan.shots[0].duration, 4);
  await saveFilmStudioScene(root, first.link, { ...first.plan, title: 'Director plan' });
  await updateFilmDetails(root, { sceneDetails: { scene: '1', title: 'Renamed arrival' } });
  await updateFilmDetails(root, { moveScene: { scene: '1', beforeScene: null } });
  assert.deepEqual((await readFilmBoard(root)).scenes.map(scene => scene.scene), ['2', '1']);
  const reopened = await openFilmStudioScene(root, { sceneId: first.link.sceneId });
  assert.equal(reopened.link.sceneName, 'Renamed arrival');
  assert.equal(reopened.link.filmId, first.link.filmId);
  assert.equal(reopened.plan.title, 'Director plan');
  assert.equal(reopened.saved, true);
  await assert.rejects(saveFilmStudioScene(root, { ...first.link, sceneId: 'missing' }, first.plan), /no longer linked/);
});
