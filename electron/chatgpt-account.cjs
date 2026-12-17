// Sign in with ChatGPT for local/personal tools. Credentials remain in the main process.
// Protocol: https://developers.openai.com/siwc/token-sharing-open-source/sign-in
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const AUTH = 'https://auth.openai.com';
const API = 'https://api.openai.com/v1';
const SCOPE = 'chatgpt.tokens.use.direct';
const b64 = (value) => Buffer.from(value).toString('base64url');
const nonce = () => b64(crypto.randomBytes(32));

async function verifyIdentity(token, clientId, expectedNonce, fetcher = fetch) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('OpenAI returned an invalid identity token.');
  let header, claims;
  try { header = JSON.parse(Buffer.from(parts[0], 'base64url')); claims = JSON.parse(Buffer.from(parts[1], 'base64url')); }
  catch { throw new Error('OpenAI returned an invalid identity token.'); }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('Unsupported identity token signature.');
  const response = await fetcher(`${AUTH}/.well-known/jwks.json`, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (!response.ok) throw new Error('Could not verify the OpenAI identity signature.');
  const jwks = await response.json();
  const key = jwks.keys?.find((item) => item.kid === header.kid && item.kty === 'RSA' && (!item.use || item.use === 'sig'));
  if (!key || !crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey({ key, format: 'jwk' }), Buffer.from(parts[2], 'base64url'))) throw new Error('OpenAI identity signature verification failed.');
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== AUTH || !audience.includes(clientId) || (audience.length > 1 && claims.azp !== clientId) || typeof claims.exp !== 'number' || claims.exp <= Date.now() / 1000 ||
      claims.nonce !== expectedNonce || typeof claims.sub !== 'string' || !claims.sub) throw new Error('OpenAI identity validation failed.');
  return { sub: claims.sub, email: typeof claims.email === 'string' ? claims.email : '', name: typeof claims.name === 'string' ? claims.name : '' };
}

function createChatGptAccount({ directory, safeStorage, openExternal, fetcher = fetch }) {
  const credentialFile = path.join(directory, 'chatgpt-account.bin');
  const hostFile = path.join(directory, 'chatgpt-host.json');
  let busy = false;
  let refreshing = null;
  const encryptionReady = () => { if (!safeStorage.isEncryptionAvailable()) throw new Error('Encrypted account storage is unavailable on this device.'); };
  function read() {
    try { encryptionReady(); return JSON.parse(safeStorage.decryptString(fs.readFileSync(credentialFile))); }
    catch (error) { if (error.code === 'ENOENT') return null; throw new Error('Could not open the encrypted ChatGPT account.'); }
  }
  function write(record) {
    encryptionReady(); fs.mkdirSync(directory, { recursive: true });
    const tmp = `${credentialFile}.${crypto.randomUUID()}.tmp`;
    try { fs.writeFileSync(tmp, safeStorage.encryptString(JSON.stringify(record)), { mode: 0o600, flag: 'wx' }); fs.renameSync(tmp, credentialFile); }
    finally { try { fs.unlinkSync(tmp); } catch {} }
  }
  function hostId() {
    fs.mkdirSync(directory, { recursive: true });
    try {
      const value = JSON.parse(fs.readFileSync(hostFile, 'utf8')).id;
      if (/^urn:uuid:[a-f0-9-]{36}$/i.test(value)) return value;
      throw new Error('Invalid host identifier.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Could not read the ChatGPT host identifier.');
      const value = `urn:uuid:${crypto.randomUUID()}`;
      try { fs.writeFileSync(hostFile, JSON.stringify({ id: value }), { flag: 'wx', mode: 0o600 }); }
      catch (writeError) { if (writeError.code === 'EEXIST') return hostId(); throw writeError; }
      return value;
    }
  }
  function publicStatus(record) { return { connected: !!record, sharing: !!record?.scopes?.includes(SCOPE), email: record?.identity?.email || '', name: record?.identity?.name || '' }; }
  async function tokenRequest(parameters) {
    const response = await fetcher(`${AUTH}/api/accounts/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(parameters), signal: AbortSignal.timeout(30000), redirect: 'error' });
    if (!response.ok) throw new Error(`ChatGPT authorization failed (HTTP ${response.status}). Try signing in again.`);
    const data = await response.json();
    if (typeof data.access_token !== 'string' || !data.access_token || !Number.isFinite(Number(data.expires_in))) throw new Error('OpenAI returned an incomplete authorization.');
    return data;
  }
  async function signIn() {
    encryptionReady();
    if (busy) throw new Error('A ChatGPT sign-in is already in progress.');
    busy = true;
    let server, timer;
    try {
      const previous = read();
      const state = nonce(), expectedNonce = nonce(), verifier = nonce();
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      let accept, reject;
      const callback = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
      server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (req.method !== 'GET' || url.pathname !== '/auth/callback') { res.writeHead(404); res.end(); return; }
        if (url.searchParams.get('state') !== state) { res.writeHead(400); res.end('Sign-in state did not match.'); return; }
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        res.end('Return to AnythingO Studio to finish sign-in.');
        if (url.searchParams.has('error')) reject(new Error('ChatGPT sign-in was declined or cancelled.'));
        else accept({ code: url.searchParams.get('code'), clientId: url.searchParams.get('client_id') });
      });
      await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
      timer = setTimeout(() => reject(new Error('ChatGPT sign-in timed out.')), 180000);
      const redirect = `http://127.0.0.1:${server.address().port}/auth/callback`;
      const clientId = previous?.clientId || 'dynamic_agent_client';
      const params = new URLSearchParams({ client_id: clientId, ext_agent_host_id: hostId(), response_type: 'code', redirect_uri: redirect,
        scope: `openid profile email offline_access resource.invoke ${SCOPE}`, resource: API, state, nonce: expectedNonce,
        code_challenge_method: 'S256', code_challenge: challenge });
      if (!previous) params.set('agent_name_hint', 'AnythingO Studio');
      if (previous?.idToken) params.set('id_token_hint', previous.idToken);
      if (previous && !previous.scopes?.includes(SCOPE)) params.set('prompt', 'consent');
      await openExternal(`${AUTH}/api/accounts/authorize?${params}`);
      const result = await callback;
      const issued = previous?.clientId || result.clientId;
      if (!result.code || !issued || issued === 'dynamic_agent_client' || (previous && result.clientId && result.clientId !== issued)) throw new Error('ChatGPT registration was incomplete.');
      const data = await tokenRequest({ grant_type: 'authorization_code', client_id: issued, code: result.code, code_verifier: verifier, redirect_uri: redirect, resource: API });
      const identity = await verifyIdentity(data.id_token, issued, expectedNonce, fetcher);
      if (previous && previous.identity.sub !== identity.sub) throw new Error('The returned ChatGPT account differs from the saved account.');
      const scopes = String(data.scope || '').split(/\s+/).filter(Boolean);
      const record = { clientId: issued, identity, scopes, accessToken: data.access_token, refreshToken: data.refresh_token || '', idToken: data.id_token,
        expiresAt: Date.now() + Number(data.expires_in) * 1000 };
      write(record);
      return publicStatus(record);
    } finally { clearTimeout(timer); server?.close(); busy = false; }
  }
  async function accessToken() {
    let record = read();
    if (!record) throw new Error('Connect your ChatGPT account in Plugins first.');
    if (!record.scopes?.includes(SCOPE)) throw new Error('ChatGPT plan usage was not authorized. Reconnect and allow plan usage.');
    if (record.expiresAt > Date.now() + 60000) return record.accessToken;
    if (!record.refreshToken) throw new Error('ChatGPT session expired. Reconnect in Plugins.');
    if (!refreshing) refreshing = (async () => {
      const lock = `${credentialFile}.refresh.lock`;
      let handle;
      try { handle = fs.openSync(lock, 'wx'); }
      catch (error) {
        if (error.code === 'EEXIST') {
          try { if (Date.now() - fs.statSync(lock).mtimeMs > 120000) { fs.unlinkSync(lock); handle = fs.openSync(lock, 'wx'); } } catch {}
          if (handle === undefined) throw new Error('ChatGPT account is refreshing in another app window. Try again shortly.');
        } else throw error;
      }
      try {
        record = read();
        if (record?.expiresAt > Date.now() + 60000) return record.accessToken;
        if (!record?.refreshToken) throw new Error('ChatGPT session expired. Reconnect in Plugins.');
        const data = await tokenRequest({ grant_type: 'refresh_token', client_id: record.clientId, refresh_token: record.refreshToken, resource: API });
        record = { ...record, accessToken: data.access_token, refreshToken: data.refresh_token || record.refreshToken,
          scopes: data.scope ? data.scope.split(/\s+/) : record.scopes, expiresAt: Date.now() + Number(data.expires_in) * 1000 };
        if (!record.scopes.includes(SCOPE)) throw new Error('ChatGPT plan usage is no longer authorized.');
        write(record); return record.accessToken;
      } finally { fs.closeSync(handle); try { fs.unlinkSync(lock); } catch {} }
    })().finally(() => { refreshing = null; });
    return refreshing;
  }
  async function models() {
    const token = await accessToken();
    const response = await fetcher(`${API}/models`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000), redirect: 'error' });
    if (!response.ok) throw new Error(`Could not load ChatGPT models (HTTP ${response.status}).`);
    const data = await response.json();
    return (Array.isArray(data.models) ? data.models : []).filter((model) => model.visibility === 'list' && typeof model.slug === 'string')
      .map((model) => ({ slug: model.slug, name: model.display_name || model.slug }));
  }
  async function generate({ model, input }, signal) {
    if (typeof model !== 'string' || !model.trim() || typeof input !== 'string' || !input.trim()) throw new Error('Choose a ChatGPT model and enter a prompt.');
    const token = await accessToken();
    const response = await fetcher(`${API}/responses`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: model.trim(), input, stream: true, store: false }), signal, redirect: 'error' });
    if (!response.ok) throw new Error(`ChatGPT request failed (HTTP ${response.status}). Check your account usage or model access.`);
    if (!response.body) throw new Error('ChatGPT returned no response stream.');
    const decoder = new TextDecoder(); let pending = '', text = '', complete = false, size = 0;
    for await (const chunk of response.body) {
      size += chunk.length; if (size > 20_000_000) throw new Error('ChatGPT response exceeded 20 MB.');
      pending = (pending + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, '\n');
      let boundary;
      while ((boundary = pending.indexOf('\n\n')) !== -1) {
        const block = pending.slice(0, boundary); pending = pending.slice(boundary + 2);
        const data = block.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
        if (!data || data === '[DONE]') continue;
        let event; try { event = JSON.parse(data); } catch { throw new Error('ChatGPT returned an invalid stream event.'); }
        if (event.type === 'response.output_text.delta') text += event.delta || '';
        if (event.type === 'response.completed') complete = true;
        if (['response.failed', 'response.incomplete', 'error'].includes(event.type)) throw new Error(`ChatGPT could not complete the request (${event.response?.error?.code || event.error?.code || event.type}). Review ChatGPT usage and model access.`);
      }
    }
    if (!complete) throw new Error('ChatGPT response ended before completion.');
    return text;
  }
  return { status: () => publicStatus(read()), signIn, models, generate,
    disconnect: () => { try { fs.unlinkSync(credentialFile); } catch (error) { if (error.code !== 'ENOENT') throw error; } return publicStatus(null); } };
}
module.exports = { createChatGptAccount, verifyIdentity };
