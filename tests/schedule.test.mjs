import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceSchedule, createSchedule, describeSchedule, dueSchedules, nextRun, validateSchedule } from '../src/schedule.mjs';

const at = (text) => new Date(text); // local time, like the schedules themselves

test('daily runs later today, or tomorrow once the time has passed', () => {
  assert.deepEqual(nextRun({ kind: 'daily', time: '09:00' }, at('2026-10-28T08:00')), at('2026-10-28T09:00'));
  assert.deepEqual(nextRun({ kind: 'daily', time: '09:00' }, at('2026-10-28T09:00')), at('2026-10-29T09:00'));
});

test('weekly picks the next chosen day', () => {
  // 2026-10-28 is a Wednesday.
  const schedule = { kind: 'weekly', time: '18:30', days: [1, 5] };
  assert.deepEqual(nextRun(schedule, at('2026-10-28T12:00')), at('2026-10-30T18:30'));
  assert.deepEqual(nextRun(schedule, at('2026-10-30T19:00')), at('2026-11-02T18:30'));
  assert.equal(describeSchedule(schedule), 'Every Mon, Fri at 18:30');
});

test('once runs a single time and then turns itself off', () => {
  const schedule = createSchedule({ name: 'Render', kind: 'once', at: '2026-10-28T22:00' }, { nodes: [] }, at('2026-10-28T10:00'), 's1');
  assert.equal(schedule.enabled, true);
  const after = advanceSchedule(schedule, at('2026-10-28T22:00'));
  assert.equal(after.enabled, false);
  assert.equal(after.nextRunAt, null);
  assert.throws(() => createSchedule({ name: 'Late', kind: 'once', at: '2026-10-27T22:00' }, {}, at('2026-10-28T10:00')), /already passed/);
});

test('interval repeats from the last run', () => {
  const schedule = createSchedule({ name: 'Poll', kind: 'interval', minutes: '30' }, {}, at('2026-10-28T10:00'), 's2');
  assert.deepEqual(new Date(schedule.nextRunAt), at('2026-10-28T10:30'));
  assert.deepEqual(new Date(advanceSchedule(schedule, at('2026-10-28T10:31')).nextRunAt), at('2026-10-28T11:01'));
});

test('due schedules run, very late ones are reported as missed, disabled ones are ignored', () => {
  const now = at('2026-10-28T10:00');
  const schedules = [
    { id: 'due', enabled: true, nextRunAt: at('2026-10-28T09:59').toISOString() },
    { id: 'missed', enabled: true, nextRunAt: at('2026-10-28T08:00').toISOString() },
    { id: 'later', enabled: true, nextRunAt: at('2026-10-28T11:00').toISOString() },
    { id: 'off', enabled: false, nextRunAt: at('2026-10-28T09:59').toISOString() },
  ];
  const { due, missed } = dueSchedules(schedules, now);
  assert.deepEqual(due.map((s) => s.id), ['due']);
  assert.deepEqual(missed.map((s) => s.id), ['missed']);
});

test('invalid schedules explain what is missing', () => {
  assert.throws(() => validateSchedule({ name: '', kind: 'daily', time: '09:00' }), /name/);
  assert.throws(() => validateSchedule({ name: 'x', kind: 'weekly', time: '09:00', days: [] }), /day/);
  assert.throws(() => validateSchedule({ name: 'x', kind: 'interval', minutes: 1 }), /5 minutes/);
});
