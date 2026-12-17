import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  MOVEMENT_KEY_CODES,
  ORIENTATION_DIRECTIONS,
  clampFlyDeltaSeconds,
  computeArrowPan,
  computeDepthRange,
  computeFlyStep,
  computeFramePose,
  computeLookRotation,
  computeMetricInvZDepthSrgb,
  computeZoomScale,
  floorPlaneHeight,
  formatCameraTelemetry,
  isDirectionalMovementCode,
  layoutProjectedLabels,
  linearToSrgb,
  projectLabelToViewport,
  propPatchFromObject,
  shouldAutoFrameScene,
} from '../src/viewport-controls.mjs';
import { changeSceneProp } from '../electron/scene-commands.mjs';

const root = resolve(import.meta.dirname, '..');

test('propPatchFromObject converts Three.js transforms to clamped/snapped Studio prop patches compatible with changeSceneProp', () => {
  const translated = propPatchFromObject({
    mode: 'translate',
    position: [3.14159, 18.0004, -0],
    snap: false,
  });
  assert.deepEqual(translated, { x: 3.142, y: 0, elevation: 18 });
  assert.equal(Object.is(translated.y, -0), false);

  const snappedTranslate = propPatchFromObject({
    mode: 'translate',
    position: [1.38, 2.61, -4.12],
    snap: true,
    gridSnap: 0.25,
  });
  assert.deepEqual(snappedTranslate, { x: 1.5, y: 4, elevation: 2.5 });

  const clampedTranslate = propPatchFromObject({
    mode: 'translate',
    position: [250, -180, -300],
    snap: true,
    gridSnap: 0.3,
  });
  assert.deepEqual(clampedTranslate, { x: 100, y: 100, elevation: -100 });

  const rotated = propPatchFromObject({
    mode: 'rotate',
    rotationDeg: [7.4, 44.8, -500],
    snap: true,
  });
  assert.deepEqual(rotated, { rotation: [0, 45, -360] });

  const scaled = propPatchFromObject({
    mode: 'scale',
    scale: [-2, 0.001, 25],
    snap: false,
  });
  assert.deepEqual(scaled, { scale: [0.01, 0.01, 20] });

  const snappedScale = propPatchFromObject({
    mode: 'scale',
    scale: [1.24, 0, 2.76],
    snap: true,
  });
  assert.deepEqual(snappedScale, { scale: [1.2, 0.01, 2.8] });

  assert.equal(propPatchFromObject({ mode: 'select', position: [1, 2, 3] }), null);

  // Verify patches apply cleanly via changeSceneProp without throwing
  const basePlan = {
    shots: [{ id: 's1', approval: 'approved' }],
    props: [{ id: 'p1', kind: 'box', name: 'Deck', x: 0, y: 0, elevation: 0 }],
  };
  const next = changeSceneProp(
    changeSceneProp(
      changeSceneProp(basePlan, 0, translated),
      0,
      rotated
    ),
    0,
    scaled
  );
  assert.equal(next.props[0].elevation, 18);
  assert.deepEqual(next.props[0].rotation, [0, 45, -360]);
  assert.deepEqual(next.props[0].scale, [0.01, 0.01, 20]);
});

test('computeFramePose frames elevated bounds and adapts distance to FOV and aspect', () => {
  const pose = computeFramePose({
    center: [0, 18, 0],
    radius: 6.5,
    direction: ORIENTATION_DIRECTIONS.perspective,
    fovDeg: 45,
    aspect: 16 / 9,
  });
  assert.deepEqual(pose.target, [0, 18, 0]);
  assert.ok(pose.position[1] > 18);
  assert.ok(pose.distance > 18);

  const narrow = computeFramePose({
    center: [0, 18, 0],
    radius: 6.5,
    direction: [0, 0, 1],
    fovDeg: 45,
    aspect: 0.75,
  });
  assert.ok(narrow.distance > pose.distance, 'narrower aspect pulls camera farther back so width still fits');

  const degenerate = computeFramePose({
    center: [2, 3, 4],
    radius: 0,
    direction: [0, 0, 0],
  });
  assert.deepEqual(degenerate.target, [2, 3, 4]);
  assert.ok(degenerate.distance >= 1.2);
});

test('shouldAutoFrameScene detects elevated or offset geometry and ignores hidden/grounded props', () => {
  assert.equal(shouldAutoFrameScene([], null), false);
  assert.equal(shouldAutoFrameScene([{ kind: 'box', x: 2, y: -1, elevation: 0 }], null), false);
  assert.equal(shouldAutoFrameScene([{ kind: 'box', x: 0, y: 0, elevation: 18, hidden: true }], null), false);

  assert.equal(shouldAutoFrameScene([{ kind: 'box', x: 0, y: 0, elevation: 18 }], null), true);
  assert.equal(shouldAutoFrameScene([{ kind: 'box', x: 15, y: 12, elevation: 0 }], null), true);
  assert.equal(
    shouldAutoFrameScene([], { min: { x: -2, y: 18, z: -1 }, max: { x: 2, y: 19.8, z: 1 } }),
    true
  );
  assert.equal(
    shouldAutoFrameScene([], { min: [-0.7, 0, -0.3], max: [0.7, 1.8, 0.3] }),
    false
  );
});

test('computeArrowPan pans horizontally on Arrow keys and elevates vertically on Shift+ArrowUp/Down', () => {
  const cam = [0, 5, 10];
  const tgt = [0, 5, 0];

  const right = computeArrowPan({ key: 'ArrowRight', shiftKey: false, cameraPosition: cam, target: tgt, step: 1 });
  assert.deepEqual(right.delta, [1, 0, 0]);
  assert.deepEqual(right.position, [1, 5, 10]);
  assert.deepEqual(right.target, [1, 5, 0]);

  const forward = computeArrowPan({ key: 'ArrowUp', shiftKey: false, cameraPosition: cam, target: tgt, step: 1 });
  assert.deepEqual(forward.delta, [0, 0, -1]);

  const elevateUp = computeArrowPan({ key: 'ArrowUp', shiftKey: true, cameraPosition: cam, target: tgt, step: 1.5 });
  assert.deepEqual(elevateUp.delta, [0, 1.5, 0]);
  assert.deepEqual(elevateUp.position, [0, 6.5, 10]);
  assert.deepEqual(elevateUp.target, [0, 6.5, 0]);

  const elevateDown = computeArrowPan({ key: 'ArrowDown', shiftKey: true, cameraPosition: cam, target: tgt, step: 1.5 });
  assert.deepEqual(elevateDown.delta, [0, -1.5, 0]);

  // Top-down camera (vertical forward) still pans cleanly along -Z / +X
  const topLeft = computeArrowPan({ key: 'ArrowLeft', shiftKey: false, cameraPosition: [0, 20, 0], target: [0, 0, 0], step: 2 });
  assert.deepEqual(topLeft.delta, [-2, 0, 0]);

  assert.equal(computeArrowPan({ key: 'Space', cameraPosition: cam, target: tgt }), null);
});

test('computeZoomScale and floorPlaneHeight return safe bounded factors and heights', () => {
  const zin = computeZoomScale('in');
  const zout = computeZoomScale('out');
  const zfine = computeZoomScale('in', { fine: true });
  assert.ok(zin > 0 && zin < 1);
  assert.ok(zout > 1);
  assert.ok(Math.abs(zin * zout - 1) < 1e-4);
  assert.ok(Math.abs(1 - zfine) < Math.abs(1 - zin));

  assert.equal(floorPlaneHeight(null), 0);
  assert.equal(floorPlaneHeight({ elevation: 18 }), 18);
  assert.equal(floorPlaneHeight({ elevation: 250 }), 100);
  assert.equal(floorPlaneHeight({ elevation: -250 }), -100);
});

test('SceneViewport3D and CSS uphold TransformControls, OrbitControls, perf, selection, and theme invariants', () => {
  const vpSrc = readFileSync(join(root, 'src', 'SceneViewport3D.jsx'), 'utf8');
  const stylesCss = readFileSync(join(root, 'src', 'styles.css'), 'utf8');
  const themeCss = readFileSync(join(root, 'src', 'studio-theme.css'), 'utf8');

  // Three.js r187 TransformControls helper pattern
  assert.match(vpSrc, /transformControls\.getHelper\(\)/);
  assert.match(vpSrc, /scene\.add\(gizmoHelper\)/);
  assert.doesNotMatch(vpSrc, /scene\.add\(transformControls\)/);

  // OrbitControls + perf + focus invariants
  assert.match(vpSrc, /controls\.zoomToCursor\s*=\s*true/);
  assert.match(vpSrc, /let inRender\s*=\s*false/);
  assert.match(vpSrc, /if\s*\(!inRender\)\s*scheduleRender\(\)/);
  assert.match(vpSrc, /el\.focus\(\{\s*preventScroll:\s*true\s*\}\)/);

  // Exact controls and labels
  for (const marker of [
    'aria-label="Transform tool"',
    'aria-label="Snap transform"',
    'Hide selected object',
    'Show selected object',
    'aria-label="Delete selected object"',
    'aria-label="Reset editor view"',
    'aria-label="World axes"',
    'Match camera',
  ]) {
    assert.ok(vpSrc.includes(marker), `SceneViewport3D must include "${marker}"`);
  }

  // Recovery banner CSS in both stylesheets & zero background: on select in studio-theme.css
  assert.match(stylesCss, /\.ss-recovery-banner/);
  assert.match(themeCss, /\.ss-recovery-banner/);
  assert.match(themeCss, /\.app\.film-ui\s*\{[^}]*--st-bg:\s*#0b0c10\s*;/);

  // Dirty-flag shadows (no unconditional needsUpdate = true every render frame)
  assert.match(vpSrc, /shadowsDirtyRef/);
  assert.match(vpSrc, /markShadowsDirty/);
  assert.doesNotMatch(vpSrc, /renderer\.shadowMap\.needsUpdate\s*=\s*true;\s*\n\s*if\s*\(!at\?\.clean/);

  // Metric 1/z IEC 61966-2-1 sRGB depth shader + NoToneMapping + World/Local + StageFlow HUD markers
  assert.match(vpSrc, /0\.0031308/);
  assert.match(vpSrc, /NoToneMapping/);
  assert.match(vpSrc, /transformControls\.setSpace/);
  for (const cls of ['ss-hud-shot', 'ss-hud-orient', 'ss-hud-telemetry', 'ss-hud-mode-pill', 'ss-hud-gizmo-pill', 'ss-hud-labels-layer', 'ss-3d-label', '3D + Final']) {
    assert.ok(vpSrc.includes(cls), `SceneViewport3D must include "${cls}"`);
  }
});

test('computeDepthRange and metric 1/z IEC 61966-2-1 sRGB curve produce valid ranges and monotonic encoded depth', () => {
  const fb = computeDepthRange({ boundsMin: null, boundsMax: null });
  assert.deepEqual(fb, { near: 3.5, far: 40.0, isFallback: true });

  const behind = computeDepthRange({
    cameraPosition: [0, 2, 10],
    cameraTarget: [0, 2, 0],
    boundsMin: [-1, 0, 12],
    boundsMax: [1, 2, 15],
  });
  assert.equal(behind.isFallback, true);
  assert.equal(behind.near, 3.5);
  assert.equal(behind.far, 40.0);

  const explicit = computeDepthRange({ depthRange: [2, 25] });
  assert.deepEqual(explicit, { near: 2, far: 25, isFallback: false });

  const auto = computeDepthRange({
    cameraPosition: [0, 2, 10],
    cameraTarget: [0, 2, 0],
    boundsMin: [-2, 0, -4],
    boundsMax: [2, 4, 4],
  });
  assert.equal(auto.isFallback, false);
  assert.ok(auto.near > 0.25 && auto.near < 6.0);
  assert.ok(auto.far > 14.0);

  // IEC 61966-2-1 sRGB curve boundaries and midpoint
  assert.equal(linearToSrgb(0), 0);
  assert.ok(Math.abs(linearToSrgb(1) - 1) < 1e-6);
  assert.ok(Math.abs(linearToSrgb(0.002) - 0.002 * 12.92) < 1e-8);
  assert.ok(Math.abs(linearToSrgb(0.5) - 0.7353569) < 1e-4);

  const atNear = computeMetricInvZDepthSrgb(3.5, 3.5, 40);
  const atMid = computeMetricInvZDepthSrgb(7.0, 3.5, 40);
  const atFar = computeMetricInvZDepthSrgb(40, 3.5, 40);
  assert.ok(Math.abs(atNear - 1) < 1e-6);
  assert.equal(atFar, 0);
  assert.ok(atMid > atFar && atMid < atNear);
});

test('computeFlyStep, isDirectionalMovementCode, and computeLookRotation implement clamped dt fly and mouselook', () => {
  assert.ok(MOVEMENT_KEY_CODES.includes('KeyW'));
  assert.equal(isDirectionalMovementCode('KeyW', false), true);
  assert.equal(isDirectionalMovementCode('KeyQ', false), false);
  assert.equal(isDirectionalMovementCode('KeyQ', true), true);
  assert.equal(isDirectionalMovementCode('ShiftLeft', true), false);

  assert.equal(clampFlyDeltaSeconds(0), 0.001);
  assert.equal(clampFlyDeltaSeconds(500), 0.05);
  assert.equal(clampFlyDeltaSeconds(20), 0.02);

  const forward = computeFlyStep({
    keys: ['KeyW'],
    dt: 0.02,
    cameraPosition: [0, 2, 10],
    target: [0, 2, 0],
    baseSpeed: 10,
  });
  assert.equal(forward.moved, true);
  assert.deepEqual(forward.delta, [0, 0, -0.2]);
  assert.deepEqual(forward.position, [0, 2, 9.8]);
  assert.deepEqual(forward.target, [0, 2, -0.2]);

  // Clamped dt protects against huge tab-resume spikes
  const clampedSpike = computeFlyStep({
    keys: ['KeyW'],
    dt: 5.0,
    cameraPosition: [0, 2, 10],
    target: [0, 2, 0],
    baseSpeed: 10,
  });
  assert.deepEqual(clampedSpike.delta, [0, 0, -0.5]);

  // Diagonal movement is normalized and Shift boosts speed
  const diag = computeFlyStep({
    keys: ['KeyW', 'KeyD', 'ShiftLeft'],
    dt: 0.02,
    cameraPosition: [0, 2, 10],
    target: [0, 2, 0],
    baseSpeed: 10,
    boostMultiplier: 2,
  });
  const diagLen = Math.hypot(...diag.delta);
  assert.ok(Math.abs(diagLen - 0.4) < 1e-3, `normalized boosted step is ~0.4 (got ${diagLen})`);

  // Shift + ArrowUp elevates vertically
  const shiftArrow = computeFlyStep({
    keys: ['ArrowUp', 'ShiftLeft'],
    dt: 0.02,
    cameraPosition: [0, 2, 10],
    target: [0, 2, 0],
    baseSpeed: 10,
  });
  assert.deepEqual(shiftArrow.delta, [0, 0.2, 0]);

  // Opposing keys cancel cleanly
  const canceled = computeFlyStep({
    keys: ['KeyW', 'KeyS'],
    dt: 0.02,
    cameraPosition: [0, 2, 10],
    target: [0, 2, 0],
  });
  assert.equal(canceled.moved, false);

  // Mouselook turns right (+X) and up (+Y) and clamps near zenith
  const lookRight = computeLookRotation({ offset: [0, 0, -10], deltaX: 100, deltaY: 0, sensitivity: 0.005 });
  assert.ok(lookRight.offset[0] > 0 && lookRight.offset[2] < 0);
  const lookUpClamp = computeLookRotation({ offset: [0, 0, -10], deltaX: 0, deltaY: -10000, sensitivity: 0.01 });
  assert.ok(lookUpClamp.pitchDeg <= 88 && lookUpClamp.pitchDeg >= 85);
});

test('formatCameraTelemetry and label projection helpers format telemetry and clamp/de-overlap 2D labels', () => {
  const tel = formatCameraTelemetry({
    position: [10.04, 9.0, 14.0],
    target: [10.04, 9.0, 4.0],
    fovDeg: 26.99,
  });
  assert.equal(tel.focalMm, 50);
  assert.equal(tel.yawDeg, 0);
  assert.equal(tel.pitchDeg, 0);
  assert.equal(tel.text, '50mm · YAW 0° · PITCH 0° · [10.0, 9.0, 14.0]');

  // Behind camera is hidden
  assert.equal(projectLabelToViewport({ ndcX: 0, ndcY: 0, ndcZ: 1.2, width: 800, height: 600 }).visible, false);

  // Edge NDC coordinates clamp cleanly inside safe viewport margins
  const clamped = projectLabelToViewport({
    ndcX: -1.08,
    ndcY: 1.08,
    ndcZ: 0.2,
    width: 800,
    height: 600,
    padX: 52,
    padTop: 44,
    padBottom: 44,
  });
  assert.deepEqual(clamped, { visible: true, x: 52, y: 44 });

  // Overlapping projected labels are separated cleanly without leaving viewport bounds
  const laid = layoutProjectedLabels(
    [
      { id: 'cam', text: 'STAGE CAM', kind: 'camera', ndcX: 0, ndcY: 0, ndcZ: 0.5 },
      { id: 'a0', text: 'Surya', kind: 'actor', ndcX: 0, ndcY: 0, ndcZ: 0.5 },
      { id: 'p0', text: 'Crate', kind: 'prop', ndcX: 0, ndcY: 0, ndcZ: 0.5 },
    ],
    800,
    600,
  );
  assert.equal(laid.length, 3);
  const ys = laid.map((l) => l.y);
  assert.equal(new Set(ys).size, 3, 'all three overlapping labels resolve to distinct Y coordinates');
  assert.ok(laid.every((l) => l.y >= 44 && l.y <= 600 - 44));
});
