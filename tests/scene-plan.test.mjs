import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSceneWorkflow, normalizeScenePlan } from '../electron/scene-plan.mjs';
import { executeWorkflow, normalizeWorkflow } from '../src/workflow.mjs';

const plan = () => ({ title: 'A meeting', description: 'A robot finds a friend', location: 'Station', style: 'Warm', setting: 'interior',
  characters: [{ name: 'Mira', details: 'Blue coat', reference: 'character.png' }],
  shots: [{ title: 'Arrival', action: 'Mira enters', camera: 'wide', movement: 'push', characterMovement: 'forward', duration: '3', approval: 'approved' }] });

test('scene plan retains character references, shot direction and review status', () => {
  const normalized = normalizeScenePlan(plan());
  assert.equal(normalized.characters[0].details, 'Blue coat');
  assert.equal(normalized.characters[0].reference, 'character.png');
  assert.deepEqual(normalized.shots[0], { title: 'Arrival', action: 'Mira enters', camera: 'wide', movement: 'push', characterMovement: 'forward', duration: 3, approval: 'approved' });
  assert.deepEqual(normalizeScenePlan(JSON.parse(JSON.stringify(normalized))), normalized);
});

test('scene plans reject invalid or excessive jobs before Blender starts', () => {
  assert.throws(() => normalizeScenePlan({}), /character and shot lists/);
  assert.throws(() => normalizeScenePlan({ ...plan(), shots: [] }), /at least one shot/);
  assert.doesNotThrow(() => normalizeScenePlan({
    ...plan(),
    characters: Array(12).fill({ name: 'Cast' }),
    shots: Array(16).fill(plan().shots[0]),
    props: Array(240).fill({ kind: 'box', name: 'B' }),
  }));
  assert.throws(() => normalizeScenePlan({ ...plan(), shots: Array(17).fill(plan().shots[0]) }), /16 shots/);
  assert.throws(() => normalizeScenePlan({ ...plan(), characters: Array(13).fill({}) }), /12 characters/);
  assert.throws(() => normalizeScenePlan({ ...plan(), props: Array(241).fill({ kind: 'box' }) }), /240 props/);
  for (const duration of [0, 61, 'not a number']) {
    assert.throws(() => normalizeScenePlan({ ...plan(), shots: [{ duration }] }), /duration/);
  }
});

test('scene plans preserve cinema camera motion fields and dusk/moonlight lighting', () => {
  const input = {
    ...plan(),
    lighting: 'moonlight',
    shots: [{
      ...plan().shots[0],
      duration: 6,
      cameraKeys: [
        { time: 4, position: [2, 5, 8], target: [0, 2, 0], fov: 35, ease: 'ease-out' },
        { time: 0, position: [0, 2, 10], target: [0, 1, 0], fov: 50, ease: 'linear' },
      ],
      cameraFollow: { actor: 0, mode: 'track' },
      cameraShake: { preset: 'impact', impactAt: 2.5 },
    }],
  };
  const normalized = normalizeScenePlan(input);
  assert.equal(normalized.lighting, 'moonlight');
  assert.deepEqual(normalized.shots[0].cameraKeys, [
    { time: 0, position: [0, 2, 10], target: [0, 1, 0], fov: 50, ease: 'linear' },
    { time: 4, position: [2, 5, 8], target: [0, 2, 0], fov: 35, ease: 'ease-out' },
  ]);
  assert.deepEqual(normalized.shots[0].cameraFollow, { actor: 0, mode: 'track', offset: [0, 1.5, 3.5] });
  assert.deepEqual(normalized.shots[0].cameraShake, { preset: 'impact', impactAt: 2.5 });
  assert.deepEqual(normalizeScenePlan(JSON.parse(JSON.stringify(normalized))), normalized);

  assert.equal(normalizeScenePlan({ ...plan(), lighting: 'dusk' }).lighting, 'dusk');
  assert.equal(normalizeScenePlan({ ...plan(), lighting: 'studio' }).lighting, undefined);
  assert.equal(normalizeScenePlan({ ...plan(), renderStyle: 'claymation' }).renderStyle, 'claymation');
  assert.equal(normalizeScenePlan({ ...plan(), renderStyle: 'cel' }).renderStyle, 'cel');
  assert.equal(normalizeScenePlan({ ...plan(), renderStyle: 'default' }).renderStyle, undefined);
  assert.equal(normalizeScenePlan(plan()).renderStyle, undefined);
  assert.equal(normalizeScenePlan({ ...plan(), shots: [{ ...plan().shots[0], cameraShake: { preset: 'off' } }] }).shots[0].cameraShake, undefined);
});

test('scene plans preserve precision camera curves, speedCurve, cameraPathMode, roll, orbit/turn/dollyZoom path, and shudder', () => {
  const input = {
    ...plan(),
    cameras: [{ id: 'c1', name: 'Hero', position: [0, 2, 10], target: [0, 1, 0], fov: 45, roll: 12 }],
    shots: [{
      ...plan().shots[0],
      duration: 5,
      cameraId: 'c1',
      speedCurve: 'whip-mid',
      cameraPathMode: 'smooth',
      cameraRoll: -8,
      cameraKeys: [
        { time: 0, position: [0, 2, 10], target: [0, 1, 0], fov: 40, roll: 0, ease: 'snap' },
        {
          time: 2.5,
          position: [8, 3, 2],
          target: [0, 1, 0],
          fov: 50,
          roll: 18,
          ease: [0.34, 1.35, 0.64, 1],
          path: { type: 'orbit', sweepDeg: 90, rise: 1, center: [0, 1, 0] },
          shudder: { mode: 'jerk', beats: 4, amp: 0.3, envelope: 'fade', from: 0.1, to: 0.9 },
        },
        {
          time: 5,
          position: [8, 3, -6],
          target: [0, 1, 0],
          ease: [{ x: 0, y: 0, out: [0.2, 0] }, { x: 0.5, y: 0.8 }, { x: 1, y: 1, in: [-0.2, 0] }],
          path: { type: 'dollyZoom' },
        },
      ],
    }],
  };
  const normalized = normalizeScenePlan(input);
  assert.equal(normalized.cameras[0].roll, 12);
  assert.equal(normalized.shots[0].speedCurve, 'whip-mid');
  assert.equal(normalized.shots[0].cameraPathMode, 'smooth');
  assert.equal(normalized.shots[0].cameraRoll, -8);
  assert.equal(normalized.shots[0].cameraKeys[0].ease, 'snap');
  assert.deepEqual(normalized.shots[0].cameraKeys[1].ease, [0.34, 1.35, 0.64, 1]);
  assert.deepEqual(normalized.shots[0].cameraKeys[1].path, { type: 'orbit', sweepDeg: 90, rise: 1, center: [0, 1, 0] });
  assert.deepEqual(normalized.shots[0].cameraKeys[1].shudder, { mode: 'jerk', beats: 4, amp: 0.3, envelope: 'fade', from: 0.1, to: 0.9 });
  assert.deepEqual(normalized.shots[0].cameraKeys[2].path, { type: 'dollyZoom' });
  assert.equal(normalized.shots[0].cameraKeys[2].ease.length, 3);
  assert.deepEqual(normalizeScenePlan(JSON.parse(JSON.stringify(normalized))), normalized);

  // 'normal' speedCurve is omitted to keep legacy plans clean
  const plain = normalizeScenePlan({ ...plan(), shots: [{ ...plan().shots[0], speedCurve: 'normal' }] });
  assert.equal(Object.hasOwn(plain.shots[0], 'speedCurve'), false);
});

test('scene plans preserve optional character puppet settings and per-shot actor poses', () => {
  const legacy = normalizeScenePlan(plan());
  assert.equal(Object.hasOwn(legacy.characters[0], 'puppet'), false, 'legacy character omits puppet');

  const input = {
    ...plan(),
    characters: [
      { name: 'Surya', puppet: { height: 1.76, build: 'average', shirt: '#1B1F26', pants: '#232933', skin: '#c48b6c', hair: '#1a1715', pose: 'run' } },
      { name: 'Meera', puppet: {} },
    ],
    shots: [{
      ...plan().shots[0],
      duration: 4,
      actorPaths: [{ actor: 0, keys: [[0, 0, 18, 0], [3, 0, 18, 10]], pose: 'duck' }],
    }],
  };
  const normalized = normalizeScenePlan(input);
  assert.deepEqual(normalized.characters[0].puppet, {
    height: 1.76, build: 'average', shirt: '#1b1f26', pants: '#232933', skin: '#c48b6c', hair: '#1a1715', pose: 'run',
  });
  assert.equal(Object.hasOwn(normalized.characters[1], 'puppet'), false);
  assert.equal(normalized.shots[0].actorPaths[0].pose, 'duck');
  assert.deepEqual(normalizeScenePlan(JSON.parse(JSON.stringify(normalized))), normalized);
});

test('local scenes support 60-second shots and retain shot IDs when reopened', () => {
  const input = { ...plan(), shots: [{ ...plan().shots[0], id: 'bridge-approach', duration: 60 }] };
  const normalized = normalizeScenePlan(input);
  assert.equal(normalized.shots[0].duration, 60);
  assert.equal(normalized.shots[0].id, 'bridge-approach');
  assert.deepEqual(normalizeScenePlan(JSON.parse(JSON.stringify(normalized))), normalized);
});

test('untrusted fields do not become executable settings or filesystem paths', () => {
  const normalized = normalizeScenePlan({ ...plan(), executable: 'malicious.exe', outputRoot: '../other',
    shots: [{ ...plan().shots[0], camera: 'unexpected', script: 'do something' }] });
  assert.equal(normalized.shots[0].camera, 'wide');
  assert.equal(Object.hasOwn(normalized, 'executable'), false);
  assert.equal(Object.hasOwn(normalized, 'outputRoot'), false);
  assert.equal(Object.hasOwn(normalized.shots[0], 'script'), false);
});

test('scene workflow carries the brief through shot instructions and approval', async () => {
  const workflow = buildSceneWorkflow(plan(), 'C:\\rendered');
  const shot = workflow.nodes.find((node) => node.id === 'shot-01');
  assert.deepEqual(shot.data.files.map((file) => file.path), [
    'C:\\rendered\\shot-01-01.png', 'C:\\rendered\\shot-01-02.png', 'C:\\rendered\\shot-01-03.png',
  ]);
  const saved = normalizeWorkflow(JSON.parse(JSON.stringify(workflow)));
  const result = await executeWorkflow({ ...saved, review: async () => true });
  assert.equal(result.status, 'done');
  assert.match(result.outputs['output-01'], /Mira: Blue coat/);
  assert.match(result.outputs['output-01'], /Action: Mira enters/);
});
