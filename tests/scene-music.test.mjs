// #275 part 1a: a 3D Studio scene's music and beat cues.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { cleanCues, cuesInShot, findOnsets, musicTimeAt, normalizeMusic, shotStarts, snapToCue, tempoOf } from '../src/scene-music.mjs';

/** A quiet hiss with a short decaying hit at each time (seconds), 8 kHz. */
function clicks(times, seconds = 8, rate = 8000) {
  const s = new Int16Array(seconds * rate);
  let seed = 7; const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed / 0x7fffffff - 0.5) * 200; };
  for (let i = 0; i < s.length; i += 1) s[i] = noise();
  for (const t of times) { const at = Math.round(t * rate); for (let k = 0; k < 400 && at + k < s.length; k += 1) s[at + k] = Math.round(Math.sin(k * 0.9) * 20000 * Math.exp(-k / 80)); }
  return s;
}

test('beat cues are found to the millisecond, with the tempo', () => {
  const beats = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.293, 6, 6.5, 7];
  const { onsets, bpm } = findOnsets(clicks(beats));
  assert.equal(onsets.length, beats.length, `found ${onsets.map((o) => o.time).join(', ')}`);
  for (const [i, t] of beats.entries()) assert.ok(Math.abs(onsets[i].time - t) <= 0.002, `${t} found at ${onsets[i].time}`);
  assert.equal(bpm, 120);
  assert.deepEqual(findOnsets(clicks([], 3)).onsets, [], 'a quiet hiss has no cues');
  assert.equal(findOnsets(new Int16Array(10)).onsets.length, 0, 'too short');
});

test('the tempo reads in the usual range and needs enough beats', () => {
  assert.equal(tempoOf([0, 0.6, 1.2, 1.8, 2.4, 3]), 100);
  assert.equal(tempoOf([0, 0.25, 0.5, 0.75, 1, 1.25, 1.5]), 120, '240 reads as 120');
  assert.equal(tempoOf([0, 1]), 0);
});

test('music and cues are cleaned: a sound file, cues sorted to the millisecond, at most 400', () => {
  assert.equal(normalizeMusic({ file: 'D:/m/song.txt' }), null);
  assert.equal(normalizeMusic(null), null);
  assert.deepEqual(normalizeMusic({ file: ' D:/m/song.mp3 ', offset: 1.23456, cues: [5.2934, { time: 1, label: ' drop ' }, { time: -1 }, 'x', { time: 1 }] }),
    { file: 'D:/m/song.mp3', offset: 1.235, cues: [{ time: 1, label: 'drop' }, { time: 5.293 }] });
  assert.equal(cleanCues(Array.from({ length: 500 }, (_, i) => i)).length, 400);
  assert.deepEqual(normalizeMusic({ file: 'a.wav', offset: 0, cues: [] }), { file: 'a.wav' });
});

test('scene time, music time and the cues in each shot', () => {
  const plan = { shots: [{ duration: 4 }, { duration: 3 }, { duration: 5 }], music: { file: 'a.mp3', offset: 2, cues: [{ time: 3 }, { time: 7.5, label: 'chorus' }, { time: 9.25 }, { time: 20 }] } };
  assert.deepEqual(shotStarts(plan.shots), { starts: [0, 4, 7], total: 12 });
  assert.deepEqual(musicTimeAt(plan, 1, 1.5), { scene: 5.5, music: 7.5 });
  assert.deepEqual(cuesInShot(plan, 0).map((c) => c.at), [1]);
  assert.deepEqual(cuesInShot(plan, 1), [{ time: 7.5, label: 'chorus', at: 1.5 }]);
  assert.deepEqual(cuesInShot(plan, 2).map((c) => c.at), [0.25]);
  assert.equal(snapToCue(7.43, plan.music.cues), 7.5);
  assert.equal(snapToCue(7.3, plan.music.cues), 7.3, 'too far to snap');
});

test('the scene plan keeps its music, and set_music / set_cues change it with plain refusals', async () => {
  const { normalizeScenePlan } = await import('../electron/scene-plan.mjs');
  const { applySceneCommands, describeScene } = await import('../electron/scene-commands.mjs');
  const base = { title: 'S', characters: [], shots: [{ id: 'a', title: 'A', duration: 4 }, { id: 'b', title: 'B', duration: 3 }] };
  assert.deepEqual(normalizeScenePlan({ ...base, music: { file: 'D:/m/song.mp3', offset: 2, cues: [5.2934] } }).music, { file: 'D:/m/song.mp3', offset: 2, cues: [{ time: 5.293 }] });
  assert.equal(normalizeScenePlan({ ...base, music: { file: 'D:/m/notes.txt' } }).music, undefined);
  const plan = normalizeScenePlan(base);
  assert.throws(() => applySceneCommands(plan, [{ op: 'set_cues', cues: [1] }]), /music first/);
  assert.throws(() => applySceneCommands(plan, [{ op: 'set_music', file: 'D:/m/clip.mp4' }]), /Choose a sound file/);
  let { plan: next, results } = applySceneCommands(plan, [{ op: 'set_music', file: 'D:/m/song.mp3', offset: 1.5 }, { op: 'set_cues', cues: [{ time: 3.5, label: 'drop' }, 2] }]);
  assert.deepEqual(next.music, { file: 'D:/m/song.mp3', offset: 1.5, cues: [{ time: 2 }, { time: 3.5, label: 'drop' }] });
  assert.deepEqual(results[1], { cues: 2 });
  assert.throws(() => applySceneCommands(next, [{ op: 'set_cues', cues: [{ time: 'soon' }] }]), /Cue 1 needs a time/);
  const told = describeScene(next, { clock: { frame: 0, fps: 12, playing: false }, canEdit: true });
  assert.deepEqual(told.music.cues, [{ time: 2, scene_time: 0.5 }, { time: 3.5, scene_time: 2, label: 'drop' }]);
  assert.ok(told.capabilities.commands.includes('set_music') && told.capabilities.commands.includes('set_cues'));
  ({ plan: next } = applySceneCommands(next, [{ op: 'set_music', file: '' }]));
  assert.equal(next.music, undefined, 'file "" takes the music off');
});

test('cut_beats finds the cues in a real sound file with ffmpeg', async (t) => {
  const { spawnSync } = await import('node:child_process');
  const { writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const ffmpeg = (await import('ffmpeg-static')).default;
  if (!ffmpeg) { t.skip('no ffmpeg'); return; }
  const dir = await mkdtemp(join(tmpdir(), 'beats-'));
  // A 44.1 kHz stereo WAV with hits at known times, so the 8 kHz decode and the placement are both checked.
  const rate = 44100; const times = [0.4, 0.9, 1.4, 1.9, 2.4, 2.9, 3.293];
  const frames = Math.round(4 * rate); const data = Buffer.alloc(frames * 4);
  for (const at of times) { const s = Math.round(at * rate); for (let k = 0; k < 2000 && s + k < frames; k += 1) { const v = Math.round(Math.sin(k * 0.2) * 22000 * Math.exp(-k / 400)); data.writeInt16LE(v, (s + k) * 4); data.writeInt16LE(v, (s + k) * 4 + 2); } }
  const head = Buffer.alloc(44); head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  const file = join(dir, 'hits.wav'); await writeFile(file, Buffer.concat([head, data]));
  const { createCutTools } = await import('../electron/cut-tools.mjs');
  const tools = createCutTools({ filmRoot: () => '', defaultFolder: () => dir, extraRoots: () => [], info: async () => ({ seconds: 4, audio: true }),
    ffmpeg: async (args) => { const r = spawnSync(ffmpeg, args); if (r.status) throw new Error(String(r.stderr)); return String(r.stderr); } });
  const got = await tools.person('cut_beats', { path: file });
  assert.equal(got.onsets.length, times.length, got.onsets.map((o) => o.time).join(', '));
  for (const [i, at] of times.entries()) assert.ok(Math.abs(got.onsets[i].time - at) <= 0.003, `${at} found at ${got.onsets[i].time}`);
  assert.ok(Math.abs(got.seconds - 4) < 0.01);
});

test('a time in the scene is found in the playback range, and another song drops the old cues', async () => {
  const { frameForSceneTime } = await import('../src/scene-music.mjs');
  const { applySceneCommands } = await import('../electron/scene-commands.mjs');
  const { normalizeScenePlan } = await import('../electron/scene-plan.mjs');
  const plan = normalizeScenePlan({ title: 'S', characters: [], shots: [{ id: 'a', title: 'A', duration: 4 }, { id: 'b', title: 'B', duration: 3 }] });
  let { plan: p } = applySceneCommands(plan, [{ op: 'set_music', file: 'D:/m/one.mp3', offset: 2 }, { op: 'set_cues', cues: [3, 4] }]);
  ({ plan: p } = applySceneCommands(p, [{ op: 'set_music', file: 'D:/m/two.mp3' }]));
  assert.deepEqual(p.music, { file: 'D:/m/two.mp3' });
  ({ plan: p } = applySceneCommands(p, [{ op: 'set_music', file: 'D:/m/two.mp3', offset: 1 }]));
  assert.deepEqual(p.music, { file: 'D:/m/two.mp3', offset: 1 }, 'the same song keeps its settings');
  const all = [{ index: 0, duration: 4 }, { index: 1, duration: 3 }];
  assert.deepEqual(frameForSceneTime(plan, all, 12, 5), { index: 1, frame: 48 + 12 });
  assert.deepEqual(frameForSceneTime(plan, [all[1]], 12, 5), { index: 1, frame: 12 });
  assert.deepEqual(frameForSceneTime(plan, [all[0]], 12, 5), { index: 1, frame: -1 }, 'outside the range');
});
