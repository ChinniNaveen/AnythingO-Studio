import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fovToLens, lensToFov, unmapTime } from '../src/camera-motion.mjs';
import {
  MANNEQUIN_OVERRIDE_CLAUSE,
  MUTED_BLOCKOUT_CLAUSE,
  buildCameraBrief,
  classifyCameraHeight,
  classifyShotSize,
  classifySubjectBearing,
  formatCameraBriefPrompt,
} from '../src/camera-brief.mjs';

test('classifyShotSize maps distance + vertical FOV + actor height across ECU..EWS', () => {
  // 50mm full-frame vertical FOV on 24mm sensor: ~27 deg -> visibleHeight ~= d * 24 / 50 = 0.48 * d
  const fov50mm = 2 * Math.atan(24 / (2 * 50)) * (180 / Math.PI);
  assert.equal(classifyShotSize(0.7, fov50mm, 1.7).code, 'ECU');
  assert.equal(classifyShotSize(1.4, fov50mm, 1.7).code, 'CU');
  assert.equal(classifyShotSize(2.2, fov50mm, 1.7).code, 'MCU');
  assert.equal(classifyShotSize(3.5, fov50mm, 1.7).code, 'MS');
  assert.equal(classifyShotSize(5.2, fov50mm, 1.7).code, 'MLS');
  assert.equal(classifyShotSize(10.0, fov50mm, 1.7).code, 'WS');
  assert.equal(classifyShotSize(25.0, fov50mm, 1.7).code, 'EWS');
});

test('classifySubjectBearing covers all 8 camera sides relative to actor facing', () => {
  // Actor at origin facing +Z (heading = 0): +X is actor's left, -X is actor's right
  const actor = [0, 0, 0];
  assert.equal(classifySubjectBearing([0, 1.5, 5], actor, 0).label, 'front');
  assert.equal(classifySubjectBearing([4, 1.5, 4], actor, 0).label, 'front-left 3/4');
  assert.equal(classifySubjectBearing([5, 1.5, 0], actor, 0).label, 'left profile');
  assert.equal(classifySubjectBearing([4, 1.5, -4], actor, 0).label, 'back-left 3/4');
  assert.equal(classifySubjectBearing([0, 1.5, -5], actor, 0).label, 'back');
  assert.equal(classifySubjectBearing([-4, 1.5, -4], actor, 0).label, 'back-right 3/4');
  assert.equal(classifySubjectBearing([-5, 1.5, 0], actor, 0).label, 'right profile');
  assert.equal(classifySubjectBearing([-4, 1.5, 4], actor, 0).label, 'front-right 3/4');

  // Actor rotated to face +X (heading = pi/2): forward=+X, left=-Z
  assert.equal(classifySubjectBearing([5, 1.5, 0], actor, Math.PI / 2).label, 'front');
  assert.equal(classifySubjectBearing([0, 1.5, -5], actor, Math.PI / 2).label, 'left profile');
  assert.equal(classifySubjectBearing([0, 1.5, 5], actor, Math.PI / 2).label, 'right profile');
  assert.equal(classifySubjectBearing([-5, 1.5, 0], actor, Math.PI / 2).label, 'back');
});

test('classifyCameraHeight covers ground-level..overhead including elevated stages', () => {
  assert.equal(classifyCameraHeight([0, 0.2, 4], [0, 1.2, 0], 0, 1.7).label, 'ground-level');
  assert.equal(classifyCameraHeight([0, 0.65, 4], [0, 1.5, 0], 0, 1.7).label, 'low-angle');
  assert.equal(classifyCameraHeight([0, 1.0, 4], [0, 1.0, 0], 0, 1.7).label, 'waist-level');
  assert.equal(classifyCameraHeight([0, 1.6, 4], [0, 1.5, 0], 0, 1.7).label, 'eye-level');
  assert.equal(classifyCameraHeight([0, 2.8, 4], [0, 1.0, 0], 0, 1.7).label, 'high-angle');
  assert.equal(classifyCameraHeight([0, 8.0, 1], [0, 0.5, 0], 0, 1.7).label, 'overhead');

  // Elevated 16m skybridge: camera at 17.4m for 1.7m actor standing at y=16m is still eye-level
  assert.equal(classifyCameraHeight([0, 17.4, 4], [0, 17.2, 0], 16.0, 1.7).label, 'eye-level');
});

test('buildCameraBrief classifies all core move types, paces, roll, shudder, actors, props, and beats', () => {
  const scene = {
    title: 'Action Test',
    characters: [
      { name: 'Surya', puppet: { height: 1.76, pose: 'run' } },
    ],
    props: [
      { name: 'Steel Bridge', kind: 'box', x: 0, y: 0, physics: { mode: 'hinged', hingeEdge: 'far', shot: 's1', at: 2.2 } },
      { name: 'Hero Cape', kind: 'box', x: 0, y: 0, cloth: { preset: 'cape', wind: 'strong' } },
    ],
    music: {
      path: 'tracks/chase-120bpm.mp3',
      offset: 10.0,
      cues: [
        { time: 10.5, label: 'Beat 1' },
        { time: 11.0, label: 'Impact' },
        { time: 11.5 },
        { time: 12.0 },
        { time: 12.5, label: 'Drop' },
        { time: 13.0 },
      ],
    },
    shots: [
      {
        id: 's1',
        title: 'Bridge Whip & Collapse',
        duration: 4.0,
        cameraShake: { preset: 'impact', impactAt: 1.0 },
        actorPaths: [
          { actor: 0, pose: 'run', keys: [[0, 0, 0], [4, 0, 6]] },
        ],
        cameraKeys: [
          { time: 0.0, position: [0, 1.6, 8], target: [0, 1.4, 0], fov: 40, ease: 'linear', roll: 0 },
          { time: 1.0, position: [0, 1.6, 4], target: [0, 1.4, 0], fov: 40, ease: 'ease-out', shudder: { mode: 'jerk', beats: 4, amp: 0.15, envelope: 'fade', from: 0, to: 1 } },
          { time: 1.5, position: [5, 1.6, 4], target: [0, 1.4, 0], fov: 40, ease: 'snap' },
          { time: 2.5, position: [5, 1.6, 4], target: [0, 1.4, 0], fov: 20, ease: 'linear' },
          { time: 3.0, position: [5, 1.6, 4], target: [0, 1.4, 0], fov: 20, ease: 'hold' },
          { time: 4.0, position: [5, 1.6, 4], target: [0, 1.4, 0], fov: 20, ease: 'linear', roll: 18 },
        ],
      },
    ],
  };

  const brief = buildCameraBrief(scene, 0);
  assert.equal(typeof brief.text, 'string');
  assert.equal(typeof brief.promptBlock, 'string');
  assert.equal(typeof brief.shotSummary, 'string');
  assert.equal(brief.muteBlockoutVideo, true);
  assert.equal(brief.segments.length, 5);

  // Timestamps to 0.01s
  assert.equal(brief.segments[0].timestamp, '0.00-1.00s');
  assert.equal(brief.segments[1].timestamp, '1.00-1.50s');
  assert.equal(brief.segments[2].timestamp, '1.50-2.50s');
  assert.equal(brief.segments[3].timestamp, '2.50-3.00s');
  assert.equal(brief.segments[4].timestamp, '3.00-4.00s');

  // Segment 0: push-in with shudder & impact shake
  assert.equal(brief.segments[0].moveType, 'push-in');
  assert.match(brief.segments[0].shudder, /jerk \(4 beats, amp 0\.15, fade\)/);
  assert.match(brief.segments[0].cameraShake, /impact/);
  assert.equal(brief.segments[0].movingActors[0].name, 'Surya');

  // Segment 1: snap ease truck/orbit
  assert.equal(brief.segments[1].pace, 'snap');
  assert.equal(brief.segments[1].easeLabel, 'snap');

  // Segment 2: zoom (FOV 40 -> 20 with static position)
  assert.equal(brief.segments[2].moveType, 'zoom');
  assert.ok(brief.segments[2].endLensMm > brief.segments[2].startLensMm);
  assert.ok(brief.segments[2].activeProps.some((p) => p.name === 'Steel Bridge'));
  assert.ok(brief.segments[2].activeProps.some((p) => p.name === 'Hero Cape'));

  // Segment 3: hold cut
  assert.equal(brief.segments[3].moveType, 'cut/hold');
  assert.equal(brief.segments[3].pace, 'cut');

  // Music BPM & beats
  assert.equal(brief.metadata.music.bpm, 120);
  assert.ok(brief.metadata.music.cues.length >= 4);
  assert.ok(brief.metadata.music.strongOnsets.some((o) => o.label === 'Drop'));

  // Required clauses
  assert.ok(brief.text.includes(MANNEQUIN_OVERRIDE_CLAUSE));
  assert.ok(brief.promptBlock.includes(MANNEQUIN_OVERRIDE_CLAUSE));
  assert.ok(brief.text.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.ok(brief.promptBlock.includes(MUTED_BLOCKOUT_CLAUSE));

  // formatCameraBriefPrompt standalone check
  const formatted = formatCameraBriefPrompt(brief, { videoTag: '@Video1', maxSegments: 2 });
  assert.match(formatted, /Camera Brief \(@Video1\)/);
  assert.ok(formatted.includes('0.00-1.00s'));
  assert.ok(formatted.includes('1.00-1.50s'));
  assert.ok(!formatted.includes('2.50-3.00s'));
});

test('move classifier detects static, pan, tilt, orbit, pull-out, truck, crane, pedestal, dolly-zoom, dutch', () => {
  const makeBrief = (keys, extra = {}) => buildCameraBrief({
    shots: [{ duration: 2.0, cameraKeys: keys, ...extra }],
  }, 0);

  assert.equal(makeBrief([
    { time: 0, position: [0, 1.6, 5], target: [0, 1.4, 0], fov: 40 },
    { time: 2, position: [0, 1.6, 5], target: [0, 1.4, 0], fov: 40 },
  ]).segments[0].moveType, 'static');

  assert.equal(makeBrief([
    { time: 0, position: [0, 1.6, 5], target: [-2, 1.4, 0], fov: 40 },
    { time: 2, position: [0, 1.6, 5], target: [2, 1.4, 0], fov: 40 },
  ]).segments[0].moveType, 'pan');

  assert.equal(makeBrief([
    { time: 0, position: [0, 1.6, 5], target: [0, 0.2, 0], fov: 40 },
    { time: 2, position: [0, 1.6, 5], target: [0, 3.2, 0], fov: 40 },
  ]).segments[0].moveType, 'tilt');

  assert.equal(makeBrief([
    { time: 0, position: [0, 1.6, 5], target: [0, 1.4, 0], fov: 40 },
    { time: 2, position: [5, 1.6, 0], target: [0, 1.4, 0], fov: 40 },
  ]).segments[0].moveType, 'orbit');

  assert.equal(makeBrief([
    { time: 0, position: [0, 1.6, 3], target: [0, 1.4, 0], fov: 40 },
    { time: 2, position: [0, 1.6, 7], target: [0, 1.4, 0], fov: 40 },
  ]).segments[0].moveType, 'pull-out');

  assert.equal(makeBrief([
    { time: 0, position: [-2, 1.6, 5], target: [-2, 1.4, 0], fov: 40 },
    { time: 2, position: [2, 1.6, 5], target: [2, 1.4, 0], fov: 40 },
  ]).segments[0].moveType, 'truck');

  assert.equal(makeBrief([
    { time: 0, position: [0, 1.0, 5], target: [0, 1.0, 0], fov: 40 },
    { time: 2, position: [0, 3.0, 5], target: [0, 3.0, 0], fov: 40 },
  ]).segments[0].moveType, 'pedestal');

  assert.equal(makeBrief([
    { time: 0, position: [0, 1.0, 5], target: [0, 1.4, 0], fov: 40 },
    { time: 2, position: [0, 4.5, 4], target: [0, 1.4, 0], fov: 40 },
  ]).segments[0].moveType, 'crane');

  assert.equal(makeBrief([
    { time: 0, position: [0, 1.6, 8], target: [0, 1.4, 0], fov: 30 },
    { time: 2, position: [0, 1.6, 4], target: [0, 1.4, 0], fov: 56 },
  ]).segments[0].moveType, 'dolly-zoom');

  assert.equal(makeBrief([
    { time: 0, position: [0, 1.6, 5], target: [0, 1.4, 0], fov: 40, roll: 0 },
    { time: 2, position: [0, 1.6, 5], target: [0, 1.4, 0], fov: 40, roll: 20 },
  ]).segments[0].moveType, 'dutch');

  // Explicit path metadata modes from camera-motion.mjs
  const explicitOrbit = makeBrief([
    { time: 0, position: [0, 1.6, 5], target: [0, 1.4, 0], fov: 40 },
    { time: 2, position: [0, 2.6, 5], target: [0, 1.4, 0], fov: 40, path: { type: 'orbit', sweepDeg: 180, rise: 1 } },
  ]);
  assert.equal(explicitOrbit.segments[0].moveType, 'orbit');

  const explicitDollyZoom = makeBrief([
    { time: 0, position: [0, 1.6, 8], target: [0, 1.4, 0], fov: 35 },
    { time: 2, position: [0, 1.6, 4], target: [0, 1.4, 0], fov: 35, path: { type: 'dollyZoom' } },
  ]);
  assert.equal(explicitDollyZoom.segments[0].moveType, 'dolly-zoom');

  // Verify lens/FOV round-trip matches camera-motion.mjs
  const fov35 = lensToFov(35, 24);
  assert.equal(Math.round(fovToLens(fov35, 24)), 35);
  assert.equal(makeBrief([
    { time: 0, position: [0, 1.6, 5], target: [0, 1.4, 0], fov: fov35 },
    { time: 2, position: [0, 1.6, 5], target: [0, 1.4, 0], fov: fov35 },
  ]).segments[0].lensMm, 35);
});

test('mannequin-override omitted when no actors; muteBlockoutVideo respects music & options.hasSeparateAudio', () => {
  const emptyScene = {
    title: 'Empty Room',
    characters: [],
    shots: [{ duration: 3, camera: 'wide', movement: 'static' }],
  };
  const quiet = buildCameraBrief(emptyScene, 0);
  assert.equal(quiet.muteBlockoutVideo, false);
  assert.equal(quiet.metadata.hasActors, false);
  assert.ok(!quiet.text.includes(MANNEQUIN_OVERRIDE_CLAUSE));
  assert.ok(!quiet.text.includes(MUTED_BLOCKOUT_CLAUSE));

  const withOptAudio = buildCameraBrief(emptyScene, 0, { hasSeparateAudio: true });
  assert.equal(withOptAudio.muteBlockoutVideo, true);
  assert.ok(withOptAudio.text.includes(MUTED_BLOCKOUT_CLAUSE));

  const withMusicFile = buildCameraBrief({ ...emptyScene, music: { file: 'score.wav' } }, 0);
  assert.equal(withMusicFile.muteBlockoutVideo, true);
  assert.ok(withMusicFile.promptBlock.includes(MUTED_BLOCKOUT_CLAUSE));
});

test('speed-ramp curve unmaps keyframe timestamps to exact output video times', () => {
  const scene = {
    shots: [
      {
        title: 'Speed Ramp Test',
        duration: 4.0,
        speedCurve: 'ramp-in',
        cameraKeys: [
          { time: 0.0, position: [0, 1.6, 8], target: [0, 1.4, 0], fov: 40 },
          { time: 2.0, position: [0, 1.6, 4], target: [0, 1.4, 0], fov: 40 },
          { time: 4.0, position: [0, 1.6, 2], target: [0, 1.4, 0], fov: 40 },
        ],
      },
    ],
  };
  const brief = buildCameraBrief(scene, 0);
  assert.equal(brief.segments.length, 2);
  assert.match(brief.segments[0].timestamp, /^\d+\.\d{2}-\d+\.\d{2}s$/);
  assert.match(brief.segments[1].timestamp, /^\d+\.\d{2}-\d+\.\d{2}s$/);
  assert.equal(brief.segments[0].start, 0);
  assert.equal(brief.segments[1].end, 4);
  const expectedMid = Math.round(unmapTime(scene.shots[0], 2.0, 4.0) * 100) / 100;
  assert.equal(brief.segments[0].end, expectedMid);
  assert.equal(brief.segments[1].start, expectedMid);
  assert.notEqual(expectedMid, 2.0, 'non-linear speed curve shifts output timestamp from timeline midpoint');
  assert.equal(brief.segments[0].timestamp, `0.00-${expectedMid.toFixed(2)}s`);
  assert.equal(brief.segments[1].timestamp, `${expectedMid.toFixed(2)}-4.00s`);
});

test('segment ease inheritance mirrors #38 (legacy fallback + hold non-leakage across middle keys)', () => {
  const scene = {
    shots: [{
      duration: 3.0,
      cameraKeys: [
        { time: 0, position: [0, 2, 8], target: [0, 1, 0] },
        { time: 1, position: [2, 2, 6], target: [0, 1, 0], ease: 'ease-in' },
        { time: 2, position: [4, 3, 4], target: [0, 1, 0] },
        { time: 3, position: [6, 3, 2], target: [0, 1, 0] },
      ],
    }],
  };
  const brief = buildCameraBrief(scene, 0);
  assert.equal(brief.segments[0].easeLabel, 'ease-in');
  assert.equal(brief.segments[1].easeLabel, 'ease-in');
  assert.equal(brief.segments[2].easeLabel, 'linear');

  const holdScene = {
    shots: [{
      duration: 3.0,
      cameraKeys: [
        { time: 0, position: [0, 2, 8], target: [0, 1, 0] },
        { time: 1, position: [2, 2, 6], target: [0, 1, 0], ease: 'hold' },
        { time: 2, position: [4, 3, 4], target: [0, 1, 0] },
      ],
    }],
  };
  const holdBrief = buildCameraBrief(holdScene, 0);
  assert.equal(holdBrief.segments[0].moveType, 'cut/hold');
  assert.equal(holdBrief.segments[1].easeLabel, 'linear');
  assert.notEqual(holdBrief.segments[1].moveType, 'cut/hold');
});

test('read-only compatibility: optional external scene via STUDIO_TEST_SCENE_PATH', async (t) => {
  const scenePath = process.env.STUDIO_TEST_SCENE_PATH || '';
  if (!scenePath || !existsSync(scenePath)) {
    t.skip('Optional external scene path not set (STUDIO_TEST_SCENE_PATH)');
    return;
  }
  const scene = JSON.parse(await readFile(scenePath, 'utf8'));
  assert.ok(Array.isArray(scene.shots) && scene.shots.length > 0);

  for (let i = 0; i < scene.shots.length; i++) {
    const brief = buildCameraBrief(scene, i);
    assert.ok(brief.segments.length >= 1, `shot ${i} produces segments`);
    assert.ok(brief.text.includes(MANNEQUIN_OVERRIDE_CLAUSE), `shot ${i} includes mannequin override`);
    assert.ok(brief.promptBlock.length > 40, `shot ${i} builds promptBlock`);
    assert.equal(brief.segments[0].start, 0);
    assert.equal(brief.segments.at(-1).end, Math.round(scene.shots[i].duration * 100) / 100);
    for (const seg of brief.segments) {
      assert.match(seg.timestamp, /^\d+\.\d{2}-\d+\.\d{2}s$/);
      assert.ok(seg.lensMm >= 8 && seg.lensMm <= 300, `shot ${i} lens ${seg.lensMm}mm in range`);
      assert.ok(['ECU', 'CU', 'MCU', 'MS', 'MLS', 'WS', 'EWS'].includes(seg.shotSize));
    }
  }
});
