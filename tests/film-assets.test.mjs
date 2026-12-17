import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { filmStudioAssets, openFilmStudioScene, saveFilmStudioScene } from '../electron/film-studio.mjs';
import { normalizeScenePlan } from '../electron/scene-plan.mjs';
import { characterFromCast, refreshCharacters } from '../src/film-assets.mjs';

// 3D Studio pulls the film's cast and sets into any scene, and linked characters follow the film.
async function film(t) {
  const root = await mkdtemp(join(tmpdir(), 'film-assets-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await updateFilmDetails(root, { filmName: 'Bus Film', scene: { id: '1', title: 'Stop' } });
  await updateFilmDetails(root, { shotTitle: { id: '1.1', title: 'Wide' }, shotDetails: { id: '1.1', action: 'Mira waits.', characters: 'Mira', duration: 3 } });
  await updateFilmDetails(root, { character: { name: 'Mira', description: 'Bus driver, grey coat.' } });
  await updateFilmDetails(root, { character: { name: 'Ravi', description: 'A student.' } });
  return root;
}

test('every cast member is offered to a 3D scene with the key that links it to Films', async t => {
  const root = await film(t);
  const assets = await filmStudioAssets(root);
  assert.equal(assets.filmName, 'Bus Film');
  assert.deepEqual(assets.cast.map(actor => actor.name).sort(), ['Mira', 'Ravi']);
  const ravi = assets.cast.find(actor => actor.name === 'Ravi');
  assert.ok(ravi.castKey);
  const plan = normalizeScenePlan({ characters: [characterFromCast(ravi)], shots: [{ duration: 2 }] });
  assert.equal(plan.characters[0].castKey, ravi.castKey, 'the link is kept when the plan is saved');
  assert.equal(plan.characters[0].details, 'A student.');
});

test('a saved 3D scene picks up later cast changes from Films and keeps its paths and unlinked characters', async t => {
  const root = await film(t);
  const first = await openFilmStudioScene(root, { sceneKey: '1' });
  const mira = first.plan.characters.find(c => c.name === 'Mira');
  assert.ok(mira?.castKey, 'characters built from the story carry their cast key');
  const plan = { ...first.plan, characters: [...first.plan.characters, { name: 'Extra', details: 'Only in 3D', reference: '' }],
    shots: first.plan.shots.map(shot => ({ ...shot, actorPaths: [{ actor: 0, keys: [[0, 0, 0], [2, 1, 0]] }] })) };
  await saveFilmStudioScene(root, first.link, plan);
  await updateFilmDetails(root, { character: { key: mira.castKey, name: 'Mira Rao', description: 'Bus driver, red scarf.' } });
  const again = await openFilmStudioScene(root, { sceneId: first.link.sceneId });
  assert.equal(again.plan.characters[0].name, 'Mira Rao');
  assert.equal(again.plan.characters[0].details, 'Bus driver, red scarf.');
  assert.equal(again.plan.characters[1].name, 'Extra');
  assert.deepEqual(again.plan.shots[0].actorPaths, [{ actor: 0, keys: [[0, 0, 0], [2, 1, 0]] }]);
  assert.match(again.warning, /Updated from the film: Mira Rao/);
  const third = await openFilmStudioScene(root, { sceneId: first.link.sceneId });
  assert.equal(third.warning, '', 'the update was saved, so it is not reported twice');
  assert.equal(third.plan.characters[0].name, 'Mira Rao');
});

test('older scenes link once by name, and a character with no match is left alone', () => {
  const cast = [{ castKey: 'k1', name: 'Mira', details: 'New look', reference: '' }];
  const { characters, updated } = refreshCharacters([{ name: 'mira', details: 'Old', reference: 'r.png' }, { name: 'Bob', details: '', reference: '' }], cast);
  assert.deepEqual(characters[0], { name: 'Mira', details: 'New look', reference: 'r.png', castKey: 'k1' });
  assert.deepEqual(characters[1], { name: 'Bob', details: '', reference: '' });
  assert.deepEqual(updated, ['Mira']);
});
