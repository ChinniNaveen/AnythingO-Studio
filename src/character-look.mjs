// A character's look in three parts, and the outfit a scene gives them. Older films have one description, which still works.

const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');

/** Things a person carries that are written into their look belong to the shot, not to every picture of them. Wardrobe is exempt: it is meant to hold them. */
export const wornLook = (text) => String(text || '').split(/(?<=[.!?])\s+/).filter((sentence) => !/\b(carries|carrying|pockets?)\b/i.test(sentence)).join(' ').trim();

/** Shortens by whole sentences, then whole words, so a look never stops halfway through a word. */
export function cutBySentence(text, limit = 1200) {
  const whole = clean(text);
  if (whole.length <= limit) return whole;
  let kept = '';
  for (const sentence of whole.split(/(?<=[.!?])\s+/)) {
    const next = kept ? `${kept} ${sentence}` : sentence;
    if (next.length > limit) break;
    kept = next;
  }
  return clean(kept || whole.slice(0, limit).replace(/[\s,;:]+\S*$/, ''));
}

/** Clothes are written last in a look, so they get their own room and are never the part that is cut. */
const LIMITS = { whole: 1200, subject: 900, hair: 300, wardrobe: 700 };

const WEARS = /\b(?:wears?|wearing|dressed in)\b\s*/i;
const CLOTHES_WORD = /\b(wears?|wearing|dressed|clothes|outfit|shirt|t-shirt|kurta|sari|saree|dress|hoodie|jacket|coat|raincoat|jeans|trousers|pants|shorts|skirt|uniform|sweater|sandals|shoes|boots|sneakers|scarf|dupatta)\b/i;

const BODY_WORD = /\b(hair|curly|bald|beard|moustache|mustache|eyes?|skin|face|scar|tall|short|thin|slim|stocky|build|freckles?|wrinkled)\b/i;
/** "a green shirt, curly hair": what is written after the clothes may be about the person, not the clothes. */
function splitClothesClauses(text) {
  const clothes = []; const body = [];
  for (const clause of String(text).replace(/[.\s]+$/, '').split(/,\s*/)) (BODY_WORD.test(clause) && !CLOTHES_WORD.test(clause) ? body : clothes).push(clause.trim());
  return { clothes: clothes.join(', '), body: body.join(', ') };
}

/** Takes the clothes out of one old description. Only sentences that say someone wears something move, so age and face stay put. */
export function splitOldLook(description) {
  const subject = []; const wardrobe = [];
  for (const sentence of String(description || '').split(/(?<=[.!?])\s+/)) {
    const found = WEARS.exec(sentence);
    if (!found) { if (sentence.trim()) subject.push(sentence.trim()); continue; }
    const before = sentence.slice(0, found.index).replace(/[\s,;:-]+$/, '');
    const after = sentence.slice(found.index + found[0].length).trim();
    // "He wears a coat" has nothing worth keeping before the verb. "A tall man wearing a coat" does.
    const parts = splitClothesClauses(after);
    const kept = [before.split(/\s+/).filter(Boolean).length > 1 ? before : '', parts.body].filter(Boolean).join(', ');
    if (kept) subject.push(`${kept}.`);
    if (parts.clothes) wardrobe.push(`${parts.clothes}.`);
  }
  return { subject: subject.join(' '), wardrobe: wardrobe.join(' ') };
}

/** The look as one text, for the places that want one: the writer's cast list and older code. */
export function composeLook({ subject = '', hair = '', wardrobe = '' } = {}) {
  return [clean(subject) && `${clean(subject)}.`, clean(hair) && `Hair: ${clean(hair)}.`, clean(wardrobe) && `Wearing: ${clean(wardrobe)}.`].filter(Boolean).join(' ');
}

/** "Surya: wet grey hoodie, torn sleeve" on each line of a scene's Outfits box. Only a new line starts a new person. */
export function outfitFor(name, outfits) {
  const wanted = String(name || '').trim().toLowerCase();
  if (!wanted) return '';
  for (const row of String(outfits || '').split(/\r?\n/)) {
    const at = row.indexOf(':');
    if (at > 0 && row.slice(0, at).trim().toLowerCase() === wanted) return clean(row.slice(at + 1));
  }
  return '';
}

/** One person, for a picture prompt. A scene's outfit takes the place of their usual clothes, so only one outfit is ever named. */
export function lookLine(c, outfit = '') {
  const worn = cutBySentence(outfit, LIMITS.wardrobe);
  const written = clean(c.wardrobe);
  const hair = clean(c.hair) ? `Hair: ${cutBySentence(c.hair, LIMITS.hair)}.` : '';
  // Wardrobe is filled in, so the clothes are already apart from the rest.
  if (written) return [`${c.name}: ${cutBySentence(wornLook(c.subject), LIMITS.subject)}.`, hair, `Wearing: ${worn || cutBySentence(written, LIMITS.wardrobe)}.`].filter(Boolean).join(' ').replace(/^([^:]+): \. /, '$1: ');
  // Everything is in one text: an old description, or a Subject saved from one.
  const whole = wornLook(c.subject || c.description);
  if (!worn && clean(whole).length <= LIMITS.whole) return [`${c.name}: ${clean(whole)}.`, hair].filter(Boolean).join(' ').replace(/^([^:]+): \. /, '$1: ');
  const { subject, wardrobe } = splitOldLook(whole);
  const person = cutBySentence(subject, LIMITS.subject);
  const start = person ? `${c.name}: ${person}.` : `${c.name}:`;
  if (!worn) return [start, hair, wardrobe && `Wearing: ${cutBySentence(wardrobe, LIMITS.wardrobe)}.`].filter(Boolean).join(' ');
  // A sentence that mentions clothes without saying "wears" can't be taken apart safely, so it is told plainly.
  return CLOTHES_WORD.test(person) ? [start, hair, `In this scene ${c.name} wears only this, and not any clothes named above: ${worn}.`].filter(Boolean).join(' ') : [start, hair, `Wearing: ${worn}.`].filter(Boolean).join(' ');
}

/** What they have on, for a prompt that only talks about clothes. */
export const wearing = (c, outfit = '') => cutBySentence(outfit, LIMITS.wardrobe) || (clean(c.wardrobe) ? cutBySentence(c.wardrobe, LIMITS.wardrobe) : cutBySentence(c.subject || c.description));

/** A cut-out of the face and shoulders. It gives the look, and the shot says how they stand. */
export const faceUse = (c, outfit = '') => (clean(outfit) ? `take the face only, not the pose, because ${c.name} wears ${clean(outfit)} here` : 'take the face and clothes only, not the pose');

/** A reference sheet shows their usual clothes, so with a scene outfit it is only for the face and hair. */
export const sheetUse = (c, outfit = '') => (clean(outfit) ? `use it only for ${c.name}'s face and hair, because ${c.name} wears ${clean(outfit)} here and not the clothes on the sheet` : `use it only for how ${c.name} looks`);
