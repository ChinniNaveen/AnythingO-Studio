// Style lock: one approved picture that shows a film's look, sent with every new picture so characters, props and places
// all come out in the same style. The picture is told to copy the style only: a character sheet used as the style
// picture drew that character into other pictures (asset-first test, 13 Nov 2026).

const isAbsolute = (file) => /^([a-z]:|[\\/])/i.test(file);

/** The film's style picture as a full path, or '' when there is none. A path inside the film folder is kept relative in the bible. */
export function styleImageOf(bible = {}, root = '') {
  const look = bible && typeof bible.look === 'object' ? bible.look : null;
  const file = String(look?.styleImage || '').trim();
  if (!file) return '';
  return isAbsolute(file) || !root ? file : `${String(root).replace(/[\\/]+$/, '')}/${file}`;
}

/** The words that go with the style picture when it is picture number n. */
export const styleNote = (n) => `<image${n}> shows only the film's rendering style: copy its drawing style, colours, light and texture. Do not copy any person, creature, object or place from <image${n}>.`;

/**
 * Adds the film's style to a picture job. files are the job's reference pictures, limit how many the model takes
 * (0 = none). styleLine is the bible's look in words; it is always in the prompt (added if the prompt doesn't have it
 * yet), so a model that can't take the picture still gets the style. The style picture goes last so the numbers of the
 * other pictures, used in the prompt, stay the same.
 * Returns { prompt, files, styled: 'picture' | 'words' | null, note } where note says why the picture was left out.
 */
export function withStyle({ prompt = '', files = [], style = '', limit = 0, styleLine = '' } = {}) {
  const line = String(styleLine || '').trim();
  const base = String(prompt).trim();
  const worded = line && !base.includes(line) ? `${base} ${line}`.trim() : base;
  if (!style) return { prompt: worded, files, styled: line ? 'words' : null, note: '' };
  if (files.includes(style)) return { prompt: worded, files, styled: 'picture', note: '' };
  if (!limit) return { prompt: worded, files, styled: 'words', note: 'This picture model takes no reference pictures, so the style is given in words only.' };
  if (files.length >= limit) return { prompt: worded, files, styled: 'words', note: `There was no room for the style picture (this job already sends ${files.length} of ${limit} pictures), so the style is given in words only.` };
  const n = files.length + 1;
  return { prompt: `${worded} ${styleNote(n)}`.trim(), files: [...files, style], styled: 'picture', note: '' };
}

/** A picture inside the film folder is saved relative to it, so the film folder can move. Others stay as they are. */
export function relativeToFilm(file, root = '') {
  const f = String(file || '').replace(/\\/g, '/');
  const r = String(root || '').replace(/\\/g, '/').replace(/\/+$/, '');
  return r && f.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? f.slice(r.length + 1) : String(file || '');
}

/** The prompt for a style candidate: the look in words, and a typical empty moment of the film, so nobody's look is fixed yet. */
export const styleCandidatePrompt = (lookText = '') => `${String(lookText).trim()} A typical wide moment from this film that shows its look: its light, colours, textures and level of detail. Only the setting, no people.`.trim();
