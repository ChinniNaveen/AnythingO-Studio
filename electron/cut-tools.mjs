// Studio Cut (#92): the cut_* tools an agent uses through Studio's MCP server. Everything that touches the PC comes in
// through `env`, so this is tested without Electron:
//   filmRoot() -> the open film's folder or '', extraRoots() -> more allowed folders (cut-roots.json),
//   info(file) -> { seconds, audio, video, still }, ffmpeg(args, onStdout, { signal }) -> its stderr text, fontFile(name), readBoard(root),
//   defaultFolder() -> where cuts go when no film is open (optional), filmMusic(root) -> the film's chosen music file or
//   '' (optional, #151), filmTempo(root) -> that music's BPM or 0 (optional, #153), filmCues(root) -> the film's cue list
//   [{ file, title, lane, shot | time }] (optional, #166), musicTitles(root) -> { [file]: title } for the cue sheet (optional).
// Cuts live in <film>/07-export/<name>.cut.json, or in defaultFolder() with no film open. The agent may read clips and
// write cuts and exports only inside the open film's folder and the allowed folders; anything else is refused with the
// reason. The Editor tab (stage 2, #94) uses the same tools through person(): there the person picked the files
// themselves, so clips may come from anywhere on the PC.
import { findOnsets } from '../src/scene-music.mjs';
import { parseNarrationTimings, timingsPathFor } from '../src/narration-timings.mjs';
import { decodePcm16, isDialogueLane, measureAudibleSpan } from '../src/audible-span.mjs';
import { buildHybridFitCommands, planHybridRetime, scaleTimingsBySpeed } from '../src/hybrid-retime.mjs';
import { buildNarratedStillsEntries } from '../src/narrated-stills.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { constants as fsConstants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { animationName } from './motion-render.mjs';
import { collectPaths, cutChanges, cutLength, cutSummary, edit, laneRole, movieCommands, newCut, readCut, redo, undo } from '../src/cut-model.mjs';
import { parseCubeLut } from '../src/cut-color.mjs';
import { FOOTAGE_SEARCH_KINDS, searchFootageIndex } from '../src/cut-footage-search.mjs';
import { buildProjectFootageIndex } from './cut-footage-index.mjs';
import { encoderTestArgs, exportCut, FAST_ENCODERS, frameAt } from './cut-render.mjs';
import { THUMB_BYTES_MAX, jpegArgs, pictureOnly, thumbSize, thumbnailCut } from './cut-thumbnail.mjs';
import { ENCODER_WORDS, presetPlan } from '../src/cut-presets.mjs';
import { cacheName, peaks, stripCount } from '../src/cut-visuals.mjs';
import { isEditOnly } from '../src/edit-only.mjs';
import { SOUND_FILE, isVersionName, stemFolders } from '../src/cut-cues.mjs';
import { atomicWrite, isInsideReal, readJsonSafe, safeFilename, safeRename, withFileQueue } from './safe-fs.mjs';
import { mediaFileUrl } from './media-stream.mjs';
import { rebaseCut, relativizeCut } from './path-rel.mjs';
import { saveRestorePoint } from './restore-points.mjs';
import { auditCut } from '../src/film-audit.mjs';
import { buildAuditSheets, probeMediaDimensions } from './audit-sheet.mjs';
import { buildAuditVideo } from './audit-video.mjs';
import { collectCastRefs, detectH3Usage, readInlineAuditImages, updateAuditJsonSidecar } from './agent-film.mjs';

export const CUT_SUFFIX = '.cut.json';
const exists = async (file) => { try { await stat(file); return true; } catch { return false; } };
const safeName = (name) => {
  const text = String(name || '').replace(/\.cut\.json$/i, '').replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/ /g, '-');
  if (!text) throw new Error('Give the cut a name, such as "trailer".');
  return safeFilename(text, 'cut', 60);
};
const STILL = /\.(png|jpe?g|webp|bmp)$/i;

/**
 * #270: whether a picture can be see-through, from its first bytes: a PNG with an alpha colour type or a tRNS chunk,
 * or a WebP with the alpha flag. Such a picture goes on top of the video when added with no lane. false when unsure.
 */
export async function hasAlpha(file) {
  let handle;
  try {
    handle = await open(file, 'r');
    const head = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    const bytes = head.subarray(0, bytesRead);
    if (bytes.length > 26 && bytes.readUInt32BE(0) === 0x89504e47) {
      if ([4, 6].includes(bytes[25])) return true;
      const t = bytes.indexOf('tRNS'); const d = bytes.indexOf('IDAT'); // tRNS always comes before the picture data
      return t > 0 && (d < 0 || t < d);
    }
    if (bytes.length > 20 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
      const chunk = bytes.toString('latin1', 12, 16);
      if (chunk === 'VP8X') return !!(bytes[20] & 0x10);
      if (chunk === 'VP8L') return bytes.length > 24 && !!(bytes[24] & 0x10);
    }
    return false;
  } catch { return false; } finally { await handle?.close().catch(() => {}); }
}

/**
 * #301: whether a video is see-through, and its codec, from what `ffmpeg -i` prints: a pixel format with alpha (yuva,
 * rgba, argb, bgra, abgr, gbrap, ya) or a VP9 WebM's `alpha_mode: 1`. { alpha, codec }.
 */
export function videoAlpha(probe) {
  const text = String(probe || '');
  const stream = /Stream #[^\n]*Video: ([a-z0-9_]+)[^\n]*/i.exec(text);
  if (!stream) return { alpha: false, codec: '' };
  const codec = stream[1].toLowerCase();
  // Only the first picture stream's own lines (its Metadata) up to the next stream count.
  const after = text.slice(stream.index + stream[0].length); const next = after.search(/\n\s*Stream #/);
  const block = next < 0 ? after : after.slice(0, next);
  const alpha = /\b(yuva\d|rgba|argb|bgra|abgr|gbrap|ya8|ya16)/i.test(stream[0]) || /alpha_mode\s*:\s*1\b/.test(block);
  return { alpha, codec };
}

/**
 * #301: the ffmpeg arguments that save a see-through video (ProRes 4444, QuickTime Animation, a VP8 WebM) as a VP9
 * WebM with alpha, the one kind Play, the still frame and the export all show see-through. Picture only.
 */
export function seeThroughArguments(source, codec, output) {
  return ['-v', 'error', '-y', ...(codec === 'vp8' ? ['-c:v', 'libvpx'] : []), '-i', source, '-map', '0:v:0', '-an',
    // A source's own alpha_mode tag, copied over, stops the WebM writer from marking the copy see-through.
    '-map_metadata', '-1', '-map_metadata:s:v', '-1',
    '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-b:v', '0', '-crf', '24', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', output];
}

export function createCutTools(env) {
  const jobs = new Map();
  const drawing = new Map(); // #301: animation pages being drawn, by page and size
  const cutTxStore = new AsyncLocalStorage();
  const roots = async () => [env.filmRoot(), env.filmRoot() ? '' : env.defaultFolder?.(), ...(await env.extraRoots())].filter(Boolean).map((root) => path.resolve(root));
  const where = async () => {
    const film = env.filmRoot();
    if (film) return path.join(film, '07-export');
    const fallback = env.defaultFolder?.();
    if (!fallback) throw new Error('Open a film in Studio first. Cuts are saved in its 07-export folder.');
    return fallback;
  };
  /** The real place of a file, and whether it is inside an allowed folder. The person's own screen may use any file. */
  async function allowed(file, what, ctx = {}) {
    const full = path.resolve(String(file || ''));
    if (ctx.person) return full;
    const list = await roots();
    let ok = false;
    for (const root of list) {
      if (await isInsideReal(root, full)) { ok = true; break; }
    }
    if (!ok) {
      // #243: the words name the fix. A clip can be brought in with add_media; a cut file belongs in the film.
      const others = list.length > 1 ? ' Files in the allowed folders (Studio\'s sound folder, and any in cut-roots.json) work too.' : '';
      if (what === 'The clip') throw new Error(`${what} ${full} is outside the folders Studio lets an agent use. Bring it into the film first: call add_media with its full path (Studio asks the person once and copies it into the film's media folder), then use the path it gives back.${others}`);
      throw new Error(`${what} ${full} is outside the folders Studio lets an agent use. Use a cut in the open film (cut_list shows them), or make one with cut_new.${others}`);
    }
    return full;
  }
  async function cutFile(ref, ctx = {}) {
    const text = String(ref || '').trim();
    if (!text) throw new Error('Say which cut: its name from cut_list.');
    if (/[\\/]/.test(text)) {
      if (!text.toLowerCase().endsWith(CUT_SUFFIX)) throw new Error(`A cut file ends in ${CUT_SUFFIX}.`);
      return allowed(text, 'The cut', ctx);
    }
    return path.join(await where(), `${safeName(text)}${CUT_SUFFIX}`);
  }
  const cutBase = (file) => env.filmRoot() || path.dirname(file);
  async function load(ref, ctx = {}) {
    const file = await cutFile(ref, ctx);
    const tx = cutTxStore.getStore();
    if (tx?.cuts.has(file)) {
      return { file, cut: readCut(structuredClone(tx.cuts.get(file).cut)) };
    }
    const res = await readJsonSafe(file, { fallback: null, backup: true });
    if (res.missing) throw new Error(`There is no cut called ${path.basename(file, CUT_SUFFIX)}. cut_list shows the cuts, cut_new makes one.`);
    if (res.error || !res.data) throw new Error(`${path.basename(file)} could not be read: ${res.error?.message || 'invalid JSON'}`);
    const loaded = readCut(rebaseCut(cutBase(file), res.data));
    if (tx) tx.cuts.set(file, { cut: structuredClone(loaded), meta: {}, existedBefore: true, dirty: false });
    return { file, cut: readCut(structuredClone(loaded)) };
  }
  async function persistCut(file, cut, meta = {}, { skipRestorePoint = false } = {}) {
    const toDisk = env.portable ? relativizeCut(cutBase(file), cut) : cut;
    if (!skipRestorePoint) {
      try { await saveRestorePoint(file, { maxSnapshots: 10 }); } catch { /* snapshot failure never blocks saving */ }
    }
    await atomicWrite(file, JSON.stringify(toDisk, null, 2), { backup: true });
    let changed = Date.now();
    try { changed = (await stat(file)).mtimeMs; } catch { /* fallback to now */ }
    try {
      env.onCutChanged?.({
        file,
        cut: path.basename(file, CUT_SUFFIX),
        changed,
        op: meta.op || 'save',
        source: meta.source || 'person',
      });
    } catch { /* push notification never breaks saving */ }
  }
  async function save(file, cut, meta = {}) {
    const tx = cutTxStore.getStore();
    if (tx) {
      const prev = tx.cuts.get(file);
      tx.cuts.set(file, {
        cut: structuredClone(cut),
        meta,
        existedBefore: prev ? prev.existedBefore : !meta.isNew,
        dirty: true,
      });
      return;
    }
    await persistCut(file, cut, meta);
  }
  const view = (file, cut, extra = {}) => ({ cut: path.basename(file, CUT_SUFFIX), file, ...cutSummary(cut), ...extra });
  /** Clip details for every path a command adds, after checking each one is allowed. */
  async function mediaFor(command, ctx = {}) {
    const media = {};
    for (const file of collectPaths(command)) {
      const full = await allowed(file, 'The clip', ctx);
      if (!await exists(full)) throw new Error(`${full} does not exist.`);
      if (STILL.test(full)) { media[file] = { seconds: 0, audio: false, video: true, still: true, ...(await hasAlpha(full) ? { alpha: true } : {}) }; continue; }
      const info = await env.info(full);
      if (!(info.seconds > 0)) throw new Error(`Studio could not read ${path.basename(full)}. Is it a video or sound file?`);
      const seen = videoAlpha(info.probe);
      media[file] = { seconds: info.seconds, audio: !!info.audio, video: info.video !== false, still: false, ...(seen.alpha ? { alpha: true, codec: seen.codec } : {}) };
    }
    return media;
  }
  /**
   * A clip's full path. A relative one (media/x.mp4) is inside the open film's folder (#241: it was read from Studio's
   * install folder). With no film open there is nothing to be relative to, so it is refused.
   */
  const fullPath = (file) => {
    const text = String(file);
    if (path.isAbsolute(text)) return path.resolve(text);
    const film = env.filmRoot();
    if (!film) throw new Error(`${text} is not a full path, and no film is open to find it in. Give the full path (for example D:\\Films\\My film\\${text.replaceAll('/', '\\')}), or open the film first.`);
    return path.resolve(film, text);
  };
  const fullGradeLut = (grade) => (grade && typeof grade === 'object' && typeof grade.lut === 'string' && grade.lut.trim() ? { ...grade, lut: fullPath(grade.lut.trim()) } : grade);
  /** Paths in commands are made full, so the same clip always has one name in the cut. */
  const fullPaths = (command) => {
    if (!command || typeof command !== 'object') return command;
    if (command.command === 'batch' && Array.isArray(command.commands)) return { ...command, commands: command.commands.map(fullPaths) };
    if (command.command === 'addSequence' && Array.isArray(command.clips)) {
      return {
        ...command,
        clips: command.clips.map((clip) => (
          clip && typeof clip === 'object'
            ? {
              ...clip,
              ...(clip.path ? { path: fullPath(clip.path) } : {}),
              ...(clip.grade ? { grade: fullGradeLut(clip.grade) } : {}),
            }
            : clip
        )),
      };
    }
    if (command.command === 'setGrade' && typeof command.lut === 'string' && command.lut.trim()) {
      return { ...command, lut: fullPath(command.lut.trim()) };
    }
    if ((command.command === 'addItem' || command.command === 'swapSound') && (command.path || command.grade)) {
      return {
        ...command,
        ...(command.path ? { path: fullPath(command.path) } : {}),
        ...(command.grade ? { grade: fullGradeLut(command.grade) } : {}),
      };
    }
    return command;
  };
  const collectLutPaths = (command) => {
    if (!command || typeof command !== 'object') return [];
    if (command.command === 'batch' && Array.isArray(command.commands)) return [...new Set(command.commands.flatMap(collectLutPaths))];
    if (command.command === 'addSequence' && Array.isArray(command.clips)) return [...new Set(command.clips.map((c) => (typeof c?.grade?.lut === 'string' ? c.grade.lut.trim() : '')).filter(Boolean))];
    if (command.command === 'setGrade' && typeof command.lut === 'string' && command.lut.trim()) return [command.lut.trim()];
    if (command.command === 'addItem' && typeof command.grade?.lut === 'string' && command.grade.lut.trim()) return [command.grade.lut.trim()];
    return [];
  };
  const LUT_BYTES_MAX = 16 * 1024 * 1024;
  async function checkLutFiles(command, ctx = {}) {
    for (const raw of collectLutPaths(command)) {
      const full = await allowed(raw, 'The LUT file', ctx);
      if (!/\.cube$/i.test(full)) throw new Error('A LUT must be a .cube file.');
      let info;
      try { info = await stat(full); } catch { throw new Error(`The LUT file was not found: ${path.basename(full)}`); }
      if (!info.isFile()) throw new Error(`The LUT file was not found: ${path.basename(full)}`);
      if (info.size > LUT_BYTES_MAX) throw new Error('The .cube LUT file is too large (at most 16 MB).');
      const text = await readFile(full, 'utf8');
      parseCubeLut(text);
    }
  }
  /**
   * #301: see-through videos that are not VP9 and go on top are swapped for a VP9 WebM copy (made once, kept in the
   * film's media/see-through), so Play shows them too. The command and the clip details are changed in place; the
   * words name each copy.
   */
  async function seeThroughCopies(cut, command, media) {
    const copied = [];
    // With no lane named, only what goes on top anyway: a placed one, or a VP8 WebM (see-through by its own words).
    // A ProRes or QuickTime clip with no lane stays a clip on the video lane (autoLane), so it is not copied.
    const onTop = (c, seen) => c.command === 'addItem' && (c.lane === undefined ? c.place !== undefined || seen.codec === 'vp8' : cut.lanes.find((l) => l.id === c.lane)?.kind === 'overlay');
    const visit = async (c) => {
      if (!c || typeof c !== 'object') return c;
      if (c.command === 'batch' && Array.isArray(c.commands)) { const commands = []; for (const one of c.commands) commands.push(await visit(one)); return { ...c, commands }; }
      const seen = c.path && media[c.path];
      if (!seen?.alpha || seen.still || seen.codec === 'vp9' || !onTop(c, seen)) return c;
      const source = path.resolve(c.path);
      const facts = await stat(source);
      const root = env.filmRoot();
      const folder = root ? path.join(root, 'media', 'see-through') : path.join(path.dirname(source), 'see-through');
      const key = createHash('sha1').update(`${source}|${facts.size}|${Math.round(facts.mtimeMs)}`).digest('hex').slice(0, 10);
      const out = path.join(folder, `${path.basename(source, path.extname(source))}-${key}.webm`);
      if (!await exists(out)) {
        await mkdir(folder, { recursive: true });
        const part = out.replace(/\.webm$/, `.${randomUUID()}.part.webm`);
        try { await env.ffmpeg(seeThroughArguments(source, seen.codec, part)); await safeRename(part, out); }
        catch (error) { await rm(part, { force: true }).catch(() => {}); throw new Error(`${path.basename(source)} could not be saved as a see-through WebM for Play: ${String(error.message || error).trim().split('\n').pop().slice(0, 300)}`); }
      }
      media[out] = { ...seen, codec: 'vp9' };
      copied.push(`${path.basename(source)} is on top as a see-through WebM copy (${path.relative(root || folder, out).split(path.sep).join('/')}), so Play shows it too.`);
      return { ...c, path: out };
    };
    return { command: await visit(command), copied };
  }
  async function nextExport(folder, name) {
    for (let n = 1; n < 10000; n += 1) { const file = path.join(folder, `${name}-v${String(n).padStart(3, '0')}.mp4`); if (!await exists(file) && !await exists(file.replace(/\.mp4$/, '.part.mp4'))) return file; }
    throw new Error('Too many exports with this name.');
  }
  /** The open film's chosen music (Music tab), when the file is still there; '' otherwise. */
  const filmMusic = async (root) => { const file = root && env.filmMusic ? String(await env.filmMusic(root).catch(() => '') || '') : ''; return file && await exists(file) ? path.resolve(file) : ''; };
  /** Puts the film's music on the sound lane from 0, as long as the picture (or the whole song when it is shorter). */
  async function addMusic(ref, music, ctx) {
    const { file, cut } = await load(ref, ctx);
    if (!music) throw new Error('This film has no chosen music yet. Choose one in Sound > Music.');
    if (cut.lanes.some((lane) => lane.items.some((item) => item.path && path.resolve(item.path) === music))) throw new Error(`${path.basename(music)} is already in this cut.`);
    const total = cutLength(cut);
    if (!(total > 0)) throw new Error('Add the clips first, then the music.');
    const media = await mediaFor({ command: 'addItem', path: music }, ctx);
    if (!(media[music]?.seconds > 0)) throw new Error(`Studio could not read how long ${path.basename(music)} is.`);
    return TOOLS.cut_edit({ cut: file, edit: { command: 'addItem', lane: 'sound', start: 0, path: music, length: Math.round(Math.min(media[music].seconds, total) * 1e6) / 1e6 }, full: true }, ctx);
  }
  /**
   * The timeline's pictures and waves (#153) are made once with ffmpeg and kept in <cuts folder>/.cut-cache, named
   * after the clip's path, size and time, so a changed clip gets new ones.
   */
  async function cached(kind, file, extra, make) {
    const full = path.resolve(String(file || ''));
    let info; try { info = await stat(full); } catch { throw new Error(`${full} does not exist.`); }
    const folder = path.join(await where(), '.cut-cache');
    const out = path.join(folder, cacheName(kind, full, info, extra));
    if (await exists(out)) return { out, full, fresh: false };
    await mkdir(folder, { recursive: true });
    await make(full, out);
    return { out, full, fresh: true };
  }
  const renderTools = () => ({ ffmpeg: env.ffmpeg, fontFile: env.fontFile });
  // #155: the fastest encoder that works on this PC, found once by a 1 s test of each (NVIDIA, AMD, Intel), else x264.
  let encoderFound = null;
  const pickEncoder = () => (encoderFound ||= (async () => {
    for (const name of FAST_ENCODERS) { try { await env.ffmpeg(encoderTestArgs(name)); return name; } catch { /* not on this PC */ } }
    return 'libx264';
  })());
  // A .cut.json can be changed by hand, so every clip and LUT is checked again before ffmpeg reads it.
  const checkClips = async (cut, ctx = {}) => {
    for (const lane of cut.lanes) {
      for (const item of lane.items) {
        if (item.path) await allowed(item.path, 'The clip', ctx);
        if (item.grade?.lut) await allowed(item.grade.lut, 'The LUT file', ctx);
      }
    }
  };

  const TOOLS = {
    async cut_list() {
      const folder = await where();
      let names = [];
      try { names = (await readdir(folder)).filter((name) => name.toLowerCase().endsWith(CUT_SUFFIX)); } catch { names = []; }
      const cuts = [];
      for (const name of names.sort()) {
        const file = path.join(folder, name);
        try { const cut = readCut(rebaseCut(cutBase(file), JSON.parse(await readFile(file, 'utf8')))); cuts.push({ cut: name.slice(0, -CUT_SUFFIX.length), file, size: `${cut.size.w}x${cut.size.h}`, total: cutLength(cut), changed: (await stat(file)).mtime.toISOString() }); }
        catch (error) { cuts.push({ cut: name.slice(0, -CUT_SUFFIX.length), file, problem: error.message }); }
      }
      return { folder, cuts, note: cuts.length ? 'cut_read shows one cut.' : 'No cuts yet. cut_new makes one, cut_from_film makes one from the film\'s chosen takes.' };
    },
    async cut_new(args, ctx = {}) {
      const folder = await where();
      const name = safeName(args.name);
      const file = path.join(folder, `${name}${CUT_SUFFIX}`);
      const tx = cutTxStore.getStore();
      if (tx?.cuts.has(file) || await exists(file)) throw new Error(`There is already a cut called ${name}. Use another name, or cut_read it.`);
      const vertical = !!args.vertical;
      const cut = newCut({ width: args.width ?? (vertical ? 1080 : 1920), height: args.height ?? (vertical ? 1920 : 1080), fps: args.fps ?? 30, background: args.background ?? '#000000' });
      await save(file, cut, { op: 'cut_new', source: ctx.person ? 'person' : 'agent', isNew: true });
      return view(file, cut, { note: 'Add clips with cut_edit, for example { "command": "addSequence", "clips": [{ "path": "...", "length": 8 }] }.' });
    },
    async cut_read(args, ctx) { const { file, cut } = await load(args.cut, ctx); return view(file, cut); },
    async cut_edit(args, ctx) {
      const targetFile = await cutFile(args.cut, ctx);
      return withFileQueue(targetFile, async () => {
        const { file, cut } = await load(args.cut, ctx);
        if (!args.edit || typeof args.edit !== 'object') throw new Error('cut_edit needs edit: one command, or { "command": "batch", "commands": [...] }.');
        const resolvedEdit = fullPaths(args.edit);
        await checkLutFiles(resolvedEdit, ctx);
        const media = await mediaFor(resolvedEdit, ctx);
        const tx = cutTxStore.getStore();
        const { command, copied } = tx?.dryRun ? { command: resolvedEdit, copied: [] } : await seeThroughCopies(cut, resolvedEdit, media);
        const placed = []; // #270: where Studio put what was added with no lane
        const result = edit(cut, command, { media, placed });
        await save(file, result.cut, { op: 'cut_edit', source: ctx.person ? 'person' : 'agent' });
        const where = { ...(placed.length ? { placed } : {}), ...(copied.length ? { copied } : {}) };
        if (args.full) return view(file, result.cut, { done: result.done, ...where });
        // #245: a short reply by default; full: true (or cut_read) gives the whole cut.
        return { ok: true, cut: path.basename(file, CUT_SUFFIX), file, total: cutLength(result.cut), undo_steps: result.cut.history?.undo?.length || 0, ...cutChanges(cut, result.cut), ...where };
      });
    },
    async cut_undo(args, ctx) {
      const targetFile = await cutFile(args.cut, ctx);
      return withFileQueue(targetFile, async () => { const { file, cut } = await load(args.cut, ctx); const result = undo(cut); await save(file, result.cut, { op: 'cut_undo', source: ctx.person ? 'person' : 'agent' }); return view(file, result.cut, { undone: result.undone }); });
    },
    async cut_redo(args, ctx) {
      const targetFile = await cutFile(args.cut, ctx);
      return withFileQueue(targetFile, async () => { const { file, cut } = await load(args.cut, ctx); const result = redo(cut); await save(file, result.cut, { op: 'cut_redo', source: ctx.person ? 'person' : 'agent' }); return view(file, result.cut, { redone: result.redone }); });
    },
    // #301: an animation page drawn see-through and laid on the On top lane, the full frame.
    async cut_add_animation(args, ctx) {
      if (!env.renderAnimation) throw new Error('Animation pages are drawn by the Studio app. Open Studio and try again.');
      const { file, cut } = await load(args.cut, ctx);
      if (!args.page) throw new Error('Say which animation page: the full path of its .html file.');
      const page = await allowed(fullPath(args.page), 'The animation page', ctx);
      if (!/\.html?$/i.test(page)) throw new Error('An animation page is an .html file that sets window.DUR and window.seek(t).');
      if (!await exists(page)) throw new Error(`The animation page was not found: ${page}`);
      if (cutTxStore.getStore()?.dryRun) {
        return { ok: true, dry_run: true, state: 'validated', cut: path.basename(file, CUT_SUFFIX), file, page };
      }
      const root = env.filmRoot();
      const folder = root ? path.join(root, 'media', 'animations') : path.join(path.dirname(file), 'animations');
      // The Editor waits for the drawing; an agent's call comes back after a minute at most (its own call times out at
      // three) and the same call again picks the same drawing up, so a long page never fails for an agent.
      const key = `${path.resolve(page)}|${cut.size.w}x${cut.size.h}@${cut.fps}`;
      let job = drawing.get(key);
      // A drawing nobody came back for is kept for a few minutes only: later the page may have changed (or been fixed),
      // so it is drawn (or found on disk) again.
      if (job?.finished && Date.now() - job.finished > (env.animationKeep ?? 5 * 60000)) { drawing.delete(key); job = null; }
      if (!job) {
        job = { done: env.renderAnimation({ page, width: cut.size.w, height: cut.size.h, fps: cut.fps, folder, base: animationName(page) }) };
        job.done.then((r) => { job.result = r; }, (e) => { job.error = e; }).finally(() => { job.finished = Date.now(); if (job.taken) drawing.delete(key); });
        drawing.set(key, job);
      }
      if (!ctx.person && !job.result && !job.error) await Promise.race([job.done.catch(() => {}), new Promise((r) => setTimeout(r, env.animationWait ?? 60000))]);
      else await job.done.catch(() => {});
      if (!job.result && !job.error) return { state: 'drawing', page, note: 'Studio is still drawing the animation (about 3 s for each second of it). Call cut_add_animation again with the same page and cut; it is added as soon as it is drawn.' };
      job.taken = true; drawing.delete(key);
      if (job.error) throw job.error;
      const drawn = job.result;
      const edit = { command: 'addItem', lane: 'overlay', start: Number(args.start ?? 0), path: drawn.file, place: { x: 0.5, y: 0.5, width: 1 }, ...(args.length !== undefined ? { length: args.length } : {}) };
      const done = await TOOLS.cut_edit({ cut: file, edit }, ctx);
      return { ...done, state: 'added', animation: drawn.file, seconds: drawn.seconds, drawn_again: !drawn.reused, ...(drawn.note ? { note: drawn.note } : {}) };
    },
    async cut_frame(args, ctx) {
      const { file, cut } = await load(args.cut, ctx);
      await checkClips(cut, ctx);
      const time = Number(args.time ?? 0);
      const preferUrl = Boolean(args.preferUrl);
      const cacheFolder = path.join(await where(), '.cut-cache');
      const lutStamps = [];
      for (const lane of cut.lanes || []) {
        for (const item of lane.items || []) {
          if (!item.grade?.lut) continue;
          try {
            const st = await stat(item.grade.lut);
            lutStamps.push(`${item.grade.lut}:${st.size}:${Math.round(st.mtimeMs)}`);
          } catch { /* missing LUT will fail in ffmpeg cleanly */ }
        }
      }
      const keyHash = createHash('sha1')
        .update(`${path.resolve(file)}|${cut.size.w}x${cut.size.h}|${Math.round(time * 1000)}|${JSON.stringify({ bg: cut.background, lanes: cut.lanes, luts: lutStamps })}`)
        .digest('hex')
        .slice(0, 20);
      const cachedFile = path.join(cacheFolder, `frame-${keyHash}.png`);
      let png = null;
      if (await exists(cachedFile)) {
        if (!preferUrl) png = await readFile(cachedFile);
      } else {
        png = await frameAt(cut, time, renderTools());
        try {
          await mkdir(cacheFolder, { recursive: true });
          const tmp = `${cachedFile}.${randomUUID()}.tmp`;
          await writeFile(tmp, png);
          await safeRename(tmp, cachedFile);
        } catch { /* cache write is best-effort; still return frame */ }
      }
      const hasCached = await exists(cachedFile);
      if (hasCached) env.authorizeMediaRoot?.(cacheFolder);
      const url = hasCached ? mediaFileUrl(cachedFile) : '';
      if (preferUrl && url) {
        return { time, width: cut.size.w, height: cut.size.h, mimeType: 'image/png', file: cachedFile, url };
      }
      if (!png) png = await frameAt(cut, time, renderTools());
      return {
        time,
        width: cut.size.w,
        height: cut.size.h,
        mimeType: 'image/png',
        ...(hasCached ? { file: cachedFile, url } : {}),
        image: png.toString('base64'),
      };
    },
    // Build order item 4: a thumbnail from a frame of the cut with 2 to 4 big words, at YouTube's size. save false gives
    // only the picture (the Editor's preview); save true also writes "<cut> thumbnail.jpg" beside the cut, never over one.
    async cut_thumbnail(args, ctx) {
      const { file, cut } = await load(args.cut, ctx);
      await checkClips(cut, ctx);
      const end = cutLength(cut);
      if (!(end > 0)) throw new Error('The cut is empty: put a clip or a picture on it first.');
      const time = Math.min(Math.max(0, Number(args.time ?? 0) || 0), Math.max(0, end - 0.01));
      const dir = await mkdtemp(path.join(tmpdir(), 'studio-thumb-'));
      try {
        const frame = path.join(dir, 'frame.png');
        await writeFile(frame, await frameAt(pictureOnly(cut), time, renderTools()));
        const png = await frameAt(thumbnailCut(cut, frame, { words: args.words, house: args.house || undefined, place: args.place || undefined }), 0, renderTools());
        const { w, h } = thumbSize(cut);
        const shown = { time, width: w, height: h, mimeType: 'image/png', image: png.toString('base64') };
        if (!args.save) return shown;
        const drawn = path.join(dir, 'thumb.png'); await writeFile(drawn, png);
        // The JPEG is made in the work folder (the best quality under YouTube's 2 MB), then copied to the first free
        // name; the copy fails if the name is taken meanwhile, so two saves at once never write over each other.
        const jpeg = path.join(dir, 'thumb.jpg');
        let bytes = 0;
        for (const quality of [2, 4, 7, 11]) { await env.ffmpeg(jpegArgs(drawn, jpeg, quality)); bytes = (await stat(jpeg)).size; if (bytes <= THUMB_BYTES_MAX) break; }
        if (bytes > THUMB_BYTES_MAX) throw new Error('The thumbnail came out over 2 MB, the most YouTube takes. Try a calmer frame.');
        const base = path.basename(file, CUT_SUFFIX);
        let out = '';
        for (let n = 1; n < 1000 && !out; n += 1) {
          const one = path.join(path.dirname(file), `${base} thumbnail${n > 1 ? ` ${n}` : ''}.jpg`);
          try { await copyFile(jpeg, one, fsConstants.COPYFILE_EXCL); out = one; } catch (error) { if (error.code !== 'EEXIST') throw error; }
        }
        if (!out) throw new Error('Too many thumbnails for this cut.');
        return { ...shown, file: out, bytes, note: `Saved at ${w}x${h}, ${Math.round(bytes / 1024)} KB. Upload it as the video's thumbnail.` };
      } finally { await rm(dir, { recursive: true, force: true }); }
    },
    async cut_export(args, ctx) {
      if ([...jobs.values()].some((job) => job.state === 'running')) throw new Error('A cut is already being exported. cut_export_status shows how far it is.');
      const { file, cut } = await load(args.cut, ctx);
      await checkClips(cut, ctx);
      const folder = path.dirname(file);
      const out = await nextExport(folder, safeName(args.name || path.basename(file, CUT_SUFFIX)));
      const plan = presetPlan(cut, args.preset || undefined, args.fit || 'bars');
      const encoder = args.encoder === 'processor' ? 'libx264' : await pickEncoder();
      const id = randomUUID();
      const stop = new AbortController();
      const stems = !!args.stems;
      const root = env.filmRoot();
      const titles = stems && root && env.musicTitles ? await env.musicTitles(root).catch(() => ({})) : {};
      const job = { id, cut: path.basename(file, CUT_SUFFIX), state: 'running', step: 'starting', progress: 0, file: out, seconds: cutLength(cut), started: Date.now(),
        preset: plan.preset, size: `${plan.w}x${plan.h}`, fit: plan.fit, encoder, encoder_words: ENCODER_WORDS[encoder], ...(stems ? { stems: true } : {}), stop };
      const emitExport = () => {
        try {
          const { done: _d, started: _s, stop: _st, ...shown } = job;
          env.onCutExportProgress?.({ ...shown, job: job.id });
        } catch { /* push progress never breaks export */ }
      };
      let lastPushAt = 0;
      let lastPushProgress = -1;
      jobs.set(id, job);
      emitExport();
      job.done = exportCut(cut, out, (fraction) => {
        job.progress = Math.round(fraction * 1000) / 1000;
        const now = Date.now();
        if (now - lastPushAt >= 120 || Math.abs(job.progress - lastPushProgress) >= 0.02 || job.progress >= 1) {
          lastPushAt = now;
          lastPushProgress = job.progress;
          emitExport();
        }
      }, renderTools(), {
        plan, encoder, signal: stop.signal, stems, titles,
        onStep: (step, codec) => { job.step = step; if (codec) { job.encoder = codec; job.encoder_words = ENCODER_WORDS[codec]; } emitExport(); },
      })
        .then((result) => { job.state = 'done'; job.progress = 1; job.loudness = result.loudness; if (result.true_peak !== undefined) job.true_peak = result.true_peak; if (result.peak_ceiling !== undefined) job.peak_ceiling = result.peak_ceiling; if (result.peak_note) job.peak_note = result.peak_note; if ('flash' in result) { job.flash = result.flash; job.flash_note = result.flash_note; } if (Array.isArray(result.seams) && result.seams.length) { job.seams = result.seams; job.seams_note = result.seams_note; } if (result.stems) Object.assign(job, { stems: result.stems, stem_files: result.stem_files, cues: result.cues }); })
        .catch((error) => {
          if (stop.signal.aborted) { job.state = 'stopped'; return; }
          job.state = 'failed'; job.error = String(error.message || error).split('\n').slice(-3).join(' ').slice(0, 500);
        })
        .finally(() => { job.took = Math.round((Date.now() - job.started) / 100) / 10; emitExport(); });
      return { job: id, file: out, seconds: job.seconds, preset: plan.preset, size: job.size, encoder, encoder_words: job.encoder_words, note: 'cut_export_status shows how far it is; cut_export_stop stops it.' };
    },
    async cut_export_stop(args) {
      const job = jobs.get(String(args.job || '')) || [...jobs.values()].reverse().find((j) => j.state === 'running');
      if (!job || job.state !== 'running') throw new Error('No export is running.');
      job.stop.abort();
      await job.done;
      const { done, started, stop, ...shown } = job;
      return { ...shown, note: 'Stopped. The half-made file was removed.' };
    },
    async cut_export_status(args) {
      const job = jobs.get(String(args.job || '')) || [...jobs.values()].at(-1);
      if (!job) throw new Error('No cut has been exported since Studio started.');
      const { done, started, stop, ...shown } = job;
      return shown;
    },
    async cut_from_film(args, ctx) {
      const root = env.filmRoot();
      if (!root) throw new Error('Open a film in Studio first.');
      const board = await env.readBoard(root);
      // The same order and choice as finish_film: every shot's chosen take, in board order, skipping NO RENDER shots.
      const clips = []; const missing = []; const used = [];
      for (const shot of board.shots || []) {
        if (isEditOnly(shot)) continue;
        if (!shot.picked || !await exists(shot.picked)) { missing.push(shot.number); continue; }
        clips.push({ path: shot.picked }); used.push(shot);
      }
      if (!clips.length) throw new Error('This film has no chosen takes yet.');
      await mediaFor(fullPaths({ command: 'addSequence', clips }), ctx); // checked before the cut file is made, so a refusal leaves nothing behind
      // A tall film (Shape: Tall 9:16) makes a tall cut unless vertical says otherwise (#151).
      const vertical = args.vertical === undefined ? board.shape === 'tall' : !!args.vertical;
      const made = await TOOLS.cut_new({ name: args.name || `${board.name || 'film'}${args.vertical ? '-vertical' : ''}`, vertical });
      let filled = await TOOLS.cut_edit({ cut: made.file, edit: { command: 'addSequence', clips }, full: true }, ctx);
      const notes = [missing.length ? `Shots without a chosen take were left out: ${missing.join(', ')}.` : 'Every chosen take is in, in board order.'];
      // The film's chosen music goes on the sound lane, as Finish the film uses it (#151).
      const music = await filmMusic(root);
      if (music) { try { filled = await addMusic(made.file, music, ctx); notes.push(`The film's music (${path.basename(music)}) is on the sound lane.`); } catch (error) { notes.push(`The music was left out: ${error.message}`); } }
      // #166: each shot's spoken lines (Sound > Voice) go on the dialogue lane where its clip starts, one after another.
      // A talking clip (lip-synced, "talk" in its name) already carries its voice, so its lines are not added twice.
      // The lines are tied to their clip, so they move when it moves.
      const videos = (await load(made.file, ctx)).cut.lanes.find((l) => l.id === 'video').items;
      const lines = [];
      for (const [i, shot] of used.entries()) {
        if (!shot.audio?.length || /talk/i.test(path.basename(shot.picked)) || !videos[i]) continue;
        const files = []; for (const file of shot.audio) if (await exists(file)) files.push({ path: file });
        if (files.length) lines.push({ command: 'addSequence', lane: 'dialogue', start: videos[i].start, clips: files, follows: videos[i].id });
      }
      if (lines.length) {
        try { filled = await TOOLS.cut_edit({ cut: made.file, edit: { command: 'batch', commands: lines }, full: true }, ctx); notes.push(`The spoken lines of ${lines.length} shot${lines.length === 1 ? '' : 's'} are on the dialogue lane.`); }
        catch (error) { notes.push(`The spoken lines were left out: ${error.message}`); }
      }
      // #166 part C: every cue in the film's cue list (Sound > Music) goes on its lane at its place. A cue placed at a shot
      // starts with that shot's clip and is tied to it; a cue at a time starts there. Each stops at the end of the picture.
      const placed = env.filmCues ? await env.filmCues(root).catch(() => []) : [];
      if (placed.length) {
        const now = (await load(made.file, ctx)).cut;
        const total = cutLength(now);
        // The piece In the film is already on the score from 0: the same file at the same place is not added twice.
        const there = now.lanes.flatMap((l) => l.items).filter((item) => item.path).map((item) => `${path.resolve(item.path)}@${item.start}`);
        const cues = []; const skipped = [];
        for (const cue of placed) {
          const file = path.resolve(String(cue.file || ''));
          const at = cue.shot !== undefined ? used.findIndex((shot) => String(shot.number) === String(cue.shot)) : -1;
          const start = cue.shot !== undefined ? videos[at]?.start : Number(cue.time) || 0;
          if (there.includes(`${file}@${start}`)) continue;
          if (!await exists(file) || start === undefined || start >= total) { skipped.push(cue.title || path.basename(file)); continue; }
          const media = await mediaFor({ command: 'addItem', path: file }, ctx).catch(() => ({}));
          if (!(media[file]?.seconds > 0)) { skipped.push(cue.title || path.basename(file)); continue; }
          cues.push({ command: 'addItem', lane: cue.lane === 'songs' ? 'songs' : 'sound', start, path: file, length: Math.round(Math.min(media[file].seconds, total - start) * 1e6) / 1e6, ...(cue.shot !== undefined ? { follows: videos[at].id } : {}) });
        }
        if (cues.length) {
          try { filled = await TOOLS.cut_edit({ cut: made.file, edit: { command: 'batch', commands: cues }, full: true }, ctx); notes.push(`${cues.length} music cue${cues.length === 1 ? ' is' : 's are'} placed from the film's cue list.`); }
          catch (error) { notes.push(`The music cues were left out: ${error.message}`); }
        }
        if (skipped.length) notes.push(`Cues left out (file gone, shot not in the cut, or after the end): ${skipped.join(', ')}.`);
      }
      return { ...filled, missing, note: notes.join(' ') };
    },
    /** Track 2C: a narrated-stills (Motion Storyboard) cut from approved shot stills with alternating Ken Burns motion and voice tracks. */
    async cut_from_stills(args, ctx) {
      const root = env.filmRoot();
      if (!root) throw new Error('Open a film in Studio first.');
      const board = await env.readBoard(root);
      const audioDurations = {};
      const cleanedShots = [];
      for (const shot of board.shots || []) {
        if (!shot || typeof shot !== 'object' || isEditOnly(shot)) { cleanedShots.push(shot); continue; }
        const rawStill = (typeof shot.start === 'string' && shot.start.trim())
          ? shot.start.trim()
          : (typeof shot.frames?.[0] === 'string' ? shot.frames[0].trim() : shot.frames?.[0]?.file || '');
        const stillFull = rawStill ? fullPath(rawStill) : '';
        const hasStill = !!(stillFull && await exists(stillFull));
        if (hasStill && Array.isArray(shot.audio)) {
          for (const file of shot.audio) {
            if (typeof file !== 'string' || !file.trim() || file in audioDurations) continue;
            try {
              const full = await allowed(fullPath(file), 'The clip', ctx);
              if (!await exists(full)) continue;
              const info = await env.info(full);
              if (info?.seconds > 0) {
                audioDurations[file] = info.seconds;
                audioDurations[full] = info.seconds;
              }
            } catch { /* unreadable or disallowed audio files are skipped cleanly below */ }
          }
        }
        cleanedShots.push(hasStill ? { ...shot, start: stillFull } : { ...shot, start: '', frames: [] });
      }
      const { entries, missing } = buildNarratedStillsEntries(
        { ...board, shots: cleanedShots },
        { defaultSeconds: args.defaultSeconds, audioDurations },
      );
      if (!entries.length) throw new Error('This film has no approved stills yet.');
      const clips = entries.map((entry) => ({ path: entry.path, length: entry.length, fit: entry.fit }));
      await mediaFor(fullPaths({ command: 'addSequence', clips }), ctx);
      const vertical = args.vertical === undefined ? board.shape === 'tall' : !!args.vertical;
      const made = await TOOLS.cut_new({ name: args.name || `${board.name || 'film'}-stills${args.vertical ? '-vertical' : ''}`, vertical });
      let filled = await TOOLS.cut_edit({ cut: made.file, edit: { command: 'addSequence', lane: 'video', clips }, full: true }, ctx);
      const notes = [missing.length ? `Shots without a still image were left out: ${missing.join(', ')}.` : 'Every still is in, in board order.'];
      const music = await filmMusic(root);
      if (music) {
        try { filled = await addMusic(made.file, music, ctx); notes.push(`The film's music (${path.basename(music)}) is on the sound lane.`); }
        catch (error) { notes.push(`The music was left out: ${error.message}`); }
      }
      const videos = (await load(made.file, ctx)).cut.lanes.find((l) => l.id === 'video').items;
      const lines = [];
      for (const [i, entry] of entries.entries()) {
        if (!entry.audioFiles.length || !videos[i]) continue;
        const files = [];
        for (const file of entry.audioFiles) {
          const full = fullPath(file);
          if (await exists(full)) files.push({ path: full });
        }
        if (files.length) lines.push({ command: 'addSequence', lane: 'dialogue', start: videos[i].start, clips: files, follows: videos[i].id });
      }
      if (lines.length) {
        try { filled = await TOOLS.cut_edit({ cut: made.file, edit: { command: 'batch', commands: lines }, full: true }, ctx); notes.push(`The spoken lines of ${lines.length} shot${lines.length === 1 ? '' : 's'} are on the dialogue lane.`); }
        catch (error) { notes.push(`The spoken lines were left out: ${error.message}`); }
      }
      return { ...filled, missing, note: notes.join(' ') };
    },
    /** Measure audible spans for every dialogue item in a cut using ffmpeg PCM decode and measureAudibleSpan. */
    async cut_audible_spans(args, ctx) {
      const { cut } = await load(args.cut, ctx);
      const dialogueItems = cut.lanes
        .filter((lane) => isDialogueLane(lane))
        .flatMap((lane) => lane.items || [])
        .filter((item) => item && item.id && item.path);
      const spans = {};
      if (!dialogueItems.length) return { spans };
      const spanOptions = {};
      for (const key of ['thresholdDb', 'windowSec', 'padSec', 'minSpanSec']) {
        if (args[key] !== undefined) spanOptions[key] = args[key];
      }
      const resolvedById = new Map();
      for (const item of dialogueItems) {
        const full = await allowed(fullPath(item.path), 'The clip', ctx);
        if (!await exists(full)) throw new Error(`${full} does not exist.`);
        resolvedById.set(item.id, full);
      }
      const dir = await mkdtemp(path.join(tmpdir(), 'studio-spans-'));
      const decodedCache = new Map();
      try {
        const sampleRate = 16000;
        for (const item of dialogueItems) {
          const full = resolvedById.get(item.id);
          let samples = decodedCache.get(full);
          if (!samples) {
            const raw = path.join(dir, `${randomUUID()}.pcm`);
            await env.ffmpeg(['-hide_banner', '-v', 'error', '-y', '-i', full, '-vn', '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', raw]);
            samples = decodePcm16(await readFile(raw));
            decodedCache.set(full, samples);
          }
          const fullSeconds = samples.length / sampleRate;
          const curIn = Math.max(0, Number(item.in) || 0);
          const speed = Number(item.speed) > 0 ? Number(item.speed) : 1;
          const hasCustomSlice = curIn > 0.001 || (Number(item.length) > 0 && curIn + item.length * speed < fullSeconds - 0.01);
          if (!hasCustomSlice) {
            spans[item.id] = measureAudibleSpan(samples, sampleRate, 1, spanOptions);
          } else {
            const startSample = Math.min(samples.length, Math.max(0, Math.floor(curIn * sampleRate)));
            const endSample = Number(item.length) > 0
              ? Math.min(samples.length, Math.max(startSample, Math.ceil((curIn + item.length * speed) * sampleRate)))
              : samples.length;
            const measured = measureAudibleSpan(samples.subarray(startSample, endSample), sampleRate, 1, spanOptions);
            spans[item.id] = { ...measured, totalSeconds: Math.round(fullSeconds * 1000) / 1000 };
          }
        }
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      }
      return { spans };
    },
    /** Read a narration clip's `<stem>.timings.json` sidecar safely (boundary-checked via isInsideReal for agents). */
    async cut_timings(args, ctx) {
      const audioFull = await allowed(fullPath(args.path), 'The clip', ctx);
      const sidecar = await allowed(timingsPathFor(audioFull), 'The clip', ctx);
      const res = await readJsonSafe(sidecar, { fallback: null, backup: false, preserveCorrupt: false });
      if (res.missing) return { found: false, path: sidecar, timings: null };
      if (res.error || !res.data) throw new Error(`Could not read narration timings (${path.basename(sidecar)}): ${res.error?.message || 'invalid JSON'}`);
      return { found: true, path: sidecar, timings: parseNarrationTimings(res.data) };
    },
    /** Audit a Studio Cut timeline and render paginated 4-column JPEG preview sheets (FFmpeg-only, zero GPU). */
    async cut_audit(args, ctx) {
      const { file, cut } = await load(args.cut, ctx);
      const root = env.filmRoot();
      const missingFiles = new Set();
      const mediaDims = {};
      const audioDurations = {};
      const existingVisuals = new Map();
      const existingAudio = new Map();
      const audioTracks = [];
      const addMap = (map, key, val) => { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(val); };

      for (const lane of cut.lanes || []) {
        const isSoundLane = lane.kind === 'sound' || isDialogueLane(lane);
        const role = laneRole(lane) || 'music';
        for (const item of lane.items || []) {
          if (!item?.path) continue;
          const full = await allowed(fullPath(item.path), 'The clip', ctx);
          if (!await exists(full)) {
            missingFiles.add(item.path);
            missingFiles.add(full);
            continue;
          }
          if (lane.kind === 'video' || lane.kind === 'overlay' || lane.id === 'video' || STILL.test(full)) {
            addMap(existingVisuals, full, item.path);
          }
          if (isSoundLane || lane.kind === 'audio') {
            addMap(existingAudio, full, item.path);
            if (lane.kind === 'sound') {
              audioTracks.push({
                file: full,
                start: Number(item.start) || 0,
                in: Number(item.in) || 0,
                ...(Number(item.length) > 0 ? { length: Number(item.length) } : {}),
                ...(item.volume !== undefined ? { volume: Number(item.volume) } : {}),
                role,
              });
            }
          }
        }
      }

      const parseDimsFromProbe = (probe) => {
        const m = /Stream #[^\n]*Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})\b/.exec(String(probe || ''));
        return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
      };

      const visualFulls = [...existingVisuals.keys()];
      if (visualFulls.length) {
        const unresolved = [];
        for (const full of visualFulls) {
          let dims = null;
          if (env.info) {
            const info = await env.info(full).catch(() => null);
            if (info?.width > 0 && info?.height > 0) dims = { width: info.width, height: info.height };
            else if (info?.probe) dims = parseDimsFromProbe(info.probe);
          }
          if (dims?.width > 0 && dims?.height > 0) {
            mediaDims[full] = dims;
            for (const raw of existingVisuals.get(full)) mediaDims[raw] = dims;
          } else {
            unresolved.push(full);
          }
        }
        if (unresolved.length) {
          const probed = await probeMediaDimensions(env.ffprobe || (typeof env.ffmpeg === 'string' ? env.ffmpeg : null), unresolved).catch(() => ({}));
          for (const full of unresolved) {
            const dims = probed?.[full];
            if (dims?.width > 0 && dims?.height > 0) {
              mediaDims[full] = dims;
              for (const raw of existingVisuals.get(full)) mediaDims[raw] = dims;
            }
          }
        }
      }

      if (env.info) {
        for (const full of existingAudio.keys()) {
          const info = await env.info(full).catch(() => null);
          if (info?.seconds > 0) {
            audioDurations[full] = info.seconds;
            for (const raw of existingAudio.get(full)) audioDurations[raw] = info.seconds;
          }
        }
      }

      const { h3UsedNotice, h3Files } = await detectH3Usage([path.dirname(file), root]);
      const board = root && env.readBoard ? await env.readBoard(root).catch(() => null) : null;
      const castRefs = await collectCastRefs(root, board);
      const audit = auditCut(cut, {
        title: path.basename(file, CUT_SUFFIX),
        filmRoot: root || path.dirname(file),
        mediaDims,
        missingFiles,
        audioDurations,
        h3UsedNotice,
        h3Files,
        castRefs,
        board,
      });
      const outputDir = path.join(path.dirname(file), 'audit');
      const baseName = path.basename(file, CUT_SUFFIX);
      const built = await buildAuditSheets(audit, {
        ffmpeg: env.ffmpeg,
        outputDir,
        baseName,
        maxPerSheet: args.maxPerSheet,
        single: !!args.single,
        overwrite: !!args.overwrite,
        fontFile: env.fontFile,
        castRefs,
      });
      let video = null;
      if (args.video !== false) {
        video = await buildAuditVideo(audit, {
          ffmpeg: env.ffmpeg,
          ffprobe: env.ffprobe,
          outputDir,
          baseName,
          audioTracks,
          overwrite: !!args.overwrite,
          fontFile: env.fontFile,
        });
        await updateAuditJsonSidecar(built.jsonFile, { video });
      }
      const wantInline = !ctx.person && args.inlineImages !== false;
      const inlineImages = await readInlineAuditImages(built.sheets, wantInline);
      return {
        ...audit,
        ...built,
        ...(video ? { video } : {}),
        ...(wantInline ? { inlineImages } : {}),
        note: `${audit.statusPill} — ${built.sheets?.length || 0} preview sheet(s)${video ? ' + Video Audit MP4' : ''} in ${built.outputDir || outputDir}.`,
      };
    },
    /** Stage 3 (v0.6.290): Read-only, zero-GPU search over dialogue timings/subtitles and visual/shot metadata. */
    async cut_search_footage(args, ctx) {
      const query = String(args?.query ?? '').trim();
      if (!query) throw new Error('Enter a word or phrase to search footage.');
      if (query.length > 200) throw new Error('Search query must be at most 200 characters.');
      const kind = args?.kind === undefined || args?.kind === '' ? 'all' : String(args.kind).toLowerCase();
      if (!FOOTAGE_SEARCH_KINDS.includes(kind)) {
        throw new Error(`Search kind must be one of: ${FOOTAGE_SEARCH_KINDS.join(', ')}.`);
      }
      const rawLimit = args?.limit === undefined ? 12 : Number(args.limit);
      if (!Number.isFinite(rawLimit) || rawLimit < 1 || rawLimit > 30) {
        throw new Error('limit must be a number between 1 and 30.');
      }
      const limit = Math.round(rawLimit);
      const root = env.filmRoot();
      const cutDir = await where().catch(() => (root ? path.join(root, '07-export') : ''));
      const allowedRoots = ctx.person ? [] : await roots();
      if (!ctx.person && !allowedRoots.length) {
        return {
          query,
          kind,
          indexedFiles: 0,
          indexedEntries: 0,
          totalHits: 0,
          hits: [],
          note: `No footage matched "${query}" across 0 indexed files.`,
        };
      }
      const extraFiles = [];
      if (args?.cut) {
        const loaded = await load(args.cut, ctx).catch(() => null);
        if (loaded?.cut) {
          for (const lane of loaded.cut.lanes || []) {
            for (const item of lane.items || []) {
              if (item?.path) extraFiles.push(item.path);
            }
          }
        }
      }
      const indexed = await buildProjectFootageIndex({
        filmRoot: root,
        cutDir,
        readBoard: env.readBoard,
        extraFiles,
        allowedRoots,
      });
      const result = searchFootageIndex(indexed.entries, { query, kind, limit });
      const hits = [];
      for (const hit of result.hits) {
        if (ctx.person) {
          hits.push(hit);
          continue;
        }
        try {
          const safe = await allowed(hit.file, 'The clip', ctx);
          hits.push({ ...hit, file: safe });
        } catch {
          // Never expose out-of-bounds files to external agents.
        }
      }
      return {
        query: result.query,
        kind: result.kind,
        indexedFiles: indexed.indexedFiles,
        indexedEntries: indexed.indexedEntries,
        totalHits: ctx.person || hits.length === result.hits.length ? result.totalHits : hits.length,
        hits,
        note: hits.length
          ? `Found ${hits.length} matching clip${hits.length === 1 ? '' : 's'} across ${indexed.indexedFiles} indexed file${indexed.indexedFiles === 1 ? '' : 's'}.`
          : `No footage matched "${result.query}" across ${indexed.indexedFiles} indexed file${indexed.indexedFiles === 1 ? '' : 's'}.`,
      };
    },
    /** Opt-in hybrid speech + picture retiming: <=1.25x audio atempo + paired video setpts + proportional caption timing scale. */
    async cut_hybrid_retime(args, ctx) {
      const targetFile = await cutFile(args.cut, ctx);
      return withFileQueue(targetFile, async () => {
        const { file, cut } = await load(args.cut, ctx);
        const lanes = cut.lanes || [];
        const findById = (id) => {
          for (const lane of lanes) {
            const item = (lane.items || []).find((it) => it && it.id === id);
            if (item) return { lane, item };
          }
          return null;
        };
        const overlap = (a, b) => Math.max(0, Math.min(a.start + a.length, b.start + b.length) - Math.max(a.start, b.start));
        const videos = lanes.filter((l) => l.kind === 'video').flatMap((l) => l.items || []);
        const dialogueSounds = lanes
          .filter((l) => isDialogueLane(l))
          .flatMap((l) => l.items || [])
          .filter((it) => it && it.path);
        const allSounds = lanes
          .filter((l) => l.kind === 'sound')
          .flatMap((l) => l.items || [])
          .filter((it) => it && it.path);

        let soundItem = null;
        if (args.soundId !== undefined && args.soundId !== '') {
          const hit = findById(String(args.soundId));
          if (!hit) throw new Error(`There is no sound item "${args.soundId}" in this cut.`);
          if (hit.lane.kind !== 'sound' || !hit.item.path) throw new Error(`Item "${args.soundId}" is not a sound clip.`);
          soundItem = hit.item;
        }

        let videoItem = null;
        if (args.videoId !== undefined && args.videoId !== '') {
          const hit = findById(String(args.videoId));
          if (!hit) throw new Error(`There is no video item "${args.videoId}" in this cut.`);
          if (hit.lane.kind !== 'video') throw new Error(`Item "${args.videoId}" is not a video clip.`);
          videoItem = hit.item;
        }

        if (!soundItem && videoItem) {
          soundItem = dialogueSounds.find((s) => s.follows === videoItem.id)
            || allSounds.find((s) => s.follows === videoItem.id)
            || dialogueSounds
              .map((s) => ({ s, ov: overlap(s, videoItem) }))
              .filter((x) => x.ov > 0.05)
              .sort((a, b) => b.ov - a.ov)[0]?.s
            || allSounds
              .map((s) => ({ s, ov: overlap(s, videoItem) }))
              .filter((x) => x.ov > 0.05)
              .sort((a, b) => b.ov - a.ov)[0]?.s
            || null;
        }
        if (!soundItem) {
          soundItem = dialogueSounds[0] || allSounds[0] || null;
        }
        if (!soundItem) throw new Error('No dialogue or sound clip found in this cut to retime.');

        if (!videoItem && args.videoId === undefined) {
          videoItem = (soundItem.follows && videos.find((v) => v.id === soundItem.follows))
            || videos
              .map((v) => ({ v, ov: overlap(soundItem, v) }))
              .filter((x) => x.ov > 0.05)
              .sort((a, b) => b.ov - a.ov)[0]?.v
            || null;
        }

        const captionItems = [];
        if (args.captionId !== undefined && args.captionId !== '') {
          const ids = Array.isArray(args.captionId)
            ? args.captionId.map(String)
            : String(args.captionId).split(',').map((s) => s.trim()).filter(Boolean);
          for (const cid of ids) {
            const hit = findById(cid);
            if (!hit) throw new Error(`There is no caption item "${cid}" in this cut.`);
            if (hit.lane.kind !== 'caption') throw new Error(`Item "${cid}" is not on a caption lane.`);
            captionItems.push(hit.item);
          }
        } else {
          for (const lane of lanes.filter((l) => l.kind === 'caption')) {
            for (const cap of lane.items || []) {
              if (cap && overlap(soundItem, cap) > 0.05) captionItems.push(cap);
            }
          }
        }

        const audioDuration = (Number(soundItem.length) || 0) * (Number(soundItem.speed) || 1);
        const videoDuration = videoItem ? (Number(videoItem.length) || 0) * (Number(videoItem.speed) || 1) : null;
        const targetDuration = args.targetDuration !== undefined && args.targetDuration !== null && args.targetDuration !== ''
          ? Number(args.targetDuration)
          : (videoDuration || Number(soundItem.length));
        if (!(audioDuration > 0)) throw new Error('Sound clip duration must be positive.');
        if (!(targetDuration > 0)) throw new Error('targetDuration must be a positive number.');

        const plan = planHybridRetime({
          audioDuration,
          targetDuration,
          videoDuration,
          ...(args.maxAudioTempo !== undefined && args.maxAudioTempo !== null && args.maxAudioTempo !== ''
            ? { maxAudioTempo: Number(args.maxAudioTempo) }
            : {}),
        });
        const capById = new Map(captionItems.map((c) => [c.id, c]));
        const commands = buildHybridFitCommands({
          soundItem,
          videoItem,
          captionItem: captionItems,
          plan,
        }).filter((cmd) => {
          if (cmd.command !== 'setHighlight') return true;
          const prev = capById.get(cmd.id)?.highlight?.times || [];
          return prev.length !== cmd.times.length || cmd.times.some((t, i) => Math.abs(t - Number(prev[i])) >= 1e-3);
        });

        let nextCut = cut;
        if (commands.length) {
          const result = edit(cut, { command: 'batch', commands }, ctx);
          nextCut = result.cut;
          await save(file, nextCut, { op: 'cut_hybrid_retime', source: ctx.person ? 'person' : 'agent' });
        }

        let scaledTimings = null;
        try {
          const sidecar = await allowed(timingsPathFor(fullPath(soundItem.path)), 'The clip', ctx);
          const res = await readJsonSafe(sidecar, { fallback: null, backup: false, preserveCorrupt: false });
          if (!res.missing && !res.error && res.data) {
            scaledTimings = scaleTimingsBySpeed(parseNarrationTimings(res.data), plan.audioTempo);
          }
        } catch {
          // Optional timings sidecar unavailable or outside allowed folders; skip silently
        }

        const summary = commands.length
          ? `Fitted "${path.basename(soundItem.path)}" at ${plan.audioTempo}x speech tempo (${plan.adjustedAudioDuration}s)${videoItem ? ` and "${path.basename(videoItem.path)}" at ${plan.videoRate}x video rate` : ''}${captionItems.length ? ` with ${captionItems.length} scaled caption${captionItems.length === 1 ? '' : 's'}` : ''}.`
          : 'Speech and picture already fit without retiming.';

        return {
          ok: true,
          cut: path.basename(file, CUT_SUFFIX),
          file,
          total: cutLength(nextCut),
          undo_steps: nextCut.history?.undo?.length || 0,
          plan,
          commandsApplied: commands,
          summary,
          ...(scaledTimings ? { scaledTimings } : {}),
        };
      });
    },
  };
  // Only the Editor tab uses these. They are not agent tools.
  const SCREEN = {
    /** The whole cut, for drawing the timeline, and when its file last changed. */
    async cut_get(args, ctx) { const { file, cut } = await load(args.cut, ctx); return { cut: path.basename(file, CUT_SUFFIX), file, data: cut, changed: (await stat(file)).mtimeMs }; },
    /** When the cut's file last changed, so the screen sees an agent's edit without reading the whole file. */
    async cut_changed(args, ctx) { const file = await cutFile(args.cut, ctx); try { return { changed: (await stat(file)).mtimeMs }; } catch { return { changed: 0 }; } },
    /** The open film's shots that have a clip, in board order, for the side list. */
    async cut_film() {
      const root = env.filmRoot();
      if (!root) return { root: '', name: '', shots: [] };
      const board = await env.readBoard(root);
      const shots = (board.shots || []).map((shot) => ({ number: shot.number, scene: shot.scene ?? '', title: shot.title || '', file: shot.picked || shot.takes?.[0]?.file || '', picked: !!shot.picked, chosen: shot.picked || '', takes: (shot.takes || []).map((take) => ({ file: take.file, name: take.name || path.basename(take.file || '') })), skip: isEditOnly(shot) })).filter((shot) => shot.file);
      const music = await filmMusic(root);
      // Bug hunt 25 Nov 2026: footage brought in with Add media or add_media (<film>/media) is listed too, so it can be put back in.
      const media = (await readdir(path.join(root, 'media'), { withFileTypes: true }).catch(() => []))
        .filter((e) => e.isFile() && !e.name.startsWith('.') && !/\.part\./i.test(e.name) && /\.(mp4|mov|mkv|webm|avi|m4v|png|jpe?g|webp|bmp|wav|mp3|m4a|aac|flac|ogg|opus)$/i.test(e.name))
        .map((e) => path.join(root, 'media', e.name)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).slice(0, 300);
      return { root, name: board.name || path.basename(root), shots, media, shape: board.shape === 'tall' ? 'tall' : 'wide', music, tempo: music && env.filmTempo ? Number(await env.filmTempo(root).catch(() => 0)) || 0 : 0 };
    },
    /** A strip of small pictures across a whole clip, served via cached flows-media:// URL (plus optional legacy base64), for the timeline (#153). */
    async cut_strip(args) {
      const info = await env.info(path.resolve(String(args.path || '')));
      const seconds = Number(info.seconds) || 0;
      if (!(seconds > 0) || info.video === false) throw new Error('This clip has no pictures to show.');
      const frames = stripCount(seconds); const height = 64;
      const { out } = await cached('strip', args.path, `${frames}x${height}`, (full, file) => env.ffmpeg(['-hide_banner', '-v', 'error', '-y', '-i', full, '-vf', `fps=${frames}/${Math.round(seconds * 1000) / 1000},scale=-2:${height},tile=${frames}x1`, '-frames:v', '1', '-q:v', '6', file]));
      env.authorizeMediaRoot?.(path.dirname(out));
      const url = mediaFileUrl(out);
      if (args.preferUrl) return { file: out, url, frames, seconds };
      return { file: out, url, image: (await readFile(out)).toString('base64'), frames, seconds };
    },
    /** A sound file's wave: the loudest point of every 1/20 s, 0 to 1 (#153). */
    async cut_wave(args) {
      const { out } = await cached('wave', args.path, 'v2', async (full, file) => {
        const raw = `${file}.${randomUUID()}.raw`;
        try {
          await env.ffmpeg(['-hide_banner', '-v', 'error', '-y', '-i', full, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', raw]);
          const bytes = await readFile(raw);
          const samples = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 2));
          const seconds = samples.length / 8000; // 8 kHz keeps the treble in the wave (at 800 Hz a violin line vanished)
          await atomicWrite(file, JSON.stringify({ seconds, peaks: peaks(samples, Math.max(1, Math.min(20000, Math.round(seconds * 20)))) }));
        } finally { await rm(raw, { force: true }).catch(() => {}); }
      });
      return JSON.parse(await readFile(out, 'utf8'));
    },
    /** #275: a sound's beat cues for 3D Studio: its onsets to the millisecond and a tempo guess (src/scene-music.mjs). */
    async cut_beats(args) {
      const { out } = await cached('beats', args.path, 'v1', async (full, file) => {
        let length = 0; try { length = Number((await env.info(full))?.seconds) || 0; } catch { /* read below */ }
        if (length > 3600) throw new Error('Beats are found in music up to an hour long.');
        const raw = `${file}.${randomUUID()}.raw`;
        try {
          await env.ffmpeg(['-hide_banner', '-v', 'error', '-y', '-i', full, '-vn', '-ac', '1', '-ar', '8000', '-t', '3600', '-f', 's16le', raw]);
          const bytes = await readFile(raw);
          const samples = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 2));
          const { onsets, bpm } = findOnsets(samples, 8000);
          await atomicWrite(file, JSON.stringify({ seconds: samples.length / 8000, bpm, onsets }));
        } finally { await rm(raw, { force: true }).catch(() => {}); }
      });
      return JSON.parse(await readFile(out, 'utf8'));
    },
    /**
     * #166 part D: the other versions of a sound (same folder, same cue name: scene-2-v001/v002, a named remix) and its
     * stems (a folder named after it), each with its length, for the Version picker and Use the stems.
     */
    async cut_versions(args) {
      const file = path.resolve(String(args.path || ''));
      const dir = path.dirname(file);
      const seconds = async (f) => { try { return Number((await env.info(f)).seconds) || 0; } catch { return 0; } };
      const sounds = async (folder) => { try { return (await readdir(folder, { withFileTypes: true })).filter((e) => e.isFile() && SOUND_FILE.test(e.name)).map((e) => path.join(folder, e.name)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); } catch { return []; } };
      const versions = [];
      for (const other of await sounds(dir)) if (isVersionName(other, file) || other === file) versions.push({ file: other, name: path.basename(other), seconds: await seconds(other) });
      let stems = [];
      for (const folder of stemFolders(file)) { const found = await sounds(path.join(dir, folder)); if (found.length) { stems = found; break; } }
      return { versions: versions.length > 1 ? versions : [], stems: await Promise.all(stems.map(async (f) => ({ file: f, name: path.basename(f), seconds: await seconds(f) }))) };
    },
    /** The open film's chosen music on a cut's sound lane (#151): for a cut made before the music was chosen. */
    async cut_add_music(args, ctx) { return addMusic(args.cut, await filmMusic(env.filmRoot()), ctx); },
    /** A saved .movie.json assembly from the old editor, as a new cut. */
    async cut_from_movie(args, ctx) {
      const commands = movieCommands(args.movie);
      const made = await TOOLS.cut_new({ name: args.name || args.movie?.name || 'assembly' });
      if (!commands.length) return made;
      return TOOLS.cut_edit({ cut: made.file, edit: { command: 'batch', commands }, full: true }, ctx);
    },
  };
  const call = (table, name, args, ctx) => { if (!Object.hasOwn(table, name)) throw new Error(`There is no tool called ${name}.`); return table[name](args || {}, ctx); };
  return {
    names: Object.keys(TOOLS),
    run: async (name, args = {}) => call(TOOLS, name, args, {}),
    person: async (name, args = {}) => call(Object.hasOwn(SCREEN, name) ? SCREEN : TOOLS, name, args, { person: true }),
    resolveCutFile: (ref, ctx = {}) => cutFile(ref, ctx),
    async withTransaction({ dryRun = false } = {}, task) {
      const tx = { dryRun: !!dryRun, cuts: new Map() };
      const out = await cutTxStore.run(tx, () => task(tx));
      if (!tx.dryRun) {
        for (const [file, entry] of tx.cuts.entries()) {
          if (!entry.dirty) continue;
          await withFileQueue(file, () => persistCut(file, entry.cut, entry.meta, { skipRestorePoint: !entry.existedBefore }));
        }
      }
      return out;
    },
    jobs,
    stopAll() {
      for (const job of jobs.values()) {
        if (job.state === 'running') {
          try { job.stop?.abort(); } catch {}
        }
      }
    },
  };
}
