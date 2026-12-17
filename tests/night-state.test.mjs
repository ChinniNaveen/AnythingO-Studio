import test from 'node:test';
import assert from 'node:assert/strict';
import { studioBusy, stopAction, carryOnFrom } from '../src/night-state.mjs';

// B12 (Sky night run): a night marked active in flows-overnight.json but not running here blocked every new night.
test('a night left active by a closed Studio does not make Studio busy', () => {
  assert.equal(studioBusy({ nightRunning: false }), false);
  assert.equal(studioBusy({ nightRunning: true }), true);
  assert.equal(studioBusy({ film: 'Making scene 2' }), true);
  assert.equal(studioBusy({ shots: 1 }), true);
});

test('start_overnight carries on a night left active, from its report', () => {
  assert.equal(carryOnFrom(null), null);
  assert.equal(carryOnFrom({ active: false, report: { made: [1] } }), null);
  assert.deepEqual(carryOnFrom({ active: true, report: { made: [1], startedAt: 'a' } }), { made: [1], startedAt: 'a' });
  assert.deepEqual(carryOnFrom({ active: true }, () => 'now'), { startedAt: 'now' });
});

// B17: the connector's stop said "stopped" but left such a night active.
test('Stop ends a night that is only marked active, and stops a running one', () => {
  assert.equal(stopAction({ nightRunning: false, active: true }), 'end');
  assert.equal(stopAction({ nightRunning: true, active: true }), 'stop');
  assert.equal(stopAction({ nightRunning: false, active: false }), 'none');
});
