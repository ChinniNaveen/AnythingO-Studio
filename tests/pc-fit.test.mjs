// #50: the card fit rule and its edge cases. Below a job's floor it won't fit (hidden from Auto); between the floor and the
// card it was run on it is kept and the person is told; at or above that, or with no card found, nothing changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitJobs, parseGpu, JOB_GPU, memoryCheck, pcLine } from '../src/pc-check.mjs';
import { autoPick, autoPlan, jobStates } from '../src/model-profiles.mjs';
import { checkFilmJobs } from '../electron/film-jobs.mjs';

const GPU_JOBS = ['picture', 'edit', 'video', 'talk'];
const OTHER_JOBS = ['writer', 'design', 'speak', 'finish'];
const jobs = (state = 'ready') => [...GPU_JOBS, ...OTHER_JOBS].map((key) => ({ key, job: key, model: key, state, detail: '' }));
const card = (totalGb) => ({ name: `Card ${totalGb}`, totalGb, usedGb: 0 });
const by = (list) => Object.fromEntries(list.map((j) => [j.key, j]));

test('every graphics job has a floor below what it was run on', () => {
  for (const key of GPU_JOBS) { assert.ok(JOB_GPU[key], key); assert.ok(JOB_GPU[key].floor > 0 && JOB_GPU[key].floor < JOB_GPU[key].tested, key); }
});

test('no card found, or a card that reports nothing: nothing is hidden and nothing is added', () => {
  for (const gpu of [null, undefined, { name: 'x', totalGb: 0 }, { name: 'x', totalGb: NaN }, {}]) assert.deepEqual(fitJobs(jobs(), gpu), jobs(), JSON.stringify(gpu));
  assert.deepEqual(fitJobs(undefined, card(4)), []);
});

test('4 GB and 5 GB cards: every graphics job won\'t fit, with the numbers; the other jobs are untouched', () => {
  for (const size of [4, 5]) {
    const got = by(fitJobs(jobs(), card(size)));
    for (const key of GPU_JOBS) {
      assert.equal(got[key].state, 'wontfit', `${key} at ${size}`);
      assert.match(got[key].detail, new RegExp(`at least ${JOB_GPU[key].floor} GB .* has ${size} GB`));
    }
    for (const key of OTHER_JOBS) assert.deepEqual(got[key], by(jobs())[key], key);
  }
});

test('exactly at the floor (6 GB) it is kept and told; 8 GB too; one below the tested size too', () => {
  for (const size of [6, 8, 11]) {
    const got = by(fitJobs(jobs(), card(size)));
    for (const key of GPU_JOBS) {
      assert.equal(got[key].state, 'ready', `${key} at ${size}`);
      assert.match(got[key].fit, new RegExp(`Not tested on an? ${size} GB card \\(we run it on 12 GB\\)`));
    }
  }
});

test('at or above the tested size (12, 16, 24 GB) nothing changes', () => {
  for (const size of [12, 16, 24]) assert.deepEqual(fitJobs(jobs(), card(size)), jobs(), String(size));
});

test('won\'t fit wins over missing and not checked: no point downloading what the card can\'t run', () => {
  assert.equal(by(fitJobs(jobs('missing'), card(4))).video.state, 'wontfit');
  assert.equal(by(fitJobs(jobs('unknown'), card(4))).video.state, 'wontfit');
  // Kept jobs keep their own state, with the note added.
  const kept = by(fitJobs(jobs('missing'), card(8)));
  assert.equal(kept.video.state, 'missing'); assert.match(kept.video.fit, /^Not tested on an 8 GB card/);
  assert.match(by(fitJobs(jobs(), card(6))).video.fit, /^Not tested on a 6 GB card/);
});

test('Auto skips a job that won\'t fit: online only with the account and the person\'s spending yes, never by itself', () => {
  const states = jobStates({ jobs: fitJobs(jobs(), card(4)) });
  const off = autoPick('video', { jobs: states });
  assert.equal(off.id, ''); assert.match(off.why, /can't be made on this computer/);
  const noSpend = autoPick('video', { jobs: states, account: true });
  assert.equal(noSpend.paid, false); assert.equal(noSpend.id, '');
  const spend = autoPick('video', { jobs: states, account: true, allowPaid: true });
  assert.equal(spend.paid, true);
  // Told, not hidden: an 8 GB card still gets the free local pick.
  const told = autoPlan({ jobs: jobStates({ jobs: fitJobs(jobs(), card(8)) }) }).byStep.video;
  assert.equal(told.paid, false); assert.ok(told.id);
});

test('nvidia-smi edge cases: several cards, Windows line ends, odd spacing, unreadable output', () => {
  assert.deepEqual(parseGpu('NVIDIA GeForce GTX 1650, 4096, 300\r\nNVIDIA GeForce RTX 4070, 12282, 1024\r\n'), { name: 'NVIDIA GeForce RTX 4070', totalGb: 12, usedGb: 1 });
  assert.deepEqual(parseGpu('  NVIDIA RTX A2000 ,  6144 ,  0  '), { name: 'NVIDIA RTX A2000', totalGb: 6, usedGb: 0 });
  for (const bad of ['NVIDIA-SMI has failed because it couldn\'t communicate with the NVIDIA driver.', 'NVIDIA GeForce RTX 4070, [N/A], [N/A]', ', 8192, 0', 'Card, 0, 0', null, undefined, 42]) assert.equal(parseGpu(bad), null, String(bad));
});

test('the job check applies the card it is given', async () => {
  const template = { 1: { class_type: 'LoadImage', inputs: {} }, 3: { class_type: 'CLIPTextEncode', inputs: {} }, 12: { class_type: 'X', inputs: {} }, 13: { class_type: 'X', inputs: {} }, 15: { class_type: 'X', inputs: {} }, 16: { class_type: 'X', inputs: {} }, 17: { class_type: 'X', inputs: {} } };
  const off = async () => { throw new Error('off'); };
  const tools = { template, fetcher: off, exists: async () => true, voxPython: 'p', voxModel: 'm', indexDir: 'i', ffmpeg: 'f' };
  const small = await checkFilmJobs({ ...tools, gpu: card(4) });
  assert.equal(small.gpu.totalGb, 4);
  assert.equal(by(small.jobs).video.state, 'wontfit');
  assert.equal(by(small.jobs).speak.state, 'ready');
  const none = await checkFilmJobs(tools);
  assert.equal(none.gpu, null);
  assert.equal(by(none.jobs).video.state, 'unknown');
});

test('memory check edge cases: exactly at the limit, nothing to name, bad entries, no page file reading', () => {
  const GB = 1024 ** 3;
  assert.equal(memoryCheck({ totalBytes: 32 * GB, freeBytes: 14 * GB }).ok, true, 'exactly 14 GB free is enough');
  assert.equal(memoryCheck({ totalBytes: 32 * GB, freeBytes: 13.94 * GB }).ok, false);
  const nothing = memoryCheck({ totalBytes: 16 * GB, freeBytes: 2 * GB, processes: [] });
  assert.doesNotMatch(nothing.line, /Close these/); assert.match(nothing.line, /never closes anything/);
  const bad = memoryCheck({ totalBytes: 16 * GB, freeBytes: 2 * GB, processes: [null, { name: '', bytes: GB }, { name: 'x', bytes: 'lots' }, { name: 'y', bytes: -5 }, { name: 'z', bytes: GB }] });
  assert.deepEqual(bad.close.map((p) => p.name), ['z']);
  assert.deepEqual(memoryCheck({ totalBytes: 16 * GB, freeBytes: 20 * GB, pageFile: { drive: 'C:' }, pageDriveFreeBytes: null }).warnings, [], 'drive free space unknown: no warning');
  assert.deepEqual(memoryCheck({ totalBytes: 16 * GB, freeBytes: 20 * GB, pageFile: { drive: 'C:' }, pageDriveFreeBytes: 15 * GB }).warnings, [], 'exactly 15 GB is enough');
  assert.equal(memoryCheck({ totalBytes: 16 * GB, freeBytes: 2 * GB, processes: Array.from({ length: 9 }, (_, i) => ({ name: `p${i}`, bytes: (i + 1) * GB })) }).close.length, 5, 'top 5 only');
  assert.equal(pcLine({ gpu: card(8), totalBytes: 15.8 * GB }), 'This PC: Card 8 with 8 GB of graphics memory, and 16 GB of RAM.');
});
