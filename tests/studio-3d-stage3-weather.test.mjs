import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { normalizeScenePlan } from '../electron/scene-plan.mjs';
import { applySceneCommands, createSceneCommandSession, describeScene } from '../electron/scene-commands.mjs';
import { buildThreeHandoff } from '../electron/three-render.mjs';
import { buildCameraBrief } from '../src/camera-brief.mjs';
import { createProceduralPartsCache } from '../src/studio-procedural-parts.mjs';
import {
  WEATHER_KINDS,
  WEATHER_PRESETS,
  activeWeatherPresetId,
  computeWeatherFog,
  createWeatherSeeds,
  describeWeatherPrompt,
  evaluateWeatherParticle,
  normalizeWeather,
  sampleWeatherAt,
} from '../src/studio-weather.mjs';
import { TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const basePlan = () => ({
  id: 'scene-stage3-weather',
  title: 'Stage 3 Weather test',
  description: 'Testing deterministic weather, wetness, wind sway & handoff cues',
  location: 'Heritage Courtyard',
  style: 'Cinematic',
  setting: 'exterior',
  stage: { width: 24, depth: 24, spacing: 1, grid: true, snap: 0.1 },
  characters: [{ name: 'Asha', details: 'Coat', reference: '' }],
  shots: [{ id: 's1', title: 'Rain walk', action: 'Asha crosses the courtyard', camera: 'wide', movement: 'static', characterMovement: 'still', duration: 6, approval: 'approved' }],
  props: [],
});

test('plan.weather omits cleanly when clear/legacy and normalizes all weather fields', () => {
  const legacy = normalizeScenePlan(basePlan());
  assert.equal(Object.hasOwn(legacy, 'weather'), false, 'legacy scenes omit weather');

  const clear = normalizeScenePlan({ ...basePlan(), weather: { kind: 'none', intensity: 0.5, wind: 0, wetness: 0 } });
  assert.equal(Object.hasOwn(clear, 'weather'), false, 'clear weather omits plan.weather');
  assert.equal(activeWeatherPresetId(clear.weather), 'clear');

  const rainy = normalizeScenePlan({
    ...basePlan(),
    weather: { kind: 'rain', intensity: 0.8, wind: 0.5, windAngle: 410, wetness: 0.9 },
  });
  assert.deepEqual(rainy.weather, {
    kind: 'rain',
    intensity: 0.8,
    wind: 0.5,
    windAngle: 50,
    wetness: 0.9,
  });
  assert.deepEqual(normalizeScenePlan(JSON.parse(JSON.stringify(rainy))), rainy);
});

test('sampleWeatherAt and evaluateWeatherParticle are 100% deterministic forward, backward, or jumped directly to t = 3.75s', () => {
  const storm = { kind: 'rain', intensity: 0.9, wind: 0.75, windAngle: 45, wetness: 0.95 };
  const seeds = createWeatherSeeds(48);

  // Direct jump to t = 3.75 s
  const direct = sampleWeatherAt(storm, 3.75);
  const directParticles = seeds.map((s) => evaluateWeatherParticle(s, direct, [0, 0, 0]));

  // Simulate stepping forward 0 -> 3.75 s
  let forward;
  for (let i = 0; i <= 15; i += 1) forward = sampleWeatherAt(storm, i * 0.25);
  const forwardParticles = seeds.map((s) => evaluateWeatherParticle(s, forward, [0, 0, 0]));

  // Simulate scrubbing backward 6.0 -> 3.75 s
  let backward;
  for (let i = 24; i >= 15; i -= 1) backward = sampleWeatherAt(storm, i * 0.25);
  const backwardParticles = seeds.map((s) => evaluateWeatherParticle(s, backward, [0, 0, 0]));

  assert.deepEqual(direct, forward);
  assert.deepEqual(direct, backward);
  assert.deepEqual(directParticles, forwardParticles);
  assert.deepEqual(directParticles, backwardParticles);
  assert.ok(direct.particleCount > 100);
  assert.ok(direct.roughnessScale < 0.55);
  assert.ok(direct.albedoScale < 0.85);
  assert.ok(Math.hypot(direct.swayX, direct.swayZ) > 0.1);

  // Fog tightening check
  const fog = computeWeatherFog(null, { kind: 'fog', intensity: 0.8, wind: 0.1, windAngle: 0, wetness: 0.3 });
  assert.ok(fog && fog.near < 10 && fog.far < 35);
});

test('vegetation wind shader hook applies ONLY to vegetation: true materials and applyWetness is lossless', () => {
  const windUniforms = {
    uWindTime: { value: 0 },
    uWindX: { value: 0 },
    uWindZ: { value: 0 },
  };
  const cache = createProceduralPartsCache(THREE, { windUniforms });
  const leafMat = cache.getMaterial({ color: '#3b6b3e', roughness: 0.86, vegetation: true });
  const stoneMat = cache.getMaterial({ color: '#8f8b84', roughness: 0.88 });
  const lampMat = cache.getMaterial({ color: '#ffd08a', roughness: 0.2, glow: true });

  assert.equal(leafMat.customProgramCacheKey(), 'studio-veg-wind-v1');
  assert.notEqual(stoneMat.customProgramCacheKey(), 'studio-veg-wind-v1');

  const origStoneColor = stoneMat.color.getHex();
  const origStoneRough = stoneMat.roughness;
  const origLampRough = lampMat.roughness;

  // Apply wetness = 1.0 -> stone gets glossier & slightly darker; glowing lamp stays untouched
  cache.applyWetness(1.0, true);
  assert.ok(stoneMat.roughness < origStoneRough * 0.6);
  assert.notEqual(stoneMat.color.getHex(), origStoneColor);
  assert.equal(lampMat.roughness, origLampRough);

  // Restore wetness = 0 -> exact original roughness & color
  cache.applyWetness(0, true);
  assert.ok(Math.abs(stoneMat.roughness - origStoneRough) < 1e-4);
  assert.equal(stoneMat.color.getHex(), origStoneColor);

  cache.dispose();
});

test('weather descriptors flow into camera-brief.mjs and three-render.mjs shot-handoff.json', () => {
  const rainyPlan = normalizeScenePlan({
    ...basePlan(),
    weather: { kind: 'rain', intensity: 0.7, wind: 0.45, windAngle: 30, wetness: 0.85 },
  });
  const desc = describeWeatherPrompt(rainyPlan.weather);
  assert.match(desc, /steady rain/i);
  assert.match(desc, /wet reflective ground/i);
  assert.match(desc, /gusty wind/i);
  assert.equal(describeWeatherPrompt(null), '');

  const brief = buildCameraBrief(rainyPlan, 0);
  assert.equal(brief.metadata.weather, desc);
  assert.match(brief.text, /Weather: steady rain/);
  assert.match(brief.shotSummary, /steady rain/);

  const { handoff } = buildThreeHandoff({
    plan: rainyPlan,
    shotsOutput: [{ start: 1, end: 72, frames: ['shot-01-01.png'], cameraSamples: [] }],
    fps: 12,
    width: 1280,
    height: 720,
    includeDepth: true,
  });
  assert.deepEqual(handoff.weather, rainyPlan.weather);
  assert.equal(handoff.weatherCue, desc);
  assert.match(handoff.shots[0].draftPrompt, /Weather: steady rain/);
});

test('set_weather works through scene command session, undoes in 1 step, and wires MCP + packaging + Blender', () => {
  assert.equal(WEATHER_PRESETS.length, 6);
  const session = createSceneCommandSession();
  const initial = normalizeScenePlan(basePlan());
  let current = initial;
  const rev0 = session.observe(current);
  const ctx = describeScene(current, {
    link: null, selected: null, shot: current.shots[0],
    clock: { frame: 0, fps: 12, playing: false }, revision: rev0,
    canEdit: true, canCapture: true, assets: [],
  });
  assert.ok(ctx.capabilities.commands.includes('set_weather'));
  assert.equal(ctx.weather, null);

  const applied = session.mutate({
    name: 'studio3d_apply',
    args: {
      sceneId: current.id,
      revision: rev0,
      requestId: 'req-weather-1',
      commands: [{ op: 'set_weather', weather: { kind: 'snow', intensity: 0.7, wind: 0.3, windAngle: 20, wetness: 0.2 } }],
    },
    context: ctx,
    plan: current,
    commit: (next) => { current = next; },
    makeId: () => 'w-1',
    assets: [],
  });
  assert.equal(applied.status, 'completed');
  assert.equal(current.weather.kind, 'snow');

  // 1-step undo clears weather cleanly
  const ctxAfter = describeScene(current, {
    link: null, selected: null, shot: current.shots[0],
    clock: { frame: 0, fps: 12, playing: false }, revision: applied.revision,
    canEdit: true, canCapture: true, assets: [],
  });
  assert.equal(ctxAfter.weather.kind, 'snow');
  const undone = session.mutate({
    name: 'studio3d_undo',
    args: { sceneId: current.id, revision: applied.revision, requestId: 'req-weather-undo-1' },
    context: ctxAfter,
    plan: current,
    commit: (next) => { current = next; },
    makeId: () => 'w-2',
    assets: [],
  });
  assert.equal(undone.status, 'completed');
  assert.deepEqual(current, initial);

  // Reject bad weather kind
  assert.throws(() => applySceneCommands(initial, [
    { op: 'set_weather', weather: { kind: 'lava' } },
  ], () => 'x'), /weather kind/i);

  // MCP tools + package.json + blender_scene.py parity checks
  const applyTool = TOOLS.find((t) => t.name === 'studio3d_apply');
  const cmdProps = applyTool.inputSchema.properties.commands.items.properties;
  assert.ok(cmdProps.op.enum.includes('set_weather'));
  assert.deepEqual(cmdProps.weather.properties.kind.enum, [...WEATHER_KINDS]);

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.build.files.includes('src/studio-weather.mjs'), 'package.json build.files includes studio-weather.mjs');
  assert.ok(pkg.build.extraResources.some((e) => e.from === 'src/studio-weather.mjs'), 'package.json build.extraResources includes studio-weather.mjs');

  const py = readFileSync(join(ROOT, 'electron', 'blender_scene.py'), 'utf8');
  assert.ok(py.includes('weather_wetness'), 'blender_scene.py reads weather wetness');
  const vp = readFileSync(join(ROOT, 'src', 'SceneViewport3D.jsx'), 'utf8');
  assert.ok(vp.includes('excludeFromDepth'), 'SceneViewport3D tags & hides excludeFromDepth particles in Z-Depth');
});
