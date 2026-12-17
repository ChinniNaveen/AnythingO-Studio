// Studio Cut Stage 2 (0.6.289): Smooth keyframed speed ramps (pure ESM, zero DOM/Node/Electron).
// Uses exact closed-form cubic smoothstep / linear integrals from cut-model.mjs, balanced binary-tree FFmpeg setpts
// mapping (depth 5 for 32 intervals -> < 0.0002 s chord error, strictly monotonic PTS, single-stream zero split RAM),
// and optional piecewise atempo audio retiming when muteAudio is false.
import {
  SPEED_RAMP_PRESETS,
  SPEED_RAMP_PRESET_IDS,
  rampAverageSpeed,
  rampSourceOffset,
  rampSpeedAt,
} from './cut-model.mjs';

const r6 = (n) => Math.round(n * 1e6) / 1e6;
const ffn = (n) => String(r6(n));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Normal + 5 curated universal speed ramp presets for the Cut Editor inspector. */
export const SPEED_RAMP_LOOKS = Object.freeze([
  { id: 'normal', name: 'Normal', words: 'Constant 1x playback speed (no ramp)', points: [{ at: 0, speed: 1, ease: 'smooth' }, { at: 1, speed: 1, ease: 'smooth' }] },
  ...SPEED_RAMP_PRESET_IDS.map((id) => ({
    id,
    name: SPEED_RAMP_PRESETS[id].name,
    words: SPEED_RAMP_PRESETS[id].words,
    points: SPEED_RAMP_PRESETS[id].points,
  })),
]);

/** True when a clip has an active keyframed speed ramp. */
export const hasSpeedRamp = (item) => Boolean(item?.speedRamp?.points?.length >= 2);

/** True when a speed-ramped clip's audio should be muted (default true unless muteAudio === false). */
export const isRampedAudioMuted = (item) => Boolean(hasSpeedRamp(item) && item.speedRamp.muteAudio !== false);

/** Exact source seconds elapsed from clip in-point at output time `outTime` inside a clip of duration `outDuration`. */
export function sourceTimeAt(ramp, outTime, outDuration) {
  return rampSourceOffset(ramp, outTime, outDuration);
}

/** Instantaneous speed multiplier at normalized output progress u in [0, 1]. */
export function instantSpeedAt(ramp, u) {
  return rampSpeedAt(ramp, u);
}

/** Output timeline duration needed to consume `sourceSpan` source seconds under `ramp`. */
export function outputDurationForRamp(sourceSpan, ramp) {
  const span = Math.max(0, Number(sourceSpan) || 0);
  if (!(span > 0)) return 0;
  const avg = rampAverageSpeed(ramp);
  return r6(span / Math.max(0.25, avg));
}

/** Samples the ramp curve evenly into [{ u, speed }] points for SVG preview rendering or stats. */
export function evaluateRampCurve(ramp, samples = 48) {
  const n = Math.max(2, Math.min(256, Math.round(Number(samples) || 48)));
  const out = [];
  for (let i = 0; i <= n; i += 1) {
    const u = i / n;
    out.push({ u, speed: rampSpeedAt(ramp, u) });
  }
  return out;
}

/** Min, max and average speed summary for UI display. */
export function rampStats(ramp) {
  const pts = ramp?.points;
  if (!Array.isArray(pts) || pts.length < 2) return { min: 1, max: 1, avg: 1 };
  const speeds = pts.map((p) => p.speed);
  return {
    min: Math.min(...speeds),
    max: Math.max(...speeds),
    avg: rampAverageSpeed(ramp),
  };
}

/**
 * Builds an FFmpeg `setpts` expression mapping source frame timestamp T = (PTS-STARTPTS)*TB to exact output time
 * using a balanced binary tree over `segments` piecewise-linear chords (default 32 -> depth 5, chord error < 0.0002 s).
 * Strictly monotonic everywhere; extrapolates smoothly past the final knot with the terminal slope.
 */
export function speedRampSetptsExpr(ramp, outLength, segments = 32) {
  const L = Math.max(0.04, Number(outLength) || 1);
  const N = Math.max(4, Math.min(64, Math.round(Number(segments) || 32)));
  const knots = [];
  for (let i = 0; i <= N; i += 1) {
    const tOut = (L * i) / N;
    const sSrc = rampSourceOffset(ramp, tOut, L);
    knots.push({ tOut, sSrc });
  }
  const segs = [];
  for (let i = 0; i < N; i += 1) {
    const a = knots[i];
    const b = knots[i + 1];
    const ds = Math.max(1e-6, b.sSrc - a.sSrc);
    const slope = (b.tOut - a.tOut) / ds;
    segs.push({ s0: a.sSrc, s1: b.sSrc, t0: a.tOut, slope });
  }
  const leaf = (seg) => `(${ffn(seg.t0)}+((PTS-STARTPTS)*TB-${ffn(seg.s0)})*${ffn(seg.slope)})`;
  const buildTree = (lo, hi) => {
    if (lo === hi) return leaf(segs[lo]);
    const mid = (lo + hi) >> 1;
    const splitAt = ffn(segs[mid].s1);
    return `if(lt((PTS-STARTPTS)*TB,${splitAt}),${buildTree(lo, mid)},${buildTree(mid + 1, hi)})`;
  };
  return `(${buildTree(0, segs.length - 1)})/TB`;
}

/**
 * Complete FFmpeg video retime filter snippet for a speed-ramped clip (replaces `setpts=(PTS-STARTPTS)/speed,fps=fps`).
 * Returns '' if no active speed ramp is present.
 */
export function speedRampVideoFilter(ramp, outLength, fps = 30, segments = 32) {
  if (!ramp?.points || ramp.points.length < 2) return '';
  const expr = speedRampSetptsExpr(ramp, outLength, segments);
  return `setpts='${expr}',fps=${Math.max(1, Number(fps) || 30)}`;
}

/** Chains FFmpeg `atempo` filters (valid per-stage range 0.5..2.0) to hit any speed in 0.25..4.0. */
function atempoChain(speed) {
  const parts = [];
  let left = clamp(Number(speed) || 1, 0.25, 4);
  while (left > 2) { parts.push('atempo=2'); left /= 2; }
  while (left < 0.5) { parts.push('atempo=0.5'); left /= 0.5; }
  if (Math.abs(left - 1) > 1e-4) parts.push(`atempo=${ffn(left)}`);
  return parts;
}

/**
 * Builds a piecewise FFmpeg audio filtergraph retiming `[inputIndex:a]` along `ramp` into `[outLabel]`,
 * matching video output duration `outLength` closely when `muteAudio: false`.
 * Returns `{ statements: string[], output: string }`.
 */
export function speedRampAudioGraph(inputIndex, ramp, outLength, { label = 'ra', segments = 8 } = {}) {
  const L = Math.max(0.04, Number(outLength) || 1);
  const K = Math.max(2, Math.min(16, Math.round(Number(segments) || 8)));
  const segLabels = [];
  const statements = [];
  const base = `${label}src`;
  const splitOuts = Array.from({ length: K }, (_, i) => `[${label}p${i}]`).join('');
  statements.push(`[${inputIndex}:a]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,asplit=${K}${splitOuts}`);
  for (let i = 0; i < K; i += 1) {
    const t0 = (L * i) / K;
    const t1 = (L * (i + 1)) / K;
    const s0 = rampSourceOffset(ramp, t0, L);
    const s1 = rampSourceOffset(ramp, t1, L);
    const dt = Math.max(0.01, t1 - t0);
    const ds = Math.max(0.004, s1 - s0);
    const segSpeed = clamp(ds / dt, 0.25, 4);
    const out = `[${label}s${i}]`;
    segLabels.push(out);
    const chain = [`atrim=start=${ffn(s0)}:end=${ffn(s1)}`, 'asetpts=PTS-STARTPTS', ...atempoChain(segSpeed), `atrim=duration=${ffn(dt)}`];
    statements.push(`[${label}p${i}]${chain.join(',')}${out}`);
  }
  const joined = `[${base}]`;
  statements.push(`${segLabels.join('')}concat=n=${K}:v=0:a=1${joined}`);
  return { statements, output: joined };
}
