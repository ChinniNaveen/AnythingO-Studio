// #255: "Made with" for agents. Before this, the film's makers lived only in its settings file and the Made with page,
// so an agent asking every shot for MiniMax H3 got Wan without a word when H3 was off. set_made_with reads and changes
// them; paid makers and "Auto may spend my credits" stay a person's choice on the film screen, so an agent can't spend.
import { MAKERS } from '../src/film-makers.mjs';
import { changeLabel } from '../src/board-undo.mjs';
import { readFilmBoard, updateFilmDetails } from './film-board.mjs';
import { FRAME_RULES, SHEET_LICENCE, h3On } from '../src/shot-model.mjs';
import { SLOW_CHOICES, cleanSlow } from '../src/slow-motion.mjs';
import { narratorFor } from '../src/voice-fit.mjs';

/** What an agent may choose itself: makers that cost nothing (this PC, or Auto, which is free first). */
export const FREE_MAKERS = Object.freeze({ image: ['local-qwen-2512', 'local-qwen', 'auto'], video: ['local-wan', 'auto'] });

/** The film's makers as the tool shows them, with the choices. */
export function madeWithView(board = {}) {
  const makers = board.makers || {};
  const label = (kind, value) => MAKERS[kind].find((m) => m.value === value)?.label || value;
  const imageMaker = makers.image || 'local-qwen-2512';
  return {
    h3: h3On(board),
    image: imageMaker, image_label: label('image', imageMaker),
    video: makers.video || 'local-wan', video_label: label('video', makers.video || 'local-wan'),
    auto_may_spend: makers.autoPaid === 'yes',
    frames: makers.frames || 'auto', frames_label: FRAME_RULES[makers.frames || ''] || FRAME_RULES[''],
    slow_motion: Number(makers.slow) > 1 ? Number(makers.slow) : 1, slow_motion_label: (SLOW_CHOICES.find((c) => c.value === (Number(makers.slow) > 1 ? Number(makers.slow) : 1)) || SLOW_CHOICES[0]).label,
    narrator: makers.narrator || '', scene_narrators: Object.fromEntries((board.scenes || []).filter((s) => s.narrator).map((s) => [s.scene, s.narrator])),
    choices: { image: FREE_MAKERS.image, video: FREE_MAKERS.video },
    note: 'Paid makers and "Auto may spend my credits" are chosen by the person on the film screen (Made with), not by an agent. A shot that asks for MiniMax H3 while it is off is made with Wan, and the card, the run and list_shots say so.',
  };
}

/**
 * The film-details change for set_made_with args { h3, image, video }, checked. installed: true, false or null
 * (could not check, such as ComfyUI not running) for the MiniMax H3 model. Returns { change, warnings }; throws a clear
 * reason for anything refused. Nothing given: an empty change (the tool then only shows the makers).
 */
export function madeWithChange(board = {}, args = {}, { installed = null, narrators = null, licenceAgreed = false } = {}) {
  const makers = {}; const warnings = [];
  // Voices that fit the story: the film's narrator, or with scene, the narrator for that scene only ('' goes back to the film's).
  let sceneNarrator = null;
  if (args.narrator !== undefined) {
    const wanted = String(args.narrator || '').replace(/\s+/g, ' ').trim();
    const found = wanted && narrators ? narrators.find((n) => n.name.toLowerCase() === wanted.toLowerCase()) : null;
    if (wanted && narrators && !found) throw new Error(narrators.length ? `There is no narrator called "${wanted}". Saved narrators: ${narrators.map((n) => n.name).join(', ')}. suggest_narrators finds the ones that fit this story.` : 'No narrator is saved yet. add_narrator saves one from a 5 to 15 s voice sample.');
    const name = found?.name || wanted;
    if (args.scene !== undefined && args.scene !== '') {
      if (!(board.scenes || []).some((s) => s.scene === String(args.scene))) throw new Error(`There is no scene ${args.scene} in this film.`);
      sceneNarrator = { scene: String(args.scene), narrator: name };
      if (!name) warnings.push(`Scene ${args.scene} is read by the film's narrator again${narratorFor(board).name ? ` (${narratorFor(board).name})` : ''}.`);
    } else makers.narrator = name;
  }
  if (args.h3 !== undefined) {
    if (typeof args.h3 !== 'boolean') throw new Error('h3 is true (switch MiniMax H3 on for this film) or false.');
    // #278: the MiniMax H3 licence is the person's to accept, on screen. An agent can switch H3 back on after that.
    // Build order item 4: once agreed on this computer, it holds for every film (licenceAgreed).
    if (args.h3 && !h3On(board) && !board?.makers?.h3Licence && !licenceAgreed) throw new Error('MiniMax H3 can only be switched on by the person: they read its licence and agree on screen once (Storyboard, Made with, MiniMax H3). Ask them to do that.');
    if (args.h3 && installed === false) throw new Error('MiniMax H3 is not installed on this PC, so it can\'t be switched on. Install it from Studio\'s Models page first.');
    if (args.h3 && installed === null) warnings.push('Studio could not check that the MiniMax H3 model is installed (ComfyUI may not be running). Shots made with it fail if it is missing.');
    if (args.h3) warnings.push(`MiniMax H3 licence: ${SHEET_LICENCE}`);
    makers.h3 = args.h3 ? 'on' : '';
    if (args.h3 && !board?.makers?.h3Licence && licenceAgreed) makers.h3Licence = 'agreed on this computer';
  }
  // #257: which frames Studio draws (auto, both, or only the ones given).
  if (args.frames !== undefined) {
    if (!['auto', 'both', 'given'].includes(String(args.frames))) throw new Error('frames is one of: auto, both, given.');
    makers.frames = args.frames === 'auto' ? '' : String(args.frames);
  }
  // Build order item 3: the film's slow motion (each shot can choose its own). 1 is normal speed.
  if (args.slow_motion !== undefined) makers.slow = String(cleanSlow(args.slow_motion) || 1);
  for (const kind of ['image', 'video']) {
    if (args[kind] === undefined) continue;
    const value = String(args[kind]);
    if (!MAKERS[kind].some((m) => m.value === value)) throw new Error(`${kind} is one of: ${FREE_MAKERS[kind].join(', ')}.`);
    if (!FREE_MAKERS[kind].includes(value)) throw new Error(`${value} costs money, so the person chooses it on the film screen under Made with. An agent can choose: ${FREE_MAKERS[kind].join(', ')}.`);
    makers[kind] = value;
  }
  const after = { ...board, makers: { ...board.makers, ...makers } };
  const online = !['', 'local-wan', 'auto'].includes(String(after.makers.video || ''));
  if (h3On(after) && online) warnings.push('Videos are set to be made online, so MiniMax H3 (on this PC) is not used until videos are made on this PC again.');
  const change = { ...(Object.keys(makers).length ? { makers } : {}), ...(sceneNarrator ? { sceneNarrator } : {}) };
  return { change: Object.keys(change).length ? change : null, warnings };
}

/**
 * set_made_with: shows the makers, or changes them as one undo step in history (Studio's board undo, the same one the
 * film screen's switch uses). installed: see madeWithChange. Returns the tool's reply.
 */
export async function setMadeWith(root, args = {}, { history = null, installed = null, narrators = null, licenceAgreed = false } = {}) {
  const board = await readFilmBoard(root);
  const { change, warnings } = madeWithChange(board, args, { installed, narrators, licenceAgreed });
  if (!change) return { ...madeWithView(board), changed: false };
  const label = changeLabel(change);
  const after = await updateFilmDetails(root, change, { portable: true, ...(history ? { track: (before, next) => history.record(root, before, next, label) } : {}) });
  return { ...madeWithView(after), changed: true, undo: 'Undo on the film screen takes this back.', ...(warnings.length ? { warnings } : {}) };
}
