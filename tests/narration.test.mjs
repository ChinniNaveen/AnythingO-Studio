import test from 'node:test';
import assert from 'node:assert/strict';
import { PAUSES, checkNarrator, concatList, finishArgs, mayaJob, narrationRoute, pauseAfter, splitScript } from '../src/narration.mjs';

test('a script is split into sentences, paragraphs and [tense] parts', () => {
  const lines = splitScript('The night was calm. The boatman sang!\nWas anyone awake?\n\n[tense] Then the wind rose. The waves grew.\n\nMorning came.');
  assert.deepEqual(lines.map((l) => l.text), ['The night was calm.', 'The boatman sang!', 'Was anyone awake?', 'Then the wind rose.', 'The waves grew.', 'Morning came.']);
  assert.deepEqual(lines.map((l) => l.mood), ['calm', 'calm', 'calm', 'tense', 'tense', 'calm']);
  assert.deepEqual(lines.map((l) => l.last), [false, false, true, false, true, true]);
});

test('Telugu and Hindi full stops end a sentence too', () => {
  const lines = splitScript('రాత్రి నిశ్శబ్దంగా ఉంది। అతను పాడాడు.');
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, 'రాత్రి నిశ్శబ్దంగా ఉంది।');
});

test('an empty script or one far too long is refused in plain words', () => {
  assert.throws(() => splitScript('  \n\n [tense]  '), /Type or paste the script/);
  assert.throws(() => splitScript('Word. '.repeat(500)), /too long/);
});

test('a very long sentence is cut at word boundaries so the voice model is never given too much at once', () => {
  const lines = splitScript(`${'and the river kept going '.repeat(40)}home.`);
  assert.ok(lines.length > 1);
  assert.ok(lines.every((l) => l.text.length <= 300));
});

test('pauses follow the approved narration timings', () => {
  const lines = splitScript('One. Two.\n\n[tense] Three. Four.\nFive.\n\nSix.');
  // One-Two calm, Two ends a paragraph, Three-Four tense, Four-Five tense, Five ends a paragraph, Six last.
  assert.deepEqual(lines.map((_l, i) => pauseAfter(lines, i)), [PAUSES.calm, PAUSES.paragraph, PAUSES.tense, PAUSES.tense, PAUSES.paragraph, 0]);
  const change = [{ text: 'a', mood: 'calm', last: false }, { text: 'b', mood: 'tense', last: true }];
  assert.equal(pauseAfter(change, 0), PAUSES.change);
});

test('Telugu for a voice that is not Telugu goes through a Telugu reader of the same gender (route A)', () => {
  const man = { name: 'Warm man', gender: 'm', telugu: false };
  const woman = { name: 'Sweet woman', gender: 'f', telugu: false };
  assert.deepEqual(narrationRoute(man, 'en'), { reader: 'narrator', builtin: '', convert: true });
  assert.deepEqual(narrationRoute(man, 'te'), { reader: 'builtin', builtin: 'Sreekar', convert: true });
  assert.deepEqual(narrationRoute(woman, 'te'), { reader: 'builtin', builtin: 'Charvi', convert: true });
  assert.deepEqual(narrationRoute({ ...woman, telugu: true }, 'te'), { reader: 'narrator', builtin: '', convert: true });
  assert.throws(() => narrationRoute(man, 'fr'), /English or Telugu/);
});

test('a narrator needs a name, man or woman, and a calm clip with its exact words', () => {
  assert.throws(() => checkNarrator({ gender: 'm', calm: 'C:\\a.wav', calmText: 'Hello there.' }), /Give the narrator a name/);
  assert.throws(() => checkNarrator({ name: 'A', calm: 'C:\\a.wav', calmText: 'Hello there.' }), /man or a woman/);
  assert.throws(() => checkNarrator({ name: 'A', gender: 'f', calmText: 'Hello there.' }), /Choose the calm clip/);
  assert.throws(() => checkNarrator({ name: 'A', gender: 'f', calm: 'C:\\a.wav' }), /exact words of the calm clip/);
  assert.throws(() => checkNarrator({ name: 'A', gender: 'f', calm: 'C:\\a.wav', calmText: 'Hi.', tense: 'C:\\b.wav' }), /exact words of the tense clip/);
  assert.throws(() => checkNarrator({ name: 'A', gender: 'f', calm: 'C:\\a.txt', calmText: 'Hi.' }), /sound file/);
  const ok = checkNarrator({ name: '  Sweet   woman ', gender: 'f', calm: 'C:\\a.wav', calmText: ' Hello  there. ', telugu: 1 });
  assert.deepEqual(ok, { name: 'Sweet woman', gender: 'f', calm: 'C:\\a.wav', calmText: 'Hello there.', tense: '', tenseText: '', telugu: true, age: '', tones: [], suits: [], languages: [] }); // no tags given: none
});

test('the Maya job clones the narrator, or uses the Telugu reader, sentence by sentence', () => {
  const narrator = { name: 'N', gender: 'f', calm: '/n/calm.wav', calmText: 'Calm words.', tense: '/n/tense.wav', tenseText: 'Tense words.', telugu: false };
  const lines = splitScript('Calm one.\n\n[tense] Scary two.');
  const en = mayaJob({ model: '/m', narrator, lang: 'en', lines, outDir: '/out' });
  assert.deepEqual(en.voices, [{ id: 'calm', ref: '/n/calm.wav', text: 'Calm words.', lang: 'en' }, { id: 'tense', ref: '/n/tense.wav', text: 'Tense words.', lang: 'en' }]);
  assert.deepEqual(en.lines.map((l) => [l.voice, l.lang]), [['calm', 'en'], ['tense', 'en']]);
  assert.equal(en.lines[1].out, '/out/said-002.wav');
  const noTense = mayaJob({ model: '/m', narrator: { ...narrator, tense: '', tenseText: '' }, lang: 'en', lines, outDir: '/out' });
  assert.deepEqual(noTense.lines.map((l) => l.voice), ['calm', 'calm']);
  const te = mayaJob({ model: '/m', narrator, lang: 'te', lines, outDir: '/out' });
  assert.deepEqual(te.voices, []);
  assert.deepEqual(te.lines.map((l) => [l.voice, l.lang]), [['Charvi', 'te'], ['Charvi', 'te']]);
});

test('the join list puts the right silence between sentences and the finish makes an even-loudness MP3', () => {
  const list = concatList(['/w/a.wav', '/w/b.wav', "/w/it's.wav"], [0.55, 0.9, 0], { 0.55: '/w/gap-055.wav', 0.9: '/w/gap-090.wav' });
  assert.equal(list, "file '/w/a.wav'\nfile '/w/gap-055.wav'\nfile '/w/b.wav'\nfile '/w/gap-090.wav'\nfile '/w/it'\\''s.wav'\n");
  const args = finishArgs('/w/list.txt', '/out/story.mp3');
  assert.deepEqual(args.slice(0, 7), ['-y', '-hide_banner', '-f', 'concat', '-safe', '0', '-i']);
  assert.ok(args.includes('loudnorm=I=-16:TP=-1.5:LRA=11'));
  assert.equal(args.at(-1), '/out/story.mp3');
});
