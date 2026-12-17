import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { createLimiter } = createRequire(import.meta.url)('../electron/limiter.cjs');

test('online film jobs: at most 3 at once, the rest in order', async () => {
  const line = createLimiter(3);
  const started = []; const releases = [];
  const jobs = [1, 2, 3, 4, 5].map((n) => line.turn().then((release) => { started.push(n); releases.push(release); }));
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(started, [1, 2, 3]); assert.equal(line.waiting(), 2);
  releases[0](); releases[0](); // a second release does nothing
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(started, [1, 2, 3, 4]); assert.equal(line.running(), 3);
  releases[1](); releases[2](); releases[3]();
  await Promise.all(jobs);
  assert.deepEqual(started, [1, 2, 3, 4, 5]);
});
