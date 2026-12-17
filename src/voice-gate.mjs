// Lines need voices (16 Nov 2026, Naveen's audio-first rule): no talking shot before each speaker's voice is picked.
// With the film's voice gate on (details.voiceGate, the board's Cast switch or lines_need_voices gate), a talking shot
// waits, and Studio never designs a voice by itself for a speaker who has none picked. A voice made before the shot's
// lines changed always waits for a new voice (src/story-stale.mjs), gate on or off.
import { needsVoice } from './shot-prompt.mjs';
import { isEditOnly } from './edit-only.mjs';

/** The cast member for a speaker name, or null. */
const castOf = (cast = [], speaker = '') => cast.find((c) => String(c.name || '').toLowerCase() === String(speaker).toLowerCase()) || null;

/** True when the speaker has a picked voice (voice-picks.json "picked", or picked in Studio's character card). */
export const voicePicked = (cast, speaker) => castOf(cast, speaker)?.voice?.status === 'picked';

/** Every line in a shot that still needs work before its talking video: [{ speaker, line, why }]. */
export function shotVoiceNeeds(shot, cast = []) {
  if (isEditOnly(shot) || !shot.lines?.length) return [];
  const out = [];
  for (const line of shot.lines) {
    if (!castOf(cast, line.speaker)) out.push({ speaker: line.speaker, line: line.line, why: `${line.speaker} is not one of the film's characters` });
    else if (!voicePicked(cast, line.speaker)) out.push({ speaker: line.speaker, line: line.line, why: `${line.speaker}'s voice is not picked yet` });
  }
  if (shot.stale?.voice && shot.audio?.length) out.push({ speaker: '', line: '', why: 'its lines changed after its voice was made' });
  return out;
}

/** Why a talking shot must wait for its voice: '' when it can go. gate: the film's voice gate. */
export function voiceWait(shot, cast = [], gate = false) {
  if (!needsVoice(shot)) return '';
  const needs = shotVoiceNeeds(shot, cast);
  if (needs.some((n) => /lines changed/.test(n.why))) return 'its lines changed after its voice was made: make its voice again';
  if (!gate) return '';
  const people = [...new Set(needs.map((n) => n.speaker).filter(Boolean))];
  return people.length ? `waits for a picked voice for ${people.join(' and ')} (lines need voices first)` : '';
}

/** The film's lines that still need a voice, by scene: [{ scene, shots: [{ id, number, title, needs }] }]. */
export function linesNeedVoices(board) {
  const rows = (board.shots || []).map((shot) => ({ id: shot.id, number: shot.number, scene: shot.scene, title: shot.title, needs: shotVoiceNeeds(shot, board.cast) })).filter((r) => r.needs.length);
  const scenes = [...new Set(rows.map((r) => r.scene))];
  return scenes.map((scene) => ({ scene, shots: rows.filter((r) => r.scene === scene).map(({ scene: _s, ...r }) => r) }));
}
