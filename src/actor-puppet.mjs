// Articulated blocking puppet & deterministic action pose solver for 3D Studio.
// Pure zero-dependency JS (safe in browser and Node).
// electron/blender_scene.py mirrors puppetPoseAt() and PUPPET_RIG dimensions bit-for-bit.
//
// Coordinate & Joint Sign Convention:
// - Editor / Three.js character-local axes (heading = 0): +X = character's LEFT, +Y = UP, +Z = FORWARD (face/toes).
// - Blender character-local axes (rotation_euler.z = heading): +X = character's LEFT, +Z = UP, -Y = FORWARD.
// - Pitch (X axis):
//     * Upward limbs (hips, torso, head pointing +Y / Blender +Z): +pitch tilts FORWARD (+Z / Blender -Y), -pitch tilts BACKWARD.
//     * Downward limbs (upperArm, foreArm, thigh, shin pointing -Y / Blender -Z): -pitch swings FORWARD/UP (+Z / Blender -Y),
//       +pitch swings BACKWARD (-Z / Blender +Y). Thus anatomical knee bend is +shinPitch >= 0, elbow bend is -foreArmPitch <= 0.
// - Yaw (Up axis: Three.js +Y / Blender +Z): +yaw turns LEFT (+X).
// - Arm roll (Forward axis: Three.js +Z / Blender -Y): +roll abducts LEFT arm outward (+X); -roll abducts RIGHT arm outward (-X).
// - Exact 3D matrix parity:
//     * Three.js: joint.rotation.order = 'YXZ'; joint.rotation.set(pitch, yaw, roll);
//     * Blender:  joint.rotation_mode = 'YXZ'; joint.rotation_euler = (pitch, -roll, yaw);

export const PUPPET_POSES = [
  ['auto', 'Auto (idle / walk / run)'],
  ['idle', 'Idle'],
  ['walk', 'Walk'],
  ['run', 'Run'],
  ['duck', 'Duck / low run'],
  ['reach', 'Reach out'],
  ['crouch', 'Crouch / hide'],
  ['sit', 'Sit'],
  ['look_back', 'Look back'],
  ['hang', 'Hang from ledge'],
  ['fall', 'Fall'],
  ['hold', 'Hold prop'],
  ['leap', 'Leap / airborne'],
  ['land', 'Land / absorb'],
];

export const PUPPET_BUILDS = [
  ['slim', 'Slim'],
  ['average', 'Average'],
  ['broad', 'Broad'],
];

export const PUPPET_PALETTE = [
  '#3b6ea5',
  '#b75a3d',
  '#317589',
  '#7c5295',
  '#4f7a53',
  '#b5833a',
  '#8c3f4d',
  '#4c5d73',
  '#6d5b4b',
  '#3e7c74',
];

export const PUPPET_LIMITS = Object.freeze({
  minHeight: 1.2,
  maxHeight: 2.2,
  defaultHeight: 1.72,
  defaultStride: 0.88,
});

export const PUPPET_DEFAULTS = Object.freeze({
  height: PUPPET_LIMITS.defaultHeight,
  build: 'average',
  pants: '#252d39',
  skin: '#c88e71',
  hair: '#26201c',
  pose: 'auto',
});

export const PUPPET_BUILD_WIDTH = Object.freeze({
  slim: 0.86,
  average: 1.0,
  broad: 1.18,
});

// Reference 1.72 m rig dimensions (renderers scale uniformly by scale = puppet.height / 1.72).
// Standing hip height = 0.90; thigh (0.45) + shin (0.45) = 0.90 -> feet plant cleanly on y = 0.
// Torso (0.54 to neck) + head (0.25) + hair cap (0.03) = 0.82 -> total height = 1.72 m.
export const PUPPET_RIG = Object.freeze({
  referenceHeight: 1.72,
  hipHeight: 0.90,
  torsoHeight: 0.52,
  torsoWidth: 0.36,
  torsoDepth: 0.21,
  shoulderY: 0.47,
  shoulderOutset: 0.055,
  neckY: 0.54,
  headRadius: 0.115,
  upperArmLength: 0.28,
  foreArmLength: 0.26,
  thighLength: 0.45,
  shinLength: 0.45,
  hipHalfSpan: 0.105,
});

export const PUPPET_AUTO_THRESHOLDS = Object.freeze({
  walkSpeed: 0.08,
  runSpeed: 2.6,
});

const POSE_KEYS = PUPPET_POSES.map(([id]) => id);
const BUILD_KEYS = PUPPET_BUILDS.map(([id]) => id);
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const PUPPET_FIELDS = ['height', 'build', 'shirt', 'pants', 'skin', 'hair', 'pose'];
const TWO_PI = Math.PI * 2;

const hexOr = (value, fallback) =>
  typeof value === 'string' && HEX_COLOR.test(value.trim()) ? value.trim().toLowerCase() : fallback;

export function defaultShirtColor(index = 0) {
  const safe = Number.isFinite(index) ? Math.abs(Math.trunc(index)) : 0;
  return PUPPET_PALETTE[safe % PUPPET_PALETTE.length];
}

/** Returns a valid PUPPET_POSES key, or undefined. */
export function normalizePuppetPose(value) {
  return typeof value === 'string' && POSE_KEYS.includes(value) ? value : undefined;
}

/**
 * Normalizes an optional puppet customization object.
 * Returns undefined when input is null/empty/has no recognized puppet fields so legacy plans stay unchanged.
 */
export function normalizePuppet(value, index = 0) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const hasAny = PUPPET_FIELDS.some((field) => value[field] !== undefined && value[field] !== null && value[field] !== '');
  if (!hasAny) return undefined;
  const rawHeight = Number(value.height);
  const height = value.height !== undefined && value.height !== null && value.height !== '' && Number.isFinite(rawHeight)
    ? Math.round(Math.max(PUPPET_LIMITS.minHeight, Math.min(PUPPET_LIMITS.maxHeight, rawHeight)) * 100) / 100
    : PUPPET_DEFAULTS.height;
  return {
    height,
    build: BUILD_KEYS.includes(value.build) ? value.build : PUPPET_DEFAULTS.build,
    shirt: hexOr(value.shirt, defaultShirtColor(index)),
    pants: hexOr(value.pants, PUPPET_DEFAULTS.pants),
    skin: hexOr(value.skin, PUPPET_DEFAULTS.skin),
    hair: hexOr(value.hair, PUPPET_DEFAULTS.hair),
    pose: normalizePuppetPose(value.pose) || PUPPET_DEFAULTS.pose,
  };
}

/** Always returns a complete puppet config (filling defaults when person.puppet is absent). */
export function resolvePuppet(person, index = 0) {
  return normalizePuppet(person?.puppet, index) || {
    height: PUPPET_DEFAULTS.height,
    build: PUPPET_DEFAULTS.build,
    shirt: defaultShirtColor(index),
    pants: PUPPET_DEFAULTS.pants,
    skin: PUPPET_DEFAULTS.skin,
    hair: PUPPET_DEFAULTS.hair,
    pose: PUPPET_DEFAULTS.pose,
  };
}

function idlePose(t) {
  const breath = Math.sin(t * 2.1);
  const sway = Math.sin(t * 0.9);
  return {
    hipY: breath * 0.008,
    hipPitch: 0,
    hipYaw: sway * 0.03,
    torsoPitch: 0.02 + breath * 0.015,
    torsoYaw: -sway * 0.03,
    headPitch: -0.02 + Math.sin(t * 1.1) * 0.02,
    headYaw: Math.sin(t * 0.65) * 0.06,
    leftArm: [0.04 + breath * 0.02, 0.07],
    leftForeArm: -0.14,
    rightArm: [0.04 - breath * 0.02, -0.07],
    rightForeArm: -0.14,
    leftThigh: -0.03,
    leftShin: 0.06,
    rightThigh: 0.03,
    rightShin: 0.06,
  };
}

function walkPose(phase) {
  const s = Math.sin(phase);
  return {
    hipY: Math.abs(s) * 0.035 - 0.015,
    hipPitch: 0,
    hipYaw: s * 0.08,
    torsoPitch: 0.05,
    torsoYaw: -s * 0.10,
    headPitch: -0.02,
    headYaw: 0,
    leftArm: [0.42 * s, 0.06],
    leftForeArm: -0.22 - Math.max(0, -s) * 0.25,
    rightArm: [-0.42 * s, -0.06],
    rightForeArm: -0.22 - Math.max(0, s) * 0.25,
    leftThigh: -0.52 * s,
    leftShin: Math.max(0, 0.72 * Math.sin(phase - 0.55)) + 0.08,
    rightThigh: 0.52 * s,
    rightShin: Math.max(0, 0.72 * Math.sin(phase + Math.PI - 0.55)) + 0.08,
  };
}

function runPose(phase) {
  const s = Math.sin(phase);
  return {
    hipY: Math.abs(s) * 0.065 - 0.055,
    hipPitch: 0.04,
    hipYaw: s * 0.14,
    torsoPitch: 0.26,
    torsoYaw: -s * 0.20,
    headPitch: -0.14,
    headYaw: 0,
    leftArm: [0.85 * s - 0.10, 0.12],
    leftForeArm: -1.20 - Math.max(0, -s) * 0.25,
    rightArm: [-0.85 * s - 0.10, -0.12],
    rightForeArm: -1.20 - Math.max(0, s) * 0.25,
    leftThigh: -0.92 * s - 0.12,
    leftShin: Math.max(0, 1.32 * Math.sin(phase - 0.65)) + 0.18,
    rightThigh: 0.92 * s - 0.12,
    rightShin: Math.max(0, 1.32 * Math.sin(phase + Math.PI - 0.65)) + 0.18,
  };
}

/**
 * Deterministic articulated puppet joint solver.
 * Returns hipY (m relative to standing hip height 0.90 * scale) and joint angles in radians.
 */
export function puppetPoseAt({ pose = 'auto', seconds = 0, distance = 0, speed = 0, falling = false, stride = PUPPET_LIMITS.defaultStride } = {}) {
  const t = Number.isFinite(seconds) ? seconds : 0;
  const dist = Number.isFinite(distance) ? Math.max(0, distance) : 0;
  const spd = Number.isFinite(speed) ? Math.abs(speed) : 0;
  const st = Number.isFinite(stride) && stride > 0.1 ? stride : PUPPET_LIMITS.defaultStride;

  let mode = normalizePuppetPose(pose) || 'auto';
  if (mode === 'auto') {
    if (falling) mode = 'fall';
    else if (spd > PUPPET_AUTO_THRESHOLDS.runSpeed) mode = 'run';
    else if (spd > PUPPET_AUTO_THRESHOLDS.walkSpeed) mode = 'walk';
    else mode = 'idle';
  }

  const moving = spd > PUPPET_AUTO_THRESHOLDS.walkSpeed;
  const phaseFor = (fallbackRate) => (dist > 0 ? (dist / st) * TWO_PI : t * fallbackRate);

  if (mode === 'idle') return idlePose(t);
  if (mode === 'walk') return walkPose(phaseFor(5.2));
  if (mode === 'run') return runPose(phaseFor(10.0));

  if (mode === 'duck') {
    if (moving) {
      const phase = phaseFor(9.0);
      const s = Math.sin(phase);
      return {
        hipY: -0.22 + Math.abs(s) * 0.04,
        hipPitch: 0.08,
        hipYaw: s * 0.12,
        torsoPitch: 0.65,
        torsoYaw: -s * 0.16,
        headPitch: -0.35,
        headYaw: 0,
        leftArm: [0.55 * s - 0.25, 0.16],
        leftForeArm: -1.15,
        rightArm: [-0.55 * s - 0.25, -0.16],
        rightForeArm: -1.15,
        leftThigh: -0.58 - 0.62 * s,
        leftShin: 0.72 + Math.max(0, 0.68 * Math.sin(phase - 0.6)),
        rightThigh: -0.58 + 0.62 * s,
        rightShin: 0.72 + Math.max(0, 0.68 * Math.sin(phase + Math.PI - 0.6)),
      };
    }
    return {
      hipY: -0.22,
      hipPitch: 0.08,
      hipYaw: 0,
      torsoPitch: 0.65,
      torsoYaw: 0,
      headPitch: -0.35,
      headYaw: 0,
      leftArm: [-0.35, 0.14],
      leftForeArm: -1.05,
      rightArm: [-0.35, -0.14],
      rightForeArm: -1.05,
      leftThigh: -0.62,
      leftShin: 1.05,
      rightThigh: -0.52,
      rightShin: 0.95,
    };
  }

  if (mode === 'reach') {
    const sway = Math.sin(t * 2.6);
    return {
      hipY: -0.06,
      hipPitch: 0.08,
      hipYaw: -0.12,
      torsoPitch: 0.22 + sway * 0.03,
      torsoYaw: 0.16,
      headPitch: -0.08,
      headYaw: -0.08,
      leftArm: [-0.82 - sway * 0.05, 0.18],
      leftForeArm: -0.45,
      rightArm: [-1.35 + sway * 0.06, -0.10],
      rightForeArm: -0.18,
      leftThigh: -0.28,
      leftShin: 0.42,
      rightThigh: 0.18,
      rightShin: 0.24,
    };
  }

  if (mode === 'crouch') {
    const peek = Math.sin(t * 1.4);
    return {
      hipY: -0.38,
      hipPitch: 0.12,
      hipYaw: 0,
      torsoPitch: 0.42,
      torsoYaw: peek * 0.06,
      headPitch: -0.28,
      headYaw: peek * 0.18,
      leftArm: [-0.45, 0.16],
      leftForeArm: -1.10,
      rightArm: [-0.45, -0.16],
      rightForeArm: -1.10,
      leftThigh: -1.18,
      leftShin: 1.85,
      rightThigh: -1.08,
      rightShin: 1.72,
    };
  }

  if (mode === 'sit') {
    const breath = Math.sin(t * 1.8);
    return {
      hipY: -0.35,
      hipPitch: 0,
      hipYaw: 0,
      torsoPitch: 0.06 + breath * 0.015,
      torsoYaw: 0,
      headPitch: 0.02,
      headYaw: Math.sin(t * 0.7) * 0.08,
      leftArm: [-0.22, 0.08],
      leftForeArm: -1.05,
      rightArm: [-0.22, -0.08],
      rightForeArm: -1.05,
      leftThigh: -1.45,
      leftShin: 1.45,
      rightThigh: -1.45,
      rightShin: 1.45,
    };
  }

  if (mode === 'look_back') {
    const base = spd > PUPPET_AUTO_THRESHOLDS.runSpeed
      ? runPose(phaseFor(10.0))
      : moving
        ? walkPose(phaseFor(5.2))
        : idlePose(t);
    return {
      ...base,
      torsoYaw: base.torsoYaw + 0.42,
      headYaw: 0.95,
      headPitch: base.headPitch - 0.04,
    };
  }

  if (mode === 'hang') {
    const sway = Math.sin(t * 2.2);
    const kick = Math.sin(t * 3.8);
    return {
      hipY: -0.08,
      hipPitch: 0.06 + sway * 0.04,
      hipYaw: sway * 0.08,
      torsoPitch: 0.08,
      torsoYaw: sway * 0.06,
      headPitch: -0.35,
      headYaw: sway * 0.08,
      leftArm: [-2.85, 0.14],
      leftForeArm: -0.22,
      rightArm: [-2.85, -0.14],
      rightForeArm: -0.22,
      leftThigh: -0.14 + kick * 0.16,
      leftShin: 0.45 + Math.max(0, -kick) * 0.35,
      rightThigh: -0.14 - kick * 0.16,
      rightShin: 0.45 + Math.max(0, kick) * 0.35,
    };
  }

  if (mode === 'fall') {
    const flail = Math.sin(t * 9.5);
    const flail2 = Math.cos(t * 7.8);
    return {
      hipY: 0,
      hipPitch: -0.45 + flail2 * 0.08,
      hipYaw: flail * 0.12,
      torsoPitch: -0.12,
      torsoYaw: -flail * 0.14,
      headPitch: 0.22,
      headYaw: flail2 * 0.15,
      leftArm: [-2.25 + flail * 0.42, 0.55 + flail2 * 0.20],
      leftForeArm: -0.55 - Math.abs(flail) * 0.30,
      rightArm: [-2.25 - flail * 0.42, -0.55 - flail2 * 0.20],
      rightForeArm: -0.55 - Math.abs(flail2) * 0.30,
      leftThigh: -0.55 + flail * 0.48,
      leftShin: 0.85 + Math.max(0, -flail) * 0.55,
      rightThigh: -0.55 - flail * 0.48,
      rightShin: 0.85 + Math.max(0, flail) * 0.55,
    };
  }

  if (mode === 'leap') {
    const airtime = Math.sin(t * 3.0);
    return {
      hipY: 0.28 + airtime * 0.02,
      hipPitch: 0.12,
      hipYaw: -0.08,
      torsoPitch: 0.34,
      torsoYaw: 0.10,
      headPitch: -0.22,
      headYaw: -0.04,
      leftArm: [-1.75 + airtime * 0.05, 0.24],
      leftForeArm: -0.35,
      rightArm: [-1.45 - airtime * 0.05, -0.20],
      rightForeArm: -0.55,
      leftThigh: -1.15,
      leftShin: 1.35,
      rightThigh: 0.72,
      rightShin: 0.95,
    };
  }

  if (mode === 'land') {
    const settle = Math.sin(t * 2.4);
    return {
      hipY: -0.30 + settle * 0.015,
      hipPitch: 0.14,
      hipYaw: 0.06,
      torsoPitch: 0.56,
      torsoYaw: -0.06,
      headPitch: -0.34,
      headYaw: 0,
      leftArm: [0.35 + settle * 0.04, 0.82],
      leftForeArm: -0.48,
      rightArm: [0.25 - settle * 0.04, -0.82],
      rightForeArm: -0.48,
      leftThigh: -1.12,
      leftShin: 1.80,
      rightThigh: -1.00,
      rightShin: 1.66,
    };
  }

  // 'hold': right arm slightly forward, right forearm bent ~-1.15 rad holding prop
  const base = moving ? walkPose(phaseFor(5.2)) : idlePose(t);
  return {
    ...base,
    rightArm: [-0.32, -0.06],
    rightForeArm: -1.15,
  };
}

export const POSE_BLEND_SECONDS = 0.18;

/** Smoothly cosine-blends two puppet pose joint maps (0 = a, 1 = b). */
export function blendPuppetPoses(a, b, alpha) {
  if (!a) return b;
  if (!b) return a;
  const t = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
  const w = 0.5 - 0.5 * Math.cos(Math.PI * t);
  const lerp = (x, y) => x + (y - x) * w;
  const lerpArm = (x, y) => [lerp(x[0], y[0]), lerp(x[1], y[1])];
  return {
    hipY: lerp(a.hipY, b.hipY),
    hipPitch: lerp(a.hipPitch, b.hipPitch),
    hipYaw: lerp(a.hipYaw, b.hipYaw),
    torsoPitch: lerp(a.torsoPitch, b.torsoPitch),
    torsoYaw: lerp(a.torsoYaw, b.torsoYaw),
    headPitch: lerp(a.headPitch, b.headPitch),
    headYaw: lerp(a.headYaw, b.headYaw),
    leftArm: lerpArm(a.leftArm, b.leftArm),
    leftForeArm: lerp(a.leftForeArm, b.leftForeArm),
    rightArm: lerpArm(a.rightArm, b.rightArm),
    rightForeArm: lerp(a.rightForeArm, b.rightForeArm),
    leftThigh: lerp(a.leftThigh, b.leftThigh),
    leftShin: lerp(a.leftShin, b.leftShin),
    rightThigh: lerp(a.rightThigh, b.rightThigh),
    rightShin: lerp(a.rightShin, b.rightShin),
  };
}
