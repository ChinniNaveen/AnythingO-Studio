import test from 'node:test';
import assert from 'node:assert/strict';
import { checkFilmJobs, graphGaps } from '../electron/film-jobs.mjs';

const graph = { 1: { class_type: 'UNETLoader', inputs: { unet_name: 'a.safetensors', weight_dtype: 'default' } }, 2: { class_type: 'NewNode', inputs: {} }, 3: { class_type: 'VAELoader', inputs: { vae_name: 'b.safetensors' } }, 4: { class_type: 'Saver', inputs: { name: 'out.pth' } } };

test('a graph reports the files and add-ons ComfyUI lacks', () => {
  const info = { UNETLoader: { input: { required: { unet_name: [['a.safetensors']] } } }, VAELoader: { input: { required: { vae_name: ['COMBO', { options: ['other.safetensors'] }] } } }, Saver: { input: { required: { name: ['STRING'] } } } };
  assert.deepEqual(graphGaps(graph, info), { nodes: ['NewNode'], files: ['b.safetensors'] });
});

const template = { 1: { class_type: 'LoadImage', inputs: {} }, 3: { class_type: 'CLIPTextEncode', inputs: {} }, 12: { class_type: 'X', inputs: {} }, 13: { class_type: 'X', inputs: {} }, 15: { class_type: 'X', inputs: {} }, 16: { class_type: 'X', inputs: {} }, 17: { class_type: 'X', inputs: {} } };
const tools = (fetcher, found = true) => ({ template, fetcher, exists: async () => found, voxPython: 'p', voxModel: 'm', indexDir: 'i', ffmpeg: 'f' });
const answer = (body) => ({ ok: true, json: async () => body });

test('with nothing running, it says what is unknown and what is missing, and never throws', async () => {
  const { comfy, jobs } = await checkFilmJobs(tools(async () => { throw new Error('off'); }, false));
  assert.equal(comfy, false);
  const by = Object.fromEntries(jobs.map((j) => [j.key, j]));
  assert.equal(by.picture.state, 'unknown');
  assert.equal(by.talk.state, 'unknown');
  assert.equal(by.writer.state, 'missing');
  assert.match(by.writer.detail, /Ollama/);
  assert.equal(by.speak.state, 'missing');
  assert.equal(jobs.length, 8);
});

test('it names the writer it finds and flags a missing lip sync model', async () => {
  const fetcher = async (url) => (url.includes('api/tags') ? answer({ models: [{ name: 'small:1b', size: 1 }, { name: 'big:9b', size: 9 }] }) : answer({ ModelPatchLoader: { input: { required: { name: [['other.safetensors']] } } } }));
  const { comfy, jobs } = await checkFilmJobs(tools(fetcher));
  const by = Object.fromEntries(jobs.map((j) => [j.key, j]));
  assert.equal(comfy, true);
  assert.equal(by.writer.model, 'big:9b');
  assert.equal(by.writer.state, 'ready');
  assert.equal(by.talk.state, 'missing');
  assert.match(by.talk.detail, /wan2\.1_infiniteTalk_single_fp16/);
  assert.equal(by.finish.state, 'ready');
  const chosen = await checkFilmJobs({ ...tools(fetcher), writer: 'small:1b' });
  assert.equal(chosen.jobs.find((j) => j.key === 'writer').model, 'small:1b');
});
