import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { shotPrompts } from '../src/shot-prompt.mjs';

const shot = { characters: 'Surya, Meera', action: 'They sit.', location: 'A flat.', camera: 'Medium two-shot. Blocking: lens 35', cameraMove: 'slow push-in', lighting: 'One low lamp.', emotion: 'Quiet.' };
const cast = [{ name: 'Surya', description: 'Wavy hair.' }, { name: 'Meera', description: 'Mustard kurta.' }, { name: 'Rudra', description: 'Big build.' }];

test('a shot with no written prompts is built from its details', () => {
  const { still, video } = shotPrompts(shot, { look: 'Night film.', cast });
  assert.equal(still, 'Framing: Medium two-shot. Night film. They sit. Place: A flat. Light: One low lamp. Mood: Quiet. Surya: Wavy hair. Meera: Mustard kurta.');
  assert.equal(video, 'Night film. BRIEF: Quiet. LIGHT: One low lamp. CAMERA: slow push-in. ACTION: They sit. HOLD: Faces and clothes stay the same. No text. Only the people named.');
});

test('framing leads, then written prompts, and the details are added without repeating the look', () => {
  const { still, video } = shotPrompts({ ...shot, stillPrompt: 'Night film. Two friends.', videoPrompt: '0-5s: they breathe.' }, { look: 'Night film.', cast });
  assert.ok(still.startsWith('Framing: Medium two-shot. Night film. Two friends. Place: A flat.'));
  assert.equal(still.match(/Night film\./g).length, 1);
  assert.equal(video, 'Night film. BRIEF: Quiet. LIGHT: One low lamp. CAMERA: slow push-in. ACTION: 0-5s: they breathe. HOLD: Faces and clothes stay the same. No text. Only the people named.');
});

test('empty details add nothing', () => {
  assert.deepEqual(shotPrompts({ action: 'Rain.' }), { still: 'Rain.', video: 'ACTION: Rain. HOLD: The place stays the same. No text. The place stays empty.' });
});

test('the shot says what a picture must get right', async () => {
  const { parseObjects, shotRules } = await import('../src/shot-prompt.mjs');
  const objects = parseObjects('Paper boat: small, bright blue\nnot a row\nPen: black steel');
  assert.deepEqual(objects.map((o) => o.name), ['Paper boat', 'Pen']);
  const rules = shotRules({ action: 'She lifts the paper boat.', setting: 'inside', neverShow: 'text or logos' }, objects);
  assert.match(rules, /Paper boat, a separate object that changes nobody's clothes: small, bright blue\./);
  assert.doesNotMatch(rules, /Pen/, 'an object the shot does not name stays out');
  assert.match(rules, /indoors/);
  assert.doesNotMatch(rules, /logos/, 'what must never show is not named: a named thing gets drawn. The frame check looks for it');
  assert.equal(shotRules({ action: 'Rain.', setting: 'outside' }, objects), '');
  assert.doesNotMatch(shotRules({ action: 'A penguin.' }, objects), /Pen,/, 'only the whole word counts');
});

test('light, motion and what must hold reach the video before the timed action, in every clip', async () => {
  const { planClips } = await import('../electron/film-scene.mjs');
  const card = { ...shot, lighting: 'Low sun from frame right, 4300-4800K, amber rim on hair', physics: 'Light wind from the left, hair moves at the roots first', mustKeep: 'the camera and her clothes', neverShow: 'text or logos', videoPrompt: '0-5s: she walks. 5-10s: she stops.' };
  const { still, video } = shotPrompts(card, { look: 'Night film.', cast });
  assert.deepEqual(['LIGHT:', 'CAMERA:', 'ACTION:', 'PHYSICS:', 'HOLD:'].map((l) => video.indexOf(l)).sort((a, b) => a - b), ['LIGHT:', 'CAMERA:', 'ACTION:', 'PHYSICS:', 'HOLD:'].map((l) => video.indexOf(l)), 'the lines are in your order');
  assert.match(video, /LIGHT: Low sun from frame right, 4300-4800K, amber rim on hair\./);
  assert.match(video, /The camera and her clothes stay the same\./);
  assert.doesNotMatch(video, /logos/, 'what must never show is not named in the video either');
  const { clips } = planClips(video);
  assert.equal(clips.length, 2, 'a colour temperature is not mistaken for a time mark');
  for (const clip of clips) { assert.match(clip.text, /PHYSICS: Light wind/); assert.match(clip.text, /LIGHT: Low sun/); assert.match(clip.text, /HOLD: Faces/); }
  assert.equal(planClips(video).last, 'she stops.', 'the frame edit gets only the action');
  assert.doesNotMatch(still, /PHYSICS|hair moves|4300|4800/, 'movement words and the number stay out of the picture');
  assert.match(still, /Light: Low sun from frame right, amber rim on hair\./);
});

test('a colour temperature comes out of a still in any common spelling', async () => {
  const { withoutKelvin } = await import('../src/shot-prompt.mjs');
  assert.equal(withoutKelvin('Low sun, 4500K, amber rim'), 'Low sun, amber rim');
  assert.equal(withoutKelvin('Lamp 3200 K'), 'Lamp');
  assert.equal(withoutKelvin('Sun 4300 - 4800K'), 'Sun');
  assert.equal(withoutKelvin('One low lamp'), 'One low lamp');
});

test('an old card with none of the new details gets no empty lines', () => {
  const { video } = shotPrompts({ characters: 'Tom', action: 'Rain.', physics: '', mustKeep: '', neverShow: '' });
  assert.equal(video, 'ACTION: Rain. HOLD: Faces and clothes stay the same. No text. Only the people named.');
});

test('the seven lines come from the card, and the brief stays out of the picture', () => {
  const card = { characters: 'Meera', action: 'She looks up.', brief: 'She hides her fear', emotion: 'Calm', lighting: 'Low warm sun', cameraMove: 'static', physics: 'Hair settles', inFrame: 'Only Meera', videoPrompt: '0-2s: eyes lift. 2-5s: she breathes.' };
  const { still, video } = shotPrompts(card);
  assert.equal(video, 'BRIEF: She hides her fear. LIGHT: Low warm sun. CAMERA: static camera, no zoom, no pan. ACTION: 0-2s: eyes lift. 2-5s: she breathes. PHYSICS: Hair settles. IN FRAME: Only Meera. HOLD: Faces and clothes stay the same. The background stays still. No text. Only the people named.');
  assert.doesNotMatch(still, /hides her fear/);
});

test('a hand-only shot says so in the frame line, and an empty shot never mentions faces', () => {
  assert.match(shotPrompts({ characters: 'Surya (hand)', action: 'It slides.' }).video, /IN FRAME: Only the hand is in frame\. No face\./);
  const empty = shotPrompts({ characters: 'none', action: 'Rain falls.' }).video;
  assert.match(empty, /The place stays empty\./); assert.doesNotMatch(empty, /Faces|people/);
});

test('what must never show is not said twice', () => {
  const { video } = shotPrompts({ characters: 'Tom', action: 'He sits.', neverShow: 'text, logos' });
  assert.equal(video.match(/\bNo text\b/g).length, 1);
});

test('the scene boxes reach every shot, and a shot can differ', () => {
  const setting = { time: 'Late afternoon', weather: 'just after rain', light: 'Low warm sun from frame right', wind: 'Light wind from the left', colours: 'amber, slate, moss' };
  const { still, video } = shotPrompts({ characters: 'Tom', action: 'He looks.', physics: 'Hair lags' }, { setting });
  assert.equal(video, 'Late afternoon, just after rain. LIGHT: Low warm sun from frame right; colours amber, slate, moss. ACTION: He looks. PHYSICS: Light wind from the left; Hair lags. HOLD: Faces and clothes stay the same. No text. Only the people named.');
  assert.match(still, /Late afternoon, just after rain\./); assert.match(still, /Light: Low warm sun from frame right\./); assert.match(still, /Colours: amber, slate, moss\./);
  assert.doesNotMatch(still, /wind|Hair lags/i, 'wind words stay out of the picture');
  assert.match(shotPrompts({ characters: 'Tom', action: 'He looks.', lighting: 'One candle' }, { setting }).video, /LIGHT: One candle; colours amber, slate, moss\./);
});

test('clothes written last in a long look still reach the still', () => {
  const long = `${'A tall thin man with a deep lined face and tired eyes. '.repeat(12)}He wears a mustard kurta and brown sandals.`;
  assert.ok(long.length > 400);
  const { still } = shotPrompts({ characters: 'Surya', action: 'He sits.' }, { cast: [{ name: 'Surya', description: long }] });
  assert.match(still, /mustard kurta/);
  const huge = `${'A tall thin man with a deep lined face and tired eyes. '.repeat(90)}`;
  const cut = shotPrompts({ characters: 'Surya', action: 'He sits.' }, { cast: [{ name: 'Surya', subject: huge, wardrobe: 'A mustard kurta and brown sandals' }] }).still;
  assert.match(cut, /Wearing: A mustard kurta and brown sandals\./, 'clothes survive any length');
  assert.match(cut, /tired eyes\. Wearing:/, 'the cut falls between sentences');
});

test('a look in sections gives one line per person, and an old look stays exactly as it was', () => {
  const cast = [{ name: 'Surya', subject: 'A man of 30, lean', hair: 'Short black waves', wardrobe: 'Grey hoodie, jeans' }, { name: 'Meera', description: 'Mustard kurta.' }];
  const { still } = shotPrompts({ characters: 'Surya, Meera', action: 'They sit.' }, { cast });
  assert.ok(still.endsWith('Surya: A man of 30, lean. Hair: Short black waves. Wearing: Grey hoodie, jeans. Meera: Mustard kurta.'), still);
});

test('a scene outfit replaces the usual clothes, so a still never names two', () => {
  const cast = [{ name: 'Surya', subject: 'A man of 30', hair: 'Short', wardrobe: 'Clean blue shirt' }, { name: 'Meera', subject: 'A woman', wardrobe: 'Red sari' }];
  const setting = { outfits: 'Surya: wet grey hoodie, torn sleeve\nnobody here: x' };
  const { still, video } = shotPrompts({ characters: 'Surya, Meera', action: 'They sit.' }, { cast, setting });
  assert.match(still, /Surya: A man of 30\. Hair: Short\. Wearing: wet grey hoodie, torn sleeve\./);
  assert.doesNotMatch(still, /blue shirt/);
  assert.match(still, /Red sari/, 'someone with no outfit keeps their clothes');
  assert.match(video, /HOLD: Faces and clothes stay the same\. Surya wears wet grey hoodie, torn sleeve\./);
  assert.doesNotMatch(video, /blue shirt|Red sari|A man of 30/, 'a video prompt carries no look');
  const old = shotPrompts({ characters: 'Surya', action: 'He sits.' }, { cast: [{ name: 'Surya', description: 'A man in a blue shirt.' }], setting }).still;
  assert.match(old, /wears only this, and not any clothes named above: wet grey hoodie, torn sleeve\./, 'one old description cannot be split, so it is told plainly');
});

test('a sheet is used for the face and hair only when a scene gives another outfit', async () => {
  const { sheetUse, outfitFor, wearing, composeLook } = await import('../src/character-look.mjs');
  assert.equal(sheetUse({ name: 'Tom' }), 'use it only for how Tom looks');
  assert.match(sheetUse({ name: 'Tom' }, 'a red coat'), /face and hair.*a red coat.*not the clothes on the sheet/);
  assert.equal(outfitFor('tom', 'Ann: blue\nTom: red coat'), 'red coat');
  assert.equal(outfitFor('Tom', 'Tomas: red coat'), '', 'only the whole name counts');
  assert.equal(wearing({ name: 'T', wardrobe: 'Blue' }), 'Blue');
  assert.equal(wearing({ name: 'T', wardrobe: 'Blue' }, 'Red'), 'Red');
  assert.equal(composeLook({ subject: 'A boy.', hair: 'Short', wardrobe: 'Blue' }), 'A boy. Hair: Short. Wearing: Blue.');
});

test('a semicolon stays inside an outfit, and only a new line starts another person', async () => {
  const { outfitFor } = await import('../src/character-look.mjs');
  assert.equal(outfitFor('Surya', 'Surya: grey hoodie; black jeans\nMeera: red sari'), 'grey hoodie; black jeans');
  assert.equal(outfitFor('Meera', 'Surya: grey hoodie; black jeans\r\nMeera: red sari'), 'red sari');
});

test('Wardrobe keeps every sentence', async () => {
  const { lookLine, wearing } = await import('../src/character-look.mjs');
  const person = { name: 'Asha', subject: 'A woman of 30. She always hums.', wardrobe: 'She always wears a red scarf. Blue kurta.' };
  assert.equal(lookLine(person), 'Asha: A woman of 30. She always hums. Wearing: She always wears a red scarf. Blue kurta.');
  assert.equal(wearing(person), 'She always wears a red scarf. Blue kurta');
});

test('an old description is sorted into boxes, and a sentence that only mentions clothes stays', async () => {
  const { splitOldLook } = await import('../src/character-look.mjs');
  assert.deepEqual(splitOldLook('A man of 30 with a thin face. Wears a grey hoodie and blue jeans.'), { subject: 'A man of 30 with a thin face.', wardrobe: 'a grey hoodie and blue jeans.' });
  assert.deepEqual(splitOldLook('A tall man wearing a blue coat.'), { subject: 'A tall man.', wardrobe: 'a blue coat.' });
  assert.deepEqual(splitOldLook('He wears a red coat.'), { subject: '', wardrobe: 'a red coat.' });
  assert.deepEqual(splitOldLook('A boy in a green shirt.'), { subject: 'A boy in a green shirt.', wardrobe: '' });
  assert.deepEqual(splitOldLook(''), { subject: '', wardrobe: '' });
});

test('an old look with a scene outfit never names two outfits, saved in Subject or not', async () => {
  const { lookLine } = await import('../src/character-look.mjs');
  for (const person of [{ name: 'Surya', subject: 'A man of 30. Wears a grey hoodie and blue jeans.' }, { name: 'Surya', description: 'A man of 30. Wears a grey hoodie and blue jeans.' }]) {
    const line = lookLine(person, 'white shirt');
    assert.equal(line, 'Surya: A man of 30. Wearing: white shirt.');
  }
  assert.match(lookLine({ name: 'Tom', description: 'A boy in a green shirt.' }, 'a red coat'), /wears only this, and not any clothes named above: a red coat\./, 'it cannot be taken apart, so it is said plainly');
  assert.equal(lookLine({ name: 'Tom', description: 'Wears a coat.' }, 'a red coat'), 'Tom: Wearing: a red coat.');
});

test('a very long old look still keeps its clothes, and a short one is untouched', async () => {
  const { lookLine } = await import('../src/character-look.mjs');
  const long = `${'A tall thin man with a deep lined face and tired eyes. '.repeat(40)}Wears a mustard kurta and brown sandals.`;
  for (const person of [{ name: 'Surya', description: long }, { name: 'Surya', subject: long }]) assert.match(lookLine(person), /Wearing: a mustard kurta and brown sandals\.$/);
  assert.equal(lookLine({ name: 'Tom', description: 'A boy. Wears blue.' }), 'Tom: A boy. Wears blue.', 'a short old look stays word for word');
});

test('opening an old character sorts it, and a character with Wardrobe is left alone', async () => {
  const code = await readFile(new URL('../src/FilmBoard.jsx', import.meta.url), 'utf8');
  assert.match(code, /\.\.\.draftLook\(c\)/);
  assert.match(code, /splitOldLook\(c\.subject \|\| c\.description\)/);
});

test('with scene boxes a still says each thing once, and without them it stays as it was', async () => {
  const card = { characters: 'Tom', action: 'He looks.', stillPrompt: 'Tom on the beach.', firstFrame: 'Tom stands by the water.', location: 'Beach', emotion: 'quiet tension' };
  const tight = shotPrompts(card, { setting: { time: 'Dusk', light: 'Low sun' } }).still;
  assert.match(tight, /Tom stands by the water\./);
  assert.doesNotMatch(tight, /Tom on the beach|Mood|quiet tension/);
  const old = shotPrompts(card).still;
  assert.match(old, /Tom on the beach\./); assert.match(old, /Mood: quiet tension\./);
});

test('a still camera is said in full, and the background stays still unless the action needs it', () => {
  const card = { characters: 'Tom', action: 'He sits.', cameraMove: 'static' };
  const { video } = shotPrompts(card);
  assert.match(video, /CAMERA: static camera, no zoom, no pan\./);
  assert.match(video, /The background stays still\./);
  assert.doesNotMatch(shotPrompts({ ...card, action: 'He sits in the rain.' }).video, /background stays still/);
  const moving = shotPrompts({ ...card, cameraMove: 'slow push-in' }).video;
  assert.match(moving, /CAMERA: slow push-in\./); assert.doesNotMatch(moving, /background stays still/);
});

test('a long video prompt can be told apart from a normal one', async () => {
  const { promptTokens, PROMPT_TOKEN_LIMIT } = await import('../src/shot-prompt.mjs');
  assert.ok(promptTokens('word '.repeat(200)) < PROMPT_TOKEN_LIMIT);
  assert.ok(promptTokens('word '.repeat(300)) > PROMPT_TOKEN_LIMIT);
  assert.equal(promptTokens(''), 0);
});

test('always sentences stay in an old look, and only carrying and pockets are left out', async () => {
  const { lookLine, wornLook } = await import('../src/character-look.mjs');
  assert.equal(lookLine({ name: 'Asha', description: 'She always wears a red scarf and a blue kurta.' }), 'Asha: She always wears a red scarf and a blue kurta.');
  assert.match(lookLine({ name: 'Asha', description: 'A woman of 30. She always wears a red scarf.' }, ''), /red scarf/);
  assert.equal(wornLook('A boy. He carries a pen. Keeps calm.'), 'A boy. Keeps calm.');
  assert.equal(wornLook('A boy. A pen in his pocket.'), 'A boy.');
});

test('hair written after the clothes stays with the person', async () => {
  const { lookLine, splitOldLook } = await import('../src/character-look.mjs');
  assert.deepEqual(splitOldLook('boy, 9, wearing a green shirt, curly hair'), { subject: 'boy, 9, curly hair.', wardrobe: 'a green shirt.' });
  assert.equal(lookLine({ name: 'Tom', description: 'boy, 9, wearing a green shirt, curly hair' }, 'school uniform'), 'Tom: boy, 9, curly hair. Wearing: school uniform.');
  assert.deepEqual(splitOldLook('Wears a red, blue scarf.'), { subject: '', wardrobe: 'a red, blue scarf.' }, 'a colour is not taken for a body detail');
  assert.deepEqual(splitOldLook('A man wearing a coat, boots, tall and thin'), { subject: 'A man, tall and thin.', wardrobe: 'a coat, boots.' });
});

test('a place picture is only for a shot from the same kind of view', async () => {
  const { cameraFitsPlace } = await import('../src/shot-prompt.mjs');
  assert.equal(cameraFitsPlace({ camera: 'Wide shot' }), true);
  assert.equal(cameraFitsPlace({ camera: 'Wide shot from far down the lane' }), true);
  for (const camera of ['Medium shot from his right side', 'Close-up of his face', 'Wide shot from behind', 'Over-the-shoulder shot', '']) assert.equal(cameraFitsPlace({ camera }), false, camera);
});

test('a face cut-out gives the look and not the pose', async () => {
  const { faceUse } = await import('../src/character-look.mjs');
  assert.equal(faceUse({ name: 'Tom' }), 'take the face and clothes only, not the pose');
  assert.match(faceUse({ name: 'Tom' }, 'a red coat'), /face only.*a red coat/);
});
