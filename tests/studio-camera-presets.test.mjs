import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMERA_FRAMING_PRESETS,
  CAMERA_MOVE_PRESETS,
  buildCameraMoveKeys,
  cameraFramingSvgString,
  cameraMoveSvgString,
  computeCameraPresetPose,
} from '../src/studio-camera-presets.mjs';
import { normalizeCameraKeys } from '../src/camera-motion.mjs';

test('CAMERA_MOVE_PRESETS exposes all 10 animated camera-move presets with metadata and crisp 16:9 SVGs', () => {
  assert.equal(CAMERA_FRAMING_PRESETS.length, 5);
  assert.equal(CAMERA_MOVE_PRESETS.length, 10);
  assert.deepEqual(
    CAMERA_MOVE_PRESETS.map((p) => p.id),
    ['pan', 'tilt', 'orbit', 'push-in', 'truck', 'crane', 'pedestal', 'zoom', 'dolly-zoom', 'dutch'],
  );

  const svgs = new Set();
  for (const preset of CAMERA_MOVE_PRESETS) {
    assert.ok(preset.label && preset.subtitle, `${preset.id} has label and subtitle`);
    assert.ok(preset.defaultEase, `${preset.id} has defaultEase`);
    assert.ok(preset.defaultPath, `${preset.id} has defaultPath`);
    const svg = cameraMoveSvgString(preset.id);
    assert.match(svg, /^<svg\b[^>]*viewBox="0 0 64 36"/);
    svgs.add(svg);
  }
  assert.equal(svgs.size, 10, 'all 10 move presets have distinct SVG motion icons');
  assert.match(cameraFramingSvgString('wide'), /^<svg\b[^>]*viewBox="0 0 64 36"/);
});

test('buildCameraMoveKeys generates 2 valid, bounded, normalizeCameraKeys-compatible keyframes for all 10 moves', () => {
  const basePose = { position: [0, 1.8, 6], target: [0, 1.2, 0], fov: 45, roll: 0 };
  const actors = [[0, 0, 0]];
  const duration = 4;

  for (const preset of CAMERA_MOVE_PRESETS) {
    const keys = buildCameraMoveKeys(preset.id, basePose, duration, actors);
    assert.equal(keys.length, 2, `${preset.id} returns 2 keyframes`);
    const [k0, k1] = keys;
    assert.equal(k0.time, 0);
    assert.equal(k1.time, duration);
    for (const k of keys) {
      assert.equal(k.position.length, 3);
      assert.equal(k.target.length, 3);
      assert.ok(k.position.every((n) => Number.isFinite(n) && Math.abs(n) <= 500), `${preset.id} position bounded`);
      assert.ok(k.target.every((n) => Number.isFinite(n) && Math.abs(n) <= 500), `${preset.id} target bounded`);
      assert.ok(k.fov >= 10 && k.fov <= 110, `${preset.id} fov bounded`);
      if (k.roll !== undefined) {
        assert.ok(k.roll >= -180 && k.roll <= 180, `${preset.id} roll bounded`);
      }
      const dist = Math.hypot(
        k.position[0] - k.target[0],
        k.position[1] - k.target[1],
        k.position[2] - k.target[2],
      );
      assert.ok(dist > 0.25, `${preset.id} camera separated from target`);
    }

    const normalized = normalizeCameraKeys(keys, duration);
    assert.equal(normalized.length, 2, `${preset.id} survives normalizeCameraKeys intact`);
    assert.equal(normalized[0].time, 0);
    assert.equal(normalized[1].time, duration);
  }
});

test('move presets encode exact cinematic geometry: dolly-zoom FOV shift, dutch roll, orbit metadata, turn pan/tilt, push-in/truck/crane/pedestal/zoom', () => {
  const base = { position: [0, 1.8, 6], target: [0, 1.2, 0], fov: 45 };
  const actors = [[0, 0, 0]];

  // Pan & Tilt: camera stays fixed, target turns, path.type === 'turn'
  const [pan0, pan1] = buildCameraMoveKeys('pan', base, 4, actors);
  assert.deepEqual(pan0.position, pan1.position);
  assert.notDeepEqual(pan0.target, pan1.target);
  assert.deepEqual(pan1.path, { type: 'turn' });

  const [tilt0, tilt1] = buildCameraMoveKeys('tilt', base, 4, actors);
  assert.deepEqual(tilt0.position, tilt1.position);
  assert.ok(tilt1.target[1] > tilt0.target[1], 'tilt pitches target upward');
  assert.deepEqual(tilt1.path, { type: 'turn' });

  // Orbit: carries orbit path metadata (sweepDeg, rise, center) and arcs position around center
  const [orb0, orb1] = buildCameraMoveKeys('orbit', base, 5, actors, { sweepDeg: 90, rise: 0.75 });
  assert.equal(orb1.path.type, 'orbit');
  assert.equal(orb1.path.sweepDeg, 90);
  assert.equal(orb1.path.rise, 0.75);
  assert.equal(orb1.path.center.length, 3);
  assert.ok(orb1.position[1] > orb0.position[1], 'orbit applies rise');
  assert.ok(Math.abs(orb1.position[0] - orb0.position[0]) > 2, 'orbit swings camera laterally');

  // Push-in: camera moves closer to target while target stays fixed
  const [push0, push1] = buildCameraMoveKeys('push-in', base, 3, actors);
  const d0 = Math.hypot(push0.position[0] - push0.target[0], push0.position[1] - push0.target[1], push0.position[2] - push0.target[2]);
  const d1 = Math.hypot(push1.position[0] - push1.target[0], push1.position[1] - push1.target[1], push1.position[2] - push1.target[2]);
  assert.ok(d1 < d0 && d1 >= 0.8, 'push-in moves closer while keeping safe subject clearance');
  assert.deepEqual(push0.target, push1.target);

  // Truck & Pedestal: translate both position and target equally
  const [tr0, tr1] = buildCameraMoveKeys('truck', base, 4, actors);
  assert.ok(tr1.position[0] > tr0.position[0] && tr1.target[0] > tr0.target[0]);
  assert.ok(Math.abs((tr1.position[0] - tr0.position[0]) - (tr1.target[0] - tr0.target[0])) < 0.02);

  const [ped0, ped1] = buildCameraMoveKeys('pedestal', base, 4, actors);
  assert.ok(ped1.position[1] > ped0.position[1] && ped1.target[1] > ped0.target[1]);
  assert.ok(Math.abs((ped1.position[1] - ped0.position[1]) - (ped1.target[1] - ped0.target[1])) < 0.02);

  // Crane: smooth path rising upward while keeping target anchored
  const [cr0, cr1] = buildCameraMoveKeys('crane', base, 4, actors);
  assert.equal(cr1.path, 'smooth');
  assert.ok(cr1.position[1] > cr0.position[1] + 1);
  assert.deepEqual(cr0.target, cr1.target);

  // Zoom: position & target static, FOV tightens
  const [zm0, zm1] = buildCameraMoveKeys('zoom', base, 4, actors);
  assert.deepEqual(zm0.position, zm1.position);
  assert.deepEqual(zm0.target, zm1.target);
  assert.ok(zm1.fov < zm0.fov - 10, 'zoom narrows FOV significantly');

  // Dolly-zoom: width-locked FOV shift matching distance change + dollyZoom path
  const [dz0, dz1] = buildCameraMoveKeys('dolly-zoom', base, 4, actors);
  assert.deepEqual(dz1.path, { type: 'dollyZoom' });
  const dzDist0 = Math.hypot(dz0.position[0] - dz0.target[0], dz0.position[1] - dz0.target[1], dz0.position[2] - dz0.target[2]);
  const dzDist1 = Math.hypot(dz1.position[0] - dz1.target[0], dz1.position[1] - dz1.target[1], dz1.position[2] - dz1.target[2]);
  assert.ok(dzDist1 < dzDist0, 'dolly-zoom pushes closer from standard FOV');
  assert.ok(dz1.fov > dz0.fov + 15, 'dolly-zoom widens FOV to preserve subject framing');
  const width0 = dzDist0 * Math.tan((dz0.fov * Math.PI) / 360);
  const width1 = dzDist1 * Math.tan((dz1.fov * Math.PI) / 360);
  assert.ok(Math.abs(width1 - width0) / width0 < 0.02, 'dolly-zoom maintains subject apparent size');

  // Dutch tilt: non-zero roll on end keyframe
  const [du0, du1] = buildCameraMoveKeys('dutch', base, 4, actors);
  assert.equal(du0.roll ?? 0, 0);
  assert.equal(du1.roll, 18);
});

test('buildCameraMoveKeys degrades gracefully on missing pose, extreme coordinates, and wide/tight FOVs', () => {
  const [s0, s1] = buildCameraMoveKeys('push-in', null, 3, []);
  assert.equal(s0.time, 0);
  assert.equal(s1.time, 3);
  assert.ok(s0.position.every(Number.isFinite));

  const [ext0, ext1] = buildCameraMoveKeys('truck', { position: [999, 999, 999], target: [999, 999, 999], fov: 200 }, 2, []);
  assert.ok(ext0.position.every((n) => Math.abs(n) <= 500));
  assert.ok(ext1.position.every((n) => Math.abs(n) <= 500));
  assert.ok(ext0.fov <= 110 && ext1.fov <= 110);

  // Already tight telephoto zoom widens instead of clamping flat
  const [tz0, tz1] = buildCameraMoveKeys('zoom', { position: [0, 1.5, 4], target: [0, 1.4, 0], fov: 15 }, 3, []);
  assert.ok(tz1.fov > tz0.fov + 5);

  // Wide FOV dolly-zoom pulls back and narrows FOV cleanly
  const [wdz0, wdz1] = buildCameraMoveKeys('dolly-zoom', { position: [0, 1.8, 5], target: [0, 1.2, 0], fov: 80 }, 3, []);
  assert.ok(wdz1.fov < wdz0.fov - 10);

  // Static preset pose still works identically
  const wide = computeCameraPresetPose('wide', [[0, 0, 0]]);
  assert.equal(wide.id, 'wide');
});
