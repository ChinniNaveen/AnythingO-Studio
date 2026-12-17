// Studio Cut timeline pictures (#153): what the timeline draws so a moment can be found by looking. Pure: no React,
// no files. The desktop side (electron/cut-tools.mjs, cut_strip and cut_wave) makes the pictures and sound waves with
// ffmpeg once and keeps them in a cache folder next to the cuts; these helpers decide how many, name the cache files,
// turn samples into a wave, and place the beat grid and scene marks.
import { createHash } from 'node:crypto';

/** How many small pictures a clip's strip has: about 1.5 a second, 4 to 24. */
export const stripCount = (seconds) => Math.max(4, Math.min(24, Math.round((Number(seconds) || 0) * 1.5)));

/**
 * A cache file name for a clip's strip or wave: changes when the file changes (size or time), so an edited or
 * replaced clip gets new pictures, and stays the same otherwise.
 */
export function cacheName(kind, file, { size, mtimeMs }, extra = '') {
  const hash = createHash('sha1').update(`${kind}|${String(file).toLowerCase()}|${size}|${Math.round(mtimeMs)}|${extra}`).digest('hex').slice(0, 20);
  return `${kind}-${hash}.${kind === 'strip' ? 'jpg' : 'json'}`;
}

/** The loudest point of each of `buckets` equal parts of 16-bit samples, from 0 to 1, rounded to 2 places. */
export function peaks(samples, buckets) {
  const n = samples.length; const out = [];
  if (!n || !(buckets > 0)) return out;
  for (let b = 0; b < buckets; b += 1) {
    const from = Math.floor((b * n) / buckets); const to = Math.max(from + 1, Math.floor(((b + 1) * n) / buckets));
    let top = 0;
    for (let i = from; i < to && i < n; i += 1) { const v = Math.abs(samples[i]); if (v > top) top = v; }
    out.push(Math.round((top / 32768) * 100) / 100);
  }
  return out;
}
