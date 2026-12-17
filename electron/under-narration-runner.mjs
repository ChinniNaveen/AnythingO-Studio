// Electron main runner for Phase 3 (Under-Narration Music Score Preset).
// Composes & validates an under-narration song.json using src/under-narration-score.mjs,
// routes FluidSynth working/temp stems into a configurable temp directory (<projectDir>/.tmp-music/<slug>
// or user-configured work drive — never a hardcoded drive path), runs studio.py validate + render,
// verifies report.json, cleans up temp stems on success, and auto-promotes
// out/master.wav -> music/master.wav and out/preview.mp3 -> music/preview.mp3.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, cp, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { songProblems } from '../src/music-notes.mjs';
import {
  PAD_STYLES,
  TOUCH_INSTRUMENT_IDS,
  UNDER_NARRATION_PRESET_IDS,
  checkMusicSkillReport,
  composeUnderNarrationSong,
  validateUnderNarrationSpec as validateUnderNarrationSpecPure,
} from '../src/under-narration-score.mjs';
import { ready, skillPaths, studioArgs } from './music-skill.mjs';
import { atomicWrite, isUncPath, safeFilename, safeRename } from './safe-fs.mjs';

const KEEP_OUTPUTS = ['master.wav', 'master.flac', 'preview.mp3', 'composition.mid', 'midi', 'stems', 'report.json'];
const DEFAULT_EXPRESSION_SCRIPT = fileURLToPath(new URL('./notes_expression.py', import.meta.url));

const exists = async (file) => {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
};

const tailOutput = (res, lines = 10) => `${res?.stderr || ''}\n${res?.stdout || ''}`
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean)
  .slice(-lines)
  .join(' | ')
  .slice(0, 700);

function timestampTag(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** Default fixed-argv child process runner (no shell; supports timeout). */
function defaultExec(file, args, { cwd, timeout = 30 * 60 * 1000, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd,
      env: env ? { ...process.env, ...env } : process.env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = timeout > 0
      ? setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
      }, timeout)
      : null;

    child.stdout?.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr?.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (timedOut) {
        resolve({ code: 124, stdout, stderr: `${stderr}\nProcess timed out after ${timeout} ms.`.trim() });
        return;
      }
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

const TRANSIENT_RENAME_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function renameDirWithRetry(src, dest, renameFn = rename, { retries = 5, baseDelayMs = 40 } = {}) {
  const attempts = Math.max(1, Number(retries) || 5);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await renameFn(src, dest);
      return;
    } catch (err) {
      if (!TRANSIENT_RENAME_CODES.has(err?.code) || attempt === attempts - 1) throw err;
      await sleep(Math.min(400, baseDelayMs * 2 ** attempt));
    }
  }
}

/**
 * Replaces an existing directory safely on Windows and across drives.
 * Handles cross-drive EXDEV for directories via recursive `cp()` into a sibling staging dir on the
 * destination volume, atomic same-volume rename, and `rm()` of the source directory (avoiding
 * `safeRename`'s single-file `copyFile()` EXDEV fallback, which fails on directories).
 */
export async function replaceDir(src, dest, { ops = {} } = {}) {
  const fsOps = { rename, cp, rm, mkdir, stat, ...ops };
  const bak = `${dest}.old-${randomUUID().slice(0, 8)}`;
  const destExists = await fsOps.stat(dest).then(() => true, () => false);
  let hadDest = false;
  if (destExists) {
    await renameDirWithRetry(dest, bak, fsOps.rename);
    hadDest = true;
  }
  try {
    try {
      await renameDirWithRetry(src, dest, fsOps.rename);
    } catch (err) {
      if (err?.code !== 'EXDEV') throw err;
      await fsOps.mkdir(path.dirname(dest), { recursive: true });
      const staging = `${dest}.exdev-${randomUUID().slice(0, 8)}`;
      try {
        await fsOps.cp(src, staging, { recursive: true });
        await renameDirWithRetry(staging, dest, fsOps.rename);
      } catch (copyErr) {
        await fsOps.rm(staging, { recursive: true, force: true }).catch(() => {});
        throw copyErr;
      }
      await fsOps.rm(src, { recursive: true, force: true }).catch(() => {});
    }
  } catch (err) {
    if (hadDest) await renameDirWithRetry(bak, dest, fsOps.rename).catch(() => {});
    throw err;
  }
  if (hadDest) await fsOps.rm(bak, { recursive: true, force: true }).catch(() => {});
}

/** Copies a file atomically via a sibling temp file + safeRename so readers never observe partial audio. */
async function atomicCopyFile(src, dest) {
  await mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await copyFile(src, tmp);
    await safeRename(tmp, dest);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

function assertSafeAbsPath(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} is required.`);
  }
  if (isUncPath(value)) {
    throw new Error(`${label} cannot be a network/UNC path.`);
  }
  if (!path.isAbsolute(value)) {
    throw new Error(`${label} must be an absolute path.`);
  }
  return path.resolve(value);
}

const normPath = (p, platform = process.platform) => {
  const resolved = path.resolve(String(p));
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
};

/** True when `ancestor` is identical to `target` or contains `target`. */
function isSameOrAncestor(ancestor, target, platform = process.platform) {
  const a = normPath(ancestor, platform);
  const t = normPath(target, platform);
  const rel = path.relative(a, t);
  if (rel === '') return true;
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || rel.startsWith('../')) return false;
  if (path.isAbsolute(rel)) return false;
  if (platform === 'win32' && /^[a-z]:/i.test(rel)) return false;
  return true;
}

/**
 * Guards recursive `rm(tempDir)` against deleting a drive/filesystem root, user home, OS tmpdir root,
 * `projectDir`, `musicDir`, `outDir`, or any ancestor of protected project directories.
 */
export function assertSafeTempDir(tempDir, {
  protectedPaths = [],
  disallowInside = [],
  platform = process.platform,
} = {}) {
  const absTemp = assertSafeAbsPath(tempDir, 'tempDir');
  const parsed = path.parse(absTemp);
  if (normPath(parsed.root, platform) === normPath(absTemp, platform)) {
    throw new Error(`Unsafe tempDir "${absTemp}": refusing to use a drive or filesystem root as tempDir.`);
  }
  for (const [label, sysDir] of [['home directory', homedir()], ['system temp root', tmpdir()]]) {
    if (sysDir && normPath(absTemp, platform) === normPath(sysDir, platform)) {
      throw new Error(`Unsafe tempDir "${absTemp}": refusing to use the ${label} directly as tempDir.`);
    }
  }
  for (const target of protectedPaths.filter(Boolean)) {
    const absTarget = path.resolve(String(target));
    if (isSameOrAncestor(absTemp, absTarget, platform)) {
      throw new Error(`Unsafe tempDir "${absTemp}": tempDir cannot equal or contain protected path "${absTarget}".`);
    }
  }
  for (const container of disallowInside.filter(Boolean)) {
    const absContainer = path.resolve(String(container));
    if (isSameOrAncestor(absContainer, absTemp, platform)) {
      throw new Error(`Unsafe tempDir "${absTemp}": tempDir cannot reside inside "${absContainer}".`);
    }
  }
  return absTemp;
}

/**
 * Resolves the configurable FluidSynth temp working folder for a piece.
 * Priority: explicit `tempDir` -> `<tempRoot|workDrive>/.tmp-music/<slug>` -> `<projectDir>/.tmp-music/<slug>`.
 * Rejects drive roots, projectDir, musicDir, or ancestors of protected paths.
 * Never uses any hardcoded drive path.
 */
export function resolveUnderNarrationTempDir({
  projectDir,
  musicDir = '',
  slug = 'score',
  tempDir = '',
  tempRoot = '',
  workDrive = '',
} = {}) {
  const cleanSlug = safeFilename(String(slug || 'score').replace(/\s+/g, '-'), 'score', 60);
  const protectedPaths = [projectDir, musicDir].filter(Boolean);
  const disallowInside = musicDir ? [musicDir] : (projectDir ? [path.join(path.resolve(projectDir), 'music')] : []);
  if (tempDir) {
    return assertSafeTempDir(tempDir, { protectedPaths, disallowInside });
  }
  const baseRoot = tempRoot || workDrive;
  if (baseRoot) {
    const absRoot = assertSafeAbsPath(baseRoot, 'tempRoot');
    const resolved = path.join(absRoot, '.tmp-music', cleanSlug);
    return assertSafeTempDir(resolved, { protectedPaths, disallowInside });
  }
  const absProject = assertSafeAbsPath(projectDir, 'projectDir');
  const resolved = path.join(absProject, '.tmp-music', cleanSlug);
  return assertSafeTempDir(resolved, { protectedPaths, disallowInside });
}

/**
 * Resolves music-skill executable/script/config paths from either Studio's `skillBase`
 * (using electron/music-skill.mjs `skillPaths` + pinned manifest check) or an explicit `runtime` object.
 */
export async function resolveMusicSkillRuntime(opts = {}) {
  const platform = opts.platform || process.platform;
  const customRuntime = opts.runtime || opts.toolPaths?.musicRuntime || opts.toolPaths?.musicSkillRuntime || null;
  if (customRuntime && typeof customRuntime === 'object') {
    const python = assertSafeAbsPath(customRuntime.python, 'runtime.python');
    const studioScript = assertSafeAbsPath(customRuntime.studioScript, 'runtime.studioScript');
    const config = assertSafeAbsPath(customRuntime.config, 'runtime.config');
    const skillDir = customRuntime.skillDir
      ? assertSafeAbsPath(customRuntime.skillDir, 'runtime.skillDir')
      : path.resolve(path.dirname(studioScript), '..');
    return {
      mode: 'custom',
      python,
      config,
      skillDir,
      studioArgs: ['-B', '-E', '-s', studioScript],
    };
  }
  const skillBase = opts.skillBase || opts.toolPaths?.musicSkillBase || opts.toolPaths?.musicSkill || '';
  if (!skillBase) {
    throw new Error('Provide either "skillBase" (Studio music-skill folder) or "runtime" ({ python, studioScript, config }).');
  }
  const base = assertSafeAbsPath(skillBase, 'skillBase');
  const paths = opts.verifyManifest === false
    ? skillPaths(base, platform)
    : await ready(base, { platform, manifest: opts.manifest });
  return {
    mode: 'studio',
    python: paths.python,
    config: paths.config,
    skillDir: paths.skill,
    studioArgs: studioArgs(paths),
  };
}

/** Loads timings data either from an in-memory object/array or from disk (`timingsPath` or `<projectDir>/voice/timings.json`). */
async function loadTimings({ timings = null, timingsPath = '', projectDir = '' } = {}) {
  if (timings) return { timings, source: 'inline' };
  const candidate = timingsPath
    ? assertSafeAbsPath(timingsPath, 'timingsPath')
    : (projectDir ? path.join(assertSafeAbsPath(projectDir, 'projectDir'), 'voice', 'timings.json') : '');
  if (!candidate) {
    throw new Error('Provide either "timings", "timingsPath", or "projectDir" containing voice/timings.json.');
  }
  let raw;
  try {
    raw = await readFile(candidate, 'utf8');
  } catch (err) {
    throw new Error(`Could not read narration timings at ${candidate}: ${err.message}`);
  }
  try {
    return { timings: JSON.parse(raw), source: candidate };
  } catch (err) {
    throw new Error(`Invalid JSON in timings file ${candidate}: ${err.message}`);
  }
}

/**
 * Validates an under-narration score spec (async wrapper that can also load `timingsPath` from disk).
 * Returns `{ valid, errors, warnings, normalized, songProblems }`.
 */
export async function validateUnderNarrationSpec(spec, opts = {}) {
  let timings = opts.timings || null;
  if (!timings && (opts.timingsPath || opts.projectDir)) {
    const loaded = await loadTimings(opts);
    timings = loaded.timings;
  }
  const result = validateUnderNarrationSpecPure(spec, { timings });
  if (!result.valid || !timings) {
    return { ...result, songProblems: [] };
  }
  const composed = composeUnderNarrationSong(result.normalized, timings, opts);
  const problems = songProblems(composed.song);
  return {
    ...result,
    valid: result.valid && problems.length === 0,
    errors: [...result.errors, ...problems],
    songProblems: problems,
    durationSeconds: composed.plan.total,
    logoSeconds: composed.plan.logo,
    pauseGapCount: composed.pauseGaps.length,
    rangeAdjustments: composed.rangeAdjustments,
  };
}

function extractSpecFromOpts(opts = {}) {
  if (opts.spec && typeof opts.spec === 'object') {
    return {
      ...(opts.preset ? { preset: opts.preset } : {}),
      ...opts.spec,
    };
  }
  const extracted = {};
  for (const key of ['title', 'preset', 'seed', 'bpm', 'touch', 'touch2', 'pad', 'logoChord', 'logo_chord', 'droneAll', 'drone_all', 'scale', 'motif', 'brief', 'cues']) {
    if (opts[key] !== undefined) extracted[key] = opts[key];
  }
  if (!extracted.preset && !extracted.cues) {
    extracted.preset = 'science-wonder';
  }
  return extracted;
}

/**
 * End-to-end under-narration score builder:
 * 1. Loads timings.json, validates spec, composes music-production/v1 song.json (with MIDI range auto-octave guard).
 * 2. Writes <musicDir>/song.json. (Stops early and returns when `dryRun: true`.)
 * 3. Runs `studio.py validate` and optionally `notes_expression.py`.
 * 4. Runs `studio.py render` using configurable temp folder (`<projectDir>/.tmp-music/<slug>` or `tempRoot`/`workDrive`).
 * 5. Moves rendered artifacts to `<musicDir>/out/` (archiving previous `out/` as `out-prev-<ts>` when present).
 * 6. Validates `report.json` (zero failed checks, loudness/TP sanity).
 * 7. On success: auto-promotes `out/master.wav` -> `music/master.wav` and `out/preview.mp3` -> `music/preview.mp3`,
 *    writes `score-meta.json`, and cleans up the temp stem directory.
 */
export async function buildUnderNarrationScore(opts = {}) {
  const projectDir = assertSafeAbsPath(opts.projectDir, 'projectDir');
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
  const exec = typeof opts.exec === 'function' ? opts.exec : defaultExec;

  onProgress({ step: 'load', text: 'Loading narration timings and validating cue spec...' });
  const { timings, source: timingsSource } = await loadTimings({
    timings: opts.timings,
    timingsPath: opts.timingsPath,
    projectDir,
  });

  const specInput = extractSpecFromOpts(opts);
  const validation = validateUnderNarrationSpecPure(specInput, { timings });
  if (!validation.valid) {
    throw new Error(`Under-narration score spec is invalid: ${validation.errors.join(' ')}`);
  }

  onProgress({ step: 'compose', text: 'Composing under-narration score aligned to narration pauses...' });
  const composed = composeUnderNarrationSong(validation.normalized, timings, {
    leadSeconds: opts.leadSeconds,
    outroHoldSeconds: opts.outroHoldSeconds,
    logoOffsetSeconds: opts.logoOffsetSeconds,
    tailSeconds: opts.tailSeconds,
  });
  const schemaProblems = songProblems(composed.song);
  if (schemaProblems.length) {
    throw new Error(`Generated song.json failed schema check: ${schemaProblems.join(' ')}`);
  }

  const slug = safeFilename(
    String(opts.slug || timings?.short || composed.spec.title || path.basename(projectDir)).replace(/\s+/g, '-'),
    'score',
    60,
  );
  const musicDir = opts.musicDir
    ? assertSafeAbsPath(opts.musicDir, 'musicDir')
    : path.join(projectDir, 'music');
  const outDir = path.join(musicDir, 'out');
  const tempDir = resolveUnderNarrationTempDir({
    projectDir,
    musicDir,
    slug,
    tempDir: opts.tempDir,
    tempRoot: opts.tempRoot,
    workDrive: opts.workDrive,
  });
  const timingsDir = timingsSource !== 'inline' ? path.dirname(timingsSource) : '';
  const protectedTempTargets = [projectDir, musicDir, outDir, timingsDir].filter(Boolean);
  assertSafeTempDir(tempDir, { protectedPaths: protectedTempTargets, disallowInside: [musicDir] });
  const cacheDir = path.join(tempDir, 'cache');

  await mkdir(musicDir, { recursive: true });
  const songPath = path.join(musicDir, 'song.json');
  await atomicWrite(songPath, JSON.stringify(composed.song, null, 1));

  const metaPath = path.join(musicDir, 'score-meta.json');
  const baseResult = {
    ok: true,
    dryRun: !!opts.dryRun,
    slug,
    title: composed.spec.title,
    preset: composed.spec.preset || '',
    timingsSource,
    musicDir,
    outDir,
    tempDir,
    songPath,
    metaPath,
    durationSeconds: composed.plan.total,
    logoSeconds: composed.plan.logo,
    cues: composed.plan.cues,
    pauseGaps: composed.pauseGaps,
    rangeAdjustments: composed.rangeAdjustments,
  };

  if (opts.dryRun) {
    await atomicWrite(metaPath, JSON.stringify({ ...baseResult, at: new Date().toISOString() }, null, 2));
    onProgress({ step: 'done', text: `Validated and wrote ${songPath} (dry run).` });
    return {
      ...baseResult,
      tempCleaned: false,
      promoted: null,
      report: null,
    };
  }

  const runtime = await resolveMusicSkillRuntime(opts);

  onProgress({ step: 'validate', text: 'Validating song.json with music-skill (studio.py validate)...' });
  const validated = await exec(runtime.python, [...runtime.studioArgs, 'validate', songPath], {
    cwd: musicDir,
    timeout: opts.validateTimeoutMs || 5 * 60 * 1000,
  });
  if (validated.code !== 0) {
    throw new Error(`music-skill validate failed (exit ${validated.code}): ${tailOutput(validated, 12)}`);
  }

  const expressionScript = opts.expressionScript
    || (opts.applyExpression === true ? DEFAULT_EXPRESSION_SCRIPT : '');
  if (expressionScript && await exists(expressionScript)) {
    onProgress({ step: 'expression', text: 'Applying player-like timing and dynamics (musiclib.expression)...' });
    const writtenPath = path.join(musicDir, 'song.written.json');
    const playedPath = path.join(musicDir, 'song.played.json');
    await atomicWrite(writtenPath, JSON.stringify(composed.song, null, 1));
    const shaped = await exec(runtime.python, [
      '-B', '-E', '-s', expressionScript,
      '--skill', runtime.skillDir,
      '--input', writtenPath,
      '--output', playedPath,
      '--seed', String(composed.spec.seed),
    ], { cwd: musicDir, timeout: 5 * 60 * 1000 });
    const rechecked = shaped.code === 0
      ? await exec(runtime.python, [...runtime.studioArgs, 'validate', playedPath], { cwd: musicDir, timeout: 5 * 60 * 1000 })
      : { code: 1 };
    if (shaped.code === 0 && rechecked.code === 0) {
      await safeRename(playedPath, songPath);
    } else {
      await rm(playedPath, { force: true }).catch(() => {});
      await rm(writtenPath, { force: true }).catch(() => {});
    }
  }

  // Prepare clean temp directory on the configured project or work-drive folder.
  assertSafeTempDir(tempDir, {
    protectedPaths: [...protectedTempTargets, runtime.skillDir].filter(Boolean),
    disallowInside: [musicDir],
  });
  await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  await mkdir(cacheDir, { recursive: true });

  onProgress({ step: 'render', text: `Rendering audio stems on CPU (FluidSynth -> ${tempDir})...` });
  const rendered = await exec(runtime.python, [
    ...runtime.studioArgs,
    'render',
    songPath,
    '--config', runtime.config,
    '--output', tempDir,
    '--cache', cacheDir,
  ], {
    cwd: musicDir,
    timeout: opts.renderTimeoutMs || 60 * 60 * 1000,
  });
  if (rendered.code !== 0) {
    throw new Error(`music-skill render failed (exit ${rendered.code}); working files kept in ${tempDir}: ${tailOutput(rendered, 10)}`);
  }

  // Archive any previous out/ directory non-destructively before moving fresh outputs in.
  if (opts.archivePrevious !== false && await exists(outDir)) {
    let archived = path.join(musicDir, `out-prev-${timestampTag()}`);
    if (await exists(archived)) archived = `${archived}-${randomUUID().slice(0, 6)}`;
    await safeRename(outDir, archived);
  }
  await mkdir(outDir, { recursive: true });

  for (const name of KEEP_OUTPUTS) {
    const src = path.join(tempDir, name);
    const dest = path.join(outDir, name);
    const info = await stat(src).catch(() => null);
    if (!info) continue;
    if (info.isDirectory()) await replaceDir(src, dest);
    else await safeRename(src, dest);
  }

  const reportPath = path.join(outDir, 'report.json');
  let rawReport = null;
  try {
    rawReport = JSON.parse(await readFile(reportPath, 'utf8'));
  } catch (err) {
    throw Object.assign(
      new Error(`music-skill finished without a readable report.json at ${reportPath}: ${err.message}`),
      { outDir, tempDir },
    );
  }

  onProgress({ step: 'verify', text: 'Checking report.json loudness, true peak, and technical checks...' });
  const reportCheck = checkMusicSkillReport(rawReport, {
    expectedDurationSeconds: composed.plan.total,
    ...(opts.reportChecks || {}),
  });

  if (!reportCheck.ok) {
    throw Object.assign(
      new Error(`Under-narration score failed report.json QA: ${reportCheck.errors.join(' ')}`),
      { reportCheck, rawReport, outDir, tempDir, reportPath },
    );
  }

  const outMasterPath = path.join(outDir, 'master.wav');
  const outPreviewPath = path.join(outDir, 'preview.mp3');
  if (!await exists(outMasterPath)) {
    throw Object.assign(
      new Error(`music-skill report passed, but ${outMasterPath} is missing and cannot be promoted.`),
      { outDir, tempDir, reportCheck },
    );
  }

  // Auto-promote out/master.wav -> music/master.wav and out/preview.mp3 -> music/preview.mp3.
  onProgress({ step: 'promote', text: 'Promoting master.wav and preview.mp3 into music/...' });
  const masterPath = path.join(musicDir, 'master.wav');
  const previewPath = path.join(musicDir, 'preview.mp3');
  await atomicCopyFile(outMasterPath, masterPath);
  let promotedPreview = '';
  if (await exists(outPreviewPath)) {
    await atomicCopyFile(outPreviewPath, previewPath);
    promotedPreview = previewPath;
  }

  // Clean up FluidSynth working/temp stems on success unless explicitly kept.
  let tempCleaned = false;
  if (!opts.keepTemp) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    tempCleaned = !(await exists(tempDir));
  }

  const finalResult = {
    ...baseResult,
    tempCleaned,
    outMasterPath,
    outPreviewPath: promotedPreview ? outPreviewPath : '',
    reportPath,
    masterPath,
    previewPath: promotedPreview,
    promoted: {
      master: masterPath,
      preview: promotedPreview,
    },
    report: reportCheck,
    rawReport,
  };

  await atomicWrite(metaPath, JSON.stringify({
    slug,
    title: composed.spec.title,
    preset: composed.spec.preset || '',
    durationSeconds: composed.plan.total,
    logoSeconds: composed.plan.logo,
    masterPath,
    previewPath: promotedPreview,
    reportPath,
    metrics: reportCheck.metrics,
    rangeAdjustments: composed.rangeAdjustments,
    cues: composed.plan.cues.map(({ parsedFlags: _pf, ...rest }) => rest),
    at: new Date().toISOString(),
  }, null, 2));

  onProgress({
    step: 'done',
    text: `Under-narration score ready: ${path.basename(masterPath)} (${reportCheck.metrics?.integratedLufs ?? '?'} LUFS, TP ${reportCheck.metrics?.truePeakDbtp ?? '?'} dBTP).`,
  });

  return finalResult;
}

/** MCP tool descriptor for `music_under_narration_build` (ready for agent-plugin/server/tools.mjs & agent-bridge). */
export const MCP_TOOL_MUSIC_UNDER_NARRATION_BUILD = Object.freeze({
  name: 'music_under_narration_build',
  description: 'Compose, validate, render (CPU/FluidSynth via music-skill), QA-check, and auto-promote an under-narration orchestral score aligned to voice/timings.json. Cues start 0.275 s before each sentence, melodic touches land only in pauses and the logo build, out-of-range notes (such as vibraphone > MIDI 89) auto-octave cleanly, FluidSynth temp stems route to the configured project/work temp folder and clean up on success, and out/master.wav + out/preview.mp3 auto-promote into music/.',
  inputSchema: {
    type: 'object',
    properties: {
      projectDir: {
        type: 'string',
        description: 'Absolute path to the Short or Film project folder (defaults to the open project when omitted in Studio).',
      },
      slug: {
        type: 'string',
        description: 'Optional piece slug for the temp working folder name.',
      },
      timingsPath: {
        type: 'string',
        description: 'Optional absolute path to timings.json (defaults to <projectDir>/voice/timings.json).',
      },
      preset: {
        type: 'string',
        enum: [...UNDER_NARRATION_PRESET_IDS],
        description: `Under-narration score preset: ${UNDER_NARRATION_PRESET_IDS.join(', ')}.`,
      },
      title: {
        type: 'string',
        description: 'Piece title written into song.json.',
      },
      bpm: {
        type: 'number',
        minimum: 40,
        maximum: 200,
        description: 'Base tempo in BPM (40 to 200).',
      },
      touch: {
        type: 'string',
        enum: [...TOUCH_INSTRUMENT_IDS],
        description: 'Primary melodic touch instrument played in pauses between spoken lines.',
      },
      touch2: {
        type: 'string',
        enum: ['', ...TOUCH_INSTRUMENT_IDS],
        description: 'Optional secondary touch instrument (auto-clamped to its MIDI range, e.g. vibes <= 89).',
      },
      pad: {
        type: 'string',
        enum: [...PAD_STYLES],
        description: 'Held bed style under narration: strings or soft (low piano + cellos).',
      },
      logoChord: {
        type: 'string',
        description: 'Chord symbol for the logo/CTA ending build (e.g. Dadd9, Cadd9, Gadd9).',
      },
      seed: {
        type: 'integer',
        minimum: 0,
        description: 'Deterministic seed integer.',
      },
      brief: {
        type: 'string',
        description: 'Short musical description recorded in song.json.',
      },
      cues: {
        type: 'array',
        description: 'Optional per-sentence cues overriding the preset arc: [{ line, label, chord, intensity, flags }].',
        items: {
          type: 'object',
          properties: {
            line: { type: 'integer', minimum: 1 },
            label: { type: 'string' },
            chord: { type: 'string' },
            intensity: { type: 'number', minimum: 0, maximum: 1 },
            flags: { type: 'string', description: 'Space-separated flags: pulse=heart|low|pizz|tick, hush, swell, choir, airy, drone, bubbles, silent, horn.' },
          },
          required: ['line', 'chord', 'intensity'],
        },
      },
      tempRoot: {
        type: 'string',
        description: 'Optional work drive / base temp directory for FluidSynth temp stems (defaults to <projectDir>/.tmp-music/<slug>).',
      },
      dryRun: {
        type: 'boolean',
        description: 'When true, validates and writes song.json without running FluidSynth render.',
      },
    },
  },
});

/**
 * Factory creating the agent-bridge / Electron main handler for `music_under_narration_build`.
 * `deps` supplies Studio runtime context: `{ getProjectDir, getSkillBase, getRuntime, getTempRoot, exec, onProgress }`.
 */
export function createMusicUnderNarrationToolHandler(deps = {}) {
  return {
    tool: MCP_TOOL_MUSIC_UNDER_NARRATION_BUILD,
    name: MCP_TOOL_MUSIC_UNDER_NARRATION_BUILD.name,
    async handle(args = {}) {
      const projectDir = args.projectDir || (typeof deps.getProjectDir === 'function' ? await deps.getProjectDir() : deps.projectDir);
      if (!projectDir) {
        throw new Error('Open a film/short project in Studio or provide "projectDir".');
      }
      const skillBase = typeof deps.getSkillBase === 'function' ? await deps.getSkillBase() : deps.skillBase;
      const runtime = typeof deps.getRuntime === 'function' ? await deps.getRuntime() : deps.runtime;
      const toolPaths = typeof deps.getToolPaths === 'function' ? await deps.getToolPaths() : deps.toolPaths;
      const defaultTempRoot = typeof deps.getTempRoot === 'function' ? await deps.getTempRoot() : deps.tempRoot;

      const safeArgs = {};
      for (const key of ['slug', 'timingsPath', 'preset', 'title', 'bpm', 'touch', 'touch2', 'pad', 'logoChord', 'seed', 'brief', 'cues', 'dryRun']) {
        if (args[key] !== undefined) safeArgs[key] = args[key];
      }

      const result = await buildUnderNarrationScore({
        ...safeArgs,
        projectDir,
        skillBase,
        runtime,
        toolPaths,
        tempRoot: args.tempRoot || defaultTempRoot || '',
        exec: deps.exec,
        onProgress: deps.onProgress,
        verifyManifest: deps.verifyManifest,
        manifest: deps.manifest,
      });

      return {
        ok: result.ok,
        dryRun: result.dryRun,
        slug: result.slug,
        title: result.title,
        preset: result.preset,
        songPath: result.songPath,
        masterPath: result.masterPath || '',
        previewPath: result.previewPath || '',
        reportPath: result.reportPath || '',
        tempDir: result.tempDir,
        tempCleaned: result.tempCleaned,
        durationSeconds: result.durationSeconds,
        logoSeconds: result.logoSeconds,
        cueCount: result.cues.length,
        pauseGapCount: result.pauseGaps.length,
        rangeAdjustments: result.rangeAdjustments,
        report: result.report,
      };
    },
  };
}
