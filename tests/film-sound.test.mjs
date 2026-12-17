import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSoundCues, soundAssembly, waveformPeaks } from '../electron/film-sound.mjs';

const parts = [
  { id: 's1', scene: 'a', file: 'one.mp4', start: 0, seconds: 2 },
  { id: 's2', scene: 'a', file: 'two.mp4', start: 2, seconds: 3 },
  { id: 's3', scene: 'b', file: 'three.mp4', start: 5, seconds: 2 },
];
const sound = { id: 'source', file: 'sound.wav', name: 'Sound', durationMs: 7000 };
const cue = { id: 'cue', assetId: 'source', name: 'Rain', track: 'ambience', scope: 'scene', target: 'a',
  offsetMs: 250, inMs: 100, outMs: 6100, volume: .5 };

test('cues use actual picture timing and can cross cuts', () => {
  const plan = { assets: [sound], cues: [cue, { ...cue, id: 'door', track: 'effects', scope: 'shot', target: 's3', offsetMs: 300 }], pictureSound: false };
  const clips = resolveSoundCues(plan, parts);
  assert.deepEqual(clips.map(c => [c.startMs, c.inMs, c.outMs]), [[250, 100, 6100], [5300, 100, 1800]]);
  const assembly = soundAssembly('Film', parts, clips, plan.pictureSound);
  assert.deepEqual(assembly.clips.map(c => [c.kind, c.startMs, c.volume]), [
    ['video', 0, 0], ['video', 0, 0], ['video', 0, 0], ['audio', 250, .5], ['audio', 5300, .5],
  ]);
});

test('a missing shot anchor is reported instead of silently shifted to the film start', () => {
  assert.throws(() => resolveSoundCues({ assets: [sound], cues: [{ ...cue, scope: 'shot', target: 'missing' }] }, parts), /no longer in the cut/);
});

test('waveform samples report real peaks across the source', () => {
  const pcm = Buffer.alloc(8);
  [0, -16384, 0, 8192].forEach((value, i) => pcm.writeInt16LE(value, i * 2));
  assert.deepEqual(waveformPeaks(pcm, 2), [.5, .25]);
});
