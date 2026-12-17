import test from 'node:test';
import assert from 'node:assert/strict';
import { NEW_TAB_NAME, closeTab, createTab, findTabByPath, isBlankTab, isTabDirty, restoreTabs, serializeTabs, tabTitle } from '../src/workflow-tabs.mjs';
import { normalizeWorkflow } from '../src/workflow.mjs';

const step = (id) => ({ id, type: 'step', position: { x: 0, y: 0 }, data: { stepType: 'text', title: 'Write', description: '', files: [], details: [], status: 'todo' } });

test('a new tab is blank, named New workflow and never asks to save', () => {
  const tab = createTab({ needsDetails: true, folder: 'D:\\Flows' });
  assert.equal(tab.name, NEW_TAB_NAME);
  assert.equal(tab.needsDetails, true);
  assert.equal(isBlankTab(tab), true);
  assert.equal(isTabDirty(tab), false);
  assert.equal(tabTitle({ name: '  ' }), 'Untitled');
});

test('a tab with steps that differ from the last save is dirty', () => {
  const tab = createTab({ name: 'Scene 5' });
  const changed = { ...tab, nodes: [step('a')] };
  assert.equal(isTabDirty(changed), true);
  assert.equal(isBlankTab(changed), false);
  const saved = createTab({ name: 'Scene 5', nodes: [step('a')] });
  assert.equal(isTabDirty(saved), false);
});

test('an open file is found by its path, whatever the slashes or case', () => {
  const tabs = [createTab(), createTab({ path: 'D:\\The-Last-Light-Project\\flows\\restore.flow' })];
  assert.equal(findTabByPath(tabs, 'd:/the-last-light-project/flows/RESTORE.flow'), tabs[1]);
  assert.equal(findTabByPath(tabs, ''), null);
  assert.equal(isBlankTab(tabs[1]), false); // a tab that has a file is not reused
});

test('closing a tab brings the next one to the front and never leaves no tab', () => {
  const [a, b, c] = [createTab({ name: 'A' }), createTab({ name: 'B' }), createTab({ name: 'C' })];
  assert.deepEqual(closeTab([a, b, c], b.id, b.id), { tabs: [a, c], activeId: c.id });
  assert.deepEqual(closeTab([a, b, c], c.id, c.id), { tabs: [a, b], activeId: b.id });
  assert.deepEqual(closeTab([a, b, c], a.id, c.id), { tabs: [b, c], activeId: c.id });
  const last = closeTab([a], a.id, a.id);
  assert.equal(last.tabs.length, 1);
  assert.notEqual(last.activeId, a.id);
  assert.equal(isBlankTab(last.tabs[0]), true);
});

test('open tabs survive a restart with their files and save state', () => {
  const a = createTab({ name: 'A', nodes: [{ ...step('a'), selected: true }], path: 'D:\\a.flow', purpose: 'stills' });
  const b = { ...createTab({ name: 'B' }), nodes: [step('b')] };
  const text = serializeTabs([a, b], b.id);
  assert.equal(JSON.parse(text).tabs[0].nodes[0].selected, false);
  const back = restoreTabs(text, normalizeWorkflow);
  assert.equal(back.activeId, b.id);
  assert.equal(back.tabs[0].path, 'D:\\a.flow');
  assert.equal(back.tabs[0].purpose, 'stills');
  assert.equal(isTabDirty(back.tabs[0]), false);
  assert.equal(isTabDirty(back.tabs[1]), true);
  assert.equal(restoreTabs('not json', normalizeWorkflow), null);
  assert.equal(restoreTabs(JSON.stringify({ tabs: [] }), normalizeWorkflow), null);
});
