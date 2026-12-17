import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { styleImageOf, withStyle, styleNote } from '../src/style-lock.mjs';
import { normalizeLook } from '../src/art-bible.mjs';
import { saveLook } from '../electron/film-board.mjs';

test('the style picture is read from the look and resolved inside the film folder', () => {
  assert.equal(styleImageOf({ look: { style: 'x', styleImage: '02-look/style.png' } }, 'D:/Films/Sky'), 'D:/Films/Sky/02-look/style.png');
  assert.equal(styleImageOf({ look: { styleImage: 'D:/elsewhere/s.png' } }, 'D:/Films/Sky'), 'D:/elsewhere/s.png');
  assert.equal(styleImageOf({ look: 'one line look' }, 'D:/Films/Sky'), '');
  assert.equal(styleImageOf({}, 'D:/Films/Sky'), '');
});

test('a style picture goes last, with words that copy the style and nothing in it', () => {
  const out = withStyle({ prompt: 'A girl on a ledge. <image1> is a sheet of Sky.', files: ['sky.png'], style: 'style.png', limit: 2 });
  assert.deepEqual(out.files, ['sky.png', 'style.png']);
  assert.equal(out.styled, 'picture');
  assert.match(out.prompt, /<image2> shows only the film's rendering style/);
  assert.match(out.prompt, /Do not copy any person, creature, object or place from <image2>/);
  assert.match(withStyle({ prompt: 'A girl.', files: [], style: 'style.png', limit: 1, styleLine: 'Stylised 3D animated film.' }).prompt, /^A girl\. Stylised 3D animated film\. <image1> shows only/);
  assert.equal(styleNote(1).startsWith('<image1>'), true);
});

test('with no free slot or a model without references, the style stays in words and says so', () => {
  const full = withStyle({ prompt: 'p', files: ['a.png', 'b.png'], style: 'style.png', limit: 2 });
  assert.deepEqual(full.files, ['a.png', 'b.png']);
  assert.equal(full.prompt, 'p');
  const worded = withStyle({ prompt: 'p', files: ['a.png', 'b.png'], style: 'style.png', limit: 2, styleLine: 'Stylised 3D animated film.' });
  assert.equal(worded.prompt, 'p Stylised 3D animated film.');
  assert.equal(full.styled, 'words');
  assert.match(full.note, /no room/i);
  const none = withStyle({ prompt: 'p', files: [], style: 'style.png', limit: 0 });
  assert.deepEqual(none.files, []);
  assert.equal(none.styled, 'words');
  assert.match(none.note, /takes no reference/i);
});

test('without a style picture nothing changes', () => {
  assert.deepEqual(withStyle({ prompt: 'p', files: ['a.png'], style: '', limit: 2 }), { prompt: 'p', files: ['a.png'], styled: null, note: '' });
  assert.equal(withStyle({ prompt: 'p Look.', files: [], style: '', limit: 2, styleLine: 'Look.' }).prompt, 'p Look.', 'never said twice');
});

test('the same picture is never sent twice', () => {
  const out = withStyle({ prompt: 'p', files: ['style.png'], style: 'style.png', limit: 2 });
  assert.deepEqual(out.files, ['style.png']);
});

test('saving the look keeps the style picture', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'style-'));
  const file = join(dir, 'bible.json');
  await writeFile(file, JSON.stringify({ look: { style: 'old' } }));
  const saved = await saveLook(file, { style: 'stylised 3D', styleImage: '02-look/style.png' });
  assert.equal(saved.styleImage, '02-look/style.png');
  assert.equal(JSON.parse(await readFile(file, 'utf8')).look.styleImage, '02-look/style.png');
  assert.equal(normalizeLook({ look: { styleImage: ' a.png ' } }).styleImage, 'a.png');
});

test('a style picture inside the film folder is kept relative', async () => {
  const { relativeToFilm, styleCandidatePrompt } = await import('../src/style-lock.mjs');
  assert.equal(relativeToFilm('D:\\Films\\Sky\\03-stills\\from-flows\\style-pick-001.png', 'D:\\Films\\Sky'), '03-stills/from-flows/style-pick-001.png');
  assert.equal(relativeToFilm('E:/other/s.png', 'D:/Films/Sky'), 'E:/other/s.png');
  assert.match(styleCandidatePrompt('Stylised 3D animated film.'), /^Stylised 3D animated film\. A typical wide moment.*no people\.$/);
});
