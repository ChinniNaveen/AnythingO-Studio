// Deterministic 3D Background Walking Crowds, Milling Extras & Moving Vehicles for AnythingO Studio.
// Clean-room pure ESM (zero DOM, zero Three.js, zero NavMesh): works identically in Node tests,
// SceneViewport3D, three-render.mjs, camera-brief.mjs, and Blender parity.
// Background crowds are stored in optional `plan.crowds` and kept completely separate from hero
// `plan.characters` so Cast sheets, Voice Gate, and talking-shot masks remain untouched.

export const CROWD_KINDS = Object.freeze(['walkers', 'milling', 'drivers']);
export const CROWD_LOOPS = Object.freeze(['wrap', 'pingpong']);
export const CROWD_PALETTE_IDS = Object.freeze(['commuters', 'market', 'evening', 'monochrome']);
export const CROWD_VEHICLES = Object.freeze(['mixed', 'sedan', 'auto', 'cart']);

export const CROWD_LIMITS = Object.freeze({
  maxGroups: 6,
  maxTotalExtras: 24,
  minCount: 1,
  maxCount: 12,
  minPoints: 2,
  maxPoints: 16,
  minWidth: 0.5,
  maxWidth: 8,
  minRadius: 0.5,
  maxRadius: 12,
  minSpeed: 0.4,
  maxSpeed: 12,
  coordBound: 100,
});

export const CROWD_PALETTES = Object.freeze({
  commuters: Object.freeze({
    label: 'Commuters',
    tops: Object.freeze(['#47586b', '#5d6673', '#6e5c50', '#4f6458', '#60576b', '#566b78']),
    bottoms: Object.freeze(['#282f3a', '#2e333c', '#332f2c', '#252c36']),
    skins: Object.freeze(['#c9977b', '#a87659', '#d8b094', '#8e6148']),
    vehicles: Object.freeze(['#4b5c70', '#69727d', '#7a5248', '#4a6658', '#7d7463']),
  }),
  market: Object.freeze({
    label: 'Market',
    tops: Object.freeze(['#9c5243', '#a87c3e', '#48607a', '#537357', '#8c5a6c', '#a38d6f']),
    bottoms: Object.freeze(['#3a342f', '#2e3540', '#40342b', '#2f3833']),
    skins: Object.freeze(['#b88263', '#99684c', '#cf9c7c', '#82563e']),
    vehicles: Object.freeze(['#b88835', '#3e6e4c', '#8f523b', '#546b80', '#96764c']),
  }),
  evening: Object.freeze({
    label: 'Evening',
    tops: Object.freeze(['#354354', '#4a3d52', '#3d4c49', '#57463d', '#3e4552', '#4f4859']),
    bottoms: Object.freeze(['#1f242c', '#24222b', '#262422', '#1d2229']),
    skins: Object.freeze(['#bf8f74', '#9c6e54', '#cfa48a', '#855b44']),
    vehicles: Object.freeze(['#353f4d', '#4f4348', '#3c4a46', '#544d43', '#2e3642']),
  }),
  monochrome: Object.freeze({
    label: 'Neutral',
    tops: Object.freeze(['#5d6570', '#6c7480', '#505863', '#79818c', '#636a73', '#49515c']),
    bottoms: Object.freeze(['#2b3038', '#343a42', '#262b33', '#30363e']),
    skins: Object.freeze(['#9aa0a8', '#8c929a', '#a6acb5', '#7f858d']),
    vehicles: Object.freeze(['#565e69', '#6b737e', '#474f59', '#77808b', '#5d646e']),
  }),
});

/** Procedural low-poly vehicle assembly kits (oriented facing +Z, resting at Y = 0). */
export const CROWD_VEHICLE_PARTS = Object.freeze({
  sedan: Object.freeze([
    { at: [0, 0.56, 0], size: [1.72, 0.52, 4.1], role: 'body', shape: 'box', roughness: 0.42, metalness: 0.35 },
    { at: [0, 1.04, -0.22], size: [1.5, 0.48, 2.05], role: 'cabin', shape: 'box', roughness: 0.35, metalness: 0.25 },
    { at: [0, 1.04, -0.22], size: [1.54, 0.34, 1.65], color: '#263240', shape: 'box', roughness: 0.18, metalness: 0.4 },
    { at: [-0.58, 0.58, 2.04], size: [0.32, 0.16, 0.08], color: '#ffebb0', shape: 'box', glow: true },
    { at: [0.58, 0.58, 2.04], size: [0.32, 0.16, 0.08], color: '#ffebb0', shape: 'box', glow: true },
    { at: [-0.58, 0.58, -2.04], size: [0.34, 0.14, 0.08], color: '#e04f4f', shape: 'box', glow: true },
    { at: [0.58, 0.58, -2.04], size: [0.34, 0.14, 0.08], color: '#e04f4f', shape: 'box', glow: true },
    { at: [-0.82, 0.32, 1.25], size: [0.64, 0.22, 0.64], color: '#20242a', role: 'wheel', shape: 'cylinder', rotation: [0, 0, 90], roughness: 0.88 },
    { at: [0.82, 0.32, 1.25], size: [0.64, 0.22, 0.64], color: '#20242a', role: 'wheel', shape: 'cylinder', rotation: [0, 0, 90], roughness: 0.88 },
    { at: [-0.82, 0.32, -1.25], size: [0.64, 0.22, 0.64], color: '#20242a', role: 'wheel', shape: 'cylinder', rotation: [0, 0, 90], roughness: 0.88 },
    { at: [0.82, 0.32, -1.25], size: [0.64, 0.22, 0.64], color: '#20242a', role: 'wheel', shape: 'cylinder', rotation: [0, 0, 90], roughness: 0.88 },
  ]),
  auto: Object.freeze([
    { at: [0, 0.52, -0.05], size: [1.3, 0.56, 2.35], role: 'body', shape: 'box', roughness: 0.55, metalness: 0.2 },
    { at: [0, 1.18, -0.25], size: [1.24, 0.72, 1.72], color: '#d4a637', shape: 'box', roughness: 0.68 },
    { at: [0, 1.56, -0.22], size: [1.28, 0.14, 1.88], color: '#2b3036', shape: 'box', roughness: 0.82 },
    { at: [0, 1.05, 0.86], size: [0.96, 0.54, 0.12], color: '#2d3b4a', shape: 'box', roughness: 0.2 },
    { at: [0, 0.64, 1.14], size: [0.22, 0.22, 0.1], color: '#ffebb0', shape: 'sphere', glow: true },
    { at: [-0.46, 0.54, -1.22], size: [0.16, 0.12, 0.06], color: '#e04f4f', shape: 'box', glow: true },
    { at: [0.46, 0.54, -1.22], size: [0.16, 0.12, 0.06], color: '#e04f4f', shape: 'box', glow: true },
    { at: [0, 0.24, 0.92], size: [0.48, 0.18, 0.48], color: '#1f2329', role: 'wheel', shape: 'cylinder', rotation: [0, 0, 90], roughness: 0.9 },
    { at: [-0.62, 0.24, -0.82], size: [0.48, 0.18, 0.48], color: '#1f2329', role: 'wheel', shape: 'cylinder', rotation: [0, 0, 90], roughness: 0.9 },
    { at: [0.62, 0.24, -0.82], size: [0.48, 0.18, 0.48], color: '#1f2329', role: 'wheel', shape: 'cylinder', rotation: [0, 0, 90], roughness: 0.9 },
  ]),
  cart: Object.freeze([
    { at: [0, 0.68, 0], size: [1.22, 0.24, 1.95], color: '#7a593c', shape: 'box', roughness: 0.88 },
    { at: [-0.26, 0.98, 0.18], size: [0.54, 0.42, 0.62], role: 'body', shape: 'box', roughness: 0.84 },
    { at: [0.3, 0.94, -0.2], size: [0.48, 0.36, 0.58], color: '#9c734b', shape: 'box', roughness: 0.86 },
    { at: [-0.52, 0.72, 1.18], size: [0.08, 0.08, 0.62], color: '#61462e', shape: 'box', roughness: 0.9 },
    { at: [0.52, 0.72, 1.18], size: [0.08, 0.08, 0.62], color: '#61462e', shape: 'box', roughness: 0.9 },
    { at: [-0.68, 0.34, 0], size: [0.68, 0.12, 0.68], color: '#3b3026', role: 'wheel', shape: 'cylinder', rotation: [0, 0, 90], roughness: 0.9 },
    { at: [0.68, 0.34, 0], size: [0.68, 0.12, 0.68], color: '#3b3026', role: 'wheel', shape: 'cylinder', rotation: [0, 0, 90], roughness: 0.9 },
  ]),
});

/** Ready-to-use 1-click crowd lane presets for the UI and agents. */
export const CROWD_PRESETS = Object.freeze([
  Object.freeze({
    id: 'sidewalk-walkers',
    label: 'Walkers',
    subtitle: 'Pedestrians strolling along a path',
    group: Object.freeze({
      name: 'Background walkers',
      kind: 'walkers',
      points: Object.freeze([[-9, 0, -3.2], [9, 0, -3.2]]),
      count: 6,
      width: 2.2,
      speed: 1.35,
      loop: 'wrap',
      seed: 107,
      palette: 'commuters',
    }),
  }),
  Object.freeze({
    id: 'plaza-milling',
    label: 'Milling',
    subtitle: 'Bystanders conversing in a cluster',
    group: Object.freeze({
      name: 'Milling bystanders',
      kind: 'milling',
      points: Object.freeze([[0, 0, -3.5]]),
      count: 6,
      radius: 3.0,
      width: 2.5,
      speed: 0.8,
      loop: 'wrap',
      seed: 211,
      palette: 'market',
    }),
  }),
  Object.freeze({
    id: 'street-traffic',
    label: 'Vehicles',
    subtitle: 'Passing cars, autos & carts on a lane',
    group: Object.freeze({
      name: 'Passing traffic',
      kind: 'drivers',
      points: Object.freeze([[-12, 0, -5.5], [12, 0, -5.5]]),
      count: 3,
      width: 2.0,
      speed: 5.2,
      loop: 'wrap',
      seed: 307,
      palette: 'commuters',
      vehicle: 'mixed',
    }),
  }),
]);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function roundTo(value, decimals = 3) {
  if (!Number.isFinite(value)) return 0;
  const f = 10 ** decimals;
  const r = Math.round(value * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function boundedNum(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? clamp(n, min, max) : fallback;
}

function hashString(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cleanPoint(raw) {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  if (raw.length === 2) {
    const x = Number(raw[0]);
    const z = Number(raw[1]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    return [
      roundTo(clamp(x, -CROWD_LIMITS.coordBound, CROWD_LIMITS.coordBound), 3),
      0,
      roundTo(clamp(z, -CROWD_LIMITS.coordBound, CROWD_LIMITS.coordBound), 3),
    ];
  }
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  const z = Number(raw[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [
    roundTo(clamp(x, -CROWD_LIMITS.coordBound, CROWD_LIMITS.coordBound), 3),
    roundTo(clamp(y, -CROWD_LIMITS.coordBound, CROWD_LIMITS.coordBound), 3),
    roundTo(clamp(z, -CROWD_LIMITS.coordBound, CROWD_LIMITS.coordBound), 3),
  ];
}

function defaultPointsForKind(kind) {
  if (kind === 'milling') return [[0, 0, -3.5]];
  if (kind === 'drivers') return [[-12, 0, -5.5], [12, 0, -5.5]];
  return [[-9, 0, -3.2], [9, 0, -3.2]];
}

function defaultSpeedForKind(kind) {
  if (kind === 'drivers') return 5.2;
  if (kind === 'milling') return 0.8;
  return 1.35;
}

function defaultWidthForKind(kind) {
  if (kind === 'drivers') return 2.0;
  if (kind === 'milling') return 2.5;
  return 2.2;
}

/**
 * Normalize and strictly cap an optional `plan.crowds` array.
 * Returns `[]` when empty/missing so legacy `.scene` files omit `plan.crowds`.
 * Enforces `<= 6` groups and `<= 24` total background extras across the whole scene.
 */
export function normalizeCrowds(rawCrowds) {
  if (!Array.isArray(rawCrowds) || !rawCrowds.length) return [];
  const out = [];
  const seenIds = new Set();
  let remainingExtras = CROWD_LIMITS.maxTotalExtras;

  for (let i = 0; i < rawCrowds.length && out.length < CROWD_LIMITS.maxGroups && remainingExtras > 0; i += 1) {
    const raw = rawCrowds[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;

    const kind = CROWD_KINDS.includes(raw.kind) ? raw.kind : 'walkers';
    const rawPts = Array.isArray(raw.points) ? raw.points.slice(0, CROWD_LIMITS.maxPoints).map(cleanPoint).filter(Boolean) : [];

    let points = rawPts;
    if (kind === 'milling') {
      if (!points.length) points = defaultPointsForKind('milling');
    } else {
      if (points.length < 2) {
        if (points.length === 1) {
          const [px, py, pz] = points[0];
          const span = kind === 'drivers' ? 10 : 6;
          points = [
            [roundTo(clamp(px - span / 2, -CROWD_LIMITS.coordBound, CROWD_LIMITS.coordBound), 3), py, pz],
            [roundTo(clamp(px + span / 2, -CROWD_LIMITS.coordBound, CROWD_LIMITS.coordBound), 3), py, pz],
          ];
        } else {
          points = defaultPointsForKind(kind);
        }
      }
      // Guarantee non-zero polyline length so tangents and loops are always well-defined.
      let totalLen = 0;
      for (let k = 1; k < points.length; k += 1) {
        totalLen += Math.hypot(
          points[k][0] - points[k - 1][0],
          points[k][1] - points[k - 1][1],
          points[k][2] - points[k - 1][2],
        );
      }
      if (totalLen < 0.25) {
        const [px, py, pz] = points[0];
        points = [
          [px, py, pz],
          [roundTo(clamp(px + 4, -CROWD_LIMITS.coordBound, CROWD_LIMITS.coordBound), 3), py, pz],
        ];
      }
    }

    const desiredCount = Math.round(boundedNum(
      raw.count,
      CROWD_LIMITS.minCount,
      CROWD_LIMITS.maxCount,
      kind === 'drivers' ? 3 : 6,
    ));
    const count = Math.min(desiredCount, remainingExtras);
    if (count < 1) continue;
    remainingExtras -= count;

    let id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 80) : '';
    if (!id || seenIds.has(id)) {
      let n = out.length + 1;
      do {
        id = `crowd-${n}`;
        n += 1;
      } while (seenIds.has(id));
    }
    seenIds.add(id);

    const defaultName = kind === 'drivers' ? `Traffic lane ${out.length + 1}` : kind === 'milling' ? `Milling group ${out.length + 1}` : `Walkers ${out.length + 1}`;
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 80) : defaultName;
    const width = roundTo(boundedNum(raw.width, CROWD_LIMITS.minWidth, CROWD_LIMITS.maxWidth, defaultWidthForKind(kind)), 2);
    const speed = roundTo(boundedNum(raw.speed, CROWD_LIMITS.minSpeed, CROWD_LIMITS.maxSpeed, defaultSpeedForKind(kind)), 2);
    const loop = CROWD_LOOPS.includes(raw.loop) ? raw.loop : 'wrap';
    const seed = Math.round(boundedNum(raw.seed, 1, 999999, (out.length + 1) * 101));
    const palette = CROWD_PALETTE_IDS.includes(raw.palette) ? raw.palette : 'commuters';

    const entry = {
      id,
      name,
      kind,
      points,
      count,
      width,
      speed,
      loop,
      seed,
      palette,
    };
    if (kind === 'milling') {
      entry.radius = roundTo(boundedNum(raw.radius, CROWD_LIMITS.minRadius, CROWD_LIMITS.maxRadius, 3.0), 2);
    }
    if (kind === 'drivers') {
      entry.vehicle = CROWD_VEHICLES.includes(raw.vehicle) ? raw.vehicle : 'mixed';
    }
    out.push(entry);
  }
  return out;
}

/** Count total background extras across normalized or raw crowd groups. */
export function countCrowdExtras(crowds) {
  if (!Array.isArray(crowds)) return 0;
  return crowds.reduce((sum, g) => sum + (Number.isFinite(Number(g?.count)) ? Math.max(0, Math.round(Number(g.count))) : 0), 0);
}

/** Build arc-length polyline metrics for smooth tangent-blended sampling. */
function buildPolyline(points) {
  const segs = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) continue;
    segs.push({
      start: a,
      end: b,
      len,
      cumStart: total,
      cumEnd: total + len,
      tx: dx / len,
      ty: dy / len,
      tz: dz / len,
    });
    total += len;
  }
  if (!segs.length) {
    const a = points[0] || [0, 0, 0];
    const b = [a[0] + 1, a[1], a[2]];
    segs.push({ start: a, end: b, len: 1, cumStart: 0, cumEnd: 1, tx: 1, ty: 0, tz: 0 });
    total = 1;
  }
  return { segs, total };
}

/** Sample position and corner-smoothed horizontal tangent along a polyline at arc distance `s`. */
function samplePolyline(poly, s) {
  const { segs, total } = poly;
  const clamped = clamp(s, 0, total);
  let idx = segs.length - 1;
  for (let i = 0; i < segs.length; i += 1) {
    if (clamped <= segs[i].cumEnd + 1e-9) {
      idx = i;
      break;
    }
  }
  const seg = segs[idx];
  const local = seg.len > 1e-6 ? clamp((clamped - seg.cumStart) / seg.len, 0, 1) : 0;
  const px = seg.start[0] + (seg.end[0] - seg.start[0]) * local;
  const py = seg.start[1] + (seg.end[1] - seg.start[1]) * local;
  const pz = seg.start[2] + (seg.end[2] - seg.start[2]) * local;

  let tx = seg.tx;
  let ty = seg.ty;
  let tz = seg.tz;

  // Smooth corner tangent transition near interior waypoints (avoids sudden heading snaps on drivers/walkers).
  const cornerZone = Math.min(0.9, seg.len * 0.35);
  const distFromStart = clamped - seg.cumStart;
  const distToEnd = seg.cumEnd - clamped;
  if (idx > 0 && distFromStart < cornerZone && cornerZone > 1e-5) {
    const prev = segs[idx - 1];
    const w = 0.5 * (1 - distFromStart / cornerZone);
    tx = tx * (1 - w) + prev.tx * w;
    ty = ty * (1 - w) + prev.ty * w;
    tz = tz * (1 - w) + prev.tz * w;
  } else if (idx + 1 < segs.length && distToEnd < cornerZone && cornerZone > 1e-5) {
    const next = segs[idx + 1];
    const w = 0.5 * (1 - distToEnd / cornerZone);
    tx = tx * (1 - w) + next.tx * w;
    ty = ty * (1 - w) + next.ty * w;
    tz = tz * (1 - w) + next.tz * w;
  }

  const hLen = Math.hypot(tx, tz);
  const rx = hLen > 1e-6 ? -tz / hLen : 0;
  const rz = hLen > 1e-6 ? tx / hLen : 1;

  return { px, py, pz, tx, ty, tz, rx, rz };
}

/**
 * Pure closed-form deterministic evaluation of every background crowd extra at timeline time `t` (seconds).
 * Zero frame-to-frame state — forward, backward, and random-access scrub/render produce byte-identical poses.
 */
export function evaluateCrowdsAt(rawCrowds, seconds = 0) {
  const groups = normalizeCrowds(rawCrowds);
  if (!groups.length) return [];
  const t = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const extras = [];

  for (let gIdx = 0; gIdx < groups.length; gIdx += 1) {
    const group = groups[gIdx];
    const pal = CROWD_PALETTES[group.palette] || CROWD_PALETTES.commuters;
    const rng = mulberry32((group.seed * 2654435761) ^ hashString(group.id));

    if (group.kind === 'milling') {
      const center = group.points[0] || [0, 0, 0];
      const radius = group.radius ?? 3.0;
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < group.count; i += 1) {
        const rFrac = group.count === 1 ? 0 : Math.sqrt((i + 0.5) / group.count);
        const angle = i * goldenAngle + (rng() - 0.5) * 0.45;
        const dist = clamp(rFrac * radius * (0.78 + rng() * 0.28), 0, radius);
        const px = center[0] + Math.cos(angle) * dist;
        const py = center[1];
        const pz = center[2] + Math.sin(angle) * dist;

        // Pairwise social facing: neighbors gently turn toward center/groupmates.
        const faceCenterYaw = Math.atan2(center[0] - px, center[2] - pz);
        const yawJitter = (rng() - 0.5) * 1.1;
        const idlePhase = rng() * Math.PI * 2;
        const idleRate = (0.55 + rng() * 0.45) * (group.speed / 0.8);
        const yaw = faceCenterYaw + yawJitter + Math.sin(t * idleRate + idlePhase) * 0.22;
        const headYaw = Math.sin(t * (idleRate * 1.45) + idlePhase * 1.7) * 0.34;
        const bobY = Math.sin(t * 2.1 + idlePhase) * 0.01;
        const height = roundTo(1.58 + rng() * 0.24, 3);
        const topColor = pal.tops[Math.floor(rng() * pal.tops.length) % pal.tops.length];
        const bottomColor = pal.bottoms[Math.floor(rng() * pal.bottoms.length) % pal.bottoms.length];
        const skinColor = pal.skins[Math.floor(rng() * pal.skins.length) % pal.skins.length];

        extras.push({
          id: `${group.id}:${i}`,
          groupId: group.id,
          index: i,
          kind: 'milling',
          position: [roundTo(px, 4), roundTo(py, 4), roundTo(pz, 4)],
          yaw: roundTo(yaw, 4),
          headYaw: roundTo(headYaw, 4),
          bobY: roundTo(bobY, 4),
          phase: roundTo(t * 1.8 + idlePhase, 4),
          stride: 0,
          swing: 0,
          speed: 0,
          height,
          color: topColor,
          bottomColor,
          skinColor,
        });
      }
      continue;
    }

    const poly = buildPolyline(group.points);
    const totalLen = poly.total;
    const isDriver = group.kind === 'drivers';
    const vehicleCycle = ['sedan', 'auto', 'cart'];

    for (let i = 0; i < group.count; i += 1) {
      const jitterOffset = (rng() - 0.5) * (isDriver ? 0.06 : 0.14);
      const laneJitter = (rng() - 0.5) * (isDriver ? 0.18 : 0.32);
      const speedScale = isDriver ? (0.9 + rng() * 0.2) : (0.86 + rng() * 0.28);
      const height = roundTo(1.58 + rng() * 0.24, 3);
      const topColor = isDriver
        ? pal.vehicles[Math.floor(rng() * pal.vehicles.length) % pal.vehicles.length]
        : pal.tops[Math.floor(rng() * pal.tops.length) % pal.tops.length];
      const bottomColor = pal.bottoms[Math.floor(rng() * pal.bottoms.length) % pal.bottoms.length];
      const skinColor = pal.skins[Math.floor(rng() * pal.skins.length) % pal.skins.length];

      const v = group.speed * speedScale;
      const startDist = (((i + 0.5) / group.count + jitterOffset) % 1 + 1) % 1 * totalLen;
      const rawDist = startDist + v * t;

      let s = 0;
      let dir = 1;
      if (group.loop === 'pingpong') {
        const period = totalLen * 2;
        const mod = ((rawDist % period) + period) % period;
        if (mod > totalLen) {
          s = period - mod;
          dir = -1;
        } else {
          s = mod;
          dir = 1;
        }
      } else {
        s = ((rawDist % totalLen) + totalLen) % totalLen;
        dir = 1;
      }

      const sample = samplePolyline(poly, s);
      const laneFrac = group.count === 1 ? 0 : ((i % 3) - 1) * 0.36;
      const lateral = clamp((laneFrac + laneJitter) * group.width, -group.width * 0.5, group.width * 0.5);
      const x = sample.px + sample.rx * lateral;
      const y = sample.py;
      const z = sample.pz + sample.rz * lateral;
      const yaw = Math.atan2(dir * sample.tx, dir * sample.tz);

      if (isDriver) {
        const vehicleKind = group.vehicle === 'mixed'
          ? vehicleCycle[i % vehicleCycle.length]
          : (CROWD_VEHICLE_PARTS[group.vehicle] ? group.vehicle : 'sedan');
        const wheelRadius = vehicleKind === 'auto' ? 0.24 : 0.32;
        const wheelPhase = rawDist / wheelRadius;
        extras.push({
          id: `${group.id}:${i}`,
          groupId: group.id,
          index: i,
          kind: 'drivers',
          vehicleKind,
          position: [roundTo(x, 4), roundTo(y, 4), roundTo(z, 4)],
          yaw: roundTo(yaw, 4),
          phase: roundTo(wheelPhase, 4),
          stride: 0,
          swing: 0,
          speed: roundTo(v, 3),
          color: topColor,
        });
      } else {
        const stride = roundTo(0.76 + (height - 1.5) * 0.35, 3);
        const phase = (rawDist / stride) * Math.PI * 2;
        const swing = Math.sin(phase);
        const bobY = Math.abs(swing) * 0.032;
        extras.push({
          id: `${group.id}:${i}`,
          groupId: group.id,
          index: i,
          kind: 'walkers',
          position: [roundTo(x, 4), roundTo(y, 4), roundTo(z, 4)],
          yaw: roundTo(yaw, 4),
          headYaw: 0,
          bobY: roundTo(bobY, 4),
          phase: roundTo(phase, 4),
          stride,
          swing: roundTo(swing, 4),
          speed: roundTo(v, 3),
          height,
          color: topColor,
          bottomColor,
          skinColor,
        });
      }
    }
  }

  return extras;
}

/** Concise human/prompt cue describing active background crowds (returns '' when empty). */
export function describeCrowdsPrompt(rawCrowds) {
  const groups = normalizeCrowds(rawCrowds);
  if (!groups.length) return '';
  let walkers = 0;
  let milling = 0;
  let drivers = 0;
  for (const g of groups) {
    if (g.kind === 'walkers') walkers += g.count;
    else if (g.kind === 'milling') milling += g.count;
    else if (g.kind === 'drivers') drivers += g.count;
  }
  const bits = [];
  if (walkers > 0) bits.push(`${walkers} walking background ${walkers === 1 ? 'pedestrian' : 'pedestrians'}`);
  if (milling > 0) bits.push(`${milling} milling background ${milling === 1 ? 'bystander' : 'bystanders'}`);
  if (drivers > 0) bits.push(`${drivers} passing ${drivers === 1 ? 'vehicle' : 'vehicles'}`);
  return bits.length ? `background activity: ${bits.join(', ')}` : '';
}
