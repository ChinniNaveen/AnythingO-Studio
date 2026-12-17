const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const API = 'https://api.polyhaven.com/assets?t=models';
const FILES_API = 'https://api.polyhaven.com/files/';
const USER_AGENT = 'AnythingO-Studio';
const ID_RE = /^[a-zA-Z0-9_-]{1,100}$/;
const DL_HOST_RE = /^https:\/\/dl\.polyhaven\.(org|com)\//;
const GLB_MAGIC = 0x46546c67; // 'glTF'
const JSON_CHUNK = 0x4e4f534a; // 'JSON'
const BIN_CHUNK = 0x004e4942; // 'BIN\0'
const MAX_DOWNLOAD_BYTES = 150 * 1024 * 1024;
const MAX_INCLUDES = 32;

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

async function listModels(fetcher = fetch) {
  let response;
  try {
    response = await fetcher(API, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error('Could not connect to Poly Haven. Check your internet connection and try again.');
  }
  if (!response.ok) throw new Error('Poly Haven is unavailable. Please try again later.');
  const data = await response.json();
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Poly Haven returned an invalid catalog.');
  return Object.entries(data)
    .filter(([id, item]) => ID_RE.test(id) && item && typeof item.name === 'string')
    .map(([id, item]) => ({
      id,
      name: item.name.slice(0, 120),
      thumbnail: typeof item.thumbnail_url === 'string' && /^https:\/\/cdn\.polyhaven\.com\//.test(item.thumbnail_url) ? item.thumbnail_url : '',
      tags: Array.isArray(item.tags) ? item.tags.filter((x) => typeof x === 'string').slice(0, 30) : [],
    }));
}

const pad4 = (n) => (n + 3) & ~3;

function isSafeRelativeKey(key) {
  if (typeof key !== 'string' || !key || key.length > 260) return false;
  if (key.includes('\0') || key.startsWith('/') || key.startsWith('\\') || /^[a-zA-Z]:/.test(key)) return false;
  const parts = key.replace(/\\/g, '/').split('/');
  return parts.every((seg) => seg && seg !== '.' && seg !== '..');
}

function assertPolyhavenDownloadUrl(url) {
  if (typeof url !== 'string' || !DL_HOST_RE.test(url)) {
    throw new Error('Poly Haven returned an untrusted download address.');
  }
}

function decodeDataUri(uri) {
  const match = /^data:([^;,]*);base64,([A-Za-z0-9+/=\s]+)$/i.exec(uri);
  if (!match) return null;
  return { mimeType: match[1] || 'application/octet-stream', bytes: Buffer.from(match[2], 'base64') };
}

/**
 * Packs a glTF 2.0 JSON object plus a Map<relativePath, Buffer> of its referenced `.bin` buffers
 * and texture images into a single self-contained binary `.glb` Buffer (4-byte aligned).
 */
function packGltfToGlb(rawGltf, fileMap = new Map()) {
  if (!rawGltf || typeof rawGltf !== 'object' || Array.isArray(rawGltf)) {
    throw new Error('Invalid glTF document.');
  }
  const gltf = JSON.parse(JSON.stringify(rawGltf));
  const lookup = new Map();
  for (const [k, v] of fileMap.entries()) {
    const buf = Buffer.isBuffer(v) ? v : Buffer.from(v);
    lookup.set(k.replace(/\\/g, '/'), buf);
    lookup.set(path.posix.basename(k.replace(/\\/g, '/')), buf);
  }
  const findBytes = (uri) => {
    if (typeof uri !== 'string') return null;
    if (uri.startsWith('data:')) return decodeDataUri(uri)?.bytes || null;
    const clean = decodeURIComponent(uri).replace(/\\/g, '/').replace(/^\.\//, '');
    return lookup.get(clean) || lookup.get(path.posix.basename(clean)) || null;
  };

  const binChunks = [];
  let binOffset = 0;
  const appendBin = (bytes) => {
    const start = binOffset;
    const padded = pad4(bytes.length);
    binChunks.push(bytes);
    if (padded > bytes.length) binChunks.push(Buffer.alloc(padded - bytes.length));
    binOffset += padded;
    return { byteOffset: start, byteLength: bytes.length };
  };

  const bufferOffsets = [];
  const origBuffers = Array.isArray(gltf.buffers) ? gltf.buffers : [];
  for (let i = 0; i < origBuffers.length; i += 1) {
    const bufDef = origBuffers[i];
    const bytes = bufDef?.uri ? findBytes(bufDef.uri) : null;
    if (!bytes) throw new Error(`Missing glTF binary buffer: ${bufDef?.uri || i}`);
    const placed = appendBin(bytes);
    bufferOffsets[i] = placed.byteOffset;
  }

  const bufferViews = Array.isArray(gltf.bufferViews) ? gltf.bufferViews : [];
  for (const view of bufferViews) {
    const idx = Number.isInteger(view?.buffer) ? view.buffer : 0;
    const base = bufferOffsets[idx] || 0;
    view.buffer = 0;
    view.byteOffset = (Number(view.byteOffset) || 0) + base;
  }

  if (Array.isArray(gltf.images)) {
    for (const image of gltf.images) {
      if (!image || typeof image.uri !== 'string') continue;
      const dataUri = image.uri.startsWith('data:') ? decodeDataUri(image.uri) : null;
      const bytes = dataUri ? dataUri.bytes : findBytes(image.uri);
      if (!bytes) continue;
      const placed = appendBin(bytes);
      const ext = path.extname(image.uri.split('?')[0]).toLowerCase();
      const viewIndex = bufferViews.length;
      bufferViews.push({ buffer: 0, byteOffset: placed.byteOffset, byteLength: placed.byteLength });
      delete image.uri;
      image.bufferView = viewIndex;
      if (!image.mimeType) image.mimeType = dataUri?.mimeType || MIME_BY_EXT[ext] || 'image/jpeg';
    }
  }

  if (bufferViews.length) gltf.bufferViews = bufferViews;
  if (binOffset > 0) gltf.buffers = [{ byteLength: binOffset }];
  else delete gltf.buffers;

  const jsonRaw = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = pad4(jsonRaw.length);
  const jsonChunk = jsonPad > jsonRaw.length
    ? Buffer.concat([jsonRaw, Buffer.alloc(jsonPad - jsonRaw.length, 0x20)])
    : jsonRaw;
  const binBuf = binOffset > 0 ? Buffer.concat(binChunks, binOffset) : Buffer.alloc(0);

  const totalLength = 12 + 8 + jsonChunk.length + (binBuf.length ? 8 + binBuf.length : 0);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(GLB_MAGIC, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHead = Buffer.alloc(8);
  jsonHead.writeUInt32LE(jsonChunk.length, 0);
  jsonHead.writeUInt32LE(JSON_CHUNK, 4);

  if (!binBuf.length) return Buffer.concat([header, jsonHead, jsonChunk]);

  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(binBuf.length, 0);
  binHead.writeUInt32LE(BIN_CHUNK, 4);
  return Buffer.concat([header, jsonHead, jsonChunk, binHead, binBuf]);
}

function isValidGlbBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 20 && buf.readUInt32LE(0) === GLB_MAGIC && buf.readUInt32LE(4) === 2;
}

async function fetchPolyhavenBytes(url, fetcher, remainingBytes) {
  assertPolyhavenDownloadUrl(url);
  let res;
  try {
    res = await fetcher(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new Error('Could not download the Poly Haven model. Check your internet connection and try again.');
  }
  if (!res.ok) throw new Error('Poly Haven could not serve that model right now.');
  if (res.url && !DL_HOST_RE.test(res.url)) {
    throw new Error('Poly Haven redirected to an untrusted host.');
  }
  const headerLen = Number(res.headers?.get?.('content-length') || 0);
  if (Number.isFinite(headerLen) && headerLen > remainingBytes) {
    throw new Error('This Poly Haven model is too large (limit is 150 MB).');
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > remainingBytes) {
    throw new Error('This Poly Haven model is too large (limit is 150 MB).');
  }
  return buf;
}

function pickResolution(gltfTree) {
  if (!gltfTree || typeof gltfTree !== 'object') return null;
  for (const preferred of ['1k', '2k', '4k']) {
    if (gltfTree[preferred] && typeof gltfTree[preferred] === 'object') return [preferred, gltfTree[preferred]];
  }
  const first = Object.entries(gltfTree).find(([, entry]) => entry && typeof entry === 'object');
  return first || null;
}

/**
 * Downloads a CC0 3D model from Poly Haven and writes a self-contained `.glb` into `destDir`.
 * Returns immediately from cache if already downloaded. Enforces strict `dl.polyhaven.(org|com)` URLs,
 * 150 MB total size cap, relative-path traversal checks, and GLB magic verification.
 */
async function downloadModel(id, destDir, { name = '', fetcher = fetch } = {}) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('Invalid Poly Haven model ID.');
  if (typeof destDir !== 'string' || !destDir.trim()) throw new Error('Choose a destination folder first.');

  const resolvedDest = path.resolve(destDir);
  await fs.promises.mkdir(resolvedDest, { recursive: true });
  const realDest = await fs.promises.realpath(resolvedDest);
  const displayName = (typeof name === 'string' && name.trim() ? name.trim() : id.replace(/[_-]+/g, ' ')).slice(0, 80);
  const credit = `Poly Haven · CC0 (https://polyhaven.com/a/${encodeURIComponent(id)})`;

  // Return cached GLB immediately if present and valid.
  for (const resTag of ['1k', '2k', '4k']) {
    const candidate = path.join(realDest, `${id}-${resTag}.glb`);
    try {
      const stat = await fs.promises.stat(candidate);
      if (stat.isFile() && stat.size >= 20) {
        const fd = await fs.promises.open(candidate, 'r');
        const head = Buffer.alloc(20);
        try { await fd.read(head, 0, 20, 0); } finally { await fd.close(); }
        if (isValidGlbBuffer(head)) {
          return { id, name: displayName, path: candidate, size: stat.size, credit, cached: true };
        }
      }
    } catch { /* not cached */ }
  }

  let filesRes;
  try {
    filesRes = await fetcher(`${FILES_API}${encodeURIComponent(id)}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error('Could not reach Poly Haven to look up this model.');
  }
  if (!filesRes.ok) throw new Error('Poly Haven could not find files for this model.');
  const files = await filesRes.json();
  const picked = pickResolution(files?.gltf) || pickResolution(files?.glb);
  if (!picked) throw new Error('This Poly Haven asset does not provide a 3D glTF/GLB download.');

  const [resTag, entry] = picked;
  const safeRes = resTag.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || '1k';
  const targetPath = path.resolve(realDest, `${id}-${safeRes}.glb`);
  if (path.dirname(targetPath) !== realDest) throw new Error('Invalid destination path.');

  let glbBytes;
  if (entry.glb?.url) {
    if (Number(entry.glb.size) > MAX_DOWNLOAD_BYTES) {
      throw new Error('This Poly Haven model is too large (limit is 150 MB).');
    }
    glbBytes = await fetchPolyhavenBytes(entry.glb.url, fetcher, MAX_DOWNLOAD_BYTES);
    if (!isValidGlbBuffer(glbBytes)) throw new Error('Poly Haven returned an invalid GLB file.');
  } else if (entry.gltf?.url) {
    const gltfEntry = entry.gltf;
    const includes = gltfEntry.include && typeof gltfEntry.include === 'object' ? Object.entries(gltfEntry.include) : [];
    if (includes.length > MAX_INCLUDES) throw new Error('This Poly Haven model has too many companion files to pack safely.');
    let declaredTotal = Number(gltfEntry.size) || 0;
    for (const [relKey, inc] of includes) {
      if (!isSafeRelativeKey(relKey)) throw new Error('Invalid file path inside Poly Haven model package.');
      assertPolyhavenDownloadUrl(inc?.url);
      declaredTotal += Number(inc?.size) || 0;
    }
    if (declaredTotal > MAX_DOWNLOAD_BYTES) {
      throw new Error('This Poly Haven model is too large (limit is 150 MB).');
    }

    let remaining = MAX_DOWNLOAD_BYTES;
    const gltfBuf = await fetchPolyhavenBytes(gltfEntry.url, fetcher, remaining);
    remaining -= gltfBuf.length;
    let gltfJson;
    try { gltfJson = JSON.parse(gltfBuf.toString('utf8')); }
    catch { throw new Error('Poly Haven returned an invalid glTF description.'); }

    const fileMap = new Map();
    for (const [relKey, inc] of includes) {
      const incBuf = await fetchPolyhavenBytes(inc.url, fetcher, remaining);
      remaining -= incBuf.length;
      fileMap.set(relKey, incBuf);
    }
    glbBytes = packGltfToGlb(gltfJson, fileMap);
  } else {
    throw new Error('This Poly Haven asset does not provide a glTF/GLB file.');
  }

  const tmp = `${targetPath}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(tmp, glbBytes);
    await fs.promises.rename(tmp, targetPath);
  } catch (err) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }

  return { id, name: displayName, path: targetPath, size: glbBytes.length, credit, cached: false };
}

module.exports = { listModels, downloadModel, packGltfToGlb };
