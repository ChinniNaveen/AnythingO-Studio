import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CROWD_KINDS,
  CROWD_LIMITS,
  CROWD_LOOPS,
  CROWD_PALETTE_IDS,
  CROWD_PRESETS,
  CROWD_VEHICLE_PARTS,
  CROWD_VEHICLES,
  countCrowdExtras,
  describeCrowdsPrompt,
  evaluateCrowdsAt,
  normalizeCrowds,
} from '../src/studio-crowds.mjs';
import { normalizeScenePlan } from '../electron/scene-plan.mjs';
import {
  addSceneCrowdLane,
  applySceneCommands,
  applySetTemplate,
  createSceneCommandSession,
  describeScene,
  removeSceneCrowdLane,
  setSceneCrowds,
} from '../electron/scene-commands.mjs';
import { SET_TEMPLATES, listSetTemplateSummaries } from '../src/studio-set-templates.mjs';
import { buildCameraBrief } from '../src/camera-brief.mjs';
import { buildThreeHandoff } from '../electron/three-render.mjs';
import { linesNeedVoices, voiceWait } from '../src/voice-gate.mjs';
import { visibleIn } from '../src/shot-prompt.mjs';
import { TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

const basePlan = () => normalizeScenePlan({
  id: 'stage4-unit-scene',
  title: 'Crowd Unit Scene',
  location: 'Old bazaar',
  style: 'cinematic warm golden hour',
  setting: 'exterior',
  characters: [{ name: 'Asha', details: 'Lead protagonist in red scarf' }],
  cameras: [{ id: 'cam-1', name: 'Wide', position: [0, 2.5, 10], target: [0, 1.5, -4], fov: 44 }],
  shots: [{ id: 's1', title: 'Establishing', duration: 4, cameraId: 'cam-1', action: 'Asha pauses at the bazaar corner.' }],
});

test('Stage 4: legacy .scene omits plan.crowds; normalizeCrowds enforces 6-group and 24-extra global caps and bounds', () => {
  const legacy = basePlan();
  assert.equal(Object.hasOwn(legacy, 'crowds'), false, 'Legacy plans without crowds must omit plan.crowds');
  assert.deepEqual(normalizeCrowds(null), []);
  assert.deepEqual(normalizeCrowds([]), []);

  // 8 groups x 10 extras = 80 requested -> capped to <= 6 groups and <= 24 total extras
  const oversized = Array.from({ length: 8 }, (_, i) => ({
    id: `lane-${i}`,
    name: `Lane ${i}`,
    kind: i % 3 === 0 ? 'walkers' : i % 3 === 1 ? 'milling' : 'drivers',
    points: [[-500, 0, -5], [500, 0, -5]],
    count: 10,
    width: 99,
    radius: 99,
    speed: 99,
    loop: 'wrap',
  }));
  const clean = normalizeCrowds(oversized);
  assert.ok(clean.length <= CROWD_LIMITS.maxGroups, `groups (${clean.length}) must be <= ${CROWD_LIMITS.maxGroups}`);
  assert.equal(countCrowdExtras(clean), CROWD_LIMITS.maxTotalExtras, 'total extras must cap exactly at 24');
  for (const g of clean) {
    assert.ok(g.width >= CROWD_LIMITS.minWidth && g.width <= CROWD_LIMITS.maxWidth);
    assert.ok(g.speed >= CROWD_LIMITS.minSpeed && g.speed <= CROWD_LIMITS.maxSpeed);
    for (const pt of g.points) {
      assert.ok(Math.abs(pt[0]) <= CROWD_LIMITS.coordBound);
      assert.ok(Math.abs(pt[2]) <= CROWD_LIMITS.coordBound);
    }
  }
});

test('Stage 4: evaluateCrowdsAt is byte-deterministic across forward, backward, and jump timestamps for walkers, milling & drivers', () => {
  const crowds = normalizeCrowds([
    {
      id: 'walk-wrap',
      kind: 'walkers',
      points: [[-10, 0, -2], [0, 0, -2], [10, 0, 2]],
      count: 6,
      width: 2.0,
      speed: 1.5,
      loop: 'wrap',
      seed: 42,
      palette: 'commuters',
    },
    {
      id: 'walk-pingpong',
      kind: 'walkers',
      points: [[-6, 0, 3], [6, 0, 3]],
      count: 4,
      width: 1.5,
      speed: 2.0,
      loop: 'pingpong',
      seed: 77,
      palette: 'market',
    },
    {
      id: 'mill-cluster',
      kind: 'milling',
      points: [[2, 0, -5]],
      count: 5,
      radius: 2.5,
      speed: 0.9,
      seed: 99,
      palette: 'evening',
    },
    {
      id: 'cars-lane',
      kind: 'drivers',
      points: [[-12, 0.2, -6], [12, 0.2, -6]],
      count: 3,
      width: 1.0,
      speed: 6.0,
      loop: 'wrap',
      seed: 123,
      palette: 'commuters',
      vehicle: 'mixed',
    },
  ]);

  const direct = evaluateCrowdsAt(crowds, 3.75);
  // Evaluate forward, then backward, then jump back to 3.75
  evaluateCrowdsAt(crowds, 0);
  evaluateCrowdsAt(crowds, 1.25);
  evaluateCrowdsAt(crowds, 8.5);
  evaluateCrowdsAt(crowds, 0.4);
  const afterScrub = evaluateCrowdsAt(crowds, 3.75);

  assert.deepEqual(afterScrub, direct, 'evaluateCrowdsAt(crowds, 3.75) must be identical regardless of evaluation order');
  assert.equal(direct.length, 18);

  // Verify walkers actually advance over time and drivers cycle sedan/auto/cart
  const at0 = evaluateCrowdsAt(crowds, 0);
  const at2 = evaluateCrowdsAt(crowds, 2.0);
  const walker0At0 = at0.find((e) => e.id === 'walk-wrap:0');
  const walker0At2 = at2.find((e) => e.id === 'walk-wrap:0');
  assert.notDeepEqual(walker0At0.position, walker0At2.position, 'walker must move between t=0 and t=2s');

  // Verify pingpong reverses heading after passing the end of the 12 m segment
  const ppAt0 = evaluateCrowdsAt([crowds[1]], 0.1)[0];
  const ppAtReturn = evaluateCrowdsAt([crowds[1]], 7.5)[0];
  assert.ok(Number.isFinite(ppAt0.yaw) && Number.isFinite(ppAtReturn.yaw));
  assert.notEqual(Math.sign(Math.sin(ppAt0.yaw)), Math.sign(Math.sin(ppAtReturn.yaw)), 'pingpong walker must reverse heading on return leg');

  // Verify milling stays strictly within radius of center [2, 0, -5]
  for (const m of direct.filter((e) => e.kind === 'milling')) {
    const d = Math.hypot(m.position[0] - 2, m.position[2] - (-5));
    assert.ok(d <= 2.5 + 1e-3, `milling extra distance ${d} must stay within radius 2.5 m`);
  }

  // Verify drivers have all 3 vehicle kinds and valid part kits
  const driverKinds = direct.filter((e) => e.kind === 'drivers').map((e) => e.vehicleKind);
  assert.deepEqual(driverKinds, ['sedan', 'auto', 'cart']);
  for (const vk of ['sedan', 'auto', 'cart']) {
    assert.ok(CROWD_VEHICLE_PARTS[vk].length >= 6);
  }
});

test('Stage 4: plan.crowds is strictly isolated from hero characters, Cast sheets, Voice Gate & visibleIn', () => {
  let plan = basePlan();
  plan = setSceneCrowds(plan, [
    CROWD_PRESETS[0].group,
    CROWD_PRESETS[1].group,
    CROWD_PRESETS[2].group,
  ]);
  const normalized = normalizeScenePlan(plan);
  assert.equal(countCrowdExtras(normalized.crowds), 15);
  assert.equal(normalized.characters.length, 1, 'Background crowds must NEVER be added to plan.characters');
  assert.equal(normalized.characters[0].name, 'Asha');

  // Check downstream Film Board Cast / Voice Gate / visibleIn functions stay 100% unaffected
  const filmCast = normalized.characters.map((c) => ({
    name: c.name,
    voice: { status: 'picked' },
  }));
  const talkingShot = {
    id: 'shot-1',
    number: '1.1',
    scene: '1',
    title: 'Asha speaks in crowded market',
    characters: 'Asha',
    action: 'Asha speaks while crowds pass behind her.',
    lines: [{ speaker: 'Asha', line: 'Meet me by the arch.', screen: 'on' }],
  };
  assert.equal(visibleIn(talkingShot, filmCast).length, 1);
  assert.equal(voiceWait(talkingShot, filmCast, true), '');
  assert.deepEqual(linesNeedVoices({ cast: filmCast, shots: [talkingShot] }), []);
});

test('Stage 4: set_crowds, add_crowd_lane, Set Templates applyCrowds & 1-step undo work cleanly', () => {
  const plan0 = basePlan();
  const session = createSceneCommandSession();
  const rev0 = session.observe(plan0);

  // 1. Verify all 5 crowd-ready set templates carry valid defaultCrowds
  const crowdReadyIds = ['rainy-alley', 'heritage-courtyard', 'midnight-platform', 'street-bazaar', 'night-bridge'];
  const summaries = listSetTemplateSummaries();
  for (const tid of crowdReadyIds) {
    const summary = summaries.find((s) => s.id === tid);
    assert.equal(summary?.hasDefaultCrowds, true, `${tid} must advertise hasDefaultCrowds: true`);
    const appliedNoCrowd = applySetTemplate(plan0, tid, { replaceProps: true, applyCrowds: false });
    assert.equal(appliedNoCrowd.crowds, undefined, `${tid} must not add crowds unless applyCrowds is true`);
    const appliedWithCrowd = applySetTemplate(plan0, tid, { replaceProps: true, applyCrowds: true });
    assert.ok(countCrowdExtras(appliedWithCrowd.crowds) >= 5, `${tid} with applyCrowds must add background extras`);
    assert.equal(appliedWithCrowd.characters.length, 1, 'applySetTemplate with crowds must preserve hero cast');
  }

  // 2. Apply set_crowds + add_crowd_lane via command session & verify 1-step undo
  let current = plan0;
  const ctx = describeScene(current, {
    link: null,
    selected: null,
    shot: current.shots[0],
    clock: { frame: 0, fps: 12, playing: false },
    revision: rev0,
    canEdit: true,
    canCapture: true,
  });
  assert.ok(ctx.capabilities.commands.includes('set_crowds'));
  assert.ok(ctx.capabilities.commands.includes('add_crowd_lane'));
  assert.ok(ctx.crowdPresets.length >= 3);

  const mut = session.mutate({
    name: 'studio3d_apply',
    args: {
      sceneId: ctx.sceneId,
      revision: rev0,
      requestId: 'req-crowd-1',
      commands: [
        { op: 'add_crowd_lane', crowd: { name: 'Sidewalk', kind: 'walkers', points: [[-8, 0, -2], [8, 0, -2]], count: 5 } },
        { op: 'add_crowd_lane', crowd: { name: 'Road', kind: 'drivers', points: [[-10, 0, -5], [10, 0, -5]], count: 3, vehicle: 'auto' } },
      ],
    },
    context: ctx,
    plan: current,
    commit: (next) => { current = next; },
    makeId: (() => { let n = 0; return () => `id-${++n}`; })(),
  });
  assert.equal(mut.status, 'completed');
  assert.equal(countCrowdExtras(current.crowds), 8);

  // Direct remove & clear helpers
  const removedOne = removeSceneCrowdLane(current, current.crowds[0].id);
  assert.equal(countCrowdExtras(removedOne.crowds), 3);
  const cleared = setSceneCrowds(current, []);
  assert.equal(Object.hasOwn(cleared, 'crowds'), false);

  // Undo restores original crowd-free plan in 1 step
  const rev1 = session.observe(current);
  session.mutate({
    name: 'studio3d_undo',
    args: { sceneId: ctx.sceneId, revision: rev1, requestId: 'req-crowd-undo' },
    context: { ...ctx, revision: rev1 },
    plan: current,
    commit: (next) => { current = next; },
    makeId: () => 'unused',
  });
  assert.equal(current.crowds, undefined);

  // Also test applySceneCommands directly with set_crowds & apply_set_template applyCrowds
  const { plan: directPlan } = applySceneCommands(plan0, [
    { op: 'apply_set_template', templateId: 'night-bridge', applyCrowds: true },
  ], () => 'gen-id');
  assert.equal(countCrowdExtras(directPlan.crowds), 5);
  assert.ok(directPlan.crowds.every((g) => g.kind === 'drivers'));

  // Direct helper enforces max groups
  let full = plan0;
  for (let i = 0; i < CROWD_LIMITS.maxGroups; i += 1) {
    full = addSceneCrowdLane(full, { kind: 'walkers', count: 2, points: [[-5, 0, i], [5, 0, i]] }, () => `g-${i}`);
  }
  assert.throws(() => addSceneCrowdLane(full, { kind: 'walkers', count: 1 }, () => 'g-over'), /already has 6/);
});

test('Stage 4: camera-brief, three-render handoff, MCP schema, package.json packaging, Blender parity & Z-Depth inclusion', () => {
  const plan = setSceneCrowds(basePlan(), [
    { id: 'w1', name: 'Walkers', kind: 'walkers', points: [[-8, 0, -2], [8, 0, -2]], count: 6 },
    { id: 'd1', name: 'Cars', kind: 'drivers', points: [[-10, 0, -5], [10, 0, -5]], count: 2, vehicle: 'sedan' },
  ]);

  const cue = describeCrowdsPrompt(plan.crowds);
  assert.match(cue, /6 walking background pedestrians/);
  assert.match(cue, /2 passing vehicles/);

  const brief = buildCameraBrief(plan, 0);
  assert.equal(brief.metadata.crowds, cue);
  assert.match(brief.text, /Crowds: background activity:/);

  const { handoff } = buildThreeHandoff({
    plan,
    shotsOutput: [{ start: 1, end: 48, frames: ['shot-01-01.png', 'shot-01-03.png'], cameraSamples: [] }],
    fps: 12,
    width: 1280,
    height: 720,
    includeDepth: true,
  });
  assert.equal(handoff.crowdsCue, cue);
  assert.equal(handoff.crowds.length, 2);
  assert.match(handoff.shots[0].draftPrompt, /Crowds: background activity:/);
  assert.equal(handoff.shots[0].depthVideo, 'shot-01-depth.mp4');

  // Verify MCP tool schema exposes set_crowds, add_crowd_lane, applyCrowds
  const applyTool = TOOLS.find((t) => t.name === 'studio3d_apply');
  const cmdProps = applyTool.inputSchema.properties.commands.items.properties;
  assert.ok(cmdProps.op.enum.includes('set_crowds'));
  assert.ok(cmdProps.op.enum.includes('add_crowd_lane'));
  assert.ok(cmdProps.applyCrowds);
  assert.deepEqual(cmdProps.crowds.items.properties.kind.enum, [...CROWD_KINDS]);
  assert.deepEqual(cmdProps.crowds.items.properties.loop.enum, [...CROWD_LOOPS]);
  assert.deepEqual(cmdProps.crowds.items.properties.palette.enum, [...CROWD_PALETTE_IDS]);
  assert.deepEqual(cmdProps.crowds.items.properties.vehicle.enum, [...CROWD_VEHICLES]);

  // Verify package.json ships src/studio-crowds.mjs in BOTH files AND extraResources
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  assert.ok(pkg.build.files.includes('src/studio-crowds.mjs'), 'package.json build.files must include src/studio-crowds.mjs');
  assert.ok(
    pkg.build.extraResources.some((r) => r.from === 'src/studio-crowds.mjs' && r.to === 'agent-plugin/server/studio-crowds.mjs'),
    'package.json build.extraResources must copy src/studio-crowds.mjs to agent-plugin/server/studio-crowds.mjs',
  );

  // Verify SceneViewport3D includes crowdsGroup in depthBox & NEVER tags crowdsGroup with excludeFromDepth
  const viewportSrc = fs.readFileSync(path.resolve('src/SceneViewport3D.jsx'), 'utf8');
  assert.match(viewportSrc, /crowdsGroup\.name\s*=\s*'background-crowds'/);
  assert.doesNotMatch(viewportSrc, /crowdsGroup\.userData\.excludeFromDepth\s*=\s*true/);
  assert.match(viewportSrc, /depthBox\.union\(crowdBox\)/);

  // Verify Blender parity script handles plan.crowds
  const blenderSrc = fs.readFileSync(path.resolve('electron/blender_scene.py'), 'utf8');
  assert.match(blenderSrc, /def evaluate_crowds_at\(/);
  assert.match(blenderSrc, /plan\.get\('crowds'\)/);

  // Verify SET_TEMPLATES count stayed intact (10 templates)
  assert.equal(SET_TEMPLATES.length, 10);
});
