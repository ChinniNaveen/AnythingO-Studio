import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { generateKeyPairSync, sign } from 'node:crypto';
const require = createRequire(import.meta.url);
const { createGoogleAccount, verifyGoogleIdentity } = require('../electron/google-account.cjs');
const { createPluginStore } = require('../electron/plugins.cjs');
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'test-key', use: 'sig' };
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (claims) => { const body = `${b64({ alg: 'RS256', kid: jwk.kid })}.${b64(claims)}`;
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), keys.privateKey).toString('base64url')}`; };
const storage = { isEncryptionAvailable: () => true, encryptString: (value) => Buffer.from(value).map((byte) => byte ^ 85),
  decryptString: (value) => Buffer.from(value).map((byte) => byte ^ 85).toString() };

test('Google identity tokens require the right signature, issuer, audience and nonce', async () => {
  const claims = { iss: 'https://accounts.google.com', aud: 'test.apps.googleusercontent.com', exp: Date.now() / 1000 + 300, nonce: 'nonce', sub: 'google-user' };
  const fetcher = async () => Response.json({ keys: [jwk] });
  assert.equal((await verifyGoogleIdentity(jwt(claims), claims.aud, 'nonce', fetcher)).sub, 'google-user');
  await assert.rejects(verifyGoogleIdentity(jwt(claims), claims.aud, 'wrong', fetcher), /validation failed/);
  await assert.rejects(verifyGoogleIdentity(jwt({ ...claims, iss: 'https://example.com' }), claims.aud, 'nonce', fetcher), /validation failed/);
});

test('Google desktop sign-in protects credentials and applies project-scoped headers', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'google-account-'));
  let expectedNonce;
  const clientId = 'test.apps.googleusercontent.com';
  const fetcher = async (url) => {
    if (String(url).endsWith('/certs')) return Response.json({ keys: [jwk] });
    if (String(url).endsWith('/token')) return Response.json({ access_token: 'google-secret-access', refresh_token: 'google-secret-refresh', expires_in: 3600,
      scope: 'openid email https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/generative-language.retriever',
      id_token: jwt({ iss: 'https://accounts.google.com', aud: clientId, exp: Date.now() / 1000 + 300, nonce: expectedNonce, sub: 'user', email: 'person@example.com' }) });
    throw new Error('Unexpected request');
  };
  const account = createGoogleAccount({ directory, safeStorage: storage, fetcher, openExternal: async (authorization) => {
    const url = new URL(authorization); expectedNonce = url.searchParams.get('nonce');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    const callback = new URL(url.searchParams.get('redirect_uri'));
    callback.searchParams.set('state', url.searchParams.get('state')); callback.searchParams.set('code', 'code');
    await fetch(callback);
  } });
  const config = { installed: { client_id: clientId, client_secret: 'secret-client', project_id: 'film-project' } };
  const result = await account.signIn(config);
  assert.deepEqual(result, { connected: true, email: 'person@example.com', projectId: 'film-project' });
  assert.ok(!(await readFile(join(directory, 'google-account.bin'))).toString().includes('secret-client'));
  assert.deepEqual(await account.credentials(), { Authorization: 'Bearer google-secret-access', 'x-goog-user-project': 'film-project' });
  const store = createPluginStore({ directory, safeStorage: storage });
  store.setBudget(true, 1);
  assert.deepEqual(store.prepareRequest({ provider: 'gemini-account', url: 'https://generativelanguage.googleapis.com/v1', estimateUsd: 0.2 }), {});
  assert.throws(() => store.prepareRequest({ provider: 'gemini-account', url: 'https://example.com', estimateUsd: 0.2 }), /only be used/);
  assert.equal(store.status().budget.reserved, 0.2);
  assert.equal(account.disconnect().connected, false);
});
