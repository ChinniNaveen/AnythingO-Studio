// The project brain (#115): one memory per project that every step reads.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brainPromptLine, brainUsedWords, changeBrain, emptyBrain, messagesWithBrain, normalizeBrain, recall, rememberSuggestion, searchBrain, seedBrain } from '../src/project-brain.mjs';
import { brainFile, changeProjectBrain, markUsed, readBrain } from '../electron/project-brain-store.mjs';
import { shotPrompts } from '../src/shot-prompt.mjs';
import { chatSystem } from '../electron/film-chat.mjs';

const board = { look: { style: 'Painted 2D animation, soft rim light' }, shape: 'tall', cast: [{ name: 'Sky', subject: 'girl about 8', hair: 'one dark braid', wardrobe: 'red scarf, cream dress' }], sets: [{ name: 'Rainy street', description: 'wet cobbles, shop signs' }], objects: [{ name: 'Lantern', look: 'brass, small door' }] };
const add = (brain, kind, item) => changeBrain(brain, { kind, add: item });

test('an old project gets a brain built from what it has, saved as plain JSON in brain/brain.json', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'brain-'));
  try {
    assert.deepEqual(await readBrain(root), emptyBrain(), 'no board: nothing is written');
    const brain = await readBrain(root, board);
    assert.equal(brain.facts.length, 5);
    assert.ok(brain.facts.every((f) => f.seeded && f.source === 'From the film'));
    assert.match(brain.facts.map((f) => f.text).join('\n'), /Sky: girl about 8; hair: one dark braid; wears red scarf, cream dress/);
    const saved = JSON.parse(await readFile(brainFile(root), 'utf8'));
    assert.deepEqual(Object.keys(saved).filter((k) => Array.isArray(saved[k])), ['facts', 'rules', 'verdicts', 'decisions']);
    assert.doesNotMatch(JSON.stringify(saved), new RegExp(root.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')), 'nothing machine-specific');
    // Two changes at once both land; a used rule is counted.
    await Promise.all([changeProjectBrain(root, { kind: 'rules', add: { text: 'Sky has exactly two arms.', about: 'Sky', area: 'pictures' } }), changeProjectBrain(root, { kind: 'decisions', add: { text: 'No raincoat.' } })]);
    const after = await readBrain(root, board);
    assert.equal(after.rules.length, 1); assert.equal(after.decisions.length, 1); assert.equal(after.facts.length, 5, 'not seeded again');
    await markUsed(root, [after.rules[0]]);
    assert.equal((await readBrain(root)).rules[0].used, 1);
    await writeFile(brainFile(root), '{ broken');
    await assert.rejects(readBrain(root, board), /could not be read/, 'a broken file is reported, never replaced');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('items can be added, edited, moved, paused and deleted; saying the same thing twice keeps one', () => {
  let b = add(emptyBrain(), 'rules', { text: 'Sky has exactly two arms', about: 'Sky' });
  b = add(b, 'rules', { text: 'sky has exactly two arms', about: 'sky' });
  assert.equal(b.rules.length, 1);
  const id = b.rules[0].id;
  b = changeBrain(b, { id, edit: { text: 'Sky has exactly two arms; her left hand holds the lantern' } });
  assert.match(b.rules[0].text, /left hand/);
  b = changeBrain(b, { id, pause: true }); assert.equal(b.rules[0].paused, true);
  b = changeBrain(b, { id, kind: 'facts', edit: {} }); assert.equal(b.rules.length, 0); assert.equal(b.facts[0].id, id);
  b = changeBrain(b, { id, remove: true }); assert.equal(b.facts.length, 0);
  assert.throws(() => add(b, 'rules', { text: '  ' }), /Write what/);
  assert.throws(() => changeBrain(b, { id, pause: true }), /not in the brain/);
  assert.deepEqual(normalizeBrain({ rules: [{ text: 'x', area: 'nowhere' }, null, { nope: 1 }] }).rules.map((r) => r.area), ['all']);
});

test('recall gives rules first, only for the step and the people in it, within the word cap', () => {
  let b = seedBrain(board);
  b = add(b, 'verdicts', { text: 'Shot 7 looked best: soft rim light.', area: 'video' });
  b = add(b, 'facts', { text: 'The whale is made of stars.', about: 'Whale' });
  b = add(b, 'rules', { text: 'Sky has exactly two arms.', about: 'Sky', area: 'pictures' });
  b = add(b, 'rules', { text: 'Keep the band, add bass under it.', area: 'music' });
  b = add(b, 'decisions', { text: 'Wan 2.2 makes the clips.', area: 'video' });
  const pics = recall(b, 'pictures', 'Sky walks on the rainy street', { skipSeeded: true });
  assert.deepEqual(pics.map((i) => i.text), ['Sky has exactly two arms.'], 'no music rule, no whale, no seeded facts');
  const video = recall(b, 'video', 'Sky', { skipSeeded: true });
  assert.deepEqual(video.map((i) => i.kind), ['rules', 'decisions', 'verdicts'], 'a picture rule holds in the video too; rules first');
  assert.equal(recall(b, 'music', '', { skipSeeded: true }).map((i) => i.text).join(), 'Keep the band, add bass under it.');
  const capped = recall(b, 'video', 'Sky', { cap: 6, skipSeeded: true });
  assert.ok(capped.reduce((n, i) => n + i.text.split(' ').length, 0) <= 6);
  assert.equal(recall(changeBrain(b, { id: b.rules[0].id, pause: true }), 'pictures', 'Sky', { skipSeeded: true }).length, 0, 'a paused rule is left out');
  assert.equal(recall(b, 'pictures', 'Skyler runs', { skipSeeded: true }).length, 0, 'a name must match a whole word');
});

test('the brain reaches picture and video prompts, the story writer and the chat, each thing said once', () => {
  let b = seedBrain(board);
  b = add(b, 'rules', { text: 'Sky has exactly two arms.', about: 'Sky', area: 'pictures' });
  b = add(b, 'rules', { text: 'Sky has exactly two arms', about: 'Sky', area: 'all' });
  const shot = { id: '1', number: '1.1', scene: '1', characters: 'Sky', location: 'Rainy street', action: 'Sky walks with the lantern.', lines: [], speakers: [], takes: [], audio: [], otherStills: [], between: [] };
  const plain = shotPrompts(shot, { cast: board.cast });
  const withIt = shotPrompts(shot, { cast: board.cast, brain: b });
  assert.equal((withIt.still.match(/exactly two arms/g) || []).length, 1, 'said once in the still');
  assert.match(withIt.video, /ALWAYS: Sky has exactly two arms\./);
  assert.equal(plain.brainUsed, undefined, 'no brain, no list');
  assert.equal(withIt.brainUsed.length, 2);
  assert.doesNotMatch(withIt.still, /From the film|cream dress.*cream dress/, 'seeded facts are not added twice');
  assert.equal(brainUsedWords(withIt.brainUsed).words, 'Brain used: 2 items');
  assert.equal(brainPromptLine([]), '');
  const msgs = messagesWithBrain([{ role: 'system', content: 'You split scenes.' }, { role: 'user', content: 'Scene 1' }], recall(b, 'story', 'Sky', { skipSeeded: true }));
  assert.match(msgs[0].content, /You split scenes\.\n\nThis project's brain .*: Sky has exactly two arms\./);
  assert.equal(msgs[1].content, 'Scene 1');
  assert.match(chatSystem({ film: 'F', memory: [{ text: 'No raincoat' }] }), /project brain .*: No raincoat\./);
  assert.doesNotMatch(chatSystem({ film: 'F' }), /project brain/);
});

test('Remember this starts from the shot: a failed check or Redo becomes a rule, Looks right a verdict', () => {
  assert.equal(rememberSuggestion({ mark: 'REDO', note: 'Sky has three arms', characters: 'Sky, Mother' }).kind, 'rules');
  assert.equal(rememberSuggestion({ mark: 'REDO', characters: 'Sky, Mother' }).about, 'Sky');
  assert.match(rememberSuggestion({ checks: { arms: { ok: false, why: 'three arms on Sky' } } }).hint, /three arms on Sky/);
  const ok = rememberSuggestion({ mark: 'OK', number: '4.2', note: 'scarf just right' });
  assert.deepEqual([ok.kind, ok.text], ['verdicts', 'Shot 4.2 looks right: scarf just right']);
  const found = searchBrain(add(emptyBrain(), 'rules', { text: 'Two arms', about: 'Sky' }), 'sky two');
  assert.equal(found.rules.length, 1);
});

test('a rule about a person is not used for a shot that only says the word in its action (Blackout: "sky light")', () => {
  const b = add(emptyBrain(), 'rules', { text: 'Sky has exactly two arms.', about: 'Sky', area: 'pictures' });
  assert.equal(recall(b, 'pictures', { names: 'Boy', words: 'Faint cold sky light on the wall.' }).length, 0);
  assert.equal(recall(b, 'pictures', { names: '', words: 'Sky lifts the lantern.' }).length, 1, 'the name as written in the action counts');
  assert.equal(recall(b, 'pictures', { names: 'sky (from behind)', words: '' }).length, 1, 'any case in the people');
});

test('an edited seeded item is the person\'s own and reaches prompts; the chat sees items about anyone', () => {
  let b = seedBrain(board);
  const sky = b.facts.find((f) => f.about === 'Sky');
  b = changeBrain(b, { id: sky.id, kind: 'rules', edit: { text: 'Sky always has exactly two arms.', area: 'pictures' } });
  assert.equal(b.rules[0].seeded, false);
  assert.equal(recall(b, 'pictures', 'Sky', { skipSeeded: true }).length, 1);
  b = add(b, 'facts', { text: 'The film is tall, 9:16, for phones.' });
  assert.equal(b.facts.find((f) => /tall/.test(f.text)).seeded, false, 'adding a seeded fact again makes it the person\'s own');
  const first = seedBrain(board);
  const paused = changeBrain(first, { id: first.facts[0].id, pause: true });
  assert.ok(paused.facts.every((f) => f.seeded), 'pausing is not an edit');
  assert.equal(recall(b, 'all', '', { skipSeeded: true, anyAbout: true }).some((i) => /two arms/.test(i.text)), true);
});

test('a change made while the first brain is being seeded is kept', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'brain-race-'));
  try {
    await Promise.all([readBrain(root, board), changeProjectBrain(root, { kind: 'rules', add: { text: 'Two arms.' } }), readBrain(root, board)]);
    const brain = await readBrain(root);
    assert.equal(brain.rules.length, 1, 'the seed never overwrites the change');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('the Studio brain holds for every project: a film reads it with its own, and a used Studio rule is counted there', async () => {
  const { setStudioBrainRoot, readStudioBrain } = await import('../electron/project-brain-store.mjs');
  const { combineBrains } = await import('../src/project-brain.mjs');
  const studioRoot = await mkdtemp(path.join(tmpdir(), 'brain-studio-'));
  const film = await mkdtemp(path.join(tmpdir(), 'brain-film-'));
  try {
    setStudioBrainRoot(studioRoot);
    await changeProjectBrain(studioRoot, { kind: 'rules', add: { text: 'Every person has exactly two arms.', area: 'pictures' } });
    await changeProjectBrain(studioRoot, { kind: 'rules', add: { text: 'Sky has exactly two arms.', about: 'Sky', area: 'pictures' } });
    await changeProjectBrain(film, { kind: 'rules', add: { text: 'Sky has exactly two arms.', about: 'Sky', area: 'pictures' } });
    const both = combineBrains(await readStudioBrain(), await readBrain(film));
    assert.deepEqual(both.rules.map((r) => [r.text, r.scope]), [['Sky has exactly two arms.', 'project'], ['Every person has exactly two arms.', 'studio']], 'the same words once, the project\'s');
    const used = recall(both, 'pictures', 'Sky', { skipSeeded: true });
    await markUsed(film, used);
    assert.equal((await readStudioBrain()).rules.find((r) => /Every person/.test(r.text)).used, 1);
    assert.equal((await readBrain(film)).rules[0].used, 1);
    const shot = { id: '1', number: '1.1', scene: '1', characters: 'Boy', action: 'The boy holds a candle.', lines: [], speakers: [], takes: [], audio: [], otherStills: [], between: [] };
    assert.match(shotPrompts(shot, { brain: both }).still, /ALWAYS: Every person has exactly two arms\./, 'a Studio rule reaches a film\'s prompt');
  } finally { setStudioBrainRoot(''); await rm(studioRoot, { recursive: true, force: true }); await rm(film, { recursive: true, force: true }); }
});

test('every Studio step can use the brain: {{brain}} in a workflow, Make\'s description, and the screen-side reader', async () => {
  const { executeWorkflow } = await import('../src/workflow.mjs');
  const { answersWithBrain } = await import('../src/project-brain.mjs');
  const { brainItemsFor } = await import('../src/brain-recall.mjs');
  const el = (id, stepType, execution = {}) => ({ id, type: 'step', position: { x: 0, y: 0 }, data: { title: id, stepType, description: '', details: [], files: [], execution } });
  const nodes = [el('start', 'start'), el('say', 'script', { action: 'text', text: 'A girl with a lantern. {{brain}}' }), el('done', 'output')];
  const edges = [{ id: 'a', source: 'start', target: 'say' }, { id: 'b', source: 'say', target: 'done' }];
  const result = await executeWorkflow({ nodes, edges, brain: 'ALWAYS: Every person has exactly two arms.' });
  assert.equal(result.outputs.done, 'A girl with a lantern. ALWAYS: Every person has exactly two arms.');
  assert.equal((await executeWorkflow({ nodes, edges })).outputs.done, 'A girl with a lantern. ', 'no brain: nothing added');

  const items = [{ kind: 'rules', text: 'Every person has exactly two arms.' }];
  const fields = [{ name: 'file', type: 'file' }, { name: 'idea', label: 'Describe the picture', type: 'long text' }, { name: 'count', type: 'number' }];
  const { answers, used } = answersWithBrain(fields, { file: 'a.png', idea: 'A girl with a lantern', count: '2' }, items);
  assert.deepEqual(answers, { file: 'a.png', idea: 'A girl with a lantern ALWAYS: Every person has exactly two arms.', count: '2' });
  assert.equal(used.length, 1);
  assert.equal(answersWithBrain(fields, { file: 'a.png', idea: '', count: '2' }, items).used.length, 0, 'an empty description is left alone');

  const studio = changeBrain(emptyBrain(), { kind: 'verdicts', add: { text: 'Keep the band, add bass under it.', area: 'music' } });
  const desktop = { brainRead: async () => ({ studio, film: null }) };
  assert.equal((await brainItemsFor(desktop, 'music')).length, 1);
  assert.equal((await brainItemsFor(desktop, 'pictures')).length, 0);
  assert.deepEqual(await brainItemsFor({ brainRead: async () => { throw new Error('locked'); } }, 'music'), [], 'a brain that can\'t be read changes nothing');
  assert.deepEqual(await brainItemsFor(null, 'music'), []);
});
