// Motion Short 3 (issue #62): every Short is checked before the person sees it, and comes with a thumbnail and post text.
// - Flashing: the average brightness of every frame is measured; more than 3 flashes in any 1 s fails (a flash is a
//   pair of opposite brightness changes, as in the WCAG rule for photosensitive viewers).
// - Look: the writer sees the contact sheet of its own Short, scores it, names the worst 3 spots and sends a fixed page.
//   At most 2 rounds. Flashing that is measured is always sent back, even when the writer liked what it saw.
// - Post: the writer's ```post block (title, description, hashtags, tags, 2 thumbnail lines, the best moment) -> post.json.
// The steps that need the PC (ffmpeg, the sandboxed page) come in as functions, so all of this is tested without them.

export const FLASH_CHANGE = 25; // average brightness, 0-255: about a tenth of the range, as in WCAG's 10% rule
export const FLASHES_A_SECOND = 3;
export const CHECK_ROUNDS = 2;
export const GOOD_SCORE = 8;

/**
 * Flashes from the average brightness of each frame. A change is counted when the brightness turns and moves at least
 * `change` away from the last peak or dip. Returns { ok, worst, at, changes } where worst is the most flashes in any 1 s.
 */
export function flashCheck(lumas, fps = 30, change = FLASH_CHANGE) {
  const list = (lumas || []).map(Number).filter(Number.isFinite);
  const turns = []; // frame index of every big change, alternating up and down
  let going = 0; let high = list[0]; let low = list[0]; // going: +1 after a rise, -1 after a fall
  list.forEach((value, i) => {
    if (going >= 0) high = Math.max(high, value);
    if (going <= 0) low = Math.min(low, value);
    if (going >= 0 && high - value >= change) { turns.push(i); going = -1; low = value; }
    else if (going <= 0 && value - low >= change) { turns.push(i); going = 1; high = value; }
  });
  let worst = 0; let at = 0;
  for (let first = 0, last = 0; last < turns.length; last++) {
    while (turns[last] - turns[first] >= fps) first += 1;
    const flashes = Math.floor((last - first + 1) / 2);
    if (flashes > worst) { worst = flashes; at = turns[first] / fps; }
  }
  return { ok: worst <= FLASHES_A_SECOND, worst, at: Math.round(at * 10) / 10, changes: turns.length };
}

export const flashText = (flash) => flash.ok ? '' : `The picture flashes ${flash.worst} times in one second around ${flash.at} s; at most ${FLASHES_A_SECOND} are safe for people with photosensitive epilepsy.`;

/** Providers whose requests here can carry a picture. Others still get the flashing check, in words. */
export const SEES_PICTURES = ['claude', 'openrouter', 'openai', 'gemini', 'ollama'];

export function checkMessages({ rules, html, seconds, flash, sheet }) {
  const system = [rules,
    'You are now checking a Short you made, as a viewer on a phone would see it.',
    sheet ? 'The picture is its contact sheet: the top row is the start, 25%, middle, 75% and end; the bottom row is 6 frames 0.2 s apart around the busiest moment. Times are written on each frame.' : 'You cannot see it this time; only measured problems are given.',
    'Score it from 1 to 10 and name the worst 3 spots: captions that overlap, are cut off or hard to read; a subject too small or off-screen; empty, black or muddy frames; flashing; a logo that is missing, cut off or distorted at the end.',
    'Reply with ```check and a JSON object: {"score": 1-10, "worst": ["at 12 s: ...", "...", "..."]}.',
    `If the score is under ${GOOD_SCORE}, or a measured problem is listed, also send the whole fixed page in \`\`\`html. Keep the same story, captions, timing and length; fix only those spots.`,
  ].join('\n');
  const text = [`The page (${seconds} s):`, '```html', html, '```', flash && !flash.ok ? `Measured problem (must be fixed): ${flashText(flash)}` : 'Measured: no flashing problem.'].join('\n');
  return [{ role: 'system', content: system }, { role: 'user', content: text, ...(sheet ? { images: [{ mime: 'image/jpeg', data: sheet }] } : {}) }];
}

/** The check reply -> { score, worst, html }. A reply with no ```check block still counts if it has a page. */
export function parseCheckReply(text) {
  const reply = String(text ?? '');
  const block = (lang) => new RegExp('```' + lang + '[^\\n]*\\n([\\s\\S]*?)```', 'i').exec(reply)?.[1]?.trim() || '';
  let check = {};
  try { check = JSON.parse(block('check') || block('json') || '{}'); } catch { /* words only: no score */ }
  const score = Number(check.score);
  return { score: Number.isFinite(score) ? Math.max(0, Math.min(10, score)) : null,
    worst: (Array.isArray(check.worst) ? check.worst : []).map(String).filter(Boolean).slice(0, 3), html: block('html') };
}

/**
 * The checks and fixes, at most `rounds` rounds. Tools:
 *   measure(video) -> { lumas, fps, sheet (base64 jpeg of the contact sheet, or null) }; ask(messages) -> reply text;
 *   stopped() -> true when the person pressed Stop (a failed look check is otherwise noted, not fatal);
 *   render(html) -> { output } (throws for a broken page); problems(html) -> list of page problems;
 *   isPageError(error) -> true when the fixed page itself broke (the version before it is kept), false for a PC problem.
 * Returns { html, video, flash, score, worst, rounds: [{ score, worst, fixed, why }], note }.
 */
export async function checkShort({ html, video, seconds, rules, rounds = CHECK_ROUNDS, canSee = true, measure, ask, render, problems = () => [],
  isPageError = () => false, stopped = () => false, onProgress = () => {} }) {
  const record = [];
  let page = html; let made = video; let score = null; let worst = []; let note = '';
  for (let round = 1; ; round++) {
    onProgress(round === 1 ? 'Checking for flashing' : 'Checking the fix');
    const seen = await measure(made);
    const flash = flashCheck(seen.lumas, seen.fps);
    const done = (extra = '') => ({ html: page, video: made, flash, score, worst, rounds: record, note: [note, extra].filter(Boolean).join(' ') });
    if (round > rounds) return done();
    if (!canSee && flash.ok) return done('The writer cannot see pictures, so only flashing was checked.');
    onProgress(`Look check ${round} of ${rounds}`);
    let answer;
    try { answer = await ask(checkMessages({ rules, html: page, seconds, flash, sheet: canSee ? seen.sheet : null })); }
    catch (error) {
      if (stopped()) throw error;
      const why = String(error?.message || error).slice(0, 160);
      // A model that can't take pictures (any provider can host one): the same check once more in words only, so
      // measured flashing still gets fixed. From here on this writer is asked in words.
      if (!canSee || flash.ok) return done(`The look check could not be done (${why}).`);
      canSee = false;
      note = `The writer could not take the picture (${why}), so it was asked in words.`;
      try { answer = await ask(checkMessages({ rules, html: page, seconds, flash, sheet: null })); }
      catch (again) { if (stopped()) throw again; return done(`The look check could not be done (${String(again?.message || again).slice(0, 160)}).`); }
    }
    const reply = parseCheckReply(answer);
    score = reply.score ?? score; worst = reply.worst.length ? reply.worst : worst;
    const wanted = !flash.ok || (reply.score !== null && reply.score < GOOD_SCORE);
    if (!reply.html || !wanted) {
      record.push({ score: reply.score, worst: reply.worst, fixed: false, why: reply.html ? 'Good enough, the fix was not needed.' : 'No fix sent.' });
      if (flash.ok) return { html: page, video: made, flash, score, worst, rounds: record, note };
      continue; // flashing and no fix: ask again while rounds are left
    }
    const wrong = problems(reply.html);
    if (wrong.length) { record.push({ score: reply.score, worst: reply.worst, fixed: false, why: `The fix was not used: ${wrong.join(' ')}` }); continue; }
    onProgress(`Making the fixed version (${round} of ${rounds})`);
    try { made = (await render(reply.html)).output || made; page = reply.html; record.push({ score: reply.score, worst: reply.worst, fixed: true, why: '' }); }
    catch (error) {
      if (!isPageError(error)) throw error;
      record.push({ score: reply.score, worst: reply.worst, fixed: false, why: `The fix broke the page, so the version before it was kept: ${String(error?.message || error).slice(0, 200)}` });
    }
  }
}

// ---- post text and thumbnail ----

const clean = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
const tag = (value) => clean(value, 60).replace(/^#/, '');

/** The writer's POST line, or what the story says when it has none. YouTube limits: title 100, description 5000, tags 500 in all. */
export function postFromReply(reply, story = '', seconds = 30) {
  const text = String(reply ?? '');
  // The JSON comes as the story's last line (POST: {...}), or in a ```post block from writers that add one anyway.
  const raw = /```post[^\n]*\n([\s\S]*?)```/i.exec(text)?.[1] || /^\s*\**POST:?\**\s*(\{.*\})\s*$/im.exec(text)?.[1] || '';
  let post = {};
  try { post = JSON.parse(raw || '{}'); } catch { post = {}; }
  const heading = /^#+\s*(?:Title:\s*)?(.+)$/m.exec(story)?.[1] || /title:\s*(.+)/i.exec(story)?.[1] || '';
  const title = clean(post.title || heading || 'My Short', 100);
  const hashtags = (Array.isArray(post.hashtags) ? post.hashtags : String(post.hashtags || '').split(/[\s,]+/))
    .map(tag).filter(Boolean).slice(0, 5).map((h) => `#${h.replace(/\s+/g, '')}`);
  let tags = (Array.isArray(post.tags) ? post.tags : String(post.tags || '').split(','))
    .map(tag).filter(Boolean);
  while (tags.join(',').length > 480) tags = tags.slice(0, -1);
  const lines = (Array.isArray(post.thumbnail) ? post.thumbnail : String(post.thumbnail || title).split(/\n|\s\/\s/))
    .map((l) => clean(l, 40)).filter(Boolean).slice(0, 2);
  const at = Number(post.thumbAt);
  return { title, description: clean(post.description || /logline:\s*(.+)/i.exec(story)?.[1] || '', 4500), hashtags, tags,
    thumbnail: lines.length ? lines : [clean(title, 40)], thumbAt: Number.isFinite(at) && at >= 0 && at <= seconds ? at : Math.round(seconds * 0.6 * 10) / 10 };
}

/** post.json: everything a person (or the YouTube queue, issue #64) needs to post the Short. */
export function postJson({ post, video, thumbnail, sheet, flash, check, captions = '' }) {
  return { title: post.title, description: [post.description, post.hashtags.join(' ')].filter(Boolean).join('\n\n'), hashtags: post.hashtags, tags: post.tags,
    madeForKids: false, video, thumbnail, contactSheet: sheet, captions,
    safeToPost: !!flash?.ok, flashing: flash ? { worstInOneSecond: flash.worst, at: flash.at } : null,
    check: check ? { score: check.score, worst: check.worst, rounds: check.rounds.length, fixed: check.rounds.filter((r) => r.fixed).length } : null };
}

/** A two-line headline sized to fit: [{ text, size }] for a canvas `width` wide. measure(text, size) -> pixels. */
export function fitHeadline(lines, width, measure, largest = 150) {
  return lines.map((text) => {
    let size = largest;
    while (size > 40 && measure(text, size) > width * 0.9) size -= 4;
    return { text, size };
  });
}

// ---- captions in more than one language ----

export const CAPTION_CHOICES = [
  { value: '', label: 'English' },
  { value: 'English + Hindi', label: 'English + Hindi' },
  { value: 'Hindi', label: 'Hindi only' },
];
/** "English + Hindi" -> ['English', 'Hindi']. Empty means English. */
export const captionLanguages = (value) => {
  const list = String(value ?? '').split(/\s*(?:\+|,|&|\band\b)\s*/i).map((l) => l.trim()).filter(Boolean).slice(0, 3);
  return list.length ? list : ['English'];
};
const INDIAN = /hindi|marathi|nepali|sanskrit|bengali|bangla|tamil|telugu|kannada|malayalam|gujarati|punjabi|odia|oriya|assamese|urdu/i;
export function captionRule(value) {
  const langs = captionLanguages(value);
  const fonts = langs.some((l) => INDIAN.test(l)) ? " For Indian scripts use the font 'Nirmala UI' (on every Windows PC), then Arial." : '';
  if (langs.length === 1 && /^english$/i.test(langs[0])) return '';
  if (langs.length === 1) return `Every caption is in ${langs[0]}, in its own script.${fonts}`;
  return `Every caption is shown in ${langs.join(' and ')}: the ${langs[0]} line first, ${langs.slice(1).join(' and ')} under it, a little smaller, the same meaning in natural words (not word for word), each in its own script.${fonts} Both lines must fit; keep each caption short.`;
}

/** The end card rule when the person gave a logo. The page gets it as window.LOGO, an Image that is already loaded. */
export const LOGO_RULE = 'End card: window.LOGO is the creator\'s logo (an Image, already loaded; keep its shape with LOGO.naturalWidth and naturalHeight, never redraw or recolour it). In the last 3 s bring it into the scene in a way that fits the story (formed by stars or particles sampled from its pixels, lit by the subject, rising from water), then hold it whole and clear, about 40% of the width, in the middle, for the final 1.5 s. The video ends on the logo instead of looping.';
