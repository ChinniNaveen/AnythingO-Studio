// Adds Studio to the person's own AI MCP client when they press Install, so nobody has to type a command.
// Claude Code uses its own CLI; Codex edits ~/.codex/config.toml; JSON-based MCP clients (Antigravity, Claude Desktop,
// Cursor, Windsurf, VS Code, Gemini CLI) merge only Studio's entry into their config file after backing it up; custom
// ("Other MCP client") stays manual so users can copy the JSON or stdio command into any MCP tool.
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { atomicWrite } from './safe-fs.mjs';

export const NAME = 'anythingo-studio';
const SECTION = `[mcp_servers.${NAME}]`;

/** Formats a path as a valid TOML string: literal single quotes when safe, basic double-quoted string when it holds '. */
const tomlPath = (server) => {
  const s = String(server);
  return s.includes("'") || s.includes('\n') || s.includes('\r') ? JSON.stringify(s) : `'${s}'`;
};

export const normServerPath = (p) => String(p || '').replace(/\\/g, '/');

/** JSON MCP settings with Studio added under rootKey, keeping all other keys and servers. */
export function withJsonStudio(text, server, clientId, { rootKey = 'mcpServers', entryType = '' } = {}) {
  const raw = String(text ?? '').trim();
  const doc = raw ? JSON.parse(raw) : {};
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new Error('MCP config must contain a JSON object.');
  }
  const existing = doc[rootKey];
  const servers = existing && typeof existing === 'object' && !Array.isArray(existing) ? { ...existing } : {};
  servers[NAME] = {
    ...(entryType ? { type: entryType } : {}),
    command: 'node',
    args: [String(server), '--client', String(clientId)],
  };
  return `${JSON.stringify({ ...doc, [rootKey]: servers }, null, 2)}\n`;
}

/** JSON MCP settings with only Studio removed from rootKey. */
export function withoutJsonStudio(text, { rootKey = 'mcpServers' } = {}) {
  const raw = String(text ?? '').trim();
  if (!raw) return '{}\n';
  const doc = JSON.parse(raw);
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return `${raw}\n`;
  const existing = doc[rootKey];
  if (!existing || typeof existing !== 'object' || Array.isArray(existing) || !(NAME in existing)) {
    return `${JSON.stringify(doc, null, 2)}\n`;
  }
  const servers = { ...existing };
  delete servers[NAME];
  return `${JSON.stringify({ ...doc, [rootKey]: servers }, null, 2)}\n`;
}

export function jsonHasStudio(text, server, clientId, { rootKey = 'mcpServers', entryType = '' } = {}) {
  try {
    const doc = JSON.parse(String(text ?? ''));
    const entry = doc?.[rootKey]?.[NAME];
    if (!entry || entry.command !== 'node' || !Array.isArray(entry.args) || !entry.args.length) return false;
    if (entryType && entry.type !== entryType) return false;
    if (normServerPath(entry.args[0]) !== normServerPath(server)) return false;
    const clientAt = entry.args.indexOf('--client');
    return clientAt >= 0 && entry.args[clientAt + 1] === clientId;
  } catch {
    return false;
  }
}

export const withAntigravityStudio = (text, server) => withJsonStudio(text, server, 'antigravity');
export const withoutAntigravityStudio = (text) => withoutJsonStudio(text);
export const antigravityHasStudio = (text, server) => jsonHasStudio(text, server, 'antigravity');

/** Codex's settings with Studio's section taken out. Other sections, and the rest of the file, stay as they were. */
export function withoutStudio(text) {
  const lines = String(text).split(/\r?\n/);
  const kept = []; let inside = false;
  for (const line of lines) {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (header) inside = header[1] === `mcp_servers.${NAME}` || header[1].startsWith(`mcp_servers.${NAME}.`);
    if (!inside) kept.push(line);
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s*$/, '\n');
}

/** Codex's settings with Studio's section, pointing at this copy of the plugin. */
export function withStudio(text, server) {
  return `${withoutStudio(text).replace(/\s*$/, '')}\n\n${SECTION}\ncommand = "node"\nargs = [${tomlPath(server)}, "--client", "codex"]\n`;
}

export const codexHasStudio = (text, server) => {
  const body = String(text);
  const s = String(server);
  if (!body.includes(SECTION)) return false;
  return body.includes(tomlPath(s)) || (!s.includes("'") && body.includes(s));
};

function jsonClientConfigs({ home, appData, platform }) {
  const claudeDesktopFile = platform === 'win32'
    ? join(appData, 'Claude', 'claude_desktop_config.json')
    : platform === 'darwin'
      ? join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      : join(home, '.config', 'Claude', 'claude_desktop_config.json');
  const vscodeFile = platform === 'win32'
    ? join(appData, 'Code', 'User', 'mcp.json')
    : platform === 'darwin'
      ? join(home, 'Library', 'Application Support', 'Code', 'User', 'mcp.json')
      : join(home, '.config', 'Code', 'User', 'mcp.json');
  return {
    antigravity: {
      name: 'Antigravity',
      fileName: 'mcp_config.json',
      root: join(home, '.gemini'),
      file: join(home, '.gemini', 'config', 'mcp_config.json'),
      rootKey: 'mcpServers',
    },
    'claude-desktop': {
      name: 'Claude Desktop',
      fileName: 'claude_desktop_config.json',
      root: dirname(claudeDesktopFile),
      file: claudeDesktopFile,
      rootKey: 'mcpServers',
    },
    cursor: {
      name: 'Cursor',
      fileName: 'mcp.json',
      root: join(home, '.cursor'),
      file: join(home, '.cursor', 'mcp.json'),
      rootKey: 'mcpServers',
    },
    windsurf: {
      name: 'Windsurf',
      fileName: 'mcp_config.json',
      root: join(home, '.codeium'),
      file: join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      rootKey: 'mcpServers',
    },
    vscode: {
      name: 'VS Code',
      fileName: 'mcp.json',
      root: dirname(vscodeFile),
      file: vscodeFile,
      rootKey: 'servers',
      entryType: 'stdio',
    },
    'gemini-cli': {
      name: 'Gemini CLI',
      fileName: 'settings.json',
      root: join(home, '.gemini'),
      file: join(home, '.gemini', 'settings.json'),
      rootKey: 'mcpServers',
    },
  };
}

/**
 * tools: { run(command, args) -> { code, out }, home, appData, platform }. Every answer is { connected, why }.
 */
export function agentConnect({ run, home = homedir(), appData = process.env.APPDATA || join(home, 'AppData', 'Roaming'), platform = process.platform }) {
  const codexFile = join(home, '.codex', 'config.toml');
  const jsonClients = jsonClientConfigs({ home, appData, platform });
  const claude = (args) => run('claude', args).catch(() => ({ code: -1, out: '' }));
  return {
    async status(client, server) {
      if (client === 'custom') return { connected: true, manual: true, why: '' };
      if (client === 'codex') {
        try { return { connected: codexHasStudio(await readFile(codexFile, 'utf8'), server), why: '' }; } catch { return { connected: false, why: 'Codex is not set up on this PC yet.' }; }
      }
      const cfg = jsonClients[client];
      if (cfg) {
        let text;
        try { text = await readFile(cfg.file, 'utf8'); }
        catch { return { connected: false, why: existsSync(cfg.root) ? '' : `${cfg.name} is not set up on this PC yet.` }; }
        const raw = text.trim();
        if (raw) {
          try {
            const doc = JSON.parse(raw);
            if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
              return { connected: false, why: `${cfg.name}'s ${cfg.fileName} could not be read (invalid JSON). Fix it or connect by hand.` };
            }
          } catch {
            return { connected: false, why: `${cfg.name}'s ${cfg.fileName} could not be read (invalid JSON). Fix it or connect by hand.` };
          }
        }
        return { connected: jsonHasStudio(text, server, client, cfg), why: '' };
      }
      if (client === 'claude') {
        const got = await claude(['mcp', 'get', NAME]);
        return { connected: got.code === 0 && got.out.includes('mcp-server.mjs'), why: got.code === -1 ? 'Claude Code is not installed on this PC.' : '' };
      }
      return { connected: false, why: `Unknown AI client: ${client}.` };
    },
    async connect(client, server) {
      if (client === 'custom') return { connected: true, manual: true, why: '' };
      if (client === 'codex') {
        if (!existsSync(join(home, '.codex'))) return { connected: false, why: 'Codex is not set up on this PC. Open Codex once, then press Connect.' };
        let text = '';
        try { text = await readFile(codexFile, 'utf8'); await copyFile(codexFile, `${codexFile}.before-anythingo`); } catch { /* No settings yet. */ }
        await atomicWrite(codexFile, withStudio(text, server));
        return { connected: true, why: '' };
      }
      const cfg = jsonClients[client];
      if (cfg) {
        if (!existsSync(cfg.root)) return { connected: false, why: `${cfg.name} is not set up on this PC. Open ${cfg.name} once, then press Connect.` };
        await mkdir(dirname(cfg.file), { recursive: true });
        let text = '';
        let hadFile = false;
        try { text = await readFile(cfg.file, 'utf8'); hadFile = true; } catch { /* No settings yet. */ }
        let next;
        try { next = withJsonStudio(text, server, client, cfg); }
        catch { return { connected: false, why: `${cfg.name}'s ${cfg.fileName} could not be read (invalid JSON). Fix it or connect by hand.` }; }
        if (hadFile) await copyFile(cfg.file, `${cfg.file}.before-anythingo`);
        await atomicWrite(cfg.file, next);
        return { connected: true, why: '' };
      }
      if (client === 'claude') {
        await claude(['mcp', 'remove', NAME, '-s', 'user']);
        // Forward slashes: Claude Code reads backslashes in its arguments as escapes, so C:\Users would arrive as C:Users.
        const added = await claude(['mcp', 'add', '-s', 'user', NAME, '--', 'node', normServerPath(server), '--client', 'claude']);
        if (added.code === -1) return { connected: false, why: 'Claude Code is not installed on this PC. Install it, then press Connect.' };
        return added.code === 0 ? { connected: true, why: '' } : { connected: false, why: `Claude Code said: ${added.out.trim().slice(0, 300) || 'it could not add Studio.'}` };
      }
      return { connected: false, why: `Unknown AI client: ${client}.` };
    },
    async disconnect(client) {
      if (client === 'custom') return { connected: false, manual: true, why: '' };
      if (client === 'codex') {
        try { const text = await readFile(codexFile, 'utf8'); if (text.includes(SECTION)) await atomicWrite(codexFile, withoutStudio(text)); } catch { /* Nothing to remove. */ }
        return { connected: false, why: '' };
      }
      const cfg = jsonClients[client];
      if (cfg) {
        try { const text = await readFile(cfg.file, 'utf8'); if (text.includes(NAME)) await atomicWrite(cfg.file, withoutJsonStudio(text, cfg)); } catch { /* Nothing to remove or invalid JSON. */ }
        return { connected: false, why: '' };
      }
      if (client === 'claude') {
        await claude(['mcp', 'remove', NAME, '-s', 'user']);
        return { connected: false, why: '' };
      }
      return { connected: false, why: '' };
    },
  };
}
