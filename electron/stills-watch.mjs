// The stills watch folder (#258, 18 Nov 2026). A picture saved in the open film's `stills` folder goes onto the shot
// card it is named after: `1.2.png` is shot 1.2's start frame, `1.2-end.png` its end frame. Studio looks every two
// seconds (polling works the same on every drive, network shares included, where fs.watch does not) and takes a
// picture only once its size has stopped changing, so a picture still being saved is never used half-written.
// What was taken is remembered in stills/.studio-stills.json, so the same picture is not put on the card twice, and an
// undone one is not put back the next time the film opens.
import { readdir, readFile, stat, mkdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { atomicWrite } from './safe-fs.mjs';
import { fromStoredPath, toStoredPath } from './path-rel.mjs';

export const STILLS_FOLDER = 'stills';
export const EXTRA_STILLS_FOLDERS = Object.freeze(['03-stills']);
export const SEEN_FILE = '.studio-stills.json';
const PICTURES = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const OTHER_PICTURES = new Set(['.gif', '.bmp', '.tif', '.tiff', '.heic', '.heif', '.avif', '.jfif', '.psd']);
// Half-saved files from browsers and editors, and the operating system's own files.
const SKIP = /^(\.|~\$)|\.(crdownload|part|partial|tmp|download)$|^(thumbs\.db|desktop\.ini)$/i;
const SETTLED_MS = 4000;
const NAME_HELP = 'Name it after a shot number, like 1.2.png for the start frame or 1.2-end.png for the end frame.';

const key = (text) => String(text).trim().toLowerCase().replace(/[\s_-]+/g, '.').replace(/^shot\.?/, '').replace(/\.+/g, '.').replace(/^\.|\.$/g, '');

/**
 * Which shot and frame a picture's file name is for. Pure.
 * Returns { shot, kind: 'start'|'end' } or { problem } or null (a file Studio leaves alone: not a picture, hidden,
 * half-saved).
 */
export function matchStill(name, shots = []) {
  const file = String(name || '');
  if (!file || SKIP.test(file)) return null;
  const ext = extname(file).toLowerCase();
  if (OTHER_PICTURES.has(ext)) return { problem: `${file} is a ${ext.slice(1).toUpperCase()} picture. Studio uses .png, .jpg, .jpeg or .webp: save it as one of those.` };
  if (!PICTURES.has(ext)) return null;
  let stem = key(file.slice(0, -ext.length));
  let kind = 'start';
  const end = /(^|\.)(end|last)$/.exec(stem); const start = /(^|\.)(start|first)$/.exec(stem);
  if (end) { kind = 'end'; stem = stem.slice(0, end.index); } else if (start) stem = stem.slice(0, start.index);
  if (!stem) return { problem: `${file}: the name has no shot number. ${NAME_HELP}` };
  const found = shots.filter((s) => key(s.number) === stem || key(s.id) === stem);
  const byNumber = found.find((s) => key(s.number) === stem);
  const shot = byNumber || (found.length === 1 ? found[0] : null);
  if (!shot) return { problem: found.length > 1 ? `${file} could be for more than one shot (${found.map((s) => s.number).join(', ')}). Use the shot number shown on the card.` : `${file}: this film has no shot ${file.slice(0, -ext.length)}. ${NAME_HELP}` };
  return { shot, kind };
}

const sign = (info) => `${info.size}:${Math.round(info.mtimeMs)}`;

// What was taken, kept for this run too, so a folder that can't be written (read-only, a locked cloud folder) does
// not count as never seen again and have its pictures put on twice. Bounded and mtime-checked so external edits show.
const seenInRun = new Map();
const MAX_SEEN_CACHE = 50;
const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const samePath = (a, b) => !!a && !!b && fold(resolve(String(a))) === fold(resolve(String(b)));

async function readSeen(folder) {
  const key = fold(resolve(folder));
  const file = join(folder, SEEN_FILE);
  const cached = seenInRun.get(key);
  const info = await stat(file).catch(() => null);
  if (cached) {
    if (!info?.isFile() || (cached.mtimeMs && info.mtimeMs === cached.mtimeMs)) return cached.seen;
  }
  try {
    const data = JSON.parse(await readFile(file, 'utf8'));
    return data && typeof data === 'object' && data.files ? data : { files: {} };
  } catch {
    return null;
  }
}
async function writeSeen(folder, seen) {
  const key = fold(resolve(folder));
  if (!seenInRun.has(key) && seenInRun.size >= MAX_SEEN_CACHE) seenInRun.delete(seenInRun.keys().next().value);
  const entry = { seen, mtimeMs: 0 };
  seenInRun.set(key, entry);
  const file = join(folder, SEEN_FILE);
  await atomicWrite(file, JSON.stringify(seen, null, 2));
  const info = await stat(file).catch(() => null);
  if (info?.isFile()) entry.mtimeMs = info.mtimeMs;
}

/**
 * Watches one film's stills folder. `apply({ shot, kind, file, name })` puts a picture on a card and returns
 * { before } (the frame it replaced) or throws; `say(event)` gets each result. `readBoard()` gives the board.
 * The very first look at a folder Studio has never seen fills only empty frames, so pictures already in a folder do
 * not replace frames chosen another way; after that, every new or re-saved picture replaces the frame.
 */
export function watchStills(root, { readBoard, apply, say, active = () => true, every = 2000, now = () => Date.now() } = {}) {
  const folder = join(root, STILLS_FOLDER);
  const dirs = [STILLS_FOLDER, ...EXTRA_STILLS_FOLDERS].map((rel) => ({
    folder: join(root, rel),
    extra: rel !== STILLS_FOLDER,
    sizes: new Map(), // name -> signature seen on the last look, to wait until saving has finished
    failed: new Map(), // name -> signature whose failure was already said, so it is said once, not every look
    seen: null,
    first: false,
  }));
  let timer = null; let busy = false; let stopped = false; let n = 0;
  const look = async () => {
    if (busy || stopped || !active()) return; busy = true;
    try {
      const batches = [];
      for (const state of dirs) {
        let names;
        try { names = await readdir(state.folder); } catch { continue; }
        if (!state.seen) { state.seen = await readSeen(state.folder); state.first = !state.seen; state.seen ||= { files: {} }; }
        const ready = [];
        for (const name of names) {
          if (SKIP.test(name)) continue;
          const info = await stat(join(state.folder, name)).catch(() => null);
          if (!info?.isFile()) continue;
          const mark = sign(info);
          if (state.seen.files[name]?.sign === mark) { state.sizes.delete(name); continue; }
          // A picture last changed a few seconds ago or more is saved; a newer one is used once its size stops changing.
          const settled = now() - info.mtimeMs >= SETTLED_MS || state.sizes.get(name) === mark;
          if (!settled) { state.sizes.set(name, mark); continue; }
          state.sizes.delete(name); ready.push({ name, mark, time: info.mtimeMs, fresh: now() - info.mtimeMs < SETTLED_MS * 3 });
        }
        if (!ready.length) { state.first = false; continue; }
        batches.push({ state, ready });
      }
      if (!batches.length) return;
      for (let bIdx = 0; bIdx < batches.length; bIdx += 1) {
        const { state, ready } = batches[bIdx];
        const board = await readBoard();
        if (stopped || !active()) return;
        let changed = false;
        // Two pictures for the same frame in one look (1.2.png and shot 1.2.png): the newest is used, the other is said.
        const newest = new Map();
        for (const item of ready) {
          item.match = matchStill(item.name, board.shots || []);
          if (!item.match?.shot) continue;
          const slot = `${item.match.shot.id}\n${item.match.kind}`;
          if (!newest.has(slot) || newest.get(slot).time < item.time) newest.set(slot, item);
        }
        for (const { name, mark, fresh, match } of ready.sort((a, b) => a.name.localeCompare(b.name))) {
          if (stopped || !active()) break;
          const file = join(state.folder, name);
          if (!match) { state.seen.files[name] = { sign: mark, result: 'skipped' }; changed = true; continue; }
          const id = `${now()}-${n += 1}`;
          if (match.problem) {
            state.seen.files[name] = { sign: mark, result: 'problem' }; changed = true;
            if (!state.extra) say?.({ id, name, file, problem: match.problem });
            continue;
          }
          const { shot, kind } = match;
          const winner = newest.get(`${shot.id}\n${kind}`);
          if (winner.name !== name) {
            state.seen.files[name] = { sign: mark, result: 'twin' }; changed = true;
            say?.({ id, name, file, problem: `${name} and ${winner.name} are both for shot ${shot.number}'s ${kind} frame. The newer one, ${winner.name}, was used.` });
            continue;
          }
          const current = kind === 'end' ? shot.end : shot.start;
          if (state.first && !fresh && current) {
            if (samePath(current, file)) {
              state.seen.files[name] = { sign: mark, result: 'used', shot: shot.id, kind, rel: toStoredPath(root, file) };
              changed = true;
              continue;
            }
            state.seen.files[name] = { sign: mark, result: 'kept' }; changed = true;
            say?.({ id, name, file, shot: shot.number, kind, kept: true, problem: `${name} was already in the stills folder, and shot ${shot.number} already has a${kind === 'end' ? 'n end' : ' start'} frame, so it was left as it is. Save the picture again to use it.` });
            continue;
          }
          try {
            const result = await apply({ shot, kind, file, name });
            state.seen.files[name] = { sign: mark, result: 'used', shot: shot.id, kind, rel: toStoredPath(root, file) }; changed = true; state.failed.delete(name);
            const before = result?.before ?? (current || '');
            say?.({ id, name, file, shot: shot.number, shotId: shot.id, kind, before, resaved: samePath(before, file), hadVideo: !!(shot.picked || shot.takes?.length) });
          } catch (error) {
            // Not remembered: a picture that could not be used now (the details file was busy) is tried again on the next
            // look, but its failure is said once for each version of the picture, not every two seconds.
            if (stopped || !active()) break;
            if (state.failed.get(name) === mark) continue;
            state.failed.set(name, mark);
            say?.({ id, name, file, shot: shot.number, kind, problem: `${name} could not be put on shot ${shot.number}: ${error.message} Studio tries again by itself.` });
          }
        }
        state.first = false;
        if (changed) await writeSeen(state.folder, state.seen).catch(() => {}); // a read-only folder: pictures are still used, only remembered for this session
      }
    } finally { busy = false; }
  };
  timer = setInterval(() => { look().catch(() => {}); }, every);
  timer.unref?.();
  return {
    folder,
    folders: dirs.map((d) => d.folder),
    look,
    stop() { stopped = true; clearInterval(timer); },
  };
}

/**
 * One picture's own Undo. `done` = { shotId, kind, file, before, name, shot }. The check and the write happen in one
 * step inside the details file's write queue, so a frame changed since (by a person, a run, an agent, or the same
 * picture saved again) is never overwritten. Returns { board, did } or throws with the reason in plain words.
 * `record(before, after, label)` keeps it as a storyboard undo step.
 */
export async function undoStill(root, done, { record, exists } = {}) {
  const { patchFilmDetails } = await import('./film-board.mjs');
  const { access } = await import('node:fs/promises');
  const isFile = exists || (async (f) => { try { await access(f); return (await stat(f)).isFile(); } catch { return false; } });
  const targetFile = fromStoredPath(root, done.file) || done.file;
  const beforeFile = fromStoredPath(root, done.before) || done.before;
  if (samePath(beforeFile, targetFile)) throw new Error(`${done.name} was saved over the picture that was on shot ${done.shot} before, so there is no old frame to go back to. Choose another frame on the card.`);
  const back = beforeFile && (await isFile(beforeFile)) ? beforeFile : '';
  let refused = ''; let step = null;
  const board = await patchFilmDetails(root, (details) => {
    const now = details.shotFrames?.[done.shotId]?.[done.kind];
    const resolvedNow = fromStoredPath(root, now) || now;
    if (!samePath(resolvedNow, targetFile)) { refused = `Shot ${done.shot}'s ${done.kind} frame was changed after ${done.name} was put on it, so nothing was undone.`; return null; }
    const next = structuredClone(details);
    next.shotFrames[done.shotId] = { ...next.shotFrames[done.shotId], [done.kind]: back };
    step = [details, next];
    return next;
  }, { portable: true });
  if (refused || !board) throw new Error(refused || 'Nothing was undone.');
  record?.(step[0], step[1], `taking ${done.name} off shot ${done.shot}`); // only once it is written
  return { board, did: back ? `Shot ${done.shot} has its old ${done.kind} frame back.` : done.before ? `Took ${done.name} off shot ${done.shot}. Its old frame is no longer on this PC, so the shot has no ${done.kind} frame now.` : `Took ${done.name} off shot ${done.shot}.` };
}

/** Makes the stills folder (for the "Open the stills folder" button) and returns its path. */
export async function stillsFolder(root) {
  const folder = join(root, STILLS_FOLDER);
  await mkdir(folder, { recursive: true });
  // A folder Studio made is new, so every picture saved in it is used (the first-look rule is for folders made by hand).
  if (!(await readSeen(folder))) await writeSeen(folder, { files: {} }).catch(() => {});
  return folder;
}
