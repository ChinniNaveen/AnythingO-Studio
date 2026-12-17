import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { NARRATORS_FILE, addNarrator, narrate, readNarrators } from '../electron/narrate.mjs';
import { LIBRARY_FILE } from '../electron/sound-studio.mjs';

const ffmpegPath = createRequire(import.meta.url)('ffmpeg-static');
const ffmpeg = (args) => new Promise((resolve, reject) => execFile(ffmpegPath, args, (error, _out, stderr) => (error ? reject(new Error(String(stderr).split('\n').slice(-3).join(' '))) : resolve())));
const seconds = (file) => new Promise((resolve, reject) => execFile(ffmpegPath, ['-hide_banner', '-i', file], (_e, _o, stderr) => {
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(String(stderr)); if (!m) reject(new Error('no length')); else resolve(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
}));
const tone = (file, secs, freq = 220) => ffmpeg(['-y', '-hide_banner', '-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=44100:duration=${secs}`, file]);
const folder = () => mkdtemp(path.join(tmpdir(), 'flows-narrate-'));

test('a narrator is saved with its clips converted beside the sounds, and bad clips are refused plainly', async () => {
  const dir = await folder();
  try {
    await tone(path.join(dir, 'calm-in.mp3'), 6);
    await tone(path.join(dir, 'short.wav'), 1);
    const tools = { ffmpeg, seconds };
    await assert.rejects(addNarrator(dir, { name: 'Sweet', gender: 'f', calm: path.join(dir, 'short.wav'), calmText: 'Hi.' }, tools), /1 s long\. Use 5 to 15 seconds/);
    await assert.rejects(addNarrator(dir, { name: 'Sweet', gender: 'f', calm: path.join(dir, 'gone.wav'), calmText: 'Hi.' }, tools), /was not found/);
    const { narrators } = await addNarrator(dir, { name: 'Sweet woman', gender: 'f', calm: path.join(dir, 'calm-in.mp3'), calmText: 'We should stay together tonight.' }, tools);
    assert.equal(narrators.length, 1);
    assert.match(narrators[0].calm, /narrators[\\/]Sweet-woman-\d+[\\/]calm\.wav$/);
    assert.equal(narrators[0].missing, false);
    assert.ok(Math.abs(await seconds(narrators[0].calm) - 6) < 0.1);
    await assert.rejects(addNarrator(dir, { name: 'sweet WOMAN', gender: 'f', calm: path.join(dir, 'calm-in.mp3'), calmText: 'Hi.' }, tools), /already a narrator called/);
    const saved = JSON.parse(await readFile(path.join(dir, NARRATORS_FILE), 'utf8'));
    assert.equal(saved.narrators[0].missing, undefined);
    // Names in Telugu script, or that differ only by punctuation, get their own folders and never overwrite each other.
    await tone(path.join(dir, 'other.wav'), 7, 440);
    await addNarrator(dir, { name: 'రాము', gender: 'm', calm: path.join(dir, 'calm-in.mp3'), calmText: 'Hi.' }, tools);
    const both = await addNarrator(dir, { name: 'శ్రావణి', gender: 'f', calm: path.join(dir, 'other.wav'), calmText: 'Hi.' }, tools);
    const [ramu, sravani] = both.narrators.slice(1);
    assert.notEqual(path.dirname(ramu.calm), path.dirname(sravani.calm));
    assert.ok(Math.abs(await seconds(ramu.calm) - 6) < 0.1, 'the first narrator keeps its own clip');
    await assert.rejects(addNarrator(dir, { name: 'Sweet.woman', gender: 'f', calm: path.join(dir, 'short.wav'), calmText: 'Hi.' }, tools), /1 s long/);
    assert.ok(Math.abs(await seconds(narrators[0].calm) - 6) < 0.1, 'a failed add never removes another narrator\'s clips');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('narrating runs Maya then Chatterbox on the graphics card line, joins with the set pauses and lists one MP3', async () => {
  const dir = await folder();
  try {
    await tone(path.join(dir, 'calm-in.wav'), 6);
    await tone(path.join(dir, 'tense-in.wav'), 5);
    await addNarrator(dir, { name: 'Warm man', gender: 'm', calm: path.join(dir, 'calm-in.wav'), calmText: 'Calm words.', tense: path.join(dir, 'tense-in.wav'), tenseText: 'Tense words.' }, { ffmpeg, seconds });
    const calls = [];
    let onCard = false;
    const tools = {
      ffmpeg, seconds,
      gpu: async (work) => { onCard = true; try { return await work(); } finally { onCard = false; } },
      // Each sentence is 1 s of tone, as Maya would write 24 kHz mono WAVs.
      maya: async (job) => { calls.push({ step: 'maya', onCard, job }); for (const line of job.lines) await ffmpeg(['-y', '-hide_banner', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=24000:duration=1', '-ac', '1', '-c:a', 'pcm_s16le', line.out]); },
      vc: async ({ target, pairs }) => { calls.push({ step: 'vc', onCard, target }); for (const [from, to] of pairs) await writeFile(to, await readFile(from)); },
      onProgress: (text) => calls.push({ text }),
    };
    const { item, library } = await narrate(dir, { narrator: 'Warm man', lang: 'en', script: 'One. Two.\n\n[tense] Three.' }, tools);
    const maya = calls.find((c) => c.step === 'maya');
    assert.equal(maya.onCard, true);
    assert.deepEqual(maya.job.lines.map((l) => l.voice), ['calm', 'calm', 'tense']);
    const vc = calls.find((c) => c.step === 'vc');
    assert.equal(vc.onCard, true);
    assert.match(vc.target, /narrators[\\/]Warm-man-\d+[\\/]calm\.wav$/);
    // 3 s of speech + 0.55 (calm) + 0.9 (paragraph).
    assert.ok(Math.abs(item.seconds - 4.45) < 0.15, `length ${item.seconds}`);
    assert.equal(path.extname(item.file), '.mp3');
    assert.equal(item.model, 'narration:Warm man:en');
    assert.equal(library.items.length, 1);
    assert.ok(JSON.parse(await readFile(path.join(dir, LIBRARY_FILE), 'utf8')).items[0].file.endsWith('.mp3'));
    assert.ok(!(await readdir(dir)).includes('.narrating'), 'the work folder is removed');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Telugu for an English narrator is read by the Telugu reader, then turned into the narrator', async () => {
  const dir = await folder();
  try {
    await tone(path.join(dir, 'calm-in.wav'), 6);
    await addNarrator(dir, { name: 'Sweet woman', gender: 'f', calm: path.join(dir, 'calm-in.wav'), calmText: 'Calm words.' }, { ffmpeg, seconds });
    let job = null; let target = '';
    await narrate(dir, { narrator: 'Sweet woman', lang: 'te', script: 'రాత్రి నిశ్శబ్దంగా ఉంది.' }, {
      ffmpeg, seconds,
      // A quiet tone, not pure silence: the Windows ffmpeg build crashes encoding silence to MP3 (18 Nov 2026).
      maya: async (j) => { job = j; for (const line of j.lines) await ffmpeg(['-y', '-hide_banner', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=24000:duration=1', '-af', 'volume=0.05', '-ac', '1', '-c:a', 'pcm_s16le', line.out]); },
      vc: async (v) => { target = v.target; for (const [from, to] of v.pairs) await writeFile(to, await readFile(from)); },
    });
    assert.deepEqual(job.voices, []);
    assert.equal(job.lines[0].voice, 'Charvi');
    assert.equal(job.lines[0].lang, 'te');
    assert.ok(target.endsWith('calm.wav'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('narrating stops plainly, needs a narrator, and leaves no work folder behind', async () => {
  const dir = await folder();
  try {
    await assert.rejects(narrate(dir, { narrator: 'Nobody', script: 'Hi.' }, {}), /Choose a narrator, or add one first/);
    await tone(path.join(dir, 'calm-in.wav'), 6);
    await addNarrator(dir, { name: 'N', gender: 'm', calm: path.join(dir, 'calm-in.wav'), calmText: 'Calm.' }, { ffmpeg, seconds });
    let stop = false;
    await assert.rejects(narrate(dir, { narrator: 'N', script: 'One. Two.' }, { ffmpeg, seconds, stopped: () => stop,
      maya: async () => { stop = true; }, vc: async () => { throw new Error('VC should not run after Stop'); } }), /Stopped/);
    assert.ok(!(await readdir(dir)).includes('.narrating'));
    const { narrators } = await readNarrators(dir);
    await rm(narrators[0].calm);
    await assert.rejects(narrate(dir, { narrator: 'N', script: 'Hi.' }, {}), /calm clip is gone/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
