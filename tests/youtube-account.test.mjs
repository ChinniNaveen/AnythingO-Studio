import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { generateKeyPairSync, sign } from 'node:crypto';
const require = createRequire(import.meta.url);
const { createGoogleAccount, YOUTUBE } = require('../electron/google-account.cjs');
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'test-key', use: 'sig' };
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (claims) => { const body = `${b64({ alg: 'RS256', kid: jwk.kid })}.${b64(claims)}`;
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), keys.privateKey).toString('base64url')}`; };
const storage = { isEncryptionAvailable: () => true, encryptString: (value) => Buffer.from(value).map((byte) => byte ^ 85),
  decryptString: (value) => Buffer.from(value).map((byte) => byte ^ 85).toString() };
const clientId = 'test.apps.googleusercontent.com';
const config = { installed: { client_id: clientId, client_secret: 'secret-client', project_id: 'shorts-project' } };
const exists = (file) => access(file).then(() => true, () => false);

// Signs in through a fake Google; `granted` is the scope list Google sends back, `asked` collects the scopes Flows asked for.
function account(directory, options, granted, asked = []) {
  let nonce;
  const fetcher = async (url) => {
    if (String(url).endsWith('/certs')) return Response.json({ keys: [jwk] });
    if (String(url).endsWith('/token')) return Response.json({ access_token: `access-${options.fileName || 'gemini'}`, refresh_token: 'refresh', expires_in: 3600, scope: granted,
      id_token: jwt({ iss: 'https://accounts.google.com', aud: clientId, exp: Date.now() / 1000 + 300, nonce, sub: 'user', email: 'person@example.com' }) });
    throw new Error('Unexpected request');
  };
  return createGoogleAccount({ directory, safeStorage: storage, fetcher, ...options, openExternal: async (authorization) => {
    const url = new URL(authorization); nonce = url.searchParams.get('nonce'); asked.push(...url.searchParams.get('scope').split(' '));
    const callback = new URL(url.searchParams.get('redirect_uri'));
    callback.searchParams.set('state', url.searchParams.get('state')); callback.searchParams.set('code', 'code');
    await fetch(callback);
  } });
}

test('YouTube sign-in asks only for upload and read, and needs the upload grant', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'youtube-account-'));
  const asked = [];
  const youtube = account(directory, YOUTUBE, `openid email ${YOUTUBE.scopes.slice(2).join(' ')}`, asked);
  assert.equal((await youtube.signIn(config)).connected, true);
  assert.deepEqual(asked.sort(), ['email', 'https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/youtube.upload', 'openid']);
  assert.ok(!asked.some((scope) => /cloud-platform|generative-language/.test(scope)));
  const refused = account(await mkdtemp(join(tmpdir(), 'youtube-account-')), YOUTUBE, 'openid email https://www.googleapis.com/auth/youtube.readonly');
  await assert.rejects(refused.signIn(config), /YouTube upload permission was not granted/);
});

test('YouTube tokens live in their own encrypted file, and signing out deletes only them', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'youtube-account-'));
  const gemini = account(directory, {}, 'openid email https://www.googleapis.com/auth/cloud-platform');
  const youtube = account(directory, YOUTUBE, `openid email ${YOUTUBE.scopes.slice(2).join(' ')}`);
  await gemini.signIn(config);
  await youtube.signIn(config);
  const file = join(directory, 'youtube-account.bin');
  assert.ok(!(await readFile(file)).toString().includes('secret-client'));
  assert.equal((await youtube.credentials()).Authorization, 'Bearer access-youtube-account.bin');
  assert.equal((await gemini.credentials()).Authorization, 'Bearer access-gemini');
  assert.equal(youtube.disconnect().connected, false);
  assert.equal(await exists(file), false);
  assert.equal(await exists(join(directory, 'google-account.bin')), true);
  assert.equal(gemini.status().connected, true);
  await assert.rejects(youtube.credentials(), /Connect a YouTube account in Plugins first/);
});
