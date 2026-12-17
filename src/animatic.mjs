// Pre-render Animatic Timeline Builder (Track 4A).
// Pure ESM module: builds a deterministic playback timeline of video clips, stills with subtle Ken Burns moves,
// placeholder slates, timed dialogue captions, and music duck ranges from any AnythingO film plan.

export const DEFAULT_SHOT_SECONDS = 4;
export const MIN_SHOT_SECONDS = 1;
export const MAX_SHOT_SECONDS = 30;

/** Subtle alternating Ken Burns moves in Studio Cut `fit` format for storyboard stills. */
export const ANIMATIC_KEN_BURNS = Object.freeze([
  Object.freeze({ mode: 'custom', x: 0.5, y: 0.5, zoom: 1.0, end: Object.freeze({ x: 0.5, y: 0.48, zoom: 1.08 }) }),
  Object.freeze({ mode: 'custom', x: 0.46, y: 0.5, zoom: 1.07, end: Object.freeze({ x: 0.54, y: 0.5, zoom: 1.07 }) }),
  Object.freeze({ mode: 'custom', x: 0.5, y: 0.5, zoom: 1.08, end: Object.freeze({ x: 0.5, y: 0.5, zoom: 1.0 }) }),
  Object.freeze({ mode: 'custom', x: 0.54, y: 0.5, zoom: 1.07, end: Object.freeze({ x: 0.46, y: 0.5, zoom: 1.07 }) }),
]);

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function cloneKenBurns(index) {
  const preset = ANIMATIC_KEN_BURNS[index % ANIMATIC_KEN_BURNS.length];
  return {
    mode: preset.mode,
    x: preset.x,
    y: preset.y,
    zoom: preset.zoom,
    end: { x: preset.end.x, y: preset.end.y, zoom: preset.end.zoom },
  };
}

function mergeRanges(ranges) {
  if (!ranges.length) return [];
  const sorted = [...ranges].sort((a, b) => a.from - b.from);
  const out = [{ from: sorted[0].from, to: sorted[0].to }];
  for (let i = 1; i < sorted.length; i += 1) {
    const cur = sorted[i];
    const last = out[out.length - 1];
    if (cur.from <= last.to + 0.001) {
      last.to = Math.max(last.to, cur.to);
    } else {
      out.push({ from: cur.from, to: cur.to });
    }
  }
  return out;
}

/**
 * Build a deterministic animatic timeline from a film object (`film.shots`, `film.scenes`, `film.music`).
 */
export function buildAnimaticTimeline(
  film = {},
  { scene = '', defaultDuration = DEFAULT_SHOT_SECONDS, includeCut = false, kenBurns = true } = {},
) {
  const sceneFilter = clean(scene);
  const fallbackDur = Math.max(MIN_SHOT_SECONDS, Math.min(MAX_SHOT_SECONDS, Number(defaultDuration) || DEFAULT_SHOT_SECONDS));

  const sceneTitles = new Map();
  for (const s of Array.isArray(film.scenes) ? film.scenes : []) {
    const key = clean(s?.scene ?? s?.id);
    if (key) sceneTitles.set(key, clean(s?.title || `Scene ${key}`));
  }

  const rawShots = Array.isArray(film.shots) ? film.shots : [];
  const segments = [];
  const captions = [];
  const rawDuckRanges = [];

  let cursor = 0;
  let stillCount = 0;

  for (let i = 0; i < rawShots.length; i += 1) {
    const shot = rawShots[i];
    if (!shot || typeof shot !== 'object') continue;
    const mark = clean(shot.mark).toUpperCase();
    if (!includeCut && mark === 'CUT') continue;

    const shotScene = clean(shot.scene);
    if (sceneFilter && shotScene !== sceneFilter) continue;

    const shotId = clean(shot.id || shot.number || `shot-${i + 1}`);
    const shotNumber = clean(shot.number || String(segments.length + 1));
    const parsedDur = Number(shot.duration);
    const duration = round3(
      Number.isFinite(parsedDur) && parsedDur > 0
        ? Math.max(MIN_SHOT_SECONDS, Math.min(MAX_SHOT_SECONDS, parsedDur))
        : fallbackDur,
    );

    const start = round3(cursor);
    const end = round3(start + duration);

    const picked = clean(shot.picked);
    const stillPath = clean(shot.start || shot.still || shot.frame);
    let mediaKind = 'slate';
    let mediaPath = '';
    let fit = { mode: 'bars' };

    if (picked) {
      mediaKind = 'video';
      mediaPath = picked;
      fit = { mode: 'fill' };
    } else if (stillPath) {
      mediaKind = 'still';
      mediaPath = stillPath;
      fit = kenBurns ? cloneKenBurns(stillCount) : { mode: 'fill' };
      stillCount += 1;
    }

    const lines = (Array.isArray(shot.lines) ? shot.lines : [])
      .map((entry) => {
        if (typeof entry === 'string') return { speaker: '', line: clean(entry) };
        return { speaker: clean(entry?.speaker), line: clean(entry?.line ?? entry?.text) };
      })
      .filter((entry) => entry.line);

    const voice = (Array.isArray(shot.voice) ? shot.voice : (shot.voice ? [shot.voice] : []))
      .map((v) => clean(v))
      .filter(Boolean);

    if (lines.length) {
      const slot = duration / lines.length;
      for (let lIdx = 0; lIdx < lines.length; lIdx += 1) {
        const lineStart = round3(start + lIdx * slot);
        const lineEnd = round3(lIdx + 1 === lines.length ? end : start + (lIdx + 1) * slot);
        const entry = lines[lIdx];
        captions.push({
          shotId,
          shotNumber,
          start: lineStart,
          end: lineEnd,
          speaker: entry.speaker,
          text: entry.speaker ? `${entry.speaker}: ${entry.line}` : entry.line,
        });
      }
    }

    if (voice.length || lines.length) {
      rawDuckRanges.push({ from: start, to: end });
    }

    segments.push({
      index: segments.length,
      shotId,
      shotNumber,
      scene: shotScene,
      sceneTitle: sceneTitles.get(shotScene) || (shotScene ? `Scene ${shotScene}` : ''),
      title: clean(shot.title),
      action: clean(shot.action),
      mark,
      note: clean(shot.note),
      start,
      end,
      duration,
      mediaKind,
      mediaPath,
      stillPath,
      fit,
      voice,
      lines,
    });

    cursor = end;
  }

  return {
    filmName: clean(film.name) || 'Untitled Film',
    scene: sceneFilter,
    shape: film.shape === 'tall' || film.shape === 'vertical' ? 'tall' : 'wide',
    musicPath: clean(film.music?.chosen || film.music?.path || ''),
    totalSeconds: round3(cursor),
    segments,
    captions,
    duckRanges: mergeRanges(rawDuckRanges),
  };
}

/** Find the active segment, local progress, and caption at `seconds` in an animatic timeline. */
export function animaticSegmentAt(timeline, seconds) {
  const segs = Array.isArray(timeline?.segments) ? timeline.segments : [];
  if (!segs.length) return null;
  const total = Number(timeline.totalSeconds) || segs[segs.length - 1].end;
  const t = Math.max(0, Math.min(total, Number(seconds) || 0));

  let index = segs.findIndex((seg) => t >= seg.start && t < seg.end);
  if (index < 0) index = t >= total ? segs.length - 1 : 0;

  const segment = segs[index];
  const localTime = round3(Math.max(0, t - segment.start));
  const progress = segment.duration > 0 ? Math.max(0, Math.min(1, localTime / segment.duration)) : 0;
  const captions = Array.isArray(timeline.captions) ? timeline.captions : [];
  const activeCaption = captions.find((c) => t >= c.start && t <= c.end) || null;

  return { index, segment, localTime, progress, activeCaption };
}

/** Format seconds into a crisp `MM:SS.t` display timecode. */
export function formatTimecode(seconds) {
  const safe = Math.max(0, Number.isFinite(Number(seconds)) ? Number(seconds) : 0);
  const tenthsTotal = Math.round(safe * 10);
  const wholeSeconds = Math.floor(tenthsTotal / 10);
  const tenths = tenthsTotal % 10;
  const mins = Math.floor(wholeSeconds / 60);
  const secs = wholeSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}
