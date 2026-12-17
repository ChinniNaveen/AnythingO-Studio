// Visual prop & set-piece previews for 3D Studio: starter set pieces and deterministic
// zero-WebGL isometric SVG rendering for assemblies, boxes, walls, and GLB models.
import { blockWall } from './prop-physics.mjs';

const COS30 = Math.cos(Math.PI / 6);
const SIN30 = 0.5;
const HEX = /^#[0-9a-f]{6}$/i;

/** Original AnythingO Studio starter set pieces (MIT). All parts sit grounded on y >= 0. */
export const STARTER_SET_PIECES = Object.freeze([
  Object.freeze({
    id: 'table',
    name: 'Table',
    category: 'Furniture',
    description: 'Simple wooden table for dining, desks, or cafés',
    credit: 'Original AnythingO Studio geometry',
    parts: Object.freeze([
      Object.freeze({ at: [-0.62, 0.36, -0.34], size: [0.08, 0.72, 0.08], color: '#785436' }),
      Object.freeze({ at: [0.62, 0.36, -0.34], size: [0.08, 0.72, 0.08], color: '#785436' }),
      Object.freeze({ at: [-0.62, 0.36, 0.34], size: [0.08, 0.72, 0.08], color: '#785436' }),
      Object.freeze({ at: [0.62, 0.36, 0.34], size: [0.08, 0.72, 0.08], color: '#785436' }),
      Object.freeze({ at: [0, 0.75, 0], size: [1.45, 0.07, 0.85], color: '#a0724c' }),
    ]),
  }),
  Object.freeze({
    id: 'chair',
    name: 'Chair',
    category: 'Furniture',
    description: 'Seated blocking prop for characters',
    credit: 'Original AnythingO Studio geometry',
    parts: Object.freeze([
      Object.freeze({ at: [-0.2, 0.22, -0.2], size: [0.06, 0.44, 0.06], color: '#6b4b32' }),
      Object.freeze({ at: [0.2, 0.22, -0.2], size: [0.06, 0.44, 0.06], color: '#6b4b32' }),
      Object.freeze({ at: [-0.2, 0.22, 0.2], size: [0.06, 0.44, 0.06], color: '#6b4b32' }),
      Object.freeze({ at: [0.2, 0.22, 0.2], size: [0.06, 0.44, 0.06], color: '#6b4b32' }),
      Object.freeze({ at: [0, 0.46, 0], size: [0.48, 0.06, 0.48], color: '#8f6544' }),
      Object.freeze({ at: [0, 0.72, -0.21], size: [0.48, 0.48, 0.06], color: '#835b3d' }),
    ]),
  }),
  Object.freeze({
    id: 'doorway-arch',
    name: 'Doorway arch',
    category: 'Buildings',
    description: 'Walk-through threshold and frame for entrances',
    credit: 'Original AnythingO Studio geometry',
    parts: Object.freeze([
      Object.freeze({ at: [0, 0.04, 0], size: [1.9, 0.08, 0.42], color: '#7d7870' }),
      Object.freeze({ at: [-0.78, 1.24, 0], size: [0.34, 2.32, 0.36], color: '#9f998f' }),
      Object.freeze({ at: [0.78, 1.24, 0], size: [0.34, 2.32, 0.36], color: '#9f998f' }),
      Object.freeze({ at: [0, 2.54, 0], size: [2.04, 0.28, 0.42], color: '#b0aa9f' }),
    ]),
  }),
  Object.freeze({
    id: 'crate-stack',
    name: 'Crate stack',
    category: 'Props',
    description: 'Layered cargo crates for cover and alleys',
    credit: 'Original AnythingO Studio geometry',
    parts: Object.freeze([
      Object.freeze({ at: [-0.42, 0.42, 0.04], size: [0.84, 0.84, 0.84], color: '#9f764d' }),
      Object.freeze({ at: [0.46, 0.36, -0.06], size: [0.72, 0.72, 0.72], color: '#8a643f' }),
      Object.freeze({ at: [-0.08, 1.12, -0.02], size: [0.64, 0.56, 0.64], color: '#b3885c' }),
    ]),
  }),
  Object.freeze({
    id: 'pillar',
    name: 'Pillar',
    category: 'Buildings',
    description: 'Architectural column for halls and courtyards',
    credit: 'Original AnythingO Studio geometry',
    parts: Object.freeze([
      Object.freeze({ at: [0, 0.14, 0], size: [0.72, 0.28, 0.72], color: '#8f8b84' }),
      Object.freeze({ at: [0, 1.62, 0], size: [0.48, 2.68, 0.48], color: '#aba79f' }),
      Object.freeze({ at: [0, 3.08, 0], size: [0.74, 0.24, 0.74], color: '#b8b4ac' }),
    ]),
  }),
  Object.freeze({
    id: 'staircase',
    name: 'Staircase',
    category: 'Buildings',
    description: 'Six steps up to a raised landing',
    credit: 'Original AnythingO Studio geometry',
    parts: Object.freeze([
      Object.freeze({ at: [0, 0.14, 0.85], size: [1.5, 0.28, 0.34], color: '#8d939c' }),
      Object.freeze({ at: [0, 0.28, 0.51], size: [1.5, 0.56, 0.34], color: '#949aa3' }),
      Object.freeze({ at: [0, 0.42, 0.17], size: [1.5, 0.84, 0.34], color: '#9ba1aa' }),
      Object.freeze({ at: [0, 0.56, -0.17], size: [1.5, 1.12, 0.34], color: '#a1a7b0' }),
      Object.freeze({ at: [0, 0.7, -0.51], size: [1.5, 1.4, 0.34], color: '#a7adb6' }),
      Object.freeze({ at: [0, 0.84, -0.92], size: [1.5, 1.68, 0.48], color: '#adb3bc' }),
    ]),
  }),
]);

/** Core starter primitives surfaced at the top of the visual prop gallery. */
export const STARTER_PRIMITIVES = Object.freeze([
  Object.freeze({
    id: 'box',
    kind: 'box',
    name: 'Box',
    category: 'Starter',
    description: 'Simple 1 m blockout cube',
  }),
  Object.freeze({
    id: 'wall',
    kind: 'wall',
    name: 'Wall',
    category: 'Starter',
    description: '2.5 m room or alley wall',
  }),
  Object.freeze({
    id: 'block-wall',
    kind: 'assembly',
    name: 'Block wall',
    category: 'Starter',
    description: '18 blocks that can collapse with physics',
    parts: blockWall().parts,
  }),
]);

/** Adjusts a 6-digit hex color brightness by `factor` (e.g. 1.14 for top face, 0.72 for shaded side). */
export function shadeHex(hex, factor = 1) {
  const clean = typeof hex === 'string' && HEX.test(hex.trim()) ? hex.trim().slice(1) : '8aa1b5';
  const r = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(0, 2), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(2, 4), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(4, 6), 16) * factor)));
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

const isoPoint = (x, y, z) => [(x - z) * COS30, (x + z) * SIN30 - y];
const round1 = (n) => Math.round(n * 10) / 10;

// Orthographic isometric view vector (normalized (1,1,1)) and directional key light.
const ISO_VIEW = [1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)];
const ISO_LIGHT = (() => {
  const lx = 0.48; const ly = 0.86; const lz = 0.16;
  const len = Math.hypot(lx, ly, lz);
  return [lx / len, ly / len, lz / len];
})();

function rotateEulerXYZ(x, y, z, rxDeg, ryDeg, rzDeg) {
  const deg = Math.PI / 180;
  let px = x; let py = y; let pz = z;
  if (rxDeg) {
    const c = Math.cos(rxDeg * deg); const s = Math.sin(rxDeg * deg);
    const ny = py * c - pz * s; const nz = py * s + pz * c;
    py = ny; pz = nz;
  }
  if (ryDeg) {
    const c = Math.cos(ryDeg * deg); const s = Math.sin(ryDeg * deg);
    const nx = px * c + pz * s; const nz = -px * s + pz * c;
    px = nx; pz = nz;
  }
  if (rzDeg) {
    const c = Math.cos(rzDeg * deg); const s = Math.sin(rzDeg * deg);
    const nx = px * c - py * s; const ny = px * s + py * c;
    px = nx; py = ny;
  }
  return [px, py, pz];
}

/** Generate unit local convex/faceted faces `[[x,y,z], ...]` in CCW outward winding for any supported shape. */
function localFacesForShape(shape) {
  if (shape === 'cylinder') {
    const segs = 10;
    const faces = [];
    const topRing = [];
    const botRing = [];
    for (let i = 0; i < segs; i += 1) {
      const a = (i / segs) * Math.PI * 2;
      const x = Math.cos(a) * 0.5;
      const z = Math.sin(a) * 0.5;
      topRing.push([x, 0.5, z]);
      botRing.push([x, -0.5, z]);
    }
    for (let i = 0; i < segs; i += 1) {
      const n = (i + 1) % segs;
      faces.push([botRing[i], topRing[i], topRing[n], botRing[n]]);
    }
    faces.push([...topRing].reverse());
    faces.push(botRing);
    return faces;
  }

  if (shape === 'cone') {
    const segs = 10;
    const faces = [];
    const apex = [0, 0.5, 0];
    const botRing = [];
    for (let i = 0; i < segs; i += 1) {
      const a = (i / segs) * Math.PI * 2;
      botRing.push([Math.cos(a) * 0.5, -0.5, Math.sin(a) * 0.5]);
    }
    for (let i = 0; i < segs; i += 1) {
      const n = (i + 1) % segs;
      faces.push([botRing[i], apex, botRing[n]]);
    }
    faces.push(botRing);
    return faces;
  }

  if (shape === 'sphere') {
    const uSegs = 8;
    const vSegs = 5;
    const faces = [];
    const rings = [];
    for (let v = 0; v <= vSegs; v += 1) {
      const phi = (v / vSegs) * Math.PI;
      const y = Math.cos(phi) * 0.5;
      const r = Math.sin(phi) * 0.5;
      const ring = [];
      for (let u = 0; u < uSegs; u += 1) {
        const theta = (u / uSegs) * Math.PI * 2;
        ring.push([Math.cos(theta) * r, y, Math.sin(theta) * r]);
      }
      rings.push(ring);
    }
    for (let v = 0; v < vSegs; v += 1) {
      for (let u = 0; u < uSegs; u += 1) {
        const un = (u + 1) % uSegs;
        if (v === 0) {
          faces.push([rings[0][0], rings[1][un], rings[1][u]]);
        } else if (v === vSegs - 1) {
          faces.push([rings[v][u], rings[v][un], rings[vSegs][0]]);
        } else {
          faces.push([rings[v][u], rings[v][un], rings[v + 1][un], rings[v + 1][u]]);
        }
      }
    }
    return faces;
  }

  if (shape === 'capsule') {
    const segs = 8;
    // Latitudes from top pole (+0.5) to bottom pole (-0.5) matching unit capsule height 1.0, diameter 1.0.
    const profile = [
      [0, 0.5],
      [0.36, 0.42],
      [0.5, 0.18],
      [0.5, -0.18],
      [0.36, -0.42],
      [0, -0.5],
    ];
    const rings = profile.map(([r, y]) => {
      const ring = [];
      for (let i = 0; i < segs; i += 1) {
        const a = (i / segs) * Math.PI * 2;
        ring.push([Math.cos(a) * r, y, Math.sin(a) * r]);
      }
      return ring;
    });
    const faces = [];
    for (let v = 0; v < profile.length - 1; v += 1) {
      for (let u = 0; u < segs; u += 1) {
        const un = (u + 1) % segs;
        if (v === 0) {
          faces.push([rings[0][0], rings[1][un], rings[1][u]]);
        } else if (v === profile.length - 2) {
          faces.push([rings[v][u], rings[v][un], rings[v + 1][0]]);
        } else {
          faces.push([rings[v][u], rings[v][un], rings[v + 1][un], rings[v + 1][u]]);
        }
      }
    }
    return faces;
  }

  if (shape === 'torus') {
    const majorSegs = 10;
    const minorSegs = 6;
    const R = 0.36;
    const r = 0.14;
    const grid = [];
    for (let i = 0; i < majorSegs; i += 1) {
      const u = (i / majorSegs) * Math.PI * 2;
      const cu = Math.cos(u); const su = Math.sin(u);
      const ring = [];
      for (let j = 0; j < minorSegs; j += 1) {
        const v = (j / minorSegs) * Math.PI * 2;
        const cv = Math.cos(v); const sv = Math.sin(v);
        ring.push([(R + r * cv) * cu, (R + r * cv) * su, r * sv]);
      }
      grid.push(ring);
    }
    const faces = [];
    for (let i = 0; i < majorSegs; i += 1) {
      const inext = (i + 1) % majorSegs;
      for (let j = 0; j < minorSegs; j += 1) {
        const jnext = (j + 1) % minorSegs;
        faces.push([grid[i][j], grid[inext][j], grid[inext][jnext], grid[i][jnext]]);
      }
    }
    return faces;
  }

  // Default unit box (all 6 faces, CCW outward winding).
  return [
    [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]],   // +Z
    [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]], // -Z
    [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]],   // +X
    [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]], // -X
    [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]],   // +Y
    [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]], // -Y
  ];
}

function faceNormal(verts) {
  if (verts.length < 3) return [0, 1, 0];
  const [ax, ay, az] = verts[0];
  const [bx, by, bz] = verts[1];
  const [cx, cy, cz] = verts[2];
  const ux = bx - ax; const uy = by - ay; const uz = bz - az;
  const vx = cx - ax; const vy = cy - ay; const vz = cz - az;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  return len > 1e-8 ? [nx / len, ny / len, nz / len] : [0, 1, 0];
}

/**
 * Pure isometric projection of an assembly's `parts[]` into shaded SVG polygons.
 * Supports box, cylinder, cone, sphere, capsule, torus, rotation, glow, and opacity.
 * Zero WebGL contexts; deterministic back-to-front painter's order.
 */
export function projectAssemblyIso(parts, { width = 96, height = 64, padding = 7 } = {}) {
  const safeParts = Array.isArray(parts)
    ? parts.filter((p) => Array.isArray(p?.at) && p.at.length === 3 && Array.isArray(p?.size) && p.size.length === 3)
    : [];
  const viewBox = `0 0 ${width} ${height}`;
  if (!safeParts.length) {
    return { viewBox, faces: [], shadow: { cx: width / 2, cy: height * 0.78, rx: width * 0.24, ry: height * 0.08 } };
  }

  const items = safeParts.map((part) => {
    const [cx, cy, cz] = part.at;
    const [sx, sy, sz] = part.size;
    const rot = Array.isArray(part.rotation) && part.rotation.length === 3 ? part.rotation : [0, 0, 0];
    const hasRot = rot.some((a) => Number.isFinite(a) && Math.abs(a) > 1e-4);
    const shape = typeof part.shape === 'string' && ['cylinder', 'cone', 'sphere', 'capsule', 'torus'].includes(part.shape)
      ? part.shape
      : 'box';
    const color = typeof part.color === 'string' && HEX.test(part.color) ? part.color : '#8aa1b5';
    const glow = Boolean(part.glow);
    const opacity = Number.isFinite(part.opacity) && part.opacity >= 0.05 && part.opacity < 0.999 ? part.opacity : 1;

    const xf = ([lx, ly, lz]) => {
      let x = lx * sx; let y = ly * sy; let z = lz * sz;
      if (hasRot) [x, y, z] = rotateEulerXYZ(x, y, z, rot[0], rot[1], rot[2]);
      return [cx + x, cy + y, cz + z];
    };

    const rawFaces = localFacesForShape(shape).map((poly) => poly.map(xf));
    let minX = Infinity; let maxX = -Infinity;
    let minY = Infinity; let maxY = -Infinity;
    let minZ = Infinity; let maxZ = -Infinity;
    for (const poly of rawFaces) {
      for (const [x, y, z] of poly) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
    }

    return {
      minX, maxX, minY, maxY, minZ, maxZ,
      cx, cy, cz, shape, hasRot, color, glow, opacity, rawFaces,
    };
  });

  // Painter's sort from back (-X,-Z,-Y) to front (+X,+Z,+Y).
  items.sort((a, b) => {
    if (a.maxY <= b.minY + 1e-4) return -1;
    if (b.maxY <= a.minY + 1e-4) return 1;
    const depthDiff = (a.cx + a.cz) - (b.cx + b.cz);
    if (Math.abs(depthDiff) > 1e-4) return depthDiff;
    return a.cy - b.cy;
  });

  let minPx = Infinity; let maxPx = -Infinity;
  let minPy = Infinity; let maxPy = -Infinity;
  for (const item of items) {
    for (const poly of item.rawFaces) {
      for (const [x, y, z] of poly) {
        const [px, py] = isoPoint(x, y, z);
        if (px < minPx) minPx = px;
        if (px > maxPx) maxPx = px;
        if (py < minPy) minPy = py;
        if (py > maxPy) maxPy = py;
      }
    }
  }

  const spanX = Math.max(0.01, maxPx - minPx);
  const spanY = Math.max(0.01, maxPy - minPy);
  const availW = Math.max(8, width - padding * 2);
  const availH = Math.max(8, height - padding * 2 - 4);
  const scale = Math.min(availW / spanX, availH / spanY);
  const ox = (width - spanX * scale) / 2 - minPx * scale;
  const oy = (height - 3 - spanY * scale) / 2 - minPy * scale;
  const map = (x, y, z) => {
    const [px, py] = isoPoint(x, y, z);
    return `${round1(px * scale + ox)},${round1(py * scale + oy)}`;
  };

  const faces = [];
  for (const item of items) {
    const stroke = shadeHex(item.color, 0.52);
    if (item.shape === 'box' && !item.hasRot) {
      // Exact fast path matching legacy box shading.
      const extra = item.opacity < 1 ? { opacity: item.opacity } : {};
      faces.push({
        points: [map(item.minX, item.minY, item.maxZ), map(item.maxX, item.minY, item.maxZ), map(item.maxX, item.maxY, item.maxZ), map(item.minX, item.maxY, item.maxZ)].join(' '),
        fill: item.glow ? shadeHex(item.color, 1.05) : shadeHex(item.color, 0.74),
        stroke,
        glow: item.glow,
        ...extra,
      });
      faces.push({
        points: [map(item.maxX, item.minY, item.minZ), map(item.maxX, item.maxY, item.minZ), map(item.maxX, item.maxY, item.maxZ), map(item.maxX, item.minY, item.maxZ)].join(' '),
        fill: item.glow ? shadeHex(item.color, 1.12) : shadeHex(item.color, 0.92),
        stroke,
        glow: item.glow,
        ...extra,
      });
      faces.push({
        points: [map(item.minX, item.maxY, item.minZ), map(item.maxX, item.maxY, item.minZ), map(item.maxX, item.maxY, item.maxZ), map(item.minX, item.maxY, item.maxZ)].join(' '),
        fill: item.glow ? shadeHex(item.color, 1.25) : shadeHex(item.color, 1.14),
        stroke,
        glow: item.glow,
        ...extra,
      });
      continue;
    }

    const visible = [];
    for (const poly of item.rawFaces) {
      const n = faceNormal(poly);
      const viewDot = n[0] * ISO_VIEW[0] + n[1] * ISO_VIEW[1] + n[2] * ISO_VIEW[2];
      if (viewDot <= 0.01) continue;
      let fcx = 0; let fcy = 0; let fcz = 0;
      for (const [x, y, z] of poly) { fcx += x; fcy += y; fcz += z; }
      const inv = 1 / poly.length;
      const depth = (fcx + fcy + fcz) * inv;
      const lightDot = Math.max(0, n[0] * ISO_LIGHT[0] + n[1] * ISO_LIGHT[1] + n[2] * ISO_LIGHT[2]);
      const factor = item.glow ? (1.02 + 0.24 * lightDot) : (0.68 + 0.48 * lightDot);
      visible.push({ poly, depth, factor });
    }
    visible.sort((a, b) => a.depth - b.depth);
    const extra = item.opacity < 1 ? { opacity: item.opacity } : {};
    for (const f of visible) {
      faces.push({
        points: f.poly.map(([x, y, z]) => map(x, y, z)).join(' '),
        fill: shadeHex(item.color, f.factor),
        stroke,
        glow: item.glow,
        ...extra,
      });
    }
  }

  return {
    viewBox,
    faces,
    shadow: {
      cx: round1(width / 2),
      cy: round1(Math.min(height - 3, maxPy * scale + oy + 1.5)),
      rx: round1(Math.min(width * 0.42, Math.max(12, spanX * scale * 0.42))),
      ry: round1(Math.max(2.5, height * 0.065)),
    },
  };
}

/** Renders an assembly's parts into a standalone SVG markup string. */
export function assemblyPreviewSvgString(parts, options = {}) {
  const { viewBox, faces, shadow } = projectAssemblyIso(parts, options);
  const polys = faces.map((f) => {
    const op = f.opacity !== undefined ? f.opacity : (f.glow ? 0.96 : 1);
    const opAttr = op < 0.999 ? ` fill-opacity="${op}"` : '';
    return `<polygon points="${f.points}" fill="${f.fill}" stroke="${f.stroke}" stroke-width="0.55" stroke-linejoin="round"${opAttr} />`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" aria-hidden="true">` +
    `<ellipse cx="${shadow.cx}" cy="${shadow.cy}" rx="${shadow.rx}" ry="${shadow.ry}" fill="#000000" fill-opacity="0.22" />` +
    `${polys}</svg>`;
}

/** Crisp isometric SVG markup for simple primitives ('box', 'wall') and imported 3D ('glb') models. */
export function primitivePreviewSvg(kind, { width = 96, height = 64 } = {}) {
  if (kind === 'box') {
    return assemblyPreviewSvgString([{ at: [0, 0.5, 0], size: [1, 1, 1], color: '#7f9bb3' }], { width, height });
  }
  if (kind === 'wall') {
    return assemblyPreviewSvgString([{ at: [0, 1.25, 0], size: [2.5, 2.5, 0.24], color: '#a89f91' }], { width, height });
  }
  if (kind === 'glb') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" aria-hidden="true">` +
      `<ellipse cx="48" cy="54" rx="22" ry="5" fill="#000000" fill-opacity="0.22" />` +
      `<polygon points="48,10 72,22 48,34 24,22" fill="#9a86cf" fill-opacity="0.88" stroke="#5b468f" stroke-width="1.1" stroke-linejoin="round" />` +
      `<polygon points="24,22 48,34 48,54 24,42" fill="#7762b0" fill-opacity="0.88" stroke="#5b468f" stroke-width="1.1" stroke-linejoin="round" />` +
      `<polygon points="72,22 48,34 48,54 72,42" fill="#8974c2" fill-opacity="0.88" stroke="#5b468f" stroke-width="1.1" stroke-linejoin="round" />` +
      `<path d="M48,10 L48,34 M36,16 L60,28 M60,16 L36,28" stroke="#ede9fe" stroke-opacity="0.5" stroke-width="0.9" fill="none" />` +
      `</svg>`;
  }
  return assemblyPreviewSvgString([{ at: [0, 0.5, 0], size: [1, 1, 1], color: '#8aa1b5' }], { width, height });
}

/** Returns an SVG preview string for any placed scene prop object. */
export function propPreviewSvg(prop, options = {}) {
  if (prop?.kind === 'assembly' && Array.isArray(prop.parts) && prop.parts.length) {
    return assemblyPreviewSvgString(prop.parts, options);
  }
  return primitivePreviewSvg(prop?.kind || 'box', options);
}
