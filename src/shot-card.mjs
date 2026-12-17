// Shot cards: a filmmaker's per-shot sheet (LOCATION, LIGHTING, ACTION, AVOID, ...) turned into the
// still prompt, references, motion text and render options the generation steps need.
// Characters and places resolve against the film bible, and their descriptions are copied word for word
// so every shot describes the same people and rooms the same way.

import { lookLine } from './art-bible.mjs';
import { isPerson } from './cast-kind.mjs';

export const SHOT_CARD_HEADINGS = [
  ['shot', 'SHOT'], ['location', 'LOCATION'], ['timeWeather', 'TIME AND WEATHER'], ['lighting', 'LIGHTING'],
  ['characters', 'CHARACTERS'], ['start', 'CHARACTER POSITIONS AT START'], ['action', 'ACTION'],
  ['dialogue', 'DIALOGUE'], ['emotion', 'EMOTION'], ['expression', 'FACIAL EXPRESSION AND VOICE'],
  ['continuity', 'OBJECT CONTINUITY'], ['propsStart', 'PROPS AT START'], ['propsEnd', 'PROPS AT END'], ['end', 'CHARACTER POSITIONS AT END'], ['camera', 'CAMERA'],
  ['cameraMove', 'CAMERA MOVE'], ['duration', 'DURATION'], ['sound', 'SOUND'], ['continuesFrom', 'CONTINUES FROM'],
  ['takes', 'TAKES'], ['reference', 'REFERENCE'], ['avoid', 'AVOID'],
];
const KEY_BY_HEADING = new Map(SHOT_CARD_HEADINGS.map(([key, heading]) => [heading, key]));
const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
// Wan 2.2 renders at most 81 frames (5 s at 16 fps); the length must be 4n + 1.
const MAX_SECONDS = 5;

const clean = (text) => String(text ?? '').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
const sentence = (text) => {
  const t = clean(text);
  const capital = t.charAt(0).toUpperCase() + t.slice(1);
  return !t || /[.!?]$/.test(t) ? capital : `${capital}.`;
};
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

/**
 * A4 (Sky night run): a card with no CHARACTER POSITIONS AT START lost its whole ACTION from the still, so poses and
 * details named only there ("exactly two arms", the machine's arm) never reached the start frame. Its first beat, up to
 * the next time mark or the end of the first sentence, now stands in for the start.
 */
export function startFromAction(action) {
  const text = clean(action).replace(/^\s*0\s*-\s*\d+(?:\.\d+)?\s*s\s*:\s*/i, '');
  if (!text) return '';
  const beat = text.split(/\s*\b\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s*s\s*:/i)[0];
  const first = beat.split(/(?<=[.!?])\s+/)[0];
  return first ? `At the start: ${sentence(first.charAt(0).toLowerCase() + first.slice(1))}` : '';
}

/** Reads a shot card (plain text or Markdown) into fields keyed as in SHOT_CARD_HEADINGS. */
export function parseShotCard(text) {
  const card = {};
  let key = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/^\s*(#+|\*\*)\s*/, '').replace(/\*\*/g, '');
    const match = line.match(/^\s*([A-Z][A-Z ()&/]*?)\s*(?:\(s\))?\s*:\s*(.*)$/);
    const heading = match && KEY_BY_HEADING.get(clean(match[1]));
    if (heading) {
      key = heading;
      card[key] = match[2] ? [match[2]] : [];
    } else if (key && line.trim() && !line.trim().startsWith('<!--')) {
      card[key].push(line.trim());
    }
  }
  for (const [name, lines] of Object.entries(card)) card[name] = clean(lines.join(' '));
  if (!card.shot) throw new Error('A shot card needs a SHOT: line, for example "SHOT: 16.2 — Sam is grabbed".');
  return card;
}

/** "16.2 — Arjun is grabbed" → { id: "scene-16-2", scene: "16", title: "Arjun is grabbed" } (run_film.py needs the scene- prefix). */
export function shotId(shot) {
  const [, number = '', title = ''] = clean(shot).match(/^([\d.]+[A-Za-z]?)\s*[—–:-]*\s*(.*)$/) ?? [];
  if (!number) throw new Error(`The SHOT line must start with a shot number: ${shot}`);
  return { id: `scene-${number.replace(/\./g, '-').toLowerCase()}`, number, scene: number.split('.')[0], title: title || number };
}

function castOf(card, bible) {
  const text = card.characters ?? '';
  const found = [];
  for (const [key, person] of Object.entries(bible.characters ?? {})) {
    const names = [person.name ?? key, ...(person.aliases ?? [])];
    for (const name of names) {
      const hit = text.match(new RegExp(`(?:\\b(\\w+)\\s+)?\\b${escape(name)}s?\\b`, 'i'));
      if (!hit) continue;
      const count = NUMBERS[hit[1]?.toLowerCase()] ?? (Number(hit[1]) || 1);
      // "Drones" with no number: more than one, but how many is the shot's call.
      const many = !NUMBERS[hit[1]?.toLowerCase()] && !Number(hit[1]) && /s$/i.test(hit[0]) && !/s$/i.test(name);
      found.push({ key, ...person, name: person.name ?? key, count, many, at: hit.index });
      break;
    }
  }
  return found.sort((a, b) => a.at - b.at);
}

function placesOf(card, bible) {
  const text = clean(`${card.location ?? ''} | ${card.reference ?? ''}`).toLowerCase();
  // Where each location's names appear in the text. A match inside a longer match of another location does not
  // count: "the street outside Rudra's apartment" is the street, not the apartment.
  const spans = Object.entries(bible.locations ?? {}).map(([key, place]) => ({ key, place,
    hits: [place.name ?? key, ...(place.match ?? [])].flatMap((m) => {
      const found = [];
      const needle = clean(m).toLowerCase();
      for (let at = text.indexOf(needle); needle && at >= 0; at = text.indexOf(needle, at + 1)) found.push([at, at + needle.length]);
      return found;
    }) }));
  const inside = ([a, b], other) => other.hits.some(([c, d]) => c <= a && b <= d && d - c > b - a);
  return spans
    .filter((s) => s.hits.some((hit) => !spans.some((other) => other !== s && inside(hit, other))))
    .map(({ key, place }) => {
      const damaged = place.damaged_image && /damaged|ruined|wrecked|after the (blast|explosion)/i.test(card.location ?? '');
      return { key, ...place, name: place.name ?? key, image: damaged ? place.damaged_image : place.image,
        description: damaged && place.damaged_description ? place.damaged_description : place.description };
    });
}

function references(card, cast, places) {
  const refs = [];
  const add = (file, label) => { if (file && !refs.some((r) => r.file === file)) refs.push({ file, label }); };
  const parts = clean(card.reference).replace(/^use\s+/i, '').split(/,|;|\band\b/i).map(clean).filter(Boolean);
  const unresolved = [];
  for (const part of parts) {
    const lower = part.toLowerCase();
    let hit = false;
    for (const place of places) {
      if ([place.name, ...(place.match ?? [])].some((m) => lower.includes(m.toLowerCase())) || /master|location|room|set/.test(lower)) {
        add(place.image, place.name); hit = true;
      }
    }
    if (/character|sheet|cast/.test(lower)) { for (const person of cast) add(person.image, person.name); hit = true; }
    // "Rudra's apartment master image" names a place, not Rudra's sheet.
    if (!hit) for (const person of cast) if (lower.includes(person.name.toLowerCase())) { add(person.image, person.name); hit = true; }
    const file = part.match(/[\w:\\/. -]+\.(?:png|jpe?g|webp)/i)?.[0];
    if (file) { add(file.trim(), file.trim().split(/[\\/]/).pop()); hit = true; }
    if (!hit) unresolved.push(part);
  }
  // A location named in LOCATION is always a reference, even if REFERENCE forgot it.
  for (const place of places) add(place.image, place.name);
  return { refs, unresolved };
}

// A body part named with a character ("Sky's hand", "Sky (hand)") means only that part is in frame.
const PARTS = 'hands?|feet|foot|legs?|boots?|back|fingers?|arms?|silhouette|shadow';
const partOf = (card, name) => {
  const text = clean(card.characters);
  const hit = text.match(new RegExp(`\\b${escape(name)}(?:'s)?\\s*\\(?\\s*(?:one |small |her |his |their )?(${PARTS})\\b`, 'i'));
  return hit ? hit[1].toLowerCase() : '';
};
// Other people a character's description mentions ("with his parents") are only drawn when the card names them too.
const GROUP = /\b(parents?|mother|father|mum|mom|dad|family|brothers?|sisters?|friends?|grand(?:ma|pa|mother|father)|siblings?)\b/i;
const soloDescription = (description, card) => {
  const named = clean(`${card.characters} ${card.start}`);
  const parts = clean(description).split(/(?<=[.;])\s+|,\s*(?=with\b)/i);
  const kept = parts.filter((bit) => !GROUP.test(bit) || (GROUP.exec(bit) && new RegExp(GROUP.exec(bit)[1], 'i').test(named)));
  return (kept.length ? kept : parts).join(' ').replace(/[;,]\s*$/, '');
};
// AVOID lines sometimes list what must stay ("braid and scarf stay as in the first frame", "one drone, same design as
// the sheet"). Turned into "No ..." they ask for the opposite, so those go into a Keep sentence instead.
const WANTED = /\b(stays?|same(?! (?:person|face|people) twice)|as (?:in )?the (?:sheet|first frame)|only|exactly|keep|keeps|kept|unchanged|identical|match(?:es)?)\b/i;

const avoidItems = (text = '') => text.split(/,|;|\bor\b|\band\b/i).map((item) => clean(item).replace(/\.$/, '')).filter(Boolean);

/**
 * Turns a parsed card into everything the generation steps need.
 * bible: { look, avoid_always: [], characters: { key: { name, image, description } },
 *          locations: { key: { name, match: [], image, damaged_image, description } } }
 * options: { videoOptions, stillsDir, cardsDir, takes, maxRefs }
 */
export function planShot(card, bible = {}, { videoOptions = 'mode=hero', stillsDir = '', cardsDir = '', takes = 2, maxRefs = 4 } = {}) {
  const { id, number, scene, title } = shotId(card.shot);
  const cast = castOf(card, bible);
  const places = placesOf(card, bible);
  const { refs: allRefs, unresolved } = references(card, cast, places);
  // Keep the location and the people who are named, in that order, within the reference budget: 4 for FLUX. With a
  // smaller budget (A8: Qwen-Image Edit on 12 GB, where 3 pictures took 5x longer) the people go first, like Studio's own
  // drawing, and a place that does not fit is said in words (its description is always in the prompt).
  const people = new Set(cast.map((p) => p.image).filter(Boolean));
  const refs = maxRefs < 4 ? [...allRefs.filter((r) => people.has(r.file)), ...allRefs.filter((r) => !people.has(r.file))].slice(0, maxRefs) : allRefs.slice(0, maxRefs);
  const dropped = allRefs.filter((r) => !refs.includes(r)).map((r) => r.label);
  const unknownPeople = clean(card.characters).replace(/^(none|nobody|no one|no people)\.?$/i, '').split(/,|\band\b/i).map(clean).filter(Boolean)
    .filter((part) => !cast.some((p) => new RegExp(`\\b${escape(p.name)}`, 'i').test(part)));
  // Drones, machines and creatures are cast too, but never counted as people (they get their own sentence).
  const humans = cast.filter(isPerson).filter((p) => !partOf(card, p.name));
  const partsSeen = cast.filter(isPerson).map((p) => [p, partOf(card, p.name)]).filter(([, part]) => part);
  const things = cast.filter((p) => !isPerson(p));
  const total = humans.reduce((sum, p) => sum + p.count, 0);
  const avoidLine = clean(card.avoid).split(/;|(?<=\.)\s+/).map(clean).filter(Boolean);
  const keep = avoidLine.filter((bit) => WANTED.test(bit)).map((bit) => bit.replace(/\.$/, ''));
  const avoid = [...new Set([...avoidItems(avoidLine.filter((bit) => !WANTED.test(bit)).join(', ')), ...(bible.avoid_always ?? [])]
    .map((a) => a.toLowerCase().replace(/^no\s+/, '')).filter((a) => !WANTED.test(a)))];
  const look = lookLine(bible);
  const sceneLook = clean(bible.sceneLooks?.[scene] || '');
  const imageOf = (label) => refs.findIndex((r) => r.label === label) + 1;

  const who = humans.map((p) => {
    const image = imageOf(p.name);
    const label = p.count > 1 ? `${p.count} ${p.plural ?? `${p.name}s`}` : p.name;
    return `${label}: ${soloDescription(p.description, card)}${image ? ` (same person as image ${image})` : ''}`;
  });
  const partLines = partsSeen.map(([p, part]) => `Only ${p.name}'s ${part} ${/s$/.test(part) && part !== 'boots' ? 'are' : 'is'} in the frame, no face and no body`);
  const what = things.map((p) => {
    const image = imageOf(p.name);
    const label = p.count > 1 ? `${p.count} ${p.plural ?? `${p.name}s`}` : p.many ? (p.plural ?? `${p.name}s`) : p.name;
    return `${label}: ${clean(p.description)}${image ? ` (looks exactly like image ${image})` : ''}`;
  });
  const still = [
    sentence(card.camera),
    sentence([card.location, card.timeWeather].filter(Boolean).join(' ')),
    ...places.map((p) => `${sentence(p.description)}${imageOf(p.name) ? ` The place looks exactly like image ${imageOf(p.name)}.` : ''}`),
    sentence(card.lighting),
    sceneLook ? `Scene look: ${sentence(sceneLook)}` : '',
    total ? `Exactly ${total} ${total === 1 ? 'person' : 'people'} in the frame. ${who.map(sentence).join(' ')} ${what.length || partLines.length ? 'No other people.' : 'Nobody else.'}` : '',
    partLines.map(sentence).join(' '),
    what.length ? `${total ? 'Also in the frame: ' : ''}${what.map(sentence).join(' ')}` : '',
    keep.length ? `Keep: ${keep.join('; ')}.` : '',
    sentence(card.start) || startFromAction(card.action),
    card.propsStart ? `Props at the start: ${sentence(card.propsStart)}` : '',
    sentence(card.continuity),
    sentence(card.emotion),
    avoid.length ? `No ${avoid.join(', no ')}.` : '',
    look,
  ].filter(Boolean).join(' ');

  // A6/A9: a prop can change state within a shot (the lantern dark at the start, glowing at the end).
  const propsChange = card.propsEnd && clean(card.propsEnd).toLowerCase() !== clean(card.propsStart).toLowerCase();
  const posesChange = card.end && clean(card.end).toLowerCase() !== clean(card.start).toLowerCase();
  const endDiffers = posesChange || propsChange;
  const endPrompt = endDiffers ? clean(`Edit image 1. Keep exactly the same people, faces, hair, clothes, place, light and camera position. ` +
    `Change only ${posesChange ? `where the people are and their poses${propsChange ? ', and the props' : ''}: ${sentence(card.end)}` : 'the props:'} ${propsChange ? `Props at the end: ${sentence(card.propsEnd)}` : ''} ${sentence(card.continuity)}` +
    `${avoid.length ? ` No ${avoid.join(', no ')}.` : ''} ${look} ${sceneLook ? `Scene look: ${sentence(sceneLook)}` : ''}`) : '';

  const seconds = Math.min(MAX_SECONDS, Math.max(1, Number.parseFloat(card.duration) || MAX_SECONDS));
  const frames = Math.min(81, 4 * Math.round((seconds * 16) / 4) + 1);
  const takeCount = Math.min(4, Math.max(1, Number.parseInt(card.takes, 10) || takes));
  const options = [videoOptions, frames !== 81 ? `len=${frames}` : '',
    endPrompt && stillsDir ? `end=${stillsDir}\\${id}-end.png` : '',
    avoid.length ? `neg=${avoid.join(', ')}` : ''].filter(Boolean).join(' | ');

  return {
    id, number, scene, title,
    refs: refs.map((r) => r.file).join(','),
    refLabels: refs.map((r, i) => `image ${i + 1} = ${r.label}`).join('; '),
    unresolved: [...unresolved.map((u) => `REFERENCE "${u}"`), ...unknownPeople.map((u) => `CHARACTERS "${u}" (not in the bible)`),
      ...dropped.map((label) => `${label} (more than ${maxRefs} references)`)],
    stillPrompt: still,
    endPrompt,
    // Voice notes are for the sound edit; only what can be seen goes to the video model.
    motionText: [card.action, propsChange ? `${card.propsStart ? `At the start ${clean(card.propsStart)}; by` : 'By'} the end ${clean(card.propsEnd)}` : '', card.emotion, card.expression, sceneLook].filter(Boolean).map(sentence).join(' ')
      .split(/(?<=[.;])\s+/).filter((clause) => !/\bvoice\b/i.test(clause)).join(' ').replace(/;$/, '.'),
    cameraMove: card.cameraMove ?? '',
    avoid: avoid.join(', '),
    videoOptions: options,
    continuesFrom: card.continuesFrom ? shotId(card.continuesFrom).id : '',
    seeds: Array.from({ length: takeCount }, (_, i) => String(101 * (i + 1))).join(','),
    takes: takeCount,
    seconds,
    longerThanClip: (Number.parseFloat(card.duration) || 0) > MAX_SECONDS,
    // For the automatic checks: who should be visible (by look, not name) and where.
    cast: cast.map((p) => ({ name: p.name, count: p.count, short: p.short || clean(p.description).split(',').slice(0, 3).join(',') })),
    location: places[0]?.description ?? clean(card.location),
    statePath: cardsDir ? `${cardsDir}\\scene-${scene}.state.json` : '',
    endState: clean(card.end || card.start),
    continuity: clean(card.continuity),
    audio: { dialogue: card.dialogue ?? '', voice: card.expression ?? '', sound: card.sound ?? '', emotion: card.emotion ?? '' },
  };
}

/** Records an approved shot in the scene state (who ended where, props held, damage) for the next shot. */
export function updateSceneState(state, plan, { clip = '', still = '' } = {}) {
  const next = { scene: plan.scene, shots: { ...(state?.shots ?? {}) }, order: [...(state?.order ?? [])] };
  next.shots[plan.id] = { shot: plan.number, title: plan.title, positionsAtEnd: plan.endState, continuity: plan.continuity, clip, still,
    updated: new Date().toISOString() };
  if (!next.order.includes(plan.id)) next.order.push(plan.id);
  next.last = plan.id;
  return next;
}
