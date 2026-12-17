import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { glbInfo, rigAdvice, rigCheckLines } from '../src/glb-info.mjs';
import { normalizeScenePlan } from '../electron/scene-plan.mjs';
import { writeFileSync } from 'node:fs';
import { Group, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createActorPose } from '../src/scene-actor-pose.mjs';
import { strideOf } from '../src/walk-sync.mjs';

// Issue #190: Rig this character. A bundled CC0 body (tests/fixtures/rig) goes through electron/blender_rig.py.
const here = path.dirname(fileURLToPath(import.meta.url));
const body = path.join(here, 'fixtures', 'rig', 'makehuman-body-small.glb');
const script = path.join(here, '..', 'electron', 'blender_rig.py');
const sceneScript = path.join(here, '..', 'electron', 'blender_scene.py');
const MIXAMO = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  ...['Left', 'Right'].flatMap((s) => ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase'].map((b) => s + b))];

test('a GLB says whether it is rigged, without loading the model', () => {
  const info = glbInfo(readFileSync(body));
  assert.equal(info.rigged, false);
  assert.equal(info.meshes, 1);
  assert.deepEqual(info.clips, []);
  assert.throws(() => glbInfo(Buffer.from('not a model at all')), /not a GLB/);
});

test('the rig check card reads the report in plain words', () => {
  const good = { ok: true, points_with_no_bone: 0, bones_with_no_points: [], edges_over_2x_in_bend_pct: 0.3, foot_drift_when_hips_drop_pct_of_height: 0 };
  assert.deepEqual(rigCheckLines(good).map((l) => l.ok), [true, true, true, true]);
  assert.match(rigCheckLines(good)[2].text, /Stretch in bends: 0.3 % \(good under 1 %\)/);
  assert.equal(rigAdvice(good), '');
  const armsDown = { ...good, ok: false, edges_over_2x_in_bend_pct: 2.4 };
  assert.equal(rigCheckLines(armsDown)[2].ok, false);
  assert.match(rigAdvice(armsDown), /arms away from the body|A-pose/);
  assert.match(rigAdvice({ ...good, ok: false, points_with_no_bone: 12 }), /no bone/);
});

test('the saved plan keeps the model before rigging, so the person can go back to it', () => {
  const plan = normalizeScenePlan({ title: 'Rig', characters: [{ name: 'Surya', model: 'D:\\m\\surya-rig-v001\\rigged.glb', originalModel: 'D:\\m\\surya.glb' }], shots: [{ title: 'A', duration: 4 }] });
  assert.equal(plan.characters[0].originalModel, 'D:\\m\\surya.glb');
  assert.equal(normalizeScenePlan({ characters: [{ name: 'S', originalModel: 'D:\\m\\surya.glb' }], shots: [{ title: 'A', duration: 4 }] }).characters[0].originalModel, undefined, 'no original without a model');
  assert.equal(normalizeScenePlan({ characters: [{ name: 'S', model: 'a.glb', originalModel: 'evil.exe' }], shots: [{ title: 'A', duration: 4 }] }).characters[0].originalModel, undefined);
});

// Blender: FLOWS_TEST_BLENDER (blender.exe, or a Python with the bpy module), else `blender` on the PATH.
function findBlender() {
  for (const candidate of [process.env.FLOWS_TEST_BLENDER, 'blender'].filter(Boolean)) {
    try { execFileSync(candidate, candidate.includes('python') ? ['-c', 'import bpy'] : ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 60000 }); return candidate; } catch { /* next */ }
  }
  return '';
}

function runBlender(blender, args, label) {
  try {
    execFileSync(blender, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 300000 });
  } catch (error) {
    const err = String(error?.stderr || '').trim();
    const out = String(error?.stdout || '').trim();
    const detail = err || out.split(/\r?\n/).slice(-20).join('\n') || error.message;
    throw new Error(`${label} failed (exit ${error?.status ?? 'unknown'}):\n${detail}`);
  }
}

// The left foot's slide (metres) over the frames it is on the ground.
function plantedSlide(points) {
  const low = Math.min(...points.map((p) => p.y)) + 0.003;
  let worst = 0;
  for (let i = 1; i < points.length; i++) if (points[i - 1].y < low && points[i].y < low) worst = Math.max(worst, points[i].distanceTo(points[i - 1]));
  return worst;
}

test('Rig this character: 22 Mixamo bones, every point skinned, low stretch, planted feet, bend pictures, a walk that follows a path', async (t) => {
  const blender = findBlender();
  if (!blender) { t.skip('Blender is not installed (set FLOWS_TEST_BLENDER)'); return; }
  const out = mkdtempSync(path.join(tmpdir(), 'rig-'));
  const python = blender.includes('python');
  const args = python ? [script, '--', body, out, '--engine', 'CYCLES']
    : ['--background', '--factory-startup', '--python-exit-code', '1', '--python', script, '--', body, out, '--engine', 'CYCLES'];
  runBlender(blender, args, 'Blender rig script');
  const report = JSON.parse(readFileSync(path.join(out, 'report.json'), 'utf8'));
  assert.equal(report.ok, true);
  assert.equal(report.bones, 22);
  assert.equal(report.points_with_no_bone, 0);
  assert.deepEqual(report.bones_with_no_points, []);
  assert.ok(report.edges_over_2x_in_bend_pct < 1, `stretch ${report.edges_over_2x_in_bend_pct} %`);
  assert.ok(report.foot_drift_when_hips_drop_pct_of_height < 0.5);
  for (const picture of report.bend_pictures) assert.ok(existsSync(path.join(out, picture)), picture);
  const rigged = glbInfo(readFileSync(path.join(out, 'rigged.glb')));
  assert.equal(rigged.rigged, true);
  for (const bone of MIXAMO) assert.ok(rigged.boneNames.includes(bone), `bone ${bone}`);
  assert.equal(glbInfo(readFileSync(body)).rigged, false, 'the original model is left as it was');

  // The walk clip: in the 3D view, an actor walking a path one stride per loop keeps the planted foot still.
  assert.deepEqual(rigged.clips, ['walk']);
  const { stride_m: stride, planted_foot_slide_pct_of_height: slidePct } = report.walk_clip;
  assert.ok(slidePct < 0.5, `walk slide ${slidePct} %`);
  const bytes = readFileSync(path.join(out, 'rigged.glb'));
  const gltf = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  const actor = new Group(); actor.add(gltf.scene);
  const pose = createActorPose(gltf.scene, gltf.animations.find((clip) => clip.name === 'walk'), true);
  const foot = gltf.scene.getObjectByName('LeftFoot');
  const viewport = [];
  for (let i = 0; i <= 96; i++) {
    const walked = (stride * 2 * i) / 96;
    actor.position.z = walked; // heading 0 walks toward +Z, the way the model faces
    pose.seek(0, walked, strideOf(stride, pose.measuredStride));
    actor.updateMatrixWorld(true);
    viewport.push(foot.getWorldPosition(new Vector3()));
  }
  assert.ok(plantedSlide(viewport) < 0.005 * report.height_m, `3D view foot slide ${plantedSlide(viewport)} m`);

  // The same in Blender: blender_scene.py builds a shot with the actor on a path (stills and video skipped: no GPU needed).
  const plan = normalizeScenePlan({ title: 'Walk', fps: 24, characters: [{ name: 'Body', model: path.join(out, 'rigged.glb'), animation: 'walk', stride }],
    shots: [{ title: 'Walk', duration: 3, actorPaths: [{ actor: 0, keys: [[0, 0, 0], [3, 0, stride * 3]] }] }] });
  const planFile = path.join(out, 'plan.json');
  writeFileSync(planFile, JSON.stringify(plan));
  const sceneDir = mkdtempSync(path.join(tmpdir(), 'rig-scene-'));
  const build = `import sys
src = open(${JSON.stringify(sceneScript)}, encoding='utf-8').read().replace('bpy.ops.render.render(', '(lambda **k: None)(')
exec(compile(src, ${JSON.stringify(sceneScript)}, 'exec'), {'__name__': '__main__', '__file__': ${JSON.stringify(sceneScript)}})
import bpy
arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
sc = bpy.context.scene
pts = []
for f in range(sc.frame_start, sc.frame_end + 1):
    sc.frame_set(f)
    p = arm.matrix_world @ arm.pose.bones['LeftFoot'].head
    pts.append([p.x, p.z, -p.y])
open(${JSON.stringify(path.join(sceneDir, 'foot.json'))}, 'w').write(__import__('json').dumps(pts))
`;
  runBlender(blender, python ? ['-c', build, '--', planFile, sceneDir]
    : ['--background', '--factory-startup', '--python-exit-code', '1', '--python-expr', build, '--', planFile, sceneDir], 'Blender scene builder');
  const inBlender = JSON.parse(readFileSync(path.join(sceneDir, 'foot.json'), 'utf8')).map(([x, y, z]) => new Vector3(x, y, z));
  assert.ok(inBlender.length >= 70);
  assert.ok(inBlender.at(-1).z - inBlender[0].z > stride * 2, 'the actor walked the path');
  assert.ok(plantedSlide(inBlender) < 0.005 * report.height_m, `Blender foot slide ${plantedSlide(inBlender)} m`);
});
