// #279 (release gate): plain words. No owner, film or PC names in what Studio shows, and no raw program error.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { plainError, UNEXPECTED } from '../src/plain-error.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
// Names that belong to us, our films or one PC, never in a label, hint or message.
const NAMES = /Like the Rain|Last Light|Dance Relay|Old Faithful|Two Windows|BLACKOUT|Naveen|RTX 4070|\b4070\b|D:\\\\AI-|F:\\\\Projects/;
// Comments and file headers may say where an idea came from; the words people see may not.
const shown = (src) => src.split(/\r?\n/).filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).map((line) => line.replace(/\s\/\/ .*$/, '')).join('\n');

test('no owner, film or PC names in what the screens, agents and errors say', async () => {
  const files = [
    ...(await readdir(join(root, 'src'))).filter((f) => /\.(jsx|mjs)$/.test(f)).map((f) => join(root, 'src', f)),
    join(root, 'integrations/agent-plugin/server/tools.mjs'), join(root, 'integrations/agent-plugin/server/studio-guide.mjs'),
  ];
  const found = [];
  for (const file of files) {
    // The About page names the company's makers on purpose; the song tests use a real title as an example.
    const text = shown(await readFile(file, 'utf8')).replace(/<p className="about-small">[^<]*<\/p>/g, '');
    for (const [i, line] of text.split(/\r?\n/).entries()) if (NAMES.test(line)) found.push(`${file.slice(root.length)}:${i + 1}: ${line.trim().slice(0, 120)}`);
  }
  assert.deepEqual(found, []);
});

test('Studio\'s own messages stay; Electron\'s prefix goes; a program fault becomes one plain sentence', () => {
  assert.equal(plainError(new Error("Error invoking remote method 'x': Error: Choose a picture first.")), 'Choose a picture first.');
  assert.equal(plainError("Error invoking remote method 'x': TypeError: Cannot read properties of null (reading 'budget')"), UNEXPECTED);
  assert.equal(plainError(new TypeError('a.b is not a function')), UNEXPECTED);
  assert.equal(plainError(''), UNEXPECTED);
  assert.equal(plainError(null), UNEXPECTED);
  assert.match(plainError(new Error('connect ECONNREFUSED 127.0.0.1:8188')), /did not answer/);
  assert.match(plainError(new Error('fetch failed')), /did not answer/, 'bug hunt 25 Nov: the Sound page said only "fetch failed"');
  assert.match(plainError(new Error("Error invoking remote method 'sound-make': TypeError: Failed to fetch")), /did not answer/);
  assert.match(plainError(new Error("ENOENT: no such file or directory, open 'C:\\x'")), /missing/);
  assert.match(plainError(new Error('EPERM: operation not permitted')), /Windows would not let Studio/);
  assert.equal(plainError('fal said: the prompt is too long.'), 'fal said: the prompt is too long.');
  assert.equal(plainError(new Error('x'), 'Could not save.'), 'x');
  assert.equal(plainError(undefined, 'Could not save.'), 'Could not save.');
  assert.match(plainError(new Error("ENOENT: no such file or directory, open 'C:\\films\\a.png'")), /missing: C:\\films\\a\.png/);
});

test('a program\'s own output inside a longer message is never hidden', () => {
  for (const kept of ["The step's command failed: NameError: name 'foo' is not defined", 'openai answered 400: {"error":null,"message":"bad"}',
    'ffmpeg stopped: Invalid duration NaN', 'Could not open workflow: the file is empty', 'HTTP 401 . unauthorized']) assert.equal(plainError(kept), kept);
});
