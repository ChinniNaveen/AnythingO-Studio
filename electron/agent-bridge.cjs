// Lets the person's own AI MCP client (Claude Code, Codex, Antigravity, Claude Desktop, Cursor, Windsurf, VS Code,
// Gemini CLI, or another MCP client) drive Studio. Each has its own switch, and all are off until turned on. It only
// listens on this PC, and every request needs a secret that is written to a file in their own profile, made new each
// time it starts. A web page can't reach it, because browsers send Origin or a Host that doesn't match, and both are
// refused. The plugin says which AI it is from its setup command; that picks the switch, and isn't a password.
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const MAX_BODY = 4 * 1024 * 1024; // A whole film plan can be large.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
function loadClients() {
  try {
    return require('../integrations/agent-plugin/server/clients.json');
  } catch {
    return require(path.join(process.resourcesPath || path.join(__dirname, '..', '..'), 'agent-plugin', 'server', 'clients.json'));
  }
}
const CLIENTS = Object.fromEntries(loadClients().map((c) => [c.id, c.name]));
const sameSecret = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** The second place the connection file is written (#240): a folder in the person's home that Windows never redirects.
 * The Claude desktop app is an MSIX package, and what it starts sees %APPDATA% merged with the package's own cache, where an
 * old copy wins over the real file. The home folder itself is not part of that, so the plugin always sees the real file. */
const spareFolder = (env = process.env, home = require('node:os').homedir()) => env.ANYTHINGO_SPARE_DIR || path.join(home, '.anythingo');

/** folder: where the settings and the connection file live. spare: a second folder for the connection file and a copy of
 * the switches (see spareFolder). run(name, args, client) does the work and returns plain data. */
function createAgentBridge({ folder, spare = '', run }) {
  const settingsFile = path.join(folder, 'agent-bridge-settings.json');
  const places = [folder, spare].filter(Boolean);
  const writeBoth = (name, text, options) => places.forEach((place) => {
    try { fs.mkdirSync(place, { recursive: true }); fs.writeFileSync(path.join(place, name), text, options); }
    catch (error) { if (place === folder) throw error; /* The spare copy only helps; Studio works without it. */ }
  });
  let server = null;
  let token = '';
  let chatToken = ''; // Studio's own chat panel, while it is answering: its own door, not one of the client switches
  const lastUse = {};

  /** Per-client switches and 3D scene write gate. The first version had one switch for all, so that still turns every client on. */
  const readSettings = () => {
    let saved = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      if (parsed && typeof parsed === 'object') saved = parsed;
    } catch { /* Never turned on. */ }
    const clients = Object.fromEntries(Object.keys(CLIENTS).map((id) => [id, saved.clients ? saved.clients[id] === true : saved.enabled === true]));
    return { clients, studio3dWrite: saved.studio3dWrite === true };
  };
  const switches = () => readSettings().clients;
  const writeSettings = (next) => writeBoth('agent-bridge-settings.json', JSON.stringify(next));
  const anyOn = () => Object.values(switches()).some(Boolean);
  const answer = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', Connection: 'close' }); res.end(JSON.stringify(body)); };

  function handle(req, res, port) {
    if (req.method !== 'POST' || req.headers.authorization === undefined) req.resume(); // Refused unread, so the answer still gets back.
    if (!LOOPBACK.has(req.socket.remoteAddress)) return answer(res, 403, { error: 'Only this PC can use this.' });
    if (req.headers.host !== `127.0.0.1:${port}`) return answer(res, 403, { error: 'Wrong address.' });
    if (req.headers.origin || req.headers['sec-fetch-site']) return answer(res, 403, { error: 'Web pages cannot use this.' });
    if (req.method !== 'POST' || req.url !== '/tool') return answer(res, 404, { error: 'Not found.' });
    const client = String(req.headers['x-anythingo-client'] || '');
    if (client === 'chat' && !chatToken) { req.resume(); return answer(res, 403, { error: 'Studio chat is not answering.' }); }
    const secret = client === 'chat' ? chatToken : token;
    if (!sameSecret(req.headers.authorization || '', 'Bearer ' + secret)) { req.resume(); return answer(res, 401, { error: 'Wrong secret. Restart the plugin.' }); }
    if (client !== 'chat' && !CLIENTS[client]) { req.resume(); return answer(res, 403, { error: 'This setup is out of date. In Studio, open Plugins, choose your AI client, and run its setup again.' }); }
    if (client !== 'chat' && !switches()[client]) { req.resume(); return answer(res, 403, { error: `${CLIENTS[client]} is not installed in Studio. Open Plugins, choose ${CLIENTS[client]}, and press Install.` }); }
    const chunks = []; let size = 0; let tooBig = false;
    req.on('data', (chunk) => { size += chunk.length; if (size > MAX_BODY) { tooBig = true; return; } chunks.push(chunk); });
    req.on('end', async () => {
      if (tooBig) return answer(res, 413, { error: 'That request is too large.' });
      try {
        const { name, args } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        lastUse[client] = { at: new Date().toISOString(), tool: String(name) };
        answer(res, 200, { result: await run(String(name), args && typeof args === 'object' ? args : {}, client) });
      } catch (error) { answer(res, 400, { error: String(error?.message || error) }); }
    });
    return undefined;
  }

  function start() {
    if (server) return Promise.resolve();
    token = crypto.randomBytes(32).toString('hex');
    // The switches are copied to the spare folder at each start too, so a switch turned on before 0.6.200 is seen there.
    if (spare) writeSettings(readSettings());
    return new Promise((resolve, reject) => {
      const made = http.createServer((req, res) => handle(req, res, made.address().port));
      made.once('error', reject);
      made.listen(0, '127.0.0.1', () => {
        server = made;
        // at: when it was written, so the plugin can try the newest file first when it finds more than one.
        writeBoth('agent-bridge.json', JSON.stringify({ port: made.address().port, token, pid: process.pid, at: new Date().toISOString() }), { mode: 0o600 });
        resolve();
      });
    });
  }

  function stop() {
    // Only this Studio's own file is removed: a second copy closing (a test copy, or a quick restart) must never cut off
    // the Studio that is open, which made the plugin say "not open" while it was (16 Nov 2026).
    for (const place of places) {
      const file = path.join(place, 'agent-bridge.json');
      try { if (token && JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.unlinkSync(file); } catch { /* It was already gone. */ }
    }
    if (!server) return;
    server.close();
    server.closeAllConnections?.();
    server = null;
    token = '';
  }

  return {
    clients: () => Object.fromEntries(Object.entries(switches()).map(([id, on]) => [id, { name: CLIENTS[id], enabled: on, lastUse: lastUse[id] || null }])),
    enabled: anyOn,
    running: () => !!server,
    port: () => server?.address().port || 0,
    resume: async () => { if (anyOn() || chatToken) await start(); else stop(); },
    /** Studio's chat panel opens the door while it answers, even with all switches off, and closes it after. */
    openChat: async () => { chatToken = crypto.randomBytes(32).toString('hex'); await start(); return chatToken; },
    closeChat: () => { chatToken = ''; if (!anyOn()) stop(); },
    /** Turns one AI on or off. The door stays open while any is on. */
    set: async (client, on) => {
      if (!CLIENTS[client]) throw new Error('Choose a supported AI client in Plugins.');
      const current = readSettings();
      writeSettings({ ...current, clients: { ...current.clients, [client]: !!on } });
      if (anyOn() || chatToken) await start(); else stop();
    },
    studio3dWrite: () => readSettings().studio3dWrite,
    setStudio3dWrite: async (on) => {
      const current = readSettings();
      writeSettings({ ...current, studio3dWrite: !!on });
    },
    stop,
  };
}

module.exports = { createAgentBridge, spareFolder, CLIENTS };
