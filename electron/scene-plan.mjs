import { onlineModel } from '../src/online-reference-video.mjs';
import { STRIDE_LIMITS } from '../src/walk-sync.mjs';
import { normalizeActorPaths } from '../src/actor-path.mjs';
import { normalizePuppet } from '../src/actor-puppet.mjs';
import { normalizeCameraFollow, normalizeCameraKeys, normalizeCameraShake, normalizeSpeedCurve } from '../src/camera-motion.mjs';
import { propMotion } from '../src/prop-physics.mjs';
import { normalizeMusic } from '../src/scene-music.mjs';
import { LIGHTING_PLAN_VALUES } from '../src/studio-lighting.mjs';
import { RENDER_STYLE_PLAN_VALUES } from '../src/studio-art-styles.mjs';
import { validateAssemblyParts } from '../src/studio-procedural-parts.mjs';
import { normalizeWeather } from '../src/studio-weather.mjs';
import { normalizeCrowds } from '../src/studio-crowds.mjs';
const LIMITS = { characters: 12, shots: 16, props: 240, duration: 60 };
const text = (value, max = 2000) => typeof value === 'string' ? value.slice(0, max) : '';
const oneOf = (value, options, fallback) => options.includes(value) ? value : fallback;
const vector = (value, length, bound = 100) => Array.isArray(value) && value.length === length &&
  value.every(n => Number.isFinite(n) && Math.abs(n) <= bound);
const staging = value => value && vector(value.eye, 3) && vector(value.target, 3) && vector(value.travel, 3)
  && Array.isArray(value.actors) && value.actors.length <= LIMITS.characters && value.actors.every(actor =>
    [4, 5, 6].includes(actor?.length) && vector(actor, actor.length))
  ? { eye: value.eye, target: value.target, travel: value.travel, actors: value.actors,
      ...(Array.isArray(value.actorStarts) && value.actorStarts.length === value.actors.length &&
        value.actorStarts.every(start => vector(start, 2) && start[1] >= 0) ? { actorStarts: value.actorStarts } : {}) } : null;


export const defaultStage = Object.freeze({ width: 24, depth: 24, spacing: 1, grid: true, snap: 0.1 });
const bounded = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
export function normalizeStage(stage) {
  return {
    width: bounded(stage?.width, 2, 100, defaultStage.width),
    depth: bounded(stage?.depth, 2, 100, defaultStage.depth),
    spacing: bounded(stage?.spacing, .25, 10, defaultStage.spacing),
    grid: stage?.grid !== false,
    snap: bounded(stage?.snap, 0, 10, defaultStage.snap),
  };
}

export function snapToStage(value, extent, snap) {
  const half = extent / 2;
  const bound = snap ? Math.floor(half / snap + 1e-9) * snap : half;
  return Math.max(-bound, Math.min(bound, snap ? Math.round(value / snap) * snap : value));
}

export function normalizeScenePlan(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid scene plan.');
  if (!Array.isArray(input.characters) || !Array.isArray(input.shots)) throw new Error('Scene plan needs character and shot lists.');
  if (input.characters.length > LIMITS.characters || input.shots.length > LIMITS.shots) throw new Error(`Use up to ${LIMITS.characters} characters and ${LIMITS.shots} shots per scene.`);
  const characters = input.characters.map((person, index) => {
    const puppet = normalizePuppet(person?.puppet, index);
    return {
      ...(text(person?.castKey, 120).trim() ? { castKey: text(person.castKey, 120).trim() } : {}),
      name: text(person?.name, 80) || `Character ${index + 1}`,
      details: text(person?.details),
      reference: text(person?.reference, 1000),
      ...(puppet ? { puppet } : {}),
      ...(/\.glb$/i.test(text(person?.model, 1000)) ? { model: text(person.model, 1000), ...(text(person.animation, 80).trim() ? { animation: text(person.animation, 80).trim() } : {}),
        // #190: the model before Rig this character, so the person can go back to it.
        ...(/\.glb$/i.test(text(person?.originalModel, 1000)) ? { originalModel: text(person.originalModel, 1000) } : {}),
        ...(Number(person.stride) >= STRIDE_LIMITS.min && Number(person.stride) <= STRIDE_LIMITS.max ? { stride: Math.round(Number(person.stride) * 100) / 100 } : {}) } : {}),
    };
  });
  const cameras = [];
  for (const camera of Array.isArray(input.cameras) ? input.cameras.slice(0, 16) : []) {
    const id = text(camera?.id, 80);
    if (!id || cameras.some(item => item.id === id) || !vector(camera.position, 3, 500) || !vector(camera.target, 3, 500)) continue;
    const near = bounded(camera.near, .01, 20, .1);
    cameras.push({ id, name: text(camera.name, 80) || 'Camera', position: camera.position, target: camera.target,
      fov: bounded(camera.fov, 10, 110, 50), near, far: bounded(camera.far, near + 1, 5000, 1000),
      ...(Number.isFinite(camera.roll) ? { roll: bounded(camera.roll, -180, 180, 0) } : {}),
      ...(camera.locked === true ? { locked: true } : {}) });
  }
  const shots = input.shots.map((shot, index) => {
    const duration = Number(shot?.duration);
    if (!Number.isFinite(duration) || duration < 1 || duration > LIMITS.duration) throw new Error(`Shot ${index + 1}: duration must be between 1 and ${LIMITS.duration} seconds.`);
    const block = staging(shot?.staging);
    const actorPaths = normalizeActorPaths(shot?.actorPaths, characters.length, duration);
    const cameraKeys = normalizeCameraKeys(shot?.cameraKeys, duration);
    const cameraFollow = normalizeCameraFollow(shot?.cameraFollow, characters.length);
    const cameraShake = normalizeCameraShake(shot?.cameraShake, duration);
    const speedCurve = normalizeSpeedCurve(shot?.speedCurve);
    const cameraPathMode = ['straight', 'smooth'].includes(shot?.cameraPathMode) ? shot.cameraPathMode : undefined;
    const cameraRoll = Number.isFinite(shot?.cameraRoll) ? bounded(shot.cameraRoll, -180, 180, 0) : undefined;
    return {
      ...(cameras.some(camera => camera.id === shot?.cameraId) ? { cameraId: shot.cameraId } : {}),
      ...(block ? { staging: block } : {}),
      ...(actorPaths.length ? { actorPaths } : {}),
      ...(cameraKeys.length ? { cameraKeys } : {}),
      ...(cameraFollow ? { cameraFollow } : {}),
      ...(cameraShake ? { cameraShake } : {}),
      ...(speedCurve ? { speedCurve } : {}),
      ...(cameraPathMode ? { cameraPathMode } : {}),
      ...(cameraRoll !== undefined ? { cameraRoll } : {}),
      ...(text(shot?.id, 80) ? { id: text(shot.id, 80) } : {}),
      title: text(shot?.title, 80) || `Shot ${index + 1}`,
      action: text(shot?.action),
      ...(text(shot?.prompt) ? { prompt: text(shot.prompt) } : {}),
      camera: oneOf(shot?.camera, ['wide', 'medium', 'close'], 'wide'),
      movement: oneOf(shot?.movement, ['static', 'push', 'pan'], 'static'),
      characterMovement: oneOf(shot?.characterMovement, ['still', 'left', 'right', 'forward'], 'still'),
      approval: oneOf(shot?.approval, ['draft', 'approved', 'changes'], 'draft'),
      ...(onlineModel(shot?.onlineModel) ? { onlineModel: shot.onlineModel } : {}), // #188: this shot's paid model pick
      duration,
    };
  });
  const props = input.props ?? [];
  if (!Array.isArray(props) || props.length > LIMITS.props) throw new Error(`Use up to ${LIMITS.props} props per scene.`);
  const coordinate = (value) => Number.isFinite(Number(value)) ? Math.max(-100, Math.min(100, Number(value))) : 0;
  const placedProps = props.map((prop, index) => {
    const kind = oneOf(prop?.kind, ['box', 'wall', 'glb', 'assembly'], 'box');
    const file = text(prop?.file, 1000);
    if (kind === 'glb' && !/\.glb$/i.test(file)) throw new Error(`Prop ${index + 1} needs a GLB file.`);
    const parts = kind === 'assembly' ? validateAssemblyParts(prop?.parts) : null;
    if (kind === 'assembly' && !parts)
      throw new Error(`Prop ${index + 1} has invalid geometry.`);
    const transform = {
      ...(prop.id && typeof prop.id === 'string' ? { id: text(prop.id, 80) } : {}),
      ...(Number.isFinite(prop.elevation) ? { elevation: coordinate(prop.elevation) } : {}),
      ...(vector(prop.rotation, 3, 360) ? { rotation: prop.rotation } : {}),
      ...(vector(prop.scale, 3, 20) && prop.scale.every(n => n >= .01) ? { scale: prop.scale } : {}),
      ...(prop.locked === true ? { locked: true } : {}),
      ...(prop.hidden === true ? { hidden: true } : {}),
    };
    return { ...transform, ...(parts ? { parts } : {}), kind, name: text(prop?.name, 80) || `Prop ${index + 1}`, file: kind === 'glb' ? file : '',
      credit: text(prop?.credit, 500), x: coordinate(prop?.x), y: coordinate(prop?.y),
      ...propMotion({ ...prop, kind }, shots.map(shot => shot.id).filter(Boolean)) }; // #191 physics or cloth
  });
  if (!shots.length) throw new Error('Add at least one shot.');
  const music = normalizeMusic(input.music); // #275: the scene's music and its beat cues
  const weather = normalizeWeather(input.weather);
  const crowds = normalizeCrowds(input.crowds);
  return { ...(cameras.length ? { cameras } : {}), ...(music ? { music } : {}), ...(weather ? { weather } : {}), ...(crowds.length ? { crowds } : {}), ...(input.stage ? { stage: normalizeStage(input.stage) } : {}), ...(input.fps === 24 ? { fps: 24 } : {}), ...(LIGHTING_PLAN_VALUES.includes(input.lighting) ? { lighting: input.lighting } : {}), ...(RENDER_STYLE_PLAN_VALUES.includes(input.renderStyle) ? { renderStyle: input.renderStyle } : {}), ...(onlineModel(input.onlineModel) ? { onlineModel: input.onlineModel } : {}), version: 1, ...(text(input.id, 80) ? { id: text(input.id, 80) } : {}), title: text(input.title, 120) || 'Untitled scene', description: text(input.description),
    location: text(input.location, 300), style: text(input.style, 300),
    setting: oneOf(input.setting, ['interior', 'exterior'], 'interior'), characters, shots, ...(placedProps.length ? { props: placedProps } : {}) };
}

export const sceneLimits = LIMITS;

// Turn the production notes into a reviewable workflow without running any service.
export function buildSceneWorkflow(rawPlan, renderedDirectory = '', hasMotion = false) {
  const plan = normalizeScenePlan(rawPlan);
  const node = (id, title, stepType, x, y, extra = {}) => ({ id, type: 'step', position: { x, y },
    data: { stepType, title, description: '', status: 'todo', files: [], details: [], ...extra } });
  const characters = plan.characters.map((person) => `- ${person.name}: ${person.details}${person.reference ? ` (reference: ${person.reference})` : ''}`).join('\n');
  const overview = `Scene: ${plan.title}\nLocation: ${plan.location}\nStyle: ${plan.style}\nDescription: ${plan.description}\nCharacters:\n${characters}`;
  const nodes = [node('scene-brief', 'Scene and characters', 'input', 0, 80, { execution: { action: 'text', text: overview } })];
  const edges = [];
  plan.shots.forEach((shot, index) => {
    const number = String(index + 1).padStart(2, '0');
    const shotId = `shot-${number}`, reviewId = `review-${number}`, resultId = `output-${number}`;
    const files = renderedDirectory ? [1, 2, 3].map((frame) => {
      const name = `shot-${number}-${String(frame).padStart(2, '0')}.png`;
      return { name, path: `${renderedDirectory.replace(/[\\/]+$/, '')}\\${name}`, size: 0 };
    }) : [];
    if (renderedDirectory && hasMotion) {
      for (const name of [`shot-${number}-motion.mp4`, 'shot-handoff.json']) {
        files.push({ name, path: renderedDirectory.replace(/[\\/]+$/, '') + '\\' + name, size: 0 });
      }
    }
    const text = `{{input}}\n\nShot ${number}: ${shot.title}\nAction: ${shot.action}\nVideo prompt: ${shot.prompt || 'Not provided'}\nFraming: ${shot.camera}\nCamera: ${shot.movement}\nStand-in movement: ${shot.characterMovement}\nDuration: ${shot.duration} seconds`;
    const y = index * 220;
    nodes.push(node(shotId, shot.title, 'script', 350, y, { execution: { action: 'text', text }, files }));
    nodes.push(node(reviewId, `Review: ${shot.title}`, 'review', 700, y));
    nodes.push(node(resultId, `Approved: ${shot.title}`, 'output', 1050, y));
    edges.push({ id: `scene-${shotId}`, source: 'scene-brief', target: shotId },
      { id: `${shotId}-review`, source: shotId, target: reviewId },
      { id: `${shotId}-output`, source: reviewId, target: resultId });
  });
  return { name: `${plan.title} production`, nodes, edges };
}
