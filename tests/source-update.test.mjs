// Issue #148: Studio finds new changes on GitHub main itself; one click pulls, builds and installs them.
import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const su = createRequire(import.meta.url)('../electron/source-update.cjs');

const CHANGELOG = `# Changelog

## Unreleased

- **Enter no longer sends a half-typed word (0.6.149, #144).** Body text.
- **The Studio brain (0.6.148, #115).** Body.
- **Coding agents get Google's Modern Web Guidance (#141).** No version on this one.
- **Night run fixes (0.6.147).** Body.
`;

test('what is new lists the CHANGELOG entries newer than the installed version', () => {
  assert.deepEqual(su.whatsNew(CHANGELOG, '0.6.147'), [
    { title: 'Enter no longer sends a half-typed word', version: '0.6.149' },
    { title: 'The Studio brain', version: '0.6.148' },
  ]);
  assert.deepEqual(su.whatsNew(CHANGELOG, '0.6.149'), []);
  assert.equal(su.whatsNew('', '0.6.1').length, 0);
  const sectioned = `# Changelog\n\n## 0.6.285\n\n- **Studio UI & Updater Fixes (\`src/styles.css\`).**\n\n## 0.6.284\n\n- **Wave 2 & 3 Speed Upgrade (\`electron/main.cjs\`).**\n\n## 0.6.283\n\n- **Stage 4 Crowds.**\n`;
  assert.deepEqual(su.whatsNew(sectioned, '0.6.283'), [
    { title: 'Studio UI & Updater Fixes', version: '0.6.285' },
    { title: 'Wave 2 & 3 Speed Upgrade', version: '0.6.284' },
  ]);
  assert.deepEqual(su.whatsNew(sectioned, '0.6.284'), [
    { title: 'Studio UI & Updater Fixes', version: '0.6.285' },
  ]);
});

test('the build folder is the git checkout that holds the update folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'src-'));
  mkdirSync(join(root, '.git')); mkdirSync(join(root, 'release'));
  writeFileSync(join(root, 'package.json'), '{"name":"flows","version":"0.6.148"}');
  assert.equal(su.buildFolder(join(root, 'release')), root);
  assert.equal(su.buildFolder(root), '', 'the checkout itself is not the update folder: the installer lands in release');
  assert.equal(su.buildFolder(join(tmpdir(), 'nowhere-xyz')), '');
  assert.equal(su.buildFolder(''), '');
});

// A fake runner: answers by command line, records what ran.
function fakeRun(answers, ran = []) {
  return async (cmd, args, opts = {}) => {
    const line = [cmd, ...args].join(' ');
    ran.push(line);
    for (const [pattern, answer] of answers) if (pattern.test(line)) {
      if (answer instanceof Error) throw answer;
      opts.onLine?.(`out: ${line}`);
      return typeof answer === 'function' ? answer() : answer;
    }
    return '';
  };
}

test('the check fetches main and reports the newer version with what is new', async () => {
  const ran = [];
  const run = fakeRun([
    [/git status/, ''],
    [/git show origin\/main:package\.json/, '{"version":"0.6.149"}'],
    [/git show origin\/main:CHANGELOG\.md/, CHANGELOG],
    [/git rev-parse --short origin\/main/, 'abc1234'],
  ], ran);
  const found = await su.checkSource({ dir: '/repo', current: '0.6.147', run });
  assert.equal(found.version, '0.6.149');
  assert.equal(found.commit, 'abc1234');
  assert.equal(found.news.length, 2);
  assert.equal(found.dirty, false);
  assert.ok(ran.some((l) => l === 'git fetch origin main'), 'fetches main first');
  assert.equal(await su.checkSource({ dir: '/repo', current: '0.6.149', run }), null, 'up to date');
});

test('a checkout with local changes is reported, never wiped', async () => {
  const run = fakeRun([
    [/git status/, ' M src/App.jsx\n'],
    [/package\.json/, '{"version":"0.6.149"}'],
    [/CHANGELOG/, CHANGELOG],
  ]);
  const found = await su.checkSource({ dir: '/repo', current: '0.6.147', run });
  assert.equal(found.dirty, true);
  await assert.rejects(su.runUpdate({ dir: '/repo', run, busy: async () => '', steps: su.STEPS }), /local changes/);
});

test('missing git or Node is named in plain words', async () => {
  const run = fakeRun([[/^git --version/, new Error('not found')], [/npm --version/, '10.9.0']]);
  assert.match(await su.missingTools(run), /Git/);
  const ok = fakeRun([[/--version/, '1']]);
  assert.equal(await su.missingTools(ok), '');
});

test('the four steps run in order, and a failure stops the rest with the step named', async () => {
  const ran = [];
  const events = [];
  const run = fakeRun([[/git status/, ''], [/npm ci/, new Error('npm ci exited with code 1')]], ran);
  const dir = mkdtempSync(join(tmpdir(), 'upd-'));
  const result = await su.runUpdate({ dir, run, busy: async () => '', onStep: (e) => events.push(e) });
  assert.equal(result.failed, 'parts');
  assert.match(result.message, /Install its parts/);
  assert.ok(!ran.some((l) => /dist:installer/.test(l)), 'build never ran after the failure');
  assert.deepEqual(events.filter((e) => e.state === 'done').map((e) => e.id), ['get']);
  assert.ok(result.log.some((l) => /npm ci/.test(l)), 'the log keeps the output');
  assert.equal(existsSync(join(dir, '.studio-building')), false, 'the lock is removed after a failure');
});

test('all steps passing ends ready to install, with each step timed', async () => {
  const run = fakeRun([[/git status/, '']]);
  const dir = mkdtempSync(join(tmpdir(), 'upd-'));
  const events = [];
  const result = await su.runUpdate({ dir, run, busy: async () => '', onStep: (e) => events.push(e) });
  assert.equal(result.failed, undefined);
  assert.equal(result.ready, true);
  assert.deepEqual(events.filter((e) => e.state === 'done').map((e) => e.id), ['get', 'parts', 'test', 'build']); // #203 added the test step
  assert.ok(events.filter((e) => e.state === 'done').every((e) => Number.isFinite(e.ms)));
  assert.ok(Number.isFinite(result.buildMs));
});

test('Stop ends the update and runs nothing more', async () => {
  const stop = new AbortController();
  const ran = [];
  const run = fakeRun([[/git status/, ''], [/git checkout/, () => { stop.abort(); return ''; }]], ran);
  const result = await su.runUpdate({ dir: mkdtempSync(join(tmpdir(), 'upd-')), run, busy: async () => '', signal: stop.signal });
  assert.equal(result.stopped, true);
  assert.ok(!ran.some((l) => /npm ci/.test(l)));
});

test('it waits by itself while the graphics card is busy, says why, then carries on', async () => {
  const answers = ['ComfyUI is making something', 'ComfyUI is making something', ''];
  const waits = [];
  const ran = [];
  const result = await su.runUpdate({ dir: mkdtempSync(join(tmpdir(), 'upd-')), run: fakeRun([[/git status/, '']], ran), busy: async () => answers.shift() ?? '', onWait: (why) => waits.push(why), waitEveryMs: 5 });
  assert.equal(result.ready, true);
  assert.deepEqual(waits.slice(0, 3), ['ComfyUI is making something', 'ComfyUI is making something', '']);
  assert.ok(ran.some((l) => /dist:installer/.test(l)));
});

test('a job that starts mid-build makes the next step wait', async () => {
  let calls = 0;
  const ran = [];
  const busy = async () => { calls += 1; return calls === 3 ? 'A film run is going' : ''; };
  const waits = [];
  const result = await su.runUpdate({ dir: mkdtempSync(join(tmpdir(), 'upd-')), run: fakeRun([[/git status/, '']], ran), busy, onWait: (w) => waits.push(w), waitEveryMs: 5 });
  assert.equal(result.ready, true);
  assert.ok(waits.includes('A film run is going'), 'waited before a later step');
});

test('Stop while waiting ends without building', async () => {
  const stop = new AbortController();
  const ran = [];
  setTimeout(() => stop.abort(), 20);
  const result = await su.runUpdate({ dir: mkdtempSync(join(tmpdir(), 'upd-')), run: fakeRun([[/git status/, '']], ran), busy: async () => 'busy', signal: stop.signal, waitEveryMs: 5 });
  assert.equal(result.stopped, true);
  assert.ok(!ran.some((l) => /npm|checkout/.test(l)));
});

test('commits on the build folder that are not on GitHub are never dropped', async () => {
  const run = fakeRun([[/git status/, ''], [/rev-list --count/, '2']]);
  await assert.rejects(su.runUpdate({ dir: mkdtempSync(join(tmpdir(), 'upd-')), run, busy: async () => '' }), /not on GitHub/);
});

test('a second update while one is building is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'upd-'));
  writeFileSync(join(dir, '.studio-building'), String(Date.now()));
  await assert.rejects(su.runUpdate({ dir, run: fakeRun([[/git status/, '']]), busy: async () => '' }), /already being built/);
});

test('a stale lock left by a dead Studio PID recovers automatically while a live PID lock is still refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'upd-'));
  writeFileSync(join(dir, '.studio-building'), JSON.stringify({ pid: process.pid, at: Date.now() }));
  await assert.rejects(su.runUpdate({ dir, run: fakeRun([[/git status/, '']]), busy: async () => '' }), /already being built/);
  writeFileSync(join(dir, '.studio-building'), JSON.stringify({ pid: 99999999, at: Date.now() }));
  const res = await su.runUpdate({ dir, run: fakeRun([[/git status/, '']]), busy: async () => '', alreadyBuilt: true });
  assert.equal(res.ready, true);
  assert.equal(res.skipped, true);
});

test('when the installer for that version is already built, only install is left', async () => {
  const ran = [];
  const run = fakeRun([[/git status/, '']], ran);
  const result = await su.runUpdate({ dir: mkdtempSync(join(tmpdir(), 'upd-')), run, busy: async () => '', alreadyBuilt: true });
  assert.equal(result.ready, true);
  assert.equal(result.skipped, true);
  assert.ok(!ran.some((l) => /npm|checkout/.test(l)));
});

// 18 Nov 2026 (deliberate change): comfyBusy() is gone. Building no longer waits for ComfyUI at all; only the install
// waits, and only for a film run or a ComfyUI that Studio started (Naveen: "why he need to wait for that ?").
test('ComfyUI jobs: a running or waiting job counts, an empty queue or ComfyUI off does not', async () => {
  const q = (body) => async () => ({ ok: true, json: async () => body });
  assert.equal(await su.comfyJobs(q({ queue_running: [[1]], queue_pending: [] })), 1);
  assert.equal(await su.comfyJobs(q({ queue_running: [[1]], queue_pending: [[2], [3]] })), 3);
  assert.equal(await su.comfyJobs(q({ queue_running: [], queue_pending: [] })), 0);
  assert.equal(await su.comfyJobs(async () => { throw new Error('off'); }), 0);
});

test('the install waits for a film run or a busy ComfyUI that Studio started, never for a ComfyUI started outside Studio', async () => {
  const q = (body) => async () => ({ ok: true, json: async () => body });
  const busyQueue = q({ queue_running: [[1]], queue_pending: [[2]] });
  assert.equal(await su.installBusy({ ownComfy: false, fetcher: busyQueue }), '', 'another program\'s ComfyUI keeps running after Studio closes');
  let asked = 0;
  await su.installBusy({ ownComfy: false, fetcher: async () => { asked += 1; return busyQueue(); } });
  assert.equal(asked, 0, 'it is not even asked');
  assert.match(await su.installBusy({ ownComfy: true, fetcher: busyQueue }), /^The ComfyUI that Studio started is making something \(2 jobs\)\. Closing Studio to install would stop it/);
  assert.equal(await su.installBusy({ ownComfy: true, fetcher: q({ queue_running: [], queue_pending: [] }) }), '');
  assert.match(await su.installBusy({ film: 'Make the pictures', ownComfy: false }), /^A film run is going \(Make the pictures\)\. Closing Studio to install would stop it/);
  assert.equal(await su.installBusy(), '');
});

test('the build takes as long as last time, rounded for people', () => {
  assert.equal(su.minutesText(0), 'a few minutes');
  assert.equal(su.minutesText(7.4 * 60e3), 'about 7 minutes');
  assert.equal(su.minutesText(50e3), 'about 1 minute');
});

test('the card explains what happens, and About and Help say how updates work', async () => {
  const { readFile } = await import('node:fs/promises');
  const card = await readFile(new URL('../src/UpdateCard.jsx', import.meta.url), 'utf8');
  for (const s of ["What's new", 'What happens when you click Update now', 'Before you start', 'Update now', 'Copy log', 'Stop']) assert.ok(card.includes(s), `card lacks "${s}"`);
  assert.ok((await readFile(new URL('../src/AboutPage.jsx', import.meta.url), 'utf8')).includes('UpdateCard'));
  assert.ok((await readFile(new URL('../src/HelpPage.jsx', import.meta.url), 'utf8')).includes('Updating Studio'));
});
