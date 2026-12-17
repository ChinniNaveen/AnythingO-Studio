import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { builderCache, findRcedit, rceditArgs, DEV_NAME } from '../scripts/name-dev-electron.mjs';

test('a copy run from the code is named for Task Manager with the rcedit electron-builder downloaded', () => {
  assert.equal(builderCache({ ELECTRON_BUILDER_CACHE: 'X:\\cache' }), 'X:\\cache');
  assert.equal(builderCache({ LOCALAPPDATA: 'C:\\L' }), join('C:\\L', 'electron-builder', 'Cache'));
  const files = { [join('c', 'winCodeSign', 'old', 'rcedit-x64.exe')]: 1, [join('c', 'winCodeSign', 'new', 'rcedit-x64.exe')]: 2 };
  const fs = { existsSync: (p) => p === join('c', 'winCodeSign') || p in files, readdirSync: () => ['old', 'new', 'empty'], statSync: (p) => ({ mtimeMs: files[p] }) };
  assert.equal(findRcedit('c', fs), join('c', 'winCodeSign', 'new', 'rcedit-x64.exe'), 'the newest one');
  assert.equal(findRcedit('none', { ...fs, existsSync: () => false }), '', 'no installer built yet');
  const args = rceditArgs('e.exe', 'i.ico', '1.2.3');
  assert.deepEqual(args.slice(0, 3), ['e.exe', '--set-icon', 'i.ico']);
  assert.ok(args.includes('FileDescription') && args.includes(DEV_NAME), 'Task Manager shows FileDescription');
});
