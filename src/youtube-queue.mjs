// The YouTube post queue (#64). Finished Shorts wait here in order. After the person presses Start posting, each one
// gets a slot from the rhythm (the kinds in schedule.mjs; every 12 hours = interval 720) and is sent to YouTube as
// Private with publishAt = its slot, so YouTube itself makes it public at that time, even with the PC off. Nothing here
// ever asks for Public straight away. Shorts are sent up to AHEAD_HOURS before their slot, so Pause still holds back
// the rest. Pure: the YouTube calls come in as `api` ({ upload, processing, thumbnail }), see electron/youtube-api.mjs.
import { nextRun, validateSchedule } from './schedule.mjs';

/**
 * Quota units against YouTube's default 10,000 a day. An upload is counted at 1,600, its old price, even where Google
 * now counts uploads apart, so a project still on the old rules never runs out halfway.
 */
export const QUOTA = Object.freeze({ day: 10000, upload: 1600, thumbnail: 50, check: 1 });
/** A Short is sent at most this long before its slot. */
export const AHEAD_HOURS = 48;
/** A slot sooner than this is too close to send (upload and processing take minutes), so the Short moves later. */
export const LEAD_MINUTES = 15;
/** Where a Google Cloud project asks YouTube to audit it, so its uploads can be public or scheduled. */
export const AUDIT_FORM = 'https://support.google.com/youtube/contact/yt_api_form';
export const DEFAULT_RHYTHM = Object.freeze({ kind: 'interval', minutes: 720 });
const TRIES = 2;
const LOG_KEEP = 200;
export const shortUrl = (id) => `https://youtube.com/shorts/${id}`;

/** YouTube's quota day starts at midnight Pacific time. */
export function pacificDay(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function emptyQueue(channel = '') {
  return { channel, rhythm: { ...DEFAULT_RHYTHM }, firstAt: '', started: false, items: [], quota: { day: '', used: 0 }, log: [] };
}

/** A queue item from a Short's post.json and its files. Refuses a Short that failed its flashing check. */
export function itemFromPost(post, { video, thumbnail = '' } = {}, id = crypto.randomUUID()) {
  if (!video) throw new Error('This Short has no video file next to its post.json.');
  if (post?.safeToPost === false) throw new Error('This Short is marked not safe to post (it flashes). Fix it before adding it.');
  const tags = Array.isArray(post?.tags) ? post.tags.filter((tag) => typeof tag === 'string' && tag.trim()).map((tag) => tag.trim()) : [];
  return { id, video, thumbnail: thumbnail || '', title: String(post?.title || 'Untitled Short').trim().slice(0, 100),
    description: String(post?.description || '').slice(0, 5000), tags, madeForKids: false,
    state: 'waiting', publishAt: null, videoId: '', url: '', tries: 0, note: '' };
}

export const addToQueue = (queue, item) => ({ ...queue, items: [...queue.items, item] });
export const removeFromQueue = (queue, id) => ({ ...queue, items: queue.items.filter((item) => item.id !== id) });
export function moveInQueue(queue, id, delta) {
  const items = [...queue.items];
  const from = items.findIndex((item) => item.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= items.length) return queue;
  [items[from], items[to]] = [items[to], items[from]];
  // A Short already sent keeps its time on YouTube; only waiting ones swap their slots with their places.
  const waiting = items.filter((item) => item.state === 'waiting' && item.publishAt);
  const times = waiting.map((item) => item.publishAt).sort();
  return { ...queue, items: items.map((item) => (waiting.includes(item) ? { ...item, publishAt: times[waiting.indexOf(item)] } : item)) };
}

/** `count` slot times after `after`, from the rhythm; `firstAt` (a local 'YYYY-MM-DDTHH:MM') is the first if it's later. */
export function slotTimes(rhythm, count, after, firstAt = '') {
  validateSchedule({ name: 'Post queue', ...rhythm });
  const slots = [];
  const first = firstAt ? new Date(firstAt) : null;
  // Whole minutes: a Short started at 10:03:41 every 12 hours posts at 22:04, not 22:03:41.
  const base = new Date(Math.ceil(after.getTime() / 60000) * 60000);
  let at = first && first > after ? first : nextRun(rhythm, base);
  while (at && slots.length < count) { slots.push(at); at = nextRun(rhythm, at); }
  return slots;
}

const log = (queue, now, text, url = '') => { queue.log = [...queue.log, { at: now.toISOString(), text, ...(url ? { url } : {}) }].slice(-LOG_KEEP); };

// Gives the waiting Shorts (from index `from` on) new slots after `after`.
function plan(queue, after, firstAt = '') {
  const waiting = queue.items.filter((item) => item.state === 'waiting');
  const slots = slotTimes(queue.rhythm, waiting.length, after, firstAt);
  waiting.forEach((item, i) => { item.publishAt = slots[i]?.toISOString() || null; });
}

// The latest publish time already on YouTube, or `now`: new slots never crowd the Shorts already sent.
function lastSent(queue, now) {
  const sent = queue.items.filter((item) => item.state !== 'waiting' && item.publishAt && new Date(item.publishAt) > now).map((item) => new Date(item.publishAt));
  return sent.length ? new Date(Math.max(...sent)) : now;
}

const copy = (queue) => ({ ...queue, quota: { ...queue.quota }, log: [...queue.log], items: queue.items.map((item) => ({ ...item })) });

/** Start posting: the waiting Shorts get slots after the last one already on YouTube (or now). */
export function startQueue(queue, now = new Date()) {
  const next = copy(queue);
  const after = lastSent(next, now);
  plan(next, after, after > now ? '' : next.firstAt);
  next.started = true;
  log(next, now, `Started posting: ${next.items.filter((item) => item.state === 'waiting').length} waiting.`);
  return next;
}

export function pauseQueue(queue, now = new Date()) {
  const next = copy(queue);
  next.started = false;
  log(next, now, 'Paused. Shorts already sent wait on YouTube as Private with their time; change those in YouTube Studio if needed.');
  return next;
}

/**
 * One pass: marks Shorts whose time has come as posted, puts thumbnails on processed videos, and, only while started,
 * sends waiting Shorts due within AHEAD_HOURS while the day's quota lasts. Returns the new queue.
 */
export async function runQueue(queue, api, now = new Date()) {
  const next = copy(queue);
  // Before Start posting nothing is on YouTube, so there is nothing to call at all.
  if (!next.started && !next.items.some((item) => item.state === 'uploaded' || item.state === 'scheduled')) return next;
  const today = pacificDay(now);
  if (next.quota.day !== today) next.quota = { day: today, used: 0 };
  const fits = (units) => next.quota.used + units <= QUOTA.day;
  const spend = (units) => { next.quota.used += units; };
  let full = false;
  let halted = false;
  // Quota used up on YouTube's side, or the sign-in gone: nothing more this pass, and no Short is failed for it.
  const stopped = (error) => {
    halted = true;
    const text = `Stopped for now: ${error.message}`;
    if (next.log.at(-1)?.text !== text) log(next, now, text);
  };
  const stopForQuota = () => {
    if (!full) log(next, now, 'Reached the daily YouTube limit. Posting carries on after midnight Pacific time.');
    full = true;
  };

  for (const item of next.items) {
    if (item.state === 'scheduled' && new Date(item.publishAt) <= now) {
      item.state = 'posted';
      log(next, now, `Posted: ${item.title}`, item.url);
    }
  }

  for (const item of next.items.filter((one) => one.state === 'uploaded')) {
    if (!fits(QUOTA.check)) { stopForQuota(); break; }
    spend(QUOTA.check);
    let processing;
    try { processing = await api.processing(item.videoId); } catch (error) { if (error.stop) { stopped(error); break; } continue; }
    if (processing === 'failed' || processing === 'terminated' || processing === 'rejected') {
      item.state = 'failed';
      item.note = `YouTube could not process the video (${processing}).`;
      log(next, now, `Failed: ${item.title}. ${item.note}`, item.url);
      continue;
    }
    if (processing !== 'succeeded') continue;
    if (item.thumbnail) {
      if (!fits(QUOTA.thumbnail)) { stopForQuota(); break; }
      let error;
      for (let attempt = 0; attempt < TRIES && fits(QUOTA.thumbnail); attempt++) {
        spend(QUOTA.thumbnail);
        try { await api.thumbnail(item.videoId, item.thumbnail); error = null; break; } catch (failure) { error = failure; if (failure.stop) break; }
      }
      if (error?.stop) { stopped(error); break; }
      if (error) item.note = `The thumbnail could not be set (${error.message}); YouTube picks a frame instead.`;
    }
    item.state = 'scheduled';
    log(next, now, `Ready on YouTube: ${item.title}, public at ${new Date(item.publishAt).toLocaleString()}.`, item.url);
  }

  // Thumbnails still to come are kept back from the quota, so they never find it spent.
  const pending = () => next.items.filter((one) => one.state === 'uploaded').length * (QUOTA.check + QUOTA.thumbnail);
  const horizon = new Date(now.getTime() + AHEAD_HOURS * 3600000);
  const soonest = new Date(now.getTime() + LEAD_MINUTES * 60000);
  for (const item of next.items) {
    if (!next.started || halted) break;
    if (item.state !== 'waiting') continue;
    if (!item.publishAt || new Date(item.publishAt) < soonest) {
      plan(next, lastSent(next, now));
      log(next, now, `Studio was closed at the planned time, so the waiting Shorts moved later. Next: ${new Date(item.publishAt).toLocaleString()}.`);
    }
    if (new Date(item.publishAt) > horizon) break;
    if (!fits(pending() + QUOTA.upload + QUOTA.check + QUOTA.thumbnail)) { stopForQuota(); break; }
    let video, error;
    while (item.tries < TRIES && !video) {
      if (!fits(pending() + QUOTA.upload + QUOTA.check + QUOTA.thumbnail)) break;
      item.tries += 1;
      spend(QUOTA.upload);
      try { video = await api.upload(item); error = null; } catch (failure) { error = failure; if (failure.stop || failure.maybeSent) break; }
    }
    if (error?.stop) { item.tries = Math.max(0, item.tries - 1); stopped(error); break; }
    if (!video && !error) { stopForQuota(); break; }
    if (!video) {
      item.state = 'failed';
      item.note = error?.message || 'The upload failed.';
      log(next, now, `Failed: ${item.title}. ${item.note}`);
      continue;
    }
    item.videoId = video.id;
    item.url = shortUrl(video.id);
    if (video.status?.uploadStatus === 'rejected' || video.status?.uploadStatus === 'failed') {
      item.state = 'failed';
      item.note = `YouTube rejected the upload (${video.status.rejectionReason || video.status.failureReason || video.status.uploadStatus}).`;
      log(next, now, `Failed: ${item.title}. ${item.note}`, item.url);
    } else if (!video.status?.publishAt) {
      // An unaudited Google Cloud project's uploads can stay locked Private: YouTube drops the publish time.
      item.state = 'locked';
      item.note = 'YouTube kept it Private and dropped its publish time.';
      log(next, now, `Locked Private by YouTube: ${item.title}.`, item.url);
    } else {
      item.state = 'uploaded';
      log(next, now, `Sent to YouTube as Private: ${item.title}, public at ${new Date(item.publishAt).toLocaleString()}.`, item.url);
    }
  }
  return next;
}

/** The queue in plain words, for the post queue and the morning report. */
export function queueReport(queue, now = new Date()) {
  const items = queue?.items || [];
  if (!items.length) return [];
  const count = (state) => items.filter((item) => item.state === state);
  const lines = [];
  const posted = count('posted');
  if (posted.length) lines.push(`Posted ${posted.length} ${posted.length === 1 ? 'Short' : 'Shorts'}.`);
  const coming = items.filter((item) => ['scheduled', 'uploaded'].includes(item.state)).sort((a, b) => a.publishAt.localeCompare(b.publishAt));
  if (coming.length) lines.push(`${coming.length} on YouTube waiting for their time; next "${coming[0].title}" at ${new Date(coming[0].publishAt).toLocaleString()}.`);
  const waiting = count('waiting');
  if (waiting.length) lines.push(queue.started ? `${waiting.length} still to send.` : `${waiting.length} waiting. Press Start posting to send them.`);
  for (const item of count('failed')) lines.push(`"${item.title}" failed after ${Math.max(item.tries, 1)} ${item.tries === 1 ? 'try' : 'tries'}: ${item.note} Add it again to retry.`);
  const locked = count('locked');
  if (locked.length) {
    lines.push(`YouTube kept ${locked.length === 1 ? 'this video' : 'these videos'} Private and dropped the publish time. That happens when the Google Cloud project hasn't passed YouTube's API audit. Switch ${locked.length === 1 ? 'it' : 'them'} to Public or Scheduled by hand in YouTube Studio:`);
    for (const item of locked) lines.push(`  - ${item.title}: ${item.url}`);
    lines.push(`To post on a schedule without this, ask YouTube for an audit: ${AUDIT_FORM}`);
  }
  if (queue.started && queue.quota?.day === pacificDay(now) && queue.quota.used + QUOTA.upload + QUOTA.check + QUOTA.thumbnail > QUOTA.day && waiting.length) {
    lines.push('Today\'s YouTube limit is used up; the rest go after midnight Pacific time.');
  }
  return lines;
}
