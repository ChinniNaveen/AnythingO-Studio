import { normalizeStage, sceneLimits } from './scene-plan.mjs';
import { normalizeActorPaths, PATH_LIMITS, unpackActorKey } from '../src/actor-path.mjs';
import { PUPPET_BUILDS, PUPPET_LIMITS, PUPPET_POSES, normalizePuppet, normalizePuppetPose } from '../src/actor-puppet.mjs';
import {
  CAMERA_LIMITS,
  normalizeCameraFollow,
  normalizeCameraKeys,
  normalizeCameraPath,
  normalizeCameraShake,
  normalizeCameraShudder,
  normalizeEase,
  normalizeSpeedCurve,
} from '../src/camera-motion.mjs';
import { MUSIC_FILE, MUSIC_LIMITS, cleanCues, musicSummary, normalizeMusic } from '../src/scene-music.mjs';
import { LIGHTING_PLAN_VALUES } from '../src/studio-lighting.mjs';
import { computeAssemblyBounds, validateAssemblyParts } from '../src/studio-procedural-parts.mjs';
import { getSetTemplate, listSetTemplateSummaries } from '../src/studio-set-templates.mjs';
import {
  BRUSH_PRESETS,
  buildBrushProps,
  collectSceneFootprints,
  getBrushPreset,
  sampleLineStroke,
  sampleScatterStroke,
} from '../src/studio-prop-brush.mjs';
import { WEATHER_KINDS, normalizeWeather } from '../src/studio-weather.mjs';
import {
  CROWD_KINDS,
  CROWD_LIMITS,
  CROWD_PRESETS,
  countCrowdExtras,
  normalizeCrowds,
} from '../src/studio-crowds.mjs';

const fail = message => { throw new Error(message); };
const vec = (value, size, min, max) => Array.isArray(value) && value.length === size &&
  value.every(item => Number.isFinite(item) && item >= min && item <= max);
const nameFor = (name, fallback) => {
  if (name === undefined) return fallback;
  if (typeof name !== 'string' || !name.trim() || name.length > 80) fail('Enter a name of 1 to 80 characters.');
  return name.trim();
};
export const objectPosition = prop => [prop.x ?? 0, prop.elevation ?? 0, -(prop.y ?? 0)];
const placement = position => {
  if (!vec(position, 3, -100, 100)) fail('Position needs three metre coordinates from -100 to 100.');
  return { x: position[0], elevation: position[1], y: -position[2] };
};

export function createSceneProp(plan, { kind, id, name, position, file = '', parts, credit = '' }) {
  if (!['box', 'wall', 'glb', 'assembly'].includes(kind)) fail('Choose a supported prop type.');
  if (kind === 'glb' && !/\.glb$/i.test(file)) fail('Choose a GLB file.');
  const props = plan.props || [];
  if (props.length >= sceneLimits.props) fail('This scene is full. Remove a prop before adding another.');
  return { ...plan, props: [...props, { id, kind, name: nameFor(name, kind === 'wall' ? 'Wall' : 'Box'),
    ...placement(position), file, credit, ...(parts ? { parts } : {}) }] };
}

/** Atomic multi-prop commit (used by 3D Prop Brush & batch commands) so 1 undo removes the entire stroke. */
export function addScenePropsBatch(plan, propsToAdd) {
  if (!Array.isArray(propsToAdd) || !propsToAdd.length) fail('Supply at least one prop to add.');
  const existing = Array.isArray(plan.props) ? plan.props : [];
  if (existing.length + propsToAdd.length > sceneLimits.props) {
    fail(`Adding ${propsToAdd.length} props would exceed the ${sceneLimits.props}-prop limit.`);
  }
  const clean = propsToAdd.map((raw, index) => {
    const kind = raw?.kind;
    if (!['box', 'wall', 'glb', 'assembly'].includes(kind)) fail(`Prop ${index + 1}: choose a supported prop type.`);
    const file = typeof raw.file === 'string' ? raw.file.slice(0, 1000) : '';
    if (kind === 'glb' && !/\.glb$/i.test(file)) fail(`Prop ${index + 1}: choose a GLB file.`);
    let cleanParts;
    if (kind === 'assembly') {
      cleanParts = validateAssemblyParts(raw.parts);
      if (!cleanParts) fail(`Prop ${index + 1} has invalid geometry.`);
    }
    const x = Number(raw.x);
    const y = Number(raw.y);
    const elevation = raw.elevation === undefined ? 0 : Number(raw.elevation);
    if (!vec([x, y, elevation], 3, -100, 100)) fail(`Prop ${index + 1}: position must stay within ±100 metres.`);
    if (raw.rotation !== undefined && !vec(raw.rotation, 3, -360, 360)) {
      fail(`Prop ${index + 1}: rotation needs three angles from -360 to 360 degrees.`);
    }
    if (raw.scale !== undefined && !vec(raw.scale, 3, 0.01, 20)) {
      fail(`Prop ${index + 1}: scale needs three factors from 0.01 to 20.`);
    }
    return {
      ...(typeof raw.id === 'string' && raw.id.trim() ? { id: raw.id.trim().slice(0, 80) } : {}),
      kind,
      name: nameFor(raw.name, kind === 'wall' ? 'Wall' : 'Prop'),
      x,
      y,
      ...(elevation ? { elevation } : {}),
      ...(raw.rotation ? { rotation: raw.rotation } : {}),
      ...(raw.scale ? { scale: raw.scale } : {}),
      file: kind === 'glb' ? file : '',
      credit: typeof raw.credit === 'string' ? raw.credit.slice(0, 500) : '',
      ...(cleanParts ? { parts: cleanParts } : {}),
    };
  });
  return {
    ...plan,
    props: [...existing, ...clean],
    shots: (plan.shots || []).map(shot => ({ ...shot, approval: 'draft' })),
  };
}

export function changeSceneProp(plan, index, patch) {
  const prop = plan.props?.[index];
  if (!prop) fail('The object is no longer in this scene.');
  const keys = ['x', 'y', 'elevation', 'rotation', 'scale'];
  const transforms = keys.some(key => Object.hasOwn(patch, key));
  if (transforms && prop.locked) fail('Unlock this object before moving it.');
  if (keys.slice(0, 3).some(key => Object.hasOwn(patch, key) && !vec([patch[key]], 1, -100, 100))) fail('Position must stay within ±100 metres.');
  if (Object.hasOwn(patch, 'rotation') && !vec(patch.rotation, 3, -360, 360)) fail('Rotation needs three angles from -360 to 360 degrees.');
  if (Object.hasOwn(patch, 'scale') && !vec(patch.scale, 3, .01, 20)) fail('Scale needs three factors from 0.01 to 20.');
  return { ...plan, props: plan.props.map((item, i) => i === index ? { ...item, ...patch } : item),
    shots: plan.shots.map(shot => ({ ...shot, approval: 'draft' })) };
}

/** #275: the scene's music file and where it starts (offset: music time at scene start). No file takes the music off. */
export function setSceneMusic(plan, { file, offset } = {}) {
  if (file === null || file === '') { const { music: _gone, ...rest } = plan; return rest; }
  const next = { ...(plan.music || {}) };
  if (file !== undefined) { if (typeof file !== 'string' || !MUSIC_FILE.test(file.trim())) fail('Choose a sound file: mp3, wav, flac, m4a, aac, ogg or opus.');
    if (next.file && next.file !== file.trim()) { delete next.cues; delete next.offset; } // another song: its cues and start were for the old one
    next.file = file.trim(); }
  if (offset !== undefined) { if (!Number.isFinite(offset) || Math.abs(offset) > MUSIC_LIMITS.seconds) fail('The music offset is in seconds, from -3600 to 3600.'); next.offset = offset; }
  if (!next.file) fail('Choose the music file first.');
  return { ...plan, music: normalizeMusic(next) };
}

/** #275: the scene's beat cues, in music time (seconds, to the millisecond), each with an optional label. */
export function setSceneCues(plan, cues) {
  if (!plan.music) fail('Choose the scene\'s music first.');
  if (!Array.isArray(cues)) fail('Cues are a list of times in seconds, or of { time, label }.');
  if (cues.length > MUSIC_LIMITS.cues) fail(`A scene can have up to ${MUSIC_LIMITS.cues} cues.`);
  const bad = cues.findIndex((c) => { const t = typeof c === 'number' ? c : Number(c?.time); return !Number.isFinite(t) || t < 0 || t > MUSIC_LIMITS.seconds; });
  if (bad >= 0) fail(`Cue ${bad + 1} needs a time from 0 to ${MUSIC_LIMITS.seconds} seconds.`);
  return { ...plan, music: normalizeMusic({ ...plan.music, cues: cleanCues(cues) }) };
}

function validateCameraPose({ position, target, fov, roll }) {
  if (!vec(position, 3, -500, 500) || !vec(target, 3, -500, 500) || !vec([fov], 1, 10, 110)) fail('Enter a camera position and target in metres and a 10–110° field of view.');
  if (position.every((item, index) => item === target[index])) fail('The camera and its target must be in different positions.');
  if (roll !== undefined && roll !== null && !vec([roll], 1, CAMERA_LIMITS.minRoll, CAMERA_LIMITS.maxRoll)) {
    fail(`Camera roll must be between ${CAMERA_LIMITS.minRoll} and ${CAMERA_LIMITS.maxRoll} degrees.`);
  }
}

export function createSceneCamera(plan, { id, name, position = [7, 5, 9], target = [0, 1, 0], fov = 45, roll }) {
  const cameras = plan.cameras || [];
  if (cameras.length >= 16) fail('This scene already has 16 cameras.');
  validateCameraPose({ position, target, fov, roll });
  return { ...plan, cameras: [...cameras, { id, name: nameFor(name, 'Camera ' + (cameras.length + 1)), position, target, fov, near: .1, far: 1000, ...(Number.isFinite(roll) ? { roll } : {}) }],
    shots: plan.shots.map(shot => ({ ...shot, approval: 'draft' })) };
}

export function changeSceneCamera(plan, id, patch) {
  const camera = plan.cameras?.find(item => item.id === id);
  if (!camera) fail('This camera is not in the active scene.');
  const poseChanged = ['position', 'target', 'fov', 'roll'].some(key => Object.hasOwn(patch, key));
  if (poseChanged && camera.locked) fail('Unlock this camera before changing its pose.');
  const next = { ...camera, ...patch };
  if (next.roll === null) delete next.roll;
  if (poseChanged) validateCameraPose(next);
  return { ...plan, cameras: plan.cameras.map(item => item.id === id ? next : item),
    shots: plan.shots.map(shot => ({ ...shot, approval: 'draft' })) };
}

export function assignSceneCamera(plan, shotId, cameraId) {
  if (!plan.shots.some(shot => shot.id === shotId)) fail('This shot is not in the active scene.');
  if (cameraId && !plan.cameras?.some(camera => camera.id === cameraId)) fail('This camera is not in the active scene.');
  return { ...plan, shots: plan.shots.map(shot => shot.id === shotId ? { ...shot, cameraId, approval: 'draft' } : shot) };
}

// Issue #81: one actor's timed path in one shot. keyframes: [{ time: seconds, position: [x, y, z] }], optional clip, pose & fallAt.
export function setActorPath(plan, shotId, actorName, keyframes, options = {}) {
  const shot = plan.shots.find(item => item.id === shotId);
  if (!shot) fail('This shot is not in the active scene.');
  const actor = plan.characters.findIndex(person => typeof actorName === 'string' && person.name.toLowerCase() === actorName.trim().toLowerCase());
  if (actor < 0) fail('Choose an actor named in the scene context.');
  const others = (shot.actorPaths || []).filter(path => path.actor !== actor);
  let actorPaths = others;
  if (keyframes !== null) {
    if (!Array.isArray(keyframes) || !keyframes.length || keyframes.length > PATH_LIMITS.keys) fail(`Supply 1 to ${PATH_LIMITS.keys} keyframes.`);
    const hasElevation = keyframes.some(key => Array.isArray(key?.position) && key.position[1] !== 0);
    const keys = keyframes.map(key => {
      if (!vec([key?.time], 1, 0, shot.duration)) fail(`Keyframe times must be 0 to ${shot.duration} seconds.`);
      if (!vec(key.position, 3, -PATH_LIMITS.reach, PATH_LIMITS.reach)) fail('Keyframe positions need three metre coordinates from -100 to 100.');
      return hasElevation ? [key.time, key.position[0], key.position[1], key.position[2]] : [key.time, key.position[0], key.position[2]];
    });
    let clip;
    if (options?.clip !== undefined && options.clip !== null && options.clip !== '') {
      if (typeof options.clip !== 'string' || !options.clip.trim() || options.clip.trim().length > PATH_LIMITS.clipLength) {
        fail(`Clip name must be 1 to ${PATH_LIMITS.clipLength} characters.`);
      }
      clip = options.clip.trim();
    }
    let pose;
    if (options?.pose !== undefined && options.pose !== null && options.pose !== '') {
      pose = normalizePuppetPose(options.pose);
      if (!pose) fail(`Choose a supported puppet pose: ${PUPPET_POSES.map(([id]) => id).join(', ')}.`);
    }
    let fallAt;
    if (options?.fallAt !== undefined && options.fallAt !== null) {
      if (!vec([options.fallAt], 1, 0, shot.duration)) fail(`Fall time must be 0 to ${shot.duration} seconds.`);
      fallAt = options.fallAt;
    }
    const [path] = normalizeActorPaths([{ actor, keys, ...(clip ? { clip } : {}), ...(pose ? { pose } : {}), ...(fallAt !== undefined ? { fallAt } : {}) }], plan.characters.length, shot.duration);
    if (!path || path.keys.length !== keys.length) fail('Give each keyframe a different time.');
    actorPaths = [...others, path].sort((a, b) => a.actor - b.actor);
  }
  return { ...plan, shots: plan.shots.map(item => {
    if (item !== shot) return item;
    const { actorPaths: _old, ...rest } = item;
    return { ...rest, ...(actorPaths.length ? { actorPaths } : {}), approval: 'draft' };
  }) };
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const PUPPET_BUILD_IDS = PUPPET_BUILDS.map(([id]) => id);

function resolveActorIndex(plan, actorRef) {
  if (typeof actorRef === 'string') {
    return plan.characters.findIndex(person => person.name.toLowerCase() === actorRef.trim().toLowerCase());
  }
  if (Number.isSafeInteger(actorRef) && actorRef >= 0 && actorRef < plan.characters.length) {
    return actorRef;
  }
  return -1;
}

export function setCharacterPuppet(plan, actorRef, puppet) {
  const actor = resolveActorIndex(plan, actorRef);
  if (actor < 0) fail('Choose an actor named or indexed in the scene context.');
  if (puppet === null) {
    return {
      ...plan,
      characters: plan.characters.map((person, index) => {
        if (index !== actor) return person;
        const { puppet: _old, ...rest } = person;
        return rest;
      }),
      shots: plan.shots.map(shot => ({ ...shot, approval: 'draft' })),
    };
  }
  if (!puppet || typeof puppet !== 'object' || Array.isArray(puppet)) {
    fail('Supply puppet settings (height, build, shirt, pants, skin, hair, pose), or null to clear.');
  }
  if (puppet.height !== undefined && puppet.height !== null && !vec([puppet.height], 1, PUPPET_LIMITS.minHeight, PUPPET_LIMITS.maxHeight)) {
    fail(`Puppet height must be between ${PUPPET_LIMITS.minHeight} and ${PUPPET_LIMITS.maxHeight} metres.`);
  }
  if (puppet.build !== undefined && puppet.build !== null && puppet.build !== '' && !PUPPET_BUILD_IDS.includes(puppet.build)) {
    fail(`Choose a puppet build: ${PUPPET_BUILD_IDS.join(', ')}.`);
  }
  for (const field of ['shirt', 'pants', 'skin', 'hair']) {
    const color = puppet[field];
    if (color !== undefined && color !== null && color !== '' && (typeof color !== 'string' || !HEX_COLOR.test(color.trim()))) {
      fail(`Puppet ${field} must be a 6-digit hex color like #3b6ea5.`);
    }
  }
  if (puppet.pose !== undefined && puppet.pose !== null && puppet.pose !== '' && !normalizePuppetPose(puppet.pose)) {
    fail(`Choose a supported puppet pose: ${PUPPET_POSES.map(([id]) => id).join(', ')}.`);
  }
  const merged = { ...(plan.characters[actor].puppet || {}), ...puppet };
  const clean = normalizePuppet(merged, actor);
  if (!clean) fail('Supply at least one puppet field (height, build, shirt, pants, skin, hair, pose), or null to clear.');
  return {
    ...plan,
    characters: plan.characters.map((person, index) => index === actor ? { ...person, puppet: clean } : person),
    shots: plan.shots.map(shot => ({ ...shot, approval: 'draft' })),
  };
}

export function setCameraKeys(plan, shotId, keys) {
  const shot = plan.shots.find(item => item.id === shotId);
  if (!shot) fail('This shot is not in the active scene.');
  if (keys === null || (Array.isArray(keys) && !keys.length)) {
    return { ...plan, shots: plan.shots.map(item => {
      if (item !== shot) return item;
      const { cameraKeys: _old, ...rest } = item;
      return { ...rest, approval: 'draft' };
    }) };
  }
  if (!Array.isArray(keys) || keys.length > CAMERA_LIMITS.keys) {
    fail(`Supply 1 to ${CAMERA_LIMITS.keys} camera keyframes, or null to clear.`);
  }
  for (const key of keys) {
    if (!key || typeof key !== 'object') fail('Each camera keyframe must be an object.');
    if (!vec([key.time], 1, 0, shot.duration)) fail(`Camera keyframe times must be 0 to ${shot.duration} seconds.`);
    if (!vec(key.position, 3, -CAMERA_LIMITS.reach, CAMERA_LIMITS.reach) || !vec(key.target, 3, -CAMERA_LIMITS.reach, CAMERA_LIMITS.reach)) {
      fail(`Camera keyframe positions and targets need three metre coordinates from -${CAMERA_LIMITS.reach} to ${CAMERA_LIMITS.reach}.`);
    }
    if (key.position.every((item, index) => item === key.target[index])) fail('The camera and its target must be in different positions.');
    if (key.fov !== undefined && key.fov !== null && !vec([key.fov], 1, CAMERA_LIMITS.minFov, CAMERA_LIMITS.maxFov)) {
      fail(`Camera field of view must be between ${CAMERA_LIMITS.minFov} and ${CAMERA_LIMITS.maxFov} degrees.`);
    }
    if (key.roll !== undefined && key.roll !== null && !vec([key.roll], 1, CAMERA_LIMITS.minRoll, CAMERA_LIMITS.maxRoll)) {
      fail(`Camera roll must be between ${CAMERA_LIMITS.minRoll} and ${CAMERA_LIMITS.maxRoll} degrees.`);
    }
    if (key.ease !== undefined && key.ease !== null && normalizeEase(key.ease) === undefined) {
      fail('Choose a supported camera ease preset, a 4-number cubic-bezier array, or a multi-point curve.');
    }
    if (key.path !== undefined && key.path !== null && normalizeCameraPath(key.path) === undefined) {
      fail('Choose a supported camera path mode: straight, smooth, orbit, turn, or dollyZoom.');
    }
    if (key.shudder !== undefined && key.shudder !== null && normalizeCameraShudder(key.shudder) === undefined) {
      fail('Camera shudder needs a supported mode (jerk, wobble, or stutter).');
    }
  }
  const clean = normalizeCameraKeys(keys, shot.duration);
  if (clean.length !== keys.length) fail('Give each camera keyframe a different time.');
  return { ...plan, shots: plan.shots.map(item => item === shot ? { ...item, cameraKeys: clean, approval: 'draft' } : item) };
}

export function setCameraSpeedCurve(plan, shotId, speedCurve) {
  const shot = plan.shots.find(item => item.id === shotId);
  if (!shot) fail('This shot is not in the active scene.');
  if (speedCurve === null || speedCurve === '' || speedCurve === 'normal') {
    return { ...plan, shots: plan.shots.map(item => {
      if (item !== shot) return item;
      const { speedCurve: _old, ...rest } = item;
      return { ...rest, approval: 'draft' };
    }) };
  }
  const clean = normalizeSpeedCurve(speedCurve);
  if (!clean) fail('Choose a speed curve preset (normal, ramp-in, ramp-out, whip-mid, slow-mo-mid), a 4-number curve, or a multi-point curve.');
  return { ...plan, shots: plan.shots.map(item => item === shot ? { ...item, speedCurve: clean, approval: 'draft' } : item) };
}

export function setCameraPathMode(plan, shotId, mode) {
  const shot = plan.shots.find(item => item.id === shotId);
  if (!shot) fail('This shot is not in the active scene.');
  if (mode === null || mode === '') {
    return { ...plan, shots: plan.shots.map(item => {
      if (item !== shot) return item;
      const { cameraPathMode: _old, ...rest } = item;
      return { ...rest, approval: 'draft' };
    }) };
  }
  if (!['straight', 'smooth'].includes(mode)) fail('Choose a shot camera path mode: straight or smooth.');
  return { ...plan, shots: plan.shots.map(item => item === shot ? { ...item, cameraPathMode: mode, approval: 'draft' } : item) };
}

export function setCameraRoll(plan, shotId, roll) {
  const shot = plan.shots.find(item => item.id === shotId);
  if (!shot) fail('This shot is not in the active scene.');
  if (roll === null) {
    return { ...plan, shots: plan.shots.map(item => {
      if (item !== shot) return item;
      const { cameraRoll: _old, ...rest } = item;
      return { ...rest, approval: 'draft' };
    }) };
  }
  if (!vec([roll], 1, CAMERA_LIMITS.minRoll, CAMERA_LIMITS.maxRoll)) {
    fail(`Camera roll must be between ${CAMERA_LIMITS.minRoll} and ${CAMERA_LIMITS.maxRoll} degrees.`);
  }
  return { ...plan, shots: plan.shots.map(item => item === shot ? { ...item, cameraRoll: roll, approval: 'draft' } : item) };
}

export function setCameraFollow(plan, shotId, follow) {
  const shot = plan.shots.find(item => item.id === shotId);
  if (!shot) fail('This shot is not in the active scene.');
  const clearing = follow === null || follow === '' ||
    (follow && typeof follow === 'object' && (follow.mode === '' || follow.mode === 'off' || follow.mode === null));
  if (clearing) {
    return { ...plan, shots: plan.shots.map(item => {
      if (item !== shot) return item;
      const { cameraFollow: _old, ...rest } = item;
      return { ...rest, approval: 'draft' };
    }) };
  }
  if (!follow || typeof follow !== 'object' || !['aim', 'track'].includes(follow.mode)) {
    fail('Choose camera follow mode "aim" or "track", or null to clear.');
  }
  let actor = -1;
  if (typeof follow.actor === 'string') {
    actor = plan.characters.findIndex(person => person.name.toLowerCase() === follow.actor.trim().toLowerCase());
  } else if (Number.isSafeInteger(follow.actor) && follow.actor >= 0 && follow.actor < plan.characters.length) {
    actor = follow.actor;
  }
  if (actor < 0) fail('Choose an actor named or indexed in the scene context.');
  if (follow.offset !== undefined && follow.offset !== null && !vec(follow.offset, 3, -CAMERA_LIMITS.offsetReach, CAMERA_LIMITS.offsetReach)) {
    fail(`Camera follow offset needs three metre coordinates from -${CAMERA_LIMITS.offsetReach} to ${CAMERA_LIMITS.offsetReach}.`);
  }
  const clean = normalizeCameraFollow({
    actor,
    mode: follow.mode,
    ...(follow.offset !== undefined && follow.offset !== null ? { offset: follow.offset } : {}),
  }, plan.characters.length);
  if (!clean) fail('Choose a valid camera follow target.');
  return { ...plan, shots: plan.shots.map(item => item === shot ? { ...item, cameraFollow: clean, approval: 'draft' } : item) };
}

export function setCameraShake(plan, shotId, shake) {
  const shot = plan.shots.find(item => item.id === shotId);
  if (!shot) fail('This shot is not in the active scene.');
  const clearing = shake === null || shake === 'off' || shake === '' ||
    (shake && typeof shake === 'object' && (shake.preset === 'off' || shake.preset === '' || shake.preset === null));
  if (clearing) {
    return { ...plan, shots: plan.shots.map(item => {
      if (item !== shot) return item;
      const { cameraShake: _old, ...rest } = item;
      return { ...rest, approval: 'draft' };
    }) };
  }
  const payload = typeof shake === 'string' ? { preset: shake } : shake;
  if (!payload || typeof payload !== 'object' || !['subtle', 'urgent', 'impact'].includes(payload.preset)) {
    fail('Choose a camera shake preset: off, subtle, urgent, or impact.');
  }
  if (payload.impactAt !== undefined && payload.impactAt !== null && !vec([payload.impactAt], 1, 0, shot.duration)) {
    fail(`Impact time must be 0 to ${shot.duration} seconds.`);
  }
  const clean = normalizeCameraShake(payload, shot.duration);
  return { ...plan, shots: plan.shots.map(item => item === shot ? { ...item, cameraShake: clean, approval: 'draft' } : item) };
}

/** Set or clear deterministic 3D scene weather (`none`, `rain`, `snow`, `fog`, `dust`). */
export function setSceneWeather(plan, weatherInput) {
  if (weatherInput === null || weatherInput === 'none' || weatherInput === '') {
    const { weather: _gone, ...rest } = plan;
    return { ...rest, shots: (plan.shots || []).map(shot => ({ ...shot, approval: 'draft' })) };
  }
  const payload = typeof weatherInput === 'string' ? { kind: weatherInput } : weatherInput;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail(`Supply weather settings ({ kind, intensity, wind, windAngle, wetness }) or null to clear.`);
  }
  if (payload.kind !== undefined && !WEATHER_KINDS.includes(payload.kind)) {
    fail(`Choose a supported weather kind: ${WEATHER_KINDS.join(', ')}.`);
  }
  const merged = { ...(plan.weather || {}), ...payload };
  const clean = normalizeWeather(merged);
  const { weather: _old, ...rest } = plan;
  return {
    ...rest,
    ...(clean ? { weather: clean } : {}),
    shots: (plan.shots || []).map(shot => ({ ...shot, approval: 'draft' })),
  };
}

/** Set or clear deterministic 3D background crowd groups (<= 6 groups, <= 24 total extras, separate from hero characters). */
export function setSceneCrowds(plan, crowdsInput) {
  if (crowdsInput === null || (Array.isArray(crowdsInput) && crowdsInput.length === 0)) {
    const { crowds: _gone, ...rest } = plan;
    return { ...rest, shots: (plan.shots || []).map(shot => ({ ...shot, approval: 'draft' })) };
  }
  if (!Array.isArray(crowdsInput)) fail('Supply a list of crowd groups or null/[] to clear.');
  for (let i = 0; i < crowdsInput.length; i += 1) {
    const g = crowdsInput[i];
    if (!g || typeof g !== 'object' || Array.isArray(g)) fail(`Crowd ${i + 1} must be an object.`);
    if (g.kind !== undefined && !CROWD_KINDS.includes(g.kind)) {
      fail(`Crowd ${i + 1}: choose a supported kind (${CROWD_KINDS.join(', ')}).`);
    }
  }
  const clean = normalizeCrowds(crowdsInput);
  const { crowds: _old, ...rest } = plan;
  return {
    ...rest,
    ...(clean.length ? { crowds: clean } : {}),
    shots: (plan.shots || []).map(shot => ({ ...shot, approval: 'draft' })),
  };
}

/** Add a single background crowd or vehicle lane while enforcing the 6-group / 24-extra scene budget. */
export function addSceneCrowdLane(plan, laneInput, makeId) {
  if (!laneInput || typeof laneInput !== 'object' || Array.isArray(laneInput)) {
    fail('Supply a crowd lane object ({ kind, points, count, speed, ... }).');
  }
  if (laneInput.kind !== undefined && !CROWD_KINDS.includes(laneInput.kind)) {
    fail(`Choose a supported crowd kind: ${CROWD_KINDS.join(', ')}.`);
  }
  const existing = normalizeCrowds(plan.crowds);
  if (existing.length >= CROWD_LIMITS.maxGroups) {
    fail(`This scene already has ${CROWD_LIMITS.maxGroups} background crowd lanes. Remove one before adding another.`);
  }
  const usedExtras = countCrowdExtras(existing);
  const remaining = CROWD_LIMITS.maxTotalExtras - usedExtras;
  if (remaining <= 0) {
    fail(`This scene already has ${CROWD_LIMITS.maxTotalExtras} background extras. Reduce or remove a lane first.`);
  }
  const nextId = typeof laneInput.id === 'string' && laneInput.id.trim()
    ? laneInput.id.trim().slice(0, 80)
    : (typeof makeId === 'function' ? makeId() : `crowd-${existing.length + 1}`);
  const merged = normalizeCrowds([...existing, { ...laneInput, id: nextId }]);
  return {
    ...plan,
    crowds: merged,
    shots: (plan.shots || []).map(shot => ({ ...shot, approval: 'draft' })),
  };
}

/** Remove a background crowd lane by ID. */
export function removeSceneCrowdLane(plan, crowdId) {
  const existing = Array.isArray(plan.crowds) ? plan.crowds : [];
  const next = existing.filter(g => g.id !== crowdId);
  const { crowds: _old, ...rest } = plan;
  return {
    ...rest,
    ...(next.length ? { crowds: next } : {}),
    shots: (plan.shots || []).map(shot => ({ ...shot, approval: 'draft' })),
  };
}

/**
 * Apply one of the curated 1-click cinematic Set Templates to a scene plan.
 * Preserves existing `characters` and `shots`, builds editable assembly props, updates stage/setting/lighting,
 * adds a framing camera, and optionally applies the template's background crowd lanes.
 */
export function applySetTemplate(plan, templateId, {
  replaceProps = true,
  applyLighting = true,
  applyCamera = true,
  applyCrowds = false,
  makeId,
} = {}) {
  const template = getSetTemplate(templateId);
  if (!template) fail('Choose a supported set template ID from studio3d_context.');
  let seq = 0;
  const nextId = typeof makeId === 'function' ? makeId : () => `${template.id}-${++seq}`;
  const rawBuilt = template.buildProps(nextId);
  const generatedProps = rawBuilt.map((prop, idx) => {
    const cleanParts = validateAssemblyParts(prop.parts);
    if (!cleanParts) fail(`Set template "${template.name}" prop ${idx + 1} has invalid geometry.`);
    return { ...prop, parts: cleanParts };
  });

  const existingProps = Array.isArray(plan.props) ? plan.props : [];
  const nextProps = replaceProps ? generatedProps : [...existingProps, ...generatedProps];
  if (nextProps.length > sceneLimits.props) {
    fail(`Applying "${template.name}" would exceed ${sceneLimits.props} props. Replace existing props or remove some first.`);
  }

  const nextStage = replaceProps
    ? normalizeStage(template.stage)
    : normalizeStage({
      ...plan.stage,
      width: Math.max(plan.stage?.width || 0, template.stage.width),
      depth: Math.max(plan.stage?.depth || 0, template.stage.depth),
      spacing: plan.stage?.spacing ?? template.stage.spacing,
      grid: plan.stage?.grid ?? template.stage.grid,
      snap: plan.stage?.snap ?? template.stage.snap,
    });

  let nextCameras = Array.isArray(plan.cameras) ? [...plan.cameras] : [];
  let assignedCameraId = null;
  const tplCamera = template.defaultCamera || template.camera;
  if (applyCamera && tplCamera) {
    const camId = `set-${template.id}`;
    const camObj = {
      id: camId,
      name: tplCamera.name || `${template.name} Wide`,
      position: [...tplCamera.position],
      target: [...tplCamera.target],
      fov: tplCamera.fov ?? 44,
      near: 0.1,
      far: 1000,
    };
    const existingCamIndex = nextCameras.findIndex(item => item.id === camId);
    if (existingCamIndex >= 0) {
      nextCameras[existingCamIndex] = camObj;
      assignedCameraId = camId;
    } else if (nextCameras.length < 16) {
      nextCameras.push(camObj);
      assignedCameraId = camId;
    }
  }

  const nextShots = (plan.shots || []).map((shot, idx) => {
    const updated = { ...shot, approval: 'draft' };
    if (idx === 0 && assignedCameraId && (!updated.cameraId || replaceProps)) {
      updated.cameraId = assignedCameraId;
    }
    return updated;
  });

  const nextPlan = {
    ...plan,
    setting: template.setting || plan.setting || 'exterior',
    stage: nextStage,
    props: nextProps,
    shots: nextShots,
    ...(nextCameras.length ? { cameras: nextCameras } : {}),
  };

  if (applyLighting) {
    if (LIGHTING_PLAN_VALUES.includes(template.lighting)) {
      nextPlan.lighting = template.lighting;
    } else {
      delete nextPlan.lighting;
    }
  }

  if (applyCrowds && Array.isArray(template.defaultCrowds) && template.defaultCrowds.length) {
    const cleanCrowds = normalizeCrowds(template.defaultCrowds);
    if (cleanCrowds.length) {
      nextPlan.crowds = cleanCrowds;
    }
  }

  return nextPlan;
}

// The command array is evaluated on a draft. Callers commit it only after every command succeeds.
export function applySceneCommands(plan, commands, makeId, assets = []) {
  if (!Array.isArray(commands) || !commands.length || commands.length > 12) fail('Supply between 1 and 12 commands.');
  const results = [];
  for (const command of commands) {
    if (!command || typeof command !== 'object') fail('Each command must be an object.');
    switch (command.op) {
      case 'add_primitive': {
        if (!['box', 'wall'].includes(command.kind)) fail('This tool can add boxes and walls.');
        const id = makeId();
        plan = createSceneProp(plan, { id, kind: command.kind, name: command.name, position: command.position });
        results.push({ id, position: objectPosition(plan.props.at(-1)) });
        break;
      }
      case 'add_local_asset': {
        const asset = assets.find(item => item.thumbnail === command.assetId);
        if (!asset) fail('Choose an asset ID listed in the scene context.');
        const id = makeId();
        plan = createSceneProp(plan, { id, kind: 'assembly', name: nameFor(command.name, asset.name), parts: asset.parts,
          position: command.position, credit: 'Original AnythingO Studio showcase geometry' });
        results.push({ id, assetId: command.assetId, position: objectPosition(plan.props.at(-1)) });
        break;
      }
      case 'move_object':
      case 'transform_object': {
        const index = plan.props?.findIndex(prop => prop.id === command.id) ?? -1;
        const patch = command.position === undefined && command.op === 'transform_object' ? {} : placement(command.position);
        for (const key of ['rotation', 'scale']) if (Object.hasOwn(command, key)) patch[key] = command[key];
        if (!Object.keys(patch).length) fail('Supply a position, rotation, or scale.');
        plan = changeSceneProp(plan, index, patch);
        results.push({ id: command.id, position: objectPosition(plan.props[index]) });
        break;
      }
      case 'add_camera': {
        const id = makeId();
        plan = createSceneCamera(plan, { id, name: command.name, position: command.position, target: command.target, fov: command.fov, roll: command.roll });
        results.push({ id });
        break;
      }
      case 'position_camera': {
        const patch = Object.fromEntries(['position', 'target', 'fov', 'roll'].filter(key => Object.hasOwn(command, key)).map(key => [key, command[key]]));
        if (!Object.keys(patch).length) fail('Supply a camera position, target, field of view, or roll.');
        plan = changeSceneCamera(plan, command.id, patch);
        results.push({ id: command.id });
        break;
      }
      case 'assign_camera':
        if (!command.cameraId) fail('Choose a camera ID.');
        plan = assignSceneCamera(plan, command.shotId, command.cameraId);
        results.push({ id: command.cameraId, shotId: command.shotId });
        break;
      case 'set_actor_path':
      case 'clear_actor_path':
        plan = setActorPath(
          plan,
          command.shotId,
          command.actor,
          command.op === 'clear_actor_path' ? null : command.keyframes,
          command.op === 'clear_actor_path' ? {} : { clip: command.clip, pose: command.pose, fallAt: command.fallAt },
        );
        results.push({ shotId: command.shotId, actor: command.actor });
        break;
      case 'set_character_puppet': {
        const fields = ['height', 'build', 'shirt', 'pants', 'skin', 'hair', 'pose'];
        const payload = Object.hasOwn(command, 'puppet') ? command.puppet
          : Object.fromEntries(fields.filter(key => Object.hasOwn(command, key)).map(key => [key, command[key]]));
        plan = setCharacterPuppet(plan, command.actor, payload);
        const actorIndex = resolveActorIndex(plan, command.actor);
        results.push({ actor: plan.characters[actorIndex]?.name ?? command.actor, puppet: plan.characters[actorIndex]?.puppet || null });
        break;
      }
      case 'set_camera_keys': {
        const rawKeys = Object.hasOwn(command, 'keys') ? command.keys
          : Object.hasOwn(command, 'keyframes') ? command.keyframes
          : undefined;
        plan = setCameraKeys(plan, command.shotId, rawKeys);
        const updatedShot = plan.shots.find(item => item.id === command.shotId);
        results.push({ shotId: command.shotId, keys: updatedShot?.cameraKeys?.length || 0 });
        break;
      }
      case 'set_camera_follow': {
        const payload = Object.hasOwn(command, 'follow') ? command.follow
          : (command.mode !== undefined || command.actor !== undefined)
            ? { actor: command.actor, mode: command.mode, ...(Object.hasOwn(command, 'offset') ? { offset: command.offset } : {}) }
            : undefined;
        plan = setCameraFollow(plan, command.shotId, payload);
        const updatedShot = plan.shots.find(item => item.id === command.shotId);
        results.push({ shotId: command.shotId, cameraFollow: updatedShot?.cameraFollow || null });
        break;
      }
      case 'set_camera_shake': {
        const payload = Object.hasOwn(command, 'shake') ? command.shake
          : command.preset !== undefined
            ? { preset: command.preset, ...(Object.hasOwn(command, 'impactAt') ? { impactAt: command.impactAt } : {}) }
            : undefined;
        plan = setCameraShake(plan, command.shotId, payload);
        const updatedShot = plan.shots.find(item => item.id === command.shotId);
        results.push({ shotId: command.shotId, cameraShake: updatedShot?.cameraShake || null });
        break;
      }
      case 'set_camera_speed_curve': {
        const curve = Object.hasOwn(command, 'speedCurve') ? command.speedCurve : command.curve;
        plan = setCameraSpeedCurve(plan, command.shotId, curve);
        const updatedShot = plan.shots.find(item => item.id === command.shotId);
        results.push({ shotId: command.shotId, speedCurve: updatedShot?.speedCurve || 'normal' });
        break;
      }
      case 'set_camera_path_mode': {
        plan = setCameraPathMode(plan, command.shotId, Object.hasOwn(command, 'cameraPathMode') ? command.cameraPathMode : command.mode);
        const updatedShot = plan.shots.find(item => item.id === command.shotId);
        results.push({ shotId: command.shotId, cameraPathMode: updatedShot?.cameraPathMode || 'straight' });
        break;
      }
      case 'set_camera_roll': {
        plan = setCameraRoll(plan, command.shotId, Object.hasOwn(command, 'cameraRoll') ? command.cameraRoll : command.roll);
        const updatedShot = plan.shots.find(item => item.id === command.shotId);
        results.push({ shotId: command.shotId, cameraRoll: updatedShot?.cameraRoll ?? 0 });
        break;
      }
      case 'set_music':
        plan = setSceneMusic(plan, { file: command.file, offset: command.offset });
        results.push({ music: musicSummary(plan) });
        break;
      case 'set_cues':
        plan = setSceneCues(plan, command.cues);
        results.push({ cues: plan.music?.cues?.length || 0 });
        break;
      case 'apply_set_template': {
        const template = getSetTemplate(command.templateId);
        if (!template) fail('Choose a supported set template ID from studio3d_context.');
        const replaceProps = command.replaceProps !== false;
        const beforeCount = (plan.props || []).length;
        plan = applySetTemplate(plan, command.templateId, {
          replaceProps,
          applyLighting: command.applyLighting !== false,
          applyCamera: command.applyCamera !== false,
          applyCrowds: Boolean(command.applyCrowds),
          makeId,
        });
        results.push({
          templateId: template.id,
          name: template.name,
          replaceProps,
          propsAdded: replaceProps ? (plan.props?.length || 0) : (plan.props?.length || 0) - beforeCount,
          totalProps: plan.props?.length || 0,
          lighting: plan.lighting || 'daylight',
          setting: plan.setting,
          crowdExtras: countCrowdExtras(plan.crowds),
        });
        break;
      }
      case 'paint_prop_brush': {
        const preset = getBrushPreset(command.presetId);
        if (!preset) fail('Choose a supported brush preset ID from studio3d_context.brushPresets.');
        const mode = command.mode === 'line' ? 'line' : 'scatter';
        const existingCount = (plan.props || []).length;
        const remaining = Math.max(0, sceneLimits.props - existingCount);
        if (remaining === 0) fail(`This scene already has ${sceneLimits.props} props. Remove some before brushing more.`);
        const obstacles = collectSceneFootprints(plan, plan.shots?.[0]);
        const sampled = mode === 'line'
          ? sampleLineStroke({
            start: command.start,
            end: command.end,
            template: preset,
            spacing: command.spacing ?? preset.defaultSpacing,
            align: command.align === 'perpendicular' ? 'perpendicular' : 'tangent',
            yawOffset: command.yawOffset ?? 0,
            seed: command.seed ?? 1,
            scaleJitter: command.scaleJitter ?? 0,
            avoidCollisions: command.avoidCollisions !== false,
            stage: plan.stage,
            obstacles,
            maxCount: remaining,
          })
          : sampleScatterStroke({
            points: command.points,
            template: preset,
            radius: command.radius ?? preset.defaultRadius,
            spacing: command.spacing ?? preset.defaultSpacing,
            seed: command.seed ?? 1,
            scaleJitter: command.scaleJitter ?? 0.15,
            randomYaw: command.randomYaw !== false,
            avoidCollisions: command.avoidCollisions !== false,
            stage: plan.stage,
            obstacles,
            maxCount: remaining,
          });
        const built = buildBrushProps(sampled.placements, preset, makeId);
        if (built.length) {
          plan = addScenePropsBatch(plan, built);
        }
        results.push({
          presetId: preset.id,
          mode,
          placed: built.length,
          skippedCollisions: sampled.skippedCollisions,
          capped: sampled.capped,
          totalProps: plan.props?.length || 0,
          remaining: Math.max(0, sceneLimits.props - (plan.props?.length || 0)),
        });
        break;
      }
      case 'set_weather': {
        const fields = ['kind', 'intensity', 'wind', 'windAngle', 'wetness'];
        const payload = Object.hasOwn(command, 'weather')
          ? command.weather
          : Object.fromEntries(fields.filter(key => Object.hasOwn(command, key)).map(key => [key, command[key]]));
        plan = setSceneWeather(plan, payload);
        results.push({ weather: plan.weather || null });
        break;
      }
      case 'set_crowds': {
        plan = setSceneCrowds(plan, Object.hasOwn(command, 'crowds') ? command.crowds : []);
        results.push({ crowds: plan.crowds || [], totalExtras: countCrowdExtras(plan.crowds) });
        break;
      }
      case 'add_crowd_lane': {
        const fields = ['id', 'name', 'kind', 'points', 'count', 'width', 'radius', 'speed', 'loop', 'seed', 'palette', 'vehicle'];
        const payload = Object.hasOwn(command, 'crowd')
          ? command.crowd
          : Object.fromEntries(fields.filter(key => Object.hasOwn(command, key)).map(key => [key, command[key]]));
        plan = addSceneCrowdLane(plan, payload, makeId);
        const added = plan.crowds?.at(-1) || null;
        results.push({ added, totalGroups: plan.crowds?.length || 0, totalExtras: countCrowdExtras(plan.crowds) });
        break;
      }
      default: fail('Unsupported scene command.');
    }
  }
  return { plan, results };
}

function localDimensions(prop) {
  if (prop.kind === 'wall') return [2.5, 2.5, .2];
  if (prop.kind === 'box') return [1, 1, 1];
  if (prop.kind !== 'assembly' || !prop.parts?.length) return null;
  const bounds = computeAssemblyBounds(prop.parts);
  if (!bounds) return null;
  return [0, 1, 2].map(axis => bounds.max[axis] - bounds.min[axis]);
}

export function describeScene(plan, { link, selected, shot, clock, revision, canEdit, canCapture, assets = [] }) {
  return {
    sceneId: link?.sceneId || plan.id, projectId: link?.filmId || null,
    film: link?.filmName || '', scene: plan.title, revision,
    units: { position: 'metres, X right / Y up / Z forward in editor coordinates', rotation: 'degrees' },
    stage: plan.stage,
    weather: plan.weather || null,
    crowds: plan.crowds || [],
    selectedObjectId: plan.props?.[selected]?.id || null,
    objects: (plan.props || []).map(prop => ({ id: prop.id, name: prop.name, kind: prop.kind,
      position: objectPosition(prop), unscaledDimensions: localDimensions(prop), scale: prop.scale || [1, 1, 1], locked: !!prop.locked, hidden: !!prop.hidden })),
    assets: assets.map(asset => ({ id: asset.thumbnail, name: asset.name, category: asset.category, source: 'Bundled Studio library' })),
    setTemplates: listSetTemplateSummaries(),
    brushPresets: BRUSH_PRESETS.map(({ id, name, category, defaultSpacing, defaultRadius }) => ({ id, name, category, defaultSpacing, defaultRadius })),
    crowdPresets: CROWD_PRESETS.map(({ id, label, subtitle }) => ({ id, label, subtitle })),
    actors: plan.characters.map(actor => ({ name: actor.name, hasModel: !!actor.model, animation: actor.animation || null, ...(actor.puppet ? { puppet: actor.puppet } : {}) })),
    cameras: plan.cameras || [],
    shots: plan.shots.map(({ id, title, duration, cameraId, actorPaths, cameraKeys, cameraFollow, cameraShake, speedCurve, cameraPathMode, cameraRoll }) => ({ id, title, duration, cameraId,
      ...(actorPaths?.length ? { actorPaths: actorPaths.map(path => ({
        actor: plan.characters[path.actor]?.name,
        keyframes: path.keys.map(key => { const [time, x, y, z] = unpackActorKey(key); return { time, position: [x, y, z] }; }),
        ...(path.clip ? { clip: path.clip } : {}),
        ...(path.pose ? { pose: path.pose } : {}),
        ...(path.fallAt !== undefined ? { fallAt: path.fallAt } : {}),
      })) } : {}),
      ...(cameraKeys?.length ? { cameraKeys } : {}),
      ...(cameraFollow ? { cameraFollow } : {}),
      ...(cameraShake ? { cameraShake } : {}),
      ...(speedCurve ? { speedCurve } : {}),
      ...(cameraPathMode ? { cameraPathMode } : {}),
      ...(cameraRoll !== undefined ? { cameraRoll } : {}),
    })),
    music: musicSummary(plan), // #275: times in music seconds, and where each falls in the scene
    playback: { shotId: shot?.id, cameraId: shot?.cameraId || null, frame: clock.frame, fps: clock.fps, playing: clock.playing },
    capabilities: { captureShotCamera: canCapture, commands: canEdit ? ['add_primitive', 'add_local_asset', 'apply_set_template', 'paint_prop_brush', 'set_weather', 'set_crowds', 'add_crowd_lane', 'move_object', 'transform_object', 'add_camera', 'position_camera', 'assign_camera', 'set_actor_path', 'clear_actor_path', 'set_character_puppet', 'set_camera_keys', 'set_camera_follow', 'set_camera_shake', 'set_camera_speed_curve', 'set_camera_path_mode', 'set_camera_roll', 'set_music', 'set_cues', 'undo'] : [] },
  };
}

export function createSceneCommandSession() {
  let revision = 0;
  let previous;
  const history = [];
  const requests = new Map();
  return {
    observe(plan) {
      if (previous !== plan) { previous = plan; revision++; }
      return revision;
    },
    canUndo(plan, sceneId) { const last = history.at(-1); return last?.after === plan && last.sceneId === sceneId; },
    mutate({ name, args, context, plan, commit, makeId, assets }) {
      if (!context.capabilities.commands.length) fail('This scene is read-only or busy.');
      if (!args || args.sceneId !== context.sceneId) fail('That scene is no longer active.');
      if (typeof args.requestId !== 'string' || !args.requestId.trim() || args.requestId.length > 80) fail('Provide a unique request ID.');
      const key = JSON.stringify([context.sceneId, args.requestId]);
      const signature = JSON.stringify([name, args.revision, args.commands]);
      const prior = requests.get(key);
      if (prior) {
        if (prior.signature !== signature) fail('Use a new request ID for different commands.');
        return prior.result;
      }
      if (args.revision !== revision) fail('The scene changed. Read the current revision and try again.');
      let next;
      let results;
      if (name === 'studio3d_undo') {
        const undo = history.at(-1);
        if (undo?.after !== plan || undo.sceneId !== context.sceneId) fail('There is no agent change to undo at this revision.');
        next = undo.before;
        results = [];
        history.pop();
      } else {
        ({ plan: next, results } = applySceneCommands(plan, args.commands, makeId, assets));
        if (history.length >= 12) history.shift();
        history.push({ before: plan, after: next, sceneId: context.sceneId });
      }
      commit(next);
      const result = { status: 'completed', sceneId: context.sceneId, revision: this.observe(next), results };
      if (requests.size >= 100) requests.delete(requests.keys().next().value);
      requests.set(key, { signature, result });
      return result;
    },
  };
}
