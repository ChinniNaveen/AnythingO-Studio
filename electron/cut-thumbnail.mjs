// Build order item 4 (Naveen, 19 Nov 2026), "thumbnail maker": pick a frame of the cut, add 2 to 4 big words in a title
// style, and save it at YouTube's size. The frame is the cut's own picture at that time (clips, pictures and animations,
// without its titles and captions), and the words are drawn by the same text code as the export, so a house style looks
// the same on the thumbnail as in the video. Nothing here has a fixed path or a film of ours.
import { edit, newCut, HOUSE_STYLES } from '../src/cut-model.mjs';
import { THUMB_HOUSES, THUMB_PLACES, thumbSize, thumbWords } from '../src/cut-thumb.mjs';
import { styleToThumbnailPalette } from '../src/forensic-style.mjs';

export { THUMB_BYTES_MAX, THUMB_HOUSES, THUMB_PLACES, thumbSize, thumbWords } from '../src/cut-thumb.mjs';

/** The cut with only its picture: titles and captions are left out, so the thumbnail's words stand alone. */
export function pictureOnly(cut) {
  return { ...cut, lanes: cut.lanes.map((lane) => (lane.kind === 'title' || lane.kind === 'caption' ? { ...lane, items: [] } : lane)) };
}

/**
 * The thumbnail as a one-frame cut: the frame (a PNG of the cut's picture) filling YouTube's size, and the words on the
 * title lane in the chosen house style, made bigger for a headline. house: an id from THUMB_HOUSES (poster if left
 * out); place: top, middle or bottom. Optional brandKit or styleJson applies the 7-layer forensic palette.
 */
export function thumbnailCut(cut, framePng, { words, house = 'poster', place = 'middle', brandKit = null, styleJson = null } = {}) {
  if (!THUMB_HOUSES.includes(house)) throw new Error(`A thumbnail uses a title style: ${THUMB_HOUSES.map((id) => HOUSE_STYLES[id].name).join(', ')}.`);
  if (!(place in THUMB_PLACES)) throw new Error('The words go at the top, the middle or the bottom.');
  const { w, h } = thumbSize(cut);
  const tall = h > w;
  const brandStyle = styleToThumbnailPalette(styleJson || brandKit?.styleJson, brandKit?.palette || null);
  let thumb = newCut({ width: w, height: h, fps: cut.fps, background: brandStyle?.background || cut.background || '#000000' });
  // The frame is the cut's own shape; a wide cut on a wide thumbnail fills it, any other is filled from the centre.
  thumb = edit(thumb, { command: 'addItem', lane: 'video', start: 0, length: 1, path: framePng }, { media: { [framePng]: { still: true, video: true, audio: false } } }).cut;
  const picture = thumb.lanes.find((l) => l.id === 'video').items[0];
  thumb = edit(thumb, { command: 'setFit', id: picture.id, mode: 'fill' }).cut;
  // A headline is far bigger than a title in a video: about a sixth of a wide picture's height, a twelfth of a tall one.
  const size = Math.max(HOUSE_STYLES[house].style.size, tall ? 0.075 : 0.15);
  const titleStyle = {
    house,
    size,
    x: 0.5,
    y: THUMB_PLACES[place],
    ...(brandStyle ? { colour: brandStyle.colour, boxColour: brandStyle.boxColour, outlineColour: brandStyle.outlineColour } : {}),
  };
  thumb = edit(thumb, { command: 'addItem', lane: 'title', start: 0, length: 1, text: thumbWords(words), style: titleStyle }).cut;
  return thumb;
}

/** ffmpeg: the drawn PNG as a JPEG at this quality (2 is best, 31 worst). */
export const jpegArgs = (png, out, quality = 2) => ['-hide_banner', '-v', 'error', '-y', '-i', png, '-frames:v', '1', '-update', '1', '-q:v', String(quality), out];
