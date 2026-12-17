// A saved .movie.json assembly from the old Arrange clips list. Studio Cut opens one as a new cut (movieCommands in
// src/cut-model.mjs, #94).
export const MOVIE_FORMATS = {
  mp4: ['video', 'video/mp4'], mov: ['video', 'video/quicktime'], webm: ['video', 'video/webm'],
  wav: ['audio', 'audio/wav'], mp3: ['audio', 'audio/mpeg'], m4a: ['audio', 'audio/mp4'],
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], webp: ['image', 'image/webp'],
};
export const emptyMovie = () => ({ version: 1, name: 'My movie', clips: [] });

export function validateMovie(value) {
  if (value?.version !== 1 || typeof value.name !== 'string' || !value.name.trim() || value.name.trim().length > 80 ||
      !Array.isArray(value.clips) || value.clips.length > 500) throw new Error('Use a movie name of 1–80 characters and at most 500 clips.');
  const ids = new Set();
  const clips = value.clips.map((clip) => {
    if (!clip || typeof clip.id !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(clip.id) || ids.has(clip.id) ||
        typeof clip.path !== 'string' || !clip.path || typeof clip.name !== 'string' || !clip.name.trim()) throw new Error('Invalid movie clip.');
    ids.add(clip.id);
    const extension = clip.path.split('.').pop().toLowerCase();
    if (!MOVIE_FORMATS[extension] || MOVIE_FORMATS[extension][0] !== clip.kind) throw new Error(`Unsupported media: ${clip.name}`);
    const { durationMs, inMs, outMs, startMs, volume } = clip;
    if (![durationMs, inMs, outMs, startMs].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 86400000) ||
        inMs >= outMs || (clip.kind !== 'image' && outMs > durationMs) ||
        !Number.isFinite(volume) || volume < 0 || volume > 1) throw new Error(`Check the trim, start time and volume for ${clip.name}.`);
    return { id: clip.id, path: clip.path, name: clip.name.trim().slice(0, 80), kind: clip.kind, durationMs, inMs, outMs, startMs, volume };
  });
  return { version: 1, name: value.name.trim(), clips };
}

export function movieLayout(movie) {
  let cursor = 0;
  return movie.clips.map((clip) => {
    const start = clip.kind === 'audio' ? clip.startMs : cursor;
    const end = start + clip.outMs - clip.inMs;
    if (clip.kind !== 'audio') cursor = end;
    return { ...clip, timelineStartMs: start, timelineEndMs: end };
  });
}
