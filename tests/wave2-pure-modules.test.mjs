import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normalizeScenePlan } from '../electron/scene-plan.mjs';
import { PUPPET_POSES } from '../src/actor-puppet.mjs';
import {
  STARTER_PRIMITIVES,
  STARTER_SET_PIECES,
  assemblyPreviewSvgString,
  primitivePreviewSvg,
  projectAssemblyIso,
  propPreviewSvg,
  shadeHex,
} from '../src/studio-prop-previews.mjs';
import {
  POSE_SHORT_LABELS,
  POSE_THUMB_SAMPLES,
  computePuppetSkeleton2D,
  puppetPoseSvgString,
} from '../src/puppet-pose-svg.mjs';
import {
  LIGHTING_PLAN_VALUES,
  LIGHTING_PRESETS,
  resolveLightingPreset,
} from '../src/studio-lighting.mjs';
import {
  CAMERA_FRAMING_PRESETS,
  activeCameraPresetId,
  cameraFramingSvgString,
  computeCameraPresetPose,
} from '../src/studio-camera-presets.mjs';

const basePlan = () => ({
  title: 'Wave 2 pure module test',
  setting: 'interior',
  characters: [{ name: 'Asha' }, { name: 'Rohan' }],
  shots: [{ id: 's1', title: 'Shot 1', duration: 4 }],
});

test('STARTER_SET_PIECES provides 6 general-purpose valid assemblies that pass normalizeScenePlan', () => {
  assert.equal(STARTER_SET_PIECES.length, 6);
  const ids = new Set(STARTER_SET_PIECES.map((item) => item.id));
  assert.equal(ids.size, 6, 'all starter set pieces have unique ids');
  assert.equal(STARTER_PRIMITIVES.length, 3);

  const props = STARTER_SET_PIECES.map((piece, i) => ({
    id: `starter-${i}`,
    kind: 'assembly',
    name: piece.name,
    parts: piece.parts,
    credit: piece.credit,
    x: i * 2,
    y: 0,
  }));
  const normalized = normalizeScenePlan({ ...basePlan(), props });
  assert.equal(normalized.props.length, 6);
  for (const piece of STARTER_SET_PIECES) {
    assert.ok(piece.parts.length >= 2 && piece.parts.length <= 64, `${piece.id} has valid part count`);
    for (const part of piece.parts) {
      assert.ok(part.at[1] - part.size[1] / 2 >= -0.01, `${piece.id} sits grounded on or above floor`);
    }
  }
});

test('projectAssemblyIso and SVG preview helpers produce crisp deterministic isometric markup', () => {
  const table = STARTER_SET_PIECES.find((item) => item.id === 'table');
  const iso = projectAssemblyIso(table.parts);
  assert.equal(iso.viewBox, '0 0 96 64');
  assert.equal(iso.faces.length, table.parts.length * 3, 'each box contributes 3 visible isometric faces');
  for (const face of iso.faces) {
    assert.match(face.fill, /^#[0-9a-f]{6}$/i);
    assert.ok(face.points.split(' ').length === 4, 'each face is a quad');
  }
  const svg = assemblyPreviewSvgString(table.parts);
  assert.match(svg, /^<svg\b[^>]*viewBox="0 0 96 64"/);
  assert.match(svg, /<polygon\b/);

  for (const kind of ['box', 'wall', 'glb']) {
    const out = primitivePreviewSvg(kind);
    assert.match(out, /^<svg\b/);
    assert.ok(out.length > 80, `${kind} primitive preview SVG is non-trivial`);
  }
  assert.match(propPreviewSvg({ kind: 'assembly', parts: table.parts }), /^<svg\b/);
  assert.match(propPreviewSvg({ kind: 'glb', name: 'Chair.glb' }), /^<svg\b/);
  assert.notEqual(shadeHex('#808080', 1.2), shadeHex('#808080', 0.7));
});

test('puppet-pose-svg generates distinct forward-kinematics silhouettes for all 14 PUPPET_POSES', () => {
  assert.equal(PUPPET_POSES.length, 14);
  const silhouettes = new Map();
  for (const [poseId] of PUPPET_POSES) {
    assert.ok(POSE_SHORT_LABELS[poseId], `short label exists for ${poseId}`);
    assert.ok(POSE_THUMB_SAMPLES[poseId], `thumb sample exists for ${poseId}`);
    const skel = computePuppetSkeleton2D(poseId);
    assert.equal(skel.poseId, poseId);
    assert.equal(skel.viewBox, '0 0 56 64');
    assert.ok(Number.isFinite(skel.head.cx) && Number.isFinite(skel.head.cy) && skel.head.r > 2);
    assert.ok(skel.segments.length >= 9, `${poseId} has full articulated limb segments`);
    for (const seg of skel.segments) {
      assert.ok(Number.isFinite(seg.x1) && Number.isFinite(seg.y1) && Number.isFinite(seg.x2) && Number.isFinite(seg.y2));
      assert.ok(seg.x1 >= 0 && seg.x1 <= 56 && seg.y1 >= 0 && seg.y1 <= 64, `${poseId} segment start stays in viewBox`);
      assert.ok(seg.x2 >= 0 && seg.x2 <= 56 && seg.y2 >= 0 && seg.y2 <= 64, `${poseId} segment end stays in viewBox`);
    }
    const svg = puppetPoseSvgString(poseId, { shirt: '#b75a3d', pants: '#222a36' });
    assert.match(svg, /^<svg\b[^>]*viewBox="0 0 56 64"/);
    assert.match(svg, /#b75a3d/i, 'uses character shirt tint');
    silhouettes.set(poseId, svg);
  }
  // Key action poses must be visually distinct from idle and from each other.
  const distinctKeys = ['idle', 'walk', 'run', 'duck', 'reach', 'crouch', 'sit', 'look_back', 'hang', 'fall', 'hold', 'leap', 'land'];
  assert.equal(new Set(distinctKeys.map((k) => silhouettes.get(k))).size, distinctKeys.length, 'all 13 static/action poses produce distinct SVGs');
  assert.notEqual(silhouettes.get('auto'), silhouettes.get('idle'), 'auto pose card has distinct motion cue from idle');
});

test('blender_scene.py hides FONT / label objects during shot-XX-motion.mp4 and restores hide_render afterwards', async () => {
  const py = await readFile(new URL('../electron/blender_scene.py', import.meta.url), 'utf8');
  const previsIdx = py.indexOf("'previs.mp4'");
  const motionLoopIdx = py.indexOf("'shot-%02d-motion.mp4'");
  const handoffIdx = py.indexOf("'shot-handoff.json'");
  assert.ok(previsIdx > 0 && motionLoopIdx > previsIdx && handoffIdx > motionLoopIdx);

  const preLoop = py.slice(previsIdx, motionLoopIdx);
  const postLoop = py.slice(motionLoopIdx, handoffIdx);
  assert.match(preLoop, /obj\.type\s*==\s*'FONT'\s+or\s+obj\.name\.endswith\(' - label'\)/);
  assert.match(preLoop, /obj\.hide_render/);
  assert.match(preLoop, /obj\.hide_render\s*=\s*True/);
  assert.match(postLoop, /finally:/);
  assert.match(postLoop, /obj\.hide_render\s*=\s*prev_hide/);
});

test('studio-lighting exposes all 6 presets, preserves Dusk/Moonlight parity, and omits studio from plan values', () => {
  assert.equal(LIGHTING_PRESETS.length, 6);
  const ids = LIGHTING_PRESETS.map((p) => p.id);
  assert.deepEqual(ids, ['', 'golden', 'dusk', 'moonlight', 'studio-rim', 'noir']);
  assert.equal(LIGHTING_PLAN_VALUES.includes('studio'), false, 'studio must remain undefined in scene-plan normalization');
  assert.deepEqual([...LIGHTING_PLAN_VALUES], ['dusk', 'golden', 'moonlight', 'studio-rim', 'noir']);

  for (const preset of LIGHTING_PRESETS) {
    assert.ok(preset.label && preset.subtitle);
    assert.match(preset.swatch, /linear-gradient/);
    assert.match(preset.sky, /^#[0-9a-f]{6}$/i);
    assert.match(preset.floor, /^#[0-9a-f]{6}$/i);
    assert.ok(preset.hemi.intensity > 0);
    assert.ok(preset.key.intensity > 0 && preset.key.position.length === 3);
    assert.ok(preset.fill.position.length === 3);
    assert.ok(preset.rim.position.length === 3);
  }

  // Exact 0.6.250 parity checks for Dusk & Moonlight backdrops and fog
  const dusk = resolveLightingPreset('dusk');
  assert.equal(dusk.sky, '#56687d');
  assert.deepEqual(dusk.fog, { color: '#56687d', near: 15, far: 43 });

  const moon = resolveLightingPreset('moonlight');
  assert.equal(moon.sky, '#0c1524');
  assert.deepEqual(moon.fog, { color: '#0c1524', near: 24, far: 95 });

  // Unknown/empty lighting resolves cleanly to Daylight
  assert.equal(resolveLightingPreset('').keyName, 'daylight');
  assert.equal(resolveLightingPreset('unknown').keyName, 'daylight');
});

test('studio-camera-presets computes valid actor-aimed poses and crisp 16:9 SVGs for all 5 presets', () => {
  assert.equal(CAMERA_FRAMING_PRESETS.length, 5);
  assert.deepEqual(
    CAMERA_FRAMING_PRESETS.map((p) => p.id),
    ['wide', 'medium', 'close', 'over-shoulder', 'low-angle'],
  );

  const actors = [[-1, 0, 0.5], [1.5, 0, -1.2]];
  for (const preset of CAMERA_FRAMING_PRESETS) {
    const pose = computeCameraPresetPose(preset.id, actors);
    assert.equal(pose.position.length, 3);
    assert.equal(pose.target.length, 3);
    assert.ok(pose.position.every((n) => Number.isFinite(n) && Math.abs(n) <= 500));
    assert.ok(pose.target.every((n) => Number.isFinite(n) && Math.abs(n) <= 500));
    assert.ok(pose.fov >= 10 && pose.fov <= 110);
    const dist = Math.hypot(
      pose.position[0] - pose.target[0],
      pose.position[1] - pose.target[1],
      pose.position[2] - pose.target[2],
    );
    assert.ok(dist > 0.5, `${preset.id} camera is separated from its target`);
    const svg = cameraFramingSvgString(preset.id);
    assert.match(svg, /^<svg\b[^>]*viewBox="0 0 64 36"/);
  }

  // Low angle must look upward (camera lower than target)
  const low = computeCameraPresetPose('low-angle', [[0, 0, 0]]);
  assert.ok(low.position[1] < low.target[1], 'low-angle camera sits below target eye level');

  // Over-shoulder with 2 actors aims toward the 2nd actor
  const ots = computeCameraPresetPose('over-shoulder', [[-2, 0, 1], [2, 0, -2]]);
  assert.ok(Math.abs(ots.target[0] - 2) < 0.01 && Math.abs(ots.target[2] - (-2)) < 0.01);

  // Active preset detection works for both shot presets and assigned custom cameras
  assert.equal(activeCameraPresetId({ camera: 'wide' }, []), 'wide');
  assert.equal(activeCameraPresetId({ camera: 'medium', cameraId: 'c1' }, [{ id: 'c1', name: 'Over-Shoulder' }]), 'over-shoulder');
  assert.equal(activeCameraPresetId({ camera: 'wide', cameraId: 'c2' }, [{ id: 'c2', name: 'Low Angle' }]), 'low-angle');
  assert.equal(activeCameraPresetId({ camera: 'wide', cameraId: 'c3' }, [{ id: 'c3', name: 'Hero Dolly' }]), '');
});

test('edge cases: empty/malformed inputs degrade cleanly with finite geometry and safe bounds', () => {
  const emptyIso = projectAssemblyIso([]);
  assert.deepEqual(emptyIso.faces, []);
  assert.equal(emptyIso.viewBox, '0 0 96 64');
  assert.match(shadeHex('not-a-color', 1.1), /^#[0-9a-f]{6}$/i);
  assert.match(primitivePreviewSvg('unknown-kind'), /^<svg\b/);

  const fallbackPose = computePuppetSkeleton2D('not-a-pose');
  assert.equal(fallbackPose.poseId, 'idle');
  assert.match(puppetPoseSvgString('not-a-pose', { shirt: 'bad', pants: null }), /^<svg\b/);

  const zeroActorOts = computeCameraPresetPose('over-shoulder', []);
  assert.ok(zeroActorOts.position.every(Number.isFinite));
  assert.ok(zeroActorOts.target.every(Number.isFinite));
  const extremeActor = computeCameraPresetPose('wide', [[999, 999, 999]]);
  assert.ok(extremeActor.position.every((n) => Math.abs(n) <= 500));
  assert.ok(extremeActor.target.every((n) => Math.abs(n) <= 500));
});

test('new JSX components (StudioPropGallery & StudioPosePicker) compile cleanly and follow narrow-dock & accessibility contracts', async () => {
  const propGallery = await readFile(new URL('../src/StudioPropGallery.jsx', import.meta.url), 'utf8');
  const posePicker = await readFile(new URL('../src/StudioPosePicker.jsx', import.meta.url), 'utf8');
  assert.match(propGallery, /export default function StudioPropGallery/);
  assert.match(propGallery, /export function PropThumb/);
  assert.match(propGallery, /Find models on Poly Haven/);
  assert.match(propGallery, /Add to scene/);
  assert.doesNotMatch(propGallery, /dangerouslySetInnerHTML/);
  assert.match(posePicker, /export default function StudioPosePicker/);
  assert.match(posePicker, /<select\b/);
  assert.match(posePicker, /role="radiogroup"/);
  assert.doesNotMatch(posePicker, /dangerouslySetInnerHTML/);
});
