// Build order item 4 (Naveen, 19 Nov 2026), the smaller gaps: group characters count as several people, the MiniMax H3
// licence is agreed once on this computer, and agents can add a scene.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawCount, groupSize, isGroup } from '../src/cast-kind.mjs';
import { expectFor, readFrameCheck as verdict } from '../src/frame-check.mjs';
import { madeWithChange } from '../electron/made-with.mjs';
import { addScene } from '../electron/agent-shots.mjs';
import { readFilmBoard } from '../electron/film-board.mjs';

test('a group in the cast is several people: its number when its name says one, else any number from 2', () => {
  const cases = { Sky: 1, 'Seven dancers': 7, 'The Twins': 2, Band: Infinity, '5 friends': 5, 'The village kids': Infinity, Drone: 1 };
  for (const [name, n] of Object.entries(cases)) assert.equal(groupSize({ name }), n, name);
  assert.equal(groupSize({ name: 'Bharat', kind: 'group' }), Infinity); // the kind says so, whatever the name
  assert.equal(groupSize({ name: 'The crew', description: 'A group of 4 sailors in yellow coats.' }), 4);
  assert.equal(isGroup({ name: 'Ravi', description: 'An old man who plays in a band' }), false); // only his name and kind count
  // A role is one person; a group word counts only at the end of the name.
  for (const name of ['Gang leader', 'Band leader', 'Class teacher', 'Team captain', 'Family doctor', 'Choir master']) assert.equal(groupSize({ name }), 1, name);
  // The name's number wins over numbers in the description, which counts only as "a group of N".
  assert.equal(groupSize({ name: 'The Twins', description: 'Girls aged 10 years.' }), 2);
  assert.equal(groupSize({ name: 'Band', description: 'Four boys aged 16 years.' }), Infinity);
  assert.equal(groupSize({ name: 'Seven dancers', description: 'Dancers in 2 rows.' }), 7);
  assert.equal(groupSize({ name: 'Meera', kind: 'person', description: 'A group of friends calls her Mee.' }), 1); // a person is one
  assert.equal(drawCount({ name: 'Sky' }), 'draw exactly one Sky');
  assert.equal(drawCount({ name: 'Seven dancers' }), 'draw all 7 of Seven dancers together, each as on the picture');
  assert.match(drawCount({ name: 'Band' }), /as a group of several people/);
});

test('the picture check counts a group as several people, so a correct frame is not thrown away', () => {
  const cast = [{ name: 'Sky', image: 's.png' }, { name: 'Seven dancers', image: 'd.png' }, { name: 'Band', image: 'b.png' }];
  const seven = expectFor({ characters: 'Sky, Seven dancers', action: 'Sky leads the Seven dancers.' }, cast);
  assert.deepEqual([seven.min, seven.max], [8, 8]);
  assert.equal(verdict({ people_count: 8 }, seven).ok, true);
  assert.match(verdict({ people_count: 3 }, seven).why[0], /only 3 people in the picture, but the shot has 8/);
  const band = expectFor({ characters: 'Band', action: 'The Band plays on stage.' }, cast);
  assert.deepEqual([band.min, band.max], [2, Infinity]); // any number, at least 2
  assert.equal(verdict({ people_count: 5 }, band).ok, true);
  // A cast entry whose kind is group is counted too (it is not a person, but it is people).
  const choir = expectFor({ characters: 'Bharat', action: 'Bharat sings.' }, [{ name: 'Bharat', kind: 'group', image: 'c.png' }, { name: 'Drone', image: 'x.png' }]);
  assert.deepEqual([choir.min, choir.max, choir.names], [2, Infinity, ['Bharat']]);
  // Before, one name was one person: 8 dancers failed as "8 people, but the shot has 1".
  assert.equal(verdict({ people_count: 1 }, band).ok, false);
});

test('the MiniMax H3 licence is agreed once on this computer: an agent can then switch it on in any film', () => {
  const fresh = { makers: {} };
  assert.throws(() => madeWithChange(fresh, { h3: true }), /agree on screen once/);
  const { change } = madeWithChange(fresh, { h3: true }, { licenceAgreed: true });
  assert.deepEqual(change.makers, { h3: 'on', h3Licence: 'agreed on this computer' });
  // A film agreed on before keeps its own date.
  assert.deepEqual(madeWithChange({ makers: { h3Licence: 'agreed 2026-11-18' } }, { h3: true }).change.makers, { h3: 'on' });
});

test('add_scene adds a scene with its first shot, numbered after the last, at the end or after a given scene', async () => {
  const root = await mkdtemp(join(tmpdir(), 'add-scene-'));
  try {
    const w = async (p, text) => { await mkdir(join(root, p, '..'), { recursive: true }); await writeFile(join(root, p), text); };
    const card = (n, t) => `SHOT: ${n} — ${t}\nCHARACTERS: Meera\nACTION: ${t}\nCAMERA: wide\nDURATION: 5\n`;
    await w('01-story/bible.json', JSON.stringify({ characters: { meera: { name: 'Meera' } } }));
    await w('01-story/shots/scene-01/1.1.md', card('1.1', 'Dawn'));
    await w('01-story/shots/scene-02/2.1.md', card('2.1', 'Noon'));
    const end = await addScene(root, { title: 'Night market', description: 'Meera walks through the night market.' });
    assert.equal(end.scene, '3');
    assert.equal(end.first_shot.shot, '3.1');
    assert.equal(end.scene_order.at(-1), '3 Night market');
    let board = await readFilmBoard(root);
    assert.equal(board.scenes.find((s) => s.scene === '3').description, 'Meera walks through the night market.');
    assert.equal(board.shots.find((s) => s.scene === '3').action, 'Meera walks through the night market.');
    const mid = await addScene(root, { title: 'Flashback', first_shot: 'A child on a swing.', after: '1' });
    assert.equal(mid.scene, '4');
    board = await readFilmBoard(root);
    assert.deepEqual(board.scenes.map((s) => s.scene), ['1', '4', '2', '3']);
    await assert.rejects(addScene(root, { title: 'Again', scene: '2' }), /already in this film/);
    await assert.rejects(addScene(root, { title: 'Again', scene: '02' }), /already in this film/);
    assert.equal((await addScene(root, { title: 'After one', after: '01' })).scene, '5');
    await assert.rejects(addScene(root, { title: 'Lost', after: '9' }), /no scene 9/);
    await assert.rejects(addScene(root, {}), /title/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
