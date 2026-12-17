import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  POSE_BLEND_SECONDS,
  PUPPET_BUILDS,
  PUPPET_BUILD_WIDTH,
  PUPPET_DEFAULTS,
  PUPPET_LIMITS,
  PUPPET_PALETTE,
  PUPPET_POSES,
  PUPPET_RIG,
  blendPuppetPoses,
  normalizePuppet,
  normalizePuppetPose,
  puppetPoseAt,
  resolvePuppet,
} from '../src/actor-puppet.mjs';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

const POSE_SHAPE_KEYS = [
  'hipY', 'hipPitch', 'hipYaw', 'torsoPitch', 'torsoYaw', 'headPitch', 'headYaw',
  'leftArm', 'leftForeArm', 'rightArm', 'rightForeArm',
  'leftThigh', 'leftShin', 'rightThigh', 'rightShin',
];

function assertValidPoseObject(result, label) {
  assert.deepEqual(Object.keys(result), POSE_SHAPE_KEYS, `${label}: exact keys`);
  for (const key of POSE_SHAPE_KEYS) {
    const val = result[key];
    if (key === 'leftArm' || key === 'rightArm') {
      assert.ok(Array.isArray(val) && val.length === 2 && val.every(Number.isFinite), `${label}.${key} is finite [pitch, roll]`);
    } else {
      assert.ok(Number.isFinite(val), `${label}.${key} is finite number`);
    }
  }
}

test('exports expected puppet poses, builds, palette, and rig constants', () => {
  assert.deepEqual(PUPPET_POSES.map(([id]) => id), [
    'auto', 'idle', 'walk', 'run', 'duck', 'reach', 'crouch', 'sit', 'look_back', 'hang', 'fall', 'hold', 'leap', 'land',
  ]);
  assert.deepEqual(PUPPET_BUILDS.map(([id]) => id), ['slim', 'average', 'broad']);
  assert.ok(PUPPET_PALETTE.length >= 8);
  for (const hex of PUPPET_PALETTE) assert.match(hex, /^#[0-9a-f]{6}$/);
  assert.equal(PUPPET_RIG.hipHeight, 0.9);
  assert.equal(PUPPET_RIG.thighLength + PUPPET_RIG.shinLength, PUPPET_RIG.hipHeight);
  assert.ok(PUPPET_BUILD_WIDTH.slim < PUPPET_BUILD_WIDTH.average && PUPPET_BUILD_WIDTH.average < PUPPET_BUILD_WIDTH.broad);
  assert.equal(PUPPET_LIMITS.defaultStride, 0.88);
});

test('normalizePuppetPose, normalizePuppet, and resolvePuppet validate, clamp, and default cleanly', () => {
  assert.equal(normalizePuppetPose('duck'), 'duck');
  assert.equal(normalizePuppetPose('auto'), 'auto');
  assert.equal(normalizePuppetPose('fly'), undefined);
  assert.equal(normalizePuppetPose(''), undefined);

  assert.equal(normalizePuppet(null), undefined);
  assert.equal(normalizePuppet({}), undefined);
  assert.equal(normalizePuppet({ ignored: 123 }), undefined);

  assert.deepEqual(normalizePuppet({ height: 1.88, build: 'broad', shirt: '#576143', pose: 'crouch' }, 5), {
    height: 1.88,
    build: 'broad',
    shirt: '#576143',
    pants: PUPPET_DEFAULTS.pants,
    skin: PUPPET_DEFAULTS.skin,
    hair: PUPPET_DEFAULTS.hair,
    pose: 'crouch',
  });

  // Clamping & fallbacks for invalid fields
  assert.deepEqual(normalizePuppet({ height: 3.5, build: 'giant', shirt: 'red', pants: '#ABCDEF', pose: 'invalid' }, 1), {
    height: 2.2,
    build: 'average',
    shirt: PUPPET_PALETTE[1],
    pants: '#abcdef',
    skin: PUPPET_DEFAULTS.skin,
    hair: PUPPET_DEFAULTS.hair,
    pose: 'auto',
  });
  assert.equal(normalizePuppet({ height: 0.5 }, 0).height, 1.2);

  // resolvePuppet always fills full defaults for legacy characters without puppet
  const r0 = resolvePuppet({ name: 'Mira' }, 0);
  const r1 = resolvePuppet({ name: 'Ravi' }, 1);
  assert.equal(r0.height, 1.72);
  assert.equal(r0.pose, 'auto');
  assert.equal(r0.shirt, PUPPET_PALETTE[0]);
  assert.equal(r1.shirt, PUPPET_PALETTE[1]);
  assert.notEqual(r0.shirt, r1.shirt);
  assert.deepEqual(normalizePuppet(r0, 0), r0);
});

test('puppetPoseAt auto mode dispatches cleanly between idle, walk, run, and fall', () => {
  const idle = puppetPoseAt({ pose: 'auto', seconds: 1.2, distance: 0, speed: 0, falling: false });
  assert.deepEqual(idle, puppetPoseAt({ pose: 'idle', seconds: 1.2 }));

  const walk = puppetPoseAt({ pose: 'auto', seconds: 1.2, distance: 1.5, speed: 1.4, falling: false });
  assert.deepEqual(walk, puppetPoseAt({ pose: 'walk', seconds: 1.2, distance: 1.5, speed: 1.4 }));

  const run = puppetPoseAt({ pose: 'auto', seconds: 1.2, distance: 3.1, speed: 4.0, falling: false });
  assert.deepEqual(run, puppetPoseAt({ pose: 'run', seconds: 1.2, distance: 3.1, speed: 4.0 }));

  const fall = puppetPoseAt({ pose: 'auto', seconds: 1.2, distance: 3.1, speed: 4.0, falling: true });
  assert.deepEqual(fall, puppetPoseAt({ pose: 'fall', seconds: 1.2, distance: 3.1, speed: 4.0, falling: true }));
});

test('walk and run cycles are periodic in distance/stride with anatomical joint signs', () => {
  for (const mode of ['walk', 'run']) {
    const a = puppetPoseAt({ pose: mode, distance: 0.4, speed: mode === 'run' ? 4 : 1.5, stride: 0.88 });
    const b = puppetPoseAt({ pose: mode, distance: 0.4 + 0.88, speed: mode === 'run' ? 4 : 1.5, stride: 0.88 });
    near(a.leftThigh, b.leftThigh, 1e-12);
    near(a.leftShin, b.leftShin, 1e-12);
    near(a.rightArm[0], b.rightArm[0], 1e-12);

    // Check anatomical limits across a full cycle: knees >= 0 (bend back), elbows <= 0 (bend forward)
    for (let d = 0; d < 0.88; d += 0.04) {
      const p = puppetPoseAt({ pose: mode, distance: d, speed: mode === 'run' ? 4 : 1.5 });
      assert.ok(p.leftShin >= 0 && p.rightShin >= 0, `${mode} knee bends backward`);
      assert.ok(p.leftForeArm <= 0 && p.rightForeArm <= 0, `${mode} elbow bends forward`);
    }
  }
  const run = puppetPoseAt({ pose: 'run', distance: 0.22, speed: 4 });
  near(run.torsoPitch, 0.26);
  assert.ok(run.leftForeArm <= -1.2 && run.rightForeArm <= -1.2);
});

test('all 14 action poses return valid deterministic joint angles matching anatomical signatures', () => {
  for (const [poseId] of PUPPET_POSES) {
    const p = puppetPoseAt({ pose: poseId, seconds: 1.35, distance: 2.1, speed: 2.0 });
    assertValidPoseObject(p, poseId);
    assert.deepEqual(p, puppetPoseAt({ pose: poseId, seconds: 1.35, distance: 2.1, speed: 2.0 }), `${poseId} deterministic`);
  }

  // duck: low hip, torso ~0.65 forward, cycles legs when moving
  const duckStill = puppetPoseAt({ pose: 'duck', seconds: 0.5, distance: 0, speed: 0 });
  const duckRunA = puppetPoseAt({ pose: 'duck', seconds: 0.5, distance: 0.22, speed: 3.2 });
  const duckRunB = puppetPoseAt({ pose: 'duck', seconds: 0.5, distance: 0.66, speed: 3.2 });
  near(duckStill.hipY, -0.22);
  near(duckStill.torsoPitch, 0.65);
  assert.ok(Math.abs(duckRunA.leftThigh - duckRunB.leftThigh) > 0.5, 'duck cycles legs while running');

  // reach: torso ~0.22, right arm raised forward ~-1.35
  const reach = puppetPoseAt({ pose: 'reach', seconds: 0 });
  near(reach.torsoPitch, 0.22);
  near(reach.rightArm[0], -1.35);
  assert.ok(reach.leftArm[0] < -0.5);

  // crouch: hip ~-0.38, deep knee bend
  const crouch = puppetPoseAt({ pose: 'crouch', seconds: 0 });
  near(crouch.hipY, -0.38);
  assert.ok(crouch.leftShin > 1.5 && crouch.rightShin > 1.5);

  // sit: hip ~-0.35, thighs -1.45, shins +1.45
  const sit = puppetPoseAt({ pose: 'sit', seconds: 0 });
  near(sit.hipY, -0.35);
  near(sit.leftThigh, -1.45);
  near(sit.leftShin, 1.45);
  near(sit.rightThigh, -1.45);
  near(sit.rightShin, 1.45);

  // look_back: twists torso +0.42 & head +0.95 while preserving run cycle when moving
  const lookStill = puppetPoseAt({ pose: 'look_back', seconds: 0, speed: 0 });
  const lookRun = puppetPoseAt({ pose: 'look_back', seconds: 0.5, distance: 0.22, speed: 4.0 });
  const runRef = puppetPoseAt({ pose: 'run', seconds: 0.5, distance: 0.22, speed: 4.0 });
  near(lookStill.torsoYaw, 0.42);
  near(lookStill.headYaw, 0.95);
  near(lookRun.torsoYaw, runRef.torsoYaw + 0.42);
  near(lookRun.headYaw, 0.95);
  near(lookRun.leftThigh, runRef.leftThigh);

  // hang: both arms overhead ~-2.85
  const hang = puppetPoseAt({ pose: 'hang', seconds: 0.4 });
  near(hang.leftArm[0], -2.85);
  near(hang.rightArm[0], -2.85);

  // fall: hipPitch ~-0.45, arms flailing outward/upward, legs cycling with seconds
  const fallA = puppetPoseAt({ pose: 'fall', seconds: 0.1 });
  const fallB = puppetPoseAt({ pose: 'fall', seconds: 0.45 });
  assert.ok(fallA.hipPitch < -0.35);
  assert.ok(fallA.leftArm[0] < -1.5 && fallA.rightArm[0] < -1.5);
  assert.ok(fallA.leftArm[1] > 0.2 && fallA.rightArm[1] < -0.2);
  assert.ok(Math.abs(fallA.leftThigh - fallB.leftThigh) > 0.2);

  // hold: right forearm bent ~-1.15
  const hold = puppetPoseAt({ pose: 'hold', seconds: 0.5, distance: 0.22, speed: 1.5 });
  near(hold.rightForeArm, -1.15);
  assert.ok(hold.rightArm[0] < -0.2);

  // leap: athletic airborne pose (raised hipY, forward drive knee, bent trailing leg, reaching arms)
  const leap = puppetPoseAt({ pose: 'leap', seconds: 0 });
  assert.ok(leap.hipY > 0.2, `leap hipY raised (${leap.hipY})`);
  assert.ok(leap.leftThigh < -0.8 && leap.leftShin > 1.0, 'leap forward drive knee');
  assert.ok(leap.rightThigh > 0.4 && leap.rightShin > 0.5, 'leap trailing knee bent');
  assert.ok(leap.leftArm[0] < -1.2 && leap.rightArm[0] < -1.0, 'leap reaching arms');

  // land: low absorbed landing (dropped hipY, deep knee flexion, forward torso, wide balance arms)
  const land = puppetPoseAt({ pose: 'land', seconds: 0 });
  assert.ok(land.hipY < -0.2, `land hipY dropped (${land.hipY})`);
  assert.ok(land.leftShin > 1.4 && land.rightShin > 1.4, 'land deep knee flexion');
  assert.ok(land.torsoPitch > 0.4, 'land forward torso');
  assert.ok(land.leftArm[1] > 0.5 && land.rightArm[1] < -0.5, 'land arms out for balance');
});

test('blendPuppetPoses clamps alpha, applies cosine ease across all joints & arms, and matches blender_scene.py', (t) => {
  assert.equal(POSE_BLEND_SECONDS, 0.18);
  const a = puppetPoseAt({ pose: 'run', seconds: 0.2, distance: 0.22, speed: 3.4 });
  const b = puppetPoseAt({ pose: 'leap', seconds: 0.1 });

  const clampedLo = blendPuppetPoses(a, b, -0.5);
  const clampedHi = blendPuppetPoses(a, b, 1.8);
  assertValidPoseObject(clampedLo, 'blend(-0.5)');
  assertValidPoseObject(clampedHi, 'blend(1.8)');
  for (const key of POSE_SHAPE_KEYS) {
    if (key === 'leftArm' || key === 'rightArm') {
      near(clampedLo[key][0], a[key][0], 1e-12);
      near(clampedLo[key][1], a[key][1], 1e-12);
      near(clampedHi[key][0], b[key][0], 1e-12);
      near(clampedHi[key][1], b[key][1], 1e-12);
    } else {
      near(clampedLo[key], a[key], 1e-12);
      near(clampedHi[key], b[key], 1e-12);
    }
  }

  for (const alpha of [0.15, 0.25, 0.5, 0.75, 0.9]) {
    const w = 0.5 - 0.5 * Math.cos(Math.PI * alpha);
    const out = blendPuppetPoses(a, b, alpha);
    assertValidPoseObject(out, `blend(${alpha})`);
    for (const key of POSE_SHAPE_KEYS) {
      if (key === 'leftArm' || key === 'rightArm') {
        near(out[key][0], a[key][0] + (b[key][0] - a[key][0]) * w, 1e-12);
        near(out[key][1], a[key][1] + (b[key][1] - a[key][1]) * w, 1e-12);
      } else {
        near(out[key], a[key] + (b[key] - a[key]) * w, 1e-12);
      }
    }
  }

  const source = readFileSync(new URL('../electron/blender_scene.py', import.meta.url), 'utf8');
  const poseFn = /^def puppet_pose_at\(.*?(?=^\S)/ms.exec(source)?.[0];
  const blendFn = /^def blend_puppet_poses\(.*?(?=^\S)/ms.exec(source)?.[0];
  assert.ok(poseFn, 'blender_scene.py defines puppet_pose_at');
  assert.ok(blendFn, 'blender_scene.py defines blend_puppet_poses');
  const script = `import json, math
${poseFn}
${blendFn}
a = puppet_pose_at('leap', 0.35, 1.2, 3.0, False)
b = puppet_pose_at('land', 0.45, 0.0, 0.0, False)
blends = [blend_puppet_poses(a, b, x) for x in (-0.2, 0.0, 0.25, 0.5, 0.8, 1.0, 1.4)]
print(json.dumps({'leap': a, 'land': b, 'blends': blends}))
`;
  let python = '';
  for (const command of ['python3', 'python', 'py']) {
    try { python = execFileSync(command, ['-I', '-c', script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); break; } catch { /* try next */ }
  }
  if (!python) { t.skip('Python is not installed'); return; }
  const py = JSON.parse(python);
  const jsLeap = puppetPoseAt({ pose: 'leap', seconds: 0.35, distance: 1.2, speed: 3.0, falling: false });
  const jsLand = puppetPoseAt({ pose: 'land', seconds: 0.45, distance: 0.0, speed: 0.0, falling: false });
  for (const [pyPose, jsPose] of [[py.leap, jsLeap], [py.land, jsLand]]) {
    for (const key of POSE_SHAPE_KEYS) {
      if (key === 'leftArm' || key === 'rightArm') {
        near(pyPose[key][0], jsPose[key][0], 1e-12);
        near(pyPose[key][1], jsPose[key][1], 1e-12);
      } else {
        near(pyPose[key], jsPose[key], 1e-12);
      }
    }
  }
  [-0.2, 0.0, 0.25, 0.5, 0.8, 1.0, 1.4].forEach((alpha, idx) => {
    const jsBlend = blendPuppetPoses(jsLeap, jsLand, alpha);
    const pyBlend = py.blends[idx];
    for (const key of POSE_SHAPE_KEYS) {
      if (key === 'leftArm' || key === 'rightArm') {
        near(pyBlend[key][0], jsBlend[key][0], 1e-12);
        near(pyBlend[key][1], jsBlend[key][1], 1e-12);
      } else {
        near(pyBlend[key], jsBlend[key], 1e-12);
      }
    }
  });
});
