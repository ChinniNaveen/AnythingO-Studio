// The art bible: one look for the whole film, kept in the film bible's "look" entry and copied into every still and
// clip prompt so shots match. An older bible may hold "look" as one sentence; that still works and shows as the style.
export const LOOK_FIELDS = [
  ['style', 'Style', 'What the film looks like in one line: medium, realism, era. E.g. "Cinematic film still, 35mm, photorealistic".'],
  ['palette', 'Colours', 'The colours that run through the film, comma-separated. Hex codes such as #1d2b3a show as swatches.'],
  ['lighting', 'Lighting', 'How scenes are lit. E.g. "low-key moonlight, warm practical lamps, deep shadows".'],
  ['camera', 'Camera and lens', 'E.g. "anamorphic 40mm, shallow depth of field, eye-level".'],
  ['texture', 'Texture and grade', 'E.g. "subtle film grain, teal-orange grade, soft halation".'],
  ['mood', 'Mood', 'The feeling every shot should carry.'],
  ['video', 'Motion style (clips only)', 'Added to video prompts. E.g. "slow, steady camera; natural motion; no fast cuts".'],
];
const text = (v) => (Array.isArray(v) ? v.join(', ') : String(v ?? '')).trim();
const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);

/** { style, palette: [], lighting, camera, texture, mood, video, references: [], styleImage, avoid: [] } from either bible shape. */
export function normalizeLook(bible = {}) {
  const raw = typeof bible.look === 'string' ? { style: bible.look } : (bible.look || {});
  return { style: text(raw.style), palette: list(raw.palette), lighting: text(raw.lighting), camera: text(raw.camera), texture: text(raw.texture),
    mood: text(raw.mood), video: text(raw.video), references: list(raw.references), styleImage: text(raw.styleImage), avoid: list(bible.avoid_always) };
}

const sentence = (s) => (s && !/[.!?]$/.test(s) ? `${s}.` : s);
/** The line appended to every still prompt. Colours are named as a palette, hex codes included. */
export function lookLine(bible) {
  const l = normalizeLook(bible);
  return [l.style, l.palette.length ? `Colour palette: ${l.palette.join(', ')}` : '', l.lighting && `Lighting: ${l.lighting}`,
    l.camera, l.texture, l.mood && `Mood: ${l.mood}`].filter(Boolean).map(sentence).join(' ');
}
/** The shorter line for clip prompts: style, grade and motion, no lens talk the video model would act out. */
export function videoLookLine(bible) {
  const l = normalizeLook(bible);
  return [l.style || 'Cinematic 35mm film', l.texture, l.video].filter(Boolean).map(sentence).join(' ');
}
/** Back to the bible's shape: avoid goes to avoid_always, empty fields are left out. */
export function lookForBible(look) {
  const l = normalizeLook({ look, avoid_always: look?.avoid });
  const out = Object.fromEntries(Object.entries(l).filter(([k, v]) => k !== 'avoid' && (Array.isArray(v) ? v.length : v)));
  return { look: out, avoid_always: l.avoid };
}
