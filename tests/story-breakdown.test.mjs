import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { splitScenes, breakdownMessages, breakdownRequest, parseBreakdown, shotCardText, cardFileName } from '../src/story-breakdown.mjs';
import { parseShotCard, shotId } from '../src/shot-card.mjs';

test('scripts split on scene headings', () => {
  const scenes = splitScenes('Title page\n\n## Scene 14: The tanker\nRain.\n**SCENE 15 — Aftermath**\nDust.\n16. INT. STAIRWELL - NIGHT\nDark.');
  assert.deepEqual(scenes.map((s) => [s.scene, s.title, s.text]), [['14', 'The tanker', 'Rain.'], ['15', 'Aftermath', 'Dust.'], ['16', 'INT. STAIRWELL - NIGHT', 'Dark.']]);
  assert.equal(splitScenes('Just some text').length, 1);
});

test('the prompt names the bible cast and asks for JSON', () => {
  const [system, user] = breakdownMessages({ scene: '14', title: 'The tanker', text: 'Meera runs.' }, { characters: { m: { name: 'Meera', description: 'braid on the left' } } });
  assert.match(system.content, /exactly these names for people: Meera/);
  assert.match(user.content, /- Meera: braid on the left/);
  assert.equal(JSON.parse(breakdownRequest('claude:claude-opus-5-5', [system, user]).body).max_tokens, 8000);
});

test('the answer becomes shot cards Flows can read back', () => {
  const shots = parseBreakdown('```json\n{"shots":[{"title":"The wall falls","action":"The wall cracks and falls into the lane","characters":["Meera","Arjun"],"duration":9}]}\n```', '14');
  assert.equal(shots[0].number, '14.1'); assert.equal(shots[0].duration, '5'); assert.equal(shots[0].characters, 'Meera, Arjun');
  const card = parseShotCard(shotCardText(shots[0]));
  assert.equal(shotId(card.shot).id, 'scene-14-1'); assert.equal(card.action, 'The wall cracks and falls into the lane');
  assert.equal(cardFileName(shots[0]), '14.1-the-wall-falls.md');
  assert.throws(() => parseBreakdown('sorry', '1'), /did not answer with shots/);
});

test('saving shot cards never overwrites a card', async () => {
  const { saveShotCards } = await import('../electron/film-board.mjs');
  const { readFile } = await import('node:fs/promises'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
  const root = await mkdtemp(join(tmpdir(), 'cards-'));
  const first = await saveShotCards(root, '7', [{ name: '7.1-a.md', text: 'SHOT: 7.1 — A\n' }, { name: '../evil.sh', text: 'x' }]);
  assert.deepEqual(first.written, ['7.1-a.md']);
  const again = await saveShotCards(root, '7', [{ name: '7.1-a.md', text: 'changed' }]);
  assert.deepEqual(again.skipped, ['7.1-a.md']);
  assert.equal(await readFile(join(root, '01-story', 'shots', 'scene-07', '7.1-a.md'), 'utf8'), 'SHOT: 7.1 — A\n');
});

test('cards for a scene that already has cards go to a draft folder the board skips', async () => {
  const { saveShotCards, readFilmBoard } = await import('../electron/film-board.mjs');
   const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
  const root = await mkdtemp(join(tmpdir(), 'cards-'));
  await saveShotCards(root, '3', [{ name: '3.1-a.md', text: 'SHOT: 3.1 — A\nACTION: x\n' }]);
  const r = await saveShotCards(root, '3', [{ name: '3.1-b.md', text: 'SHOT: 3.1 — B\nACTION: y\n' }], { draft: true });
  assert.match(r.folder, /scene-03.+_draft-/);
  assert.equal((await readFilmBoard(root)).shots.length, 1);
});

test('installed Ollama models join the Story model list', async () => {
  const { ollamaChoices } = await import('../src/story-breakdown.mjs');
  const tags = { models: [{ name: 'qwen2.5:7b' }, { name: 'nomic-embed-text:latest' }, { name: 'hf.co/saidutta69/Qwen3.5-4B-heretic:Q6_K' }] };
  assert.deepEqual(ollamaChoices(tags, [['ollama:qwen2.5:7b', 'x']]),
    [['ollama:hf.co/saidutta69/Qwen3.5-4B-heretic:Q6_K', 'Free, on this PC (Ollama Qwen3.5-4B-heretic:Q6_K)']]);
  assert.deepEqual(ollamaChoices(null), []);
});

test('local models are asked not to write out their reasoning', () => {
  const body = JSON.parse(breakdownRequest('ollama:qwen2.5:7b', [{ role: 'user', content: 'x' }]).body);
  assert.equal(body.think, false);
  assert.equal(body.options.num_ctx, 16384);
});
