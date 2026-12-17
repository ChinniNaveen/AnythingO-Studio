import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { speakLineTake, takeDirection, LINE_STRENGTH } from '../electron/film-voice.mjs';
import { importSound, readSoundPlan, soundView } from '../electron/film-sound.mjs';

// Issue #78: Sound speaks a storyboard line as a take, in the character's voice, steered by the cue's performance.
async function film() {
  const root = await mkdtemp(join(tmpdir(), 'voice-take-'));
  await writeFile(join(root, 'project.json'), JSON.stringify({ name: 'Take test' }));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ name: 'Take test', scenes: [{ scene: '1', title: 'One' }],
    cast: [{ name: 'Mira', description: 'A tired bus driver in her fifties, wearing a grey coat.' }],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Stop', takes: [], otherStills: [], audio: [],
      lines: [{ speaker: 'Mira', line: 'Last stop.' }, { speaker: 'Mira', line: 'Mind the step.' }] }] }));
  return root;
}

const fakeTools = (calls) => ({
  design: async (design, _line, out) => { calls.push(['design', design]); await writeFile(out, 'voice'); },
  speak: async (reference, text, feeling, out, strength) => { calls.push(['speak', reference, text, feeling, strength]); await writeFile(out, 'take'); },
});

test('performance direction becomes the feeling and strength of the take', () => {
  assert.deepEqual(takeDirection({ emotion: 'Sad', delivery: 'Whispering', pace: 'Slow', intensity: 'Low', notes: 'almost to herself' }),
    { feeling: 'Sad, whispering, slow pace, almost to herself', strength: LINE_STRENGTH.soft });
  assert.deepEqual(takeDirection({ intensity: 'High' }, 'calm'), { feeling: 'calm', strength: LINE_STRENGTH.strong });
  assert.deepEqual(takeDirection({ pace: 'Natural', delivery: 'Conversational' }), { feeling: '', strength: LINE_STRENGTH.normal });
});

test('a line is spoken in a voice designed once from the character, and each take is new', async () => {
  const root = await film();
  const calls = [];
  const first = await speakLineTake(root, { shotId: '1.1', index: 1, performance: { emotion: 'Urgent', intensity: 'High' } }, fakeTools(calls));
  assert.equal(calls[0][0], 'design');
  assert.match(calls[0][1], /tired bus driver/);
  assert.deepEqual(calls[1].slice(2), ['Mind the step.', 'Urgent', LINE_STRENGTH.strong]);
  assert.ok(existsSync(first.file));
  assert.equal(first.speaker, 'Mira');
  assert.match(first.name, /Mira · 1\.1 line 2 · take/);
  const second = await speakLineTake(root, { shotId: '1.1', index: 1, performance: {} }, fakeTools(calls));
  assert.equal(calls.filter(c => c[0] === 'design').length, 1, 'the saved voice is reused');
  assert.notEqual(second.file, first.file, 'an earlier take is never overwritten');
  assert.equal(calls.at(-1)[1], calls[1][1], 'the same voice speaks both takes');
});

test('a missing tool stops before anything is made and the sound plan stays as it was', async () => {
  const root = await film();
  const before = await readSoundPlan(root);
  const tools = { ...fakeTools([]), ready: () => { throw new Error('IndexTTS2 was not found on this PC. Choose it in Plugins > On this PC > Tools on this PC.'); } };
  await assert.rejects(speakLineTake(root, { shotId: '1.1', index: 0 }, tools), /Plugins > On this PC/);
  assert.deepEqual(await readSoundPlan(root), before);
  assert.equal(existsSync(join(root, 'flows-sound.json')), false);
});

test('a line that is gone or a speaker who is not in the film is refused plainly', async () => {
  const root = await film();
  await assert.rejects(speakLineTake(root, { shotId: '1.1', index: 5 }, fakeTools([])), /no longer in the shot/);
  await assert.rejects(speakLineTake(root, { shotId: '9.9', index: 0 }, fakeTools([])), /Shot not found/);
});

test('a spoken take is saved as a named project sound', async () => {
  const root = await film();
  const take = await speakLineTake(root, { shotId: '1.1', index: 0 }, fakeTools([]));
  const view = await importSound(root, 0, take.file, async () => ({ seconds: 1.25, audio: true, video: false }), take.name);
  const asset = view.assets.at(-1);
  assert.equal(asset.name, take.name);
  assert.equal(asset.durationMs, 1250);
  assert.equal(readFileSync((await soundView(root)).assets[0].file, 'utf8'), 'take');
});
