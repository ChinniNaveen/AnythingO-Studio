// Keeps what a workflow run made inside the open project's folder: <project>\outputs\<workflow>\.
// Pictures, clips and sounds from ComfyUI or an online service are downloaded; files a program wrote elsewhere are copied.
// Files already inside the project folder are left where they are. Nothing outside the project is changed.
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { basename, extname, join, resolve, relative, isAbsolute } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { atomicWrite, isInsideReal, requireDiskSpace, safeFilename, safeRename } from './safe-fs.mjs';

const MEDIA = /\.(png|jpe?g|gif|webp|bmp|mp4|webm|mov|m4v|mp3|wav|ogg|flac|m4a)$/i;
const MIME = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'video/mp4': '.mp4', 'video/webm': '.webm', 'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/ogg': '.ogg' };
const MAX_DOWNLOAD_BYTES = 2 * 1024 ** 3; // 2 GB safety cap on web output downloads
const safe = (name) => safeFilename(name, '', 80);
const there = async (p) => { try { await stat(p); return true; } catch { return false; } };
export const insideFolder = (root, file) => { const rel = relative(resolve(root), resolve(file)); return !rel || (!rel.startsWith('..') && !isAbsolute(rel)); };

/** Where a picture, clip or sound came from: { kind: 'web'|'file'|'data', name, ... }, or null when it is not one. */
export function outputSource(src) {
  const text = String(src || '').trim();
  if (/^data:(image|video|audio)\/[\w.+-]+;base64,/i.test(text)) { const mime = text.slice(5, text.indexOf(';')).toLowerCase(); return { kind: 'data', name: `picture${MIME[mime] || '.bin'}`, mime }; }
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      const name = url.searchParams.get('filename') || decodeURIComponent(url.pathname.split('/').pop() || '');
      return { kind: 'web', url: text, name: safe(basename(name)) || 'download' };
    } catch { return null; }
  }
  let file = text;
  if (/^file:/i.test(text)) { try { file = fileURLToPath(text); } catch { return null; } }
  if ((/^[A-Za-z]:[\\/]/.test(file) || file.startsWith('/')) && MEDIA.test(file)) return { kind: 'file', file, name: safe(basename(file.replace(/\\/g, '/'))) };
  return null;
}

async function freeName(folder, name) {
  const ext = extname(name); const stem = name.slice(0, name.length - ext.length) || 'file';
  let file = join(folder, name);
  for (let n = 2; await there(file); n += 1) file = join(folder, `${stem} (${n})${ext}`);
  return file;
}

/** Saves each source into <root>\outputs\<workflow>\. Returns { folder, kept: [{ src, file }], skipped: [{ src, why }] }. */
// `since` (ms): a file on disk older than this was not made by the run (a picture picked as an input), so it is left out.
// A ComfyUI address of an uploaded input (type=input) is left out the same way.
export async function keepOutputs(root, workflow, sources, { fetch = globalThis.fetch, since = 0 } = {}) {
  if (!root || !await there(root)) throw new Error('Open or save a project first, so its files have a folder.');
  const folder = join(root, 'outputs', safe(workflow) || 'Workflow');
  const kept = []; const skipped = []; const seen = new Set();
  for (const src of sources || []) {
    if (seen.has(src)) continue; seen.add(src);
    const source = outputSource(src);
    if (!source) { skipped.push({ src, why: 'not a picture, clip or sound' }); continue; }
    try {
      if (source.kind === 'file') {
        if (await isInsideReal(root, source.file)) { kept.push({ src, file: source.file, already: true }); continue; }
        const info = await stat(source.file);
        if (!info.isFile()) throw new Error('not a file');
        if (since && info.mtimeMs < since) { skipped.push({ src, why: 'picked as an input, not made by this run', input: true }); continue; }
        await requireDiskSpace(root, info.size + 16 * 1024 * 1024, { label: 'saving run outputs' });
        await mkdir(folder, { recursive: true });
        const file = await freeName(folder, source.name);
        const part = `${file}.${randomUUID()}.part`;
        try { await copyFile(source.file, part); await safeRename(part, file); }
        catch (error) { await rm(part, { force: true }).catch(() => {}); throw error; }
        kept.push({ src, file });
      } else if (source.kind === 'data') {
        const bytes = Buffer.from(src.slice(src.indexOf(',') + 1), 'base64');
        await requireDiskSpace(root, bytes.length + 16 * 1024 * 1024, { label: 'saving run outputs' });
        await mkdir(folder, { recursive: true });
        const file = await freeName(folder, source.name);
        await atomicWrite(file, bytes);
        kept.push({ src, file });
      } else {
        if (/[?&]type=input(&|$)/i.test(source.url)) { skipped.push({ src, why: 'picked as an input, not made by this run', input: true }); continue; }
        const response = await fetch(source.url);
        if (!response.ok || !response.body) throw new Error(`the download failed (${response.status})`);
        const declared = Number(response.headers.get('content-length')) || 0;
        if (declared > MAX_DOWNLOAD_BYTES) throw new Error('the output file is larger than 2 GB');
        await requireDiskSpace(root, declared + 16 * 1024 * 1024, { label: 'saving run outputs' });
        let name = source.name;
        if (!extname(name)) name += MIME[String(response.headers.get('content-type') || '').split(';')[0].toLowerCase()] || '';
        await mkdir(folder, { recursive: true });
        const file = await freeName(folder, name);
        const part = `${file}.${randomUUID()}.part`;
        let total = 0;
        const limiter = new Transform({
          transform(chunk, _enc, next) {
            total += chunk.length;
            if (total > MAX_DOWNLOAD_BYTES) next(new Error('the output file is larger than 2 GB'));
            else next(null, chunk);
          },
        });
        try {
          await pipeline(Readable.fromWeb(response.body), limiter, createWriteStream(part, { flags: 'wx' }));
          await safeRename(part, file);
        } catch (error) {
          await rm(part, { force: true }).catch(() => {});
          throw error;
        }
        kept.push({ src, file });
      }
    } catch (error) { skipped.push({ src, why: error.message }); }
  }
  return { folder, kept, skipped };
}
