// Integration & wiring verification for Multi-Language Audio Tracks,
// Code-Drawn Short Runner, and Under-Narration Music Score Preset (0.6.293).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { withTempDir } from './helpers/temp-dir.mjs';
import {
  CODE_SHORT_TOOLS,
  MULTILANG_ASKS_FIRST,
  MULTILANG_TOOLS,
  TOOLS,
  UNDER_NARRATION_TOOLS,
} from '../integrations/agent-plugin/server/tools.mjs';
import { MULTILANG_MCP_TOOLS } from '../electron/multilang-runner.mjs';
import { CODE_SHORT_MCP_TOOLS } from '../electron/code-short-runner.mjs';
import { MCP_TOOL_MUSIC_UNDER_NARRATION_BUILD } from '../electron/under-narration-runner.mjs';
import {
  MULTILANG_CODESHORTS_TOOL_NAMES,
  registerMultilangCodeShortsIpc,
} from '../electron/ipc/multilang-codeshorts.mjs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createAgentBridge } = require('../electron/agent-bridge.cjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MCP_SERVER = path.join(ROOT, 'integrations', 'agent-plugin', 'server', 'mcp-server.mjs');

const EXPECTED_MCP_TOOLS = [
  'cut_multilang_build',
  'cut_multilang_verify',
  'code_short_preview',
  'code_short_render',
  'code_short_verify',
  'music_under_narration_build',
];

const EXPECTED_IPC_CHANNELS = [
  'multilang-build',
  'multilang-verify',
  'code-short-preview',
  'code-short-render',
  'code-short-verify',
  'music-under-narration-build',
];

const EXPECTED_PRELOAD_METHODS = [
  'multilangBuild',
  'multilangVerify',
  'codeShortPreview',
  'codeShortRender',
  'codeShortVerify',
  'musicUnderNarrationBuild',
];

const NEW_PACKAGED_MODULES = [
  'src/multilang-sync.mjs',
  'src/code-short.mjs',
  'src/under-narration-score.mjs',
  'electron/multilang-runner.mjs',
  'electron/code-short-runner.mjs',
  'electron/under-narration-runner.mjs',
  'electron/ipc/multilang-codeshorts.mjs',
];

function startMcpClient(dataDir, spareDir) {
  const child = spawn(process.execPath, [MCP_SERVER, '--client', 'claude'], {
    env: { ...process.env, ANYTHINGO_DATA_DIR: dataDir, ANYTHINGO_SPARE_DIR: spareDir },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const waiting = new Map();
  let rest = '';
  let next = 1;
  child.stdout.on('data', (chunk) => {
    rest += chunk;
    for (;;) {
      const idx = rest.indexOf('\n');
      if (idx < 0) break;
      const msg = JSON.parse(rest.slice(0, idx));
      rest = rest.slice(idx + 1);
      waiting.get(msg.id)?.(msg);
    }
  });
  return {
    call: (method, params) => new Promise((resolve) => {
      const id = next++;
      waiting.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    }),
    close: () => child.kill(),
  };
}

test('MCP tools.mjs exposes all 6 new tools matching runner descriptors and ASKS_FIRST gates', () => {
  assert.deepEqual(MULTILANG_TOOLS.map((t) => t.name), MULTILANG_MCP_TOOLS.map((t) => t.name));
  assert.deepEqual(CODE_SHORT_TOOLS.map((t) => t.name), CODE_SHORT_MCP_TOOLS.map((t) => t.name));
  assert.deepEqual(UNDER_NARRATION_TOOLS.map((t) => t.name), [MCP_TOOL_MUSIC_UNDER_NARRATION_BUILD.name]);
  assert.deepEqual([...MULTILANG_CODESHORTS_TOOL_NAMES], EXPECTED_MCP_TOOLS);

  for (const name of EXPECTED_MCP_TOOLS) {
    const found = TOOLS.find((t) => t.name === name);
    assert.ok(found, `TOOLS must include ${name}`);
    assert.equal(found.inputSchema?.type, 'object', `${name} inputSchema must be an object`);
    assert.ok(typeof found.description === 'string' && found.description.length > 20);
  }
  for (const guarded of ['cut_multilang_build', 'code_short_render', 'music_under_narration_build']) {
    assert.ok(MULTILANG_ASKS_FIRST.has(guarded), `${guarded} must require chat confirmation via MULTILANG_ASKS_FIRST`);
  }
  for (const readOnly of ['cut_multilang_verify', 'code_short_preview', 'code_short_verify']) {
    assert.ok(!MULTILANG_ASKS_FIRST.has(readOnly), `${readOnly} should not block on MULTILANG_ASKS_FIRST`);
  }
});

test('MCP stdio server lists all 6 new tools and unwraps code_short_preview inlineImages as image blocks', async () => {
  await withTempDir('mlcs-mcp-', async (dir) => {
    const dataDir = path.join(dir, 'data');
    const spareDir = path.join(dir, 'spare');
    const bridge = createAgentBridge({
      folder: dataDir,
      spare: spareDir,
      run: async (name) => {
        if (name === 'code_short_preview') {
          return {
            ok: true,
            keyframesFile: '/tmp/keyframes.jpg',
            thumbFile: '/tmp/thumb.jpg',
            inlineImages: [
              { data: '/9j/kf', mimeType: 'image/jpeg' },
              { data: '/9j/th', mimeType: 'image/jpeg' },
            ],
          };
        }
        return { ok: true, tool: name };
      },
    });
    await bridge.set('claude', true);
    const client = startMcpClient(dataDir, spareDir);
    try {
      const listRes = await client.call('tools/list', {});
      const names = listRes.result.tools.map((t) => t.name);
      for (const expected of EXPECTED_MCP_TOOLS) {
        assert.ok(names.includes(expected), `mcp-server tools/list must include ${expected}`);
      }
      const previewRes = await client.call('tools/call', {
        name: 'code_short_preview',
        arguments: { sceneDir: dir },
      });
      assert.equal(previewRes.result.isError, undefined);
      assert.equal(previewRes.result.content.length, 3, 'text metadata + 2 inline image blocks');
      assert.equal(previewRes.result.content[1].type, 'image');
      assert.equal(previewRes.result.content[1].data, '/9j/kf');
      assert.equal(previewRes.result.content[2].type, 'image');
      assert.equal(previewRes.result.content[2].data, '/9j/th');
      const meta = JSON.parse(previewRes.result.content[0].text);
      assert.equal(meta.inlineImages, undefined, 'inlineImages stripped from JSON text payload');
    } finally {
      client.close();
      bridge.stop();
    }
  });
});

test('IPC domain registrar wires all 6 IPC channels and agent tool routing cleanly', async () => {
  const handlers = new Map();
  const fn = {};
  const state = {};
  registerMultilangCodeShortsIpc({
    ipcMain: { handle: (ch, cb) => handlers.set(ch, cb) },
    path,
    studioPaths: () => ({ in: (k) => path.join(ROOT, `.stub-${k}`) }),
    registerAuthorizedMediaRoot: () => {},
    filmSelection: { root: '' },
    state,
    fn,
  });

  for (const ch of EXPECTED_IPC_CHANNELS) {
    assert.ok(handlers.has(ch), `IPC channel ${ch} must be registered`);
  }
  assert.ok(fn.MULTILANG_CODESHORTS_TOOL_SET instanceof Set);
  for (const tool of EXPECTED_MCP_TOOLS) {
    assert.ok(fn.MULTILANG_CODESHORTS_TOOL_SET.has(tool), `fn.MULTILANG_CODESHORTS_TOOL_SET must contain ${tool}`);
  }
  assert.equal(typeof fn.runMultilangCodeShortsTool, 'function');
  await assert.rejects(() => fn.runMultilangCodeShortsTool('unknown_tool', {}), /Unknown multi-language/);

  const [mainSrc, agentSrc, preloadSrc] = await Promise.all([
    readFile(path.join(ROOT, 'electron', 'main.cjs'), 'utf8'),
    readFile(path.join(ROOT, 'electron', 'ipc', 'agent.mjs'), 'utf8'),
    readFile(path.join(ROOT, 'electron', 'preload.cjs'), 'utf8'),
  ]);

  const regIdx = mainSrc.indexOf("registerMultilangCodeShortsIpc(ipcCtx)");
  const agentIdx = mainSrc.indexOf("registerAgentIpc(ipcCtx)");
  assert.ok(regIdx > 0 && agentIdx > 0 && regIdx < agentIdx, 'main.cjs must register multilang-codeshorts IPC before agent IPC');

  const mlRouteIdx = agentSrc.indexOf('fn.MULTILANG_CODESHORTS_TOOL_SET?.has(name)');
  const cutCatchIdx = agentSrc.indexOf("if (name.startsWith('cut_'))");
  assert.ok(mlRouteIdx > 0 && cutCatchIdx > 0 && mlRouteIdx < cutCatchIdx, 'agent.mjs must route cut_multilang_* BEFORE the generic cut_ prefix catch-all');

  for (const method of EXPECTED_PRELOAD_METHODS) {
    assert.match(preloadSrc, new RegExp(`\\b${method}\\s*:`), `preload.cjs must expose window.desktop.${method}`);
  }
});

test('package.json version is >= 0.6.293, synced with lockfile, and lists all new src/*.mjs and electron/*.mjs in BOTH files and extraResources', async () => {
  const pkg = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(await readFile(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const parts = String(pkg.version || '').split('.').map(Number);
  assert.ok(parts.length === 3 && (parts[0] > 0 || parts[1] > 6 || (parts[1] === 6 && parts[2] >= 293)), `expected version >= 0.6.293, got ${pkg.version}`);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages?.['']?.version, pkg.version);

  const files = new Set(pkg.build.files || []);
  const extraFroms = new Set((pkg.build.extraResources || []).map((e) => (typeof e === 'string' ? e : e.from)));
  for (const rel of NEW_PACKAGED_MODULES) {
    assert.ok(files.has(rel), `package.json build.files must include ${rel}`);
    assert.ok(extraFroms.has(rel), `package.json build.extraResources must include ${rel}`);
  }
});

test('UI wiring, zero-emoji rule, docs, and zero hardcoded drive paths across all new production files', async () => {
  const [cutEditor, filmMusic, langPanel, codePanel, css, docPage, changelog, history] = await Promise.all([
    readFile(path.join(ROOT, 'src', 'CutEditor.jsx'), 'utf8'),
    readFile(path.join(ROOT, 'src', 'FilmMusic.jsx'), 'utf8'),
    readFile(path.join(ROOT, 'src', 'LanguagesPanel.jsx'), 'utf8'),
    readFile(path.join(ROOT, 'src', 'CodeShortPanel.jsx'), 'utf8'),
    readFile(path.join(ROOT, 'src', 'multilang-codeshorts.css'), 'utf8'),
    readFile(path.join(ROOT, 'docs', 'multilang-and-code-shorts.md'), 'utf8'),
    readFile(path.join(ROOT, 'CHANGELOG.md'), 'utf8'),
    readFile(path.join(ROOT, 'docs', 'history.md'), 'utf8'),
  ]);

  // CutEditor & FilmMusic UI integration checks
  assert.match(cutEditor, /LanguagesPanel/);
  assert.match(cutEditor, /CodeShortPanel/);
  assert.match(filmMusic, /under-narration-score\.mjs/);
  assert.match(filmMusic, /Under-Narration Score Preset/);
  // QA regression guards from final audit: exact sync duration key, alignmentDetails lookup, ±0.5 LUFS thresholds, and intensity=0 preservation
  assert.match(langPanel, /duration:\s*estRawDur/);
  assert.match(langPanel, /metrics\?\.alignmentDetails/);
  assert.match(langPanel, /MULTILANG_DEFAULTS\.lufsTolerance/);
  assert.match(codePanel, /CODE_SHORT_QA_THRESHOLDS\.lufsTolerance/);
  assert.match(filmMusic, /Number\.isFinite\(Number\(c\.intensity\)\)/);

  // Zero emoji in new UI JSX / CSS (Studio product rule: LineIcon only)
  const EMOJI_RE = /\p{Extended_Pictographic}/u;
  for (const [label, src] of [
    ['src/LanguagesPanel.jsx', langPanel],
    ['src/CodeShortPanel.jsx', codePanel],
    ['src/multilang-codeshorts.css', css],
  ]) {
    assert.equal(EMOJI_RE.test(src), false, `${label} must not contain emoji; use LineIcon`);
  }

  // Zero hardcoded personal/Windows drive paths across all new production files
  // (avoid false-matching regex escapes such as /I:\s*/ in FFmpeg loudness parsers)
  const HARDCODED_DRIVE_RE = /(?:^|['"`\s(])[A-Za-z]:\\{1,2}[A-Za-z0-9._-]{2,}/;
  for (const rel of [
    ...NEW_PACKAGED_MODULES,
    'src/LanguagesPanel.jsx',
    'src/CodeShortPanel.jsx',
    'src/multilang-codeshorts.css',
  ]) {
    const src = await readFile(path.join(ROOT, rel), 'utf8');
    assert.equal(HARDCODED_DRIVE_RE.test(src), false, `${rel} must not contain hardcoded Windows drive paths`);
  }

  // Required docs & release metadata
  assert.match(docPage, /cut_multilang_build/);
  assert.match(docPage, /code_short_render/);
  assert.match(docPage, /music_under_narration_build/);
  assert.match(changelog, /^## 0\.6\.293\b/m);
  assert.match(history, /\(0\.6\.293\)/);
});
