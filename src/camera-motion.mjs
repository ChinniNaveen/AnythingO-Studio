// Camera motion for 3D Studio shots: keyframes with cubic-bezier & multi-point easing, shot speed-ramp curves,
// cut-aware Centripetal Catmull-Rom smooth splines, orbit/turn/dollyZoom segment paths, Dutch roll,
// beat-synced segment shudder, actor follow (aim/track), and deterministic handheld/impact shake.
// Pure JS (safe in browser and Node, zero dependencies). electron/blender_scene.py mirrors these formulas bit-for-bit.

export const CAMERA_LIMITS = Object.freeze({
  keys: 12,
  reach: 500,
  offsetReach: 100,
  minFov: 10,
  maxFov: 110,
  defaultFov: 50,
  minRoll: -180,
  maxRoll: 180,
  curvePoints: 12,
  minCurveY: -4,
  maxCurveY: 5,
  maxSweepDeg: 720,
  minShudderBeats: 1,
  maxShudderBeats: 32,
  maxShudderAmp: 2,
});

// 11 named cubic-bezier presets (plus 'hold' hard cut). Legacy 'ease-in', 'ease-out', 'ease-in-out' remain exact.
export const CAMERA_BEZIER_PRESETS = Object.freeze({
  linear: Object.freeze([0, 0, 1, 1]),
  ease: Object.freeze([0.25, 0.1, 0.25, 1]),
  easeIn: Object.freeze([0.42, 0, 1, 1]),
  easeOut: Object.freeze([0, 0, 0.58, 1]),
  easeInOut: Object.freeze([0.42, 0, 0.58, 1]),
  slowIn: Object.freeze([0.7, 0, 1, 1]),
  slowOut: Object.freeze([0, 0, 0.3, 1]),
  snap: Object.freeze([0.85, 0, 0.15, 1]),
  anticipate: Object.freeze([0.36, -0.35, 0.66, 1]),
  overshoot: Object.freeze([0.34, 1.35, 0.64, 1]),
  hold: null,
});

export const CAMERA_LEGACY_EASES = Object.freeze(['ease-in', 'ease-out', 'ease-in-out']);

export const CAMERA_EASES = [
  ['linear', 'Linear'],
  ['ease', 'Ease'],
  ['easeIn', 'Ease in (cubic)'],
  ['easeOut', 'Ease out (cubic)'],
  ['easeInOut', 'Ease in & out (cubic)'],
  ['slowIn', 'Slow in'],
  ['slowOut', 'Slow out'],
  ['snap', 'Snap'],
  ['anticipate', 'Anticipate'],
  ['overshoot', 'Overshoot'],
  ['hold', 'Hold (hard cut)'],
  ['ease-in', 'Ease in'],
  ['ease-out', 'Ease out'],
  ['ease-in-out', 'Ease in & out'],
];

// Strictly monotonic shot-wide time-remapping curves [x1, y1, x2, y2] in [0, 1]^4.
export const CAMERA_SPEED_CURVE_PRESETS = Object.freeze({
  normal: Object.freeze([0, 0, 1, 1]),
  'ramp-in': Object.freeze([0.65, 0, 0.95, 0.65]),
  'ramp-out': Object.freeze([0.05, 0.35, 0.35, 1]),
  'whip-mid': Object.freeze([0.85, 0, 0.15, 1]),
  'slow-mo-mid': Object.freeze([0.15, 0.85, 0.85, 0.15]),
});

export const CAMERA_SPEED_CURVES = [
  ['normal', 'Normal (1×)'],
  ['ramp-in', 'Ramp in (slow → fast)'],
  ['ramp-out', 'Ramp out (fast → slow)'],
  ['whip-mid', 'Whip middle'],
  ['slow-mo-mid', 'Slow-mo middle'],
];

export const CAMERA_PATH_MODES = [
  ['straight', 'Straight'],
  ['smooth', 'Smooth spline'],
  ['orbit', 'Orbit'],
  ['turn', 'Turn in place'],
  ['dollyZoom', 'Dolly zoom'],
];

export const CAMERA_SHUDDER_MODES = [
  ['jerk', 'Jerk (pull-back)'],
  ['wobble', 'Wobble (sway)'],
  ['stutter', 'Stutter (stepped)'],
];

export const CAMERA_SHUDDER_ENVELOPES = [
  ['even', 'Even'],
  ['fade', 'Fade out'],
  ['build', 'Build up'],
];

export const CAMERA_FOLLOW_MODES = [
  ['', 'Off'],
  ['aim', 'Aim at actor'],
  ['track', 'Track actor'],
];

export const CAMERA_SHAKE_PRESETS = [
  ['off', 'Off'],
  ['subtle', 'Subtle handheld'],
  ['urgent', 'Urgent handheld'],
  ['impact', 'Impact jolt'],
];

export const DEFAULT_TRACK_OFFSET = Object.freeze([0, 1.5, 3.5]);
export const FOLLOW_AIM_HEIGHT = 1.4;

// Exact deterministic multi-sine handheld + exponential-decay impact jolt constants shared with electron/blender_scene.py.
export const CAMERA_SHAKE_SPEC = Object.freeze({
  phaseStep: 1.61803398875,
  // Each harmonic: [weight, freqRadPerSec, phaseMultiplier, constantShift]
  harmonics: Object.freeze([
    Object.freeze([0.55, 1.73, 1.0, 0.0]),
    Object.freeze([0.30, 4.19, 2.13, 1.1]),
    Object.freeze([0.15, 9.37, 3.41, 2.4]),
  ]),
  // Per-channel phase offset: phase * mul + bias
  channelPhase: Object.freeze({
    posX: Object.freeze([1.0, 0.0]),
    posY: Object.freeze([1.7, 1.9]),
    posZ: Object.freeze([2.3, 3.7]),
    targetX: Object.freeze([1.3, 0.8]),
    targetY: Object.freeze([2.1, 2.6]),
    targetZ: Object.freeze([2.9, 4.4]),
  }),
  presets: Object.freeze({
    subtle: Object.freeze({
      freq: 1.0,
      posAmp: Object.freeze([0.025, 0.02, 0.012]),
      targetAmp: Object.freeze([0.04, 0.035, 0.02]),
    }),
    urgent: Object.freeze({
      freq: 2.1,
      posAmp: Object.freeze([0.09, 0.075, 0.045]),
      targetAmp: Object.freeze([0.16, 0.13, 0.07]),
    }),
    impact: Object.freeze({
      freq: 1.0,
      posAmp: Object.freeze([0.02, 0.016, 0.01]),
      targetAmp: Object.freeze([0.035, 0.028, 0.015]),
    }),
  }),
  // Exponential-decay jolt at t >= impactAt: amp * exp(-decay * dt) * sin(freq * dt + shift + phase * phaseMul)
  impact: Object.freeze({
    decay: 3.5,
    pos: Object.freeze([
      Object.freeze([0.28, 29.0, 0.0, 1.3]),
      Object.freeze([0.34, 37.0, 0.8, 1.7]),
      Object.freeze([0.16, 23.0, 1.6, 0.9]),
    ]),
    target: Object.freeze([
      Object.freeze([0.45, 31.0, 0.4, 1.1]),
      Object.freeze([0.52, 41.0, 1.1, 1.5]),
      Object.freeze([0.22, 27.0, 2.1, 0.7]),
    ]),
  }),
});

const NAMED_EASE_SET = new Set([...Object.keys(CAMERA_BEZIER_PRESETS), ...CAMERA_LEGACY_EASES]);
const SPEED_CURVE_NAMES = new Set(Object.keys(CAMERA_SPEED_CURVE_PRESETS));
const ACTIVE_SHAKE_KEYS = ['subtle', 'urgent', 'impact'];
const SHUDDER_MODE_KEYS = CAMERA_SHUDDER_MODES.map(([id]) => id);
const SHUDDER_ENV_KEYS = CAMERA_SHUDDER_ENVELOPES.map(([id]) => id);

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clamp01 = (v) => clamp(Number.isFinite(v) ? v : 0, 0, 1);
const vec3 = (value, bound = Infinity) =>
  Array.isArray(value) && value.length === 3 && value.every((n) => Number.isFinite(n) && Math.abs(n) <= bound);
const roundMs = (value) => Math.round(value * 1000) / 1000;
const lerp3 = (a, b, f) => [
  a[0] + (b[0] - a[0]) * f,
  a[1] + (b[1] - a[1]) * f,
  a[2] + (b[2] - a[2]) * f,
];
const dist3 = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const cross3 = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm3 = (v, fallback) => {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 1e-8 ? [v[0] / len, v[1] / len, v[2] / len] : [...fallback];
};

// --- Cubic Bezier & Multi-Point Ease Engine ---

function bezierCoord(u, a1, a2) {
  return (((1 - 3 * a2 + 3 * a1) * u + (3 * a2 - 6 * a1)) * u + 3 * a1) * u;
}

function bezierDeriv(u, a1, a2) {
  return (3 * (1 - 3 * a2 + 3 * a1) * u + 2 * (3 * a2 - 6 * a1)) * u + 3 * a1;
}

function solveBezierU(x, x1, x2) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let lo = 0;
  let hi = 1;
  let u = x;
  for (let i = 0; i < 12; i++) {
    const err = bezierCoord(u, x1, x2) - x;
    if (Math.abs(err) < 1e-11) return u;
    if (err < 0) lo = u;
    else hi = u;
    const d = bezierDeriv(u, x1, x2);
    if (Math.abs(d) < 1e-9) {
      u = 0.5 * (lo + hi);
    } else {
      const next = u - err / d;
      u = next > lo && next < hi ? next : 0.5 * (lo + hi);
    }
  }
  for (let i = 0; i < 32; i++) {
    const err = bezierCoord(u, x1, x2) - x;
    if (Math.abs(err) < 1e-11) return u;
    if (err < 0) lo = u;
    else hi = u;
    u = 0.5 * (lo + hi);
  }
  return u;
}

function evalCubicBezier(x, x1, y1, x2, y2) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x1 === y1 && x2 === y2) return x;
  const u = solveBezierU(x, clamp(x1, 0, 1), clamp(x2, 0, 1));
  return bezierCoord(u, y1, y2);
}

function segmentHandles(p0, p1) {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const outX = p0.out ? clamp(p0.out[0], 0, dx) : dx / 3;
  const outY = p0.out ? p0.out[1] : dy / 3;
  const inX = p1.in ? clamp(p1.in[0], -dx, 0) : -dx / 3;
  const inY = p1.in ? p1.in[1] : -dy / 3;
  return {
    dx,
    c1x: p0.x + outX,
    c1y: p0.y + outY,
    c2x: p1.x + inX,
    c2y: p1.y + inY,
  };
}

function evalMultiPointCurve(points, t) {
  const x = clamp01(t);
  if (x <= points[0].x) return points[0].y;
  const last = points[points.length - 1];
  if (x >= last.x) return last.y;
  let seg = points.length - 1;
  for (let i = 1; i < points.length; i++) {
    if (x <= points[i].x) { seg = i; break; }
  }
  const p0 = points[seg - 1];
  const p1 = points[seg];
  const { dx, c1x, c1y, c2x, c2y } = segmentHandles(p0, p1);
  if (dx <= 1e-9) return p1.y;
  const lx = clamp01((x - p0.x) / dx);
  const nx1 = clamp((c1x - p0.x) / dx, 0, 1);
  const nx2 = clamp((c2x - p0.x) / dx, 0, 1);
  const u = solveBezierU(lx, nx1, nx2);
  const omt = 1 - u;
  return omt * omt * omt * p0.y + 3 * omt * omt * u * c1y + 3 * omt * u * u * c2y + u * u * u * p1.y;
}

/** True when an ease represents a hard cut ('hold'). */
export function isCutEase(ease) {
  return ease === 'hold';
}

function normalizeMultiPointArray(points, { monotonicY = false } = {}) {
  if (!Array.isArray(points) || points.length < 2) return undefined;
  const minY = monotonicY ? 0 : CAMERA_LIMITS.minCurveY;
  const maxY = monotonicY ? 1 : CAMERA_LIMITS.maxCurveY;
  const raw = [];
  for (const pt of points) {
    if (!pt || typeof pt !== 'object' || Array.isArray(pt)) continue;
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    const entry = {
      x: clamp(pt.x, 0, 1),
      y: clamp(pt.y, minY, maxY),
    };
    if (Array.isArray(pt.in) && pt.in.length === 2 && pt.in.every(Number.isFinite)) {
      entry.in = [clamp(pt.in[0], -1, 0), clamp(pt.in[1], monotonicY ? -1 : -5, monotonicY ? 0 : 5)];
    }
    if (Array.isArray(pt.out) && pt.out.length === 2 && pt.out.every(Number.isFinite)) {
      entry.out = [clamp(pt.out[0], 0, 1), clamp(pt.out[1], monotonicY ? 0 : -5, monotonicY ? 1 : 5)];
    }
    raw.push(entry);
  }
  raw.sort((a, b) => a.x - b.x);
  const clean = raw
    .filter((pt, i, all) => i === 0 || pt.x > all[i - 1].x + 1e-6)
    .slice(0, CAMERA_LIMITS.curvePoints);
  if (clean.length < 2) return undefined;
  clean[0].x = 0;
  clean[clean.length - 1].x = 1;
  if (monotonicY) {
    clean[0].y = 0;
    clean[clean.length - 1].y = 1;
    for (let i = 1; i < clean.length - 1; i++) {
      clean[i].y = clamp(clean[i].y, clean[i - 1].y, 1);
    }
  }
  return clean;
}

/** Normalizes any supported ease (named string, 4-tuple cubic-bezier, or multi-point curve), or returns undefined. */
export function normalizeEase(ease) {
  if (typeof ease === 'string') {
    return NAMED_EASE_SET.has(ease) ? ease : undefined;
  }
  if (Array.isArray(ease)) {
    if (ease.length === 4 && ease.every(Number.isFinite)) {
      return [
        clamp(ease[0], 0, 1),
        clamp(ease[1], CAMERA_LIMITS.minCurveY, CAMERA_LIMITS.maxCurveY),
        clamp(ease[2], 0, 1),
        clamp(ease[3], CAMERA_LIMITS.minCurveY, CAMERA_LIMITS.maxCurveY),
      ];
    }
    if (ease.length >= 2 && typeof ease[0] === 'object' && ease[0] !== null) {
      return normalizeMultiPointArray(ease);
    }
  }
  return undefined;
}

function easeToMultiPoint(curve) {
  const norm = normalizeEase(curve) ?? 'linear';
  if (Array.isArray(norm) && typeof norm[0] === 'object') {
    return norm.map((pt) => ({
      x: pt.x,
      y: pt.y,
      ...(pt.in ? { in: [...pt.in] } : {}),
      ...(pt.out ? { out: [...pt.out] } : {}),
    }));
  }
  let cp;
  if (Array.isArray(norm)) {
    cp = norm;
  } else if (norm === 'ease-in') {
    cp = [1 / 3, 0, 2 / 3, 1 / 3];
  } else if (norm === 'ease-out') {
    cp = [1 / 3, 2 / 3, 2 / 3, 1];
  } else if (norm === 'ease-in-out') {
    cp = [1 / 3, 0, 2 / 3, 1];
  } else {
    cp = CAMERA_BEZIER_PRESETS[norm] || [0, 0, 1, 1];
  }
  return [
    { x: 0, y: 0, out: [cp[0], cp[1]] },
    { x: 1, y: 1, in: [cp[2] - 1, cp[3] - 1] },
  ];
}

/** Inserts an editable control point at `x` in (0, 1) via exact de Casteljau subdivision (preserving curve shape). */
export function splitEase(curve, x) {
  const pts = easeToMultiPoint(curve);
  if (pts.length >= CAMERA_LIMITS.curvePoints || !Number.isFinite(x)) return pts;
  const splitX = clamp(x, 0.01, 0.99);
  if (pts.some((pt) => Math.abs(pt.x - splitX) < 1e-4)) return pts;
  let seg = pts.length - 1;
  for (let i = 1; i < pts.length; i++) {
    if (splitX < pts[i].x) { seg = i; break; }
  }
  const p0 = pts[seg - 1];
  const p1 = pts[seg];
  const { dx, c1x, c1y, c2x, c2y } = segmentHandles(p0, p1);
  if (dx <= 1e-6) return pts;
  const lx = clamp01((splitX - p0.x) / dx);
  const nx1 = clamp((c1x - p0.x) / dx, 0, 1);
  const nx2 = clamp((c2x - p0.x) / dx, 0, 1);
  const u = solveBezierU(lx, nx1, nx2);
  const mix = (a, b) => a + (b - a) * u;
  const q0x = mix(p0.x, c1x); const q0y = mix(p0.y, c1y);
  const q1x = mix(c1x, c2x); const q1y = mix(c1y, c2y);
  const q2x = mix(c2x, p1.x); const q2y = mix(c2y, p1.y);
  const r0x = mix(q0x, q1x); const r0y = mix(q0y, q1y);
  const r1x = mix(q1x, q2x); const r1y = mix(q1y, q2y);
  const sx = mix(r0x, r1x); const sy = mix(r0y, r1y);

  const next = pts.map((pt) => ({
    x: pt.x,
    y: pt.y,
    ...(pt.in ? { in: [...pt.in] } : {}),
    ...(pt.out ? { out: [...pt.out] } : {}),
  }));
  next[seg - 1].out = [q0x - p0.x, q0y - p0.y];
  next[seg].in = [q2x - p1.x, q2y - p1.y];
  next.splice(seg, 0, {
    x: sx,
    y: sy,
    in: [r0x - sx, r0y - sy],
    out: [r1x - sx, r1y - sy],
  });
  return next;
}

/** Removes an interior control point from a multi-point ease curve (endpoints 0 and last are preserved). */
export function removeEasePoint(curve, index) {
  const pts = easeToMultiPoint(curve);
  if (!Number.isInteger(index) || index <= 0 || index >= pts.length - 1 || pts.length <= 2) return pts;
  const next = pts.filter((_, i) => i !== index).map((pt) => ({
    x: pt.x,
    y: pt.y,
    ...(pt.in ? { in: [...pt.in] } : {}),
    ...(pt.out ? { out: [...pt.out] } : {}),
  }));
  const prev = next[index - 1];
  const after = next[index];
  const span = after.x - prev.x;
  if (prev.out && prev.out[0] > span) prev.out[0] = span;
  if (after.in && after.in[0] < -span) after.in[0] = -span;
  return next;
}

/** Evaluates any supported easing curve (legacy quad/smooth, 11 cubic-bezier presets, 'hold', custom [x1,y1,x2,y2], or multi-point) on t in [0, 1]. */
export function easeValue(t, ease = 'linear') {
  const x = clamp01(t);
  if (!ease || ease === 'linear') return x;
  if (ease === 'ease-in') return x * x;
  if (ease === 'ease-out') return 1 - (1 - x) * (1 - x);
  if (ease === 'ease-in-out') return x * x * (3 - 2 * x);
  if (ease === 'hold') return x >= 1 ? 1 : 0;
  if (typeof ease === 'string') {
    const preset = CAMERA_BEZIER_PRESETS[ease];
    return preset ? evalCubicBezier(x, preset[0], preset[1], preset[2], preset[3]) : x;
  }
  if (Array.isArray(ease)) {
    if (ease.length === 4 && ease.every(Number.isFinite)) {
      return evalCubicBezier(x, ease[0], ease[1], ease[2], ease[3]);
    }
    if (ease.length >= 2 && typeof ease[0] === 'object' && ease[0] !== null) {
      return evalMultiPointCurve(ease, x);
    }
  }
  return x;
}

/** Instantaneous normalized speed dy/dt of an ease curve at t in [0, 1] (linear = 1.0, hold = 0). */
export function bezierSpeed(ease, t) {
  const x = clamp01(t);
  if (!ease || ease === 'linear') return 1;
  if (ease === 'hold') return 0;
  if (ease === 'ease-in') return 2 * x;
  if (ease === 'ease-out') return 2 * (1 - x);
  if (ease === 'ease-in-out') return 6 * x * (1 - x);
  const h = 1e-4;
  const lo = Math.max(0, x - h);
  const hi = Math.min(1, x + h);
  return (easeValue(hi, ease) - easeValue(lo, ease)) / (hi - lo);
}

// --- Full-frame Optics Helpers (24 mm vertical sensor height default) ---

/** Converts vertical FOV (degrees) to full-frame focal length (mm). */
export function fovToLens(fovDeg, sensorHeightMm = 24) {
  const fov = clamp(Number.isFinite(fovDeg) ? fovDeg : CAMERA_LIMITS.defaultFov, 1, 179);
  const sensor = Number.isFinite(sensorHeightMm) && sensorHeightMm > 0 ? sensorHeightMm : 24;
  return sensor / (2 * Math.tan((fov * Math.PI) / 360));
}

/** Converts full-frame focal length (mm) to vertical FOV (degrees). */
export function lensToFov(lensMm, sensorHeightMm = 24) {
  const lens = Math.max(1, Number.isFinite(lensMm) ? lensMm : 35);
  const sensor = Number.isFinite(sensorHeightMm) && sensorHeightMm > 0 ? sensorHeightMm : 24;
  return (2 * Math.atan(sensor / (2 * lens)) * 180) / Math.PI;
}

/** Computes width-locked vertical FOV (clamped 10..110°) so subject framing height stays constant during a dolly zoom. */
export function dollyZoomFov(fov0, dist0, distNow) {
  const f0 = clamp(Number.isFinite(fov0) ? fov0 : CAMERA_LIMITS.defaultFov, CAMERA_LIMITS.minFov, CAMERA_LIMITS.maxFov);
  const d0 = Math.max(0.05, Number.isFinite(dist0) ? dist0 : 1);
  const dNow = Math.max(0.05, Number.isFinite(distNow) ? distNow : d0);
  const halfHeight = d0 * Math.tan((f0 * Math.PI) / 360);
  const raw = (2 * Math.atan(halfHeight / dNow) * 180) / Math.PI;
  return clamp(raw, CAMERA_LIMITS.minFov, CAMERA_LIMITS.maxFov);
}

// --- Shot-Wide Speed-Ramp Curve ---

/** Normalizes a shot speed-ramp curve, returning undefined for 'normal'/identity/invalid so legacy plans stay clean. */
export function normalizeSpeedCurve(curve) {
  if (!curve || curve === 'normal') return undefined;
  if (typeof curve === 'string') {
    return SPEED_CURVE_NAMES.has(curve) ? curve : undefined;
  }
  if (Array.isArray(curve)) {
    if (curve.length === 4 && curve.every(Number.isFinite)) {
      const c = [clamp(curve[0], 0, 1), clamp(curve[1], 0, 1), clamp(curve[2], 0, 1), clamp(curve[3], 0, 1)];
      if (c[0] === c[1] && c[2] === c[3]) return undefined;
      return c;
    }
    if (curve.length >= 2 && typeof curve[0] === 'object' && curve[0] !== null) {
      return normalizeMultiPointArray(curve, { monotonicY: true });
    }
  }
  return undefined;
}

function evalSpeedCurveUnit(curve, u) {
  const x = clamp01(u);
  if (!curve || curve === 'normal') return x;
  if (typeof curve === 'string') {
    const preset = CAMERA_SPEED_CURVE_PRESETS[curve];
    return preset ? evalCubicBezier(x, preset[0], preset[1], preset[2], preset[3]) : x;
  }
  if (Array.isArray(curve)) {
    if (curve.length === 4 && curve.every(Number.isFinite)) {
      return evalCubicBezier(x, clamp(curve[0], 0, 1), clamp(curve[1], 0, 1), clamp(curve[2], 0, 1), clamp(curve[3], 0, 1));
    }
    if (curve.length >= 2 && typeof curve[0] === 'object' && curve[0] !== null) {
      return clamp01(evalMultiPointCurve(curve, x));
    }
  }
  return x;
}

function extractSpeedCurve(shotOrCurve, duration) {
  if (shotOrCurve && typeof shotOrCurve === 'object' && !Array.isArray(shotOrCurve)) {
    const dur = Number.isFinite(duration) ? duration : shotOrCurve.duration;
    return { curve: shotOrCurve.speedCurve, duration: dur };
  }
  return { curve: shotOrCurve, duration };
}

/** Maps output video time `seconds` through the shot's speed-ramp curve to internal timeline time. */
export function remapTime(shotOrCurve, seconds, duration) {
  if (!Number.isFinite(seconds)) return 0;
  const { curve, duration: dur } = extractSpeedCurve(shotOrCurve, duration);
  if (!curve || curve === 'normal' || !Number.isFinite(dur) || dur <= 0) return seconds;
  if (seconds <= 0 || seconds >= dur) return seconds;
  return evalSpeedCurveUnit(curve, seconds / dur) * dur;
}

/** Exact inverse of `remapTime`: maps internal timeline time to output video timestamp. */
export function unmapTime(shotOrCurve, timelineSeconds, duration) {
  if (!Number.isFinite(timelineSeconds)) return 0;
  const { curve, duration: dur } = extractSpeedCurve(shotOrCurve, duration);
  if (!curve || curve === 'normal' || !Number.isFinite(dur) || dur <= 0) return timelineSeconds;
  if (timelineSeconds <= 0 || timelineSeconds >= dur) return timelineSeconds;
  const target = timelineSeconds / dur;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 44; i++) {
    const mid = 0.5 * (lo + hi);
    if (evalSpeedCurveUnit(curve, mid) < target) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi) * dur;
}

// --- Explicit Segment Paths & Cut-Aware Centripetal Catmull-Rom ---

/** Normalizes a keyframe's explicit segment path mode ('straight'|'smooth'|orbit|turn|dollyZoom), or returns undefined. */
export function normalizeCameraPath(path) {
  if (!path) return undefined;
  if (typeof path === 'string') {
    if (path === 'straight' || path === 'smooth') return path;
    if (path === 'orbit') return { type: 'orbit' };
    if (path === 'turn') return { type: 'turn' };
    if (path === 'dollyZoom') return { type: 'dollyZoom' };
    return undefined;
  }
  if (typeof path !== 'object' || Array.isArray(path)) return undefined;
  if (path.type === 'straight' || path.type === 'smooth') return path.type;
  if (path.type === 'turn') return { type: 'turn' };
  if (path.type === 'dollyZoom') return { type: 'dollyZoom' };
  if (path.type === 'orbit') {
    const out = { type: 'orbit' };
    if (Number.isFinite(path.sweepDeg)) {
      out.sweepDeg = clamp(path.sweepDeg, -CAMERA_LIMITS.maxSweepDeg, CAMERA_LIMITS.maxSweepDeg);
    }
    if (Number.isFinite(path.rise)) {
      out.rise = clamp(path.rise, -CAMERA_LIMITS.reach, CAMERA_LIMITS.reach);
    }
    if (vec3(path.center, CAMERA_LIMITS.reach)) {
      out.center = [path.center[0], path.center[1], path.center[2]];
    }
    return out;
  }
  return undefined;
}

function segmentEase(keys, seg) {
  const k1 = keys[seg];
  if (k1?.ease !== undefined) return k1.ease;
  const prev = keys[seg - 1]?.ease;
  if (prev !== undefined && (seg === 1 || !isCutEase(prev))) return prev;
  return 'linear';
}

function segmentPathMode(keys, seg, shotPathMode) {
  const k1 = keys[seg];
  if (k1?.path !== undefined) return k1.path;
  if (seg === 1 && keys[0]?.path !== undefined) return keys[0].path;
  return shotPathMode === 'smooth' ? 'smooth' : 'straight';
}

function segmentShudder(keys, seg) {
  const k1 = keys[seg];
  if (k1?.shudder) return k1.shudder;
  if (seg === 1 && keys[0]?.shudder) return keys[0].shudder;
  return null;
}

function isSegmentCut(keys, seg) {
  return seg >= 1 && seg < keys.length && isCutEase(segmentEase(keys, seg));
}

/** Centripetal Catmull-Rom (alpha = 0.5) via Barry-Goldman pyramid on 3D vectors. */
function catmullRom3(p0, p1, p2, p3, f) {
  const dt01 = Math.sqrt(Math.max(dist3(p0, p1), 1e-6));
  const dt12 = Math.sqrt(Math.max(dist3(p1, p2), 1e-6));
  const dt23 = Math.sqrt(Math.max(dist3(p2, p3), 1e-6));
  const t0 = 0;
  const t1 = dt01;
  const t2 = t1 + dt12;
  const t3 = t2 + dt23;
  const u = t1 + (t2 - t1) * f;
  const a1 = lerp3(p0, p1, (u - t0) / (t1 - t0));
  const a2 = lerp3(p1, p2, (u - t1) / (t2 - t1));
  const a3 = lerp3(p2, p3, (u - t2) / (t3 - t2));
  const b1 = lerp3(a1, a2, (u - t0) / (t2 - t0));
  const b2 = lerp3(a2, a3, (u - t1) / (t3 - t1));
  return lerp3(b1, b2, (u - t1) / (t2 - t1));
}

function cutAwareCatmullRom(keys, seg, field, f) {
  const p1 = keys[seg - 1][field];
  const p2 = keys[seg][field];
  const hasPrev = seg >= 2 && !isSegmentCut(keys, seg - 1);
  const hasNext = seg + 1 < keys.length && !isSegmentCut(keys, seg + 1);
  const p0 = hasPrev
    ? keys[seg - 2][field]
    : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1], 2 * p1[2] - p2[2]];
  const p3 = hasNext
    ? keys[seg + 1][field]
    : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1], 2 * p2[2] - p1[2]];
  return catmullRom3(p0, p1, p2, p3, f);
}

function evalOrbitSegment(k0, k1, path, f) {
  const target = lerp3(k0.target, k1.target, f);
  const c0 = vec3(path.center) ? path.center : k0.target;
  const c1 = vec3(path.center) ? path.center : k1.target;
  const c = lerp3(c0, c1, f);
  const v0 = [k0.position[0] - c0[0], k0.position[1] - c0[1], k0.position[2] - c0[2]];
  const v1 = [k1.position[0] - c1[0], k1.position[1] - c1[1], k1.position[2] - c1[2]];
  const r0 = Math.hypot(v0[0], v0[2]);
  const r1 = Math.hypot(v1[0], v1[2]);
  const a0 = Math.atan2(v0[0], v0[2]);
  const a1 = Math.atan2(v1[0], v1[2]);
  let deltaAngle;
  if (Number.isFinite(path.sweepDeg)) {
    deltaAngle = (path.sweepDeg * Math.PI) / 180;
  } else {
    deltaAngle = a1 - a0;
    while (deltaAngle > Math.PI) deltaAngle -= 2 * Math.PI;
    while (deltaAngle < -Math.PI) deltaAngle += 2 * Math.PI;
  }
  const r = r0 + (r1 - r0) * f;
  const a = a0 + deltaAngle * f;
  const dyKey = v1[1] - v0[1];
  const yOffset = Math.abs(dyKey) > 1e-6
    ? v0[1] + dyKey * f
    : v0[1] + (Number.isFinite(path.rise) ? path.rise * f : 0);
  return {
    position: [c[0] + Math.sin(a) * r, c[1] + yOffset, c[2] + Math.cos(a) * r],
    target,
  };
}

function evalTurnSegment(k0, k1, f) {
  const position = lerp3(k0.position, k1.position, f);
  const d0 = [k0.target[0] - k0.position[0], k0.target[1] - k0.position[1], k0.target[2] - k0.position[2]];
  const d1 = [k1.target[0] - k1.position[0], k1.target[1] - k1.position[1], k1.target[2] - k1.position[2]];
  const len0 = Math.max(1e-6, Math.hypot(d0[0], d0[1], d0[2]));
  const len1 = Math.max(1e-6, Math.hypot(d1[0], d1[1], d1[2]));
  const yaw0 = Math.atan2(d0[0], d0[2]);
  const yaw1 = Math.atan2(d1[0], d1[2]);
  const pitch0 = Math.asin(clamp(d0[1] / len0, -1, 1));
  const pitch1 = Math.asin(clamp(d1[1] / len1, -1, 1));
  let dYaw = yaw1 - yaw0;
  while (dYaw > Math.PI) dYaw -= 2 * Math.PI;
  while (dYaw < -Math.PI) dYaw += 2 * Math.PI;
  const len = len0 + (len1 - len0) * f;
  const yaw = yaw0 + dYaw * f;
  const pitch = pitch0 + (pitch1 - pitch0) * f;
  const cosP = Math.cos(pitch);
  return {
    position,
    target: [
      position[0] + Math.sin(yaw) * cosP * len,
      position[1] + Math.sin(pitch) * len,
      position[2] + Math.cos(yaw) * cosP * len,
    ],
  };
}

// --- Beat-Synced Segment Shudder ---

/** Normalizes a keyframe's rhythmic segment shudder config, or returns undefined when invalid. */
export function normalizeCameraShudder(shudder) {
  if (!shudder || typeof shudder !== 'object' || Array.isArray(shudder)) return undefined;
  if (!SHUDDER_MODE_KEYS.includes(shudder.mode)) return undefined;
  const rawBeats = Number(shudder.beats);
  const beats = Number.isFinite(rawBeats)
    ? Math.round(clamp(rawBeats, CAMERA_LIMITS.minShudderBeats, CAMERA_LIMITS.maxShudderBeats) * 100) / 100
    : 4;
  const rawAmp = Number(shudder.amp);
  const amp = Number.isFinite(rawAmp)
    ? Math.round(clamp(rawAmp, 0, CAMERA_LIMITS.maxShudderAmp) * 1000) / 1000
    : 0.25;
  const envelope = SHUDDER_ENV_KEYS.includes(shudder.envelope) ? shudder.envelope : 'even';
  let from = Number.isFinite(Number(shudder.from)) ? clamp(Number(shudder.from), 0, 1) : 0;
  let to = Number.isFinite(Number(shudder.to)) ? clamp(Number(shudder.to), 0, 1) : 1;
  if (to < from) [from, to] = [to, from];
  return {
    mode: shudder.mode,
    beats,
    amp,
    envelope,
    from: roundMs(from),
    to: roundMs(to),
  };
}

/**
 * Evaluates rhythmic segment shudder at raw segment progress u in [0, 1] along camera basis (forward, right, up).
 * Strictly zero at u <= from, u >= to, u <= 0, and u >= 1 so keyframe landings remain exact.
 */
export function cameraShudderOffset(
  shudder,
  u,
  forward = [0, 0, -1],
  right = [1, 0, 0],
  up = [0, 1, 0],
) {
  const zero = { position: [0, 0, 0], target: [0, 0, 0], roll: 0 };
  if (!shudder || !SHUDDER_MODE_KEYS.includes(shudder.mode)) return zero;
  const from = clamp01(shudder.from ?? 0);
  const to = clamp01(shudder.to ?? 1);
  const amp = Number.isFinite(shudder.amp) ? clamp(shudder.amp, 0, CAMERA_LIMITS.maxShudderAmp) : 0;
  if (!Number.isFinite(u) || u <= 0 || u >= 1 || u <= from || u >= to || to <= from || amp <= 0) return zero;

  const beats = Number.isFinite(shudder.beats)
    ? clamp(shudder.beats, CAMERA_LIMITS.minShudderBeats, CAMERA_LIMITS.maxShudderBeats)
    : 4;
  const w = (u - from) / (to - from);
  const edge = Math.min(1, w / 0.05, (1 - w) / 0.05);
  const windowMask = edge * edge * (3 - 2 * edge);
  const env = shudder.envelope === 'fade' ? 1 - w : shudder.envelope === 'build' ? w : 1;
  const scale = amp * env * windowMask;
  const phase = w * beats * Math.PI * 2;

  const fwd = norm3(forward, [0, 0, -1]);
  const rgt = norm3(right, [1, 0, 0]);
  const uvec = norm3(up, [0, 1, 0]);

  if (shudder.mode === 'jerk') {
    const s = Math.max(0, Math.sin(phase));
    const pull = -scale * s * s;
    return {
      position: [fwd[0] * pull, fwd[1] * pull, fwd[2] * pull],
      target: [0, 0, 0],
      roll: 0,
    };
  }
  if (shudder.mode === 'wobble') {
    const swayX = Math.sin(phase);
    const swayY = 0.5 * Math.sin(2 * phase);
    return {
      position: [
        rgt[0] * (scale * 0.6 * swayX) + uvec[0] * (scale * 0.35 * swayY),
        rgt[1] * (scale * 0.6 * swayX) + uvec[1] * (scale * 0.35 * swayY),
        rgt[2] * (scale * 0.6 * swayX) + uvec[2] * (scale * 0.35 * swayY),
      ],
      target: [
        rgt[0] * (scale * 0.25 * swayX) + uvec[0] * (scale * 0.15 * swayY),
        rgt[1] * (scale * 0.25 * swayX) + uvec[1] * (scale * 0.15 * swayY),
        rgt[2] * (scale * 0.25 * swayX) + uvec[2] * (scale * 0.15 * swayY),
      ],
      roll: scale * 3.0 * swayX,
    };
  }
  // 'stutter': damped beat kick
  const frac = (w * beats) % 1;
  const kick = Math.exp(-5 * frac) * Math.sin(frac * Math.PI * 2);
  const back = -scale * 0.8 * kick;
  const lift = scale * 0.3 * kick;
  const tLift = scale * 0.15 * kick;
  return {
    position: [
      fwd[0] * back + uvec[0] * lift,
      fwd[1] * back + uvec[1] * lift,
      fwd[2] * back + uvec[2] * lift,
    ],
    target: [uvec[0] * tLift, uvec[1] * tLift, uvec[2] * tLift],
    roll: 0,
  };
}

function cameraBasis(position, target) {
  const fwd = norm3([target[0] - position[0], target[1] - position[1], target[2] - position[2]], [0, 0, -1]);
  const worldUp = Math.abs(fwd[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0];
  const right = norm3(cross3(fwd, worldUp), [1, 0, 0]);
  const up = norm3(cross3(right, fwd), [0, 1, 0]);
  return { forward: fwd, right, up };
}

// --- Keyframe / Follow / Shake Normalization ---

/** Keeps up to 12 valid camera keyframes inside [0, duration], sorted and deduplicated by time. */
export function normalizeCameraKeys(keys, duration = 60) {
  if (!Array.isArray(keys)) return [];
  const maxDuration = Number.isFinite(duration) && duration >= 0 ? duration : 60;
  const clean = [];
  for (const key of keys) {
    if (!key || typeof key !== 'object') continue;
    const time = key.time;
    if (!Number.isFinite(time) || time < 0 || time > maxDuration) continue;
    if (!vec3(key.position, CAMERA_LIMITS.reach) || !vec3(key.target, CAMERA_LIMITS.reach)) continue;
    const entry = {
      time,
      position: [key.position[0], key.position[1], key.position[2]],
      target: [key.target[0], key.target[1], key.target[2]],
    };
    if (Number.isFinite(key.fov)) {
      entry.fov = clamp(key.fov, CAMERA_LIMITS.minFov, CAMERA_LIMITS.maxFov);
    }
    if (Number.isFinite(key.roll)) {
      entry.roll = clamp(key.roll, CAMERA_LIMITS.minRoll, CAMERA_LIMITS.maxRoll);
    }
    const ease = normalizeEase(key.ease);
    if (ease !== undefined) {
      entry.ease = ease;
    }
    const path = normalizeCameraPath(key.path);
    if (path !== undefined) {
      entry.path = path;
    }
    const shudder = normalizeCameraShudder(key.shudder);
    if (shudder !== undefined) {
      entry.shudder = shudder;
    }
    clean.push(entry);
  }
  return clean
    .sort((a, b) => a.time - b.time)
    .filter((key, i, all) => i === 0 || key.time > all[i - 1].time)
    .slice(0, CAMERA_LIMITS.keys);
}

/** Normalizes a shot's actor follow setting, or returns undefined when invalid/disabled. */
export function normalizeCameraFollow(follow, actorCount) {
  if (!follow || typeof follow !== 'object') return undefined;
  const { actor, mode } = follow;
  if (!['aim', 'track'].includes(mode)) return undefined;
  if (!Number.isSafeInteger(actor) || actor < 0 || actor >= actorCount) return undefined;
  if (mode === 'aim') return { actor, mode: 'aim' };
  const offset = vec3(follow.offset, CAMERA_LIMITS.offsetReach)
    ? [follow.offset[0], follow.offset[1], follow.offset[2]]
    : [...DEFAULT_TRACK_OFFSET];
  return { actor, mode: 'track', offset };
}

/** Normalizes a shot's camera shake setting, or returns undefined when off/invalid. */
export function normalizeCameraShake(shake, duration = 60) {
  if (!shake || typeof shake !== 'object') return undefined;
  if (!ACTIVE_SHAKE_KEYS.includes(shake.preset)) return undefined;
  const maxDuration = Number.isFinite(duration) && duration >= 0 ? duration : 60;
  const rawImpact = shake.impactAt;
  const hasImpact = rawImpact !== undefined && rawImpact !== null && rawImpact !== '' && Number.isFinite(Number(rawImpact));
  const impactAt = hasImpact ? roundMs(clamp(Number(rawImpact), 0, maxDuration)) : undefined;
  return {
    preset: shake.preset,
    ...(impactAt !== undefined ? { impactAt } : {}),
  };
}

function multiSine(seconds, phaseOffset, freqScale) {
  const s = seconds * freqScale;
  let sum = 0;
  for (const [weight, freq, phaseMul, shift] of CAMERA_SHAKE_SPEC.harmonics) {
    sum += weight * Math.sin(s * freq + phaseOffset * phaseMul + shift);
  }
  return sum;
}

/** Deterministic handheld + impact jolt offsets in editor coordinates for a given time and shotIndex. */
export function cameraShakeOffset(shake, seconds, shotIndex = 0) {
  const spec = shake ? CAMERA_SHAKE_SPEC.presets[shake.preset] : null;
  if (!spec) return { position: [0, 0, 0], target: [0, 0, 0] };
  const t = Number.isFinite(seconds) ? seconds : 0;
  const phase = ((Number.isFinite(shotIndex) ? shotIndex : 0) + 1) * CAMERA_SHAKE_SPEC.phaseStep;
  const cp = CAMERA_SHAKE_SPEC.channelPhase;
  const position = [
    spec.posAmp[0] * multiSine(t, phase * cp.posX[0] + cp.posX[1], spec.freq),
    spec.posAmp[1] * multiSine(t, phase * cp.posY[0] + cp.posY[1], spec.freq),
    spec.posAmp[2] * multiSine(t, phase * cp.posZ[0] + cp.posZ[1], spec.freq),
  ];
  const target = [
    spec.targetAmp[0] * multiSine(t, phase * cp.targetX[0] + cp.targetX[1], spec.freq),
    spec.targetAmp[1] * multiSine(t, phase * cp.targetY[0] + cp.targetY[1], spec.freq),
    spec.targetAmp[2] * multiSine(t, phase * cp.targetZ[0] + cp.targetZ[1], spec.freq),
  ];
  const impactAt = Number.isFinite(shake.impactAt) ? shake.impactAt : (shake.preset === 'impact' ? 0 : null);
  if (impactAt !== null && t >= impactAt) {
    const dt = t - impactAt;
    const decay = Math.exp(-CAMERA_SHAKE_SPEC.impact.decay * dt);
    for (let a = 0; a < 3; a++) {
      const [amp, freq, shift, phaseMul] = CAMERA_SHAKE_SPEC.impact.pos[a];
      position[a] += amp * decay * Math.sin(freq * dt + shift + phase * phaseMul);
      const [tAmp, tFreq, tShift, tPhaseMul] = CAMERA_SHAKE_SPEC.impact.target[a];
      target[a] += tAmp * decay * Math.sin(tFreq * dt + tShift + phase * tPhaseMul);
    }
  }
  return { position, target };
}

function readActorPos(entry) {
  if (!entry) return null;
  if (Array.isArray(entry) && entry.length >= 3 && Number.isFinite(entry[0]) && Number.isFinite(entry[1]) && Number.isFinite(entry[2])) {
    return [entry[0], entry[1], entry[2]];
  }
  if (typeof entry === 'object' && Number.isFinite(entry.x) && Number.isFinite(entry.z)) {
    return [entry.x, Number.isFinite(entry.y) ? entry.y : 0, entry.z];
  }
  return null;
}

/**
 * Evaluates a shot's live camera at output video `seconds` (editor coordinates: X right, Y up, Z forward).
 * Composes: (0) remapTime(shot.speedCurve) -> (1) cameraKeys (straight/smooth/orbit/turn/dollyZoom + roll) or baseCamera/staging/default
 * -> (2) cameraFollow -> (3) segment shudder -> (4) cameraShake.
 */
export function cameraAt(baseCamera, shot, seconds, actorPositions = [], shotIndex = 0) {
  const rawSeconds = Number.isFinite(seconds) ? seconds : 0;
  const duration = Number.isFinite(shot?.duration) && shot.duration > 0 ? shot.duration : 1;
  const t = remapTime(shot, rawSeconds, duration);
  const progress = clamp01(t / duration);
  const baseFov = Number.isFinite(baseCamera?.fov) ? baseCamera.fov : CAMERA_LIMITS.defaultFov;
  const baseRoll = Number.isFinite(shot?.cameraRoll)
    ? clamp(shot.cameraRoll, CAMERA_LIMITS.minRoll, CAMERA_LIMITS.maxRoll)
    : Number.isFinite(baseCamera?.roll)
      ? clamp(baseCamera.roll, CAMERA_LIMITS.minRoll, CAMERA_LIMITS.maxRoll)
      : 0;

  let position;
  let target;
  let fov = baseFov;
  let roll = baseRoll;
  let activeShudder = null;
  let activeU = 0;

  const keys = Array.isArray(shot?.cameraKeys) && shot.cameraKeys.length ? shot.cameraKeys : null;
  if (keys) {
    if (keys.length === 1 || t <= keys[0].time) {
      position = [...keys[0].position];
      target = [...keys[0].target];
      fov = Number.isFinite(keys[0].fov) ? keys[0].fov : baseFov;
      roll = Number.isFinite(keys[0].roll) ? keys[0].roll : baseRoll;
    } else if (t >= keys[keys.length - 1].time) {
      const last = keys[keys.length - 1];
      position = [...last.position];
      target = [...last.target];
      fov = Number.isFinite(last.fov) ? last.fov : baseFov;
      roll = Number.isFinite(last.roll) ? last.roll : baseRoll;
    } else {
      let seg = keys.length - 1;
      for (let i = 1; i < keys.length; i++) {
        if (t <= keys[i].time) { seg = i; break; }
      }
      const k0 = keys[seg - 1];
      const k1 = keys[seg];
      const raw = k1.time > k0.time ? (t - k0.time) / (k1.time - k0.time) : 0;
      const ease = segmentEase(keys, seg);
      const f = easeValue(raw, ease);
      const pathMode = isCutEase(ease) ? 'straight' : segmentPathMode(keys, seg, shot?.cameraPathMode);
      const fov0 = Number.isFinite(k0.fov) ? k0.fov : baseFov;
      const fov1 = Number.isFinite(k1.fov) ? k1.fov : baseFov;
      const roll0 = Number.isFinite(k0.roll) ? k0.roll : baseRoll;
      const roll1 = Number.isFinite(k1.roll) ? k1.roll : baseRoll;
      roll = roll0 + (roll1 - roll0) * f;

      if (pathMode === 'smooth') {
        position = cutAwareCatmullRom(keys, seg, 'position', f);
        target = cutAwareCatmullRom(keys, seg, 'target', f);
        fov = fov0 + (fov1 - fov0) * f;
      } else if (pathMode && typeof pathMode === 'object' && pathMode.type === 'orbit') {
        ({ position, target } = evalOrbitSegment(k0, k1, pathMode, f));
        fov = fov0 + (fov1 - fov0) * f;
      } else if (pathMode && typeof pathMode === 'object' && pathMode.type === 'turn') {
        ({ position, target } = evalTurnSegment(k0, k1, f));
        fov = fov0 + (fov1 - fov0) * f;
      } else if (pathMode && typeof pathMode === 'object' && pathMode.type === 'dollyZoom') {
        position = lerp3(k0.position, k1.position, f);
        target = lerp3(k0.target, k1.target, f);
        fov = dollyZoomFov(fov0, dist3(k0.position, k0.target), dist3(position, target));
      } else {
        position = lerp3(k0.position, k1.position, f);
        target = lerp3(k0.target, k1.target, f);
        fov = fov0 + (fov1 - fov0) * f;
      }

      if (!isCutEase(ease)) {
        activeShudder = segmentShudder(keys, seg);
        activeU = raw;
      }
    }
  } else if (baseCamera && vec3(baseCamera.position) && vec3(baseCamera.target)) {
    const travel = vec3(shot?.staging?.travel) ? shot.staging.travel : (shot?.movement === 'push' ? [0, 0, -1] : [0, 0, 0]);
    position = [0, 1, 2].map((a) => baseCamera.position[a] + travel[a] * progress);
    target = [...baseCamera.target];
  } else if (shot?.staging && vec3(shot.staging.eye) && vec3(shot.staging.target)) {
    const travel = vec3(shot.staging.travel) ? shot.staging.travel : [0, 0, 0];
    position = [0, 1, 2].map((a) => shot.staging.eye[a] + travel[a] * progress);
    target = [...shot.staging.target];
  } else {
    const distance = ({ wide: 8, medium: 5, close: 3 })[shot?.camera] || 8;
    position = [0, shot?.camera === 'wide' ? 2.1 : 1.75, distance - (shot?.movement === 'push' ? progress : 0)];
    target = [shot?.movement === 'pan' ? progress : 0, 1.1, 0];
  }

  const follow = shot?.cameraFollow;
  if (follow && (follow.mode === 'aim' || follow.mode === 'track')) {
    const actorPos = Array.isArray(actorPositions) ? readActorPos(actorPositions[follow.actor]) : null;
    if (actorPos) {
      const aimPoint = [actorPos[0], actorPos[1] + FOLLOW_AIM_HEIGHT, actorPos[2]];
      if (follow.mode === 'track') {
        const offset = vec3(follow.offset) ? follow.offset : DEFAULT_TRACK_OFFSET;
        position = [actorPos[0] + offset[0], actorPos[1] + offset[1], actorPos[2] + offset[2]];
      }
      target = aimPoint;
    }
  }

  if (activeShudder) {
    const { forward, right, up } = cameraBasis(position, target);
    const sh = cameraShudderOffset(activeShudder, activeU, forward, right, up);
    position = [position[0] + sh.position[0], position[1] + sh.position[1], position[2] + sh.position[2]];
    target = [target[0] + sh.target[0], target[1] + sh.target[1], target[2] + sh.target[2]];
    roll += sh.roll;
  }

  if (shot?.cameraShake) {
    const shake = cameraShakeOffset(shot.cameraShake, t, shotIndex);
    position = [position[0] + shake.position[0], position[1] + shake.position[1], position[2] + shake.position[2]];
    target = [target[0] + shake.target[0], target[1] + shake.target[1], target[2] + shake.target[2]];
  }

  return { position, target, fov, roll };
}
