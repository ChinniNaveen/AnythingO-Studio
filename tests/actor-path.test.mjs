import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { PATH_LIMITS, actorAt, normalizeActorPaths, poseAt } from '../src/actor-path.mjs';
import { POSE_BLEND_SECONDS } from '../src/actor-puppet.mjs';
import { normalizeScenePlan } from '../electron/scene-plan.mjs';
import { applySceneCommands, describeScene } from '../electron/scene-commands.mjs';

// Issue #81: each actor can follow its own timed path in a shot.
const keys = [[1, 0, 0], [3, 4, 0], [5, 4, 3]];
const near = (actual, expected) => expected.forEach((value, i) => assert.ok(Math.abs(actual[i] - value) < 1e-9, `${actual} ≈ ${expected}`));

test('an actor waits at the first key, walks evenly between keys, faces the way they walk, then stays', () => {
  const vals = (r) => [r.x, r.y, r.z, r.heading, r.distance, r.speed];
  near(vals(actorAt(keys, 0)), [0, 0, 0, Math.PI / 2, 0, 0]);
  near(vals(actorAt(keys, 1)), [0, 0, 0, Math.PI / 2, 0, 2]);
  near(vals(actorAt(keys, 2)), [2, 0, 0, Math.PI / 2, 2, 2]);
  near(vals(actorAt(keys, 4)), [4, 0, 1.5, 0, 5.5, 1.5]);
  near(vals(actorAt(keys, 9)), [4, 0, 3, 0, 7, 0]);
  near(vals(actorAt([[0, 2, -1]], 3)), [2, 0, -1, 0, 0, 0]);
  assert.equal(actorAt(keys, 2).falling, false);
});

test('4-tuple elevated paths interpolate Y and fallAt applies gravity with floor clamping and frozen distance', () => {
  const high = [[0, 0, 18, 0], [2, 0, 18, 4], [4, 0, 12, 8]];
  const mid = actorAt(high, 1);
  near([mid.x, mid.y, mid.z, mid.heading, mid.distance, mid.speed], [0, 18, 2, 0, 2, 2]);
  assert.equal(mid.falling, false);
  const slope = actorAt(high, 3);
  near([slope.x, slope.y, slope.z, slope.distance, slope.speed], [0, 15, 6, 6, 2]);

  // At exact fallAt time: still not falling
  const edge = actorAt(high, 2, { fallAt: 2 });
  near([edge.x, edge.y, edge.z, edge.distance], [0, 18, 4, 4]);
  assert.equal(edge.falling, false);

  // 1 second after fallAt from y=18: drops by 0.5*9.81*1^2 = 4.905 m, horizontal position, distance & speed stay frozen
  const falling = actorAt(high, 3, { fallAt: 2 });
  near([falling.x, falling.y, falling.z, falling.distance, falling.speed], [0, 18 - 4.905, 4, 4, 0]);
  assert.equal(falling.falling, true);

  // Long after fallAt from y_at_fall > 0: clamped at floor y = 0
  const landed = actorAt(high, 6, { fallAt: 2 });
  near([landed.x, landed.y, landed.z, landed.distance, landed.speed], [0, 0, 4, 4, 0]);
  assert.equal(landed.falling, true);

  // Starting at y_at_fall = 0 (e.g. broken bridge over abyss): falls below 0, clamped at -100
  const abyss = actorAt([[0, 0, 0, 0], [2, 0, 0, 4]], 2, { fallAt: 1 });
  near([abyss.x, abyss.y, abyss.z, abyss.distance, abyss.speed], [0, -4.905, 2, 2, 0]);
  assert.equal(abyss.falling, true);
  const bottom = actorAt([[0, 0, 0, 0], [2, 0, 0, 4]], 20, { fallAt: 1 });
  near([bottom.y], [-100]);
});

test('paths are cleaned when a plan is read: sorted, inside the stage, real actors only, 3- and 4-tuples, clip, pose & fallAt', () => {
  const paths = normalizeActorPaths([
    { actor: 0, keys: [[3, 1, 1], [1, 0, 0], ['x', 1, 1], [2, 500, 0]], clip: '  Run  ', pose: 'duck', fallAt: 2.5 },
    { actor: 1, keys: [[0, 0, 18, 0], [2, 1, 150, 0], [4, 2, 12, 3]], clip: 'A'.repeat(100), pose: 'invalid_pose', fallAt: 99 },
    { actor: 5, keys: [[0, 0, 0]] },
    { actor: 0, keys: [[0, 9, 9]] },
    'junk',
  ], 2, 60);
  assert.deepEqual(paths, [
    { actor: 0, keys: [[1, 0, 0], [3, 1, 1]], clip: 'Run', pose: 'duck', fallAt: 2.5 },
    { actor: 1, keys: [[0, 0, 18, 0], [4, 2, 12, 3]], clip: 'A'.repeat(80) },
  ]);
  const plan = normalizeScenePlan({ characters: [{ name: 'Mira' }], shots: [{ title: 'Walk', duration: 4,
    actorPaths: [{ actor: 0, keys: [[0, -2, 0], [4, 2, 0]] }] }] });
  assert.deepEqual(plan.shots[0].actorPaths, [{ actor: 0, keys: [[0, -2, 0], [4, 2, 0]] }]);
  const elevated = normalizeScenePlan({ characters: [{ name: 'Mira' }], shots: [{ title: 'Ledge', duration: 5,
    actorPaths: [{ actor: 0, keys: [[0, 0, 18, 0], [2, 0, 18, 4]], clip: 'Sprint', pose: 'hang', fallAt: 2 }] }] });
  assert.deepEqual(elevated.shots[0].actorPaths, [{ actor: 0, keys: [[0, 0, 18, 0], [2, 0, 18, 4]], clip: 'Sprint', pose: 'hang', fallAt: 2 }]);
  assert.equal(normalizeScenePlan({ characters: [], shots: [{ duration: 2 }] }).shots[0].actorPaths, undefined);
  assert.deepEqual(normalizeScenePlan(JSON.parse(JSON.stringify(plan))), plan);
  assert.deepEqual(normalizeScenePlan(JSON.parse(JSON.stringify(elevated))), elevated);
});

test('chat sets and clears a path by actor name with times in seconds, editor coordinates, elevation, clip, pose, and fallAt', () => {
  const plan = { id: 's', title: 'S', characters: [{ name: 'Mira' }, { name: 'Ravi' }], shots: [{ id: 'one', title: 'One', duration: 4 }] };
  const set = applySceneCommands(plan, [{ op: 'set_actor_path', shotId: 'one', actor: 'ravi',
    keyframes: [{ time: 2, position: [1, 0, 2] }, { time: 0, position: [0, 0, 0] }] }], () => 'x');
  assert.deepEqual(set.plan.shots[0].actorPaths, [{ actor: 1, keys: [[0, 0, 0], [2, 1, 2]] }]);
  assert.equal(set.plan.shots[0].approval, 'draft');
  const state = describeScene(set.plan, { shot: set.plan.shots[0], clock: { frame: 0, fps: 24 }, revision: 1, canEdit: true });
  assert.deepEqual(state.shots[0].actorPaths, [{ actor: 'Ravi', keyframes: [{ time: 0, position: [0, 0, 0] }, { time: 2, position: [1, 0, 2] }] }]);
  assert.ok(state.capabilities.commands.includes('set_actor_path'));

  const high = applySceneCommands(plan, [{ op: 'set_actor_path', shotId: 'one', actor: 'Mira',
    keyframes: [{ time: 0, position: [0, 18, 0] }, { time: 2, position: [1, 18, 3] }], clip: 'Run', pose: 'duck', fallAt: 2 }], () => 'x');
  assert.deepEqual(high.plan.shots[0].actorPaths, [{ actor: 0, keys: [[0, 0, 18, 0], [2, 1, 18, 3]], clip: 'Run', pose: 'duck', fallAt: 2 }]);
  const highState = describeScene(high.plan, { shot: high.plan.shots[0], clock: { frame: 0, fps: 24 }, revision: 2, canEdit: true });
  assert.deepEqual(highState.shots[0].actorPaths, [{
    actor: 'Mira',
    keyframes: [{ time: 0, position: [0, 18, 0] }, { time: 2, position: [1, 18, 3] }],
    clip: 'Run',
    pose: 'duck',
    fallAt: 2,
  }]);

  const cleared = applySceneCommands(set.plan, [{ op: 'clear_actor_path', shotId: 'one', actor: 'Ravi' }], () => 'x');
  assert.equal(cleared.plan.shots[0].actorPaths, undefined);
  assert.throws(() => applySceneCommands(plan, [{ op: 'set_actor_path', shotId: 'one', actor: 'Nobody', keyframes: [{ time: 0, position: [0, 0, 0] }] }]), /actor/);
  assert.throws(() => applySceneCommands(plan, [{ op: 'set_actor_path', shotId: 'one', actor: 'Mira', keyframes: [{ time: 9, position: [0, 0, 0] }] }]), /0 to 4 seconds/);
  assert.throws(() => applySceneCommands(plan, [{ op: 'set_actor_path', shotId: 'one', actor: 'Mira', keyframes: [{ time: 0, position: [0, 0, 0] }], fallAt: 9 }]), /Fall time/);
  assert.throws(() => applySceneCommands(plan, [{ op: 'set_actor_path', shotId: 'one', actor: 'Mira', keyframes: [{ time: 0, position: [0, 0, 0] }], pose: 'fly' }]), /puppet pose/);
  assert.equal(plan.shots[0].actorPaths, undefined);
});

test('the Blender renderer places an actor exactly where the 3D view does', (t) => {
  const source = readFileSync(new URL('../electron/blender_scene.py', import.meta.url), 'utf8');
  const fn = /^def actor_at\(.*?(?=^\S)/ms.exec(source)?.[0];
  assert.ok(fn, 'blender_scene.py defines actor_at');
  const times = [0, 1, 1.5, 2, 3, 4, 4.5, 5, 9];
  const script = `import json, math\n${fn}\nprint(json.dumps([list(actor_at(${JSON.stringify(keys)}, t)) for t in ${JSON.stringify(times)}]))`;
  let python = '';
  for (const command of ['python3', 'python', 'py']) {
    try { python = execFileSync(command, ['-I', '-c', script], { encoding: 'utf8', windowsHide: true }); break; } catch { /* try the next name */ }
  }
  if (!python) { t.skip('Python is not installed'); return; }
  JSON.parse(python).forEach((row, i) => {
    const actual = actorAt(keys, times[i]);
    if (row.length === 4) {
      near(row, [actual.x, actual.z, actual.heading, actual.distance]);
    } else if (row.length === 5) {
      near(row, [actual.x, actual.y, actual.z, actual.heading, actual.distance]);
    } else if (row.length === 6) {
      near(row.slice(0, 5), [actual.x, actual.y, actual.z, actual.heading, actual.distance]);
      assert.equal(Boolean(row[5]), actual.falling);
    } else if (typeof row[5] === 'boolean') {
      near(row.slice(0, 5), [actual.x, actual.y, actual.z, actual.heading, actual.distance]);
      assert.equal(row[5], actual.falling);
      near([row[6]], [actual.speed]);
    } else {
      near(row.slice(0, 6), [actual.x, actual.y, actual.z, actual.heading, actual.distance, actual.speed]);
    assert.equal(Boolean(row[6]), actual.falling);
    }
  });
});

test('normalizeActorPaths validates, sorts, dedupes, caps, and omits empty poseKeys', () => {
  const manyPoseKeys = Array.from({ length: 15 }, (_, i) => ({ time: 14 - i, pose: i % 2 === 0 ? 'leap' : 'land' }));
  const cleaned = normalizeActorPaths([
    {
      actor: 0,
      keys: [[0, 0, 0], [15, 0, 10]],
      pose: 'run',
      poseKeys: [
        { time: 2.5, pose: 'land' },
        { time: -1, pose: 'leap' },
        { time: 99, pose: 'leap' },
        { time: Number.NaN, pose: 'walk' },
        { time: 1.5, pose: 'invalid_pose' },
        { time: 1.5, pose: 'leap' },
        { time: 1.5, pose: 'crouch' },
        'junk',
      ],
    },
    {
      actor: 1,
      keys: [[0, 1, 0], [20, 1, 5]],
      poseKeys: [{ time: -2, pose: 'leap' }, { time: 1, pose: 'bad' }],
    },
  ], 2, 20);
  assert.deepEqual(cleaned, [
    {
      actor: 0,
      keys: [[0, 0, 0], [15, 0, 10]],
      pose: 'run',
      poseKeys: [{ time: 1.5, pose: 'leap' }, { time: 2.5, pose: 'land' }],
    },
    {
      actor: 1,
      keys: [[0, 1, 0], [20, 1, 5]],
    },
  ]);

  const capped = normalizeActorPaths([{ actor: 0, keys: [[0, 0, 0]], poseKeys: manyPoseKeys }], 1, 20);
  assert.equal(capped[0].poseKeys.length, PATH_LIMITS.keys);
  assert.deepEqual(capped[0].poseKeys[0], { time: 0, pose: 'leap' });
  assert.deepEqual(capped[0].poseKeys.at(-1), { time: 11, pose: 'land' });

  const plan = normalizeScenePlan({
    characters: [{ name: 'Mira' }],
    shots: [{
      title: 'Gap Jump',
      duration: 4,
      actorPaths: [{ actor: 0, keys: [[0, 0, 0], [4, 0, 6]], poseKeys: [{ time: 1.2, pose: 'leap' }, { time: 2.0, pose: 'land' }] }],
    }],
  });
  assert.deepEqual(plan.shots[0].actorPaths[0].poseKeys, [
    { time: 1.2, pose: 'leap' },
    { time: 2.0, pose: 'land' },
  ]);
});

test('poseAt resolves active pose and smooth transition blends, matching blender_scene.py pose_at', (t) => {
  assert.deepEqual(poseAt(null, 1.0, 'idle'), { pose: 'idle', prevPose: null, blend: 1 });
  assert.deepEqual(poseAt({ pose: 'walk' }, 1.0, 'idle'), { pose: 'walk', prevPose: null, blend: 1 });

  const entry = {
    pose: 'run',
    poseKeys: [
      { time: 1.0, pose: 'leap' },
      { time: 2.0, pose: 'land' },
      { time: 3.0, pose: 'crouch' },
    ],
  };
  assert.deepEqual(poseAt(entry, 0.5), { pose: 'run', prevPose: null, blend: 1 });
  const atLeapStart = poseAt(entry, 1.0);
  assert.equal(atLeapStart.pose, 'leap');
  assert.equal(atLeapStart.prevPose, 'run');
  near([atLeapStart.blend], [0]);

  const midLeapBlend = poseAt(entry, 1.0 + POSE_BLEND_SECONDS / 2);
  assert.equal(midLeapBlend.pose, 'leap');
  assert.equal(midLeapBlend.prevPose, 'run');
  near([midLeapBlend.blend], [0.5]);

  assert.deepEqual(poseAt(entry, 1.0 + POSE_BLEND_SECONDS), { pose: 'leap', prevPose: null, blend: 1 });
  const midLandBlend = poseAt(entry, 2.09);
  assert.equal(midLandBlend.pose, 'land');
  assert.equal(midLandBlend.prevPose, 'leap');
  near([midLandBlend.blend], [0.09 / POSE_BLEND_SECONDS]);
  assert.deepEqual(poseAt(entry, 2.5), { pose: 'land', prevPose: null, blend: 1 });

  // Key at t = 0 starts immediately in that pose without blending from fallback
  const fromZero = { pose: 'idle', poseKeys: [{ time: 0, pose: 'walk' }, { time: 1.0, pose: 'leap' }] };
  assert.deepEqual(poseAt(fromZero, 0), { pose: 'walk', prevPose: null, blend: 1 });
  assert.deepEqual(poseAt(fromZero, 0.05), { pose: 'walk', prevPose: null, blend: 1 });
  const zeroToLeap = poseAt(fromZero, 1.09);
  assert.equal(zeroToLeap.pose, 'leap');
  assert.equal(zeroToLeap.prevPose, 'walk');
  near([zeroToLeap.blend], [0.5]);

  // JS <-> Python parity against blender_scene.py pose_at
  const source = readFileSync(new URL('../electron/blender_scene.py', import.meta.url), 'utf8');
  const poseAtFn = /^def pose_at\(.*?(?=^\S)/ms.exec(source)?.[0];
  assert.ok(poseAtFn, 'blender_scene.py defines pose_at');
  const sampleTimes = [0, 0.5, 1.0, 1.09, 1.18, 1.5, 2.0, 2.09, 2.2, 3.09, 3.5];
  const script = `import json, math
${poseAtFn}
entry = json.loads(${JSON.stringify(JSON.stringify(entry))})
from_zero = json.loads(${JSON.stringify(JSON.stringify(fromZero))})
times = json.loads(${JSON.stringify(JSON.stringify(sampleTimes))})
print(json.dumps({
    'entry': [pose_at(entry, s, 'auto') for s in times],
    'fromZero': [pose_at(from_zero, s, 'auto') for s in times],
    'empty': pose_at({'pose': 'duck'}, 1.0, 'idle'),
}))
`;
  let python = '';
  for (const command of ['python3', 'python', 'py']) {
    try { python = execFileSync(command, ['-I', '-c', script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); break; } catch { /* try next */ }
  }
  if (!python) { t.skip('Python is not installed'); return; }
  const py = JSON.parse(python);
  assert.deepEqual(py.empty, poseAt({ pose: 'duck' }, 1.0, 'idle'));
  sampleTimes.forEach((sec, i) => {
    const js1 = poseAt(entry, sec, 'auto');
    assert.equal(py.entry[i].pose, js1.pose);
    assert.equal(py.entry[i].prevPose, js1.prevPose);
    near([py.entry[i].blend], [js1.blend]);
    const js2 = poseAt(fromZero, sec, 'auto');
    assert.equal(py.fromZero[i].pose, js2.pose);
    assert.equal(py.fromZero[i].prevPose, js2.prevPose);
    near([py.fromZero[i].blend], [js2.blend]);
  });
});
