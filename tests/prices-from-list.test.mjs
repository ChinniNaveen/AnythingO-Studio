// #233: prices and model limits come from the signed plugin list, each with the day it was read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { MODEL_PROFILES, PRICE_STALE_DAYS, applyProfiles, checkedText, comparePlans, costSentence, estimateCost, jobUsd, pluginPrices, priceOk, pricePaid, priceStale, priceText, profileEntryOk, profileOf, autoPick } from '../src/model-profiles.mjs';
import { MAKERS } from '../src/film-makers.mjs';
import { applyCatalog } from '../src/presets.js';
import { heldUsd, falJobs, FAL_MODELS } from '../electron/fal-jobs.mjs';
import { soundCostText } from '../src/motion-sound.mjs';

const require = createRequire(import.meta.url);
const list = require('../electron/plugin-catalog.cjs');
const bundled = JSON.parse(readFileSync(new URL('../src/plugin-catalog.json', import.meta.url), 'utf8'));
const NOV20 = Date.parse('2026-11-20T10:00:00Z');
const good = () => ({ usd: 0.12, per: 'second', text: '$0.12 a second at 720p', checked: '2026-11-19', source: 'https://fal.ai/models/alibaba/wan-3.0/image-to-video', note: 'More at 1080p' });
const entry = (price = good()) => ({ price, references: 0, endFrame: false, longestClip: 5, promptLimit: null });
const withList = (profiles, run, now = NOV20) => { try { applyProfiles(profiles, now); return run(); } finally { applyProfiles(undefined); } };

test('every online model has its price in the list that comes with the app: amount, what it is per, the day read and the price page', () => {
  for (const p of MODEL_PROFILES.filter((m) => m.where === 'Online')) {
    const listed = bundled.profiles[p.id];
    assert.ok(listed, `${p.id} is in the list`);
    assert.ok(profileEntryOk(listed), `${p.id} is in the right form`);
    assert.deepEqual(p.price, { note: '', ...listed.price }, p.id);
    for (const key of ['references', 'endFrame', 'longestClip', 'promptLimit']) assert.equal(p[key], listed[key], `${p.id} ${key}`);
    assert.match(p.price.source, /^https:\/\//, p.id);
  }
  for (const id of Object.keys(bundled.profiles)) assert.ok(profileOf(id), `${id} in the list is a model the app knows`);
  assert.ok(MODEL_PROFILES.filter((m) => m.where !== 'Online').every((m) => m.price.usd === 0), 'models on this PC stay free and out of the list');
});

test('the price form: what is refused', () => {
  const bad = {
    'not an object': 'cheap', 'a list': [good()], 'free online': { ...good(), usd: 0 }, 'below zero': { ...good(), usd: -1 }, 'a text amount': { ...good(), usd: '0.12' },
    'not a number': { ...good(), usd: NaN }, 'too large': { ...good(), usd: 5000 }, 'an unknown unit': { ...good(), per: 'minute' }, 'an amount for tokens': { ...good(), per: 'tokens' },
    'no amount for a second': { ...good(), usd: null }, 'no words': { ...good(), text: '  ' }, 'words that are not text': { ...good(), text: { a: 1 } }, 'very long words': { ...good(), text: 'x'.repeat(121) },
    'a line break in the words': { ...good(), text: '$1\na second' }, 'no date': { ...good(), checked: undefined }, 'a date that does not exist': { ...good(), checked: '2026-02-31' }, 'a date in another form': { ...good(), checked: '19/11/2026' },
    'a very old date': { ...good(), checked: '2025-12-31' }, 'a plain http page': { ...good(), source: 'http://fal.ai/pricing' }, 'a script link': { ...good(), source: 'javascript:alert(1)' }, 'no page': { ...good(), source: '' },
    'words that name another amount': { ...good(), text: '$0.10 a second at 720p' }, 'an amount too small to count': { ...good(), usd: 0.000001, text: '$0.000001 a second' }, 'a page with a password in it': { ...good(), source: 'https://user:pw@fal.ai/pricing' },
    'words whose price is another number': { ...good(), usd: 720, text: '$0.10 a second at 720p' }, 'a soft hyphen in the words': { ...good(), text: '$0.12 a sec\u00adond' }, 'a line separator in the note': { ...good(), note: 'a\u2028b' },
    'hidden characters in the words': { ...good(), text: '$0.12 a second\u202e at 720p' },
    'a note that is not text': { ...good(), note: 5 }, 'a very long note': { ...good(), note: 'x'.repeat(201) }, 'a real price of zero': { ...good(), realUsd: 0 },
  };
  for (const [why, price] of Object.entries(bad)) {
    assert.equal(priceOk(price), false, why);
    assert.equal(list.priceOk(price), false, `${why} (list check)`);
    assert.throws(() => list.checkCatalog({ ...bundled, profiles: { 'fal-wan3': entry(price) } }), /Bad price or limits for fal-wan3/, why);
  }
  const fine = [good(), { ...good(), note: undefined }, { usd: null, per: '', text: 'Price not confirmed', checked: '2026-11-17', source: 'https://openai.com/api/pricing/' }, { usd: null, per: 'tokens', text: '$4 in, $20 out, per million tokens', checked: '2026-11-17', source: 'https://platform.claude.com/docs/en/about-claude/pricing' }, { ...good(), per: 'clip', realUsd: 0.5 }];
  for (const price of fine) { assert.equal(priceOk(price), true, price.text); assert.equal(list.priceOk(price), true, price.text); }
});

test('the limits form, and the two copies of the rules agree', () => {
  const cases = [entry(), { ...entry(), references: 21 }, { ...entry(), references: -1 }, { ...entry(), references: 1.5 }, { ...entry(), references: '4' }, { ...entry(), endFrame: 'yes' }, { ...entry(), endFrame: null },
    { ...entry(), longestClip: 0 }, { ...entry(), longestClip: 4000 }, { ...entry(), longestClip: '5' }, { ...entry(), promptLimit: 800 }, { ...entry(), promptLimit: 1e9 }, { price: good() }, null, [], 'x', { ...entry(), price: null }];
  const expected = [true, false, false, false, false, false, true, false, false, false, true, false, false, false, false, false, false];
  assert.deepEqual(cases.map(profileEntryOk), expected);
  assert.deepEqual(cases.map(list.profileEntryOk), expected);
});

test('the list check refuses prices in the wrong form, and a generator that names a price the list does not have', () => {
  assert.doesNotThrow(() => list.checkCatalog(bundled));
  assert.throws(() => list.checkCatalog({ ...bundled, profiles: [] }), /wrong form/);
  assert.throws(() => list.checkCatalog({ ...bundled, profiles: 'none' }), /wrong form/);
  assert.throws(() => list.checkCatalog({ ...bundled, profiles: { 'Bad Id!': entry() } }), /Bad price or limits/);
  assert.throws(() => list.checkCatalog({ ...bundled, profiles: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`m${i}`, entry()])) }), /wrong form/);
  const { profiles, ...old } = bundled;
  assert.throws(() => list.checkCatalog(old), /names a price that is not in the list/);
  assert.doesNotThrow(() => list.checkCatalog({ ...old, generators: old.generators.map(({ profile, ...g }) => g) }), 'a list from before prices is still good');
});

test('a newer list changes the price everywhere it is shown, with no new release, and taking it away brings the app\'s own back', () => {
  const before = priceText(profileOf('fal-wan3'), NOV20);
  assert.equal(before, '$0.10 a second at 720p, checked 17 Nov');
  withList({ 'fal-wan3': entry() }, () => {
    assert.equal(priceText(profileOf('fal-wan3'), NOV20), '$0.12 a second at 720p, checked 19 Nov');
    assert.equal(profileOf('fal-wan3').price.note, 'More at 1080p');
    assert.match(MAKERS.video.find((m) => m.value === 'fal-wan3').label, /^Wan 3\.0 on fal, start frame only \(\$0\.12 a second at 720p, checked \d+ Nov/);
    assert.equal(pluginPrices('fal', NOV20).find((r) => r.id === 'fal-wan3').text, '$0.12 a second at 720p');
    assert.equal(priceText(profileOf('fal-nano-banana-pro'), NOV20), '$0.15 a picture, checked 17 Nov', 'a model the list leaves out keeps its own');
  });
  assert.equal(priceText(profileOf('fal-wan3'), NOV20), before);
  assert.match(MAKERS.video.find((m) => m.value === 'fal-wan3').label, /\$0\.10 a second at 720p/);
});

test('the plugin list in use carries the prices to the screens', () => {
  try {
    applyCatalog({ ...bundled, profiles: { ...bundled.profiles, 'fal-nano-banana-pro': { ...bundled.profiles['fal-nano-banana-pro'], price: { ...bundled.profiles['fal-nano-banana-pro'].price, usd: 0.2, text: '$0.20 a picture' } } } });
    assert.equal(profileOf('fal-nano-banana-pro').price.usd, 0.2);
    assert.match(MAKERS.image.find((m) => m.value === 'fal-nano-banana-pro').label, /\$0\.20 a picture/);
    const { profiles, ...old } = bundled;
    applyCatalog({ ...old, generators: old.generators.map(({ profile, ...g }) => g) });
    assert.equal(profileOf('fal-nano-banana-pro').price.usd, 0.15, 'a list with no prices falls back to the app\'s own');
  } finally { applyCatalog(bundled); }
});

test('a list can only change prices and limits of online models the app knows, one entry at a time', () => {
  const local = structuredClone(profileOf('local-wan'));
  const taken = withList({
    'local-wan': entry(), 'not-a-model': entry(), 'fal-wan3': entry({ ...good(), usd: 0 }), 'fal-nano-banana-pro': entry({ ...good(), per: 'image', text: '$0.12 a picture' }),
    'fal-nano-banana-21': { ...entry({ ...good(), per: 'image', text: '$0.05 a picture', usd: 0.05, checked: '2026-11-01' }) }, 'seedance': entry({ ...good(), checked: '2027-06-01' }),
    'fal-wan3-ref': { ...entry(), name: 'Renamed', where: 'This PC', runs: 'key', steps: ['picture'], extra: { deep: true } },
  }, () => {
    assert.deepEqual(profileOf('local-wan'), local, 'a model on this PC is never touched');
    assert.equal(profileOf('fal-wan3').price.usd, 0.1, 'an online model can\'t be made free');
    assert.equal(profileOf('fal-nano-banana-pro').price.usd, 0.12, 'a good entry beside a bad one is still used');
    assert.equal(profileOf('fal-nano-banana-21').price.usd, 0.044, 'a price read before the app\'s own is left out');
    assert.equal(profileOf('seedance').price.usd, null, 'a date still to come is left out');
    const ref = profileOf('fal-wan3-ref');
    assert.deepEqual([ref.name, ref.where, ref.runs, ref.steps, ref.extra], ['Wan 3.0 from reference pictures on fal', 'Online', false, ['video'], undefined], 'only price and limits are taken');
    assert.equal(ref.price.usd, 0.12);
    return applyProfiles({ 'fal-wan3': entry() }, NOV20);
  });
  assert.deepEqual(taken, ['fal-wan3']);
  for (const junk of [null, undefined, [], 'x', 5, { 'fal-wan3': null }, { 'fal-wan3': 'x' }, { __proto__: { 'fal-wan3': entry() } }]) assert.deepEqual(applyProfiles(junk, NOV20), [], String(junk));
  assert.equal(profileOf('fal-wan3').price.usd, 0.1);
});

test('limits follow the list too', () => {
  withList({ 'fal-wan3': { ...entry(), references: 2, endFrame: true, longestClip: 10, promptLimit: 800 } }, () => {
    const p = profileOf('fal-wan3');
    assert.deepEqual([p.references, p.endFrame, p.longestClip, p.promptLimit], [2, true, 10, 800]);
  });
  const p = profileOf('fal-wan3');
  assert.deepEqual([p.references, p.endFrame, p.longestClip, p.promptLimit], [0, false, 5, null]);
});

test('a price always has its day, and after 60 days it says it may have changed', () => {
  const wan = profileOf('fal-wan3');
  const day = (n) => Date.parse('2026-11-17T00:00:00Z') + n * 86400000;
  assert.equal(PRICE_STALE_DAYS, 60);
  assert.equal(priceText(wan, day(0)), '$0.10 a second at 720p, checked 17 Nov');
  assert.equal(priceText(wan, day(40)), '$0.10 a second at 720p, checked 17 Nov');
  assert.equal(priceText(wan, day(60)), '$0.10 a second at 720p, checked 17 Nov 2026', 'day 60 is still fine, and the year shows once it has changed');
  assert.equal(priceText(wan, day(60) + 1), '$0.10 a second at 720p, checked 17 Nov 2026, may have changed');
  assert.equal(priceStale(wan.price, day(61)), true);
  assert.equal(priceText(profileOf('claude-opus-5-5'), day(1)), '$4 in, $20 out, per million tokens, checked 17 Nov');
  assert.equal(priceText(profileOf('local-wan'), day(400)), 'Free, uses your PC', 'free needs no date');
  assert.equal(priceText(profileOf('seedance'), day(400)), 'Price not confirmed', 'no price, so nothing to date');
  assert.equal(priceText(null), 'Price not confirmed');
  assert.equal(pricePaid(profileOf('seedance').price), false);
  assert.equal(checkedText('2026-11-05', day(0)), '5 Nov');
  assert.equal(checkedText('nonsense'), '');
  for (const p of MODEL_PROFILES) if (pricePaid(p.price)) assert.match(priceText(p, day(1)), /, checked \d{1,2} [A-Z][a-z]{2}$/, p.id);
});

test('every place that shows a price shows its day', () => {
  for (const kind of ['image', 'video']) for (const m of MAKERS[kind]) if (/\$\d/.test(m.label)) assert.match(m.label, /checked \d{1,2} [A-Z][a-z]{2}/, m.label);
  const board = { cast: [], scenes: [{ scene: '1', pictures: ['p.png'] }], shots: [{ id: '1.1', number: '1.1', scene: '1', lines: [], audio: [], duration: 5 }] };
  const plans = comparePlans(board);
  for (const row of [...plans.image, ...plans.video]) if (/[$₹]\d/.test(row.text)) assert.match(row.text, /checked \d{1,2} [A-Z][a-z]{2}/, row.name);
  assert.match(autoPick('video', { jobs: { video: 'missing' }, account: true, allowPaid: true }).why, /\$0\.65 a 5-second clip.*checked \d{1,2} [A-Z][a-z]{2}/);
  assert.match(autoPick('video', { jobs: { video: 'missing' }, account: true }).why, /checked \d{1,2} [A-Z][a-z]{2}.*if you allow Auto to spend/);
  const cost = estimateCost(board, { image: 'fal-nano-banana-pro', video: 'fal-wan3' });
  assert.equal(cost.checked, '2026-11-17');
  assert.match(costSentence(cost, NOV20), /Prices checked 17 Nov\.$/);
  assert.match(costSentence(cost, Date.parse('2027-03-01')), /Prices checked 17 Nov 2026, so they may have changed\.$/);
  const free = estimateCost(board, {});
  assert.equal(free.checked, '');
  assert.doesNotMatch(costSentence(free, NOV20), /checked/);
  const rows = pluginPrices('fal', Date.parse('2027-03-01'));
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.stale && r.confirmed && r.checked === '17 Nov 2026' && /^https:/.test(r.source)));
  assert.deepEqual(pluginPrices('openai', NOV20).map((r) => [r.name, r.text, r.confirmed, r.stale]), [['OpenAI images', 'Price not confirmed', false, false], ['GPT-4o mini', 'Price not confirmed', false, false]]);
  assert.deepEqual(pluginPrices('ollama'), []); assert.deepEqual(pluginPrices(''), []); assert.deepEqual(pluginPrices(undefined), []);
});

test('the oldest reading among the prices used is the one the total shows', () => {
  const board = { cast: [], scenes: [{ scene: '1', pictures: ['p.png'] }], shots: [{ id: '1.1', number: '1.1', scene: '1', lines: [], audio: [], duration: 5 }] };
  withList({ 'fal-wan3': entry() }, () => {
    assert.equal(estimateCost(board, { image: 'fal-nano-banana-pro', video: 'fal-wan3' }).checked, '2026-11-17');
    assert.equal(estimateCost(board, { video: 'fal-wan3' }).checked, '2026-11-19');
  });
});

test('the spending limit holds the same price the screen shows, and the total adds up the same amount', async () => {
  const board = { cast: [], scenes: [{ scene: '1', pictures: ['p.png'] }], shots: [{ id: '1.1', number: '1.1', scene: '1', start: 'a.png', end: 'b.png', lines: [], audio: [], duration: 5 }] };
  for (const id of Object.keys(FAL_MODELS)) {
    const profile = profileOf(id);
    assert.equal(heldUsd(id), jobUsd(profile), id);
    const amount = Number(/\$([\d.]+)/.exec(profile.price.text)[1]);
    assert.ok(Math.abs(heldUsd(id) - amount * (profile.price.per === 'second' ? 5 : 1)) < 1e-9, `${id}: held ${heldUsd(id)} and shown ${profile.price.text}`);
  }
  assert.ok(Math.abs(estimateCost(board, { video: 'fal-wan3' }).usd - heldUsd('fal-wan3')) < 1e-9, 'one clip in the total is one clip held');
  // a newer list: what is held follows it at once
  const held = [];
  const fetcher = async (url, options = {}) => {
    if (options.method === 'POST') return new Response(JSON.stringify({ request_id: 'r1', status_url: 'https://queue.fal.run/s', response_url: 'https://queue.fal.run/r' }));
    return new Response(JSON.stringify(String(url).endsWith('/s') ? { status: 'COMPLETED' } : { images: [{ url: 'https://v3.fal.media/out.png' }] }));
  };
  try {
    applyProfiles({ 'fal-nano-banana-pro': entry({ ...good(), usd: 0.2, per: 'image', text: '$0.20 a picture' }) }, NOV20);
    const jobs = falJobs({ picks: { image: 'fal-nano-banana-pro', video: '' }, fetcher, pollMs: 1, headers: async (url, usd) => { held.push(usd); return { Authorization: 'Key test' }; } });
    await jobs.picture({ prompt: 'a hill' });
    assert.deepEqual(held, [0.2]);
    assert.deepEqual(jobs.sent.map((s) => s.usd), [0.2]);
  } finally { applyProfiles(undefined); }
  assert.equal(heldUsd('fal-nano-banana-pro'), 0.15);
  // a model whose price is not confirmed still holds something, never nothing
  withList({}, () => { const p = profileOf('fal-wan3'); const keep = p.price; p.price = { ...keep, usd: null, per: '' }; try { assert.equal(heldUsd('fal-wan3'), FAL_MODELS['fal-wan3'].usd); } finally { p.price = keep; } });
});

test('a ready-made step in the list counts the same amount as its model\'s price', () => {
  const named = bundled.generators.filter((g) => g.profile);
  assert.deepEqual(named.map((g) => g.key).sort(), ['fal-nano-banana-21', 'fal-nano-banana-pro', 'fal-wan3', 'fal-wan3-ref']);
  for (const g of named) assert.ok(Math.abs(Number(g.config.estimateUsd) - jobUsd(profileOf(g.profile))) < 1e-9, `${g.key}: ${g.config.estimateUsd} and ${jobUsd(profileOf(g.profile))}`);
  for (const g of bundled.generators.filter((x) => x.config.estimateUsd)) assert.ok(g.profile, `${g.key} has an amount, so it names its price`);
});

test('a price under a fifth of the app\'s own is left out, so a slip in the list can\'t make the spending limit count almost nothing', () => {
  withList({ 'fal-wan3': entry({ ...good(), usd: 0.019, text: '$0.019 a second' }), 'fal-nano-banana-pro': entry({ ...good(), usd: 0.03, per: 'image', text: '$0.03 a picture' }) }, () => {
    assert.equal(profileOf('fal-wan3').price.usd, 0.1, 'under a fifth: left out');
    assert.equal(profileOf('fal-nano-banana-pro').price.usd, 0.03, 'a fifth or more: a real price cut is taken');
  });
});

test('the list in use always has the prices its steps name, whatever the newer list leaves out', async () => {
  const { effectiveCatalog, useProfiles, checkCatalog, jobUsd: listJobUsd } = list;
  const { profiles, ...noPrices } = bundled;
  // a newer list from before prices: the app's own prices stay
  const older = { ...noPrices, version: 9, generators: noPrices.generators.map(({ profile, ...g }) => g) };
  assert.doesNotThrow(() => checkCatalog(older));
  const first = effectiveCatalog(bundled, older, {});
  assert.deepEqual(first.profiles, bundled.profiles);
  // a newer list that retires one model and its step, while the app still has both
  const { 'fal-wan3-ref': gone, ...fewer } = bundled.profiles;
  const retired = { ...bundled, version: 9, profiles: fewer, generators: bundled.generators.filter((g) => g.key !== 'fal-wan3-ref') };
  assert.doesNotThrow(() => checkCatalog(retired));
  const second = effectiveCatalog(bundled, retired, {});
  assert.ok(second.profiles['fal-wan3-ref'], 'the app\'s own price fills the gap');
  // a step saved by an earlier Update that names a price neither list has: it keeps its amount and loses the name
  const applied = { fal: { plugin: bundled.plugins.fal, generators: [{ ...bundled.generators.find((g) => g.key === 'fal-wan3'), profile: 'fal-gone' }] } };
  const third = effectiveCatalog({ ...bundled, plugins: { ...bundled.plugins, fal: { ...bundled.plugins.fal, version: 0 } } }, bundled, applied);
  const kept = third.generators.find((g) => g.key === 'fal-wan3');
  assert.equal(kept.profile, undefined); assert.equal(kept.config.estimateUsd, '0.5');
  // a newer price reaches the step at once, though the plugin itself has not been updated
  const dearer = { ...bundled, version: 9, profiles: { ...bundled.profiles, 'fal-nano-banana-21': entry({ ...good(), usd: 0.09, per: 'image', text: '$0.09 a picture', checked: '2026-11-17' }), 'fal-wan3': entry({ ...good(), checked: '2026-11-17' }) } };
  const fourth = effectiveCatalog(bundled, dearer, {});
  assert.equal(fourth.generators.find((g) => g.key === 'fal-nano-banana-21').config.estimateUsd, '0.09');
  assert.equal(fourth.generators.find((g) => g.key === 'fal-wan3').config.estimateUsd, '0.6', 'five seconds at $0.12');
  assert.equal(bundled.generators.find((g) => g.key === 'fal-nano-banana-21').config.estimateUsd, '0.044', 'the app\'s own list is not changed in place');
  for (const p of MODEL_PROFILES) assert.equal(listJobUsd(p.price), jobUsd(p) === 0 ? 0 : jobUsd(p), `${p.id}: the two ways of counting one request agree`);
  // the main process hands the list in use to the models, and the spending limit follows
  try {
    assert.deepEqual((await useProfiles(fourth)).sort(), Object.keys(bundled.profiles).sort());
    assert.equal(heldUsd('fal-nano-banana-21'), 0.09); assert.equal(heldUsd('fal-wan3'), 0.6);
    applyCatalog(fourth);
    assert.equal(profileOf('fal-wan3').price.text, '$0.12 a second at 720p');
  } finally { applyCatalog(bundled); }
  assert.deepEqual(await useProfiles(undefined), []);
  assert.equal(heldUsd('fal-wan3'), 0.5);
});

test('the voice cost line takes Sarvam\'s rate and its day from the list', () => {
  assert.match(soundCostText('sarvam:bulbul:v3:shubh', '', 30), /Voice: about ₹1 \(₹3 per 1,000 characters, checked \d{1,2} [A-Z][a-z]{2}/);
  withList({ 'sarvam-bulbul-v3': { price: { usd: null, per: 'characters', text: '₹30 per 1,000 characters', checked: '2026-11-19', source: 'https://docs.sarvam.ai/api/getting-started/pricing' }, references: null, endFrame: null, longestClip: null, promptLimit: null } }, () => {
    assert.match(soundCostText('sarvam:bulbul:v3:shubh', '', 30), /Voice: about ₹13 \(₹30 per 1,000 characters, checked 19 Nov/);
  });
});

test('a step never counts a price the screens refuse: the list in use takes a newer price by the same three rules', () => {
  const { effectiveCatalog } = list;
  const step = (inUse) => inUse.generators.find((g) => g.key === 'fal-wan3').config.estimateUsd;
  const newer = (price) => ({ ...bundled, version: 9, profiles: { ...bundled.profiles, 'fal-wan3': entry(price) } });
  for (const [why, price] of Object.entries({
    'under a fifth of the app\'s own': { ...good(), usd: 0.001, text: '$0.001 a second', checked: '2026-11-18' },
    'dated ahead': { ...good(), usd: 0.3, text: '$0.30 a second', checked: '2027-06-01' },
    'read before the app\'s own': { ...good(), usd: 0.3, text: '$0.30 a second', checked: '2026-02-01' },
  })) {
    const inUse = effectiveCatalog(bundled, newer(price), {}, NOV20);
    assert.equal(step(inUse), '0.5', why);
    assert.deepEqual(inUse.profiles['fal-wan3'], bundled.profiles['fal-wan3'], why);
    withList(inUse.profiles, () => assert.equal(heldUsd('fal-wan3'), Number(step(inUse)), `${why}: the film and the step hold the same`));
  }
  const taken = effectiveCatalog(bundled, newer({ ...good(), checked: '2026-11-19' }), {}, NOV20);
  assert.equal(step(taken), '0.6');
  withList(taken.profiles, () => assert.equal(heldUsd('fal-wan3'), 0.6));
});

test('whatever is wrong with a newer list or a saved update, there is always a list in use', () => {
  const { listInUse } = list;
  const said = [];
  const fine = listInUse(bundled, bundled, () => ({}), (w) => said.push(w));
  assert.equal(fine.list, bundled); assert.equal(said.length, 0);
  // a saved update that is broken: the newer list is still used, without it
  const newer = { ...bundled, version: 9, updated: 'later' };
  const brokenSaved = listInUse(bundled, newer, () => ({ fal: { plugin: { name: 'fal', version: 99 }, generators: null } }), (w) => said.push(w));
  assert.equal(brokenSaved.list, newer); assert.equal(brokenSaved.inUse.updated, 'later'); assert.equal(said.length, 1);
  const unreadable = listInUse(bundled, newer, () => { throw new Error('cannot decrypt'); }, (w) => said.push(w));
  assert.equal(unreadable.inUse.updated, 'later');
  // a newer list that is itself broken: the one that came with the app
  for (const bad of [{ ...bundled, version: 9, profiles: { 'fal-wan3': null } }, { ...bundled, version: 9, generators: null }, null, 'x']) {
    const got = listInUse(bundled, bad, () => ({}), (w) => said.push(w));
    assert.equal(got.list, bundled); assert.equal(got.inUse.version, bundled.version); assert.ok(got.inUse.plugins.fal);
  }
});
