/**
 * Pure math and state helpers for 3D Studio viewport controls, framing, snapping,
 * smooth fly navigation, telemetry, label projection, and metric sRGB Z-depth.
 * Contains zero DOM or WebGL imports so Node tests can run it.
 */
import { mmForFov } from './framing-check.mjs';

const roundTo = (value, decimals = 3) => {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const finite = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

export const ORIENTATION_DIRECTIONS = Object.freeze({
  perspective: [10, 8, 14],
  top: [0, 1, 0.001],
  front: [0, 0, 1],
  side: [1, 0, 0],
});

/**
 * Convert a Three.js object's local transform into a normalized Studio prop patch.
 */
export function propPatchFromObject({
  mode = 'translate',
  position = [0, 0, 0],
  rotationDeg = [0, 0, 0],
  scale = [1, 1, 1],
  snap = false,
  gridSnap = 0.25,
  rotationSnap = 15,
  scaleSnap = 0.1,
} = {}) {
  const applySnap = (value, step) => (snap && step > 0 ? Math.round(value / step) * step : value);

  if (mode === 'translate') {
    const posStep = finite(gridSnap, 0) > 0 ? finite(gridSnap, 0.25) : 0.25;
    const [px, py, pz] = Array.isArray(position) ? position : [0, 0, 0];
    const x = roundTo(clamp(applySnap(finite(px, 0), posStep), -100, 100), 3);
    const elevation = roundTo(clamp(applySnap(finite(py, 0), posStep), -100, 100), 3);
    const y = roundTo(clamp(applySnap(-finite(pz, 0), posStep), -100, 100), 3);
    return { x, y, elevation };
  }

  if (mode === 'rotate') {
    const rotStep = finite(rotationSnap, 0) > 0 ? finite(rotationSnap, 15) : 15;
    const [rx, ry, rz] = Array.isArray(rotationDeg) ? rotationDeg : [0, 0, 0];
    return {
      rotation: [rx, ry, rz].map((angle) =>
        roundTo(clamp(applySnap(finite(angle, 0), rotStep), -360, 360), 2)
      ),
    };
  }

  if (mode === 'scale') {
    const sclStep = finite(scaleSnap, 0) > 0 ? finite(scaleSnap, 0.1) : 0.1;
    const [sx, sy, sz] = Array.isArray(scale) ? scale : [1, 1, 1];
    return {
      scale: [sx, sy, sz].map((factor) =>
        roundTo(clamp(applySnap(finite(factor, 1), sclStep), 0.01, 20), 3)
      ),
    };
  }

  return null;
}

/**
 * Compute camera position and target to cleanly frame a bounding sphere from a direction.
 */
export function computeFramePose({
  center = [0, 0, 0],
  radius = 1,
  direction = ORIENTATION_DIRECTIONS.perspective,
  fovDeg = 45,
  aspect = 16 / 9,
} = {}) {
  const cx = finite(center?.[0], 0);
  const cy = finite(center?.[1], 0);
  const cz = finite(center?.[2], 0);
  const safeRadius = Math.max(0.5, finite(radius, 1));

  let dx = finite(direction?.[0], 10);
  let dy = finite(direction?.[1], 8);
  let dz = finite(direction?.[2], 14);
  let len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) {
    [dx, dy, dz] = ORIENTATION_DIRECTIONS.perspective;
    len = Math.hypot(dx, dy, dz);
  }
  const ux = dx / len;
  const uy = dy / len;
  const uz = dz / len;

  const safeFov = clamp(finite(fovDeg, 45), 10, 110);
  const safeAspect = finite(aspect, 16 / 9) > 0.1 ? finite(aspect, 16 / 9) : 16 / 9;
  const vertical = (safeFov * Math.PI) / 360;
  const halfFov = Math.min(vertical, Math.atan(Math.tan(vertical) * safeAspect));
  const sinHalf = Math.max(0.05, Math.sin(halfFov));
  const distance = Math.max(1.2, (safeRadius / sinHalf) * 1.15);

  return {
    target: [roundTo(cx, 3), roundTo(cy, 3), roundTo(cz, 3)],
    position: [
      roundTo(cx + ux * distance, 3),
      roundTo(cy + uy * distance, 3),
      roundTo(cz + uz * distance, 3),
    ],
    distance: roundTo(distance, 3),
  };
}

function readVec3(value) {
  if (!value) return null;
  if (Array.isArray(value) && value.length >= 3) {
    const [x, y, z] = value.map(Number);
    return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? [x, y, z] : null;
  }
  if (typeof value === 'object' && Number.isFinite(value.x) && Number.isFinite(value.y) && Number.isFinite(value.z)) {
    return [value.x, value.y, value.z];
  }
  return null;
}

/**
 * Detect when visible scene geometry is elevated or offset enough from the default origin
 * that the initial editor camera should auto-frame the scene bounds instead of looking at (0, 1, 0).
 */
export function shouldAutoFrameScene(props = [], actorsBounds = null) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let hasBounds = false;

  const expand = (x, y, z) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    min[0] = Math.min(min[0], x);
    min[1] = Math.min(min[1], y);
    min[2] = Math.min(min[2], z);
    max[0] = Math.max(max[0], x);
    max[1] = Math.max(max[1], y);
    max[2] = Math.max(max[2], z);
    hasBounds = true;
  };

  if (Array.isArray(props)) {
    for (const prop of props) {
      if (!prop || prop.hidden) continue;
      expand(finite(prop.x, 0), finite(prop.elevation, 0), -finite(prop.y, 0));
    }
  }

  if (actorsBounds && actorsBounds.isEmpty?.() !== true) {
    const bMin = readVec3(actorsBounds.min);
    const bMax = readVec3(actorsBounds.max);
    if (bMin && bMax) {
      expand(bMin[0], bMin[1], bMin[2]);
      expand(bMax[0], bMax[1], bMax[2]);
    } else {
      const center = readVec3(actorsBounds.center);
      if (center) {
        const r = Math.max(0, finite(actorsBounds.radius, 0));
        expand(center[0] - r, center[1] - r, center[2] - r);
        expand(center[0] + r, center[1] + r, center[2] + r);
      }
    }
  }

  if (!hasBounds) return false;
  const centerX = (min[0] + max[0]) / 2;
  const centerY = (min[1] + max[1]) / 2;
  const centerZ = (min[2] + max[2]) / 2;
  return Math.abs(centerY) >= 3.5 || max[1] >= 4.5 || min[1] <= -3 || Math.hypot(centerX, centerZ) >= 8;
}

/**
 * Compute camera position and target pan/elevation deltas for arrow keys (+Shift to elevate).
 */
export function computeArrowPan({
  key,
  shiftKey = false,
  cameraPosition = [10, 9, 14],
  target = [0, 1, 0],
  step,
} = {}) {
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)) return null;

  const cx = finite(cameraPosition?.[0], 10);
  const cy = finite(cameraPosition?.[1], 9);
  const cz = finite(cameraPosition?.[2], 14);
  const tx = finite(target?.[0], 0);
  const ty = finite(target?.[1], 1);
  const tz = finite(target?.[2], 0);

  const fx = tx - cx;
  const fy = ty - cy;
  const fz = tz - cz;
  const dist = Math.hypot(fx, fy, fz) || 1;
  const moveStep = finite(step, 0) > 0 ? finite(step, 0.6) : clamp(dist * 0.06, 0.35, 4);

  const flatLen = Math.hypot(fx, fz);
  const fwdX = flatLen > 1e-4 ? fx / flatLen : 0;
  const fwdZ = flatLen > 1e-4 ? fz / flatLen : -1;
  const rightX = -fwdZ;
  const rightZ = fwdX;

  let dx = 0;
  let dy = 0;
  let dz = 0;
  if (key === 'ArrowLeft') {
    dx = -rightX * moveStep;
    dz = -rightZ * moveStep;
  } else if (key === 'ArrowRight') {
    dx = rightX * moveStep;
    dz = rightZ * moveStep;
  } else if (key === 'ArrowUp') {
    if (shiftKey) {
      dy = moveStep;
    } else {
      dx = fwdX * moveStep;
      dz = fwdZ * moveStep;
    }
  } else if (key === 'ArrowDown') {
    if (shiftKey) {
      dy = -moveStep;
    } else {
      dx = -fwdX * moveStep;
      dz = -fwdZ * moveStep;
    }
  }

  return {
    delta: [roundTo(dx, 4), roundTo(dy, 4), roundTo(dz, 4)],
    position: [roundTo(cx + dx, 4), roundTo(cy + dy, 4), roundTo(cz + dz, 4)],
    target: [roundTo(tx + dx, 4), roundTo(ty + dy, 4), roundTo(tz + dz, 4)],
  };
}

/**
 * Compute radial zoom factor (< 1 zooms in closer, > 1 zooms out farther).
 */
export function computeZoomScale(directionOrOptions = 'in', options = {}) {
  const opts = typeof directionOrOptions === 'object' && directionOrOptions !== null
    ? directionOrOptions
    : { ...options, direction: directionOrOptions };
  const dir = opts.direction === 'out' || opts.direction === -1 || opts.direction === '-' ? 'out' : 'in';
  const zoomSpeed = finite(opts.zoomSpeed, 0) > 0 ? finite(opts.zoomSpeed, 1.15) : 1.15;
  const steps = opts.fine ? 0.6 : 2.2;
  const scale = Math.pow(0.95, zoomSpeed * steps);
  return roundTo(dir === 'out' ? 1 / scale : scale, 5);
}

/**
 * Resolve horizontal floor-placement plane height for the selected prop.
 */
export function floorPlaneHeight(prop) {
  return roundTo(clamp(finite(prop?.elevation, 0), -100, 100), 3);
}

export const MOVEMENT_KEY_CODES = Object.freeze([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

const DIRECTIONAL_WITHOUT_RMB = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

/**
 * Return true when `code` should actively drive smooth fly/pan movement.
 * `KeyQ` triggers Select tool unless right mouse button is held for fly-down.
 */
export function isDirectionalMovementCode(code, rightMouseDown = false) {
  if (DIRECTIONAL_WITHOUT_RMB.has(code)) return true;
  return code === 'KeyQ' && Boolean(rightMouseDown);
}

/**
 * Clamp raw frame delta milliseconds into safe seconds [0.001, 0.05] for smooth fly motion.
 */
export function clampFlyDeltaSeconds(deltaMs) {
  return roundTo(clamp(finite(deltaMs, 16) / 1000, 0.001, 0.05), 5);
}

function normalizeKeys(keys) {
  if (!keys) return new Set();
  if (keys instanceof Set) return keys;
  if (Array.isArray(keys)) return new Set(keys);
  if (typeof keys === 'object') return new Set(Object.keys(keys).filter((k) => keys[k]));
  return new Set();
}

/**
 * Compute smooth delta-time fly/pan camera step from held movement keys.
 */
export function computeFlyStep({
  keys,
  dt = 1 / 60,
  cameraPosition = [10, 9, 14],
  target = [0, 1, 0],
  baseSpeed,
  boostMultiplier = 2.2,
} = {}) {
  const cx = finite(cameraPosition?.[0], 10);
  const cy = finite(cameraPosition?.[1], 9);
  const cz = finite(cameraPosition?.[2], 14);
  const tx = finite(target?.[0], 0);
  const ty = finite(target?.[1], 1);
  const tz = finite(target?.[2], 0);
  const safeDt = clamp(finite(dt, 1 / 60), 0.001, 0.05);

  const keySet = normalizeKeys(keys);
  const w = keySet.has('KeyW');
  const s = keySet.has('KeyS');
  const d = keySet.has('KeyD') || keySet.has('ArrowRight');
  const a = keySet.has('KeyA') || keySet.has('ArrowLeft');
  const eKey = keySet.has('KeyE');
  const qKey = keySet.has('KeyQ');
  const upArrow = keySet.has('ArrowUp');
  const downArrow = keySet.has('ArrowDown');
  const shift = keySet.has('ShiftLeft') || keySet.has('ShiftRight') || keySet.has('Shift');

  const fx = tx - cx;
  const fy = ty - cy;
  const fz = tz - cz;
  const dist = Math.hypot(fx, fy, fz) || 1;
  const fwdX = dist > 1e-4 ? fx / dist : 0;
  const fwdY = dist > 1e-4 ? fy / dist : 0;
  const fwdZ = dist > 1e-4 ? fz / dist : -1;

  const flatLen = Math.hypot(fx, fz);
  const flatFwdX = flatLen > 1e-4 ? fx / flatLen : 0;
  const flatFwdZ = flatLen > 1e-4 ? fz / flatLen : -1;

  let rightX = -fwdZ;
  let rightZ = fwdX;
  const rightLen = Math.hypot(rightX, rightZ);
  if (rightLen > 1e-4) {
    rightX /= rightLen;
    rightZ /= rightLen;
  } else {
    rightX = 1;
    rightZ = 0;
  }

  const hasWasdQe = w || s || keySet.has('KeyA') || keySet.has('KeyD') || eKey || qKey;
  const shiftArrowElevate = shift && !hasWasdQe && !keySet.has('ArrowLeft') && !keySet.has('ArrowRight') && (upArrow || downArrow);

  let mx = 0;
  let my = 0;
  let mz = 0;

  const fwd3d = (w ? 1 : 0) - (s ? 1 : 0);
  if (fwd3d !== 0) {
    mx += fwdX * fwd3d;
    my += fwdY * fwd3d;
    mz += fwdZ * fwd3d;
  }

  if (shiftArrowElevate) {
    my += (upArrow ? 1 : 0) - (downArrow ? 1 : 0);
  } else {
    const fwdFlat = (upArrow ? 1 : 0) - (downArrow ? 1 : 0);
    if (fwdFlat !== 0) {
      mx += flatFwdX * fwdFlat;
      mz += flatFwdZ * fwdFlat;
    }
  }

  const strafe = (d ? 1 : 0) - (a ? 1 : 0);
  if (strafe !== 0) {
    mx += rightX * strafe;
    mz += rightZ * strafe;
  }

  const vert = (eKey ? 1 : 0) - (qKey ? 1 : 0);
  if (vert !== 0) {
    my += vert;
  }

  const moveLen = Math.hypot(mx, my, mz);
  if (moveLen < 1e-6) {
    return {
      moved: false,
      dt: roundTo(safeDt, 5),
      delta: [0, 0, 0],
      position: [roundTo(cx, 4), roundTo(cy, 4), roundTo(cz, 4)],
      target: [roundTo(tx, 4), roundTo(ty, 4), roundTo(tz, 4)],
    };
  }

  const rawSpeed = finite(baseSpeed, 0) > 0 ? finite(baseSpeed, 8) : clamp(dist * 0.9, 4, 28);
  const boost = shift && !shiftArrowElevate ? finite(boostMultiplier, 2.2) : 1;
  const stepLen = rawSpeed * boost * safeDt;
  const dx = (mx / moveLen) * stepLen;
  const dy = (my / moveLen) * stepLen;
  const dz = (mz / moveLen) * stepLen;

  return {
    moved: true,
    dt: roundTo(safeDt, 5),
    delta: [roundTo(dx, 4), roundTo(dy, 4), roundTo(dz, 4)],
    position: [roundTo(cx + dx, 4), roundTo(cy + dy, 4), roundTo(cz + dz, 4)],
    target: [roundTo(tx + dx, 4), roundTo(ty + dy, 4), roundTo(tz + dz, 4)],
  };
}

const MAX_LOOK_PITCH = Math.PI / 2 - 0.04;

/**
 * Rotate a look offset vector (`target - cameraPosition`) smoothly by mouse drag deltas.
 */
export function computeLookRotation({
  offset = [0, 0, -10],
  deltaX = 0,
  deltaY = 0,
  sensitivity = 0.0032,
} = {}) {
  const ox = finite(offset?.[0], 0);
  const oy = finite(offset?.[1], 0);
  const oz = finite(offset?.[2], -10);
  const dist = Math.max(0.5, Math.hypot(ox, oy, oz));
  const sens = finite(sensitivity, 0.0032);
  const yaw = Math.atan2(ox, oz) - finite(deltaX, 0) * sens;
  const currentPitch = Math.asin(clamp(oy / dist, -0.9999, 0.9999));
  const pitch = clamp(currentPitch - finite(deltaY, 0) * sens, -MAX_LOOK_PITCH, MAX_LOOK_PITCH);

  const cosPitch = Math.cos(pitch);
  const nx = dist * cosPitch * Math.sin(yaw);
  const ny = dist * Math.sin(pitch);
  const nz = dist * cosPitch * Math.cos(yaw);

  return {
    offset: [roundTo(nx, 4), roundTo(ny, 4), roundTo(nz, 4)],
    yawDeg: Math.round((((Math.atan2(nx, -nz) * 180) / Math.PI) % 360 + 360) % 360),
    pitchDeg: Math.round((pitch * 180) / Math.PI),
  };
}

/**
 * Convert linear [0, 1] intensity to IEC 61966-2-1 sRGB [0, 1].
 */
export function linearToSrgb(linear) {
  const lin = clamp(finite(linear, 0), 0, 1);
  return lin <= 0.0031308 ? lin * 12.92 : 1.055 * (lin ** (1 / 2.4)) - 0.055;
}

/**
 * Evaluate the metric 1/z IEC 61966-2-1 sRGB Z-depth value for a given view-space Z and [near, far].
 */
export function computeMetricInvZDepthSrgb(viewZ, near = 3.5, far = 40.0) {
  const safeNear = Math.max(0.01, finite(near, 3.5));
  const safeFar = Math.max(safeNear + 0.1, finite(far, 40.0));
  const z = Math.max(finite(viewZ, safeFar), 0.001);
  const invNear = 1 / safeNear;
  const invFar = 1 / safeFar;
  const lin = clamp((1 / z - invFar) / (invNear - invFar), 0, 1);
  return linearToSrgb(lin);
}

/**
 * Compute [near, far] range for metric 1/z Z-depth along camera look direction from scene bounds.
 */
export function computeDepthRange({
  cameraPosition = [0, 2, 10],
  cameraTarget = [0, 1, 0],
  boundsMin = null,
  boundsMax = null,
  depthRange = null,
  fallbackNear = 3.5,
  fallbackFar = 40.0,
} = {}) {
  const fbNear = Math.max(0.1, finite(fallbackNear, 3.5));
  const fbFar = Math.max(fbNear + 1, finite(fallbackFar, 40.0));

  if (depthRange) {
    const rawNear = Array.isArray(depthRange) ? depthRange[0] : depthRange.near;
    const rawFar = Array.isArray(depthRange) ? depthRange[1] : depthRange.far;
    if (Number.isFinite(Number(rawNear)) && Number.isFinite(Number(rawFar)) && Number(rawFar) > Number(rawNear) && Number(rawNear) > 0) {
      const near = Math.max(0.05, Number(rawNear));
      const far = Math.max(near + 0.1, Number(rawFar));
      return { near: roundTo(near, 4), far: roundTo(far, 4), isFallback: false };
    }
  }

  const bMin = readVec3(boundsMin);
  const bMax = readVec3(boundsMax);
  if (!bMin || !bMax || bMin[0] > bMax[0] || bMin[1] > bMax[1] || bMin[2] > bMax[2]) {
    return { near: fbNear, far: fbFar, isFallback: true };
  }

  const cx = finite(cameraPosition?.[0], 0);
  const cy = finite(cameraPosition?.[1], 2);
  const cz = finite(cameraPosition?.[2], 10);
  const tx = finite(cameraTarget?.[0], 0);
  const ty = finite(cameraTarget?.[1], 1);
  const tz = finite(cameraTarget?.[2], 0);
  const fx = tx - cx;
  const fy = ty - cy;
  const fz = tz - cz;
  const len = Math.hypot(fx, fy, fz);
  const dx = len > 1e-5 ? fx / len : 0;
  const dy = len > 1e-5 ? fy / len : 0;
  const dz = len > 1e-5 ? fz / len : -1;

  let minD = Infinity;
  let maxD = -Infinity;
  for (const x of [bMin[0], bMax[0]]) {
    for (const y of [bMin[1], bMax[1]]) {
      for (const z of [bMin[2], bMax[2]]) {
        const d = (x - cx) * dx + (y - cy) * dy + (z - cz) * dz;
        if (d < minD) minD = d;
        if (d > maxD) maxD = d;
      }
    }
  }

  if (!Number.isFinite(maxD) || maxD <= 0.05) {
    return { near: fbNear, far: fbFar, isFallback: true };
  }

  const near = Math.max(0.25, (minD > 0.05 ? minD : 0.25) * 0.9);
  const far = Math.max(near + 1.0, maxD * 1.15);
  return { near: roundTo(near, 3), far: roundTo(far, 3), isFallback: false };
}

/**
 * Format compact monospace camera telemetry for the bottom-right StageFlow pill.
 */
export function formatCameraTelemetry({
  position = [10, 9, 14],
  target = [0, 1, 0],
  fovDeg = 45,
} = {}) {
  const cx = finite(position?.[0], 0);
  const cy = finite(position?.[1], 0);
  const cz = finite(position?.[2], 0);
  const tx = finite(target?.[0], 0);
  const ty = finite(target?.[1], 0);
  const tz = finite(target?.[2], 0);

  const safeFov = clamp(finite(fovDeg, 45), 10, 110);
  const focalMm = Math.round(clamp(mmForFov(safeFov), 8, 300));
  const fx = tx - cx;
  const fy = ty - cy;
  const fz = tz - cz;
  const len = Math.hypot(fx, fy, fz) || 1;
  const yawDeg = Math.round((((Math.atan2(fx, -fz) * 180) / Math.PI) % 360 + 360) % 360);
  const pitchDeg = Math.round((Math.asin(clamp(fy / len, -1, 1)) * 180) / Math.PI);

  const rx = roundTo(cx, 1).toFixed(1);
  const ry = roundTo(cy, 1).toFixed(1);
  const rz = roundTo(cz, 1).toFixed(1);

  return {
    focalMm,
    yawDeg,
    pitchDeg,
    position: [Number(rx), Number(ry), Number(rz)],
    text: `${focalMm}mm · YAW ${yawDeg}° · PITCH ${pitchDeg}° · [${rx}, ${ry}, ${rz}]`,
  };
}

/**
 * Project NDC coordinates [-1, 1] into clamped viewport pixel coordinates, hiding items behind camera.
 */
export function projectLabelToViewport({
  ndcX = 0,
  ndcY = 0,
  ndcZ = 0,
  width = 640,
  height = 360,
  padX = 52,
  padTop = 44,
  padBottom = 44,
} = {}) {
  const w = finite(width, 0);
  const h = finite(height, 0);
  const nx = Number(ndcX);
  const ny = Number(ndcY);
  const nz = Number(ndcZ);
  if (w <= 0 || h <= 0 || !Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) {
    return { visible: false, x: 0, y: 0 };
  }
  if (nz < -1 || nz > 1 || Math.abs(nx) > 1.15 || Math.abs(ny) > 1.15) {
    return { visible: false, x: 0, y: 0 };
  }
  const safePadX = Math.min(Math.max(8, finite(padX, 52)), w * 0.25);
  const safePadTop = Math.min(Math.max(8, finite(padTop, 44)), h * 0.25);
  const safePadBottom = Math.min(Math.max(8, finite(padBottom, 44)), h * 0.25);

  const rawX = (nx * 0.5 + 0.5) * w;
  const rawY = (-ny * 0.5 + 0.5) * h;

  const minX = safePadX;
  const maxX = Math.max(minX, w - safePadX);
  const minY = safePadTop;
  const maxY = Math.max(minY, h - safePadBottom);

  return {
    visible: true,
    x: roundTo(clamp(rawX, minX, maxX), 1),
    y: roundTo(clamp(rawY, minY, maxY), 1),
  };
}

const LABEL_KIND_PRIORITY = { camera: 0, actor: 1, prop: 2 };

/**
 * Project and de-overlap 3D->2D HUD labels within viewport safe bounds.
 */
export function layoutProjectedLabels(
  items = [],
  width = 640,
  height = 360,
  { padX = 52, padTop = 44, padBottom = 44, rowHeight = 22, maxLabels = 16 } = {},
) {
  if (!Array.isArray(items) || width <= 0 || height <= 0) return [];
  const safePadX = Math.min(Math.max(8, finite(padX, 52)), width * 0.25);
  const safePadTop = Math.min(Math.max(8, finite(padTop, 44)), height * 0.25);
  const safePadBottom = Math.min(Math.max(8, finite(padBottom, 44)), height * 0.25);
  const minY = safePadTop;
  const maxY = Math.max(minY, height - safePadBottom);

  const projected = [];
  for (const item of items) {
    if (!item || !item.text) continue;
    const pos = projectLabelToViewport({
      ndcX: item.ndcX,
      ndcY: item.ndcY,
      ndcZ: item.ndcZ,
      width,
      height,
      padX: safePadX,
      padTop: safePadTop,
      padBottom: safePadBottom,
    });
    if (!pos.visible) continue;
    projected.push({
      id: String(item.id ?? item.text),
      text: String(item.text),
      kind: item.kind || 'prop',
      selected: Boolean(item.selected),
      x: pos.x,
      y: pos.y,
    });
  }

  projected.sort((a, b) => {
    const selDiff = Number(b.selected) - Number(a.selected);
    if (selDiff !== 0) return selDiff;
    const priDiff = (LABEL_KIND_PRIORITY[a.kind] ?? 3) - (LABEL_KIND_PRIORITY[b.kind] ?? 3);
    if (priDiff !== 0) return priDiff;
    return a.y - b.y;
  });

  const placedBoxes = [];
  const placed = [];
  const stepY = Math.max(16, finite(rowHeight, 22));
  const overlaps = (box) => placedBoxes.some(
    (other) => !(box.right <= other.left || box.left >= other.right || box.bottom <= other.top || box.top >= other.bottom),
  );

  for (const entry of projected) {
    if (placed.length >= maxLabels) break;
    const halfW = clamp(entry.text.length * 3.6 + 10, 26, 92);
    const makeBox = (yCenter) => ({
      left: entry.x - halfW,
      right: entry.x + halfW,
      top: yCenter - stepY,
      bottom: yCenter,
    });

    let chosenY = entry.y;
    let found = !overlaps(makeBox(chosenY));
    if (!found) {
      for (let k = 1; k <= 6; k++) {
        for (const dir of [-1, 1]) {
          const candY = clamp(entry.y + dir * k * (stepY + 3), minY, maxY);
          if (!overlaps(makeBox(candY))) {
            chosenY = roundTo(candY, 1);
            found = true;
            break;
          }
        }
        if (found) break;
      }
    }
    if (!found) continue;
    placedBoxes.push(makeBox(chosenY));
    placed.push({ ...entry, y: chosenY });
  }

  return placed;
}
