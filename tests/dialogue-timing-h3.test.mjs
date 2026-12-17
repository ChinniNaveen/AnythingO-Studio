import test from 'node:test';
import assert from 'node:assert/strict';

const meera = { name: 'Meera', image: 'meera.png', subject: 'Young woman, dark braid', wardrobe: 'blue coat' };
const ravi = { name: 'Ravi', image: 'ravi.png', subject: 'Middle-aged man, short beard', wardrobe: 'grey shirt' };
const ananya = { name: 'Ananya', image: 'ananya.png', subject: 'Young woman, glasses', wardrobe: 'yellow kurta' };

const shot = (extra = {}) => ({
  id: '2.1',
  number: '2.1',
  scene: '2',
  characters: 'Meera',
  camera: 'Medium shot',
  cameraMove: 'Static camera',
  location: 'Study desk',
  action: 'Meera sets the brass kettle down so its base touches the oak table.',
  videoPrompt: '0-4s: Meera sets the kettle down so its base touches the oak table, steam rising slowly.',
  physics: 'steam curls upward in soft air',
  sound: 'kettle clink on wood',
  duration: 5,
  lines: [],
  ...extra,
});

test('dialogue timing estimates English, CJK, Telugu, punctuation, multi-turn gaps, and on-screen filtering', async () => {
  const { estimateLineSeconds, estimateDialogueSeconds } = await import('../src/dialogue-timing.mjs');

  assert.equal(estimateLineSeconds(''), 0);
  assert.equal(estimateLineSeconds('Hi!'), 0.6, 'short non-empty line clamps to 0.6 s minimum');

  // 13 words at 2.6 wps = 5.0 s + sentence punctuation -> around 5.2-5.5 s
  const eng = estimateLineSeconds('Wait by the south gate until the night train clears the main bridge.');
  assert.ok(eng >= 4.9 && eng <= 5.7, `expected ~5.25s English line, got ${eng}`);

  // 16 CJK chars at 4.1 chars/sec = ~3.9 s + punctuation -> around 4.1-4.6 s
  const cjk = estimateLineSeconds('你先别急着开门，听清楚外面的脚步声再动。');
  assert.ok(cjk >= 4.0 && cjk <= 5.6, `expected ~4.7s CJK line, got ${cjk}`);

  // Telugu script line (~2.8 wps)
  const telugu = estimateLineSeconds('ఇక్కడే ఆగు, తలుపు మెల్లగా తెరువు, ఎవరూ చూడకూడదు.');
  assert.ok(telugu >= 2.3 && telugu <= 4.0, `expected reasonable Telugu estimate, got ${telugu}`);

  // Multi-turn adds 0.35 s gaps and respects onScreenOnly
  const lines = [
    { speaker: 'Meera', screen: 'on-screen', line: 'Did you hear the bell ring twice just now?' },
    { speaker: 'Ravi', screen: 'voice-over', line: 'Keep your head down and check the hallway window first.' },
  ];
  const all = estimateDialogueSeconds(lines);
  const onScreen = estimateDialogueSeconds(lines, { onScreenOnly: true });
  assert.equal(all.lineCount, 2);
  assert.equal(onScreen.lineCount, 1);
  assert.ok(all.seconds > onScreen.seconds + 1.0);
});

test('dialogueFitWarning flags lines exceeding clip duration and passes lines within grace window', async () => {
  const { dialogueFitWarning } = await import('../src/dialogue-timing.mjs');

  assert.equal(dialogueFitWarning({ lines: [] }, 4.5), null);
  assert.equal(dialogueFitWarning({ lines: [{ speaker: 'Meera', line: 'Stop right there.' }] }, 4.5), null);

  const tooLong = dialogueFitWarning({
    lines: [
      { speaker: 'Meera', line: 'Every single record from the harbour office disappeared before sunrise and nobody checked the lock on the steel cabinet.' },
      { speaker: 'Ravi', line: 'Then tell me why the watchman left his keys beside the back stairway ten minutes after midnight.' },
    ],
  }, 4.46);
  assert.ok(tooLong);
  assert.equal(tooLong.key, 'dialogue');
  assert.equal(tooLong.clipSeconds, 4.5);
  assert.ok(tooLong.estimatedSeconds > 8, `expected >8s estimate, got ${tooLong.estimatedSeconds}`);
  assert.match(tooLong.words, /spoken lines need about/i);
  assert.match(tooLong.words, /split the shot/i);
});

test('distanceStopWarning flags distance numbers in stops and ignores lens mm / contact points', async () => {
  const { distanceStopWarning } = await import('../src/dialogue-timing.mjs');

  for (const bad of [
    'She walks forward and stops 20 cm away from the cup.',
    'He halts 3 feet from the painted brick wall.',
    'Keep moving and pause within 50 cm of the doorway.',
  ]) {
    const warn = distanceStopWarning(bad);
    assert.ok(warn, `expected warning for: ${bad}`);
    assert.equal(warn.key, 'distance');
    assert.match(warn.words, /contact point/i);
  }

  for (const ok of [
    'Her fingertips touch the warm ceramic cup rim and stop.',
    'Shot on a 35 mm wide lens, 1.8m tall doorway behind her.',
    'She sits down firmly on the wooden bench.',
  ]) {
    assert.equal(distanceStopWarning(ok), null, `did not expect warning for: ${ok}`);
  }
});

test('h3ShotWords adds silent-listener closure for mixed multi-person speaking shots without disturbing solo/silent rules', async () => {
  const { h3ShotWords, soundLine } = await import('../src/prompt-builder.mjs');

  assert.equal(soundLine({}), 'No speech. No music.');

  // Single speaker keeps existing prompt clean
  const solo = h3ShotWords(shot({
    characters: 'Meera',
    lines: [{ speaker: 'Meera', screen: 'on-screen', line: 'Look at this mark.' }],
  }), { cast: [meera, ravi] }).text;
  assert.doesNotMatch(solo, /Lips stay gently closed/);
  assert.doesNotMatch(solo, /does not speak/);

  // 2-person shot where only Meera speaks -> Ravi stays explicitly closed-lipped
  const pair = h3ShotWords(shot({
    characters: 'Meera, Ravi',
    lines: [{ speaker: 'Meera', screen: 'on-screen', line: 'Look at this mark.' }],
  }), { cast: [meera, ravi] }).text;
  assert.doesNotMatch(pair, /Lips stay gently closed/);
  assert.match(pair, /Ravi does not speak and keeps mouth closed, only listening\./);

  // 3-person shot where only Meera speaks -> names both Ravi and Ananya
  const trio = h3ShotWords(shot({
    characters: 'Meera, Ravi, Ananya',
    lines: [{ speaker: 'Meera', screen: 'on-screen', line: 'Stay by the counter.' }],
  }), { cast: [meera, ravi, ananya] }).text;
  assert.match(trio, /Ravi and Ananya do not speak and keep their mouths closed, only listening\./);

  // Off-screen line only does NOT treat speaker as on-screen speaker, leaves no talking-face lock conflict
  const offscreen = h3ShotWords(shot({
    characters: 'Meera, Ravi',
    lines: [{ speaker: 'Meera', screen: 'on-screen', line: 'Wait.' }, { speaker: 'Ananya', screen: 'voice-over', line: 'Hurry!' }],
  }), { cast: [meera, ravi, ananya] }).text;
  assert.match(offscreen, /Ravi does not speak and keeps mouth closed/);
});

test('shotPromptWarnings, planProblems, and talkH3Prompt surface craft checks cleanly', async () => {
  const { h3PromptFor, shotPromptWarnings } = await import('../src/prompt-builder.mjs');
  const { planProblems } = await import('../src/plan-check.mjs');
  const { talkH3Prompt } = await import('../src/talk-h3.mjs');

  const risky = shot({
    duration: 4,
    videoPrompt: '0-4s: Meera reaches out and stops 20 cm away from the lantern.',
    action: 'Meera reaches out and stops 20 cm away from the lantern while warning Ravi.',
    characters: 'Meera, Ravi',
    lines: [{ speaker: 'Meera', screen: 'on-screen', line: 'Do not touch any switch on that wall until the backup power meter settles back to zero.' }],
  });

  const keys = shotPromptWarnings(risky, { cast: [meera, ravi] }).map((w) => w.key);
  assert.ok(keys.includes('dialogue'), `missing dialogue warning in ${keys}`);
  assert.ok(keys.includes('distance'), `missing distance warning in ${keys}`);

  const h3Text = h3PromptFor(risky, { cast: [meera, ravi] }, { setting: {} });
  assert.match(h3Text, /Ravi does not speak and keeps mouth closed/);

  const probs = planProblems(risky, [meera, ravi]).map((p) => p.kind);
  assert.ok(probs.includes('dialogue'));
  assert.ok(probs.includes('distance'));

  assert.deepEqual(shotPromptWarnings(shot(), { cast: [meera] }), []);
  assert.deepEqual(planProblems(shot(), [meera]), []);

  assert.match(talkH3Prompt({ action: 'She speaks softly.', lines: [{ speaker: 'Meera', screen: 'on-screen', line: 'Hello.' }] }), /No background music\./);
});
