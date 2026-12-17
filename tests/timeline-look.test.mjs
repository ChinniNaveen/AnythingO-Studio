// 21 Nov 2026 (Naveen's timeline screenshot): each track shows its number (V1, A1) above its name, the numbers are the
// ones an agent names, and each clip says what is in it: the shot's title, the song's name, or the words it speaks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cutSummary, edit, newCut } from '../src/cut-model.mjs';
import { clipLabel, soundFor, trackTag, trackTitle } from '../src/cut-labels.mjs';
import { clipShots } from '../src/cut-grid.mjs';

const media = { '/f/a.mp4': { seconds: 5, audio: true, video: true }, '/f/theme.mp3': { seconds: 9, audio: true, video: false }, '/f/narration.mp3': { seconds: 4, audio: true, video: false } };
const lane = (cut, id) => cut.lanes.find((l) => l.id === id);

test('track numbers count the tracks on screen: the score is A1 and the narration A2, with no gap for empty lanes', () => {
  let cut = edit(newCut(), { command: 'addItem', lane: 'video', start: 0, path: '/f/a.mp4' }, { media }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'sound', start: 0, path: '/f/theme.mp3' }, { media }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'dialogue', start: 1, path: '/f/narration.mp3' }, { media }).cut;
  assert.deepEqual(['video', 'sound', 'dialogue', 'songs', 'title'].map((id) => trackTag(cut, lane(cut, id))), ['V1', 'A1', 'A2', '', '']);
  assert.deepEqual(['video', 'sound', 'dialogue', 'title'].map((id) => trackTitle(cut, lane(cut, id))), ['Video', 'Score', 'Dialogue', 'Titles']);
  // An agent's A2 is the track the screen calls A2.
  const moved = edit(cut, { command: 'addItem', lane: 'A2', start: 6, path: '/f/narration.mp3' }, { media });
  assert.equal(moved.done.lane, 'dialogue');
  // A number past the tracks on screen goes on through the empty lanes, never onto a track with another number.
  assert.deepEqual(['A3', 'A4', 'A5'].map((n) => edit(cut, { command: 'addItem', lane: n, start: 20, path: '/f/theme.mp3' }, { media }).done.lane), ['songs', 'effects', 'ambience']);
  assert.throws(() => edit(cut, { command: 'addItem', lane: 'A6', start: 20, path: '/f/theme.mp3' }, { media }), /There is no lane "A6"/);
  // cut_read gives each numbered lane its number.
  assert.deepEqual(cutSummary(cut).lanes.filter((l) => l.track).map((l) => [l.lane, l.track]), [['video', 'V1'], ['sound', 'A1'], ['dialogue', 'A2']]);
});

test('a second video track: V2 above V1, both called Video; a typed name stays as typed', () => {
  let cut = edit(newCut(), { command: 'addLane', kind: 'video', keep: true }).cut;
  assert.equal(trackTag(cut, lane(cut, 'video-2')), 'V2');
  assert.equal(trackTitle(cut, lane(cut, 'video-2')), 'Video');
  cut = edit(cut, { command: 'setLane', lane: 'video-2', name: 'B-roll 2' }).cut;
  assert.equal(trackTitle(cut, lane(cut, 'video-2')), 'B-roll 2', 'the person\'s own name keeps its number');
  // An empty lane just added (not kept) has no number on screen, and an agent's V2 still reaches it.
  const fresh = edit(newCut(), { command: 'addLane', kind: 'video' }).cut;
  assert.equal(trackTag(fresh, lane(fresh, 'video-2')), '');
  assert.equal(edit(fresh, { command: 'addItem', lane: 'V2', start: 0, path: '/f/a.mp4' }, { media }).done.lane, 'video-2');
  // An empty video-2 and a kept video-3: V2 on screen is video-3, and V3 reaches the empty video-2.
  const both = edit(edit(newCut(), { command: 'addLane', kind: 'video' }).cut, { command: 'addLane', kind: 'video', keep: true }).cut;
  assert.deepEqual(both.lanes.filter((l) => l.kind === 'video').map((l) => [l.id, trackTag(both, l)]), [['video', 'V1'], ['video-2', ''], ['video-3', 'V2']]);
  assert.deepEqual(['V2', 'V3'].map((n) => edit(both, { command: 'addItem', lane: n, start: 0, path: '/f/a.mp4' }, { media }).done.lane), ['video-3', 'video-2']);
});

test('a clip says what is in it: the shot title, the song name, a voice clip\'s words; otherwise the file name', () => {
  const clip = { id: 'v1', start: 0, path: 'D:\\films\\Bridge\\06-video\\arrival.mp4' };
  const { byClip } = clipShots([clip], [{ number: '1.1', title: 'Arrival', file: 'D:/films/Bridge/06-video/arrival.mp4' }]);
  assert.deepEqual(byClip.get('v1'), { number: '1.1', scene: '', title: 'Arrival' });
  assert.deepEqual(clipLabel(clip, { shot: byClip.get('v1') }), { text: 'Arrival', words: false });
  assert.deepEqual(clipLabel(clip, { shot: { number: '1.1', title: '' } }), { text: 'arrival.mp4', words: false });
  const library = [{ kind: 'voice', file: 'D:/sounds/asha.mp3', name: 'Asha', text: ' The bridge   was the last thing standing. ' }, { kind: 'music', file: 'D:/sounds/night.mp3', name: 'Night theme' }];
  assert.deepEqual(clipLabel({ path: 'd:\\SOUNDS\\asha.mp3' }, { sound: soundFor(library, 'd:\\SOUNDS\\asha.mp3') }), { text: '“The bridge was the last thing standing.”', words: true });
  assert.deepEqual(clipLabel({ path: 'D:/sounds/night.mp3' }, { sound: soundFor(library, 'D:/sounds/night.mp3') }), { text: 'Night theme', words: false });
  assert.deepEqual(clipLabel({ path: 'D:/sounds/other.wav' }, { sound: soundFor(library, 'D:/sounds/other.wav') }), { text: 'other.wav', words: false });
  assert.equal(soundFor(null, 'x'), null);
});
