import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { falJobs, falPicks, FAL_MODELS } from '../electron/fal-jobs.mjs';
import { generationRecord } from '../electron/generation-log.mjs';

test('only fal choices under Made with are made on fal', () => {
  assert.deepEqual(falPicks({ image: 'fal-nano-banana-pro', video: 'local-wan' }), { image: 'fal-nano-banana-pro', video: '' });
  assert.deepEqual(falPicks({ image: 'local-qwen', video: 'fal-wan3' }), { image: '', video: 'fal-wan3' });
  assert.deepEqual(falPicks({ image: 'fal-wan3', video: 'fal-nano-banana-pro' }), { image: '', video: '' }, 'a model is only used for its own kind');
  assert.deepEqual(falPicks({}), { image: '', video: '' });
});

function fakeFal(result) {
  const calls = [];
  let polls = 0;
  const fetcher = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', auth: options.headers?.Authorization, body: options.body ? JSON.parse(options.body) : null });
    if (options.method === 'POST') return { ok: true, json: async () => ({ request_id: 'r1', status_url: `${url}/requests/r1/status`, response_url: `${url}/requests/r1` }) };
    if (url.endsWith('/status')) { polls += 1; return { ok: true, json: async () => ({ status: polls < 2 ? 'IN_QUEUE' : polls < 3 ? 'IN_PROGRESS' : 'COMPLETED' }) }; }
    return { ok: true, json: async () => result };
  };
  return { calls, fetcher };
}

test('a picture goes through fal\'s queue with the key, the spending estimate and the references', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fal-'));
  const ref = join(dir, 'hulk.png'); await writeFile(ref, 'png');
  const fal = fakeFal({ images: [{ url: 'https://v3.fal.media/out.png' }] });
  const held = []; const states = [];
  const jobs = falJobs({ picks: { image: 'fal-nano-banana-pro', video: '' }, fetcher: fal.fetcher, pollMs: 1, headers: async (url, usd) => { held.push([url, usd]); return { Authorization: 'Key test' }; } });
  assert.equal(jobs.image, true); assert.equal(jobs.makesVideo, false);
  const url = await jobs.picture({ prompt: 'Hulk on the pitch', files: [ref], onState: (w) => states.push(w) });
  assert.equal(url, 'https://v3.fal.media/out.png');
  assert.deepEqual(held, [['https://queue.fal.run/fal-ai/nano-banana-pro/edit', FAL_MODELS['fal-nano-banana-pro'].usd]], 'the limit is checked once per request, not per poll');
  const sent = fal.calls[0];
  assert.equal(sent.auth, 'Key test');
  assert.equal(sent.body.prompt, 'Hulk on the pitch');
  assert.match(sent.body.image_urls[0], /^data:image\/png;base64,/);
  assert.ok(fal.calls.slice(1).every((c) => c.auth === 'Key test'), 'polls carry the key too');
  assert.deepEqual(states, ['waiting in fal\'s queue', 'being made on fal', 'saving']);
  assert.deepEqual(jobs.sent, [{ model: 'fal-ai/nano-banana-pro/edit', usd: 0.15 }]);
});

test('without references the picture is made from words, and a clip starts from its first frame', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fal-'));
  const first = join(dir, 'f.png'); await writeFile(first, 'png');
  const pic = fakeFal({ images: [{ url: 'https://x/p.png' }] });
  await falJobs({ picks: { image: 'fal-nano-banana-21', video: '' }, fetcher: pic.fetcher, pollMs: 1, headers: async () => ({}) }).picture({ prompt: 'a pitch at dusk' });
  assert.equal(pic.calls[0].url, 'https://queue.fal.run/fal-ai/nano-banana-2.1');
  assert.equal(pic.calls[0].body.image_urls, undefined);
  const vid = fakeFal({ video: { url: 'https://x/v.mp4' } });
  const jobs = falJobs({ picks: { image: '', video: 'fal-wan3' }, fetcher: vid.fetcher, pollMs: 1, headers: async () => ({}) });
  assert.equal(jobs.makesVideo, true); assert.equal(jobs.image, false);
  assert.equal(await jobs.clip({ prompt: 'he kicks', first }), 'https://x/v.mp4');
  assert.equal(vid.calls[0].url, 'https://queue.fal.run/alibaba/wan-3.0/image-to-video');
  assert.match(vid.calls[0].body.start_image_url, /^data:image\/png/);
  await assert.rejects(jobs.picture({ prompt: 'x' }), /No fal picture model/);
});

test('a refused job, a missing key and a stop all say so', async () => {
  const refused = async () => ({ ok: false, json: async () => ({ detail: 'Insufficient balance' }) });
  await assert.rejects(falJobs({ picks: { image: 'fal-nano-banana-pro' }, fetcher: refused, pollMs: 1, headers: async () => ({}) }).picture({ prompt: 'x' }), /fal refused the job: Insufficient balance/);
  await assert.rejects(falJobs({ picks: { image: 'fal-nano-banana-pro' }, fetcher: refused, headers: async () => { throw new Error('Add a key for fal in Plugins.'); } }).picture({ prompt: 'x' }), /Add a key for fal/);
  const stop = new AbortController();
  const slow = fakeFal({ images: [{ url: 'https://x/p.png' }] });
  const run = falJobs({ picks: { image: 'fal-nano-banana-pro' }, fetcher: slow.fetcher, pollMs: 50, signal: stop.signal, headers: async () => ({}) }).picture({ prompt: 'x' });
  setTimeout(() => stop.abort(), 10);
  await assert.rejects(run, /Stopped/);
});

test('the run log says a fal picture was paid with your own key', () => {
  const online = { image: true, makesVideo: false, provider: 'fal', picks: { image: 'fal-nano-banana-pro', video: '' } };
  const pic = generationRecord({ file: 'D:/f/shot-1.1-first-v001.png', phase: 'frames', online, at: 'now' });
  assert.equal(pic.profile, 'fal-nano-banana-pro'); assert.equal(pic.paid_by, 'Your fal key'); assert.equal(pic.usd, 0.15);
  const clip = generationRecord({ file: 'D:/f/1.1-clip-1.mp4', phase: 'videos', online, at: 'now' });
  assert.equal(clip.profile, 'local-wan', 'the video was made on this PC'); assert.equal(clip.usd, 0);
});
