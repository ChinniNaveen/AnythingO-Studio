/**
 * Is a cast entry a person? Drones, robots, machines and animals are cast too, but they must not be counted as
 * people in a picture prompt or a picture check. A `kind` in the bible wins ("person", "creature", "machine",
 * "thing"); without one, the name decides.
 */
const NOT_PEOPLE = /\b(drones?|robots?|machines?|whales?|creatures?|monsters?|dragons?|animals?|dogs?|cats?|birds?|horses?|cars?|ships?|boats?|spirits?)\b/i;

export function isPerson(entry = {}) {
  const kind = String(entry.kind || '').trim().toLowerCase();
  if (kind) return kind === 'person' || kind === 'human' || kind === 'people';
  return !NOT_PEOPLE.test(String(entry.name || ''));
}

// Build order item 4 (Naveen, 19 Nov 2026): "Group characters fail the people-count check." A cast entry can be a group
// (a band, seven dancers, the twins): it is several people, any number, not one. A kind of "group" or "crowd" says so; a
// name that is a group word or a plural with a number does too ("Seven dancers", "The Twins", "Band", "5 friends").
const GROUP_KIND = /^(group|crowd|band|team|people group)$/i;
const GROUP_NAME = /\b(group|band|crowd|team|troupe|choir|gang|squad|crew|chorus|orchestra|army|class|family|dancers|friends|twins|triplets|students|soldiers|villagers|kids|children|siblings|brothers|sisters|monks|guards|players|singers|musicians)\b/i;
const NUMBER_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, pair: 2, twins: 2, triplets: 3 };

/**
 * How many people a cast entry is: 1 for one person, a number for a group of that size, Infinity for "several, any
 * number". A kind of person is always one. A group word counts only at the end of the name ("The band", "Seven
 * dancers"), so a role such as "Band leader" or "Class teacher" stays one person. The number comes from the name; the
 * description is read only for "a group of N".
 */
export function groupSize(entry = {}) {
  const kind = String(entry.kind || '').trim();
  if (/^(person|human)$/i.test(kind)) return 1;
  if (!isPerson(entry) && !GROUP_KIND.test(kind)) return 1;
  const name = String(entry.name || '').trim();
  const about = String(entry.description || entry.subject || '');
  const groupOf = /^\s*(?:a |the )?group of\s+(\d{1,2}|[a-z]+)?/i.exec(about);
  const isGroup = GROUP_KIND.test(kind) || new RegExp(`${GROUP_NAME.source}\\s*$`, 'i').test(name) || (!kind && !!groupOf);
  if (!isGroup) return 1;
  const words = new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'i');
  const count = (text) => { const d = /\b(\d{1,2})\b/.exec(text); if (d && Number(d[1]) > 1) return Number(d[1]); const w = words.exec(text); return w ? NUMBER_WORDS[w[1].toLowerCase()] : 0; };
  return count(name) || (groupOf?.[1] ? count(groupOf[1]) : 0) || Infinity;
}
export const isGroup = (entry) => groupSize(entry) !== 1;

/** The words that tell a picture model how many of a cast entry to draw. */
export function drawCount(entry = {}) {
  const n = groupSize(entry);
  if (n === 1) return `draw exactly one ${entry.name}`;
  return n === Infinity ? `draw ${entry.name} as a group of several people, each as on the picture` : `draw all ${n} of ${entry.name} together, each as on the picture`;
}
