import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  agentConnect,
  antigravityHasStudio,
  jsonHasStudio,
  normServerPath,
  withAntigravityStudio,
  withJsonStudio,
  withStudio,
  withoutAntigravityStudio,
  withoutJsonStudio,
  withoutStudio,
} from '../electron/agent-connect.mjs';

const SERVER = 'C:\\Users\\me\\AppData\\Local\\Programs\\flows\\resources\\agent-plugin\\server\\mcp-server.mjs';
const CODEX = `[desktop]\ntheme = "dark"\n\n[mcp_servers.node_repl]\ncommand = "node"\n\n[mcp_servers.node_repl.env]\nA = "1"\n\n[projects.'C:\\x']\ntrust_level = "trusted"\n`;

test('Codex settings get one Studio section, and keep everything else', () => {
  const once = withStudio(CODEX, SERVER);
  const twice = withStudio(once, SERVER);
  assert.equal(twice, once);
  assert.equal((twice.match(/\[mcp_servers\.anythingo-studio\]/g) || []).length, 1);
  assert.match(once, /args = \['C:\\Users\\me\\.*mcp-server\.mjs', "--client", "codex"\]/);
  for (const keep of ['[desktop]', 'theme = "dark"', '[mcp_servers.node_repl]', '[mcp_servers.node_repl.env]', 'A = "1"', "[projects.'C:\\x']", 'trust_level = "trusted"']) assert.ok(once.includes(keep), keep);
});

test('taking Studio out leaves the file as it was', () => {
  assert.equal(withoutStudio(withStudio(CODEX, SERVER)), CODEX);
  const withSub = `${withStudio(CODEX, SERVER)}\n[mcp_servers.anythingo-studio.env]\nX = "1"\n\n[after]\nb = 2\n`;
  const out = withoutStudio(withSub);
  assert.ok(!out.includes('anythingo-studio'));
  assert.ok(out.includes('[after]\nb = 2'));
});

test('Codex connects, keeps a copy of its settings, and disconnects', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const tools = agentConnect({ run: async () => ({ code: 0, out: '' }), home, appData: join(home, 'AppData', 'Roaming') });
  assert.equal((await tools.connect('codex', SERVER)).connected, false);
  mkdirSync(join(home, '.codex'));
  writeFileSync(join(home, '.codex', 'config.toml'), CODEX);
  assert.equal((await tools.status('codex', SERVER)).connected, false);
  assert.equal((await tools.connect('codex', SERVER)).connected, true);
  assert.equal(readFileSync(join(home, '.codex', 'config.toml.before-anythingo'), 'utf8'), CODEX);
  assert.equal((await tools.status('codex', SERVER)).connected, true);
  assert.equal((await tools.status('codex', 'D:\\other\\mcp-server.mjs')).connected, false);
  await tools.disconnect('codex');
  assert.equal(readFileSync(join(home, '.codex', 'config.toml'), 'utf8'), CODEX);
});

test('Claude Code is told through its own command line', async () => {
  const calls = [];
  const tools = agentConnect({ run: async (command, args) => { calls.push([command, ...args].join(' ')); return { code: 0, out: args[1] === 'get' ? `anythingo-studio: node ${SERVER} --client claude` : '' }; }, home: tmpdir() });
  assert.deepEqual(await tools.connect('claude', SERVER), { connected: true, why: '' });
  assert.deepEqual(calls, ['claude mcp remove anythingo-studio -s user', `claude mcp add -s user anythingo-studio -- node ${SERVER.replace(/\\/g, '/')} --client claude`]);
  assert.equal((await tools.status('claude', SERVER)).connected, true);
  await tools.disconnect('claude');
  assert.equal(calls.at(-1), 'claude mcp remove anythingo-studio -s user');
});

test('a missing Claude Code says so instead of failing', async () => {
  const tools = agentConnect({ run: async () => { throw new Error('ENOENT'); }, home: tmpdir() });
  const result = await tools.connect('claude', SERVER);
  assert.equal(result.connected, false);
  assert.match(result.why, /not installed/);
  assert.match((await tools.status('claude', SERVER)).why, /not installed/);
  assert.equal(existsSync(join(tmpdir(), 'never')), false);
});

test('generic JSON helpers and Antigravity wrappers merge, detect, and remove Studio safely', () => {
  assert.equal(normServerPath('C:\\a\\b\\mcp-server.mjs'), 'C:/a/b/mcp-server.mjs');
  const existing = JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'python', args: ['-m', 'srv'] } } }, null, 2);
  const once = withAntigravityStudio(existing, SERVER);
  const parsed = JSON.parse(once);
  assert.equal(parsed.theme, 'dark');
  assert.deepEqual(parsed.mcpServers.other, { command: 'python', args: ['-m', 'srv'] });
  assert.deepEqual(parsed.mcpServers['anythingo-studio'], { command: 'node', args: [SERVER, '--client', 'antigravity'] });
  assert.equal(antigravityHasStudio(once, SERVER), true);
  assert.equal(antigravityHasStudio(once, SERVER.replace(/\\/g, '/')), true);
  assert.equal(antigravityHasStudio(once, 'D:\\other\\mcp-server.mjs'), false);
  assert.deepEqual(JSON.parse(withoutAntigravityStudio(once)), JSON.parse(existing));
  assert.deepEqual(JSON.parse(withAntigravityStudio('', SERVER)).mcpServers['anythingo-studio'].command, 'node');

  // VS Code uses rootKey: "servers" and entryType: "stdio".
  const vscodeExisting = JSON.stringify({ inputs: [{ id: 'x' }], servers: { github: { type: 'http', url: 'https://example.test' } } }, null, 2);
  const vsAdded = withJsonStudio(vscodeExisting, SERVER, 'vscode', { rootKey: 'servers', entryType: 'stdio' });
  const vsDoc = JSON.parse(vsAdded);
  assert.deepEqual(vsDoc.inputs, [{ id: 'x' }]);
  assert.deepEqual(vsDoc.servers.github, { type: 'http', url: 'https://example.test' });
  assert.deepEqual(vsDoc.servers['anythingo-studio'], { type: 'stdio', command: 'node', args: [SERVER, '--client', 'vscode'] });
  assert.equal(jsonHasStudio(vsAdded, SERVER, 'vscode', { rootKey: 'servers', entryType: 'stdio' }), true);
  assert.equal(jsonHasStudio(vsAdded, SERVER, 'cursor', { rootKey: 'servers', entryType: 'stdio' }), false);
  const noType = JSON.stringify({ servers: { 'anythingo-studio': { command: 'node', args: [SERVER, '--client', 'vscode'] } } });
  assert.equal(jsonHasStudio(noType, SERVER, 'vscode', { rootKey: 'servers', entryType: 'stdio' }), false);
  assert.deepEqual(JSON.parse(withoutJsonStudio(vsAdded, { rootKey: 'servers' })), JSON.parse(vscodeExisting));
  assert.throws(() => withJsonStudio('[1, 2]', SERVER, 'cursor'), /JSON object/);
});

test('all 6 JSON MCP clients connect with backup, preserve sibling keys, handle invalid JSON, and disconnect', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'mcp-home-'));
  const appData = join(home, 'AppData', 'Roaming');
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const tools = agentConnect({ run: async () => ({ code: 0, out: '' }), home, appData, platform: 'win32' });

  const cases = [
    {
      id: 'antigravity',
      root: join(home, '.gemini'),
      file: join(home, '.gemini', 'config', 'mcp_config.json'),
      rootKey: 'mcpServers',
      seed: '',
    },
    {
      id: 'claude-desktop',
      root: join(appData, 'Claude'),
      file: join(appData, 'Claude', 'claude_desktop_config.json'),
      rootKey: 'mcpServers',
      seed: JSON.stringify({ globalShortcut: 'Ctrl+Space', mcpServers: { fs: { command: 'npx', args: ['fs'] } } }, null, 2),
    },
    {
      id: 'cursor',
      root: join(home, '.cursor'),
      file: join(home, '.cursor', 'mcp.json'),
      rootKey: 'mcpServers',
      seed: JSON.stringify({ mcpServers: { lint: { command: 'node', args: ['lint.js'] } } }, null, 2),
    },
    {
      id: 'windsurf',
      root: join(home, '.codeium'),
      file: join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      rootKey: 'mcpServers',
      seed: JSON.stringify({ mcpServers: { docs: { command: 'python', args: ['-m', 'docs'] } } }, null, 2),
    },
    {
      id: 'vscode',
      root: join(appData, 'Code', 'User'),
      file: join(appData, 'Code', 'User', 'mcp.json'),
      rootKey: 'servers',
      entryType: 'stdio',
      seed: JSON.stringify({ servers: { other: { type: 'stdio', command: 'node', args: ['other.mjs'] } } }, null, 2),
    },
    {
      id: 'gemini-cli',
      root: join(home, '.gemini'),
      file: join(home, '.gemini', 'settings.json'),
      rootKey: 'mcpServers',
      seed: JSON.stringify({ theme: 'Default', mcpServers: { search: { command: 'node', args: ['s.mjs'] } } }, null, 2),
    },
  ];

  // Missing root folders report disconnected cleanly without writing anything.
  for (const c of cases) {
    if (c.id === 'gemini-cli') continue; // shares .gemini root with antigravity
    const res = await tools.connect(c.id, SERVER);
    assert.equal(res.connected, false);
    assert.match(res.why, /not set up on this PC/);
    assert.equal(existsSync(c.file), false);
  }

  // Create roots (not always subdirs like .gemini/config or .codeium/windsurf) and verify connect/backup/status/disconnect.
  // First verify intermediate subdirs are created automatically when only root exists and config file does not exist yet.
  const freshHome = mkdtempSync(join(tmpdir(), 'mcp-subdirs-'));
  t.after(() => rmSync(freshHome, { recursive: true, force: true }));
  mkdirSync(join(freshHome, '.gemini'));
  mkdirSync(join(freshHome, '.codeium'));
  const freshTools = agentConnect({ run: async () => ({ code: 0, out: '' }), home: freshHome, appData: join(freshHome, 'AppData', 'Roaming'), platform: 'win32' });
  assert.deepEqual(await freshTools.connect('antigravity', SERVER), { connected: true, why: '' });
  assert.deepEqual(await freshTools.connect('windsurf', SERVER), { connected: true, why: '' });
  assert.equal(existsSync(join(freshHome, '.gemini', 'config', 'mcp_config.json')), true);
  assert.equal(existsSync(join(freshHome, '.gemini', 'config', 'mcp_config.json.before-anythingo')), false);
  assert.equal(existsSync(join(freshHome, '.codeium', 'windsurf', 'mcp_config.json')), true);

  for (const c of cases) {
    mkdirSync(c.root, { recursive: true });
    if (c.seed !== '') {
      mkdirSync(join(c.file, '..'), { recursive: true });
      writeFileSync(c.file, c.seed);
    } else {
      mkdirSync(join(c.file, '..'), { recursive: true });
      writeFileSync(c.file, '');
    }
    assert.equal((await tools.status(c.id, SERVER)).connected, false);
    assert.deepEqual(await tools.connect(c.id, SERVER), { connected: true, why: '' });
    assert.equal(readFileSync(`${c.file}.before-anythingo`, 'utf8'), c.seed);
    assert.equal((await tools.status(c.id, SERVER)).connected, true);

    const written = JSON.parse(readFileSync(c.file, 'utf8'));
    const entry = written[c.rootKey]['anythingo-studio'];
    assert.equal(entry.command, 'node');
    assert.deepEqual(entry.args, [SERVER, '--client', c.id]);
    if (c.entryType) assert.equal(entry.type, c.entryType);
    else assert.equal('type' in entry, false);
    if (c.seed) {
      const orig = JSON.parse(c.seed);
      for (const [k, v] of Object.entries(orig[c.rootKey])) {
        assert.deepEqual(written[c.rootKey][k], v);
      }
    }

    assert.deepEqual(await tools.disconnect(c.id), { connected: false, why: '' });
    assert.equal((await tools.status(c.id, SERVER)).connected, false);
    const afterDisconnect = JSON.parse(readFileSync(c.file, 'utf8'));
    assert.equal('anythingo-studio' in (afterDisconnect[c.rootKey] || {}), false);

    // Invalid JSON is refused safely without overwriting the file or failing disconnect.
    const bad = '{ not valid json';
    writeFileSync(c.file, bad);
    const badStatus = await tools.status(c.id, SERVER);
    assert.equal(badStatus.connected, false);
    assert.match(badStatus.why, /invalid JSON/);
    const badConnect = await tools.connect(c.id, SERVER);
    assert.equal(badConnect.connected, false);
    assert.match(badConnect.why, /invalid JSON/);
    assert.equal(readFileSync(c.file, 'utf8'), bad);
    await tools.disconnect(c.id);
    assert.equal(readFileSync(c.file, 'utf8'), bad);
  }
});

test('claude-desktop and vscode resolve platform-specific paths on darwin and linux', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'mcp-plat-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  for (const [platform, cdDir, vsDir] of [
    ['darwin', join(home, 'Library', 'Application Support', 'Claude'), join(home, 'Library', 'Application Support', 'Code', 'User')],
    ['linux', join(home, '.config', 'Claude'), join(home, '.config', 'Code', 'User')],
  ]) {
    const tools = agentConnect({ run: async () => ({ code: 0, out: '' }), home, appData: join(home, 'unused'), platform });
    mkdirSync(cdDir, { recursive: true });
    mkdirSync(vsDir, { recursive: true });
    assert.equal((await tools.connect('claude-desktop', SERVER)).connected, true);
    assert.equal((await tools.connect('vscode', SERVER)).connected, true);
    assert.ok(existsSync(join(cdDir, 'claude_desktop_config.json')));
    assert.ok(existsSync(join(vsDir, 'mcp.json')));
    assert.equal(JSON.parse(readFileSync(join(vsDir, 'mcp.json'), 'utf8')).servers['anythingo-studio'].type, 'stdio');
  }
});

test('custom client operates in manual mode without invoking external CLIs', async () => {
  let runs = 0;
  const tools = agentConnect({ run: async () => { runs += 1; return { code: 0, out: '' }; }, home: tmpdir() });
  assert.deepEqual(await tools.status('custom', SERVER), { connected: true, manual: true, why: '' });
  assert.deepEqual(await tools.connect('custom', SERVER), { connected: true, manual: true, why: '' });
  assert.deepEqual(await tools.disconnect('custom'), { connected: false, manual: true, why: '' });
  assert.equal(runs, 0);
});
