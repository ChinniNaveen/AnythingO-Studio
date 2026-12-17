// One profile for every model a film can use: what it can do, what it costs, and when that price was last read. Three
// things read this list: the prices people see, the cost of a scene before a run, and Auto, which picks a model per step.
// The prices and limits of online models live in the plugin list (src/plugin-catalog.json `profiles`), which is signed and
// refreshed from our storage, so a company's price change reaches people without a new Studio (#233). The list that comes
// with the app is the fallback. Change a price only after reading the provider's own page, and change its `checked` date
// with it. A price nobody could confirm stays null, so the app says "price not confirmed" and never adds up a guess.
import catalog from './plugin-catalog.json' with { type: 'json' };
import { JOB_MINUTES, namedInShot } from './film-run.mjs';
import { needsVoice } from './shot-prompt.mjs';
import { isEditOnly } from './edit-only.mjs';
import { VIDEO_MAKERS, cleanVideoModel, framesNeeded, fromSheets, shotMethod, startsGiven, talkH3For } from './shot-model.mjs';

export const TRIES_PER_KEPT_SHOT = 4; // From the improvement list: online runs keep about one try in four.
const ONLINE_CLIP_SECONDS = 5; // The online video job is always 5 seconds, so a clip's price doesn't follow the shot's length.
const LOWEST_SHARE = 0.2;
export const PRICE_STALE_DAYS = 60; // A price read longer ago than this says it may have changed.

const free = { usd: 0, per: 'free', text: 'Free, uses your PC', checked: catalog.updated, source: '' };
const unconfirmed = () => ({ usd: null, per: '', text: 'Price not confirmed', checked: catalog.updated, source: '', note: '' });

// The form of one list entry. The same rules are in electron/plugin-catalog.cjs (`priceOk`, `profileEntryOk`), which
// refuses a whole list with a bad entry; a test keeps the two the same. Here a bad entry is only left out.
const PRICE_PER = ['image', 'clip', 'second', 'tokens', 'characters', ''];
const COUNTED_PER = ['image', 'clip', 'second']; // the kinds Studio can add up, so only these carry an amount
const isDate = (text) => typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;
const isHttps = (text) => { try { const url = new URL(text); return typeof text === 'string' && text.length <= 300 && url.protocol === 'https:' && !url.username && !url.password; } catch { return false; } };
const isAmount = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0.001 && value <= 1000;
// The words must name the amount that is counted, so a list can't show one price and count another.
const namesAmount = (text, usd) => Number(/[$₹€£]\s?(\d+(?:\.\d+)?)/.exec(text)?.[1]) === usd; // the first amount with a money sign
const plainText = (value, most) => typeof value === 'string' && value.length <= most && !/[\u0000-\u001f\u007f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/.test(value); // no control, hidden or direction-changing characters
/** True for a price in the right form. An online model is never free: an amount is above zero, or null when not confirmed. */
export function priceOk(price) {
  if (!price || typeof price !== 'object' || Array.isArray(price)) return false;
  if (!PRICE_PER.includes(price.per)) return false;
  if (price.usd !== null && !(isAmount(price.usd) && COUNTED_PER.includes(price.per))) return false;
  if (price.usd === null && COUNTED_PER.includes(price.per)) return false;
  if (!plainText(price.text, 120) || !price.text.trim()) return false;
  if (price.usd !== null && !namesAmount(price.text, price.usd)) return false;
  if (!isDate(price.checked) || price.checked < '2026-01-01') return false;
  if (!isHttps(price.source)) return false;
  if (price.note !== undefined && !plainText(price.note, 200)) return false;
  if (price.realUsd !== undefined && !isAmount(price.realUsd)) return false;
  return true;
}
const wholeOrNull = (value, most) => value === null || (Number.isInteger(value) && value >= 0 && value <= most);
/** True for one model's entry in the list: its price and its limits. */
export function profileEntryOk(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !priceOk(entry.price)) return false;
  if (!wholeOrNull(entry.references, 20) || !wholeOrNull(entry.promptLimit, 100000)) return false;
  if (entry.endFrame !== null && typeof entry.endFrame !== 'boolean') return false;
  if (entry.longestClip !== null && !(typeof entry.longestClip === 'number' && entry.longestClip >= 1 && entry.longestClip <= 3600)) return false;
  return true;
}
/** A copy with only the fields Studio reads, so nothing else in a list reaches a screen. */
const plainEntry = (entry) => ({
  price: { usd: entry.price.usd, per: entry.price.per, text: entry.price.text.trim(), checked: entry.price.checked, source: entry.price.source, note: entry.price.note || '', ...(entry.price.realUsd === undefined ? {} : { realUsd: entry.price.realUsd }) },
  references: entry.references, endFrame: entry.endFrame, longestClip: entry.longestClip, promptLimit: entry.promptLimit,
});
const entryOf = (list, id) => (list && typeof list === 'object' && !Array.isArray(list) && Object.hasOwn(list, id) && profileEntryOk(list[id]) ? plainEntry(list[id]) : null);
const NO_ENTRY = () => ({ price: unconfirmed(), references: null, endFrame: null, longestClip: null, promptLimit: null });
/** An online model: what it is stays in the app; its price and limits come from the list. */
const online = (profile) => ({ ...profile, where: 'Online', ...(entryOf(catalog.profiles, profile.id) || NO_ENTRY()) });

// steps: the jobs a model can do, named as in electron/film-jobs.mjs. runs: true only when Studio can really send it work
// today. A profile's limits are null where nobody has checked, which isn't the same as "no".
// runs: 'account' goes through AnythingO Studio's online jobs; runs: 'key' uses the person's own key from Plugins (fal, 0.6.92).
export const MODEL_PROFILES = [
  { id: 'local-qwen-2512', name: 'Qwen-Image 2512 with Edit 2511', where: 'This PC', makes: 'image', maker: 'local-qwen-2512', steps: ['picture'], runs: true, references: 3, endFrame: null, longestClip: null, promptLimit: null, negative: true, sound: false, seed: true, licence: 'Apache 2.0, usable commercially', price: free },
  { id: 'local-qwen', name: 'Qwen-Image 2.1', where: 'This PC', makes: 'image', maker: 'local-qwen', steps: ['picture'], runs: true, references: null, endFrame: null, longestClip: null, promptLimit: null, negative: true, sound: false, seed: true, licence: 'Personal use only, not for films you sell', price: free },
  { id: 'local-qwen-edit', name: 'Qwen-Image Edit 2511', where: 'This PC', makes: 'image', maker: 'local-qwen', steps: ['edit'], runs: true, references: null, endFrame: null, longestClip: null, promptLimit: null, negative: true, sound: false, seed: true, licence: 'Apache 2.0', price: free },
  { id: 'local-wan', name: 'Wan 2.2', where: 'This PC', makes: 'video', maker: 'local-wan', steps: ['video'], runs: true, references: 0, endFrame: true, longestClip: 5, promptLimit: null, negative: true, sound: false, seed: true, licence: 'Apache 2.0 for the main files', price: free },
  { id: 'local-infinitetalk', name: 'InfiniteTalk', where: 'This PC', makes: 'video', maker: 'local-wan', steps: ['talk'], runs: true, references: 0, endFrame: false, longestClip: null, promptLimit: null, negative: true, sound: true, seed: true, licence: 'Not checked for all its files', price: free },
  { id: 'local-voxcpm', name: 'VoxCPM2', where: 'This PC', makes: 'audio', steps: ['design'], runs: true, licence: 'Not checked', price: free },
  { id: 'local-indextts', name: 'IndexTTS2', where: 'This PC', makes: 'audio', steps: ['speak'], runs: true, licence: 'Not checked', price: free },
  { id: 'local-ace-step', name: 'ACE-Step 1.5 Turbo', where: 'This PC', makes: 'audio', steps: ['music'], runs: true, longestClip: 240, licence: 'MIT, music usable commercially (model card, read 6 Nov 2026)', price: free },
  { id: 'local-ollama', name: 'Ollama writer', where: 'This PC', makes: 'text', steps: ['writer'], runs: true, licence: 'Depends on the model', price: free },

  online({ id: 'flows-online-image', name: 'Nano Banana 2.1 through your account', makes: 'image', maker: 'flows-online', steps: ['picture', 'edit'], runs: 'account', negative: false, sound: false, seed: null, licence: 'Provider terms' }),
  online({ id: 'flows-online-video', name: 'Wan 3.0 through your account', makes: 'video', maker: 'flows-online', steps: ['video'], runs: 'account', negative: false, sound: false, seed: null, licence: 'Provider terms' }),

  online({ id: 'fal-nano-banana-21', name: 'Nano Banana 2.1 on fal', makes: 'image', maker: 'fal-nano-banana-21', provider: 'fal', steps: ['picture', 'edit'], runs: 'key', negative: false, sound: false, seed: null, licence: 'Provider terms' }),
  online({ id: 'fal-nano-banana-pro', name: 'Nano Banana Pro on fal', makes: 'image', maker: 'fal-nano-banana-pro', provider: 'fal', steps: ['picture', 'edit'], runs: 'key', negative: false, sound: false, seed: null, licence: 'Provider terms' }),
  online({ id: 'openai-image', name: 'OpenAI images', makes: 'image', maker: 'openai-image', provider: 'openai', steps: ['picture'], runs: false, licence: 'Provider terms' }),
  online({ id: 'fal-wan3', name: 'Wan 3.0 on fal', makes: 'video', maker: 'fal-wan3', provider: 'fal', steps: ['video'], runs: 'key', negative: false, sound: false, seed: null, licence: 'Provider terms' }),
  online({ id: 'fal-wan3-ref', name: 'Wan 3.0 from reference pictures on fal', makes: 'video', provider: 'fal', steps: ['video'], runs: false, licence: 'Provider terms' }),
  online({ id: 'seedance', name: 'Seedance on BytePlus', makes: 'video', maker: 'seedance', provider: 'seedance', steps: ['video'], runs: false, licence: 'Provider terms' }),
  online({ id: 'replicate', name: 'Replicate', makes: 'video', maker: 'replicate', provider: 'replicate', steps: ['video'], runs: false, licence: 'Depends on the model' }),

  online({ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', makes: 'text', provider: 'claude', steps: ['writer'], runs: false, licence: 'Provider terms' }),
  online({ id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', makes: 'text', provider: 'gemini', steps: ['writer'], runs: false, licence: 'Provider terms' }),
  online({ id: 'gpt-4o-mini', name: 'GPT-4o mini', makes: 'text', provider: 'openai', steps: ['writer'], runs: false, licence: 'Provider terms' }),
  online({ id: 'sarvam-105b', name: 'Sarvam 105B', makes: 'text', provider: 'sarvam', steps: ['writer'], runs: false, licence: 'Provider terms' }),
  online({ id: 'sarvam-bulbul-v3', name: 'Sarvam Bulbul v3', makes: 'audio', provider: 'sarvam', steps: ['speak'], runs: false, licence: 'Provider terms' }),
  online({ id: 'elevenlabs-multilingual-v2', name: 'ElevenLabs Multilingual v2', makes: 'audio', provider: 'elevenlabs', steps: ['speak'], runs: false, licence: 'Provider terms' }),
];

// What came with the app, kept so a later list can be taken away again.
const BUILT_IN = Object.fromEntries(MODEL_PROFILES.filter((p) => p.where === 'Online').map((p) => [p.id, plainEntry(p)]));
/**
 * Takes prices and limits from the list in use (its `profiles`). Only online models the app already knows are touched, one
 * by one: an entry in the wrong form, dated in the future, or read before the app's own, is left out and the app's own value stays; so is a price under a fifth of the app's own. A list
 * can't make an online model free, change what a model is, or touch a model on this PC. Returns the ids taken from the list.
 */
export function applyProfiles(listed, now = Date.now()) {
  const taken = []; const tomorrow = new Date(now + 86400000).toISOString().slice(0, 10);
  for (const profile of MODEL_PROFILES) {
    if (profile.where !== 'Online') continue;
    const own = BUILT_IN[profile.id];
    const entry = entryOf(listed, profile.id);
    // A date still to come would hide "may have changed" for ever. A price under a fifth of the app's own is more likely a
    // mistake than a sale, and it would let the spending limit count almost nothing, so that needs a new Studio.
    const fits = entry && entry.price.checked >= own.price.checked && entry.price.checked <= tomorrow
      && !(typeof own.price.usd === 'number' && typeof entry.price.usd === 'number' && entry.price.usd < own.price.usd * LOWEST_SHARE);
    const use = fits ? entry : own;
    Object.assign(profile, { ...use, price: { ...use.price } });
    if (use === entry) taken.push(profile.id);
  }
  return taken;
}

export const profileOf = (id) => MODEL_PROFILES.find((p) => p.id === id) || null;

/** The profile behind a "Made with" choice. A maker can stand for more than one local model, and these give the first. */
export function makerProfile(kind, maker) {
  return MODEL_PROFILES.find((p) => p.makes === kind && maker && p.maker === maker) || MODEL_PROFILES.find((p) => p.makes === kind && p.maker) || null;
}

/** "17 Nov", or "17 Nov 2026" once the year has changed. */
export function checkedText(date, now = Date.now()) {
  const when = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(when.getTime())) return '';
  const day = `${when.getUTCDate()} ${when.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`;
  return when.getUTCFullYear() === new Date(now).getUTCFullYear() ? day : `${day} ${when.getUTCFullYear()}`;
}
/** True when a price was read more than PRICE_STALE_DAYS days ago. */
export const priceStale = (price, now = Date.now()) => !!price?.checked && now - Date.parse(`${price.checked}T00:00:00Z`) > PRICE_STALE_DAYS * 86400000;
/** True when there is a price to date: not free, and confirmed. */
export const pricePaid = (price) => !!price && price.usd !== 0 && (price.usd !== null || price.per === 'tokens' || price.per === 'characters');
/** The price in words, always with the day it was read: "$0.10 a second at 720p, checked 17 Nov". After 60 days it adds "may have changed". */
export function priceText(profile, now = Date.now()) {
  const price = profile?.price;
  if (!price?.text) return 'Price not confirmed';
  if (!pricePaid(price)) return price.text;
  return `${price.text}, checked ${checkedText(price.checked, now)}${priceStale(price, now) ? ', may have changed' : ''}`;
}
/** What one request of this model is counted as, for the spending limit and for totals: one picture, or one 5-second clip. null when not confirmed. */
export function jobUsd(profile) {
  const price = profile?.price;
  if (!price || typeof price.usd !== 'number') return null;
  return price.per === 'second' ? Number((price.usd * ONLINE_CLIP_SECONDS).toFixed(6)) : price.usd;
}
/** The rows of "What it costs" on a plugin's page: every model of that company with its price, the day it was read and the company's price page. */
export function pluginPrices(providerId, now = Date.now()) {
  return MODEL_PROFILES.filter((p) => p.where === 'Online' && p.provider && p.provider === providerId)
    .map((p) => ({ id: p.id, name: p.name, text: p.price.text, note: p.price.note || '', checked: checkedText(p.price.checked, now), confirmed: pricePaid(p.price), stale: pricePaid(p.price) && priceStale(p.price, now), source: p.price.source }));
}

export const usdText = (usd) => (usd >= 0.1 ? `$${usd.toFixed(2)}` : `$${usd.toFixed(3)}`);

const frameCount = (shot) => [shot.start, ...(shot.between || []), shot.end].filter(Boolean).length;
const leftShots = (board, scene) => (board.shots || []).filter((s) => !isEditOnly(s) && !s.picked && (scene == null || String(s.scene) === String(scene)));

/** What is left to make: counts only, whatever makes it. */
export function workLeft(board, { scene } = {}) {
  const shots = leftShots(board, scene);
  const work = { shots: shots.length, firstFrames: 0, laterFrames: 0, sheets: 0, voices: 0, clips: 0, talks: 0 };
  if (scene == null) work.sheets += (board.cast || []).filter((c) => !c.image).length;
  work.sheets += (board.scenes || []).filter((s) => (scene == null || String(s.scene) === String(scene)) && !s.pictures?.length).length;
  for (const shot of shots) {
    if (fromSheets(shot, board)) { // #187: free on this PC, no frames (#278: Like my picture needs its start frame first)
      work.h3 = (work.h3 || 0) + 1;
      if (cleanVideoModel(shot.videoModel) === 'h3-picture' && !frameCount(shot) && !startsGiven(board)) work.firstFrames += 1;
      continue;
    }
    const talking = needsVoice(shot);
    const have = frameCount(shot);
    if (!have && !startsGiven(board)) work.firstFrames += 1;
    if (!talking && have < 2 && framesNeeded(shot, board) > 1) work.laterFrames += 1; // #257: an end frame only when asked
    if (talking) {
      work.talks += 1;
      if (shot.lines?.length && !shot.audio?.length) work.voices += 1;
    } else {
      const clips = Math.max(1, Math.ceil((Number(shot.duration) || ONLINE_CLIP_SECONDS) / ONLINE_CLIP_SECONDS));
      // #278: a shot's own pick (online, or Wan on this PC while the film is online) is priced on its own maker.
      const own = cleanVideoModel(shot.videoModel);
      if (VIDEO_MAKERS[own]?.online || own === 'wan') { work.own = work.own || {}; work.own[own] = (work.own[own] || 0) + clips; } else work.clips += clips;
    }
  }
  return work;
}

// Totals use jobUsd, the same amount held against the spending limit for each request, so the two always agree.
const pictureCost = (profile, pictures) => (jobUsd(profile) === null ? null : jobUsd(profile) * pictures);
const videoCost = (profile, work) => (jobUsd(profile) === null ? null : jobUsd(profile) * work.clips);

/**
 * The cost of what's left, before a run: shots × takes × seconds × price, at about four tries per kept shot.
 * makers: the film's "Made with" choices. { usd: one try each, likely: with retries, unknown: [names], minutes: PC time,
 * paid: spends money, lines: plain words }. Lip sync and voices are always made on this PC.
 */
export function estimateCost(board, makers = {}, { scene, tries = TRIES_PER_KEPT_SHOT, takes = 1, picks } = {}) {
  const work = workLeft(board, { scene });
  const chosen = (kind, step) => {
    if (picks?.[step]) return profileOf(picks[step].id);
    const maker = makers[kind];
    if (maker === 'auto') return makerProfile(kind, undefined);
    if (maker === 'flows-online') return profileOf(kind === 'image' ? 'flows-online-image' : 'flows-online-video');
    return makerProfile(kind, maker);
  };
  const image = chosen('image', 'picture');
  const video = chosen('video', 'video');
  const lines = []; const unknown = []; const dates = [];
  let usd = 0; let minutes = 0;
  const pictures = work.firstFrames + work.laterFrames + work.sheets;
  const add = (profile, amount, text, localMinutes, clips = work.clips) => {
    if (!amount) return;
    if (profile.price.usd === 0) { minutes += localMinutes; lines.push(`${text}: free on this PC`); return; }
    const money = profile.makes === 'image' ? pictureCost(profile, amount) : videoCost(profile, { clips });
    if (money === null) { unknown.push(profile.name); lines.push(`${text}: ${profile.name}, price not confirmed`); return; }
    usd += money; dates.push(profile.price.checked);
    lines.push(`${text}: ${profile.name}, ${usdText(money)} a try`);
  };
  add(image, pictures, `${pictures} ${pictures === 1 ? 'picture' : 'pictures'}`, work.firstFrames * JOB_MINUTES.frames + work.laterFrames * JOB_MINUTES.frame + work.sheets * JOB_MINUTES.frames);
  add(video, work.clips, `${work.clips} ${work.clips === 1 ? 'clip' : 'clips'}`, work.clips * JOB_MINUTES.shot);
  for (const [id, clips] of Object.entries(work.own || {})) {
    const profile = id === 'wan' ? makerProfile('video', 'local-wan') : makerProfile('video', id);
    add(profile, clips, `${clips} ${clips === 1 ? 'clip' : 'clips'} the shots chose themselves`, clips * JOB_MINUTES.shot, clips);
  }
  if (work.voices) { minutes += work.voices * JOB_MINUTES.voice; lines.push(`${work.voices} ${work.voices === 1 ? 'voice' : 'voices'}: free on this PC`); }
  if (work.h3) { minutes += work.h3 * JOB_MINUTES.sheet; lines.push(`${work.h3} ${work.h3 === 1 ? 'shot' : 'shots'} from the sheets with MiniMax H3: free on this PC`); }
  if (work.talks) { minutes += work.talks * JOB_MINUTES.talk; lines.push(`${work.talks} talking ${work.talks === 1 ? 'clip' : 'clips'}: free on this PC`); }
  const oneTry = usd * takes;
  return { work, usd: oneTry, likely: oneTry * tries, tries, takes, unknown: [...new Set(unknown)], minutes, paid: usd > 0 || unknown.length > 0, checked: dates.sort()[0] || '', lines };
}

/** One line for the Storyboard. */
export function costSentence(estimate, now = Date.now()) {
  if (!estimate.work.shots && !estimate.work.sheets) return 'Nothing left to make.';
  const hours = estimate.minutes ? ` It also takes about ${estimate.minutes < 90 ? `${Math.max(1, Math.round(estimate.minutes))} minutes` : `${Math.round(estimate.minutes / 30) / 2} hours`} of your PC.` : '';
  // The oldest reading among the prices used, so the date never flatters.
  const dated = estimate.checked ? `Prices checked ${checkedText(estimate.checked, now)}${priceStale(estimate, now) ? ', so they may have changed' : ''}.` : '';
  if (estimate.unknown.length) return `Can't total this: the price of ${estimate.unknown.join(' and ')} isn't confirmed.${hours}`;
  if (!estimate.paid) return `Free, made on this PC.${hours}`;
  return `About ${usdText(estimate.likely)} at ${estimate.tries} tries per kept shot (${usdText(estimate.usd)} if every try works).${hours} ${dated}`.trim();
}

/** The plan finder: the same work priced on every picture and video model, cheapest first, with unconfirmed prices last. */
export function comparePlans(board, { scene, tries = TRIES_PER_KEPT_SHOT, takes = 1 } = {}) {
  const work = workLeft(board, { scene });
  const pictures = work.firstFrames + work.laterFrames + work.sheets;
  const row = (profile, oneTry) => ({ id: profile.id, name: profile.name, where: profile.where, connected: !!profile.runs, text: priceText(profile), note: profile.price.note || '', usd: oneTry === null ? null : oneTry * takes, likely: oneTry === null ? null : oneTry * takes * tries, realLikely: profile.price.realUsd === undefined || oneTry === null ? null : (oneTry / profile.price.usd) * profile.price.realUsd * takes * tries });
  const sort = (rows) => rows.sort((a, b) => (a.likely ?? Infinity) - (b.likely ?? Infinity));
  const models = (kind, step) => MODEL_PROFILES.filter((p) => p.makes === kind && p.steps.includes(step) && (p.maker || p.runs));
  return {
    work, pictures, clips: work.clips, tries,
    image: sort(models('image', 'picture').map((p) => row(p, p.price.usd === null ? null : p.price.usd * pictures))),
    video: sort(models('video', 'video').map((p) => row(p, videoCost(p, work)))),
  };
}

/** Which route each shot left takes, and why, so Auto's choice can be seen shot by shot. */
export function shotRoutes(board, { scene } = {}) {
  const groups = { sheet: [], video: [], talk: [], 'talk-h3': [], person: [] };
  const why = {}; const split = [];
  for (const shot of leftShots(board, scene)) {
    const method = shotMethod(shot, board); // #53: each shot's own reason, shown when pointing at its number
    why[shot.number] = method.why.replace(/^Auto: /, '');
    if (method.suggest.some((s) => s.kind === 'split')) split.push(shot.number);
    if (fromSheets(shot, board)) groups.sheet.push(shot.number); // #187
    else if (!needsVoice(shot)) groups.video.push(shot.number);
    else if (talkH3For(shot, board)) groups['talk-h3'].push(shot.number); // #53
    else if (namedInShot(shot, board.cast).length > 2) groups.person.push(shot.number);
    else groups.talk.push(shot.number);
  }
  return [
    { route: 'sheet', label: 'A character shot, so made from the character sheets', model: 'MiniMax H3', shots: groups.sheet },
    { route: 'video', label: 'No talking, so a video between its frames', model: 'Wan 2.2', shots: groups.video },
    { route: 'talk', label: 'Talking, so a voice then lip sync', model: 'InfiniteTalk', shots: groups.talk },
    { route: 'talk-h3', label: 'Talking: a voice first, then MiniMax H3', model: 'MiniMax H3', shots: groups['talk-h3'] },
    { route: 'person', label: 'More than two people talking, so it needs you', model: '', shots: groups.person },
    { route: 'split', label: 'Fights, contact or crowds that would come out better split into shorter shots (on their cards)', model: '', shots: split },
  ].filter((group) => group.shots.length).map((group) => ({ ...group, why: Object.fromEntries(group.shots.map((n) => [n, why[n]])) }));
}

const AUTO_STEPS = [['picture', 'First frames, characters and places'], ['edit', 'Later frames'], ['video', 'Videos between frames'], ['talk', 'Lip sync'], ['design', 'Creating each voice'], ['speak', 'Speaking the lines']];

/**
 * Auto: for one step, the cheapest model that can do it and is ready. Free models come first, so money is only spent when
 * nothing free can do the step and the person has allowed it.
 * state: { jobs: { picture: 'ready' | 'missing' | 'unknown', ... }, account: bool, allowPaid: bool }
 */
export function autoPick(step, { jobs = {}, account = false, allowPaid = false } = {}) {
  const can = MODEL_PROFILES.filter((p) => p.steps.includes(step) && p.runs);
  const local = can.find((p) => p.where === 'This PC');
  if (local && jobs[step] !== 'missing' && jobs[step] !== 'wontfit') return { step, id: local.id, name: local.name, paid: false, why: jobs[step] === 'ready' ? 'Free on this PC, and ready.' : 'Free on this PC. Not checked yet, so it could still turn out to be missing.' };
  const online = can.filter((p) => p.runs === 'account').sort((a, b) => (a.price.usd ?? Infinity) - (b.price.usd ?? Infinity))[0];
  const gone = !local ? 'Nothing on this PC can do this' : jobs[step] === 'wontfit' ? `${local.name} can't be made on this computer` : `${local.name} is missing on this PC`;
  if (!online) return { step, id: '', name: '', paid: false, why: `${gone}, and nothing online can do it.` };
  if (!account) return { step, id: '', name: '', paid: false, why: `${gone}. Online making needs your account, which isn't open.` };
  if (!allowPaid) return { step, id: '', name: '', paid: false, why: `${gone}. ${online.name} could do it for ${priceText(online)}, if you allow Auto to spend.` };
  return { step, id: online.id, name: online.name, paid: true, why: `${gone}, so it uses ${online.name}: ${priceText(online)}.` };
}

/** Auto's choice for every step of a film. { rows: [{ step, label, id, name, paid, why }], byStep: { picture: {...} } } */
export function autoPlan(state) {
  const rows = AUTO_STEPS.map(([step, label]) => ({ label, ...autoPick(step, state) }));
  return { rows, byStep: Object.fromEntries(rows.map((row) => [row.step, row])) };
}

/** The film's job check turned into the state Auto reads. */
export const jobStates = (check) => Object.fromEntries((check?.jobs || []).map((job) => [job.key, job.state]));

/** What the run should send online. Fixed choices stay as they were; Auto decides for each kind of step. */
export function onlineFlags(makers = {}, state = {}) {
  const plan = makers.image === 'auto' || makers.video === 'auto' ? autoPlan(state).byStep : null;
  const isOnline = (pick) => pick?.id?.startsWith('flows-online');
  return {
    image: makers.image === 'flows-online' || (makers.image === 'auto' && (isOnline(plan.picture) || isOnline(plan.edit))),
    video: makers.video === 'flows-online' || (makers.video === 'auto' && isOnline(plan.video)),
  };
}

/**
 * #50: what stops Make it overnight before it starts because a job this film will make on this PC won't fit the card.
 * Only jobs the run really makes locally count: pictures and later frames unless Pictures go online, videos between frames
 * unless Videos go online (or Auto sends them online with the account and the spending yes), and lip sync only when a
 * talking shot still needs it (H3-way talking shots don't). '' when nothing blocks. check: the job check result.
 */
function wontFitNeeds(board, check, { account = false } = {}) {
  const tooBig = new Set((check?.jobs || []).filter((j) => j.state === 'wontfit').map((j) => j.key));
  if (!tooBig.size) return [];
  const makers = board?.makers || {};
  const auto = onlineFlags(makers, { jobs: jobStates(check), account, allowPaid: makers.autoPaid === 'yes' });
  // #212: a maker that runs on the person's own key (fal) makes its jobs online too, so they are not needed here.
  const flags = { image: auto.image || onKey(makers.image), video: auto.video || onKey(makers.video) };
  const left = leftShots(board || {});
  const framed = left.filter((s) => !fromSheets(s, board));
  const talking = framed.filter((s) => needsVoice(s) && !talkH3For(s, board));
  const quiet = framed.filter((s) => !needsVoice(s));
  const need = [];
  if (!flags.image && framed.length) for (const key of ['picture', 'edit']) if (tooBig.has(key)) need.push({ key, fix: 'choose an online maker under Made with > Pictures' });
  if (!flags.video && quiet.length && tooBig.has('video')) need.push({ key: 'video', fix: 'choose an online maker under Made with > Videos' });
  if (talking.length && tooBig.has('talk')) need.push({ key: 'talk', fix: 'switch MiniMax H3 on so talking shots go the H3 way, or make them on a bigger card' });
  return need;
}
export function wontFitBlock(board, check, options = {}) {
  const need = wontFitNeeds(board, check, options);
  if (!need.length) return '';
  const name = (key) => check.jobs.find((j) => j.key === key)?.job || key;
  return `These can't be made on this computer: ${need.map((n) => `${name(n.key)} (${n.fix})`).join('; ')}.`;
}

/**
 * #212: what a job that won't fit this computer, or is not tested on its card, offers instead of only a warning.
 * [{ id: 'online', label, change }] sends that kind of job online for this film (one saveDetails change, so one undo step;
 * the spending cap and its questions stay as they are). { id: 'done' } when it already goes online, { id: 'account',
 * open: 'plugins' } when no account is open. Lip sync has no online model, so it offers nothing. Two more choices come
 * later and are left out until they are real: a lighter version (measured profiles, #56) and a rented GPU (#213).
 */
const JOB_KIND = { picture: 'image', edit: 'image', video: 'video' };
const KEY_MAKER = { image: 'fal-nano-banana-21', video: 'fal-wan3' };
const onKey = (maker) => !!maker && MODEL_PROFILES.some((p) => p.maker === maker && p.runs === 'key');
export function fitChoices(job, { makers = {}, account = false, falKey = false } = {}) {
  if (!job || (job.state !== 'wontfit' && !job.fit)) return [];
  const kind = JOB_KIND[job.key];
  if (!kind) return [];
  const now = makers[kind] || '';
  const what = kind === 'image' ? 'Pictures' : 'Videos';
  if (now && now !== 'auto' && !/^local-/.test(now)) return [{ id: 'done', label: `${what} are made online for this film.` }];
  if (now === 'auto' && account && makers.autoPaid === 'yes') return [{ id: 'done', label: `Auto sends ${what.toLowerCase()} online for this film.` }];
  // The person's own fal key is the online route that works today; the AnythingO account comes first where it is open.
  if (account) { const online = makerProfile(kind, 'flows-online'); return [{ id: 'online', label: `Use an online model: ${online.name.replace(/ through your account$/, '')} (${priceText(online)})`, change: { makers: { [kind]: 'flows-online' } } }]; }
  if (falKey) { const online = makerProfile(kind, KEY_MAKER[kind]); return [{ id: 'online', label: `Use an online model: ${online.name} (${priceText(online)}, on your fal key)`, change: { makers: { [kind]: KEY_MAKER[kind] } } }]; }
  return [{ id: 'account', open: 'plugins', label: 'Use an online model: add your fal key in AI models and keys' }];
}

/**
 * #212: the same choices before anything fails. When this film would make a job here that this computer can't (the jobs
 * wontFitBlock stops the night for), { text, choices } for a line above the film; null when there is nothing to say.
 */
export function fitNotice(board, check, { account = false, falKey = false } = {}) {
  const need = wontFitNeeds(board, check, { account });
  if (!need.length) return null;
  const rows = need.map((n) => ({ job: check.jobs.find((j) => j.key === n.key), fix: n.fix })).filter((r) => r.job)
    .map((r) => ({ ...r, choices: fitChoices(r.job, { makers: board?.makers || {}, account, falKey }) }));
  if (!rows.length) return null;
  const seen = new Set();
  const choices = rows.flatMap((r) => r.choices).filter((c) => c.id !== 'done' && !seen.has(c.label) && seen.add(c.label));
  // A job with no button (lip sync has no online model) keeps the way out in words.
  const words = rows.filter((r) => !r.choices.length).map((r) => `${r.job.job}: ${r.fix}.`);
  return { text: [`These can't be made on this computer: ${rows.map((r) => r.job.job).join(', ')}.`, ...words].join(' '), choices };
}
