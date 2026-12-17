// Unified Project & Asset Drawer read-only indexer (0.6.249).
// Zero external npm dependencies (Node built-ins only), Windows-safe, non-symlink walk, realpath containment checks.
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { isInsideReal, isUncPath, resolveReal } from './safe-fs.mjs';
import { formatBytes } from './restore-points.mjs';

const UNC_ERROR = 'Network folders (\\\\server\\share) are not supported. Choose a folder on this computer.';

export const ASSET_CATEGORIES = ['all', 'film', 'workflows', 'scenes', 'edits', 'media', 'exports'];

export const CATEGORY_LABELS = {
  all: 'All',
  film: 'Film & Shots',
  workflows: 'Workflows',
  scenes: '3D Scenes',
  edits: 'Edits',
  media: 'Media & Outputs',
  exports: 'Exports',
};

const IGNORED_DIRS = new Set(['.history', '.git', '.cut-cache', '.frames', 'node_modules', '.vscode', '__pycache__']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif', '.svg']);
const VIDEO_EXT = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v']);
const AUDIO_EXT = new Set(['.wav', '.mp3', '.m4a', '.flac', '.ogg', '.aac', '.opus']);
const FILM_META_NAMES = new Set([
  'flows-film-details.json',
  'flows-board.json',
  'flows-storyboard.json',
  'flows-music.json',
  'flows-sound.json',
]);

const normKey = (p) => {
  const full = path.resolve(String(p || ''));
  return process.platform === 'win32' ? full.toLowerCase() : full;
};

function isIgnoredDir(name) {
  const lower = String(name || '').toLowerCase();
  if (!lower) return true;
  if (IGNORED_DIRS.has(lower)) return true;
  if (lower.startsWith('sound-review-') || lower.startsWith('.anythingo-')) return true;
  return false;
}

function isIgnoredFile(name) {
  const lower = String(name || '').toLowerCase();
  if (!lower) return true;
  if (lower === 'thumbs.db' || lower === 'desktop.ini' || lower === '.ds_store') return true;
  if (lower.startsWith('.anythingo-')) return true;
  if (/\.(tmp|part|moving|saving)$/i.test(lower)) return true;
  if (/\.prev(\.[^./\\]+)?$/i.test(lower)) return true;
  if (/\.corrupt-/i.test(lower)) return true;
  return false;
}

/** Classifies a workspace file into one of the plain-word drawer categories. */
export function classifyAsset(relPath, fileName = '') {
  const rel = String(relPath || '').replace(/\\/g, '/').toLowerCase();
  const name = String(fileName || path.basename(rel)).toLowerCase();

  if (name.endsWith('.cut.json') || /\.(fcpxml|otio|edl)$/i.test(name) || /(^|\/)edits\//.test(rel)) {
    return 'edits';
  }
  if (/(^|\/)(07-export|exports|outputs\/exports)\//.test(rel)) {
    return 'exports';
  }
  if (/\.(scene|blend|glb|gltf)$/i.test(name) || /(^|\/)(scenes|3d-scenes)\//.test(rel)) {
    return 'scenes';
  }
  if (/\.(flow|anythingo)$/i.test(name) || /(^|\/)flows\//.test(rel)) {
    return 'workflows';
  }
  if (
    name.endsWith('.films')
    || FILM_META_NAMES.has(name)
    || /(^|\/)(01-story|02-look|02-cast|03-stills|04-layout|05-voice|05-music|05-sound|06-video)\//.test(rel)
  ) {
    return 'film';
  }
  return 'media';
}

function openKindOf(name) {
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.anythingo')) return 'project';
  if (lower.endsWith('.films') || lower === 'flows-film-details.json') return 'film';
  if (lower.endsWith('.flow')) return 'workflow';
  if (lower.endsWith('.scene')) return 'scene';
  if (lower.endsWith('.cut.json')) return 'cut';
  return 'external';
}

/**
 * Verifies that `filePath` is non-UNC and resolves (after symlinks/junctions) inside active `projectRoot` or `filmRoot`.
 */
export async function assertAssetPathAllowed(filePath, { projectRoot = '', filmRoot = '' } = {}) {
  const target = String(filePath || '').trim();
  if (!target || target.includes('\0')) return { ok: false, error: 'Choose a file inside this project.' };
  if (isUncPath(target)) return { ok: false, error: UNC_ERROR };
  if (!path.isAbsolute(target)) return { ok: false, error: 'Choose a full file path.' };

  const roots = [projectRoot, filmRoot].filter((r) => typeof r === 'string' && r.trim() && !isUncPath(r));
  if (!roots.length) return { ok: false, error: 'Open or save a project or film first.' };

  for (const root of roots) {
    if (await isInsideReal(root, target, { allowEqual: false })) {
      const realPath = await resolveReal(target);
      if (isUncPath(realPath)) return { ok: false, error: UNC_ERROR };
      return { ok: true, realPath };
    }
  }
  return { ok: false, error: 'That file is outside the open project folder.' };
}

/**
 * Read-only bounded indexer for the Unified Project & Asset Drawer.
 * Never follows symlinks or junctions, skips internal caches & backups, and rejects UNC roots.
 */
export async function indexProjectAssets({
  projectRoot = '',
  filmRoot = '',
  maxFiles = 1500,
  maxDepth = 8,
  query = '',
} = {}) {
  for (const r of [projectRoot, filmRoot]) {
    if (r && isUncPath(r)) throw new Error(UNC_ERROR);
  }

  const cap = Math.max(1, Math.min(5000, Number(maxFiles) || 1500));
  const depthCap = Math.max(1, Math.min(16, Number(maxDepth) || 8));
  const q = String(query || '').trim().toLowerCase();

  const candidateRoots = [];
  if (projectRoot && typeof projectRoot === 'string' && projectRoot.trim()) {
    candidateRoots.push({ kind: 'project', path: path.resolve(projectRoot) });
  }
  if (filmRoot && typeof filmRoot === 'string' && filmRoot.trim()) {
    candidateRoots.push({ kind: 'film', path: path.resolve(filmRoot) });
  }

  // Deduplicate if filmRoot lives inside projectRoot (so projectRoot covers it cleanly with unified relative paths).
  const activeRoots = [];
  for (const entry of candidateRoots) {
    let info;
    try { info = await lstat(entry.path); } catch { continue; }
    if (info.isSymbolicLink() || !info.isDirectory()) continue;
    const real = await resolveReal(entry.path);
    if (isUncPath(real)) throw new Error(UNC_ERROR);
    if (entry.kind === 'film' && activeRoots.some((r) => r.kind === 'project')) {
      const insideProject = await isInsideReal(activeRoots[0].path, entry.path, { allowEqual: true });
      if (insideProject) continue;
    }
    if (!activeRoots.some((r) => normKey(r.realPath) === normKey(real))) {
      activeRoots.push({ kind: entry.kind, path: entry.path, realPath: real });
    }
  }

  const items = [];
  const seenFiles = new Set();
  let truncated = false;

  const walk = async (rootEntry, dir, relDir, depth) => {
    if (truncated || depth > depthCap) return;
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (truncated) return;
      const full = path.join(dir, entry.name);
      let info;
      try { info = await lstat(full); } catch { continue; }
      if (info.isSymbolicLink()) continue;

      if (info.isDirectory()) {
        if (isIgnoredDir(entry.name)) continue;
        if (depth < depthCap) {
          const nextRel = relDir ? `${relDir}/${entry.name}` : entry.name;
          await walk(rootEntry, full, nextRel, depth + 1);
        }
        continue;
      }

      if (!info.isFile() || isIgnoredFile(entry.name)) continue;
      const fileKey = normKey(full);
      if (seenFiles.has(fileKey)) continue;
      seenFiles.add(fileKey);

      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      const ext = path.extname(entry.name).toLowerCase();
      const category = classifyAsset(relPath, entry.name);
      const categoryLabel = CATEGORY_LABELS[category] || 'Media & Outputs';

      if (q) {
        const hay = `${entry.name} ${relPath} ${categoryLabel}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      if (items.length >= cap) {
        truncated = true;
        return;
      }

      items.push({
        id: `${rootEntry.kind}:${relPath}`,
        name: entry.name,
        relPath,
        path: full,
        ext,
        category,
        categoryLabel,
        bytes: info.size,
        sizeLabel: formatBytes(info.size),
        mtimeMs: info.mtimeMs,
        isImage: IMAGE_EXT.has(ext),
        isVideo: VIDEO_EXT.has(ext),
        isAudio: AUDIO_EXT.has(ext),
        openKind: openKindOf(entry.name),
        rootKind: rootEntry.kind,
      });
    }
  };

  for (const rootEntry of activeRoots) {
    await walk(rootEntry, rootEntry.path, '', 0);
    if (truncated) break;
  }

  items.sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.relPath.localeCompare(b.relPath));

  const counts = { all: items.length, film: 0, workflows: 0, scenes: 0, edits: 0, media: 0, exports: 0 };
  for (const item of items) {
    counts[item.category] = (counts[item.category] || 0) + 1;
  }

  return {
    truncated,
    totalCount: items.length,
    roots: activeRoots.map((r) => ({ kind: r.kind, path: r.path })),
    counts,
    items,
  };
}
