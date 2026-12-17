// Safe scanner for 3D Studio takes, previews, depth passes, and render metadata inside a project.
// Zero external dependencies, rejects UNC paths, skips symlinks, and enforces realpath containment.
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { mediaFileUrl } from './media-stream.mjs';
import { isInsideReal, isUncPath } from './safe-fs.mjs';

const UNC_ERROR = 'Network folders (\\\\server\\share) are not supported. Choose a folder on this computer.';

const normKey = (p) => {
  const resolved = path.resolve(String(p || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

const isVideoFile = (name) => /\.(mp4|mov|webm|m4v)$/i.test(String(name || ''));
const isIgnoredFile = (name) => {
  const lower = String(name || '').toLowerCase();
  if (!lower || lower.startsWith('.')) return true;
  if (lower.startsWith('control-')) return true;
  if (/\.(tmp|part|moving|saving)$/i.test(lower)) return true;
  return false;
};

/** Resolves a local, non-UNC, non-symlink directory to its realpath, or '' when invalid/missing. */
export async function realFolder(value) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) return '';
  if (isUncPath(value) || !path.isAbsolute(value)) return '';
  try {
    const linfo = await lstat(value);
    if (linfo.isSymbolicLink() || !linfo.isDirectory()) return '';
    const real = await realpath(value);
    if (isUncPath(real)) return '';
    const info = await stat(real);
    return info.isDirectory() ? real : '';
  } catch {
    return '';
  }
}

async function readJsonSafe(filePath, rootBoundary) {
  try {
    const linfo = await lstat(filePath);
    if (linfo.isSymbolicLink() || !linfo.isFile()) return null;
    if (!(await isInsideReal(rootBoundary, filePath, { allowEqual: false }))) return null;
    const real = await realpath(filePath);
    if (isUncPath(real) || !(await isInsideReal(rootBoundary, real, { allowEqual: false }))) return null;
    const parsed = JSON.parse(await readFile(real, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function parseShotIndex(name, meta = null) {
  if (meta && Number.isInteger(meta.shotIndex) && meta.shotIndex >= 0) return meta.shotIndex;
  const match = /(?:^|[^a-z])shot[-_]?0*(\d+)/i.exec(String(name || ''));
  if (!match) return null;
  const oneBased = Number.parseInt(match[1], 10);
  return Number.isInteger(oneBased) && oneBased >= 1 ? oneBased - 1 : null;
}

function formatShotTag(shotIndex) {
  return Number.isInteger(shotIndex) && shotIndex >= 0 ? `Shot ${String(shotIndex + 1).padStart(2, '0')}` : '';
}

function classifyRenderRootVideo(fileName) {
  const lower = String(fileName || '').toLowerCase();
  if (lower === 'previs.mp4') return { kind: 'preview', shotIndex: null, label: 'Previs (All Shots)' };
  if (lower === 'previs-depth.mp4') return { kind: 'depth', shotIndex: null, label: 'Previs Z-Depth' };
  const motionMatch = /^shot-(\d+)-motion\.mp4$/i.exec(fileName);
  if (motionMatch) {
    const idx = Number.parseInt(motionMatch[1], 10) - 1;
    return { kind: 'preview', shotIndex: idx >= 0 ? idx : null, label: `Shot ${motionMatch[1].padStart(2, '0')} Motion Preview` };
  }
  const depthMatch = /^shot-(\d+)-depth\.mp4$/i.exec(fileName);
  if (depthMatch) {
    const idx = Number.parseInt(depthMatch[1], 10) - 1;
    return { kind: 'depth', shotIndex: idx >= 0 ? idx : null, label: `Shot ${depthMatch[1].padStart(2, '0')} Z-Depth` };
  }
  return null;
}

function makeLocalTakeLabel(folderName, fileName, shotIndex, meta) {
  const verMatch = /^shot-\d+-h3-local-(v\d+)$/i.exec(folderName || '');
  const shotTag = formatShotTag(shotIndex);
  if (verMatch && shotTag) return `${shotTag} · H3 Local (${verMatch[1]})`;
  if (meta?.route && /depth/i.test(String(meta.route)) && shotTag) return `${shotTag} · H3 Depth`;
  if (folderName && fileName.toLowerCase() === 'take.mp4') return folderName;
  return path.basename(fileName, path.extname(fileName));
}

function makeOnlineTakeLabel(fileName, shotIndex, meta) {
  const shotTag = formatShotTag(shotIndex);
  const modelName = typeof meta?.name === 'string' ? meta.name.trim() : '';
  if (shotTag && modelName) return `${shotTag} · ${modelName}`;
  if (modelName) return modelName;
  return path.basename(fileName, path.extname(fileName));
}

/**
 * Scans project takes (`<project>/takes/*.mp4`), Three.js render artifacts (`<project>/threejs_render/`),
 * `<resultDir>/` (`local/` + `online/`), and valid `Flows-three-*` / `Flows-scene-*` render folders.
 */
export async function listProjectTakes(input = {}, options = {}) {
  const rawProjectRoot = typeof input === 'string'
    ? input.trim()
    : (typeof input?.projectRoot === 'string' ? input.projectRoot.trim() : '');
  const rawResultDir = typeof input === 'object' && input && typeof input.resultDir === 'string'
    ? input.resultDir.trim()
    : '';

  if (rawProjectRoot && isUncPath(rawProjectRoot)) throw new Error(UNC_ERROR);
  if (rawResultDir && isUncPath(rawResultDir)) throw new Error(UNC_ERROR);

  const realProject = rawProjectRoot ? await realFolder(rawProjectRoot) : '';
  const extraRoots = [];
  for (const r of Array.isArray(options?.allowedRoots) ? options.allowedRoots : []) {
    if (typeof r === 'string' && r.trim() && !isUncPath(r)) {
      const rr = await realFolder(r.trim());
      if (rr) extraRoots.push(rr);
    }
  }

  let realResult = '';
  if (rawResultDir) {
    const candidate = await realFolder(rawResultDir);
    if (candidate) {
      const roots = [...(realProject ? [realProject] : []), ...extraRoots];
      let allowed = false;
      for (const root of roots) {
        if (await isInsideReal(root, candidate, { allowEqual: true })) {
          allowed = true;
          break;
        }
      }
      if (!allowed && realProject && /^Flows-(?:three|scene)-/i.test(path.basename(candidate))) {
        const parentProject = path.dirname(realProject);
        if (parentProject && await isInsideReal(parentProject, candidate, { allowEqual: false })) {
          allowed = true;
        }
      }
      if (!allowed && !realProject && !extraRoots.length && options?.requireAllowedRoot !== true) {
        allowed = true;
      }
      if (allowed) realResult = candidate;
    }
  }

  const seenFiles = new Set();
  const takes = [];
  const urlFor = typeof options?.urlFor === 'function' ? options.urlFor : mediaFileUrl;

  const pushTake = async ({ filePath, rootBoundary, kind, label, shotIndex = null, meta = null }) => {
    if (!filePath || isIgnoredFile(path.basename(filePath)) || !isVideoFile(filePath)) return;
    let linfo;
    try { linfo = await lstat(filePath); } catch { return; }
    if (linfo.isSymbolicLink() || !linfo.isFile()) return;
    if (!(await isInsideReal(rootBoundary, filePath, { allowEqual: false }))) return;
    let realFile;
    let info;
    try {
      realFile = await realpath(filePath);
      if (isUncPath(realFile)) return;
      if (!(await isInsideReal(rootBoundary, realFile, { allowEqual: false }))) return;
      info = await stat(realFile);
      if (!info.isFile()) return;
    } catch {
      return;
    }
    const key = normKey(realFile);
    if (seenFiles.has(key)) return;
    seenFiles.add(key);

    const name = path.basename(realFile);
    takes.push({
      id: key,
      name,
      label: label || path.basename(name, path.extname(name)),
      path: realFile,
      url: urlFor(realFile),
      folder: path.dirname(realFile),
      kind,
      size: info.size,
      mtimeMs: info.mtimeMs,
      shotIndex,
      meta: meta || null,
    });
  };

  const scanTakesDir = async (takesDir, rootBoundary) => {
    const realTakes = await realFolder(takesDir);
    if (!realTakes || !(await isInsideReal(rootBoundary, realTakes, { allowEqual: false }))) return;
    let entries;
    try { entries = await readdir(realTakes, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(realTakes, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isFile() && isVideoFile(entry.name) && !isIgnoredFile(entry.name)) {
        const stem = path.basename(entry.name, path.extname(entry.name));
        const meta = await readJsonSafe(path.join(realTakes, `${stem}.json`), rootBoundary);
        const shotIndex = parseShotIndex(entry.name, meta);
        const label = typeof meta?.label === 'string' && meta.label.trim()
          ? meta.label.trim()
          : (typeof meta?.name === 'string' && meta.name.trim() ? meta.name.trim() : stem);
        await pushTake({ filePath: full, rootBoundary, kind: 'final', label, shotIndex, meta });
      } else if (entry.isDirectory()) {
        const subReal = await realFolder(full);
        if (!subReal || !(await isInsideReal(rootBoundary, subReal, { allowEqual: false }))) continue;
        let subEntries;
        try { subEntries = await readdir(subReal, { withFileTypes: true }); } catch { continue; }
        const folderMeta = await readJsonSafe(path.join(subReal, 'take.json'), rootBoundary);
        for (const sub of subEntries) {
          if (sub.isSymbolicLink() || !sub.isFile() || !isVideoFile(sub.name) || isIgnoredFile(sub.name)) continue;
          const stem = path.basename(sub.name, path.extname(sub.name));
          const meta = (await readJsonSafe(path.join(subReal, `${stem}.json`), rootBoundary)) || folderMeta;
          const shotIndex = parseShotIndex(sub.name, meta) ?? parseShotIndex(entry.name, meta);
          await pushTake({
            filePath: path.join(subReal, sub.name),
            rootBoundary,
            kind: 'final',
            label: sub.name.toLowerCase() === 'take.mp4' ? entry.name : stem,
            shotIndex,
            meta,
          });
        }
      }
    }
  };

  const scanLocalSubdir = async (localDir, rootBoundary) => {
    const realLocal = await realFolder(localDir);
    if (!realLocal || !(await isInsideReal(rootBoundary, realLocal, { allowEqual: false }))) return;
    let entries;
    try { entries = await readdir(realLocal, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(realLocal, entry.name);
      if (entry.isDirectory()) {
        const subReal = await realFolder(full);
        if (!subReal || !(await isInsideReal(rootBoundary, subReal, { allowEqual: false }))) continue;
        let subEntries;
        try { subEntries = await readdir(subReal, { withFileTypes: true }); } catch { continue; }
        const takeMeta = await readJsonSafe(path.join(subReal, 'take.json'), rootBoundary);
        for (const sub of subEntries) {
          if (sub.isSymbolicLink() || !sub.isFile() || !isVideoFile(sub.name) || isIgnoredFile(sub.name)) continue;
          const shotIndex = parseShotIndex(entry.name, takeMeta) ?? parseShotIndex(sub.name, takeMeta);
          await pushTake({
            filePath: path.join(subReal, sub.name),
            rootBoundary,
            kind: 'final',
            label: makeLocalTakeLabel(entry.name, sub.name, shotIndex, takeMeta),
            shotIndex,
            meta: takeMeta,
          });
        }
      } else if (entry.isFile() && isVideoFile(entry.name) && !isIgnoredFile(entry.name)) {
        const stem = path.basename(entry.name, path.extname(entry.name));
        const meta = await readJsonSafe(path.join(realLocal, `${stem}.json`), rootBoundary);
        const shotIndex = parseShotIndex(entry.name, meta);
        await pushTake({
          filePath: full,
          rootBoundary,
          kind: 'final',
          label: makeLocalTakeLabel('', entry.name, shotIndex, meta),
          shotIndex,
          meta,
        });
      }
    }
  };

  const scanOnlineSubdir = async (onlineDir, rootBoundary) => {
    const realOnline = await realFolder(onlineDir);
    if (!realOnline || !(await isInsideReal(rootBoundary, realOnline, { allowEqual: false }))) return;
    let entries;
    try { entries = await readdir(realOnline, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isFile() || !isVideoFile(entry.name) || isIgnoredFile(entry.name)) continue;
      const stem = path.basename(entry.name, path.extname(entry.name));
      const meta = await readJsonSafe(path.join(realOnline, `${stem}.json`), rootBoundary);
      const shotIndex = parseShotIndex(entry.name, meta);
      await pushTake({
        filePath: path.join(realOnline, entry.name),
        rootBoundary,
        kind: 'final',
        label: makeOnlineTakeLabel(entry.name, shotIndex, meta),
        shotIndex,
        meta,
      });
    }
  };

  let rendersMeta = null;
  let handoff = null;
  const scannedRenderDirs = new Set();

  const scanRenderDir = async (renderDir, rootBoundary, preferMetadata = false) => {
    const realRender = await realFolder(renderDir);
    if (!realRender) return;
    if (!(await isInsideReal(rootBoundary, realRender, { allowEqual: true }))) return;
    const renderKey = normKey(realRender);
    if (scannedRenderDirs.has(renderKey)) return;
    scannedRenderDirs.add(renderKey);

    const foundRenders = await readJsonSafe(path.join(realRender, 'renders.json'), realRender);
    const foundHandoff = await readJsonSafe(path.join(realRender, 'shot-handoff.json'), realRender);
    if (foundRenders && (preferMetadata || !rendersMeta)) rendersMeta = foundRenders;
    if (foundHandoff && (preferMetadata || !handoff)) handoff = foundHandoff;

    let entries;
    try { entries = await readdir(realRender, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(realRender, entry.name);
      if (entry.isFile() && isVideoFile(entry.name) && !isIgnoredFile(entry.name)) {
        const info = classifyRenderRootVideo(entry.name);
        if (info) {
          await pushTake({
            filePath: full,
            rootBoundary: realRender,
            kind: info.kind,
            label: info.label,
            shotIndex: info.shotIndex,
            meta: null,
          });
        }
      } else if (entry.isDirectory()) {
        const lower = entry.name.toLowerCase();
        if (lower === 'local') await scanLocalSubdir(full, realRender);
        else if (lower === 'online') await scanOnlineSubdir(full, realRender);
      }
    }
  };

  const findFlowsDirs = async (parentDir) => {
    const realParent = await realFolder(parentDir);
    if (!realParent) return [];
    let entries;
    try { entries = await readdir(realParent, { withFileTypes: true }); } catch { return []; }
    const found = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      if (!/^Flows-(?:three|scene)-/i.test(entry.name)) continue;
      const full = path.join(realParent, entry.name);
      const realChild = await realFolder(full);
      if (realChild && await isInsideReal(realParent, realChild, { allowEqual: false })) {
        found.push(realChild);
      }
    }
    return found;
  };

  // Priority order for metadata: active resultDir -> <project>/threejs_render -> discovered Flows-* render dirs
  if (realResult) {
    await scanRenderDir(realResult, realResult, true);
  }

  if (realProject) {
    await scanTakesDir(path.join(realProject, 'takes'), realProject);
    await scanRenderDir(path.join(realProject, 'threejs_render'), realProject, !realResult);
    await scanRenderDir(path.join(realProject, 'scenes', 'threejs_render'), realProject, false);

    const candidateFlowsDirs = [
      ...(await findFlowsDirs(realProject)),
      ...(await findFlowsDirs(path.join(realProject, 'scenes'))),
      ...(await findFlowsDirs(path.dirname(realProject))),
    ];
    for (const flowDir of candidateFlowsDirs) {
      await scanRenderDir(flowDir, flowDir, false);
    }
  }

  const kindRank = { final: 0, preview: 1, depth: 2 };
  takes.sort((a, b) => {
    const ka = kindRank[a.kind] ?? 9;
    const kb = kindRank[b.kind] ?? 9;
    if (ka !== kb) return ka - kb;
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return a.name.localeCompare(b.name);
  });

  return { ok: true, takes, rendersMeta, handoff };
}
