import test from 'node:test';
import assert from 'node:assert/strict';
import { EMOTION_TO_RAGA, RAGAS, melakarta, ragaLine, ragaPitchClasses, ragasFor, tonicOf } from '../src/ragas.mjs';
import { BLEND_RULES, notesBrief, notesMessages } from '../src/music-notes.mjs';
import { songRequest, songTags } from '../src/song-maker.mjs';

test('the 72 melakartas follow the chakra rule (checked against known scales) and 19 janyas are added', () => {
  const known = { 8: [0, 1, 3, 5, 7, 8, 10], 15: [0, 1, 4, 5, 7, 8, 11], 22: [0, 2, 3, 5, 7, 9, 10], 26: [0, 2, 4, 5, 7, 8, 10], 29: [0, 2, 4, 5, 7, 9, 11], 65: [0, 2, 4, 6, 7, 9, 11], 72: [0, 3, 4, 6, 7, 10, 11] };
  for (const [n, scale] of Object.entries(known)) assert.deepEqual(melakarta(Number(n)), scale, `mela ${n}`);
  assert.equal(Object.values(RAGAS).filter((r) => r.type === 'melakarta').length, 72);
  assert.equal(Object.values(RAGAS).filter((r) => r.type === 'janya').length, 19);
  for (const ids of Object.values(EMOTION_TO_RAGA)) for (const id of ids) assert.ok(RAGAS[id], id);
});

test('a raga is picked from the feeling: a Write the notes mood or a feeling in words', () => {
  assert.equal(ragasFor('sad')[0].id, 'shivaranjani');
  assert.equal(ragasFor('heroic')[0].id, 'vakulabharanam');
  assert.equal(ragasFor('bittersweet longing turning to hope')[0].id, 'mechakalyani');
  assert.deepEqual(ragasFor('other'), []);
  assert.equal(tonicOf('B flat major'), 10);
  assert.equal(ragaLine('charukesi', 'D minor'), 'Charukesi (Sa = D): up D E F# G A Bb C D, down D C Bb A G F# E D. Mood: intense longing, bittersweet.');
  assert.deepEqual(ragaPitchClasses('mohanam', 'C major'), [0, 2, 4, 7, 9]);
});

test('Write the notes tells the writer the raga and to blend the notes (legato, gate 1.1, one hall), unless blend is off', () => {
  const brief = notesBrief({ mood: 'sad', describe: 'rain on a dry village', raga: 'charukesi', settings: { key: 'D minor' } });
  assert.equal(brief.raga, 'charukesi');
  assert.equal(brief.blend, true);
  const [system, user] = notesMessages(brief, {});
  assert.match(user.content, /Raga: Charukesi \(Sa = D\).*tihai.*raga's notes win/);
  for (const rule of BLEND_RULES) assert.ok(system.content.includes(rule));
  assert.match(system.content, /"c80_db": 6/);
  const plain = notesBrief({ mood: 'sad', describe: 'x', raga: 'not-a-raga', blend: false });
  assert.equal(plain.raga, '');
  const [system2, user2] = notesMessages(plain, {});
  assert.ok(!system2.content.includes('c80_db'));
  assert.doesNotMatch(user2.content, /Raga:/);
});

test('a song can carry a raga colour in its tags', () => {
  const lyrics = '[verse]\n' + 'word '.repeat(25) + '\n[chorus]\nhello';
  assert.match(songTags(songRequest({ title: 'T', lyrics, emotion: 'longing', raga: 'abheri' })), /longing, Abheri raga colour$/);
  assert.doesNotMatch(songTags(songRequest({ title: 'T', lyrics, raga: 'nope' })), /raga/);
});
