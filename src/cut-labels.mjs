// Editor timeline labels (21 Nov 2026, Naveen's timeline screenshot): each track shows a short track number (V1, A1) above
// its name, and each clip says what is in it: a shot's title, a song's name, or the words a voice clip speaks. Pure, and
// safe in the browser (no Node modules).
import { laneName, trackTag } from './cut-model.mjs';

export { trackTag };

const same = (a, b) => String(a || '').replace(/\\/g, '/').toLowerCase() === String(b || '').replace(/\\/g, '/').toLowerCase();
const fileName = (p) => String(p || '').split(/[\\/]/).pop();

/**
 * The name under the track number. A name the person gave stays as typed; Studio's own name loses its count, because the
 * number above already tells two alike tracks apart (V2 Video, V1 Video).
 */
export function trackTitle(cut, lane) {
  const name = laneName(cut, lane);
  if (lane?.name) return name;
  return trackTag(cut, lane) ? name.replace(/ \d+$/, '') : name;
}

/** The sound the person made in Studio (Sound page) for this file, or null. */
export const soundFor = (library, file) => (Array.isArray(library) && file ? library.find((s) => same(s.file, file)) || null : null);

/**
 * What a clip shows on the timeline. shot: the film shot of a video clip ({ number, title }); sound: its Sound page item
 * ({ kind, name, text }). Returns { text, words }: words is true when text is what a voice clip says.
 */
export function clipLabel(item, { shot = null, sound = null } = {}) {
  if (shot) return { text: String(shot.title || '').trim() || fileName(item.path), words: false };
  if (sound) {
    const said = String(sound.text || '').replace(/\s+/g, ' ').trim();
    if (sound.kind === 'voice' && said) return { text: `“${said}”`, words: true };
    const name = String(sound.name || '').trim();
    if (name) return { text: name, words: false };
  }
  return { text: fileName(item.path), words: false };
}
