// Voices that fit the story (Naveen, 19 Nov 2026: "according to the stories we choose the voices not a single voice",
// "we need to generalize it"): narrator tags, suggestions from the story, the film's and each scene's narrator.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { rm, writeFile } from 'node:fs/promises';
import { VOICE_AGES, VOICE_SUITS, VOICE_TONES, cleanVoiceTags, narratorFor, sampleLine, storyNeeds, suggestVoices, voiceWords } from '../src/voice-fit.mjs';
import { checkNarrator } from '../src/narration.mjs';
import { tagNarrator, readNarrators, NARRATORS_FILE } from '../electron/narrate.mjs';
import { madeWithChange, madeWithView } from '../electron/made-with.mjs';
import { SOUND_TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

// Anyone's library: none of these is built in, and the names are only labels.
const LIBRARY = [
  { name: 'Deep', gender: 'm', age: 'adult', tones: ['deep', 'mysterious', 'calm'], suits: ['mystery', 'horror', 'documentary'], languages: ['en', 'te'] },
  { name: 'Sunny', gender: 'f', age: 'young', tones: ['bright', 'playful', 'warm'], suits: ['kids', 'comedy', 'adverts'], languages: ['en'] },
  { name: 'Teacher', gender: 'f', age: 'adult', tones: ['calm', 'warm', 'serious'], suits: ['science', 'documentary', 'news'], languages: ['en', 'hi'] },
  { name: 'Grandpa', gender: 'm', age: 'old', tones: ['warm', 'gentle', 'deep'], suits: ['drama', 'history', 'devotional'], languages: ['te'], telugu: true },
  { name: 'Plain', gender: 'f' },
];
const first = (story, lang) => suggestVoices(LIBRARY, story, { lang }).voices[0].name;

test('the story picks the voice: mystery, kids, science, family drama in Telugu and horror each get a different narrator', () => {
  assert.equal(first('A detective follows a clue to a secret room where a man vanished.'), 'Deep');
  assert.equal(first('A funny bedtime story for kids about a silly puppy.'), 'Sunny');
  assert.equal(first('How black holes work: the science of space, explained.'), 'Teacher');
  assert.equal(first('అమ్మ and her family in the village, a story of sacrifice.'), 'Grandpa'); // Telugu script: read in Telugu
  assert.equal(first('A haunted house, a ghost and a curse.'), 'Deep');
  const { need, voices } = suggestVoices(LIBRARY, 'A funny bedtime story for kids about a silly puppy.');
  assert.deepEqual(need.suits, ['kids', 'comedy']);
  assert.ok(voices.length <= 3);
  assert.match(voices[0].why, /^It suits kids and comedy, its voice is bright, playful and warm/);
  assert.equal(voices[0].words, 'woman, young, bright, playful and warm, for kids, comedy and adverts');
});

test('suggestions are honest: an untagged narrator comes last and says so, a missing one never shows, and the language counts', () => {
  const { voices } = suggestVoices(LIBRARY, 'A calm documentary about rivers.', { count: 3 });
  assert.ok(!voices.some((v) => v.name === 'Plain'), 'tagged voices first');
  const only = suggestVoices([{ name: 'Plain', gender: 'f' }, { name: 'Gone', gender: 'm', suits: ['documentary'], missing: true }], 'A documentary.');
  assert.deepEqual(only.voices.map((v) => v.name), ['Plain']);
  assert.match(only.voices[0].why, /no tags yet/);
  assert.equal(storyNeeds('A Telugu folk tale').lang, 'te');
  assert.equal(storyNeeds('anything', 'hi').lang, 'hi');
  assert.equal(suggestVoices([], 'x').voices.length, 0);
  // A voice that only reads the language (and has a fitting age) is not called fitting.
  const kids = suggestVoices([...LIBRARY, { name: 'Only English', gender: 'm', age: 'adult', tones: ['serious'], languages: ['en'] }], 'A funny bedtime story for kids about a silly puppy.', { count: 3 }).voices;
  const plain = suggestVoices([{ name: 'Only English', gender: 'm', age: 'young', tones: ['serious'], languages: ['en'] }], 'A funny bedtime story for kids.').voices[0];
  assert.equal(plain.fits, false);
  assert.equal(plain.why, 'A young voice, it reads English.');
  assert.ok(kids.slice(0, 2).every((v) => v.fits)); // Sunny first, then a warm voice
  // Everyday words are not a kind of story.
  assert.deepEqual(storyNeeds('Dead tired after the AI update, he bought it together with his heart set on it.').suits, []);
  assert.equal(sampleLine('[tense] The night was quiet. Then the lights went out.'), 'The night was quiet.');
  assert.match(sampleLine(Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ')), /^w0 .* w19…$/);
});

test('narrator tags are checked and saved, old narrators start with none, and tag_narrator changes them', async () => {
  assert.deepEqual(cleanVoiceTags({ age: 'ancient', tones: 'warm, loud, calm', suits: ['kids', 'nope'], languages: ['te', 'xx'] }), { age: '', tones: ['warm', 'calm'], suits: ['kids'], languages: ['te'] });
  const saved = checkNarrator({ name: 'N', gender: 'm', calm: '/a/calm.wav', calmText: 'Hi.', age: 'old', tones: ['deep'] });
  assert.deepEqual([saved.age, saved.tones, saved.suits], ['old', ['deep'], []]);
  assert.equal(voiceWords({ gender: 'm', age: 'child' }), 'child');
  const folder = await mkdtemp(path.join(tmpdir(), 'voice-tags-'));
  try {
    const calm = path.join(folder, 'calm.wav'); await writeFile(calm, 'x');
    await writeFile(path.join(folder, NARRATORS_FILE), JSON.stringify({ narrators: [{ name: 'Old One', gender: 'f', calm, calmText: 'Hi.' }] }));
    assert.equal((await readNarrators(folder)).narrators[0].tones, undefined); // saved before tags: none
    const { narrators } = await tagNarrator(folder, 'old one', { age: 'adult', tones: ['warm'], suits: ['drama'], languages: ['en'] });
    assert.deepEqual([narrators[0].age, narrators[0].tones, narrators[0].suits, narrators[0].gender], ['adult', ['warm'], ['drama'], 'f']);
    await assert.rejects(tagNarrator(folder, 'Nobody', { age: 'old' }), /no narrator called "Nobody".*Old One/);
    await assert.rejects(tagNarrator(folder, 'Old One', { gender: 'robot' }), /gender is m/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('the film has a narrator, a scene can have its own, and agents set them through set_made_with', () => {
  const board = { makers: { narrator: 'Deep' }, scenes: [{ scene: '1', narrator: '' }, { scene: '2', narrator: 'Grandpa' }] };
  assert.deepEqual(narratorFor(board, '1'), { name: 'Deep', from: 'film' });
  assert.deepEqual(narratorFor(board, '2'), { name: 'Grandpa', from: 'scene' });
  assert.deepEqual(narratorFor({}, '1'), { name: '', from: '' });
  assert.deepEqual(madeWithView(board).scene_narrators, { 2: 'Grandpa' });
  assert.equal(madeWithView(board).narrator, 'Deep');
  assert.deepEqual(madeWithChange(board, { narrator: 'deep' }, { narrators: LIBRARY }).change, { makers: { narrator: 'Deep' } });
  assert.deepEqual(madeWithChange(board, { narrator: 'Sunny', scene: '1' }, { narrators: LIBRARY }).change, { sceneNarrator: { scene: '1', narrator: 'Sunny' } });
  const back = madeWithChange(board, { narrator: '', scene: '2' }, { narrators: LIBRARY });
  assert.deepEqual(back.change, { sceneNarrator: { scene: '2', narrator: '' } });
  assert.match(back.warnings[0], /film's narrator again \(Deep\)/);
  assert.throws(() => madeWithChange(board, { narrator: 'Nobody' }, { narrators: LIBRARY }), /no narrator called "Nobody".*suggest_narrators/);
  assert.throws(() => madeWithChange(board, { narrator: 'Deep', scene: '9' }, { narrators: LIBRARY }), /no scene 9/);
});

test('the plugin offers the same tags as Studio', () => {
  const tag = SOUND_TOOLS.find((t) => t.name === 'tag_narrator').inputSchema.properties;
  assert.deepEqual(tag.age.enum, VOICE_AGES.map((a) => a.value));
  assert.deepEqual(tag.tones.items.enum, [...VOICE_TONES]);
  assert.deepEqual(tag.suits.items.enum, [...VOICE_SUITS]);
  assert.deepEqual(SOUND_TOOLS.find((t) => t.name === 'narrate').inputSchema.required, ['script']);
});
