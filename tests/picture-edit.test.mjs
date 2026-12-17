import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { buildEditGraph, savedPicture, viewUrl, loadImageName, addVersion, lineage, finalRedo, versionLabel, resample, encodeWav, addSpoken, QUALITY, randomSeed } from '../src/picture-edit.mjs';

const require = createRequire(import.meta.url);
const { uploadPicture, checkComfy, saveCopy, uploadName, localBase } = require('../electron/picture-edit.cjs');
const { createListener, findListener, modelCandidates, hasFasterWhisper } = require('../electron/listen.cjs');

test('a fast change feeds the picture into the Qwen 2.1 encoder and uses the 2-step LoRA', () => {
  const { prompt: g } = buildEditGraph({ image: 'flows-instant/cat.png', prompt: ' make it night ', seed: 7, quality: 'fast' });
  assert.equal(g[5].class_type, 'LoadImage');
  assert.equal(g[5].inputs.image, 'flows-instant/cat.png');
  assert.deepEqual(g[6].inputs['images.image_1'], ['5', 0]);
  assert.equal(g[6].inputs.prompt, 'make it night');
  assert.deepEqual(g[6].inputs.vae, ['4', 0]);
  assert.equal(g.l.inputs.lora_name, QUALITY.fast.lora);
  assert.equal(g.s.inputs.sigmas, '1.0, 0.5, 0');
  assert.deepEqual(g[2].inputs.model, ['l', 0]);
  assert.deepEqual(g[8].inputs.latent_image, ['6', 2], 'the result keeps the picture shape');
  assert.equal(g.n.inputs.noise_seed, 7);
  assert.equal(g[99].class_type, 'SaveImage');
});

test('good uses the 8-step turbo LoRA, final uses 50 plain steps with no LoRA', () => {
  const good = buildEditGraph({ image: 'a.png', prompt: 'x', seed: 1, quality: 'good' }).prompt;
  assert.equal(good.s.inputs.sigmas.split(',').length, 9);
  assert.match(good.l.inputs.lora_name, /turbo/);
  const final = buildEditGraph({ image: 'a.png', prompt: 'x', seed: 1, quality: 'final' }).prompt;
  assert.equal(final.l, undefined);
  assert.equal(final[8].class_type, 'KSampler');
  assert.equal(final[8].inputs.steps, 50);
  assert.deepEqual(final[2].inputs.model, ['1', 0]);
});

test('without a picture it makes a new one from the words', () => {
  const g = buildEditGraph({ prompt: 'a teapot', seed: 3 }).prompt;
  assert.equal(g[5], undefined);
  assert.equal(g[6].inputs['images.image_1'], undefined);
  assert.throws(() => buildEditGraph({ prompt: '  ', seed: 1 }), /Type what should change/);
  assert.throws(() => buildEditGraph({ prompt: 'x', seed: 1, quality: 'ultra' }), /Unknown quality/);
});

test('seeds are positive whole numbers', () => {
  assert.equal(randomSeed(() => 0), 1);
  assert.ok(randomSeed(() => 0.999999) <= 2 ** 31);
});

test('savedPicture waits, finds the picture and explains a failure', () => {
  assert.equal(savedPicture({}, 'p'), null);
  const img = { filename: 'picture-edit_00001_.png', subfolder: 'flows', type: 'output' };
  assert.deepEqual(savedPicture({ p: { outputs: { 99: { images: [img] } } } }, 'p'), img);
  assert.throws(() => savedPicture({ p: { status: { status_str: 'error', messages: [['execution_error', { exception_message: 'Allocation on device\nmore' }]] } } }, 'p'), /could not make it: Allocation on device$/);
});

test('picture names for LoadImage and for viewing', () => {
  assert.equal(loadImageName({ filename: 'a.png', subfolder: 'flows-instant', type: 'input' }), 'flows-instant/a.png');
  assert.equal(loadImageName({ filename: 'b.png', subfolder: 'flows', type: 'output' }), 'flows/b.png [output]');
  assert.equal(viewUrl({ filename: 'b c.png', subfolder: 'flows' }), 'http://127.0.0.1:8188/view?filename=b%20c.png&subfolder=flows&type=output');
});

test('versions: numbered, traced back to the first picture, and redone at Final from the same parent and seed', () => {
  let v = addVersion([], { parent: null, prompt: '', picture: {} });
  v = addVersion(v, { parent: 1, prompt: 'night', seed: 5, quality: 'fast', picture: {} });
  v = addVersion(v, { parent: 2, prompt: 'rain', seed: 9, quality: 'good', picture: {} });
  assert.deepEqual(v.map((x) => x.id), [1, 2, 3]);
  assert.deepEqual(lineage(v, 3).map((x) => x.id), [1, 2, 3]);
  assert.deepEqual(finalRedo(v, 3), { parent: 2, prompt: 'rain', seed: 9, quality: 'final' });
  assert.equal(finalRedo(v, 1), null, 'nothing to redo for your own picture');
  assert.equal(versionLabel(v[0]), 'Your picture');
  assert.equal(versionLabel({ prompt: 'rain', quality: 'final' }), 'Final: rain');
});

test('microphone audio becomes a 16 kHz mono WAV', () => {
  const tone = new Float32Array(48000).map((_, i) => Math.sin(i / 10));
  const samples = resample([tone.slice(0, 24000), tone.slice(24000)], 48000);
  assert.equal(samples.length, 16000);
  const wav = encodeWav(samples);
  const view = new DataView(wav.buffer);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(wav.length, 44 + 32000);
  assert.equal(addSpoken('make it', ' night '), 'make it night');
  assert.equal(addSpoken('', 'rain'), 'rain');
  assert.equal(addSpoken('keep', ''), 'keep');
});

test('uploads go only to ComfyUI on this PC, named from the picture contents', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pe-'));
  const file = path.join(dir, 'Meera sheet.PNG');
  fs.writeFileSync(file, 'png bytes');
  let sent;
  const fetcher = async (url, init) => { sent = { url, init }; return { ok: true, json: async () => ({ name: init.body.get('image').name, subfolder: 'flows-instant', type: 'input' }) }; };
  const saved = await uploadPicture(file, 'http://127.0.0.1:8188', fetcher);
  assert.equal(sent.url, 'http://127.0.0.1:8188/upload/image');
  assert.equal(sent.init.body.get('subfolder'), 'flows-instant');
  assert.match(saved.filename, /^Meera-sheet-[0-9a-f]{12}\.png$/);
  assert.equal(saved.filename, uploadName(file, fs.readFileSync(file)));
  await assert.rejects(uploadPicture(file, 'http://example.com:8188', fetcher), /only sent to ComfyUI on this PC/);
  await assert.rejects(uploadPicture(path.join(dir, 'notes.txt'), undefined, fetcher), /Choose a PNG/);
  await assert.rejects(uploadPicture(path.join(dir, 'gone.png'), undefined, fetcher), /Picture not found/);
  assert.throws(() => localBase('https://127.0.0.1:8188'), /only sent/);
});

test('checkComfy spots SageAttention and a ComfyUI that is off', async () => {
  const stats = (argv) => async () => ({ json: async () => ({ system: { argv } }) });
  assert.equal(await checkComfy(undefined, stats(['main.py', '--windows-standalone-build'])), '');
  assert.match(await checkComfy(undefined, stats(['main.py', '--use-sage-attention'])), /SageAttention/);
  assert.match(await checkComfy(undefined, async () => { throw new Error('refused'); }), /isn't on yet/);
});

test('saveCopy only saves ComfyUI /view pictures', async () => {
  const target = path.join(mkdtempSync(path.join(os.tmpdir(), 'pe-')), 'out.png');
  await saveCopy('http://127.0.0.1:8188/view?filename=a.png', target, async () => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode('img').buffer }));
  assert.equal(fs.readFileSync(target, 'utf8'), 'img');
  await assert.rejects(saveCopy('http://127.0.0.1:8188/prompt', target), /Only ComfyUI pictures/);
  await assert.rejects(saveCopy('http://evil.example/view', target), /only sent/);
});

test('findListener needs both a Python with faster_whisper and a model', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'listen-'));
  const venv = path.join(root, 'venv');
  fs.mkdirSync(path.join(venv, 'Scripts'), { recursive: true });
  fs.writeFileSync(path.join(venv, 'Scripts', 'python.exe'), '');
  const home = path.join(root, 'home');
  assert.match(findListener({ extra: [path.join(venv, 'Scripts', 'python.exe')], home, roots: [] }).problem, /Windows key \+ H/);
  fs.mkdirSync(path.join(venv, 'Lib', 'site-packages', 'faster_whisper'), { recursive: true });
  assert.equal(hasFasterWhisper(path.join(venv, 'Scripts', 'python.exe')), true);
  const models = path.join(root, 'models', 'Faster-Whisper large v3', 'models--Systran--faster-whisper-large-v3', 'snapshots', 'abc');
  fs.mkdirSync(models, { recursive: true });
  fs.writeFileSync(path.join(models, 'model.bin'), '');
  const tiny = path.join(home, '.cache', 'huggingface', 'hub', 'models--Systran--faster-whisper-tiny', 'snapshots', 'r1');
  fs.mkdirSync(tiny, { recursive: true }); fs.writeFileSync(path.join(tiny, 'model.bin'), '');
  assert.deepEqual(modelCandidates({ home, roots: [path.join(root, 'models')] }), [models, tiny], 'the large model comes first');
  const found = findListener({ extra: [path.join(venv, 'Scripts', 'python.exe')], home, roots: [path.join(root, 'models')] });
  assert.equal(found.python, path.join(venv, 'Scripts', 'python.exe'));
  assert.equal(found.model, models);
});

test('the speech helper starts once, waits for the model, then answers each recording', async () => {
  let spawned = 0; let args;
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  child.kill = () => {};
  child.stdin = { write: (line) => { assert.ok(fs.existsSync(line.trim())); setImmediate(() => child.stdout.emit('data', Buffer.from('{"text":"make it night"}\n'))); } };
  const listener = createListener({ script: 'listen.py', find: () => ({ python: 'py.exe', model: 'M' }),
    spawnImpl: (cmd, a) => { spawned += 1; args = [cmd, ...a]; setImmediate(() => child.stdout.emit('data', Buffer.from('loading\n{"ready": true}\n'))); return child; } });
  const wav = encodeWav(new Float32Array(1600));
  assert.equal(await listener.hear(wav), 'make it night');
  assert.equal(await listener.hear(wav), 'make it night');
  assert.equal(spawned, 1);
  assert.deepEqual(args, ['py.exe', '-u', 'listen.py', 'M', 'cpu'], 'runs on the processor so ComfyUI keeps the graphics card');
  await assert.rejects(listener.hear(new Uint8Array(3)), /could not be read/);
});

test('the speech helper explains when it cannot start', async () => {
  const listener = createListener({ script: 'x', find: () => ({ problem: 'Talking needs Faster-Whisper' }) });
  await assert.rejects(listener.hear(encodeWav(new Float32Array(10))), /Talking needs/);
  assert.deepEqual(listener.status(), { ready: false, problem: 'Talking needs Faster-Whisper' });
});

test('High detail uses 80 undistilled steps and upgrades Final with the same source and seed', () => {
 const {prompt:g}=buildEditGraph({image:'source.png',prompt:'rain',seed:7,quality:'detail'});
 assert.equal(g[8].inputs.steps,80);
 assert.equal(g.l,undefined);
 assert.equal(g[6].inputs.resolution,1024);
 assert.equal(g[5].inputs.image,'source.png');
 const versions=[{id:2,parent:1,prompt:'rain',seed:7,quality:'final'}];
 assert.deepEqual(finalRedo(versions,2,'detail'),{parent:1,prompt:'rain',seed:7,quality:'detail'});
 assert.equal(finalRedo([{...versions[0],quality:'detail'}],2,'detail'),null);
 assert.equal(versionLabel({prompt:'rain',quality:'detail'}),'High detail: rain');
});

test('a film style picture is sent after the picture being changed, or first when starting from words', async () => {
  const { buildEditGraph } = await import('../src/picture-edit.mjs');
  const changed = buildEditGraph({ image: 'a.png [output]', references: ['style.png'], prompt: 'x', seed: 1 }).prompt;
  assert.deepEqual(changed[6].inputs['images.image_1'], ['5', 0]);
  assert.deepEqual(changed[6].inputs['images.image_2'], ['ref2', 0]);
  assert.equal(changed.ref2.inputs.image, 'style.png');
  const fromWords = buildEditGraph({ references: ['style.png'], prompt: 'x', seed: 1 }).prompt;
  assert.deepEqual(fromWords[6].inputs['images.image_1'], ['ref1', 0]);
  assert.equal(fromWords[5], undefined);
});
