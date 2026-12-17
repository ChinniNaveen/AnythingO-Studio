// Electron main runner for Narrated Code-Drawn Shorts (HTML / Canvas / Three.js external scene folders).
// Handles scene sync, English voice-sample export, headless Chromium/CDP 2D/3D rendering, built-in FFmpeg
// 12-frame keyframes.jpg contact sheet stitching (with auto-cleanup of temp PNG stills), two-pass -14 LUFS
// mixing, POST.md output, and ebur128 + optional Whisper verification.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CODE_SHORT_FPS,
  CODE_SHORT_HEIGHT,
  CODE_SHORT_MIX_DEFAULTS,
  CODE_SHORT_WIDTH,
  DEFAULT_THUMB_TIME_SEC,
  KEYFRAME_COUNT,
  KEYFRAME_GRID,
  OUTRO_HOLD_SECONDS,
  assertRenderGatesApproved,
  buildExpectedScript,
  buildMixFilterGraph,
  buildSecondPassLoudnormFilter,
  checkCodeShortQA,
  computeKeyframeTimes,
  computeShortDuration,
  computeTimingsSignature,
  computeWordMatchPct,
  createApprovalState,
  evaluateDeterminismCheck,
  evaluateMobileReadability,
  formatFactNotes,
  formatJobsTxt,
  generateCampaignJs,
  generatePostMd,
  generateSceneBundle,
  parseEbur128,
  parseFfmpegDuration,
  parseFfmpegVideoInfo,
  parseLoudnormJson,
  transitionApprovalState,
  validateCodeShortConfig,
} from '../src/code-short.mjs';
import { resolveFfmpeg } from './audit-sheet.mjs';
import { atomicWrite, escapeFfmpegFilterPath, isUncPath, safeRename } from './safe-fs.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

function runExec(program, args, { maxBuffer = 64 * 1024 * 1024, env } = {}) {
  return new Promise((resolve, reject) => {
    execFile(program, args, { windowsHide: true, maxBuffer, ...(env ? { env } : {}) }, (error, stdout, stderr) => {
      if (error) {
        const msg = String(stderr || error.message || '').trim().split(/\r?\n/).slice(-4).join(' ');
        reject(Object.assign(new Error(msg || `Failed running ${path.basename(String(program))}`), {
          stderr: String(stderr || ''),
          stdout: String(stdout || ''),
          code: error.code,
        }));
      } else {
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      }
    });
  });
}

function makeFfmpegRunner(ffmpeg) {
  if (typeof ffmpeg === 'function') {
    return async (args) => String((await ffmpeg(args)) ?? '');
  }
  const bin = String(ffmpeg || 'ffmpeg');
  return async (args) => {
    const { stderr } = await runExec(bin, args);
    return stderr;
  };
}

async function probeFfmpegStderr(runFfmpeg, file, extraArgs = []) {
  try {
    return await runFfmpeg(['-hide_banner', '-i', file, ...extraArgs]);
  } catch (err) {
    if (err?.stderr) return String(err.stderr);
    throw err;
  }
}

async function resolveFontFile(fontOption) {
  const candidates = [];
  if (typeof fontOption === 'function') {
    try {
      const picked = fontOption('Inter SemiBold');
      if (picked) candidates.push(picked);
    } catch { /* ignore */ }
  } else if (typeof fontOption === 'string' && fontOption.trim()) {
    candidates.push(fontOption.trim());
  }
  candidates.push(path.join(REPO_ROOT, 'src', 'fonts', 'Inter-SemiBold.ttf'));
  candidates.push(path.join(REPO_ROOT, 'src', 'fonts', 'Poppins-SemiBold.ttf'));
  if (process.platform === 'win32' && process.env.WINDIR) {
    candidates.push(path.join(process.env.WINDIR, 'Fonts', 'arialbd.ttf'));
    candidates.push(path.join(process.env.WINDIR, 'Fonts', 'arial.ttf'));
  } else {
    candidates.push('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf');
    candidates.push('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf');
  }
  for (const c of candidates) {
    if (await isFile(c)) return c;
  }
  return '';
}

/**
 * Resolves a local Chrome/Chromium executable path from options, environment, or standard OS install folders.
 */
export async function resolveChromeBinary(customChrome = '') {
  const candidates = [];
  if (typeof customChrome === 'string' && customChrome.trim()) candidates.push(customChrome.trim());
  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
  if (process.env.CHROMIUM_PATH) candidates.push(process.env.CHROMIUM_PATH);

  if (process.platform === 'win32') {
    const pf = process.env.PROGRAMFILES || '';
    const pfx86 = process.env['PROGRAMFILES(X86)'] || '';
    const local = process.env.LOCALAPPDATA || '';
    for (const root of [pf, pfx86, local].filter(Boolean)) {
      candidates.push(path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
      candidates.push(path.join(root, 'Chromium', 'Application', 'chrome.exe'));
      candidates.push(path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    candidates.push('/Applications/Chromium.app/Contents/MacOS/Chromium');
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  }

  for (const c of candidates) {
    if (await isFile(c)) return c;
  }
  return '';
}

async function listSceneFiles(sceneDir) {
  try {
    const entries = await readdir(sceneDir, { withFileTypes: true });
    return entries.filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return [];
  }
}

async function loadTimingsData(timings, timingsFile) {
  if (timings && typeof timings === 'object') return timings;
  if (typeof timingsFile === 'string' && timingsFile.trim()) {
    const raw = await readFile(path.resolve(timingsFile.trim()), 'utf8');
    return JSON.parse(raw);
  }
  return null;
}

/**
 * Writes a `jobs.txt` file with the mandatory leading `#` header line (preventing `\n== ` first-block skips).
 */
export async function writeJobsFile({ jobs, outputFile, header } = {}) {
  if (!outputFile) throw new Error('writeJobsFile requires outputFile.');
  const content = formatJobsTxt(jobs, header !== undefined ? { header } : undefined);
  await atomicWrite(path.resolve(outputFile), content);
  return { file: path.resolve(outputFile), bytes: Buffer.byteLength(content, 'utf8') };
}

/**
 * Binds an external HTML/Canvas/Three.js scene folder and writes synced `lines.js`, `timings.js`, and `parts.js`.
 */
export async function syncSceneFiles(opts = {}) {
  const rawSceneDir = String(opts.sceneDir || '');
  if (!rawSceneDir || rawSceneDir.includes('\0') || isUncPath(rawSceneDir)) {
    throw new Error('External scene folder must be a local folder path.');
  }
  const sceneDir = path.resolve(rawSceneDir);
  if (!(await isDir(sceneDir))) {
    throw new Error(`External scene folder not found: ${opts.sceneDir || '(empty)'}`);
  }
  const existingFiles = await listSceneFiles(sceneDir);
  const check = validateCodeShortConfig(
    { ...opts, sceneDir },
    { existingFiles },
  );
  if (!check.ok) {
    throw new Error(`Invalid code-short scene configuration: ${check.errors.join(' ')}`);
  }

  const timingsData = await loadTimingsData(opts.timings, opts.timingsFile);
  if (!timingsData) {
    throw new Error('syncSceneFiles requires either timings (object/array) or timingsFile (path to timings.json).');
  }

  const bundle = generateSceneBundle(timingsData, {
    parts: opts.parts || {},
    outroHoldSec: check.config.outroHoldSec,
    fps: check.config.fps,
    keyframeCount: opts.keyframeCount || KEYFRAME_COUNT,
  });

  const linesJsFile = path.join(sceneDir, 'lines.js');
  const timingsJsFile = path.join(sceneDir, 'timings.js');
  const partsJsFile = path.join(sceneDir, 'parts.js');

  await Promise.all([
    atomicWrite(linesJsFile, bundle.linesJs),
    atomicWrite(timingsJsFile, bundle.timingsJs),
    atomicWrite(partsJsFile, bundle.partsJs),
  ]);

  return {
    sceneDir,
    config: check.config,
    warnings: check.warnings,
    linesJsFile,
    timingsJsFile,
    partsJsFile,
    runtime: bundle.runtime,
    keyframeTimes: bundle.keyframeTimes,
    timingsSignature: bundle.timingsSignature,
    lineCount: bundle.lineCount,
  };
}

/**
 * Exports an English voice audition sample (`voice-sample-en.mp3`) from narration WAV via FFmpeg.
 */
export async function exportVoiceSample(opts = {}) {
  const narrationWav = path.resolve(String(opts.narrationWav || ''));
  if (!opts.narrationWav || !(await isFile(narrationWav))) {
    throw new Error(`Narration WAV not found: ${opts.narrationWav || '(empty)'}`);
  }
  const outputFile = opts.outputFile
    ? path.resolve(String(opts.outputFile))
    : path.join(path.resolve(String(opts.outputDir || path.dirname(narrationWav))), 'voice-sample-en.mp3');
  const bitrate = String(opts.bitrate || '192k');
  const ffmpeg = await resolveFfmpeg(opts.ffmpeg);
  const runFfmpeg = makeFfmpegRunner(ffmpeg);

  await mkdir(path.dirname(outputFile), { recursive: true });
  const partial = `${outputFile}.part.mp3`;
  try {
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', narrationWav,
      '-vn',
      '-ar', String(CODE_SHORT_MIX_DEFAULTS.audioRate),
      '-c:a', 'libmp3lame',
      '-b:a', bitrate,
      '-map_metadata', '-1',
      partial,
    ]);
    await safeRename(partial, outputFile);
  } finally {
    await rm(partial, { force: true }).catch(() => {});
  }

  const probe = await probeFfmpegStderr(runFfmpeg, outputFile);
  const info = await stat(outputFile);
  return {
    file: outputFile,
    durationSec: parseFfmpegDuration(probe),
    bytes: info.size,
  };
}

// ---------------------------------------------------------------------------
// Built-in FFmpeg 12-frame keyframes.jpg Contact Sheet Builder + Auto Cleanup
// ---------------------------------------------------------------------------

function extractTimeFromStillPath(filePath, fallbackIndex) {
  const m = /f-([\d.]+)\.[a-z0-9]+$/i.exec(path.basename(String(filePath)));
  return m ? Number(m[1]) : fallbackIndex;
}

/**
 * Stitches up to 12 keyframe PNG stills into a 6x2 `keyframes.jpg` contact sheet using pure FFmpeg (zero Pillow),
 * optionally copies it to secondary destinations, and AUTO-DELETES temp `kf/*.png` stills after stitching.
 */
export async function stitchKeyframeSheet(opts = {}) {
  const rawStills = Array.isArray(opts.stills) ? opts.stills : [];
  if (!rawStills.length) {
    throw new Error('stitchKeyframeSheet requires at least one keyframe still.');
  }

  const cols = Number(opts.cols) || KEYFRAME_GRID.cols;
  const rows = Number(opts.rows) || KEYFRAME_GRID.rows;
  const maxTiles = Math.max(1, cols * rows);
  const tileWidth = Number(opts.tileWidth) || KEYFRAME_GRID.tileWidth;
  const tileHeight = Number(opts.tileHeight) || KEYFRAME_GRID.tileHeight;

  const normalized = rawStills
    .map((entry, idx) => {
      if (typeof entry === 'string') {
        return { file: path.resolve(entry), timeSec: extractTimeFromStillPath(entry, idx) };
      }
      return {
        file: path.resolve(String(entry.file || '')),
        timeSec: Number.isFinite(Number(entry.timeSec)) ? Number(entry.timeSec) : extractTimeFromStillPath(entry.file, idx),
      };
    })
    .filter((item) => item.file);

  const selected = normalized.slice(0, maxTiles);
  for (const item of selected) {
    if (!(await isFile(item.file))) {
      throw new Error(`Keyframe still not found: ${item.file}`);
    }
  }

  const outputFile = path.resolve(String(opts.outputFile || ''));
  if (!opts.outputFile) throw new Error('stitchKeyframeSheet requires outputFile.');
  await mkdir(path.dirname(outputFile), { recursive: true });

  const ffmpeg = await resolveFfmpeg(opts.ffmpeg);
  const runFfmpeg = makeFfmpegRunner(ffmpeg);
  const fontPath = opts.labels === false ? '' : await resolveFontFile(opts.fontFile);
  const scratchDir = await mkdtemp(path.join(tmpdir(), 'flows-kf-grid-'));

  const buildSheet = async (useLabels) => {
    const inputs = [];
    const steps = [];
    const textWrites = [];
    const fontEsc = fontPath ? escapeFfmpegFilterPath(fontPath) : '';

    for (let i = 0; i < selected.length; i += 1) {
      const item = selected[i];
      inputs.push('-i', item.file);
      let chain = `[${i}:v]scale=${tileWidth}:${tileHeight}:force_original_aspect_ratio=decrease,pad=${tileWidth}:${tileHeight}:(ow-iw)/2:(oh-ih)/2:color=#0c1018,setsar=1,format=rgb24`;
      if (useLabels && fontPath) {
        const lblFile = path.join(scratchDir, `lbl-${i}.txt`);
        const lblText = `${Number(item.timeSec).toFixed(2)}s`;
        textWrites.push(writeFile(lblFile, lblText, 'utf8'));
        chain += `,drawbox=x=8:y=8:w=108:h=30:color=#10141c@0.85:t=fill,drawtext=fontfile=${fontEsc}:textfile=${escapeFfmpegFilterPath(lblFile)}:expansion=none:x=16:y=13:fontsize=20:fontcolor=#ffe060`;
      }
      chain += `[t${i}]`;
      steps.push(chain);
    }

    const concatInputs = selected.map((_, i) => `[t${i}]`).join('');
    steps.push(`${concatInputs}concat=n=${selected.length}:v=1:a=0,tile=${cols}x${rows}:color=#0c1018[sheet]`);

    await Promise.all(textWrites);
    const graphFile = path.join(scratchDir, `grid-${useLabels ? 'lbl' : 'nolbl'}.txt`);
    await writeFile(graphFile, steps.join(';'), 'utf8');

    const partial = `${outputFile}.part.jpg`;
    try {
      await runFfmpeg([
        '-hide_banner', '-loglevel', 'error', '-y',
        ...inputs,
        '-filter_complex_script', graphFile,
        '-map', '[sheet]',
        '-frames:v', '1',
        '-q:v', String(Number(opts.quality) || 2),
        partial,
      ]);
      await safeRename(partial, outputFile);
    } finally {
      await rm(partial, { force: true }).catch(() => {});
    }
  };

  try {
    try {
      await buildSheet(Boolean(fontPath));
    } catch (err) {
      if (!fontPath) throw err;
      await buildSheet(false);
    }
  } finally {
    await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
  }

  // Copy keyframes.jpg to any extra target locations (e.g. sceneDir and outputDir)
  const extraCopies = [];
  for (const dstRaw of Array.isArray(opts.copyTo) ? opts.copyTo : []) {
    const dst = path.resolve(String(dstRaw || ''));
    if (!dstRaw || dst.toLowerCase() === outputFile.toLowerCase()) continue;
    await mkdir(path.dirname(dst), { recursive: true });
    await copyFile(outputFile, dst);
    extraCopies.push(dst);
  }

  // AUTO-DELETE temp kf/*.png stills after successful stitching so disk never fills!
  let cleanedTempCount = 0;
  if (opts.deleteTempStills !== false) {
    for (const item of normalized) {
      try {
        await rm(item.file, { force: true });
        cleanedTempCount += 1;
      } catch { /* ignore */ }
    }
    if (opts.removeEmptyStillDir) {
      const stillDir = path.resolve(String(opts.removeEmptyStillDir));
      try {
        const remaining = await readdir(stillDir);
        if (remaining.length === 0) {
          await rm(stillDir, { recursive: true, force: true });
        }
      } catch { /* ignore */ }
    }
  }

  const info = await stat(outputFile);
  return {
    file: outputFile,
    copyTo: extraCopies,
    width: cols * tileWidth,
    height: rows * tileHeight,
    tileCount: selected.length,
    bytes: info.size,
    cleanedTempCount,
  };
}

// ---------------------------------------------------------------------------
// Headless Chromium / CDP Capture Engine (2D & 3D Modes)
// ---------------------------------------------------------------------------

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function getHttpJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (err) { reject(err); }
      });
    }).on('error', reject);
  });
}

function startStaticSceneServer(sceneDir, entryHtml = 'index.html') {
  const root = path.resolve(sceneDir);
  const rootPrefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  const server = http.createServer(async (req, res) => {
    try {
      const urlPath = decodeURIComponent(String(req.url || '/').split('?')[0]);
      const rel = urlPath === '/' ? entryHtml : urlPath.replace(/^\/+/, '');
      const full = path.resolve(root, rel);
      const inside = process.platform === 'win32'
        ? (full.toLowerCase() === root.toLowerCase() || full.toLowerCase().startsWith(rootPrefix.toLowerCase()))
        : (full === root || full.startsWith(rootPrefix));
      if (!inside) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const data = await readFile(full);
      const mime = MIME_TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function killProcessTree(proc) {
  if (!proc?.pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/F', '/T', '/PID', String(proc.pid)], { stdio: 'ignore', windowsHide: true });
    } else {
      proc.kill('SIGKILL');
    }
  } catch { /* ignore */ }
}

async function withCdpScenePage(opts, task) {
  const chromeBin = await resolveChromeBinary(opts.chrome);
  if (!chromeBin) {
    throw new Error('Chrome or Chromium was not found on this PC. Set chrome path in settings or CHROME_PATH.');
  }
  const sceneDir = path.resolve(String(opts.sceneDir));
  const entryHtml = String(opts.entryHtml || 'index.html');
  const width = Number(opts.width) || CODE_SHORT_WIDTH;
  const height = Number(opts.height) || CODE_SHORT_HEIGHT;
  const renderMode = String(opts.renderMode || '2d').toLowerCase();

  const { server, port: httpPort } = await startStaticSceneServer(sceneDir, entryHtml);
  const debugPort = await getFreePort();
  const profileDir = await mkdtemp(path.join(tmpdir(), 'flows-cdp-short-'));

  const gpuFlags = renderMode === '3d'
    ? (opts.softwareWebgl
        ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
        : ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'])
    : (opts.useGpu
        ? ['--use-gl=angle', '--use-angle=d3d11', '--enable-gpu-rasterization', '--ignore-gpu-blocklist']
        : ['--disable-gpu']);

  const chromeArgs = [
    '--headless=new',
    ...gpuFlags,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ];

  const chromeProc = spawn(chromeBin, chromeArgs, { stdio: 'ignore', windowsHide: true });
  let ws = null;

  try {
    let tab = null;
    for (let i = 0; i < 80 && !tab; i += 1) {
      try {
        const tabs = await getHttpJson(`http://127.0.0.1:${debugPort}/json/list`);
        tab = Array.isArray(tabs) ? tabs.find((x) => x.type === 'page' && x.webSocketDebuggerUrl) : null;
      } catch { /* wait for Chrome */ }
      if (!tab) await sleep(150);
    }
    if (!tab) throw new Error('Headless Chromium did not open a DevTools target in time.');

    ws = new WebSocket(tab.webSocketDebuggerUrl);
    let seq = 1;
    const pending = new Map();
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', (ev) => reject(new Error(ev?.message || 'CDP WebSocket error')), { once: true });
    });
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      }
    });

    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = seq++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression, awaitPromise = false) => {
      const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
      if (res.exceptionDetails) {
        throw new Error(`Scene script error: ${JSON.stringify(res.exceptionDetails).slice(0, 400)}`);
      }
      return res.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    // Deterministic seeded Math.random before page scripts execute (matches render_fast.js).
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: '(()=>{let a=20261128;Math.random=function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};})();',
    });
    await send('Page.navigate', { url: `http://127.0.0.1:${httpPort}/` });

    let ready = false;
    for (let i = 0; i < 400 && !ready; i += 1) {
      try {
        ready = Boolean(await evaluate('window.READY===true || (typeof window.seek==="function" && typeof window.DUR==="number")'));
      } catch { /* loading */ }
      if (!ready) await sleep(100);
    }
    if (!ready) throw new Error('Scene page did not report window.READY === true.');

    await evaluate('Promise.resolve(window.TITLEFONTS).then(()=>1)', true);
    if (opts.titleOnly) {
      await evaluate('window.NOCAP=true;window.TITLEONLY=true;1');
    }

    const grabPng = async (t) => {
      const b64 = await evaluate(`(function(){window.seek(${Number(t)});const cv=document.getElementById('c')||document.querySelector('canvas');if(!cv)throw new Error('Scene page has no canvas element.');return cv.toDataURL('image/png').slice(22);})()`);
      return Buffer.from(String(b64), 'base64');
    };

    const pageDuration = await evaluate('Number(window.DUR) || 0');
    return await task({ evaluate, grabPng, pageDuration, send });
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    killProcessTree(chromeProc);
    try { server.closeAllConnections?.(); server.close(); } catch { /* ignore */ }
    await sleep(150);
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function captureStillsViaCdp(opts) {
  const { times, outDir, titleOnly = false } = opts;
  await mkdir(outDir, { recursive: true });
  return withCdpScenePage({ ...opts, titleOnly }, async ({ grabPng, pageDuration }) => {
    const written = [];
    for (const t of times) {
      const buf = await grabPng(t);
      const file = path.join(outDir, `f-${Number(t).toFixed(2)}.png`);
      await writeFile(file, buf);
      written.push({ file, timeSec: Number(t) });
    }
    return { stills: written, pageDuration };
  });
}

async function renderVideoViaCdp(opts) {
  const ffmpeg = await resolveFfmpeg(opts.ffmpeg);
  if (typeof ffmpeg !== 'string') {
    throw new Error('CDP full video render requires a file path to the FFmpeg executable.');
  }
  const fps = Number(opts.fps) || CODE_SHORT_FPS;
  const outputVideo = path.resolve(String(opts.outputVideo));
  await mkdir(path.dirname(outputVideo), { recursive: true });

  return withCdpScenePage({ ...opts, titleOnly: false }, async ({ grabPng, pageDuration }) => {
    const dur = Number(opts.durationSec) > 0 ? Number(opts.durationSec) : pageDuration;
    if (!(dur > 0)) throw new Error('Scene duration (window.DUR) must be positive.');
    const totalFrames = Math.round(dur * fps);
    const partial = `${outputVideo}.part.mp4`;

    const ff = spawn(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'image2pipe', '-vcodec', 'png', '-framerate', String(fps), '-i', '-',
      '-c:v', 'libx264', '-preset', String(opts.preset || 'medium'), '-crf', String(opts.crf ?? 18),
      '-pix_fmt', 'yuv420p', '-r', String(fps), '-movflags', '+faststart',
      partial,
    ], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });

    let stderr = '';
    ff.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    const exitPromise = new Promise((resolve) => ff.on('close', resolve));

    try {
      for (let f = 0; f < totalFrames; f += 1) {
        const buf = await grabPng(Number((f / fps).toFixed(5)));
        if (!ff.stdin.write(buf)) {
          await new Promise((resolve) => ff.stdin.once('drain', resolve));
        }
        if (typeof opts.onProgress === 'function' && (f % 30 === 0 || f === totalFrames - 1)) {
          opts.onProgress({ frame: f + 1, totalFrames, progress: (f + 1) / totalFrames });
        }
      }
      ff.stdin.end();
      const code = await exitPromise;
      if (code !== 0) {
        throw new Error(`FFmpeg video encode failed (exit ${code}): ${stderr.trim()}`);
      }
      await safeRename(partial, outputVideo);
      return { videoFile: outputVideo, durationSec: dur, frames: totalFrames, fps };
    } catch (err) {
      try { ff.stdin.destroy(); ff.kill(); } catch { /* ignore */ }
      await rm(partial, { force: true }).catch(() => {});
      throw err;
    }
  });
}

// ---------------------------------------------------------------------------
// Preview Gate Runner (previewCodeShort)
// ---------------------------------------------------------------------------

/**
 * Preview Gate Runner:
 * - Binds external scene folder and writes synced lines.js / timings.js / parts.js
 * - Exports English voice-sample-en.mp3 when narrationWav is provided
 * - Renders 12 keyframe stills + title-only thumb.jpg (2D or 3D mode)
 * - Stitches 12-tile keyframes.jpg contact sheet via built-in FFmpeg grid builder
 * - AUTO-DELETES temp kf/*.png stills after stitching so disk never fills
 */
/**
 * Computes a lowercase hex MD5 digest for a Buffer or Uint8Array (for frame determinism checks).
 */
export function computeBufferMd5(buffer) {
  return createHash('md5').update(buffer).digest('hex');
}

/**
 * Verifies deterministic seek(t) rendering by capturing sample timestamps twice in separate passes
 * and asserting byte-identical MD5 hashes across both passes.
 */
export async function verifySeekDeterminism({
  captureStills,
  times = [0.5, 2.0],
  workDir,
  sceneDir,
  config = {},
  chrome,
  useGpu,
  softwareWebgl,
} = {}) {
  if (typeof captureStills !== 'function') {
    throw new Error('verifySeekDeterminism requires a captureStills function.');
  }
  for (const [lbl, val] of [['workDir', workDir], ['sceneDir', sceneDir]]) {
    const s = String(val || '');
    if (s && (s.includes('\0') || isUncPath(s))) {
      throw new Error(`${lbl} must be a local folder path.`);
    }
  }
  const cleanTimes = (Array.isArray(times) ? times : [])
    .map(Number)
    .filter((n) => Number.isFinite(n) && n >= 0);
  const sampleTimes = (cleanTimes.length ? cleanTimes : [0.5, 2.0]).slice(0, 4);
  const baseDir = path.resolve(String(workDir || sceneDir || tmpdir()));
  await mkdir(baseDir, { recursive: true });
  const dirA = await mkdtemp(path.join(baseDir, '.det-a-'));
  const dirB = await mkdtemp(path.join(baseDir, '.det-b-'));

  const hashPass = async (outDir) => {
    const res = await captureStills({
      ...config,
      sceneDir,
      times: sampleTimes,
      outDir,
      titleOnly: false,
      chrome,
      useGpu,
      softwareWebgl,
    });
    const list = Array.isArray(res) ? res : (res?.stills || []);
    const hashes = [];
    for (let i = 0; i < list.length; i += 1) {
      const file = typeof list[i] === 'string' ? list[i] : list[i]?.file;
      const t = typeof list[i] === 'object' && list[i]?.t != null ? list[i].t : sampleTimes[i];
      if (!file || !(await isFile(file))) {
        hashes.push({ t, md5: '' });
      } else {
        const buf = await readFile(file);
        hashes.push({ t, md5: computeBufferMd5(buf) });
      }
    }
    return hashes;
  };

  try {
    const passA = await hashPass(dirA);
    const passB = await hashPass(dirB);
    return {
      ...evaluateDeterminismCheck(passA, passB),
      passA,
      passB,
    };
  } finally {
    await rm(dirA, { recursive: true, force: true }).catch(() => {});
    await rm(dirB, { recursive: true, force: true }).catch(() => {});
  }
}

export async function previewCodeShort(opts = {}) {
  const rawSceneDir = String(opts.sceneDir || '');
  if (!rawSceneDir || rawSceneDir.includes('\0') || isUncPath(rawSceneDir)) {
    throw new Error('External scene folder must be a local folder path.');
  }
  const sceneDir = path.resolve(rawSceneDir);
  if (!(await isDir(sceneDir))) {
    throw new Error(`External scene folder not found: ${opts.sceneDir || '(empty)'}`);
  }
  const existingFiles = await listSceneFiles(sceneDir);
  const validated = validateCodeShortConfig({ ...opts, sceneDir }, { existingFiles });
  if (!validated.ok) {
    throw new Error(`Invalid code-short configuration: ${validated.errors.join(' ')}`);
  }

  const config = validated.config;
  const outputDir = path.resolve(String(opts.outputDir || config.outputDir || sceneDir));
  const workDir = path.resolve(String(opts.workDir || config.workDir || outputDir));
  await mkdir(outputDir, { recursive: true });
  await mkdir(workDir, { recursive: true });

  const ffmpeg = await resolveFfmpeg(opts.ffmpeg);
  const runFfmpeg = makeFfmpegRunner(ffmpeg);

  let synced = null;
  let runtime = null;
  let keyframeTimes = Array.isArray(opts.keyframeTimes) && opts.keyframeTimes.length
    ? opts.keyframeTimes.map(Number)
    : null;
  let timingsSignature = '';

  const timingsData = await loadTimingsData(opts.timings, opts.timingsFile || config.timingsFile);
  if (timingsData) {
    synced = await syncSceneFiles({
      ...config,
      sceneDir,
      timings: timingsData,
      parts: opts.parts || {},
      keyframeCount: opts.keyframeCount || KEYFRAME_COUNT,
    });
    runtime = synced.runtime;
    if (!keyframeTimes) keyframeTimes = synced.keyframeTimes;
    timingsSignature = synced.timingsSignature;
  } else if (!keyframeTimes) {
    // Fallback evenly distributed 12 timestamps when previewing before voice timings exist
    const fallbackDur = Number(opts.durationSec) > 0 ? Number(opts.durationSec) : 36;
    const count = Number(opts.keyframeCount) || KEYFRAME_COUNT;
    keyframeTimes = Array.from({ length: count }, (_, i) => Number((1 + (i * Math.max(1, fallbackDur - 1.6)) / Math.max(1, count - 1)).toFixed(2)));
    runtime = { totalSeconds: fallbackDur, fps: config.fps, frames: Math.round(fallbackDur * config.fps) };
  }

  let approvals = createApprovalState(opts.approvals || config.approvals);

  // Step A: Export English voice-sample-en.mp3 when narrationWav is available
  let voiceSample = null;
  const narrationWav = opts.narrationWav || config.narrationWav;
  if (narrationWav && opts.exportVoiceSample !== false) {
    voiceSample = await exportVoiceSample({
      narrationWav,
      outputFile: path.join(outputDir, 'voice-sample-en.mp3'),
      ffmpeg,
    });
    approvals = transitionApprovalState(approvals, 'voice_sample_exported', {
      voiceSampleFile: voiceSample.file,
      timingsSignature,
    });
  }

  // Step A2: Write optional MotionKit v1.1 campaign.js BEFORE capturing stills so scene renders with active campaign
  let campaignJsFile = '';
  if (opts.campaign && typeof opts.campaign === 'object') {
    campaignJsFile = path.join(sceneDir, 'campaign.js');
    await atomicWrite(campaignJsFile, generateCampaignJs(opts.campaign));
  }

  // Step B: Capture 12 keyframe stills + title-only thumb still in a temporary work folder
  const tempKfDir = await mkdtemp(path.join(workDir, '.kf-tmp-'));
  const thumbFile = path.join(outputDir, 'thumb.jpg');
  const keyframesFile = path.join(outputDir, 'keyframes.jpg');
  const thumbTime = Number.isFinite(Number(opts.thumbTimeSec)) ? Number(opts.thumbTimeSec) : DEFAULT_THUMB_TIME_SEC;

  let stitched;
  try {
    const captureStills = typeof opts.captureStills === 'function'
      ? opts.captureStills
      : captureStillsViaCdp;

    const kfResult = await captureStills({
      ...config,
      sceneDir,
      times: keyframeTimes,
      outDir: tempKfDir,
      titleOnly: false,
      chrome: opts.chrome,
      useGpu: opts.useGpu,
      softwareWebgl: opts.softwareWebgl,
    });
    const stillList = Array.isArray(kfResult) ? kfResult : (kfResult?.stills || []);
    if (!stillList.length) {
      throw new Error('Keyframe capture produced zero stills.');
    }

    // Capture title-only thumbnail still -> convert to thumb.jpg -> delete temp PNG
    const tempThumbDir = path.join(tempKfDir, 'thumb');
    await mkdir(tempThumbDir, { recursive: true });
    const thumbResult = await captureStills({
      ...config,
      sceneDir,
      times: [thumbTime],
      outDir: tempThumbDir,
      titleOnly: true,
      chrome: opts.chrome,
      useGpu: opts.useGpu,
      softwareWebgl: opts.softwareWebgl,
    });
    const thumbStills = Array.isArray(thumbResult) ? thumbResult : (thumbResult?.stills || []);
    const thumbSrc = typeof thumbStills[0] === 'string' ? thumbStills[0] : thumbStills[0]?.file;
    if (!thumbSrc || !(await isFile(thumbSrc))) {
      throw new Error('Title-only thumbnail capture did not produce a still image.');
    }

    const thumbPartial = `${thumbFile}.part.jpg`;
    try {
      await runFfmpeg([
        '-hide_banner', '-loglevel', 'error', '-y',
        '-i', thumbSrc,
        '-frames:v', '1',
        '-q:v', '2',
        thumbPartial,
      ]);
      await safeRename(thumbPartial, thumbFile);
    } finally {
      await rm(thumbPartial, { force: true }).catch(() => {});
      await rm(tempThumbDir, { recursive: true, force: true }).catch(() => {});
    }

    // Stitch 12-tile keyframes.jpg & auto-delete temp kf/*.png stills!
    const stillHashes = [];
    for (let i = 0; i < stillList.length; i += 1) {
      const item = stillList[i];
      const f = typeof item === 'string' ? item : item?.file;
      const t = typeof item === 'object' && item?.t != null ? item.t : keyframeTimes[i];
      if (f && (await isFile(f))) {
        const buf = await readFile(f);
        stillHashes.push({ t, md5: computeBufferMd5(buf) });
      }
    }

    let determinism = null;
    if (opts.checkDeterminism === true || (Array.isArray(opts.determinismTimes) && opts.determinismTimes.length)) {
      const detTimes = Array.isArray(opts.determinismTimes) && opts.determinismTimes.length
        ? opts.determinismTimes
        : [keyframeTimes[0], keyframeTimes[Math.floor(keyframeTimes.length / 2)]].filter((v) => v != null);
      determinism = await verifySeekDeterminism({
        captureStills,
        times: detTimes,
        workDir,
        sceneDir,
        config,
        chrome: opts.chrome,
        useGpu: opts.useGpu,
        softwareWebgl: opts.softwareWebgl,
      });
    }

    const mobileReadability = evaluateMobileReadability({
      width: config.width,
      height: config.height,
      ...(opts.mobileMetrics && typeof opts.mobileMetrics === 'object' ? opts.mobileMetrics : {}),
    });

    const copyTargets = [];
    if (opts.copyKeyframesToScene !== false && sceneDir.toLowerCase() !== outputDir.toLowerCase()) {
      copyTargets.push(path.join(sceneDir, 'keyframes.jpg'));
    }

    stitched = await stitchKeyframeSheet({
      stills: stillList,
      outputFile: keyframesFile,
      copyTo: copyTargets,
      deleteTempStills: true,
      removeEmptyStillDir: tempKfDir,
      ffmpeg,
      fontFile: opts.fontFile,
      labels: opts.labels !== false,
    });
    stitched._auditGate = {
      ok: Boolean(mobileReadability.ok && (!determinism || determinism.ok)),
      mobileReadability,
      determinism,
      stillHashes,
      ...(campaignJsFile ? { campaignJsFile } : {}),
    };
  } finally {
    // Guarantee zero leftover temp kf/*.png files or scratch folder on disk
    await rm(tempKfDir, { recursive: true, force: true }).catch(() => {});
  }

  approvals = transitionApprovalState(approvals, 'preview_rendered', {
    keyframesFile: stitched.file,
    thumbFile,
    timingsSignature,
  });

  let inlineImages;
  if (opts.includeInlineImages === true) {
    const [kfBuf, thBuf] = await Promise.all([readFile(stitched.file), readFile(thumbFile)]);
    inlineImages = [
      { data: kfBuf.toString('base64'), mimeType: 'image/jpeg', label: 'keyframes.jpg' },
      { data: thBuf.toString('base64'), mimeType: 'image/jpeg', label: 'thumb.jpg' },
    ];
  }

  return {
    ok: true,
    sceneDir,
    outputDir,
    workDir,
    tempKfDir,
    renderMode: config.renderMode,
    runtime,
    keyframeTimes,
    keyframesFile: stitched.file,
    keyframesWidth: stitched.width,
    keyframesHeight: stitched.height,
    keyframesTileCount: stitched.tileCount,
    keyframesBytes: stitched.bytes,
    thumbFile,
    voiceSampleFile: voiceSample?.file || '',
    syncedFiles: synced
      ? { linesJsFile: synced.linesJsFile, timingsJsFile: synced.timingsJsFile, partsJsFile: synced.partsJsFile }
      : null,
    cleanedTempCount: stitched.cleanedTempCount,
    warnings: validated.warnings,
    approvals,
    auditGate: stitched._auditGate,
    ...(inlineImages ? { inlineImages } : {}),
  };
}

// ---------------------------------------------------------------------------
// Two-Pass Loudnorm Audio Mix + Full Render Runner (renderCodeShort)
// ---------------------------------------------------------------------------

/**
 * Mixes narration WAV + optional music/master.wav with silent video.mp4 using two-pass loudnorm
 * (-14 LUFS, TP <= -1.0 dBTP, -map_metadata -1, +faststart) -> short.mp4.
 */
export async function mixCodeShortAudio(opts = {}) {
  const videoFile = path.resolve(String(opts.videoFile || ''));
  const narrationWav = path.resolve(String(opts.narrationWav || ''));
  const musicMasterWav = opts.musicMasterWav ? path.resolve(String(opts.musicMasterWav)) : '';
  const outputFile = path.resolve(String(opts.outputFile || ''));
  const workDir = path.resolve(String(opts.workDir || path.dirname(outputFile)));

  if (!opts.videoFile || !(await isFile(videoFile))) {
    throw new Error(`Rendered video.mp4 not found: ${opts.videoFile || '(empty)'}`);
  }
  if (!opts.narrationWav || !(await isFile(narrationWav))) {
    throw new Error(`Narration WAV not found: ${opts.narrationWav || '(empty)'}`);
  }
  if (musicMasterWav && !(await isFile(musicMasterWav))) {
    throw new Error(`Music master.wav not found: ${musicMasterWav}`);
  }
  if (!opts.outputFile) {
    throw new Error('mixCodeShortAudio requires outputFile.');
  }

  await mkdir(path.dirname(outputFile), { recursive: true });
  await mkdir(workDir, { recursive: true });

  const ffmpeg = await resolveFfmpeg(opts.ffmpeg);
  const runFfmpeg = makeFfmpegRunner(ffmpeg);

  const videoProbe = await probeFfmpegStderr(runFfmpeg, videoFile);
  const videoDur = parseFfmpegDuration(videoProbe);
  if (!(videoDur > 0)) {
    throw new Error(`Could not determine video duration for ${videoFile}.`);
  }

  let musicDur = null;
  if (musicMasterWav) {
    const musicProbe = await probeFfmpegStderr(runFfmpeg, musicMasterWav);
    musicDur = parseFfmpegDuration(musicProbe);
  }

  const mixCfg = { ...CODE_SHORT_MIX_DEFAULTS, ...(opts.mixOptions || {}) };
  let targetDur = Number(opts.durationSec) > 0 ? Number(opts.durationSec) : videoDur;
  if (opts.capToMusicTail === true && musicDur > 0) {
    targetDur = Math.min(targetDur, musicDur + mixCfg.musicTailPadSec);
  }
  targetDur = Math.round(targetDur * 1000) / 1000;

  const premixWav = path.join(workDir, `mix_pre_${process.pid}_${Date.now()}.wav`);
  const partialMp4 = `${outputFile}.part.mp4`;

  try {
    // Stage 1: Narration + sidechain-ducked music -> 48 kHz 24-bit premix WAV
    const { filterComplex } = buildMixFilterGraph(targetDur, {
      ...mixCfg,
      hasMusic: Boolean(musicMasterWav),
    });

    const premixArgs = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', narrationWav,
      ...(musicMasterWav ? ['-i', musicMasterWav] : []),
      '-filter_complex', filterComplex,
      '-map', '[a]',
      '-t', String(targetDur),
      '-c:a', 'pcm_s24le',
      premixWav,
    ];
    await runFfmpeg(premixArgs);

    // Stage 2: Loudnorm pass 1 (measure I, TP, LRA, thresh, offset)
    const pass1Stderr = await runFfmpeg([
      '-hide_banner',
      '-i', premixWav,
      '-af', `loudnorm=I=${mixCfg.targetLufs}:TP=${mixCfg.targetTruePeakDb}:LRA=${mixCfg.targetLra}:print_format=json`,
      '-f', 'null',
      '-',
    ]);
    const measured = parseLoudnormJson(pass1Stderr);

    // Stage 3: Loudnorm pass 2 (linear) + true-peak limiter + exact duration pad/trim + clean MP4 mux
    const afPass2 = buildSecondPassLoudnormFilter(measured, targetDur, mixCfg);
    const shouldReencodeVideo = opts.reencodeVideo === true || targetDur < videoDur - 0.05;
    const videoArgs = shouldReencodeVideo
      ? ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(Number(opts.fps) || CODE_SHORT_FPS)]
      : ['-c:v', 'copy'];

    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', videoFile,
      '-i', premixWav,
      '-map', '0:v:0',
      '-map', '1:a:0',
      '-af', afPass2,
      '-t', String(targetDur),
      ...videoArgs,
      '-c:a', 'aac',
      '-b:a', String(mixCfg.audioBitrate),
      '-ar', String(mixCfg.audioRate),
      '-map_metadata', '-1',
      '-movflags', '+faststart',
      partialMp4,
    ]);

    await safeRename(partialMp4, outputFile);
  } finally {
    await rm(premixWav, { force: true }).catch(() => {});
    await rm(partialMp4, { force: true }).catch(() => {});
  }

  // Measure final output loudness & true peak via ebur128
  let measureStderr = await runFfmpeg([
    '-hide_banner',
    '-i', outputFile,
    '-af', 'ebur128=peak=true',
    '-f', 'null',
    '-',
  ]);
  let ebu = parseEbur128(measureStderr);

  // Guard against FFmpeg loudnorm short-clip offset drift or hot true peaks (> -1.0 dBTP):
  // apply one audio-only linear trim + true-peak limiter pass (-c:v copy) so output always lands on target.
  const lufsOff = Number.isFinite(ebu.lufs) && Math.abs(ebu.lufs - mixCfg.targetLufs) > 0.35;
  const peakHigh = Number.isFinite(ebu.truePeakDb) && ebu.truePeakDb > -1.0;
  if ((lufsOff || peakHigh) && opts.autoTrimGuard !== false) {
    const gainDb = Number.isFinite(ebu.lufs) ? Math.round((mixCfg.targetLufs - ebu.lufs) * 100) / 100 : 0;
    const trimAf = [
      ...(Math.abs(gainDb) >= 0.05 ? [`volume=${gainDb}dB`] : []),
      'aresample=192000',
      'alimiter=limit=0.75:level=disabled:attack=1:release=50',
      `aresample=${mixCfg.audioRate}`,
      `apad,atrim=0:${targetDur}`,
    ].join(',');
    const trimPartial = `${outputFile}.trim.part.mp4`;
    try {
      await runFfmpeg([
        '-hide_banner', '-loglevel', 'error', '-y',
        '-i', outputFile,
        '-map', '0:v:0',
        '-map', '0:a:0',
        '-c:v', 'copy',
        '-af', trimAf,
        '-t', String(targetDur),
        '-c:a', 'aac',
        '-b:a', String(mixCfg.audioBitrate),
        '-ar', String(mixCfg.audioRate),
        '-map_metadata', '-1',
        '-movflags', '+faststart',
        trimPartial,
      ]);
      await safeRename(trimPartial, outputFile);
      measureStderr = await runFfmpeg([
        '-hide_banner',
        '-i', outputFile,
        '-af', 'ebur128=peak=true',
        '-f', 'null',
        '-',
      ]);
      ebu = parseEbur128(measureStderr);
    } finally {
      await rm(trimPartial, { force: true }).catch(() => {});
    }
  }

  const videoInfo = parseFfmpegVideoInfo(measureStderr);

  return {
    outputFile,
    lengthSec: videoInfo.durationSec ?? targetDur,
    width: videoInfo.width,
    height: videoInfo.height,
    fps: videoInfo.fps,
    lufs: ebu.lufs,
    truePeakDb: ebu.truePeakDb,
    lra: ebu.lra,
  };
}

/**
 * Full Render & Mix Runner:
 * - Enforces mandatory approval gates (voiceApproved + keyframesApproved) before doing any render work
 * - Renders 1080x1920 @ 30fps video.mp4 onto configurable project workDir
 * - Mixes narration + music/master.wav via two-pass loudnorm (-14 LUFS, TP <= -1.0 dBTP, -map_metadata -1, +faststart) -> short.mp4
 * - Writes POST.md with Fact notes & automatic UNCHECKED tagging
 * - Runs verifyCodeShort (ebur128 + optional Whisper check)
 */
export async function renderCodeShort(opts = {}) {
  const rawSceneDir = String(opts.sceneDir || '');
  if (!rawSceneDir || rawSceneDir.includes('\0') || isUncPath(rawSceneDir)) {
    throw new Error('External scene folder must be a local folder path.');
  }
  const sceneDir = path.resolve(rawSceneDir);
  if (!(await isDir(sceneDir))) {
    throw new Error(`External scene folder not found: ${opts.sceneDir || '(empty)'}`);
  }

  const existingFiles = await listSceneFiles(sceneDir);
  const validated = validateCodeShortConfig({ ...opts, sceneDir }, { existingFiles });
  if (!validated.ok) {
    throw new Error(`Invalid code-short configuration: ${validated.errors.join(' ')}`);
  }
  const config = validated.config;

  // Load timings first (if available) so we can verify approval signature is not stale
  const timingsData = await loadTimingsData(opts.timings, opts.timingsFile || config.timingsFile);
  const expectedTimingsSignature = timingsData ? computeTimingsSignature(timingsData) : '';

  // MANDATORY APPROVAL GATE CHECK — blocks render unless voiceApproved & keyframesApproved (or explicit override)
  const approvals = createApprovalState(opts.approvals || config.approvals);
  const gateVerdict = assertRenderGatesApproved(approvals, {
    allowExplicitOverride: Boolean(opts.allowExplicitOverride),
    expectedTimingsSignature,
  });

  const outputDir = path.resolve(String(opts.outputDir || config.outputDir || sceneDir));
  const workDir = path.resolve(String(opts.workDir || config.workDir || outputDir));
  await mkdir(outputDir, { recursive: true });
  await mkdir(workDir, { recursive: true });

  // Sync lines.js / timings.js / parts.js when timings are provided
  let runtime = null;
  if (timingsData) {
    const synced = await syncSceneFiles({
      ...config,
      sceneDir,
      timings: timingsData,
      parts: opts.parts || {},
    });
    runtime = synced.runtime;
  }

  const runRenderBody = async () => {
    // Step 1: Render 1080x1920 @ 30fps video.mp4 onto configurable workDir (or reuse supplied videoFile)
    let videoFile = opts.videoFile ? path.resolve(String(opts.videoFile)) : '';
    let renderedFreshVideo = false;
    if (!videoFile) {
      videoFile = path.join(workDir, `${config.slug}-video.mp4`);
      const renderFn = typeof opts.renderVideo === 'function' ? opts.renderVideo : renderVideoViaCdp;
      const rendered = await renderFn({
        ...config,
        sceneDir,
        outputVideo: videoFile,
        durationSec: opts.durationSec || runtime?.totalSeconds || 0,
        ffmpeg: opts.ffmpeg,
        chrome: opts.chrome,
        useGpu: opts.useGpu,
        softwareWebgl: opts.softwareWebgl,
        onProgress: opts.onProgress,
      });
      if (rendered?.videoFile) videoFile = path.resolve(String(rendered.videoFile));
      renderedFreshVideo = true;
    }

    // Step 2: Two-pass loudnorm mix -> outputDir/short.mp4
    const shortFile = path.join(outputDir, 'short.mp4');
    const mix = await mixCodeShortAudio({
      videoFile,
      narrationWav: opts.narrationWav || config.narrationWav,
      musicMasterWav: opts.musicMasterWav || config.musicMasterWav,
      outputFile: shortFile,
      workDir,
      ffmpeg: opts.ffmpeg,
      durationSec: opts.durationSec || undefined,
      fps: config.fps,
      capToMusicTail: opts.capToMusicTail,
      reencodeVideo: opts.reencodeVideo,
      mixOptions: opts.mixOptions,
    });

    // Clean intermediate silent video.mp4 once short.mp4 succeeds (unless caller asked to keep it)
    if (renderedFreshVideo && opts.keepIntermediateVideo !== true) {
      await rm(videoFile, { force: true }).catch(() => {});
    }

    // Step 3: Write POST.md with Fact notes + automatic UNCHECKED tagging
    const postMeta = {
      ...(opts.post || {}),
      slug: config.slug,
      title: opts.post?.title || config.title,
      narrator: opts.post?.narrator || config.narrator || 'Narrator',
      width: mix.width || config.width,
      height: mix.height || config.height,
      lengthSec: mix.lengthSec,
      lufs: mix.lufs,
    };
    const factInfo = formatFactNotes(postMeta.facts);
    const postMarkdown = generatePostMd(postMeta);
    const postFile = path.join(outputDir, 'POST.md');
    await atomicWrite(postFile, postMarkdown);

    // Step 4: Verify finished short.mp4 (ebur128 + optional Whisper)
    const qa = opts.skipVerify === true
      ? null
      : await verifyCodeShort({
          shortFile,
          timings: timingsData || undefined,
          timingsFile: timingsData ? undefined : (opts.timingsFile || config.timingsFile),
          expectedDurationSec: opts.expectedDurationSec ?? runtime?.totalSeconds ?? mix.lengthSec,
          expectedWidth: config.width,
          expectedHeight: config.height,
          uncheckedFactCount: factInfo.uncheckedCount,
          ffmpeg: opts.ffmpeg,
          transcribe: opts.transcribe,
          whisperPython: opts.whisperPython,
          whisperModel: opts.whisperModel,
          heardText: opts.heardText,
          whisperMatchPct: opts.whisperMatchPct,
          requireWhisper: opts.requireWhisper,
          checkJsonFile: opts.checkJsonFile,
          thresholds: opts.thresholds,
        });

    return {
      ok: qa ? qa.ok : true,
      slug: config.slug,
      sceneDir,
      outputDir,
      workDir,
      shortFile,
      postFile,
      keyframesFile: approvals.keyframesFile || path.join(outputDir, 'keyframes.jpg'),
      thumbFile: approvals.thumbFile || path.join(outputDir, 'thumb.jpg'),
      gateVerdict,
      mix,
      factNotes: { verifiedCount: factInfo.verifiedCount, uncheckedCount: factInfo.uncheckedCount },
      qa,
      approvals,
    };
  };

  // Respect optional single-GPU mutex queue when provided by Studio main process
  if (typeof opts.onGpu === 'function') {
    return opts.onGpu(runRenderBody);
  }
  return runRenderBody();
}

// ---------------------------------------------------------------------------
// Verification Runner (verifyCodeShort)
// ---------------------------------------------------------------------------

async function runWhisperCli(mp4File, { whisperPython, whisperModel, device = 'cpu', computeType = 'int8' }) {
  const pyCode = [
    'import sys, json',
    'if hasattr(sys.stdout, "reconfigure"): sys.stdout.reconfigure(encoding="utf-8")',
    'from faster_whisper import WhisperModel',
    'model_path, audio_path, dev, ctype = sys.argv[1:5]',
    'wm = WhisperModel(model_path, device=dev, compute_type=ctype)',
    'segs, _ = wm.transcribe(audio_path, language="en", beam_size=5, condition_on_previous_text=False, no_speech_threshold=0.6)',
    'print(json.dumps({"heard": " ".join(s.text.strip() for s in segs)}, ensure_ascii=False))',
  ].join('\n');

  const env = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    ...(device === 'cpu' ? { CUDA_VISIBLE_DEVICES: '-1' } : {}),
  };
  const { stdout } = await runExec(whisperPython, ['-B', '-c', pyCode, whisperModel, mp4File, device, computeType], { env });
  const lastLine = stdout.trim().split(/\r?\n/).pop() || '{}';
  const parsed = JSON.parse(lastLine);
  return String(parsed.heard || '');
}

/**
 * Verifies a finished `short.mp4` via FFmpeg `ebur128=peak=true` + stream probe + optional Whisper word-match check.
 */
export async function verifyCodeShort(opts = {}) {
  const shortFile = path.resolve(String(opts.shortFile || opts.file || ''));
  if (!(opts.shortFile || opts.file) || !(await isFile(shortFile))) {
    throw new Error(`Short video file not found: ${opts.shortFile || opts.file || '(empty)'}`);
  }

  const ffmpeg = await resolveFfmpeg(opts.ffmpeg);
  const runFfmpeg = makeFfmpegRunner(ffmpeg);

  const stderr = await runFfmpeg([
    '-hide_banner',
    '-i', shortFile,
    '-af', 'ebur128=peak=true',
    '-f', 'null',
    '-',
  ]);
  const videoInfo = parseFfmpegVideoInfo(stderr);
  const ebu = parseEbur128(stderr);

  const timingsData = await loadTimingsData(opts.timings, opts.timingsFile);
  let expectedDurationSec = opts.expectedDurationSec != null ? Number(opts.expectedDurationSec) : null;
  if (expectedDurationSec === null && timingsData) {
    expectedDurationSec = computeShortDuration(timingsData, {
      outroHoldSec: opts.outroHoldSec ?? OUTRO_HOLD_SECONDS,
    }).totalSeconds;
  }

  let heardText = opts.heardText != null ? String(opts.heardText) : null;
  let whisperMatchPct = opts.whisperMatchPct != null ? Number(opts.whisperMatchPct) : null;

  if (whisperMatchPct === null && heardText === null) {
    if (typeof opts.transcribe === 'function') {
      const res = await opts.transcribe(shortFile);
      heardText = typeof res === 'string' ? res : String(res?.heard ?? res?.text ?? '');
    } else if (opts.whisperPython && opts.whisperModel) {
      heardText = await runWhisperCli(shortFile, {
        whisperPython: opts.whisperPython,
        whisperModel: opts.whisperModel,
        device: opts.whisperDevice || 'cpu',
        computeType: opts.whisperComputeType || 'int8',
      });
    }
  }

  if (whisperMatchPct === null && heardText !== null) {
    if (timingsData) {
      const expected = buildExpectedScript(timingsData);
      whisperMatchPct = computeWordMatchPct(heardText, expected.text, { saidAsText: expected.saidAs });
    } else if (typeof opts.expectedScript === 'string' && opts.expectedScript.trim()) {
      whisperMatchPct = computeWordMatchPct(heardText, opts.expectedScript);
    }
  }

  const metrics = {
    file: shortFile,
    durationSec: videoInfo.durationSec,
    expectedDurationSec,
    width: videoInfo.width,
    height: videoInfo.height,
    fps: videoInfo.fps,
    lufs: ebu.lufs,
    truePeakDb: ebu.truePeakDb,
    lra: ebu.lra,
    whisperMatchPct,
    heardText,
    uncheckedFactCount: Number(opts.uncheckedFactCount) || 0,
  };

  const evaluation = checkCodeShortQA(metrics, {
    thresholds: opts.thresholds,
    requireWhisper: Boolean(opts.requireWhisper),
    expectedWidth: opts.expectedWidth || CODE_SHORT_WIDTH,
    expectedHeight: opts.expectedHeight || CODE_SHORT_HEIGHT,
  });

  const result = {
    ok: evaluation.ok,
    file: shortFile,
    metrics,
    checks: evaluation.checks,
    errors: evaluation.errors,
    warnings: evaluation.warnings,
    summary: evaluation.summary,
  };

  if (opts.checkJsonFile) {
    await atomicWrite(path.resolve(String(opts.checkJsonFile)), JSON.stringify(result, null, 2));
  }

  return result;
}

// ---------------------------------------------------------------------------
// MCP Tool Descriptors & Handler Factory
// ---------------------------------------------------------------------------

export const CODE_SHORT_MCP_TOOLS = Object.freeze([
  {
    name: 'code_short_preview',
    description: 'Preview Gate for a narrated Code-Drawn Short (external HTML/Canvas/Three.js scene folder): syncs lines.js/timings.js/parts.js from approved timings.json, exports English voice-sample-en.mp3, captures 12 keyframe stills + title-only thumb.jpg (2D or 3D mode), stitches keyframes.jpg via FFmpeg, and auto-deletes temp PNG stills so disk never fills. Inspect keyframes.jpg and audition voice-sample-en.mp3 before calling code_short_render.',
    inputSchema: {
      type: 'object',
      properties: {
        sceneDir: { type: 'string', description: 'Full path to the external HTML/Canvas/Three.js scene folder containing index.html.' },
        entryHtml: { type: 'string', description: 'Entry HTML file inside sceneDir (default index.html).' },
        renderMode: { type: 'string', enum: ['2d', '3d'], description: '2d canvas or 3d Three.js WebGL capture mode (default 2d).' },
        timingsFile: { type: 'string', description: 'Full path to approved English timings.json.' },
        narrationWav: { type: 'string', description: 'Optional full path to English narration.wav to export voice-sample-en.mp3.' },
        outputDir: { type: 'string', description: 'Output directory for keyframes.jpg, thumb.jpg, and voice-sample-en.mp3.' },
        workDir: { type: 'string', description: 'Configurable scratch/work directory (placed on the project output drive).' },
        outroHoldSec: { type: 'number', minimum: 0, maximum: 30, description: 'Outro hold added after last spoken line end (default 3.5 s).' },
        thumbTimeSec: { type: 'number', minimum: 0, description: 'Timestamp in seconds for title-only thumb.jpg (default 1.2 s).' },
        includeInlineImages: { type: 'boolean', description: 'Return keyframes.jpg and thumb.jpg inline for visual inspection (default true).' },
      },
      required: ['sceneDir'],
    },
  },
  {
    name: 'code_short_render',
    description: 'Full Render & Two-Pass Mix for a narrated Code-Drawn Short: enforces mandatory voiceApproved and keyframesApproved preview gates, renders 1080x1920 @ 30fps video.mp4 onto workDir, mixes narration + music/master.wav with two-pass loudnorm (-14 LUFS, TP <= -1.0 dBTP, -map_metadata -1, +faststart) -> short.mp4, writes POST.md with Fact notes (auto-tagging UNCHECKED sources), and runs verification.',
    inputSchema: {
      type: 'object',
      properties: {
        sceneDir: { type: 'string', description: 'Full path to the external scene folder containing index.html.' },
        entryHtml: { type: 'string', description: 'Entry HTML file inside sceneDir (default index.html).' },
        renderMode: { type: 'string', enum: ['2d', '3d'], description: '2d or 3d render mode.' },
        slug: { type: 'string', description: 'Short slug identifier.' },
        title: { type: 'string', description: 'Display title for POST.md.' },
        narrator: { type: 'string', description: 'Narrator label (for example S12 or F3).' },
        timingsFile: { type: 'string', description: 'Full path to approved English timings.json.' },
        narrationWav: { type: 'string', description: 'Full path to narration.wav.' },
        musicMasterWav: { type: 'string', description: 'Optional full path to music/master.wav.' },
        outputDir: { type: 'string', description: 'Final output folder for short.mp4 and POST.md.' },
        workDir: { type: 'string', description: 'Configurable work folder for intermediate video.mp4 and mix_pre.wav.' },
        approvals: {
          type: 'object',
          description: 'Approval gate state. Both voiceApproved and keyframesApproved must be true before render runs.',
          properties: {
            voiceApproved: { type: 'boolean' },
            keyframesApproved: { type: 'boolean' },
            timingsSignature: { type: 'string' },
            explicitUserConfirmation: { type: 'boolean' },
            confirmationReason: { type: 'string' },
          },
        },
        allowExplicitOverride: { type: 'boolean', description: 'Permit rendering when explicitUserConfirmation is recorded by the user.' },
        post: {
          type: 'object',
          description: 'Metadata and Fact notes for POST.md generation (unverified sources auto-tagged UNCHECKED).',
        },
        keepIntermediateVideo: { type: 'boolean', description: 'Keep silent video.mp4 after short.mp4 succeeds (default false).' },
      },
      required: ['sceneDir', 'narrationWav'],
    },
  },
  {
    name: 'code_short_verify',
    description: 'Verify a finished Code-Drawn Short (short.mp4) using FFmpeg ebur128 loudness/true-peak analysis, duration parity against timings.json (+ 3.5 s outro), resolution check, and optional Whisper word-match check (>= 98%).',
    inputSchema: {
      type: 'object',
      properties: {
        shortFile: { type: 'string', description: 'Full path to finished short.mp4.' },
        timingsFile: { type: 'string', description: 'Optional full path to approved timings.json for duration parity and Whisper comparison.' },
        expectedDurationSec: { type: 'number', minimum: 0.1, description: 'Optional explicit expected duration in seconds.' },
        requireWhisper: { type: 'boolean', description: 'Fail QA if Whisper word-match check is unavailable (default false).' },
        checkJsonFile: { type: 'string', description: 'Optional path to write JSON verification report.' },
      },
      required: ['shortFile'],
    },
  },
]);

const HOST_ONLY_RUNTIME_KEYS = Object.freeze([
  'ffmpeg',
  'chrome',
  'fontFile',
  'onGpu',
  'whisperPython',
  'whisperModel',
  'whisperDevice',
  'whisperComputeType',
  'transcribe',
  'captureStills',
  'renderVideo',
  'onProgress',
]);

function stripHostRuntimeArgs(args) {
  const clean = args && typeof args === 'object' ? { ...args } : {};
  for (const key of HOST_ONLY_RUNTIME_KEYS) {
    delete clean[key];
  }
  return clean;
}

/**
 * Creates MCP tool handler functions bound to Studio runtime dependencies (ffmpeg, chrome, onGpu, whisper, etc.).
 * External MCP caller arguments can never override host-injected executable paths or callbacks.
 */
export function createCodeShortToolHandlers(deps = {}) {
  const shared = {
    ffmpeg: deps.ffmpeg,
    chrome: deps.chrome,
    fontFile: deps.fontFile,
    onGpu: deps.onGpu,
    whisperPython: deps.whisperPython,
    whisperModel: deps.whisperModel,
    whisperDevice: deps.whisperDevice,
    whisperComputeType: deps.whisperComputeType,
    transcribe: deps.transcribe,
    captureStills: deps.captureStills,
    renderVideo: deps.renderVideo,
  };

  return {
    code_short_preview: async (args = {}) => {
      const safeArgs = stripHostRuntimeArgs(args);
      return previewCodeShort({
        ...safeArgs,
        ...shared,
        includeInlineImages: safeArgs.includeInlineImages !== false,
      });
    },
    code_short_render: async (args = {}) => renderCodeShort({
      ...stripHostRuntimeArgs(args),
      ...shared,
    }),
    code_short_verify: async (args = {}) => verifyCodeShort({
      ...stripHostRuntimeArgs(args),
      ...shared,
    }),
  };
}
