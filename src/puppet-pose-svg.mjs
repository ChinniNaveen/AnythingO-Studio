// Deterministic 3/4-angle SVG silhouette generator for all 14 articulated blocking puppet poses.
// Driven directly from puppetPoseAt() and PUPPET_RIG in src/actor-puppet.mjs so every pose card
// matches the 3D viewport and Blender render bit-for-bit. Zero dependencies.
import { PUPPET_DEFAULTS, PUPPET_POSES, PUPPET_RIG, normalizePuppetPose, puppetPoseAt } from './actor-puppet.mjs';

const HEX = /^#[0-9a-f]{6}$/i;
const cleanHex = (value, fallback) => (typeof value === 'string' && HEX.test(value.trim()) ? value.trim() : fallback);

/** Short clear labels for compact visual pose cards. */
export const POSE_SHORT_LABELS = Object.freeze({
  auto: 'Auto',
  idle: 'Idle',
  walk: 'Walk',
  run: 'Run',
  duck: 'Duck',
  reach: 'Reach',
  crouch: 'Crouch',
  sit: 'Sit',
  look_back: 'Look back',
  hang: 'Hang',
  fall: 'Fall',
  hold: 'Hold prop',
  leap: 'Leap',
  land: 'Land',
});

/** Signature moment sampled per pose so every card reads instantly at thumbnail size. */
export const POSE_THUMB_SAMPLES = Object.freeze({
  auto: Object.freeze({ pose: 'walk', seconds: 0.15, distance: 0.16, speed: 1.4, badge: 'auto' }),
  idle: Object.freeze({ pose: 'idle', seconds: 0.0, distance: 0, speed: 0 }),
  walk: Object.freeze({ pose: 'walk', seconds: 0.2, distance: 0.22, speed: 1.4 }),
  run: Object.freeze({ pose: 'run', seconds: 0.2, distance: 0.22, speed: 3.4, badge: 'speed' }),
  duck: Object.freeze({ pose: 'duck', seconds: 0.2, distance: 0.22, speed: 1.6 }),
  reach: Object.freeze({ pose: 'reach', seconds: 0.0, distance: 0, speed: 0 }),
  crouch: Object.freeze({ pose: 'crouch', seconds: 0.0, distance: 0, speed: 0 }),
  sit: Object.freeze({ pose: 'sit', seconds: 0.0, distance: 0, speed: 0, badge: 'seat' }),
  look_back: Object.freeze({ pose: 'look_back', seconds: 0.0, distance: 0, speed: 0, badge: 'turn' }),
  hang: Object.freeze({ pose: 'hang', seconds: 0.25, distance: 0, speed: 0, badge: 'ledge' }),
  fall: Object.freeze({ pose: 'fall', seconds: 0.18, distance: 0, speed: 0, falling: true }),
  hold: Object.freeze({ pose: 'hold', seconds: 0.0, distance: 0, speed: 0, badge: 'prop' }),
  leap: Object.freeze({ pose: 'leap', seconds: 0.0, distance: 0, speed: 0 }),
  land: Object.freeze({ pose: 'land', seconds: 0.0, distance: 0, speed: 0 }),
});

// Exact Three.js YXZ intrinsic Euler rotation: M = Ry(yaw) * Rx(pitch) * Rz(roll)
function rotYXZ(pitch, yaw, roll) {
  const cx = Math.cos(pitch); const sx = Math.sin(pitch);
  const cy = Math.cos(yaw); const sy = Math.sin(yaw);
  const cz = Math.cos(roll); const sz = Math.sin(roll);
  // Column-major / row-vector helper: returns 3x3 matrix rows.
  return [
    [cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx],
    [cx * sz, cx * cz, -sx],
    [-sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx],
  ];
}

function mulMat3(a, b) {
  const out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r][c] = a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c];
    }
  }
  return out;
}

function applyMat3(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function childFrame(parent, offset, pitch, yaw, roll) {
  const origin = add3(parent.origin, applyMat3(parent.rot, offset));
  const rot = mulMat3(parent.rot, rotYXZ(pitch, yaw, roll));
  return { origin, rot };
}

function localToWorld(frame, point) {
  return add3(frame.origin, applyMat3(frame.rot, point));
}

const r1 = (n) => Math.round(n * 10) / 10;

/**
 * Evaluates the exact 3D articulated puppet skeleton for `poseId` and projects it
 * at a crisp 3/4 view angle into a `56×64` SVG coordinate space.
 */
export function computePuppetSkeleton2D(poseId, { yawDeg = 32, width = 56, height = 64 } = {}) {
  const validPose = normalizePuppetPose(poseId) || 'idle';
  const sample = POSE_THUMB_SAMPLES[validPose] || POSE_THUMB_SAMPLES.idle;
  const pose = puppetPoseAt(sample);
  const R = PUPPET_RIG;

  const world = { origin: [0, 0, 0], rot: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
  const hips = childFrame(world, [0, R.hipHeight + pose.hipY, 0], pose.hipPitch, pose.hipYaw, 0);
  const torso = childFrame(hips, [0, 0, 0], pose.torsoPitch, pose.torsoYaw, 0);
  const head = childFrame(torso, [0, R.neckY, 0], pose.headPitch, pose.headYaw, 0);

  const shoulderX = R.torsoWidth * 0.5 + R.shoulderOutset;
  const lUpper = childFrame(torso, [shoulderX, R.shoulderY, 0], pose.leftArm[0], 0, pose.leftArm[1]);
  const lFore = childFrame(lUpper, [0, -R.upperArmLength, 0], pose.leftForeArm, 0, 0);
  const rUpper = childFrame(torso, [-shoulderX, R.shoulderY, 0], pose.rightArm[0], 0, pose.rightArm[1]);
  const rFore = childFrame(rUpper, [0, -R.upperArmLength, 0], pose.rightForeArm, 0, 0);

  const lThigh = childFrame(hips, [R.hipHalfSpan, 0, 0], pose.leftThigh, 0, 0);
  const lShin = childFrame(lThigh, [0, -R.thighLength, 0], pose.leftShin, 0, 0);
  const rThigh = childFrame(hips, [-R.hipHalfSpan, 0, 0], pose.rightThigh, 0, 0);
  const rShin = childFrame(rThigh, [0, -R.thighLength, 0], pose.rightShin, 0, 0);

  const headCenterY = R.headRadius * 1.12 + 0.015;
  const raw3D = {
    hips: hips.origin,
    chest: localToWorld(torso, [0, R.shoulderY * 0.92, 0]),
    neck: head.origin,
    head: localToWorld(head, [0, headCenterY, 0]),
    nose: localToWorld(head, [0, headCenterY, R.headRadius * 1.08]),
    leftShoulder: lUpper.origin,
    leftElbow: lFore.origin,
    leftHand: localToWorld(lFore, [0, -R.foreArmLength, 0]),
    rightShoulder: rUpper.origin,
    rightElbow: rFore.origin,
    rightHand: localToWorld(rFore, [0, -R.foreArmLength, 0]),
    leftHip: lThigh.origin,
    leftKnee: lShin.origin,
    leftFoot: localToWorld(lShin, [0, -R.shinLength, 0.05]),
    rightHip: rThigh.origin,
    rightKnee: rShin.origin,
    rightFoot: localToWorld(rShin, [0, -R.shinLength, 0.05]),
  };

  // Project from a readable 3/4 side view (+Z forward points right, +X left is slightly closer).
  const rad = (yawDeg * Math.PI) / 180;
  const ca = Math.cos(rad);
  const sa = Math.sin(rad);
  const projectRaw = ([x, y, z]) => {
    const px = z * ca + x * sa;
    const depth = -z * sa + x * ca;
    const py = -(y - depth * 0.07);
    return { px, py, depth };
  };

  const projected = {};
  let minX = Infinity; let maxX = -Infinity;
  let minY = Infinity; let maxY = -Infinity;
  for (const [key, pt] of Object.entries(raw3D)) {
    const p = projectRaw(pt);
    projected[key] = p;
    if (p.px < minX) minX = p.px;
    if (p.px > maxX) maxX = p.px;
    if (p.py < minY) minY = p.py;
    if (p.py > maxY) maxY = p.py;
  }

  // Include head radius margin and consistent scaling across all poses.
  minY -= R.headRadius * 1.4;
  minX -= 0.16;
  maxX += 0.16;
  maxY += 0.08;

  const spanX = Math.max(0.75, maxX - minX);
  const spanY = Math.max(1.55, maxY - minY);
  const padX = 6;
  const padTop = sample.badge === 'ledge' ? 9 : 6;
  const padBottom = 7;
  const scale = Math.min((width - padX * 2) / spanX, (height - padTop - padBottom) / spanY);
  const midX = (minX + maxX) / 2;
  const ox = width / 2 - midX * scale;
  const oy = height - padBottom - maxY * scale;

  const clampX = (v) => r1(Math.max(2, Math.min(width - 2, v)));
  const clampY = (v) => r1(Math.max(2, Math.min(height - 2, v)));

  const joints = {};
  for (const [key, p] of Object.entries(projected)) {
    joints[key] = { x: clampX(p.px * scale + ox), y: clampY(p.py * scale + oy), depth: p.depth };
  }

  const seg = (id, a, b, part, strokeWidth) => ({
    id,
    x1: joints[a].x,
    y1: joints[a].y,
    x2: joints[b].x,
    y2: joints[b].y,
    part,
    width: strokeWidth,
    depth: (joints[a].depth + joints[b].depth) / 2,
  });

  const segments = [
    seg('r-thigh', 'rightHip', 'rightKnee', 'pantsFar', 4.4),
    seg('r-shin', 'rightKnee', 'rightFoot', 'pantsFar', 3.8),
    seg('r-upper', 'rightShoulder', 'rightElbow', 'shirtFar', 3.6),
    seg('r-fore', 'rightElbow', 'rightHand', 'skinFar', 3.1),
    seg('torso', 'hips', 'chest', 'shirt', 6.4),
    seg('l-thigh', 'leftHip', 'leftKnee', 'pants', 4.5),
    seg('l-shin', 'leftKnee', 'leftFoot', 'pants', 3.9),
    seg('l-upper', 'leftShoulder', 'leftElbow', 'shirt', 3.7),
    seg('l-fore', 'leftElbow', 'leftHand', 'skin', 3.2),
  ].sort((a, b) => a.depth - b.depth);

  const headR = r1(Math.max(3.6, Math.min(6.4, R.headRadius * 1.18 * scale)));
  const groundY = clampY(Math.max(joints.leftFoot.y, joints.rightFoot.y) + 2.5);

  return {
    poseId: validPose,
    viewBox: `0 0 ${width} ${height}`,
    joints,
    segments,
    head: { cx: joints.head.x, cy: joints.head.y, r: headR },
    nose: { x: joints.nose.x, y: joints.nose.y },
    groundY,
    badge: sample.badge || '',
  };
}

/** Renders a pose silhouette into a standalone SVG markup string, tinted with character colors. */
export function puppetPoseSvgString(poseId, options = {}) {
  const skel = computePuppetSkeleton2D(poseId, options);
  const shirt = cleanHex(options.shirt, '#3b6ea5');
  const pants = cleanHex(options.pants, PUPPET_DEFAULTS.pants);
  const skin = cleanHex(options.skin, PUPPET_DEFAULTS.skin);
  const hair = cleanHex(options.hair, PUPPET_DEFAULTS.hair);

  const colorFor = (part) => {
    if (part === 'shirt') return shirt;
    if (part === 'shirtFar') return shirt;
    if (part === 'pants' || part === 'pantsFar') return pants;
    return skin;
  };
  const opacityFor = (part) => (part.endsWith('Far') ? '0.62' : '1');

  let extras = '';
  if (skel.badge === 'ledge') {
    const barY = r1(Math.max(3, Math.min(skel.joints.leftHand.y, skel.joints.rightHand.y) - 1.5));
    extras += `<line x1="8" y1="${barY}" x2="48" y2="${barY}" stroke="currentColor" stroke-opacity="0.65" stroke-width="2.4" stroke-linecap="round" />`;
  } else if (skel.badge === 'seat') {
    const seatY = r1(Math.min(58, skel.joints.hips.y + 3));
    extras += `<path d="M${r1(skel.joints.hips.x - 10)},${seatY} H${r1(skel.joints.hips.x + 8)} M${r1(skel.joints.hips.x - 8)},${seatY} V${skel.groundY}" stroke="currentColor" stroke-opacity="0.45" stroke-width="2" stroke-linecap="round" fill="none" />`;
  } else if (skel.badge === 'prop') {
    const hx = skel.joints.rightHand.x;
    const hy = skel.joints.rightHand.y;
    extras += `<rect x="${r1(Math.min(44, hx + 1))}" y="${r1(Math.max(4, hy - 4))}" width="8" height="8" rx="1.6" fill="none" stroke="currentColor" stroke-opacity="0.72" stroke-width="1.5" />`;
  } else if (skel.badge === 'speed') {
    extras += `<path d="M5,22 H13 M3,30 H12 M6,38 H13" stroke="currentColor" stroke-opacity="0.48" stroke-width="1.5" stroke-linecap="round" />`;
  } else if (skel.badge === 'turn') {
    extras += `<path d="M18,12 C12,12 10,18 15,20" stroke="currentColor" stroke-opacity="0.65" stroke-width="1.5" stroke-linecap="round" fill="none" />` +
      `<path d="M15,10 L18,12 L15,14" stroke="currentColor" stroke-opacity="0.65" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none" />`;
  } else if (skel.badge === 'auto') {
    extras += `<path d="M46,8 L47.2,11.2 L50.4,12.4 L47.2,13.6 L46,16.8 L44.8,13.6 L41.6,12.4 L44.8,11.2 Z" fill="currentColor" fill-opacity="0.72" />`;
  }

  const showGround = skel.badge !== 'ledge' && skel.poseId !== 'fall';
  const ground = showGround
    ? `<ellipse cx="28" cy="${skel.groundY}" rx="15" ry="2.6" fill="currentColor" fill-opacity="0.18" />`
    : '';

  const lines = skel.segments.map((s) =>
    `<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" stroke="${colorFor(s.part)}" stroke-opacity="${opacityFor(s.part)}" stroke-width="${s.width}" stroke-linecap="round" />`,
  ).join('');

  const headSvg = `<circle cx="${skel.head.cx}" cy="${skel.head.cy}" r="${skel.head.r}" fill="${skin}" />` +
    `<path d="M${r1(skel.head.cx - skel.head.r * 0.95)},${r1(skel.head.cy - skel.head.r * 0.15)} A${skel.head.r},${skel.head.r} 0 0 1 ${r1(skel.head.cx + skel.head.r * 0.95)},${r1(skel.head.cy - skel.head.r * 0.15)} Z" fill="${hair}" />` +
    `<circle cx="${skel.nose.x}" cy="${skel.nose.y}" r="1.15" fill="${hair}" fill-opacity="0.75" />`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${skel.viewBox}" aria-hidden="true">${ground}${extras}${lines}${headSvg}</svg>`;
}

export { PUPPET_POSES };
