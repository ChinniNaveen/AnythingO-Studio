// Pure ESM builder for Low-Cost Narrated Stills (Motion Storyboard) cuts.
// Zero Node/Electron imports so both Vite UI and Electron cut tools share one implementation.
import { isEditOnly } from './edit-only.mjs';

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * Alternating Ken Burns fit matching the `FIT` schema in `src/cut-model.mjs`.
 * Even indices push in gently (`1 -> zoom`); odd indices pull back (`zoom -> 1`).
 */
export function kenBurnsFitForIndex(index, zoom = 1.12) {
  const idx = Math.abs(Math.trunc(Number(index) || 0));
  const clampedZoom = Math.max(1, Math.min(4, Number(zoom) || 1.12));
  if (idx % 2 === 0) {
    return {
      mode: 'custom',
      x: 0.5,
      y: 0.5,
      zoom: 1,
      end: { x: 0.5, y: 0.5, zoom: clampedZoom },
    };
  }
  return {
    mode: 'custom',
    x: 0.5,
    y: 0.5,
    zoom: clampedZoom,
    end: { x: 0.5, y: 0.5, zoom: 1 },
  };
}

/**
 * Resolve a shot's primary still frame path, supporting `shot.start` or `shot.frames[0]`.
 */
function stillPathForShot(shot) {
  if (typeof shot?.start === 'string' && shot.start.trim()) return shot.start.trim();
  const first = shot?.frames?.[0];
  if (typeof first === 'string' && first.trim()) return first.trim();
  if (first && typeof first === 'object' && typeof first.file === 'string' && first.file.trim()) return first.file.trim();
  return '';
}

/**
 * Build narrated-stills cut entries from board shots, skipping edit-only/CUT shots
 * and sizing each still to accommodate its spoken audio tracks.
 */
export function buildNarratedStillsEntries(board, { defaultSeconds = 4, audioDurations = {} } = {}) {
  const fallback = Number(defaultSeconds) > 0 ? Number(defaultSeconds) : 4;
  const durations = audioDurations && typeof audioDurations === 'object' ? audioDurations : {};
  const entries = [];
  const missing = [];

  for (const shot of board?.shots || []) {
    if (!shot || typeof shot !== 'object' || isEditOnly(shot)) continue;

    const stillPath = stillPathForShot(shot);
    if (!stillPath) {
      missing.push(shot.number);
      continue;
    }

    const audioFiles = (Array.isArray(shot.audio) ? shot.audio : [])
      .filter((file) => typeof file === 'string' && file.trim());
    const totalAudio = audioFiles.reduce((sum, file) => sum + Math.max(0, Number(durations[file]) || 0), 0);
    const shotDuration = Number(shot.duration) > 0 ? Number(shot.duration) : fallback;
    const length = round3(Math.max(fallback, totalAudio > 0 ? totalAudio + 0.4 : 0, shotDuration));

    entries.push({
      shotNumber: shot.number,
      path: stillPath,
      length,
      fit: kenBurnsFitForIndex(entries.length),
      audioFiles,
    });
  }

  return { entries, missing };
}
