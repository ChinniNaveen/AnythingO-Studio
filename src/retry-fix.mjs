// #200: re-makes learn from the check. When a frame or clip fails its check in an unattended run, the next try gets one
// short line, built from the check's reason, in positive words (naming a thing draws it: docs/history.md). When the
// same kind of failure comes back after that line, more tries won't help, so the run stops trying that shot.
// From the harness rule "EXPECTED / SAW, and stop when the same SAW comes back twice" (Knowledge Base HARNESS.md).

/**
 * The kinds of failure in a check sentence, sorted: people:many, people:few, arms, hands, twice, eyes, sheet:<name>,
 * shows:<thing>, motion:still, motion:jump. Works on the picture check's sentence (frame-check.mjs `checkSentence`,
 * with or without "Frame N: " in front) and on the motion check's flag or note (contact-sheet.mjs `motionCheck`).
 */
export function failureKinds(why = '') {
  const text = String(why || '').replace(/^\s*frame \d+:\s*/i, '');
  const kinds = new Set();
  if (/^(still|jump)$/i.test(text.trim())) kinds.add(`motion:${text.trim().toLowerCase()}`);
  for (const part of text.split(/;\s*/)) {
    const p = part.trim().replace(/\.$/, '');
    if (!p) continue;
    if (/^\d+ (person|people) in the picture, but the shot has/i.test(p)) kinds.add('people:many');
    else if (/^only \d+ (person|people) in the picture/i.test(p)) kinds.add('people:few');
    else if (/\b(has|have) \d+ arms\b/i.test(p)) kinds.add('arms');
    else if (/\b(has|have) \d+ hands\b|arm or hand not joined/i.test(p)) kinds.add('hands');
    else if (/same person is in it twice/i.test(p)) kinds.add('twice');
    else if (/the eyes look wrong/i.test(p)) kinds.add('eyes');
    else if (/ does not match the character sheet/i.test(p)) kinds.add(`sheet:${p.split(/ does not match/i)[0].trim().toLowerCase()}`);
    else if (/^it shows /i.test(p)) kinds.add(`shows:${p.replace(/^it shows /i, '').trim().toLowerCase()}`);
    else if (/almost no movement/i.test(p)) kinds.add('motion:still');
    else if (/sudden jump/i.test(p)) kinds.add('motion:jump');
  }
  return [...kinds].sort();
}

/** True when two check reasons are the same kind of failure (and there is one). */
export function sameFailure(a, b) {
  const x = failureKinds(a); const y = failureKinds(b);
  return x.length > 0 && x.length === y.length && x.every((k, i) => k === y[i]);
}

/**
 * One positive line for the redraw of a frame, from the picture check's sentence. '' when nothing can be said in
 * positive words (such as "it shows a phone": saying it would draw the phone).
 */
export function frameFixLine(why = '') {
  const text = String(why || '').replace(/^\s*frame \d+:\s*/i, '');
  const kinds = failureKinds(text);
  const lines = [];
  const people = /but the shot has ([^(;.]+?)\s*(?:\(([^)]*)\))?\s*(?:;|\.|$)/i.exec(text);
  const names = people?.[2]?.trim() || '';
  const want = people?.[1]?.trim() || '';
  if (kinds.includes('people:many') || kinds.includes('people:few')) {
    if (names) lines.push(`Only ${names} ${names.includes(',') ? 'are' : 'is'} in the frame, each one clearly visible.`);
    else if (/^\d+$/.test(want)) lines.push(`Exactly ${want} ${want === '1' ? 'person' : 'people'} in the frame, each one clearly visible.`);
    else if (want) lines.push(`${want.replace(/^./, (c) => c.toUpperCase())} people in the frame, each one clearly visible.`);
  }
  if (kinds.includes('arms') || kinds.includes('hands')) lines.push('Each person has exactly two arms and two hands, both arms joined at the shoulders.');
  if (kinds.includes('twice')) lines.push('Each person appears once.');
  // The check's "(the scarf is blue, not red)" is left out: it names the wrong look.
  for (const part of text.split(/;\s*/)) {
    const name = /^\s*(.+?) does not match the character sheet/i.exec(part)?.[1]?.trim();
    if (name) lines.push(`${name.replace(/^./, (c) => c.toUpperCase())} looks exactly like the character sheet: the same hair, clothes and colours.`);
  }
  if (kinds.includes('eyes')) lines.push('Natural eyes with clear pupils, both looking the same way.');
  return lines.join(' ');
}

/** One positive line for the re-make of a clip, from the motion check's flag ('still' or 'jump') or note. */
export function motionFixLine(flagOrNote = '') {
  const kinds = failureKinds(flagOrNote);
  if (kinds.includes('motion:still')) return 'Clear, visible movement all through the shot: the action starts in the first second and keeps going to the end.';
  if (kinds.includes('motion:jump')) return 'Smooth, continuous motion from start to end, one steady take with every movement flowing into the next.';
  return '';
}

/** The prompt with the fix line at the end ('' fix leaves it as it is). */
export const withFix = (prompt, fix) => (fix ? `${String(prompt || '').trim()} ${fix}`.trim() : prompt);
