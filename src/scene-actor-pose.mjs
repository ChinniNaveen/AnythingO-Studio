import { AnimationMixer, PropertyBinding } from 'three';
import { clipTime } from './walk-sync.mjs';

const ROOT_NAMES = /^(root|hips|pelvis|armature|mixamorighips)$/i;

// Remove net horizontal drift from familiar rig roots when blocking owns travel.
// Keep vertical bob, limb transforms, and horizontal sway within the cycle.
function inPlaceClip(clip, model, travel = { distance: 0 }) {
  const copy = clip.clone();
  for (const track of copy.tracks) {
    const { nodeName, propertyName } = PropertyBinding.parseTrackName(track.name);
    if (propertyName !== 'position' || (nodeName !== model.name && !ROOT_NAMES.test(nodeName))) continue;
    if (track.getValueSize() !== 3 || track.times.length < 2) continue;
    const first = track.times[0];
    const length = track.times[track.times.length - 1] - first;
    if (length <= 0) continue;
    const end = track.values.length - 3;
    const dx = track.values[end] - track.values[0];
    const dz = track.values[end + 2] - track.values[2];
    travel.distance = Math.max(travel.distance, Math.hypot(dx, dz) * (model.scale?.x || 1));
    track.times.forEach((time, index) => {
      const fraction = (time - first) / length;
      track.values[index * 3] -= dx * fraction;
      track.values[index * 3 + 2] -= dz * fraction;
    });
  }
  return copy;
}

export function createActorPose(model, clip, blockingTravel) {
  const travel = { distance: 0 };
  const source = blockingTravel ? inPlaceClip(clip, model, travel) : clip;
  const mixer = new AnimationMixer(model);
  const action = mixer.clipAction(source).play();
  action.paused = true;

  return {
    /** How far one loop of the clip's root travels, in metres (0 for an in-place clip). */
    measuredStride: travel.distance,
    seek(seconds, distance = 0, stride = 0) {
      action.time = clipTime({ seconds, distance, stride, duration: source.duration });
      mixer.update(0);
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(model);
    },
  };
}
