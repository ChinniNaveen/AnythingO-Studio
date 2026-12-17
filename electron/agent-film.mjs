// A new film from a plan the person's own Claude Code or Codex wrote. It goes through the same checks as a plan from
// Studio's writer, so the film works the same. Nothing is made here: no pictures, no GPU and no spending.
import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { editOnlyFiles, filmFiles, outlineMessages, parseOutline, parseShots, sceneMessages } from '../src/film-plan.mjs';
import { RECIPES, addRules, recipeOf } from '../src/recipes.mjs';
import { auditBoard } from '../src/film-audit.mjs';
import { buildAuditSheets, probeMediaDimensions, resolveFfmpeg } from './audit-sheet.mjs';
import { buildAuditVideo } from './audit-video.mjs';
import { readFilmBoard } from './film-board.mjs';
import { createFilm } from './film-new.mjs';
import { atomicWrite, isUncPath, resolveReal } from './safe-fs.mjs';

/** The rules and shape a plan needs, from the same words Studio's own writer gets. */
export function filmPlanGuide({ recipe = '' } = {}) {
  const outline = { scenes: [{ title: 'Example', description: '' }], characters: [], places: [], objects: [] };
  const [outlineSystem] = addRules(outlineMessages({ name: 'Your film', script: 'SCENE 1: Example', minutes: 1 }), recipe);
  const [shotSystem] = addRules(sceneMessages(outline, 0, { name: 'Your film', shots: 5 }), recipe);
  return {
    how: 'Call create_film with name, script, recipe if any, and plan. plan has the fields from "outline", and each item in plan.scenes also has "shots", written as in "shots". Write as many scenes and shots as the film needs: the numbers in the examples are only examples.',
    recipes: RECIPES.map(({ id, name, minutes, hint, rules, stops }) => ({ id, name, minutes, hint, rules, stops })),
    outline: outlineSystem.content,
    shots: shotSystem.content,
  };
}

export async function validateFilmParentFolder(folder, { statFn = stat } = {}) {
  if (folder === undefined || folder === null || String(folder).trim() === '') return '';
  if (typeof folder !== 'string' || folder.includes('\0')) throw new Error('Invalid target folder path.');
  const trimmed = folder.trim();
  if (!path.isAbsolute(trimmed)) throw new Error('Give folder as a full path, such as "F:\\AnythingO-Films" or "E:\\AnythingO-Shorts".');
  if (isUncPath(trimmed)) throw new Error('Network folders (\\\\server\\share) are not supported. Choose a local folder on this PC.');
  const resolved = path.resolve(trimmed);
  const real = await resolveReal(resolved);
  if (isUncPath(real)) throw new Error('Network folders (\\\\server\\share) are not supported. Choose a local folder on this PC.');
  const root = path.parse(real).root;
  if (root) {
    const rootInfo = await statFn(root).catch(() => null);
    if (!rootInfo?.isDirectory()) throw new Error(`Target drive or root folder does not exist: ${root}`);
  }
  const existing = await statFn(real).catch(() => null);
  if (existing && !existing.isDirectory()) throw new Error(`Target folder path points to a file, not a folder: ${real}`);
  return real;
}

export async function createFilmFromPlan(parent, { name, plan, script = '', recipe = '', shape = '' } = {}) {
  const title = String(name || '').trim();
  if (!title) throw new Error('A film needs a name.');
  // #243: no plan is an edit-only film, for footage that already exists. It opens in the Editor.
  if (plan === undefined || plan === null) {
    if (recipe) throw new Error('A recipe needs a plan. Leave recipe out for an edit-only film.');
    const root = await createFilm(parent, editOnlyFiles(title, { shape: shape === 'tall' ? 'tall' : 'wide', description: String(script || '').slice(0, 500) }));
    return { root, edit_only: true, shape: shape === 'tall' ? 'tall' : 'wide', scenes: 0, shots: 0, next: 'Bring footage in with add_media (Studio asks the person once), then build the cut with cut_new and cut_edit.' };
  }
  if (!Array.isArray(plan?.scenes) || !plan.scenes.length) throw new Error('A film plan needs at least one scene.');
  if (recipe && !recipeOf(recipe)) throw new Error(`There is no recipe called ${recipe}.`);
  const outline = parseOutline(JSON.stringify(plan));
  const written = plan.scenes.map((scene, i) => { try { return parseShots(JSON.stringify({ shots: scene.shots })); } catch { throw new Error(`Scene ${i + 1} needs at least one shot.`); } });
  const files = filmFiles(title, outline, written, String(script));
  const root = await createFilm(parent, { ...files, recipe, ...(shape ? { shape: shape === 'tall' ? 'tall' : 'wide' } : {}) });
  return { root, scenes: outline.scenes.length, shots: written.flat().length, recipe };
}

/** open_film: the folder must be a film Studio made (project.json or flows-board.json in it). Returns its full path. */
export async function filmFolder(folder) {
  const { stat } = await import('node:fs/promises');
  const { isAbsolute, join, resolve } = await import('node:path');
  const given = String(folder || '').trim();
  if (!given || !isAbsolute(given)) throw new Error('Give the film folder as a full path, such as D:\\Films\\My Film.');
  const root = resolve(given);
  const info = await stat(root).catch(() => null);
  if (!info?.isDirectory()) throw new Error(`There is no folder at ${root}.`);
  const marks = await Promise.all(['project.json', 'flows-board.json'].map((file) => stat(join(root, file)).then(() => true, () => false)));
  if (!marks.some(Boolean)) throw new Error(`${root} is not a Studio film (no project.json or flows-board.json).`);
  return root;
}

const AUDIT_PICTURES = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const AUDIT_AUDIO = new Set(['.wav', '.mp3', '.m4a', '.flac', '.ogg', '.aac', '.opus']);
const VO_NAME_RE = /narration|voiceover|(?:^|[-_\\/])vo(?:[-_.\s\\/]|$)/i;
const MUSIC_NAME_RE = /score|music|bgm/i;
const fileExists = async (file) => { try { await stat(file); return true; } catch { return false; } };
const safeSlug = (name) => String(name || 'film').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'film';
const resolveInRoot = (root, file) => {
  const text = String(file || '').trim();
  if (!text) return '';
  return path.isAbsolute(text) ? path.resolve(text) : (root ? path.resolve(root, text) : path.resolve(text));
};

async function walkFiles(dir, extSet, depth = 2) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0) out.push(...await walkFiles(full, extSet, depth - 1));
    } else if (extSet.has(path.extname(entry.name).toLowerCase())) {
      try {
        const info = await stat(full);
        out.push({ file: full, mtimeMs: info.mtimeMs || 0 });
      } catch { /* skip unreadable */ }
    }
  }
  return out;
}

const walkLookPictures = async (dir, depth = 2) => (await walkFiles(dir, AUDIT_PICTURES, depth)).map((f) => f.file);

async function probeAudioSeconds(file, { ffprobe, ffmpeg } = {}) {
  const parseDuration = (text) => {
    const m = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(String(text || ''));
    return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
  };
  if (ffprobe && typeof ffprobe === 'string') {
    try {
      const out = await new Promise((resolve) => {
        execFile(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', file], { windowsHide: true }, (_e, stdout) => resolve(String(stdout || '')));
      });
      const sec = Number(out.trim());
      if (sec > 0) return sec;
    } catch { /* fall through to ffmpeg */ }
  }
  if (typeof ffmpeg === 'function') {
    try {
      const text = await ffmpeg(['-hide_banner', '-i', file]);
      return parseDuration(text);
    } catch (err) {
      return parseDuration(err?.stderr || err?.message || '');
    }
  }
  if (typeof ffmpeg === 'string' && ffmpeg.trim()) {
    const text = await new Promise((resolve) => {
      execFile(ffmpeg, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, stderr) => resolve(String(stderr || '')));
    });
    return parseDuration(text);
  }
  return 0;
}

/** Merge extra fields (such as video summary) into an existing audit JSON sidecar atomically. */
export async function updateAuditJsonSidecar(jsonFile, extra = {}) {
  if (!jsonFile) return;
  let current = {};
  try {
    current = JSON.parse(await readFile(jsonFile, 'utf8'));
  } catch {
    current = {};
  }
  await atomicWrite(jsonFile, JSON.stringify({ ...current, ...extra }, null, 2));
}

/** Collect voice/narration and music tracks for a storyboard audit video. */
export async function collectBoardAudioTracks(root, board, audit, explicitAudio = '', tools = {}) {
  const tracks = [];
  let hasVoice = false;

  if (explicitAudio && typeof explicitAudio === 'string') {
    const explicitPath = resolveInRoot(root, explicitAudio);
    if (explicitPath && await fileExists(explicitPath)) {
      tracks.push({ file: explicitPath, start: 0, role: 'voice' });
      hasVoice = true;
    }
  }

  for (const beat of audit?.beats || []) {
    const shotAudio = Array.isArray(beat?.audioFiles)
      ? beat.audioFiles
      : (board?.shots?.find((s) => s && (s.id === beat?.shotId || s.id === beat?.id))?.audio || []);
    const rawFiles = Array.isArray(shotAudio) ? shotAudio : [];
    const existing = [];
    for (const raw of rawFiles) {
      const full = resolveInRoot(root, raw);
      if (full && await fileExists(full)) existing.push(full);
    }
    if (!existing.length) continue;
    let cursor = Number(beat.start) || 0;
    for (const f of existing) {
      tracks.push({ file: f, start: cursor, role: 'voice' });
      hasVoice = true;
      if (existing.length > 1) {
        const dur = await probeAudioSeconds(f, tools);
        cursor += dur > 0 ? dur : Math.max(0.5, (Number(beat.duration) || 2) / existing.length);
      }
    }
  }

  if (!hasVoice && root) {
    const candidates = [
      ...(await walkFiles(path.join(root, '05-voice'), AUDIT_AUDIO, 2)),
      ...(await walkFiles(path.join(root, 'media'), AUDIT_AUDIO, 2)),
    ].filter((entry) => VO_NAME_RE.test(entry.file))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (candidates.length) {
      tracks.push({ file: candidates[0].file, start: 0, role: 'voice' });
      hasVoice = true;
    }
  }

  if (root) {
    let musicFile = '';
    const saved = await import('./film-music.mjs').then((m) => m.readMusic(root)).catch(() => null);
    if (saved?.chosen) {
      const resolved = resolveInRoot(root, saved.chosen);
      if (resolved && await fileExists(resolved)) musicFile = resolved;
    }
    if (!musicFile) {
      const planned = await import('./plan-music.mjs').then((m) => m.planMusic(root)).catch(() => null);
      if (planned?.file) {
        const resolved = resolveInRoot(root, planned.file);
        if (resolved && await fileExists(resolved)) musicFile = resolved;
      }
    }
    if (!musicFile) {
      const mediaMusic = (await walkFiles(path.join(root, 'media'), AUDIT_AUDIO, 2))
        .filter((entry) => MUSIC_NAME_RE.test(entry.file))
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      if (mediaMusic.length) musicFile = mediaMusic[0].file;
    }
    if (musicFile) {
      tracks.push({ file: musicFile, start: 0, role: 'music' });
    }
  }

  return tracks;
}

/** Collect existing character reference sheets from board.cast with a fallback scan of <root>/02-look. */
export async function collectCastRefs(root, board) {
  const refs = [];
  const seen = new Set();
  const addRef = (name, img) => {
    const key = path.resolve(img).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ name: String(name || path.basename(img, path.extname(img))), image: img });
  };

  const castList = Array.isArray(board?.cast) ? board.cast : [];
  const missingCast = [];
  for (const member of castList) {
    if (!member) continue;
    const img = member.image ? resolveInRoot(root, member.image) : '';
    if (img && await fileExists(img)) addRef(member.name || member.key, img);
    else if (member.name || member.key) missingCast.push(member);
  }

  if (root && (refs.length === 0 || missingCast.length > 0)) {
    const lookDir = path.join(root, '02-look');
    const lookPics = await walkLookPictures(lookDir, 2);
    for (const member of missingCast) {
      const target = String(member.name || member.key || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (!target) continue;
      const hit = lookPics.find((p) => path.basename(p, path.extname(p)).toLowerCase().replace(/[^a-z0-9]+/g, '').includes(target));
      if (hit) addRef(member.name || member.key, hit);
    }
    if (refs.length === 0) {
      const preferred = lookPics.filter((p) => /[/\\]characters[/\\]|cast|sheet|char|ref/i.test(p));
      for (const pic of (preferred.length ? preferred : lookPics).slice(0, 6)) {
        addRef(path.basename(pic, path.extname(pic)), pic);
      }
    }
  }
  return refs;
}

/** Detect H3-USED.md in the film or cut directories and collect any referenced H3 media filenames. */
export async function detectH3Usage(dirs = []) {
  let h3UsedNotice = false;
  const h3Files = new Set();
  const checked = new Set();
  for (const dir of dirs) {
    if (!dir) continue;
    const norm = path.resolve(dir);
    if (checked.has(norm)) continue;
    checked.add(norm);
    const mdPath = path.join(norm, 'H3-USED.md');
    if (!await fileExists(mdPath)) continue;
    h3UsedNotice = true;
    try {
      const text = await readFile(mdPath, 'utf8');
      const matches = text.match(/[A-Za-z0-9_.\-/\\]+\.(?:mp4|mov|webm|mkv|png|jpe?g|webp)/gi) || [];
      for (const m of matches) {
        h3Files.add(m);
        h3Files.add(path.basename(m));
      }
    } catch { /* notice flag still stands */ }
  }
  return { h3UsedNotice, h3Files };
}

/** Read generated audit sheet JPEGs as base64 payloads for MCP inline image responses. */
export async function readInlineAuditImages(sheets = [], wantInline = true) {
  if (!wantInline) return [];
  const out = [];
  for (const sheet of sheets || []) {
    if (!sheet?.file) continue;
    try {
      const buf = await readFile(sheet.file);
      out.push({ page: sheet.page, mimeType: 'image/jpeg', file: sheet.file, data: buf.toString('base64') });
    } catch { /* skip unreadable sheet */ }
  }
  return out;
}

/** Audit the open film's storyboard and generate paginated 4-column JPEG preview sheets (FFmpeg-only, zero GPU). */
export async function auditFilmBoard(root, args = {}, tools = {}) {
  if (!root) throw new Error('Open a film in Studio first.');
  const ffmpeg = tools.ffmpeg || await resolveFfmpeg();
  const fontFile = typeof tools.fontFile?.then === 'function' ? await tools.fontFile : tools.fontFile;
  const board = await readFilmBoard(root);
  const sceneFilter = args.scene !== undefined && args.scene !== '' ? String(args.scene) : '';
  const activeShots = (board.shots || []).filter((s) => s && s.mark !== 'CUT' && (!sceneFilter || String(s.scene) === sceneFilter));

  const missingFiles = new Set();
  const existingMap = new Map(); // full -> Set<raw>
  const existingAudioMap = new Map(); // full -> Set<raw>
  for (const shot of activeShots) {
    for (const raw of [shot.start, shot.picked]) {
      if (!raw || typeof raw !== 'string') continue;
      const full = resolveInRoot(root, raw);
      if (!full || !await fileExists(full)) {
        missingFiles.add(raw);
        if (full) missingFiles.add(full);
      } else {
        if (!existingMap.has(full)) existingMap.set(full, new Set());
        existingMap.get(full).add(raw);
      }
    }
    if (Array.isArray(shot.audio)) {
      for (const raw of shot.audio) {
        if (!raw || typeof raw !== 'string') continue;
        const full = resolveInRoot(root, raw);
        if (full && await fileExists(full)) {
          if (!existingAudioMap.has(full)) existingAudioMap.set(full, new Set());
          existingAudioMap.get(full).add(raw);
        }
      }
    }
  }

  const mediaDims = {};
  const existingPaths = [...existingMap.keys()];
  if (existingPaths.length) {
    const probed = await probeMediaDimensions(tools.ffprobe || ffmpeg, existingPaths).catch(() => ({}));
    for (const full of existingPaths) {
      const dims = probed?.[full];
      if (dims?.width > 0 && dims?.height > 0) {
        mediaDims[full] = dims;
        for (const raw of existingMap.get(full)) mediaDims[raw] = dims;
      }
    }
  }

  const audioDurations = {};
  const existingAudioPaths = [...existingAudioMap.keys()];
  if (existingAudioPaths.length) {
    let cursor = 0;
    const probeWorker = async () => {
      while (cursor < existingAudioPaths.length) {
        const full = existingAudioPaths[cursor];
        cursor += 1;
        const dur = await probeAudioSeconds(full, { ffprobe: tools.ffprobe, ffmpeg }).catch(() => 0);
        if (dur > 0) {
          audioDurations[full] = dur;
          for (const raw of existingAudioMap.get(full)) audioDurations[raw] = dur;
        }
      }
    };
    const workerCount = Math.min(4, existingAudioPaths.length);
    await Promise.all(Array.from({ length: workerCount }, probeWorker));
  }

  const castRefs = await collectCastRefs(root, board);
  const { h3UsedNotice, h3Files } = await detectH3Usage([root, path.join(root, '07-export')]);
  const audit = auditBoard(board, {
    scene: args.scene,
    filmRoot: root,
    mediaDims,
    missingFiles,
    audioDurations,
    h3UsedNotice,
    h3Files,
    castRefs,
  });

  const outputDir = path.join(root, '07-export', 'audit');
  const baseName = `${safeSlug(board.name || path.basename(root) || 'film')}-board`;

  const built = await buildAuditSheets(audit, {
    ffmpeg,
    outputDir,
    baseName,
    maxPerSheet: args.maxPerSheet,
    single: !!args.single,
    overwrite: !!args.overwrite,
    fontFile,
    castRefs,
  });

  let video = null;
  if (args.video !== false) {
    const audioTracks = await collectBoardAudioTracks(root, board, audit, args.audio || '', { ffprobe: tools.ffprobe, ffmpeg });
    video = await buildAuditVideo(audit, {
      ffmpeg,
      ffprobe: tools.ffprobe,
      outputDir,
      baseName,
      audioTracks,
      overwrite: !!args.overwrite,
      fontFile,
    });
    await updateAuditJsonSidecar(built.jsonFile, { video });
  }

  const wantInline = tools.includeInlineImages !== false && args.inlineImages !== false;
  const inlineImages = await readInlineAuditImages(built.sheets, wantInline);
  return {
    ...audit,
    ...built,
    ...(video ? { video } : {}),
    inlineImages,
    note: `${audit.statusPill} — ${built.sheets?.length || 0} preview sheet(s)${video ? ' + Video Audit MP4' : ''} in ${built.outputDir || outputDir}.`,
  };
}
