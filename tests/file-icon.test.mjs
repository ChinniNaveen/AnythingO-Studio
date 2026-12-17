import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { flowFileKeys, registerFlowFiles } = createRequire(import.meta.url)('../electron/file-icon.cjs');

test('.flow files get the Flows icon and open with this Flows.exe', async () => {
  const keys = flowFileKeys('C:/Apps/Flows/Flows.exe', () => true);
  assert.deepEqual(keys[0], ['HKCU\\Software\\Classes\\.flow', 'Flows.Workflow']);
  assert.match(keys[2][1], /Flows\.ico$/);
  assert.equal(keys[5][1], '"C:/Apps/Flows/Flows.exe" "%1"');
  const calls = [];
  const exec = async (file, args) => { calls.push([file, ...args].join(' ')); return args[0] === 'query' ? (args[1].endsWith('.flow') ? 'Flows.Workflow' : '') : ''; };
  assert.equal(await registerFlowFiles('C:/Apps/Flows/Flows.exe', { platform: 'win32', exec }), true);
  assert.equal(calls.filter((c) => c.startsWith('reg add')).length, 17); // .flow already right, so left alone
  assert.ok(keys.some(([key, value]) => key.endsWith('\\.anythingo') && value === 'AnythingO.Project'));
  assert.ok(keys.some(([key, value]) => key.endsWith('\\.films') && value === 'AnythingO.Film'));
  assert.ok(keys.some(([key, value]) => key.endsWith('.scene') && value === 'AnythingO.Scene'));
  assert.ok(calls.at(-1).includes('ie4uinit'));
  assert.equal(await registerFlowFiles('x', { platform: 'linux', exec }), false);
});

