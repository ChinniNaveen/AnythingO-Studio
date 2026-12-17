import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LIBRARY_FILE, makeSound, readLibrary, soundAsk } from '../electron/sound-studio.mjs';

const folder = async () => mkdtemp(path.join(tmpdir(), 'flows-sound-'));
const tools = (calls = []) => ({
  send: async (request) => { calls.push(request); return request.reply === 'bytes' ? new Uint8Array([1, 2, 3]) : { audios: [Buffer.from('wav').toString('base64')] }; },
  fetchFile: async () => new Uint8Array([9]),
  chatterbox: async (texts, dir) => { calls.push({ local: 'chatterbox', texts }); const file = path.join(dir, 'line-01.wav'); await writeFile(file, 'pcm'); return [file]; },
  aceStep: async (cue, file) => { calls.push({ local: 'ace-step', cue }); await writeFile(file, 'mp3'); },
  seconds: async () => 12.34,
});

test('Sound page asks are checked in plain words, with no film needed', () => {
  assert.throws(() => soundAsk({ kind: 'voice', choice: 'chatterbox:local:default', text: ' ' }), /words to speak/);
  assert.throws(() => soundAsk({ kind: 'voice', choice: '', text: 'Hi' }), /Choose a voice/);
  assert.throws(() => soundAsk({ kind: 'music', choice: '', prompt: 'piano' }), /music model/);
  assert.throws(() => soundAsk({ kind: 'music', choice: 'ace-step:local', prompt: 'piano', seconds: 2 }), /5 to 240 seconds/);
  const music = soundAsk({ kind: 'music', choice: 'ace-step:local', prompt: 'soft violin', seconds: 30, bpm: 100, key: 'A minor', lyrics: '[verse] hello' });
  assert.equal(music.prompt, 'soft violin');
  assert.equal(music.lyrics, '[verse] hello');
  assert.equal(music.key, 'A minor');
});

test('music on this PC (ACE-Step) is made into the chosen folder and listed, never overwriting', async () => {
  const dir = await folder();
  try {
    const calls = [];
    const first = await makeSound(dir, { kind: 'music', choice: 'ace-step:local', prompt: 'warm guitar and violin', seconds: 20, name: 'Rain theme' }, tools(calls));
    const second = await makeSound(dir, { kind: 'music', choice: 'ace-step:local', prompt: 'warm guitar and violin', seconds: 20, name: 'Rain theme' }, tools(calls));
    assert.equal(path.basename(first.item.file), 'Rain-theme-v001.mp3');
    assert.equal(path.basename(second.item.file), 'Rain-theme-v002.mp3');
    assert.equal(calls[0].cue.style, 'warm guitar and violin');
    assert.equal(calls[0].cue.seconds, 20);
    assert.equal(second.item.seconds, 12.3);
    const saved = JSON.parse(await readFile(path.join(dir, LIBRARY_FILE), 'utf8'));
    assert.equal(saved.items.length, 2);
    assert.equal((await readLibrary(dir)).items.filter((i) => !i.missing).length, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('any online model works: an ElevenLabs track and a Sarvam voice go through the Plugins key sender', async () => {
  const dir = await folder();
  try {
    const calls = [];
    const music = await makeSound(dir, { kind: 'music', choice: 'elevenlabs:music_v1', prompt: 'drums', seconds: 15 }, tools(calls));
    assert.equal(calls[0].provider, 'elevenlabs');
    assert.match(music.item.file, /\.mp3$/);
    const voice = await makeSound(dir, { kind: 'voice', choice: 'sarvam:bulbul:v3:shubh', text: 'Every light went out, except one.' }, tools(calls));
    assert.equal(calls[1].provider, 'sarvam');
    assert.equal(await readFile(voice.item.file, 'utf8'), 'wav');
    assert.equal(voice.item.text, 'Every light went out, except one.');
    assert.deepEqual(voice.library.items.map((i) => i.kind), ['music', 'voice']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a voice on this PC (Chatterbox) is moved into the folder and its work folder is cleaned up', async () => {
  const dir = await folder();
  try {
    const calls = [];
    const { item } = await makeSound(dir, { kind: 'voice', choice: 'chatterbox:local:default', text: 'Hello there.', name: 'Opening line' }, tools(calls));
    assert.equal(path.basename(item.file), 'Opening-line-v001.wav');
    assert.deepEqual(calls[0].texts, ['Hello there.']);
    await assert.rejects(readFile(path.join(dir, '.speaking', 'line-01.wav')));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a folder that is not a full path is refused', async () => {
  await assert.rejects(makeSound('sounds', { kind: 'voice', choice: 'chatterbox:local:default', text: 'Hi' }, tools()), /Choose a folder/);
});
