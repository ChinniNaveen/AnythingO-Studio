import test from 'node:test';
import assert from 'node:assert/strict';
import { applySceneCommands, createSceneCommandSession, describeScene } from '../electron/scene-commands.mjs';

const plan = { id: 'scene', title: 'Platform', characters: [], shots: [{ id: 'wide', title: 'Wide', duration: 4 }] };

test('commands apply exact metre coordinates and assign a camera by ID', () => {
  const ids = ['bench', 'camera'];
  const result = applySceneCommands(plan, [
    { op: 'add_primitive', kind: 'box', name: 'Bench stand-in', position: [2, .1, -3] },
    { op: 'move_object', id: 'bench', position: [-4, .2, 6] },
    { op: 'add_camera', name: 'Wide angle' },
    { op: 'assign_camera', shotId: 'wide', cameraId: 'camera' },
  ], () => ids.shift());
  const state = describeScene(result.plan, { selected: 0, shot: result.plan.shots[0], clock: { frame: 2, fps: 24 }, revision: 3 });
  assert.deepEqual(state.objects[0].position, [-4, .2, 6]);
  assert.equal(state.selectedObjectId, 'bench');
  assert.equal(state.playback.cameraId, 'camera');
  assert.equal(plan.props, undefined);
});

test('invalid batches and locked object transforms cannot change the original plan', () => {
  assert.throws(() => applySceneCommands(plan, [
    { op: 'add_primitive', kind: 'box', position: [0, 0, 0] },
    { op: 'move_object', id: 'missing', position: [0, 0, 0] },
  ], () => 'bench'), /no longer/);
  const locked = { ...plan, props: [{ id: 'bench', locked: true }] };
  assert.throws(() => applySceneCommands(locked, [{ op: 'move_object', id: 'bench', position: [3, 0, 0] }]), /Unlock/);
  assert.equal(locked.props[0].x, undefined);
  assert.throws(() => applySceneCommands(plan, [{ op: 'add_primitive', kind: 'glb', file: 'private.glb' }]), /boxes and walls/);
});

test('a retry is idempotent and a manual edit prevents stale changes and unsafe undo', () => {
  const session = createSceneCommandSession();
  let current = plan;
  const run = (args, name = 'studio3d_apply') => session.mutate({
    name, args, plan: current,
    context: { sceneId: 'scene', capabilities: { commands: ['add_primitive'] } },
    makeId: () => 'bench', commit: next => { current = next; },
  });
  const revision = session.observe(current);
  const args = { sceneId: 'scene', revision, requestId: 'add', commands: [
    { op: 'add_primitive', kind: 'box', position: [0, 0, 0] },
  ] };
  assert.equal(run(args).status, 'completed');
  assert.equal(run(args).status, 'completed');
  assert.equal(current.props.length, 1);
  assert.throws(() => run({ ...args, sceneId: 'other' }), /no longer active/);
  assert.equal(run({ sceneId: 'scene', revision: session.observe(current), requestId: 'undo' }, 'studio3d_undo').status, 'completed');
  assert.equal(current.props, undefined);
  run({ ...args, revision: session.observe(current), requestId: 'again' });
  current = { ...current, title: 'Manual change' };
  const currentRevision = session.observe(current);
  assert.throws(() => run({ ...args, requestId: 'stale' }), /scene changed/);
  assert.throws(() => run({ sceneId: 'scene', revision: currentRevision, requestId: 'undo-2' }, 'studio3d_undo'), /no agent change/);
  assert.equal(current.title, 'Manual change');
});

test('camera motion ops validate, apply, describe, clear, and undo cleanly', () => {
  const base = {
    id: 'scene',
    title: 'Bridge',
    characters: [{ name: 'Mira' }, { name: 'Walker' }],
    shots: [{ id: 's1', title: 'Snap', duration: 6, approval: 'approved' }],
  };
  const session = createSceneCommandSession();
  let current = base;
  const run = (args, name = 'studio3d_apply') => session.mutate({
    name,
    args,
    plan: current,
    context: { sceneId: 'scene', capabilities: { commands: ['set_camera_keys', 'set_camera_follow', 'set_camera_shake', 'set_actor_path', 'undo'] } },
    makeId: () => 'id',
    commit: (next) => { current = next; },
  });

  const rev0 = session.observe(current);
  run({
    sceneId: 'scene',
    revision: rev0,
    requestId: 'cam-1',
    commands: [
      {
        op: 'set_camera_keys',
        shotId: 's1',
        keys: [
          { time: 3, position: [4, 20, 6], target: [0, 18, 0], fov: 35, ease: 'ease-in-out' },
          { time: 0, position: [0, 19, 10], target: [0, 18, 0], fov: 50, ease: 'linear' },
        ],
      },
      { op: 'set_camera_follow', shotId: 's1', actor: 'Mira', mode: 'track', offset: [0, 2, 5] },
      { op: 'set_camera_shake', shotId: 's1', preset: 'impact', impactAt: 1.5 },
      { op: 'set_actor_path', shotId: 's1', actor: 'Walker', keyframes: [{ time: 0, position: [0, 18, 0] }, { time: 1.5, position: [0, 18, 3] }], clip: 'Run', fallAt: 1.5 },
    ],
  });

  assert.equal(current.shots[0].approval, 'draft');
  assert.deepEqual(current.shots[0].cameraKeys, [
    { time: 0, position: [0, 19, 10], target: [0, 18, 0], fov: 50, ease: 'linear' },
    { time: 3, position: [4, 20, 6], target: [0, 18, 0], fov: 35, ease: 'ease-in-out' },
  ]);
  assert.deepEqual(current.shots[0].cameraFollow, { actor: 0, mode: 'track', offset: [0, 2, 5] });
  assert.deepEqual(current.shots[0].cameraShake, { preset: 'impact', impactAt: 1.5 });
  assert.deepEqual(current.shots[0].actorPaths, [{ actor: 1, keys: [[0, 0, 18, 0], [1.5, 0, 18, 3]], clip: 'Run', fallAt: 1.5 }]);

  const described = describeScene(current, { shot: current.shots[0], clock: { frame: 0, fps: 24 }, revision: session.observe(current), canEdit: true });
  assert.ok(described.capabilities.commands.includes('set_camera_keys'));
  assert.ok(described.capabilities.commands.includes('set_camera_follow'));
  assert.ok(described.capabilities.commands.includes('set_camera_shake'));
  assert.equal(described.shots[0].cameraKeys.length, 2);
  assert.deepEqual(described.shots[0].cameraFollow, { actor: 0, mode: 'track', offset: [0, 2, 5] });
  assert.deepEqual(described.shots[0].cameraShake, { preset: 'impact', impactAt: 1.5 });

  // Undo restores original shot cleanly
  run({ sceneId: 'scene', revision: session.observe(current), requestId: 'undo-cam' }, 'studio3d_undo');
  assert.equal(current.shots[0].cameraKeys, undefined);
  assert.equal(current.shots[0].cameraFollow, undefined);
  assert.equal(current.shots[0].cameraShake, undefined);
  assert.equal(current.shots[0].actorPaths, undefined);
  assert.equal(current.shots[0].approval, 'approved');

  // Clear ops & validation refusals
  const set2 = applySceneCommands(base, [
    { op: 'set_camera_keys', shotId: 's1', keys: [{ time: 0, position: [0, 2, 8], target: [0, 1, 0] }] },
    { op: 'set_camera_follow', shotId: 's1', follow: { actor: 1, mode: 'aim' } },
    { op: 'set_camera_shake', shotId: 's1', shake: { preset: 'subtle' } },
  ], () => 'id');
  const cleared = applySceneCommands(set2.plan, [
    { op: 'set_camera_keys', shotId: 's1', keys: null },
    { op: 'set_camera_follow', shotId: 's1', follow: null },
    { op: 'set_camera_shake', shotId: 's1', preset: 'off' },
  ], () => 'id');
  assert.equal(cleared.plan.shots[0].cameraKeys, undefined);
  assert.equal(cleared.plan.shots[0].cameraFollow, undefined);
  assert.equal(cleared.plan.shots[0].cameraShake, undefined);

  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_keys', shotId: 's1', keys: [{ time: 9, position: [0, 2, 8], target: [0, 1, 0] }] }]), /0 to 6 seconds/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_keys', shotId: 's1', keys: [{ time: 0, position: [1, 1, 1], target: [1, 1, 1] }] }]), /different positions/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_keys', shotId: 's1', keys: [{ time: 1, position: [0, 2, 8], target: [0, 1, 0] }, { time: 1, position: [1, 2, 8], target: [0, 1, 0] }] }]), /different time/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_follow', shotId: 's1', actor: 'Ghost', mode: 'aim' }]), /actor/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_follow', shotId: 's1', actor: 0, mode: 'orbit' }]), /"aim" or "track"/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_shake', shotId: 's1', preset: 'quake' }]), /shake preset/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_shake', shotId: 's1', preset: 'impact', impactAt: 10 }]), /0 to 6 seconds/);
});

test('set_character_puppet and actor path pose validate, merge, describe, clear, and undo cleanly', () => {
  const base = {
    id: 'scene',
    title: 'Bridge',
    characters: [{ name: 'Surya' }, { name: 'Meera' }],
    shots: [{ id: 's1', title: 'Reach', duration: 4, approval: 'approved' }],
  };
  const session = createSceneCommandSession();
  let current = base;
  const run = (args, name = 'studio3d_apply') => session.mutate({
    name,
    args,
    plan: current,
    context: { sceneId: 'scene', capabilities: { commands: ['set_character_puppet', 'set_actor_path', 'undo'] } },
    makeId: () => 'id',
    commit: (next) => { current = next; },
  });

  run({
    sceneId: 'scene',
    revision: session.observe(current),
    requestId: 'puppet-1',
    commands: [
      { op: 'set_character_puppet', actor: 'Meera', height: 1.62, build: 'slim', shirt: '#2f6b70', pose: 'reach' },
      { op: 'set_character_puppet', actor: 0, puppet: { height: 1.76, shirt: '#1b1f26' } },
      { op: 'set_actor_path', shotId: 's1', actor: 'Surya', keyframes: [{ time: 0, position: [0, 18, 0] }], pose: 'hang' },
    ],
  });

  assert.equal(current.shots[0].approval, 'draft');
  assert.deepEqual(current.characters[1].puppet, {
    height: 1.62, build: 'slim', shirt: '#2f6b70', pants: '#252d39', skin: '#c88e71', hair: '#26201c', pose: 'reach',
  });
  assert.equal(current.characters[0].puppet.height, 1.76);
  assert.equal(current.characters[0].puppet.shirt, '#1b1f26');
  assert.equal(current.shots[0].actorPaths[0].pose, 'hang');

  // Partial update merges with existing puppet fields
  const patched = applySceneCommands(current, [{ op: 'set_character_puppet', actor: 'Meera', hair: '#1a1614' }], () => 'id');
  assert.equal(patched.plan.characters[1].puppet.height, 1.62);
  assert.equal(patched.plan.characters[1].puppet.shirt, '#2f6b70');
  assert.equal(patched.plan.characters[1].puppet.hair, '#1a1614');

  const described = describeScene(current, { shot: current.shots[0], clock: { frame: 0, fps: 24 }, revision: session.observe(current), canEdit: true });
  assert.ok(described.capabilities.commands.includes('set_character_puppet'));
  assert.equal(described.actors[1].puppet.shirt, '#2f6b70');
  assert.equal(described.shots[0].actorPaths[0].pose, 'hang');

  // Undo restores cleanly
  run({ sceneId: 'scene', revision: session.observe(current), requestId: 'undo-puppet' }, 'studio3d_undo');
  assert.equal(current.characters[0].puppet, undefined);
  assert.equal(current.characters[1].puppet, undefined);
  assert.equal(current.shots[0].actorPaths, undefined);
  assert.equal(current.shots[0].approval, 'approved');

  // Clear with null and validation errors
  const cleared = applySceneCommands(patched.plan, [{ op: 'set_character_puppet', actor: 'Meera', puppet: null }], () => 'id');
  assert.equal(cleared.plan.characters[1].puppet, undefined);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_character_puppet', actor: 'Ghost', height: 1.7 }]), /actor/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_character_puppet', actor: 'Meera', height: 3.0 }]), /height/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_character_puppet', actor: 'Meera', build: 'huge' }]), /build/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_character_puppet', actor: 'Meera', shirt: 'blue' }]), /hex color/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_character_puppet', actor: 'Meera', pose: 'teleport' }]), /puppet pose/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_character_puppet', actor: 'Meera' }]), /at least one puppet field/);
});

test('precision camera commands (bezier eases, roll, path, shudder, speedCurve, pathMode) validate, describe, clear, and undo', () => {
  const base = {
    id: 'scene',
    title: 'Precision',
    characters: [{ name: 'Mira' }],
    shots: [{ id: 's1', title: 'Whip', duration: 6, approval: 'approved' }],
  };
  const session = createSceneCommandSession();
  let current = base;
  const run = (args, name = 'studio3d_apply') => session.mutate({
    name,
    args,
    plan: current,
    context: { sceneId: 'scene', capabilities: { commands: ['add_camera', 'position_camera', 'set_camera_keys', 'set_camera_speed_curve', 'set_camera_path_mode', 'set_camera_roll', 'undo'] } },
    makeId: () => 'cam1',
    commit: (next) => { current = next; },
  });

  run({
    sceneId: 'scene',
    revision: session.observe(current),
    requestId: 'prec-1',
    commands: [
      { op: 'add_camera', name: 'Dutch Cam', position: [0, 2, 10], target: [0, 1, 0], fov: 40, roll: 10 },
      { op: 'position_camera', id: 'cam1', roll: -14 },
      {
        op: 'set_camera_keys',
        shotId: 's1',
        keys: [
          { time: 0, position: [0, 2, 10], target: [0, 1, 0], fov: 40, roll: 0, ease: 'snap' },
          {
            time: 3,
            position: [8, 3, 2],
            target: [0, 1, 0],
            fov: 50,
            roll: 15,
            ease: [0.34, 1.35, 0.64, 1],
            path: { type: 'orbit', sweepDeg: 90, rise: 1 },
            shudder: { mode: 'wobble', beats: 4, amp: 0.2, envelope: 'fade', from: 0.1, to: 0.9 },
          },
        ],
      },
      { op: 'set_camera_speed_curve', shotId: 's1', speedCurve: 'slow-mo-mid' },
      { op: 'set_camera_path_mode', shotId: 's1', mode: 'smooth' },
      { op: 'set_camera_roll', shotId: 's1', roll: -6 },
    ],
  });

  assert.equal(current.cameras[0].roll, -14);
  assert.equal(current.shots[0].speedCurve, 'slow-mo-mid');
  assert.equal(current.shots[0].cameraPathMode, 'smooth');
  assert.equal(current.shots[0].cameraRoll, -6);
  assert.equal(current.shots[0].cameraKeys[1].roll, 15);
  assert.deepEqual(current.shots[0].cameraKeys[1].path, { type: 'orbit', sweepDeg: 90, rise: 1 });
  assert.deepEqual(current.shots[0].cameraKeys[1].shudder, { mode: 'wobble', beats: 4, amp: 0.2, envelope: 'fade', from: 0.1, to: 0.9 });

  const described = describeScene(current, { shot: current.shots[0], clock: { frame: 0, fps: 24 }, revision: session.observe(current), canEdit: true });
  assert.equal(described.shots[0].speedCurve, 'slow-mo-mid');
  assert.equal(described.shots[0].cameraPathMode, 'smooth');
  assert.equal(described.shots[0].cameraRoll, -6);
  assert.ok(described.capabilities.commands.includes('set_camera_speed_curve'));
  assert.ok(described.capabilities.commands.includes('set_camera_path_mode'));
  assert.ok(described.capabilities.commands.includes('set_camera_roll'));

  // Undo restores cleanly
  run({ sceneId: 'scene', revision: session.observe(current), requestId: 'undo-prec' }, 'studio3d_undo');
  assert.equal(current.cameras, undefined);
  assert.equal(current.shots[0].speedCurve, undefined);
  assert.equal(current.shots[0].cameraPathMode, undefined);
  assert.equal(current.shots[0].cameraRoll, undefined);
  assert.equal(current.shots[0].cameraKeys, undefined);
  assert.equal(current.shots[0].approval, 'approved');

  // Clear ops & validation refusals
  const cleared = applySceneCommands(
    { ...base, shots: [{ ...base.shots[0], speedCurve: 'whip-mid', cameraPathMode: 'smooth', cameraRoll: 12 }] },
    [
      { op: 'set_camera_speed_curve', shotId: 's1', speedCurve: 'normal' },
      { op: 'set_camera_path_mode', shotId: 's1', mode: null },
      { op: 'set_camera_roll', shotId: 's1', roll: null },
    ],
    () => 'id',
  );
  assert.equal(cleared.plan.shots[0].speedCurve, undefined);
  assert.equal(cleared.plan.shots[0].cameraPathMode, undefined);
  assert.equal(cleared.plan.shots[0].cameraRoll, undefined);

  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_keys', shotId: 's1', keys: [{ time: 0, position: [0, 2, 8], target: [0, 1, 0], roll: 250 }] }]), /roll/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_keys', shotId: 's1', keys: [{ time: 0, position: [0, 2, 8], target: [0, 1, 0], ease: 'unknown' }] }]), /ease/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_keys', shotId: 's1', keys: [{ time: 0, position: [0, 2, 8], target: [0, 1, 0], path: 'zigzag' }] }]), /path mode/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_keys', shotId: 's1', keys: [{ time: 0, position: [0, 2, 8], target: [0, 1, 0], shudder: { mode: 'boom' } }] }]), /shudder/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_speed_curve', shotId: 's1', speedCurve: 'warp' }]), /speed curve/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_path_mode', shotId: 's1', mode: 'orbit' }]), /straight or smooth/);
  assert.throws(() => applySceneCommands(base, [{ op: 'set_camera_roll', shotId: 's1', roll: -200 }]), /roll/);
});
