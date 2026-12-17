import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const { availableUpgrade, downloadUpgrade, isNewer, upgradeUrls } = createRequire(import.meta.url)('../electron/app-update.cjs');
const BODY = Buffer.from('installer'.repeat(500));
const sha = crypto.createHash('sha256').update(BODY).digest('hex');
const entry = (over = {}) => ({ version: '0.7.0', url: 'https://x.test/Flows.exe', sha256: sha, bytes: BODY.length, notes: 'New things.', ...over });
const serve = () => new Promise((resolve) => { const s = createServer((_q, r) => r.end(BODY)).listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${s.address().port}/f`, close: () => s.close() })); });
const dir = () => mkdtempSync(join(tmpdir(), 'upgrade-'));

test('versions compare as numbers', () => {
  assert.equal(isNewer('0.6.10', '0.6.9'), true);
  assert.equal(isNewer('0.6.9', '0.6.10'), false);
  assert.equal(isNewer('0.6.25', '0.6.25'), false);
  assert.equal(isNewer('1.0.0', '0.9.99'), true);
});

test('only a newer, complete and safe entry is offered', () => {
  assert.equal(availableUpgrade({ app: entry() }, '0.6.25').version, '0.7.0');
  assert.equal(availableUpgrade({ app: entry() }, '0.7.0'), null, 'already on it');
  assert.equal(availableUpgrade({ app: entry() }, '0.8.0'), null, 'never goes backwards');
  assert.equal(availableUpgrade({}, '0.6.25'), null);
  for (const bad of [{ url: 'http://x.test/a.exe' }, { url: 'nonsense' }, { sha256: 'short' }, { sha256: undefined }, { bytes: 0 }, { version: 'latest' }]) assert.equal(availableUpgrade({ app: entry(bad) }, '0.6.25'), null, JSON.stringify(bad));
});

test('a good download is kept and reports progress', async () => {
  const s = await serve(); const d = dir(); const seen = [];
  const file = await downloadUpgrade(entry({ url: s.url }), d, { onBytes: (b) => seen.push(b) });
  s.close();
  assert.deepEqual(readFileSync(file), BODY);
  assert.equal(seen.at(-1), BODY.length);
});

test('a changed, short or oversized download is removed and never offered to run', async () => {
  for (const bad of [{ sha256: 'a'.repeat(64) }, { bytes: BODY.length + 5 }, { bytes: BODY.length - 5 }]) {
    const s = await serve(); const d = dir();
    await assert.rejects(downloadUpgrade(entry({ url: s.url, ...bad }), d), /safety check|larger/);
    s.close();
    assert.deepEqual(readdirSync(d), []);
  }
});

test('a refused or stopped download leaves nothing behind', async () => {
  const d = dir();
  await assert.rejects(downloadUpgrade(entry(), d, { fetcher: async () => new Response('', { status: 404 }) }), /could not be downloaded/);
  const s = await serve(); const stop = new AbortController(); stop.abort();
  await assert.rejects(downloadUpgrade(entry({ url: s.url }), d, { signal: stop.signal, fetcher: (url) => fetch(url) }));
  s.close();
  assert.equal(existsSync(join(d, 'Flows-0.7.0-setup.exe')), false);
  assert.deepEqual(readdirSync(d), []);
});

test('an installer split into pieces (for a host with a file size limit) is joined and checked as one', async () => {
  const pieces = [BODY.subarray(0, 1000), BODY.subarray(1000, 3000), BODY.subarray(3000)];
  const s = await new Promise((resolve) => { const srv = createServer((q, r) => r.end(pieces[Number(q.url.slice(1))])).listen(0, '127.0.0.1', () => resolve({ base: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() })); });
  const offer = availableUpgrade({ app: entry({ url: undefined, parts: ['https://x.test/0', 'https://x.test/1', 'https://x.test/2'] }) }, '0.6.25');
  assert.deepEqual(offer.urls, ['https://x.test/0', 'https://x.test/1', 'https://x.test/2']);
  const local = { ...offer, urls: [0, 1, 2].map((i) => `${s.base}/${i}`) };
  assert.deepEqual(readFileSync(await downloadUpgrade(local, dir())), BODY);
  const d = dir();
  await assert.rejects(downloadUpgrade({ ...local, urls: [local.urls[0], local.urls[2], local.urls[1]] }, d), /safety check/, 'pieces out of order fail the check');
  s.close();
  assert.deepEqual(readdirSync(d), []);
  assert.equal(upgradeUrls({ parts: ['https://x.test/0', 'http://x.test/1'] }), null, 'every piece must be https');
});
