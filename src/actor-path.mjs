// Actor paths (issue #81): where each actor stands at which second of a shot.
// keys: [[seconds, x, z], ...] (y = 0) or [[seconds, x, y, z], ...] in editor coordinates (X right, Y up, Z forward), sorted by time.
// electron/blender_scene.py has the same rule in actor_at; tests/actor-path.test.mjs keeps the two equal.
import { POSE_BLEND_SECONDS, normalizePuppetPose } from './actor-puppet.mjs';

export const PATH_LIMITS = Object.freeze({ keys: 12, reach: 100, clipLength: 80 });
export const GRAVITY = 9.81;

/** Unpacks a 3-tuple [t, x, z] (y = 0) or 4-tuple [t, x, y, z] key into [t, x, y, z]. */
export function unpackActorKey(key) {
  return key.length === 4 ? [key[0], key[1], key[2], key[3]] : [key[0], key[1], 0, key[2]];
}

function evalPath(keys, seconds) {
  let heading = 0;
  let turned = false;
  let distance = 0;
  for (let i = 1; i < keys.length; i++) {
    const [t0, x0, y0, z0] = unpackActorKey(keys[i - 1]);
    const [t1, x1, y1, z1] = unpackActorKey(keys[i]);
    const length = Math.hypot(x1 - x0, z1 - z0);
    if (length > 0 && (!turned || seconds > t0)) { heading = Math.atan2(x1 - x0, z1 - z0); turned = true; }
    if (seconds < t0) return { x: x0, y: y0, z: z0, heading, distance, speed: 0 };
    if (seconds < t1) {
      const span = t1 - t0;
      const f = span > 0 ? (seconds - t0) / span : 0;
      return {
        x: x0 + (x1 - x0) * f,
        y: y0 + (y1 - y0) * f,
        z: z0 + (z1 - z0) * f,
        heading,
        distance: distance + length * f,
        speed: span > 0 ? length / span : 0,
      };
    }
    distance += length;
  }
  const [, x, y, z] = unpackActorKey(keys.at(-1));
  return { x, y, z, heading, distance, speed: 0 };
}

/** Position (x, y, z), heading (radians, 0 = facing +Z), walked distance, horizontal speed (m/s), and falling flag at `seconds`. Waits at the first key, stays at the last. */
export function actorAt(keys, seconds, options = {}) {
  if (!Array.isArray(keys) || !keys.length) {
    return { x: 0, y: 0, z: 0, heading: 0, distance: 0, speed: 0, falling: false };
  }
  const fallAt = options?.fallAt;
  if (Number.isFinite(fallAt) && seconds > fallAt) {
    const atFall = evalPath(keys, fallAt);
    const dt = seconds - fallAt;
    const floor = atFall.y > 0 ? 0 : -PATH_LIMITS.reach;
    const y = Math.max(floor, atFall.y - 0.5 * GRAVITY * dt * dt);
    return { x: atFall.x, y, z: atFall.z, heading: atFall.heading, distance: atFall.distance, speed: 0, falling: true };
  }
  return { ...evalPath(keys, seconds), falling: false };
}

/** Evaluates active pose and smooth transition blend at `seconds` for an actor path entry. */
export function poseAt(entry, seconds, fallbackPose = 'auto', blendSeconds = POSE_BLEND_SECONDS) {
  const basePose = entry?.pose || fallbackPose || 'auto';
  const rawKeys = entry?.poseKeys;
  if (!Array.isArray(rawKeys) || !rawKeys.length) {
    return { pose: basePose, prevPose: null, blend: 1 };
  }
  const keys = rawKeys
    .filter((item) => item && typeof item === 'object' && Number.isFinite(item.time) && item.pose)
    .sort((a, b) => a.time - b.time);
  if (!keys.length) {
    return { pose: basePose, prevPose: null, blend: 1 };
  }
  const t = Number.isFinite(seconds) ? seconds : 0;
  if (t < keys[0].time) {
    return { pose: basePose, prevPose: null, blend: 1 };
  }
  let idx = 0;
  for (let i = 1; i < keys.length; i++) {
    if (keys[i].time <= t) idx = i;
    else break;
  }
  const active = keys[idx];
  if (idx === 0 && active.time <= 0) {
    return { pose: active.pose, prevPose: null, blend: 1 };
  }
  const prevPose = idx > 0 ? keys[idx - 1].pose : basePose;
  const elapsed = t - active.time;
  if (blendSeconds > 0 && elapsed < blendSeconds - 1e-12 && prevPose !== active.pose) {
    return { pose: active.pose, prevPose, blend: elapsed / blendSeconds };
  }
  return { pose: active.pose, prevPose: null, blend: 1 };
}

/** Keeps only valid paths: one per real actor, 1–12 keys (3-tuple or 4-tuple) inside the shot's time and the ±100 m stage, sorted by time, plus optional clip, pose, fallAt & poseKeys. */
export function normalizeActorPaths(paths, actorCount, duration) {
  if (!Array.isArray(paths)) return [];
  const seen = new Set();
  const clean = [];
  for (const path of paths) {
    const actor = path?.actor;
    if (!Number.isSafeInteger(actor) || actor < 0 || actor >= actorCount || seen.has(actor) || !Array.isArray(path.keys)) continue;
    const keys = path.keys
      .filter((key) => Array.isArray(key) && (key.length === 3 || key.length === 4) && key.every(Number.isFinite) &&
        key[0] >= 0 && key[0] <= duration &&
        key.slice(1).every((coord) => Math.abs(coord) <= PATH_LIMITS.reach))
      .map((key) => key.length === 4 ? [key[0], key[1], key[2], key[3]] : [key[0], key[1], key[2]])
      .sort((a, b) => a[0] - b[0])
      .filter((key, i, all) => i === 0 || key[0] > all[i - 1][0])
      .slice(0, PATH_LIMITS.keys);
    if (!keys.length) continue;
    seen.add(actor);
    const clip = typeof path.clip === 'string' ? path.clip.trim().slice(0, PATH_LIMITS.clipLength) : '';
    const pose = normalizePuppetPose(path.pose);
    const fallAt = Number.isFinite(path.fallAt) && path.fallAt >= 0 && path.fallAt <= duration ? path.fallAt : undefined;
    const poseKeys = Array.isArray(path.poseKeys)
      ? path.poseKeys
          .map((item) => {
            if (!item || typeof item !== 'object' || !Number.isFinite(item.time) || item.time < 0 || item.time > duration) return null;
            const normalized = normalizePuppetPose(item.pose);
            return normalized ? { time: item.time, pose: normalized } : null;
          })
          .filter(Boolean)
          .sort((a, b) => a.time - b.time)
          .filter((item, i, all) => i === 0 || item.time > all[i - 1].time)
          .slice(0, PATH_LIMITS.keys)
      : [];
    clean.push({
      actor,
      keys,
      ...(clip ? { clip } : {}),
      ...(pose ? { pose } : {}),
      ...(fallAt !== undefined ? { fallAt } : {}),
      ...(poseKeys.length ? { poseKeys } : {}),
    });
  }
  return clean;
}
