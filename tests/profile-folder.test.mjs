import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { userDataDirFlag, profileFolder } = require('../electron/profile-folder.cjs');

test('--user-data-dir picks the profile folder (#133)', () => {
  const appData = path.join(path.sep, 'home', 'me', 'AppData');
  assert.equal(userDataDirFlag(['studio.exe', '--user-data-dir=/tmp/smoke']), '/tmp/smoke');
  assert.equal(userDataDirFlag(['studio.exe', '--user-data-dir', '/tmp/smoke two']), '/tmp/smoke two');
  assert.equal(userDataDirFlag(['studio.exe', '--user-data-dir="/tmp/q"']), '/tmp/q');
  assert.equal(userDataDirFlag(['studio.exe', '--user-data-dir', '--other']), '');
  assert.deepEqual(profileFolder(['x', '--user-data-dir=/tmp/smoke'], appData), { folder: path.resolve('/tmp/smoke'), fromFlag: true });
  assert.deepEqual(profileFolder(['x', '--user-data-dir=rel'], appData, '/work'), { folder: path.resolve('/work', 'rel'), fromFlag: true });
  // No flag: the same folder as before, no migration.
  assert.deepEqual(profileFolder(['x', '.'], appData), { folder: path.join(appData, 'AnythingOFlow'), fromFlag: false });
});

test('main.cjs sets userData from the profile folder before anything reads it', () => {
  const main = fs.readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  const set = main.indexOf("app.setPath('userData', studioProfile.folder)");
  assert.ok(set > 0, 'userData comes from profileFolder');
  assert.ok(main.includes("require(path.join(__dirname, 'profile-folder.cjs')).profileFolder(process.argv"), 'loaded beside main.cjs, like the other startup modules');
  assert.ok(!/app\.setPath\('userData', path\.join\(app\.getPath\('appData'\)/.test(main), 'no fixed userData path left');
  assert.ok(main.indexOf("getPath('userData')") > set, 'nothing reads userData before it is set');
  assert.match(main, /if \(studioProfile\.fromFlag\) app\.setAppLogsPath\(/);
});
