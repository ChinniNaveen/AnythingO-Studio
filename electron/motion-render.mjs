// Motion Short renderer (issue #60): a page drawn in code becomes an mp4 without a graphics card.
// The page sets window.DUR (seconds) and window.seek(t), which draws the moment t on its <canvas> from scratch, and may set
// window.sound(sampleRate), which returns one or two Float32Arrays. It runs in a hidden, sandboxed window with no network
// and no Node (electron/main.cjs), so a page written by an AI can't touch the PC. Its sound is made in the same sandbox:
// no written code runs outside it. Frames are saved as PNGs so a stopped run carries on, and deleted after a good encode.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { safeFilename } from './safe-fs.mjs';

export const MOTION_FPS = 30;
export const MOTION_RATE = 44100;
export const MOTION_SIZES = { vertical: { width: 1080, height: 1920 }, wide: { width: 1920, height: 1080 } };
export const motionSize = (format) => MOTION_SIZES[format] || MOTION_SIZES.vertical;
const LONGEST = 180;

/** A file-safe name for the Short: letters, digits, dot, dash and underscore, at most 60 characters. */
export const motionName = (name) => safeFilename(String(name ?? '').replace(/[^\w.-]+/g, '-').replace(/^[.-]+|[.-]+$/g, ''), 'motion-short', 60);

/** The page's rules: only its own inline/local scripts and styles, pictures it makes itself, no network at all. */
export const MOTION_CSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; sandbox allow-scripts allow-same-origin";

/** Offline bundled libraries exposed read-only inside flows-preview://motion/<id>/__studio-libs/. */
export const STUDIO_LIB_PATH = '__studio-libs';
export const STUDIO_LIB_FILES = Object.freeze({
  'three.module.js': 'text/javascript; charset=utf-8',
  'three.core.js': 'text/javascript; charset=utf-8',
  'anime.min.js': 'text/javascript; charset=utf-8',
  'rough.js': 'text/javascript; charset=utf-8',
  'motion-kit.js': 'text/javascript; charset=utf-8',
  'glsl-studies-pack.js': 'text/javascript; charset=utf-8',
});
const MOTION_KIT_LIB_FILES = new Set(['anime.min.js', 'rough.js', 'motion-kit.js', 'glsl-studies-pack.js']);

function studioLibRootFor(page, libName) {
  if (!page || !Object.hasOwn(STUDIO_LIB_FILES, libName)) return '';
  if (page.motionLibs && MOTION_KIT_LIB_FILES.has(libName)) {
    if (typeof page.motionLibs === 'string') return page.motionLibs;
    if (typeof page.motionLibs === 'object' && typeof page.motionLibs[libName] === 'string') return page.motionLibs[libName];
  }
  for (const src of [page.libFolders, page.libs]) {
    if (!src) continue;
    if (typeof src === 'string') return src;
    if (typeof src === 'object') {
      const dir = Object.hasOwn(src, libName) ? src[libName] : src.default;
      if (typeof dir === 'string' && dir) return dir;
    }
  }
  return '';
}

/** Resolves the allowed directory root for a `__studio-libs/<file>` request (supports string or per-file map). */
export function studioLibRoot(page, rel) {
  const libsAt = `${STUDIO_LIB_PATH}/`;
  const text = String(rel || '');
  if (!text.startsWith(libsAt)) return '';
  return studioLibRootFor(page, text.slice(libsAt.length));
}

/** True for every request a Motion page may not make. It may only load itself and data:/blob: it made. */
export function blockedRequest(url) {
  const text = String(url);
  if (/^(data|blob):/i.test(text)) return false;
  return !/^flows-preview:\/\/motion\//i.test(text);
}

/** One entry per frame: its number, its time in seconds and its file name. */
export function frameList(duration, fps = MOTION_FPS) {
  const seconds = Number(duration);
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > LONGEST) throw new Error(`The page's length (window.DUR) must be 1 to ${LONGEST} seconds.`);
  const count = Math.round(seconds * fps);
  return Array.from({ length: count }, (_, index) => ({ index, t: index / fps, name: `f${String(index).padStart(4, '0')}.png` }));
}

/** ffmpeg arguments: frames (+ sound) to an H.264/AAC mp4 that plays on phones, YouTube and editors. */
// The video is always exactly the chosen size: a canvas of another size is fitted inside it on black (and an odd
// width or height, which H.264 refuses, never reaches the encoder). A sound shorter than the video is padded with silence.
export function encodeArguments({ framesDir, fps = MOTION_FPS, sound, output, width = MOTION_SIZES.vertical.width, height = MOTION_SIZES.vertical.height }) {
  return ['-hide_banner', '-loglevel', 'error', '-y', '-framerate', String(fps), '-i', path.join(framesDir, 'f%04d.png'),
    ...(sound ? ['-i', sound] : []),
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
    '-c:v', 'libx264', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-crf', '18',
    ...(sound ? ['-af', 'apad', '-c:a', 'aac', '-b:a', '192k', '-shortest'] : []),
    '-movflags', '+faststart', output];
}

/** 16-bit PCM stereo WAV from one (copied to both sides) or two channels of -1..1 samples. */
export function wavFile(channels, rate = MOTION_RATE) {
  const [left, right = left] = channels;
  const frames = Math.min(left.length, right.length);
  const data = Buffer.alloc(frames * 4);
  const sample = (v) => Math.round(Math.max(-1, Math.min(1, Number(v) || 0)) * 32767);
  for (let i = 0; i < frames; i++) { data.writeInt16LE(sample(left[i]), i * 4); data.writeInt16LE(sample(right[i]), i * 4 + 2); }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'ascii'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8, 'ascii');
  head.write('fmt ', 12, 'ascii'); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36, 'ascii'); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

// Code run inside the page by the hidden window. Each returns plain values, never functions or objects from the page.
export const durationScript = "(typeof window.seek === 'function' && typeof window.DUR === 'number' && Number.isFinite(window.DUR)) ? window.DUR : null";
export const captureScript = (t) => `(async () => { await window.FLOWS_READY; await window.seek(${Number(t)}); const c = document.querySelector('canvas');
  if (!c) throw new Error('The page has no canvas.'); return c.toDataURL('image/png'); })()`;
export const soundScript = (rate) => `(async () => { if (typeof window.sound !== 'function') return null;
  let out = await window.sound(${Number(rate)}); if (!Array.isArray(out)) out = [out];
  return out.slice(0, 2).map((ch) => { const f = ch instanceof Float32Array ? ch : Float32Array.from(ch);
    const b = new Uint8Array(f.buffer, f.byteOffset, f.byteLength); let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }); })()`;
/** The page's channels (base64 of Float32 bytes) back to Float32Arrays. */
export const channelsFromPage = (list) => list.map((text) => { const bytes = Buffer.from(String(text), 'base64');
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength - (bytes.byteLength % 4))); });
/** A data:image/png URL from the page to file bytes. */
export function pngFromDataUrl(url) {
  const match = /^data:image\/png;base64,(.+)$/s.exec(String(url));
  if (!match) throw new Error('The page did not give a picture for this frame.');
  return Buffer.from(match[1], 'base64');
}

/**
 * Makes the video. All side effects come in, so the steps can be tested without Electron or ffmpeg:
 * capture(t) -> PNG bytes, makeSound() -> channels or null, ffmpeg(args), exists/writeFile/makeDir/removeDir(file).
 * Returns { output, frames, sound, note } or { stopped: true, frames } when stopped() says so between frames.
 */
/** A short fingerprint of what the frames were made from, so frames of an older page or size are never reused. */
export const frameKey = (html, width, height, fps) => createHash('sha256').update(`${width}x${height}@${fps}\n${html}`).digest('hex').slice(0, 32);

export async function renderMotion({ duration, fps = MOTION_FPS, rate = MOTION_RATE, width = MOTION_SIZES.vertical.width, height = MOTION_SIZES.vertical.height,
  key = '', framesDir, output, soundFile, capture, makeSound, ffmpeg, exists, writeFile, readText = async () => '', rename = null, encode = encodeArguments,
  makeDir, removeDir, onProgress = () => {}, stopped = () => false }) {
  const frames = frameList(duration, fps);
  const keyFile = path.join(framesDir, 'frames-key.txt');
  if (await exists(framesDir) && (await readText(keyFile).catch(() => '')).trim() !== key) await removeDir(framesDir); // another page or size
  await makeDir(framesDir);
  await writeFile(keyFile, key);
  let made = 0;
  for (const frame of frames) {
    const file = path.join(framesDir, frame.name);
    if (!(await exists(file))) {
      if (stopped()) return { stopped: true, frames: frame.index };
      const picture = await capture(frame.t);
      if (rename) { await writeFile(`${file}.part`, picture); await rename(`${file}.part`, file); } // a crash never leaves half a frame
      else await writeFile(file, picture);
      made += 1;
    }
    onProgress({ stage: 'frames', frame: frame.index + 1, frames: frames.length });
  }
  onProgress({ stage: 'sound', frame: frames.length, frames: frames.length });
  let sound = null; let note = '';
  try {
    const channels = await makeSound();
    if (channels && channels.length && channels[0].length) { await writeFile(soundFile, wavFile(channels, rate)); sound = soundFile; }
    else note = 'The page has no sound, so the video is silent.';
  } catch (error) { note = `The sound could not be made (${String(error?.message || error).slice(0, 200)}), so the video is silent.`; }
  onProgress({ stage: 'encode', frame: frames.length, frames: frames.length });
  if (stopped()) return { stopped: true, frames: frames.length };
  await ffmpeg(encode({ framesDir, fps, sound, output, width, height }));
  await removeDir(framesDir);
  onProgress({ stage: 'done', frame: frames.length, frames: frames.length });
  return { output, frames: frames.length, made, sound: !!sound, note };
}

// ---- an animation page for the Editor's On top lane (#301) ----
// The same locked window, but the page may also load files from its own folder (its scripts, fonts and pictures,
// read-only, nothing above the folder) and Studio's own fonts. It is drawn see-through and saved as a VP9 WebM with
// alpha, which Play shows and the export lays over the cut. Kit pages wait with window.READY; Studio's own pages
// with window.FLOWS_READY.

/** The page may load itself and files from its own folder (same origin), and nothing from anywhere else. */
export const ANIMATION_CSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; sandbox allow-scripts allow-same-origin";
export const ANIMATION_LONGEST = 180;
/** Where Studio's own fonts are served to an animation page, inside its own origin. */
export const STUDIO_FONT_PATH = '__studio-fonts';

/**
 * A file of the page's folder for a request path, or null when it is outside it (.., an absolute path, a drive). The
 * folder's own files only: `rel` is what follows the page id in flows-preview://motion/<id>/<rel>.
 */
export function folderFile(folder, rel) {
  let text;
  try { text = decodeURIComponent(String(rel || '')); } catch { return null; }
  if (!text || text.includes('\0') || /^[a-z]:/i.test(text) || text.startsWith('/') || text.startsWith('\\')) return null;
  const root = path.resolve(String(folder));
  const full = path.resolve(root, text);
  const inside = path.relative(root, full);
  return inside && !inside.startsWith('..') && !path.isAbsolute(inside) ? full : null;
}

/** Whether a real (already decoded) path is inside a folder: the check after links are followed. */
export function insideFolder(folder, full) {
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const inside = path.relative(fold(path.resolve(String(folder))), fold(path.resolve(String(full))));
  return !!inside && !inside.startsWith('..') && !path.isAbsolute(inside);
}

/**
 * What flows-preview://motion/<id>/<rel> serves for a page (#301): { page: true } for the page itself (its own name,
 * however the address writes it), { file, type, fonts } for a file it may read, or { refused: name } (a file outside its
 * folder, or a kind it may not load), or {} (a Motion Short page has nothing else).
 */
export function motionRoute(page, rel) {
  let named = rel; try { named = decodeURIComponent(rel); } catch { named = rel; }
  if (!rel || named === page.name) return { page: true };
  const libsAt = `${STUDIO_LIB_PATH}/`;
  if (rel.startsWith(libsAt)) {
    const libName = rel.slice(libsAt.length);
    const type = Object.hasOwn(STUDIO_LIB_FILES, libName) ? STUDIO_LIB_FILES[libName] : '';
    const libRoot = type ? studioLibRootFor(page, libName) : '';
    const file = libRoot ? folderFile(libRoot, libName) : null;
    return file && type ? { file, type, libs: true } : { refused: '' };
  }
  if (!page.folder) return {};
  const fontsAt = `${STUDIO_FONT_PATH}/`;
  const fonts = rel.startsWith(fontsAt);
  const file = fonts ? folderFile(page.fonts, rel.slice(fontsAt.length)) : folderFile(page.folder, rel);
  const type = file ? fileType(file) : '';
  return type ? { file, type, fonts } : { refused: fonts ? '' : named };
}

const FONT_TYPES = { '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const FILE_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.gif': 'image/gif', ...FONT_TYPES, '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
/** The Content-Type for a file of the page's folder, or '' for a kind it may not load. */
export const fileType = (file) => FILE_TYPES[path.extname(String(file)).toLowerCase()] || '';

/**
 * Studio's own fonts under the family names pages ask for. Kit pages write "600 60px Inter" and "JetBrains Mono", so
 * Inter and JetBrains Mono are given at their weights, and every font that comes with Studio by its own name.
 * fonts: [{ family, file }] from STUDIO_FONTS and src/fonts.
 */
export function studioFontFaces(fonts) {
  const face = (family, file, weight = '') => `@font-face{font-family:${JSON.stringify(family)};src:url(${STUDIO_FONT_PATH}/${encodeURIComponent(file)});${weight ? `font-weight:${weight};` : ''}font-display:block}`;
  const aliases = [face('Inter', 'Inter-SemiBold.ttf', '100 699'), face('Inter', 'Inter-ExtraBold.ttf', '700 900'), face('JetBrains Mono', 'JetBrainsMono-Medium.ttf', '100 900')];
  return `<style>${[...aliases, ...fonts.map(({ family, file }) => face(family, file))].join('')}</style>`;
}
/** The page with Studio's fonts put first in its head, so its own @font-face and FontFace loads still win. */
export function withFonts(html, css) {
  const page = String(html ?? '');
  const head = /<head(?:\s[^>]*)?>/i.exec(page);
  if (head) return page.slice(0, head.index + head[0].length) + css + page.slice(head.index + head[0].length);
  return css + page;
}

const WEBGL_CAPTURE_SHIM = '<script data-flows-webgl>(function(){if(window.__FLOWS_WEBGL_SHIM__)return;window.__FLOWS_WEBGL_SHIM__=1;const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,a){return g.call(this,t,/webgl/i.test(String(t))?Object.assign({},a||{},{preserveDrawingBuffer:true}):a);};})();</script>';
const THREE_IMPORT_MAP = `<script type="importmap">{"imports":{"three":"./${STUDIO_LIB_PATH}/three.module.js"}}</script>`;

/**
 * Injects Studio's offline Three.js import map (unless the page already declares one) and a tiny WebGL
 * preserveDrawingBuffer shim so deterministic canvas.toDataURL capture never returns blank frames.
 */
export function withThreeSupport(html) {
  const page = String(html ?? '');
  const hasImportMap = /<script\b[^>]*type\s*=\s*["']importmap["']/i.test(page);
  const hasWebglShim = /data-flows-webgl/i.test(page);
  const inject = `${hasWebglShim ? '' : WEBGL_CAPTURE_SHIM}${hasImportMap ? '' : THREE_IMPORT_MAP}`;
  if (!inject) return page;
  const head = /<head(?:\s[^>]*)?>/i.exec(page);
  if (head) return page.slice(0, head.index + head[0].length) + inject + page.slice(head.index + head[0].length);
  const doctype = /<!doctype[^>]*>/i.exec(page);
  if (doctype) return page.slice(0, doctype.index + doctype[0].length) + inject + page.slice(doctype.index + doctype[0].length);
  return inject + page;
}

const MOTION_KIT_SCRIPT_SRC_RE = /^(?:\.{1,2}\/)*(?:[^/]+\/)*(anime\.min\.js|rough\.js|motion-kit\.js)$/;

/**
 * Rewrites relative dev/shorts-kit MotionKit script tags (`../../kit/vendor/anime.min.js`, `rough.js`, `motion-kit.js`, etc.)
 * to Studio's offline `./__studio-libs/...` route. Idempotent and ignores external URLs, root-relative paths, or already-routed tags.
 */
export function withMotionKitSupport(html) {
  const page = String(html ?? '');
  return page.replace(/<script\b([^>]*)>([\s\S]*?<\/script>)?/gi, (_full, attrs, body = '') => {
    const updated = attrs.replace(/(^|\s)(src\s*=\s*)(["'])([^"']*)\3/i, (attrMatch, ws, eq, quote, rawSrc) => {
      const trimmed = rawSrc.trim().replace(/\\/g, '/');
      if (!trimmed || trimmed.startsWith('/') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || /(?:^|\/)__studio-libs\//i.test(trimmed)) {
        return attrMatch;
      }
      const match = MOTION_KIT_SCRIPT_SRC_RE.exec(trimmed);
      if (!match) return attrMatch;
      return `${ws}${eq}${quote}./${STUDIO_LIB_PATH}/${match[1]}${quote}`;
    });
    return `<script${updated}>${body}`;
  });
}
/**
 * Waits up to `seconds` for the page to say it is ready (window.READY, window.FLOWS_READY), then loads every font it
 * declared (Studio's too): a font is otherwise fetched on first use, and that first frame was drawn in a stand-in font.
 */
export const readyScript = (seconds = 60) => `(async () => { const end = Date.now() + ${Number(seconds) * 1000};
  while (Date.now() < end) { const r = window.READY; const fine = r === true || (r === undefined && typeof window.seek === 'function' && typeof window.DUR === 'number');
    if (fine) { await window.FLOWS_READY; await Promise.all([...document.fonts].map((f) => f.load().catch(() => null))); await document.fonts.ready; return true; } await new Promise((go) => setTimeout(go, 50)); }
  return false; })()`;
/**
 * ffmpeg: the frames (see-through PNGs) to a VP9 WebM with alpha at the cut's size. A page of another shape is fitted
 * inside, with clear space round it, never stretched.
 */
export function animationEncodeArguments({ framesDir, fps = MOTION_FPS, output, width, height }) {
  return ['-hide_banner', '-loglevel', 'error', '-y', '-framerate', String(fps), '-i', path.join(framesDir, 'f%04d.png'),
    '-vf', `format=rgba,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1,format=yuva420p`,
    '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-b:v', '0', '-crf', '28', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', output];
}
/**
 * The page's folder, for the saved video's name: every file (3 folders deep, at most 500) with its size and time, so a
 * changed script, picture or font draws the page again. fsp: node:fs/promises (readdir, stat).
 */
export async function folderListing(folder, fsp, depth = 3) {
  const out = [];
  const walk = async (dir, rel, left) => {
    let names = [];
    try { names = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of names.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= 500) return;
      const full = path.join(dir, entry.name); const name = rel ? `${rel}/${entry.name}` : entry.name;
      // Left out: hidden folders, node_modules, a drawing's own frames (a stopped one leaves them), and any file a page
      // may not load (cuts, videos, notes), so a page saved in a film's folder is not drawn again after every edit.
      if (entry.isDirectory()) { if (left > 0 && !/^(\.|node_modules$)|\.frames$/.test(entry.name)) await walk(full, name, left - 1); continue; }
      if (!entry.isFile() || !fileType(entry.name) || /\.cut\.json$/i.test(entry.name)) continue;
      try { const s = await fsp.stat(full); out.push({ rel: name, size: s.size, mtimeMs: Math.round(s.mtimeMs) }); } catch { /* gone meanwhile */ }
    }
  };
  await walk(String(folder), '', depth);
  return out;
}
export const folderSignature = (list) => (list || []).map((f) => `${f.rel}:${f.size}:${f.mtimeMs}`).join('\n');

/** The files a page asked for that it may not have, in words. */
export const refusedNote = (refused) => `The page asked for ${refused.slice(0, 3).map((f) => `"${f}"`).join(', ')}${refused.length > 3 ? ` and ${refused.length - 3} more` : ''}, which ${refused.length === 1 ? 'is' : 'are'} not in its own folder (or not a kind it may load), so ${refused.length === 1 ? 'it was' : 'they were'} left out.`;
/**
 * Why an animation page can't be drawn, in plain words, or '' when it can: not ready, no seek or DUR, too short or too
 * long, with the page's own first error and the files it was refused.
 */
export function animationProblem({ ready, duration, refused = [], errors = [] }) {
  const why = [errors.length ? `The page's own error: ${errors[0]}` : '', refused.length ? refusedNote(refused) : ''].filter(Boolean).join(' ');
  const tail = why ? ` ${why}` : '';
  if (!ready) return `The animation page did not get ready within a minute. It must set window.DUR and window.seek(t), and window.READY = true if it loads files first.${tail}`;
  if (duration === null || duration === undefined) return `The page needs window.seek(t) and window.DUR (its length in seconds).${tail}`;
  if (!(duration >= 1 && duration <= ANIMATION_LONGEST)) return `The animation is ${duration} s long. It must be 1 to ${ANIMATION_LONGEST} seconds.`;
  return '';
}

/** A file-safe name for the saved animation, from the page's folder (a kit page is usually index.html). */
export function animationName(page) {
  const base = path.basename(String(page), path.extname(String(page)));
  return motionName(base.toLowerCase() === 'index' ? path.basename(path.dirname(String(page))) : base);
}

// ---- the person's logo and the thumbnail (issue #62) ----

const LOGO_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
export const LOGO_LARGEST = 8 * 1024 * 1024;
/** A logo file's bytes -> a data: URL the locked page may load (it can load nothing else). */
export function logoDataUrl(bytes, file) {
  const type = LOGO_TYPES[path.extname(String(file)).toLowerCase()];
  if (!type) throw new Error('The logo must be a PNG, JPG or WebP picture.');
  if (!bytes?.length || bytes.length > LOGO_LARGEST) throw new Error('The logo must be a picture under 8 MB.');
  return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
}

/** Puts window.LOGO (an Image, or null) in front of the page's own code. Frames wait for it to load (window.FLOWS_READY). */
export function withLogo(html, dataUrl = '') {
  const page = String(html ?? '');
  const script = dataUrl
    ? `<script>(()=>{const i=new Image();i.src=${JSON.stringify(dataUrl)};window.LOGO=i;window.FLOWS_READY=i.decode().catch(()=>{});})()</script>`
    : '<script>window.LOGO=null;</script>';
  const head = /<head(?:\s[^>]*)?>/i.exec(page);
  if (head) return page.slice(0, head.index + head[0].length) + script + page.slice(head.index + head[0].length);
  const doctype = /<!doctype[^>]*>/i.exec(page);
  if (doctype) return page.slice(0, doctype.index + doctype[0].length) + script + page.slice(doctype.index + doctype[0].length);
  return script + page;
}

/**
 * The thumbnail page, written by Flows (not by the writer) and drawn in the same locked window: the chosen frame fills
 * the picture, the top third is darkened, and a 2-line headline sits on it, each line sized to fit.
 */
export function thumbnailPage({ frame, lines, width, height }) {
  const data = JSON.stringify({ frame: String(frame), lines: (lines || []).slice(0, 2).map(String), width, height });
  return `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#000">
<canvas width="${Number(width)}" height="${Number(height)}"></canvas><script>
const D=${data.replace(/</g, '\\u003c')};
window.DUR=1;
window.seek=async()=>{const c=document.querySelector('canvas'),x=c.getContext('2d'),W=c.width,H=c.height;
const img=new Image();img.src=D.frame;await img.decode();
const s=Math.max(W/img.naturalWidth,H/img.naturalHeight);x.drawImage(img,(W-img.naturalWidth*s)/2,(H-img.naturalHeight*s)/2,img.naturalWidth*s,img.naturalHeight*s);
const top=H*(W<H?0.40:0.45);const g=x.createLinearGradient(0,0,0,top);g.addColorStop(0,'rgba(0,0,0,0.82)');g.addColorStop(0.7,'rgba(0,0,0,0.55)');g.addColorStop(1,'rgba(0,0,0,0)');
x.fillStyle=g;x.fillRect(0,0,W,top);
const font=(n)=>'900 '+n+'px "Arial Black","Nirmala UI","Noto Sans Devanagari",Arial,sans-serif';
const big=W<H?150:110;let y=H*(W<H?0.075:0.03);
D.lines.forEach((t,i)=>{let n=big;x.font=font(n);while(n>40&&x.measureText(t).width>W*0.9){n-=4;x.font=font(n);}
y+=n*1.05;x.textAlign='center';x.lineJoin='round';x.lineWidth=n*0.14;x.strokeStyle='rgba(0,0,0,0.9)';x.shadowColor='rgba(0,0,0,0.7)';x.shadowBlur=n*0.25;
x.strokeText(t,W/2,y);x.shadowBlur=0;x.fillStyle=i===0?'#ffffff':'#ffd54a';x.fillText(t,W/2,y);y+=n*0.18;});};
</script></body></html>`;
}
/** Code run inside the thumbnail page: draw it and give back a JPEG. */
export const stillScript = "(async () => { await window.seek(0); return document.querySelector('canvas').toDataURL('image/jpeg', 0.92); })()";
/** A data:image/jpeg URL from the page to file bytes. */
export function jpegFromDataUrl(url) {
  const match = /^data:image\/jpeg;base64,(.+)$/s.exec(String(url));
  if (!match) throw new Error('The thumbnail could not be drawn.');
  return Buffer.from(match[1], 'base64');
}
/** ffmpeg: one frame of the video at `at` seconds as a PNG. */
export const frameAtArguments = (video, at, output) => ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(Math.max(0, Number(at) || 0)), '-i', video, '-frames:v', '1', output];
/** ffmpeg: the average brightness of every frame (one YAVG line per frame), read by parseBrightness. */
export const brightnessArguments = (video) => ['-hide_banner', '-loglevel', 'error', '-i', video, '-map', '0:v:0',
  '-vf', 'scale=270:-2,format=gray,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'];
export const parseBrightness = (text) => String(text).split(/\r?\n/).map((line) => /signalstats\.YAVG=([\d.]+)/.exec(line)?.[1]).filter(Boolean).map(Number);
