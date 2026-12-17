// #212: what a job that won't fit (or is not tested on this card) offers instead of only a warning. Today one choice is
// real: an online model. "Lighter version" waits for measured profiles (#56) and "rented GPU" for #213, so neither is offered.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitChoices, fitNotice, autoPick, wontFitBlock } from '../src/model-profiles.mjs';
import { appleChip, fitJobs } from '../src/pc-check.mjs';

const GB = 1024 ** 3;
const job = (key, extra = {}) => ({ key, job: key, model: key, state: 'ready', detail: '', ...extra });
const wont = (key) => job(key, { state: 'wontfit', detail: "Won't fit this PC" });

test('a job that fits and has no note offers nothing', () => {
  assert.deepEqual(fitChoices(job('video'), { makers: {}, account: true }), []);
  assert.deepEqual(fitChoices(job('video', { state: 'missing' }), { makers: {}, account: true }), []);
  assert.deepEqual(fitChoices(null), []);
});

test("won't fit, account open: one button that sends that kind of job online, with the model and its price", () => {
  const [video] = fitChoices(wont('video'), { makers: { video: 'local-wan' }, account: true });
  assert.equal(video.id, 'online');
  assert.deepEqual(video.change, { makers: { video: 'flows-online' } });
  assert.match(video.label, /^Use an online model: Wan 3\.0 \(.*\$/);
  for (const key of ['picture', 'edit']) {
    const [c] = fitChoices(wont(key), { makers: {}, account: true });
    assert.deepEqual(c.change, { makers: { image: 'flows-online' } }, key);
    assert.match(c.label, /Nano Banana 2\.1/);
  }
});

test('a "not tested on this card" note offers the same button; Auto too', () => {
  const noted = job('video', { fit: 'Not tested on an 8 GB card' });
  assert.equal(fitChoices(noted, { makers: { video: 'local-wan' }, account: true })[0].id, 'online');
  assert.equal(fitChoices(wont('video'), { makers: { video: 'auto' }, account: true })[0].id, 'online');
});

test('already made online: says so, no button', () => {
  for (const maker of ['flows-online', 'fal-wan3', 'seedance']) {
    const [c] = fitChoices(wont('video'), { makers: { video: maker }, account: true });
    assert.equal(c.id, 'done'); assert.equal(c.change, undefined); assert.match(c.label, /made online/i);
  }
});

test('account not open: the button opens AI models and keys instead of changing the film', () => {
  const [c] = fitChoices(wont('video'), { makers: {}, account: false });
  assert.equal(c.id, 'account'); assert.equal(c.open, 'plugins'); assert.equal(c.change, undefined);
  assert.match(c.label, /add your fal key/);
});

test('no account but a connected fal key: the button uses the fal makers, and says whose key pays', () => {
  const [video] = fitChoices(wont('video'), { makers: {}, account: false, falKey: true });
  assert.deepEqual(video.change, { makers: { video: 'fal-wan3' } });
  assert.match(video.label, /^Use an online model: Wan 3\.0 on fal \(.*on your fal key\)$/);
  assert.deepEqual(fitChoices(wont('edit'), { makers: {}, falKey: true })[0].change, { makers: { image: 'fal-nano-banana-21' } });
  // The account, where open, comes first.
  assert.deepEqual(fitChoices(wont('video'), { makers: {}, account: true, falKey: true })[0].change, { makers: { video: 'flows-online' } });
});

test('Auto with the account and the spending yes already sends it online: said, no button', () => {
  const [c] = fitChoices(wont('video'), { makers: { video: 'auto', autoPaid: 'yes' }, account: true });
  assert.equal(c.id, 'done'); assert.match(c.label, /Auto sends videos online/);
  assert.equal(fitChoices(wont('video'), { makers: { video: 'auto', autoPaid: 'yes' }, account: false })[0].id, 'account');
});

test('lip sync has no online model yet, so it offers nothing; lighter version and rented GPU are not offered yet', () => {
  assert.deepEqual(fitChoices(wont('talk'), { makers: {}, account: true }), []);
  const ids = ['picture', 'edit', 'video', 'talk'].flatMap((k) => fitChoices(wont(k), { makers: {}, account: true }).map((c) => c.id));
  assert.ok(!ids.includes('lighter') && !ids.includes('rented'));
});

test('the notice above the film: only for jobs this film would make here, one choice per kind, in plain words for any computer', () => {
  const check = { jobs: fitJobs([job('picture'), job('edit'), job('video'), job('talk'), job('speak')], appleChip('Apple M3 Pro', 36 * GB)) };
  const board = { makers: { image: 'local-qwen', video: 'local-wan' }, shots: [{ number: '1.1', scene: '1' }], cast: [] };
  const note = fitNotice(board, check, { account: true });
  assert.match(note.text, /can't be made on this computer/);
  assert.match(note.text, /video/i);
  assert.deepEqual(note.choices.map((c) => c.change), [{ makers: { video: 'flows-online' } }]);
  // Once videos go online nothing is left to say.
  assert.equal(fitNotice({ ...board, makers: { image: 'local-qwen', video: 'flows-online' } }, check, { account: true }), null);
  // A film already on a fal maker makes that job online: no notice for it, and the night is not stopped for it either.
  const fal = { ...board, makers: { image: 'local-qwen', video: 'fal-wan3' } };
  assert.equal(fitNotice(fal, check, { falKey: true }), null);
  assert.equal(wontFitBlock(fal, check), '');
  assert.match(wontFitBlock(board, check), /can't be made on this computer/);
  // A talking shot whose lip sync won't fit has no button, so the way out stays in words.
  const talking = { ...board, makers: { image: 'flows-online', video: 'flows-online' }, shots: [{ number: '1.1', scene: '1', lines: [{ speaker: 'Sky', screen: 'on screen', line: 'No.' }], speakers: ['Sky'] }] };
  const talk = fitNotice(talking, check, { account: true });
  if (talk) { assert.deepEqual(talk.choices, []); assert.match(talk.text, /switch MiniMax H3 on/); }
  assert.equal(!!talk, !!wontFitBlock(talking, check, { account: true }));
  // No card problem: no notice.
  assert.equal(fitNotice(board, { jobs: [job('video'), job('picture')] }, { account: true }), null);
  assert.equal(fitNotice(board, null, {}), null);
});

test("Auto's reason no longer says \"this PC's graphics card\", which is wrong on a Mac", () => {
  const off = autoPick('video', { jobs: { video: 'wontfit' }, account: false });
  assert.match(off.why, /can't be made on this computer/);
});
