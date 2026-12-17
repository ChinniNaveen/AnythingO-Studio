// Missing-media detector, automatic sibling relinker, and SHA-256-deduplicated external-file collector.
// Scans Projects (.anythingo), Films (flows-film-details.json, flows-board.json, flows-music.json),
// Studio Cuts (*.cut.json), 3D Scenes (*.scene), and Sound libraries, never probes UNC paths, and never
// overwrites original external files or clobbers different files that happen to share a name and byte size.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync as fsExistsSync, lstatSync as fsLstatSync, readdirSync as fsReaddirSync } from 'node:fs';
import { lstat, mkdir, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fromStoredPath, isAbsoluteAny, isInsidePath, isUncPath, toStoredPath } from './path-rel.mjs';

const UNC_ERROR = 'Network folders (\\\\server\\share) are not supported. Choose a folder on this computer.';
const RESERVED_WIN_NAMES = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);
const SKIP_WALK_DIRS = new Set(['.git', '.history', '.cut-cache', 'node_modules']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const FILE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|svg|mp4|mov|webm|mkv|avi|m4v|wav|mp3|m4a|ogg|flac|glb|gltf|flow|scene|json|anythingo|html|txt|md)$/i;

function looksLikeFilePath(value) {
  if (typeof value !== 'string') return false;
  const s = value.trim();
  if (!s) return false;
  if (s.includes('/') || s.includes('\\') || /^[A-Za-z]:/.test(s)) return true;
  return FILE_EXT_RE.test(s);
}

function samePath(a, b, platform = process.platform) {
  if (!a || !b) return false;
  const win = platform === 'win32' || /^[A-Za-z]:[\\/]/.test(a) || /^[A-Za-z]:[\\/]/.test(b);
  const p = win ? path.win32 : path.posix;
  const na = p.normalize(a);
  const nb = p.normalize(b);
  return win ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

function safeFileBase(filePath) {
  const parsed = path.parse(String(filePath || 'file'));
  let stem = parsed.name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 80) || 'file';
  if (RESERVED_WIN_NAMES.test(stem)) stem = `${stem}_file`;
  const ext = parsed.ext.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').slice(0, 16);
  return { stem, ext };
}

function buildHeadline({ total, missingCount, externalCount }) {
  const parts = [];
  if (missingCount > 0) {
    parts.push(`${missingCount} file${missingCount === 1 ? '' : 's'} couldn't be found`);
  }
  if (externalCount > 0) {
    parts.push(`${externalCount} file${externalCount === 1 ? ' lives' : 's live'} outside this project`);
  }
  if (parts.length) return parts.join(' · ');
  return total > 0 ? `All ${total} files look good.` : 'No linked files yet.';
}

/**
 * Scans all referenced media across a project, film, board, music list, cut, 3D scene, and sound library.
 * Classifies each reference into `{ ok, missing, external }` with `{ refId, kind, label, storedPath, resolvedPath, sourceFile }`.
 */
export function scanWorkspaceMedia({
  projectFile = '',
  projectData = null,
  filmRoot = '',
  filmDetails = null,
  board = null,
  music = null,
  cut = null,
  cutFile = '',
  scene = null,
  sceneFile = '',
  soundRoot = '',
  soundLibrary = null,
  narrators = null,
  existsSync = fsExistsSync,
} = {}) {
  for (const r of [projectFile, filmRoot, cutFile, sceneFile, soundRoot]) {
    if (r && isUncPath(r)) throw new Error(UNC_ERROR);
  }

  const projectRoot = projectFile ? path.dirname(path.resolve(projectFile)) : '';
  const resolvedFilmRoot = filmRoot
    ? path.resolve(filmRoot)
    : (typeof board?.root === 'string' && board.root && !isUncPath(board.root) ? path.resolve(board.root) : '');
  const resolvedSoundRoot = soundRoot ? path.resolve(soundRoot) : '';

  const cutFallbackRoot = cutFile ? path.dirname(path.resolve(cutFile)) : '';
  const sceneFallbackRoot = sceneFile ? path.dirname(path.resolve(sceneFile)) : '';

  const ownedRoots = [projectRoot, resolvedFilmRoot, resolvedSoundRoot].filter(Boolean);
  if (!ownedRoots.length) {
    if (cutFallbackRoot) ownedRoots.push(cutFallbackRoot);
    if (sceneFallbackRoot) ownedRoots.push(sceneFallbackRoot);
  }

  const ok = [];
  const missing = [];
  const external = [];
  const seen = new Set();

  const inspect = ({ refId, kind, label, storedPath, baseRoot, sourceFile, matchTrailingSegments = 0 }) => {
    if (typeof storedPath !== 'string' || !storedPath.trim()) return;
    const dedupKey = `${sourceFile}|${refId}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);

    if (isUncPath(storedPath)) {
      missing.push({
        refId,
        kind,
        label,
        storedPath,
        resolvedPath: '',
        sourceFile,
        blocked: true,
        reason: 'Network paths are not supported.',
      });
      return;
    }

    const resolvedPath = fromStoredPath(baseRoot, storedPath, { existsSync, matchTrailingSegments });
    if (!resolvedPath) {
      missing.push({
        refId,
        kind,
        label,
        storedPath,
        resolvedPath: '',
        sourceFile,
        blocked: true,
        reason: 'Path escapes the workspace folder.',
      });
      return;
    }

    let present = false;
    try { present = !!existsSync(resolvedPath); } catch { present = false; }

    const entry = { refId, kind, label, storedPath, resolvedPath, sourceFile };
    if (!present) {
      missing.push(entry);
      return;
    }

    const inside = ownedRoots.length === 0 || ownedRoots.some((r) => isInsidePath(r, resolvedPath, { allowEqual: true }));
    if (inside) ok.push(entry);
    else external.push(entry);
  };

  // 1. Project (.anythingo)
  if (isPlainObject(projectData)) {
    const src = projectFile || 'project.anythingo';
    if (typeof projectData.film === 'string' && projectData.film) {
      inspect({ refId: 'project:film', kind: 'film', label: 'Linked film', storedPath: projectData.film, baseRoot: projectRoot, sourceFile: src });
    }
    if (Array.isArray(projectData.workflows)) {
      projectData.workflows.forEach((wf, wIdx) => {
        if (!isPlainObject(wf)) return;
        const wfName = wf.name || `Workflow ${wIdx + 1}`;
        if (typeof wf.file === 'string' && wf.file) {
          inspect({ refId: `project:workflow:${wIdx}:file`, kind: 'workflow', label: wfName, storedPath: wf.file, baseRoot: projectRoot, sourceFile: src });
        }
        if (typeof wf.filmProject === 'string' && wf.filmProject) {
          inspect({ refId: `project:workflow:${wIdx}:film`, kind: 'film', label: `${wfName} film`, storedPath: wf.filmProject, baseRoot: projectRoot, sourceFile: src });
        }
        const wfSrc = wf.file && projectRoot ? fromStoredPath(projectRoot, wf.file, { existsSync }) || src : src;
        if (Array.isArray(wf.nodes)) {
          wf.nodes.forEach((node, nIdx) => {
            const nodeId = node?.id || `node-${nIdx}`;
            const files = node?.data?.files;
            if (Array.isArray(files)) {
              files.forEach((f, fIdx) => {
                if (typeof f?.path === 'string' && f.path) {
                  inspect({
                    refId: `workflow:${wIdx}:node:${nodeId}:file:${fIdx}`,
                    kind: 'workflow-file',
                    label: f.name || path.basename(f.path),
                    storedPath: f.path,
                    baseRoot: projectRoot || resolvedFilmRoot,
                    sourceFile: wfSrc,
                  });
                }
              });
            }
            const logo = node?.data?.execution?.motionLogo;
            if (typeof logo === 'string' && logo) {
              inspect({
                refId: `workflow:${wIdx}:node:${nodeId}:motionLogo`,
                kind: 'image',
                label: `${node?.data?.title || wfName} logo`,
                storedPath: logo,
                baseRoot: projectRoot || resolvedFilmRoot,
                sourceFile: wfSrc,
              });
            }
          });
        }
      });
    }
    for (const partKey of ['scenes', 'edits']) {
      if (Array.isArray(projectData[partKey])) {
        projectData[partKey].forEach((part, idx) => {
          if (typeof part?.file === 'string' && part.file) {
            inspect({
              refId: `project:${partKey}:${idx}:file`,
              kind: partKey === 'scenes' ? 'scene' : 'cut',
              label: part.name || path.basename(part.file),
              storedPath: part.file,
              baseRoot: projectRoot,
              sourceFile: src,
            });
          }
        });
      }
    }
    if (Array.isArray(projectData.missing)) {
      projectData.missing.forEach((part, idx) => {
        if (!isPlainObject(part) || typeof part.file !== 'string') return;
        const refId = `project:missing:${idx}:${part.file}`;
        const dedupKey = `${src}|${refId}`;
        if (seen.has(dedupKey)) return;
        seen.add(dedupKey);
        const resolvedPath = projectRoot && !isUncPath(part.file)
          ? fromStoredPath(projectRoot, part.file, { existsSync })
          : '';
        missing.push({
          refId,
          kind: part.key || 'project-part',
          label: part.name || path.basename(part.file),
          storedPath: part.file,
          resolvedPath,
          sourceFile: src,
          reason: part.why || 'The file is gone.',
        });
      });
    }
  }

  const removedShots = new Set(Array.isArray(filmDetails?.removedShots) ? filmDetails.removedShots.map((x) => String(x)) : []);
  const removedScenes = new Set(Array.isArray(filmDetails?.removedScenes) ? filmDetails.removedScenes.map((x) => String(x)) : []);
  const removedLocations = new Set(Array.isArray(filmDetails?.removedLocations) ? filmDetails.removedLocations.map((x) => String(x)) : []);
  const shotSceneMap = new Map();
  if (isPlainObject(filmDetails)) {
    if (Array.isArray(filmDetails.shots)) {
      for (const s of filmDetails.shots) {
        if (isPlainObject(s) && s.id && s.scene != null) shotSceneMap.set(String(s.id), String(s.scene));
      }
    }
    if (isPlainObject(filmDetails.shotMoves)) {
      for (const [id, mv] of Object.entries(filmDetails.shotMoves)) {
        if (isPlainObject(mv) && mv.scene != null) shotSceneMap.set(String(id), String(mv.scene));
      }
    }
  }
  if (Array.isArray(board?.shots)) {
    for (const s of board.shots) {
      if (isPlainObject(s) && (s.id || s.number) && s.scene != null) {
        const k = String(s.id || s.number);
        if (!shotSceneMap.has(k)) shotSceneMap.set(k, String(s.scene));
      }
    }
  }
  const isShotRemoved = (shotId, explicitScene = null) => {
    const id = String(shotId || '');
    if (!id) return false;
    if (removedShots.has(id)) return true;
    if (removedScenes.size === 0) return false;
    if (explicitScene != null && explicitScene !== '') return removedScenes.has(String(explicitScene));
    if (shotSceneMap.has(id)) return removedScenes.has(shotSceneMap.get(id));
    const dot = id.indexOf('.');
    if (dot > 0) return removedScenes.has(id.slice(0, dot));
    return false;
  };

  // 2. Film details (flows-film-details.json)
  if (isPlainObject(filmDetails)) {
    const src = resolvedFilmRoot ? path.join(resolvedFilmRoot, 'flows-film-details.json') : 'flows-film-details.json';
    const base = resolvedFilmRoot || projectRoot;

    if (isPlainObject(filmDetails.shotFrames)) {
      for (const [shotId, frames] of Object.entries(filmDetails.shotFrames)) {
        if (isShotRemoved(shotId) || !isPlainObject(frames)) continue;
        for (const [slot, filePath] of Object.entries(frames)) {
          inspect({ refId: `details:shotFrames:${shotId}:${slot}`, kind: 'frame', label: `Shot ${shotId} ${slot} frame`, storedPath: filePath, baseRoot: base, sourceFile: src });
        }
      }
    }
    if (isPlainObject(filmDetails.shotVideos)) {
      for (const [shotId, filePath] of Object.entries(filmDetails.shotVideos)) {
        if (isShotRemoved(shotId)) continue;
        inspect({ refId: `details:shotVideos:${shotId}`, kind: 'video', label: `Shot ${shotId} video`, storedPath: filePath, baseRoot: base, sourceFile: src });
      }
    }
    if (isPlainObject(filmDetails.shotVoices)) {
      for (const [shotId, list] of Object.entries(filmDetails.shotVoices)) {
        if (isShotRemoved(shotId) || !Array.isArray(list)) continue;
        list.forEach((filePath, idx) => {
          inspect({ refId: `details:shotVoices:${shotId}:${idx}`, kind: 'voice', label: `Shot ${shotId} voice ${idx + 1}`, storedPath: filePath, baseRoot: base, sourceFile: src });
        });
      }
    }
    if (isPlainObject(filmDetails.characterVoices)) {
      for (const [name, filePath] of Object.entries(filmDetails.characterVoices)) {
        inspect({ refId: `details:characterVoices:${name}`, kind: 'voice', label: `${name} voice`, storedPath: filePath, baseRoot: base, sourceFile: src });
      }
    }
    if (isPlainObject(filmDetails.voicePicks)) {
      for (const [name, pick] of Object.entries(filmDetails.voicePicks)) {
        if (isPlainObject(pick)) {
          inspect({ refId: `details:voicePicks:${name}`, kind: 'voice', label: `${name} voice reference`, storedPath: pick.file, baseRoot: base, sourceFile: src });
        }
      }
    }
    if (isPlainObject(filmDetails.characters)) {
      for (const [key, c] of Object.entries(filmDetails.characters)) {
        if (!isPlainObject(c)) continue;
        const name = c.name || key;
        inspect({ refId: `details:characters:${key}:image`, kind: 'character-image', label: `${name} picture`, storedPath: c.image, baseRoot: base, sourceFile: src });
        if (isPlainObject(c.voice)) {
          inspect({ refId: `details:characters:${key}:voice`, kind: 'voice', label: `${name} voice reference`, storedPath: c.voice.reference, baseRoot: base, sourceFile: src });
        }
      }
    }
    if (isPlainObject(filmDetails.locations)) {
      for (const [key, loc] of Object.entries(filmDetails.locations)) {
        if (removedLocations.has(String(key)) || !isPlainObject(loc)) continue;
        const name = loc.name || key;
        inspect({ refId: `details:locations:${key}:image`, kind: 'scene-picture', label: `${name} picture`, storedPath: loc.image, baseRoot: base, sourceFile: src });
        inspect({ refId: `details:locations:${key}:model`, kind: 'model-3d', label: `${name} 3D model`, storedPath: loc.model, baseRoot: base, sourceFile: src });
        if (Array.isArray(loc.angles)) {
          loc.angles.forEach((angle, idx) => {
            if (!isPlainObject(angle) || !angle.image) return;
            const angleId = angle.id || idx;
            const angleLabel = angle.label || `Angle ${idx + 1}`;
            inspect({
              refId: `details:locations:${key}:angle:${angleId}`,
              kind: 'scene-picture',
              label: `${name} (${angleLabel})`,
              storedPath: angle.image,
              baseRoot: base,
              sourceFile: src,
            });
          });
        }
      }
    }
    if (isPlainObject(filmDetails.scenePictures)) {
      for (const [sceneId, list] of Object.entries(filmDetails.scenePictures)) {
        if (removedScenes.has(String(sceneId)) || !Array.isArray(list)) continue;
        list.forEach((filePath, idx) => {
          inspect({ refId: `details:scenePictures:${sceneId}:${idx}`, kind: 'scene-picture', label: `Scene ${sceneId} picture ${idx + 1}`, storedPath: filePath, baseRoot: base, sourceFile: src });
        });
      }
    }
    if (isPlainObject(filmDetails.scenePlaces)) {
      for (const [sceneId, places] of Object.entries(filmDetails.scenePlaces)) {
        if (removedScenes.has(String(sceneId)) || !isPlainObject(places)) continue;
        for (const [place, filePath] of Object.entries(places)) {
          inspect({ refId: `details:scenePlaces:${sceneId}:${place}`, kind: 'scene-picture', label: `Scene ${sceneId} (${place})`, storedPath: filePath, baseRoot: base, sourceFile: src });
        }
      }
    }
    if (isPlainObject(filmDetails.lastFrames)) {
      for (const [shotId, entry] of Object.entries(filmDetails.lastFrames)) {
        if (isShotRemoved(shotId) || !isPlainObject(entry)) continue;
        const currentVideo = filmDetails.shotVideos?.[shotId];
        if (currentVideo && entry.video) {
          const resolvedEntryVideo = (base && fromStoredPath(base, entry.video, { existsSync })) || entry.video;
          const resolvedCurrentVideo = (base && fromStoredPath(base, currentVideo, { existsSync })) || currentVideo;
          if (!samePath(entry.video, currentVideo) && !samePath(resolvedEntryVideo, resolvedCurrentVideo)) continue;
        }
        inspect({ refId: `details:lastFrames:${shotId}:video`, kind: 'video', label: `Shot ${shotId} last-frame video`, storedPath: entry.video, baseRoot: base, sourceFile: src });
        inspect({ refId: `details:lastFrames:${shotId}:file`, kind: 'frame', label: `Shot ${shotId} last frame`, storedPath: entry.file, baseRoot: base, sourceFile: src });
      }
    }
    if (isPlainObject(filmDetails.continuity)) {
      for (const [shotId, entry] of Object.entries(filmDetails.continuity)) {
        if (isShotRemoved(shotId) || !isPlainObject(entry?.used)) continue;
        inspect({ refId: `details:continuity:${shotId}:video`, kind: 'video', label: `Shot ${shotId} continuity video`, storedPath: entry.used.video, baseRoot: base, sourceFile: src });
        inspect({ refId: `details:continuity:${shotId}:file`, kind: 'frame', label: `Shot ${shotId} continuity frame`, storedPath: entry.used.file, baseRoot: base, sourceFile: src });
      }
    }
    if (isPlainObject(filmDetails.shotRoutes)) {
      for (const [shotId, route] of Object.entries(filmDetails.shotRoutes)) {
        if (isShotRemoved(shotId) || !Array.isArray(route?.layout)) continue;
        route.layout.forEach((filePath, idx) => {
          inspect({ refId: `details:shotRoutes:${shotId}:${idx}`, kind: 'layout', label: `Shot ${shotId} layout ${idx + 1}`, storedPath: filePath, baseRoot: base, sourceFile: src });
        });
      }
    }
  }

  // 3. Board (flows-board.json OR loaded readFilmBoard object)
  if (isPlainObject(board)) {
    const src = resolvedFilmRoot ? path.join(resolvedFilmRoot, 'flows-board.json') : 'flows-board.json';
    const base = resolvedFilmRoot || projectRoot;

    if (Array.isArray(board.shots)) {
      for (const shot of board.shots) {
        if (!isPlainObject(shot)) continue;
        const id = shot.id || shot.number || 'shot';
        if (isShotRemoved(id, shot.scene)) continue;
        inspect({ refId: `board:shot:${id}:start`, kind: 'frame', label: `Shot ${shot.number || id} start frame`, storedPath: shot.start, baseRoot: base, sourceFile: src });
        inspect({ refId: `board:shot:${id}:end`, kind: 'frame', label: `Shot ${shot.number || id} end frame`, storedPath: shot.end, baseRoot: base, sourceFile: src });
        if (Array.isArray(shot.between)) {
          shot.between.forEach((f, idx) => inspect({ refId: `board:shot:${id}:between:${idx}`, kind: 'frame', label: `Shot ${shot.number || id} middle frame`, storedPath: f, baseRoot: base, sourceFile: src }));
        }
        inspect({ refId: `board:shot:${id}:picked`, kind: 'video', label: `Shot ${shot.number || id} chosen take`, storedPath: shot.picked, baseRoot: base, sourceFile: src });
        if (Array.isArray(shot.audio)) {
          shot.audio.forEach((f, idx) => inspect({ refId: `board:shot:${id}:audio:${idx}`, kind: 'voice', label: `Shot ${shot.number || id} voice ${idx + 1}`, storedPath: f, baseRoot: base, sourceFile: src }));
        }
      }
    } else if (isPlainObject(board.shots)) {
      for (const [shotId, entry] of Object.entries(board.shots)) {
        if (isShotRemoved(shotId)) continue;
        if (isPlainObject(entry) && entry.pick) {
          inspect({ refId: `board:shots:${shotId}:pick`, kind: 'video', label: `Shot ${shotId} chosen take`, storedPath: entry.pick, baseRoot: base, sourceFile: src });
        }
      }
    }

    if (Array.isArray(board.cast)) {
      for (const c of board.cast) {
        if (!isPlainObject(c)) continue;
        const key = c.key || c.name || 'cast';
        inspect({ refId: `board:cast:${key}:image`, kind: 'character-image', label: `${c.name || key} picture`, storedPath: c.image, baseRoot: base, sourceFile: src });
        inspect({ refId: `board:cast:${key}:model`, kind: 'model-3d', label: `${c.name || key} 3D model`, storedPath: c.model, baseRoot: base, sourceFile: src });
        inspect({ refId: `board:cast:${key}:voice`, kind: 'voice', label: `${c.name || key} voice`, storedPath: c.voice?.reference, baseRoot: base, sourceFile: src });
      }
    }
    if (Array.isArray(board.sets)) {
      for (const s of board.sets) {
        if (!isPlainObject(s)) continue;
        const key = s.key || s.name || 'set';
        if (removedLocations.has(String(key))) continue;
        inspect({ refId: `board:sets:${key}:image`, kind: 'scene-picture', label: `${s.name || key} picture`, storedPath: s.image, baseRoot: base, sourceFile: src });
        inspect({ refId: `board:sets:${key}:model`, kind: 'model-3d', label: `${s.name || key} 3D model`, storedPath: s.model, baseRoot: base, sourceFile: src });
        if (Array.isArray(s.angles)) {
          s.angles.forEach((angle, idx) => {
            if (!isPlainObject(angle) || !angle.image) return;
            const angleId = angle.id || idx;
            const angleLabel = angle.label || `Angle ${idx + 1}`;
            inspect({
              refId: `board:sets:${key}:angle:${angleId}`,
              kind: 'scene-picture',
              label: `${s.name || key} (${angleLabel})`,
              storedPath: angle.image,
              baseRoot: base,
              sourceFile: src,
            });
          });
        }
      }
    }
  }

  // 4. Music (flows-music.json)
  if (isPlainObject(music)) {
    const src = resolvedFilmRoot ? path.join(resolvedFilmRoot, 'flows-music.json') : 'flows-music.json';
    const base = resolvedFilmRoot || projectRoot;
    inspect({ refId: 'music:chosen', kind: 'music', label: 'Chosen film music', storedPath: music.chosen, baseRoot: base, sourceFile: src });
    if (Array.isArray(music.cues)) {
      music.cues.forEach((cue, idx) => {
        if (!isPlainObject(cue)) return;
        const id = cue.id || idx;
        inspect({ refId: `music:cue:${id}:file`, kind: 'music', label: cue.title || path.basename(cue.file || 'music cue'), storedPath: cue.file, baseRoot: base, sourceFile: src });
        if (Array.isArray(cue.parts)) {
          cue.parts.forEach((p, pIdx) => {
            if (isPlainObject(p) && p.file) {
              inspect({ refId: `music:cue:${id}:part:${pIdx}`, kind: 'music', label: `Scene ${p.scene || pIdx + 1} music part`, storedPath: p.file, baseRoot: base, sourceFile: src });
            }
          });
        }
      });
    }
    if (Array.isArray(music.placed)) {
      music.placed.forEach((cue, idx) => {
        if (!isPlainObject(cue)) return;
        inspect({ refId: `music:placed:${cue.id || idx}`, kind: 'music', label: cue.title || path.basename(cue.file || 'placed cue'), storedPath: cue.file, baseRoot: base, sourceFile: src });
      });
    }
  }

  // 5. Cut (*.cut.json)
  if (isPlainObject(cut) && Array.isArray(cut.lanes)) {
    const src = cutFile || 'cut.json';
    const base = resolvedFilmRoot || projectRoot || cutFallbackRoot;
    cut.lanes.forEach((lane, lIdx) => {
      if (!isPlainObject(lane) || !Array.isArray(lane.items)) return;
      const itemKind = lane.kind === 'sound' ? 'audio' : lane.kind === 'overlay' ? 'overlay' : 'video';
      lane.items.forEach((item, iIdx) => {
        if (!isPlainObject(item) || !item.path) return;
        inspect({
          refId: `cut:${lane.id || lIdx}:${item.id || iIdx}`,
          kind: itemKind,
          label: path.basename(item.path),
          storedPath: item.path,
          baseRoot: base,
          sourceFile: src,
        });
      });
    });
  }

  // 6. 3D Scene (*.scene)
  if (isPlainObject(scene)) {
    const src = sceneFile || 'scene.scene';
    const base = resolvedFilmRoot || projectRoot || sceneFallbackRoot;
    if (Array.isArray(scene.characters)) {
      scene.characters.forEach((c, idx) => {
        if (!isPlainObject(c)) return;
        const name = c.name || `Character ${idx + 1}`;
        if (looksLikeFilePath(c.reference)) {
          inspect({ refId: `scene:character:${idx}:reference`, kind: 'character-image', label: `${name} reference`, storedPath: c.reference, baseRoot: base, sourceFile: src });
        }
        inspect({ refId: `scene:character:${idx}:model`, kind: 'model-3d', label: `${name} 3D model`, storedPath: c.model, baseRoot: base, sourceFile: src });
        inspect({ refId: `scene:character:${idx}:originalModel`, kind: 'model-3d', label: `${name} original 3D model`, storedPath: c.originalModel, baseRoot: base, sourceFile: src });
      });
    }
    if (Array.isArray(scene.props)) {
      scene.props.forEach((prop, idx) => {
        if (!isPlainObject(prop) || !prop.file) return;
        inspect({ refId: `scene:prop:${prop.id || idx}`, kind: 'model-3d', label: prop.name || path.basename(prop.file), storedPath: prop.file, baseRoot: base, sourceFile: src });
      });
    }
    if (isPlainObject(scene.music) && scene.music.file) {
      inspect({ refId: 'scene:music', kind: 'music', label: path.basename(scene.music.file), storedPath: scene.music.file, baseRoot: base, sourceFile: src });
    }
  }

  // 7. Optional Sound Library & Narrators
  if (soundLibrary) {
    const src = resolvedSoundRoot ? path.join(resolvedSoundRoot, 'flows-sound-library.json') : 'flows-sound-library.json';
    const base = resolvedSoundRoot || resolvedFilmRoot || projectRoot;
    const list = Array.isArray(soundLibrary) ? soundLibrary : (Array.isArray(soundLibrary.items) ? soundLibrary.items : []);
    list.forEach((item, idx) => {
      if (!isPlainObject(item)) return;
      const id = item.id || idx;
      inspect({ refId: `sound:item:${id}:file`, kind: item.kind || 'audio', label: item.name || path.basename(item.file || 'sound'), storedPath: item.file, baseRoot: base, sourceFile: src, matchTrailingSegments: 3 });
      if (isPlainObject(item.song)) {
        inspect({ refId: `sound:item:${id}:wav`, kind: 'audio', label: `${item.name || 'Song'} WAV`, storedPath: item.song.wav, baseRoot: base, sourceFile: src, matchTrailingSegments: 3 });
        inspect({ refId: `sound:item:${id}:flac`, kind: 'audio', label: `${item.name || 'Song'} FLAC`, storedPath: item.song.flac, baseRoot: base, sourceFile: src, matchTrailingSegments: 3 });
      }
    });
  }
  if (narrators) {
    const src = resolvedSoundRoot ? path.join(resolvedSoundRoot, 'flows-narrators.json') : 'flows-narrators.json';
    const base = resolvedSoundRoot || resolvedFilmRoot || projectRoot;
    const list = Array.isArray(narrators) ? narrators : (Array.isArray(narrators.narrators) ? narrators.narrators : []);
    list.forEach((n, idx) => {
      if (!isPlainObject(n)) return;
      const id = n.id || idx;
      inspect({ refId: `narrator:${id}:calm`, kind: 'voice', label: `${n.name || 'Narrator'} calm clip`, storedPath: n.calm, baseRoot: base, sourceFile: src });
      inspect({ refId: `narrator:${id}:tense`, kind: 'voice', label: `${n.name || 'Narrator'} tense clip`, storedPath: n.tense, baseRoot: base, sourceFile: src });
    });
  }

  const total = ok.length + missing.length + external.length;
  const summary = {
    total,
    okCount: ok.length,
    missingCount: missing.length,
    externalCount: external.length,
    headline: buildHeadline({ total, missingCount: missing.length, externalCount: external.length }),
  };
  return { ok, missing, external, summary };
}

function splitAncestors(dirPath, p) {
  const parsed = p.parse(dirPath);
  const rest = dirPath.slice(parsed.root.length);
  const segs = rest ? rest.split(/[\\/]+/).filter(Boolean) : [];
  return { root: parsed.root, segs };
}

const looksPosixAbs = (p) => typeof p === 'string' && p.startsWith('/') && !p.startsWith('//');

function commonMovedBases(oldDir, newDir, platform = process.platform) {
  const winOld = looksPosixAbs(oldDir) ? false : (platform === 'win32' || /^[A-Za-z]:[\\/]/.test(oldDir));
  const winNew = looksPosixAbs(newDir) ? false : (platform === 'win32' || /^[A-Za-z]:[\\/]/.test(newDir));
  const pOld = winOld ? path.win32 : path.posix;
  const pNew = winNew ? path.win32 : path.posix;

  const a = splitAncestors(pOld.normalize(oldDir), pOld);
  const b = splitAncestors(pNew.normalize(newDir), pNew);
  let shared = 0;
  while (
    shared < a.segs.length &&
    shared < b.segs.length &&
    a.segs[a.segs.length - 1 - shared].toLowerCase() === b.segs[b.segs.length - 1 - shared].toLowerCase()
  ) {
    shared += 1;
  }
  const oldBase = a.segs.length - shared > 0
    ? pOld.join(a.root, ...a.segs.slice(0, a.segs.length - shared))
    : a.root;
  const newBase = b.segs.length - shared > 0
    ? pNew.join(b.root, ...b.segs.slice(0, b.segs.length - shared))
    : b.root;
  return { oldBase, newBase, shared, pOld, pNew };
}

function buildBasenameIndex(rootDir, { readdirSync, lstatSync, maxDepth }) {
  const index = new Map();
  const walk = (dir, depth) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (SKIP_WALK_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      let stat;
      try { stat = lstatSync(full); } catch { continue; }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        if (depth > 0) walk(full, depth - 1);
      } else if (stat.isFile()) {
        const key = entry.name.toLowerCase();
        const list = index.get(key) || [];
        list.push(full);
        index.set(key, list);
      }
    }
  };
  walk(rootDir, maxDepth);
  return index;
}

/**
 * When the user locates ONE missing file in a new folder, searches that new directory (and matching relative
 * subfolder offsets) for all other missing files by basename and returns proposed relink pairs:
 * `[{ refId, oldPath, newPath, storedPath, sourceFile, matchType }]`.
 */
export function findSiblingMatches(missingItems, locatedOriginalPath, locatedNewPath, {
  existsSync = fsExistsSync,
  readdirSync = fsReaddirSync,
  lstatSync = fsLstatSync,
  maxDepth = 3,
  platform = process.platform,
} = {}) {
  if (!Array.isArray(missingItems) || !missingItems.length) return [];
  if (typeof locatedOriginalPath !== 'string' || !locatedOriginalPath.trim()) return [];
  if (typeof locatedNewPath !== 'string' || !locatedNewPath.trim()) return [];
  if (isUncPath(locatedNewPath)) throw new Error(UNC_ERROR);

  const winOrig = looksPosixAbs(locatedOriginalPath)
    ? false
    : (platform === 'win32' || /^[A-Za-z]:[\\/]/.test(locatedOriginalPath));
  const pOrig = winOrig ? path.win32 : path.posix;
  const oldDir = pOrig.dirname(locatedOriginalPath);
  const newDir = path.dirname(path.resolve(locatedNewPath));
  const { oldBase, newBase, shared, pOld } = commonMovedBases(oldDir, newDir, platform);

  let walkedIndex = null;
  const isRegularFile = (candidate) => {
    if (!candidate || isUncPath(candidate)) return false;
    try {
      if (!existsSync(candidate)) return false;
      const stat = lstatSync(candidate);
      return !stat.isSymbolicLink() && stat.isFile();
    } catch {
      return false;
    }
  };

  const matches = [];
  for (const item of missingItems) {
    if (!item || typeof item !== 'object') continue;
    const oldPath = String(item.resolvedPath || item.storedPath || '');
    if (!oldPath || isUncPath(oldPath)) continue;
    if (
      samePath(oldPath, locatedOriginalPath, platform) ||
      (item.storedPath && samePath(String(item.storedPath), locatedOriginalPath, platform))
    ) continue;

    // The item's own path style decides its file name: a C:\ path read on a Mac still ends at its last backslash.
    const pItem = looksPosixAbs(oldPath) ? path.posix : (/^[A-Za-z]:[\\/]/.test(oldPath) || oldPath.includes('\\') ? path.win32 : pOrig);
    const baseName = pItem.basename(oldPath);
    if (!baseName) continue;
    let foundPath = '';
    let matchType = '';

    // 1. Matching relative subfolder offset (from shared ancestor when folder hierarchy moved intact)
    if (shared > 0 && isInsidePath(oldBase, oldPath, { platform: winOrig ? 'win32' : 'posix' })) {
      const rel = pOld.relative(oldBase, oldPath);
      const parts = rel.split(/[\\/]+/).filter(Boolean);
      if (parts.length && !parts.some((seg) => seg === '..')) {
        const candidate = path.resolve(newBase, ...parts);
        if (isInsidePath(newBase, candidate) && isRegularFile(candidate)) {
          foundPath = candidate;
          matchType = 'relative-offset';
        }
      }
    }

    // 2. Relative offset directly inside oldDir -> newDir (e.g. flat folder renamed)
    if (!foundPath && isInsidePath(oldDir, oldPath, { platform: winOrig ? 'win32' : 'posix' })) {
      const rel = pOld.relative(oldDir, oldPath);
      const parts = rel.split(/[\\/]+/).filter(Boolean);
      if (parts.length && !parts.some((seg) => seg === '..')) {
        const candidate = path.resolve(newDir, ...parts);
        if (isInsidePath(newDir, candidate) && isRegularFile(candidate)) {
          foundPath = candidate;
          matchType = 'sibling-relative';
        }
      }
    }

    // 3. Direct sibling in located new directory by basename
    if (!foundPath) {
      const direct = path.join(newDir, baseName);
      if (isRegularFile(direct)) {
        foundPath = direct;
        matchType = 'sibling-basename';
      }
    }

    // 4. Shallow walk inside newDir by basename (preferring matching parent folder name if multiple)
    if (!foundPath && maxDepth > 0) {
      walkedIndex ||= buildBasenameIndex(newDir, { readdirSync, lstatSync, maxDepth });
      const candidates = walkedIndex.get(baseName.toLowerCase()) || [];
      if (candidates.length === 1) {
        foundPath = candidates[0];
        matchType = 'subfolder-basename';
      } else if (candidates.length > 1) {
        const oldParent = pOrig.basename(pOrig.dirname(oldPath)).toLowerCase();
        const sameParent = candidates.find((c) => path.basename(path.dirname(c)).toLowerCase() === oldParent);
        if (sameParent) {
          foundPath = sameParent;
          matchType = 'subfolder-basename';
        }
      }
    }

    if (foundPath) {
      matches.push({
        refId: item.refId,
        oldPath,
        newPath: foundPath,
        ...(item.storedPath !== undefined ? { storedPath: item.storedPath } : {}),
        ...(item.sourceFile !== undefined ? { sourceFile: item.sourceFile } : {}),
        matchType,
      });
    }
  }

  return matches;
}

async function sha256File(filePath) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
}

async function copyFileAtomically(src, dst) {
  const part = `${dst}.${randomUUID()}.part`;
  try {
    await pipeline(createReadStream(src), createWriteStream(part));
    let lastError = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await rename(part, dst);
        return;
      } catch (error) {
        lastError = error;
        if (!RETRY_CODES.has(error?.code) || attempt === 4) throw error;
        await sleep(40 * (attempt + 1));
      }
    }
    throw lastError;
  } catch (error) {
    await rm(part, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * Copies external files into `destMediaDir` (e.g. `<root>/media/`), deduplicating by SHA-256 content hash,
 * never modifying originals and never clobbering different files with the same name or byte size.
 * Returns `{ rewriteMap, copied, reused, skipped, bytesCopied, destMediaDir }` where `rewriteMap` maps
 * `oldPath -> newRelativePath` (normalized POSIX relative path).
 */
export async function collectExternalMedia(externalItems, destMediaDir, {
  hashCopyFn,
  root,
  platform = process.platform,
} = {}) {
  if (typeof destMediaDir !== 'string' || !destMediaDir.trim()) {
    throw new Error('Choose a media folder to copy external files into.');
  }
  if (isUncPath(destMediaDir)) throw new Error(UNC_ERROR);
  if (root && isUncPath(root)) throw new Error(UNC_ERROR);

  const resolvedDest = path.resolve(destMediaDir);
  const baseRoot = root ? path.resolve(root) : path.dirname(resolvedDest);

  const rewriteMap = {};
  const copied = [];
  const reused = [];
  const skipped = [];
  let bytesCopied = 0;

  if (!Array.isArray(externalItems) || !externalItems.length) {
    return { rewriteMap, copied, reused, skipped, bytesCopied, destMediaDir: resolvedDest };
  }

  // Build hash index of existing files in destMediaDir so we reuse exact SHA-256 matches and never clobber
  const hashToFile = new Map();
  const occupiedNames = new Set();
  const scanExisting = async () => {
    let entries;
    try { entries = await readdir(resolvedDest, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name.endsWith('.part') || entry.name.endsWith('.tmp')) continue;
      const full = path.join(resolvedDest, entry.name);
      let info;
      try { info = await lstat(full); } catch { continue; }
      if (info.isSymbolicLink() || !info.isFile()) continue;
      occupiedNames.add(entry.name.toLowerCase());
      try {
        const digest = await sha256File(full);
        if (!hashToFile.has(digest)) hashToFile.set(digest, full);
      } catch {
        // Ignore unreadable existing file
      }
    }
  };
  await scanExisting();

  let dirReady = false;
  const ensureDir = async () => {
    if (!dirReady) {
      await mkdir(resolvedDest, { recursive: true });
      dirReady = true;
    }
  };

  // Deduplicate source paths while preserving all storedPath aliases for rewriteMap
  const processedSources = new Map(); // normalized source -> { destFile, relPath }

  for (const rawItem of externalItems) {
    const item = typeof rawItem === 'string' ? { resolvedPath: rawItem, storedPath: rawItem } : rawItem;
    if (!item || typeof item !== 'object') continue;
    const srcPath = String(item.resolvedPath || item.storedPath || '');
    const storedPath = String(item.storedPath || '');

    if (!srcPath || isUncPath(srcPath) || !isAbsoluteAny(srcPath)) {
      skipped.push({ path: srcPath, reason: isUncPath(srcPath) ? UNC_ERROR : 'Path is not a valid local file.' });
      continue;
    }

    const resolvedSrc = path.resolve(srcPath);
    const sourceKey = platform === 'win32' ? resolvedSrc.toLowerCase() : resolvedSrc;

    if (processedSources.has(sourceKey)) {
      const prior = processedSources.get(sourceKey);
      rewriteMap[srcPath] = prior.relPath;
      if (storedPath && storedPath !== srcPath) rewriteMap[storedPath] = prior.relPath;
      continue;
    }

    let info;
    try {
      info = await lstat(resolvedSrc);
    } catch {
      skipped.push({ path: srcPath, reason: 'File could not be found.' });
      continue;
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      skipped.push({ path: srcPath, reason: 'Only regular files can be copied into the project.' });
      continue;
    }

    // Already inside destMediaDir? Just map cleanly without copying
    if (isInsidePath(resolvedDest, resolvedSrc, { platform })) {
      const relPath = toStoredPath(baseRoot, resolvedSrc, { platform });
      processedSources.set(sourceKey, { destFile: resolvedSrc, relPath });
      rewriteMap[srcPath] = relPath;
      if (storedPath && storedPath !== srcPath) rewriteMap[storedPath] = relPath;
      reused.push({ from: resolvedSrc, to: resolvedSrc, relPath, bytes: info.size });
      continue;
    }

    const digest = await sha256File(resolvedSrc);
    if (hashToFile.has(digest)) {
      const existingFile = hashToFile.get(digest);
      const relPath = toStoredPath(baseRoot, existingFile, { platform });
      processedSources.set(sourceKey, { destFile: existingFile, relPath });
      rewriteMap[srcPath] = relPath;
      if (storedPath && storedPath !== srcPath) rewriteMap[storedPath] = relPath;
      reused.push({ from: resolvedSrc, to: existingFile, relPath, sha256: digest, bytes: info.size });
      continue;
    }

    // Pick a free destination name without clobbering any existing file
    await ensureDir();
    const { stem, ext } = safeFileBase(resolvedSrc);
    let candidateName = `${stem}${ext}`;
    for (let n = 2; occupiedNames.has(candidateName.toLowerCase()); n += 1) {
      candidateName = `${stem} ${n}${ext}`;
    }
    const destFile = path.join(resolvedDest, candidateName);

    if (typeof hashCopyFn === 'function') {
      await hashCopyFn(resolvedSrc, destFile, { sha256: digest, bytes: info.size });
    } else {
      await copyFileAtomically(resolvedSrc, destFile);
    }

    occupiedNames.add(candidateName.toLowerCase());
    hashToFile.set(digest, destFile);
    bytesCopied += info.size;

    const relPath = toStoredPath(baseRoot, destFile, { platform });
    processedSources.set(sourceKey, { destFile, relPath });
    rewriteMap[srcPath] = relPath;
    if (storedPath && storedPath !== srcPath) rewriteMap[storedPath] = relPath;
    copied.push({ from: resolvedSrc, to: destFile, relPath, sha256: digest, bytes: info.size });
  }

  return { rewriteMap, copied, reused, skipped, bytesCopied, destMediaDir: resolvedDest };
}
