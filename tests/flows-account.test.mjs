import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const { createFlowsAccount, pkcePair } = createRequire(import.meta.url)('../electron/flows-account.cjs');
const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() };
const config = { supabaseUrl: 'https://db.test', publishableKey: 'pub', api: 'https://api.test', jobs: true };
const tokens = (extra = {}) => ({ access_token: 'A1', refresh_token: 'R1', expires_in: 3600, user: { email: 'a@b.c' }, ...extra });
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });
const make = ({ opened = () => {}, fetcher = async () => answer(tokens()), waitMs = 5000, cfg = config, dir = mkdtempSync(join(tmpdir(), 'acct-')) } = {}) => ({ dir, account: createFlowsAccount({ directory: dir, safeStorage, config: cfg, fetcher, waitMs, openBrowser: opened }) });

test('the code challenge matches its verifier', () => {
  const { verifier, challenge } = pkcePair();
  assert.equal(crypto.createHash('sha256').update(verifier).digest('base64url'), challenge);
  assert.notEqual(pkcePair().verifier, verifier);
});

test('with no settings, accounts are simply closed', async () => {
  const { account } = make({ cfg: {} });
  assert.equal(account.configured(), false);
  assert.deepEqual(await account.status(), { open: false, signedIn: false });
  await assert.rejects(account.signIn(), /not open yet/);
});

test('signing in opens the browser, takes the code once, and saves it encrypted', async () => {
  let asked;
  const fetcher = async (url, options) => { asked = { url, body: JSON.parse(options.body) }; return answer(tokens()); };
  const opened = async (url) => {
    const start = new URL(url);
    assert.equal(start.origin, 'https://db.test');
    assert.equal(start.searchParams.get('provider'), 'google');
    assert.equal(start.searchParams.get('code_challenge_method'), 's256');
    const back = new URL(start.searchParams.get('redirect_to'));
    assert.equal(back.hostname, '127.0.0.1');
    assert.equal((await fetch(`http://127.0.0.1:${back.port}/wrong-path?code=evil`)).status, 404, 'a guess at the address is refused');
    const page = await fetch(`${back}?code=the-code`);
    assert.match(await page.text(), /signed in/);
  };
  const { account, dir } = make({ opened, fetcher });
  assert.deepEqual(await account.signIn(), { email: 'a@b.c' });
  assert.match(asked.url, /grant_type=pkce$/);
  assert.equal(asked.body.auth_code, 'the-code');
  assert.ok(asked.body.code_verifier.length > 20);
  assert.ok(!readFileSync(join(dir, 'flows-account.bin'), 'latin1').includes('A1"'), 'not stored as plain text');
  assert.equal((await account.session()).access, 'A1');
  await account.signOut();
  assert.equal(existsSync(join(dir, 'flows-account.bin')), false);
  assert.equal(await account.session(), null);
});

test('cancelling, a failed exchange and taking too long all end plainly', async () => {
  const back = (u) => new URL(u).searchParams.get('redirect_to');
  await assert.rejects(make({ opened: async (u) => { await fetch(back(u)); } }).account.signIn(), /cancelled/);
  await assert.rejects(make({ opened: async (u) => { await fetch(`${back(u)}?code=x`); }, fetcher: async () => answer({}, 400) }).account.signIn(), /did not finish/);
  await assert.rejects(make({ waitMs: 30 }).account.signIn(), /too long/);
  await assert.rejects(make({ opened: async () => { throw new Error('No browser'); } }).account.signIn(), /No browser/);
});

test('an expiring sign-in refreshes, and a dead one asks to sign in again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acct-'));
  const first = make({ dir, opened: async (u) => { await fetch(`${new URL(u).searchParams.get('redirect_to')}?code=c`); }, fetcher: async () => answer(tokens({ expires_in: 1 })) });
  await first.account.signIn();
  let grant = '';
  const later = make({ dir, fetcher: async (url) => { grant = url; return answer(tokens({ access_token: 'A2', refresh_token: 'R2' })); } });
  assert.equal((await later.account.session()).access, 'A2');
  assert.match(grant, /refresh_token/);
  const dead = make({ dir: mkdtempSync(join(tmpdir(), 'acct-')) });
  assert.equal(await dead.account.session(), null);
});

test('status shows the balance, and still says who is signed in when offline', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acct-'));
  await make({ dir, opened: async (u) => { await fetch(`${new URL(u).searchParams.get('redirect_to')}?code=c`); } }).account.signIn();
  const online = make({ dir, fetcher: async (url, options) => { assert.equal(url, 'https://api.test/flows/me'); assert.equal(options.headers.Authorization, 'Bearer A1'); return answer({ email: 'a@b.c', balance: 2.5, jobs: [] }); } });
  assert.equal((await online.account.status()).balance, 2.5);
  const offline = make({ dir, fetcher: async () => { throw new Error('offline'); } });
  assert.deepEqual(await offline.account.status(), { open: true, jobs: true, signedIn: true, email: 'a@b.c', balance: null });
  const shut = make({ dir, cfg: { ...config, jobs: false }, fetcher: async () => { throw new Error('the backend must not be called while jobs are shut'); } });
  assert.deepEqual(await shut.account.status(), { open: true, jobs: false, signedIn: true, email: 'a@b.c', balance: null });
});

test('buying opens only a Razorpay page, and only when signed in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acct-'));
  const opened = [];
  await assert.rejects(make({ dir }).account.buy('small'), /sign in again/);
  await make({ dir, opened: async (u) => { await fetch(`${new URL(u).searchParams.get('redirect_to')}?code=c`); } }).account.signIn();
  const good = make({ dir, opened: async (u) => { opened.push(u); }, fetcher: async (url, options) => { assert.equal(url, 'https://api.test/flows/payment-links'); assert.deepEqual(JSON.parse(options.body), { pack: 'small' }); return answer({ url: 'https://rzp.io/i/abc' }, 201); } });
  assert.deepEqual(await good.account.buy('small'), { opened: true });
  assert.deepEqual(opened, ['https://rzp.io/i/abc']);
  for (const url of ['https://evil.test/pay', 'http://rzp.io/x', 'https://rzp.io.evil.test/x']) await assert.rejects(make({ dir, opened: async (u) => { opened.push(u); }, fetcher: async () => answer({ url }, 201) }).account.buy('small'), /could not be opened/);
  assert.equal(opened.length, 1, 'nothing else was opened');
  await assert.rejects(make({ dir, fetcher: async () => answer({ error: 'Buying credits is not open yet.' }, 503) }).account.buy('small'), /not open yet/);
});

test('with a broker, sign-in starts at our own site and the code is exchanged there', async () => {
  const seen = [];
  const dir = mkdtempSync(join(tmpdir(), 'acct-'));
  const opened = async (url) => {
    const start = new URL(url);
    assert.equal(start.origin, 'https://accounts.test');
    assert.equal(start.pathname, '/auth/desktop/start');
    assert.equal(start.searchParams.get('challenge').length, 43);
    assert.match(start.searchParams.get('return'), /^http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_-]{16,64}$/, 'the backend accepts this return address');
    assert.ok(!url.includes('db.test'), 'the Supabase address is not in the link');
    await fetch(`${start.searchParams.get('return')}?code=sealed`);
  };
  const fetcher = async (url, options) => { seen.push([url, JSON.parse(options.body)]); return answer({ access_token: 'A9', refresh_token: 'R9', expires_in: 3600, user: { email: 'x@y.z' } }); };
  const { account } = make({ dir, opened, fetcher, cfg: { ...config, broker: 'https://accounts.test' } });
  assert.deepEqual(await account.signIn(), { email: 'x@y.z' });
  assert.equal(seen[0][0], 'https://accounts.test/auth/desktop/exchange');
  assert.equal(seen[0][1].code, 'sealed');
  assert.ok(seen[0][1].verifier.length >= 43);
  assert.equal((await account.session()).access, 'A9');
  const refused = make({ dir: mkdtempSync(join(tmpdir(), 'acct-')), opened, fetcher: async () => answer({ error: 'x' }, 400), cfg: { ...config, broker: 'https://accounts.test' } });
  await assert.rejects(refused.account.signIn(), /did not finish/);
});
