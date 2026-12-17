import test, { after } from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { createAgentBridge, CLIENTS } = require('../electron/agent-bridge.cjs');
const SERVER = join(dirname(fileURLToPath(import.meta.url)), '..', 'integrations', 'agent-plugin', 'server', 'mcp-server.mjs');
const EXPECTED_CLIENTS = ['claude', 'codex', 'antigravity', 'claude-desktop', 'cursor', 'windsurf', 'vscode', 'gemini-cli', 'custom'];

// #240: every temp folder a test makes is removed after the run (150+ were left in Temp, with tokens in them).
const PREFIXES = ['agent-bridge-test-']; // Only this file uses it, so files running alongside never trip the check.
const ours = () => readdirSync(tmpdir()).filter((name) => PREFIXES.some((prefix) => name.startsWith(prefix)));
const before = new Set(ours());
const made = [];
const temp = (prefix) => { const folder = mkdtempSync(join(tmpdir(), `agent-bridge-test-${prefix}`)); made.push(folder); return folder; };
after(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
  assert.deepEqual(ours().filter((name) => !before.has(name)), [], 'the tests left temp folders behind');
});

const send = ({ port, token, headers = {}, body = { name: 'studio_status', args: {} }, method = 'POST', path = '/tool', host }) => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port, method, path, headers: { Host: host || `127.0.0.1:${port}`, ...(token ? { Authorization: `Bearer ${token}` } : {}), 'X-AnythingO-Client': 'claude', ...headers } }, (res) => {
    let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ code: res.statusCode, body: text ? JSON.parse(text) : null }));
  });
  req.on('error', reject);
  req.end(JSON.stringify(body));
});

async function open(run = async (name, args) => ({ name, args }), { spare = '' } = {}) {
  const folder = temp('bridge-');
  const bridge = createAgentBridge({ folder, spare, run });
  await bridge.set('claude', true);
  return { folder, bridge, ...JSON.parse(readFileSync(join(folder, 'agent-bridge.json'), 'utf8')) };
}

test('it stays off until it is turned on, and turning it off closes the door', async () => {
  const folder = temp('bridge-');
  const bridge = createAgentBridge({ folder, run: async () => ({}) });
  await bridge.resume();
  assert.equal(bridge.enabled(), false);
  assert.equal(bridge.running(), false);
  assert.equal(existsSync(join(folder, 'agent-bridge.json')), false);
  await bridge.set('claude', true);
  assert.equal(bridge.running(), true);
  const { port } = JSON.parse(readFileSync(join(folder, 'agent-bridge.json'), 'utf8'));
  await bridge.set('claude', false);
  assert.equal(existsSync(join(folder, 'agent-bridge.json')), false);
  await assert.rejects(send({ port }));
});

test('the switch is remembered, and each start makes a new secret', async () => {
  const { folder, bridge, token } = await open();
  bridge.stop();
  const again = createAgentBridge({ folder, run: async () => ({}) });
  await again.resume();
  assert.equal(again.running(), true);
  assert.notEqual(JSON.parse(readFileSync(join(folder, 'agent-bridge.json'), 'utf8')).token, token);
  again.stop();
});

test('it only listens on this PC', async () => {
  const { bridge } = await open();
  assert.ok(bridge.port() > 0);
  bridge.stop();
});

test('a request with the right secret works', async () => {
  const { bridge, port, token } = await open();
  const res = await send({ port, token, body: { name: 'estimate_scene', args: { scene: '2' } } });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.result, { name: 'estimate_scene', args: { scene: '2' } });
  assert.equal(bridge.clients().claude.lastUse.tool, 'estimate_scene');
  assert.equal(bridge.clients().codex.lastUse, null);
  bridge.stop();
});

test('no secret, a wrong secret, a web page or a wrong address are all refused', async () => {
  let ran = 0;
  const { bridge, port, token } = await open(async () => { ran += 1; return {}; });
  assert.equal((await send({ port })).code, 401);
  assert.equal((await send({ port, token: 'x'.repeat(64) })).code, 401);
  assert.equal((await send({ port, token, headers: { Origin: 'https://evil.example' } })).code, 403);
  assert.equal((await send({ port, token, headers: { 'Sec-Fetch-Site': 'cross-site' } })).code, 403);
  assert.equal((await send({ port, token, host: 'evil.example' })).code, 403);
  assert.equal((await send({ port, token, method: 'GET' })).code, 404);
  assert.equal((await send({ port, token, path: '/other' })).code, 404);
  assert.equal(ran, 0);
  bridge.stop();
});

test('all 9 MCP clients each have their own isolated switch and support legacy enabled: true', async (t) => {
  assert.deepEqual(Object.keys(CLIENTS), EXPECTED_CLIENTS);
  const { bridge, port, token, folder } = await open();
  t.after(() => bridge.stop());
  assert.deepEqual(
    Object.fromEntries(Object.entries(bridge.clients()).map(([id, c]) => [id, c.enabled])),
    Object.fromEntries(EXPECTED_CLIENTS.map((id) => [id, id === 'claude'])),
  );
  const codex = await send({ port, token, headers: { 'X-AnythingO-Client': 'codex' } });
  assert.equal(codex.code, 403);
  assert.match(codex.body.error, /Codex is not installed/);
  const cursorOff = await send({ port, token, headers: { 'X-AnythingO-Client': 'cursor' } });
  assert.equal(cursorOff.code, 403);
  assert.match(cursorOff.body.error, /Cursor is not installed.*Open Plugins/);
  const unknown = await send({ port, token, headers: { 'X-AnythingO-Client': '' } });
  assert.equal(unknown.code, 403);
  assert.match(unknown.body.error, /open Plugins/);

  // Each non-claude client stays isolated and opens the door independently.
  for (const id of EXPECTED_CLIENTS.filter((c) => c !== 'claude')) {
    assert.equal((await send({ port, token, headers: { 'X-AnythingO-Client': id } })).code, 403);
    await bridge.set(id, true);
    const res = await send({ port, token, headers: { 'X-AnythingO-Client': id }, body: { name: 'list_scenes', args: { who: id } } });
    assert.equal(res.code, 200);
    assert.equal(bridge.clients()[id].name, CLIENTS[id]);
    assert.equal(bridge.clients()[id].lastUse.tool, 'list_scenes');
  }

  await bridge.set('claude', false);
  assert.equal((await send({ port, token })).code, 403);
  assert.equal(bridge.running(), true);
  for (const id of EXPECTED_CLIENTS.filter((c) => c !== 'claude' && c !== 'custom')) {
    await bridge.set(id, false);
    assert.equal(bridge.running(), true);
  }
  await bridge.set('custom', false);
  assert.equal(bridge.running(), false);
  await assert.rejects(bridge.set('someone', true));
  bridge.stop();
  // The first version had one switch for all clients.
  writeFileSync(join(folder, 'agent-bridge-settings.json'), JSON.stringify({ enabled: true }));
  const old = createAgentBridge({ folder, run: async () => ({}) });
  assert.deepEqual(EXPECTED_CLIENTS.map((id) => old.clients()[id].enabled), EXPECTED_CLIENTS.map(() => true));
});

test('a very large request is refused', async () => {
  const { bridge, port, token } = await open();
  const res = await send({ port, token, body: { name: 'x', args: { text: 'y'.repeat(5 * 1024 * 1024) } } });
  assert.equal(res.code, 413);
  bridge.stop();
});

test('a tool that fails says why', async () => {
  const { bridge, port, token } = await open(async () => { throw new Error('Studio is busy.'); });
  const res = await send({ port, token });
  assert.equal(res.code, 400);
  assert.equal(res.body.error, 'Studio is busy.');
  bridge.stop();
});

/** Talks to the plugin the way MCP clients do. */
function plugin(folder, env = {}, client = 'claude') {
  const child = spawn(process.execPath, [SERVER, '--client', client], { env: { ...process.env, ANYTHINGO_DATA_DIR: folder, ANYTHINGO_SPARE_DIR: temp('spare-'), ...env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map(); let rest = ''; let next = 1;
  child.stdout.on('data', (chunk) => {
    rest += chunk;
    for (;;) { const at = rest.indexOf('\n'); if (at < 0) break; const message = JSON.parse(rest.slice(0, at)); rest = rest.slice(at + 1); waiting.get(message.id)?.(message); }
  });
  return {
    call: (method, params) => new Promise((resolve) => { const id = next; next += 1; waiting.set(id, resolve); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); }),
    note: (method) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`),
    close: () => child.kill(),
  };
}

test('the plugin answers the start-up questions and lists its tools', async t => {
  const p = plugin(temp('plugin-'));
  t.after(() => p.close());
  const hello = await p.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(hello.result.protocolVersion, '2025-06-18');
  assert.equal(hello.result.serverInfo.name, 'anythingo-studio');
  p.note('notifications/initialized');
  const { result } = await p.call('tools/list', {});
  assert.deepEqual(result.tools.map((t) => t.name), ['studio3d_context', 'studio3d_capture', 'studio_guide', 'studio_status', 'studio_batch', 'list_scenes', 'estimate_scene', 'start_scene', 'film_plan_format', 'create_film', 'add_media', 'open_film', 'what_runs_unattended', 'stop', 'read_morning_report', 'list_shots', 'check_plan', 'set_shot', 'set_shot_frames', 'set_shot_note', 'add_scene', 'add_shot', 'remove_shot', 'split_shot', 'story_changes', 'lines_need_voices', 'set_character_voice', 'set_character_sheet', 'set_place_picture', 'set_picture_size', 'set_made_with', 'make_pictures', 'start_overnight', 'remake_list', 'remake_shots', 'finish_film', 'film_audit',
    'sound_list', 'add_narrator', 'narrate', 'tag_narrator', 'suggest_narrators', 'make_voice', 'make_music', 'sound_status', 'sound_stop',
    'cut_list', 'cut_new', 'cut_read', 'cut_edit', 'cut_undo', 'cut_redo', 'cut_frame', 'cut_export', 'cut_export_stop', 'cut_export_status', 'cut_add_animation', 'cut_from_film', 'cut_thumbnail', 'cut_audit', 'cut_search_footage', 'cut_hybrid_retime',
    'cut_multilang_build', 'cut_multilang_verify', 'code_short_preview', 'code_short_render', 'code_short_verify', 'music_under_narration_build']);
  for (const tool of result.tools) assert.equal(tool.inputSchema.type, 'object');
  assert.equal((await p.call('nonsense', {})).error.code, -32601);
  p.close();
});

test('the plugin passes a tool call to Studio and brings back the answer', async () => {
  const { folder, bridge } = await open();
  const p = plugin(folder);
  const res = await p.call('tools/call', { name: 'start_scene', arguments: { scene: '3' } });
  assert.deepEqual(JSON.parse(res.result.content[0].text), { name: 'start_scene', args: { scene: '3' } });
  const unknown = await p.call('tools/call', { name: 'delete_everything', arguments: {} });
  assert.equal(unknown.result.isError, true);
  p.close(); bridge.stop();
});

test('with Studio closed the plugin says how to open it, and can still read the report', async () => {
  const folder = temp('plugin-');
  const film = temp('film-');
  const p = plugin(folder);
  const closed = await p.call('tools/call', { name: 'start_scene', arguments: { scene: '1' } });
  assert.equal(closed.result.isError, true);
  assert.match(closed.result.content[0].text, /desktop icon/);
  const none = await p.call('tools/call', { name: 'read_morning_report', arguments: {} });
  assert.equal(none.result.isError, true);
  writeFileSync(join(folder, 'overnight-film.json'), JSON.stringify({ root: film }));
  writeFileSync(join(film, 'flows-overnight.json'), JSON.stringify({ active: false, report: { made: [{ shot: '1.1', step: 'video' }] } }));
  const report = JSON.parse((await p.call('tools/call', { name: 'read_morning_report', arguments: {} })).result.content[0].text);
  assert.equal(report.studio_closed, true);
  assert.equal(report.report.made[0].shot, '1.1');
  p.close();
});

// Build order item 4: a thumbnail comes back as a picture the agent can see, like cut_frame, not as base64 text.
test('the MCP adapter returns a thumbnail as image content with its file in words', async t => {
  const { folder, bridge } = await open(async () => ({ time: 1, width: 1280, height: 720, mimeType: 'image/png', image: 'iVBO', file: '/f/My thumbnail.jpg' }));
  const p = plugin(folder);
  t.after(() => { p.close(); bridge.stop(); });
  const got = await p.call('tools/call', { name: 'cut_thumbnail', arguments: { cut: 'c', time: 1, words: 'Hi', save: true } });
  assert.deepEqual(got.result.content[1], { type: 'image', mimeType: 'image/png', data: 'iVBO' });
  assert.deepEqual(JSON.parse(got.result.content[0].text), { time: 1, width: 1280, height: 720, file: '/f/My thumbnail.jpg' });
});

test('the MCP adapter returns camera captures as image content and failures as errors', async t => {
  const { folder, bridge } = await open(async name => name === 'studio3d_capture'
    ? { status: 'completed', frame: 4, image: '/9j/' }
    : { status: 'failed', message: 'Scene viewing is off.' });
  const p = plugin(folder);
  t.after(() => { p.close(); bridge.stop(); });
  const capture = await p.call('tools/call', { name: 'studio3d_capture', arguments: { sceneId: 'scene' } });
  assert.deepEqual(capture.result.content[1], { type: 'image', mimeType: 'image/jpeg', data: '/9j/' });
  const denial = await p.call('tools/call', { name: 'studio3d_context' });
  assert.equal(denial.result.isError, true);
});

// 16 Nov 2026: the plugin said "not open, or its plugin switch is off" while Studio was open with the switch on, because
// any answer slower than 30 seconds counted as "not open". It now names the real reason.
test('the plugin says plainly whether Studio is closed, switched off, left a stale file, or is just busy', async (t) => {
  const text = (r) => r.result.content[0].text;
  // No connection file: Studio is not open.
  const empty = temp('plugin-');
  const a = plugin(empty); t.after(() => a.close());
  assert.match(text(await a.call('tools/call', { name: 'list_shots', arguments: {} })), /not open \(its plugin connection file is missing\)/);
  const status = JSON.parse(text(await a.call('tools/call', { name: 'studio_status', arguments: {} })));
  assert.equal(status.studio_open, false, 'studio_status answers even with Studio closed');
  assert.match(status.words, /desktop icon/);
  // Switch off in Studio's settings.
  const off = temp('plugin-');
  writeFileSync(join(off, 'agent-bridge-settings.json'), JSON.stringify({ clients: { claude: false, codex: true } }));
  writeFileSync(join(off, 'agent-bridge.json'), JSON.stringify({ port: 9, token: 'x' }));
  const b = plugin(off); t.after(() => b.close());
  assert.match(text(await b.call('tools/call', { name: 'list_shots', arguments: {} })), /Claude Code switch is off/);
  // Switch on, but the file is left from an earlier run: nothing answers on its port.
  const stale = temp('plugin-');
  writeFileSync(join(stale, 'agent-bridge-settings.json'), JSON.stringify({ clients: { claude: true } }));
  writeFileSync(join(stale, 'agent-bridge.json'), JSON.stringify({ port: 9, token: 'x' }));
  const c = plugin(stale); t.after(() => c.close());
  assert.match(text(await c.call('tools/call', { name: 'list_shots', arguments: {} })), /The connection file is stale: nothing answered on port 9/);
  // Open and on, but slow: busy, never "switched off".
  let release; const slow = await open(() => new Promise((resolve) => { release = resolve; }));
  t.after(() => { release?.({}); slow.bridge.stop(); });
  const d = plugin(slow.folder, { ANYTHINGO_TOOL_TIMEOUT_MS: '300' }); t.after(() => d.close());
  const busy = text(await d.call('tools/call', { name: 'list_shots', arguments: {} }));
  assert.match(busy, /open and its plugin is on, but it did not answer/);
  assert.doesNotMatch(busy, /switch is off|not open/);
});

test('the plugin finds Studio again after it restarts on a new port', async (t) => {
  const first = await open(async (name) => ({ answered: name }));
  const p = plugin(first.folder); t.after(() => { p.close(); first.bridge.stop(); });
  const before = JSON.parse((await p.call('tools/call', { name: 'list_scenes', arguments: {} })).result.content[0].text);
  assert.equal(before.answered, 'list_scenes');
  first.bridge.stop();
  const again = createAgentBridge({ folder: first.folder, run: async (name) => ({ answered: `${name} again` }) });
  await again.resume(); t.after(() => again.stop());
  const after = JSON.parse((await p.call('tools/call', { name: 'list_scenes', arguments: {} })).result.content[0].text);
  assert.equal(after.answered, 'list_scenes again');
  const status = JSON.parse((await p.call('tools/call', { name: 'studio_status', arguments: {} })).result.content[0].text);
  assert.equal(status.studio_open, true); assert.equal(status.plugin_reachable, true);
});

test('a second Studio closing never removes the open Studio\'s connection file', async () => {
  const { folder, bridge, port } = await open();
  const other = createAgentBridge({ folder, run: async () => ({}) });
  other.stop();
  assert.equal(JSON.parse(readFileSync(join(folder, 'agent-bridge.json'), 'utf8')).port, port);
  bridge.stop();
});

// #240 (18 Nov 2026): Studio was open on port 61897, but the plugin read an old file saying 56265 and said "not running".
test('Studio writes its connection file to a second place, and removes both when it closes', async () => {
  const spare = temp('spare-');
  const { folder, bridge, port, token } = await open(undefined, { spare });
  const copy = JSON.parse(readFileSync(join(spare, 'agent-bridge.json'), 'utf8'));
  assert.deepEqual([copy.port, copy.token], [port, token]);
  assert.ok(Date.parse(copy.at) > 0, 'it says when it was written');
  assert.equal(JSON.parse(readFileSync(join(spare, 'agent-bridge-settings.json'), 'utf8')).clients.claude, true, 'the switches are copied too');
  // A switch turned on before the spare folder existed is copied there at the next start.
  const later = temp('spare-');
  bridge.stop();
  const next = createAgentBridge({ folder, spare: later, run: async () => ({}) });
  await next.resume();
  assert.equal(JSON.parse(readFileSync(join(later, 'agent-bridge-settings.json'), 'utf8')).clients.claude, true);
  next.stop();
  assert.equal(existsSync(join(later, 'agent-bridge.json')), false);
  bridge.stop();
  assert.equal(existsSync(join(folder, 'agent-bridge.json')), false);
  assert.equal(existsSync(join(spare, 'agent-bridge.json')), false);
});

test('a spare folder that cannot be written never stops Studio', async () => {
  const blocker = join(temp('spare-'), 'file');
  writeFileSync(blocker, 'not a folder');
  const { bridge, port } = await open(undefined, { spare: join(blocker, 'inside') });
  assert.ok(port > 0);
  bridge.stop();
});

test('a stale file next to a live one: the plugin finds the live Studio, whichever file looks newer', async (t) => {
  const spare = temp('spare-');
  const live = await open(async (name) => ({ answered: name }), { spare });
  t.after(() => live.bridge.stop());
  const shadow = temp('plugin-');
  writeFileSync(join(shadow, 'agent-bridge.json'), JSON.stringify({ port: 9, token: 'old', at: '2099-01-01T00:00:00.000Z' }));
  const p = plugin(shadow, { ANYTHINGO_SPARE_DIR: spare }); t.after(() => p.close());
  const res = JSON.parse((await p.call('tools/call', { name: 'list_scenes', arguments: {} })).result.content[0].text);
  assert.equal(res.answered, 'list_scenes');
});

test('MSIX shadowing: the settings folder shows an old copy, but the home-folder copy reaches the open Studio', async (t) => {
  // What the Claude app's processes see: the package cache's old agent-bridge.json and switches in place of the real ones.
  const spare = temp('spare-');
  const real = await open(async (name) => ({ answered: name }), { spare });
  t.after(() => real.bridge.stop());
  const seenFromPackage = temp('plugin-');
  writeFileSync(join(seenFromPackage, 'agent-bridge.json'), JSON.stringify({ port: 9, token: 'from-17-nov' }));
  writeFileSync(join(seenFromPackage, 'agent-bridge-settings.json'), JSON.stringify({ clients: { claude: false } }));
  const p = plugin(seenFromPackage, { ANYTHINGO_SPARE_DIR: spare }); t.after(() => p.close());
  const status = JSON.parse((await p.call('tools/call', { name: 'studio_status', arguments: {} })).result.content[0].text);
  assert.equal(status.studio_open, true);
  assert.equal(status.plugin_reachable, true);
  // With only the old copy, the file is stale; the old switches say off, so the words say how to turn it on.
  const alone = plugin(seenFromPackage); t.after(() => alone.close());
  const stale = JSON.parse((await alone.call('tools/call', { name: 'studio_status', arguments: {} })).result.content[0].text);
  assert.equal(stale.plugin_reachable, false);
  assert.equal(stale.connection_file_stale, true);
  assert.match(stale.words, /switch is off/);
  writeFileSync(join(seenFromPackage, 'agent-bridge-settings.json'), JSON.stringify({ clients: { claude: true } }));
  const again = JSON.parse((await alone.call('tools/call', { name: 'studio_status', arguments: {} })).result.content[0].text);
  assert.equal(again.connection_file_stale, true);
  assert.deepEqual(again.tried, [{ file: join(seenFromPackage, 'agent-bridge.json'), port: 9 }]);
  assert.match(again.words, /The connection file is stale/);
  assert.ok(again.words.includes(join(seenFromPackage, 'agent-bridge.json')), 'it names the file it tried');
});

test('no connection file anywhere: the plugin says Studio is not open, and tried nothing', async (t) => {
  const p = plugin(temp('plugin-')); t.after(() => p.close());
  const status = JSON.parse((await p.call('tools/call', { name: 'studio_status', arguments: {} })).result.content[0].text);
  assert.deepEqual([status.studio_open, status.connection_file_stale, status.tried], [false, false, []]);
  assert.match(status.words, /not open \(its plugin connection file is missing\)/);
});

test('standalone mcp-server.mjs supports all clients from clients.json with real names in whyNoAnswer', async (t) => {
  const live = await open(async (name, args, client) => ({ answered: name, client, args }));
  t.after(() => live.bridge.stop());
  for (const id of EXPECTED_CLIENTS) {
    const label = CLIENTS[id];
    const p = plugin(live.folder, {}, id);
    t.after(() => p.close());
    if (id !== 'claude') {
      const denied = (await p.call('tools/call', { name: 'list_scenes', arguments: {} })).result.content[0].text;
      assert.ok(denied.includes(`${label} is not installed`) || denied.includes(`${label} switch is off`), `expected ${label} in: ${denied}`);
    }

    // With Studio closed and switch explicitly off in settings, whyNoAnswer prints the real client name.
    const offDir = temp(`off-${id}-`);
    writeFileSync(join(offDir, 'agent-bridge-settings.json'), JSON.stringify({ clients: { [id]: false } }));
    writeFileSync(join(offDir, 'agent-bridge.json'), JSON.stringify({ port: 9, token: 'x' }));
    const pOff = plugin(offDir, {}, id);
    t.after(() => pOff.close());
    const whyText = (await pOff.call('tools/call', { name: 'list_shots', arguments: {} })).result.content[0].text;
    assert.ok(whyText.includes(`The ${label} switch is off in AnythingO Studio`), `expected real name ${label} in: ${whyText}`);

    await live.bridge.set(id, true);
    const ok = JSON.parse((await p.call('tools/call', { name: 'list_scenes', arguments: { client: id } })).result.content[0].text);
    assert.equal(ok.answered, 'list_scenes');
    assert.equal(ok.client, id);
    assert.deepEqual(ok.args, { client: id });
    assert.equal(live.bridge.clients()[id].lastUse.tool, 'list_scenes');
    p.close();
    pOff.close();
  }
});

test('studio3dWrite defaults to false, persists across set/start/resume, and writes both folder and spare', async (t) => {
  const folder = temp('write-gate-');
  const spare = temp('write-gate-spare-');
  const bridge = createAgentBridge({ folder, spare, run: async () => ({ ok: true }) });
  t.after(() => bridge.stop());

  assert.equal(bridge.studio3dWrite(), false);

  await bridge.set('claude', true);
  assert.equal(bridge.studio3dWrite(), false);
  assert.equal(JSON.parse(readFileSync(join(folder, 'agent-bridge-settings.json'), 'utf8')).studio3dWrite, false);
  assert.equal(JSON.parse(readFileSync(join(spare, 'agent-bridge-settings.json'), 'utf8')).studio3dWrite, false);

  await bridge.setStudio3dWrite(true);
  assert.equal(bridge.studio3dWrite(), true);
  for (const dir of [folder, spare]) {
    const saved = JSON.parse(readFileSync(join(dir, 'agent-bridge-settings.json'), 'utf8'));
    assert.equal(saved.studio3dWrite, true);
    assert.equal(saved.clients.claude, true);
    assert.equal(saved.clients.cursor, false);
  }

  // set() preserves studio3dWrite: true.
  await bridge.set('cursor', true);
  assert.equal(bridge.studio3dWrite(), true);
  for (const dir of [folder, spare]) {
    const saved = JSON.parse(readFileSync(join(dir, 'agent-bridge-settings.json'), 'utf8'));
    assert.equal(saved.studio3dWrite, true);
    assert.equal(saved.clients.claude, true);
    assert.equal(saved.clients.cursor, true);
  }

  // Reopening with a fresh spare copies both clients and studio3dWrite on start()/resume().
  bridge.stop();
  const spare2 = temp('write-gate-spare2-');
  const resumed = createAgentBridge({ folder, spare: spare2, run: async () => ({ ok: true }) });
  t.after(() => resumed.stop());
  await resumed.resume();
  assert.equal(resumed.studio3dWrite(), true);
  const copied = JSON.parse(readFileSync(join(spare2, 'agent-bridge-settings.json'), 'utf8'));
  assert.equal(copied.studio3dWrite, true);
  assert.equal(copied.clients.claude, true);
  assert.equal(copied.clients.cursor, true);

  await resumed.setStudio3dWrite(false);
  assert.equal(resumed.studio3dWrite(), false);
  for (const dir of [folder, spare2]) {
    const saved = JSON.parse(readFileSync(join(dir, 'agent-bridge-settings.json'), 'utf8'));
    assert.equal(saved.studio3dWrite, false);
    assert.equal(saved.clients.cursor, true);
  }
});

test('mcp-server.mjs hides studio3d_apply/studio3d_undo by default for external clients and exposes them when studio3dWrite is true', async (t) => {
  const folder = temp('mcp-write-');
  const spare = temp('mcp-write-spare-');
  const bridge = createAgentBridge({ folder, spare, run: async () => ({}) });
  await bridge.set('claude', true);
  t.after(() => bridge.stop());

  const ext = plugin(folder, { ANYTHINGO_SPARE_DIR: spare }, 'claude');
  t.after(() => ext.close());
  const initialNames = (await ext.call('tools/list', {})).result.tools.map((tool) => tool.name);
  assert.equal(initialNames.includes('studio3d_context'), true);
  assert.equal(initialNames.includes('studio3d_capture'), true);
  assert.equal(initialNames.includes('studio3d_apply'), false);
  assert.equal(initialNames.includes('studio3d_undo'), false);

  // Studio's internal chat client keeps write tools even when studio3dWrite is false.
  const chat = plugin(folder, { ANYTHINGO_SPARE_DIR: spare }, 'chat');
  t.after(() => chat.close());
  const chatNames = (await chat.call('tools/list', {})).result.tools.map((tool) => tool.name);
  assert.equal(chatNames.includes('studio3d_apply'), true);
  assert.equal(chatNames.includes('studio3d_undo'), true);

  // Turning studio3dWrite on exposes studio3d_apply and studio3d_undo in subsequent tools/list calls.
  await bridge.setStudio3dWrite(true);
  const enabledNames = (await ext.call('tools/list', {})).result.tools.map((tool) => tool.name);
  assert.equal(enabledNames.includes('studio3d_apply'), true);
  assert.equal(enabledNames.includes('studio3d_undo'), true);

  // spareFolder takes precedence over a stale/MSIX-shadowed dataFolder.
  writeFileSync(join(folder, 'agent-bridge-settings.json'), JSON.stringify({ clients: { claude: true }, studio3dWrite: false }));
  const spareWinsNames = (await ext.call('tools/list', {})).result.tools.map((tool) => tool.name);
  assert.equal(spareWinsNames.includes('studio3d_apply'), true);

  // Turning studio3dWrite off hides them again.
  await bridge.setStudio3dWrite(false);
  const disabledNames = (await ext.call('tools/list', {})).result.tools.map((tool) => tool.name);
  assert.equal(disabledNames.includes('studio3d_apply'), false);
  assert.equal(disabledNames.includes('studio3d_undo'), false);
});

test('main.cjs enforces studio3dWrite gate (no spoofing) and wires local-reference-video depth options', async (t) => {
  const dir = temp('main-vm-');
  const spare = temp('main-vm-spare-');
  const outRoot = temp('main-vm-scenes-');
  const blenderExe = join(dir, 'blender.exe');
  writeFileSync(blenderExe, 'stub');

  const handlers = new Map();
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, fn) => handlers.set(name, fn);
  const sent = [];
  let win;
  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      win = this;
      this.webContents = new EventEmitter();
      this.webContents.id = 11;
      this.webContents.send = (channel, payload) => {
        sent.push({ channel, payload });
        if (channel === 'agent-command') {
          const reply = handlers.get('agent-reply');
          reply?.({ sender: this.webContents }, payload.id, { status: 'completed', echo: payload }, null);
        }
      };
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.getURL = () => '';
      this.webContents.session = { setPermissionRequestHandler() {} };
    }
    setMenuBarVisibility() {}
    loadFile() {}
    loadURL() {}
    isDestroyed() { return false; }
    static fromWebContents(c) { return c === win.webContents ? win : null; }
    static getAllWindows() { return win ? [win] : []; }
  }

  let dialogPick = blenderExe;
  const fakeElectron = {
    app: {
      isPackaged: false,
      getPath: (key) => (key === 'userData' || key === 'appData' ? dir : dir),
      setPath() {},
      whenReady: () => Promise.resolve(),
      requestSingleInstanceLock: () => true,
      on() {},
      quit() {},
    },
    BrowserWindow: FakeWindow,
    ipcMain,
    shell: {},
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [dialogPick] }), showMessageBox: async () => ({ response: 0 }) },
  };

  let capturedRun;
  const bridgeModule = createRequire(import.meta.url)('../electron/agent-bridge.cjs');
  const spawned = [];
  const fakeChildProcess = {
    execFile: (prog, args, opts, cb) => cb?.(null, '', ''),
    spawn: (prog, args) => {
      spawned.push({ prog, args });
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      const jobPath = args.at(-1);
      if (args.includes('--motion')) {
        const outDir = args.at(-2);
        writeFileSync(join(outDir, 'renders.json'), JSON.stringify({ shots: [{ start: 1, end: 25 }] }));
        for (const n of [1, 2, 3]) writeFileSync(join(outDir, `shot-01-0${n}.png`), 'png');
        writeFileSync(join(outDir, 'shot-01-motion.mp4'), 'mp4');
        writeFileSync(join(outDir, 'previs.mp4'), 'mp4');
        writeFileSync(join(outDir, 'scene.blend'), 'blend');
      }
      queueMicrotask(() => child.emit('close', 0, jobPath));
      return child;
    },
  };

  const localTakeCalls = [];
  const safeFsMod = await import('../electron/safe-fs.mjs');
  const photorealMod = await import('../electron/photoreal.mjs');
  const mainPath = resolve(dirname(fileURLToPath(import.meta.url)), '../electron/main.cjs');
  const source = readFileSync(mainPath, 'utf8')
    .replaceAll("import('./http.mjs')", 'Promise.resolve({})')
    .replaceAll("import('./scene-plan.mjs')", 'Promise.resolve({ normalizeScenePlan: (p) => p })')
    .replaceAll("import('./safe-fs.mjs')", 'Promise.resolve(__safeFs)')
    .replaceAll("import('./agent-connect.mjs')", 'Promise.resolve({ agentConnect: () => ({ status: async () => ({ connected: false }), connect: async () => ({ connected: true }), disconnect: async () => ({ connected: false }) }) })')
    .replaceAll("import('./local-reference-run.mjs')", 'Promise.resolve({ makeLocalReferenceTake: __makeLocalReferenceTake })')
    .replaceAll("import('./photoreal.mjs')", 'Promise.resolve(__photoreal)');

  const patchedSource = source.replace('const photorealFfmpeg = async () => {', 'const photorealFfmpeg = async () => async () => {}; const _unusedPhotorealFfmpeg = async () => {');

  vm.runInNewContext(patchedSource, {
    require: (name) => {
      if (name === 'electron') return fakeElectron;
      if (name === 'child_process' || name === 'node:child_process') return fakeChildProcess;
      if (name === './agent-bridge.cjs') {
        return {
          createAgentBridge: ({ folder: f, run }) => {
            const inner = bridgeModule.createAgentBridge({ folder: f, spare, run });
            capturedRun = run;
            return inner;
          },
          spareFolder: () => spare,
        };
      }
      if (name === './movie-editor.cjs') return { registerMovieEditor() {} };
      if (name === './plugin-catalog.cjs') return {};
      if (name === './plugins.cjs') return { createPluginStore() {} };
      if (name === './chatgpt-account.cjs') return { createChatGptAccount() {} };
      if (name === './google-account.cjs') return { createGoogleAccount() {} };
      if (name === './inline-images.cjs') return { inlineLocalImages: (b) => b };
      if (name === './context-menu.cjs') return { attachContextMenu() {} };
      if (name === './limiter.cjs') return require('../electron/limiter.cjs');
      return require(name);
    },
    __safeFs: safeFsMod,
    __photoreal: photorealMod,
    __makeLocalReferenceTake: async (job, tools) => {
      localTakeCalls.push({ job, tools });
      if (tools.renderDepth) {
        await tools.renderDepth({ shotIndex: job.shotIndex, out: join(dir, 'depth-out'), width: 1024, height: 576, fps: 24, near: job.depthNear, far: job.depthFar });
      }
      return { video: 'take.mp4' };
    },
    __dirname: dirname(mainPath),
    process,
    Buffer,
    setTimeout,
    clearTimeout,
    AbortController,
    AbortSignal,
    URL,
  });
  await Promise.resolve();
  new FakeWindow();

  const status0 = await handlers.get('agent-bridge-status')();
  assert.equal(status0.studio3dWrite, false);

  // Calling agentTool directly checks runtime gate & strips spoofed _allowExternalEdit.
  const deniedApply = await capturedRun('studio3d_apply', { sceneId: 's', revision: 1, requestId: 'r1', commands: [], _allowExternalEdit: true }, 'claude');
  assert.equal(deniedApply.status, 'failed');
  assert.match(deniedApply.message, /External agents have viewing access only.*Allow external AI to edit open 3D scenes/);
  const deniedUndo = await capturedRun('studio3d_undo', { sceneId: 's', revision: 1, requestId: 'r2', _allowExternalEdit: true }, 'claude');
  assert.equal(deniedUndo.status, 'failed');

  sent.length = 0;
  const ctxReadOnly = await capturedRun('studio3d_context', { _allowExternalEdit: true }, 'claude');
  assert.equal(ctxReadOnly.status, 'completed');
  assert.equal('_allowExternalEdit' in sent.at(-1).payload.args, false, 'spoofed _allowExternalEdit must be stripped');

  const status1 = await handlers.get('agent-bridge-studio3d-write')({}, true);
  assert.equal(status1.studio3dWrite, true);

  const ctxOptIn = await capturedRun('studio3d_context', {}, 'claude');
  assert.equal(ctxOptIn.echo.args._allowExternalEdit, true);
  const applyOptIn = await capturedRun('studio3d_apply', { sceneId: 's', revision: 1, requestId: 'r3', commands: [] }, 'claude');
  assert.equal(applyOptIn.echo.args._allowExternalEdit, true);
  const undoOptIn = await capturedRun('studio3d_undo', { sceneId: 's', revision: 1, requestId: 'r4' }, 'claude');
  assert.equal(undoOptIn.echo.args._allowExternalEdit, true);

  const status2 = await handlers.get('agent-bridge-studio3d-write')({}, false);
  assert.equal(status2.studio3dWrite, false);

  // local-reference-video forwarding + depth Blender validation.
  const ev = { sender: win.webContents };
  dialogPick = blenderExe;
  await handlers.get('choose-blender')(ev);
  dialogPick = outRoot;
  await handlers.get('choose-scene-folder')(ev);
  const rendered = await handlers.get('render-scene')(ev, 'scene-job-1', { shots: [{ id: 's1', title: 'S1', duration: 2 }] }, true);
  t.after(() => handlers.get('agent-bridge-set')({}, 'claude', false).catch(() => {}));

  await handlers.get('local-reference-video')(ev, {
    directory: rendered.directory,
    shotIndex: 0,
    seconds: 2,
    prompt: 'A walk.',
    controlMode: 'canny',
    strength: 0.85,
    cameraBrief: { shotSummary: 'wide' },
    muteBlockoutVideo: true,
    hasSeparateAudio: true,
  });
  assert.equal(localTakeCalls.at(-1).job.controlMode, 'canny');
  assert.equal(localTakeCalls.at(-1).job.strength, 0.85);
  assert.equal(localTakeCalls.at(-1).job.muteBlockoutVideo, true);
  assert.equal(localTakeCalls.at(-1).job.hasSeparateAudio, true);
  assert.deepEqual(JSON.parse(JSON.stringify(localTakeCalls.at(-1).job.cameraBrief)), { shotSummary: 'wide' });
  assert.equal(localTakeCalls.at(-1).tools.renderDepth, undefined);

  await assert.rejects(
    handlers.get('local-reference-video')(ev, {
      directory: rendered.directory,
      shotIndex: 0,
      seconds: 2,
      prompt: 'A walk.',
      controlMode: 'depth',
      blendFile: join(rendered.directory, 'unregistered.blend'),
    }),
    /Build the scene in Blender first/,
  );

  await handlers.get('local-reference-video')(ev, {
    directory: rendered.directory,
    shotIndex: 0,
    seconds: 2,
    prompt: 'A walk.',
    controlMode: 'depth',
    strength: 0.75,
    depthNear: 1.5,
    depthFar: 80,
    blendFile: rendered.blendFile,
  });
  assert.equal(localTakeCalls.at(-1).job.controlMode, 'depth');
  assert.equal(localTakeCalls.at(-1).job.strength, 0.75);
  assert.equal(localTakeCalls.at(-1).job.depthNear, 1.5);
  assert.equal(localTakeCalls.at(-1).job.depthFar, 80);
  assert.equal(localTakeCalls.at(-1).job.blendFile, rendered.blendFile);
  assert.equal(typeof localTakeCalls.at(-1).tools.renderDepth, 'function');
  const depthSpawn = spawned.at(-1);
  assert.equal(depthSpawn.prog, blenderExe);
  assert.ok(depthSpawn.args.includes(rendered.blendFile));
  const depthJob = JSON.parse(readFileSync(depthSpawn.args.at(-1), 'utf8'));
  assert.deepEqual(depthJob, { mode: 'depth', shot: 0, out: join(dir, 'depth-out'), near: 1.5, far: 80, width: 1024, height: 576, fps: 24 });
});

test('agent-bridge.json records pid; mcp-server unlinks dead-PID crash leftovers and serves film_plan_format offline', async (t) => {
  const { folder, bridge } = await open();
  t.after(() => bridge.stop());
  const written = JSON.parse(readFileSync(join(folder, 'agent-bridge.json'), 'utf8'));
  assert.equal(written.pid, process.pid);

  // Dead PID crash leftover file in a closed Studio dir should be auto-unlinked when readLinks runs
  const deadDir = temp('dead-pid-');
  const deadFile = join(deadDir, 'agent-bridge.json');
  writeFileSync(deadFile, JSON.stringify({ port: 59999, token: 't', pid: 99999999, at: new Date().toISOString() }));
  const p = plugin(deadDir);
  t.after(() => p.close());

  const planFmt = await p.call('tools/call', { name: 'film_plan_format', arguments: { recipe: 'shorts-loop' } });
  assert.equal(planFmt.result.isError, undefined, 'film_plan_format works offline without Studio running');
  const parsed = JSON.parse(planFmt.result.content[0].text);
  assert.ok(parsed.outline && parsed.shots && Array.isArray(parsed.recipes));

  const statusClosed = await p.call('tools/call', { name: 'studio_status', arguments: {} });
  const closedInfo = JSON.parse(statusClosed.result.content[0].text);
  assert.equal(closedInfo.studio_open, false);
  assert.equal(closedInfo.connection_file_stale, false);
  assert.match(closedInfo.words, /connection file is missing/);
  assert.equal(existsSync(deadFile), false, 'dead-PID stale agent-bridge.json should be auto-unlinked');
});
