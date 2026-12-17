import test from 'node:test';
import assert from 'node:assert/strict';
import { AnimationClip, Bone, Group, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';
import { createActorPose } from '../src/scene-actor-pose.mjs';

test('an imported action changes bone pose and seeks deterministically without double path travel', () => {
  const model = new Group();
  const hips = new Bone();
  hips.name = 'Hips';
  const leg = new Bone();
  leg.name = 'Leg';
  hips.add(leg);
  model.add(hips);
  const swing = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 1.2);
  const clip = new AnimationClip('run', 1, [
    new VectorKeyframeTrack('Hips.position', [0, 0.5, 1], [0, 1, 0, 1, 1.2, 0, 2, 1, 0]),
    new QuaternionKeyframeTrack('Leg.quaternion', [0, 0.5, 1], [0, 0, 0, 1, ...swing.toArray(), 0, 0, 0, 1]),
  ]);

  const pose = createActorPose(model, clip, true);
  pose.seek(0);
  const first = leg.quaternion.clone();
  pose.seek(0.5);
  const middle = leg.quaternion.clone();
  assert.ok(first.angleTo(middle) > 1);
  assert.equal(hips.position.x, 0);
  assert.ok(hips.position.y > 1);
  pose.seek(0.75);
  pose.seek(0.5);
  assert.ok(leg.quaternion.angleTo(middle) < 0.001);
  pose.dispose();

  const rootMotion = createActorPose(model, clip, false);
  rootMotion.seek(0.5);
  assert.equal(hips.position.x, 1);
  rootMotion.dispose();
});
