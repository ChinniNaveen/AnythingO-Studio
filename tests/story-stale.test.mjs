// 16 Nov 2026: stale shots when the story changes after frames, video or voice were made; the voice gate.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { storyChanges, linesNeedVoicesTool } from '../electron/agent-shots.mjs';
import { staleOf, storyPrint, staleWords } from '../src/story-stale.mjs';
import { voiceWait, linesNeedVoices } from '../src/voice-gate.mjs';
import { filmPlan } from '../src/film-run.mjs';

async function film(picks = { Meera: { status: 'picked' } }) {
  const root = await mkdtemp(join(tmpdir(), 'stale-'));
  const w = async (p, text = 'x') => { await mkdir(join(root, p, '..'), { recursive: true }); await writeFile(join(root, p), text); };
  await w('01-story/bible.json', JSON.stringify({ characters: { meera: { name: 'Meera' }, surya: { name: 'Surya' } } }));
  await w('05-voice/voice-picks.json', JSON.stringify(picks));
  await w('01-story/shots/scene-05/5.1.md', 'SHOT: 5.1 — Pen\nCHARACTERS: Meera\nACTION: Meera gives Surya the pen\nCAMERA: medium\nDIALOGUE: Meera: "Keep it."\nDURATION: 5\n');
  await w('01-story/shots/scene-05/5.2.md', 'SHOT: 5.2 — Reply\nCHARACTERS: Surya\nACTION: Surya nods\nCAMERA: close\nDIALOGUE: Surya: "I will."\nDURATION: 5\n');
  await w('01-story/shots/scene-05/5.3.md', 'SHOT: 5.3 — Rain\nCHARACTERS: none\nACTION: rain on glass\nCAMERA: wide\nDURATION: 5\n');
  await w('start.png', 'png'); await w('clip.mp4', 'mp4'); await w('line.wav', 'wav');
  return root;
}

test('a story change after the first frame and video marks them stale, and only them', async () => {
  const root = await film();
  await updateFilmDetails(root, { shotFrame: { id: 'scene-5-3', kind: 'start', file: join(root, 'start.png') } });
  await updateFilmDetails(root, { shotVideo: { id: 'scene-5-3', file: join(root, 'clip.mp4') } });
  assert.equal((await readFilmBoard(root)).shots.find((s) => s.id === 'scene-5-3').stale, null, 'fresh files are not stale');
  await updateFilmDetails(root, { shotDetails: { id: 'scene-5-3', cameraMove: 'slow push in' } });
  let shot = (await readFilmBoard(root)).shots.find((s) => s.id === 'scene-5-3');
  assert.deepEqual(shot.stale, { video: ['cameraMove'], fields: ['cameraMove'] }, 'a camera move only touches the video');
  await updateFilmDetails(root, { shotDetails: { id: 'scene-5-3', action: 'rain on the canteen glass' } });
  shot = (await readFilmBoard(root)).shots.find((s) => s.id === 'scene-5-3');
  assert.deepEqual(shot.stale.frames, ['action']);
  assert.match(staleWords(shot.stale), /^Its frames and video were made before the .*action.* changed\.$/);
  // A new first frame clears the frames, not the video.
  await updateFilmDetails(root, { shotFrame: { id: 'scene-5-3', kind: 'start', file: join(root, 'start.png') } });
  shot = (await readFilmBoard(root)).shots.find((s) => s.id === 'scene-5-3');
  assert.equal(shot.stale.frames, undefined); assert.ok(shot.stale.video);
});

test('files made before fingerprints are pinned on the first story edit, so that edit shows them stale', async () => {
  const root = await film();
  // Made earlier with no record (an older Studio): set the frame straight in the details file.
  await writeFile(join(root, 'flows-film-details.json'), JSON.stringify({ shotFrames: { 'scene-5-1': { start: join(root, 'start.png') } } }));
  assert.equal((await readFilmBoard(root)).shots[0].stale, null, 'unknown is never called stale');
  await updateFilmDetails(root, { shotDetails: { id: 'scene-5-1', action: 'Meera presses the pen into his hand' } });
  assert.deepEqual((await readFilmBoard(root)).shots[0].stale.frames, ['action']);
});

test('story_changes lists stale shots by scene, pins unknown ones, and keep clears one', async () => {
  const root = await film();
  await writeFile(join(root, 'flows-film-details.json'), JSON.stringify({ shotFrames: { 'scene-5-3': { start: join(root, 'start.png') } } }));
  const first = await storyChanges(root);
  assert.equal(first.stale_shots, 0, 'first call only remembers');
  await updateFilmDetails(root, { shotDetails: { id: 'scene-5-3', location: 'canteen' } });
  const after = await storyChanges(root);
  assert.equal(after.stale_shots, 1);
  assert.equal(after.scenes[0].scene, '5'); assert.equal(after.scenes[0].shots[0].shot, '5.3');
  assert.deepEqual(after.scenes[0].shots[0].changed, ['location']);
  const kept = await storyChanges(root, { keep: ['5.3'] });
  assert.equal(kept.stale_shots, 0);
});

test('a voice made before its lines changed always waits; the gate holds unpicked speakers', async () => {
  const root = await film();
  await updateFilmDetails(root, { shotVoice: { id: 'scene-5-1', files: [join(root, 'line.wav')] } });
  await updateFilmDetails(root, { shotFrame: { id: 'scene-5-1', kind: 'start', file: join(root, 'start.png') } });
  let board = await readFilmBoard(root);
  assert.equal(voiceWait(board.shots[0], board.cast, false), '');
  await updateFilmDetails(root, { shotDetails: { id: 'scene-5-1', dialogue: 'Meera: "Keep it safe for me."' } });
  board = await readFilmBoard(root);
  assert.ok(board.shots[0].stale.voice);
  assert.match(voiceWait(board.shots[0], board.cast, false), /lines changed after its voice/);
  // Surya has no picked voice: off, Studio may design one; on, the shot waits and gets no voice step.
  const surya = board.shots.find((s) => s.id === 'scene-5-2');
  assert.equal(voiceWait(surya, board.cast, false), '');
  assert.match(voiceWait(surya, board.cast, true), /picked voice for Surya/);
  const r = await linesNeedVoicesTool(root, { gate: true });
  assert.equal(r.gate, true);
  assert.deepEqual(r.scenes[0].shots.map((s) => [s.number, s.needs.map((n) => n.why)]), [['5.1', ['its lines changed after its voice was made']], ['5.2', ["Surya's voice is not picked yet"]]]);
  board = await readFilmBoard(root);
  assert.equal(board.voiceGate, true);
  const plan = filmPlan(board, {});
  assert.ok(!plan.steps.some((s) => s.shot.id === 'scene-5-2' && s.phase === 'voice'), 'no voice is designed for Surya');
  assert.equal(linesNeedVoices(board).length, 1);
});

test('fingerprints are stable and ignore unrelated fields', () => {
  const a = { action: 'x', lines: [{ speaker: 'Meera', line: 'Hi' }], title: 'A' };
  assert.deepEqual(storyPrint(a, 'frames'), storyPrint({ ...a, title: 'B' }, 'frames'));
  assert.equal(staleOf({ ...a, start: 'f.png' }, { frames: storyPrint(a, 'frames') }), null);
});

test('set_character_voice picks a reference clip: talking shots use it and the voice gate counts it', async () => {
  const { setCharacterVoice } = await import('../electron/agent-shots.mjs');
  const { makeShotVoices } = await import('../electron/film-voice.mjs');
  const root = await film();
  const clip = join(root, 'LL_SuryaA_calm.wav'); await writeFile(clip, 'wav');
  let board = await readFilmBoard(root);
  assert.match(voiceWait(board.shots.find((s) => s.id === 'scene-5-2'), board.cast, true), /Surya/);
  const r = await setCharacterVoice(root, { name: 'surya', file: clip });
  assert.equal(r.character, 'Surya'); assert.deepEqual(r.shots_with_lines, ['5.2']);
  board = await readFilmBoard(root);
  assert.equal(board.cast.find((c) => c.name === 'Surya').voice.status, 'picked');
  assert.equal(voiceWait(board.shots.find((s) => s.id === 'scene-5-2'), board.cast, true), '', 'the gate lets Surya talk now');
  // Making the shot's voice speaks with the clip and never designs one.
  const used = []; let designed = 0;
  await makeShotVoices(root, 'scene-5-2', { design: async () => { designed += 1; }, speak: async (reference, _text, _feel, out) => { used.push(reference); await writeFile(out, 'wav'); } });
  assert.deepEqual(used, [clip]); assert.equal(designed, 0);
  await assert.rejects(setCharacterVoice(root, { name: 'Nobody', file: clip }), /No character called Nobody/);
  await assert.rejects(setCharacterVoice(root, { name: 'Surya', file: join(root, 'missing.wav') }), /could not be found/);
  await setCharacterVoice(root, { name: 'Surya', file: '' });
  board = await readFilmBoard(root);
  assert.notEqual(board.cast.find((c) => c.name === 'Surya').voice?.status, 'picked');
});

test('frames: given shields user-supplied shot frames from stale.frames after character or story edits', async (t) => {
  const { setShotFrames } = await import('../electron/agent-shots.mjs');
  const { rm } = await import('node:fs/promises');
  const root = await film();
  t.after(() => rm(root, { recursive: true, force: true }));
  const img = join(root, 'frame.png');
  await writeFile(img, 'png');
  await updateFilmDetails(root, { makers: { frames: 'given' } });
  await setShotFrames(root, { shot: '5.1', start: img });
  await updateFilmDetails(root, { shotDetails: { id: 'scene-5-1', characters: 'Meera (updated wardrobe)', action: 'Updated action' } });
  const board = await readFilmBoard(root);
  const shot = board.shots.find((s) => s.id === 'scene-5-1');
  assert.equal(shot.stale?.frames, undefined, 'given frames are not marked stale on metadata edit');
  assert.equal(staleOf({ ...shot, start: img, action: 'new' }, { frames: storyPrint({ action: 'old' }, 'frames') }, { framesGiven: true }), null);
});
