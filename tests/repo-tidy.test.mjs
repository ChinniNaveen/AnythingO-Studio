import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// #175: a screenshot path built from process.env.TEMP became "undefined/..." off Windows and was committed once.
test('no tracked file sits in a folder named undefined', (t) => {
  let files;
  try { files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n'); } catch { t.skip('git is not available'); return; }
  assert.deepEqual(files.filter((file) => /(^|\/)undefined\//.test(file)), []);
});
