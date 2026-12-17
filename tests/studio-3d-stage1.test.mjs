import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { normalizeScenePlan, sceneLimits } from '../electron/scene-plan.mjs';
import { applySceneCommands, applySetTemplate, createSceneCommandSession, describeScene } from '../electron/scene-commands.mjs';
import {
  INSTANCING_THRESHOLD,
  MAX_ASSEMBLY_PARTS,
  MAX_ASSEMBLY_TRIANGLES,
  PART_SHAPES,
  buildAssemblyInto,
  computeAssemblyBounds,
  createCrossPropInstanceLayer,
  createProceduralPartsCache,
  estimateAssemblyTriangles,
  normalizeAssemblyPart,
  planCrossPropBatches,
  validateAssemblyParts,
} from '../src/studio-procedural-parts.mjs';
import { SET_TEMPLATES, SET_TEMPLATE_IDS, getSetTemplate, listSetTemplateSummaries } from '../src/studio-set-templates.mjs';
import { assemblyPreviewSvgString, projectAssemblyIso } from '../src/studio-prop-previews.mjs';
import { TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const basePlan = () => ({
  id: 'scene-stage1',
  title: 'Stage 1 test scene',
  description: 'Testing procedural assemblies and set templates',
  location: 'Backlot',
  style: 'Cinematic',
  setting: 'exterior',
  characters: [{ name: 'Asha', details: 'Red jacket', reference: '' }],
  shots: [{ id: 's1', title: 'Opening', action: 'Asha enters', camera: 'wide', movement: 'static', characterMovement: 'still', duration: 4, approval: 'approved' }],
});

test('legacy box-only assembly scenes normalize identically with zero extra keys', () => {
  const legacyProp = {
    id: 'bench-1',
    kind: 'assembly',
    name: 'Legacy Bench',
    x: 2,
    y: -1,
    file: '',
    credit: 'Original',
    parts: [
      { at: [0, 0.25, 0], size: [1.5, 0.1, 0.5], color: '#8a6440' },
      { at: [0, 0.8, 0], size: [0.2, 0.2, 0.2], color: '#ffdd99', glow: true },
      { at: [0, 0.5, 0], size: [0.5, 0.5, 0.5], color: '#778899', shape: 'box', rotation: [0, 0, 0], opacity: 1 },
    ],
  };
  const normalized = normalizeScenePlan({ ...basePlan(), props: [legacyProp] });
  assert.deepEqual(normalized.props[0].parts, [
    { at: [0, 0.25, 0], size: [1.5, 0.1, 0.5], color: '#8a6440' },
    { at: [0, 0.8, 0], size: [0.2, 0.2, 0.2], color: '#ffdd99', glow: true },
    { at: [0, 0.5, 0], size: [0.5, 0.5, 0.5], color: '#778899' },
  ]);
  assert.deepEqual(normalizeScenePlan(JSON.parse(JSON.stringify(normalized))), normalized);
});

test('LIMITS.props is 240 and all 6 procedural shapes, rotations & material params validate', () => {
  assert.equal(sceneLimits.props, 240);
  const parts = PART_SHAPES.map((shape, idx) => ({
    at: [idx * 1.5, 0.5, 0],
    size: [1, 1, 1],
    color: '#6b8fa8',
    shape,
    rotation: [15 * idx, 30, -10],
    roughness: 0.45,
    metalness: 0.3,
    opacity: idx === 5 ? 0.4 : 1,
    ...(idx === 2 ? { vegetation: true } : {}),
    ...(idx === 3 ? { glow: true } : {}),
  }));
  const normalized = normalizeScenePlan({
    ...basePlan(),
    props: [{ id: 'shapes-1', kind: 'assembly', name: 'Shape sampler', x: 0, y: 0, parts }],
  });
  const saved = normalized.props[0].parts;
  assert.equal(saved.length, 6);
  assert.equal(saved[0].shape, undefined, 'default box shape is omitted');
  assert.equal(saved[1].shape, 'cylinder');
  assert.equal(saved[2].shape, 'cone');
  assert.equal(saved[2].vegetation, true);
  assert.equal(saved[3].shape, 'sphere');
  assert.equal(saved[3].glow, true);
  assert.equal(saved[4].shape, 'capsule');
  assert.equal(saved[5].shape, 'torus');
  assert.equal(saved[5].opacity, 0.4);
  assert.deepEqual(saved[1].rotation, [15, 30, -10]);
  assert.equal(saved[1].roughness, 0.45);
  assert.equal(saved[1].metalness, 0.3);

  // Reject bad shape, bad opacity, bad roughness, >256 parts, and >20,000 triangles
  assert.equal(normalizeAssemblyPart({ at: [0, 0, 0], size: [1, 1, 1], color: '#112233', shape: 'dodecahedron' }), null);
  assert.equal(normalizeAssemblyPart({ at: [0, 0, 0], size: [1, 1, 1], color: '#112233', opacity: 0.01 }), null);
  assert.equal(normalizeAssemblyPart({ at: [0, 0, 0], size: [1, 1, 1], color: '#112233', roughness: 1.5 }), null);
  assert.equal(normalizeAssemblyPart({ at: [0, 0, 0], size: [1, 1, 1], color: '#112233', metalness: -0.1 }), null);
  assert.equal(validateAssemblyParts(Array(MAX_ASSEMBLY_PARTS + 1).fill({ at: [0, 0, 0], size: [1, 1, 1], color: '#112233' })), null);

  // 60 toruses = 21,600 triangles > 20,000 budget
  const tooHeavy = Array(60).fill({ at: [0, 0, 0], size: [1, 1, 1], color: '#112233', shape: 'torus' });
  assert.ok(estimateAssemblyTriangles(tooHeavy) > MAX_ASSEMBLY_TRIANGLES);
  assert.equal(validateAssemblyParts(tooHeavy), null);
  assert.throws(() => normalizeScenePlan({
    ...basePlan(),
    props: [{ kind: 'assembly', name: 'Too heavy', parts: tooHeavy }],
  }), /invalid geometry/);
});

test('all 10 curated set templates pass normalizeScenePlan, have rich shapes, and render valid isometric SVGs', () => {
  assert.equal(SET_TEMPLATES.length, 10);
  assert.equal(SET_TEMPLATE_IDS.length, 10);
  assert.equal(listSetTemplateSummaries().length, 10);

  for (const tpl of SET_TEMPLATES) {
    assert.ok(getSetTemplate(tpl.id) === tpl, `lookup for ${tpl.id}`);
    const applied = applySetTemplate(basePlan(), tpl.id);
    const normalized = normalizeScenePlan(applied);
    assert.ok(normalized.props.length >= 6 && normalized.props.length <= sceneLimits.props, `${tpl.id} prop count in range`);
    assert.equal(normalized.characters.length, 1, `${tpl.id} preserves characters`);
    assert.equal(normalized.shots.length, 1, `${tpl.id} preserves shots`);
    assert.equal(normalized.shots[0].approval, 'draft');
    assert.ok(normalized.cameras?.some((c) => c.id === `set-${tpl.id}`), `${tpl.id} adds framing camera`);

    // Ensure every template uses procedural non-box shapes
    const nonBoxParts = normalized.props.flatMap((p) => p.parts || []).filter((part) => part.shape && part.shape !== 'box');
    assert.ok(nonBoxParts.length >= 4, `${tpl.id} uses rich non-box shapes`);

    // Isometric SVG preview renders cleanly with zero NaN
    const projected = projectAssemblyIso(tpl.previewParts, { width: 112, height: 72 });
    assert.ok(projected.faces.length >= 4, `${tpl.id} preview produces SVG polygons`);
    const svg = assemblyPreviewSvgString(tpl.previewParts, { width: 112, height: 72 });
    assert.ok(svg.startsWith('<svg') && !svg.includes('NaN'), `${tpl.id} preview SVG is valid`);
  }
});

test('projectAssemblyIso produces valid non-NaN SVG polygons for all 6 procedural shapes and rotations', () => {
  for (const shape of PART_SHAPES) {
    const projected = projectAssemblyIso([
      { at: [0, 0.5, 0], size: [1.2, 1.4, 0.9], color: '#5c8ab5', shape, rotation: [15, 25, 0], opacity: 0.8 },
    ], { width: 96, height: 64 });
    assert.ok(projected.faces.length > 0, `shape ${shape} produces faces`);
    for (const face of projected.faces) {
      assert.ok(face.points && !face.points.includes('NaN'), `shape ${shape} has finite points`);
    }
    const svg = assemblyPreviewSvgString([{ at: [0, 0.5, 0], size: [1, 1, 1], color: '#5c8ab5', shape }]);
    assert.ok(svg.includes('<polygon') && !svg.includes('NaN'));
  }
});

test('apply_set_template works through scene command session and undoes cleanly in 1 step', () => {
  const session = createSceneCommandSession();
  const initial = normalizeScenePlan({
    ...basePlan(),
    props: [{ id: 'existing-1', kind: 'box', name: 'Hero Crate', x: 1, y: 2 }],
  });
  let current = initial;
  const rev0 = session.observe(current);
  const ctx = describeScene(current, {
    link: null, selected: null, shot: current.shots[0],
    clock: { frame: 0, fps: 12, playing: false }, revision: rev0,
    canEdit: true, canCapture: true, assets: [],
  });
  assert.ok(ctx.capabilities.commands.includes('apply_set_template'));
  assert.equal(ctx.setTemplates.length, 10);

  let idSeq = 0;
  const applied = session.mutate({
    name: 'studio3d_apply',
    args: {
      sceneId: current.id,
      revision: rev0,
      requestId: 'req-apply-set-1',
      commands: [{ op: 'apply_set_template', templateId: 'heritage-courtyard', replaceProps: true }],
    },
    context: ctx,
    plan: current,
    commit: (next) => { current = next; },
    makeId: () => `id-${++idSeq}`,
    assets: [],
  });
  assert.equal(applied.status, 'completed');
  assert.equal(applied.results[0].templateId, 'heritage-courtyard');
  assert.ok(current.props.length >= 10);
  assert.equal(current.lighting, 'golden');
  assert.equal(current.characters[0].name, 'Asha');

  // 1-step undo restores exact initial plan including the original Hero Crate
  const ctxAfter = describeScene(current, {
    link: null, selected: null, shot: current.shots[0],
    clock: { frame: 0, fps: 12, playing: false }, revision: applied.revision,
    canEdit: true, canCapture: true, assets: [],
  });
  const undone = session.mutate({
    name: 'studio3d_undo',
    args: { sceneId: current.id, revision: applied.revision, requestId: 'req-undo-set-1' },
    context: ctxAfter,
    plan: current,
    commit: (next) => { current = next; },
    makeId: () => `id-${++idSeq}`,
    assets: [],
  });
  assert.equal(undone.status, 'completed');
  assert.deepEqual(current, initial);

  // Append mode (replaceProps: false) keeps existing props
  const appended = applySceneCommands(initial, [
    { op: 'apply_set_template', templateId: 'cafe-diner', replaceProps: false },
  ], () => `a-${++idSeq}`);
  assert.equal(appended.plan.props[0].id, 'existing-1');
  assert.ok(appended.plan.props.length > initial.props.length);

  // Reject invalid template ID
  assert.throws(() => applySceneCommands(initial, [
    { op: 'apply_set_template', templateId: 'nonexistent-world' },
  ], () => 'x'), /set template ID/i);
});

test('InstancedMesh batching reduces draw calls within assemblies and across repeated static props, and disposes cleanly', () => {
  const cache = createProceduralPartsCache(THREE);
  const group = new THREE.Group();

  // Single prop with 12 repeated identical cylinders -> 1 InstancedMesh draw call
  const colonnadeParts = Array.from({ length: 12 }, (_, i) => ({
    at: [i * 2, 1.5, 0],
    size: [0.4, 3, 0.4],
    color: '#c4a684',
    shape: 'cylinder',
    roughness: 0.85,
  }));
  const built = buildAssemblyInto(THREE, group, colonnadeParts, cache);
  assert.equal(built.instancedBatches, 1);
  assert.equal(built.drawCalls, 1);
  assert.equal(group.children.filter((c) => c.isInstancedMesh).length, 1);

  // Rotation-aware bounds check
  const rotatedBounds = computeAssemblyBounds([{ at: [0, 0, 0], size: [4, 1, 1], color: '#ffffff', rotation: [0, 0, 90] }]);
  assert.ok(Math.abs((rotatedBounds.max[1] - rotatedBounds.min[1]) - 4) < 1e-3);

  // Cross-prop batching on a real curated set template (Forest Trail has many repeated Pine Trees & Boulders)
  const forestPlan = applySetTemplate(basePlan(), 'forest-trail');
  const planned = planCrossPropBatches(forestPlan.props);
  assert.ok(planned.groups.length >= 2, 'Forest Trail batches repeated trees/boulders');
  assert.ok(planned.batchedIndices.size >= INSTANCING_THRESHOLD * 2);

  const propsGroup = new THREE.Group();
  for (const prop of forestPlan.props) {
    const root = new THREE.Group();
    buildAssemblyInto(THREE, root, prop.parts, cache, { allowPointLights: false });
    propsGroup.add(root);
  }
  const layer = createCrossPropInstanceLayer(THREE, forestPlan.props, propsGroup, cache);
  assert.ok(layer.batchCount >= 2);
  layer.sync(forestPlan.props, null);

  // Selected batched prop becomes individually visible for TransformControls while non-selected stay hidden
  const firstBatched = [...layer.batchedIndices][0];
  assert.equal(propsGroup.children[firstBatched].children[0].visible, false);
  layer.sync(forestPlan.props, firstBatched);
  assert.equal(propsGroup.children[firstBatched].children[0].visible, true);

  cache.dispose();
  assert.equal(cache.geometryCount, 0);
  assert.equal(cache.materialCount, 0);
});

test('MCP tools schema, package.json files + extraResources, and blender_scene.py parity are wired', () => {
  const applyTool = TOOLS.find((t) => t.name === 'studio3d_apply');
  assert.ok(applyTool, 'studio3d_apply exists');
  const cmdProps = applyTool.inputSchema.properties.commands.items.properties;
  assert.ok(cmdProps.op.enum.includes('apply_set_template'));
  assert.deepEqual(cmdProps.templateId.enum, [...SET_TEMPLATE_IDS]);

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const files = pkg.build.files;
  const extras = pkg.build.extraResources;
  for (const rel of ['src/studio-procedural-parts.mjs', 'src/studio-set-templates.mjs']) {
    assert.ok(files.includes(rel), `package.json build.files must include ${rel}`);
    assert.ok(extras.some((entry) => entry.from === rel), `package.json build.extraResources must include ${rel}`);
  }

  const py = readFileSync(join(ROOT, 'electron', 'blender_scene.py'), 'utf8');
  const defIdx = py.indexOf('def add_part_primitive(');
  const callIdx = py.indexOf('add_part_primitive(', defIdx + 25);
  assert.ok(defIdx > 0 && callIdx > defIdx, 'add_part_primitive is defined before it is called');
  for (const shape of ['cylinder', 'cone', 'sphere', 'capsule', 'torus']) {
    assert.ok(py.includes(`shape == '${shape}'`), `blender_scene.py supports ${shape}`);
  }
});
