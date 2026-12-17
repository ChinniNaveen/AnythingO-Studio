// Live ComfyUI progress for pictures and videos Flows sends to ComfyUI on this PC.
// ComfyUI only reports step progress to the client that queued the job, so Flows adds its own
// client_id to /prompt requests and listens on ComfyUI's /ws for that id.
const crypto = require('node:crypto');

const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** True for a POST to ComfyUI's /prompt on this PC. */
function isComfyPrompt(config) {
  try {
    const url = new URL(config.url);
    return config.method === 'POST' && LOCAL.has(url.hostname) && /\/prompt\/?$/.test(url.pathname);
  } catch { return false; }
}

/** Adds client_id to a /prompt body when it has none. Returns the body unchanged if it isn't JSON. */
function withClientId(body, clientId) {
  try {
    const data = JSON.parse(body);
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.client_id) return body;
    return JSON.stringify({ ...data, client_id: clientId });
  } catch { return body; }
}

/** Reads one ComfyUI websocket message into the progress table. */
function applyMessage(table, message) {
  const { type, data } = message || {};
  const id = data?.prompt_id;
  if (!id) return;
  const now = table.get(id) || {};
  if (type === 'execution_start') table.set(id, { ...now, started: true });
  else if (type === 'progress') table.set(id, { ...now, started: true, value: Number(data.value) || 0, max: Number(data.max) || 0 });
  else if (type === 'executing' && data.node == null) table.set(id, { ...now, done: true, value: 0, max: 0 });
  else if (type === 'executing') table.set(id, { ...now, started: true, value: 0, max: 0 });
  else if (type === 'execution_error' || type === 'execution_interrupted') table.set(id, { ...now, done: true, failed: true });
  if (table.size > 50) table.delete(table.keys().next().value);
}

function createComfyProgress({ WebSocketImpl = globalThis.WebSocket } = {}) {
  const clientId = `flows-${crypto.randomUUID()}`;
  const table = new Map();
  const sockets = new Map(); // host:port → WebSocket
  function watch(url) {
    if (!WebSocketImpl) return;
    const target = new URL(url);
    const key = target.host;
    if (sockets.has(key)) return;
    const ws = new WebSocketImpl(`ws://${target.host}/ws?clientId=${encodeURIComponent(clientId)}`);
    sockets.set(key, ws);
    ws.onmessage = (event) => { if (typeof event.data === 'string') { try { applyMessage(table, JSON.parse(event.data)); } catch { /* not JSON */ } } };
    ws.onclose = () => { if (sockets.get(key) === ws) sockets.delete(key); };
    ws.onerror = () => { try { ws.close(); } catch { /* already closed */ } };
  }
  /** Call before sending a request: returns the body to send. */
  function prepare(config) {
    if (!isComfyPrompt(config) || typeof config.body !== 'string') return config.body;
    watch(config.url);
    return withClientId(config.body, clientId);
  }
  const progress = (promptId) => table.get(String(promptId)) || null;
  const stop = () => { for (const ws of sockets.values()) { try { ws.close(); } catch { /* ignore */ } } sockets.clear(); };
  return { clientId, prepare, progress, stop };
}

/** Plain words for the step card: "Making it: step 12 of 20 (60%)". */
function progressText(p) {
  if (!p) return '';
  if (p.done && p.failed) return 'Generation stopped.';
  if (p.done) return 'Generation finished. Preparing the result…';
  if (p.max > 0) return `Making it: step ${p.value} of ${p.max} (${Math.min(100, Math.max(0, Math.round((p.value / p.max) * 100)))}%)`;
  if (p.started) return 'Making it: working on the next stage…';
  return '';
}

module.exports = { createComfyProgress, isComfyPrompt, withClientId, applyMessage, progressText };
