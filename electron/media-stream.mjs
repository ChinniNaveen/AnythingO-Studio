// Secure local media streaming helpers for the `flows-media://` custom protocol.
// Pure/testable range parsing, MIME mapping, UNC & traversal rejection, and realpath root containment.
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { isInsideReal, isUncPath } from './safe-fs.mjs';

export const MEDIA_MIME_TYPES = Object.freeze({
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
});

/** Maps a media file extension to its MIME type, or returns '' when unsupported. */
export function mimeTypeForPath(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return '';
  const ext = path.extname(filePath.trim()).toLowerCase();
  return MEDIA_MIME_TYPES[ext] || '';
}

/** Formats a local filesystem path as a `flows-media://local?path=...` URL. */
export function mediaFileUrl(filePath) {
  return filePath ? `flows-media://local?path=${encodeURIComponent(String(filePath))}` : '';
}

/** True when a path contains a `..` traversal segment. */
export function hasTraversalSegment(filePath) {
  return typeof filePath === 'string' && /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(filePath);
}

/** Extracts the `path` query parameter from a `flows-media://local?path=...` URL, or '' if invalid. */
export function extractMediaPath(requestUrl) {
  if (typeof requestUrl !== 'string' || !requestUrl.trim()) return '';
  let parsed;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'flows-media:' || parsed.hostname.toLowerCase() !== 'local') return '';
  return parsed.searchParams.get('path') || '';
}

/**
 * Parses an HTTP `Range: bytes=start-end` header against a file of `size` bytes.
 * Supports `bytes=start-end`, `bytes=start-`, and suffix `bytes=-suffixLength`.
 * Returns `{ hasRange, valid, status: 200 | 206 | 416, start, end }`.
 */
export function parseByteRange(rangeHeader, size) {
  const total = Number(size);
  if (!Number.isInteger(total) || total < 0) {
    return { hasRange: false, valid: false, status: 416, start: 0, end: -1 };
  }
  if (rangeHeader === null || rangeHeader === undefined || String(rangeHeader).trim() === '') {
    return { hasRange: false, valid: true, status: 200, start: 0, end: total > 0 ? total - 1 : -1 };
  }
  const raw = String(rangeHeader).trim();
  if (!/^bytes=/i.test(raw)) {
    return { hasRange: false, valid: true, status: 200, start: 0, end: total > 0 ? total - 1 : -1 };
  }
  const spec = raw.slice(raw.indexOf('=') + 1).trim();
  if (!spec || spec.includes(',')) {
    return { hasRange: true, valid: false, status: 416, start: 0, end: -1 };
  }
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match || (!match[1] && !match[2]) || total === 0) {
    return { hasRange: true, valid: false, status: 416, start: 0, end: -1 };
  }

  if (!match[1] && match[2]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) {
      return { hasRange: true, valid: false, status: 416, start: 0, end: -1 };
    }
    const start = Math.max(0, total - suffix);
    return { hasRange: true, valid: true, status: 206, start, end: total - 1 };
  }

  const start = Number(match[1]);
  if (!Number.isSafeInteger(start) || start < 0 || start >= total) {
    return { hasRange: true, valid: false, status: 416, start: 0, end: -1 };
  }
  let end = match[2] ? Number(match[2]) : total - 1;
  if (!Number.isSafeInteger(end) || end < start) {
    return { hasRange: true, valid: false, status: 416, start: 0, end: -1 };
  }
  if (end >= total) end = total - 1;
  return { hasRange: true, valid: true, status: 206, start, end };
}

const deny = (status) => ({
  status,
  headers: {
    'Content-Type': 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  },
  start: 0,
  end: -1,
  size: 0,
  filePath: '',
});

/**
 * Validates a `flows-media://` request and optional HTTP `Range` header against `allowedRoots`.
 * Returns `{ status: 200 | 206 | 416 | 403 | 404, headers, start, end, size, filePath }`.
 */
export async function resolveMediaRequest({ url, rangeHeader = '', allowedRoots = [] } = {}) {
  const rawPath = extractMediaPath(url);
  if (!rawPath || rawPath.includes('\0') || isUncPath(rawPath) || hasTraversalSegment(rawPath) || !path.isAbsolute(rawPath)) {
    return deny(403);
  }
  if (!mimeTypeForPath(rawPath)) {
    return deny(403);
  }

  const roots = (Array.isArray(allowedRoots) ? allowedRoots : [])
    .filter((r) => typeof r === 'string' && r.trim() && !r.includes('\0') && !isUncPath(r) && path.isAbsolute(r));
  if (!roots.length) return deny(403);

  let insidePre = false;
  for (const root of roots) {
    if (await isInsideReal(root, rawPath, { allowEqual: false })) {
      insidePre = true;
      break;
    }
  }
  if (!insidePre) return deny(403);

  let realFile;
  let info;
  try {
    realFile = await realpath(rawPath);
    info = await stat(realFile);
  } catch {
    return deny(404);
  }
  if (!info.isFile()) return deny(404);
  if (isUncPath(realFile)) return deny(403);

  const mime = mimeTypeForPath(realFile);
  if (!mime) return deny(403);

  let insideReal = false;
  for (const root of roots) {
    if (await isInsideReal(root, realFile, { allowEqual: false })) {
      insideReal = true;
      break;
    }
  }
  if (!insideReal) return deny(403);

  const size = info.size;
  const range = parseByteRange(rangeHeader, size);
  if (!range.valid) {
    return {
      status: 416,
      headers: {
        'Content-Range': `bytes */${size}`,
        'Accept-Ranges': 'bytes',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
      start: 0,
      end: -1,
      size,
      filePath: realFile,
    };
  }

  const baseHeaders = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };

  if (range.status === 206) {
    const length = range.end - range.start + 1;
    return {
      status: 206,
      headers: {
        ...baseHeaders,
        'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
        'Content-Length': String(length),
      },
      start: range.start,
      end: range.end,
      size,
      filePath: realFile,
    };
  }

  return {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Length': String(size),
    },
    start: range.start,
    end: range.end,
    size,
    filePath: realFile,
  };
}
