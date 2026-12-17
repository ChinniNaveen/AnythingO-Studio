// Clean-room Post-Export Verification Contract (inspired by Apache-2.0 openmotion verify-export).
// Pure ESM module: zero Node/Electron dependencies; evaluates resolution, fps, duration, audio presence,
// file size, black/corrupt-frame ratio, and loudness/true-peak against an ExportExpectation.

export const DEFAULT_EXPORT_EXPECTATION = Object.freeze({
  width: null,
  height: null,
  fps: null,
  fpsTolerance: 0.5,
  expectedDurationSec: null,
  durationToleranceSec: 0.25,
  minDurationSec: 0.5,
  maxDurationSec: null,
  requireAudio: true,
  minFileBytes: 1024,
  maxBlackFrameRatio: 0.15,
  targetLufs: null,
  lufsTolerance: 1.0,
  maxTruePeakDb: -1.0,
});

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * Normalizes a partial ExportExpectation into a deterministic contract object.
 */
export function normalizeExportExpectation(spec = {}) {
  const s = spec && typeof spec === 'object' ? spec : {};
  const optPos = (v) => (v != null && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const optNum = (v) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);

  return {
    width: optPos(s.width),
    height: optPos(s.height),
    fps: optPos(s.fps),
    fpsTolerance: optPos(s.fpsTolerance) ?? DEFAULT_EXPORT_EXPECTATION.fpsTolerance,
    expectedDurationSec: optPos(s.expectedDurationSec),
    durationToleranceSec: optPos(s.durationToleranceSec) ?? DEFAULT_EXPORT_EXPECTATION.durationToleranceSec,
    minDurationSec: optNum(s.minDurationSec) ?? DEFAULT_EXPORT_EXPECTATION.minDurationSec,
    maxDurationSec: optPos(s.maxDurationSec),
    requireAudio: s.requireAudio !== undefined ? Boolean(s.requireAudio) : DEFAULT_EXPORT_EXPECTATION.requireAudio,
    minFileBytes: optNum(s.minFileBytes) ?? DEFAULT_EXPORT_EXPECTATION.minFileBytes,
    maxBlackFrameRatio: optNum(s.maxBlackFrameRatio) ?? DEFAULT_EXPORT_EXPECTATION.maxBlackFrameRatio,
    targetLufs: optNum(s.targetLufs),
    lufsTolerance: optPos(s.lufsTolerance) ?? DEFAULT_EXPORT_EXPECTATION.lufsTolerance,
    maxTruePeakDb: optNum(s.maxTruePeakDb) ?? DEFAULT_EXPORT_EXPECTATION.maxTruePeakDb,
  };
}

/**
 * Parses FFmpeg `blackdetect` intervals from stderr and computes total black duration & ratio.
 */
export function parseFfmpegBlackDetect(stderr, totalDurationSec = null) {
  const text = String(stderr || '');
  const intervals = [];
  for (const m of text.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)\s+black_duration:([\d.]+)/g)) {
    const start = Number(m[1]);
    const end = Number(m[2]);
    const duration = Number(m[3]);
    if (Number.isFinite(start) && Number.isFinite(end) && Number.isFinite(duration)) {
      intervals.push({ start: round3(start), end: round3(end), duration: round3(duration) });
    }
  }
  const blackDurationSec = round3(intervals.reduce((acc, it) => acc + it.duration, 0));
  const dur = Number(totalDurationSec);
  const blackFrameRatio = Number.isFinite(dur) && dur > 0
    ? round3(Math.min(1, blackDurationSec / dur))
    : 0;
  return { intervals, blackDurationSec, blackFrameRatio };
}

/**
 * Checks whether FFmpeg stderr reports an active audio stream.
 */
export function parseFfmpegHasAudio(stderr) {
  const lines = String(stderr || '').split(/\r?\n/);
  return lines.some((line) => /Stream\s+#/i.test(line) && /\bAudio:/i.test(line));
}

/**
 * Evaluates measured export telemetry against an ExportExpectation contract.
 * Returns a deterministic binary verdict (`PASS` / `FAIL`) with per-check details.
 */
export function evaluateExportContract(measured = {}, expectationInput = {}) {
  const m = measured && typeof measured === 'object' ? measured : {};
  const exp = normalizeExportExpectation(expectationInput);
  const checks = [];
  const errors = [];
  const warnings = [];

  const record = (id, ok, detail, extra = {}) => {
    checks.push({ id, ok, severity: ok ? 'pass' : 'error', message: detail, ...extra });
    if (!ok) errors.push(detail);
  };

  // 1. File size
  const fileBytes = Number(m.fileBytes);
  if (!Number.isFinite(fileBytes) || fileBytes < exp.minFileBytes) {
    record('file_size', false, `Export file size (${Number.isFinite(fileBytes) ? fileBytes : 0} bytes) is below minimum ${exp.minFileBytes} bytes.`, { actual: fileBytes, min: exp.minFileBytes });
  } else {
    record('file_size', true, `Export file size ${fileBytes} bytes >= ${exp.minFileBytes} bytes.`, { actual: fileBytes, min: exp.minFileBytes });
  }

  // 2. Video resolution
  const w = Number(m.width);
  const h = Number(m.height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    record('resolution', false, 'Export video stream dimensions are missing or invalid.', { actual: null });
  } else if (exp.width && exp.height) {
    const ok = w === exp.width && h === exp.height;
    record('resolution', ok, ok ? `Resolution ${w}x${h} matches expected ${exp.width}x${exp.height}.` : `Resolution ${w}x${h} differs from expected ${exp.width}x${exp.height}.`, { actual: `${w}x${h}`, expected: `${exp.width}x${exp.height}` });
  } else {
    record('resolution', true, `Measured resolution ${w}x${h}.`, { actual: `${w}x${h}` });
  }

  // 3. Frame rate
  if (exp.fps != null) {
    const fps = Number(m.fps);
    if (!Number.isFinite(fps) || fps <= 0) {
      record('fps', false, `Export FPS is missing (expected ${exp.fps}).`, { actual: null, expected: exp.fps });
    } else {
      const delta = round3(Math.abs(fps - exp.fps));
      const ok = delta <= exp.fpsTolerance;
      record('fps', ok, ok ? `Frame rate ${fps} fps matches ${exp.fps} +- ${exp.fpsTolerance} fps.` : `Frame rate ${fps} fps differs from ${exp.fps} fps (delta ${delta}).`, { actual: fps, expected: exp.fps, delta });
    }
  }

  // 4. Duration
  const dur = Number(m.durationSec);
  if (!Number.isFinite(dur) || dur <= 0) {
    record('duration', false, 'Export duration is missing or zero.', { actual: dur });
  } else if (dur < exp.minDurationSec) {
    record('duration', false, `Export duration ${dur.toFixed(2)}s is below minimum ${exp.minDurationSec}s.`, { actual: dur, min: exp.minDurationSec });
  } else if (exp.maxDurationSec != null && dur > exp.maxDurationSec) {
    record('duration', false, `Export duration ${dur.toFixed(2)}s exceeds maximum ${exp.maxDurationSec}s.`, { actual: dur, max: exp.maxDurationSec });
  } else if (exp.expectedDurationSec != null) {
    const delta = round3(Math.abs(dur - exp.expectedDurationSec));
    const ok = delta <= exp.durationToleranceSec;
    record('duration', ok, ok ? `Duration ${dur.toFixed(2)}s matches ${exp.expectedDurationSec.toFixed(2)}s (delta ${delta}s).` : `Duration ${dur.toFixed(2)}s differs from ${exp.expectedDurationSec.toFixed(2)}s by ${delta}s (max ${exp.durationToleranceSec}s).`, { actual: dur, expected: exp.expectedDurationSec, delta });
  } else {
    record('duration', true, `Measured duration ${dur.toFixed(2)}s.`, { actual: dur });
  }

  // 5. Audio stream presence
  if (exp.requireAudio) {
    const hasAudio = Boolean(m.hasAudio);
    record('audio_stream', hasAudio, hasAudio ? 'Audio stream present.' : 'Expected audio stream is missing from export.', { actual: hasAudio });
  }

  // 6. Black / corrupt frame ratio
  if (m.blackFrameRatio != null && Number.isFinite(Number(m.blackFrameRatio))) {
    const ratio = round3(Number(m.blackFrameRatio));
    const ok = ratio <= exp.maxBlackFrameRatio;
    record('black_frames', ok, ok ? `Black-frame ratio ${(ratio * 100).toFixed(1)}% <= ${(exp.maxBlackFrameRatio * 100).toFixed(1)}%.` : `Black-frame ratio ${(ratio * 100).toFixed(1)}% exceeds max ${(exp.maxBlackFrameRatio * 100).toFixed(1)}%.`, { actual: ratio, max: exp.maxBlackFrameRatio });
  }

  // 7. Optional loudness & true peak
  if (exp.targetLufs != null) {
    const lufs = Number(m.lufs);
    if (!Number.isFinite(lufs)) {
      record('loudness_lufs', false, `Loudness missing (expected ${exp.targetLufs} +- ${exp.lufsTolerance} LUFS).`, { actual: null });
    } else {
      const ok = Math.abs(lufs - exp.targetLufs) <= exp.lufsTolerance;
      record('loudness_lufs', ok, ok ? `Loudness ${lufs.toFixed(1)} LUFS within ${exp.targetLufs} +- ${exp.lufsTolerance} LUFS.` : `Loudness ${lufs.toFixed(1)} LUFS outside ${exp.targetLufs} +- ${exp.lufsTolerance} LUFS.`, { actual: lufs, target: exp.targetLufs });
    }
  }
  if (m.truePeakDb != null && Number.isFinite(Number(m.truePeakDb)) && exp.maxTruePeakDb != null) {
    const tp = Number(m.truePeakDb);
    const ok = tp <= exp.maxTruePeakDb;
    record('true_peak', ok, ok ? `True peak ${tp.toFixed(1)} dBTP <= ${exp.maxTruePeakDb.toFixed(1)} dBTP.` : `True peak ${tp.toFixed(1)} dBTP exceeds ${exp.maxTruePeakDb.toFixed(1)} dBTP.`, { actual: tp, max: exp.maxTruePeakDb });
  }

  const ok = errors.length === 0;
  return {
    ok,
    verdict: ok ? 'PASS' : 'FAIL',
    checks,
    errors,
    warnings,
    summary: ok
      ? `PASS (${checks.length}/${checks.length} export checks passed)`
      : `FAIL (${errors.length} issue${errors.length === 1 ? '' : 's'}): ${errors[0]}`,
  };
}
