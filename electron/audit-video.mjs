// FFmpeg-only (zero GPU) Video Audit MP4 builder for Studio Storyboard & Studio Cut.
// Connects all beat frames/clips with synchronized voice, music, and SFX into a compact 720p preview MP4.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIMELINE_GAP_ERROR_SEC } from '../src/film-audit.mjs';
import { resolveFfmpeg } from './audit-sheet.mjs';
import { escapeFfmpegConcatPath, escapeFfmpegFilterPath, safeRename } from './safe-fs.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STILL_EXT = /\.(png|jpe?g|webp|bmp)$/i;
const AUDIO_ONLY_EXT = /\.(wav|mp3|m4a|aac|ogg|flac|opus)$/i;
const BORDER_PX = 6;

async function isFile(candidate) {
  if (!candidate) return false;
  try {
    return (await stat(candidate)).isFile();
  } catch {
    return false;
  }
}

function runExec(program, args, { maxBuffer = 64 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(program, args, { windowsHide: true, maxBuffer }, (error, stdout, stderr) => {
      if (error) {
        const msg = String(stderr || error.message || '').trim().split(/\r?\n/).slice(-3).join(' ');
        reject(Object.assign(new Error(msg || `Failed running ${path.basename(String(program))}`), { stderr: String(stderr || '') }));
      } else {
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      }
    });
  });
}

function makeRunner(ffmpeg) {
  if (typeof ffmpeg === 'function') {
    return async (args) => String((await ffmpeg(args)) ?? '');
  }
  const bin = String(ffmpeg || 'ffmpeg');
  return async (args) => {
    const { stderr } = await runExec(bin, args);
    return stderr;
  };
}

async function resolveFont(fontOption) {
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
  candidates.push('C:/Windows/Fonts/arial.ttf');
  candidates.push('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf');

  for (const c of candidates) {
    if (await isFile(c)) return c;
  }
  return '';
}

async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (true) {
      const idx = next;
      next += 1;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx], idx);
    }
  };
  const count = Math.min(Math.max(1, concurrency), Math.max(1, items.length));
  await Promise.all(Array.from({ length: count }, worker));
  return results;
}

function formatTs(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(s / 60);
  const rem = (s - mins * 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${rem}`;
}

function truncateText(text, maxChars) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > maxChars ? `${s.slice(0, Math.max(1, maxChars - 1))}…` : s;
}

function timestampSlug(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

async function archivePriorVideo(outputDir, baseName) {
  const targetName = `${baseName}-audit-preview.mp4`;
  const targetPath = path.join(outputDir, targetName);
  if (!(await isFile(targetPath))) return null;

  let existing = new Set();
  try {
    const entries = await readdir(outputDir);
    existing = new Set(entries);
  } catch { /* ignore */ }

  const ts = timestampSlug();
  let bump = 0;
  let destName;
  while (true) {
    const suffix = bump === 0 ? ts : `${ts}-${bump}`;
    destName = `${baseName}-audit-preview-prev-${suffix}.mp4`;
    if (!existing.has(destName)) break;
    bump += 1;
  }
  const destPath = path.join(outputDir, destName);
  await safeRename(targetPath, destPath);
  return destPath;
}

function targetSize(shape, maxWidth = 1280) {
  const mw = Math.max(320, Math.floor(Number(maxWidth) || 1280));
  if (shape === 'tall') {
    const w = Math.min(720, mw);
    const h = Math.round((w * 16) / 9 / 2) * 2;
    return { width: Math.floor(w / 2) * 2, height: h };
  }
  const w = Math.min(1280, mw);
  const h = Math.round((w * 9) / 16 / 2) * 2;
  return { width: Math.floor(w / 2) * 2, height: h };
}

function borderColorFor(status) {
  if (status === 'error') return '#ef4444';
  if (status === 'warn') return '#f59e0b';
  return '#2d3544';
}

function buildSegments(audit) {
  const beats = Array.isArray(audit?.beats) ? audit.beats : [];
  if (!beats.length) {
    return [{
      kind: 'empty',
      duration: 1,
      status: 'warn',
      title: 'NO BEATS',
      topLeft: 'NO BEATS IN AUDIT',
      topRight: 'EMPTY',
      caption: '',
      src: '',
      isStill: true,
      seek: 0,
      editOnly: true,
    }];
  }

  const segments = [];
  let cursor = 0;

  for (const beat of beats) {
    const start = Math.max(0, Number(beat.start) || 0);
    const dur = Math.max(0.1, Number(beat.duration) || 1);
    const end = Number(beat.end) > start ? Number(beat.end) : start + dur;

    if (audit.mode === 'cut' && start - cursor > TIMELINE_GAP_ERROR_SEC) {
      const gapDur = Math.round((start - cursor) * 1000) / 1000;
      segments.push({
        kind: 'gap',
        duration: gapDur,
        status: 'error',
        placeholderText: 'TIMELINE GAP',
        topLeft: `GAP  ${formatTs(cursor)}-${formatTs(start)} (${gapDur.toFixed(2)}s)`,
        topRight: 'GAP',
        caption: 'Black gap on timeline before next beat',
        src: '',
        isStill: true,
        seek: 0,
        editOnly: false,
      });
    }

    const frames = Array.isArray(beat.frames) && beat.frames.length
      ? beat.frames
      : (beat.framePath ? [beat.framePath] : []);
    const slots = frames.length ? frames : [''];
    const segDur = dur / slots.length;

    const numTag = `#${String(beat.index).padStart(2, '0')}`;
    const timeTag = `${formatTs(start)}-${formatTs(end)} (${dur.toFixed(1)}s)`;
    const emoTag = beat.emotion ? ` [${beat.emotion}]` : '';
    const badges = Array.isArray(beat.badges) && beat.badges.length
      ? beat.badges.join(' ')
      : 'PASS';

    for (let k = 0; k < slots.length; k += 1) {
      const src = String(slots[k] || '').trim();
      const frameTag = slots.length > 1 ? ` [Frame ${k + 1}/${slots.length}]` : '';
      const isStill = Boolean(src) && (STILL_EXT.test(src) || (slots.length === 1 && beat.isStill));
      const seek = isStill ? 0 : (Number(beat.in) || 0) + Math.min(0.25, Math.max(0, dur * 0.25));

      segments.push({
        kind: 'beat',
        duration: segDur,
        status: beat.status || 'pass',
        placeholderText: beat.editOnly ? 'EDIT ONLY' : 'MISSING FRAME',
        topLeft: truncateText(`${numTag}  ${timeTag}  ${beat.label || beat.fileName || beat.id}${frameTag}${emoTag}`, 92),
        topRight: truncateText(badges, 28),
        caption: truncateText(beat.line || '', 88),
        src,
        isStill,
        seek,
        editOnly: Boolean(beat.editOnly),
      });
    }

    cursor = Math.max(cursor, end);
  }

  return segments;
}

async function renderSlidePng(runFfmpeg, seg, idx, { width, height, fontPath, tmpDir }) {
  const outPng = path.join(tmpDir, `slide-${String(idx + 1).padStart(4, '0')}.png`);
  const innerW = width - BORDER_PX * 2;
  const innerH = height - BORDER_PX * 2;
  const borderCol = borderColorFor(seg.status);

  const srcExists = seg.kind === 'beat' && seg.src && (await isFile(seg.src));
  const useSource = Boolean(srcExists);

  // Prepare raw visual source (either image/video frame or clean colored placeholder)
  const rawBasePng = path.join(tmpDir, `raw-${String(idx + 1).padStart(4, '0')}.png`);
  const scaleFilter = `scale=w=${innerW}:h=${innerH}:force_original_aspect_ratio=decrease,pad=${innerW}:${innerH}:(ow-iw)/2:(oh-ih)/2:color=#0b0f17,setsar=1`;

  let extracted = false;
  if (useSource) {
    if (seg.isStill) {
      try {
        await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-i', seg.src, '-vf', scaleFilter, '-frames:v', '1', rawBasePng]);
        extracted = await isFile(rawBasePng);
      } catch { extracted = false; }
    } else {
      const attempts = seg.seek > 0 ? [seg.seek, 0] : [0];
      for (const ss of attempts) {
        try {
          await runFfmpeg([
            '-hide_banner', '-loglevel', 'error', '-y',
            ...(ss > 0 ? ['-ss', String(Math.round(ss * 1000) / 1000)] : []),
            '-i', seg.src,
            '-map', '0:v:0',
            '-vf', scaleFilter,
            '-frames:v', '1',
            rawBasePng,
          ]);
          extracted = await isFile(rawBasePng);
          if (extracted) break;
        } catch { extracted = false; }
      }
    }
  }

  const isGapOrMissing = !extracted;
  const phBg = seg.kind === 'gap' ? '#3b0a11' : (seg.editOnly ? '#1e293b' : '#4c1118');
  const phFg = seg.editOnly ? '#cbd5e1' : '#fecaca';
  const phText = seg.kind === 'gap' ? 'TIMELINE GAP' : (seg.placeholderText || 'MISSING FRAME');

  const textWrites = [];
  let textSeq = 0;
  const makeTxt = (content) => {
    const file = path.join(tmpDir, `s${idx + 1}-t${++textSeq}.txt`);
    textWrites.push(writeFile(file, String(content ?? ''), 'utf8'));
    return file;
  };

  const buildSlideGraph = (withText) => {
    const steps = [];
    let cur = '[0:v]';
    let padSeq = 0;
    const nextPad = () => `[p${++padSeq}]`;
    const push = (fn) => {
      const out = nextPad();
      steps.push(fn(cur, out));
      cur = out;
    };

    push((a, b) => `${a}pad=${width}:${height}:${BORDER_PX}:${BORDER_PX}:color=${borderCol}${b}`);

    // Top HUD bar
    const hudH = 52;
    push((a, b) => `${a}drawbox=x=${BORDER_PX}:y=${BORDER_PX}:w=${innerW}:h=${hudH}:color=#0b101b@0.82:t=fill${b}`);

    // Right status pill
    const pillColors = seg.status === 'error'
      ? { bg: '#7f1d1d', fg: '#fee2e2' }
      : seg.status === 'warn'
        ? { bg: '#78350f', fg: '#fef3c7' }
        : { bg: '#14532d', fg: '#dcfce7' };
    const pillW = Math.min(240, Math.max(84, 24 + seg.topRight.length * 9));
    const pillX = width - BORDER_PX - 12 - pillW;
    const pillY = BORDER_PX + 10;
    const pillH = 32;
    push((a, b) => `${a}drawbox=x=${pillX}:y=${pillY}:w=${pillW}:h=${pillH}:color=${pillColors.bg}@0.95:t=fill${b}`);

    // Bottom caption bar (when spoken line exists)
    const capH = 46;
    const capY = height - BORDER_PX - capH;
    if (seg.caption) {
      push((a, b) => `${a}drawbox=x=${BORDER_PX}:y=${capY}:w=${innerW}:h=${capH}:color=#0b101b@0.82:t=fill${b}`);
    }

    if (withText && fontPath) {
      const fontEsc = escapeFfmpegFilterPath(fontPath);
      const fontSize = width >= 1000 ? 18 : 15;
      const leftFile = makeTxt(seg.topLeft);
      const rightFile = makeTxt(seg.topRight);
      push((a, b) => `${a}drawtext=fontfile=${fontEsc}:textfile=${escapeFfmpegFilterPath(leftFile)}:expansion=none:x=${BORDER_PX + 14}:y=${BORDER_PX + 17}:fontsize=${fontSize}:fontcolor=#f1f5f9${b}`);
      push((a, b) => `${a}drawtext=fontfile=${fontEsc}:textfile=${escapeFfmpegFilterPath(rightFile)}:expansion=none:x=${pillX}+(${pillW}-text_w)/2:y=${pillY}+(${pillH}-text_h)/2:fontsize=${Math.max(12, fontSize - 3)}:fontcolor=${pillColors.fg}${b}`);

      if (isGapOrMissing) {
        const phFile = makeTxt(phText);
        push((a, b) => `${a}drawtext=fontfile=${fontEsc}:textfile=${escapeFfmpegFilterPath(phFile)}:expansion=none:x=(w-text_w)/2:y=(h-text_h)/2:fontsize=${width >= 1000 ? 34 : 26}:fontcolor=${phFg}${b}`);
      }

      if (seg.caption) {
        const capFile = makeTxt(seg.caption);
        push((a, b) => `${a}drawtext=fontfile=${fontEsc}:textfile=${escapeFfmpegFilterPath(capFile)}:expansion=none:x=(w-text_w)/2:y=${capY}+(${capH}-text_h)/2:fontsize=${fontSize}:fontcolor=#f8fafc${b}`);
      }
    }

    const last = steps.pop();
    steps.push(last.replace(/\[p\d+\]$/, '[slide]'));
    return steps.join(';');
  };

  const baseInput = isGapOrMissing
    ? ['-f', 'lavfi', '-i', `color=c=${phBg}:s=${innerW}x${innerH}:d=1`]
    : ['-i', rawBasePng];

  const runSlideGraph = async (withText) => {
    const graphText = buildSlideGraph(withText);
    await Promise.all(textWrites);
    const graphFile = path.join(tmpDir, `slide-graph-${idx + 1}-${withText ? 't' : 'n'}.txt`);
    await writeFile(graphFile, graphText, 'utf8');
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-y',
      ...baseInput,
      '-filter_complex_script', graphFile,
      '-map', '[slide]',
      '-frames:v', '1',
      outPng,
    ]);
  };

  try {
    await runSlideGraph(Boolean(fontPath));
  } catch (err) {
    if (!fontPath) throw err;
    await runSlideGraph(false);
  }

  return outPng;
}

async function hasAudioStream(runFfmpeg, ffprobe, file) {
  if (AUDIO_ONLY_EXT.test(file)) return true;
  if (ffprobe && typeof ffprobe === 'string') {
    try {
      const { stdout } = await runExec(ffprobe, [
        '-v', 'error',
        '-select_streams', 'a:0',
        '-show_entries', 'stream=codec_type',
        '-of', 'json',
        file,
      ], { maxBuffer: 2 * 1024 * 1024 });
      const parsed = JSON.parse(stdout);
      return Array.isArray(parsed?.streams) && parsed.streams.length > 0;
    } catch { /* fall through to ffmpeg -i */ }
  }
  try {
    const text = await runFfmpeg(['-hide_banner', '-i', file]);
    return /Stream\s+#\d+:\d+[^\n]*Audio:/i.test(text);
  } catch (err) {
    return /Stream\s+#\d+:\d+[^\n]*Audio:/i.test(String(err?.stderr || err?.message || ''));
  }
}

async function probeVideoSummary(ffprobe, runFfmpeg, file) {
  if (ffprobe && typeof ffprobe === 'string') {
    try {
      const { stdout } = await runExec(ffprobe, [
        '-v', 'error',
        '-show_format',
        '-show_streams',
        '-of', 'json',
        file,
      ], { maxBuffer: 4 * 1024 * 1024 });
      const parsed = JSON.parse(stdout);
      const streams = Array.isArray(parsed?.streams) ? parsed.streams : [];
      const v = streams.find((s) => s.codec_type === 'video');
      const dur = Number(parsed?.format?.duration) || Number(v?.duration) || 0;
      return {
        width: Number(v?.width) || 0,
        height: Number(v?.height) || 0,
        duration: dur,
      };
    } catch { /* fall back */ }
  }
  try {
    await runFfmpeg(['-hide_banner', '-i', file]);
  } catch (err) {
    const text = String(err?.stderr || err?.message || '');
    const mDur = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(text);
    const mDim = /Stream\s+#\d+:\d+[^\n]*Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})/.exec(text);
    return {
      width: mDim ? Number(mDim[1]) : 0,
      height: mDim ? Number(mDim[2]) : 0,
      duration: mDur ? Number(mDur[1]) * 3600 + Number(mDur[2]) * 60 + Number(mDur[3]) : 0,
    };
  }
  return { width: 0, height: 0, duration: 0 };
}

function trackVolume(track, hasVoice) {
  const role = String(track?.role || '').toLowerCase();
  const explicit = Number.isFinite(Number(track?.volume)) ? Number(track.volume) : null;
  if (role === 'voice') return explicit ?? 1.0;
  if (role === 'effects') return explicit ?? 0.7;
  if (role === 'music' || role === 'songs') {
    if (hasVoice) return explicit !== null && explicit < 0.22 ? explicit : 0.22;
    return explicit ?? 0.8;
  }
  if (hasVoice) return explicit !== null && explicit < 0.22 ? explicit : 0.22;
  return explicit ?? 0.5;
}

/**
 * Build a fast FFmpeg-only (zero GPU) 720p Video Audit MP4 connecting all beat frames/clips with synced audio.
 */
export async function buildAuditVideo(audit, options = {}) {
  if (!audit || !Array.isArray(audit.beats)) {
    throw new Error('buildAuditVideo requires an audit object with a beats array.');
  }

  const outputDir = path.resolve(String(options.outputDir || '.'));
  const baseName = String(options.baseName || 'film').replace(/[<>:"/\\|?*]+/g, '-').trim() || 'film';
  const fps = Math.max(1, Math.min(60, Math.round(Number(options.fps) || 24)));
  const ffmpeg = await resolveFfmpeg(options.ffmpeg);
  const runFfmpeg = makeRunner(ffmpeg);
  const fontPath = await resolveFont(options.fontFile);
  const { width, height } = targetSize(audit.shape, options.maxWidth);

  await mkdir(outputDir, { recursive: true });
  const archivedPrevious = options.overwrite === true
    ? null
    : await archivePriorVideo(outputDir, baseName);

  const segments = buildSegments(audit);
  const totalDuration = Math.max(
    0.1,
    Math.round(segments.reduce((sum, seg) => sum + seg.duration, 0) * 1000) / 1000,
  );

  // Filter audioTracks to existing files with actual audio streams
  const rawTracks = Array.isArray(options.audioTracks) ? options.audioTracks : [];
  const validTracks = [];
  for (const t of rawTracks) {
    const file = String(t?.file || '').trim();
    if (!file || !(await isFile(file))) continue;
    if (await hasAudioStream(runFfmpeg, options.ffprobe, file)) {
      validTracks.push({ ...t, file });
    }
  }

  const hasAudio = validTracks.length > 0;
  const audioTrackCount = validTracks.length;
  const outMp4 = path.join(outputDir, `${baseName}-audit-preview.mp4`);
  const tmpMp4 = path.join(outputDir, `${baseName}-audit-preview.${randomUUID()}.part.mp4`);
  const tmpDir = await mkdtemp(path.join(tmpdir(), 'flows-audit-vid-'));

  try {
    // 1. Render slide PNGs in bounded concurrency (4 at a time)
    const slidePaths = await mapPool(segments, 4, (seg, idx) => renderSlidePng(runFfmpeg, seg, idx, {
      width,
      height,
      fontPath,
      tmpDir,
    }));

    // 2. Write ffconcat manifest (repeat last file without duration at EOF so final slide holds)
    const concatLines = ['ffconcat version 1.0'];
    for (let i = 0; i < segments.length; i += 1) {
      concatLines.push(`file ${escapeFfmpegConcatPath(slidePaths[i])}`);
      concatLines.push(`duration ${segments[i].duration.toFixed(4)}`);
    }
    concatLines.push(`file ${escapeFfmpegConcatPath(slidePaths[slidePaths.length - 1])}`);
    const concatFile = path.join(tmpDir, 'slides.ffconcat');
    await writeFile(concatFile, `${concatLines.join('\n')}\n`, 'utf8');

    // 3. Build audio mix filtergraph in a UTF-8 script file
    const durStr = totalDuration.toFixed(3);
    const audioInputs = [];
    let audioGraph = '';
    if (hasAudio) {
      const hasVoice = validTracks.some((t) => String(t.role || '').toLowerCase() === 'voice');
      const chains = [];
      const labels = [];
      for (let i = 0; i < validTracks.length; i += 1) {
        const t = validTracks[i];
        audioInputs.push('-i', t.file);
        const inSec = Math.max(0, Number(t.in) || 0);
        const lenSec = Number(t.length) > 0 ? Number(t.length) : 0;
        const delayMs = Math.max(0, Math.round((Number(t.start) || 0) * 1000));
        const vol = trackVolume(t, hasVoice);

        const trimParts = [];
        if (inSec > 0) trimParts.push(`start=${inSec.toFixed(3)}`);
        if (lenSec > 0) trimParts.push(`duration=${lenSec.toFixed(3)}`);
        const trimFilter = trimParts.length ? `atrim=${trimParts.join(':')},` : '';
        const delayFilter = delayMs > 0 ? `,adelay=${delayMs}|${delayMs}` : '';
        const label = `[a${i}]`;
        labels.push(label);
        chains.push(
          `[${1 + i}:a]${trimFilter}asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${vol}${delayFilter}${label}`,
        );
      }
      chains.push(
        `${labels.join('')}amix=inputs=${validTracks.length}:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95,apad,atrim=0:${durStr}[aout]`,
      );
      audioGraph = chains.join(';');
    } else {
      audioGraph = `anullsrc=r=48000:cl=stereo,atrim=0:${durStr}[aout]`;
    }

    const audioGraphFile = path.join(tmpDir, 'audio-graph.txt');
    await writeFile(audioGraphFile, audioGraph, 'utf8');

    // 4. Single fast CPU encode pass, stripping all metadata
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'concat', '-safe', '0', '-i', concatFile,
      ...audioInputs,
      '-filter_complex_script', audioGraphFile,
      '-map', '0:v:0',
      '-map', '[aout]',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '24',
      '-r', String(fps),
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', '+faststart',
      '-map_metadata', '-1',
      '-shortest',
      tmpMp4,
    ]);

    await safeRename(tmpMp4, outMp4);
    const st = await stat(outMp4);
    const probed = await probeVideoSummary(options.ffprobe, runFfmpeg, outMp4);

    return {
      file: outMp4,
      width: probed.width || width,
      height: probed.height || height,
      fps,
      duration: probed.duration > 0 ? Math.round(probed.duration * 1000) / 1000 : totalDuration,
      bytes: st.size,
      hasAudio,
      audioTrackCount,
      segmentCount: segments.length,
      archivedPrevious,
    };
  } finally {
    await rm(tmpMp4, { force: true }).catch(() => {});
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
