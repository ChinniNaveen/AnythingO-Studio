// Naveen, 14 Nov 2026: "its already updated but still showing". Studio 0.6.156 showed the banner and the card
// "AnythingO Studio 0.6.156 is on GitHub" with a blank "You have": the up-to-date answer carries a version too.
import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isGithubUpdate } from '../src/github-update.mjs';

const about = await readFile(new URL('../src/AboutPage.jsx', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('an up-to-date answer is not an update', () => {
  assert.equal(isGithubUpdate({ upToDate: true, version: '0.6.156', current: '0.6.156' }), false);
  assert.equal(isGithubUpdate({ noFolder: true }), false);
  assert.equal(isGithubUpdate({ missing: 'Git is not installed.' }), false);
  assert.equal(isGithubUpdate(null), false);
  assert.equal(isGithubUpdate({ version: '0.6.157', current: '0.6.156' }), true);
});

test('the banner and the About card only show for a real update', () => {
  assert.match(app, /isGithubUpdate\(found\)/);
  assert.match(about, /offer === 'github' && <UpdateCard/);
});

// Naveen, 14 Nov 2026: "its showing 2 in the same page": "0.6.158 is ready to install" (built in the folder) and
// "0.6.160 is on GitHub", plus two bars. Only one update is offered: the newest one.
import { pickUpdate, compareVersions } from '../src/github-update.mjs';

test('versions compare as numbers', () => {
  assert.ok(compareVersions('0.6.160', '0.6.158') > 0);
  assert.ok(compareVersions('0.6.99', '0.6.100') < 0);
  assert.equal(compareVersions('0.6.157', '0.6.157'), 0);
});

test('only the newest update is offered', () => {
  assert.equal(pickUpdate({ version: '0.6.158' }, { version: '0.6.160', current: '0.6.157' }), 'github');
  assert.equal(pickUpdate({ version: '0.6.160' }, { version: '0.6.160', current: '0.6.157' }), 'folder');
  assert.equal(pickUpdate(null, { version: '0.6.160', current: '0.6.157' }), 'github');
  assert.equal(pickUpdate({ version: '0.6.158' }, { upToDate: true, version: '0.6.157' }), 'folder');
  assert.equal(pickUpdate(null, { upToDate: true, version: '0.6.157' }), null);
});

test('About and the bars follow pickUpdate', () => {
  assert.match(about, /pickUpdate\(update, github\)/);
  assert.match(app, /pickUpdate\(upgrade, githubUpdate\)/);
});

// Same day: "Install its parts" failed with EPERM on ffmpeg.exe, held for a moment by the antivirus. One more try.
import { createRequire } from 'node:module';

import { tmpdir } from 'node:os';
import { join } from 'node:path';
const su = createRequire(import.meta.url)('../electron/source-update.cjs');

test('a step whose file is only busy (EPERM) is tried once more', async () => {
  let tries = 0;
  const ran = [];
  const run = async (cmd, args) => {
    const line = [cmd, ...args].join(' ');
    ran.push(line);
    if (/npm ci/.test(line) && (tries += 1) === 1) throw new Error("EPERM: operation not permitted, unlink 'node_modules\\ffmpeg-static\\ffmpeg.exe'");
    return '';
  };
  const result = await su.runUpdate({ dir: mkdtempSync(join(tmpdir(), 'upd-')), run, busy: async () => '', retryMs: 1 });
  assert.equal(result.ready, true);
  assert.equal(tries, 2);
  assert.ok(result.log.some((l) => /busy/.test(l)), 'the log says it tried again');
});

test('a real failure is not tried again', async () => {
  let tries = 0;
  const run = async (cmd, args) => { if (/npm ci/.test([cmd, ...args].join(' '))) { tries += 1; throw new Error('npm ci exited with code 1'); } return ''; };
  const result = await su.runUpdate({ dir: mkdtempSync(join(tmpdir(), 'upd-')), run, busy: async () => '', retryMs: 1 });
  assert.equal(result.failed, 'parts');
  assert.equal(tries, 1);
});

// Naveen, 14 Nov 2026 (0.6.163): npm ci kept failing with EPERM on ffmpeg.exe while the PC's older auto-build worked in
// the same checkout. A busy file is now tried up to 4 times in all, waiting for anything busy in between, and the final
// message says what to do.
test('a file that stays busy is tried 4 times, then the message says another program holds it', async () => {
  let tries = 0;
  let waits = 0;
  const run = async (cmd, args) => { if (/npm ci/.test([cmd, ...args].join(' '))) { tries += 1; throw new Error('npm ci exited with code 4294963248'); } return ''; };
  const result = await su.runUpdate({ dir: mkdtempSync(join(tmpdir(), 'upd-')), run: async (cmd, args, o) => { if (/npm ci/.test([cmd, ...args].join(' '))) o.onLine?.('npm error code EPERM'); return run(cmd, args); }, busy: async () => { waits += 1; return ''; }, retryMs: 1 });
  assert.equal(result.failed, 'parts');
  assert.equal(tries, 4);
  assert.ok(waits >= 5, 'it looks for busy work before each new try');
  assert.match(result.message, /in use by another program/);
  assert.equal(result.log.filter((l) => /Trying again/.test(l)).length, 3);
});

test('the older auto-build task running makes the update wait', async () => {
  const run = async (cmd, args) => { assert.equal(cmd, 'powershell'); assert.match(args.at(-1), /Studio auto-build/); return 'TASK\r\n'; };
  assert.match(await su.otherBuildBusy('D:\\Build\\Flows', { run, platform: 'win32' }), /auto-build" task is building/);
});

test('programs running from the build folder make the update wait; nothing running means go', async () => {
  let script = '';
  const busyRun = async (cmd, args) => { script = args.at(-1); return 'PROC node.exe\r\nPROC node.exe\r\nPROC app-builder.exe\r\n'; };
  assert.equal(await su.otherBuildBusy("D:\\Naveen's Build\\", { run: busyRun, platform: 'win32', self: 42 }), 'node.exe, app-builder.exe are running from your build folder. The update waits until they close.');
  assert.match(script, /'D:\\Naveen''s Build\\'/, 'the folder is quoted for PowerShell and ends in one backslash');
  assert.match(script, /ProcessId -ne 42/, 'Studio itself is never counted');
  assert.match(script, /ProcessId -ne \$PID/, 'the checking PowerShell never counts itself (its command line holds the folder path)');
  assert.match(script, /-not \(\$_\.ParentProcessId -eq 42 -and \$_\.Name -eq 'powershell\.exe'\)/, 'other checker PowerShells Studio started are not counted');
  assert.equal(await su.otherBuildBusy('D:\\Build', { run: async () => '', platform: 'win32' }), '');
  assert.equal(await su.otherBuildBusy('D:\\Build', { run: async () => { throw new Error('no powershell'); }, platform: 'win32' }), '');
  assert.equal(await su.otherBuildBusy('/home/build', { run: async () => 'TASK', platform: 'linux' }), '', 'only Windows has the task');
});

// Naveen, same day: "otherwise the old files will pileup". Five 139 MB installers had built up in release.
import { writeFileSync, readdirSync } from 'node:fs';

test('only the newest two installers are kept', () => {
  const names = ['AnythingO-Studio-0.6.148-setup.exe', 'AnythingO-Studio-0.6.148-setup.exe.blockmap', 'AnythingO-Studio-0.6.160-setup.exe', 'AnythingO-Studio-0.6.160-setup.exe.blockmap', 'AnythingO-Studio-0.6.158-setup.exe', 'AnythingO-Studio-0.6.99-setup.exe', 'latest.yml', 'win-unpacked'];
  assert.deepEqual(su.oldInstallers(names).sort(), ['AnythingO-Studio-0.6.148-setup.exe', 'AnythingO-Studio-0.6.148-setup.exe.blockmap', 'AnythingO-Studio-0.6.99-setup.exe']);
  const dir = mkdtempSync(join(tmpdir(), 'rel-'));
  for (const n of names.slice(0, 7)) writeFileSync(join(dir, n), 'x');
  su.pruneInstallers(dir);
  assert.deepEqual(readdirSync(dir).sort(), ['AnythingO-Studio-0.6.158-setup.exe', 'AnythingO-Studio-0.6.160-setup.exe', 'AnythingO-Studio-0.6.160-setup.exe.blockmap', 'latest.yml']);
  assert.deepEqual(su.pruneInstallers(join(dir, 'missing')), [], 'a missing folder is fine');
});
