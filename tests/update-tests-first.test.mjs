// #203: Update now tests the new Studio on this PC before it builds and installs it.
import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const su = createRequire(import.meta.url)('../electron/source-update.cjs');

function fakeRun(answers, ran = []) {
  return async (cmd, args, opts = {}) => {
    const line = [cmd, ...args].join(' ');
    ran.push(line);
    for (const [pattern, answer] of answers) if (pattern.test(line)) {
      if (typeof answer === 'function') return answer(opts);
      if (answer instanceof Error) throw answer;
      return answer;
    }
    return '';
  };
}
const dir = () => mkdtempSync(join(tmpdir(), 'upd-test-'));
// What `npm run test:brief` prints when two tests fail (the dot reporter: dots, then each failure with ✖).
const failingTests = (opts) => {
  for (const line of ['..........X..X', '✖ narrating stops plainly (6.2ms)', '  AssertionError: expected 1', '✖ the update card shows the steps (12.0ms)', '✖ the update card shows the steps (12.0ms)']) opts.onLine?.(line);
  throw new Error('npm run test:brief exited with code 1');
};

test('#203: the test step runs after the parts and before the build', async () => {
  const ran = [];
  const events = [];
  const result = await su.runUpdate({ dir: dir(), run: fakeRun([[/git status/, '']], ran), busy: async () => '', onStep: (e) => events.push(e) });
  assert.equal(result.ready, true);
  assert.deepEqual(events.filter((e) => e.state === 'done').map((e) => e.id), ['get', 'parts', 'test', 'build']);
  const at = (re) => ran.findIndex((l) => re.test(l));
  assert.ok(at(/npm ci/) < at(/npm run test:brief/) && at(/npm run test:brief/) < at(/dist:installer/));
  assert.equal(su.STEPS.find((s) => s.id === 'test').label, 'Test it on this PC');
});

test('#203: a failing test stops before the build and names the failed tests', async () => {
  const ran = [];
  const result = await su.runUpdate({ dir: dir(), run: fakeRun([[/git status/, ''], [/test:brief/, failingTests]], ran), busy: async () => '' });
  assert.equal(result.failed, 'test');
  assert.ok(!ran.some((l) => /dist:installer/.test(l)), 'nothing is built');
  assert.deepEqual(result.failedTests, ['narrating stops plainly', 'the update card shows the steps']);
  assert.match(result.message, /^The tests found a problem, so nothing was built or installed\. The Studio you have is unchanged\./);
  assert.match(result.message, /narrating stops plainly; the update card shows the steps/);
  assert.equal(result.canSkipTests, true);
  assert.ok(result.log.some((l) => /AssertionError/.test(l)), 'the log keeps the full output');
});

test('#203: at most 5 failed tests are named', () => {
  const log = Array.from({ length: 8 }, (_, i) => `✖ test ${i + 1} (1ms)`);
  assert.deepEqual(su.failedTests(log), ['test 1', 'test 2', 'test 3', 'test 4', 'test 5']);
  assert.deepEqual(su.failedTests(['all fine', '.....']), []);
});

test('#203: Update without the tests leaves out only the test step', async () => {
  const ran = [];
  const events = [];
  const result = await su.runUpdate({ dir: dir(), run: fakeRun([[/git status/, '']], ran), busy: async () => '', steps: su.stepsFor({ skipTests: true }), onStep: (e) => events.push(e) });
  assert.equal(result.ready, true);
  assert.ok(!ran.some((l) => /test:brief/.test(l)));
  assert.deepEqual(events.filter((e) => e.state === 'done').map((e) => e.id), ['get', 'parts', 'build']);
  assert.deepEqual(su.stepsFor({}).map((s) => s.id), ['get', 'parts', 'test', 'build']);
});

test('#203: the GitHub check runs only when started by hand', async () => {
  const { readFile } = await import('node:fs/promises');
  const flow = await readFile(new URL('../.github/workflows/verify.yml', import.meta.url), 'utf8');
  const on = flow.split(/\njobs:/)[0].split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  assert.match(on, /workflow_dispatch/);
  assert.doesNotMatch(on, /pull_request|push:/);
});

test('#203: the update card shows the test step and the skip button', async () => {
  const { readFile } = await import('node:fs/promises');
  const card = await readFile(new URL('../src/UpdateCard.jsx', import.meta.url), 'utf8');
  assert.match(card, /\['test', 'Test it on this PC'/);
  assert.match(card, /Update without the tests/);
});

test('#203: a failed test that mentions EPERM is not run again as a busy file', async () => {
  const ran = [];
  const eperm = (opts) => { opts.onLine?.('✖ a file busy with EPERM is tried again (3ms)'); throw new Error('npm run test:brief exited with code 1'); };
  const result = await su.runUpdate({ dir: dir(), run: fakeRun([[/git status/, ''], [/test:brief/, eperm]], ran), busy: async () => '', retryMs: 1 });
  assert.equal(result.failed, 'test');
  assert.equal(ran.filter((l) => /test:brief/.test(l)).length, 1, 'the tests ran once');
});
