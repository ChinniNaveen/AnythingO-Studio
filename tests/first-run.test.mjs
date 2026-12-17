// #219 part 1 (release gate): the first-run screen decides, job by job, what this computer makes here and what goes
// online, and lists only the free tools and models the computer can use. Nothing here downloads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { computerPlan, headline, toolPage, FREE_TOOLS } from '../src/first-run.mjs';

const require = createRequire(import.meta.url);
const { checkCatalog } = require('../electron/plugin-catalog.cjs');
const GB = 2 ** 30;
const where = (plan) => Object.fromEntries(plan.jobs.map((j) => [j.key, j.where]));

test('a 12 GB NVIDIA card with 32 GB of memory makes everything here, and needs ComfyUI, Ollama and Blender', () => {
  const plan = computerPlan({ platform: 'win32', gpu: { name: 'Card', totalGb: 12, vendor: 'nvidia' }, ramGb: 32, freeBytes: 200 * GB });
  assert.deepEqual(where(plan), { pictures: 'here', video: 'here', talking: 'here', voices: 'here', music: 'here', writing: 'here', '3d': 'here' });
  assert.deepEqual(plan.tools.map((t) => t.id), ['comfyui', 'ollama', 'blender']);
  assert.deepEqual(plan.packs.map((p) => p.id).sort(), ['infinitetalk', 'qwen-edit', 'qwen-image', 'wan22']);
  assert.equal(plan.setupBytes, plan.packs.reduce((s, p) => s + p.bytes, 0));
  assert.ok(plan.setupBytes > 50 * GB);
  assert.equal(plan.fits, true);
  assert.match(plan.headline, /Everything can be made here, for free\.$/);
  assert.ok(plan.packs.every((p) => p.licence), 'every model shows its licence');
});

test('an 8 GB card still makes everything here, but says it is slow; a 4 GB card goes online', () => {
  const eight = computerPlan({ gpu: { name: 'Card', totalGb: 8, vendor: 'nvidia' }, ramGb: 16 });
  assert.equal(where(eight).video, 'here');
  assert.match(eight.jobs.find((j) => j.key === 'video').why, /slowly \(tested on 12 GB\)/);
  const four = computerPlan({ gpu: { name: 'Card', totalGb: 4, vendor: 'nvidia' }, ramGb: 8 });
  assert.equal(where(four).pictures, 'online');
  assert.equal(where(four).writing, 'online');
  assert.match(four.jobs.find((j) => j.key === 'pictures').why, /4 GB of graphics memory; it needs at least 6 GB/);
  assert.deepEqual(four.tools.map((t) => t.id), ['blender']);
  assert.equal(four.packs.length, 0);
  assert.equal(four.jobs.find((j) => j.key === 'video').rented, true, 'video says a rented card is also a way');
});

test('no card found, built-in graphics only, and a 16 GB Mac: pictures and video online, with the reason', () => {
  const none = computerPlan({ gpu: null, ramGb: 16 });
  assert.equal(where(none).pictures, 'online');
  assert.match(none.jobs[0].why, /No graphics card could be read/);
  const builtin = computerPlan({ gpu: { name: 'Intel UHD', totalGb: 0, vendor: 'builtin' }, ramGb: 8 });
  assert.equal(where(builtin).video, 'online');
  assert.match(builtin.jobs[0].why, /built-in graphics only/);
  assert.match(builtin.headline, /^This computer can make 3D|^This computer can't run/);
  const mac = computerPlan({ platform: 'darwin', gpu: { name: 'Apple M3', totalGb: 16, vendor: 'apple', shared: true }, ramGb: 16 });
  assert.equal(where(mac).pictures, 'online');
  assert.match(mac.jobs[0].why, /needs at least 24 GB/);
  assert.match(mac.jobs.find((j) => j.key === 'video').why, /Too slow on a Mac/);
  const bigMac = computerPlan({ gpu: { name: 'Apple M3 Max', totalGb: 64, vendor: 'apple' }, ramGb: 64 });
  assert.equal(where(bigMac).pictures, 'here');
  assert.equal(where(bigMac).video, 'online');
});

test('an AMD card may work but says Studio is tested on NVIDIA only', () => {
  const amd = computerPlan({ gpu: { name: 'Radeon', totalGb: 16, vendor: 'amd' }, ramGb: 32 });
  assert.equal(where(amd).pictures, 'here');
  assert.match(amd.jobs[0].why, /only tested on NVIDIA/);
});

test('tools and models already on the computer are marked or left out, and too little space is said', () => {
  const plan = computerPlan({ gpu: { name: 'Card', totalGb: 12, vendor: 'nvidia' }, ramGb: 32, freeBytes: 40 * GB,
    have: { comfyui: true, packs: { wan22: true, infinitetalk: true } } });
  assert.equal(plan.tools.find((t) => t.id === 'comfyui').have, true);
  assert.equal(plan.tools.find((t) => t.id === 'ollama').have, false);
  assert.deepEqual(plan.packs.map((p) => p.id).sort(), ['qwen-edit', 'qwen-image']);
  assert.equal(plan.fits, false);
  assert.equal(computerPlan({ gpu: { name: 'Card', totalGb: 12, vendor: 'nvidia' }, ramGb: 32 }).fits, null, 'unknown free space is not a no');
});

test('the headline names what is made here and what goes online, in plain words', () => {
  const jobs = [{ key: 'pictures', job: 'Pictures', where: 'here' }, { key: 'video', job: 'Video', where: 'online' },
    { key: 'talking', job: 'Talking shots (lip sync)', where: 'online' }, { key: '3d', job: '3D scene preview', where: 'here' }];
  assert.equal(headline(jobs), 'This computer can make pictures here. Video and talking shots will be made online, with your own key.');
  assert.equal(headline([{ key: 'video', job: 'Video', where: 'online' }]), "This computer can't run the picture and video models itself. Video will be made online, with your own key.");
});

test('a tool links only to an https page from the signed list', () => {
  assert.equal(toolPage({ tools: { comfyui: { download: 'https://comfy.org/download/' } } }, 'comfyui'), 'https://comfy.org/download/');
  assert.equal(toolPage({ tools: { comfyui: { download: 'http://comfy.org/' } } }, 'comfyui'), '');
  assert.equal(toolPage({ tools: { comfyui: { download: 'javascript:alert(1)' } } }, 'comfyui'), '');
  assert.equal(toolPage({}, 'ollama'), '');
  assert.equal(toolPage(null, 'ollama'), '');
});

test('the list that ships has a download page for every free tool, and a bad tools entry is refused', async () => {
  const shipped = JSON.parse(await readFile(fileURLToPath(new URL('../src/plugin-catalog.json', import.meta.url)), 'utf8'));
  for (const id of Object.keys(FREE_TOOLS)) assert.match(toolPage(shipped, id), /^https:\/\//, id);
  assert.doesNotThrow(() => checkCatalog(shipped));
  assert.throws(() => checkCatalog({ ...shipped, tools: { comfyui: { download: 'http://x.example/' } } }));
  assert.throws(() => checkCatalog({ ...shipped, tools: { 'Bad Id': { download: 'https://x.example/' } } }));
  assert.throws(() => checkCatalog({ ...shipped, tools: [] }));
});
