// 1-click visual camera framing presets for 3D Studio: Wide, Medium, Close-Up, Over-Shoulder, Low Angle.
// Pure zero-dependency math + 16:9 SVG framing diagrams, fully compatible with scene-plan cameras & Blender.

export const CAMERA_FRAMING_PRESETS = Object.freeze([
  Object.freeze({
    id: 'wide',
    label: 'Wide',
    shotCamera: 'wide',
    customCamera: false,
    cameraName: 'Wide',
    mm: 28,
    fov: 46.4,
    subtitle: 'Full scene & space',
  }),
  Object.freeze({
    id: 'medium',
    label: 'Medium',
    shotCamera: 'medium',
    customCamera: false,
    cameraName: 'Medium',
    mm: 40,
    fov: 33.4,
    subtitle: 'Waist up & action',
  }),
  Object.freeze({
    id: 'close',
    label: 'Close-Up',
    shotCamera: 'close',
    customCamera: false,
    cameraName: 'Close-Up',
    mm: 85,
    fov: 16.1,
    subtitle: 'Face & emotion',
  }),
  Object.freeze({
    id: 'over-shoulder',
    label: 'Over-Shoulder',
    shotCamera: 'medium',
    customCamera: true,
    cameraName: 'Over-Shoulder',
    mm: 50,
    fov: 27.0,
    subtitle: 'Behind one actor to another',
  }),
  Object.freeze({
    id: 'low-angle',
    label: 'Low Angle',
    shotCamera: 'wide',
    customCamera: true,
    cameraName: 'Low Angle',
    mm: 28,
    fov: 46.4,
    subtitle: 'Heroic upward look',
  }),
]);

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number.isFinite(value) ? value : 0));
const r2 = (value) => Math.round(value * 100) / 100;

function readActor(entry) {
  if (Array.isArray(entry) && entry.length >= 3 && entry.every(Number.isFinite)) {
    return [entry[0], entry[1], entry[2]];
  }
  return null;
}

/**
 * Computes an actor-aimed `{ position, target, fov, name, shotCamera, customCamera }` camera pose
 * in editor coordinates (X right, Y up, Z forward), clamped safely inside scene camera limits.
 */
export function computeCameraPresetPose(presetId, actorPositions = []) {
  const preset = CAMERA_FRAMING_PRESETS.find((item) => item.id === presetId) || CAMERA_FRAMING_PRESETS[0];
  const primary = readActor(actorPositions?.[0]) || [0, 0, 0];
  const secondary = readActor(actorPositions?.[1]);
  const [ax, ay, az] = primary;

  let position;
  let target;
  if (preset.id === 'wide') {
    position = [ax, ay + 2.1, az + 8.0];
    target = [ax, ay + 1.1, az];
  } else if (preset.id === 'medium') {
    position = [ax, ay + 1.65, az + 4.8];
    target = [ax, ay + 1.22, az];
  } else if (preset.id === 'close') {
    position = [ax, ay + 1.56, az + 2.8];
    target = [ax, ay + 1.48, az];
  } else if (preset.id === 'over-shoulder') {
    if (secondary) {
      const dx = secondary[0] - ax;
      const dz = secondary[2] - az;
      const dist = Math.hypot(dx, dz);
      const fx = dist > 0.25 ? dx / dist : 0;
      const fz = dist > 0.25 ? dz / dist : -1;
      // Right-hand perpendicular vector from primary toward secondary
      const rx = -fz;
      const rz = fx;
      position = [ax - fx * 1.45 + rx * 0.62, ay + 1.58, az - fz * 1.45 + rz * 0.62];
      target = [secondary[0], secondary[1] + 1.44, secondary[2]];
    } else {
      position = [ax + 1.15, ay + 1.58, az + 2.55];
      target = [ax - 0.25, ay + 1.38, az - 0.4];
    }
  } else {
    // low-angle: camera low looking heroically up at actor chest/head
    position = [ax + 0.55, ay + 0.52, az + 4.2];
    target = [ax, ay + 1.48, az];
  }

  return {
    id: preset.id,
    name: preset.cameraName,
    shotCamera: preset.shotCamera,
    customCamera: preset.customCamera,
    position: position.map((v) => r2(clamp(v, -500, 500))),
    target: target.map((v) => r2(clamp(v, -500, 500))),
    fov: clamp(preset.fov, 10, 110),
  };
}

/** Identifies which preset matches the active shot & its assigned camera (or '' if custom). */
export function activeCameraPresetId(shot, cameras = []) {
  if (!shot) return 'wide';
  if (shot.cameraId) {
    const cam = (cameras || []).find((item) => item.id === shot.cameraId);
    const name = String(cam?.name || '').trim().toLowerCase();
    if (name === 'over-shoulder') return 'over-shoulder';
    if (name === 'low angle') return 'low-angle';
    return '';
  }
  return ['wide', 'medium', 'close'].includes(shot.camera) ? shot.camera : 'wide';
}

/** Crisp 16:9 SVG framing diagram string for each camera preset chip. */
export function cameraFramingSvgString(presetId) {
  let inner = '';
  if (presetId === 'wide') {
    inner = '<line x1="4" y1="29" x2="60" y2="29" stroke="currentColor" stroke-opacity="0.32" stroke-width="1" />' +
      '<rect x="7" y="16" width="9" height="13" rx="1" fill="currentColor" fill-opacity="0.2" />' +
      '<rect x="48" y="12" width="10" height="17" rx="1" fill="currentColor" fill-opacity="0.2" />' +
      '<circle cx="32" cy="17.5" r="2.6" fill="currentColor" />' +
      '<path d="M29,29 L30,21 Q32,20 34,21 L35,29 Z" fill="currentColor" />';
  } else if (presetId === 'medium') {
    inner = '<line x1="4" y1="30" x2="60" y2="30" stroke="currentColor" stroke-opacity="0.22" stroke-width="1" />' +
      '<circle cx="32" cy="12" r="4.5" fill="currentColor" />' +
      '<path d="M22,36 L24.5,19.5 Q32,16.5 39.5,19.5 L42,36 Z" fill="currentColor" />';
  } else if (presetId === 'close') {
    inner = '<circle cx="32" cy="15.5" r="8.2" fill="currentColor" />' +
      '<path d="M16,36 C18,26 24,24 32,24 C40,24 46,26 48,36 Z" fill="currentColor" />';
  } else if (presetId === 'over-shoulder') {
    // Foreground dark blurred shoulder on right + smaller clear subject on left
    inner = '<circle cx="22" cy="13.5" r="4.2" fill="currentColor" />' +
      '<path d="M14,32 L16,20 Q22,18 28,20 L30,32 Z" fill="currentColor" />' +
      '<circle cx="48" cy="18" r="7.5" fill="currentColor" fill-opacity="0.4" />' +
      '<path d="M35,36 C37,26 44,24 54,24 L62,27 L62,36 Z" fill="currentColor" fill-opacity="0.4" />';
  } else {
    // Low angle: low horizon line, towering figure + subtle upward perspective lines
    inner = '<line x1="4" y1="32" x2="60" y2="32" stroke="currentColor" stroke-opacity="0.3" stroke-width="1" />' +
      '<path d="M6,34 L18,6 M58,34 L46,6" stroke="currentColor" stroke-opacity="0.22" stroke-width="1" stroke-dasharray="2 2" />' +
      '<circle cx="32" cy="8.5" r="3.4" fill="currentColor" />' +
      '<path d="M24,33 L27.5,13 Q32,11.5 36.5,13 L40,33 Z" fill="currentColor" />' +
      '<path d="M51,26 L51,16 M48.5,18.5 L51,16 L53.5,18.5" stroke="currentColor" stroke-opacity="0.65" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none" />';
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 36" aria-hidden="true">${inner}</svg>`;
}

/** 10 animated camera-move presets that generate 2 clean editable keyframes compatible with normalizeCameraKeys. */
export const CAMERA_MOVE_PRESETS = Object.freeze([
  Object.freeze({
    id: 'pan',
    label: 'Pan',
    subtitle: 'Turn horizontally across scene',
    defaultEase: 'easeInOut',
    defaultPath: Object.freeze({ type: 'turn' }),
  }),
  Object.freeze({
    id: 'tilt',
    label: 'Tilt',
    subtitle: 'Pitch camera up or down',
    defaultEase: 'easeInOut',
    defaultPath: Object.freeze({ type: 'turn' }),
  }),
  Object.freeze({
    id: 'orbit',
    label: 'Orbit',
    subtitle: 'Arc smoothly around subject',
    defaultEase: 'easeInOut',
    defaultPath: Object.freeze({ type: 'orbit', sweepDeg: 60, rise: 0.4 }),
  }),
  Object.freeze({
    id: 'push-in',
    label: 'Push In',
    subtitle: 'Dolly forward toward subject',
    defaultEase: 'easeInOut',
    defaultPath: 'straight',
  }),
  Object.freeze({
    id: 'truck',
    label: 'Truck',
    subtitle: 'Slide sideways laterally',
    defaultEase: 'easeInOut',
    defaultPath: 'straight',
  }),
  Object.freeze({
    id: 'crane',
    label: 'Crane',
    subtitle: 'Sweep upward while holding aim',
    defaultEase: 'easeInOut',
    defaultPath: 'smooth',
  }),
  Object.freeze({
    id: 'pedestal',
    label: 'Pedestal',
    subtitle: 'Lift camera and aim straight up',
    defaultEase: 'easeInOut',
    defaultPath: 'straight',
  }),
  Object.freeze({
    id: 'zoom',
    label: 'Zoom',
    subtitle: 'Tighten lens without moving',
    defaultEase: 'easeInOut',
    defaultPath: 'straight',
  }),
  Object.freeze({
    id: 'dolly-zoom',
    label: 'Dolly Zoom',
    subtitle: 'Vertigo push & counter-zoom',
    defaultEase: 'easeInOut',
    defaultPath: Object.freeze({ type: 'dollyZoom' }),
  }),
  Object.freeze({
    id: 'dutch',
    label: 'Dutch Tilt',
    subtitle: 'Roll horizon for unease',
    defaultEase: 'easeInOut',
    defaultPath: 'straight',
  }),
]);

function readVec3(value) {
  if (Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(Number.isFinite)) {
    return [value[0], value[1], value[2]];
  }
  return null;
}

const clampVec3 = (v) => [
  r2(clamp(v[0], -500, 500)),
  r2(clamp(v[1], -500, 500)),
  r2(clamp(v[2], -500, 500)),
];

function cameraBasis(position, target) {
  const fx = target[0] - position[0];
  const fy = target[1] - position[1];
  const fz = target[2] - position[2];
  const dist = Math.hypot(fx, fy, fz);
  const safeDist = dist > 1e-4 ? dist : 5;
  const forward = dist > 1e-4 ? [fx / dist, fy / dist, fz / dist] : [0, 0, -1];
  // Right = normalize(forward x worldUp(0,1,0)) = [-forward.z, 0, forward.x]
  let rx = -forward[2];
  let rz = forward[0];
  const rLen = Math.hypot(rx, rz);
  if (rLen > 1e-4) {
    rx /= rLen;
    rz /= rLen;
  } else {
    rx = 1;
    rz = 0;
  }
  const right = [rx, 0, rz];
  // Camera local up = right x forward
  const up = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ];
  const uLen = Math.hypot(up[0], up[1], up[2]) || 1;
  return {
    dist: safeDist,
    forward,
    right,
    up: [up[0] / uLen, up[1] / uLen, up[2] / uLen],
  };
}

/**
 * Generates 2 editable camera keyframes ([startKey, endKey]) for any of the 10 CAMERA_MOVE_PRESETS.
 * Output is directly compatible with normalizeCameraKeys() (bounded position/target/fov/roll/ease/path).
 */
export function buildCameraMoveKeys(moveId, basePose = null, duration = 4, actorPositions = [], options = {}) {
  const preset = CAMERA_MOVE_PRESETS.find((item) => item.id === moveId) || CAMERA_MOVE_PRESETS[0];
  const dur = Number.isFinite(Number(duration)) && Number(duration) > 0
    ? r2(clamp(Number(duration), 0.1, 60))
    : 4;
  const primary = readActor(actorPositions?.[0]);
  const fallbackPos = primary ? [primary[0], primary[1] + 1.75, primary[2] + 5.5] : [0, 1.8, 6];
  const fallbackTarget = primary ? [primary[0], primary[1] + 1.25, primary[2]] : [0, 1.1, 0];

  const pos0 = clampVec3(readVec3(basePose?.position) || fallbackPos);
  let target0 = clampVec3(readVec3(basePose?.target) || fallbackTarget);
  if (pos0[0] === target0[0] && pos0[1] === target0[1] && pos0[2] === target0[2]) {
    target0 = clampVec3([pos0[0], pos0[1], pos0[2] - 5]);
  }
  const fov0 = r2(clamp(Number.isFinite(basePose?.fov) ? basePose.fov : 50, 10, 110));
  const roll0 = r2(clamp(Number.isFinite(basePose?.roll) ? basePose.roll : 0, -180, 180));
  const ease = typeof options.ease === 'string' && options.ease ? options.ease : preset.defaultEase;

  const { dist, forward, right, up } = cameraBasis(pos0, target0);
  let pos1 = [...pos0];
  let target1 = [...target0];
  let fov1 = fov0;
  let roll1 = roll0;
  let path = typeof preset.defaultPath === 'string' ? preset.defaultPath : { ...preset.defaultPath };

  if (preset.id === 'pan') {
    const yawDeg = Number.isFinite(options.angleDeg) ? clamp(options.angleDeg, -120, 120) : 26;
    const rad = (yawDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    target1 = [
      pos0[0] + (forward[0] * c + right[0] * s) * dist,
      pos0[1] + (forward[1] * c + right[1] * s) * dist,
      pos0[2] + (forward[2] * c + right[2] * s) * dist,
    ];
    path = { type: 'turn' };
  } else if (preset.id === 'tilt') {
    const pitchDeg = Number.isFinite(options.angleDeg) ? clamp(options.angleDeg, -70, 70) : 18;
    const rad = (pitchDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    target1 = [
      pos0[0] + (forward[0] * c + up[0] * s) * dist,
      pos0[1] + (forward[1] * c + up[1] * s) * dist,
      pos0[2] + (forward[2] * c + up[2] * s) * dist,
    ];
    path = { type: 'turn' };
  } else if (preset.id === 'orbit') {
    const sweepDeg = Number.isFinite(options.sweepDeg) ? clamp(options.sweepDeg, -720, 720) : 60;
    const rise = Number.isFinite(options.rise) ? clamp(options.rise, -50, 50) : 0.4;
    const center = clampVec3(
      readVec3(options.center)
      || (primary ? [primary[0], primary[1] + 1.25, primary[2]] : target0),
    );
    const ox = pos0[0] - center[0];
    const oy = pos0[1] - center[1];
    const oz = pos0[2] - center[2];
    const rad = (sweepDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    pos1 = [
      center[0] + ox * c + oz * s,
      center[1] + oy + rise,
      center[2] - ox * s + oz * c,
    ];
    target1 = [...center];
    path = { type: 'orbit', sweepDeg: r2(sweepDeg), rise: r2(rise), center };
  } else if (preset.id === 'push-in') {
    const maxPush = Math.max(0.4, dist - 0.85);
    const step = Number.isFinite(options.distance)
      ? clamp(options.distance, -dist * 0.8, maxPush)
      : Math.min(maxPush, Math.max(0.8, dist * 0.4));
    pos1 = [
      pos0[0] + forward[0] * step,
      pos0[1] + forward[1] * step,
      pos0[2] + forward[2] * step,
    ];
    path = 'straight';
  } else if (preset.id === 'truck') {
    const step = Number.isFinite(options.distance)
      ? clamp(options.distance, -50, 50)
      : Math.min(3.2, Math.max(1.4, dist * 0.38));
    pos1 = [pos0[0] + right[0] * step, pos0[1] + right[1] * step, pos0[2] + right[2] * step];
    target1 = [target0[0] + right[0] * step, target0[1] + right[1] * step, target0[2] + right[2] * step];
    path = 'straight';
  } else if (preset.id === 'crane') {
    const rise = Number.isFinite(options.rise) ? clamp(options.rise, -50, 50) : Math.min(3.5, Math.max(1.8, dist * 0.36));
    const pullBack = Math.min(1.5, dist * 0.16);
    pos1 = [
      pos0[0] - forward[0] * pullBack,
      pos0[1] + rise,
      pos0[2] - forward[2] * pullBack,
    ];
    path = 'smooth';
  } else if (preset.id === 'pedestal') {
    const rise = Number.isFinite(options.rise) ? clamp(options.rise, -50, 50) : 1.4;
    pos1 = [pos0[0], pos0[1] + rise, pos0[2]];
    target1 = [target0[0], target0[1] + rise, target0[2]];
    path = 'straight';
  } else if (preset.id === 'zoom') {
    const targetFov = Number.isFinite(options.endFov)
      ? options.endFov
      : (fov0 > 22 ? fov0 * 0.56 : fov0 * 1.65);
    fov1 = r2(clamp(targetFov, 10, 110));
    path = 'straight';
  } else if (preset.id === 'dolly-zoom') {
    const pushCloser = fov0 <= 65 && dist > 1.8;
    const dist1 = Number.isFinite(options.endDistance)
      ? Math.max(0.8, options.endDistance)
      : (pushCloser ? Math.max(1.0, dist * 0.58) : dist * 1.65);
    const delta = dist - dist1;
    pos1 = [
      pos0[0] + forward[0] * delta,
      pos0[1] + forward[1] * delta,
      pos0[2] + forward[2] * delta,
    ];
    const halfTan = Math.tan((fov0 * Math.PI) / 360);
    const computedFov = (2 * Math.atan((dist / dist1) * halfTan) * 180) / Math.PI;
    fov1 = r2(clamp(computedFov, 10, 110));
    path = { type: 'dollyZoom' };
  } else if (preset.id === 'dutch') {
    const rollDeg = Number.isFinite(options.rollDeg) ? clamp(options.rollDeg, -180, 180) : 18;
    roll1 = r2(clamp(roll0 + rollDeg, -180, 180));
    if (Math.abs(roll1 - roll0) < 1) roll1 = r2(clamp(roll0 - 18, -180, 180));
    path = 'straight';
  }

  const finalPos1 = clampVec3(pos1);
  const finalTarget1 = clampVec3(target1);
  if (finalPos1[0] === finalTarget1[0] && finalPos1[1] === finalTarget1[1] && finalPos1[2] === finalTarget1[2]) {
    finalTarget1[2] = r2(clamp(finalPos1[2] - 2, -500, 500));
  }

  const startKey = {
    time: 0,
    position: pos0,
    target: target0,
    fov: fov0,
    ease: 'linear',
    ...(roll0 !== 0 ? { roll: roll0 } : {}),
  };
  const endKey = {
    time: dur,
    position: finalPos1,
    target: finalTarget1,
    fov: fov1,
    ease,
    path,
    ...(roll1 !== 0 ? { roll: roll1 } : {}),
  };
  return [startKey, endKey];
}

/** Crisp 16:9 SVG motion diagram string for each animated camera move preset chip. */
export function cameraMoveSvgString(moveId) {
  let inner = '';
  if (moveId === 'pan') {
    inner = '<circle cx="32" cy="18" r="3" fill="currentColor" />' +
      '<path d="M12,18 L24,18 M16,14 L12,18 L16,22 M40,18 L52,18 M48,14 L52,18 L48,22" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none" />';
  } else if (moveId === 'tilt') {
    inner = '<circle cx="32" cy="18" r="3" fill="currentColor" />' +
      '<path d="M32,6 L32,13 M28,10 L32,6 L36,10 M32,23 L32,30 M28,26 L32,30 L36,26" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none" />';
  } else if (moveId === 'orbit') {
    inner = '<circle cx="32" cy="18" r="3.4" fill="currentColor" />' +
      '<path d="M15,21 A17,9 0 1,1 49,17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none" />' +
      '<path d="M45,14 L49,17 L45,20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none" />';
  } else if (moveId === 'push-in') {
    inner = '<rect x="10" y="7" width="44" height="22" rx="2" stroke="currentColor" stroke-opacity="0.32" stroke-width="1.2" fill="none" />' +
      '<rect x="20" y="12" width="24" height="12" rx="1.5" stroke="currentColor" stroke-width="1.6" fill="none" />' +
      '<path d="M12,9 L19,13 M52,9 L45,13 M12,27 L19,23 M52,27 L45,23" stroke="currentColor" stroke-opacity="0.7" stroke-width="1.2" stroke-linecap="round" />';
  } else if (moveId === 'truck') {
    inner = '<line x1="8" y1="27" x2="56" y2="27" stroke="currentColor" stroke-opacity="0.35" stroke-width="1.2" />' +
      '<rect x="14" y="13" width="12" height="9" rx="1.5" stroke="currentColor" stroke-opacity="0.4" stroke-width="1.3" fill="none" />' +
      '<rect x="38" y="13" width="12" height="9" rx="1.5" fill="currentColor" />' +
      '<path d="M28,17.5 L36,17.5 M33,14.5 L36,17.5 L33,20.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none" />';
  } else if (moveId === 'crane') {
    inner = '<circle cx="44" cy="24" r="3" fill="currentColor" />' +
      '<path d="M16,27 Q18,12 36,9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none" />' +
      '<path d="M32,7 L36,9 L33,13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none" />' +
      '<line x1="36" y1="9" x2="43" y2="21" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.1" stroke-dasharray="2 2" />';
  } else if (moveId === 'pedestal') {
    inner = '<rect x="24" y="21" width="16" height="9" rx="1.5" stroke="currentColor" stroke-opacity="0.4" stroke-width="1.3" fill="none" />' +
      '<rect x="24" y="6" width="16" height="9" rx="1.5" fill="currentColor" />' +
      '<path d="M47,26 L47,10 M43.5,13.5 L47,10 L50.5,13.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none" />';
  } else if (moveId === 'zoom') {
    inner = '<circle cx="30" cy="18" r="8.5" stroke="currentColor" stroke-width="1.6" fill="none" />' +
      '<path d="M27,18 L33,18 M30,15 L30,21" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />' +
      '<path d="M36.5,24.5 L43,30" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />';
  } else if (moveId === 'dolly-zoom') {
    inner = '<path d="M8,6 L22,12 L22,24 L8,30 M56,6 L42,12 L42,24 L56,30" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.3" fill="none" />' +
      '<circle cx="32" cy="15" r="3.2" fill="currentColor" />' +
      '<path d="M27,26 L28.5,19 Q32,17.5 35.5,19 L37,26 Z" fill="currentColor" />';
  } else {
    // dutch
    inner = '<g transform="rotate(-16 32 18)">' +
      '<rect x="14" y="9" width="36" height="18" rx="2" stroke="currentColor" stroke-width="1.6" fill="none" />' +
      '<line x1="16" y1="21" x2="48" y2="21" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.3" />' +
      '<circle cx="32" cy="15.5" r="2.6" fill="currentColor" /></g>';
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 36" aria-hidden="true">${inner}</svg>`;
}
