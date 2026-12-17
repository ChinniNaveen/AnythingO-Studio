// Durable queue store for paid online jobs so interrupted fal requests can resume or collect output without re-charging.
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { atomicWrite, readJsonSafe, withFileQueue } from './safe-fs.mjs';

export const DEFAULT_JOB_MAX_AGE_MS = 48 * 3600 * 1000;
const MAX_STORED_JOBS = 100;
const RECOVERABLE_STATES = new Set(['running', 'completed']);

function stableJson(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
}

export function jobFingerprint(modelPath, input = {}) {
  return createHash('sha256')
    .update(String(modelPath || ''))
    .update('\n')
    .update(stableJson(input ?? {}))
    .digest('hex')
    .slice(0, 32);
}

function cleanText(text, max = 200) {
  return String(text || '')
    .replace(/data:[^\s"']+/gi, '[data]')
    .replace(/\b(?:Key|Bearer)\s+[A-Za-z0-9._:-]+/gi, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function isExpired(record, now, maxAgeMs) {
  const stamp = Number(record?.updatedAt || record?.createdAt || 0);
  if (!Number.isFinite(stamp) || stamp <= 0) return true;
  return (now - stamp) > maxAgeMs;
}

export function createOnlineJobStore({ directory, maxAgeMs = DEFAULT_JOB_MAX_AGE_MS } = {}) {
  if (!directory) throw new Error('directory is required for online job store');
  const file = path.join(path.resolve(String(directory)), 'online-jobs.json');

  async function loadValid(effectiveMaxAge = maxAgeMs) {
    const now = Date.now();
    const res = await readJsonSafe(file, {
      fallback: [],
      backup: true,
      validate: Array.isArray,
    });
    const list = Array.isArray(res.data) ? res.data : [];
    return list.filter((rec) => rec && typeof rec === 'object' && rec.id && !isExpired(rec, now, effectiveMaxAge));
  }

  async function writeList(list) {
    const trimmed = list.slice(-MAX_STORED_JOBS);
    await atomicWrite(file, JSON.stringify(trimmed, null, 2), { backup: true });
  }

  async function patchRecord(id, patch) {
    return withFileQueue(file, async () => {
      const list = await loadValid();
      const idx = list.findIndex((rec) => rec.id === id);
      if (idx < 0) return null;
      const updated = { ...list[idx], ...patch, updatedAt: Date.now() };
      const next = [...list];
      next[idx] = updated;
      await writeList(next);
      return { ...updated };
    });
  }

  return {
    file,

    get(id) {
      return withFileQueue(file, async () => {
        const list = await loadValid();
        const found = list.find((rec) => rec.id === id);
        return found ? { ...found } : null;
      });
    },

    saveSubmitted({
      id,
      provider = 'fal',
      kind = 'picture',
      label = '',
      model = '',
      fingerprint = '',
      requestId = '',
      statusUrl = '',
      resultUrl = '',
      usd = 0,
      saveFolder = '',
      promptSnippet = '',
    }) {
      return withFileQueue(file, async () => {
        const list = await loadValid();
        const now = Date.now();
        const existingIdx = requestId
          ? list.findIndex((rec) => rec.requestId === requestId && rec.model === String(model || ''))
          : -1;
        const record = {
          id: existingIdx >= 0 ? list[existingIdx].id : String(id || randomUUID()),
          provider: String(provider || 'fal'),
          kind: String(kind || 'picture'),
          label: cleanText(label, 120),
          model: String(model || ''),
          fingerprint: String(fingerprint || ''),
          requestId: String(requestId || ''),
          statusUrl: String(statusUrl || ''),
          resultUrl: String(resultUrl || ''),
          usd: Number(usd) || 0,
          status: 'running',
          outputUrl: '',
          savedFile: '',
          saveFolder: String(saveFolder || ''),
          promptSnippet: cleanText(promptSnippet, 120),
          error: '',
          createdAt: existingIdx >= 0 ? list[existingIdx].createdAt : now,
          updatedAt: now,
        };
        const next = existingIdx >= 0
          ? list.map((item, idx) => (idx === existingIdx ? record : item))
          : [...list, record];
        await writeList(next);
        return { ...record };
      });
    },

    findPending(fingerprint, options = {}) {
      const target = String(fingerprint || '');
      if (!target) return Promise.resolve(null);
      const effectiveMaxAge = options.maxAgeMs ?? maxAgeMs;
      return withFileQueue(file, async () => {
        const list = await loadValid(effectiveMaxAge);
        for (let i = list.length - 1; i >= 0; i -= 1) {
          const rec = list[i];
          if (rec.fingerprint === target && RECOVERABLE_STATES.has(rec.status)) {
            return { ...rec };
          }
        }
        return null;
      });
    },

    markCompleted(id, outputUrl) {
      return patchRecord(id, { status: 'completed', outputUrl: String(outputUrl || ''), error: '' });
    },

    markCollected(id, savedFile) {
      return patchRecord(id, { status: 'collected', savedFile: String(savedFile || ''), error: '' });
    },

    markFailed(id, error) {
      return patchRecord(id, { status: 'failed', error: cleanText(error, 240) });
    },

    dismiss(id) {
      return patchRecord(id, { status: 'dismissed' });
    },

    listRecoverable() {
      return withFileQueue(file, async () => {
        const list = await loadValid();
        return list
          .filter((rec) => RECOVERABLE_STATES.has(rec.status))
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
          .map((rec) => ({ ...rec }));
      });
    },
  };
}
