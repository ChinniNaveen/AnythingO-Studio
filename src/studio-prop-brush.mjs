// Clean-room Collision-Aware Procedural Prop Brush for AnythingO Studio 3D Viewport (MIT).
// Pure ESM (zero DOM / zero Three.js dependency): Scatter & Line/Row stroke sampling,
// deterministic seeded jitter, 2D AABB footprint collision avoidance against props & hero actors,
// and hard prop-limit enforcement.

import { computeAssemblyBounds } from './studio-procedural-parts.mjs';

const CREDIT = 'Original AnythingO Studio prop brush geometry';

export const BRUSH_LIMITS = Object.freeze({
  minRadius: 0.5,
  maxRadius: 12,
  minSpacing: 0.6,
  maxSpacing: 10,
  minScaleJitter: 0,
  maxScaleJitter: 0.4,
  maxPerStroke: 64,
  actorPaddingRadius: 0.55,
  defaultCollisionPadding: 0.15,
});

/** 12 curated universal brushable procedural props (automatically cross-prop batched by InstancedMesh). */
export const BRUSH_PRESETS = Object.freeze([
  Object.freeze({
    id: 'pine-tree',
    name: 'Pine Tree',
    category: 'Nature',
    defaultSpacing: 2.8,
    defaultRadius: 4.5,
    parts: Object.freeze([
      { at: [0, 0.95, 0], size: [0.36, 1.9, 0.36], color: '#5c402c', shape: 'cylinder', roughness: 0.92 },
      { at: [0, 2.2, 0], size: [2.2, 1.8, 2.2], color: '#2b5236', shape: 'cone', roughness: 0.88, vegetation: true },
      { at: [0, 3.25, 0], size: [1.75, 1.6, 1.75], color: '#315e3d', shape: 'cone', roughness: 0.88, vegetation: true },
      { at: [0, 4.15, 0], size: [1.2, 1.3, 1.2], color: '#3a6b46', shape: 'cone', roughness: 0.86, vegetation: true },
    ]),
  }),
  Object.freeze({
    id: 'broadleaf-tree',
    name: 'Broadleaf Tree',
    category: 'Nature',
    defaultSpacing: 3.6,
    defaultRadius: 5.5,
    parts: Object.freeze([
      { at: [0, 1.25, 0], size: [0.48, 2.5, 0.48], color: '#614632', shape: 'cylinder', roughness: 0.92 },
      { at: [-0.5, 2.1, 0.18], size: [0.2, 1.1, 0.2], color: '#614632', shape: 'cylinder', rotation: [0, 0, 30], roughness: 0.92 },
      { at: [0.5, 2.15, -0.15], size: [0.2, 1.1, 0.2], color: '#614632', shape: 'cylinder', rotation: [0, 0, -28], roughness: 0.92 },
      { at: [0, 3.3, 0], size: [2.3, 1.6, 2.1], color: '#3b6b3e', shape: 'sphere', roughness: 0.86, vegetation: true },
      { at: [-1.0, 2.85, 0.35], size: [1.55, 1.25, 1.55], color: '#447846', shape: 'sphere', roughness: 0.86, vegetation: true },
      { at: [1.0, 2.88, -0.32], size: [1.6, 1.25, 1.5], color: '#335e36', shape: 'sphere', roughness: 0.86, vegetation: true },
    ]),
  }),
  Object.freeze({
    id: 'bush',
    name: 'Shrub / Bush',
    category: 'Nature',
    defaultSpacing: 1.4,
    defaultRadius: 3.2,
    parts: Object.freeze([
      { at: [0, 0.42, 0], size: [1.05, 0.84, 0.95], color: '#396b3d', shape: 'sphere', roughness: 0.88, vegetation: true },
      { at: [-0.45, 0.32, 0.25], size: [0.68, 0.62, 0.68], color: '#447a47', shape: 'sphere', roughness: 0.88, vegetation: true },
      { at: [0.42, 0.3, -0.22], size: [0.64, 0.58, 0.64], color: '#2f5c33', shape: 'sphere', roughness: 0.88, vegetation: true },
    ]),
  }),
  Object.freeze({
    id: 'boulder',
    name: 'Moss Boulder',
    category: 'Nature',
    defaultSpacing: 1.8,
    defaultRadius: 3.8,
    parts: Object.freeze([
      { at: [0, 0.42, 0], size: [1.4, 0.88, 1.15], color: '#6b7075', shape: 'sphere', roughness: 0.94 },
      { at: [0.58, 0.25, 0.38], size: [0.74, 0.52, 0.68], color: '#5b6166', shape: 'sphere', roughness: 0.95 },
    ]),
  }),
  Object.freeze({
    id: 'streetlamp',
    name: 'Streetlamp',
    category: 'Lights',
    defaultSpacing: 4.5,
    defaultRadius: 4.0,
    parts: Object.freeze([
      { at: [0, 0.14, 0], size: [0.42, 0.28, 0.42], color: '#2b313a', shape: 'cylinder', roughness: 0.7, metalness: 0.5 },
      { at: [0, 2.15, 0], size: [0.14, 3.85, 0.14], color: '#333b46', shape: 'cylinder', roughness: 0.6, metalness: 0.65 },
      { at: [0.36, 4.02, 0], size: [0.76, 0.08, 0.08], color: '#38414d', roughness: 0.6, metalness: 0.65 },
      { at: [0.68, 3.88, 0], size: [0.44, 0.22, 0.44], color: '#2b313a', shape: 'cone', roughness: 0.65, metalness: 0.5 },
      { at: [0.68, 3.74, 0], size: [0.24, 0.24, 0.24], color: '#ffd08a', shape: 'sphere', glow: true, roughness: 0.2 },
    ]),
  }),
  Object.freeze({
    id: 'stone-lamp',
    name: 'Stone Lantern',
    category: 'Lights',
    defaultSpacing: 3.2,
    defaultRadius: 3.5,
    parts: Object.freeze([
      { at: [0, 0.18, 0], size: [0.66, 0.36, 0.66], color: '#8d8478', roughness: 0.9 },
      { at: [0, 0.88, 0], size: [0.3, 1.06, 0.3], color: '#a3998b', shape: 'cylinder', roughness: 0.88 },
      { at: [0, 1.46, 0], size: [0.52, 0.15, 0.52], color: '#8d8478', shape: 'torus', rotation: [90, 0, 0], roughness: 0.88 },
      { at: [0, 1.62, 0], size: [0.34, 0.24, 0.34], color: '#ffb957', shape: 'cone', glow: true, roughness: 0.25 },
    ]),
  }),
  Object.freeze({
    id: 'sandstone-pillar',
    name: 'Sandstone Pillar',
    category: 'Architecture',
    defaultSpacing: 3.2,
    defaultRadius: 4.0,
    parts: Object.freeze([
      { at: [0, 0.16, 0], size: [0.76, 0.32, 0.76], color: '#b58d67', roughness: 0.88 },
      { at: [0, 0.38, 0], size: [0.62, 0.14, 0.62], color: '#c49d76', shape: 'torus', rotation: [90, 0, 0], roughness: 0.85 },
      { at: [0, 1.85, 0], size: [0.46, 2.9, 0.46], color: '#cfa982', shape: 'cylinder', roughness: 0.84 },
      { at: [0, 3.32, 0], size: [0.64, 0.14, 0.64], color: '#c49d76', shape: 'torus', rotation: [90, 0, 0], roughness: 0.85 },
      { at: [0, 3.54, 0], size: [0.84, 0.28, 0.84], color: '#b58d67', roughness: 0.88 },
    ]),
  }),
  Object.freeze({
    id: 'fence-section',
    name: 'Fence / Guardrail',
    category: 'Architecture',
    defaultSpacing: 2.2,
    defaultRadius: 3.0,
    parts: Object.freeze([
      { at: [0, 0.52, -0.95], size: [0.12, 1.04, 0.12], color: '#586270', shape: 'cylinder', roughness: 0.6, metalness: 0.5 },
      { at: [0, 0.52, 0.95], size: [0.12, 1.04, 0.12], color: '#586270', shape: 'cylinder', roughness: 0.6, metalness: 0.5 },
      { at: [0, 0.88, 0], size: [0.08, 0.1, 2.1], color: '#788494', roughness: 0.55, metalness: 0.5 },
      { at: [0, 0.46, 0], size: [0.07, 0.08, 2.1], color: '#6b7787', roughness: 0.55, metalness: 0.5 },
    ]),
  }),
  Object.freeze({
    id: 'market-stall',
    name: 'Market Stall',
    category: 'Props',
    defaultSpacing: 3.2,
    defaultRadius: 4.5,
    parts: Object.freeze([
      { at: [-1.1, 1.2, -0.7], size: [0.1, 2.4, 0.1], color: '#6b4d32', shape: 'cylinder', roughness: 0.88 },
      { at: [1.1, 1.2, -0.7], size: [0.1, 2.4, 0.1], color: '#6b4d32', shape: 'cylinder', roughness: 0.88 },
      { at: [-1.1, 1.05, 0.7], size: [0.1, 2.1, 0.1], color: '#6b4d32', shape: 'cylinder', roughness: 0.88 },
      { at: [1.1, 1.05, 0.7], size: [0.1, 2.1, 0.1], color: '#6b4d32', shape: 'cylinder', roughness: 0.88 },
      { at: [0, 2.34, 0], size: [2.5, 0.1, 1.8], color: '#c44935', rotation: [12, 0, 0], roughness: 0.9 },
      { at: [0, 0.45, 0.15], size: [2.2, 0.88, 0.95], color: '#8f6944', roughness: 0.88 },
      { at: [-0.65, 1.0, 0.18], size: [0.44, 0.24, 0.44], color: '#d48d3b', shape: 'cylinder', roughness: 0.85 },
      { at: [0, 1.0, 0.18], size: [0.44, 0.24, 0.44], color: '#b83c32', shape: 'cylinder', roughness: 0.85 },
      { at: [0.65, 1.0, 0.18], size: [0.44, 0.24, 0.44], color: '#4d8242', shape: 'cylinder', roughness: 0.85 },
    ]),
  }),
  Object.freeze({
    id: 'crate-cluster',
    name: 'Crate & Barrel',
    category: 'Props',
    defaultSpacing: 2.0,
    defaultRadius: 3.5,
    parts: Object.freeze([
      { at: [-0.42, 0.4, 0.05], size: [0.82, 0.8, 0.82], color: '#8f6944', roughness: 0.88 },
      { at: [0.44, 0.34, -0.08], size: [0.68, 0.68, 0.68], color: '#7a5838', roughness: 0.88 },
      { at: [-0.08, 1.06, -0.04], size: [0.58, 0.52, 0.58], color: '#a17950', roughness: 0.86 },
      { at: [0.78, 0.44, 0.46], size: [0.54, 0.88, 0.54], color: '#4d5d6b', shape: 'cylinder', roughness: 0.55, metalness: 0.45 },
    ]),
  }),
  Object.freeze({
    id: 'bench',
    name: 'Park Bench',
    category: 'Furniture',
    defaultSpacing: 2.6,
    defaultRadius: 3.5,
    parts: Object.freeze([
      { at: [-0.78, 0.22, 0], size: [0.1, 0.44, 0.54], color: '#3b434f', metalness: 0.55, roughness: 0.6 },
      { at: [0, 0.22, 0], size: [0.1, 0.44, 0.54], color: '#3b434f', metalness: 0.55, roughness: 0.6 },
      { at: [0.78, 0.22, 0], size: [0.1, 0.44, 0.54], color: '#3b434f', metalness: 0.55, roughness: 0.6 },
      { at: [0, 0.46, 0.06], size: [1.95, 0.07, 0.52], color: '#8f6743', roughness: 0.82 },
      { at: [0, 0.78, -0.22], size: [1.95, 0.42, 0.07], color: '#805a39', rotation: [-10, 0, 0], roughness: 0.82 },
    ]),
  }),
  Object.freeze({
    id: 'potted-plant',
    name: 'Potted Plant',
    category: 'Nature',
    defaultSpacing: 1.4,
    defaultRadius: 2.8,
    parts: Object.freeze([
      { at: [0, 0.24, 0], size: [0.42, 0.48, 0.42], color: '#a85f42', shape: 'cylinder', roughness: 0.82 },
      { at: [0, 0.76, 0], size: [0.7, 0.72, 0.7], color: '#3e7344', shape: 'sphere', roughness: 0.85, vegetation: true },
      { at: [0.22, 0.98, -0.1], size: [0.48, 0.52, 0.48], color: '#4d8753', shape: 'sphere', roughness: 0.85, vegetation: true },
    ]),
  }),
]);

export const BRUSH_PRESET_IDS = Object.freeze(BRUSH_PRESETS.map((p) => p.id));

export function getBrushPreset(id) {
  return BRUSH_PRESETS.find((p) => p.id === id) || null;
}

const clamp = (v, lo, hi, fallback) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const round3 = (n) => Math.round(n * 1000) / 1000;

/** Deterministic Mulberry32 PRNG returning floats in [0, 1). */
export function createBrushRng(seed = 1) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Measure ground-level 2D XZ half-extents `{ hx, hz, radius }` for a brush preset or prop. */
export function measureFootprint(item) {
  if (!item) return { hx: 0.5, hz: 0.5, radius: 0.71 };
  let minX = -0.5; let maxX = 0.5;
  let minZ = -0.5; let maxZ = 0.5;
  let isRound = false;
  if (item.kind === 'wall') {
    minX = -1.25; maxX = 1.25;
    minZ = -0.12; maxZ = 0.12;
  } else if (Array.isArray(item.parts) && item.parts.length) {
    // Prefer ground-contact parts (bottom below 2.0 m) so high lamp arms or tall tree crowns
    // do not create oversized invisible exclusion zones at pedestrian level.
    const groundParts = item.parts.filter((p) => Array.isArray(p?.at) && Array.isArray(p?.size) && (p.at[1] - p.size[1] / 2) < 2.0);
    const activeParts = groundParts.length ? groundParts : item.parts;
    const b = computeAssemblyBounds(activeParts);
    if (b) {
      minX = b.min[0]; maxX = b.max[0];
      minZ = b.min[2]; maxZ = b.max[2];
    }
    const allVegOrRound = activeParts.every((p) => p?.vegetation === true || ['cylinder', 'cone', 'sphere'].includes(p?.shape));
    if (allVegOrRound) isRound = true;
  }
  const [sx, , sz] = Array.isArray(item.scale) && item.scale.length === 3 ? item.scale : [1, 1, 1];
  const rawHx = Math.max(0.15, ((maxX - minX) / 2) * Math.abs(sx));
  const rawHz = Math.max(0.15, ((maxZ - minZ) / 2) * Math.abs(sz));
  if (isRound) {
    const r = Math.max(rawHx, rawHz);
    return { hx: round3(r * 0.78), hz: round3(r * 0.78), radius: round3(r) };
  }
  const rotYDeg = Array.isArray(item.rotation) && Number.isFinite(item.rotation[1]) ? item.rotation[1] : 0;
  const rad = (rotYDeg * Math.PI) / 180;
  const ca = Math.abs(Math.cos(rad));
  const sa = Math.abs(Math.sin(rad));
  const hx = rawHx * ca + rawHz * sa;
  const hz = rawHx * sa + rawHz * ca;
  return { hx: round3(hx), hz: round3(hz), radius: round3(Math.hypot(hx, hz)) };
}

/**
 * Collect conservative 2D XZ footprints (in Three.js world coordinates) for all visible scene props
 * and hero actor start positions so brushed props avoid clipping through buildings and characters.
 */
export function collectSceneFootprints(plan, activeShot = null) {
  const boxes = [];
  const props = Array.isArray(plan?.props) ? plan.props : [];
  for (const prop of props) {
    if (!prop || prop.hidden) continue;
    const fp = measureFootprint(prop);
    const cx = Number.isFinite(prop.x) ? prop.x : 0;
    const cz = Number.isFinite(prop.y) ? -prop.y : 0;
    // Skip very thin full-stage ground slabs (e.g. paved roads/courtyard floors <= 0.25m tall covering > 6m)
    // so you CAN paint trees, crates, lamps, and stalls ON TOP of paved plazas and roads!
    if (prop.kind === 'assembly' && Array.isArray(prop.parts) && prop.parts.length) {
      const b = computeAssemblyBounds(prop.parts);
      const sy = Array.isArray(prop.scale) && Number.isFinite(prop.scale[1]) ? prop.scale[1] : 1;
      const height = b ? (b.max[1] - b.min[1]) * Math.abs(sy) : 1;
      if (height <= 0.35 && (fp.hx >= 2.5 || fp.hz >= 2.5)) continue;
    }
    boxes.push({ x: cx, z: cz, hx: fp.hx, hz: fp.hz, kind: 'prop', name: prop.name || '' });
  }

  const chars = Array.isArray(plan?.characters) ? plan.characters : [];
  const shot = activeShot || plan?.shots?.[0] || null;
  for (let i = 0; i < chars.length; i += 1) {
    let ax = (i - (chars.length - 1) / 2) * 1.35;
    let az = 0;
    const pathEntry = shot?.actorPaths?.find((p) => p.actor === i);
    const firstKey = pathEntry?.keys?.[0];
    if (Array.isArray(firstKey)) {
      ax = Number.isFinite(firstKey[1]) ? firstKey[1] : ax;
      az = firstKey.length === 4 ? (Number.isFinite(firstKey[3]) ? firstKey[3] : az) : (Number.isFinite(firstKey[2]) ? firstKey[2] : az);
    } else if (Array.isArray(shot?.staging?.actors?.[i])) {
      const mark = shot.staging.actors[i];
      if (Number.isFinite(mark[0])) ax = mark[0];
      if (Number.isFinite(mark[2])) az = mark[2];
    }
    boxes.push({
      x: ax,
      z: az,
      hx: BRUSH_LIMITS.actorPaddingRadius,
      hz: BRUSH_LIMITS.actorPaddingRadius,
      kind: 'actor',
      name: chars[i]?.name || `Actor ${i + 1}`,
    });
  }
  return boxes;
}

/** 2D AABB overlap check in XZ world plane with configurable padding margin. */
export function overlapsAnyFootprint(candidate, obstacles, padding = BRUSH_LIMITS.defaultCollisionPadding) {
  const pad = Math.max(0, Number(padding) || 0);
  for (const box of obstacles) {
    if (
      Math.abs(candidate.x - box.x) < candidate.hx + box.hx + pad &&
      Math.abs(candidate.z - box.z) < candidate.hz + box.hz + pad
    ) {
      return true;
    }
  }
  return false;
}

function normalizePointXZ(pt) {
  if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1]))) {
    return { x: Number(pt[0]), z: Number(pt[1]) };
  }
  if (pt && typeof pt === 'object' && Number.isFinite(Number(pt.x)) && Number.isFinite(Number(pt.z))) {
    return { x: Number(pt.x), z: Number(pt.z) };
  }
  return null;
}

function stageBounds(stage) {
  const w = clamp(Number(stage?.width), 2, 200, 24);
  const d = clamp(Number(stage?.depth), 2, 200, 24);
  return { halfW: Math.min(99, w / 2), halfD: Math.min(99, d / 2) };
}

function insideStage(x, z, bounds, margin = 0) {
  return Math.abs(x) <= bounds.halfW - margin && Math.abs(z) <= bounds.halfD - margin;
}

/**
 * Sample deterministic collision-aware Scatter placements along a dragged floor stroke.
 * Coordinates use Three.js world XZ; returned placements carry both world `(worldX, worldZ)` and `.scene` `(x, y)`.
 */
export function sampleScatterStroke({
  points = [],
  template,
  radius = 3.5,
  spacing = 2.4,
  seed = 1,
  scaleJitter = 0.15,
  randomYaw = true,
  collisionPadding = BRUSH_LIMITS.defaultCollisionPadding,
  avoidCollisions = true,
  stage = null,
  obstacles = [],
  maxCount = BRUSH_LIMITS.maxPerStroke,
} = {}) {
  const cleanPoints = (Array.isArray(points) ? points : []).map(normalizePointXZ).filter(Boolean);
  const cap = Math.max(0, Math.min(BRUSH_LIMITS.maxPerStroke, Math.floor(Number(maxCount) || 0)));
  if (!cleanPoints.length || cap === 0) {
    return { placements: [], skippedCollisions: 0, capped: cap === 0 && cleanPoints.length > 0 };
  }

  const r = clamp(Number(radius), BRUSH_LIMITS.minRadius, BRUSH_LIMITS.maxRadius, 3.5);
  const sp = clamp(Number(spacing), BRUSH_LIMITS.minSpacing, BRUSH_LIMITS.maxSpacing, 2.4);
  const jitter = clamp(Number(scaleJitter), BRUSH_LIMITS.minScaleJitter, BRUSH_LIMITS.maxScaleJitter, 0.15);
  const rng = createBrushRng(seed);
  const baseFp = measureFootprint(template);
  const bounds = stageBounds(stage);

  // Resample polyline into evenly spaced stroke centers
  const centers = [cleanPoints[0]];
  const stepLen = Math.max(0.4, Math.min(sp * 0.75, r * 0.65));
  let carry = 0;
  for (let i = 1; i < cleanPoints.length; i += 1) {
    const a = cleanPoints[i - 1];
    const b = cleanPoints[i];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    if (segLen < 1e-4) continue;
    let dist = stepLen - carry;
    while (dist <= segLen) {
      const t = dist / segLen;
      centers.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      dist += stepLen;
    }
    carry = segLen - (dist - stepLen);
  }

  const placements = [];
  let skippedCollisions = 0;
  let capped = false;

  // Attempts per center scale with area / spacing^2, bounded so drags stay instant (< 1 ms)
  const attemptsPerCenter = Math.max(3, Math.min(18, Math.round((Math.PI * r * r) / (sp * sp) * 1.45)));

  for (const center of centers) {
    if (placements.length >= cap) {
      capped = true;
      break;
    }
    for (let attempt = 0; attempt < attemptsPerCenter; attempt += 1) {
      if (placements.length >= cap) {
        capped = true;
        break;
      }
      const angle = rng() * Math.PI * 2;
      const dist = attempt === 0 && centers.length === 1 ? rng() * Math.min(r * 0.25, 0.5) : Math.sqrt(rng()) * r;
      const wx = round3(center.x + Math.cos(angle) * dist);
      const wz = round3(center.z + Math.sin(angle) * dist);
      const scaleFactor = round3(clamp(1 + (rng() * 2 - 1) * jitter, 0.5, 2.0, 1));
      const rotY = randomYaw ? Math.round(rng() * 360) % 360 : 0;

      if (!insideStage(wx, wz, bounds, 0.1)) continue;

      // Enforce minimum spacing against already-accepted placements in this stroke
      let tooClose = false;
      for (const p of placements) {
        if (Math.hypot(wx - p.worldX, wz - p.worldZ) < sp) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const candidateFp = {
        x: wx,
        z: wz,
        hx: baseFp.hx * scaleFactor,
        hz: baseFp.hz * scaleFactor,
      };
      if (avoidCollisions && overlapsAnyFootprint(candidateFp, obstacles, collisionPadding)) {
        skippedCollisions += 1;
        continue;
      }

      placements.push({
        x: wx,
        y: round3(-wz),
        worldX: wx,
        worldZ: wz,
        elevation: 0,
        rotation: [0, rotY, 0],
        scale: [scaleFactor, scaleFactor, scaleFactor],
      });
    }
  }

  return { placements, skippedCollisions, capped };
}

/**
 * Sample evenly spaced Line / Row placements from `start` to `end` aligned tangent or perpendicular
 * to the stroke vector, with optional collision avoidance and seeded scale jitter.
 */
export function sampleLineStroke({
  start,
  end,
  template,
  spacing = 2.4,
  align = 'tangent',
  yawOffset = 0,
  seed = 1,
  scaleJitter = 0,
  collisionPadding = 0.12,
  avoidCollisions = true,
  stage = null,
  obstacles = [],
  maxCount = BRUSH_LIMITS.maxPerStroke,
} = {}) {
  const p0 = normalizePointXZ(start);
  const p1 = normalizePointXZ(end) || p0;
  const cap = Math.max(0, Math.min(BRUSH_LIMITS.maxPerStroke, Math.floor(Number(maxCount) || 0)));
  if (!p0 || cap === 0) {
    return { placements: [], skippedCollisions: 0, capped: cap === 0 && Boolean(p0) };
  }

  const sp = clamp(Number(spacing), BRUSH_LIMITS.minSpacing, BRUSH_LIMITS.maxSpacing, 2.4);
  const jitter = clamp(Number(scaleJitter), BRUSH_LIMITS.minScaleJitter, BRUSH_LIMITS.maxScaleJitter, 0);
  const extraYaw = Number.isFinite(Number(yawOffset)) ? Number(yawOffset) : 0;
  const rng = createBrushRng(seed);
  const bounds = stageBounds(stage);

  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  const totalLen = Math.hypot(dx, dz);
  const rawSteps = totalLen < 1e-4 ? 1 : Math.floor(totalLen / sp) + 1;
  const tangentDeg = totalLen < 1e-4 ? 0 : (Math.atan2(dx, dz) * 180) / Math.PI;
  const baseYaw = align === 'perpendicular' ? tangentDeg + 90 : tangentDeg;
  const rotY = Math.round((((baseYaw + extraYaw) % 360) + 360) % 360);

  const baseFp = measureFootprint({ ...template, rotation: [0, rotY, 0] });
  const placements = [];
  let skippedCollisions = 0;
  let capped = false;

  for (let i = 0; i < rawSteps; i += 1) {
    if (placements.length >= cap) {
      capped = true;
      break;
    }
    const t = rawSteps === 1 ? 0 : (i * sp) / Math.max(totalLen, 1e-6);
    const clampedT = Math.min(1, t);
    const wx = round3(p0.x + dx * clampedT);
    const wz = round3(p0.z + dz * clampedT);
    const scaleFactor = jitter > 0 ? round3(clamp(1 + (rng() * 2 - 1) * jitter, 0.5, 2.0, 1)) : 1;

    if (!insideStage(wx, wz, bounds, 0.1)) continue;

    const candidateFp = {
      x: wx,
      z: wz,
      hx: baseFp.hx * scaleFactor,
      hz: baseFp.hz * scaleFactor,
    };
    if (avoidCollisions && overlapsAnyFootprint(candidateFp, obstacles, collisionPadding)) {
      skippedCollisions += 1;
      continue;
    }

    placements.push({
      x: wx,
      y: round3(-wz),
      worldX: wx,
      worldZ: wz,
      elevation: 0,
      rotation: [0, rotY, 0],
      scale: [scaleFactor, scaleFactor, scaleFactor],
    });
  }

  return { placements, skippedCollisions, capped };
}

/** Turn pure brush placements + preset template into normal editable `kind: 'assembly'` props. */
export function buildBrushProps(placements, template, makeId) {
  if (!Array.isArray(placements) || !placements.length || !template) return [];
  let seq = 0;
  const nextId = typeof makeId === 'function' ? makeId : () => `brush-${template.id || 'prop'}-${++seq}`;
  const baseName = String(template.name || 'Brushed Prop').slice(0, 72);
  const parts = Array.isArray(template.parts) ? template.parts : null;
  const kind = parts?.length ? 'assembly' : (template.kind || 'box');
  return placements.map((p, idx) => ({
    id: nextId(),
    kind,
    name: placements.length > 1 ? `${baseName} ${idx + 1}`.slice(0, 80) : baseName,
    x: p.x,
    y: p.y,
    ...(p.elevation ? { elevation: p.elevation } : {}),
    ...(Array.isArray(p.rotation) && p.rotation.some((a) => Math.abs(a) > 1e-6) ? { rotation: p.rotation } : {}),
    ...(Array.isArray(p.scale) && p.scale.some((s) => Math.abs(s - 1) > 1e-4) ? { scale: p.scale } : {}),
    file: '',
    credit: template.credit || CREDIT,
    ...(parts ? { parts } : {}),
  }));
}
