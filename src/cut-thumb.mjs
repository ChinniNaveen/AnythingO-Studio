// Build order item 4 (19 Nov 2026), the thumbnail maker: the rules the Editor and electron/cut-thumbnail.mjs share.
import { HOUSE_STYLES } from './cut-model.mjs';

export const THUMB_WORDS_MAX = 6;
export const THUMB_LETTERS_MAX = 40;
export const THUMB_BYTES_MAX = 2 * 1024 * 1024; // YouTube takes a thumbnail of up to 2 MB
// Where the words go, as the centre of the text down the picture.
export const THUMB_PLACES = Object.freeze({ top: 0.2, middle: 0.5, bottom: 0.8 });
// The house styles that suit a headline: big titles, not small tags or running captions.
export const THUMB_HOUSES = Object.freeze(Object.entries(HOUSE_STYLES).filter(([, h]) => ['Titles and hooks', 'Story', 'Fun'].includes(h.group)).map(([id]) => id));

/** YouTube's size for the cut's shape: 1280x720 for a wide or square cut, 1080x1920 for a tall one (a Short). */
export const thumbSize = (cut) => (cut.size.h > cut.size.w ? { w: 1080, h: 1920 } : { w: 1280, h: 720 });

/** The words, checked: 1 to 6 words, at most 40 letters. Returns them tidied, or throws a plain sentence. */
export function thumbWords(text) {
  const words = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!words) throw new Error('Type the words for the thumbnail: 2 to 4 big words work best.');
  if (words.split(' ').length > THUMB_WORDS_MAX) throw new Error(`A thumbnail reads best with 2 to 4 big words; ${words.split(' ').length} is too many (at most ${THUMB_WORDS_MAX}).`);
  if ([...words].length > THUMB_LETTERS_MAX) throw new Error(`Keep the thumbnail words to ${THUMB_LETTERS_MAX} letters or fewer, so they are big enough to read on a phone.`);
  return words;
}

