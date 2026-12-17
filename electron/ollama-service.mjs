import fs from 'node:fs';
import path from 'node:path';
import childProcess from 'node:child_process';

function readEnv(env, key) {
  if (!env || typeof env !== 'object') return '';
  if (typeof env[key] === 'string' && env[key]) return env[key];
  const target = key.toLowerCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === target && typeof v === 'string' && v) return v;
  }
  return '';
}

/**
 * Returns true iff `rawUrl` parses as HTTP/HTTPS pointing to loopback port 11434.
 */
export function isOllamaUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const url = new URL(rawUrl.trim());
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(url.hostname.toLowerCase()) &&
      url.port === '11434'
    );
  } catch {
    return false;
  }
}

/**
 * Finds the Ollama executable across standard OS locations and `env.PATH`, returning the first existing path or `''`.
 */
export function findOllamaExecutable({
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync,
} = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const candidates = [];
  const seen = new Set();
  const push = (candidate) => {
    if (!candidate || typeof candidate !== 'string') return;
    const key = platform === 'linux' ? candidate : candidate.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(candidate);
  };

  if (platform === 'win32') {
    const localAppData = readEnv(env, 'LOCALAPPDATA');
    const programFiles = readEnv(env, 'ProgramFiles');
    if (localAppData) push(p.join(localAppData, 'Programs', 'Ollama', 'ollama.exe'));
    if (programFiles) push(p.join(programFiles, 'Ollama', 'ollama.exe'));
  } else if (platform === 'darwin') {
    push('/usr/local/bin/ollama');
    push('/opt/homebrew/bin/ollama');
    push('/Applications/Ollama.app/Contents/Resources/ollama');
  } else {
    push('/usr/local/bin/ollama');
    push('/usr/bin/ollama');
  }

  const binName = platform === 'win32' ? 'ollama.exe' : 'ollama';
  const rawPath = readEnv(env, 'PATH');
  if (rawPath) {
    for (const part of rawPath.split(p.delimiter)) {
      const cleaned = part.trim().replace(/^"(.*)"$/, '$1').trim();
      if (cleaned) push(p.join(cleaned, binName));
    }
  }

  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) return candidate;
    } catch {
      /* ignore inaccessible entries */
    }
  }
  return '';
}

const isChildAlive = (child) => Boolean(child) && child.exitCode == null && child.signalCode == null && !child.killed;

/**
 * Manages an on-demand headless `ollama serve` child process without launching the GUI tray app.
 */
export function createOllamaService({
  baseUrl = 'http://127.0.0.1:11434',
  spawn = childProcess.spawn,
  fetcher = fetch,
  existsSync = fs.existsSync,
  platform = process.platform,
  env = process.env,
  failCooldownMs = 5000,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  pollIntervalMs = 250,
} = {}) {
  const base = String(baseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  let spawnedChild = null;
  let inFlight = null;
  let lastFailedAt = 0;

  async function isRunning(timeoutMs = 1500) {
    try {
      const res = await fetcher(`${base}/api/tags`, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
      });
      try { await res?.body?.cancel?.(); } catch { /* ignore body cancel errors */ }
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }

  function stop() {
    const child = spawnedChild;
    spawnedChild = null;
    if (!isChildAlive(child)) return false;
    try {
      if (spawn === childProcess.spawn && platform === 'win32' && child.pid) {
        try {
          childProcess.execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
            timeout: 3000,
          });
          return true;
        } catch {
          /* fall through to child.kill() */
        }
      }
      child.kill();
      return true;
    } catch {
      return false;
    }
  }

  async function startHeadless(timeoutMs) {
    const exe = findOllamaExecutable({ platform, env, existsSync });
    if (!exe) {
      lastFailedAt = now();
      return { ok: false, reason: 'not-installed' };
    }

    if (isChildAlive(spawnedChild)) stop();

    let child;
    try {
      child = spawn(exe, ['serve'], {
        windowsHide: true,
        stdio: 'ignore',
        env: { ...env },
      });
    } catch {
      lastFailedAt = now();
      return { ok: false, reason: 'timeout' };
    }

    if (!child) {
      lastFailedAt = now();
      return { ok: false, reason: 'timeout' };
    }

    spawnedChild = child;
    const clearIfSame = () => {
      if (spawnedChild === child) spawnedChild = null;
    };
    child.on?.('exit', clearIfSame);
    child.on?.('error', clearIfSame);
    child.unref?.();

    const deadline = now() + Math.max(0, timeoutMs);
    while (true) {
      if (await isRunning(1000)) {
        lastFailedAt = 0;
        return { ok: true, started: true };
      }
      const remaining = deadline - now();
      if (remaining <= 0) break;
      await sleep(Math.min(pollIntervalMs, remaining));
    }

    lastFailedAt = now();
    return { ok: false, reason: 'timeout' };
  }

  function raceSignal(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) return Promise.resolve({ ok: false, reason: 'aborted' });
    return new Promise((resolve, reject) => {
      const onAbort = () => resolve({ ok: false, reason: 'aborted' });
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (val) => { signal.removeEventListener('abort', onAbort); resolve(val); },
        (err) => { signal.removeEventListener('abort', onAbort); reject(err); },
      );
    });
  }

  async function ensureRunning({ timeoutMs = 8000, force = false, signal } = {}) {
    if (signal?.aborted) return { ok: false, reason: 'aborted' };
    if (inFlight) return raceSignal(inFlight, signal);
    if (await isRunning(1200)) {
      lastFailedAt = 0;
      return { ok: true, started: false };
    }
    if (signal?.aborted) return { ok: false, reason: 'aborted' };
    if (inFlight) return raceSignal(inFlight, signal);
    if (!force && lastFailedAt && now() - lastFailedAt < failCooldownMs) {
      return { ok: false, reason: 'cooldown' };
    }

    const promise = startHeadless(timeoutMs).finally(() => {
      if (inFlight === promise) inFlight = null;
    });
    inFlight = promise;
    return raceSignal(promise, signal);
  }

  return { isRunning, ensureRunning, stop };
}
