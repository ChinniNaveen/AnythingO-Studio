// #227: the model list from online is used only when it is signed by us, in the right form and newer than the saved
// one. Downloads follow redirects by hand, only to the site's own file servers, and a file is checked against its
// SHA-256 before it takes its name.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadModelList, refreshModelList, MODEL_LIST_URL } from '../electron/model-list.mjs';
import { downloadFile } from '../electron/model-install.mjs';

const TEST_LIST_URL = 'https://catalog.example.invalid/model-addons.json';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' });
const sign = (text, key = privateKey) => crypto.sign(null, Buffer.from(text), key).toString('base64');
const SHA = 'cd'.repeat(32);
const addon = (id) => ({ id, name: `Model ${id}`, job: 'video', does: 'Short videos', makes: ['video'], licence: 'Apache 2.0', page: 'https://huggingface.co/a/b', tested: null,
  needs: { systems: ['win32'], cards: ['nvidia'], gpuFloorGb: 6, ramGb: 16 }, files: [{ file: 'm.gguf', folder: 'unet', bytes: 10, sha256: SHA, url: 'https://huggingface.co/a/b/resolve/main/m.gguf' }] });
const listText = (version, ...ids) => JSON.stringify({ format: 1, version, addons: ids.map(addon) });
const files = async () => { const dir = await mkdtemp(join(tmpdir(), 'model-list-')); return { list: join(dir, 'model-addons.json'), sig: join(dir, 'model-addons.sig') }; };
const net = (text, signature, ok = true) => async (url) => ({ ok, text: async () => (String(url).endsWith('.sig') ? signature : text) });

test('OSS build disables remote MODEL_LIST_URL by default unless env-configured', async () => {
  assert.equal(MODEL_LIST_URL, '');
  const f = await files();
  assert.deepEqual(await refreshModelList(f, { publicKey: pub }), { version: 0, addons: [], refused: [], updated: false });
});

test('with nothing saved and nothing online, there are no extra models and nothing fails', async () => {
  const f = await files();
  assert.deepEqual(await loadModelList(f, { publicKey: pub }), { version: 0, addons: [], refused: [] });
  const got = await refreshModelList(f, { url: TEST_LIST_URL, publicKey: pub, fetcher: net('', '', false) });
  assert.equal(got.updated, false);
  assert.deepEqual(got.addons, []);
  const offline = await refreshModelList(f, { url: TEST_LIST_URL, publicKey: pub, fetcher: async () => { throw new Error('no network'); } });
  assert.equal(offline.updated, false);
  assert.equal(offline.problem, 'no network');
});

test('a signed list is saved and read back; an older or equal one does not replace it', async () => {
  const f = await files();
  const text = listText(2, 'one', 'two');
  const got = await refreshModelList(f, { url: TEST_LIST_URL, publicKey: pub, fetcher: net(text, sign(text)) });
  assert.equal(got.updated, true);
  assert.deepEqual(got.addons.map((a) => a.id), ['one', 'two']);
  assert.deepEqual((await loadModelList(f, { publicKey: pub })).addons.map((a) => a.id), ['one', 'two']);
  const older = listText(1, 'old');
  const again = await refreshModelList(f, { url: TEST_LIST_URL, publicKey: pub, fetcher: net(older, sign(older)) });
  assert.equal(again.updated, false);
  assert.deepEqual(again.addons.map((a) => a.id), ['one', 'two'], 'an old list cannot undo a newer one');
});

test('a list with a bad signature is ignored, online and on disk, and the saved list stays', async () => {
  const f = await files();
  const good = listText(2, 'one');
  await refreshModelList(f, { url: TEST_LIST_URL, publicKey: pub, fetcher: net(good, sign(good)) });
  const other = crypto.generateKeyPairSync('ed25519').privateKey;
  const forged = listText(9, 'evil');
  const got = await refreshModelList(f, { url: TEST_LIST_URL, publicKey: pub, fetcher: net(forged, sign(forged, other)) });
  assert.equal(got.updated, false);
  assert.match(got.problem, /not signed by us/);
  assert.deepEqual(got.addons.map((a) => a.id), ['one']);
  assert.equal(await readFile(f.list, 'utf8'), good, 'the forged list was never written');
  // Someone edits the saved file by hand: its signature no longer fits, so it gives nothing.
  await writeFile(f.list, forged);
  assert.deepEqual((await loadModelList(f, { publicKey: pub })).addons, []);
});

test('a signed list in the wrong form is ignored', async () => {
  const f = await files();
  const bad = JSON.stringify({ format: 7, version: 5, addons: [] });
  const got = await refreshModelList(f, { url: TEST_LIST_URL, publicKey: pub, fetcher: net(bad, sign(bad)) });
  assert.equal(got.updated, false);
  assert.match(got.problem, /wrong form/);
  await assert.rejects(stat(f.list));
});

// Downloads: a small site that sends the request on, the way a model site sends a file to its file servers.
const BODY = Buffer.from('fingerprint me '.repeat(500));
const BODY_SHA = crypto.createHash('sha256').update(BODY).digest('hex');
const site = (hops) => new Promise((resolve) => {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push([req.url, req.headers.range || '']);
    const to = hops[req.url];
    if (to) { res.writeHead(302, { location: to }); res.end(); return; }
    const range = /bytes=(\d+)-/.exec(req.headers.range || '');
    if (range) { res.writeHead(206); res.end(BODY.subarray(Number(range[1]))); return; }
    res.writeHead(200); res.end(BODY);
  }).listen(0, '127.0.0.1', () => resolve({ base: `http://127.0.0.1:${server.address().port}`, seen, close: () => server.close() }));
});
const local = (url) => new URL(url).hostname === '127.0.0.1';

test('a download follows the site to its file server, and the resume header goes with every hop', async () => {
  const s = await site({ '/start': '/hop', '/hop': '/file' }); const dir = await mkdtemp(join(tmpdir(), 'hops-')); const target = join(dir, 'm.gguf');
  await writeFile(`${target}.part`, BODY.subarray(0, 100));
  await downloadFile({ url: `${s.base}/start`, file: 'm.gguf', bytes: BODY.length, sha256: BODY_SHA }, target, { hopOk: local });
  s.close();
  assert.deepEqual(await readFile(target), BODY);
  assert.deepEqual(s.seen, [['/start', 'bytes=100-'], ['/hop', 'bytes=100-'], ['/file', 'bytes=100-']]);
});

test('a download sent to another site is stopped, and nothing is written under the file name', async () => {
  const s = await site({ '/start': 'https://example.com/file' }); const dir = await mkdtemp(join(tmpdir(), 'hops-')); const target = join(dir, 'm.gguf');
  await assert.rejects(downloadFile({ url: `${s.base}/start`, file: 'm.gguf', bytes: BODY.length }, target), /sent this download to example\.com, which is not one of its file servers/);
  await assert.rejects(downloadFile({ url: `${s.base}/start`, file: 'm.gguf', bytes: BODY.length }, target, { hopOk: local }), /example\.com/);
  s.close();
  await assert.rejects(stat(target));
});

test('a download sent round and round is stopped', async () => {
  const s = await site({ '/a': '/b', '/b': '/a' }); const dir = await mkdtemp(join(tmpdir(), 'hops-'));
  await assert.rejects(downloadFile({ url: `${s.base}/a`, file: 'm.gguf', bytes: BODY.length }, join(dir, 'm.gguf'), { hopOk: local }), /too many times/);
  s.close();
  assert.equal(s.seen.length, 6);
});

test('a file with the wrong fingerprint is deleted and never takes its name; the right one is kept', async () => {
  const s = await site({}); const dir = await mkdtemp(join(tmpdir(), 'sha-')); const target = join(dir, 'm.gguf');
  await assert.rejects(downloadFile({ url: `${s.base}/file`, file: 'm.gguf', bytes: BODY.length, sha256: 'ef'.repeat(32) }, target), /fingerprint is different/);
  await assert.rejects(stat(target));
  await assert.rejects(stat(`${target}.part`), 'the bad download is gone, so the next try starts clean');
  await downloadFile({ url: `${s.base}/file`, file: 'm.gguf', bytes: BODY.length, sha256: BODY_SHA }, target);
  s.close();
  assert.deepEqual(await readFile(target), BODY);
});

test('the signing tool refuses a list Studio would refuse, and what it signs Studio accepts', async () => {
  const { signedModelList } = await import('../tools/sign-model-list.mjs');
  const bad = JSON.stringify({ format: 1, version: 1, addons: [{ ...addon('no-sha'), files: [{ ...addon('x').files[0], sha256: undefined }] }] });
  assert.throws(() => signedModelList(bad, privateKey), /Not signed[\s\S]*no-sha: .*SHA-256/);
  const good = listText(4, 'one');
  const { text, signature, count } = signedModelList(good, privateKey);
  assert.equal(count, 1);
  const f = await files();
  const got = await refreshModelList(f, { url: TEST_LIST_URL, publicKey: pub, fetcher: net(text, signature) });
  assert.equal(got.updated, true);
});

test('a redirect that names no address is stopped with a plain message, not sent somewhere made up', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hops-'));
  const fetcher = async () => ({ status: 302, ok: false, headers: { get: () => null } });
  await assert.rejects(downloadFile({ url: 'https://huggingface.co/a/b/resolve/main/m.gguf', file: 'm.gguf', bytes: 10 }, join(dir, 'm.gguf'), { fetcher }), /an address AnythingO Studio could not read/);
});

test('a list that says it is too big is not read', async () => {
  const f = await files();
  let read = false;
  const fetcher = async (url) => ({ ok: true, headers: { get: (name) => (name === 'content-length' && !String(url).endsWith('.sig') ? String(50 * 1024 * 1024) : '10') }, text: async () => { read = true; return ''; } });
  const got = await refreshModelList(f, { url: TEST_LIST_URL, publicKey: pub, fetcher });
  assert.match(got.problem, /too big/);
  assert.equal(read, false);
});
