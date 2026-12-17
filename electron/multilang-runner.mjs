// Phase 1: Electron Main Multi-Language Audio Track Runner.
// Executes Route-A Maya 2 -> Chatterbox VC -> GPU FP16 Wav2Vec2 alignment inside a single-GPU mutex queue,
// isolates HF_HOME (Maya/mimi cache) from aligner model directories, mixes with shared music master.wav using
// two-pass -14 LUFS loudnorm with exact video duration parity, and exports YouTube Languages deliverables.
// ZERO hardcoded personal or drive-letter paths: every binary and model path is resolved via tool-paths / settings.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LANG_CODE_RE,
  MULTILANG_DEFAULTS,
  assertValidLanguageCode,
  buildDuckedMixFilterComplex,
  buildLanguagesMarkdown,
  buildLoudnormApplyFilter,
  buildLoudnormMeasureFilter,
  buildPostMarkdown,
  buildRouteAPlan,
  buildSrt,
  computeEnglishWindows,
  evaluateLineAlignment,
  extractEnglishSpans,
  normalizeTranslatedLines,
  pickBestTake,
  resolveLanguageMeta,
  syncMultilangLines,
  verifyMultilangTrack,
} from '../src/multilang-sync.mjs';
import { atomicWrite, safeRename } from './safe-fs.mjs';

const require = createRequire(import.meta.url);
const { createLimiter } = require('./limiter.cjs');
const toolPathsApi = require('./tool-paths.cjs');

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultGpuLimiter = createLimiter(1);

async function isFile(candidate) {
  if (!candidate) return false;
  try {
    return (await stat(candidate)).isFile();
  } catch {
    return false;
  }
}

async function isDir(candidate) {
  if (!candidate) return false;
  try {
    return (await stat(candidate)).isDirectory();
  } catch {
    return false;
  }
}

function runExec(program, args, { env = process.env, cwd = undefined, timeout = 30 * 60 * 1000, maxBuffer = 64 * 1024 * 1024, signal } = {}) {
  return new Promise((resolve, reject) => {
    execFile(program, args, { windowsHide: true, env, cwd, timeout, maxBuffer, signal }, (error, stdout, stderr) => {
      if (error) {
        const tail = String(stderr || error.message || '').trim().split(/\r?\n/).slice(-5).join(' ');
        reject(Object.assign(
          new Error(tail || `Failed running ${path.basename(String(program))}`),
          { code: error.code, stderr: String(stderr || ''), stdout: String(stdout || '') },
        ));
      } else {
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      }
    });
  });
}

async function resolveToolBinary(kind) {
  const exe = process.platform === 'win32' ? `${kind}.exe` : kind;
  const staticPkg = kind === 'ffmpeg' ? 'ffmpeg-static' : 'ffprobe-static';
  const staticSubpath = kind === 'ffmpeg'
    ? path.join('ffmpeg-static', exe)
    : path.join('ffprobe-static', 'bin', process.platform, process.arch, exe);

  const candidates = [];
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'tools', exe));
    candidates.push(path.join(process.resourcesPath, 'media-runtime', 'node_modules', staticSubpath));
  }
  candidates.push(path.join(REPO_ROOT, '.tools', 'media-runtime', 'node_modules', staticSubpath));
  candidates.push(path.join(REPO_ROOT, 'node_modules', staticSubpath));

  for (const candidate of candidates) {
    if (await isFile(candidate)) return candidate;
  }

  try {
    const mod = await import(staticPkg);
    const resolved = kind === 'ffmpeg' ? mod?.default : (mod?.default?.path || mod?.path);
    if (await isFile(resolved)) return resolved;
  } catch {
    // Fall back to executable on PATH.
  }

  return kind;
}

/**
 * Resolve an FFmpeg binary path (or pass through a custom path / async runner function).
 */
export async function resolveFfmpeg(customFfmpeg) {
  if (typeof customFfmpeg === 'function') return customFfmpeg;
  if (typeof customFfmpeg === 'string' && customFfmpeg.trim()) return customFfmpeg.trim();
  return resolveToolBinary('ffmpeg');
}

function makeFfmpegRunner(ffmpeg) {
  if (typeof ffmpeg === 'function') {
    return async (args, opts = {}) => {
      const res = await ffmpeg(args, opts);
      if (typeof res === 'string') return { stdout: '', stderr: res };
      return { stdout: String(res?.stdout ?? ''), stderr: String(res?.stderr ?? '') };
    };
  }
  return async (args, opts = {}) => runExec(ffmpeg, args, opts);
}

/**
 * Default single-GPU mutex wrapper (1 heavy GPU job at a time).
 * Callers in Electron main should pass Studio's shared `onGpu` queue so voice, music, and video never collide.
 */
export async function withDefaultGpuMutex(work) {
  const release = await defaultGpuLimiter.turn();
  try {
    return await work();
  } finally {
    release();
  }
}

const samePathNormalized = (a, b) => {
  if (!a || !b) return false;
  const pa = path.resolve(String(a));
  const pb = path.resolve(String(b));
  return process.platform === 'win32' ? pa.toLowerCase() === pb.toLowerCase() : pa === pb;
};

const defaultListDirs = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
};

/**
 * Resolve all configurable multi-language tool & model paths via Studio's tool-paths discovery + explicit settings.
 * Zero hardcoded personal drive letters.
 */
export function resolveMultilangToolPaths({
  toolPaths = {},
  settings = {},
  chosen = {},
  roots = null,
  exists = existsSync,
  list = defaultListDirs,
  platform = process.platform,
} = {}) {
  const mergedChosen = {
    ...(settings?.toolPaths || {}),
    ...(chosen || {}),
    ...(toolPaths || {}),
  };
  const searchRoots = Array.isArray(roots) && roots.length
    ? roots
    : toolPathsApi.searchRoots({
      home: os.homedir(),
      appData: process.env.APPDATA || '',
      localAppData: process.env.LOCALAPPDATA || '',
      downloads: path.join(os.homedir(), 'Downloads'),
      documents: path.join(os.homedir(), 'Documents'),
      drives: toolPathsApi.driveRoots(exists, platform),
    });

  const findBuiltIn = (id, explicit) => {
    if (explicit && exists(explicit)) return explicit;
    return toolPathsApi.findTool(id, { chosen: mergedChosen[id] || '', roots: searchRoots, exists, list }).path || '';
  };

  const mayaPython = findBuiltIn('maya2-python', mergedChosen.mayaPython);
  const mayaModelDir = findBuiltIn('maya2-model', mergedChosen.mayaModelDir);
  const chatterboxPython = findBuiltIn('chatterbox-python', mergedChosen.chatterboxPython);
  const chatterboxModelDir = findBuiltIn('chatterbox-model', mergedChosen.chatterboxModelDir);

  // Separate Maya/mimi HF_HOME cache from aligner model root so kyutai/mimi never resolves into the aligner folder.
  let mayaHfHome = String(mergedChosen.mayaHfHome || mergedChosen.mayaHfCache || '').trim();
  if (!mayaHfHome && mayaModelDir) {
    const siblingHf = path.join(path.dirname(mayaModelDir), 'hf');
    if (exists(siblingHf)) mayaHfHome = siblingHf;
  }

  let alignerModelDir = String(mergedChosen.alignerModelDir || mergedChosen.alignerRoot || '').trim();
  if (!alignerModelDir) {
    for (const root of searchRoots) {
      for (const rel of ['AI-Models/align/hf', 'AI-Models/align', 'align/hf']) {
        const cand = path.join(root, ...rel.split('/'));
        if (exists(cand)) {
          alignerModelDir = cand;
          break;
        }
      }
      if (alignerModelDir) break;
    }
  }

  let ecapaModelDir = String(mergedChosen.ecapaModelDir || '').trim();
  if (!ecapaModelDir && mayaModelDir) {
    const siblingEcapa = path.join(path.dirname(mayaModelDir), 'speechbrain-ecapa');
    if (exists(siblingEcapa)) ecapaModelDir = siblingEcapa;
  }
  if (!ecapaModelDir) {
    for (const root of searchRoots) {
      for (const rel of ['AI-Models/5 Voice (text to speech)/speechbrain-ecapa', 'AI-Models/speechbrain-ecapa']) {
        const cand = path.join(root, ...rel.split('/'));
        if (exists(cand)) {
          ecapaModelDir = cand;
          break;
        }
      }
      if (ecapaModelDir) break;
    }
  }

  const alignerModels = { ...(mergedChosen.alignerModels || {}) };
  if (alignerModelDir) {
    for (const code of ['te', 'hi']) {
      if (alignerModels[code]) continue;
      const meta = resolveLanguageMeta(code);
      if (!meta.alignerCacheDir) continue;
      const snapRoot = path.join(alignerModelDir, 'hub', meta.alignerCacheDir, 'snapshots');
      if (exists(snapRoot)) {
        const snaps = list(snapRoot);
        if (snaps.length) alignerModels[code] = path.join(snapRoot, snaps[0]);
      }
    }
  }

  return {
    mayaPython,
    mayaModelDir,
    mayaHfHome,
    chatterboxPython,
    chatterboxModelDir,
    ecapaModelDir,
    alignerModelDir,
    alignerModels,
  };
}

/**
 * Build isolated subprocess environment variables per GPU stage.
 * Guarantees:
 * - `CUDA_VISIBLE_DEVICES` is cleared (preventing CPU-Whisper env leakage onto GPU workers)
 * - `HF_HUB_OFFLINE=1` when `offline` is enabled
 * - Stage `'maya'` / `'vc'` pins `HF_HOME` to `mayaHfHome` and NEVER points `HF_HOME` to `alignerModelDir`
 *   (preventing `FileNotFoundError: kyutai/mimi` seen when `HF_HOME` was pointed at the aligner folder)
 * - Stage `'align'` passes `MULTILANG_ALIGNER_DIR` separately without mutating `mayaHfHome` or parent `process.env`
 */
export function buildStageEnv(stage, {
  baseEnv = process.env,
  mayaHfHome = '',
  alignerModelDir = '',
  offline = true,
} = {}) {
  const env = { ...baseEnv, PYTHONIOENCODING: 'utf-8' };
  delete env.CUDA_VISIBLE_DEVICES;
  if (offline) env.HF_HUB_OFFLINE = '1';

  const cleanMayaHf = String(mayaHfHome || '').trim();
  const cleanAlignerDir = String(alignerModelDir || '').trim();

  if (stage === 'maya' || stage === 'vc') {
    delete env.MULTILANG_ALIGNER_DIR;
    if (cleanMayaHf) {
      if (cleanAlignerDir && samePathNormalized(cleanMayaHf, cleanAlignerDir)) {
        throw new Error('Configuration error: mayaHfHome and alignerModelDir must be separate directories to avoid kyutai/mimi lookup collisions.');
      }
      env.HF_HOME = cleanMayaHf;
    } else if (cleanAlignerDir && env.HF_HOME && samePathNormalized(env.HF_HOME, cleanAlignerDir)) {
      // Never let an aligner path leak into Maya's HF_HOME.
      delete env.HF_HOME;
    }
    return env;
  }

  if (stage === 'align') {
    if (cleanAlignerDir) {
      env.MULTILANG_ALIGNER_DIR = cleanAlignerDir;
      env.HF_HOME = cleanAlignerDir;
    } else if (cleanMayaHf && env.HF_HOME && samePathNormalized(env.HF_HOME, cleanMayaHf)) {
      delete env.HF_HOME;
    }
    return env;
  }

  return env;
}

/** Parse media duration and stream presence from `ffmpeg -hide_banner -i <file>` stderr (works without ffprobe). */
export async function probeMediaInfo(file, { ffmpeg } = {}) {
  const ff = await resolveFfmpeg(ffmpeg);
  const run = makeFfmpegRunner(ff);
  let stderr = '';
  try {
    const res = await run(['-hide_banner', '-i', file]);
    stderr = res.stderr || '';
  } catch (error) {
    // FFmpeg exits non-zero when called with -i and no output file; stderr still carries full probe metadata.
    stderr = String(error?.stderr || error?.message || '');
  }
  const m = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(stderr);
  const duration = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
  return {
    duration: Math.round(duration * 1000) / 1000,
    hasVideo: /Stream #[^\n]*Video:/i.test(stderr),
    hasAudio: /Stream #[^\n]*Audio:/i.test(stderr),
    raw: stderr,
  };
}

/** Parse integrated loudness (LUFS) and true peak (dBTP/dBFS) using FFmpeg `ebur128=peak=true`. */
export async function measureAudioLoudness(file, { ffmpeg } = {}) {
  const ff = await resolveFfmpeg(ffmpeg);
  const run = makeFfmpegRunner(ff);
  const { stderr } = await run(['-hide_banner', '-nostats', '-v', 'info', '-i', file, '-vn', '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-']);
  const summary = stderr.includes('Summary:') ? stderr.slice(stderr.lastIndexOf('Summary:')) : stderr;
  const iMatch = /I:\s*(-?[\d.]+)\s*LUFS/.exec(summary);
  const tpMatch = /True peak:\s*(?:\r?\n\s*)?Peak:\s*(-?[\d.]+)\s*dBFS/.exec(summary) || /Peak:\s*(-?[\d.]+)\s*dBFS/.exec(summary);
  return {
    lufs: iMatch ? Number(iMatch[1]) : null,
    truePeak: tpMatch ? Number(tpMatch[1]) : null,
    raw: summary,
  };
}

function parseLoudnormJson(stderr) {
  const text = String(stderr || '');
  const start = text.lastIndexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    const keys = ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'];
    if (!keys.every((k) => Number.isFinite(Number(parsed[k])))) return null;
    return Object.fromEntries(keys.map((k) => [k, Number(parsed[k])]));
  } catch {
    return null;
  }
}

/**
 * Assemble per-line WAV clips into a single mono 48 kHz narration track using the exact synced
 * `{ start, atempo }` schedule from `syncMultilangLines`. Uses `-filter_complex_script` so long
 * films never exceed OS command-line length limits.
 */
async function assembleSyncedNarrationWav({ syncedLines, durationSec, outWav, workDir, ffmpeg, sampleRate = MULTILANG_DEFAULTS.sampleRate }) {
  const run = makeFfmpegRunner(ffmpeg);
  const dur = Math.round(Math.max(0.1, Number(durationSec) || 0) * 10000) / 10000;
  const inputs = [];
  const filters = [`anullsrc=r=${sampleRate}:cl=mono,atrim=0:${dur},asetpts=PTS-STARTPTS[base]`];
  const mixInputs = ['[base]'];

  for (let i = 0; i < syncedLines.length; i += 1) {
    const row = syncedLines[i];
    if (!row.audioPath) throw new Error(`Missing audioPath for line ${row.line}.`);
    inputs.push('-i', row.audioPath);
    const delayMs = Math.max(0, Math.round(row.start * 1000));
    const chain = [`[${i}:a]aresample=${sampleRate},aformat=channel_layouts=mono`];
    if (row.atempo > 1.0005) {
      chain.push(`atempo=${row.atempo.toFixed(4)}`);
    }
    if (delayMs > 0) {
      chain.push(`adelay=${delayMs}:all=1`);
    }
    filters.push(`${chain.join(',')}[l${i}]`);
    mixInputs.push(`[l${i}]`);
  }

  filters.push(`${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:normalize=0,apad,atrim=0:${dur},asetpts=PTS-STARTPTS[out]`);
  const scriptPath = path.join(workDir, `assemble-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.ffscript`);
  await writeFile(scriptPath, filters.join(';\n'), 'utf8');
  try {
    await run([
      '-hide_banner', '-v', 'error', '-y',
      ...inputs,
      '-filter_complex_script', scriptPath,
      '-map', '[out]',
      '-t', String(dur),
      '-ar', String(sampleRate),
      '-ac', '1',
      '-c:a', 'pcm_s24le',
      outWav,
    ]);
  } finally {
    await rm(scriptPath, { force: true }).catch(() => {});
  }
}

/**
 * Mix a synced narration WAV with shared music `master.wav` (`-7 dB` + sidechain ducking
 * `threshold=0.03:ratio=6:attack=40:release=450`) using TWO-PASS loudnorm (`-14 LUFS`,
 * `TP <= -1.0 dBTP`, exact `durationSec` parity).
 */
export async function mixDuckedTrackTwoPass({
  narrationWav,
  musicWav = '',
  outWav,
  durationSec,
  workDir = '',
  ffmpeg,
  targetLufs = MULTILANG_DEFAULTS.targetLufs,
  maxTruePeakDb = MULTILANG_DEFAULTS.maxTruePeakDb,
  musicGainDb = MULTILANG_DEFAULTS.musicGainDb,
  ducking = MULTILANG_DEFAULTS.ducking,
  fadeOutSec = MULTILANG_DEFAULTS.fadeOutSec,
  sampleRate = MULTILANG_DEFAULTS.sampleRate,
} = {}) {
  if (!narrationWav) throw new Error('narrationWav is required for mixDuckedTrackTwoPass.');
  if (!outWav) throw new Error('outWav is required for mixDuckedTrackTwoPass.');
  const dur = Math.round(Math.max(0.1, Number(durationSec) || 0) * 10000) / 10000;
  const ff = await resolveFfmpeg(ffmpeg);
  const run = makeFfmpegRunner(ff);

  const ownTmp = !workDir;
  const scratch = workDir || await mkdtemp(path.join(os.tmpdir(), 'studio-ml-mix-'));
  await mkdir(path.dirname(outWav), { recursive: true });
  const premixWav = path.join(scratch, `_premix-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.wav`);
  const partOut = `${outWav}.${Date.now()}.part.wav`;

  try {
    const hasMusic = Boolean(musicWav && await isFile(musicWav));
    const premixFc = buildDuckedMixFilterComplex({
      durationSec: dur,
      hasMusic,
      musicGainDb,
      ducking,
      fadeOutSec,
      sampleRate,
    });
    const premixInputs = hasMusic ? ['-i', narrationWav, '-i', musicWav] : ['-i', narrationWav];
    await run([
      '-hide_banner', '-v', 'error', '-y',
      ...premixInputs,
      '-filter_complex', premixFc,
      '-map', '[a]',
      '-t', String(dur),
      '-ar', String(sampleRate),
      '-ac', '2',
      '-c:a', 'pcm_s24le',
      premixWav,
    ]);

    // Pass 1: measure loudnorm stats
    const measureFilter = buildLoudnormMeasureFilter({ targetLufs, tp: -1.5, lra: 11 });
    const pass1 = await run(['-hide_banner', '-v', 'info', '-i', premixWav, '-af', measureFilter, '-f', 'null', '-']);
    const measured = parseLoudnormJson(pass1.stderr);

    // Pass 2: linear two-pass loudnorm + oversampled limiter + exact duration pad/trim
    let limiterLinear = 0.80;
    const applyFilter = buildLoudnormApplyFilter(measured, {
      durationSec: dur,
      targetLufs,
      tp: -1.5,
      lra: 11,
      limiterLinear,
      sampleRate,
    });
    await run([
      '-hide_banner', '-v', 'error', '-y',
      '-i', premixWav,
      '-af', applyFilter,
      '-t', String(dur),
      '-ar', String(sampleRate),
      '-ac', '2',
      '-c:a', 'pcm_s24le',
      partOut,
    ]);
    let stats = await measureAudioLoudness(partOut, { ffmpeg: ff });

    // Precision linear trim if loudnorm target_offset drifted beyond ±0.25 LUFS or true peak exceeded ceiling
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const lufsOff = stats.lufs !== null && Math.abs(stats.lufs - targetLufs) > 0.25;
      const peakOver = stats.truePeak !== null && stats.truePeak > maxTruePeakDb;
      if (!lufsOff && !peakOver) break;
      const gainDb = lufsOff ? Math.round((targetLufs - stats.lufs) * 100) / 100 : 0;
      if (peakOver) limiterLinear = Math.max(0.65, Math.round((limiterLinear - 0.08) * 100) / 100);
      const refinedTmp = path.join(scratch, `_refine-${attempt}-${Date.now()}.wav`);
      const refineAf = `aresample=192000,volume=${gainDb}dB,alimiter=limit=${limiterLinear}:level=disabled:attack=1:release=50,aresample=${sampleRate},apad,atrim=0:${dur},asetpts=PTS-STARTPTS`;
      await run([
        '-hide_banner', '-v', 'error', '-y',
        '-i', partOut,
        '-af', refineAf,
        '-t', String(dur),
        '-ar', String(sampleRate),
        '-ac', '2',
        '-c:a', 'pcm_s24le',
        refinedTmp,
      ]);
      await safeRename(refinedTmp, partOut);
      stats = await measureAudioLoudness(partOut, { ffmpeg: ff });
    }

    await safeRename(partOut, outWav);
    const probed = await probeMediaInfo(outWav, { ffmpeg: ff });
    return {
      outWav,
      duration: probed.duration,
      lufs: stats?.lufs ?? null,
      truePeak: stats?.truePeak ?? null,
      twoPass: Boolean(measured),
      measuredPass1: measured,
      hasMusic,
    };
  } catch (error) {
    await rm(partOut, { force: true }).catch(() => {});
    throw error;
  } finally {
    await rm(premixWav, { force: true }).catch(() => {});
    if (ownTmp) await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}

// ============================================================================
// Self-contained inline Python workers (Route-A: Maya 2 -> Chatterbox VC -> GPU FP16 Wav2Vec2 Align)
// Every path arrives via spec JSON; zero hardcoded personal paths.
// ============================================================================
const MAYA_ROUTE_A_PY = `
import concurrent.futures, json, os, sys, warnings
warnings.filterwarnings("ignore")
if hasattr(sys.stdout, "reconfigure"): sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"): sys.stderr.reconfigure(encoding="utf-8")
import numpy as np
import soundfile as sf
from maya3 import Maya3TTS

spec = json.load(open(sys.argv[1], encoding="utf-8"))
items = spec["items"]
if not items:
    sys.exit(0)
seats = min(int(spec.get("max_seats", 4)), max(1, len(items)))
seats = 4 if seats >= 3 else seats
tts = Maya3TTS.from_pretrained(spec["model_dir"], max_seats=seats, capacity=int(spec.get("capacity", 1024)))
for reg in spec.get("register_voices", []):
    tts.register_voice(reg["id"], ref_audio=reg["refAudio"], ref_text=reg["refText"], lang=reg.get("lang", "en"), mode="icl_spk")

def _gen(it):
    os.makedirs(os.path.dirname(it["outRaw"]), exist_ok=True)
    w = np.asarray(tts.generate(it["say"], lang=it["lang"], voice=it["actorVoice"], normalize=True, seed=int(it["seed"])), dtype="float32")
    sf.write(it["outRaw"], w, 24000)

with concurrent.futures.ThreadPoolExecutor(max_workers=seats) as ex:
    for f in concurrent.futures.as_completed([ex.submit(_gen, it) for it in items]):
        f.result()
tts.close()
`;

const CHATTERBOX_VC_PY = `
import json, os, sys, warnings
warnings.filterwarnings("ignore")
if hasattr(sys.stdout, "reconfigure"): sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"): sys.stderr.reconfigure(encoding="utf-8")
import soundfile as sf
from chatterbox.vc import ChatterboxVC

spec = json.load(open(sys.argv[1], encoding="utf-8"))
groups = spec["groups"]
if not groups:
    sys.exit(0)
vc = ChatterboxVC.from_local(spec["ckpt"], "cuda")
for target_wav, pairs in groups.items():
    vc.set_target_voice(target_wav)
    for src, dst in pairs:
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        w = vc.generate(src)[0].numpy()
        sf.write(dst, w, vc.sr)
`;

const GPU_ALIGN_PY = `
import difflib, json, os, re, sys, warnings
warnings.filterwarnings("ignore")
if hasattr(sys.stdout, "reconfigure"): sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"): sys.stderr.reconfigure(encoding="utf-8")
import numpy as np
import soundfile as sf
import torch
import torchaudio
from transformers import Wav2Vec2ForCTC, Wav2Vec2Processor

spec = json.load(open(sys.argv[1], encoding="utf-8"))
dev = "cuda" if torch.cuda.is_available() else "cpu"
dt = torch.float16 if dev == "cuda" else torch.float32
clean = lambda w: re.sub(r"[^\\u0900-\\u097F\\u0C00-\\u0C7F\\u0B80-\\u0BFF\\u0C80-\\u0CFF\\u0D00-\\u0D7F\\u200cA-Za-z0-9]", "", w).replace("\\u0964", "")

def trim_wav(a, sr):
    win = int(0.02 * sr)
    n = len(a) // win
    if n == 0:
        return a
    frames = a[: n * win].reshape(n, win)
    db = 20.0 * np.log10(np.sqrt(np.mean(frames * frames, axis=1) + 1e-12))
    idx = np.where(db > db.max() - 40.0)[0]
    if len(idx) == 0:
        return a
    s = max(0, int(idx[0]) * win - int(0.04 * sr))
    e = min(len(a), (int(idx[-1]) + 1) * win + int(0.08 * sr))
    out = a[s:e].copy()
    f = min(int(0.01 * sr), len(out) // 4)
    if f > 0:
        out[:f] *= np.linspace(0, 1, f, dtype="float32")
        out[-f:] *= np.linspace(1, 0, f, dtype="float32")
    return out

ec = None
ref_emb = None
if spec.get("ecapa_dir") and os.path.isdir(spec["ecapa_dir"]) and spec.get("ref_wav") and os.path.isfile(spec["ref_wav"]):
    from speechbrain.inference.speaker import EncoderClassifier
    from speechbrain.utils.fetching import LocalStrategy
    ec = EncoderClassifier.from_hparams(
        source="speechbrain/spkrec-ecapa-voxceleb",
        savedir=spec["ecapa_dir"],
        run_opts={"device": "cuda:0" if dev == "cuda" else "cpu"},
        local_strategy=LocalStrategy.COPY,
    )
    def _emb(mono, sr):
        t = torch.from_numpy(mono.astype("float32"))[None]
        if sr != 16000:
            t = torchaudio.functional.resample(t, sr, 16000)
        with torch.inference_mode():
            return torch.nn.functional.normalize(ec.encode_batch(t.to(dev)).squeeze(), dim=0)
    ra, rsr = sf.read(spec["ref_wav"], dtype="float32", always_2d=True)
    ref_emb = _emb(ra.mean(1), rsr)

model_path = spec.get("aligner_model", "")
proc = model = vocab = None
if model_path and os.path.isdir(model_path):
    proc = Wav2Vec2Processor.from_pretrained(model_path)
    model = Wav2Vec2ForCTC.from_pretrained(model_path).to(device=dev, dtype=dt).eval()
    vocab = proc.tokenizer.get_vocab()

def _tok(word, vc):
    ids, i = [], 0
    while i < len(word):
        if i + 1 < len(word) and word[i:i+2] in vc:
            ids.append(vc[word[i:i+2]]); i += 2
        elif word[i] in vc:
            ids.append(vc[word[i]]); i += 1
        else:
            i += 1
    return ids

out = {}
for it in spec["items"]:
    a, sr = sf.read(it["vcWav"], dtype="float32", always_2d=True)
    t = trim_wav(a.mean(1), sr)
    os.makedirs(os.path.dirname(it["trimWav"]), exist_ok=True)
    sf.write(it["trimWav"], t, sr)
    sim = 1.0
    if ec is not None and ref_emb is not None:
        sim = float(torch.dot(_emb(t, sr), ref_emb).cpu())
    align_mean = align_min = ctc_match = 100.0
    words_out = []
    ctc_heard = ""
    if proc is not None and model is not None:
        w16 = torch.from_numpy(t.astype("float32"))
        if sr != 16000:
            w16 = torchaudio.functional.resample(w16, sr, 16000)
        words = [w for w in it["say"].split() if clean(w)]
        if words:
            tgt, owner = [], []
            for k, w in enumerate(words):
                if tgt:
                    tgt.append(vocab["|"]); owner.append(-1)
                tk = _tok(clean(w), vocab)
                tgt += tk; owner += [k] * len(tk)
            with torch.inference_mode():
                iv = proc(w16.numpy(), sampling_rate=16000, return_tensors="pt").input_values.to(device=dev, dtype=dt)
                lp = torch.log_softmax(model(iv).logits.float().cpu()[0], dim=-1)
            ctc_heard = proc.decode(torch.argmax(lp, dim=-1)).strip()
            exp_clean = " ".join(clean(w) for w in words)
            got_clean = " ".join(clean(w) for w in ctc_heard.split() if clean(w))
            ctc_match = 100.0 * difflib.SequenceMatcher(None, got_clean, exp_clean, autojunk=False).ratio() if exp_clean else 100.0
            if lp.shape[0] < len(tgt) or not tgt:
                words_out = [[w, 0.0, 0.0, 0.0] for w in words]
            else:
                ali, sc = torchaudio.functional.forced_align(lp[None], torch.tensor([tgt], dtype=torch.int32), blank=vocab["[PAD]"])
                ali = ali[0].tolist(); sc = sc[0].exp().tolist()
                fps = lp.shape[0] / max(1e-6, len(w16) / 16000.0)
                spans = {}; j = -1; prev = None; pad_id = vocab["[PAD]"]
                for f, tok in enumerate(ali):
                    if tok != pad_id and tok != prev: j += 1
                    if tok != pad_id and 0 <= j < len(owner) and owner[j] >= 0:
                        s = spans.setdefault(owner[j], [f, f, []]); s[1] = f; s[2].append(sc[f])
                    prev = tok if tok != pad_id else None
                words_out = [[w, round(spans[k][0]/fps, 4), round((spans[k][1]+1)/fps, 4), float(np.mean(spans[k][2]))] if k in spans else [w, 0.0, 0.0, 0.0] for k, w in enumerate(words)]
            scores = [w[3] for w in words_out]
            align_mean = 100.0 * float(np.mean(scores))
            align_min = 100.0 * float(np.min(scores))
    hybrid = 0.65 * align_mean + 0.35 * ctc_match
    out[it["key"]] = {
        "key": it["key"],
        "line": it["line"],
        "dur": round(len(t) / sr, 3),
        "word_match": round(align_mean, 1),
        "min_word": round(align_min, 1),
        "ctc_match": round(ctc_match, 1),
        "score": round(hybrid, 1),
        "sim": round(sim, 3),
        "ctc_heard": ctc_heard,
        "words": words_out,
        "audioPath": it["trimWav"],
    }
json.dump(out, open(spec["outJson"], "w", encoding="utf-8"), ensure_ascii=False, indent=1)
`;

async function runDefaultMayaStage(spec, { workDir, resolvedTools, stageEnv, signal }) {
  if (!resolvedTools.mayaPython) throw new Error('Maya 2 Python was not found. Configure maya2-python in Studio Tools.');
  if (!resolvedTools.mayaModelDir) throw new Error('Maya 2 Native model folder was not found. Configure maya2-model in Studio Tools.');
  const scriptPath = path.join(workDir, 'worker-maya.py');
  const specPath = path.join(workDir, `maya-spec-${Date.now()}.json`);
  await writeFile(scriptPath, MAYA_ROUTE_A_PY, 'utf8');
  await writeFile(specPath, JSON.stringify({ ...spec, model_dir: resolvedTools.mayaModelDir }, null, 2), 'utf8');
  await runExec(resolvedTools.mayaPython, ['-B', scriptPath, specPath], { env: stageEnv, signal, timeout: 60 * 60 * 1000 });
}

async function runDefaultVcStage(spec, { workDir, resolvedTools, stageEnv, signal }) {
  if (!resolvedTools.chatterboxPython) throw new Error('Chatterbox Python was not found. Configure chatterbox-python in Studio Tools.');
  if (!resolvedTools.chatterboxModelDir) throw new Error('Chatterbox model folder was not found. Configure chatterbox-model in Studio Tools.');
  const scriptPath = path.join(workDir, 'worker-vc.py');
  const specPath = path.join(workDir, `vc-spec-${Date.now()}.json`);
  await writeFile(scriptPath, CHATTERBOX_VC_PY, 'utf8');
  await writeFile(specPath, JSON.stringify({ ckpt: resolvedTools.chatterboxModelDir, groups: spec.groups }, null, 2), 'utf8');
  await runExec(resolvedTools.chatterboxPython, ['-B', scriptPath, specPath], { env: stageEnv, signal, timeout: 45 * 60 * 1000 });
}

async function runDefaultAlignStage(spec, { workDir, resolvedTools, stageEnv, signal }) {
  if (!resolvedTools.mayaPython) throw new Error('Maya 2 Python (with torch/transformers) was not found for GPU alignment.');
  const scriptPath = path.join(workDir, 'worker-align.py');
  const specPath = path.join(workDir, `align-spec-${Date.now()}.json`);
  const outJson = path.join(workDir, `align-out-${Date.now()}.json`);
  await writeFile(scriptPath, GPU_ALIGN_PY, 'utf8');
  await writeFile(specPath, JSON.stringify({
    items: spec.items,
    ref_wav: spec.refWav || '',
    ecapa_dir: resolvedTools.ecapaModelDir || '',
    aligner_model: spec.alignerModel || resolvedTools.alignerModels?.[spec.lang] || '',
    outJson,
  }, null, 2), 'utf8');
  await runExec(resolvedTools.mayaPython, ['-B', scriptPath, specPath], { env: stageEnv, signal, timeout: 30 * 60 * 1000 });
  return JSON.parse(await readFile(outJson, 'utf8'));
}

async function generateRouteATakes({
  lang,
  lines,
  enWindows,
  narratorRefWav,
  gender,
  tenseActorRef,
  workDir,
  resolvedTools,
  onGpu,
  runners,
  seeds,
  retrySeeds,
  maxSeats,
  capacity,
  offline,
  signal,
  onProgress,
  customLanguages,
}) {
  const mayaRunner = runners?.maya || runDefaultMayaStage;
  const vcRunner = runners?.vc || runDefaultVcStage;
  const alignRunner = runners?.align || runDefaultAlignStage;

  const mayaEnv = buildStageEnv('maya', {
    mayaHfHome: resolvedTools.mayaHfHome,
    alignerModelDir: resolvedTools.alignerModelDir,
    offline,
  });
  const vcEnv = buildStageEnv('vc', {
    mayaHfHome: resolvedTools.mayaHfHome,
    alignerModelDir: resolvedTools.alignerModelDir,
    offline,
  });
  const alignEnv = buildStageEnv('align', {
    mayaHfHome: resolvedTools.mayaHfHome,
    alignerModelDir: resolvedTools.alignerModelDir,
    offline,
  });

  const runPass = async (targetLines, passSeeds, tag) => {
    const plan = buildRouteAPlan({
      lines: targetLines,
      lang,
      gender,
      narratorRefWav,
      customLanguages,
      tenseActorRef,
      seeds: passSeeds,
    });
    const rawDir = path.join(workDir, lang, 'raw');
    const vcDir = path.join(workDir, lang, 'vc');
    const trimDir = path.join(workDir, lang, 'trim');
    await Promise.all([
      mkdir(rawDir, { recursive: true }),
      mkdir(vcDir, { recursive: true }),
      mkdir(trimDir, { recursive: true }),
    ]);

    const itemsWithPaths = plan.items.map((it) => ({
      ...it,
      outRaw: path.join(rawDir, `${it.key}.wav`),
      vcWav: path.join(vcDir, `${it.key}.wav`),
      trimWav: path.join(trimDir, `${it.key}.wav`),
    }));

    // Single-GPU mutex queue: Maya -> exit -> Chatterbox VC -> exit -> GPU FP16 Wav2Vec2 Align -> exit.
    return onGpu(async () => {
      onProgress?.({ stage: 'maya', lang, tag, takes: itemsWithPaths.length });
      await mayaRunner(
        { items: itemsWithPaths, register_voices: plan.registerVoices, max_seats: maxSeats, capacity, lang },
        { workDir, resolvedTools, stageEnv: mayaEnv, signal },
      );

      if (narratorRefWav) {
        onProgress?.({ stage: 'vc', lang, tag, takes: itemsWithPaths.length });
        const groups = { [narratorRefWav]: itemsWithPaths.map((it) => [it.outRaw, it.vcWav]) };
        await vcRunner({ groups, lang }, { workDir, resolvedTools, stageEnv: vcEnv, signal });
      } else {
        for (const it of itemsWithPaths) it.vcWav = it.outRaw;
      }

      onProgress?.({ stage: 'align', lang, tag, takes: itemsWithPaths.length });
      const alignResults = await alignRunner(
        {
          lang,
          refWav: narratorRefWav,
          alignerModel: resolvedTools.alignerModels?.[lang] || '',
          items: itemsWithPaths,
        },
        { workDir, resolvedTools, stageEnv: alignEnv, signal },
      );
      return alignResults || {};
    });
  };

  const allTakes = await runPass(lines, seeds, 'init');

  const groupByLine = (takesMap) => {
    const byLine = new Map();
    for (const [key, val] of Object.entries(takesMap)) {
      const lid = val.line;
      if (!byLine.has(lid)) byLine.set(lid, []);
      byLine.get(lid).push({ key, ...val });
    }
    return byLine;
  };

  // Evaluate initial takes using our false-positive-safe alignment evaluator.
  const initByLine = groupByLine(allTakes);
  const weakLines = [];
  for (const row of lines) {
    const picked = pickBestTake(initByLine.get(row.line) || [], { enWindowSec: enWindows[row.line], lang });
    if (!picked || !picked.eval.pass) weakLines.push(row);
  }

  if (weakLines.length && Array.isArray(retrySeeds) && retrySeeds.length) {
    const retryTakes = await runPass(weakLines, retrySeeds, 'retry');
    Object.assign(allTakes, retryTakes);
  }

  const finalByLine = groupByLine(allTakes);
  const chosen = {};
  for (const row of lines) {
    const picked = pickBestTake(finalByLine.get(row.line) || [], { enWindowSec: enWindows[row.line], lang });
    if (!picked) throw new Error(`No generated audio takes found for ${lang} line ${row.line}.`);
    chosen[row.line] = picked;
  }
  return { chosen, allTakes };
}

/**
 * Build YouTube-ready multi-language audio tracks and deliverables for one or more languages.
 *
 * Exports:
 * - `languages/<lang>.wav` (48 kHz 24-bit stereo, two-pass -14 LUFS, TP <= -1.0 dBTP, exact video duration)
 * - `languages/<lang>.mp3` (256 kbps backup)
 * - `languages/<lang>.srt` (timed to `<lang>-timing.json`, optional digit formatting)
 * - `languages/<lang>-timing.json`
 * - `languages/preview-<lang>.mp4` (when `videoPath` is supplied)
 * - `languages/LANGUAGES.md`
 * - `POST-<lang>.md` (in `projectDir`)
 */
export async function buildMultilangTracks(opts = {}) {
  const {
    projectDir = '',
    outDir = '',
    slug = '',
    englishTimings,
    englishTimingsPath = '',
    laneId = '',
    videoPath = '',
    videoDuration = null,
    musicPath = '',
    languages = [],
    narrator = {},
    toolPaths = {},
    settings = {},
    workDir = '',
    ffmpeg: customFfmpeg = null,
    onGpu = withDefaultGpuMutex,
    runners = null,
    seeds = MULTILANG_DEFAULTS.seeds,
    retrySeeds = MULTILANG_DEFAULTS.retrySeeds,
    maxSeats = MULTILANG_DEFAULTS.mayaMaxSeats,
    capacity = MULTILANG_DEFAULTS.mayaCapacity,
    offline = true,
    syncOptions = {},
    mixOptions = {},
    verifyOptions = {},
    customLanguages = {},
    signal,
    onProgress = () => {},
  } = opts;

  if (!Array.isArray(languages) || !languages.length) {
    throw new Error('At least one language definition is required in opts.languages.');
  }

  let enSource = englishTimings;
  if (!enSource && englishTimingsPath) {
    enSource = JSON.parse(await readFile(englishTimingsPath, 'utf8'));
  }
  if (!enSource) {
    throw new Error('Provide englishTimings (object/array) or englishTimingsPath.');
  }
  const enExtracted = extractEnglishSpans(enSource, { laneId });
  const resolvedSlug = String(slug || enExtracted.slug || (projectDir ? path.basename(projectDir) : 'project')).trim();

  const resolvedProjectDir = projectDir ? path.resolve(projectDir) : (outDir ? path.dirname(path.resolve(outDir)) : '');
  const resolvedLangDir = outDir ? path.resolve(outDir) : (resolvedProjectDir ? path.join(resolvedProjectDir, 'languages') : '');
  if (!resolvedLangDir) {
    throw new Error('Provide projectDir or outDir where language deliverables should be written.');
  }
  await mkdir(resolvedLangDir, { recursive: true });
  if (resolvedProjectDir) await mkdir(resolvedProjectDir, { recursive: true });

  const ff = await resolveFfmpeg(customFfmpeg);
  const runFf = makeFfmpegRunner(ff);

  let targetDur = Number.isFinite(Number(videoDuration)) && Number(videoDuration) > 0 ? Number(videoDuration) : null;
  const hasVideo = Boolean(videoPath && await isFile(videoPath));
  if (targetDur === null && hasVideo) {
    const info = await probeMediaInfo(videoPath, { ffmpeg: ff });
    if (info.duration > 0) targetDur = info.duration;
  }
  if (targetDur === null) {
    const lastEnd = enExtracted.spans[enExtracted.spans.length - 1].end;
    targetDur = Math.round(Math.max(enExtracted.totalDuration, lastEnd + MULTILANG_DEFAULTS.outroHoldSec) * 1000) / 1000;
  }

  const resolvedTools = resolveMultilangToolPaths({ toolPaths, settings });
  const ownWorkDir = !workDir;
  const scratchDir = workDir ? path.resolve(workDir) : await mkdtemp(path.join(os.tmpdir(), 'studio-multilang-'));
  await mkdir(scratchDir, { recursive: true });

  const enWindows = computeEnglishWindows(enExtracted.spans, { videoDuration: targetDur });
  const results = [];
  const languageMetaEntries = [];

  try {
    for (const langSpec of languages) {
      const meta = resolveLanguageMeta(langSpec.lang || langSpec.code, customLanguages);
      const lang = meta.code;
      // Validate 1:1 line count immediately before doing any GPU or FFmpeg work.
      const normalizedLines = normalizeTranslatedLines(langSpec.lines, enExtracted.spans, { lang });

      // Attach prebuilt per-line WAVs if supplied (e.g. Studio narration or tests).
      const prebuilt = langSpec.prebuiltLineWavs;
      const resolvedLines = normalizedLines.map((row, idx) => {
        let wav = row.audioPath;
        if (!wav && Array.isArray(prebuilt) && prebuilt[idx]) wav = String(prebuilt[idx]);
        if (!wav && prebuilt && !Array.isArray(prebuilt) && prebuilt[row.line]) wav = String(prebuilt[row.line]);
        return { ...row, audioPath: wav };
      });

      const needsSynthesis = resolvedLines.some((row) => !row.audioPath);
      const alignmentLines = [];

      if (needsSynthesis) {
        const { chosen } = await generateRouteATakes({
          lang,
          lines: resolvedLines,
          enWindows,
          narratorRefWav: String(langSpec.narratorRefWav || narrator?.calm || '').trim(),
          gender: langSpec.gender || narrator?.gender || 'f',
          tenseActorRef: langSpec.tenseActorRef || null,
          workDir: scratchDir,
          resolvedTools,
          onGpu,
          runners,
          seeds,
          retrySeeds,
          maxSeats,
          capacity,
          offline,
          signal,
          onProgress,
          customLanguages,
        });
        for (const row of resolvedLines) {
          const picked = chosen[row.line];
          row.audioPath = picked.candidate.audioPath;
          row.duration = picked.dur || row.duration;
          row.word_match = picked.eval.wordMatch;
          row.ctc_match = picked.eval.ctcMatch;
          row.min_word = picked.eval.minWord;
          row.words = picked.candidate.words;
          alignmentLines.push({
            line: row.line,
            lang,
            word_match: picked.eval.wordMatch,
            ctc_match: picked.eval.ctcMatch,
            min_word: picked.eval.minWord,
            words: picked.candidate.words,
          });
        }
      }

      // Probe actual audio durations for every line WAV so sync is exact.
      for (const row of resolvedLines) {
        if (!row.audioPath || !(await isFile(row.audioPath))) {
          throw new Error(`Audio file for ${lang} line ${row.line} was not found: ${row.audioPath || '(empty)'}`);
        }
        const info = await probeMediaInfo(row.audioPath, { ffmpeg: ff });
        if (info.duration > 0) row.duration = info.duration;
        if (!needsSynthesis && (row.word_match !== undefined || row.ctc_match !== undefined || row.min_word !== undefined)) {
          alignmentLines.push({
            line: row.line,
            lang,
            word_match: row.word_match,
            ctc_match: row.ctc_match,
            min_word: row.min_word,
            words: row.words,
          });
        }
      }

      onProgress?.({ stage: 'sync', lang, lineCount: resolvedLines.length });
      const syncPlan = syncMultilangLines({
        english: enExtracted.spans,
        translated: resolvedLines,
        videoDuration: targetDur,
        lang,
        options: syncOptions,
      });

      const narrationWav = path.join(scratchDir, `_narration-${lang}.wav`);
      await assembleSyncedNarrationWav({
        syncedLines: syncPlan.lines,
        durationSec: targetDur,
        outWav: narrationWav,
        workDir: scratchDir,
        ffmpeg: ff,
        sampleRate: mixOptions.sampleRate || MULTILANG_DEFAULTS.sampleRate,
      });

      onProgress?.({ stage: 'mix', lang, durationSec: targetDur });
      const wavOut = path.join(resolvedLangDir, `${lang}.wav`);
      const mixResult = await mixDuckedTrackTwoPass({
        narrationWav,
        musicWav: musicPath,
        outWav: wavOut,
        durationSec: targetDur,
        workDir: scratchDir,
        ffmpeg: ff,
        ...mixOptions,
      });
      await rm(narrationWav, { force: true }).catch(() => {});

      // MP3 backup (256 kbps) with temp cleanup on failure
      const mp3Out = path.join(resolvedLangDir, `${lang}.mp3`);
      const mp3Part = `${mp3Out}.${Date.now()}.part.mp3`;
      try {
        await runFf(['-hide_banner', '-v', 'error', '-y', '-i', wavOut, '-c:a', 'libmp3lame', '-b:a', '256k', mp3Part]);
        await safeRename(mp3Part, mp3Out);
      } finally {
        await rm(mp3Part, { force: true }).catch(() => {});
      }

      // Preview MP4 (English picture + translated audio) when videoPath is available
      let previewOut = '';
      if (hasVideo) {
        previewOut = path.join(resolvedLangDir, `preview-${lang}.mp4`);
        const previewPart = `${previewOut}.${Date.now()}.part.mp4`;
        try {
          await runFf([
            '-hide_banner', '-v', 'error', '-y',
            '-i', videoPath,
            '-i', wavOut,
            '-map', '0:v:0', '-map', '1:a:0',
            '-c:v', 'copy',
            '-c:a', 'aac', '-b:a', '192k',
            '-shortest',
            '-movflags', '+faststart',
            previewPart,
          ]);
          await safeRename(previewPart, previewOut);
        } finally {
          await rm(previewPart, { force: true }).catch(() => {});
        }
      }

      // Write <lang>-timing.json with 3-decimal millisecond precision so 0.25 s gap checks never lose precision on reload
      const timingReport = syncPlan.lines.map((r) => ({
        line: r.line,
        en_start: Math.round(r.en_start * 1000) / 1000,
        start: Math.round(r.start * 1000) / 1000,
        end: Math.round(r.end * 1000) / 1000,
        atempo: Math.round(r.atempo * 1000) / 1000,
        text: r.text,
      }));
      const timingJsonPath = path.join(resolvedLangDir, `${lang}-timing.json`);
      await atomicWrite(timingJsonPath, `${JSON.stringify(timingReport, null, 2)}\n`);

      // Write <lang>.srt
      const srtText = buildSrt(syncPlan.lines, {
        lang,
        digitMap: langSpec.digitMap || null,
        useDefaultDigitMap: langSpec.useDefaultDigitMap !== false,
      });
      const srtPath = path.join(resolvedLangDir, `${lang}.srt`);
      await atomicWrite(srtPath, srtText);

      // Write POST-<lang>.md
      const postMd = buildPostMarkdown({
        slug: resolvedSlug,
        lang,
        langName: langSpec.name || meta.name,
        title: langSpec.title || '',
        description: langSpec.description || '',
        cta: langSpec.cta || '',
        hashtags: langSpec.hashtags || '',
        customLanguages,
      });
      const postDir = resolvedProjectDir || path.dirname(resolvedLangDir);
      const postPath = path.join(postDir, `POST-${lang}.md`);
      await atomicWrite(postPath, postMd);

      languageMetaEntries.push({
        lang,
        title: langSpec.title || '',
        description: langSpec.description || '',
        cta: langSpec.cta || '',
        hashtags: langSpec.hashtags || '',
      });

      const verification = verifyMultilangTrack({
        lang,
        timingLines: syncPlan.lines,
        videoDuration: targetDur,
        audioDuration: mixResult.duration,
        lufs: mixResult.lufs,
        truePeak: mixResult.truePeak,
        alignmentLines: alignmentLines.length ? alignmentLines : null,
        options: verifyOptions,
      });

      results.push({
        lang,
        name: meta.name,
        ok: verification.ok,
        files: {
          wav: wavOut,
          mp3: mp3Out,
          srt: srtPath,
          timingJson: timingJsonPath,
          previewMp4: previewOut || null,
          postMd: postPath,
        },
        sync: syncPlan,
        mix: mixResult,
        verification,
      });
    }

    // Write languages/LANGUAGES.md summarizing all built languages
    const languagesMdText = buildLanguagesMarkdown({
      slug: resolvedSlug,
      languages: languageMetaEntries,
      includePreviewNote: hasVideo,
      customLanguages,
    });
    const languagesMdPath = path.join(resolvedLangDir, 'LANGUAGES.md');
    await atomicWrite(languagesMdPath, languagesMdText);

    return {
      ok: results.every((r) => r.ok),
      slug: resolvedSlug,
      projectDir: resolvedProjectDir,
      languagesDir: resolvedLangDir,
      videoDuration: targetDur,
      languagesMd: languagesMdPath,
      tracks: results,
    };
  } finally {
    if (ownWorkDir) await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Verify existing exported multi-language audio tracks in `<projectDir>/languages` (or `languagesDir`).
 * Checks exact video duration parity, -14 ± 0.5 LUFS, TP <= -1.0 dBTP, non-overlap, atempo <= 1.15,
 * SRT/POST/LANGUAGES.md presence, and optional alignment scores.
 */
export async function verifyMultilangTracks(opts = {}) {
  const {
    projectDir = '',
    languagesDir = '',
    videoPath = '',
    videoDuration = null,
    langs = null,
    ffmpeg: customFfmpeg = null,
    verifyOptions = {},
  } = opts;

  const resolvedProjectDir = projectDir ? path.resolve(projectDir) : (languagesDir ? path.dirname(path.resolve(languagesDir)) : '');
  const resolvedLangDir = languagesDir ? path.resolve(languagesDir) : (resolvedProjectDir ? path.join(resolvedProjectDir, 'languages') : '');
  if (!resolvedLangDir || !(await isDir(resolvedLangDir))) {
    throw new Error(`Languages directory not found: ${resolvedLangDir || '(empty)'}`);
  }

  const ff = await resolveFfmpeg(customFfmpeg);

  let targetDur = Number.isFinite(Number(videoDuration)) && Number(videoDuration) > 0 ? Number(videoDuration) : null;
  if (targetDur === null && videoPath && await isFile(videoPath)) {
    const info = await probeMediaInfo(videoPath, { ffmpeg: ff });
    if (info.duration > 0) targetDur = info.duration;
  }

  let langCodes = Array.isArray(langs) && langs.length
    ? langs.map((l) => assertValidLanguageCode(l))
    : readdirSync(resolvedLangDir)
      .filter((name) => name.endsWith('-timing.json'))
      .map((name) => name.slice(0, -'-timing.json'.length).toLowerCase())
      .filter((code) => LANG_CODE_RE.test(code));

  langCodes = [...new Set(langCodes)];
  if (!langCodes.length) {
    throw new Error(`No valid <lang>-timing.json files found in ${resolvedLangDir}.`);
  }

  const tracks = [];
  for (const lang of langCodes) {
    const wavPath = path.join(resolvedLangDir, `${lang}.wav`);
    const mp3Path = path.join(resolvedLangDir, `${lang}.mp3`);
    const srtPath = path.join(resolvedLangDir, `${lang}.srt`);
    const timingPath = path.join(resolvedLangDir, `${lang}-timing.json`);
    const previewPath = path.join(resolvedLangDir, `preview-${lang}.mp4`);
    const postPath = resolvedProjectDir ? path.join(resolvedProjectDir, `POST-${lang}.md`) : '';

    const missingFiles = [];
    if (!(await isFile(wavPath))) missingFiles.push(path.basename(wavPath));
    if (!(await isFile(timingPath))) missingFiles.push(path.basename(timingPath));
    if (!(await isFile(srtPath))) missingFiles.push(path.basename(srtPath));

    let timingLines = [];
    if (await isFile(timingPath)) {
      timingLines = JSON.parse(await readFile(timingPath, 'utf8'));
    }

    let audioDuration = null;
    let lufs = null;
    let truePeak = null;
    if (await isFile(wavPath)) {
      const [probe, loud] = await Promise.all([
        probeMediaInfo(wavPath, { ffmpeg: ff }),
        measureAudioLoudness(wavPath, { ffmpeg: ff }),
      ]);
      audioDuration = probe.duration;
      lufs = loud.lufs;
      truePeak = loud.truePeak;
    }

    const report = verifyMultilangTrack({
      lang,
      timingLines,
      videoDuration: targetDur,
      audioDuration,
      lufs,
      truePeak,
      options: verifyOptions,
    });
    if (missingFiles.length) {
      report.issues.unshift(`Missing required deliverables: ${missingFiles.join(', ')}.`);
      report.ok = false;
    }

    tracks.push({
      lang,
      ok: report.ok,
      files: {
        wav: (await isFile(wavPath)) ? wavPath : null,
        mp3: (await isFile(mp3Path)) ? mp3Path : null,
        srt: (await isFile(srtPath)) ? srtPath : null,
        timingJson: (await isFile(timingPath)) ? timingPath : null,
        previewMp4: (await isFile(previewPath)) ? previewPath : null,
        postMd: postPath && (await isFile(postPath)) ? postPath : null,
      },
      missingFiles,
      report,
    });
  }

  const languagesMdExists = await isFile(path.join(resolvedLangDir, 'LANGUAGES.md'));
  return {
    ok: tracks.every((t) => t.ok),
    projectDir: resolvedProjectDir,
    languagesDir: resolvedLangDir,
    videoDuration: targetDur,
    languagesMdExists,
    tracks,
  };
}

// ============================================================================
// MCP Tool Handler Descriptors & Factory (for electron/ipc/agent.mjs & agent-plugin)
// ============================================================================
export const MULTILANG_MCP_TOOLS = Object.freeze([
  {
    name: 'cut_multilang_build',
    description:
      'Build YouTube-ready multi-language audio tracks (te, hi, or any Maya 2 language) synced 1:1 against English timings.json or Studio Cut spans. Runs Route-A Maya 2 -> Chatterbox VC -> GPU FP16 Wav2Vec2 alignment in Studio\'s single-GPU mutex queue (with isolated HF_HOME), enforces non-overlap (prev_end + 0.25 s) and atempo <= 1.15, mixes with shared music master.wav using two-pass -14 LUFS loudnorm with exact video duration parity, and exports languages/<lang>.wav, .mp3, .srt, -timing.json, preview-<lang>.mp4, LANGUAGES.md, and POST-<lang>.md.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Project folder where languages/ and POST-<lang>.md are exported. Defaults to the open film folder.' },
        slug: { type: 'string', description: 'Short or film slug for titles and POST-<lang>.md headers.' },
        englishTimingsPath: { type: 'string', description: 'Full path to English timings.json or Studio .cut.json.' },
        englishTimings: { type: 'object', description: 'Inline English timings.json or Studio Cut JSON object (alternative to englishTimingsPath).' },
        laneId: { type: 'string', description: 'Optional Studio Cut lane id (e.g. "dialogue" or "caption") when syncing against a .cut.json.' },
        videoPath: { type: 'string', description: 'Optional rendered English MP4 path for exact duration parity and preview-<lang>.mp4 generation.' },
        videoDuration: { type: 'number', minimum: 0.1, description: 'Explicit video duration in seconds (optional when videoPath is given).' },
        musicPath: { type: 'string', description: 'Optional shared music master.wav path to duck (-7 dB, sidechain 0.03/6:1/40/450) under narration.' },
        narrator: {
          type: 'object',
          description: 'Locked narrator voice target for Chatterbox VC.',
          properties: {
            name: { type: 'string' },
            gender: { type: 'string', enum: ['m', 'f'] },
            calm: { type: 'string', description: 'Full path to narrator calm reference WAV.' },
          },
        },
        languages: {
          type: 'array',
          minItems: 1,
          description: 'Target languages with translated lines matching English line count 1:1.',
          items: {
            type: 'object',
            properties: {
              lang: { type: 'string', description: 'Language code (e.g. "te", "hi").' },
              title: { type: 'string', description: 'Localized video title for LANGUAGES.md and POST-<lang>.md.' },
              description: { type: 'string', description: 'Localized description.' },
              cta: { type: 'string', description: 'Localized subscribe call-to-action line.' },
              hashtags: { type: 'string', description: 'Localized hashtags.' },
              lines: {
                type: 'array',
                minItems: 1,
                description: 'Translated lines matching English timings 1:1 (strings or { text, say, mood, audioPath }).',
                items: { oneOf: [{ type: 'string' }, { type: 'object' }] },
              },
              digitMap: { type: 'object', description: 'Optional phrase-to-digit overrides for SRT captions.' },
              prebuiltLineWavs: { type: 'array', items: { type: 'string' }, description: 'Optional pre-generated WAV paths per line (skips GPU TTS).' },
            },
            required: ['lang', 'lines'],
          },
        },
      },
      required: ['languages'],
    },
  },
  {
    name: 'cut_multilang_verify',
    description:
      'Verify exported multi-language audio tracks in languages/ for exact video duration parity, -14 ± 0.5 LUFS loudness, true peak <= -1.0 dBTP, zero line overlaps (min 0.25 s gap), atempo <= 1.15, and required SRT/LANGUAGES.md/POST-<lang>.md deliverables.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Project folder containing languages/. Defaults to the open film folder.' },
        languagesDir: { type: 'string', description: 'Explicit languages/ folder path (optional when projectDir is provided).' },
        videoPath: { type: 'string', description: 'Optional English video MP4 path to verify exact duration parity against.' },
        videoDuration: { type: 'number', minimum: 0.1, description: 'Optional expected video duration in seconds.' },
        langs: { type: 'array', items: { type: 'string' }, description: 'Optional subset of language codes to verify (defaults to all *-timing.json files).' },
      },
    },
  },
]);

/**
 * Create MCP tool handlers for `cut_multilang_build` and `cut_multilang_verify` wired to Studio's runtime env.
 */
export function createMultilangMcpHandlers(env = {}) {
  const resolveProjectDir = (args) => args.projectDir || env.filmRoot?.() || '';
  const resolveToolSettings = () => ({
    ...(typeof env.getToolChoices === 'function' ? env.getToolChoices() : {}),
    ...(env.toolPaths || {}),
  });

  return {
    async cut_multilang_build(args = {}) {
      const projectDir = resolveProjectDir(args);
      if (!projectDir && !args.outDir) {
        throw new Error('Open a film in Studio or pass projectDir to cut_multilang_build.');
      }
      return buildMultilangTracks({
        ...args,
        projectDir,
        ffmpeg: env.ffmpeg || null,
        onGpu: env.onGpu || env.gpu || withDefaultGpuMutex,
        toolPaths: resolveToolSettings(),
        settings: env.settings || {},
        runners: env.runners || null,
        onProgress: env.onProgress || (() => {}),
      });
    },

    async cut_multilang_verify(args = {}) {
      const projectDir = resolveProjectDir(args);
      if (!projectDir && !args.languagesDir) {
        throw new Error('Open a film in Studio or pass projectDir / languagesDir to cut_multilang_verify.');
      }
      return verifyMultilangTracks({
        ...args,
        projectDir,
        ffmpeg: env.ffmpeg || null,
      });
    },
  };
}
