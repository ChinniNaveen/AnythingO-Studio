import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { actorAt } from '../src/actor-path.mjs';
import { puppetPoseAt } from '../src/actor-puppet.mjs';
import {
  CAMERA_BEZIER_PRESETS,
  CAMERA_LEGACY_EASES,
  CAMERA_SPEED_CURVE_PRESETS,
  cameraAt,
  cameraShudderOffset,
  dollyZoomFov,
  easeValue,
  remapTime,
  unmapTime,
} from '../src/camera-motion.mjs';
import { normalizeScenePlan } from '../electron/scene-plan.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sceneScript = path.join(here, '..', 'electron', 'blender_scene.py');
const photorealScript = path.join(here, '..', 'electron', 'blender_photoreal.py');
const DEFAULT_BLENDER = 'C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe';

function findBlender() {
  for (const candidate of [process.env.FLOWS_TEST_BLENDER, DEFAULT_BLENDER, 'blender'].filter(Boolean)) {
    try {
      execFileSync(candidate, candidate.includes('python') ? ['-c', 'import bpy'] : ['--version'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 60000,
      });
      return candidate;
    } catch { /* try next */ }
  }
  return '';
}

function runBlender(blender, args, timeout = 300000) {
  return execFileSync(blender, ['--background', '--factory-startup', '--python-exit-code', '1', ...args], {
    encoding: 'utf8',
    windowsHide: true,
    timeout,
  });
}

function runSceneBuild(blender, plan, dir) {
  const planFile = path.join(dir, 'plan.json');
  writeFileSync(planFile, JSON.stringify(plan, null, 2));
  runBlender(blender, ['--python', sceneScript, '--', planFile, dir]);
  return JSON.parse(readFileSync(path.join(dir, 'renders.json'), 'utf8'));
}

function inspectBlend(blender, blendFile, expr) {
  const out = path.join(path.dirname(blendFile), `inspect-${Math.random().toString(36).slice(2)}.json`);
  const script = `import bpy, json, math\nfrom mathutils import Vector\nOUT_PATH = ${JSON.stringify(out)}\n${expr}\n`;
  runBlender(blender, [blendFile, '--python-expr', script]);
  return JSON.parse(readFileSync(out, 'utf8'));
}

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const near = (actual, expected, tol = 1e-9, label = '') => {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)})`);
};

function extractCameraParityBlock(source) {
  const match = /# --- camera-motion parity begin ---[\s\S]*?# --- camera-motion parity end ---/.exec(source);
  assert.ok(match, 'blender_scene.py defines camera-motion parity block');
  return match[0];
}

test('blender_scene.py camera_at and actor_at match JS camera-motion.mjs and actor-path.mjs bit-for-bit', (t) => {
  const blender = findBlender();
  if (!blender) { t.skip('Blender is not installed'); return; }
  const source = readFileSync(sceneScript, 'utf8');
  const actorFn = /^def actor_at\(.*?(?=^\S)/ms.exec(source)?.[0];
  assert.ok(actorFn, 'blender_scene.py defines actor_at');
  const funcs = `${actorFn}\n\n${extractCameraParityBlock(source)}`;

  const cases = [
    {
      baseCamera: { position: [0, 18, 12], target: [0, 18, 0], fov: 45 },
      shot: {
        duration: 4,
        cameraKeys: [
          { time: 0, position: [10, 20, 12], target: [0, 18, 0], fov: 28, ease: 'linear' },
          { time: 1.5, position: [6, 19, 4], target: [0, 18, -4], fov: 40, ease: 'ease-in' },
          { time: 3.0, position: [2, 16, -2], target: [0, 12, -8], fov: 55, ease: 'ease-out' },
          { time: 4.0, position: [-2, 18, -10], target: [0, 18, -12], fov: 65, ease: 'ease-in-out' },
        ],
        cameraShake: { preset: 'impact', impactAt: 1.2 },
      },
      actorPositions: [[0, 18, 2]],
      shotIndex: 2,
      times: [0, 0.5, 1.19, 1.2, 1.35, 2.25, 3.5, 4.0],
    },
    {
      baseCamera: null,
      shot: {
        duration: 3.5,
        camera: 'wide',
        movement: 'static',
        cameraFollow: { actor: 0, mode: 'track', offset: [2.5, 1.8, 4.0] },
        cameraShake: { preset: 'urgent' },
      },
      actorPositions: [[1.2, 18, -5.4]],
      shotIndex: 0,
      times: [0, 0.75, 1.75, 3.25],
    },
    {
      baseCamera: { position: [0, 19.5, -12], target: [0, 18, 0], fov: 35 },
      shot: {
        duration: 3.0,
        cameraFollow: { actor: 1, mode: 'aim' },
        cameraShake: { preset: 'subtle', impactAt: 2.0 },
      },
      actorPositions: [[0, 18, 0], [-0.8, 12.5, -6.0]],
      shotIndex: 4,
      times: [0, 1.5, 2.05, 2.9],
    },
  ];

  const actorCases = [
    { keys: [[0, 0, 18, 8], [2, 1, 18, -2], [4, 1, 14, -8]], fallAt: 1.5, times: [0, 1.0, 1.5, 2.0, 3.0, 5.0] },
    { keys: [[0, -2, 4], [2, 3, -4]], fallAt: null, times: [0, 1.0, 2.0, 3.0] },
    { keys: [[0, 0, 0, 0], [2, 0, 0, 4]], fallAt: 1.0, times: [0.5, 1.0, 2.0, 10.0] },
  ];

  const pyScript = `import json, math
${funcs}
cam_cases = json.loads(${JSON.stringify(JSON.stringify(cases))})
cam_out = []
for c in cam_cases:
    cam_out.append([list(camera_at(c['baseCamera'], c['shot'], sec, c['actorPositions'], c['shotIndex'])) for sec in c['times']])
act_cases = json.loads(${JSON.stringify(JSON.stringify(actorCases))})
act_out = []
for c in act_cases:
    act_out.append([list(actor_at(c['keys'], sec, c['fallAt'])) for sec in c['times']])
print('PARITY_JSON:' + json.dumps({'cam': cam_out, 'act': act_out}))
`;
  const stdout = runBlender(blender, ['--python-expr', pyScript]);
  const line = stdout.split(/\r?\n/).find((l) => l.startsWith('PARITY_JSON:'));
  assert.ok(line, 'Blender printed parity JSON');
  const parsed = JSON.parse(line.slice('PARITY_JSON:'.length));

  cases.forEach((c, ci) => {
    c.times.forEach((sec, ti) => {
      const [pyPos, pyTgt, pyFov, pyRoll] = parsed.cam[ci][ti];
      const js = cameraAt(c.baseCamera, c.shot, sec, c.actorPositions, c.shotIndex);
      for (let a = 0; a < 3; a++) {
        near(pyPos[a], js.position[a], 1e-12, `case ${ci} t=${sec} pos[${a}]`);
        near(pyTgt[a], js.target[a], 1e-12, `case ${ci} t=${sec} target[${a}]`);
      }
      near(pyFov, js.fov, 1e-12, `case ${ci} t=${sec} fov`);
      near(pyRoll, js.roll, 1e-12, `case ${ci} t=${sec} roll`);
    });
  });

  actorCases.forEach((c, ci) => {
    c.times.forEach((sec, ti) => {
      const [px, py, pz, heading, distance, speed, falling] = parsed.act[ci][ti];
      const js = actorAt(c.keys, sec, c.fallAt !== null ? { fallAt: c.fallAt } : {});
      near(px, js.x, 1e-12, `actor ${ci} t=${sec} x`);
      near(py, js.y, 1e-12, `actor ${ci} t=${sec} y`);
      near(pz, js.z, 1e-12, `actor ${ci} t=${sec} z`);
      near(heading, js.heading, 1e-12, `actor ${ci} t=${sec} heading`);
      near(distance, js.distance, 1e-12, `actor ${ci} t=${sec} distance`);
      near(speed, js.speed, 1e-12, `actor ${ci} t=${sec} speed`);
      assert.equal(Boolean(falling), js.falling);
    });
  });
});

test('Blender 5.3 (a): hinged bridge deck anchored at far edge swings down at t=1.5s, stays deterministic, and exports photoreal depth', (t) => {
  const blender = findBlender();
  if (!blender) { t.skip('Blender is not installed'); return; }
  const dir1 = mkdtempSync(path.join(tmpdir(), 'cinema-hinge-1-'));
  const dir2 = mkdtempSync(path.join(tmpdir(), 'cinema-hinge-2-'));
  try {
    const plan = normalizeScenePlan({
      title: 'Hinged Bridge Test',
      fps: 24,
      setting: 'exterior',
      lighting: 'moonlight',
      stage: { width: 40, depth: 40 },
      characters: [],
      cameras: [
        { id: 'hero', name: 'Hero Wide', position: [18, 16, 4], target: [0, 14, 0], fov: 50, near: 0.1, far: 500 },
      ],
      shots: [
        { id: 'collapse', title: 'Bridge Collapse', duration: 3.5, cameraId: 'hero' },
      ],
      props: [
        {
          kind: 'assembly',
          name: 'Far Tower',
          x: 0,
          y: 9,
          elevation: 0,
          parts: [{ at: [0, 12, 0], size: [8, 24, 6], color: '#4a5568' }],
          physics: { mode: 'static' },
        },
        {
          kind: 'assembly',
          name: 'Near Tower',
          x: 0,
          y: -9,
          elevation: 0,
          parts: [{ at: [0, 10, 0], size: [8, 20, 6], color: '#4a5568' }],
          physics: { mode: 'static' },
        },
        {
          kind: 'assembly',
          name: 'Bridge deck',
          x: 0,
          y: 0,
          elevation: 18,
          parts: [
            { at: [0, 0, 0], size: [2.4, 0.3, 12], color: '#5c6670' },
            { at: [-1.15, 0.45, 0], size: [0.1, 0.6, 12], color: '#3b434b' },
            { at: [1.15, 0.45, 0], size: [0.1, 0.6, 12], color: '#3b434b' },
          ],
          physics: { mode: 'hinged', hingeEdge: 'far', shot: 'collapse', at: 1.5, push: 'gentle', toward: 'front' },
        },
      ],
    });

    const renders1 = runSceneBuild(blender, plan, dir1);
    assert.ok(Array.isArray(renders1.physics) && renders1.physics.length === 1);
    assert.equal(renders1.physics[0].prop, 'Bridge deck');
    assert.equal(renders1.physics[0].physics, 'hinged');
    assert.equal(renders1.physics[0].hingeEdge, 'far');
    assert.equal(renders1.physics[0].startFrame, 37);
    assert.equal(renders1.physics[0].push, 'gentle');

    for (const file of renders1.shots[0].frames) {
      const full = path.join(dir1, file);
      assert.ok(existsSync(full) && statSync(full).size > 500, `rendered still ${file} exists and is non-empty`);
    }

    const inspectExpr = `
sc = bpy.context.scene
deck = sc.objects[${JSON.stringify(renders1.physics[0].pieces[0])}]
anchor = sc.objects.get('Bridge deck - hinge anchor')
sc.frame_set(1)
pts = [deck.matrix_world @ Vector(c) for c in deck.bound_box]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
centre = (lo + hi) / 2
far_local = deck.matrix_world.inverted() @ Vector((centre.x, hi.y, centre.z))
near_local = deck.matrix_world.inverted() @ Vector((centre.x, lo.y, centre.z))
samples = {}
for f in (1, 36, 48, 60, 72, sc.frame_end):
    sc.frame_set(f)
    samples[str(f)] = {
        'far': list(deck.matrix_world @ far_local),
        'near': list(deck.matrix_world @ near_local),
    }
json.dump({
    'samples': samples,
    'endFrame': sc.frame_end,
    'anchorHidden': bool(anchor and anchor.hide_render),
    'engine': sc.render.engine,
}, open(OUT_PATH, 'w'))
`;
    const data1 = inspectBlend(blender, path.join(dir1, 'scene.blend'), inspectExpr);
    assert.equal(data1.anchorHidden, true, 'hinge anchor is hidden from render');

    const endKey = String(data1.endFrame);
    // Held motionless until t = 1.5s (frame 36)
    assert.ok(dist3(data1.samples['1'].far, data1.samples['36'].far) < 1e-4, 'far edge motionless before trigger');
    assert.ok(dist3(data1.samples['1'].near, data1.samples['36'].near) < 1e-4, 'near edge motionless before trigger');
    // After trigger: far edge stays anchored (< 0.15 m) while near edge drops > 2 m
    const farDrift = dist3(data1.samples['1'].far, data1.samples[endKey].far);
    const nearDrop = data1.samples['1'].near[2] - data1.samples[endKey].near[2];
    assert.ok(farDrift < 0.15, `far edge stayed anchored (drift ${farDrift.toFixed(4)} m < 0.15 m)`);
    assert.ok(nearDrop > 2.0, `near edge swung downward (dropped ${nearDrop.toFixed(2)} m > 2.0 m)`);

    // Determinism check: second build produces identical baked motion
    runSceneBuild(blender, plan, dir2);
    const data2 = inspectBlend(blender, path.join(dir2, 'scene.blend'), inspectExpr);
    for (const key of Object.keys(data1.samples)) {
      assert.ok(dist3(data1.samples[key].far, data2.samples[key].far) < 1e-5, `deterministic far at frame ${key}`);
      assert.ok(dist3(data1.samples[key].near, data2.samples[key].near) < 1e-5, `deterministic near at frame ${key}`);
    }

    // Photoreal depth export compatibility on saved scene.blend
    const depthDir = path.join(dir1, 'depth');
    const depthJob = path.join(dir1, 'depth-job.json');
    writeFileSync(depthJob, JSON.stringify({
      mode: 'depth', shot: 0, out: depthDir, near: 2, far: 80, width: 160, height: 90, fps: 4,
    }));
    runBlender(blender, [path.join(dir1, 'scene.blend'), '--python', photorealScript, '--', depthJob]);
    const depthReport = JSON.parse(readFileSync(path.join(depthDir, 'depth.json'), 'utf8'));
    assert.ok(depthReport.frames.length >= 10, `exported ${depthReport.frames.length} depth frames`);
    assert.ok(statSync(path.join(depthDir, depthReport.frames[0])).size > 200);
    assert.ok(statSync(path.join(depthDir, depthReport.frames.at(-1))).size > 200);
  } finally {
    rmSync(dir1, { recursive: true, force: true });
    rmSync(dir2, { recursive: true, force: true });
  }
});

test('Blender 5.3 (b): camera keyframes, actor follow (aim/track), and impact shake match camera-motion.mjs', (t) => {
  const blender = findBlender();
  if (!blender) { t.skip('Blender is not installed'); return; }
  const dir = mkdtempSync(path.join(tmpdir(), 'cinema-cam-'));
  try {
    const plan = normalizeScenePlan({
      title: 'Cinema Camera Parity',
      fps: 24,
      setting: 'exterior',
      characters: [{ name: 'Surya' }],
      cameras: [
        { id: 'c1', name: 'Cam 1', position: [0, 19.5, 14], target: [0, 18, 0], fov: 45, near: 0.1, far: 500 },
      ],
      shots: [
        {
          id: 's1',
          title: 'Keyframed Push + Impact',
          duration: 2.5,
          cameraId: 'c1',
          cameraKeys: [
            { time: 0, position: [8, 20, 12], target: [0, 18, 0], fov: 28, ease: 'linear' },
            { time: 1.25, position: [4, 19, 4], target: [0, 18, -4], fov: 44, ease: 'ease-in-out' },
            { time: 2.5, position: [-2, 18.5, -2], target: [0, 16, -8], fov: 60, ease: 'ease-out' },
          ],
          cameraShake: { preset: 'impact', impactAt: 1.0 },
          actorPaths: [{ actor: 0, keys: [[0, 0, 18, 4], [2.5, 0, 18, -6]] }],
        },
        {
          id: 's2',
          title: 'Track Follow + Urgent Shake',
          duration: 2.0,
          cameraFollow: { actor: 0, mode: 'track', offset: [3.0, 2.0, 4.0] },
          cameraShake: { preset: 'urgent' },
          actorPaths: [{ actor: 0, keys: [[0, -1, 18, 2], [2.0, 2, 18, -6]] }],
        },
        {
          id: 's3',
          title: 'Keyframed + Aim Follow + Subtle Shake',
          duration: 2.0,
          cameraKeys: [
            { time: 0, position: [6, 20, 2], target: [0, 18, 0], fov: 35 },
            { time: 2.0, position: [6, 20, -6], target: [0, 18, 0], fov: 50, ease: 'ease-in' },
          ],
          cameraFollow: { actor: 0, mode: 'aim' },
          cameraShake: { preset: 'subtle' },
          actorPaths: [{ actor: 0, keys: [[0, 0, 18, 4], [2.0, 0, 18, -8]] }],
        },
      ],
    });

    const renders = runSceneBuild(blender, plan, dir);
    const sampled = inspectBlend(blender, path.join(dir, 'scene.blend'), `
sc = bpy.context.scene
out = []
for idx, shot_info in enumerate(${JSON.stringify(renders.shots)}):
    marker = next(m for m in sc.timeline_markers if m.name == f'Shot {idx + 1:02d}')
    cam = marker.camera
    s, e = shot_info['start'], shot_info['end']
    picks = sorted(set([s, s + 6, (s + e) // 2, min(e, s + 25), e]))
    rows = []
    for f in picks:
        sc.frame_set(f)
        fwd = cam.matrix_world.to_quaternion() @ Vector((0, 0, -1))
        rows.append({
            'frame': f,
            'loc': list(cam.matrix_world.translation),
            'fwd': list(fwd),
            'lens': cam.data.lens,
            'sensorHeight': cam.data.sensor_height,
        })
    out.append(rows)
json.dump(out, open(OUT_PATH, 'w'))
`);

    plan.shots.forEach((shot, shotIndex) => {
      const start = renders.shots[shotIndex].start;
      const baseCamera = plan.cameras.find((c) => c.id === shot.cameraId) || null;
      const rows = sampled[shotIndex];
      assert.ok(dist3(rows[0].loc, rows.at(-1).loc) > 1.0, `shot ${shotIndex + 1} camera moves across shot`);
      for (const row of rows) {
        const seconds = (row.frame - start) / plan.fps;
        const pathEntry = shot.actorPaths[0];
        const a = actorAt(pathEntry.keys, seconds);
        const expected = cameraAt(baseCamera, shot, seconds, [[a.x, a.y, a.z]], shotIndex);
        const expBlPos = [expected.position[0], -expected.position[2], expected.position[1]];
        const expBlTgt = [expected.target[0], -expected.target[2], expected.target[1]];
        const dx = expBlTgt[0] - expBlPos[0];
        const dy = expBlTgt[1] - expBlPos[1];
        const dz = expBlTgt[2] - expBlPos[2];
        const dlen = Math.hypot(dx, dy, dz);
        const expFwd = [dx / dlen, dy / dlen, dz / dlen];
        const expLens = row.sensorHeight / (2 * Math.tan((expected.fov * Math.PI / 180) / 2));

        assert.ok(dist3(row.loc, expBlPos) < 1e-3, `shot ${shotIndex + 1} frame ${row.frame} location matches cameraAt`);
        assert.ok(dist3(row.fwd, expFwd) < 1e-3, `shot ${shotIndex + 1} frame ${row.frame} aim matches cameraAt`);
        near(row.lens, expLens, 1e-2, `shot ${shotIndex + 1} frame ${row.frame} lensMm`);
      }
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Blender 5.3 (c): elevated 6th-floor actor (y=18m), Walker fallAt gravity drop, per-shot clip switching, and moonlight EEVEE render', (t) => {
  const blender = findBlender();
  if (!blender) { t.skip('Blender is not installed'); return; }
  const dir = mkdtempSync(path.join(tmpdir(), 'cinema-actors-'));
  try {
    // Generate a tiny self-contained 2-clip animated GLB ('Run' and 'Idle') with distinct poses.
    const actorGlb = path.join(dir, 'surya-test.glb');
    runBlender(blender, ['--python-expr', `
import bpy, math
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
bpy.ops.object.armature_add(location=(0, 0, 0))
arm = bpy.context.object
arm.name = 'TestRig'
bpy.ops.mesh.primitive_cube_add(size=0.6, location=(0, 0, 0.9))
body = bpy.context.object
body.name = 'Body'
body.parent = arm
body.parent_type = 'BONE'
body.parent_bone = arm.data.bones[0].name

pb = arm.pose.bones[0]
pb.rotation_mode = 'XYZ'
arm.animation_data_create()

def make_clip(name, angles):
    act = bpy.data.actions.new(name)
    arm.animation_data.action = act
    for f, ang in angles:
        pb.rotation_euler = (ang, 0.0, 0.0)
        pb.keyframe_insert(data_path='rotation_euler', frame=f)
    track = arm.animation_data.nla_tracks.new()
    track.name = name
    track.strips.new(name, 1, act)

make_clip('Run', [(1, 0.7), (12, -0.7), (24, 0.7)])
make_clip('Idle', [(1, 0.05), (12, 0.08), (24, 0.05)])
arm.animation_data.action = None
bpy.ops.export_scene.gltf(filepath=${JSON.stringify(actorGlb)}, export_format='GLB', export_animations=True, export_nla_strips=True)
`]);
    assert.ok(existsSync(actorGlb), 'generated 2-clip test GLB');

    const plan = normalizeScenePlan({
      title: '6th Floor + Fall + Clips + Moonlight',
      fps: 24,
      setting: 'exterior',
      lighting: 'moonlight',
      stage: { width: 40, depth: 40 },
      characters: [
        { name: 'Surya', model: actorGlb, animation: 'Run' },
        { name: 'Walker' },
      ],
      cameras: [
        { id: 'wide', name: 'Bridge Wide', position: [14, 19, 2], target: [0, 14, -2], fov: 50, near: 0.1, far: 500 },
      ],
      props: [
        { kind: 'box', name: 'Bridge Ledge', x: 0, y: 0, elevation: 17.5, scale: [2.5, 0.5, 16] },
      ],
      shots: [
        {
          id: 's1',
          title: 'Sprint and Walker Fall',
          duration: 3.0,
          cameraId: 'wide',
          actorPaths: [
            { actor: 0, keys: [[0, -0.5, 18, 6], [3.0, -0.5, 18, -6]], clip: 'Run' },
            { actor: 1, keys: [[0, 0.5, 18, 4], [2.0, 0.5, 18, 0]], fallAt: 1.0 },
          ],
        },
        {
          id: 's2',
          title: 'Doorway Idle',
          duration: 2.0,
          cameraId: 'wide',
          actorPaths: [
            { actor: 0, keys: [[0, -0.5, 18, -6], [2.0, -0.5, 18, -7]], clip: 'Idle' },
            { actor: 1, keys: [[0, 0.5, 0, 2], [2.0, 0.5, 0, 1]] },
          ],
        },
      ],
    });

    const renders = runSceneBuild(blender, plan, dir);
    assert.equal(renders.shots.length, 2);
    for (const shotOut of renders.shots) {
      for (const file of shotOut.frames) {
        const full = path.join(dir, file);
        assert.ok(existsSync(full) && statSync(full).size > 500, `moonlight render ${file} is non-empty`);
      }
    }

    const s1Start = renders.shots[0].start;
    const s2Start = renders.shots[1].start;
    const inspected = inspectBlend(blender, path.join(dir, 'scene.blend'), `
sc = bpy.context.scene
surya = sc.objects['Surya']
walker = sc.objects['Walker']
arm = next(o for o in surya.children_recursive if o.type == 'ARMATURE')
def sample(frame):
    sc.frame_set(frame)
    return {
        'suryaLoc': list(surya.matrix_world.translation),
        'walkerLoc': list(walker.matrix_world.translation),
        'boneRx': arm.pose.bones[0].matrix_basis.to_euler().x,
    }
frames = {
    's1_t0': sample(${s1Start}),
    's1_t0_5': sample(${s1Start + 12}),
    's1_t1': sample(${s1Start + 24}),
    's1_t2': sample(${s1Start + 48}),
    's1_end': sample(${renders.shots[0].end}),
    's2_start': sample(${s2Start}),
    's2_mid': sample(${s2Start + 12}),
}
lights = {o.name: o.data.type for o in sc.objects if o.type == 'LIGHT'}
json.dump({
    'frames': frames,
    'lights': lights,
    'world': sc.world.name if sc.world else '',
}, open(OUT_PATH, 'w'))
`);

    // Surya stays on 6th floor (Blender Z = 18.0 m) across both shots
    near(inspected.frames.s1_t0.suryaLoc[2], 18.0, 1e-4, 'Surya shot 1 start Z=18m');
    near(inspected.frames.s1_t2.suryaLoc[2], 18.0, 1e-4, 'Surya shot 1 mid Z=18m');
    near(inspected.frames.s2_mid.suryaLoc[2], 18.0, 1e-4, 'Surya shot 2 Z=18m');

    // Per-shot clip switching: Shot 1 ('Run') bends bone ~0.7 / -0.7 rad; Shot 2 ('Idle') stays near 0.05..0.08 rad
    assert.ok(Math.abs(inspected.frames.s1_t0.boneRx) > 0.4, `Shot 1 Run pose active (rx=${inspected.frames.s1_t0.boneRx})`);
    assert.ok(Math.abs(inspected.frames.s2_start.boneRx) < 0.15, `Shot 2 Idle pose active (rx=${inspected.frames.s2_start.boneRx})`);
    assert.ok(Math.abs(inspected.frames.s2_mid.boneRx) < 0.15, `Shot 2 Idle mid active (rx=${inspected.frames.s2_mid.boneRx})`);

    // Walker: stays at Z=18m until fallAt=1.0s, drops under 0.5*9.81*dt^2 with frozen X/Y, clamps at floor Z=0
    near(inspected.frames.s1_t0.walkerLoc[2], 18.0, 1e-4, 'Walker before fall Z=18m');
    near(inspected.frames.s1_t1.walkerLoc[2], 18.0, 1e-4, 'Walker at fallAt=1.0s Z=18m');
    // At t=2.0s (dt=1.0s): z = 18 - 0.5*9.81*1^2 = 13.095 m, horizontal frozen at t=1.0s position (x=0.5, z_ed=2 -> y_bl=-2)
    near(inspected.frames.s1_t2.walkerLoc[2], 18.0 - 0.5 * 9.81, 1e-3, 'Walker at t=2.0s falling');
    near(inspected.frames.s1_t2.walkerLoc[0], 0.5, 1e-4, 'Walker X frozen while falling');
    near(inspected.frames.s1_t2.walkerLoc[1], -2.0, 1e-4, 'Walker Y frozen while falling');
    // At end of 3.0s shot (frame 72 -> seconds = 71/24 = 2.95833s, dt = 1.95833s -> 18 - 0.5*9.81*1.95833^2 = -0.81m -> clamped 0.0m)
    near(inspected.frames.s1_end.walkerLoc[2], 0.0, 1e-4, 'Walker clamped at floor Z=0');

    // Moonlight lighting rig present
    assert.equal(inspected.lights['Moonlight Key'], 'SUN');
    assert.equal(inspected.lights['Street Fire Accent'], 'POINT');
    assert.equal(inspected.world, 'Moonlight World');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Blender 5.3 (d): articulated 12-part blocking puppet parity across all poses and clean studio + moonlight render', (t) => {
  const blender = findBlender();
  if (!blender) { t.skip('Blender is not installed'); return; }

  // (a) Exact JS <-> Python puppet_pose_at parity across all 12 poses (moving, still, falling, auto thresholds)
  const source = readFileSync(sceneScript, 'utf8');
  const match = /^def puppet_pose_at\(.*?(?=^\S)/ms.exec(source);
  assert.ok(match, 'blender_scene.py defines puppet_pose_at');
  const poseCases = [
    { pose: 'auto', seconds: 0.7, distance: 0, speed: 0, falling: false },
    { pose: 'auto', seconds: 1.2, distance: 1.4, speed: 1.2, falling: false },
    { pose: 'auto', seconds: 1.2, distance: 4.0, speed: 3.5, falling: false },
    { pose: 'auto', seconds: 1.8, distance: 2.0, speed: 0, falling: true },
    { pose: 'idle', seconds: 2.3, distance: 0, speed: 0, falling: false },
    { pose: 'walk', seconds: 1.1, distance: 1.75, speed: 1.4, falling: false },
    { pose: 'run', seconds: 0.8, distance: 3.1, speed: 4.0, falling: false },
    { pose: 'duck', seconds: 1.0, distance: 2.2, speed: 2.5, falling: false },
    { pose: 'duck', seconds: 1.0, distance: 0, speed: 0, falling: false },
    { pose: 'reach', seconds: 1.6, distance: 0, speed: 0, falling: false },
    { pose: 'crouch', seconds: 2.1, distance: 0, speed: 0, falling: false },
    { pose: 'sit', seconds: 1.9, distance: 0, speed: 0, falling: false },
    { pose: 'look_back', seconds: 1.3, distance: 3.3, speed: 3.2, falling: false },
    { pose: 'look_back', seconds: 1.3, distance: 0, speed: 0, falling: false },
    { pose: 'hang', seconds: 2.4, distance: 0, speed: 0, falling: false },
    { pose: 'fall', seconds: 1.5, distance: 2.0, speed: 0, falling: true },
    { pose: 'hold', seconds: 1.1, distance: 1.2, speed: 1.1, falling: false },
  ];
  const parityOut = runBlender(blender, ['--python-expr', `import json, math
${match[0]}
cases = json.loads(${JSON.stringify(JSON.stringify(poseCases))})
out = [puppet_pose_at(c['pose'], c['seconds'], c['distance'], c['speed'], c['falling']) for c in cases]
print('PUPPET_PARITY:' + json.dumps(out))
`]);
  const parityLine = parityOut.split(/\r?\n/).find((l) => l.startsWith('PUPPET_PARITY:'));
  assert.ok(parityLine, 'Blender printed PUPPET_PARITY');
  const pyPoses = JSON.parse(parityLine.slice('PUPPET_PARITY:'.length));
  const scalarFields = ['hipY', 'hipPitch', 'hipYaw', 'torsoPitch', 'torsoYaw', 'headPitch', 'headYaw', 'leftForeArm', 'rightForeArm', 'leftThigh', 'leftShin', 'rightThigh', 'rightShin'];
  poseCases.forEach((c, i) => {
    const js = puppetPoseAt(c);
    const py = pyPoses[i];
    for (const k of scalarFields) near(py[k], js[k], 1e-10, `pose ${c.pose}[${i}].${k}`);
    for (const arm of ['leftArm', 'rightArm']) {
      near(py[arm][0], js[arm][0], 1e-10, `pose ${c.pose}[${i}].${arm}[0]`);
      near(py[arm][1], js[arm][1], 1e-10, `pose ${c.pose}[${i}].${arm}[1]`);
    }
  });

  // (b) Build real articulated puppets in both studio (Workbench) and moonlight (EEVEE) modes
  const dirStudio = mkdtempSync(path.join(tmpdir(), 'cinema-puppet-studio-'));
  const dirMoon = mkdtempSync(path.join(tmpdir(), 'cinema-puppet-moon-'));
  try {
    const basePlan = {
      title: 'Articulated Puppets Test',
      fps: 24,
      setting: 'exterior',
      stage: { width: 24, depth: 24 },
      characters: [
        {
          name: 'Surya',
          puppet: { height: 1.76, build: 'average', shirt: '#1b1f26', pants: '#232933', skin: '#c48b6c', hair: '#1a1715', pose: 'auto' },
        },
        {
          name: 'Meera',
          puppet: { height: 1.62, build: 'slim', shirt: '#2f6b70', pants: '#273238', skin: '#ca9476', hair: '#1a1614', pose: 'reach' },
        },
        {
          name: 'Rudra',
          puppet: { height: 1.88, build: 'broad', shirt: '#576143', pants: '#292d26', skin: '#b87e5e', hair: '#221d1a', pose: 'crouch' },
        },
      ],
      cameras: [
        { id: 'cam1', name: 'Hero', position: [3.5, 2.0, 5.5], target: [0, 1.1, 0], fov: 45, near: 0.1, far: 200 },
      ],
      shots: [
        {
          id: 's1',
          title: 'Duck and Reach',
          duration: 2.0,
          cameraId: 'cam1',
          actorPaths: [
            { actor: 0, keys: [[0, -1, 0, 2], [2.0, -1, 0, -4]], pose: 'duck' },
            { actor: 1, keys: [[0, 0.8, 0, 0]], pose: 'reach' },
            { actor: 2, keys: [[0, 1.8, 0, 0]], pose: 'look_back' },
          ],
        },
        {
          id: 's2',
          title: 'Hang and Fall',
          duration: 2.0,
          cameraId: 'cam1',
          actorPaths: [
            { actor: 0, keys: [[0, -1, 2, 0]], pose: 'hang' },
            { actor: 1, keys: [[0, 0.8, 0, 0], [2.0, 0.8, 0, -6]], pose: 'auto' },
            { actor: 2, keys: [[0, 1.8, 6, 0]], pose: 'auto', fallAt: 0.5 },
          ],
        },
      ],
    };

    const studioPlan = normalizeScenePlan(basePlan);
    const studioRenders = runSceneBuild(blender, studioPlan, dirStudio);
    for (const s of studioRenders.shots) {
      for (const f of s.frames) assert.ok(statSync(path.join(dirStudio, f)).size > 500, `studio still ${f}`);
    }

    const moonPlan = normalizeScenePlan({ ...basePlan, lighting: 'moonlight' });
    const moonRenders = runSceneBuild(blender, moonPlan, dirMoon);
    for (const s of moonRenders.shots) {
      for (const f of s.frames) assert.ok(statSync(path.join(dirMoon, f)).size > 500, `moonlight still ${f}`);
    }

    const inspected = inspectBlend(blender, path.join(dirMoon, 'scene.blend'), `
sc = bpy.context.scene
req = ['hips', 'torso', 'head', 'leftUpperArm', 'leftForeArm', 'rightUpperArm', 'rightForeArm', 'leftThigh', 'leftShin', 'rightThigh', 'rightShin']
surya_parts = {k: (f'Surya - {k}' in sc.objects) for k in req}
surya_meshes = [o.name for o in sc.objects['Surya'].children_recursive if o.type == 'MESH']
def read_joints(name, f):
    sc.frame_set(f)
    return {
        'hipsZ': sc.objects[f'{name} - hips'].location.z,
        'torso': list(sc.objects[f'{name} - torso'].rotation_euler),
        'head': list(sc.objects[f'{name} - head'].rotation_euler),
        'rightUpperArm': list(sc.objects[f'{name} - rightUpperArm'].rotation_euler),
        'leftUpperArm': list(sc.objects[f'{name} - leftUpperArm'].rotation_euler),
        'leftForeArm': list(sc.objects[f'{name} - leftForeArm'].rotation_euler),
        'leftShin': list(sc.objects[f'{name} - leftShin'].rotation_euler),
        'rightShin': list(sc.objects[f'{name} - rightShin'].rotation_euler),
    }
s1, s2 = ${moonRenders.shots[0].start}, ${moonRenders.shots[1].start}
json.dump({
    'suryaParts': surya_parts,
    'meshCount': len(surya_meshes),
    'surya_duck_cycle': [read_joints('Surya', s1 + d) for d in (0, 3, 6, 9, 12)],
    'surya_hang': read_joints('Surya', s2 + 12),
    'meera_reach': read_joints('Meera', s1 + 12),
    'rudra_look_back': read_joints('Rudra', s1 + 12),
    'rudra_fall': read_joints('Rudra', s2 + 24),
}, open(OUT_PATH, 'w'))
`);

    for (const [jointName, present] of Object.entries(inspected.suryaParts)) {
      assert.equal(present, true, `articulated joint Surya - ${jointName} exists`);
    }
    assert.ok(inspected.meshCount >= 14, `articulated puppet has rich limb/face/shoe meshes (${inspected.meshCount})`);

    // Verify Surya duck-run in Shot 1 animates knees/thighs across the stride & leans torso forward (0.65 rad)
    const shins = inspected.surya_duck_cycle.map((r) => r.leftShin[0]);
    near(inspected.surya_duck_cycle[2].torso[0], 0.65, 1e-4, 'Surya duck torsoPitch = 0.65');
    assert.ok(Math.max(...shins) - Math.min(...shins) > 0.3, `Surya duck-run animates knee rotation (range ${(Math.max(...shins) - Math.min(...shins)).toFixed(3)})`);
    // Verify Surya hang in Shot 2 raises both arms overhead (-2.85 rad)
    near(inspected.surya_hang.leftUpperArm[0], -2.85, 1e-4, 'Surya hang leftArm overhead');
    near(inspected.surya_hang.rightUpperArm[0], -2.85, 1e-4, 'Surya hang rightArm overhead');
    // Verify Meera reach extends right arm forward (~-1.35 rad)
    assert.ok(inspected.meera_reach.rightUpperArm[0] < -1.25, `Meera reach right arm forward (${inspected.meera_reach.rightUpperArm[0]})`);
    // Verify Rudra look_back turns head yaw = +0.95 rad
    near(inspected.rudra_look_back.head[2], 0.95, 1e-4, 'Rudra look_back headYaw = 0.95');
    // Verify Rudra auto -> fall at t=1.0s (after fallAt=0.5s) raises arms up/out
    assert.ok(inspected.rudra_fall.leftUpperArm[0] < -1.5, 'Rudra auto switches to fall arms up');
  } finally {
    rmSync(dirStudio, { recursive: true, force: true });
    rmSync(dirMoon, { recursive: true, force: true });
  }
});

test('Blender 5.3 (e): Phase 1 camera curves, speedCurve lockstep, cut-aware Catmull-Rom, orbit/turn/dollyZoom, roll, shudder parity & py_compile', (t) => {
  const blender = findBlender();
  if (!blender) { t.skip('Blender is not installed'); return; }

  // 1. Python syntax verification via py_compile inside Blender's Python runtime
  runBlender(blender, ['--python-expr', `import py_compile; py_compile.compile(${JSON.stringify(sceneScript)}, doraise=True)`]);

  // 2. Pure numeric JS-vs-Python parity (< 1e-9) across all eases, speed curves, paths, roll, shudder, and ease inheritance
  const source = readFileSync(sceneScript, 'utf8');
  const parityBlock = extractCameraParityBlock(source);

  const multiEase = [
    { x: 0, y: 0, out: [0.2, 0.5] },
    { x: 0.45, y: 0.7, in: [-0.1, 0], out: [0.15, 0.2] },
    { x: 1, y: 1, in: [-0.2, 0] },
  ];
  const allEases = [
    ...Object.keys(CAMERA_BEZIER_PRESETS),
    ...CAMERA_LEGACY_EASES,
    [0.2, 0.85, 0.3, 1.25],
    multiEase,
  ];
  const easeTimes = [0, 0.1, 0.25, 0.5, 0.75, 0.99, 1.0];

  const multiSpeedCurve = [
    { x: 0, y: 0, out: [0.2, 0.05] },
    { x: 0.5, y: 0.3, in: [-0.15, -0.05], out: [0.15, 0.4] },
    { x: 1, y: 1, in: [-0.2, -0.05] },
  ];
  const speedCurves = [
    ...Object.keys(CAMERA_SPEED_CURVE_PRESETS),
    [0.7, 0.1, 0.3, 0.9],
    multiSpeedCurve,
  ];
  const speedTimes = [0, 0.35, 1.0, 2.0, 3.15, 4.0];

  const shudderCases = [
    { mode: 'jerk', beats: 4, amp: 0.5, envelope: 'even', from: 0, to: 1 },
    { mode: 'wobble', beats: 6, amp: 0.8, envelope: 'fade', from: 0.15, to: 0.85 },
    { mode: 'stutter', beats: 8, amp: 1.2, envelope: 'build', from: 0.2, to: 0.9 },
  ];
  const shudderUs = [0, 0.1, 0.15, 0.22, 0.5, 0.73, 0.85, 0.9, 1.0];

  const complexCamCases = [
    // Legacy ease inheritance (#36/#38) + 'hold' cut non-leakage + cut-aware Catmull-Rom smooth spline
    {
      baseCamera: { position: [0, 2, 8], target: [0, 1, 0], fov: 50, roll: 5 },
      shot: {
        duration: 4,
        cameraPathMode: 'smooth',
        cameraKeys: [
          { time: 0, position: [0, 2, 8], target: [0, 1, 0] },
          { time: 1, position: [2, 2, 6], target: [0, 1, 0], ease: 'ease-in' },
          { time: 2, position: [4, 3, 4], target: [0, 1, 0] },
          { time: 3, position: [-5, 4, 2], target: [1, 1, 0], ease: 'hold', roll: 20 },
          { time: 4, position: [-2, 3, 5], target: [0, 1, 0], roll: -10 },
        ],
      },
      actorPositions: [],
      shotIndex: 0,
      times: [0, 0.5, 1.5, 2.5, 2.99, 3.0, 3.5, 4.0],
    },
    // Orbit (sweepDeg + rise + custom center) + speedCurve + shudder wobble + shake
    {
      baseCamera: { position: [0, 2, 8], target: [0, 1, 0], fov: 45 },
      shot: {
        duration: 4,
        speedCurve: 'whip-mid',
        cameraRoll: 8,
        cameraKeys: [
          { time: 0, position: [0, 2, 8], target: [0, 1, 0], fov: 45, roll: 10 },
          {
            time: 4,
            position: [0, 2, 8],
            target: [0, 1, 0],
            fov: 35,
            roll: -15,
            ease: 'snap',
            path: { type: 'orbit', sweepDeg: 270, rise: 3.5, center: [1, 1, 0] },
            shudder: { mode: 'wobble', beats: 4, amp: 0.6, envelope: 'fade', from: 0.1, to: 0.9 },
          },
        ],
        cameraShake: { preset: 'urgent' },
      },
      actorPositions: [],
      shotIndex: 1,
      times: [0, 0.4, 1.2, 2.0, 2.8, 3.6, 4.0],
    },
    // Turn in place + dollyZoom + anticipate/overshoot/custom bezier/multi-point + jerk/stutter shudder
    {
      baseCamera: null,
      shot: {
        duration: 4,
        speedCurve: 'ramp-in',
        cameraKeys: [
          { time: 0, position: [0, 2, 10], target: [0, 1.5, 0], fov: 50, roll: 0 },
          {
            time: 2,
            position: [0, 2, 4],
            target: [0, 1.5, 0],
            ease: 'anticipate',
            path: { type: 'dollyZoom' },
            shudder: { mode: 'jerk', beats: 3, amp: 0.4, envelope: 'build', from: 0.05, to: 0.95 },
          },
          {
            time: 4,
            position: [0, 2, 4],
            target: [5, 2.5, -2],
            fov: 40,
            roll: 25,
            ease: multiEase,
            path: { type: 'turn' },
            shudder: { mode: 'stutter', beats: 5, amp: 0.5, envelope: 'even', from: 0.1, to: 0.9 },
          },
        ],
      },
      actorPositions: [],
      shotIndex: 2,
      times: [0, 0.5, 1.25, 2.0, 2.6, 3.4, 4.0],
    },
  ];

  const pyScript = `import json, math
${parityBlock}
all_eases = json.loads(${JSON.stringify(JSON.stringify(allEases))})
ease_times = json.loads(${JSON.stringify(JSON.stringify(easeTimes))})
ease_out = [[ease_value(t, e) for t in ease_times] for e in all_eases]

speed_curves = json.loads(${JSON.stringify(JSON.stringify(speedCurves))})
speed_times = json.loads(${JSON.stringify(JSON.stringify(speedTimes))})
remap_out = [[remap_time(c, t, 4.0) for t in speed_times] for c in speed_curves]
unmap_out = [[unmap_time(c, t, 4.0) for t in speed_times] for c in speed_curves]

shudder_cases = json.loads(${JSON.stringify(JSON.stringify(shudderCases))})
shudder_us = json.loads(${JSON.stringify(JSON.stringify(shudderUs))})
shudder_out = [[list(camera_shudder_offset(sc, u, [0, 0, -1], [1, 0, 0], [0, 1, 0])) for u in shudder_us] for sc in shudder_cases]

dz_out = [dolly_zoom_fov(50, 10, d) for d in (10, 6, 4, 2, 18)]

cam_cases = json.loads(${JSON.stringify(JSON.stringify(complexCamCases))})
cam_out = [[list(camera_at(c['baseCamera'], c['shot'], sec, c['actorPositions'], c['shotIndex'])) for sec in c['times']] for c in cam_cases]

print('PHASE1_PARITY:' + json.dumps({
    'ease': ease_out, 'remap': remap_out, 'unmap': unmap_out,
    'shudder': shudder_out, 'dz': dz_out, 'cam': cam_out,
}))
`;
  const stdout = runBlender(blender, ['--python-expr', pyScript]);
  const line = stdout.split(/\r?\n/).find((l) => l.startsWith('PHASE1_PARITY:'));
  assert.ok(line, 'Blender printed PHASE1_PARITY');
  const parsed = JSON.parse(line.slice('PHASE1_PARITY:'.length));

  allEases.forEach((e, ei) => {
    easeTimes.forEach((sec, ti) => {
      near(parsed.ease[ei][ti], easeValue(sec, e), 1e-10, `ease[${ei}] t=${sec}`);
    });
  });
  speedCurves.forEach((c, ci) => {
    speedTimes.forEach((sec, ti) => {
      near(parsed.remap[ci][ti], remapTime(c, sec, 4.0), 1e-10, `remap[${ci}] t=${sec}`);
      near(parsed.unmap[ci][ti], unmapTime(c, sec, 4.0), 1e-10, `unmap[${ci}] t=${sec}`);
    });
  });
  shudderCases.forEach((sc, si) => {
    shudderUs.forEach((u, ui) => {
      const [pyP, pyT, pyR] = parsed.shudder[si][ui];
      const js = cameraShudderOffset(sc, u, [0, 0, -1], [1, 0, 0], [0, 1, 0]);
      for (let a = 0; a < 3; a++) {
        near(pyP[a], js.position[a], 1e-10, `shudder[${si}] u=${u} pos[${a}]`);
        near(pyT[a], js.target[a], 1e-10, `shudder[${si}] u=${u} tgt[${a}]`);
      }
      near(pyR, js.roll, 1e-10, `shudder[${si}] u=${u} roll`);
    });
  });
  [10, 6, 4, 2, 18].forEach((d, i) => near(parsed.dz[i], dollyZoomFov(50, 10, d), 1e-10, `dollyZoom d=${d}`));
  complexCamCases.forEach((c, ci) => {
    c.times.forEach((sec, ti) => {
      const [pyPos, pyTgt, pyFov, pyRoll] = parsed.cam[ci][ti];
      const js = cameraAt(c.baseCamera, c.shot, sec, c.actorPositions, c.shotIndex);
      for (let a = 0; a < 3; a++) {
        near(pyPos[a], js.position[a], 1e-9, `complex[${ci}] t=${sec} pos[${a}]`);
        near(pyTgt[a], js.target[a], 1e-9, `complex[${ci}] t=${sec} target[${a}]`);
      }
      near(pyFov, js.fov, 1e-9, `complex[${ci}] t=${sec} fov`);
      near(pyRoll, js.roll, 1e-9, `complex[${ci}] t=${sec} roll`);
    });
  });

  // 3. Real Blender 5.3 scene build: verify Dutch roll 3D orientation, dollyZoom lens, orbit path, and lockstep actor speedCurve
  const dir = mkdtempSync(path.join(tmpdir(), 'cinema-phase1-'));
  try {
    const plan = normalizeScenePlan({
      title: 'Phase 1 Precision Build',
      fps: 24,
      setting: 'exterior',
      characters: [{ name: 'Hero' }],
      shots: [
        {
          id: 'whip-orbit-roll',
          title: 'Whip Orbit + Dutch Roll + Lockstep Actor',
          duration: 2.0,
          speedCurve: 'whip-mid',
          cameraKeys: [
            { time: 0, position: [0, 2, 8], target: [0, 1.5, 0], fov: 50, roll: 25 },
            {
              time: 2.0,
              position: [0, 2, 8],
              target: [0, 1.5, 0],
              fov: 40,
              roll: -15,
              ease: 'easeInOut',
              path: { type: 'orbit', sweepDeg: 120, rise: 1.5 },
              shudder: { mode: 'wobble', beats: 4, amp: 0.3, envelope: 'fade', from: 0.1, to: 0.9 },
            },
          ],
          actorPaths: [{ actor: 0, keys: [[0, -4, 0, 0], [2.0, 4, 0, 0]] }],
        },
        {
          id: 'dolly-zoom',
          title: 'Dolly Zoom',
          duration: 2.0,
          cameraKeys: [
            { time: 0, position: [0, 1.8, 10], target: [0, 1.5, 0], fov: 40, roll: 0 },
            { time: 2.0, position: [0, 1.8, 4], target: [0, 1.5, 0], ease: 'linear', path: { type: 'dollyZoom' } },
          ],
        },
      ],
    });

    const renders = runSceneBuild(blender, plan, dir);
    const sampled = inspectBlend(blender, path.join(dir, 'scene.blend'), `
sc = bpy.context.scene
hero = sc.objects['Hero']
out = []
for idx, sinfo in enumerate(${JSON.stringify(renders.shots)}):
    marker = next(m for m in sc.timeline_markers if m.name == f'Shot {idx + 1:02d}')
    cam = marker.camera
    s, e = sinfo['start'], sinfo['end']
    picks = sorted(set([s, s + 8, (s + e) // 2, e - 8, e]))
    rows = []
    for f in picks:
        sc.frame_set(f)
        q = cam.matrix_world.to_quaternion()
        rows.append({
            'frame': f,
            'loc': list(cam.matrix_world.translation),
            'fwd': list(q @ Vector((0, 0, -1))),
            'up': list(q @ Vector((0, 1, 0))),
            'lens': cam.data.lens,
            'sensorHeight': cam.data.sensor_height,
            'heroLoc': list(hero.matrix_world.translation),
        })
    out.append(rows)
json.dump(out, open(OUT_PATH, 'w'))
`);

    plan.shots.forEach((shot, shotIndex) => {
      const start = renders.shots[shotIndex].start;
      for (const row of sampled[shotIndex]) {
        const rawSeconds = (row.frame - start) / plan.fps;
        const expected = cameraAt(null, shot, rawSeconds, [], shotIndex);
        const expPos = [expected.position[0], -expected.position[2], expected.position[1]];
        const expTgt = [expected.target[0], -expected.target[2], expected.target[1]];
        const dx = expTgt[0] - expPos[0], dy = expTgt[1] - expPos[1], dz = expTgt[2] - expPos[2];
        const dlen = Math.hypot(dx, dy, dz);
        const expFwd = [dx / dlen, dy / dlen, dz / dlen];
        const expLens = row.sensorHeight / (2 * Math.tan((expected.fov * Math.PI / 180) / 2));

        assert.ok(dist3(row.loc, expPos) < 1e-3, `phase1 shot ${shotIndex + 1} f=${row.frame} location`);
        assert.ok(dist3(row.fwd, expFwd) < 1e-3, `phase1 shot ${shotIndex + 1} f=${row.frame} forward aim`);
        near(row.lens, expLens, 1e-2, `phase1 shot ${shotIndex + 1} f=${row.frame} lens`);

        // Verify Dutch roll rotated camera UP vector cleanly around local +Z (keeping look-at ray exact)
        const baseRight = [expFwd[1] * 1 - expFwd[2] * 0, expFwd[2] * 0 - expFwd[0] * 1, expFwd[0] * 0 - expFwd[1] * 0];
        const rLen = Math.hypot(baseRight[0], baseRight[1], baseRight[2]);
        const rHat = baseRight.map((v) => v / rLen);
        const uHat = [
          rHat[1] * expFwd[2] - rHat[2] * expFwd[1],
          rHat[2] * expFwd[0] - rHat[0] * expFwd[2],
          rHat[0] * expFwd[1] - rHat[1] * expFwd[0],
        ];
        const rad = (expected.roll * Math.PI) / 180;
        // Right-multiply by R_z(+rad) on camera frame (right=+X, up=+Y, back=+Z): up' = -sin(rad)*right + cos(rad)*up
        const expUp = [0, 1, 2].map((a) => -Math.sin(rad) * rHat[a] + Math.cos(rad) * uHat[a]);
        assert.ok(dist3(row.up, expUp) < 1e-3, `phase1 shot ${shotIndex + 1} f=${row.frame} Dutch roll up vector`);

        // Verify lockstep actor timing under shot.speedCurve on Shot 1
        if (shotIndex === 0) {
          const remapped = remapTime(shot, rawSeconds, shot.duration);
          const expActor = actorAt(shot.actorPaths[0].keys, remapped);
          near(row.heroLoc[0], expActor.x, 1e-3, `lockstep actor X at f=${row.frame}`);
          near(row.heroLoc[1], -expActor.z, 1e-3, `lockstep actor Y at f=${row.frame}`);
          near(row.heroLoc[2], expActor.y, 1e-3, `lockstep actor Z at f=${row.frame}`);
        }
      }
    });
    // Confirm Shot 2 dollyZoom actually widened FOV (shortened focal length) as camera pushed in from 10m to 4m
    assert.ok(sampled[1].at(-1).lens < sampled[1][0].lens * 0.55, 'dollyZoom widens FOV as camera pushes in');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
