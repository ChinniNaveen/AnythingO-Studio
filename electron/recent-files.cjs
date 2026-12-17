// The last projects, films, workflows and 3D scenes saved or opened, newest first, kept in recent-files.json.
const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');

const LIMIT = 10;
const same = (a, b) => path.resolve(String(a || '')).toLowerCase() === path.resolve(String(b || '')).toLowerCase();

function classifyRecentKind(file) {
  const lower = String(file || '').toLowerCase();
  if (lower.endsWith('.anythingo')) return 'project';
  if (lower.endsWith('.films')) return 'film';
  if (lower.endsWith('.scene')) return 'scene';
  return 'workflow';
}

function cleanRecentName(file) {
  return path.basename(String(file || '')).replace(/\.(anythingo|films|scene|flow(\.json)?|json)$/i, '');
}

function writeAtomically(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw error;
  }
}

function addRecent(list, file, limit = LIMIT) {
  return [path.resolve(file), ...(list || []).filter((p) => !same(typeof p === 'string' ? p : p?.path, file))].slice(0, limit);
}

function normalizeEntry(raw) {
  if (typeof raw === 'string' && raw.trim()) {
    const resolved = path.resolve(raw);
    return { path: resolved, kind: classifyRecentKind(resolved), name: cleanRecentName(resolved), lastOpened: null };
  }
  if (raw && typeof raw === 'object' && typeof raw.path === 'string' && raw.path.trim()) {
    const resolved = path.resolve(raw.path);
    return {
      path: resolved,
      kind: raw.kind || classifyRecentKind(resolved),
      name: cleanRecentName(resolved) || String(raw.name || ''),
      lastOpened: typeof raw.lastOpened === 'string' ? raw.lastOpened : null,
    };
  }
  return null;
}

function recentFiles(store) {
  let list = [];
  try {
    const raw = JSON.parse(fs.readFileSync(store, 'utf8'));
    if (Array.isArray(raw)) list = raw.map(normalizeEntry).filter(Boolean).slice(0, LIMIT);
  } catch { /* No list yet. */ }

  const persist = () => {
    try { writeAtomically(store, JSON.stringify(list, null, 2)); } catch { /* A list that can't be saved is only a nicety. */ }
  };

  const remember = (file, extra = {}) => {
    const resolved = path.resolve(file);
    const entry = {
      path: resolved,
      kind: extra.kind || classifyRecentKind(resolved),
      name: cleanRecentName(resolved),
      lastOpened: new Date().toISOString(),
    };
    list = [entry, ...list.filter((item) => !same(item.path, resolved))].slice(0, LIMIT);
    persist();
    return list.map((item) => item.path);
  };

  const forget = (file) => {
    list = list.filter((item) => !same(item.path, file));
    persist();
    return list.map((item) => item.path);
  };

  const relocate = (oldPath, newPath) => {
    const resolvedNew = path.resolve(newPath);
    const updated = {
      path: resolvedNew,
      kind: classifyRecentKind(resolvedNew),
      name: cleanRecentName(resolvedNew),
      lastOpened: new Date().toISOString(),
    };
    let replaced = false;
    const next = [];
    for (const item of list) {
      if (same(item.path, oldPath)) {
        if (!replaced) { next.push(updated); replaced = true; }
      } else if (!same(item.path, resolvedNew)) {
        next.push(item);
      }
    }
    if (!replaced) next.unshift(updated);
    list = next.slice(0, LIMIT);
    persist();
    return items();
  };

  const items = () => list.map((entry) => {
    let modified = null;
    try { modified = fs.statSync(entry.path).mtimeMs; } catch { /* Show moved or deleted files without losing the list. */ }
    return {
      path: entry.path,
      kind: entry.kind || classifyRecentKind(entry.path),
      name: cleanRecentName(entry.path),
      folder: path.dirname(entry.path),
      missing: modified === null,
      modified,
      lastOpened: entry.lastOpened || null,
    };
  });
  return { remember, forget, relocate, items };
}

module.exports = { addRecent, classifyRecentKind, cleanRecentName, recentFiles, LIMIT };
