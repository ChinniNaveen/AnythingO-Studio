// #287 (release gate): one prompt from every field, in one fixed order, so nothing typed is lost and nothing is said twice.
// Naveen, 18 Nov 2026: "we need to create a great prompt from the details which we establish in the text fields and inputs
// which give the best video audio outputs very very important". The order and the rules come from what worked on his PC
// (Knowledge flows-app/studio-h3-prompt-template-2026-11-18.md):
//   References → Look → When/Light (with colours) → Framing → Camera → Action (timed) → Physics → Props → In frame → Hold → Sound.
// Pure, so the run, the shot card's Show prompt and the agents all see the same words.
import { lookLine, outfitFor, sheetUse } from './character-look.mjs';
import { needsVoice, partOnly, propsLine, readyShot, visibleIn, withoutAbsent } from './shot-prompt.mjs';
import { SHEET_FPS, sheetFrames } from './shot-model.mjs';
import { brainPromptLine } from './project-brain.mjs';
import { shotBrain } from './shot-prompt.mjs';
import { withFix } from './retry-fix.mjs';
import { dialogueFitWarning, distanceStopWarning } from './dialogue-timing.mjs';

const words = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const clip = (text, limit = 300) => words(text).slice(0, limit).replace(/[.\s]+$/, '');
const sentence = (label, text, limit) => { const t = clip(text, limit); return t ? `${label}: ${t}.` : ''; };
const STILL_CAMERA = /^\s*(static|still|locked|fixed)\b/i;
const MOTION_WORDS = /\b(drift|drifts|blow|blows|moves?|sway|sways|flicker|flickers|ripple|ripples|flow|flows|fall|falls|rises?|steam|smoke|wind|breeze|waves?|rain|snow|dust|leaves|traffic|crowd)\b/i;
const MOUTH_WORDS = /\b(smiles?|smiling|laughs?|laughing|sings?|singing|grins?|shouts?|talks?|talking|speaks?|speaking|says?)\b/i;

/** The real length of an H3 take, in seconds (17k+5 frames at 24 fps): 5 s asked gives 107 frames, about 4.46 s. */
export const h3Seconds = (duration) => Math.round((sheetFrames(duration) / SHEET_FPS) * 100) / 100;

/**
 * Time marks ("0-2s:", "2-4 s:") stretched to the real clip length, so the last beat ends when the clip does.
 * Marks that already end at the real length are left alone.
 */
export function fitTimes(text, seconds) {
  const marks = [...String(text || '').matchAll(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*s\b/g)];
  if (!marks.length || !(seconds > 0)) return String(text || '');
  const end = Math.max(...marks.map((m) => Number(m[2])));
  if (!(end > 0) || Math.abs(end - seconds) < 0.05) return String(text || '');
  const scale = seconds / end;
  const at = (n) => String(Math.round(Number(n) * scale * 100) / 100);
  return String(text).replace(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*s\b/g, (_, a, b) => `${at(a)}-${at(b)} s`);
}

/** Each person once, in this scene's clothes: the outfit takes the place of the sheet's clothes. */
export function personRole(c, outfits) {
  const outfit = outfitFor(c.name, outfits);
  const look = c.description || c.subject || c.hair || c.wardrobe ? lookLine(c, outfit) : `${c.name}: face, hair and clothes as in the sheet.`;
  return outfit ? `${look.replace(/\.$/, '')}; ${sheetUse(c, outfit)}` : look;
}

/** The scene's sound for H3, which makes the audio from the prompt: the shot's sound, the words said, and what to leave out. */
export function soundLine(shot = {}, setting = {}) {
  const heard = [setting.sound, shot.sound].map((s) => clip(s, 220)).filter(Boolean).join('; ');
  const offScreen = (l) => /^(voice|v\.?o|off|from behind)/i.test(l.screen || '');
  const lines = (shot.lines || []).filter((l) => l?.line).map((l) => `${l.speaker || 'Someone'} ${offScreen(l) ? 'is heard off screen, lips not seen, saying' : 'says'} "${clip(l.line, 200)}"`);
  return [heard ? `Sound: ${heard}.` : '', lines.length ? `${lines.join('. ')}.` : 'No speech.', 'No music.'].filter(Boolean).join(' ');
}

/**
 * The words for one H3 take of a film shot, after the References line (sheetPrompt adds it). shot: the board's shot;
 * setting: its scene's boxes; cast: the board's cast; look: the scene's look; fromPicture: the take starts from the shot's
 * own picture. Returns { text, seconds, warnings }.
 */
export function h3ShotWords(original, { setting = {}, cast = [], look = '', fromPicture = false, fix = '' } = {}) {
  const shot = readyShot(original, cast);
  const seconds = h3Seconds(original.duration);
  const people = visibleIn(shot, cast);
  const talking = needsVoice(original);
  const action = fitTimes(withoutAbsent(shot.videoPrompt || shot.action || ''), seconds);
  const when = [setting.time, setting.weather].map((s) => clip(s, 60)).filter(Boolean).join(', ');
  const light = [clip(shot.lighting || setting.light, 160), setting.colours ? `colours ${clip(setting.colours, 100)}` : ''].filter(Boolean).join('; ');
  const framing = clip(shot.camera, 160);
  const part = partOnly(shot);
  const props = clip(propsLine(shot), 220);
  const camera = STILL_CAMERA.test(shot.cameraMove || '') || !shot.cameraMove ? 'Camera locked on a tripod, no zoom, no pan' : clip(shot.cameraMove, 160);
  const motion = [setting.wind, shot.physics].map((s) => clip(s, 200)).filter(Boolean).join('; ');
  const count = part.replace(/\.$/, '') || (people.length ? `${people.length === 1 ? 'One person' : `${people.length} people`} in frame: ${people.map((c) => c.name).join(', ')}, and nobody else` : 'Nobody in frame');
  const onScreenSpeakers = (original.lines || [])
    .filter((l) => l?.line && !/^(voice|v\.?o|off|from behind)/i.test(l.screen || 'on'))
    .map((l) => String(l.speaker || '').trim().toLowerCase())
    .filter(Boolean);
  let quiet = people.length && !part && !talking && !MOUTH_WORDS.test(action) ? 'Lips stay gently closed, no talking, calm breathing, slow blinks.' : '';
  if (!quiet && talking && !part && people.length >= 2 && onScreenSpeakers.length) {
    const silentListeners = people.filter((c) => !onScreenSpeakers.includes(c.name.toLowerCase()));
    if (silentListeners.length > 0 && silentListeners.length < people.length) {
      quiet = `${silentListeners.map((c) => c.name).join(' and ')} ${silentListeners.length > 1 ? 'do not speak and keep their mouths closed, only listening' : 'does not speak and keeps mouth closed, only listening'}.`;
    }
  }
  const keep = clip(shot.mustKeep, 160);
  const lines = [
    fromPicture ? '' : sentence('Look', look, 200),
    sentence('When and light', [when, light].filter(Boolean).join('. '), 280),
    sentence('Framing', framing, 160),
    `Camera: ${camera}. One continuous take.`, // Ref2VA follows the pictures; it never starts exactly on one
    action ? `Action: ${clip(action, 1200)}.` : '',
    motion ? `Physics: ${motion}.` : '',
    props ? `Props: ${props}.` : '',
    `In frame: ${[clip(shot.inFrame, 200), count].filter(Boolean).join('. ')}. ${quiet} Already moving at the first frame and still moving at the last, no pause.`.replace(/\s+/g, ' '),
    `Hold: ${part ? 'skin and clothes stay the same, no face' : people.length ? 'faces and clothes stay the same' : 'the place stays the same'}${keep ? `; ${keep} stays the same` : ''}; two arms and five fingers each, no text.`,
    soundLine(original, setting),
    fix ? `This time: ${clip(fix, 300)}.` : '',
  ].filter(Boolean);
  const warnings = [];
  if (!motion && !MOTION_WORDS.test(action)) warnings.push({ key: 'motion', words: 'Nothing in the place moves, so the background may freeze. Say what moves: steam, wind in the grass, water.' });
  if (!words(original.sound) && !words(setting.sound) && !(original.lines || []).length) warnings.push({ key: 'sound', words: 'No sound is written, so the sound may be random. Say what we hear: wind, steps, a crowd.' });
  if (!words(action)) warnings.push({ key: 'action', words: 'No action is written. Say what happens, with times: 0-2 s: she turns. 2-4.5 s: she walks to the door.' });
  const dialogueWarn = dialogueFitWarning(original, seconds);
  if (dialogueWarn) warnings.push(dialogueWarn);
  const distanceWarn = distanceStopWarning(action);
  if (distanceWarn) warnings.push(distanceWarn);
  return { text: lines.join('\n'), seconds, warnings };
}

/** Every warning that matters, with the people in this shot who have no sheet for this scene. */
export function shotPromptWarnings(shot, { setting = {}, cast = [] } = {}) {
  const { warnings } = h3ShotWords(shot, { setting, cast });
  const noSheet = visibleIn(readyShot(shot, cast), cast).filter((c) => !c.image).map((c) => c.name);
  if (noSheet.length) warnings.push({ key: 'sheet', words: `${noSheet.join(' and ')} ${noSheet.length > 1 ? 'have' : 'has'} no character sheet yet. Make it on the Characters page first.` });
  return warnings;
}

/** The words a film run sends H3 for a shot (after References): every field, the brain's rules for video, and a retry's fix. */
export function h3PromptFor(shot, board = {}, sceneInfo = {}, { fromPicture = false } = {}) {
  const { text } = h3ShotWords(shot, { setting: sceneInfo.setting || {}, cast: board.cast || [], look: sceneInfo.sceneLook || '', fromPicture });
  return withFix([text, brainPromptLine(shotBrain(shot, board.brain, 'video'))].filter(Boolean).join('\n'), shot.fix?.video);
}
