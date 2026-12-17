import test from 'node:test';
import assert from 'node:assert/strict';
import { cuePlan, cueSheetText, parseCueSheet, readTime, showTime } from '../src/cue-score.mjs';
import { notesBrief, notesMessages } from '../src/music-notes.mjs';

const SHEET = '0:00 title\n6 nurse enters\n0:21.5 - she sings\n35s dawn, payoff\n43 logo and Subscribe';

test('a cue sheet is read in the person\'s words, sorted, and starts at 0', () => {
  assert.equal(readTime('1:02.5'), 62.5);
  assert.equal(showTime(62.5), '1:02.5');
  const events = parseCueSheet('22 reveal\n\n6.5 the turn\n6.7 a hit');
  assert.deepEqual(events.map((e) => e.t), [0, 6.5, 22]);
  assert.equal(events[1].what, 'the turn; a hit');
  assert.equal(parseCueSheet(SHEET)[2].what, 'she sings');
  assert.throws(() => parseCueSheet('the turn'), /Line 1 .* needs a time/);
  assert.throws(() => parseCueSheet(''), /Write the cue sheet/);
});

test('each cue is a whole number of beats at its own tempo, the piece whole 4/4 bars, and every cue lands on its second', () => {
  const plan = cuePlan(parseCueSheet(SHEET), { length: 47, bpm: 64 });
  assert.equal(plan.beats % 4, 0);
  assert.equal(plan.bars, plan.beats / 4);
  for (const cue of plan.cues) {
    assert.ok(Number.isInteger(cue.beats) && cue.beats >= 1);
    assert.ok(Math.abs((cue.beats * 60) / cue.bpm - cue.seconds) < 0.01, `cue at ${cue.from} lasts its seconds`);
    assert.ok(cue.bpm >= 40 && cue.bpm <= 200);
    // Filling the last bar never makes one cue jump far from the piece's tempo.
    assert.ok(Math.abs(cue.bpm - 64) < 10, `cue at ${cue.from}: ${cue.bpm} BPM`);
  }
  let at = 0;
  for (const [i, [beat]] of plan.tempo.entries()) { assert.equal(beat, at); at += plan.cues[i].beats; }
  assert.throws(() => cuePlan(parseCueSheet('0 a\n50 b'), { length: 40, bpm: 80 }), /after the end of the video/);
  // A very short cue still keeps a tempo the renderer takes (40 to 200 BPM).
  const quick = cuePlan(parseCueSheet('0 a\n1 hit\n9 b'), { length: 12, bpm: 150 });
  assert.ok(quick.cues.every((c) => c.bpm >= 40 && c.bpm <= 200));
});

test('the writer gets the exact clock, one job per cue, the last 4 s fullest, and voice rules when a voice speaks over it', () => {
  const plan = cuePlan(parseCueSheet(SHEET), { length: 47, bpm: 64 });
  const text = cueSheetText(plan, { underVoice: true });
  assert.ok(text.includes(`"tempo": ${JSON.stringify(plan.tempo)}`));
  assert.match(text, /2\. 0:06\.0-0:21\.5, beats 6-\d+ at [\d.]+ BPM: nurse enters/);
  assert.match(text, /fullest part in the last 4 seconds \(from 0:43\.0\)/);
  assert.match(text, /under speech only held notes/);
  assert.doesNotMatch(cueSheetText(plan), /under speech/);
  const brief = notesBrief({ mood: 'lullaby', describe: 'Night nurse', seconds: 47, cues: SHEET, underVoice: true });
  assert.equal(brief.cues.length, 5);
  const [system, user] = notesMessages(brief, {});
  assert.match(system.content, /exactly 47 seconds, \d+ bars of 4\/4 on the cue sheet's tempo map/);
  assert.match(user.content, /scored to picture/);
  assert.doesNotMatch(notesMessages(notesBrief({ mood: 'lullaby', describe: 'x' }), {})[1].content, /scored to picture/);
  assert.throws(() => notesBrief({ mood: 'lullaby', describe: 'x', seconds: 30, cues: 'nonsense' }), /needs a time/);
});
