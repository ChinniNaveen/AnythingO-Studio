import test from 'node:test';
import assert from 'node:assert/strict';
import { decideClose, readBoolean, workflowSignature } from '../src/save-state.mjs';

const doc = { id: 'one', position: { x: 1, y: 2 }, data: { stepType: 'script', title: 'Title', details: [], files: [] } };

test('selection and measured node size do not count as edits', () => {
  const original = workflowSignature('Example', [doc], []);
  assert.equal(workflowSignature('Example', [{ ...doc, selected: true, measured: { width: 100, height: 100 } }], []), original);
  assert.notEqual(workflowSignature('Example', [{ ...doc, position: { x: 5, y: 2 } }], []), original);
});

test('optional settings default off', () => {
  assert.equal(readBoolean({ getItem: () => null }, 'pref'), false);
  assert.equal(readBoolean({ getItem: () => 'true' }, 'pref'), true);
  assert.equal(readBoolean({ getItem: () => null }, 'pref', true), true, 'never set: the given default (Ask before exit is on by default)');
  assert.equal(readBoolean({ getItem: () => 'false' }, 'pref', true), false, 'turned off stays off');
  assert.equal(readBoolean({ getItem: () => { throw new Error('unavailable'); } }, 'pref'), false);
});

test('exit confirmation only appears when enabled and needed', async () => {
  const prompt = async () => { throw new Error('unexpected prompt'); };
  assert.equal(await decideClose({ askBeforeExit: false, workflowDirty: true }, prompt), true);
  assert.equal(await decideClose({ askBeforeExit: true, workflowDirty: false }, prompt), true);
  let seen;
  assert.equal(await decideClose({ askBeforeExit: true, busy: true }, async (options) => { seen = options; return 'cancel'; }), false);
  assert.deepEqual(seen, { workflow: false, scene: false, running: true });
});

test('cancel keeps the app open and discard closes without saving', async () => {
  const state = { askBeforeExit: true, workflowDirty: true, save: async () => { throw new Error('should not save'); } };
  assert.equal(await decideClose(state, async () => 'cancel'), false);
  assert.equal(await decideClose(state, async () => 'discard'), true);
});

test('save on exit saves both changed documents and stops on cancellation', async () => {
  const calls = [];
  const state = { askBeforeExit: true, workflowDirty: true,
    save: async () => { calls.push('workflow'); return true; },
    sceneState: { dirty: true, save: async () => { calls.push('scene'); return true; } } };
  assert.equal(await decideClose(state, async () => 'save'), true);
  assert.deepEqual(calls, ['workflow', 'scene']);
  calls.length = 0;
  state.save = async () => { calls.push('workflow'); return false; };
  assert.equal(await decideClose(state, async () => 'save'), false);
  assert.deepEqual(calls, ['workflow']);
  state.save = async () => true;
  state.sceneState.save = async () => false;
  assert.equal(await decideClose(state, async () => 'save'), false);
});

test('save failures propagate so the caller can show an error and keep the app open', async () => {
  const state = { askBeforeExit: true, workflowDirty: true, save: async () => { throw new Error('Disk full'); } };
  await assert.rejects(decideClose(state, async () => 'save'), /Disk full/);
});
