// Google desktop OAuth with the person's own desktop client: the Gemini API (default) and, with YOUTUBE, their YouTube
// channel. Each sign-in has its own encrypted token file, so signing out of one leaves the other alone.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const rand = () => crypto.randomBytes(32).toString('base64url');
const TOKEN = 'https://oauth2.googleapis.com/token';
const CERTS = 'https://www.googleapis.com/oauth2/v3/certs';
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/cloud-platform', 'https://www.googleapis.com/auth/generative-language.retriever'];
/** The YouTube sign-in (#63): upload and read the channel only, kept apart from the Gemini sign-in. */
const YOUTUBE = Object.freeze({ fileName: 'youtube-account.bin', name: 'YouTube',
  scopes: ['openid', 'email', 'https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'],
  requiredScope: 'https://www.googleapis.com/auth/youtube.upload', missingScope: 'YouTube upload permission was not granted. Sign in again and allow it.' });

async function verifyGoogleIdentity(token, clientId, expectedNonce, fetcher = fetch) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Google returned an invalid identity token.');
  let header, claims;
  try { header = JSON.parse(Buffer.from(parts[0], 'base64url')); claims = JSON.parse(Buffer.from(parts[1], 'base64url')); }
  catch { throw new Error('Google returned an invalid identity token.'); }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('Unsupported Google identity signature.');
  const response = await fetcher(CERTS, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (!response.ok) throw new Error('Could not verify your Google account.');
  const jwks = await response.json();
  const key = jwks.keys?.find((item) => item.kid === header.kid && item.kty === 'RSA' && (!item.use || item.use === 'sig'));
  if (!key || !crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey({ key, format: 'jwk' }), Buffer.from(parts[2], 'base64url'))) throw new Error('Google identity signature verification failed.');
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) || !audience.includes(clientId) ||
      (audience.length > 1 && claims.azp !== clientId) || typeof claims.exp !== 'number' || claims.exp <= Date.now() / 1000 ||
      claims.nonce !== expectedNonce || typeof claims.sub !== 'string' || !claims.sub) throw new Error('Google identity validation failed.');
  return { sub: claims.sub, email: typeof claims.email === 'string' ? claims.email : '' };
}

function createGoogleAccount({ directory, safeStorage, openExternal, fetcher = fetch, fileName = 'google-account.bin', scopes = SCOPES, name = 'Google',
  requiredScope = 'https://www.googleapis.com/auth/cloud-platform', missingScope = 'Google Cloud API permission was not granted.' }) {
  const file = path.join(directory, fileName);
  let busy = false, refreshing = null;
  function read() {
    try {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Encryption unavailable');
      return JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
    } catch (error) { if (error.code === 'ENOENT') return null; throw new Error(`Could not open the encrypted ${name} account.`); }
  }
  function write(record) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Encrypted account storage is unavailable on this device.');
    fs.mkdirSync(directory, { recursive: true });
    const temp = `${file}.${crypto.randomUUID()}.tmp`;
    try { fs.writeFileSync(temp, safeStorage.encryptString(JSON.stringify(record)), { mode: 0o600, flag: 'wx' }); fs.renameSync(temp, file); }
    finally { try { fs.unlinkSync(temp); } catch {} }
  }
  const status = (record) => ({ connected: !!record, email: record?.identity?.email || '', projectId: record?.projectId || '' });
  async function exchange(params) {
    const response = await fetcher(TOKEN, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params), signal: AbortSignal.timeout(30000), redirect: 'error' });
    if (!response.ok) throw new Error(`Google authorization failed (HTTP ${response.status}). Check your Cloud project and OAuth client.`);
    const data = await response.json();
    if (typeof data.access_token !== 'string' || !data.access_token || !Number.isFinite(Number(data.expires_in))) throw new Error('Google returned an incomplete authorization.');
    return data;
  }
  async function signIn(config) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Encrypted account storage is unavailable on this device.');
    if (busy) throw new Error(`A ${name} sign-in is already in progress.`);
    const installed = config?.installed;
    if (!installed || typeof installed.client_id !== 'string' || !installed.client_id.endsWith('.apps.googleusercontent.com') ||
        typeof installed.client_secret !== 'string' || !installed.client_secret || typeof installed.project_id !== 'string' || !/^[a-z0-9][a-z0-9-]{4,62}$/.test(installed.project_id)) {
      throw new Error('Choose a Google Cloud desktop OAuth client JSON with a project ID and client secret.');
    }
    busy = true;
    let server, timer;
    try {
      const previous = read();
      const state = rand(), verifier = rand(), expectedNonce = rand();
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      let accept, reject;
      const callback = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
      server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (req.method !== 'GET' || url.pathname !== '/oauth2/callback') { res.writeHead(404); res.end(); return; }
        if (url.searchParams.get('state') !== state) { res.writeHead(400); res.end('Sign-in state did not match.'); return; }
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); res.end('Return to AnythingO Studio to finish sign-in.');
        if (url.searchParams.has('error')) reject(new Error('Google sign-in was declined or cancelled.'));
        else accept(url.searchParams.get('code'));
      });
      await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
      timer = setTimeout(() => reject(new Error('Google sign-in timed out.')), 180000);
      const redirect = `http://127.0.0.1:${server.address().port}/oauth2/callback`;
      const params = new URLSearchParams({ client_id: installed.client_id, redirect_uri: redirect, response_type: 'code', scope: scopes.join(' '),
        state, nonce: expectedNonce, access_type: 'offline', prompt: 'consent', code_challenge_method: 'S256', code_challenge: challenge });
      await openExternal(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
      const code = await callback;
      if (!code) throw new Error('Google sign-in did not return an authorization code.');
      const data = await exchange({ grant_type: 'authorization_code', client_id: installed.client_id, client_secret: installed.client_secret,
        code, code_verifier: verifier, redirect_uri: redirect });
      const identity = await verifyGoogleIdentity(data.id_token, installed.client_id, expectedNonce, fetcher);
      const grants = String(data.scope || '').split(/\s+/).filter(Boolean);
      if (!grants.includes(requiredScope)) throw new Error(missingScope);
      const refreshToken = data.refresh_token || (previous?.identity?.sub === identity.sub && previous?.clientId === installed.client_id ? previous.refreshToken : '');
      write({ clientId: installed.client_id, clientSecret: installed.client_secret, projectId: installed.project_id, identity, scopes: grants,
        accessToken: data.access_token, refreshToken, expiresAt: Date.now() + Number(data.expires_in) * 1000 });
      return status(read());
    } finally { clearTimeout(timer); server?.close(); busy = false; }
  }
  async function credentials() {
    let record = read();
    if (!record) throw new Error(`Connect a ${name} account in Plugins first.`);
    if (record.expiresAt <= Date.now() + 60000) {
      if (!record.refreshToken) throw new Error(`${name} session expired. Reconnect in Plugins.`);
      if (!refreshing) refreshing = (async () => {
        const lock = `${file}.refresh.lock`;
        let handle;
        try { handle = fs.openSync(lock, 'wx'); }
        catch (error) {
          if (error.code === 'EEXIST') {
            try { if (Date.now() - fs.statSync(lock).mtimeMs > 120000) { fs.unlinkSync(lock); handle = fs.openSync(lock, 'wx'); } } catch {}
            if (handle === undefined) throw new Error('Google account is refreshing in another app window. Try again shortly.');
          } else throw error;
        }
        try {
          record = read();
          if (record?.expiresAt > Date.now() + 60000) return record;
          if (!record?.refreshToken) throw new Error(`${name} session expired. Reconnect in Plugins.`);
          const data = await exchange({ grant_type: 'refresh_token', client_id: record.clientId, client_secret: record.clientSecret, refresh_token: record.refreshToken });
          record = { ...record, accessToken: data.access_token, refreshToken: data.refresh_token || record.refreshToken, expiresAt: Date.now() + Number(data.expires_in) * 1000 };
          write(record); return record;
        } finally { fs.closeSync(handle); try { fs.unlinkSync(lock); } catch {} }
      })().finally(() => { refreshing = null; });
      record = await refreshing;
    }
    return { Authorization: `Bearer ${record.accessToken}`, 'x-goog-user-project': record.projectId };
  }
  return { signIn, credentials, status: () => status(read()),
    disconnect: () => { try { fs.unlinkSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; } return status(null); } };
}
module.exports = { createGoogleAccount, verifyGoogleIdentity, YOUTUBE };
