// #233 part 2: the weekly check reads price pages and file links, reports, and changes nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAGE_NAMES, amounts, checkFiles, checkPrices, comparePrice, moneyIn, namesAmount, pageWords, report } from '../tools/check-lists.mjs';
import { profileOf } from '../src/model-profiles.mjs';

const price = (text, note = '', source = 'https://fal.ai/wan') => ({ price: { usd: null, per: '', text, checked: '2026-11-17', source, note } });
const page = (body, status = 200) => async () => new Response(`<html><head><style>.a{color:red}</style><script>var p="$9.99"</script></head><body>${body}${'<p>filler words for a real page</p>'.repeat(20)}</body></html>`, { status });

test('the amounts a price names, and finding them on a page however it writes them', () => {
  assert.deepEqual(amounts({ text: '$0.10 a second at 720p', note: '$0.05 at 480p, $0.20 at 1080p' }), ['$0.10', '$0.05', '$0.20']);
  assert.deepEqual(amounts({ text: '₹10 in, ₹25 out, per million tokens' }), ['₹10', '₹25']);
  assert.deepEqual(amounts({ text: 'Price not confirmed' }), []);
  assert.deepEqual(amounts({ text: '₹3 per 1,000 characters' }), ['₹3']);
  const same = ['<b>$ 0.10</b> per second', '$0.100', '$0.1 a second', '0.10 USD', '&#x24;0.10', '&#36;0.10', '<span>$</span><span>0</span><span>.10</span>', '$0.10/second', 'US$0.10', 'only $0.10.'];
  for (const html of same) assert.equal(namesAmount(pageWords(`<p>${html}</p>`), '$0.10'), true, html);
  for (const html of ['$0.105', '$10.10', '$0.11', '$1.10', 'A$0.10', 'HK$0.10', '0.10', '€0.10', '$0.10k', '<script>"$0.10"</script>', '<style>a:after{content:"$0.10"}</style>']) assert.equal(namesAmount(pageWords(`<p>${html}</p>`), '$0.10'), false, html);
  for (const html of ['₹ 10', 'Rs. 10', 'Rs 10', 'INR 10', '&#x20B9;10', '&#8377;10', '₹10.00']) assert.equal(namesAmount(pageWords(`<td>${html}</td>`), '₹10'), true, html);
  for (const html of ['₹100', '₹1', '$10', '₹10.5', '₹10k']) assert.equal(namesAmount(pageWords(`<td>${html}</td>`), '₹10'), false, html);
  for (const html of ['$4 / MTok', '$4.00', '$4 per']) assert.equal(namesAmount(pageWords(html), '$4'), true, html);
  for (const html of ['$4k', '$4M', '$40', '$4.5', '$4,000', 'A$4']) assert.equal(namesAmount(pageWords(html), '$4'), false, html);
  assert.equal(namesAmount(pageWords('from $1,000 a month'), '$1000'), true);
  assert.equal(namesAmount('anything', 'nonsense'), false);
  assert.deepEqual(moneyIn('<td>5</td> $0.10 then 720'), [{ sign: '$', value: 0.1 }]);
  assert.equal(namesAmount(pageWords('<td>$0.10</td><td>720</td>'), '$0.10'), true, 'a number in the next cell is not joined on');
});

test('a price is the same, changed, unread, has no amount, or is in our own credits', () => {
  const p = price('$0.10 a second at 720p', '$0.05 at 480p, $0.20 at 1080p').price;
  assert.deepEqual(comparePrice(p, 'it costs $0.05 480p, $0.10 720p, or $0.20 1080p'), { state: 'same', missing: [], why: '' });
  assert.deepEqual(comparePrice(p, 'it costs $0.06 480p, $0.12 720p, or $0.20 1080p'), { state: 'changed', missing: ['$0.10', '$0.05'], why: '' });
  assert.deepEqual(comparePrice(p, 'it costs $0.10 720p'), { state: 'same', missing: ['$0.05', '$0.20'], why: '' }, 'only the main price decides; the note is reported');
  assert.equal(comparePrice(p, null).state, 'unread');
  const wall = comparePrice(p, 'Checking your browser before you continue. Please wait a moment while we make sure you are a person.');
  assert.equal(wall.state, 'unread', 'a page with no prices on it is not read as a change'); assert.match(wall.why, /no prices to a program/);
  assert.equal(comparePrice(price('Price not confirmed').price, 'anything $1').state, 'none');
  assert.equal(comparePrice({ ...price('$0.65 a 5-second clip in credits ($0.50 real price)').price, realUsd: 0.5 }, 'it costs $0.10 a second').state, 'ours');
});

test('on a page with several models, the price is looked for in this model\'s own row', () => {
  const opus = price('$4 in, $20 out, per million tokens').price;
  const O = PAGE_NAMES['claude-opus-5-5']; const row = (...cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
  const table = (opusRow) => pageWords(`<p>Get $20 of free credits.</p><table>${opusRow}${row('Sonnet 5.5', '$2 / MTok', '$10 / MTok')}${row('Opus 5.1', '$4 / MTok', '$20 / MTok')}${row('Haiku 5.5', '$4', '$8')}</table><h2>Batch</h2><table>${row('Opus 5.5', '$4', '$20')}</table>`);
  assert.equal(comparePrice(opus, table(row('Opus 5.5', '$4 / MTok', '$5', '$8', '$0.40', '$20 / MTok')), O).state, 'same', 'a row may hold cache prices between the two');
  assert.deepEqual(comparePrice(opus, table(row('Opus 5.5', '$3 / MTok', '$15 / MTok')), O), { state: 'changed', missing: ['$4', '$20'], why: '' }, 'the old price in the next row, the offer and the batch table are not taken for it');
  assert.deepEqual(comparePrice(opus, table(row('Opus 5.5', '$8 / MTok', '$40 / MTok')), O).state, 'changed', 'the first mention with a price decides, not a later table');
  assert.equal(comparePrice(opus, table(row('Opus 5.5', '$3', '$15'))).state, 'same', 'which is what happens without the name');
  assert.deepEqual(comparePrice(opus, table(row('Opus 5.5', '$4', '$25')), O).missing, ['$20']);
  // rows that hold one amount: the neighbour's is never read
  const eleven = price('$0.08 per 1,000 characters', 'Flash and Turbo voices are $0.04').price; const E = PAGE_NAMES['elevenlabs-multilingual-v2'];
  assert.equal(comparePrice(eleven, 'Multilingual v2 $0.10 | Flash v2.5 $0.05 | Turbo v2.5 $0.05 | Multilingual v1 $0.08', E).state, 'changed', 'no rows marked: the count of amounts stops it');
  assert.equal(comparePrice(eleven, 'v4 $0.08 Multilingual v2 $0.08 Price per 1K characters Flash $0.04', E).state, 'same');
  const bulbul = price('₹3 per 1,000 characters').price; const B = PAGE_NAMES['sarvam-bulbul-v3'];
  assert.equal(comparePrice(bulbul, 'Bulbul v3 ₹4 | Bulbul v2 ₹3', B).state, 'changed');
  const sarvam = price('₹10 in, ₹25 out, per million tokens').price; const S = PAGE_NAMES['sarvam-105b'];
  assert.equal(comparePrice(sarvam, pageWords(`<table>${row('Sarvam-105B', '₹12', '₹30')}${row('Sarvam-30B', '₹10', '₹25')}</table>`), S).state, 'changed');
  assert.equal(comparePrice(sarvam, pageWords(`<table>${row('Sarvam 105B Chat', '₹10', '₹0.25', '₹25')}</table>`), S).state, 'same');
  // a longer name that starts the same way is passed over
  const gemini = price('$1.25 in, $10 out, per million tokens').price; const G = PAGE_NAMES['gemini-2.5-pro'];
  assert.equal(comparePrice(gemini, pageWords('<h2>Gemini 2.5 Pro Preview TTS</h2><p>$1.25 and $10.00</p><h2>Gemini 2.5 Pro</h2><p>Input $2.00, $4.00. Output $12.00, $18.00</p>'), G).state, 'changed');
  assert.equal(comparePrice(gemini, pageWords('<h2>Gemini 2.5 Pro</h2><p>Input $1.25, prompts <= 200k tokens $2.50, prompts > 200k. Output $10.00 $15.00</p>'), G).state, 'same');
  // the name in a heading: its part ends at the next heading
  assert.equal(comparePrice(opus, pageWords('<h3>Opus 5.5</h3><p>Our best model.</p><p>$6 in, $30 out</p><h3>Opus 5.1</h3><p>$4 in, $20 out</p>'), O).state, 'changed');
  const renamed = comparePrice(opus, 'Opus 6 input $4 / MTok output $20 / MTok', O);
  assert.equal(renamed.state, 'unread'); assert.match(renamed.why, /no longer writes "Opus 5\.5" with a price after it/);
  assert.equal(comparePrice(opus, 'opus 5.5: $4.00 in, $20.00 out', O).state, 'same', 'the name is found whatever its letters\' case');
  for (const id of Object.keys(PAGE_NAMES)) assert.ok(profileOf(id), `${id} is a model the app knows`);
});

test('a number with letters or a footnote stuck to it is never read as a smaller amount', () => {
  for (const [html, amount] of [['$40per MTok', '$4'], ['$45each', '$4'], ['$40bn', '$4'], ['$4.5x', '$4'], ['$0.105s', '$0.10'], ['<span>$40</span><span>per MTok</span>', '$4'], ['$4<sup>1</sup>', '$41']]) assert.equal(namesAmount(pageWords(html), amount), false, `${html} is not ${amount}`);
  for (const [html, amount] of [['<span>$0.08</span><span>per 1K characters</span>', '$0.08'], ['<b>$4</b><small>per MTok</small>', '$4'], ['$4<sup>1</sup>', '$4'], ['<span>$</span><span>0</span><span>.10</span><span>/s</span>', '$0.10'], ['<span>$40</span><span>per MTok</span>', '$40']]) assert.equal(namesAmount(pageWords(html), amount), true, `${html} is ${amount}`);
});

test('our own list against pages that say what it says: nothing needs a look', async () => {
  const list = JSON.parse(readFileSync(new URL('../src/plugin-catalog.json', import.meta.url), 'utf8'));
  // each page: every model of that page with its name and its own amounts, as our list has them
  const bodies = {};
  for (const [id, entry] of Object.entries(list.profiles)) if (entry.price.realUsd === undefined) bodies[entry.price.source] = `${bodies[entry.price.source] || ''}<h2>${PAGE_NAMES[id]?.name || id}</h2><p>${amounts(entry.price).join(' and ') || 'Contact sales'}</p>${'<p>other words</p>'.repeat(30)}`;
  const fetcher = async (url) => new Response(`<html><body>${bodies[url]}</body></html>`);
  const rows = await checkPrices(list.profiles, { fetcher, now: Date.parse('2026-11-20') });
  assert.equal(rows.length, Object.keys(list.profiles).length);
  const states = Object.fromEntries(rows.map((r) => [r.id, r.state]));
  for (const id of ['flows-online-image', 'flows-online-video']) assert.equal(states[id], 'ours', id);
  for (const id of ['openai-image', 'gpt-4o-mini', 'seedance', 'replicate']) assert.equal(states[id], 'none', id);
  for (const r of rows.filter((x) => !['ours', 'none'].includes(x.state))) assert.deepEqual([r.id, r.state, r.missing], [r.id, 'same', []]);
  assert.equal(report({ prices: rows }).attention, 0);
  // and when Sarvam raises 105B while Bulbul stays, only 105B is named
  bodies['https://docs.sarvam.ai/api/getting-started/pricing'] = bodies['https://docs.sarvam.ai/api/getting-started/pricing'].replace('₹10 and ₹25', '₹12 and ₹30');
  const after = await checkPrices(list.profiles, { fetcher, now: Date.parse('2026-11-20') });
  assert.deepEqual(after.filter((r) => r.state === 'changed').map((r) => [r.id, r.missing]), [['sarvam-105b', ['₹10', '₹25']]]);
  assert.equal(after.find((r) => r.id === 'sarvam-bulbul-v3').state, 'same');
  assert.deepEqual((await checkPrices({ broken: {}, alsoBroken: null, fine: price('$1 a clip') }, { fetcher: async () => new Response(`<p>$1</p>${'<p>words here</p>'.repeat(30)}`) })).map((r) => r.id), ['fine'], 'an entry with no price is passed over, not a crash');
});

test('every price page is read once, and a page that fails is said, not guessed', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push([url, options.method || 'GET', Object.keys(options.headers)]);
    if (url.includes('wan')) return page('<p>$0.05 480p, $0.10 720p, or $0.20 1080p per second</p>')();
    if (url.includes('sarvam')) return page('<td>₹10</td><td>₹30</td>')();
    if (url.includes('blocked')) return page('', 403)();
    if (url.includes('wall')) return page('<p>Checking your browser</p>')();
    if (url.includes('empty')) return new Response('<html><body><div id="root"></div></body></html>');
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  };
  const rows = await checkPrices({
    a: price('$0.10 a second at 720p', '$0.05 at 480p, $0.20 at 1080p'), b: price('$0.05 a second at 480p'), c: price('₹10 in, ₹25 out, per million tokens', '', 'https://docs.sarvam.ai/p'),
    d: price('$0.15 a picture', '', 'https://blocked.example/p'), e: price('$1 a clip', '', 'https://empty.example/p'), f: price('$2 a clip', '', 'https://gone.example/p'), g: price('Price not confirmed', '', 'https://blocked.example/p'),
  }, { fetcher, now: Date.parse('2026-11-20') });
  assert.deepEqual(rows.map((r) => [r.id, r.state]), [['a', 'same'], ['b', 'same'], ['c', 'changed'], ['d', 'unread'], ['e', 'unread'], ['f', 'unread'], ['g', 'none']]);
  assert.deepEqual(rows[2].missing, ['₹25']);
  assert.match(rows[3].why, /answered 403/); assert.match(rows[4].why, /almost empty/); assert.match(rows[5].why, /ENOTFOUND/);
  assert.equal(calls.length, 5, 'one read for each page, not for each model');
  assert.equal((await checkPrices({ w: price('$3 a clip', '', 'https://wall.example/p') }, { fetcher }))[0].state, 'unread');
  assert.ok(calls.every(([, method, headers]) => method === 'GET' && !headers.some((h) => /auth|key/i.test(h))), 'only public reads, no key sent');
  assert.equal((await checkPrices({ a: price('$0.10 a second') }, { fetcher, now: Date.parse('2027-03-01') }))[0].stale, true);
});

test('a model file is the same, another size, or not reachable, and nothing is downloaded', async () => {
  const calls = [];
  const head = (status, headers = {}) => new Response(null, { status, headers });
  const fetcher = async (url, options) => {
    calls.push([options.method, url]);
    if (url.endsWith('/same.gguf')) return head(302, { 'x-linked-size': '100', location: 'https://cdn-lfs.hf.co/x' });
    if (url.endsWith('/bigger.gguf')) return head(302, { 'x-linked-size': '150', location: 'https://cdn-lfs.hf.co/x' });
    if (url.endsWith('/small.json')) return head(200, { 'content-length': '12' });
    if (url.endsWith('/hop.gguf')) return head(302, { location: 'https://cdn-lfs.hf.co/y' });
    if (url === 'https://cdn-lfs.hf.co/y') return head(200, { 'content-length': '77' });
    if (url.endsWith('/gone.gguf')) return head(404, { 'x-linked-size': '5' });
    if (url.endsWith('/gated.gguf')) return head(401);
    if (url.endsWith('/away.gguf')) return head(302, { location: 'https://evil.example/file', 'x-linked-size': '5' });
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
  };
  const f = (file, bytes) => ({ file, bytes, folder: 'unet', url: `https://huggingface.co/o/r/resolve/main/${file}` });
  const rows = await checkFiles([{ id: 'one', files: [f('same.gguf', 100), f('bigger.gguf', 100), f('small.json', 12), f('hop.gguf', 77)] }, { id: 'two', files: [f('same.gguf', 100), f('gone.gguf', 5), f('gated.gguf', 5), f('away.gguf', 5), f('down.gguf', 5)] }, { id: 'none' }, { id: 'three', files: [{ file: 'far.gguf', bytes: 5, folder: 'unet', url: 'https://evil.example/far.gguf' }] }], { fetcher });
  assert.deepEqual(rows.map((r) => [r.addon, r.file, r.state]), [['one', 'same.gguf', 'same'], ['one', 'bigger.gguf', 'changed'], ['one', 'small.json', 'same'], ['one', 'hop.gguf', 'same'], ['two', 'same.gguf', 'same'], ['two', 'gone.gguf', 'missing'], ['two', 'gated.gguf', 'missing'], ['two', 'away.gguf', 'missing'], ['two', 'down.gguf', 'missing'], ['three', 'far.gguf', 'missing']]);
  assert.match(rows[9].why, /not on a site Install allows/);
  assert.equal(rows[1].found, 150);
  assert.match(rows[5].why, /gone \(404\)/); assert.match(rows[6].why, /needs a sign-in/); assert.match(rows[7].why, /evil\.example, which Install would refuse/); assert.match(rows[8].why, /ECONNRESET/);
  assert.ok(calls.every(([method]) => method === 'HEAD'), 'only the size is asked for');
  assert.equal(calls.filter(([, url]) => url.endsWith('/same.gguf')).length, 1, 'a file two models share is asked once');
  assert.ok(!calls.some(([, url]) => url.includes('evil.example')), 'a link outside the allowed sites is never followed');
});

test('the report puts what needs a person first and says nothing was changed', () => {
  const quiet = report({ prices: [{ id: 'a', text: '$1', checked: '2026-11-17', source: 'https://x', state: 'same', missing: [], stale: false }], files: [{ addon: 'one', file: 'f', url: 'https://h', bytes: 1, found: 1, state: 'same', why: '' }], day: '2026-11-24' });
  assert.equal(quiet.attention, 0);
  assert.match(quiet.text, /^# List check, 2026-11-24\n\n\*\*Everything read is the same as our lists\.\*\*/);
  assert.match(quiet.text, /Nothing was changed or published/);
  assert.match(quiet.text, /It is a first look, not proof/);
  const loud = report({ day: '2026-11-24',
    prices: [{ id: 'a', text: '₹10 in, ₹25 out', checked: '2026-11-17', source: 'https://s', state: 'changed', missing: ['₹25'], stale: false }, { id: 'b', text: '$1', checked: '2026-09-01', source: 'https://t', state: 'unread', missing: [], why: 'the page answered 403', stale: true }, { id: 'c', text: 'Price not confirmed', checked: '2026-11-17', source: 'https://u', state: 'none', missing: [], stale: false }],
    files: [{ addon: 'one', file: 'f.gguf', url: 'https://h/f', bytes: 100, found: 150, state: 'changed', why: '' }, { addon: 'one', file: 'g.gguf', url: 'https://h/g', bytes: 5, found: null, state: 'missing', why: 'the file is gone (404)' }] });
  assert.equal(loud.attention, 4);
  assert.match(loud.text, /\*\*4 things need a look\.\*\*/);
  assert.match(loud.text, /May have changed: a\.\*\* Our list says "₹10 in, ₹25 out" \(checked 2026-11-17\)\. The page no longer shows ₹25 for it\./);
  assert.match(loud.text, /Could not be read: b\.\*\* The page answered 403\./);
  assert.match(loud.text, /Old reading: b\.\*\* Read more than 60 days ago/);
  assert.match(loud.text, /Another size: one, f\.gguf\.\*\* Our list says 100 bytes, the site says 150/);
  assert.match(loud.text, /Not reachable: one, g\.gguf\.\*\* The file is gone \(404\)\./);
  assert.equal(report({ prices: [], files: null }).attention, 0);
  // the headline never says all is the same above a line that asks for a look
  const soft = report({ prices: [{ id: 'n', text: '$1', checked: '2026-11-17', source: 'https://x', state: 'same', missing: ['$2'], stale: false }, { id: 'o', text: '$1', checked: '2026-09-01', source: 'https://x', state: 'same', missing: [], stale: true }, { id: 'c', text: '$0.65 in credits', checked: '2026-09-01', source: 'https://x', state: 'ours', missing: [], stale: false }] });
  assert.equal(soft.attention, 2); assert.doesNotMatch(soft.text, /Everything read is the same/);
  assert.match(soft.text, /Look at the note: n/); assert.match(soft.text, /Old reading: o/); assert.match(soft.text, /c: "\$0\.65 in credits" is in our own credits/);
});

test('the check never writes a list, signs or uploads', () => {
  const source = readFileSync(new URL('../tools/check-lists.mjs', import.meta.url), 'utf8');
  for (const never of ['plugin-catalog-private', 'SUPABASE_SECRET', 'createPrivateKey', 'crypto.sign', "method: 'POST'", "method: 'PUT'", 'child_process']) assert.ok(!source.includes(never), never);
  assert.equal((source.match(/writeFileSync\(/g) || []).length, 1, 'the only file it writes is the report asked for with --out');
});
