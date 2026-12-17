import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changeFrame, changePrompt, clipSecondsFor, pullFrames, remakeClip } from '../electron/video-change.mjs';

test('a video maps to a clip length, and a long one is flagged', () => {
  assert.deepEqual(clipSecondsFor(3.2), { seconds: 3, tooLong: false });
  assert.deepEqual(clipSecondsFor(5), { seconds: 5, tooLong: false });
  assert.deepEqual(clipSecondsFor(20), { seconds: 5, tooLong: true });
  assert.match(changePrompt('Her shirt is red.'), /Change only this: Her shirt is red\.$/);
});

test('frames are pulled beside the video, and the video is left alone', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'change-'));
  const video = join(dir, 'my clip.mp4');
  await writeFile(video, 'original');
  const made = await pullFrames(video, { ffmpeg: async (args) => writeFile(args.at(-1), 'png'), seconds: async () => 3 });
  assert.equal(made.seconds, 3);
  assert.match(made.first, /my-clip-changes[\\/]first-v001\.png$/);
  assert.match(made.last, /last-v001\.png$/);
  assert.equal(await readFile(video, 'utf8'), 'original');
  const again = await pullFrames(video, { ffmpeg: async (args) => writeFile(args.at(-1), 'png'), seconds: async () => 3 });
  assert.match(again.first, /first-v002\.png$/, 'an earlier frame is never overwritten');
  await assert.rejects(pullFrames(video, { ffmpeg: async () => {}, seconds: async () => 3 }), /Could not read/);
});

const comfy = () => {
  const jobs = [];
  const fetcher = async (url, options) => {
    if (options?.method === 'POST') { jobs.push(JSON.parse(options.body).prompt); return { ok: true, json: async () => ({ prompt_id: 'p' }) }; }
    if (String(url).includes('/history')) return { ok: true, json: async () => ({ p: { status: { status_str: 'success', completed: true }, outputs: { 9: { images: [{ filename: 'a.png', subfolder: '', type: 'output' }], videos: [{ filename: 'a.mp4', subfolder: '', type: 'output' }] } } } }) };
    return { ok: true, json: async () => ({}) };
  };
  return { jobs, fetcher };
};
const template = { 1: { class_type: 'LoadImage', inputs: {} }, 3: { class_type: 'CLIPTextEncode', inputs: {} }, 12: { class_type: 'X', inputs: {} }, 13: { class_type: 'X', inputs: {} }, 15: { class_type: 'X', inputs: {} }, 16: { class_type: 'X', inputs: {} }, 17: { class_type: 'X', inputs: {} } };

test('changing a frame makes a new version, and needs words', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'change-'));
  const first = join(dir, 'first-v001.png');
  await writeFile(first, 'old');
  const { jobs, fetcher } = comfy();
  const tools = { fetcher, pollMs: 1, upload: async () => ({ filename: 'up.png', subfolder: '', type: 'input' }), save: async (_url, file) => { await writeFile(file, 'new'); return file; } };
  await assert.rejects(changeFrame(first, '  ', tools), /what to change/);
  const made = await changeFrame(first, 'Her shirt is red.', tools);
  assert.match(made, /first-v002\.png$/);
  assert.equal(await readFile(first, 'utf8'), 'old');
  assert.match(JSON.stringify(jobs[0]), /Her shirt is red/);
});

test('the new video uses both frames and goes under a new name', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'change-'));
  const { jobs, fetcher } = comfy();
  const tools = { fetcher, pollMs: 1, template, upload: async (f) => ({ filename: f.split(/[\\/]/).pop(), subfolder: '', type: 'input' }), save: async (_url, file) => { await writeFile(file, 'v'); return file; } };
  const base = { video: join(dir, 'clip.mp4'), folder: join(dir, 'clip-changes'), first: join(dir, 'f.png'), last: join(dir, 'l.png'), seconds: 3 };
  await assert.rejects(remakeClip({ ...base, prompt: '' }, tools), /what happens/);
  const made = await remakeClip({ ...base, prompt: 'She waves.' }, tools);
  assert.match(made, /clip-changed-v001\.mp4$/);
  assert.equal(jobs[0][12].inputs.length, 49);
  assert.equal(jobs[0][3].inputs.text, 'She waves.');
  assert.equal(jobs[0].last.inputs.image, 'l.png');
});
