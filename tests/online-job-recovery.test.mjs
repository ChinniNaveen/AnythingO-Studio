import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createOnlineJobStore, jobFingerprint } from '../electron/online-job-store.mjs';
import { falRun, recoverFalJob } from '../electron/fal-jobs.mjs';

const require = createRequire(import.meta.url);
const { createPluginStore } = require('../electron/plugins.cjs');

const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(`encrypted:${value}`),
  decryptString: (value) => value.toString().slice('encrypted:'.length),
};

test('online job store persists safely across reload without saving secrets or base64 data URIs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'job-store-'));
  const bigDataUri = 'data:image/png;base64,' + 'A'.repeat(256);
  const fp = jobFingerprint('fal-ai/nano-banana-pro/edit', { prompt: 'Hero on bridge', image_urls: [bigDataUri] });
  const fp2 = jobFingerprint('fal-ai/nano-banana-pro/edit', { prompt: 'Different hero', image_urls: [bigDataUri] });
  assert.notEqual(fp, fp2);

  let store = createOnlineJobStore({ directory: dir, maxAgeMs: 60_000 });
  const saved = await store.saveSubmitted({
    kind: 'picture',
    label: 'Make a picture (fal)',
    model: 'fal-ai/nano-banana-pro/edit',
    fingerprint: fp,
    requestId: 'req-123',
    statusUrl: 'https://queue.fal.run/fal-ai/nano-banana-pro/edit/requests/req-123/status',
    resultUrl: 'https://queue.fal.run/fal-ai/nano-banana-pro/edit/requests/req-123',
    usd: 0.15,
    saveFolder: dir,
    promptSnippet: 'Hero on bridge',
  });
  assert.equal(saved.status, 'running');
  assert.equal(saved.requestId, 'req-123');

  const raw = await readFile(join(dir, 'online-jobs.json'), 'utf8');
  assert.ok(!raw.includes('AAAA'), 'base64 media payload must never be written to online-jobs.json');
  assert.ok(!raw.includes('Authorization'), 'auth headers must never be written');

  // Reopen from disk as if the app restarted.
  store = createOnlineJobStore({ directory: dir, maxAgeMs: 60_000 });
  assert.equal((await store.findPending(fp))?.requestId, 'req-123');
  assert.equal((await store.listRecoverable()).length, 1);

  await store.markCompleted(saved.id, 'https://v3.fal.media/recovered.png');
  assert.equal((await store.findPending(fp))?.outputUrl, 'https://v3.fal.media/recovered.png');

  await store.markCollected(saved.id, join(dir, 'out.png'));
  assert.equal(await store.findPending(fp), null);
  assert.equal((await store.listRecoverable()).length, 0);

  // Dismiss hides a pending job from recoverable list.
  const fpB = jobFingerprint('fal-ai/nano-banana-pro', { prompt: 'Test dismiss' });
  const recB = await store.saveSubmitted({
    kind: 'picture',
    label: 'Dismiss test',
    model: 'fal-ai/nano-banana-pro',
    fingerprint: fpB,
    requestId: 'req-dismiss',
    statusUrl: 'https://queue.fal.run/fal-ai/nano-banana-pro/requests/req-dismiss/status',
    resultUrl: 'https://queue.fal.run/fal-ai/nano-banana-pro/requests/req-dismiss',
    usd: 0.15,
  });
  assert.equal((await store.listRecoverable()).length, 1);
  await store.dismiss(recB.id);
  assert.equal((await store.listRecoverable()).length, 0);
  assert.equal(await store.findPending(fpB), null);
});

test('online job store prunes expired records beyond maxAgeMs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'job-expire-'));
  const oldTime = Date.now() - 10_000;
  await writeFile(join(dir, 'online-jobs.json'), JSON.stringify([
    {
      id: 'old-1',
      provider: 'fal',
      kind: 'video',
      label: 'Old clip',
      model: 'alibaba/wan-3.0/image-to-video',
      fingerprint: 'fp-old',
      requestId: 'req-old',
      statusUrl: 'https://queue.fal.run/alibaba/wan-3.0/image-to-video/requests/req-old/status',
      resultUrl: 'https://queue.fal.run/alibaba/wan-3.0/image-to-video/requests/req-old',
      usd: 0.5,
      status: 'running',
      createdAt: oldTime,
      updatedAt: oldTime,
    },
  ]));
  const store = createOnlineJobStore({ directory: dir, maxAgeMs: 5_000 });
  assert.equal(await store.findPending('fp-old'), null);
  assert.deepEqual(await store.listRecoverable(), []);
});

test('plugins prepareRequest allows recovery polling at budget cap but still blocks new submissions at cap', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plugins-rec-'));
  const store = createPluginStore({ directory: dir, safeStorage: storage });
  store.install('fal');
  store.setKey('fal', 'fal-live-secret');
  store.setBudget(true, 0.5);

  // Use the entire $0.50 budget on the initial submission.
  const firstAuth = store.prepareRequest({
    provider: 'fal',
    url: 'https://queue.fal.run/alibaba/wan-3.0/image-to-video',
    estimateUsd: 0.5,
  });
  assert.deepEqual(firstAuth, { Authorization: 'Key fal-live-secret' });
  assert.equal(store.status().budget.reserved, 0.5);

  // Even with recovery: true, a non-/requests/ submission URL must remain blocked at cap.
  assert.throws(
    () => store.prepareRequest({
      provider: 'fal',
      url: 'https://queue.fal.run/alibaba/wan-3.0/image-to-video',
      estimateUsd: 0.5,
      recovery: true,
    }),
    /cap reached/,
  );

  // Polling /status or collecting /requests/<id> with recovery: true succeeds at cap with $0 extra charge.
  const statusAuth = store.prepareRequest({
    provider: 'fal',
    url: 'https://queue.fal.run/alibaba/wan-3.0/image-to-video/requests/req-99/status',
    estimateUsd: 0,
    recovery: true,
  });
  assert.deepEqual(statusAuth, { Authorization: 'Key fal-live-secret' });

  const resultAuth = store.prepareRequest({
    provider: 'fal',
    url: 'https://queue.fal.run/alibaba/wan-3.0/image-to-video/requests/req-99',
    estimateUsd: 0,
    recovery: true,
  });
  assert.deepEqual(resultAuth, { Authorization: 'Key fal-live-secret' });
  assert.equal(store.status().budget.reserved, 0.5);
});

test('falRun resumes interrupted request_id without re-POSTing or double-charging, and short-circuits completed outputUrl', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fal-resume-'));
  const store = createOnlineJobStore({ directory: dir });
  const pluginDir = await mkdtemp(join(tmpdir(), 'fal-plugins-'));
  const plugins = createPluginStore({ directory: pluginDir, safeStorage: storage });
  plugins.install('fal');
  plugins.setKey('fal', 'fal-secret-key');
  plugins.setBudget(true, 0.15);

  const headers = async (url, usd) => plugins.prepareRequest({
    provider: 'fal',
    url,
    estimateUsd: Number(usd) || 0,
    recovery: usd === 0,
  });

  const calls = [];
  let statusCalls = 0;
  const fetcher = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', auth: options.headers?.Authorization });
    if (options.method === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          request_id: 'req-once',
          status_url: `${url}/requests/req-once/status`,
          response_url: `${url}/requests/req-once`,
        }),
      };
    }
    if (url.endsWith('/status')) {
      statusCalls += 1;
      return { ok: true, status: 200, json: async () => ({ status: statusCalls >= 2 ? 'COMPLETED' : 'IN_QUEUE' }) };
    }
    return { ok: true, status: 200, json: async () => ({ images: [{ url: 'https://v3.fal.media/resumed.png' }] }) };
  };

  // Attempt 1 submits and aborts mid-poll (budget is now $0.15 / $0.15).
  const ac = new AbortController();
  const attempt1 = falRun('fal-ai/nano-banana-pro', { prompt: 'Rainy street' }, 0.15, {
    headers,
    fetcher,
    pollMs: 25,
    signal: ac.signal,
    store,
    kind: 'picture',
    label: 'Rainy street',
  });
  setTimeout(() => ac.abort(), 5);
  await assert.rejects(attempt1, /Stopped/);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
  assert.equal(plugins.status().budget.reserved, 0.15);

  // Attempt 2 retries same prompt at budget cap: must NOT POST again and must finish via $0 recovery polls.
  const url2 = await falRun('fal-ai/nano-banana-pro', { prompt: 'Rainy street' }, 0.15, {
    headers,
    fetcher,
    pollMs: 1,
    store,
    kind: 'picture',
    label: 'Rainy street',
  });
  assert.equal(url2, 'https://v3.fal.media/resumed.png');
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1, 'must never re-POST when request_id already exists');
  assert.equal(plugins.status().budget.reserved, 0.15, 'budget must not double charge');

  // Attempt 3 while still uncollected returns cached outputUrl with zero network calls.
  const before = calls.length;
  const url3 = await falRun('fal-ai/nano-banana-pro', { prompt: 'Rainy street' }, 0.15, {
    headers,
    fetcher,
    pollMs: 1,
    store,
    kind: 'picture',
    label: 'Rainy street',
  });
  assert.equal(url3, 'https://v3.fal.media/resumed.png');
  assert.equal(calls.length, before, 'completed outputUrl short-circuits with zero network requests');
});

test('falRun marks permanent 4xx or FAILED status as failed and drops from pending', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fal-fail-'));
  const store = createOnlineJobStore({ directory: dir });
  const fp = jobFingerprint('fal-ai/nano-banana-pro', { prompt: 'Bad prompt' });
  await store.saveSubmitted({
    kind: 'picture',
    label: 'Failing job',
    model: 'fal-ai/nano-banana-pro',
    fingerprint: fp,
    requestId: 'req-fail',
    statusUrl: 'https://queue.fal.run/fal-ai/nano-banana-pro/requests/req-fail/status',
    resultUrl: 'https://queue.fal.run/fal-ai/nano-banana-pro/requests/req-fail',
    usd: 0.15,
  });

  const failedFetcher = async () => ({ ok: true, status: 200, json: async () => ({ status: 'FAILED', error: 'Policy refused' }) });
  await assert.rejects(
    falRun('fal-ai/nano-banana-pro', { prompt: 'Bad prompt' }, 0.15, {
      headers: async () => ({ Authorization: 'Key x' }),
      fetcher: failedFetcher,
      pollMs: 1,
      store,
    }),
    /failed|Policy refused/i,
  );
  assert.equal(await store.findPending(fp), null);
  assert.equal((await store.listRecoverable()).length, 0);

  // Also check permanent HTTP 404 drops job from pending.
  const fp404 = jobFingerprint('fal-ai/nano-banana-pro', { prompt: 'Gone prompt' });
  await store.saveSubmitted({
    kind: 'picture',
    label: '404 job',
    model: 'fal-ai/nano-banana-pro',
    fingerprint: fp404,
    requestId: 'req-404',
    statusUrl: 'https://queue.fal.run/fal-ai/nano-banana-pro/requests/req-404/status',
    resultUrl: 'https://queue.fal.run/fal-ai/nano-banana-pro/requests/req-404',
    usd: 0.15,
  });
  const missingFetcher = async () => ({ ok: false, status: 404, json: async () => ({ detail: 'Not found' }) });
  await assert.rejects(
    falRun('fal-ai/nano-banana-pro', { prompt: 'Gone prompt' }, 0.15, {
      headers: async () => ({ Authorization: 'Key x' }),
      fetcher: missingFetcher,
      pollMs: 1,
      store,
    }),
    /Not found|404/i,
  );
  assert.equal(await store.findPending(fp404), null);
});

test('recoverFalJob handles running, failed, collected, and downloadable completed states', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fal-recover-fn-'));
  const store = createOnlineJobStore({ directory: dir });
  const headersCalls = [];
  const headers = async (url, usd) => { headersCalls.push([url, usd]); return { Authorization: 'Key rec' }; };

  const runningRec = await store.saveSubmitted({
    kind: 'video',
    label: 'Bridge clip',
    model: 'alibaba/wan-3.0/image-to-video',
    fingerprint: 'fp-run',
    requestId: 'req-run',
    statusUrl: 'https://queue.fal.run/alibaba/wan-3.0/image-to-video/requests/req-run/status',
    resultUrl: 'https://queue.fal.run/alibaba/wan-3.0/image-to-video/requests/req-run',
    usd: 0.5,
    saveFolder: dir,
  });

  // 1) Still running on fal -> returns status: 'running', stays recoverable.
  const runCheck = await recoverFalJob(runningRec.id, {
    store,
    headers,
    fetcher: async () => ({ ok: true, status: 200, json: async () => ({ status: 'IN_PROGRESS' }) }),
  });
  assert.equal(runCheck.status, 'running');
  assert.deepEqual(headersCalls[0], [runningRec.statusUrl, 0]);
  assert.equal((await store.listRecoverable()).length, 1);

  // 2) Now COMPLETED on fal -> collects media to disk, marks collected, removes from recoverable list.
  const collected = await recoverFalJob(runningRec.id, {
    store,
    headers,
    fetcher: async (url) => {
      if (url.endsWith('/status')) return { ok: true, status: 200, json: async () => ({ status: 'COMPLETED' }) };
      if (url === runningRec.resultUrl) return { ok: true, status: 200, json: async () => ({ video: { url: 'https://v3.fal.media/clip.mp4' } }) };
      return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([0, 1, 2, 3]).buffer };
    },
  });
  assert.equal(collected.status, 'collected');
  assert.match(collected.file, /\.mp4$/);
  await stat(collected.file);
  assert.equal((await store.listRecoverable()).length, 0);

  // 3) Calling recoverFalJob on an already-collected record returns status: 'collected' without fetching.
  let netCalled = false;
  const already = await recoverFalJob(runningRec.id, {
    store,
    headers,
    fetcher: async () => { netCalled = true; throw new Error('should not fetch'); },
  });
  assert.equal(already.status, 'collected');
  assert.equal(already.file, collected.file);
  assert.equal(netCalled, false);

  // 4) Failed record (already marked failed in store) returns status: 'failed'.
  const badRec = await store.saveSubmitted({
    kind: 'picture',
    label: 'Broken pic',
    model: 'fal-ai/nano-banana-pro',
    fingerprint: 'fp-bad',
    requestId: 'req-bad',
    statusUrl: 'https://queue.fal.run/fal-ai/nano-banana-pro/requests/req-bad/status',
    resultUrl: 'https://queue.fal.run/fal-ai/nano-banana-pro/requests/req-bad',
    usd: 0.15,
    saveFolder: dir,
  });
  await store.markFailed(badRec.id, 'Expired on fal');
  const failedRes = await recoverFalJob(badRec.id, { store, headers });
  assert.equal(failedRes.status, 'failed');
  assert.match(failedRes.error, /Expired/);
});
