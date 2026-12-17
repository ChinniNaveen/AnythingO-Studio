// Wave 4 Flagship IPC & Agent Tool Handlers (Tracks 4A, 4B, 4C).
// Standalone modular builder covering:
//   4A: export_animatic, import_review
//   4B: list_brand_kits, save_brand_kit, delete_brand_kit, set_active_brand_kit, add_motion_preset, export_post_pack
//   4C: continuity_check, send_to_remake
//
// Packaging note: imports only already-packaged electron modules (`./safe-fs.mjs`, `./review-reel.mjs`,
// `./brand-store.mjs`, `./film-board.mjs`). Pure `src/` engines are injected via `engines` at Wave 4 wiring
// (remember to add `WAVE4_REQUIRED_PACKAGED_SRC` to `package.json` `build.files` when wiring `electron/main.cjs`).
import { copyFile, lstat, mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite, isInsideReal, isUncPath, resolveReal } from './safe-fs.mjs';
import { buildReviewReelHtml, diffReviewAgainstFilm, parseReviewJson, applyReviewToFilm } from './review-reel.mjs';
import { createBrandStore } from './brand-store.mjs';
import { mergeBoardNotes } from './film-board.mjs';

export const WAVE4_REQUIRED_PACKAGED_SRC = Object.freeze([
  'src/animatic.mjs',
  'src/brand-kit.mjs',
  'src/motion-presets.mjs',
  'src/continuity-matrix.mjs',
  'src/motion-short.mjs',
]);

export const WAVE4_TOOL_NAMES = Object.freeze([
  'export_animatic',
  'import_review',
  'list_brand_kits',
  'save_brand_kit',
  'delete_brand_kit',
  'set_active_brand_kit',
  'add_motion_preset',
  'export_post_pack',
  'continuity_check',
  'send_to_remake',
]);

const MAX_FRAME_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_FRAME_BYTES = 25 * 1024 * 1024;
const MAX_REVIEW_BYTES = 5 * 1024 * 1024;

const IMAGE_MIME = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
});

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/**
 * Verify a user/dialog-picked path is a local non-UNC path (including after resolving symlinks/junctions).
 */
export async function assertLocalDialogPath(rawPath, label = 'Path') {
  const value = String(rawPath ?? '').trim();
  if (!value) return '';
  if (value.includes('\0') || isUncPath(value)) {
    throw new Error(`${label} cannot be a network/UNC share path.`);
  }
  const resolved = path.resolve(value);
  const real = await resolveReal(resolved);
  if (isUncPath(real)) {
    throw new Error(`${label} cannot point to a network/UNC share path.`);
  }
  return resolved;
}

/**
 * Verify `rawPath` resolves inside at least one allowed workspace root (`isInsideReal(root, target)`).
 */
export async function assertPathInWorkspaceRoots(rawPath, allowedRoots = [], label = 'File') {
  const resolved = await assertLocalDialogPath(rawPath, label);
  if (!resolved) return '';
  for (const rootRaw of Array.isArray(allowedRoots) ? allowedRoots : []) {
    const root = String(rootRaw || '').trim();
    if (!root) continue;
    if (await isInsideReal(path.resolve(root), resolved, { allowEqual: true })) {
      return resolved;
    }
  }
  throw new Error(`${label} must stay inside the active project, film, or cuts folder.`);
}

function slugify(value, fallback = 'item') {
  const slug = String(value ?? '')
    .toLowerCase()
    .replace(/\.\./g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  return slug || fallback;
}

function assertLocalPath(rawPath, label = 'Path') {
  const value = String(rawPath ?? '').trim();
  if (!value || value.includes('\0')) throw new Error(`${label} is required.`);
  if (isUncPath(value)) throw new Error(`${label} cannot be a network/UNC share path.`);
  return path.resolve(value);
}

/**
 * Self-contained motion preset HTML validator matching `src/motion-short.mjs` `pageProblems()`.
 * Rejects empty pages, missing `<canvas>`, missing `seek`/`DUR`, or any network URL / network API.
 */
export function validateMotionPresetHtml(html) {
  const page = String(html ?? '');
  const problems = [];
  if (!page.trim()) return ['The motion preset has no HTML content.'];
  if (!/<canvas/i.test(page)) problems.push('The motion preset has no <canvas>.');
  if (!/\bseek\b/.test(page)) problems.push('The motion preset does not define window.seek(t).');
  if (!/\bDUR\b/.test(page)) problems.push('The motion preset does not define window.DUR.');
  const withoutNamespaces = page.replace(/https?:\/\/www\.w3\.org\/[^\s'"`)]*/g, '');
  if (/https?:\/\//i.test(withoutNamespaces) || /\b(fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|importScripts|import\s*\()/.test(page)) {
    problems.push('The motion preset uses the network; it must not.');
  }
  return problems;
}

async function readSafeImageDataUrl(filePath, filmRoot, budget) {
  const raw = String(filePath || '').trim();
  if (!raw || isUncPath(raw) || raw.includes('\0')) return '';
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(raw)) return raw;
  const resolved = path.isAbsolute(raw) ? path.resolve(raw) : (filmRoot ? path.resolve(filmRoot, raw) : '');
  if (!resolved || isUncPath(resolved)) return '';
  const ext = path.extname(resolved).toLowerCase();
  const mime = IMAGE_MIME[ext];
  if (!mime) return '';
  try {
    const info = await lstat(resolved);
    if (!info.isFile() || info.isSymbolicLink()) return '';
    if (info.size <= 0 || info.size > MAX_FRAME_BYTES || budget.used + info.size > MAX_TOTAL_FRAME_BYTES) return '';
    const buf = await readFile(resolved);
    budget.used += buf.length;
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

async function scanCastSheets(filmRoot) {
  if (!filmRoot || isUncPath(filmRoot)) return [];
  const castDir = path.join(path.resolve(filmRoot), '02-cast');
  try {
    const entries = await readdir(castDir, { withFileTypes: true });
    const found = [];
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
      if (!IMAGE_MIME[path.extname(entry.name).toLowerCase()]) continue;
      found.push(`02-cast/${entry.name}`);
    }
    return found.sort();
  } catch {
    return [];
  }
}

async function safeCopyIntoDir(srcRaw, destDir, preferredName = '') {
  const raw = String(srcRaw ?? '').trim();
  if (!raw) return null;
  if (isUncPath(raw) || raw.includes('\0')) throw new Error('Source file cannot be a network/UNC share path.');
  const resolved = path.resolve(raw);
  let info;
  try { info = await lstat(resolved); } catch { return { skipped: resolved, reason: 'File not found' }; }
  if (!info.isFile() || info.isSymbolicLink()) return { skipped: resolved, reason: 'Not a regular local file' };
  const ext = path.extname(resolved);
  const baseName = preferredName
    ? `${slugify(preferredName, 'asset')}${ext}`
    : path.basename(resolved).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  const destPath = path.join(destDir, baseName);
  if (path.resolve(destPath) !== resolved) {
    await copyFile(resolved, destPath);
  }
  return { file: destPath, name: baseName, bytes: info.size };
}

/**
 * Creates all Wave 4 IPC/MCP handlers backed by atomic `safe-fs` writes, `review-reel.mjs`,
 * `brand-store.mjs`, `film-board.mjs`, and injected pure `src/` engine functions.
 */
export function createWave4Tools({
  brandDir = '',
  brandStore: providedBrandStore = null,
  engines = {},
  writeBoardNotes = null,
} = {}) {
  const brandStore = providedBrandStore || (brandDir ? createBrandStore(brandDir) : null);
  const requireBrandStore = () => {
    if (!brandStore) throw new Error('Brand kit storage folder is not configured.');
    return brandStore;
  };
  const persistNotes = async (filmRoot, shotsPatch) => {
    if (!shotsPatch || !Object.keys(shotsPatch).length) return false;
    if (typeof writeBoardNotes === 'function') {
      await writeBoardNotes(filmRoot, { shots: shotsPatch });
      return true;
    }
    if (!filmRoot) return false;
    const safeRoot = assertLocalPath(filmRoot, 'Film folder');
    await mergeBoardNotes(safeRoot, { shots: shotsPatch });
    return true;
  };

  const handlers = {
    // ── Track 4A: Animatic & Client Review Reel ───────────────────────────────
    async export_animatic(args = {}) {
      const film = args.film && typeof args.film === 'object' ? args.film : {};
      const filmRoot = args.filmRoot || film.root || '';
      const scene = clean(args.scene);
      const kenBurns = args.kenBurns !== false;
      const embedFrames = args.embedFrames !== false;

      let destPath = '';
      if (args.outputPath) {
        destPath = assertLocalPath(args.outputPath, 'Output file');
      } else {
        const baseDir = args.outputDir
          ? assertLocalPath(args.outputDir, 'Output folder')
          : (filmRoot ? path.join(assertLocalPath(filmRoot, 'Film folder'), '07-export') : '');
        if (!baseDir) throw new Error('Choose an output folder or open a film before exporting a review reel.');
        const stem = slugify(args.title || film.name || 'film', 'film');
        const suffix = scene ? `-scene-${slugify(scene, '1')}` : '';
        destPath = path.join(baseDir, `${stem}${suffix}-review-reel.html`);
      }

      const timeline = typeof engines.buildAnimaticTimeline === 'function'
        ? engines.buildAnimaticTimeline(film, { scene, kenBurns })
        : null;

      const frames = {};
      let embeddedFrames = 0;
      if (embedFrames) {
        const budget = { used: 0 };
        const segments = timeline?.segments || [];
        const shotSources = segments.length
          ? segments.map((seg) => ({
            id: seg.shotId,
            num: seg.shotNumber,
            still: seg.stillPath || (seg.mediaKind === 'still' ? seg.mediaPath : ''),
          }))
          : (Array.isArray(film.shots) ? film.shots : []).map((shot, i) => ({
            id: clean(shot?.id || shot?.number || `shot-${i + 1}`),
            num: clean(shot?.number),
            still: clean(shot?.start || shot?.still || shot?.frame),
          }));

        for (const item of shotSources) {
          if (!item.still) continue;
          const dataUrl = await readSafeImageDataUrl(item.still, filmRoot, budget);
          if (dataUrl) {
            if (item.id) frames[item.id] = dataUrl;
            if (item.num && item.num !== item.id) frames[item.num] = dataUrl;
            embeddedFrames += 1;
          }
        }
      }

      const html = buildReviewReelHtml({
        film,
        timeline,
        frames,
        title: clean(args.title) || clean(film.name) || 'Client Review Reel',
      });

      await mkdir(path.dirname(destPath), { recursive: true });
      await atomicWrite(destPath, html, { backup: false });

      return {
        ok: true,
        file: destPath,
        folder: path.dirname(destPath),
        shotCount: timeline ? timeline.segments.length : (Array.isArray(film.shots) ? film.shots.length : 0),
        totalSeconds: timeline ? timeline.totalSeconds : 0,
        embeddedFrames,
        bytes: Buffer.byteLength(html, 'utf8'),
      };
    },

    async import_review(args = {}) {
      const film = args.film && typeof args.film === 'object' ? args.film : {};
      const filmRoot = args.filmRoot || film.root || '';
      const appendNotes = args.appendNotes !== false;
      const apply = args.apply !== false;
      const onlySelectedIds = Array.isArray(args.onlySelectedIds) ? args.onlySelectedIds : null;

      let rawReview = args.reviewJson;
      if (rawReview === undefined || rawReview === null) {
        const reviewPath = assertLocalPath(args.reviewPath, 'Review file');
        const info = await lstat(reviewPath);
        if (!info.isFile() || info.isSymbolicLink()) throw new Error('Choose a local .review.json file.');
        if (info.size > MAX_REVIEW_BYTES) throw new Error('That review file is larger than 5 MB.');
        rawReview = await readFile(reviewPath, 'utf8');
      }

      const parsed = parseReviewJson(rawReview);
      const diff = diffReviewAgainstFilm(film, parsed);
      const applied = applyReviewToFilm(film, parsed, { appendNotes, onlySelectedIds });
      const persisted = apply && applied.appliedCount > 0
        ? await persistNotes(filmRoot, applied.notesPatch)
        : false;

      return {
        ok: true,
        review: parsed,
        reviewer: diff.reviewer,
        matched: diff.matched,
        appliedCount: applied.appliedCount,
        notesPatch: applied.notesPatch,
        remakeList: applied.remakeList,
        unmatched: applied.unmatched,
        entries: diff.entries.map((e) => ({
          shotId: e.shotId,
          shotNumber: e.shotNumber,
          title: clean(e.shot?.title),
          currentMark: e.currentMark,
          nextMark: e.nextMark,
          status: e.reviewEntry.status,
          note: e.reviewEntry.note,
        })),
        persisted,
      };
    },

    // ── Track 4B: Brand Kits, Motion Presets & Post Pack ─────────────────────
    async list_brand_kits() {
      const state = await requireBrandStore().list();
      return { ok: true, ...state };
    },

    async save_brand_kit(args = {}) {
      const store = requireBrandStore();
      const payload = args.brand && typeof args.brand === 'object' ? { ...args.brand } : { ...args };
      delete payload.brand;
      const explicitId = clean(args.id || payload.id);
      const existing = explicitId ? await store.get(explicitId) : null;
      const saved = existing
        ? await store.update(explicitId, payload)
        : await store.create(payload);
      return { ok: true, ...saved };
    },

    async delete_brand_kit(args = {}) {
      const id = clean(args.id);
      if (!id) throw new Error('Choose a brand kit to delete.');
      const res = await requireBrandStore().remove(id);
      return { ok: true, ...res };
    },

    async set_active_brand_kit(args = {}) {
      const res = await requireBrandStore().setActive(clean(args.id));
      return { ok: true, ...res };
    },

    async add_motion_preset(args = {}) {
      const presetId = clean(args.presetId || 'hook-title');
      const format = args.format === 'vertical' || args.format === 'tall' ? 'vertical' : 'wide';
      const outputDir = assertLocalPath(args.outputDir, 'Motion output folder');

      let activeBrand = args.brand && typeof args.brand === 'object' ? args.brand : null;
      if (!activeBrand && brandStore) {
        activeBrand = args.brandId
          ? await brandStore.get(args.brandId)
          : await brandStore.getActive();
      }

      const size = typeof engines.presetCanvasSize === 'function'
        ? engines.presetCanvasSize(format)
        : (format === 'vertical' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 });

      const duration = Number.isFinite(Number(args.duration)) && Number(args.duration) > 0
        ? Math.max(0.5, Math.min(30, Number(args.duration)))
        : 3.5;

      let pageHtml = typeof args.html === 'string' && args.html.trim() ? args.html : '';
      if (!pageHtml) {
        if (typeof engines.buildMotionPresetHtml !== 'function') {
          throw new Error('Motion preset generator engine is not available.');
        }
        pageHtml = engines.buildMotionPresetHtml(presetId, {
          brand: activeBrand || {},
          format,
          duration,
          title: args.title,
          subtitle: args.subtitle,
          label: args.label,
          handle: args.handle,
          cta: args.cta,
          countFrom: args.countFrom,
          countTo: args.countTo,
        });
      }

      const checkFn = typeof engines.pageProblems === 'function' ? engines.pageProblems : validateMotionPresetHtml;
      const problems = checkFn(pageHtml);
      if (Array.isArray(problems) && problems.length > 0) {
        throw new Error(`Motion preset failed safety check: ${problems.join(' ')}`);
      }

      const fileStem = slugify(args.fileName || `${presetId}-${format}`, 'motion-preset');
      const destFile = path.join(outputDir, `${fileStem}.html`);
      await mkdir(outputDir, { recursive: true });
      await atomicWrite(destFile, pageHtml, { backup: false });

      return {
        ok: true,
        file: destFile,
        folder: outputDir,
        presetId,
        format,
        width: size.width,
        height: size.height,
        duration,
        brandId: activeBrand?.id || '',
        htmlBytes: Buffer.byteLength(pageHtml, 'utf8'),
      };
    },

    async export_post_pack(args = {}) {
      const outputDir = assertLocalPath(args.outputDir, 'Export folder');
      const rawPackName = args.packName || args.name || args.title || 'post-pack';
      const packSlug = slugify(rawPackName, 'post-pack');
      const packDir = path.join(outputDir, packSlug);
      await mkdir(packDir, { recursive: true });

      let activeBrand = args.brand && typeof args.brand === 'object' ? args.brand : null;
      if (!activeBrand && args.brandId && brandStore) {
        activeBrand = await brandStore.get(args.brandId);
      }
      if (!activeBrand && brandStore) {
        activeBrand = await brandStore.getActive();
      }

      const files = [];
      const skipped = [];
      for (const [srcPath, preferred] of [
        [args.videoPath, `${packSlug}-video`],
        [args.thumbnailPath, `${packSlug}-thumbnail`],
        [args.captionsSrtPath, `${packSlug}-captions`],
      ]) {
        const res = await safeCopyIntoDir(srcPath, packDir, preferred);
        if (!res) continue;
        if (res.skipped) skipped.push(res);
        else files.push(res);
      }

      const captionText = String(args.captionText ?? args.captionsText ?? '').trim();
      const hashtags = Array.isArray(args.hashtags)
        ? args.hashtags.map((h) => clean(h)).filter(Boolean)
        : [];
      if (captionText || hashtags.length) {
        const textBody = [captionText, hashtags.join(' ')].filter(Boolean).join('\n\n') + '\n';
        const captionFile = path.join(packDir, 'captions.txt');
        await atomicWrite(captionFile, textBody, { backup: false });
        files.push({ file: captionFile, name: 'captions.txt', bytes: Buffer.byteLength(textBody, 'utf8') });
      }

      const manifest = {
        version: 1,
        title: clean(args.title || args.packName || args.name) || 'Post Pack',
        description: clean(args.description),
        hashtags,
        brand: activeBrand ? { id: activeBrand.id, name: activeBrand.name, handle: activeBrand.handle || '' } : null,
        files: files.map((f) => ({ name: f.name, bytes: f.bytes })),
        exportedAt: new Date().toISOString(),
      };
      const manifestFile = path.join(packDir, 'post-pack.json');
      await atomicWrite(manifestFile, JSON.stringify(manifest, null, 2), { backup: false });

      return {
        ok: true,
        folder: packDir,
        manifestFile,
        files,
        skipped,
      };
    },

    // ── Track 4C: Continuity Matrix & Visual Drift Guard ─────────────────────
    async continuity_check(args = {}) {
      if (typeof engines.analyzeContinuityIssues !== 'function') {
        throw new Error('Continuity analyzer engine is not available.');
      }
      const film = args.film && typeof args.film === 'object' ? args.film : {};
      const filmRoot = args.filmRoot || film.root || '';
      const scannedSheets = Array.isArray(args.existingSheets)
        ? args.existingSheets
        : (filmRoot ? await scanCastSheets(filmRoot) : null);

      const filmDriftScores = {};
      for (const shot of Array.isArray(film.shots) ? film.shots : []) {
        if (!shot || typeof shot !== 'object') continue;
        const score = typeof shot.frameDrift?.score === 'number'
          ? shot.frameDrift.score
          : shot.frameDrift?.ssim;
        if (typeof score === 'number' && Number.isFinite(score)) {
          if (shot.id) filmDriftScores[String(shot.id)] = score;
          else if (shot.number) filmDriftScores[String(shot.number)] = score;
        }
      }

      const analysis = engines.analyzeContinuityIssues(film, {
        ssimByShot: { ...filmDriftScores, ...(args.ssimByShot || {}) },
        toneShiftsByShot: args.toneShiftsByShot || {},
        existingSheets: scannedSheets,
      });

      return {
        ok: true,
        ...analysis,
        scannedSheets: scannedSheets || [],
      };
    },

    async send_to_remake(args = {}) {
      const film = args.film && typeof args.film === 'object' ? args.film : {};
      const filmRoot = args.filmRoot || film.root || '';
      const actions = Array.isArray(args.actions) ? args.actions : [];
      const appendNotes = args.appendNotes !== false;

      const shotLookup = new Map();
      for (const shot of Array.isArray(film.shots) ? film.shots : []) {
        if (!shot || typeof shot !== 'object') continue;
        if (shot.id) shotLookup.set(clean(shot.id), shot);
        if (shot.number) shotLookup.set(clean(shot.number), shot);
      }

      const notesPatch = {};
      const variantActions = [];
      let updatedCount = 0;

      for (const act of actions) {
        if (!act || typeof act !== 'object') continue;
        if (act.action === 'make-variant-sheet') {
          variantActions.push({
            sceneId: clean(act.sceneId),
            character: clean(act.character),
            targetPath: clean(act.targetPath),
            reason: clean(act.reason),
          });
          continue;
        }
        const key = clean(act.shotId || act.shotNumber);
        if (!key) continue;
        const shot = shotLookup.get(key);
        const shotId = clean(shot?.id || key);
        const existingNote = clean(notesPatch[shotId]?.note ?? shot?.note);
        const reason = clean(act.reason) || 'Flagged by continuity check for re-make.';
        const note = appendNotes && existingNote
          ? (existingNote.includes(reason) ? existingNote : `${existingNote}\n${reason}`)
          : reason;
        if (!notesPatch[shotId]) updatedCount += 1;
        notesPatch[shotId] = { mark: 'REDO', note };
      }

      const persisted = updatedCount > 0 ? await persistNotes(filmRoot, notesPatch) : false;
      return {
        ok: true,
        updatedCount,
        notesPatch,
        variantActions,
        persisted,
      };
    },
  };

  return {
    ...handlers,
    async dispatch(name, args = {}) {
      const fn = handlers[String(name || '').trim()];
      if (typeof fn !== 'function') throw new Error(`Unknown Wave 4 tool "${name}".`);
      return fn(args);
    },
  };
}
