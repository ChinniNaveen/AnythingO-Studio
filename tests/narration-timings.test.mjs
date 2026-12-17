import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, newCut } from '../src/cut-model.mjs';
import {
  TIMINGS_VERSION,
  timingsPathFor,
  proportionalWordTimes,
  buildNarrationTimings,
  parseNarrationTimings,
  timingsToCaptionItems,
  snapClipsToBeats,
  snapShotsToCues,
} from '../src/narration-timings.mjs';

test('timingsPathFor derives <stem>.timings.json sidecar path cleanly', () => {
  assert.equal(timingsPathFor('C:\\Sound\\story-v001.mp3'), 'C:\\Sound\\story-v001.timings.json');
  assert.equal(timingsPathFor('/audio/voice.wav'), '/audio/voice.timings.json');
  assert.equal(timingsPathFor('clip'), 'clip.timings.json');
});

test('proportionalWordTimes produces monotonic offsets within duration for cut-model highlight', () => {
  const times = proportionalWordTimes('Rain falls softly on the roof', 3.0);
  assert.equal(times.length, 6);
  assert.equal(times[0], 0);
  for (let i = 1; i < times.length; i += 1) {
    assert.ok(times[i] >= times[i - 1], `word ${i} must not go backwards`);
    assert.ok(times[i] < 3.0, `word ${i} must start before clip end`);
  }
  assert.deepEqual(proportionalWordTimes('   ', 2), []);
});

test('buildNarrationTimings + parseNarrationTimings round-trip sentence, pause, and word timestamps', () => {
  const timings = buildNarrationTimings({
    sentences: [
      { text: 'The train arrived at midnight.', mood: 'calm' },
      { text: 'Run now!', mood: 'tense' },
    ],
    durations: [2.4, 1.1],
    pauses: [0.55, 0],
    narrator: 'Maya',
    lang: 'en',
    audioFile: 'intro-v001.mp3',
  });
  assert.equal(timings.version, TIMINGS_VERSION);
  assert.equal(timings.segments.length, 2);
  assert.equal(timings.segments[0].start, 0);
  assert.equal(timings.segments[0].end, 2.4);
  assert.equal(timings.segments[0].pauseAfter, 0.55);
  assert.equal(timings.segments[1].start, 2.95);
  assert.equal(timings.segments[1].end, 4.05);
  assert.equal(timings.totalSeconds, 4.05);
  assert.equal(timings.segments[0].words.length, 5);
  assert.equal(timings.segments[1].words.length, 2);

  const parsed = parseNarrationTimings(JSON.stringify(timings));
  assert.equal(parsed.totalSeconds, 4.05);
  assert.equal(parsed.segments[1].text, 'Run now!');
  assert.throws(() => parseNarrationTimings('not json'), /timings/i);
});

test('timingsToCaptionItems generates valid cut-model batch commands with word highlights', () => {
  const timings = buildNarrationTimings({
    sentences: [
      { text: 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen.', mood: 'calm' },
      { text: 'Short final line.', mood: 'tense' },
    ],
    durations: [4.2, 1.5],
    pauses: [0.5, 0],
  });

  const commands = timingsToCaptionItems({
    timings,
    clipStart: 2.0,
    styleId: 'bold',
    lane: 'caption',
    highlightColour: '#FFD400',
    maxWordsPerCaption: 7,
  });
  assert.equal(commands.length, 3, '14-word sentence should split into 2 readable chunks + 1 final sentence');
  assert.equal(commands[0].command, 'addItem');
  assert.equal(commands[0].lane, 'caption');
  assert.equal(commands[0].start, 2.0);
  assert.equal(commands[0].style.house, 'bold');
  assert.equal(commands[0].highlight.colour, '#FFD400');

  // Verify every generated command passes real src/cut-model.mjs validation!
  const cut = newCut({ width: 1080, height: 1920, fps: 30 });
  const { cut: updated } = applyCommand(cut, { command: 'batch', commands });
  const capLane = updated.lanes.find((l) => l.id === 'caption');
  assert.equal(capLane.items.length, 3);
  assert.equal(capLane.items[2].text, 'Short final line.');
  assert.ok(capLane.items[2].start >= 6.6);

  // Verify trimmed & sped-up clip mapping still produces valid cut-model commands.
  const trimmed = timingsToCaptionItems({
    timings,
    clipStart: 1.0,
    clipIn: 2.0,
    clipLength: 3.0,
    speed: 1.5,
    styleId: 'pill',
  });
  assert.ok(trimmed.length >= 2);
  const { cut: updatedTrimmed } = applyCommand(newCut({ width: 1920, height: 1080, fps: 30 }), { command: 'batch', commands: trimmed });
  assert.equal(updatedTrimmed.lanes.find((l) => l.id === 'caption').items.length, trimmed.length);
});

test('snapClipsToBeats aligns clips to nearest beats within maxDeltaSec without overlap', () => {
  const clips = [
    { id: 'v1', start: 0.08, length: 2.0 },
    { id: 'v2', start: 2.12, length: 1.9 },
    { id: 'v3', start: 5.50, length: 2.0 },
  ];
  const beats = [{ time: 0.0 }, { time: 2.0 }, { time: 4.0 }, { time: 6.0 }];
  const res = snapClipsToBeats(clips, beats, 0.2);

  assert.equal(res.moved, 2);
  assert.deepEqual(res.commands, [
    { command: 'move', id: 'v1', start: 0 },
    { command: 'move', id: 'v2', start: 2 },
  ]);
  assert.equal(res.clips[2].start, 5.5, 'clip > maxDeltaSec away stays put');
});

test('snapShotsToCues snaps 3D Studio shot cut boundaries to nearest musical cues', () => {
  const shots = [
    { id: 's1', title: 'Intro', duration: 2.9 },
    { id: 's2', title: 'Turn', duration: 3.15 },
    { id: 's3', title: 'End', duration: 2.0 },
  ];
  const cues = [{ time: 3.0, label: 'Drop' }, { time: 6.0, label: 'Hit' }];
  const res = snapShotsToCues(shots, cues, { offset: 0, maxDeltaSec: 0.25 });

  assert.equal(res.snappedCount, 2);
  assert.equal(res.shots[0].duration, 3.0);
  assert.equal(res.shots[1].duration, 3.0);
  assert.equal(res.shots[2].duration, 2.0);
});
