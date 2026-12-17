import test from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_PROFILES, autoPick, autoPlan, costSentence, estimateCost, jobStates, makerProfile, onlineFlags, workLeft } from '../src/model-profiles.mjs';

const board = () => ({
  cast: [{ name: 'Ann', image: 'a.png' }, { name: 'Tom' }],
  scenes: [{ scene: '1', pictures: ['p.png'] }, { scene: '2', pictures: [] }],
  shots: [
    { id: '1.1', number: '1.1', scene: '1', characters: 'Ann', lines: [], audio: [], duration: 5, lastFrame: 'Ann sits.' }, // asks for an end frame (#257)
    { id: '1.2', number: '1.2', scene: '1', characters: 'Ann', start: 'f.png', end: 'l.png', lines: [], audio: [], duration: 3 },
    { id: '1.3', number: '1.3', scene: '1', characters: 'Ann', picked: 'done.mp4', lines: [], audio: [] },
    { id: '1.4', number: '1.4', scene: '1', note: 'NO RENDER: title card', lines: [], audio: [] },
    { id: '2.1', number: '2.1', scene: '2', characters: 'Tom', lines: [{ speaker: 'Tom', line: 'Hello there', screen: 'on-screen' }], audio: [] },
  ],
});

test('every profile says what it costs, and a price never comes without its date', () => {
  for (const p of MODEL_PROFILES) {
    assert.ok(p.price?.text, p.id);
    assert.match(p.price.checked, /^\d{4}-\d{2}-\d{2}$/, p.id);
    if (p.where === 'Online' && !/account/.test(p.name)) assert.match(p.price.source, /^https:/, p.id);
  }
  assert.equal(new Set(MODEL_PROFILES.map((p) => p.id)).size, MODEL_PROFILES.length);
});

test('prices match what the provider pages said on 17 Nov 2026', () => {
  assert.equal(makerProfile('video', 'fal-wan3').price.usd, 0.1);
  assert.equal(makerProfile('image', 'fal-nano-banana-21').price.usd, 0.044);
  assert.equal(makerProfile('image', 'fal-nano-banana-pro').price.usd, 0.15);
  assert.equal(makerProfile('video', 'seedance').price.usd, null);
});

test('work left leaves out finished and no-render shots, and can look at one scene', () => {
  const all = workLeft(board());
  assert.deepEqual([all.shots, all.firstFrames, all.laterFrames, all.sheets, all.voices, all.clips, all.talks], [3, 2, 1, 2, 1, 2, 1]);
  const one = workLeft(board(), { scene: '1' });
  assert.deepEqual([one.shots, one.firstFrames, one.laterFrames, one.sheets, one.clips, one.talks], [2, 1, 1, 0, 2, 0]);
});

test('this PC costs nothing and says how long it takes', () => {
  const cost = estimateCost(board());
  assert.equal(cost.usd, 0);
  assert.equal(cost.paid, false);
  assert.ok(cost.minutes > 0);
  assert.match(costSentence(cost), /^Free, made on this PC\./);
});

test('an online model is shots × seconds × price, at four tries per kept shot', () => {
  const cost = estimateCost(board(), { image: 'local-qwen', video: 'fal-wan3' }, { scene: '1' });
  assert.ok(Math.abs(cost.usd - 2 * 5 * 0.1) < 1e-9);
  assert.ok(Math.abs(cost.likely - 4) < 1e-9);
  const words = costSentence(cost);
  assert.match(words, /About \$4\.00 at 4 tries/);
  assert.match(costSentence(cost, Date.parse('2026-11-20')), /Prices checked 17 Nov\.$/);
});

test('takes multiply the cost', () => {
  const cost = estimateCost(board(), { video: 'fal-wan3' }, { scene: '1', takes: 3, tries: 1 });
  assert.ok(Math.abs(cost.likely - 3) < 1e-9);
});

test('a price nobody confirmed is never added up as if it were free', () => {
  const cost = estimateCost(board(), { video: 'seedance' }, { scene: '1' });
  assert.deepEqual(cost.unknown, ['Seedance on BytePlus']);
  assert.equal(cost.paid, true);
  assert.match(costSentence(cost), /Can't total this/);
});

test('Auto takes the free model when it is ready, or not yet checked', () => {
  assert.equal(autoPick('picture', { jobs: { picture: 'ready' } }).id, 'local-qwen-2512');
  const unknown = autoPick('video', { jobs: { video: 'unknown' } });
  assert.equal(unknown.id, 'local-wan');
  assert.match(unknown.why, /Not checked/);
  assert.equal(autoPick('edit', { jobs: { edit: 'ready' } }).id, 'local-qwen-edit');
  assert.equal(autoPick('talk', {}).id, 'local-infinitetalk');
});

test('Auto never spends money unless it is allowed to', () => {
  const missing = { jobs: { video: 'missing' }, account: true };
  const held = autoPick('video', missing);
  assert.equal(held.id, '');
  assert.match(held.why, /if you allow Auto to spend/);
  const closed = autoPick('video', { jobs: { video: 'missing' }, account: false, allowPaid: true });
  assert.equal(closed.id, '');
  const allowed = autoPick('video', { ...missing, allowPaid: true });
  assert.equal(allowed.id, 'flows-online-video');
  assert.equal(allowed.paid, true);
});

test('Auto never picks a model Studio cannot really send work to', () => {
  const plan = autoPlan({ jobs: { picture: 'missing', edit: 'missing', video: 'missing', talk: 'missing' }, account: true, allowPaid: true });
  for (const row of plan.rows) {
    if (!row.id) continue;
    assert.ok(MODEL_PROFILES.find((p) => p.id === row.id).runs, row.id);
    assert.ok(!/^fal|seedance|replicate/.test(row.id), row.id);
  }
  assert.equal(plan.byStep.talk.id, '');
});

test('the run only goes online when a fixed choice or Auto says so', () => {
  assert.deepEqual(onlineFlags({ image: 'local-qwen', video: 'local-wan' }), { image: false, video: false });
  assert.deepEqual(onlineFlags({ image: 'flows-online', video: 'local-wan' }), { image: true, video: false });
  assert.deepEqual(onlineFlags({ image: 'auto', video: 'auto' }, { jobs: { picture: 'ready', edit: 'ready', video: 'ready' }, account: true, allowPaid: true }), { image: false, video: false });
  assert.deepEqual(onlineFlags({ image: 'auto', video: 'auto' }, { jobs: { picture: 'ready', edit: 'missing', video: 'missing' }, account: true, allowPaid: true }), { image: true, video: true });
  assert.deepEqual(onlineFlags({ image: 'auto', video: 'auto' }, { jobs: { edit: 'missing', video: 'missing' }, account: true, allowPaid: false }), { image: false, video: false });
});

test('the job check turns into the state Auto reads', () => {
  assert.deepEqual(jobStates({ jobs: [{ key: 'picture', state: 'ready' }, { key: 'video', state: 'missing' }] }), { picture: 'ready', video: 'missing' });
  assert.deepEqual(jobStates(null), {});
});
