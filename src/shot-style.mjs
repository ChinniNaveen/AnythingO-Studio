// Shot designer: click lens, look and camera move instead of typing them. Each choice is a phrase in the prompt;
// choosing another in the same group replaces it, clicking the chosen one removes it.
export const SHOT_GROUPS = [
  { key: 'lens', label: 'Lens', options: [['Wide', '24mm wide-angle lens'], ['35mm', '35mm lens'], ['50mm', '50mm lens'], ['Close', '85mm portrait lens']] },
  { key: 'look', label: 'Look', options: [['Kodak', 'Kodak Portra film look'], ['Night', 'CineStill 800T night film look'], ['B&W', 'black and white film'], ['Soft', 'soft diffused light']] },
  { key: 'move', label: 'Move', video: true, options: [['Still', 'static camera'], ['Push in', 'slow push-in'], ['Pan', 'slow pan left'], ['Crane', 'crane up'], ['Handheld', 'handheld camera']] },
];

const parts = (text) => String(text || '').split(/,|(?<=[.!?])\s+/).map((p) => p.trim()).filter(Boolean);

/** Which option of a group the text uses, or ''. */
export function chosen(text, group) {
  const have = parts(text).map((p) => p.toLowerCase());
  return group.options.find(([, phrase]) => have.includes(phrase.toLowerCase()))?.[1] || '';
}

/** The text with `phrase` chosen in `group` (or removed when it was already chosen). */
export function toggleShot(text, group, phrase) {
  const others = group.options.map(([, p]) => p.toLowerCase());
  const was = chosen(text, group);
  const kept = parts(text).filter((p) => !others.includes(p.toLowerCase()));
  const list = was === phrase ? kept : [...kept, phrase];
  // "A sentence., 35mm lens" reads badly: after a full stop, start the next part with a space only.
  return list.reduce((out, part) => (!out ? part : /[.!?]$/.test(out) ? `${out} ${part}` : `${out}, ${part}`), '');
}
