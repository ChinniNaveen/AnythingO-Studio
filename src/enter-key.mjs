// Enter-to-send for text boxes that is safe with input methods (#144).
// While someone types Hindi, Telugu, Chinese and so on with an input method, Enter picks the
// word; it must not send. Chromium flags that keydown with isComposing (keyCode 229 too).
// Guide: modern-web-guidance `ime-safe-enter-submit`.
export function isSendEnter(e) {
  if (e.key !== 'Enter' || e.shiftKey) return false
  const composing = e.nativeEvent?.isComposing || e.isComposing || e.keyCode === 229
  return !composing
}
