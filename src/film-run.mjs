// What's left to make for the whole film, worked out from what's already saved, so a stopped run carries on by itself.
// It works in stages so people can check before the slow part: frames and voices first, then the videos.
import { needsVoice } from './shot-prompt.mjs';
import { continuityOf } from './continuity.mjs';
import { isEditOnly } from './edit-only.mjs';
import { voiceWait } from './voice-gate.mjs';
import { framesNeeded, fromSheets, pickShotModel, startsGiven, talkH3For } from './shot-model.mjs';

// Rough minutes per job, from single tests on an RTX 4070 (Nov 2026). Another PC will differ.
// #257: Naveen's 18 Nov Short run said 15 minutes for the frames and took over 30. Most of the gap was work the estimate
// never counted: end frames nobody asked for (now drawn only when asked), their picture checks and the redraws after a
// failed check. The numbers are still single tests, so the frame stage says it is a rough guess.
export const FRAME_TIME_NOTE = 'A rough guess that varies by your graphics card or online provider. A frame that fails its picture check is drawn again, and loading a model the first time adds time.';
export const JOB_MINUTES = { frames: 4, frame: 3, voice: 2, talk: 7, shot: 10, check: 0.5, sheet: 1.5 }; // sheet: MiniMax H3 from the sheets (#187)

const frameList = (shot) => [shot.start, ...(shot.between || []), shot.end].filter(Boolean);
const frameCount = (shot) => frameList(shot).length;

/** The film's characters named in this shot. */
export function namedInShot(shot, cast = []) {
  const named = String(shot.characters || '').toLowerCase();
  return cast.filter((c) => new RegExp(`(^|[^a-z0-9])${c.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(named));
}

/** 17 Nov 2026: speakers with no character (their voice can't be made). Found before a run, not as a silent failure. */
export function speakersNotInCast(shot, cast = []) {
  const names = new Set(cast.map((c) => String(c.name || '').toLowerCase()));
  return [...new Set((shot.lines || []).map((l) => String(l.speaker || '').trim()).filter((s) => s && !names.has(s.toLowerCase())))];
}

/** Why a talking shot needs a person to decide something first. Only they can see who's on which side of the picture. */
function talkWait(shot, board) {
  const cast = board.cast || [];
  const unknown = speakersNotInCast(shot, cast);
  if (unknown.length) return `${unknown.join(' and ')} ${unknown.length > 1 ? 'speak' : 'speaks'} but ${unknown.length > 1 ? 'are' : 'is'} not in the film's characters. Add them first`;
  if (talkH3For(shot, board)) return ''; // MiniMax H3 (any number of people) has no face limit; chosen, or by itself with H3 on (#53)
  const seen = namedInShot(shot, cast);
  if (seen.length > 2) return 'has more than two people in it for lip sync (or make it the H3 way: talkRoute h3)';
  if (seen.length === 2 && !seen.some((c) => c.name === shot.talkLeft)) return 'needs you to choose who is on the left';
  return '';
}

/** A shot with a video is done, unless it's on the re-make list for its video. */
const stillToMake = (s) => !s.picked || s.remake?.what === 'video';
/** Its frames failed their check too often: no video is made from them until someone presses Re-make. */
const heldForFrames = (s) => s.remake?.what === 'frames';

/**
 * { stage: 'frames' | 'videos' | 'done', steps: [{ shot, phase }], minutes, waiting: [{ number, why }] }
 * phased: first frames of every shot, then the picture check, then every shot's later frames, then the check again,
 * then voices, then videos. One kind of job at a time keeps one model loaded. checks: the vision model is there.
 * only: a Set of shot ids, for the re-make list.
 */
export function filmPlan(board, { skip, only, phased = false, checks = false } = {}) {
  const shots = (board.shots || []).filter((s) => !isEditOnly(s) && stillToMake(s) && !skip?.has(s.id) && (!only || only.has(s.id)));
  // A shot that continues another starts from that shot's kept clip (#111). Until the clip is there it gets no frame
  // step: it waits, and comes back in a later plan once the video before it is made.
  const waitsForClip = (s) => !frameCount(s) && !fromSheets(s, board) && continuityOf(board, s).state === 'waiting';
  // #187: a shot MiniMax H3 makes from the character sheets has no frames: no frame or check step, straight to its video.
  const sheet = (s) => fromSheets(s, board);
  const ready = shots.filter((s) => !waitsForClip(s) && !sheet(s));
  const total = (steps) => steps.reduce((sum, step) => sum + step.minutes, 0);
  // The voice gate (src/voice-gate.mjs): a speaker with no picked voice gets no voice made by itself.
  const gated = (s) => !!board.voiceGate && !!voiceWait({ ...s, audio: [] }, board.cast, true);
  const unchecked = (s, upTo = Infinity) => checks && !heldForFrames(s) && frameList(s).slice(0, upTo).some((file) => !s.checks?.[file]);
  // #257: with "only the frames I give", Studio draws no first frame (a continuing shot still takes the clip before's end).
  const drawsFirst = (s) => !startsGiven(board) || (!!s.continuesFrom && continuityOf(board, s).state === 'ready');
  const need = (s) => framesNeeded(s, board);
  if (phased) {
    const first = ready.filter((s) => !frameCount(s) && drawsFirst(s)).map((shot) => ({ shot, phase: 'first', minutes: JOB_MINUTES.frames }));
    if (first.length) return { stage: 'frames', part: 'first', steps: first, minutes: total(first), waiting: [] };
    const checkFirst = shots.filter((s) => unchecked(s, 1)).map((shot) => ({ shot, phase: 'check', minutes: JOB_MINUTES.check }));
    if (checkFirst.length) return { stage: 'frames', part: 'check', steps: checkFirst, minutes: total(checkFirst), waiting: [] };
    const later = ready.filter((s) => !needsVoice(s) && !heldForFrames(s) && frameCount(s) > 0 && frameCount(s) < need(s)).map((shot) => ({ shot, phase: 'later', minutes: JOB_MINUTES.frame }));
    if (later.length) return { stage: 'frames', part: 'later', steps: later, minutes: total(later), waiting: [] };
    const checkAll = shots.filter((s) => unchecked(s)).map((shot) => ({ shot, phase: 'check', minutes: JOB_MINUTES.check }));
    if (checkAll.length) return { stage: 'frames', part: 'check', steps: checkAll, minutes: total(checkAll), waiting: [] };
    const voices = shots.filter((s) => needsVoice(s) && s.lines?.length && !s.audio?.length && !gated(s) && !speakersNotInCast(s, board.cast).length).map((shot) => ({ shot, phase: 'voice', minutes: JOB_MINUTES.voice }));
    if (voices.length) return { stage: 'frames', part: 'voice', steps: voices, minutes: total(voices), waiting: [] };
  } else {
    const prepare = [];
    for (const shot of ready) {
      const talking = needsVoice(shot);
      const have = frameCount(shot);
      const wanted = talking ? 1 : need(shot);
      if (have < wanted && !heldForFrames(shot) && (have || drawsFirst(shot))) prepare.push({ shot, phase: 'frames', minutes: (have ? 0 : JOB_MINUTES.frames) + (wanted > 1 ? JOB_MINUTES.frame : 0) });
      if (talking && shot.lines?.length && !shot.audio?.length && !gated(shot) && !speakersNotInCast(shot, board.cast).length) prepare.push({ shot, phase: 'voice', minutes: JOB_MINUTES.voice });
    }
    if (prepare.length) return { stage: 'frames', steps: prepare, minutes: total(prepare), waiting: [] };
  }
  const waiting = []; const videos = [];
  for (const shot of shots) {
    if (waitsForClip(shot)) { waiting.push({ number: shot.number, why: continuityOf(board, shot).words, continuity: true }); continue; }
    if (heldForFrames(shot)) { waiting.push({ number: shot.number, why: `its frames failed the picture check: ${shot.remake.why}`, held: true }); continue; }
    if (sheet(shot)) { const { problem } = pickShotModel(shot, board); if (problem) waiting.push({ number: shot.number, why: problem }); else videos.push({ shot, phase: 'shot', minutes: JOB_MINUTES.sheet }); continue; }
    if (!frameCount(shot) && !drawsFirst(shot)) { waiting.push({ number: shot.number, why: 'has no start frame, and this film uses only the frames you give. Add one (set_shot_frames, or on the card)' }); continue; }
    if (!needsVoice(shot)) { if (frameCount(shot) >= need(shot)) videos.push({ shot, phase: 'shot', minutes: JOB_MINUTES.shot }); continue; }
    const unknown = speakersNotInCast(shot, board.cast);
    const why = (unknown.length ? talkWait(shot, board) : '') || voiceWait(shot, board.cast, !!board.voiceGate) || talkWait(shot, board);
    if (why) waiting.push({ number: shot.number, why }); else videos.push({ shot, phase: 'talk', minutes: JOB_MINUTES.talk });
  }
  return { stage: videos.length || waiting.length ? 'videos' : 'done', steps: videos, minutes: total(videos), waiting };
}

/** "about 40 minutes", "about 3 hours". */
export function aboutTime(minutes) {
  if (minutes < 60) return `about ${Math.max(1, Math.round(minutes))} minute${Math.round(minutes) <= 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 30) / 2;
  return `about ${hours} hour${hours === 1 ? '' : 's'}`;
}
