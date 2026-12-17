import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { readPicklistOptions } from '../src/picklist-options.mjs';

test('picklists preserve option labels, values, groups and disabled states', () => {
  const h = React.createElement;
  const options = [h('option', { key: 'empty', value: '' }, 'Choose a model…'),
    h('optgroup', { key: 'local', label: 'On this PC' }, h('option', { value: 'qwen', disabled: true }, 'Qwen unavailable')),
    h('optgroup', { key: 'online', label: 'Online services' }, h('option', { value: 'api' }, 'Cloud API'))];
  assert.deepEqual(readPicklistOptions(options), [
    { value: '', label: 'Choose a model…', disabled: false, group: null },
    { value: 'qwen', label: 'Qwen unavailable', disabled: true, group: 'On this PC' },
    { value: 'api', label: 'Cloud API', disabled: false, group: 'Online services' },
  ]);
});
test('picklists support ordinary option text values and nested fragments', () => {
  const h = React.createElement;
  assert.deepEqual(readPicklistOptions(h(React.Fragment, null, h('option', null, 'GET'))), [
    { value: 'GET', label: 'GET', disabled: false, group: null },
  ]);
});