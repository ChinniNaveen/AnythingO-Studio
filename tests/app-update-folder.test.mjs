import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const { parseLatestYml, folderUpgrade, checkFolderInstaller, pickUpgrade, installerArgs, runInstaller } = createRequire(import.meta.url)('../electron/app-update.cjs');
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.from('setup'.repeat(300))]);
const sha512 = (b) => crypto.createHash('sha512').update(b).digest('base64');
const yml = (version, name, body = EXE) => `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sha512(body)}\n    size: ${body.length}\npath: ${name}\nsha512: ${sha512(body)}\nreleaseDate: '2026-11-13T12:00:00.000Z'\n`;
const folder = (files) => { const d = mkdtempSync(join(tmpdir(), 'upd-')); for (const [n, b] of Object.entries(files)) writeFileSync(join(d, n), b); return d; };

test('latest.yml from electron-builder is read', () => {
  const y = parseLatestYml(yml('0.6.140', 'AnythingO-Studio-0.6.140-setup.exe'));
  assert.equal(y.version, '0.6.140');
  assert.equal(y.path, 'AnythingO-Studio-0.6.140-setup.exe');
  assert.equal(y.bytes, EXE.length);
  assert.equal(y.sha512, sha512(EXE));
});

test('a newer build in the folder is offered; the same or older is not', async () => {
  const d = folder({ 'AnythingO-Studio-0.6.140-setup.exe': EXE, 'latest.yml': yml('0.6.140', 'AnythingO-Studio-0.6.140-setup.exe') });
  assert.equal((await folderUpgrade(d, '0.6.133')).version, '0.6.140');
  assert.equal((await folderUpgrade(d, '0.6.133')).file, join(d, 'AnythingO-Studio-0.6.140-setup.exe'));
  assert.equal(await folderUpgrade(d, '0.6.140'), null, 'up to date');
  assert.equal(await folderUpgrade(d, '0.7.0'), null, 'never goes backwards');
  assert.equal(await folderUpgrade('', '0.6.133'), null, 'no folder set');
  assert.equal(await folderUpgrade(join(d, 'missing'), '0.6.133'), null, 'folder gone');
});

test('a folder without latest.yml offers nothing, so no unchecked installer can run', async () => {
  const d = folder({ 'AnythingO-Studio-0.6.140-setup.exe': EXE });
  assert.equal(await folderUpgrade(d, '0.6.133'), null);
  await assert.rejects(checkFolderInstaller({ version: '0.6.140', file: join(d, 'AnythingO-Studio-0.6.140-setup.exe'), sha512: '', bytes: EXE.length }), /safety check/);
});

test('a latest.yml naming a missing file, a path outside the folder or a bad hash offers nothing', async () => {
  assert.equal(await folderUpgrade(folder({ 'latest.yml': yml('0.6.140', 'AnythingO-Studio-0.6.140-setup.exe') }), '0.6.133'), null);
  assert.equal(await folderUpgrade(folder({ 'latest.yml': yml('0.6.140', '..\\evil.exe') }), '0.6.133'), null);
  assert.equal(await folderUpgrade(folder({ 'x.exe': EXE, 'latest.yml': yml('0.6.140', 'x.exe').replace(/sha512: .*/g, 'sha512: short') }), '0.6.133'), null);
});

test('a folder installer whose sha512 does not match is refused, a matching one passes', async () => {
  const name = 'AnythingO-Studio-0.6.140-setup.exe';
  const good = folder({ [name]: EXE, 'latest.yml': yml('0.6.140', name) });
  assert.equal(await checkFolderInstaller(await folderUpgrade(good, '0.6.133')), join(good, name));
  const changed = Buffer.from(EXE); changed[10] ^= 1;
  const bad = folder({ [name]: changed, 'latest.yml': yml('0.6.140', name) });
  await assert.rejects(checkFolderInstaller(await folderUpgrade(bad, '0.6.133')), /safety check/);
  const text = Buffer.from('hello world');
  const notExe = folder({ [name]: text, 'latest.yml': yml('0.6.140', name, text) });
  await assert.rejects(checkFolderInstaller(await folderUpgrade(notExe, '0.6.133')), /not an installer/);
});

test('the newer of the plugin list and the folder wins', () => {
  assert.equal(pickUpgrade({ version: '0.6.140' }, { version: '0.6.150', folder: true }).version, '0.6.150');
  assert.equal(pickUpgrade(null, { version: '0.6.150' }).version, '0.6.150');
  assert.equal(pickUpgrade(null, null), null);
});

test('a per-user copy updates per-user with no admin; a Program Files copy keeps its mode', () => {
  const pf = ['C:\\Program Files'];
  assert.deepEqual(installerArgs('C:\\Users\\a\\AppData\\Local\\Programs\\AnythingO Studio\\AnythingO Studio.exe', pf), ['/S', '/currentuser', '--updated', '--force-run']);
  assert.deepEqual(installerArgs('C:\\Program Files\\AnythingO Studio\\AnythingO Studio.exe', pf), ['/S', '/allusers', '--updated', '--force-run']);
});

test('Install update starts the installer on its own with the update switches, then closes Studio', () => {
  const calls = []; const order = [];
  const spawn = (file, args, opts) => { calls.push({ file, args, opts }); order.push('spawn'); return { pid: 4321, unref: () => order.push('unref') }; };
  const pid = runInstaller('D:\\up\\AnythingO-Studio-0.6.140-setup.exe', 'C:\\Users\\a\\AppData\\Local\\Programs\\AnythingO Studio\\AnythingO Studio.exe', { spawn, quit: () => order.push('quit') });
  assert.equal(pid, 4321);
  assert.equal(calls[0].file, 'D:\\up\\AnythingO-Studio-0.6.140-setup.exe');
  assert.deepEqual(calls[0].args.slice(0, 1), ['/S']);
  assert.ok(calls[0].args.includes('--updated') && calls[0].args.includes('--force-run'));
  assert.equal(calls[0].opts.detached, true, 'the installer outlives Studio');
  assert.deepEqual(order, ['spawn', 'unref', 'quit'], 'Studio closes only after the installer has started');
});

// 17 Nov 2026: after an update restart Studio stayed as three processes with no window and blocked the new copy.
test('quitting for an install ends a Studio left with no window, never one still showing a window', async () => {
  const { quitForInstall } = createRequire(import.meta.url)('../electron/app-update.cjs');
  const run = (windows) => { const calls = []; let fire; const app = { quit: () => calls.push('quit'), exit: (code) => calls.push(`exit ${code}`) };
    quitForInstall(app, () => windows, { setTimer: (fn, ms) => { calls.push(`wait ${ms}`); fire = fn; return {}; }, beforeExit: () => calls.push('bridge') }); fire(); return calls; };
  assert.deepEqual(run([]), ['quit', 'wait 15000', 'bridge', 'exit 0']);
  assert.deepEqual(run([{}]), ['quit', 'wait 15000'], 'a window still open (a save question) is left alone');
});
