// Sign in to a Flows account from the app. The browser opens Google through the AnythingO Supabase project, then returns to
// a one-time address on this PC with a code. The sign-in stays encrypted on this PC. Nothing here holds a company key.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');

const base64url = (buffer) => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pkcePair = () => { const verifier = base64url(crypto.randomBytes(32)); return { verifier, challenge: base64url(crypto.createHash('sha256').update(verifier).digest()) }; };
const PAGE = (words) => `<!doctype html><meta charset="utf-8"><title>AnythingO Studio</title><body style="font:16px system-ui;padding:48px;text-align:center">${words}</body>`;

function createFlowsAccount({ directory, safeStorage, config, openBrowser, fetcher = fetch, waitMs = 300000 }) {
  const file = path.join(directory, 'flows-account.bin');
  const configured = () => !!(config?.supabaseUrl && config?.publishableKey && config?.api);
  const save = (session) => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Encrypted storage is unavailable on this device.');
    fs.mkdirSync(directory, { recursive: true });
    const tmp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, safeStorage.encryptString(JSON.stringify(session)), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch (error) {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      throw error;
    }
    return session;
  };
  const read = () => { try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(file))); } catch { return null; } };
  const tokenCall = async (grant, body) => {
    const res = await fetcher(`${config.supabaseUrl}/auth/v1/token?grant_type=${grant}`, { method: 'POST', headers: { apikey: config.publishableKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error('Sign-in did not finish. Please try again.');
    const data = await res.json();
    if (!data.access_token || !data.refresh_token) throw new Error('Sign-in did not finish. Please try again.');
    return save({ access: data.access_token, refresh: data.refresh_token, expires: Date.now() + (Number(data.expires_in) || 3600) * 1000, email: data.user?.email || read()?.email || '' });
  };

  const brokerCall = async (code, verifier) => {
    const res = await fetcher(`${config.broker}/auth/desktop/exchange`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, verifier }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token || !data.refresh_token) throw new Error('Sign-in did not finish. Please try again.');
    return save({ access: data.access_token, refresh: data.refresh_token, expires: Date.now() + (Number(data.expires_in) || 3600) * 1000, email: data.user?.email || '' });
  };

  /** A working sign-in, refreshed if it's about to run out. Null means sign in again. */
  async function session() {
    const now = read();
    if (!now) return null;
    if (now.expires - Date.now() > 60000) return now;
    try { return await tokenCall('refresh_token', { refresh_token: now.refresh }); } catch { return null; }
  }

  function signIn() {
    if (!configured()) return Promise.reject(new Error('AnythingO Studio accounts are not open yet.'));
    const { verifier, challenge } = pkcePair();
    const nonce = base64url(crypto.randomBytes(16));
    return new Promise((resolve, reject) => {
      let finished = false;
      const finish = (error, value) => { if (finished) return; finished = true; clearTimeout(timer); server.close(); if (error) reject(error); else resolve(value); };
      const server = http.createServer(async (req, res) => {
        if (req.method !== 'GET') { res.writeHead(405).end(); return; }
        const url = new URL(req.url, 'http://127.0.0.1');
        // Only this sign-in's own secret path counts, so another program on this PC can't feed it a code.
        if (url.pathname !== `/${nonce}`) { res.writeHead(404).end(); return; }
        const code = url.searchParams.get('code');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
        if (!code) { res.end(PAGE('Sign-in was cancelled. You can close this page.')); finish(new Error('Sign-in was cancelled.')); return; }
        try { const done = config.broker ? await brokerCall(code, verifier) : await tokenCall('pkce', { auth_code: code, code_verifier: verifier }); res.end(PAGE('You are signed in. You can close this page and go back to AnythingO Studio.')); finish(null, { email: done.email }); }
        catch (error) { res.end(PAGE('Sign-in did not finish. Please go back to AnythingO Studio and try again.')); finish(error); }
      });
      const timer = setTimeout(() => finish(new Error('Sign-in took too long. Please try again.')), waitMs);
      server.on('error', finish);
      server.listen(0, '127.0.0.1', async () => {
        const back = `http://127.0.0.1:${server.address().port}/${nonce}`;
        // With a broker, Google's page names our own site. Without one, it names the Supabase project address.
        const start = new URL(config.broker ? `${config.broker}/auth/desktop/start` : `${config.supabaseUrl}/auth/v1/authorize`);
        start.search = (config.broker ? new URLSearchParams({ return: back, challenge }) : new URLSearchParams({ provider: 'google', redirect_to: back, code_challenge: challenge, code_challenge_method: 's256' })).toString();
        try { await openBrowser(start.toString()); } catch (error) { finish(error); }
      });
    });
  }

  return {
    configured,
    signIn,
    session,
    /** Signs out here and asks the server to end the sign-in too, so a copied token stops working. */
    async signOut() {
      const now = read();
      fs.rmSync(file, { force: true });
      if (now && configured()) await fetcher(`${config.supabaseUrl}/auth/v1/logout`, { method: 'POST', headers: { apikey: config.publishableKey, Authorization: `Bearer ${now.access}` } }).catch(() => {});
      return { signedIn: false };
    },
    /** Opens the payment page for a pack in the browser. Credits arrive when Razorpay confirms to the server. */
    async buy(pack) {
      const now = await session();
      if (!now) throw new Error('Please sign in again.');
      const res = await fetcher(`${config.api}/flows/payment-links`, { method: 'POST', headers: { Authorization: `Bearer ${now.access}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ pack: String(pack) }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'The payment page could not be opened.');
      const url = new URL(body.url);
      if (url.protocol !== 'https:' || !/(^|\.)(rzp\.io|razorpay\.com)$/.test(url.hostname)) throw new Error('The payment page could not be opened.');
      await openBrowser(url.toString());
      return { opened: true };
    },
    /** Who's signed in, with their balance. Offline still shows who, with no balance. */
    async status() {
      if (!configured()) return { open: false, signedIn: false };
      const jobs = config.jobs === true;
      const now = await session();
      if (!now) return { open: true, jobs, signedIn: false };
      if (!jobs) return { open: true, jobs, signedIn: true, email: now.email, balance: null };
      try {
        const res = await fetcher(`${config.api}/flows/me`, { headers: { Authorization: `Bearer ${now.access}` } });
        if (!res.ok) return { open: true, jobs, signedIn: true, email: now.email, balance: null };
        const me = await res.json();
        return { open: true, jobs, signedIn: true, email: me.email || now.email, balance: me.balance, prices: me.jobs, packs: me.packs };
      } catch { return { open: true, jobs, signedIn: true, email: now.email, balance: null }; }
    },
  };
}

module.exports = { createFlowsAccount, pkcePair };
