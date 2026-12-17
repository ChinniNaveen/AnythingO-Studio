import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeLook, lookLine, videoLookLine, lookForBible } from '../src/art-bible.mjs';
import { saveLook } from '../electron/film-board.mjs';

test('an old one-line look still works as the style', () => {
  assert.equal(normalizeLook({ look: 'Cinematic 35mm.' }).style, 'Cinematic 35mm.');
  assert.equal(lookLine({ look: 'Cinematic 35mm.' }), 'Cinematic 35mm.');
});

test('the art bible becomes the prompt lines', () => {
  const bible = { look: { style: 'Cinematic film still', palette: '#0b1420, moon silver', lighting: 'low-key moonlight', texture: 'film grain', video: 'slow steady camera', camera: '40mm anamorphic' } };
  assert.equal(lookLine(bible), 'Cinematic film still. Colour palette: #0b1420, moon silver. Lighting: low-key moonlight. 40mm anamorphic. film grain.');
  assert.equal(videoLookLine(bible), 'Cinematic film still. film grain. slow steady camera.');
  assert.deepEqual(lookForBible({ style: ' x ', palette: ['a', ''], avoid: ['text', ' '] }), { look: { style: 'x', palette: ['a'] }, avoid_always: ['text'] });
});

test('saving the look keeps the rest of the bible and a previous copy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'look-'));
  const file = join(dir, 'bible.json');
  await writeFile(file, JSON.stringify({ characters: { meera: { name: 'Meera' } }, look: 'old' }));
  const saved = await saveLook(file, { style: 'new', avoid: ['text'] });
  assert.equal(saved.style, 'new');
  const bible = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(bible.characters, { meera: { name: 'Meera' } });
  assert.deepEqual(bible.avoid_always, ['text']);
  assert.equal(JSON.parse(await readFile(join(dir, 'bible.prev.json'), 'utf8')).look, 'old');
});
