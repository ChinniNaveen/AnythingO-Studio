// Studio Cut film mix lanes (#166 part A): Score, Songs, Dialogue, Effects and Ambience, each with level, mute and solo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LANE_IDS, SOUND_LANES, commandSchemas, cutSummary, duckRanges, edit, newCut, readCut, soundLevel, undo } from '../src/cut-model.mjs';
import { exportArgs } from '../electron/cut-render.mjs';
import { addFilesCommand, soundLaneFor } from '../src/cut-timeline.mjs';
import { playAt } from '../src/cut-preview.mjs';

const media = { '/f/talk.mp4': { seconds: 10, audio: true, video: true }, '/f/score.mp3': { seconds: 60, audio: true, video: false }, '/f/line.wav': { seconds: 3, audio: true, video: false }, '/f/rain.wav': { seconds: 30, audio: true, video: false }, '/f/boom.wav': { seconds: 2, audio: true, video: false } };
const text = { fontFile: () => 'font.ttf', textFile: () => 'text.txt' };
const graph = (cut) => { const { args } = exportArgs(cut, 'x.mp4', text); return args[args.indexOf('-filter_complex') + 1]; };
const lane = (cut, id) => cut.lanes.find((l) => l.id === id);
function mix() {
  let cut = newCut();
  for (const step of [
    { command: 'addItem', lane: 'video', start: 0, path: '/f/talk.mp4', length: 6 },
    { command: 'addItem', lane: 'sound', start: 0, path: '/f/score.mp3', length: 10 },
    { command: 'addItem', lane: 'dialogue', start: 7, path: '/f/line.wav' },
    { command: 'addItem', lane: 'ambience', start: 0, path: '/f/rain.wav', length: 10 },
    { command: 'addItem', lane: 'effects', start: 2, path: '/f/boom.wav' },
  ]) cut = edit(cut, step, { media }).cut;
  return cut;
}

test('a new cut has the five sound lanes, and a cut from before opens with them added and exports the same', () => {
  assert.deepEqual(newCut().lanes.map((l) => [l.id, l.kind]), [['video', 'video'], ['title', 'title'], ['caption', 'caption'], ['sound', 'sound'], ['songs', 'sound'], ['dialogue', 'sound'], ['effects', 'sound'], ['ambience', 'sound'], ['overlay', 'overlay']]); // #244 added the overlay lane
  assert.deepEqual(SOUND_LANES, ['sound', 'songs', 'dialogue', 'effects', 'ambience']);
  // A cut saved before #166 had only four lanes.
  let old = newCut(); old.lanes = old.lanes.slice(0, 4);
  old = edit(edit(old, { command: 'addItem', lane: 'video', start: 0, path: '/f/talk.mp4', length: 4 }, { media }).cut, { command: 'addItem', lane: 'sound', start: 0, path: '/f/score.mp3', length: 4 }, { media }).cut;
  const before = graph(old);
  const opened = readCut(JSON.parse(JSON.stringify(old)));
  assert.deepEqual(opened.lanes.map((l) => l.id), LANE_IDS);
  assert.equal(graph(opened), before, 'the export is the same');
  // #270: lane ids are no longer a fixed list (lanes can be added), so the schema takes any lane id, these included.
  for (const name of ['addItem', 'move']) { const lane = commandSchemas().find((s) => s.title === name).properties.lane; assert.ok(new RegExp(lane.pattern).test('dialogue') && /dialogue/.test(lane.description), `${name} takes the new lanes`); }
});

test('a lane\'s level, mute and solo change what Play and the export hear, and undo puts them back', () => {
  let cut = mix();
  const score = lane(cut, 'sound').items[0]; const line = lane(cut, 'dialogue').items[0];
  assert.equal(soundLevel(cut, score, 3), 1);
  cut = edit(cut, { command: 'setLane', lane: 'sound', level: 0.5 }).cut;
  assert.equal(soundLevel(cut, score, 3), 0.5, 'the lane level scales its items');
  assert.match(graph(cut), /volume=0\.5,adelay=0\|0/);
  cut = edit(cut, { command: 'setLane', lane: 'dialogue', solo: true }).cut;
  assert.equal(soundLevel(cut, score, 3), 0, 'with dialogue solo the score is not heard');
  assert.equal(soundLevel(cut, line, 8), 1);
  assert.equal(soundLevel(cut, cut.lanes[0].items[0], 3), 0, 'nor the clips\' own sound');
  assert.equal((graph(cut).match(/adelay/g) || []).length, 1, 'only the dialogue is mixed in the export');
  assert.match(graph(cut), /overlay/, 'pictures still show');
  assert.deepEqual(cutSummary(cut).lanes.filter((l) => l.solo || l.level).map((l) => [l.lane, l.solo, l.level]), [['sound', undefined, 0.5], ['dialogue', true, undefined]]);
  assert.throws(() => edit(cut, { command: 'setLane', lane: 'sound', level: 3 }), /at most 2/);
  assert.throws(() => edit(cut, { command: 'setLane', lane: 'sound' }), /needs muted, solo, level or dip/);
  cut = undo(undo(cut).cut).cut;
  assert.equal(lane(cut, 'sound').level, undefined); assert.equal(lane(cut, 'dialogue').solo, undefined);
});

test('music, songs and ambience dip under talking; dialogue and effects do not', () => {
  const cut = edit(mix(), { command: 'setMix', duck: true }).cut;
  assert.deepEqual(duckRanges(cut), [{ from: 0, to: 6 }, { from: 7, to: 10 }], 'talking in a clip and on the dialogue lane');
  assert.ok(Math.abs(soundLevel(cut, lane(cut, 'sound').items[0], 3) - 10 ** (-10 / 20)) < 1e-6, 'the score dips the whole amount');
  assert.ok(Math.abs(soundLevel(cut, lane(cut, 'ambience').items[0], 3) - 10 ** (-6 / 20)) < 1e-6, 'the ambience dips a little less');
  assert.equal(soundLevel(cut, lane(cut, 'effects').items[0], 3), 1, 'the effects do not');
  const g = graph(cut);
  assert.equal((g.match(/:eval=frame/g) || []).length, 2, 'the export dips the score and the ambience only');
});

test('sound files go to a lane by their name, sounds move between sound lanes, and Play hears every sound lane', () => {
  assert.equal(soundLaneFor('D:\\Film\\05-voice\\sky-line-03.wav'), 'dialogue');
  assert.equal(soundLaneFor('whoosh_sfx.wav'), 'effects');
  assert.equal(soundLaneFor('city-amb.mp3'), 'ambience');
  assert.equal(soundLaneFor('blackout-superhero-fight.mp3'), 'sound');
  const drop = addFilesCommand(['/f/a.mp4', '/f/score.mp3', '/f/sky-voice.wav', '/f/rain-amb.wav'], 0);
  // #270: the drop names no lane; Studio puts each file on the lane for it, so the check is where they end up.
  const dropMedia = { '/f/a.mp4': { seconds: 4, audio: true, video: true }, '/f/score.mp3': { seconds: 60, audio: true, video: false }, '/f/sky-voice.wav': { seconds: 2, audio: true, video: false }, '/f/rain-amb.wav': { seconds: 20, audio: true, video: false } };
  const dropped = edit(newCut(), drop, { media: dropMedia }).cut;
  assert.deepEqual(['/f/a.mp4', '/f/score.mp3', '/f/sky-voice.wav', '/f/rain-amb.wav'].map((p) => dropped.lanes.find((l) => l.items.some((i) => i.path === p)).id), ['video', 'sound', 'dialogue', 'ambience']);
  let cut = mix();
  cut = edit(cut, { command: 'move', id: lane(cut, 'effects').items[0].id, start: 2, lane: 'songs' }).cut;
  assert.equal(lane(cut, 'songs').items.length, 1);
  assert.throws(() => edit(cut, { command: 'move', id: lane(cut, 'songs').items[0].id, start: 2, lane: 'video' }), /can't go on the video lane|no picture/);
  assert.equal(playAt(cut, 2.5).sounds.length, 3, 'score, ambience and the moved effect all play');
});

test('the dialogue lane dips the music too, each lane by its own amount (ambience less), and undo puts a dip back', () => {
  let cut = edit(mix(), { command: 'setMix', duck: true }).cut;
  assert.deepEqual(duckRanges(cut), [{ from: 0, to: 6 }, { from: 7, to: 10 }], 'the talking clip and the dialogue line');
  const score = lane(cut, 'sound').items[0]; const rain = lane(cut, 'ambience').items[0];
  const db = (gain) => Math.round(20 * Math.log10(gain) * 10) / 10;
  assert.equal(db(soundLevel(cut, score, 8.5)), -10, 'the score dips 10 dB under the line');
  assert.equal(db(soundLevel(cut, rain, 8.5)), -6, 'the ambience dips 60% as much');
  cut = edit(cut, { command: 'setLane', lane: 'ambience', dip: 0 }).cut;
  assert.equal(soundLevel(cut, rain, 8.5), 1, 'a dip of 0 never dips');
  assert.equal((graph(cut).match(/:eval=frame/g) || []).length, 1, 'only the score is dipped in the export');
  cut = edit(cut, { command: 'setLane', lane: 'sound', dip: 20 }).cut;
  assert.equal(db(soundLevel(cut, score, 8.5)), -20);
  assert.throws(() => edit(cut, { command: 'setLane', lane: 'dialogue', dip: 6 }), /Only the score, songs and ambience/);
  cut = undo(undo(cut).cut).cut;
  assert.equal(lane(cut, 'ambience').dip, undefined); assert.equal(lane(cut, 'sound').dip, undefined);
});
