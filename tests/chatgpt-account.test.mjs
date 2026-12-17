import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { generateKeyPairSync, sign } from 'node:crypto';
const require = createRequire(import.meta.url);
const { createChatGptAccount, verifyIdentity } = require('../electron/chatgpt-account.cjs');
const keypair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...keypair.publicKey.export({ format: 'jwk' }), kid: 'test-key', use: 'sig' };
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (claims) => {
  const body = `${b64({ alg: 'RS256', kid: jwk.kid })}.${b64(claims)}`;
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), keypair.privateKey).toString('base64url')}`;
};
const storage = { isEncryptionAvailable: () => true, encryptString: (value) => Buffer.from(value).map((byte) => byte ^ 85),
  decryptString: (value) => Buffer.from(value).map((byte) => byte ^ 85).toString() };

test('identity token requires a verified signature, issuer, audience, expiry and nonce', async () => {
  const fetcher = async () => Response.json({ keys: [jwk] });
  const claims = { iss: 'https://auth.openai.com', aud: 'issued-client', exp: Date.now() / 1000 + 300, nonce: 'nonce', sub: 'user', email: 'person@example.com' };
  assert.equal((await verifyIdentity(jwt(claims), 'issued-client', 'nonce', fetcher)).sub, 'user');
  await assert.rejects(verifyIdentity(jwt(claims), 'wrong-client', 'nonce', fetcher), /validation failed/);
  await assert.rejects(verifyIdentity(jwt({ ...claims, nonce: 'bad' }), 'issued-client', 'nonce', fetcher), /validation failed/);
  await assert.rejects(verifyIdentity(jwt({ ...claims, exp: 1 }), 'issued-client', 'nonce', fetcher), /validation failed/);
  const bad = jwt(claims).split('.'); bad[2] = Buffer.alloc(256).toString('base64url');
  await assert.rejects(verifyIdentity(bad.join('.'), 'issued-client', 'nonce', fetcher), /signature/);
});

test('account sign-in, model discovery and completed response keep credentials in encrypted main-process storage', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'chatgpt-account-'));
  let requestNonce, submittedBody;
  const fetcher = async (url, options = {}) => {
    if (String(url).endsWith('/.well-known/jwks.json')) return Response.json({ keys: [jwk] });
    if (String(url).endsWith('/oauth/token')) return Response.json({ access_token: 'secret-access', refresh_token: 'secret-refresh', expires_in: 3600,
      scope: 'openid chatgpt.tokens.use.direct', id_token: jwt({ iss: 'https://auth.openai.com', aud: 'issued-client', exp: Date.now() / 1000 + 300, nonce: requestNonce, sub: 'user', email: 'person@example.com' }) });
    if (String(url).endsWith('/models')) return Response.json({ models: [{ visibility: 'list', slug: 'sample-model', display_name: 'Sample model' }, { visibility: 'hidden', slug: 'hidden' }] });
    if (String(url).endsWith('/responses')) {
      submittedBody = JSON.parse(options.body);
      return new Response('data: {"type":"response.output_text.delta","delta":"Hello"}\n\ndata: {"type":"response.completed"}\n\n', { headers: { 'content-type': 'text/event-stream' } });
    }
    throw new Error('Unexpected request');
  };
  const account = createChatGptAccount({ directory, safeStorage: storage, fetcher, openExternal: async (authorization) => {
    const url = new URL(authorization);
    requestNonce = url.searchParams.get('nonce');
    assert.equal(url.searchParams.get('client_id'), 'dynamic_agent_client');
    assert.match(url.searchParams.get('ext_agent_host_id'), /^urn:uuid:/);
    const callback = new URL(url.searchParams.get('redirect_uri'));
    callback.searchParams.set('state', url.searchParams.get('state')); callback.searchParams.set('code', 'code'); callback.searchParams.set('client_id', 'issued-client');
    await fetch(callback);
  } });
  const status = await account.signIn();
  assert.equal(status.sharing, true);
  assert.equal(status.email, 'person@example.com');
  assert.ok(!JSON.stringify(status).includes('secret-access'));
  assert.ok(!(await readFile(join(directory, 'chatgpt-account.bin'))).toString().includes('secret-access'));
  assert.deepEqual(await account.models(), [{ slug: 'sample-model', name: 'Sample model' }]);
  assert.equal(await account.generate({ model: 'sample-model', input: 'Hi' }), 'Hello');
  assert.equal(submittedBody.stream, true); assert.equal(submittedBody.store, false);
  assert.equal(account.disconnect().connected, false);
});
