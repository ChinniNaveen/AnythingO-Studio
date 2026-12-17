// #287 (release gate): one prompt from every field for MiniMax H3, in the template's order, nothing lost, nothing twice.
// Each test is one bug found on main 0.6.224 (Knowledge flows-app/studio-prompt-audit-2026-11-18.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitTimes, h3PromptFor, h3Seconds, h3ShotWords, shotPromptWarnings, soundLine } from '../src/prompt-builder.mjs';
import { sheetPrompt, sheetRefs } from '../src/shot-model.mjs';

const meera = { name: 'Meera', image: 'meera.png', subject: 'Young Indian woman, long black braid', wardrobe: 'blue school uniform' };
const ravi = { name: 'Ravi', image: 'ravi.png', description: 'Tall man in his 40s, grey beard, olive shirt.' };
const shot = (extra = {}) => ({ id: '4.2', number: '4.2', scene: '4', characters: 'Meera', camera: 'Medium shot', cameraMove: 'Static camera', location: 'Temple steps',
  action: 'Meera walks up the steps.', videoPrompt: '0-2s: she climbs two steps. 2-4s: she stops and looks at the bell.', duration: 5, lines: [], ...extra });

test('the sound is kept for H3: the shot\'s sound and the words said, then no music', () => {
  const words = h3ShotWords(shot({ sound: 'Temple bells far off, soft wind, bare feet on stone', lines: [{ speaker: 'Meera', line: 'Amma, wait for me', screen: '' }] }), { cast: [meera] }).text;
  assert.match(words, /Sound: Temple bells far off, soft wind, bare feet on stone\./);
  assert.match(words, /Meera says "Amma, wait for me"\./);
  assert.match(words, /No music\./);
  assert.match(soundLine({}), /^No speech\. No music\.$/);
  // The film run uses the same words (it used to drop every sentence about sound).
  assert.match(h3PromptFor(shot({ sound: 'Temple bells far off' }), { cast: [meera] }, { setting: {} }), /Sound: Temple bells far off\./);
});

test('in a scene where Meera wears a saree, the sheet is for her face and hair only, and the prompt does not hold the sheet\'s clothes', () => {
  const outfits = 'Meera: red silk wedding saree, gold bangles';
  const { roles } = sheetRefs(shot(), { cast: [meera], plate: 'steps.png', outfits });
  assert.match(roles[0], /Wearing: red silk wedding saree, gold bangles/);
  assert.doesNotMatch(roles[0], /school uniform/);
  assert.match(roles[0], /use it only for Meera's face and hair, because Meera wears red silk wedding saree/);
  const prompt = sheetPrompt({ prompt: 'x', roles });
  assert.match(prompt, /clothes are as described for this scene/);
  assert.doesNotMatch(prompt, /Faces, hair, clothes and the place stay exactly as in the pictures/);
  // With no scene outfit the sheet's clothes are kept, as before.
  assert.match(sheetPrompt({ prompt: 'x', roles: sheetRefs(shot(), { cast: [meera] }).roles }), /Faces, hair, clothes and the place stay exactly/);
});

test('each person is described once in References', () => {
  const both = { ...ravi, subject: 'Tall man in his 40s, grey beard', wardrobe: 'olive shirt' };
  const { roles } = sheetRefs(shot({ characters: 'Ravi' }), { cast: [both] });
  assert.equal((roles[0].match(/grey beard/g) || []).length, 1, roles[0]);
  assert.equal((roles[0].match(/olive shirt/g) || []).length, 1, roles[0]);
});

test('time marks fit the real clip: 5 s asked is 107 frames, about 4.46 s, so 0-4 s becomes 0-4.46 s', () => {
  assert.equal(h3Seconds(5), 4.46);
  assert.equal(fitTimes('0-2s: a. 2-4s: b.', 4.46), '0-2.23 s: a. 2.23-4.46 s: b.');
  assert.equal(fitTimes('0-1.5 s: a. 1.5-4.46 s: b.', 4.46), '0-1.5 s: a. 1.5-4.46 s: b.', 'marks that already fit stay');
  assert.equal(fitTimes('She turns.', 4.46), 'She turns.');
  assert.match(h3ShotWords(shot(), { cast: [meera] }).text, /Action: 0-2\.23 s: she climbs two steps\. 2\.23-4\.46 s: she stops and looks at the bell\./);
});

test('only what the camera sees and hears: no story BRIEF, and the lines come in the template\'s order', () => {
  const { text } = h3ShotWords(shot({ brief: 'Nine times out of ten, the rangers are right.', physics: 'incense smoke drifts left', sound: 'bells' }),
    { cast: [meera], look: 'Warm documentary look, 35 mm', setting: { time: 'dawn', light: 'low gold sun from the left' } });
  assert.doesNotMatch(text, /Nine times out of ten|BRIEF/);
  const order = ['Look:', 'When and light:', 'Camera:', 'Action:', 'Physics:', 'In frame:', 'Hold:', 'Sound:'].map((label) => text.indexOf(label));
  assert.ok(order.every((at) => at >= 0), text);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), text);
  assert.match(text, /In frame: One person in frame: Meera, and nobody else\. Lips stay gently closed, no talking, calm breathing, slow blinks\. Already moving at the first frame and still moving at the last, no pause\./);
  assert.match(text, /Camera: Camera locked on a tripod, no zoom, no pan\. One continuous take\./);
  // From the shot's own picture the look is in the picture already.
  assert.doesNotMatch(h3ShotWords(shot(), { cast: [meera], look: 'Warm documentary look', fromPicture: true }).text, /Look:/);
});

test('a talking or smiling person is not told to keep the lips closed', () => {
  assert.doesNotMatch(h3ShotWords(shot({ lines: [{ speaker: 'Meera', line: 'Come', screen: '' }] }), { cast: [meera] }).text, /Lips stay gently closed/);
  assert.doesNotMatch(h3ShotWords(shot({ videoPrompt: '0-4s: she smiles at the bell.' }), { cast: [meera] }).text, /Lips stay gently closed/);
});

test('the missing details that make a bad clip are named, each with what to write', () => {
  const bare = shotPromptWarnings(shot({ videoPrompt: '0-4s: she stands.', action: '' }), { cast: [{ ...meera, image: '' }] });
  assert.deepEqual(bare.map((w) => w.key), ['motion', 'sound', 'sheet']);
  assert.match(bare.find((w) => w.key === 'sheet').words, /Meera has no character sheet yet/);
  const full = shotPromptWarnings(shot({ physics: 'wind moves her braid', sound: 'bells' }), { cast: [meera] });
  assert.deepEqual(full, []);
});

test('the exact H3 prompt is saved with the take, so a good clip can be made again', async () => {
  const { describeTake } = await import('../electron/film-scene.mjs');
  const { sheetGraph } = await import('../src/shot-model.mjs');
  const prompt = sheetPrompt({ prompt: h3PromptFor(shot({ sound: 'bells' }), { cast: [meera] }, { setting: {} }), roles: sheetRefs(shot(), { cast: [meera] }).roles });
  assert.equal(describeTake(sheetGraph({ pictures: ['meera.png'], prompt })).prompt, prompt);
});

test('nothing the old prompt sent is lost: framing, colours, props, and a hands-only shot', () => {
  const { text } = h3ShotWords(shot({ propsStart: 'a brass bell, still', propsEnd: 'the bell swinging' }), { cast: [meera], setting: { light: 'soft sun', colours: 'saffron and grey' } });
  assert.match(text, /When and light: soft sun; colours saffron and grey\./);
  assert.match(text, /Framing: Medium shot\./);
  assert.match(text, /Props: at the start a brass bell, still; by the end the bell swinging\./);
  const order = ['When and light:', 'Framing:', 'Camera:', 'Action:', 'Props:', 'In frame:'].map((label) => text.indexOf(label));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), text);
  const hands = h3ShotWords(shot({ characters: 'Meera (hands)' }), { cast: [meera] }).text;
  assert.match(hands, /In frame: Only the hands is in frame\. No face\. Already moving/);
  assert.doesNotMatch(hands, /One person in frame|Lips stay|faces and clothes/);
  assert.match(hands, /Hold: skin and clothes stay the same, no face/);
});

test('a voice heard off screen is not said by the person in frame', () => {
  assert.match(soundLine({ lines: [{ speaker: 'Amma', line: 'Come home', screen: 'voice-over' }] }), /Amma is heard off screen, lips not seen, saying "Come home"\./);
});
