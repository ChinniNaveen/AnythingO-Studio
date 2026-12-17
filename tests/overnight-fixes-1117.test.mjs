// 17 Nov 2026 overnight run of The Last Light: five Studio problems that threw away good work.
import test from 'node:test';
import assert from 'node:assert/strict';
import { characterEntries, visibleIn } from '../src/shot-prompt.mjs';
import { expectFor, readFrameCheck } from '../src/frame-check.mjs';
import { filmPlan, speakersNotInCast } from '../src/film-run.mjs';
import { parseDialogue } from '../electron/film-board.mjs';

const cast = ['Rudra', 'Surya', 'Meera', 'Arjun', 'Lakshmi', 'Diya'].map((name) => ({ name, kind: 'person', description: `${name} sheet` }));

test('a comma inside brackets keeps one person', () => {
  assert.deepEqual(characterEntries({ characters: 'Rudra (from behind, at the window)' }), ['Rudra (from behind, at the window)']);
  assert.deepEqual(characterEntries({ characters: 'Lakshmi and Diya (sitting in the background), Arjun' }), ['Lakshmi', 'Diya (sitting in the background)', 'Arjun']);
});

test('a person seen on the phone is still seen; "(on the phone)" alone is only heard', () => {
  const seen = visibleIn({ characters: 'Rudra (on the phone at the window), Surya' }, cast).map((c) => c.name);
  assert.deepEqual(seen.sort(), ['Rudra', 'Surya']);
  assert.deepEqual(visibleIn({ characters: 'Meera, Rudra (on the phone)' }, cast).map((c) => c.name), ['Meera']);
});

test('one person from behind is counted once', () => {
  const e = expectFor({ characters: 'Rudra (from behind, at the window)' }, cast);
  assert.equal(e.min, 1); assert.equal(e.max, 1);
});

test('background extras make it a crowd that is not counted as too many', () => {
  const e = expectFor({ characters: 'Meera, Surya, college students eating in the background (blurred extras)' }, cast);
  assert.equal(e.max, Infinity);
  assert.equal(readFrameCheck({ people_count: 10 }, e).ok, true);
});

test('in a group frame a sheet mismatch is a note, not a failure', () => {
  const e = expectFor({ characters: 'Rudra, Surya, Meera, Arjun' }, cast);
  const verdict = readFrameCheck({ people_count: 4, person_2_matches: false, person_2_differs: 'brown shirt, not a black hoodie' }, e);
  assert.equal(verdict.ok, true);
  assert.match(verdict.note, /does not match/);
  const two = expectFor({ characters: 'Meera, Surya' }, cast);
  assert.equal(readFrameCheck({ people_count: 2, person_1_matches: false }, two).ok, false);
});

test('a speaker with small words or an apostrophe is kept', () => {
  const lines = parseDialogue(`Rudra's girlfriend (off-screen, phone): "Stay out of the moonlight."  Rudra (voiceover): "That man's been there a while."\nVoice below: "Help!"`);
  assert.deepEqual(lines.map((l) => l.speaker), ["Rudra's girlfriend", 'Rudra', 'Voice below']);
  assert.equal(lines[0].screen, 'off-screen, phone');
  assert.deepEqual(parseDialogue('Meera (on screen): "Who\'s there?" Arjun: "Run."').map((l) => l.speaker), ['Meera', 'Arjun']);
});

test('H3 talking shots (the Like the Rain way): frame lengths, graph and no face limit', async () => {
  const { talkH3Frames, talkH3Graph, talkH3Prompt } = await import('../src/talk-h3.mjs');
  assert.equal(talkH3Frames(2), 73);
  assert.equal(talkH3Frames(5), 124);
  assert.equal(talkH3Frames(5.8), 141);
  assert.throws(() => talkH3Frames(8), /split the shot/);
  const g = talkH3Graph({ image: 'a.png', audio: 'v.wav', prompt: 'p', length: 124 });
  assert.equal(g[19].class_type, 'MiniMaxH3AddGuide');
  assert.deepEqual(g[19].inputs.audio, ['8', 0]);
  assert.equal(g[9].inputs.first_frame[0], '7');
  assert.match(talkH3Prompt({ action: 'They argue at the door.', lines: [{ speaker: 'Rudra', screen: 'on-screen', line: 'Stop!' }, { speaker: 'Surya', screen: 'off-screen', line: 'No.' }] }), /Rudra speaks/);
  const shot = { id: 't', number: '16.2', scene: '16', characters: 'Rudra, Surya, Arjun, Meera', lines: [{ speaker: 'Rudra', screen: 'on-screen', line: 'Stop!' }], start: 'a.png', audio: ['v.wav'], picked: '' };
  assert.match(filmPlan({ shots: [shot], cast }, { phased: true }).waiting[0].why, /more than two people/);
  const plan = filmPlan({ shots: [{ ...shot, talkRoute: 'h3' }], cast }, { phased: true });
  assert.equal(plan.waiting.length, 0);
  assert.equal(plan.steps[0].phase, 'talk');
});

test('a speaker missing from the cast is said before a run', () => {
  const shot = { id: 's1', number: '12.2', scene: '12', characters: 'Arjun', lines: [{ speaker: 'Neighbour', screen: '', line: 'Moon Walkers.' }], start: 'a.png', audio: [], picked: '' };
  assert.deepEqual(speakersNotInCast(shot, cast), ['Neighbour']);
  const plan = filmPlan({ shots: [shot], cast }, { phased: true });
  assert.equal(plan.stage, 'videos');
  assert.match(plan.waiting[0].why, /Neighbour speaks but is not in the film's characters/);
});
