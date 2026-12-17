// Builds a shot's picture and video prompts from everything filled in on its card, so the details reach the render.
import { recall, brainPromptLine } from './project-brain.mjs';
import { lookLine, outfitFor } from './character-look.mjs';
import { injectStyleIntoImagePrompt } from './forensic-style.mjs';

const part = (value, limit = 300) => String(value || '').split(' Blocking:')[0].replace(/\s+/g, ' ').trim().slice(0, limit).replace(/[.\s]+$/, '');
const line = (label, value, limit) => { const text = part(value, limit); return text ? `${label}: ${text}.` : ''; };

/** A colour temperature is for the moving picture's light. A still prompt keeps the direction and the colours and leaves out the number, which a picture model could draw as text. */
export const withoutKelvin = (text) => String(text || '').replace(/,?\s*\b\d{4}(?:\s*-\s*\d{4})?\s*K\b/g, '').trim();

const nameRe = (name) => new RegExp(`(^|[^a-z0-9])${String(name).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`);
/** A part of the Characters field that is heard but never seen: "Meera (voice)", "Arjun (off-screen)". */
// "(on the phone)" alone means only the voice is heard; "Rudra (on the phone at the window)" is a person we see
// holding a phone (17 Nov 2026: the old pattern dropped Rudra from his own shot).
export const OFF_SCREEN = /\(\s*[^)]*\b(voice|v\.?\s?o\.?|off[- ]?screen|off[- ]?camera|heard|unseen|not seen)\b[^)]*\)|\(\s*(?:only\s+)?(?:on|over) the phone\s*\)/i;
// Splits only outside brackets: "Rudra (from behind, at the window)" is one person, not two (17 Nov 2026).
const splitTop = (text) => {
  const out = []; let depth = 0; let piece = '';
  for (const w of String(text || '').split(/(\(|\)|,|;|&|\+|\band\b)/i)) {
    if (w === '(') depth += 1;
    if (w === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && /^(,|;|&|\+|and)$/i.test(w)) { out.push(piece); piece = ''; } else piece += w;
  }
  out.push(piece);
  return out;
};
/** The entries of the Characters field: "Arjun, Meera (hand) and a waiter" is three. */
export const characterEntries = (shot) => splitTop(shot.characters).map((e) => e.trim()).filter((e) => e && !/^(none|nobody|no one)\b/i.test(e));
/**
 * The film's characters who can be SEEN in this shot. Someone only heard is left out. With frame 'first', it is only
 * those the first picture names, so a person who walks in later is not drawn at the start. Every look line and every
 * reference sheet given to a picture comes from this: naming everyone in the shot was the main cause of extra people.
 */
export function visibleIn(shot, cast = [], { frame = '' } = {}) {
  const shown = characterEntries(shot).filter((entry) => !OFF_SCREEN.test(entry)).join(', ').toLowerCase();
  const seen = cast.filter((c) => c.name && nameRe(c.name).test(shown));
  if (frame !== 'first') return seen;
  const first = `${shot.firstFrame || ''} ${shot.stillPrompt || ''}`.toLowerCase();
  const inPicture = seen.filter((c) => nameRe(c.name).test(first));
  return inPicture.length ? inPicture : seen;
}
function people(shot, cast = [], setting = {}) {
  return visibleIn(shot, cast, { frame: 'first' }).filter((c) => c.description || c.subject || c.hair || c.wardrobe).map((c) => lookLine(c, outfitFor(c.name, setting.outfits))).join(' ');
}

/**
 * "No cars", "without people", "there is no rain": a picture model draws what it reads, and Studio's models run with
 * no working negative prompt. So these phrases come out of what a picture or video is told. The frame check looks for
 * those things instead.
 */
const ABSENT = /(?:\b(?:there (?:is|are)|with)\s+)?\b(?:no|without)\s+(?!one\b|longer\b|matter\b|more than\b|sooner\b|doubt\b)(?:(?!\s\d+-\d+s:|\s(?:and|but|while|as|then)\s)[^,;.!?])+/gi;
export const absentThings = (text) => [...String(text || '').matchAll(ABSENT)].map((m) => m[0].replace(/^(?:there (?:is|are)|with)\s+/i, '').replace(/^(?:no|without)\s+/i, '').trim()).filter(Boolean);
export const withoutAbsent = (text) => String(text || '').replace(ABSENT, '').replace(/\s+([,;.!?])/g, '$1').replace(/([,;])\s*(?=[,;.!?])/g, '').replace(/(^|[.!?]\s*)[,;]\s*/g, '$1').replace(/\s{2,}/g, ' ').replace(/^\s*[,;.]\s*/, '').trim();

/** An over-the-shoulder shot with one person in it: the model invents a second person for the shoulder. */
export const OVER_SHOULDER = /\bover[- ]the[- ]shoulder\b|\bover (?:his|her|their) shoulder\b|\bOTS\b/i;
export function framingFor(shot, cast = []) {
  const camera = String(shot.camera || '');
  if (!OVER_SHOULDER.test(camera)) return camera;
  const people = characterEntries(shot).filter((entry) => !OFF_SCREEN.test(entry));
  if (people.length >= 2 || visibleIn(shot, cast).length >= 2) return camera;
  return 'Medium close-up, three-quarter view';
}

/** The shot as the picture and video models should read it: framing fixed, and nothing named that must not be there. */
export function readyShot(shot, cast = []) {
  const out = { ...shot, camera: framingFor(shot, cast) };
  for (const key of ['action', 'firstFrame', 'lastFrame', 'stillPrompt', 'videoPrompt', 'mustKeep']) if (out[key]) out[key] = withoutAbsent(out[key]);
  return out;
}

/** Models draw what they read, so words about sound come out as captions and logos. */
export const withoutSound = (text) => String(text || '').split(/(?<=[.!?])\s+/).filter((sentence) => !/\b(voice-?over|voice over|in the mix|sound|audio|music|dialogue|off-?screen voice)\b/i.test(sentence)).join(' ').trim();

/** "Surya (hand)" means only that part of him is in frame. */
export const partOnly = (shot) => {
  const part = /\(\s*(hands?|feet|foot|legs?|back|fingers?|arm|arms)\b[^)]*\)/i.exec(String(shot.characters || ''));
  return part ? `Only the ${part[1].toLowerCase()} is in frame. No face.` : '';
};

/** "Paper boat: small, bright blue" on each line becomes one important object. */
export function parseObjects(text) {
  return String(text || '').split(/\r?\n/).map((row) => { const at = row.indexOf(':'); return at > 0 ? { name: row.slice(0, at).trim(), look: row.slice(at + 1).trim() } : null; }).filter((o) => o?.name && o.look);
}

/** Things a picture must get right in this shot. The picture models ignore a negative prompt, so these are said outright. */
export function shotRules(shot, objects = [], { editing = false } = {}) {
  const said = [shot.stillPrompt, shot.action, shot.firstFrame, shot.lastFrame, shot.videoPrompt].join(' ').toLowerCase();
  const seen = objects.filter((o) => new RegExp(`(^|[^a-z0-9])${o.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(said)).map((o) => `${o.name}, ${editing ? 'only if it is already in image 1, and never a second one' : "a separate object that changes nobody's clothes"}: ${part(o.look, 240)}.`).join(' ');
  const inside = /^\s*in/i.test(shot.setting || '') ? 'This is indoors: the room has a solid roof and no rain falls inside it.' : '';
  // neverShow is not said here: naming a thing draws it. The frame check looks for it instead.
  return [seen, inside].filter(Boolean).join(' ');
}

/** Films with scene boxes get short prompts that say each thing once. Older films keep the wording they were made with. */
export const usesSceneBoxes = (setting = {}) => !!(setting?.time || setting?.weather || setting?.light || setting?.wind || setting?.colours);

/** A place picture is a wide view, and it pulls the camera to its own position. Any other angle gets the place in words. */
export const cameraFitsPlace = (shot) => /\bwide\b/i.test(shot.camera || '') && !/\b(behind|side|over|shoulder|low|high|above|below|close|medium|back|profile|angle)\b/i.test(shot.camera || '');

/** What every clip keeps. A shot with nobody in it must not be told about faces, or a face can appear. */
const STILL_CAMERA = /^\s*(static|still|locked|fixed)\b/i;
const BUSY_BACKGROUND = /\b(rain|storm|snow|traffic|crowd|waves?|sea|river|fire|flames?|smoke|market|train|cars?)\b/i;
/** Wan drifts into a slow push when no camera is named, so a still camera is said in full. */
const cameraWords = (move) => (STILL_CAMERA.test(move || '') ? 'static camera, no zoom, no pan' : move);

function holdLine(shot, outfits = []) {
  const steady = STILL_CAMERA.test(shot.cameraMove || '') && !BUSY_BACKGROUND.test(`${shot.action} ${shot.videoPrompt} ${shot.location}`);
  const nobody = !shot.characters || /^\s*(none|nobody|no one)\b/i.test(shot.characters);
  const kept = part(shot.mustKeep, 160);
  return [nobody ? 'The place stays the same.' : 'Faces and clothes stay the same.', ...outfits, steady ? 'The background stays still.' : '', kept ? `${kept[0].toUpperCase()}${kept.slice(1)} stay the same.` : '', 'No text.', nobody ? 'The place stays empty.' : 'Only the people named.'].filter(Boolean).join(' ');
}

// The project brain (#115): rules and facts the person added that hold for this shot's people and place. The cast, places
// and look are already in the prompt, so seeded items are left out (each thing said once), and verdicts are not orders.
export const BRAIN_PROMPT_WORDS = 50;
export function shotBrain(shot, brain, area) {
  if (!brain) return [];
  return recall(brain, area, { names: [shot.characters, shot.location].filter(Boolean).join(', '), words: [shot.title, shot.action].filter(Boolean).join(' ') }, { cap: BRAIN_PROMPT_WORDS, kinds: ['rules', 'facts', 'decisions'], skipSeeded: true });
}

// A6/A9 (Sky night run): a prop's state for this shot, at the start and, when it changes, at the end.
export const propsLine = (shot) => {
  const start = String(shot.propsStart || '').trim(); const end = String(shot.propsEnd || '').trim();
  if (!end || end.toLowerCase() === start.toLowerCase()) return start ? `${start}, all through the shot` : '';
  return start ? `at the start ${start}; by the end ${end}` : `by the end ${end}`;
};

export function shotPrompts(original, { look = '', cast = [], objects = [], setting = {}, brain = null, styleJson = null, brandKit = null, model = 'qwen-image-2512' } = {}) {
  const shot = readyShot(original, cast);
  const join = (...bits) => bits.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  const sceneLook = (text) => (look && !String(text).startsWith(look) ? look : '');
  const still = shot.stillPrompt || shot.action || '';
  const video = shot.videoPrompt || shot.action || '';
  // The scene's boxes are shared by its shots. A shot's own Light box wins when someone fills it in.
  const when = [setting.time, setting.weather].map((bit) => part(bit, 60)).filter(Boolean).join(', ').replace(/^./, (first) => first.toUpperCase()).replace(/.$/, (last) => `${last}.`);
  const light = shot.lighting || setting.light || '';
  const colours = line('Colours', setting.colours, 120);
  const tight = usesSceneBoxes(setting);
  const seen = shot.firstFrame || still;
  const stillBrain = shotBrain(original, brain, 'pictures');
  const videoBrain = shotBrain(original, brain, 'video');
  const brainUsed = [...new Map([...stillBrain, ...videoBrain].map((item) => [item.id, item])).values()];
  const withBrain = (text, items) => join(text, brainPromptLine(items));
  const activeStyle = styleJson || brandKit?.styleJson || null;
  const rawStill = tight ? join(line('Framing', shot.camera, 160), partOnly(shot), sceneLook(seen), when, seen, line('Place', shot.location, 120), line('Light', withoutKelvin(light), 160), colours, people(shot, cast, setting), shotRules(shot, objects), line('Props at the start', shot.propsStart, 160)) : join(line('Framing', shot.camera, 160), partOnly(shot), sceneLook(still), when, still, line('Place', shot.location, 220), line('Light', withoutKelvin(light), 160), colours, line('Mood', shot.emotion, 100), people(shot, cast, setting), shotRules(shot, objects), line('Props at the start', shot.propsStart, 160));
  const styledStill = activeStyle ? injectStyleIntoImagePrompt(rawStill, activeStyle, { model }) : null;
  const out = {
    still: styledStill?.applied ? styledStill.prompt : rawStill,
    // Naveen's format. A shot split into two clips gives every line to both: see planClips.
    video: join(sceneLook(video), when, line('BRIEF', shot.brief || shot.emotion, 260), line('LIGHT', [light, setting.colours && `colours ${setting.colours}`].filter(Boolean).join('; '), 260), line('CAMERA', cameraWords(shot.cameraMove) || shot.camera, 160), `ACTION: ${video}`, line('PHYSICS', [setting.wind, shot.physics].map((bit) => part(bit)).filter(Boolean).join('; '), 260), line('IN FRAME', shot.inFrame || partOnly(shot), 180), line('PROPS', propsLine(shot), 220), `HOLD: ${holdLine(shot, visibleIn(shot, cast).map((c) => [c.name, outfitFor(c.name, setting.outfits)]).filter(([, worn]) => worn).map(([name, worn]) => `${name} wears ${worn}.`))}`),
  };
  // brainUsed / styleGuardrails only when given, so callers without them get the exact same shape as before.
  return {
    still: withBrain(out.still, stillBrain),
    video: withBrain(out.video, videoBrain),
    ...(brain ? { brainUsed } : {}),
    ...(styledStill?.applied ? { styleGuardrails: { negativePrompt: styledStill.negativePrompt, bannedHues: styledStill.bannedHues } } : {}),
  };
}

/** About how many tokens Wan's text reader sees. A rough count: it warns, it never cuts. */
export const promptTokens = (text) => Math.round(String(text || '').trim().split(/\s+/).filter(Boolean).length * 1.6);
export const PROMPT_TOKEN_LIMIT = 400;

/** Someone speaks on camera, so the shot needs its voice line before its video. */
export const needsVoice = (shot) => (shot.lines || []).some((line) => !/^(voice|v\.?o|off|from behind)/i.test(line.screen || 'on')) || /talking shot/.test(shot.note || '');
