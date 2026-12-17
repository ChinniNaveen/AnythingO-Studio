// Issue #144: Enter that picks a word in an input method (Hindi, Telugu, Chinese…) must not send.
import test from 'node:test'
import assert from 'node:assert/strict'
import { isSendEnter } from '../src/enter-key.mjs'

const key = (extra = {}, native = {}) => ({ key: 'Enter', shiftKey: false, keyCode: 13, nativeEvent: { isComposing: false, ...native }, ...extra })

test('plain Enter sends', () => {
  assert.equal(isSendEnter(key()), true)
})

test('Enter while an input method is composing does not send', () => {
  assert.equal(isSendEnter(key({}, { isComposing: true })), false)
  assert.equal(isSendEnter(key({ keyCode: 229 })), false)
  assert.equal(isSendEnter({ key: 'Enter', shiftKey: false, isComposing: true }), false)
})

test('Shift+Enter adds a line and other keys do nothing', () => {
  assert.equal(isSendEnter(key({ shiftKey: true })), false)
  assert.equal(isSendEnter(key({ key: 'a', keyCode: 65 })), false)
})

test('the chat and picture boxes use the rule', async () => {
  const { readFileSync } = await import('node:fs')
  for (const f of ['src/ChatPanel.jsx', 'src/PictureEditor.jsx']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    assert.match(src, /isSendEnter\(e\)/, `${f} does not use isSendEnter`)
    assert.doesNotMatch(src, /e\.key === 'Enter' && !e\.shiftKey/, `${f} still has the old Enter check`)
  }
})
