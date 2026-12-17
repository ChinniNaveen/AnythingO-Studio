// Longer videos on Image & Video's Make a video. Naveen, 19 Nov 2026: "we need to able to do more bigger videos", "long
// videos", and on 18 Nov: "at one go but not for us only if it supports". So each maker offers the lengths it makes in one
// go, from its own limit (online: `longestClip` in the signed list). Longer than that, and only where the maker can start
// exactly on a frame (Wan 2.2 on this PC), Studio makes clips one after another, each starting on the real last frame of
// the one before, and joins them. A maker that can't is never switched for another: its one take stays, and the page says
// why it can't join and which way can. Pure, so the page and the tests read the same plan.
import { makerProfile } from './model-profiles.mjs';

/** Whole seconds a joined video can be. Each is a whole number of 5-second clips, so every clip has the same frame rate. */
export const JOINED_SECONDS = Object.freeze([10, 15, 30, 60]);
const CLIP = 5;
const WAN_ONE_GO = Object.freeze([3, 5, 8]);
const MINUTES_PER_CLIP = { wan: 4 };

/** The longest one take of a maker, in seconds: Wan 8 on this page, H3 about 4.5, an online maker from the signed list. */
export function longestTake(maker) {
  if (maker === 'wan') return 8;
  if (maker === 'h3-picture') return 4.5;
  const listed = Number(makerProfile('video', maker)?.longestClip);
  return listed > 0 ? listed : CLIP;
}

/** Can this maker continue from a frame exactly, so joined clips meet without a jump? Only Wan on this PC today. */
export const joins = (maker) => maker === 'wan';

/** How many clips, and how long each, for a length: one take when it fits, else equal 5-second clips. */
export function planClips(seconds, maker = 'wan') {
  const s = Number(seconds);
  if (!(s > 0)) return [];
  if (s <= longestTake(maker)) return [s];
  if (!joins(maker)) return [];
  return Array.from({ length: Math.ceil(s / CLIP) }, () => CLIP);
}

/**
 * The lengths shown for a maker. Each: { seconds, label, clips, ready, reason }. One-take lengths first, then the joined
 * ones; for a maker that can't join they stay listed, not ready, with the reason (no silent switch to another maker).
 */
export function lengthChoices(maker = 'wan', { shot = false } = {}) {
  if (shot) return [3, 5].map((seconds) => ({ seconds, label: `${seconds} seconds`, clips: 1, ready: true }));
  const one = maker === 'wan' ? WAN_ONE_GO : maker === 'h3-picture' ? [4.5] : [longestTake(maker)];
  const name = maker === 'h3-picture' ? 'MiniMax H3' : makerProfile('video', maker)?.name || 'This way';
  const takes = one.map((seconds) => ({ seconds, label: maker === 'h3-picture' ? 'About 4.5 seconds, one take' : `${seconds} seconds, one take`, clips: 1, ready: true }));
  const longer = JOINED_SECONDS.filter((s) => s > Math.max(...one)).map((seconds) => {
    const clips = Math.ceil(seconds / CLIP);
    if (!joins(maker)) return { seconds, label: `${seconds} seconds`, clips, ready: false,
      reason: `${name} makes up to ${maker === 'h3-picture' ? 'about 4.5' : longestTake(maker)} seconds in one go, and it can't start exactly on the last frame of a clip, so its clips would jump where they meet. Choose Wan 2.2 on this PC to join clips.` };
    const minutes = clips * (MINUTES_PER_CLIP[maker] || 4);
    return { seconds, label: `${seconds} seconds, ${clips} clips joined, about ${minutes} min`, clips, ready: true };
  });
  return [...takes, ...longer];
}

/**
 * The words for clip i of n. Timed beats ("0-4s: … 4-9s: …") go to the clip they start in, with times from that clip's own
 * start; the words before the first beat (the look) go to every clip. Without beats every clip gets the same words. From
 * the second clip on it says the motion carries on, so a join doesn't pause.
 */
export function clipWords(prompt, i, n, clipSeconds = CLIP) {
  const text = String(prompt || '').trim();
  const carry = i > 0 ? 'Continues from the first frame, already in motion, no pause.' : '';
  if (n <= 1) return text;
  const beat = /(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*s\b\s*:?/g;
  const marks = [...text.matchAll(beat)];
  if (!marks.length) return [text, carry].filter(Boolean).join(' ');
  const opening = text.slice(0, marks[0].index).trim();
  const start = i * clipSeconds; const end = start + clipSeconds;
  const at = (x) => String(Math.round((Math.min(Math.max(x, start), end) - start) * 100) / 100);
  const mine = marks.map((m, k) => ({ a: Number(m[1]), b: Number(m[2]), words: text.slice(m.index + m[0].length, marks[k + 1]?.index ?? text.length).trim() }))
    .filter((m) => m.a < end && m.b > start)
    .map((m) => `${at(m.a)}-${at(m.b)} s: ${m.words}`);
  return [opening, mine.join(' '), carry].filter(Boolean).join(' ');
}
