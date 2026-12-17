// Zero-GPU post-export verification runner (clean-room Apache-2.0 openmotion verify-export pattern).
// Probes rendered MP4/MOV exports via FFmpeg (video dimensions, fps, duration, audio stream, blackdetect, ebur128)
// and evaluates them against src/export-verify.mjs ExportExpectation.
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { parseEbur128, parseFfmpegVideoInfo } from '../src/code-short.mjs';
import {
  evaluateExportContract,
  parseFfmpegBlackDetect,
  parseFfmpegHasAudio,
} from '../src/export-verify.mjs';
import { resolveFfmpeg } from './audit-sheet.mjs';
import { isUncPath } from './safe-fs.mjs';

function runExec(program, args, { maxBuffer = 32 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(program, args, { windowsHide: true, maxBuffer }, (error, stdout, stderr) => {
      if (error) {
        reject(Object.assign(new Error(String(stderr || error.message || 'FFmpeg probe failed')), {
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
        }));
      } else {
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      }
    });
  });
}

/**
 * Verifies an exported video file against an ExportExpectation using a single zero-GPU FFmpeg pass.
 */
export async function verifyExportFile(filePath, expectation = {}, { ffmpeg } = {}) {
  const raw = String(filePath || '').trim();
  if (!raw || raw.includes('\0') || isUncPath(raw)) {
    throw new Error('Export file path must be a valid local file path.');
  }
  const absPath = path.resolve(raw);
  let info;
  try {
    info = await stat(absPath);
  } catch {
    throw new Error(`Export file not found: ${absPath}`);
  }
  if (!info.isFile()) {
    throw new Error(`Export path is not a file: ${absPath}`);
  }

  const bin = await resolveFfmpeg(ffmpeg);
  const args = [
    '-hide_banner',
    '-i', absPath,
    '-vf', 'blackdetect=d=0.1:pix_th=0.10',
    '-af', 'ebur128=peak=true',
    '-f', 'null',
    '-',
  ];

  let stderr = '';
  const fallbackArgs = ['-hide_banner', '-i', absPath, '-vf', 'blackdetect=d=0.1:pix_th=0.10', '-an', '-f', 'null', '-'];
  if (typeof bin === 'function') {
    try {
      stderr = String((await bin(args)) ?? '');
    } catch (err) {
      try {
        stderr = String((await bin(fallbackArgs)) ?? '');
      } catch (err2) {
        stderr = String(err2?.stderr || err?.stderr || '');
      }
    }
  } else {
    try {
      const res = await runExec(bin, args);
      stderr = res.stderr;
    } catch (err) {
      // If file has no audio stream, retry video-only blackdetect probe so contract reports audio_stream=false cleanly.
      try {
        const res = await runExec(bin, fallbackArgs);
        stderr = res.stderr;
      } catch (err2) {
        stderr = String(err2?.stderr || err?.stderr || '');
      }
    }
  }

  const videoInfo = parseFfmpegVideoInfo(stderr);
  const hasAudio = parseFfmpegHasAudio(stderr);
  const black = parseFfmpegBlackDetect(stderr, videoInfo.durationSec);
  const ebu = parseEbur128(stderr);

  const measured = {
    file: absPath,
    fileBytes: info.size,
    width: videoInfo.width,
    height: videoInfo.height,
    fps: videoInfo.fps,
    durationSec: videoInfo.durationSec,
    hasAudio,
    blackDurationSec: black.blackDurationSec,
    blackFrameRatio: black.blackFrameRatio,
    blackIntervals: black.intervals,
    lufs: ebu.lufs,
    truePeakDb: ebu.truePeakDb,
  };

  const report = evaluateExportContract(measured, expectation);
  return {
    ...report,
    file: absPath,
    measured,
  };
}
