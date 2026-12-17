// Portable path and auto-rebase layer for AnythingO Studio:
// - Stores paths inside a film, project or sound folder as normalized POSIX relative paths (e.g. "03-stills/shot-1.png").
// - On read, expands relative paths against the current root, keeps existing external paths as-is, and transparently
//   recovers missing legacy absolute paths when a folder was moved, renamed or copied to another drive or PC.
// - Rejects Windows/POSIX UNC network paths so Studio never probes SMB shares over the network.
import { existsSync as fsExistsSync } from 'node:fs';
import path from 'node:path';

/** Known Studio subfolder markers used to auto-rebase legacy absolute paths when a folder moves. */
export const STUDIO_SUBFOLDER_MARKERS = Object.freeze([
  '01-story',
  '02-look',
  '02-cast',
  '03-stills',
  '04-layout',
  '05-voice',
  '05-music',
  '05-sound',
  '06-video',
  '07-export',
  '07-edit',
  'media',
  'stills',
  '3d-scenes',
  'flows',
  'scenes',
  'edits',
  'outputs',
  'narrators',
  'assets',
  'takes',
  'threejs_render',
]);

const UNC_ERROR = 'Network folders (\\\\server\\share) are not supported. Choose a folder on this computer.';

/** True for UNC network paths (\\server\share, //server/share, \/server\share, /\server/share, \\?\UNC\...), false for normal local paths. */
export function isUncPath(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^[\\/]{2}\?[\\/]UNC[\\/]/i.test(trimmed)) return true;
  if (/^\\\\\?\\[A-Za-z]:\\/.test(trimmed)) return false;
  return /^[\\/]{2}/.test(trimmed);
}

/** True when a path is absolute on either Windows (D:\...) or POSIX (/...). */
export function isAbsoluteAny(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return /^(?:[A-Za-z]:[\\/]|[\\/]{2}|\/)/.test(trimmed);
}

const isWinDrive = (value) => typeof value === 'string' && /^[A-Za-z]:[\\/]/.test(value.trim());

function pathFlavor(root, target, platform = process.platform) {
  const win = platform === 'win32' || isWinDrive(root) || isWinDrive(target);
  return { win, p: win ? path.win32 : path.posix };
}

function splitResolved(resolved, p) {
  const parsed = p.parse(resolved);
  const rest = resolved.slice(parsed.root.length);
  const segments = rest ? rest.split(/[\\/]+/).filter(Boolean) : [];
  return { root: parsed.root, segments };
}

/**
 * True when `target` is inside `root` (or equal to `root` when `allowEqual` is true).
 * Handles Windows case-insensitivity and cross-drive checks, and always rejects UNC paths.
 */
export function isInsidePath(root, target, { allowEqual = false, platform = process.platform } = {}) {
  if (typeof root !== 'string' || typeof target !== 'string') return false;
  if (!root.trim() || !target.trim()) return false;
  if (isUncPath(root) || isUncPath(target)) return false;
  // Cross-OS absolute mismatch (e.g. Windows drive vs POSIX root)
  const rootWin = isWinDrive(root);
  const targetWin = isWinDrive(target);
  if (isAbsoluteAny(root) && isAbsoluteAny(target) && rootWin !== targetWin) return false;

  const { win, p } = pathFlavor(root, target, platform);
  const resRoot = p.resolve(root);
  const resTarget = p.resolve(resRoot, target);
  const a = splitResolved(resRoot, p);
  const b = splitResolved(resTarget, p);
  const norm = (s) => (win ? s.toLowerCase() : s);

  if (norm(a.root) !== norm(b.root)) return false;
  if (b.segments.length < a.segments.length) return false;
  if (!allowEqual && b.segments.length === a.segments.length) return false;
  for (let i = 0; i < a.segments.length; i += 1) {
    if (norm(a.segments[i]) !== norm(b.segments[i])) return false;
  }
  return true;
}

/**
 * Converts a file path into its stored form relative to `root`:
 * - Inside `root`: normalized POSIX relative path (e.g. "03-stills/shot 1.png"), preserving original filename casing.
 * - Equal to `root`: ".".
 * - Outside `root`: keeps original absolute path untouched.
 * - UNC `file`: returns "" (rejected). UNC `root`: throws a plain error.
 */
export function toStoredPath(root, file, { platform = process.platform } = {}) {
  if (typeof root === 'string' && isUncPath(root)) throw new Error(UNC_ERROR);
  if (typeof file !== 'string' || !file.trim()) return '';
  if (isUncPath(file)) return '';
  if (typeof root !== 'string' || !root.trim()) return file;

  const rootWin = isWinDrive(root);
  const fileWin = isWinDrive(file);
  if (isAbsoluteAny(file) && isAbsoluteAny(root) && rootWin !== fileWin) return file;

  const { win, p } = pathFlavor(root, file, platform);
  const resRoot = p.resolve(root);
  const input = isAbsoluteAny(file) ? file : file.replace(/[\\/]+/g, p.sep);
  const resFile = p.resolve(resRoot, input);

  const a = splitResolved(resRoot, p);
  const b = splitResolved(resFile, p);
  const norm = (s) => (win ? s.toLowerCase() : s);

  if (norm(a.root) !== norm(b.root) || b.segments.length < a.segments.length) {
    return isAbsoluteAny(file) ? file : resFile;
  }
  for (let i = 0; i < a.segments.length; i += 1) {
    if (norm(a.segments[i]) !== norm(b.segments[i])) {
      return isAbsoluteAny(file) ? file : resFile;
    }
  }
  const relSegments = b.segments.slice(a.segments.length);
  return relSegments.length ? relSegments.join('/') : '.';
}

function rawPathSegments(stored) {
  const cleaned = stored.trim().replace(/^[A-Za-z]:[\\/]*/, '').replace(/^[\\/]+/, '');
  return cleaned ? cleaned.split(/[\\/]+/).filter(Boolean) : [];
}

/**
 * Resolves a stored path against `root`:
 * (a) Relative path -> resolved inside `root` (traversal escaping `root` is rejected as "").
 * (b) Existing legacy absolute path -> returned as-is.
 * (c) Missing legacy absolute path -> checks known Studio subfolder markers against `root` and resolves transparently
 *     if found on disk (never escaping `root`, never probing UNC paths).
 */
export function fromStoredPath(root, stored, {
  existsSync = fsExistsSync,
  markers = STUDIO_SUBFOLDER_MARKERS,
  platform = process.platform,
  matchTrailingSegments = 0,
} = {}) {
  if (typeof root === 'string' && isUncPath(root)) throw new Error(UNC_ERROR);
  if (typeof stored !== 'string' || !stored.trim()) return '';
  if (isUncPath(stored)) return '';
  if (typeof root !== 'string' || !root.trim()) return stored;

  const { win, p } = pathFlavor(root, '', platform);
  const resRoot = p.resolve(root);

  // (a) Relative path
  if (!isAbsoluteAny(stored)) {
    const candidate = p.resolve(resRoot, stored.replace(/[\\/]+/g, p.sep));
    if (!isInsidePath(resRoot, candidate, { allowEqual: true, platform: win ? 'win32' : 'posix' })) return '';
    return candidate;
  }

  // (b) Existing legacy absolute path
  try {
    if (existsSync(stored)) return stored;
  } catch {
    // Unreadable path: fall through to auto-rebase check
  }

  // (c) Missing legacy absolute path: probe Studio subfolder markers under current root
  const segments = rawPathSegments(stored);
  const markerSet = new Set(
    (markers || []).map((m) => String(m || '').replace(/[\\/]+$/g, '').toLowerCase()).filter(Boolean),
  );
  const checkCandidate = (suffix) => {
    if (!suffix.length || suffix.some((seg) => seg === '..' || seg === '.')) return '';
    const candidate = p.resolve(resRoot, ...suffix);
    if (!isInsidePath(resRoot, candidate, { allowEqual: false, platform: win ? 'win32' : 'posix' })) return '';
    try {
      return existsSync(candidate) ? candidate : '';
    } catch {
      return '';
    }
  };

  for (let i = 0; i < segments.length; i += 1) {
    if (!markerSet.has(segments[i].toLowerCase())) continue;
    const hit = checkCandidate(segments.slice(i));
    if (hit) return hit;
  }

  // Optional trailing-segment recovery (for Sound library files directly inside root or song subfolders)
  if (matchTrailingSegments > 0) {
    const maxDepth = Math.min(matchTrailingSegments, segments.length);
    for (let depth = maxDepth; depth >= 1; depth -= 1) {
      const hit = checkCandidate(segments.slice(-depth));
      if (hit) return hit;
    }
  }

  return stored;
}

// ---- Domain rebase (read) & relativize (write) helpers --------------------------------------------------------------

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function makeMapper(root, opts = {}) {
  const write = opts?.mode === 'write';
  return (value) => {
    if (typeof value !== 'string' || !value.trim()) return value;
    return write ? toStoredPath(root, value, opts) : fromStoredPath(root, value, opts);
  };
}

function mapArrayStrings(list, mapPath) {
  if (Array.isArray(list)) return list.map((item) => (typeof item === 'string' ? mapPath(item) : item));
  if (typeof list === 'string') return list.trim() ? mapPath(list) : list;
  if (isPlainObject(list)) {
    const out = {};
    for (const [k, v] of Object.entries(list)) {
      if (typeof v === 'boolean') {
        const mappedKey = k.trim() ? mapPath(k) : k;
        out[mappedKey || k] = v;
      } else if (typeof v === 'string') {
        out[k] = v.trim() ? mapPath(v) : v;
      } else {
        out[k] = v;
      }
    }
    return out;
  }
  return list;
}

function mapStringRecord(record, mapPath) {
  if (!isPlainObject(record)) return record;
  const out = {};
  for (const [k, v] of Object.entries(record)) out[k] = typeof v === 'string' ? mapPath(v) : v;
  return out;
}

function mapShotInline(shot, mapPath) {
  if (!isPlainObject(shot)) return shot;
  const next = { ...shot };
  for (const key of ['start', 'end', 'picked', 'card']) {
    if (typeof next[key] === 'string' && next[key]) next[key] = mapPath(next[key]);
  }
  if (next.between !== undefined) next.between = mapArrayStrings(next.between, mapPath);
  if (next.otherStills !== undefined) next.otherStills = mapArrayStrings(next.otherStills, mapPath);
  if (next.audio !== undefined) next.audio = mapArrayStrings(next.audio, mapPath);
  if (Array.isArray(next.takes)) {
    next.takes = next.takes.map((t) => (isPlainObject(t) && typeof t.file === 'string' ? { ...t, file: mapPath(t.file) } : t));
  }
  return next;
}

/** Rebases (mode='read') or relativizes (mode='write') all path fields in flows-film-details.json, including frameChecks keys. */
export function rebaseFilmDetails(root, details, opts = {}) {
  if (!isPlainObject(details)) return details;
  const mapPath = makeMapper(root, opts);
  const out = { ...details };

  if (isPlainObject(details.shotFrames)) {
    out.shotFrames = Object.fromEntries(
      Object.entries(details.shotFrames).map(([id, frames]) => [id, mapStringRecord(frames, mapPath)]),
    );
  }
  if (isPlainObject(details.shotVideos)) out.shotVideos = mapStringRecord(details.shotVideos, mapPath);
  if (isPlainObject(details.shotVoices)) {
    out.shotVoices = Object.fromEntries(
      Object.entries(details.shotVoices).map(([id, list]) => [id, mapArrayStrings(list, mapPath)]),
    );
  }
  if (isPlainObject(details.characterVoices)) out.characterVoices = mapStringRecord(details.characterVoices, mapPath);
  if (isPlainObject(details.voicePicks)) {
    out.voicePicks = Object.fromEntries(
      Object.entries(details.voicePicks).map(([name, pick]) => [
        name,
        isPlainObject(pick) && typeof pick.file === 'string' ? { ...pick, file: mapPath(pick.file) } : pick,
      ]),
    );
  }
  if (isPlainObject(details.characters)) {
    out.characters = Object.fromEntries(
      Object.entries(details.characters).map(([key, c]) => {
        if (!isPlainObject(c)) return [key, c];
        const next = { ...c };
        if (typeof next.image === 'string' && next.image) next.image = mapPath(next.image);
        if (isPlainObject(next.voice)) {
          next.voice = {
            ...next.voice,
            ...(typeof next.voice.reference === 'string' && next.voice.reference ? { reference: mapPath(next.voice.reference) } : {}),
          };
        }
        return [key, next];
      }),
    );
  }
  if (isPlainObject(details.locations)) {
    out.locations = Object.fromEntries(
      Object.entries(details.locations).map(([key, l]) => {
        if (!isPlainObject(l)) return [key, l];
        const next = { ...l };
        if (typeof next.image === 'string' && next.image) next.image = mapPath(next.image);
        if (typeof next.model === 'string' && next.model) next.model = mapPath(next.model);
        if (Array.isArray(next.angles)) {
          next.angles = next.angles.map((angle) => (
            isPlainObject(angle) && typeof angle.image === 'string' && angle.image
              ? { ...angle, image: mapPath(angle.image) }
              : angle
          ));
        }
        return [key, next];
      }),
    );
  }
  if (isPlainObject(details.scenePictures)) {
    out.scenePictures = Object.fromEntries(
      Object.entries(details.scenePictures).map(([sceneId, list]) => [sceneId, mapArrayStrings(list, mapPath)]),
    );
  }
  if (isPlainObject(details.scenePlaces)) {
    out.scenePlaces = Object.fromEntries(
      Object.entries(details.scenePlaces).map(([sceneId, places]) => [sceneId, mapStringRecord(places, mapPath)]),
    );
  }
  if (isPlainObject(details.lastFrames)) {
    out.lastFrames = Object.fromEntries(
      Object.entries(details.lastFrames).map(([id, entry]) => {
        if (!isPlainObject(entry)) return [id, entry];
        return [id, {
          ...entry,
          ...(typeof entry.video === 'string' && entry.video ? { video: mapPath(entry.video) } : {}),
          ...(typeof entry.file === 'string' && entry.file ? { file: mapPath(entry.file) } : {}),
        }];
      }),
    );
  }
  if (isPlainObject(details.continuity)) {
    out.continuity = Object.fromEntries(
      Object.entries(details.continuity).map(([id, entry]) => {
        if (!isPlainObject(entry)) return [id, entry];
        const next = { ...entry };
        if (isPlainObject(entry.used)) {
          next.used = {
            ...entry.used,
            ...(typeof entry.used.video === 'string' && entry.used.video ? { video: mapPath(entry.used.video) } : {}),
            ...(typeof entry.used.file === 'string' && entry.used.file ? { file: mapPath(entry.used.file) } : {}),
          };
        }
        return [id, next];
      }),
    );
  }
  if (isPlainObject(details.shotRoutes)) {
    out.shotRoutes = Object.fromEntries(
      Object.entries(details.shotRoutes).map(([id, route]) => {
        if (!isPlainObject(route)) return [id, route];
        return [id, { ...route, ...(route.layout !== undefined && route.layout !== null ? { layout: mapArrayStrings(route.layout, mapPath) } : {}) }];
      }),
    );
  }
  if (isPlainObject(details.drawnFrames)) {
    out.drawnFrames = Object.fromEntries(
      Object.entries(details.drawnFrames).map(([id, list]) => [id, mapArrayStrings(list, mapPath)]),
    );
  }
  if (isPlainObject(details.frameChecks)) {
    out.frameChecks = Object.fromEntries(
      Object.entries(details.frameChecks).map(([id, check]) => {
        if (!isPlainObject(check)) return [id, check];
        const next = { ...check };
        if (isPlainObject(check.files)) {
          const rekeyed = {};
          for (const [fileKey, verdict] of Object.entries(check.files)) {
            const mappedKey = mapPath(fileKey);
            if (mappedKey) rekeyed[mappedKey] = isPlainObject(verdict) ? { ...verdict } : verdict;
          }
          next.files = rekeyed;
        }
        return [id, next];
      }),
    );
  }
  if (Array.isArray(details.shots)) out.shots = details.shots.map((s) => mapShotInline(s, mapPath));
  if (Array.isArray(details.scenes)) {
    out.scenes = details.scenes.map((sc) => (
      isPlainObject(sc) && Array.isArray(sc.shots)
        ? { ...sc, shots: sc.shots.map((s) => mapShotInline(s, mapPath)) }
        : sc
    ));
  }

  return out;
}

export const relativizeFilmDetails = (root, details, opts = {}) => rebaseFilmDetails(root, details, { ...opts, mode: 'write' });

/** Rebases (mode='read') or relativizes (mode='write') flows-board.json shot picks. */
export function rebaseBoardNotes(root, notes, opts = {}) {
  if (!isPlainObject(notes)) return notes;
  const mapPath = makeMapper(root, opts);
  const out = { ...notes };
  if (isPlainObject(notes.shots)) {
    out.shots = Object.fromEntries(
      Object.entries(notes.shots).map(([id, shot]) => {
        if (!isPlainObject(shot)) return [id, shot];
        return [id, typeof shot.pick === 'string' && shot.pick ? { ...shot, pick: mapPath(shot.pick) } : { ...shot }];
      }),
    );
  }
  return out;
}

export const relativizeBoardNotes = (root, notes, opts = {}) => rebaseBoardNotes(root, notes, { ...opts, mode: 'write' });

function mapCutGrade(grade, mapPath) {
  if (!isPlainObject(grade)) return grade;
  return typeof grade.lut === 'string' && grade.lut ? { ...grade, lut: mapPath(grade.lut) } : { ...grade };
}

function mapCutItem(item, mapPath) {
  if (!isPlainObject(item)) return item;
  const next = { ...item };
  if (typeof next.path === 'string' && next.path) next.path = mapPath(next.path);
  if (isPlainObject(next.grade)) next.grade = mapCutGrade(next.grade, mapPath);
  return next;
}

function mapCutCommand(cmd, mapPath) {
  if (!isPlainObject(cmd)) return cmd;
  const next = { ...cmd };
  if (typeof next.path === 'string' && next.path) next.path = mapPath(next.path);
  if (typeof next.lut === 'string' && next.lut) next.lut = mapPath(next.lut);
  if (isPlainObject(next.grade)) next.grade = mapCutGrade(next.grade, mapPath);
  if (Array.isArray(next.commands)) next.commands = next.commands.map((c) => mapCutCommand(c, mapPath));
  if (Array.isArray(next.clips)) {
    next.clips = next.clips.map((clip) => (
      isPlainObject(clip)
        ? {
          ...clip,
          ...(typeof clip.path === 'string' && clip.path ? { path: mapPath(clip.path) } : {}),
          ...(isPlainObject(clip.grade) ? { grade: mapCutGrade(clip.grade, mapPath) } : {}),
        }
        : clip
    ));
  }
  if (isPlainObject(next.item)) next.item = mapCutItem(next.item, mapPath);
  if (isPlainObject(next.lane) && Array.isArray(next.lane.items)) {
    next.lane = { ...next.lane, items: next.lane.items.map((item) => mapCutItem(item, mapPath)) };
  }
  return next;
}

function mapCutHistoryEntry(entry, mapPath) {
  if (!isPlainObject(entry)) return entry;
  const next = { ...entry };
  if (isPlainObject(entry.do)) next.do = mapCutCommand(entry.do, mapPath);
  if (isPlainObject(entry.undo)) next.undo = mapCutCommand(entry.undo, mapPath);
  if (isPlainObject(entry.media)) {
    const media = {};
    for (const [fileKey, info] of Object.entries(entry.media)) {
      const mapped = mapPath(fileKey);
      if (mapped) media[mapped] = isPlainObject(info) ? { ...info } : info;
    }
    next.media = media;
  }
  return next;
}

/** Rebases (mode='read') or relativizes (mode='write') 07-export/*.cut.json lanes and undo/redo history. */
export function rebaseCut(root, cut, opts = {}) {
  if (!isPlainObject(cut)) return cut;
  const mapPath = makeMapper(root, opts);
  const out = { ...cut };
  if (Array.isArray(cut.lanes)) {
    out.lanes = cut.lanes.map((lane) => (
      isPlainObject(lane) && Array.isArray(lane.items)
        ? { ...lane, items: lane.items.map((item) => mapCutItem(item, mapPath)) }
        : lane
    ));
  }
  if (isPlainObject(cut.history)) {
    out.history = {
      ...cut.history,
      ...(Array.isArray(cut.history.undo) ? { undo: cut.history.undo.map((e) => mapCutHistoryEntry(e, mapPath)) } : {}),
      ...(Array.isArray(cut.history.redo) ? { redo: cut.history.redo.map((e) => mapCutHistoryEntry(e, mapPath)) } : {}),
    };
  }
  return out;
}

export const relativizeCut = (root, cut, opts = {}) => rebaseCut(root, cut, { ...opts, mode: 'write' });

/** Unwraps a project-store `.scene` envelope (`{ kind: 'scene', data: { ... } }`) into the inner scene plan. */
export function unwrapScenePlan(parsed) {
  if (
    parsed
    && typeof parsed === 'object'
    && !Array.isArray(parsed)
    && parsed.kind === 'scene'
    && parsed.data
    && typeof parsed.data === 'object'
    && !Array.isArray(parsed.data)
  ) {
    return parsed.data;
  }
  return parsed;
}

function makeSceneMapper(root, opts = {}) {
  if (opts?.mode === 'write') return makeMapper(root, opts);
  const exists = opts?.existsSync || fsExistsSync;
  const { win, p } = pathFlavor(root || '', '', opts?.platform || process.platform);
  const platform = win ? 'win32' : 'posix';
  const resRoot = typeof root === 'string' && root.trim() && !isUncPath(root) ? p.resolve(root) : '';
  const parentRoot = resRoot && /^(scenes|3d-scenes)$/i.test(p.basename(resRoot)) ? p.dirname(resRoot) : '';

  return (value) => {
    if (typeof value !== 'string' || !value.trim()) return value;
    const primary = fromStoredPath(root, value, opts);
    if (!parentRoot) return primary;
    if (isUncPath(value)) return '';

    if (!isAbsoluteAny(value)) {
      try { if (primary && exists(primary)) return primary; } catch { /* ignore */ }
      if (/^(?:\.\.)(?:[\\/]|$)/.test(value.trim())) {
        const candidate = p.resolve(resRoot, value.replace(/[\\/]+/g, p.sep));
        if (isInsidePath(parentRoot, candidate, { allowEqual: false, platform })) {
          try { if (exists(candidate)) return candidate; } catch { /* ignore */ }
        }
        return primary;
      }
      const viaParent = fromStoredPath(parentRoot, value, opts);
      try { if (viaParent && exists(viaParent)) return viaParent; } catch { /* ignore */ }
      return primary;
    }

    if (primary !== value) return primary;
    try { if (exists(value)) return value; } catch { /* ignore */ }
    const viaParent = fromStoredPath(parentRoot, value, opts);
    if (viaParent && viaParent !== value) {
      try { if (exists(viaParent)) return viaParent; } catch { /* ignore */ }
    }
    return primary;
  };
}

/** Rebases (mode='read') or relativizes (mode='write') 3d-scenes/*.scene characters, props, and music. */
export function rebaseScene(root, scene, opts = {}) {
  if (!isPlainObject(scene)) return scene;
  const mapPath = makeSceneMapper(root, opts);
  const out = { ...scene };
  if (Array.isArray(scene.characters)) {
    out.characters = scene.characters.map((c) => {
      if (!isPlainObject(c)) return c;
      const next = { ...c };
      for (const key of ['reference', 'model', 'originalModel']) {
        if (typeof next[key] === 'string' && next[key]) next[key] = mapPath(next[key]);
      }
      return next;
    });
  }
  if (Array.isArray(scene.props)) {
    out.props = scene.props.map((prop) => {
      if (!isPlainObject(prop)) return prop;
      return typeof prop.file === 'string' && prop.file ? { ...prop, file: mapPath(prop.file) } : { ...prop };
    });
  }
  if (isPlainObject(scene.music)) {
    out.music = typeof scene.music.file === 'string' && scene.music.file
      ? { ...scene.music, file: mapPath(scene.music.file) }
      : { ...scene.music };
  }
  return out;
}

export const relativizeScene = (root, scene, opts = {}) => rebaseScene(root, scene, { ...opts, mode: 'write' });

/** Rebases (mode='read') or relativizes (mode='write') flows-music.json chosen, cues, parts, and placed cues. */
export function rebaseMusic(root, music, opts = {}) {
  if (!isPlainObject(music)) return music;
  const mapPath = makeMapper(root, opts);
  const out = { ...music };
  if (typeof music.chosen === 'string' && music.chosen) out.chosen = mapPath(music.chosen);
  if (Array.isArray(music.cues)) {
    out.cues = music.cues.map((cue) => {
      if (!isPlainObject(cue)) return cue;
      const next = { ...cue };
      if (typeof next.file === 'string' && next.file) next.file = mapPath(next.file);
      if (typeof next.raw === 'string' && next.raw) next.raw = mapPath(next.raw);
      if (Array.isArray(next.parts)) {
        next.parts = next.parts.map((part) => (
          isPlainObject(part) && typeof part.file === 'string' && part.file ? { ...part, file: mapPath(part.file) } : part
        ));
      }
      return next;
    });
  }
  if (Array.isArray(music.placed)) {
    out.placed = music.placed.map((cue) => (
      isPlainObject(cue) && typeof cue.file === 'string' && cue.file ? { ...cue, file: mapPath(cue.file) } : cue
    ));
  }
  return out;
}

export const relativizeMusic = (root, music, opts = {}) => rebaseMusic(root, music, { ...opts, mode: 'write' });

/** Rebases (mode='read') or relativizes (mode='write') flows-sound-library.json items (including root & song takes). */
export function rebaseSoundLibrary(root, lib, opts = {}) {
  if (!isPlainObject(lib) && !Array.isArray(lib)) return lib;
  const effectiveOpts = opts?.mode === 'write'
    ? opts
    : { matchTrailingSegments: 3, ...opts };
  const mapPath = makeMapper(root, effectiveOpts);
  const mapItem = (item) => {
    if (!isPlainObject(item)) return item;
    const next = { ...item };
    if (typeof next.file === 'string' && next.file) next.file = mapPath(next.file);
    if (typeof next.folder === 'string' && next.folder) next.folder = mapPath(next.folder);
    if (isPlainObject(next.song)) {
      next.song = {
        ...next.song,
        ...(typeof next.song.wav === 'string' && next.song.wav ? { wav: mapPath(next.song.wav) } : {}),
        ...(typeof next.song.flac === 'string' && next.song.flac ? { flac: mapPath(next.song.flac) } : {}),
      };
    }
    return next;
  };
  if (Array.isArray(lib)) return lib.map(mapItem);
  return { ...lib, ...(Array.isArray(lib.items) ? { items: lib.items.map(mapItem) } : {}) };
}

export const relativizeSoundLibrary = (root, lib, opts = {}) => rebaseSoundLibrary(root, lib, { ...opts, mode: 'write' });

/** Rebases (mode='read') or relativizes (mode='write') flows-narrators.json calm/tense clips. */
export function rebaseNarrators(root, narrators, opts = {}) {
  if (!isPlainObject(narrators) && !Array.isArray(narrators)) return narrators;
  const mapPath = makeMapper(root, opts);
  const mapEntry = (n) => {
    if (!isPlainObject(n)) return n;
    const next = { ...n };
    if (typeof next.calm === 'string' && next.calm) next.calm = mapPath(next.calm);
    if (typeof next.tense === 'string' && next.tense) next.tense = mapPath(next.tense);
    return next;
  };
  if (Array.isArray(narrators)) return narrators.map(mapEntry);
  return { ...narrators, ...(Array.isArray(narrators.narrators) ? { narrators: narrators.narrators.map(mapEntry) } : {}) };
}

export const relativizeNarrators = (root, narrators, opts = {}) => rebaseNarrators(root, narrators, { ...opts, mode: 'write' });

/** Rebases (mode='read') or relativizes (mode='write') workflow (.flow) file attachments and project-local paths. */
export function rebaseWorkflow(root, workflow, opts = {}) {
  if (!isPlainObject(workflow)) return workflow;
  const mapPath = makeMapper(root, opts);
  const out = { ...workflow };
  if (typeof workflow.filmProject === 'string' && workflow.filmProject) out.filmProject = mapPath(workflow.filmProject);
  if (Array.isArray(workflow.nodes)) {
    out.nodes = workflow.nodes.map((node) => {
      if (!isPlainObject(node) || !isPlainObject(node.data)) return node;
      const data = { ...node.data };
      if (Array.isArray(data.files)) {
        data.files = data.files.map((f) => (
          isPlainObject(f) && typeof f.path === 'string' && f.path ? { ...f, path: mapPath(f.path) } : f
        ));
      }
      if (isPlainObject(data.execution)) {
        const ex = { ...data.execution };
        for (const key of ['cwd', 'motionFolder', 'motionLogo']) {
          if (typeof ex[key] === 'string' && ex[key]) ex[key] = mapPath(ex[key]);
        }
        data.execution = ex;
      }
      return { ...node, data };
    });
  }
  return out;
}

export const relativizeWorkflow = (root, workflow, opts = {}) => rebaseWorkflow(root, workflow, { ...opts, mode: 'write' });
