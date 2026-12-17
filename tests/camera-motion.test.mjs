import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMERA_BEZIER_PRESETS,
  CAMERA_EASES,
  CAMERA_FOLLOW_MODES,
  CAMERA_LIMITS,
  CAMERA_PATH_MODES,
  CAMERA_SHAKE_PRESETS,
  CAMERA_SHAKE_SPEC,
  CAMERA_SHUDDER_ENVELOPES,
  CAMERA_SHUDDER_MODES,
  CAMERA_SPEED_CURVES,
  DEFAULT_TRACK_OFFSET,
  FOLLOW_AIM_HEIGHT,
  bezierSpeed,
  cameraAt,
  cameraShakeOffset,
  cameraShudderOffset,
  dollyZoomFov,
  easeValue,
  fovToLens,
  isCutEase,
  lensToFov,
  normalizeCameraFollow,
  normalizeCameraKeys,
  normalizeCameraPath,
  normalizeCameraShake,
  normalizeCameraShudder,
  normalizeEase,
  normalizeSpeedCurve,
  remapTime,
  removeEasePoint,
  splitEase,
  unmapTime,
} from '../src/camera-motion.mjs';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b} (eps=${eps})`);
const nearVec = (actual, expected, eps = 1e-9) => expected.forEach((v, i) => near(actual[i], v, eps));

test('exports expected camera motion option lists and limits', () => {
  const easeIds = CAMERA_EASES.map(([id]) => id);
  for (const name of ['linear', 'ease', 'easeIn', 'easeOut', 'easeInOut', 'slowIn', 'slowOut', 'snap', 'anticipate', 'overshoot', 'hold', 'ease-in', 'ease-out', 'ease-in-out']) {
    assert.ok(easeIds.includes(name), `CAMERA_EASES includes ${name}`);
  }
  assert.deepEqual(Object.keys(CAMERA_BEZIER_PRESETS), ['linear', 'ease', 'easeIn', 'easeOut', 'easeInOut', 'slowIn', 'slowOut', 'snap', 'anticipate', 'overshoot', 'hold']);
  assert.deepEqual(CAMERA_SPEED_CURVES.map(([id]) => id), ['normal', 'ramp-in', 'ramp-out', 'whip-mid', 'slow-mo-mid']);
  assert.deepEqual(CAMERA_PATH_MODES.map(([id]) => id), ['straight', 'smooth', 'orbit', 'turn', 'dollyZoom']);
  assert.deepEqual(CAMERA_SHUDDER_MODES.map(([id]) => id), ['jerk', 'wobble', 'stutter']);
  assert.deepEqual(CAMERA_SHUDDER_ENVELOPES.map(([id]) => id), ['even', 'fade', 'build']);
  assert.deepEqual(CAMERA_FOLLOW_MODES.map(([id]) => id), ['', 'aim', 'track']);
  assert.deepEqual(CAMERA_SHAKE_PRESETS.map(([id]) => id), ['off', 'subtle', 'urgent', 'impact']);
  assert.equal(CAMERA_LIMITS.keys, 12);
  assert.deepEqual([...DEFAULT_TRACK_OFFSET], [0, 1.5, 3.5]);
  assert.equal(FOLLOW_AIM_HEIGHT, 1.4);
});

test('easeValue evaluates linear, ease-in, ease-out, and ease-in-out smoothly', () => {
  near(easeValue(-0.5, 'linear'), 0);
  near(easeValue(1.5, 'linear'), 1);
  near(easeValue(0.25, 'linear'), 0.25);
  near(easeValue(0.25, 'ease-in'), 0.0625);
  near(easeValue(0.5, 'ease-in'), 0.25);
  near(easeValue(0.25, 'ease-out'), 0.4375);
  near(easeValue(0.5, 'ease-out'), 0.75);
  near(easeValue(0.25, 'ease-in-out'), 0.15625);
  near(easeValue(0.5, 'ease-in-out'), 0.5);
  near(easeValue(0.75, 'ease-in-out'), 0.84375);
});

test('normalizeCameraKeys sorts, deduplicates by time, bounds coordinates/fov, and caps at 12 keys', () => {
  const cleaned = normalizeCameraKeys([
    { time: 3, position: [10, 5, 2], target: [0, 1, 0], fov: 200, ease: 'ease-out' },
    { time: 0, position: [0, 2, 8], target: [0, 1, 0], fov: 4, ease: 'invalid' },
    { time: 3, position: [99, 99, 99], target: [0, 0, 0] }, // duplicate time dropped
    { time: -1, position: [0, 0, 0], target: [0, 0, -1] }, // negative time dropped
    { time: 9, position: [0, 0, 0], target: [0, 0, -1] }, // past duration dropped
    { time: 1, position: [600, 0, 0], target: [0, 0, 0] }, // > 500 bound dropped
    'junk',
  ], 5);
  assert.deepEqual(cleaned, [
    { time: 0, position: [0, 2, 8], target: [0, 1, 0], fov: 10 },
    { time: 3, position: [10, 5, 2], target: [0, 1, 0], fov: 110, ease: 'ease-out' },
  ]);

  const many = Array.from({ length: 16 }, (_, i) => ({ time: i * 0.5, position: [i, 2, 8], target: [0, 1, 0] }));
  const capped = normalizeCameraKeys(many, 20);
  assert.equal(capped.length, 12);
  assert.equal(capped.at(-1).time, 5.5);
});

test('normalizeCameraFollow validates actor index, mode, and track offset', () => {
  assert.deepEqual(normalizeCameraFollow({ actor: 0, mode: 'aim', offset: [1, 2, 3] }, 2), { actor: 0, mode: 'aim' });
  assert.deepEqual(normalizeCameraFollow({ actor: 1, mode: 'track' }, 2), { actor: 1, mode: 'track', offset: [0, 1.5, 3.5] });
  assert.deepEqual(normalizeCameraFollow({ actor: 1, mode: 'track', offset: [-2, 3, 5] }, 2), { actor: 1, mode: 'track', offset: [-2, 3, 5] });
  assert.deepEqual(normalizeCameraFollow({ actor: 1, mode: 'track', offset: [200, 0, 0] }, 2), { actor: 1, mode: 'track', offset: [0, 1.5, 3.5] });
  assert.equal(normalizeCameraFollow({ actor: 2, mode: 'aim' }, 2), undefined);
  assert.equal(normalizeCameraFollow({ actor: -1, mode: 'aim' }, 2), undefined);
  assert.equal(normalizeCameraFollow({ actor: 0, mode: 'orbit' }, 2), undefined);
  assert.equal(normalizeCameraFollow(null, 2), undefined);
});

test('normalizeCameraShake omits off/invalid and clamps impactAt to 0..duration', () => {
  assert.equal(normalizeCameraShake({ preset: 'off' }, 5), undefined);
  assert.equal(normalizeCameraShake({ preset: 'earthquake' }, 5), undefined);
  assert.equal(normalizeCameraShake(null, 5), undefined);
  assert.deepEqual(normalizeCameraShake({ preset: 'subtle' }, 5), { preset: 'subtle' });
  assert.deepEqual(normalizeCameraShake({ preset: 'impact', impactAt: 0 }, 5), { preset: 'impact', impactAt: 0 });
  assert.deepEqual(normalizeCameraShake({ preset: 'impact', impactAt: 1.5678 }, 5), { preset: 'impact', impactAt: 1.568 });
  assert.deepEqual(normalizeCameraShake({ preset: 'urgent', impactAt: 20 }, 4), { preset: 'urgent', impactAt: 4 });
  assert.deepEqual(normalizeCameraShake({ preset: 'impact', impactAt: -2 }, 4), { preset: 'impact', impactAt: 0 });
});

test('cameraAt interpolates keyframes with easing and falls back cleanly to baseCamera', () => {
  const base = { position: [0, 2, 10], target: [0, 1, 0], fov: 45 };
  const pushShot = { duration: 4, movement: 'push', camera: 'wide' };
  const midPush = cameraAt(base, pushShot, 2, []);
  nearVec(midPush.position, [0, 2, 9.5]);
  nearVec(midPush.target, [0, 1, 0]);
  assert.equal(midPush.fov, 45);

  const keyShot = {
    duration: 4,
    cameraKeys: [
      { time: 1, position: [0, 2, 8], target: [0, 1, 0], fov: 40 },
      { time: 3, position: [4, 6, 4], target: [2, 3, 0], fov: 60, ease: 'ease-in' },
    ],
  };
  // Before first key -> holds first key
  const before = cameraAt(base, keyShot, 0, []);
  nearVec(before.position, [0, 2, 8]);
  assert.equal(before.fov, 40);
  // Halfway between 1s and 3s with ease-in -> f = 0.25
  const mid = cameraAt(base, keyShot, 2, []);
  nearVec(mid.position, [1, 3, 7]);
  nearVec(mid.target, [0.5, 1.5, 0]);
  near(mid.fov, 45);
  // Past last key -> holds last key
  const after = cameraAt(base, keyShot, 4, []);
  nearVec(after.position, [4, 6, 4]);
  nearVec(after.target, [2, 3, 0]);
  assert.equal(after.fov, 60);
});

test('cameraAt applies aim and track actor follow with +1.4m aim height', () => {
  const base = { position: [0, 2, 10], target: [0, 1, 0], fov: 50 };
  const actors = [[3, 18, -2], { x: -4, y: 0, z: 5 }];

  const aimed = cameraAt(base, { duration: 4, cameraFollow: { actor: 0, mode: 'aim' } }, 1, actors);
  nearVec(aimed.position, [0, 2, 10]);
  nearVec(aimed.target, [3, 19.4, -2]);

  const tracked = cameraAt(base, { duration: 4, cameraFollow: { actor: 0, mode: 'track', offset: [2, 3, 5] } }, 1, actors);
  nearVec(tracked.position, [5, 21, 3]);
  nearVec(tracked.target, [3, 19.4, -2]);

  const trackedObj = cameraAt(base, { duration: 4, cameraFollow: { actor: 1, mode: 'track' } }, 1, actors);
  nearVec(trackedObj.position, [-4, 1.5, 8.5]);
  nearVec(trackedObj.target, [-4, 1.4, 5]);
});

test('cameraAt shake is deterministic, scales by preset, and adds exponential-decay impact jolt at impactAt', () => {
  const base = { position: [0, 2, 8], target: [0, 1, 0], fov: 50 };
  const off = cameraAt(base, { duration: 4 }, 1.5, [], 0);
  nearVec(off.position, [0, 2, 8]);
  nearVec(off.target, [0, 1, 0]);

  const s1 = cameraShakeOffset({ preset: 'subtle' }, 1.25, 0);
  const s2 = cameraShakeOffset({ preset: 'subtle' }, 1.25, 0);
  const sShot1 = cameraShakeOffset({ preset: 'subtle' }, 1.25, 1);
  assert.deepEqual(s1, s2, 'shake is deterministic for same inputs');
  assert.notDeepEqual(s1, sShot1, 'different shotIndex seeds different phase');

  // Peak amplitude check: urgent is noticeably stronger than subtle
  const mag = (v) => Math.hypot(v[0], v[1], v[2]);
  let maxSubtle = 0;
  let maxUrgent = 0;
  for (let t = 0; t <= 4; t += 0.05) {
    maxSubtle = Math.max(maxSubtle, mag(cameraShakeOffset({ preset: 'subtle' }, t, 0).position));
    maxUrgent = Math.max(maxUrgent, mag(cameraShakeOffset({ preset: 'urgent' }, t, 0).position));
  }
  assert.ok(maxSubtle > 0.01 && maxSubtle < 0.04, `subtle peak ${maxSubtle}`);
  assert.ok(maxUrgent > maxSubtle * 2.5, `urgent (${maxUrgent}) > 2.5x subtle (${maxSubtle})`);

  // Impact jolt: zero jolt before impactAt, sharp spike right after, decays exponentially
  const pre = cameraShakeOffset({ preset: 'impact', impactAt: 2.0 }, 1.9, 0);
  const preBaseline = cameraShakeOffset({ preset: 'impact', impactAt: 9.0 }, 1.9, 0);
  assert.deepEqual(pre, preBaseline, 'no pre-ringing before impactAt');

  const hit = cameraShakeOffset({ preset: 'impact', impactAt: 2.0 }, 2.05, 0);
  const hitBaseline = cameraShakeOffset({ preset: 'impact', impactAt: 9.0 }, 2.05, 0);
  const joltAtHit = mag([hit.position[0] - hitBaseline.position[0], hit.position[1] - hitBaseline.position[1], hit.position[2] - hitBaseline.position[2]]);
  const late = cameraShakeOffset({ preset: 'impact', impactAt: 2.0 }, 3.5, 0);
  const lateBaseline = cameraShakeOffset({ preset: 'impact', impactAt: 9.0 }, 3.5, 0);
  const joltLate = mag([late.position[0] - lateBaseline.position[0], late.position[1] - lateBaseline.position[1], late.position[2] - lateBaseline.position[2]]);
  assert.ok(joltAtHit > 0.15, `strong jolt right after impactAt (${joltAtHit})`);
  assert.ok(joltLate < joltAtHit * 0.05, `jolt decays exponentially (${joltLate} vs ${joltAtHit})`);

  // Verify exact CAMERA_SHAKE_SPEC formula match at a concrete point
  const t = 2.1;
  const phase = CAMERA_SHAKE_SPEC.phaseStep;
  const dt = t - 2.0;
  const decay = Math.exp(-CAMERA_SHAKE_SPEC.impact.decay * dt);
  const [amp, freq, shift, phaseMul] = CAMERA_SHAKE_SPEC.impact.pos[1];
  const expectedDeltaY = amp * decay * Math.sin(freq * dt + shift + phase * phaseMul);
  const actualWith = cameraShakeOffset({ preset: 'impact', impactAt: 2.0 }, t, 0).position[1];
  const actualWithout = cameraShakeOffset({ preset: 'impact', impactAt: 9.0 }, t, 0).position[1];
  near(actualWith - actualWithout, expectedDeltaY, 1e-12);
});

test('cubic-bezier presets, hold cut, custom 4-tuples, multi-point curves, splitEase/removeEasePoint, and bezierSpeed', () => {
  assert.equal(isCutEase('hold'), true);
  assert.equal(isCutEase('snap'), false);
  assert.equal(easeValue(0, 'hold'), 0);
  assert.equal(easeValue(0.9999, 'hold'), 0);
  assert.equal(easeValue(1, 'hold'), 1);
  assert.equal(bezierSpeed('hold', 0.5), 0);

  // All named presets land at 0 and 1
  for (const name of Object.keys(CAMERA_BEZIER_PRESETS)) {
    near(easeValue(0, name), 0);
    near(easeValue(1, name), 1);
  }
  assert.ok(easeValue(0.2, 'anticipate') < 0, 'anticipate dips below 0');
  assert.ok(easeValue(0.8, 'overshoot') > 1, 'overshoot exceeds 1');
  assert.ok(easeValue(0.3, 'slowIn') < easeValue(0.3, 'easeIn'), 'slowIn starts slower than easeIn');
  assert.ok(easeValue(0.7, 'slowOut') > easeValue(0.7, 'easeOut'), 'slowOut arrives earlier than easeOut');
  assert.ok(bezierSpeed('snap', 0.5) > 5, `snap mid-speed is whip fast (${bezierSpeed('snap', 0.5)})`);
  near(bezierSpeed('linear', 0.4), 1);
  near(bezierSpeed('ease-in', 0.5), 1);
  near(bezierSpeed('ease-in-out', 0.5), 1.5);

  // Custom 4-tuple & normalizeEase clamping
  assert.deepEqual(normalizeEase([0.85, 0, 0.15, 1]), [0.85, 0, 0.15, 1]);
  assert.deepEqual(normalizeEase([-1, -10, 2, 10]), [0, -4, 1, 5]);
  assert.equal(normalizeEase('bogus'), undefined);
  near(easeValue(0.5, [0.85, 0, 0.15, 1]), easeValue(0.5, 'snap'), 1e-12);

  // Exact de Casteljau splitEase preserves curve value everywhere, removeEasePoint restores 2-point curve
  const split = splitEase('easeInOut', 0.35);
  assert.equal(split.length, 3);
  near(split[1].x, 0.35, 1e-9);
  for (let t = 0; t <= 1; t += 0.05) {
    near(easeValue(t, split), easeValue(t, 'easeInOut'), 1e-9);
  }
  const removed = removeEasePoint(split, 1);
  assert.equal(removed.length, 2);
  assert.equal(removeEasePoint(split, 0).length, 3, 'cannot remove start endpoint');
  assert.equal(removeEasePoint(split, 2).length, 3, 'cannot remove end endpoint');
});

test('fovToLens, lensToFov, and dollyZoomFov maintain exact full-frame optics', () => {
  near(lensToFov(fovToLens(50)), 50, 1e-10);
  near(fovToLens(lensToFov(35)), 35, 1e-10);
  near(fovToLens(lensToFov(85, 24), 24), 85, 1e-10);

  // Width-locked dolly zoom: distNow * tan(fovNow/2) === dist0 * tan(fov0/2)
  const fov0 = 40;
  const dist0 = 10;
  const distNow = 5;
  const fovNow = dollyZoomFov(fov0, dist0, distNow);
  assert.ok(fovNow > fov0, 'dollying closer widens FOV to lock subject height');
  const h0 = dist0 * Math.tan((fov0 * Math.PI) / 360);
  const hNow = distNow * Math.tan((fovNow * Math.PI) / 360);
  near(h0, hNow, 1e-10);
  near(dollyZoomFov(50, 8, 8), 50, 1e-10);
});

test('speed-ramp curves remapTime and unmapTime are exact inverses and drive cameraAt', () => {
  assert.equal(normalizeSpeedCurve('normal'), undefined);
  assert.equal(normalizeSpeedCurve([0, 0, 1, 1]), undefined);
  assert.equal(normalizeSpeedCurve('whip-mid'), 'whip-mid');
  assert.equal(normalizeSpeedCurve('invalid'), undefined);

  const dur = 6;
  for (const preset of ['normal', 'ramp-in', 'ramp-out', 'whip-mid', 'slow-mo-mid']) {
    near(remapTime(preset, 0, dur), 0);
    near(remapTime(preset, dur, dur), dur);
    for (let s = 0.25; s < dur; s += 0.5) {
      const mapped = remapTime(preset, s, dur);
      const unmapped = unmapTime(preset, mapped, dur);
      near(unmapped, s, 1e-8);
    }
  }
  // slow-mo-mid runs slower than 1x near midpoint, whip-mid runs faster than 1x near midpoint
  const slowDelta = remapTime('slow-mo-mid', 3.1, dur) - remapTime('slow-mo-mid', 2.9, dur);
  const whipDelta = remapTime('whip-mid', 3.1, dur) - remapTime('whip-mid', 2.9, dur);
  assert.ok(slowDelta < 0.08, `slow-mo-mid compresses middle progress (${slowDelta})`);
  assert.ok(whipDelta > 0.6, `whip-mid accelerates middle progress (${whipDelta})`);

  const shot = {
    duration: 4,
    speedCurve: 'ramp-in',
    cameraKeys: [
      { time: 0, position: [0, 2, 10], target: [0, 1, 0] },
      { time: 4, position: [4, 2, 10], target: [0, 1, 0] },
    ],
  };
  const camMid = cameraAt(null, shot, 2, []);
  const expectedX = remapTime('ramp-in', 2, 4);
  near(camMid.position[0], expectedX, 1e-9);
});

test('cut-aware Centripetal Catmull-Rom bends smoothly across normal keys and breaks cleanly across hold cuts', () => {
  const baseKeys = [
    { time: 0, position: [0, 2, 0], target: [0, 1, 0] },
    { time: 1, position: [0, 2, 4], target: [0, 1, 0] },
    { time: 2, position: [4, 2, 4], target: [0, 1, 0] },
    { time: 3, position: [4, 2, 8], target: [0, 1, 0] },
  ];
  const smoothMid = cameraAt(null, { duration: 3, cameraPathMode: 'smooth', cameraKeys: baseKeys }, 1.5, []);
  // Straight midpoint between [0,2,4] and [4,2,4] is [2,2,4]; smooth Catmull-Rom curves slightly away from z=4 (Wait: symmetric S-curve crosses [2,2,4] at 0.5, check 1.25!)
  const smoothQ = cameraAt(null, { duration: 3, cameraPathMode: 'smooth', cameraKeys: baseKeys }, 1.25, []);
  assert.ok(Math.abs(smoothQ.position[2] - 4) > 0.05, `smooth spline arcs off straight line (z=${smoothQ.position[2]})`);

  // Now put a 'hold' cut on key 1 (k0 -> k1 is a hard cut) AND key 3 (k2 -> k3 is a hard cut):
  // Segment k1 -> k2 is isolated between cuts, so Catmull-Rom MUST break tangents and stay straight!
  const cutKeys = [
    { time: 0, position: [0, 2, 0], target: [0, 1, 0] },
    { time: 1, position: [0, 2, 4], target: [0, 1, 0], ease: 'hold' },
    { time: 2, position: [4, 2, 4], target: [0, 1, 0], ease: 'linear', path: 'smooth' },
    { time: 3, position: [4, 2, 8], target: [0, 1, 0], ease: 'hold' },
  ];
  // Before cut at t=0.9: holds key 0
  nearVec(cameraAt(null, { duration: 3, cameraKeys: cutKeys }, 0.9, []).position, [0, 2, 0]);
  // Right at cut t=1.0: snaps to key 1
  nearVec(cameraAt(null, { duration: 3, cameraKeys: cutKeys }, 1.0, []).position, [0, 2, 4]);
  // Inside segment k1->k2 at t=1.25: exact straight line [1, 2, 4] because cuts broke both tangents!
  nearVec(cameraAt(null, { duration: 3, cameraKeys: cutKeys }, 1.25, []).position, [1, 2, 4], 1e-9);
  assert.equal(smoothMid.roll, 0);
});

test('explicit orbit, turn, dollyZoom segment paths and camera roll evaluate accurately', () => {
  assert.deepEqual(normalizeCameraPath('orbit'), { type: 'orbit' });
  assert.deepEqual(normalizeCameraPath({ type: 'orbit', sweepDeg: 180, rise: 2, center: [0, 1, 0] }), {
    type: 'orbit', sweepDeg: 180, rise: 2, center: [0, 1, 0],
  });
  assert.deepEqual(normalizeCameraPath('turn'), { type: 'turn' });
  assert.deepEqual(normalizeCameraPath('dollyZoom'), { type: 'dollyZoom' });
  assert.equal(normalizeCameraPath('spiral'), undefined);

  // 180° orbit around [0, 1, 0] starting at [0, 2, 10] (radius 10, angle 0) -> midpoint is [10, 3, 0] (radius 10, angle 90°)
  const orbitShot = {
    duration: 4,
    cameraKeys: [
      { time: 0, position: [0, 2, 10], target: [0, 1, 0], roll: 0 },
      { time: 4, position: [0, 4, -10], target: [0, 1, 0], roll: 15, path: { type: 'orbit', sweepDeg: 180, rise: 2 } },
    ],
  };
  const orbitMid = cameraAt(null, orbitShot, 2, []);
  nearVec(orbitMid.position, [10, 3, 0], 1e-6);
  near(orbitMid.roll, 7.5, 1e-9);

  // Turn path: fixed camera at [0, 2, 0] panning 90° from [0, 2, 10] to [10, 2, 0] keeps look distance = 10
  const turnShot = {
    duration: 2,
    cameraKeys: [
      { time: 0, position: [0, 2, 0], target: [0, 2, 10] },
      { time: 2, position: [0, 2, 0], target: [10, 2, 0], path: { type: 'turn' } },
    ],
  };
  const turnMid = cameraAt(null, turnShot, 1, []);
  nearVec(turnMid.position, [0, 2, 0]);
  near(Math.hypot(turnMid.target[0], turnMid.target[1] - 2, turnMid.target[2]), 10, 1e-9);
  near(turnMid.target[0], 10 * Math.SQRT1_2, 1e-9);
  near(turnMid.target[2], 10 * Math.SQRT1_2, 1e-9);

  // Dolly zoom path: moves from z=10 to z=5 looking at origin -> FOV automatically locks subject height
  const dzShot = {
    duration: 2,
    cameraKeys: [
      { time: 0, position: [0, 1, 10], target: [0, 1, 0], fov: 40 },
      { time: 2, position: [0, 1, 5], target: [0, 1, 0], path: { type: 'dollyZoom' } },
    ],
  };
  const dzMid = cameraAt(null, dzShot, 1, []);
  nearVec(dzMid.position, [0, 1, 7.5]);
  near(dzMid.fov, dollyZoomFov(40, 10, 7.5), 1e-9);

  // Shot & baseCamera roll fallback
  near(cameraAt({ position: [0, 2, 8], target: [0, 1, 0], fov: 50, roll: -12 }, { duration: 4 }, 1, []).roll, -12);
  near(cameraAt({ position: [0, 2, 8], target: [0, 1, 0], fov: 50, roll: -12 }, { duration: 4, cameraRoll: 22 }, 1, []).roll, 22);
});

test('rhythmic segment shudder pulses in [from, to] and is strictly zero at segment boundaries', () => {
  assert.equal(normalizeCameraShudder({ mode: 'invalid' }), undefined);
  const sh = normalizeCameraShudder({ mode: 'jerk', beats: 4, amp: 0.5, envelope: 'fade', from: 0.2, to: 0.8 });
  assert.deepEqual(sh, { mode: 'jerk', beats: 4, amp: 0.5, envelope: 'fade', from: 0.2, to: 0.8 });

  // Endpoints & outside [from, to] are strictly zero
  for (const u of [0, 0.1, 0.2, 0.8, 0.9, 1]) {
    const out = cameraShudderOffset(sh, u, [0, 0, -1], [1, 0, 0], [0, 1, 0]);
    assert.deepEqual(out, { position: [0, 0, 0], target: [0, 0, 0], roll: 0 });
  }
  // Inside [from, to] at a beat peak: jerk pulls back along -forward (+Z)
  const peak = cameraShudderOffset(sh, 0.2 + 0.6 * (0.25 / 4), [0, 0, -1], [1, 0, 0], [0, 1, 0]);
  assert.ok(peak.position[2] > 0.1, `jerk pulls camera backward along +Z (${peak.position[2]})`);
  assert.deepEqual(peak.target, [0, 0, 0]);

  // Wobble adds lateral sway & subtle roll; stutter pulses
  const wob = cameraShudderOffset({ mode: 'wobble', beats: 2, amp: 0.4, envelope: 'even', from: 0, to: 1 }, 0.125);
  assert.ok(Math.abs(wob.position[0]) > 0.1 && Math.abs(wob.roll) > 0.5);
  const stut = cameraShudderOffset({ mode: 'stutter', beats: 4, amp: 0.4, envelope: 'build', from: 0, to: 1 }, 0.52);
  assert.ok(Math.hypot(...stut.position) > 0.01);

  // Integrated in cameraAt: exact keyframe landings at t=0 and t=4
  const shot = {
    duration: 4,
    cameraKeys: [
      { time: 0, position: [0, 2, 10], target: [0, 1, 0] },
      { time: 4, position: [0, 2, 6], target: [0, 1, 0], shudder: { mode: 'jerk', beats: 4, amp: 0.5, envelope: 'even', from: 0, to: 1 } },
    ],
  };
  nearVec(cameraAt(null, shot, 0, []).position, [0, 2, 10]);
  nearVec(cameraAt(null, shot, 4, []).position, [0, 2, 6]);
});

test('segmentEase preserves legacy middle-key ease inheritance without leaking hold cuts', () => {
  // Legacy regression (#36): ease on middle key 1 inherits into segment 2 (k1->k2) when k2 omits ease
  const legacyShot = {
    duration: 3,
    cameraKeys: [
      { time: 0, position: [0, 2, 8], target: [0, 1, 0] },
      { time: 1, position: [2, 2, 6], target: [0, 1, 0], ease: 'ease-in' },
      { time: 2, position: [4, 3, 4], target: [0, 1, 0] },
      { time: 3, position: [6, 3, 2], target: [0, 1, 0] },
    ],
  };
  nearVec(cameraAt(null, legacyShot, 1.5, []).position, [2.5, 2.25, 5.5], 1e-9);
  nearVec(cameraAt(null, legacyShot, 2.5, []).position, [5, 3, 3], 1e-9);

  // New 'hold' cut on key 1 must NOT leak into segment 2 when key 2 omits ease
  const holdShot = {
    duration: 3,
    cameraKeys: [
      { time: 0, position: [0, 2, 8], target: [0, 1, 0] },
      { time: 1, position: [2, 2, 6], target: [0, 1, 0], ease: 'hold' },
      { time: 2, position: [4, 3, 4], target: [0, 1, 0] },
    ],
  };
  nearVec(cameraAt(null, holdShot, 0.5, []).position, [0, 2, 8], 1e-9);
  nearVec(cameraAt(null, holdShot, 1.5, []).position, [3, 2.5, 5], 1e-9);
});
