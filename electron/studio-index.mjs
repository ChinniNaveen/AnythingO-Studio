// Disposable SQLite WAL cache (<project>/.studio-index.sqlite) for FilmBoard reloads.
// Uses built-in `node:sqlite` (Node 22.22+ / Electron 38.8+ / Node 26+) with zero native npm addons.
// Gracefully falls back when `node:sqlite` is unavailable or the project directory is read-only.
import { createRequire } from 'node:module';
import { statSync } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import path from 'node:path';

export const INDEX_FILENAME = '.studio-index.sqlite';
const SCHEMA_VERSION = '3';
const MAX_MEM_ENTRIES = 12;

let sqliteLoader;
function getDatabaseSync() {
  if (sqliteLoader !== undefined) return sqliteLoader;
  try {
    const req = createRequire(import.meta.url);
    const mod = req('node:sqlite');
    sqliteLoader = typeof mod?.DatabaseSync === 'function' ? mod.DatabaseSync : null;
  } catch {
    sqliteLoader = null;
  }
  return sqliteLoader;
}

export function isSqliteAvailable() {
  return typeof getDatabaseSync() === 'function';
}

export function indexPathFor(root) {
  return path.join(path.resolve(String(root || '')), INDEX_FILENAME);
}

// Fast in-process validation mirror (bounded LRU) backed by persistent `.studio-index.sqlite` WAL on disk.
const memCache = new Map();

export function clearMemoryIndexCache(root = '') {
  if (!root) { memCache.clear(); return; }
  memCache.delete(path.resolve(String(root)));
}

function setMemCache(absRoot, entry) {
  memCache.delete(absRoot);
  memCache.set(absRoot, entry);
  while (memCache.size > MAX_MEM_ENTRIES) {
    const oldest = memCache.keys().next().value;
    memCache.delete(oldest);
  }
}

/** Fast synchronous stat check for cache validation (avoids libuv threadpool hops on Windows). */
function statListFast(paths) {
  const unique = [...new Set((paths || []).filter((p) => typeof p === 'string' && p.length > 0))].sort();
  const out = new Array(unique.length);
  for (let i = 0; i < unique.length; i += 1) {
    const target = unique[i];
    try {
      const s = statSync(target);
      out[i] = { path: target, exists: true, isDir: s.isDirectory(), mtimeMs: Math.round(s.mtimeMs * 1000) / 1000, size: s.size };
    } catch {
      out[i] = { path: target, exists: false, isDir: false, mtimeMs: 0, size: -1 };
    }
  }
  return out;
}

/** Async bounded-concurrency stat batch helper (exported for tests and directory scanners). */
export async function statBatch(paths, concurrency = 32) {
  const unique = [...new Set((paths || []).filter((p) => typeof p === 'string' && p.length > 0))].sort();
  const out = new Array(unique.length);
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const i = cursor++;
      if (i >= unique.length) return;
      const target = unique[i];
      try {
        const s = await stat(target);
        out[i] = { path: target, exists: true, isDir: s.isDirectory(), mtimeMs: Math.round(s.mtimeMs * 1000) / 1000, size: s.size };
      } catch {
        out[i] = { path: target, exists: false, isDir: false, mtimeMs: 0, size: -1 };
      }
    }
  };
  const limit = Math.max(1, Math.min(concurrency, unique.length));
  await Promise.all(Array.from({ length: limit }, worker));
  return out;
}

function validateTracked(tracked, requiredPaths) {
  if (!Array.isArray(tracked) || !tracked.length) return false;
  const seen = new Set();
  for (let i = 0; i < tracked.length; i += 1) {
    const t = tracked[i];
    seen.add(t.path);
    let exists = false;
    let mtimeMs = 0;
    let size = -1;
    try {
      const s = statSync(t.path);
      exists = true;
      mtimeMs = Math.round(s.mtimeMs * 1000) / 1000;
      size = s.size;
    } catch { /* missing */ }
    if (t.size === -1) {
      if (exists) return false;
    } else if (!exists || mtimeMs !== t.mtimeMs || size !== t.size) {
      return false;
    }
  }
  for (const reqPath of requiredPaths) {
    if (reqPath && !seen.has(reqPath)) return false;
  }
  return true;
}

function initSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA busy_timeout = 2000;
    CREATE TABLE IF NOT EXISTS board_snapshot (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      schema_version TEXT NOT NULL,
      root TEXT NOT NULL,
      tracked_json TEXT NOT NULL,
      board_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS shot_cards (
      path TEXT PRIMARY KEY,
      mtime_ms REAL NOT NULL,
      size INTEGER NOT NULL,
      parsed_json TEXT NOT NULL
    );
  `);
}

function openIndex(root, { readonly = false } = {}) {
  const DatabaseSync = getDatabaseSync();
  if (!DatabaseSync) return null;
  const file = indexPathFor(root);
  const db = readonly ? new DatabaseSync(file, { readOnly: true }) : new DatabaseSync(file);
  if (!readonly) {
    try {
      initSchema(db);
    } catch (err) {
      closeQuietly(db);
      throw err;
    }
  }
  return db;
}

function closeQuietly(db) {
  try { db?.close(); } catch { /* ignore */ }
}

/**
 * Checks whether all tracked paths in `.studio-index.sqlite` still match disk `(mtimeMs, size)`.
 * Returns a fresh clone of the cached board (`< 5 ms` for 240-shot films even on cold SQLite reload), or `null`.
 */
export async function readBoardIndex(root, requiredPaths = []) {
  if (!root || !isSqliteAvailable()) return null;
  const absRoot = path.resolve(String(root));
  const dbFile = indexPathFor(absRoot);

  // Fast path: verify in-process mirror (checks DB file + tracked paths via statSync).
  const mem = memCache.get(absRoot);
  if (mem) {
    try {
      const dbStat = statSync(dbFile);
      if (dbStat.mtimeMs === mem.dbMtimeMs && dbStat.size === mem.dbSize && validateTracked(mem.tracked, requiredPaths)) {
        return JSON.parse(mem.boardJson);
      }
    } catch { /* fall through to SQLite read or rebuild */ }
    memCache.delete(absRoot);
  }

  let db = null;
  try {
    const dbStat = statSync(dbFile);
    db = openIndex(absRoot, { readonly: true });
    if (!db) return null;
    const row = db.prepare('SELECT schema_version, tracked_json, board_json FROM board_snapshot WHERE id = 1').get();
    closeQuietly(db);
    db = null;
    if (!row || row.schema_version !== SCHEMA_VERSION || !row.board_json || !row.tracked_json) return null;
    const tracked = JSON.parse(row.tracked_json);
    if (!validateTracked(tracked, requiredPaths)) return null;
    setMemCache(absRoot, { dbMtimeMs: dbStat.mtimeMs, dbSize: dbStat.size, tracked, boardJson: row.board_json });
    return JSON.parse(row.board_json);
  } catch {
    return null;
  } finally {
    closeQuietly(db);
  }
}

/** Loads previously parsed shot cards whose `(mtimeMs, size)` still match disk. */
export function readCachedShotCards(root, files = []) {
  const hits = new Map();
  if (!root || !files.length || !isSqliteAvailable()) return hits;
  let db = null;
  try {
    db = openIndex(root, { readonly: true });
    if (!db) return hits;
    const rows = db.prepare('SELECT path, mtime_ms, size, parsed_json FROM shot_cards').all();
    const byPath = new Map(rows.map((r) => [r.path, r]));
    for (const f of files) {
      const saved = byPath.get(f.file);
      const mtime = Math.round(Number(f.time || 0) * 1000) / 1000;
      if (saved && saved.mtime_ms === mtime && saved.size === f.size) {
        try { hits.set(f.file, JSON.parse(saved.parsed_json)); } catch { /* re-parse */ }
      }
    }
  } catch {
    // Disposable cache: ignore read errors
  } finally {
    closeQuietly(db);
  }
  return hits;
}

/**
 * Persists compiled board snapshot, tracked `(mtimeMs, size)` records, and optional parsed shot cards
 * into disposable `<project>/.studio-index.sqlite` (WAL mode) and closes handle immediately (zero Windows EBUSY).
 */
export async function writeBoardIndex(root, { board, trackedPaths = [], shotCards = null } = {}) {
  if (!root || !board || !isSqliteAvailable()) return false;
  const absRoot = path.resolve(String(root));
  let db = null;
  try {
    const kindByPath = new Map(trackedPaths.map((t) => (typeof t === 'string' ? [t, 'file'] : [t.path, t.kind || 'file'])));
    const stats = statListFast(trackedPaths.map((t) => (typeof t === 'string' ? t : t.path)));
    const tracked = stats.map((s) => ({
      path: s.path,
      kind: kindByPath.get(s.path) || (s.isDir ? 'dir' : 'file'),
      mtimeMs: s.mtimeMs,
      size: s.size,
    }));
    const trackedJson = JSON.stringify(tracked);
    const boardJson = JSON.stringify(board);
    const now = Date.now();

    try {
      db = openIndex(absRoot, { readonly: false });
    } catch {
      await dropBoardIndex(absRoot).catch(() => {});
      db = openIndex(absRoot, { readonly: false });
    }
    if (!db) return false;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT OR REPLACE INTO board_snapshot (id, schema_version, root, tracked_json, board_json, updated_at) VALUES (1, ?, ?, ?, ?, ?)')
        .run(SCHEMA_VERSION, absRoot, trackedJson, boardJson, now);
      if (Array.isArray(shotCards)) {
        db.prepare('DELETE FROM shot_cards').run();
        const insertCard = db.prepare('INSERT OR REPLACE INTO shot_cards (path, mtime_ms, size, parsed_json) VALUES (?, ?, ?, ?)');
        for (const card of shotCards) {
          insertCard.run(
            card.file,
            Math.round(Number(card.time || 0) * 1000) / 1000,
            Number(card.size || 0),
            JSON.stringify(card.parsed),
          );
        }
      }
      db.exec('COMMIT');
    } catch (inner) {
      try { db.exec('ROLLBACK'); } catch {}
      throw inner;
    }
    closeQuietly(db);
    db = null;

    try {
      const dbStat = statSync(indexPathFor(absRoot));
      setMemCache(absRoot, { dbMtimeMs: dbStat.mtimeMs, dbSize: dbStat.size, tracked, boardJson });
    } catch { /* ignore */ }
    return true;
  } catch {
    closeQuietly(db);
    db = null;
    await dropBoardIndex(absRoot).catch(() => {});
    return false;
  } finally {
    closeQuietly(db);
  }
}

/** Removes the disposable `.studio-index.sqlite` (and `-wal`/`-shm` sidecars) and clears its RAM mirror. */
export async function dropBoardIndex(root) {
  if (!root) return;
  const absRoot = path.resolve(String(root));
  memCache.delete(absRoot);
  const base = indexPathFor(absRoot);
  await Promise.all([
    rm(base, { force: true }).catch(() => {}),
    rm(`${base}-wal`, { force: true }).catch(() => {}),
    rm(`${base}-shm`, { force: true }).catch(() => {}),
  ]);
}
