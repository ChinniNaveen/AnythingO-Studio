// Stale shots (16 Nov 2026): when a shot's story changes after its frames, video or voice were made, those files no
// longer match the story. Studio keeps a short fingerprint of each story field at the moment a first frame, a video or
// a voice is saved (details.madeFrom[id] = { frames: {field: hash}, video: {...}, voice: {...} }) and compares it with
// the story now. Nothing is made again by itself: the board, list_shots and story_changes say what is stale, and the
// person (or agent) re-makes it or keeps it as it is.

// What the first frame is drawn from. The video also follows the timing and dialogue; the voice only the lines.
export const FRAME_FIELDS = ['action', 'characters', 'location', 'lighting', 'camera', 'emotion', 'firstFrame', 'mustKeep', 'stillPrompt', 'neverShow', 'inFrame', 'propsStart', 'setting', 'brief'];
export const VIDEO_FIELDS = [...FRAME_FIELDS, 'cameraMove', 'lastFrame', 'videoPrompt', 'propsEnd', 'physics', 'duration', 'lines'];
export const VOICE_FIELDS = ['lines'];
const FIELDS = { frames: FRAME_FIELDS, video: VIDEO_FIELDS, voice: VOICE_FIELDS };
export const FIELD_WORDS = { action: 'action', characters: 'who is in it', location: 'place', lighting: 'light', camera: 'camera', emotion: 'feeling', firstFrame: 'first frame', mustKeep: 'must keep', stillPrompt: 'picture prompt', neverShow: 'never show', inFrame: 'in frame', propsStart: 'props at the start', setting: 'setting', brief: 'brief', cameraMove: 'camera move', lastFrame: 'last frame', videoPrompt: 'video prompt', propsEnd: 'props at the end', physics: 'physics', duration: 'length', lines: 'dialogue' };

/** A short, stable hash (FNV-1a, 32 bit) of a value. */
export function hashOf(value) {
  const text = typeof value === 'string' ? value.trim() : JSON.stringify(value ?? '');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
const fieldValue = (shot, key) => (key === 'lines' ? (shot.lines || []).map((l) => [String(l.speaker || '').toLowerCase(), String(l.line || '').trim()]) : key === 'duration' ? Number(shot.duration) || 0 : String(shot[key] ?? ''));

/** { field: hash } for one kind: 'frames', 'video' or 'voice'. */
export function storyPrint(shot, kind) {
  return Object.fromEntries(FIELDS[kind].map((key) => [key, hashOf(fieldValue(shot, key))]));
}

/** Which kinds a shot has made: frames (a first frame), video (a kept clip), voice (its lines spoken). */
export function madeKinds(shot) {
  return ['frames', 'video', 'voice'].filter((kind) => (kind === 'frames' ? !!shot.start : kind === 'video' ? !!shot.picked : !!shot.audio?.length));
}

/** null, or { frames, video, voice: [changed fields] (only the stale kinds), fields: all changed fields }. */
export function staleOf(shot, madeFrom = {}, { framesGiven = false } = {}) {
  const out = {}; const all = new Set();
  for (const kind of madeKinds(shot)) {
    if (framesGiven && kind === 'frames') continue;
    const then = madeFrom?.[kind];
    if (!then) continue; // made before Studio kept fingerprints: unknown, never called stale
    const now = storyPrint(shot, kind);
    const changed = Object.keys(now).filter((key) => key in then && then[key] !== now[key]);
    if (changed.length) { out[kind] = changed; changed.forEach((key) => all.add(key)); }
  }
  return Object.keys(out).length ? { ...out, fields: [...all] } : null;
}

/** "Its frames and video were made before the action and dialogue changed." */
export function staleWords(stale) {
  if (!stale) return '';
  const kinds = ['frames', 'video', 'voice'].filter((k) => stale[k]);
  const names = { frames: 'frames', video: 'video', voice: 'voice' };
  const list = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]);
  return `Its ${list(kinds.map((k) => names[k]))} ${kinds.length > 1 || kinds[0] === 'frames' ? 'were' : 'was'} made before the ${list(stale.fields.map((f) => FIELD_WORDS[f] || f))} changed.`;
}
