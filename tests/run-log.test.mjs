import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRunLog, honestNumbers, runLogMarkdown, durationText, notForShowcase } from '../src/run-log.mjs';

const report = {
  startedAt: '2026-11-06T20:00:00Z', finishedAt: '2026-11-07T02:40:00Z', restarts: 0, comfyRestarts: 1,
  steps: [
    { shot: 'pictures', step: 'characters and places', try: 1, seconds: 300, ok: true },
    { shot: '1.1', step: 'frames', try: 1, seconds: 240, ok: true },
    { shot: '1.1', step: 'video', try: 1, seconds: 600, ok: true },
    { shot: '1.2', step: 'frames', try: 1, seconds: 200, ok: false },
    { shot: '1.2', step: 'frames', try: 2, seconds: 220, ok: true },
    { shot: '1.2', step: 'video', try: 1, seconds: 600, ok: true },
    { shot: '1.3', step: 'video', try: 1, seconds: 600, ok: true },
    { shot: '1.3', step: 'video re-make', try: 2, seconds: 600, ok: true },
    { shot: '1.4', step: 'video', try: 1, seconds: 600, ok: true },
    { shot: '1.4', step: 'video re-make', try: 2, seconds: 600, ok: true },
    { shot: '1.4', step: 'video re-make', try: 3, seconds: 600, ok: true },
    { shot: '1.5', step: 'frames', try: 2, seconds: 100, ok: false },
  ],
  remade: [{ shot: '1.3', times: 1 }, { shot: '1.4', times: 2 }],
  gaps: [{ shot: '1.4', why: 'Almost no movement in this clip.', tries: 3 }],
  failed: [{ shot: '1.5', step: 'frames', why: 'broke' }],
};
const rows = [
  { at: '2026-11-06T19:00:00Z', model: 'Wan 2.2', profile: 'local-wan', usd: 0 },
  { at: '2026-11-06T21:00:00Z', model: 'Wan 2.2', profile: 'local-wan', usd: 0 },
  { at: '2026-11-06T21:10:00Z', model: 'Qwen-Image 2.1', profile: 'local-qwen', usd: 0 },
];

test('a run log counts first-try, re-made, gaps and failures per shot', () => {
  const log = buildRunLog(report, rows, { film: 'Demo', pc: 'an RTX 4070' });
  assert.deepEqual(log.counts, { shots: 5, firstTry: 1, remade: 2, gaps: 1, failed: 1 });
  assert.equal(log.seconds, 6 * 3600 + 40 * 60);
  assert.equal(log.shots.find((s) => s.shot === '1.1').seconds, 840);
  assert.equal(log.picturesSeconds, 300);
  assert.equal(log.comfyRestarts, 1);
});

test('only files made during the run count, and local models are free', () => {
  const log = buildRunLog(report, rows);
  assert.deepEqual(log.models.map((m) => [m.name, m.files]), [['Wan 2.2', 1], ['Qwen-Image 2.1', 1]]);
  assert.equal(log.cost, 'free on this PC');
});

test('a paid model shows its cost', () => {
  const paid = [{ at: '2026-11-06T21:00:00Z', model: 'Wan 3.0', profile: 'flows-online-video', usd: 0.65 }, { at: '2026-11-06T22:00:00Z', model: 'Wan 3.0', profile: 'flows-online-video', usd: 0.65 }];
  assert.equal(buildRunLog(report, paid).cost, '$1.30');
});

test('a model that is not cleared for commercial use is marked in the log', () => {
  const log = buildRunLog(report, rows);
  assert.equal(log.models.find((m) => m.name === 'Qwen-Image 2.1').showcaseOk, false);
  assert.equal(log.models.find((m) => m.name === 'Wan 2.2').showcaseOk, true);
  assert.equal(notForShowcase('MIT'), false);
  assert.equal(notForShowcase(''), true);
  assert.match(runLogMarkdown(log), /\| Qwen-Image 2\.1 .*\*\*no\*\*/);
});

test('the honest-numbers line reads like the plan', () => {
  const log = buildRunLog(report, rows, { pc: 'an RTX 4070' });
  assert.equal(honestNumbers(log), '5 shots, 1 first try, 2 re-made automatically, 1 beyond the model, 1 failed, 6 h 40 min, on an RTX 4070, free on this PC');
});

test('durations read plainly', () => {
  assert.equal(durationText(40), '40 s');
  assert.equal(durationText(720), '12 min');
  assert.equal(durationText(3900), '1 h 5 min');
  assert.equal(durationText(null), 'still running');
});

test('time paused with Pause is left out of the total', () => {
  const log = buildRunLog({ ...report, pausedSeconds: 3600 }, rows, { film: 'Test', kind: 'overnight', pc: 'this PC' });
  assert.equal(log.seconds, 6 * 3600 + 40 * 60 - 3600);
  assert.match(runLogMarkdown(log), /Paused for 1 h/);
});
