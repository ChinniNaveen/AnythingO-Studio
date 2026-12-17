// Shared test temp-directory helpers with automatic `after()` / `finally` / process-exit cleanup.
// Prevents leaked `mkdtemp` folders in `os.tmpdir()` across the unit test suite (Windows-safe retries).
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const trackedDirs = new Set();
let exitHookRegistered = false;

function registerExitCleanup() {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.on('exit', () => {
    for (const dir of [...trackedDirs]) {
      trackedDirs.delete(dir);
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 }); } catch { /* best-effort */ }
    }
  });
}

/** Drop-in replacement for `fs/promises.mkdtemp(prefix)` that guarantees temp-dir cleanup on process exit. */
export async function trackedMkdtemp(prefix) {
  registerExitCleanup();
  const dir = await mkdtemp(prefix);
  trackedDirs.add(dir);
  return dir;
}

/** Drop-in replacement for `fs.mkdtempSync(prefix)` that guarantees temp-dir cleanup on process exit. */
export function trackedMkdtempSync(prefix) {
  registerExitCleanup();
  const dir = mkdtempSync(prefix);
  trackedDirs.add(dir);
  return dir;
}

/** Removes a temporary directory with Windows-safe retry backoff. */
export async function cleanupTempDir(dir) {
  if (!dir) return;
  trackedDirs.delete(dir);
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
  } catch { /* ignore already-removed or locked */ }
}

/** Synchronous temp-directory removal with Windows-safe retry backoff. */
export function cleanupTempDirSync(dir) {
  if (!dir) return;
  trackedDirs.delete(dir);
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
  } catch { /* ignore */ }
}

/**
 * Creates a tracked temp dir. If a `node:test` TestContext `t` is passed, registers `t.after()` cleanup;
 * always also swept on process exit as a zero-leak safety net.
 */
export async function makeTempDir(prefix = 'flows-test-', t = null) {
  registerExitCleanup();
  const dir = await mkdtemp(path.join(tmpdir(), String(prefix || 'flows-test-')));
  trackedDirs.add(dir);
  if (t && typeof t.after === 'function') {
    t.after(() => cleanupTempDir(dir));
  }
  return dir;
}

/** Synchronous variant for tests that create temp fixtures synchronously. */
export function makeTempDirSync(prefix = 'flows-test-', t = null) {
  registerExitCleanup();
  const dir = mkdtempSync(path.join(tmpdir(), String(prefix || 'flows-test-')));
  trackedDirs.add(dir);
  if (t && typeof t.after === 'function') {
    t.after(() => cleanupTempDir(dir));
  }
  return dir;
}

/**
 * Runs `fn(dir)` with a fresh temporary directory and guarantees `finally` cleanup even on failure.
 * Supports both `withTempDir(fn)` and `withTempDir('prefix-', fn)`.
 */
export async function withTempDir(prefixOrFn, maybeFn) {
  const prefix = typeof prefixOrFn === 'string' ? prefixOrFn : 'flows-test-';
  const fn = typeof prefixOrFn === 'function' ? prefixOrFn : maybeFn;
  if (typeof fn !== 'function') throw new Error('withTempDir requires a callback function.');
  const dir = await makeTempDir(prefix);
  try {
    return await fn(dir);
  } finally {
    await cleanupTempDir(dir);
  }
}

/** Reads `electron/main.cjs` + all modular domain registrars in `electron/ipc/*.mjs` for static security assertions. */
export function readAllMainSources(repoRoot) {
  const electronDir = path.join(repoRoot, 'electron');
  const parts = [readFileSync(path.join(electronDir, 'main.cjs'), 'utf8')];
  const ipcDir = path.join(electronDir, 'ipc');
  try {
    for (const name of readdirSync(ipcDir).filter((f) => f.endsWith('.mjs')).sort()) {
      parts.push(readFileSync(path.join(ipcDir, name), 'utf8'));
    }
  } catch { /* no ipc dir */ }
  return parts.join('\n');
}
