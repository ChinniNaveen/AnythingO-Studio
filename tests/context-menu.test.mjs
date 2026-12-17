import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { contextMenuItems, attachContextMenu } = createRequire(import.meta.url)('../electron/context-menu.cjs');
const labels = (items) => items.map((i) => (i.type === 'separator' ? '---' : i.label));

test('a misspelt word in a text box offers the right spellings first', () => {
  const items = contextMenuItems({ isEditable: true, misspelledWord: 'helo', dictionarySuggestions: ['hello', 'help', 'hero'], editFlags: { canCut: true, canCopy: true, canPaste: true, canSelectAll: true } });
  assert.deepEqual(labels(items), ['hello', 'help', 'hero', 'Add "helo" to dictionary', '---', 'Cut', 'Copy', 'Paste', '---', 'Select all']);
  assert.deepEqual(items[0], { label: 'hello', action: 'replace', word: 'hello', bold: true });
  assert.equal(items[3].action, 'learn');
});

test('no suggestions says so, and at most six are shown', () => {
  assert.equal(contextMenuItems({ isEditable: true, misspelledWord: 'qzxv', dictionarySuggestions: [] })[0].label, 'No spelling suggestions');
  const many = contextMenuItems({ isEditable: true, misspelledWord: 'a', dictionarySuggestions: ['1', '2', '3', '4', '5', '6', '7', '8'] });
  assert.equal(many.filter((i) => i.action === 'replace').length, 6);
});

test('a text box without a spelling mistake gets Cut, Copy, Paste and Select all', () => {
  const items = contextMenuItems({ isEditable: true, editFlags: { canCut: false, canCopy: false, canPaste: true } });
  assert.deepEqual(labels(items), ['Cut', 'Copy', 'Paste', '---', 'Select all']);
  assert.equal(items[0].enabled, false);
  assert.equal(items[2].enabled, true);
});

test('selected text on the page can be copied, and an empty spot shows no menu', () => {
  assert.deepEqual(labels(contextMenuItems({ selectionText: 'Shot 1.1' })), ['Copy']);
  assert.deepEqual(contextMenuItems({}), []);
  assert.deepEqual(contextMenuItems({ selectionText: '   ' }), []);
});

test('picking a spelling replaces the word, and Add to dictionary teaches it', () => {
  let handler; const done = []; let popped = 0; let built;
  const contents = { on: (name, fn) => { assert.equal(name, 'context-menu'); handler = fn; }, replaceMisspelling: (w) => done.push(['replace', w]), session: { addWordToSpellCheckerDictionary: (w) => done.push(['learn', w]) } };
  attachContextMenu(contents, { Menu: { buildFromTemplate: (t) => { built = t; return { popup: () => { popped += 1; } }; } } });
  handler({}, { isEditable: true, misspelledWord: 'Surya', dictionarySuggestions: ['Sure'], editFlags: {} });
  assert.equal(popped, 1);
  built[0].click(); built[1].click();
  assert.deepEqual(done, [['replace', 'Sure'], ['learn', 'Surya']]);
  assert.equal(built.find((i) => i.label === 'Paste').role, 'paste');
  handler({}, {});
  assert.equal(popped, 1, 'nothing to show, no menu');
});
