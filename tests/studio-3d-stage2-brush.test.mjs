import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeScenePlan, sceneLimits } from '../electron/scene-plan.mjs';
import { addScenePropsBatch, applySceneCommands, createSceneCommandSession, describeScene } from '../electron/scene-commands.mjs';
import {
  BRUSH_LIMITS,
  BRUSH_PRESETS,
  BRUSH_PRESET_IDS,
  buildBrushProps,
  collectSceneFootprints,
  createBrushRng,
  getBrushPreset,
  measureFootprint,
  overlapsAnyFootprint,
  sampleLineStroke,
  sampleScatterStroke,
} from '../src/studio-prop-brush.mjs';
import { TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const basePlan = () => ({
  id: 'scene-stage2-brush',
  title: 'Stage 2 Prop Brush test',
  description: 'Testing collision-aware scatter and line brush strokes',
  location: 'Backlot',
  style: 'Cinematic',
  setting: 'exterior',
  stage: { width: 24, depth: 24, spacing: 1, grid: true, snap: 0.1 },
  characters: [{ name: 'Asha', details: 'Jacket', reference: '' }],
  shots: [{ id: 's1', title: 'Walk', action: 'Asha walks', camera: 'wide', movement: 'static', characterMovement: 'still', duration: 4, approval: 'approved' }],
  props: [],
});

test('brush presets validate cleanly and PRNG is deterministic', () => {
  assert.equal(BRUSH_PRESETS.length, 12);
  assert.equal(BRUSH_PRESET_IDS.length, 12);
  for (const preset of BRUSH_PRESETS) {
    assert.equal(getBrushPreset(preset.id), preset);
    const props = buildBrushProps([{ x: 1, y: 2, worldX: 1, worldZ: -2, elevation: 0, rotation: [0, 45, 0], scale: [1, 1, 1] }], preset);
    const norm = normalizeScenePlan({ ...basePlan(), props });
    assert.equal(norm.props.length, 1);
  }

  const rngA = createBrushRng(4242);
  const rngB = createBrushRng(4242);
  const seqA = Array.from({ length: 12 }, () => rngA());
  const seqB = Array.from({ length: 12 }, () => rngB());
  assert.deepEqual(seqA, seqB);
});

test('scatter brush respects spacing, deterministic seed reproducibility, and scale/yaw jitter', () => {
  const pine = getBrushPreset('pine-tree');
  const opts = {
    points: [{ x: -8, z: -4 }, { x: 0, z: -4 }, { x: 8, z: -4 }],
    template: pine,
    radius: 4,
    spacing: 2.5,
    seed: 777,
    scaleJitter: 0.15,
    randomYaw: true,
    stage: { width: 24, depth: 24 },
    obstacles: [],
    maxCount: 30,
  };
  const run1 = sampleScatterStroke(opts);
  const run2 = sampleScatterStroke(opts);
  assert.deepEqual(run1, run2, 'same seed + stroke produces byte-identical placements');
  assert.ok(run1.placements.length >= 4, 'scatter produces multiple props along stroke');

  // Verify every pair honors minimum spacing and jitter bounds
  for (let i = 0; i < run1.placements.length; i += 1) {
    const a = run1.placements[i];
    assert.ok(a.scale[0] >= 0.85 && a.scale[0] <= 1.15, 'scale stays within ±15% jitter');
    assert.ok(a.rotation[1] >= 0 && a.rotation[1] < 360, 'yaw within 0..360');
    assert.equal(a.y, -a.worldZ, 'plan Y maps to -worldZ');
    for (let j = i + 1; j < run1.placements.length; j += 1) {
      const b = run1.placements[j];
      const dist = Math.hypot(a.worldX - b.worldX, a.worldZ - b.worldZ);
      assert.ok(dist >= 2.5 - 1e-3, `pair (${i},${j}) respects spacing >= 2.5m (got ${dist})`);
    }
  }
});

test('2D footprint collision avoidance skips buildings and hero actors while allowing paved ground slabs', () => {
  const plan = {
    ...basePlan(),
    props: [
      // Thin full-stage paved plaza slab -> SHOULD allow painting on top
      {
        id: 'road-1',
        kind: 'assembly',
        name: 'Plaza pavement',
        x: 0,
        y: 0,
        parts: [{ at: [0, 0.04, 0], size: [18, 0.08, 18], color: '#555a66' }],
      },
      // Tall building at world (4, 0) -> MUST block brushed props
      {
        id: 'bldg-1',
        kind: 'assembly',
        name: 'Building',
        x: 4,
        y: 0,
        parts: [{ at: [0, 2.5, 0], size: [4, 5, 4], color: '#667788' }],
      },
    ],
  };

  const obstacles = collectSceneFootprints(plan, plan.shots[0]);
  assert.equal(obstacles.some((o) => o.name === 'Plaza pavement'), false, 'thin floor slabs do not block brush');
  assert.equal(obstacles.some((o) => o.name === 'Building'), true, 'buildings act as obstacles');
  assert.equal(obstacles.some((o) => o.kind === 'actor'), true, 'hero actors act as obstacles');

  const crate = getBrushPreset('crate-cluster');
  const crateFp = measureFootprint(crate);
  const res = sampleScatterStroke({
    points: [{ x: 0, z: 0 }, { x: 4, z: 0 }],
    template: crate,
    radius: 6,
    spacing: 1.5,
    seed: 19,
    avoidCollisions: true,
    stage: plan.stage,
    obstacles,
    maxCount: 32,
  });
  assert.ok(res.skippedCollisions > 0, 'collision avoidance skipped blocked spots');
  for (const p of res.placements) {
    const fp = { x: p.worldX, z: p.worldZ, hx: crateFp.hx * p.scale[0], hz: crateFp.hz * p.scale[0] };
    assert.equal(overlapsAnyFootprint(fp, obstacles, BRUSH_LIMITS.defaultCollisionPadding), false, 'no accepted placement overlaps building or actor');
  }
});

test('line brush spaces evenly and aligns tangent or perpendicular to the stroke vector', () => {
  const lamp = getBrushPreset('streetlamp');
  // Stroke along +X from (-6, 3) to (6, 3) -> length 12m, spacing 3m -> 5 lamps at x = -6, -3, 0, 3, 6
  const tangent = sampleLineStroke({
    start: [-6, 3],
    end: [6, 3],
    template: lamp,
    spacing: 3,
    align: 'tangent',
    avoidCollisions: false,
    stage: { width: 24, depth: 24 },
  });
  assert.equal(tangent.placements.length, 5);
  assert.deepEqual(tangent.placements.map((p) => p.worldX), [-6, -3, 0, 3, 6]);
  assert.equal(tangent.placements[0].rotation[1], 90, '+X tangent yaw is 90 deg');

  const perp = sampleLineStroke({
    start: [-6, 3],
    end: [6, 3],
    template: lamp,
    spacing: 3,
    align: 'perpendicular',
    avoidCollisions: false,
    stage: { width: 24, depth: 24 },
  });
  assert.equal(perp.placements.length, 5);
  assert.equal(perp.placements[0].rotation[1], 180, 'perpendicular adds 90 deg to tangent');
});

test('hard cap enforces sceneLimits.props (240) cleanly across scatter, line, and addScenePropsBatch', () => {
  const almostFull = {
    ...basePlan(),
    props: Array.from({ length: sceneLimits.props - 2 }, (_, i) => ({
      id: `box-${i}`, kind: 'box', name: `Box ${i + 1}`, x: -9, y: -9,
    })),
  };
  const pine = getBrushPreset('pine-tree');
  const sampled = sampleLineStroke({
    start: [-8, 6],
    end: [8, 6],
    template: pine,
    spacing: 2,
    avoidCollisions: false,
    stage: almostFull.stage,
    maxCount: sceneLimits.props - almostFull.props.length,
  });
  assert.equal(sampled.placements.length, 2);
  assert.equal(sampled.capped, true);

  const built = buildBrushProps(sampled.placements, pine);
  const committed = addScenePropsBatch(almostFull, built);
  assert.equal(committed.props.length, sceneLimits.props);
  assert.throws(() => addScenePropsBatch(committed, [built[0]]), /240-prop limit/);
});

test('paint_prop_brush works through scene command session, undoes in 1 step, and packages cleanly', () => {
  const session = createSceneCommandSession();
  const initial = normalizeScenePlan(basePlan());
  let current = initial;
  const rev0 = session.observe(current);
  const ctx = describeScene(current, {
    link: null, selected: null, shot: current.shots[0],
    clock: { frame: 0, fps: 12, playing: false }, revision: rev0,
    canEdit: true, canCapture: true, assets: [],
  });
  assert.ok(ctx.capabilities.commands.includes('paint_prop_brush'));
  assert.equal(ctx.brushPresets.length, 12);

  let idSeq = 0;
  const painted = session.mutate({
    name: 'studio3d_apply',
    args: {
      sceneId: current.id,
      revision: rev0,
      requestId: 'req-brush-1',
      commands: [{
        op: 'paint_prop_brush',
        presetId: 'streetlamp',
        mode: 'line',
        start: [-6, -4],
        end: [6, -4],
        spacing: 3,
        align: 'perpendicular',
      }],
    },
    context: ctx,
    plan: current,
    commit: (next) => { current = next; },
    makeId: () => `b-${++idSeq}`,
    assets: [],
  });
  assert.equal(painted.status, 'completed');
  assert.equal(painted.results[0].placed, 5);
  assert.equal(current.props.length, 5);

  // 1-step undo removes all 5 lamps at once
  const ctxAfter = describeScene(current, {
    link: null, selected: null, shot: current.shots[0],
    clock: { frame: 0, fps: 12, playing: false }, revision: painted.revision,
    canEdit: true, canCapture: true, assets: [],
  });
  const undone = session.mutate({
    name: 'studio3d_undo',
    args: { sceneId: current.id, revision: painted.revision, requestId: 'req-brush-undo-1' },
    context: ctxAfter,
    plan: current,
    commit: (next) => { current = next; },
    makeId: () => `b-${++idSeq}`,
    assets: [],
  });
  assert.equal(undone.status, 'completed');
  assert.deepEqual(current, initial);

  // Reject invalid preset ID
  assert.throws(() => applySceneCommands(initial, [
    { op: 'paint_prop_brush', presetId: 'bad-preset', mode: 'line', start: [0, 0], end: [4, 0] },
  ], () => 'x'), /brush preset ID/i);

  // MCP tools + package.json files & extraResources verification
  const applyTool = TOOLS.find((t) => t.name === 'studio3d_apply');
  const cmdProps = applyTool.inputSchema.properties.commands.items.properties;
  assert.ok(cmdProps.op.enum.includes('paint_prop_brush'));
  assert.deepEqual(cmdProps.presetId.enum, [...BRUSH_PRESET_IDS]);

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.build.files.includes('src/studio-prop-brush.mjs'), 'package.json build.files includes studio-prop-brush.mjs');
  assert.ok(pkg.build.extraResources.some((e) => e.from === 'src/studio-prop-brush.mjs'), 'package.json build.extraResources includes studio-prop-brush.mjs');
});
