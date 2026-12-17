// 0.6.225: every agent's start_scene failed with "Cannot access 'readBoard' before initialization" (since 0.6.209): a
// helper of agentTool in electron/main.cjs was used above the line that made it. main.cjs needs Electron, so this reads
// the function's text: a helper made with const at the top of agentTool must come before its first use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

test('agentTool makes each of its helpers before any tool uses it', async () => {
  const src = (await readFile(fileURLToPath(new URL('../electron/ipc/agent.mjs', import.meta.url)), 'utf8')).replace(/\r\n/g, '\n');
  const start = src.indexOf('async function agentTool(');
  assert.ok(start >= 0, 'agentTool is in electron/ipc/agent.mjs');
  const end = src.indexOf('\n}\n', start);
  const body = src.slice(start, end);
  const helpers = [...body.matchAll(/^ {2}const (\w+) = /gm)].map((m) => ({ name: m[1], at: m.index }));
  assert.ok(helpers.some((h) => h.name === 'readBoard'), 'readBoard is one of the helpers checked');
  for (const { name, at } of helpers) {
    const first = body.search(new RegExp(`\\b${name}\\b`));
    assert.equal(first, at + '  const '.length, `${name} is used before it is made`);
  }
});
