// #187: which model makes a shot's video. MiniMax H3 Ref2VA makes a character shot straight from the character sheets and
// the place picture, with no start frame, so the composed-frame faults (an extra arm, a changed face) never happen, and it
// takes about a minute on a 12 GB card (Wan between frames: about 9.5 min). Tested on Naveen's RTX 4070, 15 Nov 2026:
// Blackout shot 2.1 in 60 s at 480x832 and 73 s at 576x1024, face, braid, scarf and lantern held for all 73 frames.
// H3 ignores weather and big camera moves in the prompt, so rain, storm and height shots stay on Wan + a start frame.
// Licence: the MiniMax H3 Community License excludes the EU, UK, US and South Korea and asks the product to say
// "MiniMax H3". So H3 is off for every film until the person switches it on under Made with (makers.h3 = 'on').
// Knowledge base: ai-video/fast-animated-character-scenes.md, ai-video/minimax-h3-on-12gb.md.
// Plain data and rules only, so the screen, the night plan and the run all decide the same way.
import { needsVoice } from './shot-prompt.mjs';
import { lookLine, outfitFor, sheetUse } from './character-look.mjs';
import { isEditOnly } from './edit-only.mjs';
import { LOCAL_REFERENCE_MODELS, MAX_LOCAL_PICTURES, localFrames, pictureRoleHint } from './local-reference-video.mjs';
import { buildFl2vaGraph, buildPiH3HdGraph, fl2vaFrames, fl2vaSize, pih3Size, PIH3_ADAPTER, PIH3_CINEMA_FILTER } from './fl2va-graph.mjs';
import { dollars, onlineModel, onlinePrice, onlineSeconds } from './online-reference-video.mjs';
import { checkedText, jobUsd, makerProfile, priceText, usdText } from './model-profiles.mjs';

export const SHEET_FPS = 24;
export const SHEET_LICENCE = 'MiniMax H3 Community License: not for use in the EU, UK, US or South Korea; a product that uses it '
  + 'must say "MiniMax H3"; no training other models on its videos. Your pictures keep their own licences.';
/** The same licence in plain lines, shown before H3 is switched on for a film (#278: the person agrees, nobody else). */
export const H3_LICENCE_POINTS = Object.freeze([
  'Not for use in the EU, the UK, the US or South Korea.',
  'What you share must say it was made with "MiniMax H3".',
  'You may not use its videos to train other AI models.',
  'Your own pictures keep their own licences.',
]);
const { control: _control, ...SHEET_MODELS_ALL } = LOCAL_REFERENCE_MODELS;
/** The same files as the 3D Studio H3 route, without the control patch. */
export const SHEET_MODELS = Object.freeze(SHEET_MODELS_ALL);

/** What the shot card can show and save (shot.videoModel). '' is Auto. Kept for the older card text. */
export const SHOT_MODELS = Object.freeze({
  auto: { label: 'Auto', words: 'Studio picks for this shot: MiniMax H3 for close, indoor and character shots and for shots with nobody in them, Wan for rain, storms and heights.' },
  h3: { label: 'From the pictures (MiniMax H3)', words: 'MiniMax H3 makes it from the character sheets and the place picture, or, with nobody in it, from the shot\'s own picture. No frames to draw, about a minute. Free on this PC.' },
  wan: { label: 'Between frames (Wan)', words: 'Wan 2.2 makes it between its frames, the usual way. Best for rain, storms, heights and big camera moves.' },
});

const words = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const fail = (message) => { throw new Error(message); };

// #278 (release gate): one chooser per shot, in plain goals. Each maker a shot can pick, with the goal it answers, the
// model in small words, what it costs and how long it takes. The film's Made with sets the default; a shot's own pick
// wins for that shot only, so one shot can go online while the rest stay on this PC.
export const VIDEO_MAKERS = Object.freeze({
  wan: { goal: 'Start exactly on my picture', model: 'Wan 2.2 between frames, on this PC', cost: 'Free', time: 'about 4 min', local: true,
    words: 'Starts on the shot\'s start frame and moves to its end frame. Best for rain, storms, heights and big camera moves.' },
  'fal-wan3': { goal: 'Start exactly on my picture, online', model: 'Wan 3.0 on fal', time: 'about 2 min', online: true, provider: 'fal',
    words: 'Made online from the start frame, so it begins exactly on your picture. Uses your fal key and counts towards your spending limit.' },
  h3: { goal: 'Same faces as the cast', model: 'MiniMax H3 from the character sheets, on this PC', cost: 'Free', time: 'about 1 min', local: true, h3: true,
    words: 'Made from the character sheets and the place picture, so every shot keeps the same faces and clothes. No frames to draw.' },
  'h3-picture': { goal: 'Like my picture, with the cast\'s faces', model: 'MiniMax H3 from the shot\'s picture and the sheets, on this PC', cost: 'Free', time: 'about 1 min', local: true, h3: true,
    words: 'Uses this shot\'s picture for the place, light and framing, and the faces from the character sheets. It follows the picture but does not start exactly on it.' },
});
/** What a maker costs, in words: an online price from the signed plugin list (read each time, #233), else its own. */
export function makerCost(id) {
  if (!VIDEO_MAKERS[id]?.online) return VIDEO_MAKERS[id]?.cost || '';
  const profile = makerProfile('video', id); const usd = jobUsd(profile);
  // One 5-second clip is what a person pays for; the price date says how fresh it is.
  return usd === null ? priceText(profile) : `about ${usdText(usd)} a 5 s clip (price checked ${checkedText(profile.price.checked)})`;
}
export const VIDEO_MAKER_IDS = Object.freeze(Object.keys(VIDEO_MAKERS));
/** H3 generation modes: ref2va follows cast sheets/references; fl2va pins frame 0 (fast Pika 4-step); pih3-hd and pih3-hd-35mm run Native HD pi-H3 1.5 for sharper eyes and natural 35mm texture. */
export const H3_MODES = Object.freeze({
  ref2va: Object.freeze({
    id: 'ref2va',
    label: 'Reference-guided (cast sheets)',
    words: 'Uses character sheets and mood pictures closely; frame 0 may vary slightly from the still.',
  }),
  fl2va: Object.freeze({
    id: 'fl2va',
    label: 'Start exactly on my picture — Fast Pika 4-step (1024×576)',
    words: 'Pins frame 0 directly to your start picture (and optional end frame) with sound.',
  }),
  'pih3-hd': Object.freeze({
    id: 'pih3-hd',
    label: 'pi-H3 1.5 HD (1280×736 sharp eyes · ~5s real-time)',
    words: 'Exact first frame at native 1280×736 (or 736×1280 tall) with pi-H3 1.5 4-step adapter for sharper eyes and real-time 5 s motion.',
  }),
  'pih3-hd-35mm': Object.freeze({
    id: 'pih3-hd-35mm',
    label: 'pi-H3 1.5 HD + 35mm Cinema (1080p natural texture · ~5s real-time)',
    words: 'Native 1280×736 pi-H3 1.5 sharp-eyes render finished to 1080p with 35mm contrast-adaptive sharpening and subtle film grain.',
  }),
});
export const H3_MODE_IDS = Object.freeze(Object.keys(H3_MODES));
export const cleanH3Mode = (value) => (H3_MODE_IDS.includes(String(value || '')) ? String(value) : 'ref2va');
export const isExactH3Mode = (value) => {
  const mode = cleanH3Mode(value);
  return mode === 'fl2va' || mode === 'pih3-hd' || mode === 'pih3-hd-35mm';
};
export const isPiH3Mode = (value) => {
  const mode = cleanH3Mode(value);
  return mode === 'pih3-hd' || mode === 'pih3-hd-35mm';
};
/** A saved shot.videoModel kept as it is when it is a maker Studio knows, else '' (Auto). Old values h3 and wan stay. */
export const cleanVideoModel = (value) => (VIDEO_MAKER_IDS.includes(String(value || '')) ? String(value) : '');
/** The film's default video maker for shots with no pick of their own: an online maker set under Made with, else ''. */
export const filmVideoMaker = (board) => (VIDEO_MAKERS[String(board?.makers?.video || '')]?.online ? String(board.makers.video) : '');

/**
 * #278: the rows of a shot's video chooser, in the order shown: the film's choice first, then every maker. Each row says
 * its goal, the model in small words, the price and the time, and, when it can't be used yet, why and the one fix
 * ('h3': read the MiniMax H3 licence and switch it on; 'fal': add a fal key; 'online': this PC's card is too small). Nothing is hidden, nothing switches by itself.
 */
export function chooserRows(shot = {}, board = {}, { falKey = false, tooSmall = false, h3Agreed = false } = {}) {
  const chosen = cleanVideoModel(shot.videoModel);
  const film = filmVideoMaker(board);
  const filmWords = film ? `${VIDEO_MAKERS[film].goal}: ${VIDEO_MAKERS[film].model}, ${makerCost(film)}` : h3On(board) ? 'Studio picks for each shot from what this film has switched on, and says why' : 'Wan 2.2 on this PC, free';
  const rows = [{ id: '', goal: 'Use the film\'s choice', model: filmWords, cost: film ? makerCost(film) : 'Free', time: '', on: !chosen, ready: true }];
  for (const id of VIDEO_MAKER_IDS) {
    const m = VIDEO_MAKERS[id];
    const row = { id, goal: m.goal, model: m.model, cost: makerCost(id), time: m.time, words: m.words, on: chosen === id, ready: true, online: !!m.online };
    // Build order item 4: once the licence is agreed on this computer, the fix only switches H3 on for this film.
    if (m.h3 && !h3On(board)) Object.assign(row, { ready: false, reason: h3Agreed ? 'MiniMax H3 is off for this film. You agreed to its licence before, so one click switches it on.' : 'MiniMax H3 is off for this film. Its licence needs your OK first.', fix: h3Agreed ? 'h3-on' : 'h3' });
    else if (m.local && tooSmall) Object.assign(row, { ready: false, reason: 'Your graphics card is too small for this. Make it online instead.', fix: 'online' });
    else if (m.provider === 'fal' && !falKey) Object.assign(row, { ready: false, reason: 'Needs your fal key. You pay fal for each clip.', fix: 'fal' });
    else if (id === 'h3-picture' && !shot.start) row.note = 'Needs this shot\'s picture: Studio draws it first, or add your own.';
    rows.push(row);
  }
  return rows;
}

/**
 * #281: the same chooser on Image & Video (no film). Only the makers this page can really run are listed: Wan 2.2 on this
 * PC and Wan 3.0 on fal from the picture. The H3 rows need a film's character sheets, so they stay on the shot card.
 */
export const PAGE_VIDEO_KEY = 'flows-video-maker';
export const PAGE_VIDEO_MAKERS = Object.freeze(['wan', 'h3-picture', 'fal-wan3']);
const PAGE_WORDS = { wan: 'Wan 2.2 from your picture, on this PC', 'h3-picture': 'MiniMax H3 from your picture, on this PC', 'fal-wan3': 'Wan 3.0 on fal, from your picture' };
// #281 part 2b: on this page there is no cast, so H3 works from the picture alone (as for a shot with nobody in it, #267).
const PAGE_GOALS = { 'h3-picture': 'Like my picture, with sound' };
export const PAGE_H3_KEY = 'flows-h3-licence';
export function pageVideoRows(picked = 'wan', { falKey = false, tooSmall = false, h3Agreed = false } = {}) {
  const chosen = PAGE_VIDEO_MAKERS.includes(picked) ? picked : 'wan';
  return PAGE_VIDEO_MAKERS.map((id) => {
    const m = VIDEO_MAKERS[id];
    const row = { id, goal: PAGE_GOALS[id] || m.goal, model: PAGE_WORDS[id], cost: makerCost(id), time: m.time, on: chosen === id, ready: true, online: !!m.online };
    if (m.h3) row.note = 'It follows your picture but does not start exactly on it, and it makes the sound too.';
    if (m.h3 && !h3Agreed) Object.assign(row, { ready: false, reason: 'MiniMax H3 is off until you read its licence and agree.', fix: 'h3' });
    else if (m.local && tooSmall) Object.assign(row, { ready: false, reason: 'Your graphics card is too small for this. Make it online instead.', fix: 'online' });
    else if (m.provider === 'fal' && !falKey) Object.assign(row, { ready: false, reason: 'Needs your fal key. You pay fal for each clip.', fix: 'fal' });
    return row;
  });
}
/** The maker Image & Video uses: the saved pick when it can run, else the other one that can, else the saved pick (greyed, with its fix). */
export function pageVideoPick(saved, options = {}) {
  const rows = pageVideoRows(saved, options);
  const on = rows.find((r) => r.on);
  return on.ready ? on.id : rows.find((r) => r.ready)?.id || on.id;
}

// #281 part 2: "Pictures by" on Image & Video's Create and Change a picture. This PC (Qwen-Image 2.1, free) or an online
// picture model on fal with its price from the signed list. One without a fal key stays listed, greyed, with the one fix.
export const PAGE_PICTURE_KEY = 'flows-picture-maker';
export const PICTURE_MAKERS = Object.freeze({
  qwen: { goal: 'Make it on this computer', model: 'Qwen-Image 2.1 on this PC, for personal use only', cost: 'Free', time: 'a few seconds', local: true },
  'fal-nano-banana-21': { goal: 'Make it online', model: 'Nano Banana 2.1 on fal', time: 'about 20 s', provider: 'fal' },
  'fal-nano-banana-pro': { goal: 'Make it online, with more detail', model: 'Nano Banana Pro on fal', time: 'about 40 s', provider: 'fal' },
});
export const PAGE_PICTURE_MAKERS = Object.freeze(Object.keys(PICTURE_MAKERS));
/** What one picture costs, in words: free on this PC, else the price per picture from the signed plugin list and its date. */
export function pictureCost(id) {
  if (PICTURE_MAKERS[id]?.local) return 'Free';
  const profile = makerProfile('image', id); const usd = jobUsd(profile);
  return usd === null ? priceText(profile) : `about ${usdText(usd)} a picture (price checked ${checkedText(profile.price.checked)})`;
}
export function pagePictureRows(picked = 'qwen', { falKey = false } = {}) {
  const chosen = PAGE_PICTURE_MAKERS.includes(picked) ? picked : 'qwen';
  return PAGE_PICTURE_MAKERS.map((id) => {
    const m = PICTURE_MAKERS[id];
    const row = { id, goal: m.goal, model: m.model, cost: pictureCost(id), time: m.time, on: chosen === id, ready: true, online: !!m.provider };
    if (m.provider === 'fal' && !falKey) Object.assign(row, { ready: false, reason: 'Needs your fal key. You pay fal for each picture.', fix: 'fal' });
    return row;
  });
}
/** The picture maker the page uses: the saved pick when it can run, else this PC. Nothing goes online without a key. */
export function pagePicturePick(saved, options = {}) {
  const on = pagePictureRows(saved, options).find((r) => r.on);
  return on.ready ? on.id : 'qwen';
}

/** H3 is used only when the person switched it on for this film. */
export const h3On = (board) => String(board?.makers?.h3 || '') === 'on';
/** A fixed online video maker sends every clip online; H3 runs on this PC, so it then stays out. */
const videosOnline = (board) => !['', 'local-wan', 'auto'].includes(String(board?.makers?.video || ''));

/** #267: the picture a shot with nobody in it starts from: its own start frame, else its scene's place picture. */
export function shotPicture(shot = {}, board = {}) {
  if (shot.start) return shot.start;
  const scene = (board.scenes || []).find((sc) => String(sc.scene) === String(shot.scene));
  return scene ? placePicture(shot, scene) : '';
}
/** The place picture a run gives a shot: the picture of its named place, else the scene's first picture (the same rule as pictureFor in electron/film-scene.mjs). */
export const placePicture = (shot, scene) => scene?.places?.[(words(shot.location).split(/[,.;]/)[0] || '').toLowerCase()] || scene?.pictures?.[0] || '';

const named = (shot, cast = []) => {
  const text = String(shot?.characters || '').toLowerCase();
  return cast.filter((c) => c?.name && new RegExp(`(^|[^a-z0-9])${c.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(text));
};

// The card's own words decide. Weather and height are looked for first: H3 can't do them, whatever the framing.
const WEATHER = /\b(rain\w*|storm\w*|thunder\w*|lightning|snow\w*|blizzard|hail|monsoon|drizzl\w*|downpour|flood\w*|hurricane|cyclone|typhoon|tornado|gale|sandstorm)\b/i;
const HEIGHT = /\b(roof\w*|cliff\w*|ledge|parapet|skyscraper|tower top|top of (the|a) (tower|building|cliff|mountain)|edge of (the|a) (roof|cliff|building|tower)|high angle|bird'?s[- ]eye|aerial|drone|looking down at the (city|street|ground)|from above|vertigo|falls? from|mountain ?top|summit)\b/i;
const CLOSE = /\b(close[- ]?up|close shot|extreme close|ecu|mcu|cu|medium close|macro|tight on|tight shot|on (her|his|their) face|face fills)\b/i;
const INDOOR = /(^|[^a-z])(int\.|interior\b|inside\b|indoors?\b|room\b|bedroom|kitchen|bathroom|living room|hall(way)?\b|corridor|office\b|classroom|library|temple hall|cafe\b|café|restaurant|car interior|in the car\b|attic|basement|cellar|apartment|train compartment|elevator)/i;
const OUTDOOR = /(^|[^a-z])(ext\.|exterior|outside|outdoors?|street|road|lane|field|desert|beach|forest|garden|yard|courtyard|park|market|valley|river|sea\b)/i;
const CHARACTER = /\b(face|faces|eyes|smil\w*|cr(y|ies|ying)|tears?|laugh\w*|frown\w*|gaz\w*|stares?|looks? (at|up|down|away)|glances?|reacts?|reaction|expression|nods?|whispers?|sighs?|blinks?|hugs?|embrace\w*|portrait|medium shot|mid shot|two[- ]shot|over the shoulder|ots)\b/i;

/**
 * Which model makes this shot's video, and why, in one plain line.
 * board: { makers: { h3 }, cast }. Returns { model: 'h3' | 'wan' | 'talk' | 'text', why, auto, problem? }.
 * 'talk' and 'text' shots are made another way (the voice step, the edit) and this choice doesn't apply to them.
 */
export function pickShotModel(shot = {}, board = {}) {
  if (isEditOnly(shot)) return { model: 'text', why: 'Text card: made in the edit.', auto: true };
  if (needsVoice(shot)) return { model: 'talk', why: 'Talking shot: a voice, then the talking video.', auto: true };
  const chosen = cleanVideoModel(shot.videoModel);
  const people = named(shot, board.cast);
  const sheets = people.filter((c) => c.image);
  const noSheet = () => ({ problem: `${people.map((c) => c.name).join(' and ')} ${people.length > 1 ? 'have' : 'has'} no character sheet yet. Make the pictures of the characters first.` });
  // #278: an online maker, the shot's own pick or the film's default, makes it from the start frame (Wan's path, online).
  const online = VIDEO_MAKERS[chosen]?.online ? chosen : !chosen ? filmVideoMaker(board) : '';
  if (online) {
    const m = VIDEO_MAKERS[online];
    return { model: 'wan', maker: online, online: true, auto: false, source: chosen ? 'shot' : 'film',
      why: `${chosen ? 'You chose' : 'The film uses'} ${m.model} (online, ${makerCost(online)}) for this shot: it starts from its start frame.` };
  }
  // #255: a shot that asked for H3 and gets Wan is a fallback, said on the card, in the run and to the agent.
  if (!h3On(board)) {
    if (chosen === 'h3-picture' || chosen === 'h3') return { model: 'wan', why: 'MiniMax H3 is switched off under Made with, so Wan between frames.', auto: false, fallback: true, source: 'shot' };
    if (chosen === 'wan') return { model: 'wan', why: 'You chose Wan between frames for this shot, on this PC.', auto: false, source: 'shot', local: true };
    if (videosOnline(board)) return { model: 'wan', why: 'Videos are made online under Made with.', auto: true };
    return { model: 'wan', why: 'Wan between frames.', auto: true };
  }
  if (chosen === 'wan') return { model: 'wan', why: 'You chose Wan between frames for this shot, on this PC.', auto: false, source: 'shot', local: true };
  // #278 / #273: Look like my picture. H3 starts from the shot's own picture, with the people's sheets beside it (or FL2VA / pi-H3 1.5 HD exact frame 0).
  const h3Mode = cleanH3Mode(shot.h3Mode);
  const exactH3 = isExactH3Mode(h3Mode);
  const exactWhy = h3Mode === 'pih3-hd-35mm'
    ? 'You chose pi-H3 1.5 HD + 35mm Cinema: MiniMax H3 pins frame 0 at native 1280×736 for sharp eyes, then finishes to 1080p with 35mm film texture.'
    : h3Mode === 'pih3-hd'
      ? 'You chose pi-H3 1.5 HD: MiniMax H3 pins frame 0 at native 1280×736 for sharp eyes and real-time 5 s motion with sound.'
      : 'You chose Start exactly on my picture: MiniMax H3 pins frame 0 directly to this shot\'s start picture with sound.';
  if (chosen === 'h3-picture') {
    const picture = shot.start || '';
    if (exactH3) {
      return {
        model: 'h3', maker: 'h3-picture', h3Mode, exactStart: true, fromPicture: true, source: 'shot', auto: false,
        why: exactWhy,
        ...(!picture ? { problem: 'Start exactly on my picture needs this shot\'s start picture first: make its frames, or add your own start frame.' } : {}),
      };
    }
    return { model: 'h3', maker: 'h3-picture', h3Mode: 'ref2va', fromPicture: true, source: 'shot', auto: false,
      why: people.length ? 'You chose Like my picture: MiniMax H3 follows this shot\'s picture and keeps the faces from the character sheets.' : 'You chose Like my picture: MiniMax H3 follows this shot\'s picture.',
      ...(!picture ? { problem: 'Like my picture needs this shot\'s picture first: make its frames, or add your own start frame.' } : people.length && !sheets.length ? noSheet() : {}) };
  }
  // A shot that chose H3 keeps it even when the film's videos are made online (#278: the shot's own pick wins).
  if (h3On(board) && videosOnline(board) && chosen !== 'h3') return { model: 'wan', why: 'Videos are made online under Made with, so MiniMax H3 (on this PC) is not used.', auto: true };
  if (chosen === 'h3') {
    if (exactH3) {
      const picture = shot.start || '';
      return {
        model: 'h3', h3Mode, exactStart: true, fromPicture: true, auto: false, source: 'shot',
        why: h3Mode === 'fl2va' ? 'You chose MiniMax H3 starting exactly on this shot\'s start picture with sound.' : exactWhy,
        ...(!picture ? { problem: 'Start exactly on my picture needs this shot\'s start picture first: make its frames, or add your own start frame.' } : {}),
      };
    }
    // #267: with nobody in it, H3 starts from the shot's own picture (or the place picture).
    if (!people.length) return { model: 'h3', h3Mode: 'ref2va', why: 'You chose MiniMax H3 for this shot: nobody from the cast is in it, so it is made from the shot\'s picture.', auto: false, source: 'shot', ...(shotPicture(shot, board) ? {} : { problem: 'Nobody from the cast is in this shot, and it has no start frame or place picture yet, so MiniMax H3 has nothing to make it from. Give it a start frame (on the card, or in the stills folder), or make the place pictures first.' }) };
    return { model: 'h3', h3Mode: 'ref2va', why: 'You chose MiniMax H3 from the sheets for this shot.', auto: false, source: 'shot', ...(sheets.length ? {} : noSheet()) };
  }
  const wan = (why) => ({ model: 'wan', why, auto: true });
  if (shot.route === 'exact') return wan('Exact motion: Wan follows the 3D layout frames.');
  const all = [shot.action, shot.location, shot.lighting, shot.setting, shot.emotion, shot.sound, shot.videoPrompt, shot.brief].map(words).join(' ');
  if (WEATHER.test(all)) return wan('Rain or a storm: MiniMax H3 ignores weather, so Wan from a start frame.');
  const framing = [shot.camera, shot.cameraMove].map(words).join(' ');
  if (HEIGHT.test(`${framing} ${shot.location || ''} ${shot.action || ''}`)) return wan('A height shot: MiniMax H3 ignores big drops and camera moves, so Wan from a start frame.');
  // #267: Wan keeps what H3 can't honour: an end frame the person gave, a shot that starts on the clip before's real
  // last frame, and "only the frames I give" with no start frame given.
  if (!people.length && shot.end) return wan('Nobody from the cast is in it, and it has an end frame, so Wan between its frames.');
  if (!people.length && shot.continuesFrom) return wan('Nobody from the cast is in it, and it continues the shot before from its real last frame, so Wan.');
  if (!people.length && !shot.start && startsGiven(board)) return wan('Nobody from the cast is in it, and this film uses only the frames you give, so it waits for its start frame (Wan).');
  if (!people.length) return shotPicture(shot, board) ? { model: 'h3', why: 'Nobody from the cast is in it: MiniMax H3 makes it from the shot\'s picture.', auto: true } : wan('Nobody from the cast is in it and there is no picture to start from yet, so Wan between frames.');
  if (!sheets.length) return wan(`${people.map((c) => c.name).join(' and ')} ${people.length > 1 ? 'have' : 'has'} no character sheet yet, so Wan between frames.`);
  const h3 = (why) => ({ model: 'h3', why, auto: true });
  if (CLOSE.test(framing)) return h3('A close-up: MiniMax H3 keeps the face from the sheet.');
  if (INDOOR.test(words(shot.location)) && !OUTDOOR.test(words(shot.location))) return h3('Indoors: MiniMax H3 keeps the people from their sheets.');
  if (CHARACTER.test(`${framing} ${shot.action || ''} ${shot.emotion || ''}`)) return h3('A character shot: MiniMax H3 keeps the face and clothes from the sheet.');
  return wan('Not clearly a character shot, so Wan stays.');
}

// #255: said on the card, in the run log and to the agent, so a fallback is never silent.
/** The line said when a shot asked for H3 but gets Wan (pickShotModel's fallback), or '' when it gets what it asked. */
export function fallbackLine(pick) {
  if (!pick?.fallback) return '';
  return `This shot asked for MiniMax H3, but ${pick.why.replace(/, so Wan between frames\.$|, so MiniMax H3 \(on this PC\) is not used\.$/, '')}: making it with Wan between frames instead.`;
}

/** True when the shot is made from the sheets: no frames, no picture check. */
export const fromSheets = (shot, board) => pickShotModel(shot, board).model === 'h3';

// #257: Studio drew end frames nobody asked for (tiny people in them), and its own picture check then held the shots.
// Which frames Studio draws is now the film's choice (makers.frames), and Wan makes a clip from the start frame alone
// when there is no end frame.
/** The film's frame rule: '' (the start frame, and an end frame only when asked), 'both', or 'given' (draws none). */
export const FRAME_RULES = Object.freeze({
  '': 'Start frames, and an end frame only when the shot says what its last frame shows',
  both: 'Start and end frames for every shot made between frames',
  given: 'Only the frames I give: Studio draws none',
});
export const frameRule = (board) => (['both', 'given'].includes(board?.makers?.frames) ? board.makers.frames : '');
export const startsGiven = (board) => frameRule(board) === 'given';
/**
 * True when the shot gets an end frame: given ones are always used; drawn ones only when asked (the film says both, the
 * shot describes its last frame, or a 3D layout gives the end), never for H3, talking shots or text cards, never with
 * the film on "only the frames I give", and not after the picture check took Studio's own end frame off (frameWarning).
 */
export function endWanted(shot = {}, board = {}) {
  if (isEditOnly(shot) || needsVoice(shot) || fromSheets(shot, board)) return false;
  if (shot.end) return true;
  if (VIDEO_MAKERS[cleanVideoModel(shot.videoModel)]?.online) return false; // #278: an online maker starts from one picture
  if (startsGiven(board) || shot.frameWarning) return false;
  if (shot.route === 'exact' && (shot.layout || []).length >= 2) return true;
  return frameRule(board) === 'both' || !!words(shot.lastFrame);
}
/** How many frames a shot made between frames needs before its video: 2 with an end frame, else 1. */
export const framesNeeded = (shot, board) => (endWanted(shot, board) ? 2 : 1);

/** The pictures H3 gets: each named person's sheet, then the place, at most 9, with a line saying who each one is. */
export function sheetRefs(shot, { cast = [], plate = '', fromPicture = false, outfits = '' } = {}) {
  // #267: nobody from the cast in it: the shot's own picture leads, then the place picture when it is another one.
  if (!named(shot, cast).length) {
    const pictures = [shot.start, plate].filter((f, i, all) => f && all.indexOf(f) === i);
    const roles = pictures.map((f) => (f === shot.start ? 'the shot itself: the place, light, colours and everything in it' : pictureRoleHint(1)));
    return { pictures, roles };
  }
  const people = named(shot, cast).filter((c) => c.image);
  const keep = people.slice(0, plate ? MAX_LOCAL_PICTURES - 1 : MAX_LOCAL_PICTURES);
  const pictures = keep.map((c) => c.image);
  // #287: each person once (lookLine says the look one way), in this scene's clothes: an outfit takes the place of the sheet's.
  const roles = keep.map((c) => {
    const outfit = outfitFor(c.name, outfits);
    const look = c.description || c.subject || c.hair || c.wardrobe ? words(lookLine(c, outfit)) : `${c.name}: face, hair and clothes as in the sheet`;
    return outfit ? `${look.replace(/\.$/, '')}; ${sheetUse(c, outfit)}` : look;
  });
  if (plate) { pictures.push(plate); roles.push(fromPicture ? 'the shot itself: the place, light, framing and where everyone stands' : pictureRoleHint(1)); }
  return { pictures, roles };
}

/** The prompt: a References line naming each picture, then the shot's own words as one shot. */
export function sheetPrompt({ prompt, roles = [], outfit = false }) {
  const text = String(prompt ?? '').replaceAll('//', ' ').split('\n').map(words).filter(Boolean).join('\n');
  if (!text) fail('Write what the shot shows first.');
  const refs = roles.map((role, i) => `<Picture ${i + 1}> is ${words(role).replace(/\.$/, '')}.`).join(' ');
  // #287: with a scene outfit the sheet's clothes must not win, so only faces, hair and the place are held to the pictures.
  const keep = outfit || roles.some((r) => /use it only for .+ face and hair/.test(r)) ? 'Faces, hair and the place stay exactly as in the pictures; clothes are as described for this scene.' : 'Faces, hair, clothes and the place stay exactly as in the pictures.';
  return `References: ${refs} ${keep} Two arms and five fingers each, no extra people, no text.\n${text}`;
}

/** Frames: the longest 17k+5 that fits the shot (5 s when no length is set), at most 107 (tested on 12 GB). */
export const sheetFrames = (seconds) => localFrames(Number(seconds) > 0 ? seconds : 5, 107);

/** Sizes that fit 12 GB: 576x1024 tall, 1024x576 wide. */
export const sheetSize = (shape) => (shape === 'tall' ? { width: 576, height: 1024 } : { width: 1024, height: 576 });

/**
 * The ComfyUI graph (API format) for one take: H3 Ref2VA, Pika lite 4-step LoRA 1.0, CFG 1, euler/simple, shift 12,
 * audio shift 3, 4 steps. pictures are names in ComfyUI's input folder, in the order the prompt names them.
 */
export function sheetGraph({ pictures = [], prompt, width = 1024, height = 576, length = 107, seed = 20261117, prefix = 'flows/sheet-shot', models = SHEET_MODELS }) {
  if (!pictures.length) fail('MiniMax H3 needs at least one picture: a character sheet, the place picture or the shot\'s own picture.');
  if (pictures.length > MAX_LOCAL_PICTURES) fail(`MiniMax H3 takes at most ${MAX_LOCAL_PICTURES} pictures.`);
  if (!Number.isInteger(length) || length < 22 || (length - 5) % 17) fail('H3 lengths are 17k+5 frames (22, 39, 56, 73, 90, 107…).');
  if (width % 32 || height % 32) fail('Width and height must be multiples of 32.');
  if (!words(prompt)) fail('Write what the shot shows first.');
  const graph = {
    base: { class_type: 'UNETLoader', inputs: { unet_name: models.base, weight_dtype: 'default' } },
    lora: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['base', 0], lora_name: models.lora, strength_model: 1 } },
    shift: { class_type: 'MiniMaxH3SigmaShift', inputs: { model: ['lora', 0], shift_video: 12, shift_audio: 3 } },
    clip: { class_type: 'CLIPLoader', inputs: { clip_name: models.textEncoder, type: 'minimax', device: 'default' } },
    vae: { class_type: 'VAELoader', inputs: { vae_name: models.videoVae } },
    audioVae: { class_type: 'VAELoader', inputs: { vae_name: models.audioVae } },
    refs: { class_type: 'MiniMaxH3ReferenceToVideo', inputs: { clip: ['clip', 0], vae: ['vae', 0], audio_vae: ['audioVae', 0],
      prompt: String(prompt).trim(), width, height, length, ref_image_size: 'match' } },
    guider: { class_type: 'BasicGuider', inputs: { model: ['shift', 0], conditioning: ['refs', 0] } }, // cfg 1, no negative
    noise: { class_type: 'RandomNoise', inputs: { noise_seed: seed } },
    sampler: { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    sigmas: { class_type: 'BasicScheduler', inputs: { model: ['shift', 0], scheduler: 'simple', steps: 4, denoise: 1 } },
    sample: { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['noise', 0], guider: ['guider', 0], sampler: ['sampler', 0],
      sigmas: ['sigmas', 0], latent_image: ['refs', 1] } },
    decode: { class_type: 'VAEDecode', inputs: { samples: ['sample', 0], vae: ['vae', 0] } },
    decodeAudio: { class_type: 'VAEDecodeAudio', inputs: { samples: ['sample', 0], vae: ['audioVae', 0] } },
    video: { class_type: 'CreateVideo', inputs: { images: ['decode', 0], audio: ['decodeAudio', 0], fps: SHEET_FPS } },
    save: { class_type: 'SaveVideo', inputs: { video: ['video', 0], filename_prefix: prefix, format: 'mp4', codec: 'h264' } },
  };
  pictures.forEach((name, i) => {
    graph[`picture${i + 1}`] = { class_type: 'LoadImage', inputs: { image: name } };
    graph.refs.inputs[`ref_images.ref_image_${i}`] = [`picture${i + 1}`, 0]; // <Picture i+1> in the prompt
  });
  return graph;
}

/** Build an exact first-frame FL2VA, Native HD pi-H3 1.5, or reference-guided Ref2VA graph for an H3 shot. */
export function shotH3Graph({
  h3Mode = 'ref2va',
  firstFrame = '',
  lastFrame = '',
  pictures = [],
  prompt,
  width,
  height,
  length,
  seed = 20261117,
  prefix = 'flows/sheet-shot',
  models,
  adapter,
} = {}) {
  const mode = cleanH3Mode(h3Mode);
  if (isPiH3Mode(mode)) {
    return buildPiH3HdGraph({
      firstFrame: firstFrame || pictures[0] || '',
      lastFrame,
      prompt,
      width: width ?? 1280,
      height: height ?? 736,
      length: length ?? 124,
      seed,
      prefix,
      ...(models ? { models } : {}),
      ...(adapter ? { adapter } : {}),
    });
  }
  if (mode === 'fl2va') {
    return buildFl2vaGraph({
      firstFrame: firstFrame || pictures[0] || '',
      lastFrame,
      prompt,
      width: width ?? 1024,
      height: height ?? 576,
      length: length ?? 107,
      seed,
      prefix,
      ...(models ? { models } : {}),
    });
  }
  return sheetGraph({
    pictures,
    prompt,
    width: width ?? 1024,
    height: height ?? 576,
    length: length ?? 107,
    seed,
    prefix,
    ...(models ? { models } : {}),
  });
}
export { buildPiH3HdGraph, fl2vaFrames, fl2vaSize, pih3Size, PIH3_ADAPTER, PIH3_CINEMA_FILTER };

/**
 * From a USB hard drive the H3 base never got past step 1; from NVMe it took 60 s (15 Nov 2026). bus is Windows' BusType
 * for the drive the base sits on (Get-Disk). Returns '' when the drive is fine or not known.
 */
export function slowDriveWarning({ bus, drive } = {}) {
  if (!/^(usb|sd|mmc)$/i.test(String(bus || ''))) return '';
  return `The MiniMax H3 model is on ${drive || 'a'} ${String(bus).toUpperCase() === 'USB' ? 'USB' : 'memory card'} drive. From a slow drive it can stop at the first step: move it to an internal drive (NVMe or SSD) and point ComfyUI at it.`;
}

// ---- #53 part 1: one method per shot, with its reason, and suggestions that are never made by themselves. ----

/** What each method is called on the card and in What Auto picks. */
export const SHOT_METHODS = Object.freeze({
  text: { label: 'In the edit' },
  talk: { label: 'Voice, then lip sync (InfiniteTalk)' },
  'talk-h3': { label: 'Voice first, then MiniMax H3 (any number of people)' },
  'talk-waits': { label: 'Talking, waits for you' },
  h3: { label: 'From the pictures (MiniMax H3)' },
  wan: { label: 'Between frames (Wan)' },
  exact: { label: 'Exact motion from the 3D layout (Wan)' },
});

/**
 * A talking shot goes the H3 way (any number of faces; the mouths move around the words) when the person chose it, or
 * by itself when the film has H3 on and three or more people are in it, which lip sync can't do. With H3 off, such a
 * shot waits for the person, as before.
 */
export function talkH3For(shot = {}, board = {}) {
  if (!needsVoice(shot) || isEditOnly(shot)) return false;
  if (String(shot.talkRoute || '') === 'h3') return true;
  return h3On(board) && named(shot, board.cast).length > 2;
}

// Several people touching, fast action and crowds: the weakest shots for every local route (KB complex-shots-which-route.md).
const COMPLEX = /\b(fight\w*|punch\w*|kick\w*|wrestl\w*|grappl\w*|brawl\w*|struggl\w*|tackl\w*|scuffl\w*|grab(s|bed|bing)? (him|her|them)|drag(s|ged|ging)? \w+ (out|away|off)|crowds?\b|mob\b|stampede|battle\w*|surg(e|es|ing) (toward|towards|forward)|melee|duel\w*)/i;
const isPart = (shot) => /\(part \d+\)\s*$/i.test(String(shot.title || ''));

/** Which method makes the shot, why, and suggestions (split, paid) that only the person can act on. */
export function shotMethod(shot = {}, board = {}) {
  if (isEditOnly(shot)) return { method: 'text', why: 'Text card: made in the edit.', suggest: [] };
  if (needsVoice(shot)) {
    const faces = named(shot, board.cast).length;
    if (talkH3For(shot, board)) {
      return { method: 'talk-h3', suggest: [], why: String(shot.talkRoute || '') === 'h3' ? 'You chose the H3 way for this talking shot: any number of faces, the mouths move around the words.'
        : `${faces} people are in it, more than two faces for lip sync, so MiniMax H3 with the voice as a guide: the mouths move around the words.` };
    }
    if (faces > 2) return { method: 'talk-waits', suggest: [], why: `${faces} people are in it, and lip sync does up to two faces. Switch MiniMax H3 on under Made with, make it the H3 way on its card, or list only the two who are seen.` };
    return { method: 'talk', suggest: [], why: faces === 2 ? 'Talking: a voice, then real lip sync for the two faces.' : 'Talking: a voice, then real lip sync.' };
  }
  const pick = pickShotModel(shot, board);
  const method = pick.model === 'wan' && shot.route === 'exact' ? 'exact' : pick.model;
  const out = { method, why: `${pick.auto ? 'Auto: ' : ''}${pick.why}`, suggest: [], ...(pick.problem ? { problem: pick.problem } : {}) };
  const text = [shot.action, shot.videoPrompt, shot.brief].map(words).join(' ');
  if (COMPLEX.test(text)) {
    const seconds = Number(shot.duration) || 5;
    if (seconds > 3 && !isPart(shot) && splitPlan(shot)) out.suggest.push({ kind: 'split', why: 'Fights, contact and crowds come out better as 2 or 3 shorter shots, one move each.' });
    const model = onlineModel('seedance-2.5-reference');
    if (model) {
      const length = onlineSeconds(model, seconds);
      out.suggest.push({ kind: 'paid', model: model.id, why: `A paid model can do this kind of shot better: ${model.name} from the 3D preview (3D Studio > Render > Make with an online model), about ${dollars(onlinePrice(model, { seconds: length }))} for ${length} s at 480p. Used only if you choose it there.` });
    }
  }
  return out;
}

/** What part 2 copies from the card: who, where, the camera, and choices made by hand (model, route, layout, rules). */
const SPLIT_KEEPS = ['characters', 'location', 'camera', 'cameraMove', 'lighting', 'emotion', 'setting', 'brief', 'videoModel', 'neverShow', 'physics', 'route', 'layout', 'speedCurve', 'cameraPathMode', 'cameraRoll', 'cameraFollow', 'cameraShake'];
const BEAT = /(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*s\s*:/g;
const num = (n) => String(Math.round(n * 10) / 10);
const sentences = (text) => (words(text).match(/[^.!?]+[.!?]+|[^.!?]+$/g) || []).map((x) => x.trim()).filter(Boolean);

/**
 * One shot as two shorter ones. With timed beats ("0-2s: … 2-4s: …") the first half of the beats stays and the rest
 * moves to part 2, with its times from 0 and the line before the beats kept on both. Without them, the action's
 * sentences are shared out. The second part copies who, where and the camera.
 */
export function splitPlan(shot = {}) {
  const total = Number(shot.duration) || 5;
  const title = words(shot.title).replace(/\s*\(part \d+\)\s*$/i, '') || 'Shot';
  const prompt = String(shot.videoPrompt || '');
  const beats = [...prompt.matchAll(BEAT)].map((m) => ({ at: m.index, from: Number(m[1]), to: Number(m[2]), head: m[0] }));
  // Part 2 keeps who, where, the camera and anything the person set by hand on the card.
  const keep = Object.fromEntries(SPLIT_KEEPS.filter((k) => shot[k] !== undefined && shot[k] !== '').map((k) => [k, structuredClone(shot[k])]));
  const k = Math.ceil(beats.length / 2);
  const cut = beats.length >= 2 ? beats[k].from : 0;
  // Timed beats are used only when the cut falls inside the shot; otherwise the times are wrong and the sentences decide.
  if (beats.length >= 2 && cut > 0 && cut < total) {
    const lead = prompt.slice(0, beats[0].at).trim();
    const texts = beats.map((b, i) => prompt.slice(b.at + b.head.length, beats[i + 1]?.at ?? prompt.length).trim());
    const join = (from, to, shift) => [lead, ...beats.slice(from, to).map((b, i) => `${num(b.from - shift)}-${num(b.to - shift)}s: ${texts[from + i]}`)].filter(Boolean).join(' ');
    return {
      first: { title: `${title} (part 1)`, duration: cut, videoPrompt: join(0, k, 0), action: texts.slice(0, k).join(' ') },
      second: { ...keep, title: `${title} (part 2)`, duration: Math.max(1, Math.round((total - cut) * 10) / 10), videoPrompt: join(k, beats.length, cut), action: texts.slice(k).join(' ') },
    };
  }
  // No usable beats: the action's sentences are shared out. One sentence can't be split, so no split is offered.
  const parts = sentences(shot.action);
  if (parts.length < 2) return null;
  const half = Math.ceil(parts.length / 2);
  const first = Math.ceil(total / 2);
  // The old video prompt describes the whole action, so both parts drop it and are written again from their own action.
  return {
    first: { title: `${title} (part 1)`, duration: first, action: parts.slice(0, half).join(' '), videoPrompt: '' },
    second: { ...keep, title: `${title} (part 2)`, duration: Math.max(1, total - first), action: parts.slice(half).join(' '), videoPrompt: '' },
  };
}
