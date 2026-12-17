// The weekly check of what other companies can change (#233): every price page in the plugin list and every model file
// link and size in the model list. It only reads public pages and asks each file link for its size. It calls no paid
// API, needs no key, downloads no model and publishes nothing: it prints a report, and a person decides what to change.
// It is a first look, not proof. Finding amounts in a web page is a rule of thumb (see "Known and left" in docs/history.md),
// so the 60-day "may have changed" in Studio stays the backstop, and a person reads the page before any price is edited.
//   node tools/check-lists.mjs                 print the report
//   node tools/check-lists.mjs --out report.md also save it
//   node tools/check-lists.mjs --prices        only the prices      --files   only the model files
//   add --strict to end with code 2 when something needs a look (for a scheduler)
// Run it where the internet is open (the cloud workspace blocks most of these sites).
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ADDONS, downloadHopOk } from '../src/model-addons.mjs';
import { priceStale } from '../src/model-profiles.mjs';

const PAGE_BYTES = 3 * 1024 * 1024;
const AGENT = 'AnythingO-Studio-list-check';

// Where a company puts several models on one price page, the name written there beside this model's price. The amount
// is looked for just after that name, so another model's "$4" is not taken for this one's. Pages with one model need none.
// `amounts` is how many amounts that model's own row holds at most, so the next row's are not read as its own; `not` leaves out
// a longer name that starts the same way.
export const PAGE_NAMES = {
  'claude-opus-5-5': { name: 'Opus 5.5', amounts: 5 }, 'gemini-2.5-pro': { name: '2.5 Pro', amounts: 4, not: /^\s*(preview|tts|flash)/i },
  'sarvam-105b': { name: '105B', amounts: 3 }, 'sarvam-bulbul-v3': { name: 'Bulbul v3', amounts: 1 }, 'elevenlabs-multilingual-v2': { name: 'Multilingual v2', amounts: 1 },
};
const NEAR = 600; // how many characters after the name its price may be
const ROW_END = '␞'; // put where a table row ends or a heading begins, so a model's part stops there

/** The amounts a price names, as written: ["$0.10", "$0.05", "₹25"]. From its words and its note. */
export function amounts(price) {
  return [...new Set(`${price?.text || ''} ${price?.note || ''}`.match(/[$₹€£]\s?\d[\d,]*(?:\.\d+)?/g) || [])].map((a) => a.replace(/\s/g, ''));
}

const entity = (text) => text.replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&nbsp;/g, ' ').replace(/&dollar;/g, '$').replace(/&amp;/g, '&');
/** A page as plain words: no scripts or styles, tags gone, and money written one way ("$0.10" for "$ 0.10", "0.10 USD"; "₹10" for "Rs. 10"). */
export function pageWords(html) {
  return entity(String(html).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/(?<=[$₹€£\d.,])(?:<\/?(?:span|b|i|em|strong|small)\b[^>]*>)+(?=[\d.,])/gi, '') // "$" and "0.10" in separate spans are one amount; a unit or footnote beside it is not joined on
    .replace(/<\/tr\s*>|<h[1-6]\b[^>]*>/gi, ` ${ROW_END} `).replace(/<[^>]+>/g, ' '))
    .replace(/\b(?:Rs\.?|INR)\s?(?=\d)/g, '₹').replace(/(\d[\d,]*(?:\.\d+)?)\s?USD\b/g, '$$$1').replace(/([$₹€£])\s+(?=\d)/g, '$1').replace(/\s+/g, ' ');
}

/** Every amount of money in some words, as { sign, value }. "$4k", "$4M" and another country's dollars ("A$4", "HK$4") are left out; "US$4" counts. */
export function moneyIn(words) {
  const found = [];
  for (const m of String(words).matchAll(/([A-Za-z]{0,3})([$₹€£])(\d[\d,]*(?:\.\d+)?)([kKmMbB]?)(?![A-Za-z0-9]|[.,]\d)/g)) {
    if ((m[1] && m[1].toUpperCase() !== 'US' && m[2] === '$') || m[4]) continue;
    const value = Number(m[3].replace(/,/g, ''));
    if (Number.isFinite(value)) found.push({ sign: m[2], value });
  }
  return found;
}
/** True when the words name this amount, by its value: "$0.10" is "$0.100" and "$0.1", never "$0.105" or "$10.10". */
export function namesAmount(words, amount) {
  const [want] = moneyIn(amount);
  return !!want && moneyIn(words).some((m) => m.sign === want.sign && Math.abs(m.value - want.value) < 1e-9);
}

/**
 * The part of a page that holds this model's price: after the first place the page writes its name and an amount follows,
 * as far as the end of that table row or the next heading, and no further than the row's own count of amounts.
 * null when no name is asked for (a page with one model); '' when the name, or any amount after it, is not there.
 */
function nearName(words, rule) {
  if (!rule) return null;
  const low = words.toLowerCase(); const find = rule.name.toLowerCase();
  for (let at = low.indexOf(find); at !== -1; at = low.indexOf(find, at + 1)) {
    let part = words.slice(at + find.length, at + find.length + NEAR);
    if (rule.not?.test(part)) continue;
    if (part.includes(ROW_END)) part = part.slice(0, part.indexOf(ROW_END));
    const money = [...part.matchAll(/[$₹€£]\d/g)];
    if (!money.length) continue;
    return money.length > rule.amounts ? part.slice(0, money[rule.amounts].index) : part;
  }
  return '';
}

/**
 * One model's price against its page: { state, missing, why }. state: 'same', 'changed' (the main price is not where it
 * was), 'unread' (the page, or the model on it, could not be read), 'none' (our list has no amount), 'ours' (a price in our
 * own credits, which no company page shows). Only the main price decides; an amount from the note that is gone is in `missing`.
 */
export function comparePrice(price, words, rule = null) {
  if (price.realUsd !== undefined) return { state: 'ours', missing: [], why: '' };
  const want = amounts({ text: price.text });
  if (!want.length) return { state: 'none', missing: [], why: '' };
  if (words === null) return { state: 'unread', missing: [], why: '' };
  if (!moneyIn(words).length) return { state: 'unread', missing: [], why: 'the page shows no prices to a program (it may need a browser)' };
  const part = nearName(words, rule);
  if (part === '') return { state: 'unread', missing: [], why: `the page no longer writes "${rule.name}" with a price after it, so this model's price could not be found` };
  // With a name, the main price must be in that model's own part; the note is looked for anywhere on the page.
  const mainGone = want.filter((a) => !namesAmount(part ?? words, a));
  const noteGone = amounts(price).filter((a) => !want.includes(a) && !namesAmount(words, a));
  const changed = mainGone.length > 0;
  return { state: changed ? 'changed' : 'same', missing: [...mainGone, ...noteGone], why: '' };
}

async function readPage(url, fetcher) {
  try {
    const res = await fetcher(url, { headers: { 'User-Agent': AGENT, Accept: 'text/html' }, signal: AbortSignal.timeout(30000), redirect: 'follow' });
    if (!res.ok) return { words: null, why: `the page answered ${res.status}` };
    const text = (await res.text()).slice(0, PAGE_BYTES);
    const words = pageWords(text);
    return words.replace(/\s/g, '').length < 200 ? { words: null, why: 'the page came back almost empty (it may need a browser)' } : { words };
  } catch (error) { return { words: null, why: error.name === 'TimeoutError' ? 'the page took too long' : `the page could not be reached (${error.cause?.code || error.message})` }; }
}

/** Every price in the list against its page. Each page is read once. Rows: { id, text, checked, source, state, missing, why, stale }. */
export async function checkPrices(profiles, { fetcher = fetch, now = Date.now(), names = PAGE_NAMES } = {}) {
  const pages = new Map();
  const listed = Object.entries(profiles || {}).filter(([, entry]) => entry?.price && typeof entry.price.text === 'string');
  for (const [, entry] of listed) if (entry.price.source && entry.price.realUsd === undefined && !pages.has(entry.price.source)) pages.set(entry.price.source, null);
  await Promise.all([...pages.keys()].map(async (url) => pages.set(url, await readPage(url, fetcher))));
  return listed.map(([id, entry]) => {
    const page = pages.get(entry.price.source) || { words: null, why: 'no price page was read' };
    const { state, missing, why } = comparePrice(entry.price, page.words, names[id]);
    return { id, text: entry.price.text, checked: entry.price.checked, source: entry.price.source, state, missing, why: why || page.why || '', stale: state !== 'none' && state !== 'ours' && priceStale(entry.price, now) };
  });
}

/** Asks a file link for its size without downloading it, following the site's own redirects by hand (the same rule as Install). */
async function fileSize(url, fetcher) {
  let at = url;
  if (!downloadHopOk(at)) return { why: 'the link is not on a site Install allows' };
  for (let hop = 0; hop < 6; hop += 1) {
    const res = await fetcher(at, { method: 'HEAD', redirect: 'manual', headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(30000) });
    const linked = res.status < 400 ? Number(res.headers.get('x-linked-size')) : 0; // Hugging Face gives the real size on its first answer
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) return { why: 'the site sent it on with no address' };
      at = new URL(next, at).href;
      if (!downloadHopOk(at)) return { why: `the site sends it on to ${new URL(at).hostname}, which Install would refuse` };
      if (linked > 0) return { bytes: linked };
      continue;
    }
    if (linked > 0) return { bytes: linked };
    if (!res.ok) return { why: res.status === 404 ? 'the file is gone (404)' : res.status === 401 || res.status === 403 ? `the file now needs a sign-in (${res.status})` : `the site answered ${res.status}` };
    const bytes = Number(res.headers.get('content-length'));
    return bytes > 0 ? { bytes } : { why: 'the site did not say how big the file is' };
  }
  return { why: 'the site sent it on too many times' };
}

/** Every file of every model against its link. Rows: { addon, file, url, bytes, state: 'same' | 'changed' | 'missing', found, why }. A link used by two models is asked once. */
export async function checkFiles(addons = ADDONS, { fetcher = fetch } = {}) {
  const asked = new Map();
  const rows = [];
  for (const addon of addons) for (const entry of addon.files || []) {
    if (!asked.has(entry.url)) asked.set(entry.url, await fileSize(entry.url, fetcher).catch((error) => ({ why: `the link could not be reached (${error.cause?.code || error.message})` })));
    const got = asked.get(entry.url);
    rows.push({ addon: addon.id, file: entry.file, url: entry.url, bytes: entry.bytes, found: got.bytes ?? null, why: got.why || '', state: got.bytes === undefined ? 'missing' : got.bytes === entry.bytes ? 'same' : 'changed' });
  }
  return rows;
}

const cap = (words) => (words ? words[0].toUpperCase() + words.slice(1) : '');
const count = (rows, state) => rows.filter((r) => r.state === state).length;
/** The report in plain words, with what needs a person first. */
export function report({ prices = null, files = null, day = new Date().toISOString().slice(0, 10) } = {}) {
  const out = [`# List check, ${day}`, '', 'Nothing was changed or published. A person reads the page before any price is changed.', ''];
  let attention = 0;
  if (prices) {
    const changed = prices.filter((r) => r.state === 'changed'); const unread = prices.filter((r) => r.state === 'unread');
    const notes = prices.filter((r) => r.state === 'same' && r.missing.length); const stale = prices.filter((r) => r.stale);
    attention += changed.length + unread.length + notes.length + stale.filter((r) => r.state === 'same' && !r.missing.length).length;
    out.push('## Prices', '', '"The same" means the amounts in our list are still written on the page, beside the model\'s name where a page holds several models. It is a first look, not proof: a page can keep an old amount in a sentence or in another model\'s line. Studio also asks for a fresh reading of every price after 60 days.', '');
    out.push(`${count(prices, 'same')} the same, ${changed.length} may have changed, ${unread.length} could not be read, ${count(prices, 'none')} with no amount in our list, ${count(prices, 'ours')} in our own credits.`, '');
    for (const r of changed) out.push(`- **May have changed: ${r.id}.** Our list says "${r.text}" (checked ${r.checked}). The page no longer shows ${r.missing.join(', ')} for it. ${r.source}`);
    for (const r of unread) out.push(`- **Could not be read: ${r.id}.** ${cap(r.why)}. Our list says "${r.text}" (checked ${r.checked}). ${r.source}`);
    for (const r of notes) out.push(`- **Look at the note: ${r.id}.** The main price is the same, but the page no longer shows ${r.missing.join(', ')} from its note. ${r.source}`);
    for (const r of stale) out.push(`- **Old reading: ${r.id}.** Read more than 60 days ago (${r.checked}), so Studio says it may have changed. Read the page and set the date. ${r.source}`);
    for (const r of prices.filter((x) => x.state === 'none')) out.push(`- ${r.id}: still "${r.text}". ${r.source}`);
    for (const r of prices.filter((x) => x.state === 'ours')) out.push(`- ${r.id}: "${r.text}" is in our own credits, so no company page shows it. Its real price follows the model it is made with.`);
    out.push('');
  }
  if (files) {
    const changed = files.filter((r) => r.state === 'changed'); const missing = files.filter((r) => r.state === 'missing');
    attention += changed.length + missing.length;
    out.push('## Model files', '', `${count(files, 'same')} the same, ${changed.length} with another size, ${missing.length} not reachable.`, '');
    for (const r of changed) out.push(`- **Another size: ${r.addon}, ${r.file}.** Our list says ${r.bytes} bytes, the site says ${r.found}. The file was replaced, so its size and fingerprint in the list need reading again. ${r.url}`);
    for (const r of missing) out.push(`- **Not reachable: ${r.addon}, ${r.file}.** ${cap(r.why)}. ${r.url}`);
    out.push('');
  }
  out.splice(2, 0, attention ? `**${attention} ${attention === 1 ? 'thing needs' : 'things need'} a look.**` : '**Everything read is the same as our lists.**', '');
  return { text: out.join('\n'), attention };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const args = process.argv.slice(2);
  const only = args.includes('--prices') ? 'prices' : args.includes('--files') ? 'files' : '';
  const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : '';
  const list = JSON.parse(readFileSync(new URL('../src/plugin-catalog.json', import.meta.url), 'utf8'));
  const result = report({ prices: only === 'files' ? null : await checkPrices(list.profiles), files: only === 'prices' ? null : await checkFiles() });
  console.log(result.text);
  if (out) writeFileSync(out, result.text);
  if (args.includes('--strict') && result.attention) process.exitCode = 2; // for a scheduler: 2 means something needs a look
}
