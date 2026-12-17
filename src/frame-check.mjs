// The picture check: a small vision model on this PC looks at every frame before it becomes a video. It counts the
// people and looks at the eyes, the two things that went wrong most (about a third of the frames of 6 Nov 2026 had an
// extra person or wrong eyes). The questions are few and plain, because a 3B model mixes up long lists.
// Since #107 it also counts arms and hands on each person and asks whether each named person matches their sheet:
// a start frame with three arms (13 Nov 2026) kept the extra arm for the whole clip.
import { characterEntries, partOnly, visibleIn, OFF_SCREEN } from './shot-prompt.mjs';
import { thingsToAvoid } from './plan-check.mjs';
import { groupSize, isGroup, isPerson } from './cast-kind.mjs';

/** Re-makes of one frame before it goes on the re-make list instead. */
export const FRAME_REMAKES = 2;

// "background", "extras" and "blurred" also mean people who can't be counted (17 Nov 2026: canteen students and a
// street behind the two leads made correct frames fail as "10 people, but the shot has 2").
const CROWD = /\b(crowd|people|students|passers?-?by|villagers|soldiers|children|kids|men|women|guests|family|workers|walkers|others|group|figures|residents|neighbou?rs|friends|strangers|extras|background|blurred)\b/i;
const OFF = OFF_SCREEN;
/** With more named people than this, a small model can't tell who is who, so a "does not match" is only a note. */
export const SHEET_FAIL_MAX = 2;
const PART = /\(\s*(hands?|feet|foot|legs?|back|fingers?|arm|arms|shoulder|silhouette)\b[^)]*\)/i;
// Eyes the story wants: a check for normal eyes would throw these away.
const ODD_EYES = /\b(white|glowing|blank|milky|silver|pale|empty|black|red|yellow|blind|no pupils?)\b[^.,;]{0,20}\beyes?\b|\beyes?\b[^.,;]{0,20}\b(white|glow|glowing|blank|milky|silver|black|red|yellow|blind)\b/i;
const NOBODY = /^\s*(none|nobody|no one)\b/i;

/**
 * Who a frame should show. which: 'first' for the shot's opening picture, 'later' for its cut and last frames.
 * { min, max, names, describe, eyes, avoid }: max is Infinity for a crowd.
 */
export function expectFor(shot, cast = [], which = 'first') {
  const entries = characterEntries(shot).filter((entry) => !OFF.test(entry));
  // Drones, machines and creatures are in the cast but are not people to count.
  const people = cast.filter((c) => isPerson(c) || isGroup(c));
  const seen = visibleIn(shot, people, { frame: which === 'first' ? 'first' : '' });
  const named = new Set(seen.map((c) => c.name.toLowerCase()));
  // Someone not in the cast, such as "a waiter", is one more person. A plural is a crowd: it can't be counted.
  const others = entries.filter((entry) => !cast.some((c) => c.name && entry.toLowerCase().includes(c.name.toLowerCase())));
  const crowd = others.some((entry) => CROWD.test(entry)) || CROWD.test(`${shot.firstFrame || ''}`.replace(/\b(no|without) \w+/gi, ''));
  const notFirst = which === 'first' && seen.length < visibleIn(shot, people).length; // someone walks in later
  const extras = notFirst ? 0 : others.filter((entry) => !CROWD.test(entry)).length;
  const parts = entries.filter((entry) => PART.test(entry)).length + (partOnly(shot) && !entries.some((e) => PART.test(e)) ? 1 : 0);
  // A group in the cast (a band, seven dancers) is several people: its number when it has one, else at least 2 and no top.
  const sizes = seen.map(groupSize);
  const many = sizes.some((n) => n === Infinity);
  const count = NOBODY.test(shot.characters || '') || !String(shot.characters || '').trim() ? 0 : sizes.reduce((sum, n) => sum + (n === Infinity ? 2 : n), 0) + extras;
  const looks = seen.map((c) => `${c.name}: ${String(c.subject || c.description || '').split(/[.;]/)[0]}`.slice(0, 160));
  // #107: what each person on their sheet must look like (hair, clothes, signature colours), for the "matches" questions.
  const sheets = seen.map((c) => ({ name: c.name, look: [String(c.subject || c.description || '').split(/[.;]/)[0], c.hair, c.wardrobe].map((t) => String(t || '').trim()).filter(Boolean).join('; ').slice(0, 260) })).filter((c) => c.look);
  const eyes = !seen.some((c) => ODD_EYES.test(`${c.description || ''} ${c.subject || ''}`)) && !ODD_EYES.test(`${shot.action || ''} ${shot.firstFrame || ''} ${shot.lastFrame || ''}`);
  const leaves = which !== 'first' && /\b(leaves|walks out|exits|goes out|disappears|runs off|steps out|out of (?:the )?frame|drives away|walks away)\b/i.test(`${shot.action || ''} ${shot.videoPrompt || ''}`) ? 1 : 0;
  return { min: Math.max(0, count - parts - leaves), max: crowd || many ? Infinity : count, names: seen.map((c) => c.name), looks, sheets, eyes, avoid: thingsToAvoid(shot) };
}

/** The answer's shape, for Ollama's structured output. Every question is its own named field. */
export function frameSchema(expect) {
  const properties = { people_count: { type: 'integer' }, most_arms_on_one_person: { type: 'integer' }, most_hands_on_one_person: { type: 'integer' }, same_person_twice: { type: 'boolean' }, eyes_wrong: { type: 'boolean' }, melted_face_or_hands: { type: 'boolean' }, writing: { type: 'boolean' } };
  (expect.sheets || []).forEach((_, i) => { properties[`person_${i + 1}_matches`] = { type: 'boolean' }; properties[`person_${i + 1}_differs`] = { type: 'string' }; });
  (expect.avoid || []).forEach((_, i) => { properties[`shows_${i + 1}`] = { type: 'boolean' }; });
  return { type: 'object', properties, required: Object.keys(properties) };
}

export function frameQuestion(expect) {
  return [
    'You check one frame of a film for mistakes. Look carefully at the whole picture, including the background and the edges, and answer each field in JSON.',
    'people_count: how many people you can see, counting every person, even small or half-hidden ones, and a person seen only as a shoulder, back or hand.',
    'most_arms_on_one_person: look at each person one by one and count the arms coming out of their shoulders, including an arm hidden behind them or holding something. Give the highest count for any one person. A normal person has 2. Count arms, not sleeves or shadows.',
    'most_hands_on_one_person: the same, counting hands. A normal person has 2.',
    'same_person_twice: true if the same person appears two times.',
    expect.eyes ? 'eyes_wrong: true if any eye looks wrong: glowing, all white, no pupil, missing, an extra eye, or two eyes looking different ways. Closed eyes and faces turned away are fine.' : 'eyes_wrong: always false.',
    'melted_face_or_hands: true if a face or hand is melted, merged or has the wrong number of fingers.',
    'writing: true if there are letters, words or a logo anywhere in the picture.',
    ...(expect.sheets || []).flatMap((c, i) => [`person_${i + 1}_matches: true if ${c.name} looks like this: ${c.look}. Check the hair, the clothes and their colours. If ${c.name} is seen from behind, judge what you can see.`, `person_${i + 1}_differs: if person_${i + 1}_matches is false, a few words on what is different, such as "the scarf is blue, not red". Otherwise empty.`]),
    ...(expect.avoid || []).map((thing, i) => `shows_${i + 1}: true ONLY if the picture clearly shows ${thing}. Otherwise false.`),
  ].join('\n');
}

/** The verdict in plain words: { ok, why: [..], counted }. */
export function readFrameCheck(raw, expect) {
  const why = [];
  const counted = Number.isFinite(Number(raw?.people_count)) ? Number(raw.people_count) : null;
  const want = expect.min === expect.max ? `${expect.max}` : expect.max === Infinity ? `at least ${expect.min}` : `${expect.min} to ${expect.max}`;
  const who = expect.names?.length ? ` (${expect.names.join(', ')})` : '';
  if (counted !== null && counted > expect.max) why.push(`${counted} ${counted === 1 ? 'person' : 'people'} in the picture, but the shot has ${want}${who}`);
  else if (counted !== null && counted < expect.min) why.push(`only ${counted} ${counted === 1 ? 'person' : 'people'} in the picture, but the shot has ${want}${who}`);
  // #107: a third arm or hand stays in the whole clip, because the video model copies the start frame.
  const limbs = (key, word) => { const n = Number(raw?.[key]); if (Number.isFinite(n) && n > 2) why.push(`someone has ${n} ${word}`); };
  limbs('most_arms_on_one_person', 'arms');
  limbs('most_hands_on_one_person', 'hands');
  if (raw?.same_person_twice === true && (expect.max !== Infinity)) why.push('the same person is in it twice');
  // 17 Nov 2026: in a frame with several people the model judged each sheet against the wrong person ("Meera wears a
  // brown shirt") and threw away correct frames. With more than SHEET_FAIL_MAX people a mismatch is noted, not failed.
  const sheetNotes = [];
  (expect.sheets || []).forEach((c, i) => { if (raw?.[`person_${i + 1}_matches`] === false) { const what = String(raw?.[`person_${i + 1}_differs`] || '').trim().replace(/\.$/, '').slice(0, 120); (expect.sheets.length > SHEET_FAIL_MAX ? sheetNotes : why).push(`${c.name} does not match the character sheet${what ? ` (${what})` : ''}`); } });
  if (expect.eyes && raw?.eyes_wrong === true) why.push('the eyes look wrong');
  (expect.avoid || []).forEach((thing, i) => { if (raw?.[`shows_${i + 1}`] === true) why.push(`it shows ${thing}`); });
  // These are noted, not failed: a small model often sees melted hands that aren't, and signs and books are normal.
  const note = [raw?.melted_face_or_hands === true ? 'a face or hand may be melted' : '', raw?.writing === true ? 'there may be writing in it' : '', sheetNotes.length ? `maybe: ${sheetNotes.join('; ')}` : ''].filter(Boolean).join('; ');
  return { ok: !why.length, why, note, counted };
}

/**
 * C1 (night run, 13 Nov 2026): asked about the whole frame, qwen2.5vl 3B and 7B both missed a clear third arm. So a
 * frame that passes gets a second, narrower look: the left and the right part of the picture on their own (they
 * overlap, so a person in the middle is in both), each with two yes/no questions instead of a count.
 * The crops are fractions of the width: { x, width }.
 */
export const ARM_SIDES = [
  { side: 'left', x: 0, width: 0.6 },
  { side: 'right', x: 0.4, width: 0.6 },
];

/** True when the frame has someone whose arms are worth a second look. */
export const needsArmLook = (expect) => (expect?.max ?? 0) > 0;

export const armSideSchema = () => ({ type: 'object', properties: { third_arm: { type: 'boolean' }, loose_hand: { type: 'boolean' } }, required: ['third_arm', 'loose_hand'] });

export const armSideQuestion = () => [
  'This is part of one frame of a film. Look only at the arms and hands of every person in it, one person at a time, and answer in JSON.',
  'third_arm: true if any one person has more than two arms, for example a second right arm, or an arm growing from the chest, back or hip. Follow each arm back to the shoulder it comes from.',
  'loose_hand: true if there is an arm or a hand that is not joined to anybody.',
  'Arms crossed, hidden behind the back or holding something are normal: answer false for those.',
].join('\n');

/** The second look's verdict: { why: [..] } with one reason per side that showed a problem. */
export function readArmSides(answers = []) {
  const why = [];
  answers.forEach(({ side, raw }) => {
    if (raw?.third_arm === true) why.push(`someone seems to have 3 arms (${side} side of the picture)`);
    else if (raw?.loose_hand === true) why.push(`there is an arm or hand not joined to anybody (${side} side of the picture)`);
  });
  return { why };
}

/** Said with every frame that passes: the local check is a help, not a promise (D9). */
export const ARMS_NOTE = 'arms were checked by a small model on this PC, which can still miss an extra arm';

/**
 * C2: after keep_alive 0, Ollama still lists the model as loaded for a moment. Asks `loaded()` (the /api/ps list)
 * until the model is gone or `wait` ms pass. Returns true when it is gone.
 */
export async function waitUntilUnloaded(name, loaded, { wait = 15000, every = 500, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const base = (n) => String(n || '').replace(/:latest$/, '');
  for (let spent = 0; ; spent += every) {
    let list;
    try { list = await loaded(); } catch { return false; }
    if (!(list || []).some((m) => base(m.name || m.model) === base(name))) return true;
    if (spent >= wait) return false;
    await sleep(every);
  }
}

/** One sentence for the re-make list. */
export const checkSentence = (why) => (why.length ? `${why.join('; ').replace(/^./, (c) => c.toUpperCase())}.` : '');

/**
 * The vision model to use, from Ollama's model list with each model's capabilities. Smaller is faster and it is
 * only counting, so the smallest one that can see and is at least 2 GB wins. Returns { name, think } or null.
 */
export function pickVisionModel(models = []) {
  const seeing = models.filter((m) => (m.capabilities || []).includes('vision') || /vl\b|vl:|vision|llava|moondream|gemma3/i.test(m.name || ''));
  if (!seeing.length) return null;
  const size = (m) => Number(m.size) || 0;
  const big = seeing.filter((m) => size(m) >= 2e9);
  const best = [...(big.length ? big : seeing)].sort((a, b) => (/qwen/i.test(b.name) - /qwen/i.test(a.name)) || size(a) - size(b))[0];
  return { name: best.name, think: (best.capabilities || []).includes('thinking') };
}

/** #107: what Make video says first when a frame was never checked or failed its last check ('' when all passed). */
export function videoWarning(shot, frames = []) {
  const failed = frames.map((f, i) => [i + 1, shot.checks?.[f]]).filter(([, c]) => c && !c.ok);
  const unchecked = frames.map((f, i) => [i + 1, shot.checks?.[f]]).filter(([, c]) => !c).map(([n]) => n);
  const list = (ns) => (ns.length === 1 ? `Frame ${ns[0]}` : `Frames ${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`);
  if (failed.length) return `${list(failed.map(([n]) => n))} failed the picture check (${String(failed[0][1].why || 'a problem was found').replace(/\.$/, '')}). The video copies every mistake in its frames.`;
  if (unchecked.length) return `${list(unchecked)} ${unchecked.length === 1 ? 'has' : 'have'} not been checked. The video copies every mistake in its frames, such as an extra arm.`;
  return '';
}
