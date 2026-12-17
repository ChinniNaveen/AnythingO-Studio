// Auto 3D-to-Timed-Prompt Camera Brief generator for 3D Studio shots.
// Pure ES module (zero DOM/Electron dependencies): works in Node tests and browser UI.
// Unmaps speed-ramp curves to exact output video timestamps (0.01s), computes per-segment
// cinematographic framing/move/pace/bearing/beat measurements, and emits mannequin-override
// and muted-blockout instructions for AI video reference pipelines.

import {
  bezierSpeed,
  cameraAt,
  fovToLens,
  isCutEase,
  remapTime,
  unmapTime,
} from './camera-motion.mjs';
import { actorAt } from './actor-path.mjs';
import { cuesInShot, shotStarts, tempoOf } from './scene-music.mjs';
import { describeWeatherPrompt } from './studio-weather.mjs';
import { describeCrowdsPrompt } from './studio-crowds.mjs';

export const FULL_FRAME_SENSOR_HEIGHT_MM = 24;
export const DEFAULT_ACTOR_HEIGHT_M = 1.7;

export const MANNEQUIN_OVERRIDE_CLAUSE =
  'Actor faces, head gaze, expressions, hair, and wardrobe are NOT taken from the 3D grey blocking puppet — use the attached character reference sheets.';

export const MUTED_BLOCKOUT_CLAUSE =
  'Mute the 3D blockout reference video audio (strip/ignore its audio track) because separate audio is attached — use the 3D reference strictly for camera motion, framing, blocking, and timing.';

export const SHOT_SIZE_LABELS = Object.freeze({
  ECU: 'Extreme Close-Up',
  CU: 'Close-Up',
  MCU: 'Medium Close-Up',
  MS: 'Medium Shot',
  MLS: 'Medium Long Shot',
  WS: 'Wide Shot',
  EWS: 'Extreme Wide Shot',
});

const RAD2DEG = 180 / Math.PI;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function roundTo(value, decimals = 2) {
  if (!Number.isFinite(value)) return 0;
  const scale = 10 ** decimals;
  const rounded = Math.round(value * scale) / scale;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function fmtSec(seconds) {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  return s.toFixed(2);
}

// ---- Vector & cinematographic measurement helpers ----

function vecSub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function vecLen(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

function vecDot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function vecCross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function vecNorm(v) {
  const len = vecLen(v);
  if (len < 1e-8) return [0, 0, -1];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function wrapAngleDeg(deg) {
  let a = ((deg + 180) % 360 + 360) % 360 - 180;
  if (a <= -180) a += 360;
  return a;
}

function aimPitchDeg(position, target) {
  const dx = target[0] - position[0];
  const dy = target[1] - position[1];
  const dz = target[2] - position[2];
  const horiz = Math.hypot(dx, dz);
  return roundTo(Math.atan2(dy, horiz) * RAD2DEG, 1);
}

function aimYawDeg(position, target) {
  const dx = target[0] - position[0];
  const dz = target[2] - position[2];
  return Math.atan2(dx, dz) * RAD2DEG;
}

/**
 * Classifies shot size (ECU, CU, MCU, MS, MLS, WS, EWS) from camera-to-subject distance,
 * vertical FOV (on 24mm full-frame vertical sensor height), and actor height.
 */
export function classifyShotSize(
  distance,
  fovDeg,
  actorHeight = DEFAULT_ACTOR_HEIGHT_M,
  sensorHeightMm = FULL_FRAME_SENSOR_HEIGHT_MM
) {
  const d = Math.max(0.05, Number.isFinite(distance) ? distance : 5);
  const h = Math.max(0.3, Number.isFinite(actorHeight) ? actorHeight : DEFAULT_ACTOR_HEIGHT_M);
  const lensMm = fovToLens(fovDeg, sensorHeightMm);
  // Visible vertical height in meters at subject plane: V = d * (sensorHeight / lensMm) = 2 * d * tan(fov / 2)
  const visibleHeight = d * (sensorHeightMm / Math.max(1e-3, lensMm));
  const ratio = visibleHeight / h;

  let code = 'EWS';
  if (ratio <= 0.25) code = 'ECU';
  else if (ratio <= 0.45) code = 'CU';
  else if (ratio <= 0.72) code = 'MCU';
  else if (ratio <= 1.15) code = 'MS';
  else if (ratio <= 1.75) code = 'MLS';
  else if (ratio <= 4.0) code = 'WS';

  return {
    code,
    label: SHOT_SIZE_LABELS[code],
    distance: roundTo(d, 2),
    visibleHeight: roundTo(visibleHeight, 2),
    fillRatio: roundTo(h / Math.max(1e-4, visibleHeight), 2),
  };
}

/**
 * Classifies camera bearing/side relative to an actor's facing direction (heading=0 faces +Z).
 * Right-handed Y-up: forward = (sin(h), cos(h)), actor's left = (cos(h), -sin(h)).
 */
export function classifySubjectBearing(camPos, actorPos, actorHeading = 0) {
  const dx = camPos[0] - actorPos[0];
  const dz = camPos[2] - actorPos[2];
  if (Math.hypot(dx, dz) < 1e-4) {
    return { label: 'front', degrees: 0 };
  }
  const h = Number.isFinite(actorHeading) ? actorHeading : 0;
  const fwdX = Math.sin(h);
  const fwdZ = Math.cos(h);
  const leftX = Math.cos(h);
  const leftZ = -Math.sin(h);

  const fDot = dx * fwdX + dz * fwdZ;
  const lDot = dx * leftX + dz * leftZ;
  const deg = roundTo(Math.atan2(lDot, fDot) * RAD2DEG, 1);

  let label = 'back';
  if (deg >= -22.5 && deg < 22.5) label = 'front';
  else if (deg >= 22.5 && deg < 67.5) label = 'front-left 3/4';
  else if (deg >= 67.5 && deg < 112.5) label = 'left profile';
  else if (deg >= 112.5 && deg < 157.5) label = 'back-left 3/4';
  else if (deg <= -22.5 && deg > -67.5) label = 'front-right 3/4';
  else if (deg <= -67.5 && deg > -112.5) label = 'right profile';
  else if (deg <= -112.5 && deg > -157.5) label = 'back-right 3/4';

  return { label, degrees: deg };
}

/**
 * Classifies camera height relative to the subject's ground/base elevation and pitch.
 * Returns one of: ground-level, low-angle, waist-level, eye-level, high-angle, overhead.
 */
export function classifyCameraHeight(
  camPos,
  targetPos,
  subjectBaseY = 0,
  actorHeight = DEFAULT_ACTOR_HEIGHT_M
) {
  const pitchDeg = aimPitchDeg(camPos, targetPos);
  const base = Number.isFinite(subjectBaseY) ? subjectBaseY : 0;
  const h = Math.max(0.5, Number.isFinite(actorHeight) ? actorHeight : DEFAULT_ACTOR_HEIGHT_M);
  const relY = camPos[1] - base;
  const ratio = relY / h;

  let label = 'eye-level';
  if (pitchDeg <= -55 || (ratio >= 2.5 && pitchDeg <= -35)) {
    label = 'overhead';
  } else if (ratio < 0.22) {
    label = 'ground-level';
  } else if (ratio < 0.48 || (ratio < 0.74 && pitchDeg >= 15)) {
    label = 'low-angle';
  } else if (ratio < 0.74) {
    label = 'waist-level';
  } else if (ratio <= 1.18 && pitchDeg > -22) {
    label = 'eye-level';
  } else {
    label = 'high-angle';
  }

  return {
    label,
    relativeHeight: roundTo(relY, 2),
    worldY: roundTo(camPos[1], 2),
    pitchDeg,
  };
}

// ---- Actor & Prop sampling helpers ----

function sampleActorsAt(scene, shot, timelineSeconds, duration) {
  const characters = Array.isArray(scene?.characters) ? scene.characters : [];
  const pathsByActor = new Map();
  for (const entry of Array.isArray(shot?.actorPaths) ? shot.actorPaths : []) {
    if (Number.isSafeInteger(entry?.actor)) pathsByActor.set(entry.actor, entry);
  }
  const stagingActors = Array.isArray(shot?.staging?.actors) ? shot.staging.actors : [];
  const stagingStarts = Array.isArray(shot?.staging?.actorStarts) ? shot.staging.actorStarts : [];
  const count = Math.max(
    characters.length,
    stagingActors.length,
    pathsByActor.size ? Math.max(...pathsByActor.keys()) + 1 : 0
  );
  const prog = duration > 0 ? clamp(timelineSeconds / duration, 0, 1) : 0;
  const results = [];

  for (let i = 0; i < count; i++) {
    const person = characters[i];
    const name = person?.name || `Actor ${i + 1}`;
    const height = Number.isFinite(person?.puppet?.height) ? person.puppet.height : DEFAULT_ACTOR_HEIGHT_M;
    const pathEntry = pathsByActor.get(i);
    const mark = stagingActors[i];

    let x = 0;
    let y = 0;
    let z = 0;
    let heading = 0;
    let speed = 0;
    let falling = false;
    let pose = pathEntry?.pose || person?.puppet?.pose || '';
    let clip = pathEntry?.clip || person?.animation || '';

    if (pathEntry?.keys?.length) {
      const atPos = actorAt(pathEntry.keys, timelineSeconds, { fallAt: pathEntry.fallAt });
      const hasElevation = pathEntry.keys.some((k) => Array.isArray(k) && k.length === 4) || Number.isFinite(pathEntry.fallAt);
      x = atPos.x;
      y = hasElevation ? atPos.y : (Number.isFinite(mark?.[1]) ? mark[1] : atPos.y);
      z = atPos.z;
      heading = atPos.heading;
      speed = atPos.speed;
      falling = Boolean(atPos.falling);
    } else if (Array.isArray(mark) && mark.length >= 4) {
      const [mx, my, mz, dx, turn = 0, dz = 0] = mark;
      x = mx + dx * prog;
      y = my;
      z = mz + dz * prog;
      const startInfo = stagingStarts[i];
      const heading0 = Array.isArray(startInfo) && Number.isFinite(startInfo[0])
        ? startInfo[0]
        : (dx || dz ? Math.atan2(dx, dz) : 0.55);
      heading = heading0 + turn * prog;
      speed = duration > 0 ? Math.hypot(dx, dz) / duration : 0;
    } else {
      x = (i - (count - 1) / 2) * 1.35;
      y = 0;
      z = 0;
      heading = 0;
      speed = shot?.characterMovement && shot.characterMovement !== 'still' && duration > 0 ? 1 / duration : 0;
    }

    results.push({
      index: i,
      name,
      height,
      position: [x, y, z],
      x,
      y,
      z,
      heading,
      speed,
      falling,
      pose: pose && pose !== 'auto' ? pose : '',
      clip,
    });
  }
  return results;
}

function pickPrimarySubject(actors, target, shot) {
  if (!actors.length) return null;
  const followActor = shot?.cameraFollow?.actor;
  if (Number.isSafeInteger(followActor) && actors[followActor]) {
    return actors[followActor];
  }
  let best = actors[0];
  let bestDist = Infinity;
  for (const actor of actors) {
    const center = [actor.position[0], actor.position[1] + actor.height * 0.55, actor.position[2]];
    const dist = vecLen(vecSub(center, target));
    if (dist < bestDist) {
      bestDist = dist;
      best = actor;
    }
  }
  return best;
}

function activeMovingActorsInSegment(actorsStart, actorsMid, actorsEnd) {
  const moving = [];
  for (let i = 0; i < actorsStart.length; i++) {
    const a0 = actorsStart[i];
    const am = actorsMid[i];
    const a1 = actorsEnd[i];
    if (!a0 || !a1) continue;
    const dist = roundTo(vecLen(vecSub(a1.position, a0.position)), 2);
    const isFalling = Boolean(a0.falling || am?.falling || a1.falling);
    const hasMotion = dist >= 0.12 || isFalling || (am?.speed ?? 0) >= 0.15;
    if (hasMotion) {
      moving.push({
        index: a0.index,
        name: a0.name,
        distance: dist,
        falling: isFalling,
        pose: a0.pose || am?.pose || '',
        clip: a0.clip || am?.clip || '',
      });
    }
  }
  return moving;
}

function activePropsInSegment(scene, shot, shotIndex, segStart, segEnd) {
  const props = Array.isArray(scene?.props) ? scene.props : [];
  const active = [];
  for (const prop of props) {
    if (!prop || prop.hidden) continue;
    const phys = prop.physics;
    if (phys && (phys.mode === 'falls' || phys.mode === 'hinged')) {
      const appliesToShot = phys.shot
        ? phys.shot === shot?.id
        : shotIndex === 0;
      if (appliesToShot) {
        const at = Number.isFinite(phys.at) ? phys.at : 0;
        if (at <= segEnd + 1e-3) {
          active.push({
            name: prop.name || 'Prop',
            kind: phys.mode === 'hinged' ? `hinged fall (${phys.hingeEdge || 'far'} edge)` : 'falls',
            at: roundTo(at, 2),
            triggersInSegment: at >= segStart - 1e-3 && at <= segEnd + 1e-3,
          });
        }
      }
    } else if (prop.cloth && prop.cloth.preset) {
      active.push({
        name: prop.name || 'Cloth prop',
        kind: `cloth ${prop.cloth.preset}${prop.cloth.wind && prop.cloth.wind !== 'off' ? ` (${prop.cloth.wind} wind)` : ''}`,
      });
    }
  }
  return active;
}

// ---- Segment move type, ease, shudder, and pace classification ----

function describeEase(ease) {
  if (!ease) return 'linear';
  if (typeof ease === 'string') return ease;
  if (Array.isArray(ease) && ease.length === 4 && ease.every(Number.isFinite)) {
    return `cubic-bezier(${ease.map((n) => roundTo(n, 2)).join(', ')})`;
  }
  if (Array.isArray(ease) && ease.length >= 2) {
    return `multi-point curve (${ease.length} pts)`;
  }
  return 'linear';
}

function describeShudder(shudder) {
  if (!shudder || typeof shudder !== 'object' || !shudder.mode) return null;
  const mode = String(shudder.mode);
  const beats = Number.isFinite(shudder.beats) ? shudder.beats : 4;
  const amp = Number.isFinite(shudder.amp) ? roundTo(shudder.amp, 2) : 0.1;
  const envelope = shudder.envelope || 'even';
  const from = Number.isFinite(shudder.from) ? clamp(shudder.from, 0, 1) : 0;
  const to = Number.isFinite(shudder.to) ? clamp(shudder.to, 0, 1) : 1;
  const range = from > 0 || to < 1 ? `, ${Math.round(from * 100)}%-${Math.round(to * 100)}%` : '';
  return `${mode} (${beats} beats, amp ${amp}, ${envelope}${range})`;
}

function classifyMoveAndPace({ p0, pMid, p1, ease, pathMeta, outDuration }) {
  if (isCutEase(ease)) {
    return {
      moveType: 'cut/hold',
      pace: 'cut',
      displacement: roundTo(vecLen(vecSub(p1.position, p0.position)), 2),
      peakCurveSpeed: 0,
    };
  }

  const dPos = vecSub(p1.position, p0.position);
  const posDist = vecLen(dPos);
  const chordMid = [
    (p0.position[0] + p1.position[0]) * 0.5,
    (p0.position[1] + p1.position[1]) * 0.5,
    (p0.position[2] + p1.position[2]) * 0.5,
  ];
  const arcDeviation = vecLen(vecSub(pMid.position, chordMid));
  // Effective path travel length (accounts for orbits/arcs returning near start)
  const travelDist = Math.max(
    posDist,
    vecLen(vecSub(pMid.position, p0.position)) + vecLen(vecSub(p1.position, pMid.position))
  );

  const fwd = vecNorm(vecSub(p0.target, p0.position));
  const rawRight = vecCross(fwd, [0, 1, 0]);
  const right = vecLen(rawRight) > 1e-4 ? vecNorm(rawRight) : [1, 0, 0];

  const dForward = vecDot(dPos, fwd);
  const dLateral = Math.abs(vecDot(dPos, right));
  const dVertical = Math.abs(dPos[1]);

  const dTarget = vecLen(vecSub(p1.target, p0.target));
  const dYawDeg = Math.abs(wrapAngleDeg(aimYawDeg(p1.position, p1.target) - aimYawDeg(p0.position, p0.target)));
  const dPitchDeg = Math.abs(aimPitchDeg(p1.position, p1.target) - aimPitchDeg(p0.position, p0.target));
  const dFov = p1.fov - p0.fov;
  const absDFov = Math.abs(dFov);
  const dRoll = p1.roll - p0.roll;
  const absDRoll = Math.abs(dRoll);

  // Orbit angle around target in XZ plane
  const r0x = p0.position[0] - p0.target[0];
  const r0z = p0.position[2] - p0.target[2];
  const r1x = p1.position[0] - p1.target[0];
  const r1z = p1.position[2] - p1.target[2];
  const r0Len = Math.hypot(r0x, r0z);
  const r1Len = Math.hypot(r1x, r1z);
  const orbitAngleDeg = r0Len > 0.2 && r1Len > 0.2
    ? Math.abs(wrapAngleDeg((Math.atan2(r1x, r1z) - Math.atan2(r0x, r0z)) * RAD2DEG))
    : 0;

  let moveType = 'static';

  // Explicit path metadata takes priority when present
  const pathType = typeof pathMeta === 'string' ? pathMeta : pathMeta?.type;
  if (pathType === 'orbit') {
    moveType = 'orbit';
  } else if (pathType === 'dollyZoom') {
    moveType = 'dolly-zoom';
  } else if (pathType === 'turn') {
    moveType = dYawDeg >= dPitchDeg ? 'pan' : 'tilt';
  } else {
    // Geometric classification
    const isDollyZoom = Math.abs(dForward) >= 0.35 && absDFov >= 4 && dForward * dFov > 0;
    const isOrbit = travelDist >= 0.35
      && (orbitAngleDeg >= 15 || (arcDeviation >= 0.35 && dTarget < travelDist * 0.5))
      && dTarget < travelDist * 0.6
      && Math.abs(r1Len - r0Len) < Math.max(0.5, travelDist * 0.45);

    if (isDollyZoom) {
      moveType = 'dolly-zoom';
    } else if (travelDist < 0.25 && dYawDeg < 3 && dPitchDeg < 3 && absDFov < 2 && absDRoll >= 3) {
      moveType = 'dutch';
    } else if (travelDist < 0.25 && absDFov >= 3) {
      moveType = 'zoom';
    } else if (isOrbit) {
      moveType = 'orbit';
    } else if (posDist >= 0.25 && Math.abs(dForward) >= dLateral * 1.15 && Math.abs(dForward) >= dVertical * 1.15) {
      moveType = dForward > 0 ? 'push-in' : 'pull-out';
    } else if (posDist >= 0.25 && dVertical >= Math.abs(dForward) * 1.1 && dVertical >= dLateral * 1.1) {
      const horizMove = Math.hypot(dPos[0], dPos[2]);
      moveType = dPitchDeg >= 5 || horizMove >= 0.4 ? 'crane' : 'pedestal';
    } else if (posDist >= 0.25 && dLateral >= Math.abs(dForward) && dLateral >= dVertical) {
      moveType = 'truck';
    } else if (posDist >= 0.25 && dVertical >= 0.5) {
      moveType = 'crane';
    } else if (travelDist < 0.25 && (dYawDeg >= 3 || dPitchDeg >= 3)) {
      moveType = dYawDeg >= dPitchDeg ? 'pan' : 'tilt';
    } else if (travelDist >= 0.25) {
      moveType = Math.abs(dForward) >= dLateral ? (dForward >= 0 ? 'push-in' : 'pull-out') : 'truck';
    } else if (absDRoll >= 3) {
      moveType = 'dutch';
    } else {
      moveType = 'static';
    }
  }

  // Peak instantaneous curve speed via bezierSpeed
  let peakCurveSpeed = 1;
  if (moveType !== 'static') {
    peakCurveSpeed = 0;
    const samples = 19;
    for (let i = 1; i <= samples; i++) {
      const u = i / (samples + 1);
      const spd = Math.abs(bezierSpeed(ease, u));
      if (Number.isFinite(spd) && spd > peakCurveSpeed) peakCurveSpeed = spd;
    }
    if (peakCurveSpeed <= 0) peakCurveSpeed = 1;
  }

  const dur = Math.max(0.05, outDuration);
  const posSpeed = travelDist / dur;
  const angChange = Math.max(Math.hypot(dYawDeg, dPitchDeg), orbitAngleDeg) + absDFov + absDRoll;
  const angSpeed = angChange / dur;
  const baseRate = Math.max(posSpeed / 2.5, angSpeed / 25);
  const peakRate = baseRate * Math.max(1, peakCurveSpeed);

  let pace = 'steady';
  if (moveType === 'static') {
    pace = 'steady';
  } else if (
    ease === 'snap' ||
    (dur <= 0.45 && (travelDist >= 0.4 || angSpeed >= 35)) ||
    (peakCurveSpeed >= 2.8 && baseRate >= 0.45)
  ) {
    pace = 'snap';
  } else if (peakRate >= 1.8 || posSpeed >= 4.0 || angSpeed >= 45) {
    pace = 'fast';
  } else if (peakRate >= 0.45 || posSpeed >= 0.8 || angSpeed >= 10) {
    pace = 'steady';
  } else {
    pace = 'slow';
  }

  return {
    moveType,
    pace,
    displacement: roundTo(travelDist, 2),
    peakCurveSpeed: roundTo(peakCurveSpeed, 2),
  };
}

// ---- Music / beat / onset extraction ----

function extractShotMusic(scene, shot, shotIndex, duration, options = {}) {
  const music = options.music ?? scene?.music ?? null;
  const audioFile = String(music?.path || music?.file || options.audioPath || '').trim();
  const hasSeparateAudio = Boolean(audioFile || options.hasSeparateAudio);

  if (!music && !hasSeparateAudio) {
    return {
      hasAudio: false,
      file: '',
      bpm: 0,
      shotStartSceneTime: 0,
      cues: [],
      beats: [],
      strongOnsets: [],
    };
  }

  const shots = Array.isArray(scene?.shots) ? scene.shots : [];
  const { starts } = shotStarts(shots);
  const shotStartSceneTime = Number.isFinite(starts[shotIndex]) ? starts[shotIndex] : 0;
  const offset = Number(music?.offset) || 0;

  // Gather cues inside shot window (in shot-local output seconds)
  let rawCues = [];
  if (music && Array.isArray(music.cues) && music.cues.length) {
    if (shots[shotIndex] === shot) {
      rawCues = cuesInShot({ ...scene, music }, shotIndex);
    } else {
      rawCues = music.cues
        .map((c) => {
          const t = typeof c === 'number' ? c : Number(c?.time);
          if (!Number.isFinite(t)) return null;
          const at = roundTo(t - offset - shotStartSceneTime, 3);
          return {
            time: t,
            at,
            ...(c?.label ? { label: String(c.label) } : {}),
            ...(Number.isFinite(c?.strength) ? { strength: c.strength } : {}),
            ...(c?.auto ? { auto: true } : {}),
          };
        })
        .filter((c) => c && c.at >= 0 && c.at <= duration);
    }
  }

  // Optional direct `beats` or `onsets` arrays on music object
  const directBeats = [];
  if (Array.isArray(music?.beats)) {
    for (const b of music.beats) {
      const t = typeof b === 'number' ? b : Number(b?.time);
      if (!Number.isFinite(t)) continue;
      const at = roundTo(t - offset - shotStartSceneTime, 3);
      if (at >= 0 && at <= duration) directBeats.push(roundTo(at, 2));
    }
  }

  const directOnsets = [];
  if (Array.isArray(music?.onsets)) {
    for (const o of music.onsets) {
      const t = typeof o === 'number' ? o : Number(o?.time);
      if (!Number.isFinite(t)) continue;
      const at = roundTo(t - offset - shotStartSceneTime, 3);
      if (at >= 0 && at <= duration) {
        directOnsets.push({
          at: roundTo(at, 2),
          strength: Number.isFinite(o?.strength) ? roundTo(o.strength, 2) : 1,
          ...(o?.label ? { label: String(o.label) } : {}),
        });
      }
    }
  }

  const cues = rawCues.map((c) => ({
    at: roundTo(c.at, 2),
    musicTime: roundTo(c.time, 3),
    ...(c.label ? { label: c.label } : {}),
    ...(Number.isFinite(c.strength) ? { strength: roundTo(c.strength, 2) } : {}),
    ...(c.auto ? { auto: true } : {}),
  }));

  const allTimesForTempo = [
    ...(Array.isArray(music?.cues) ? music.cues.map((c) => (typeof c === 'number' ? c : Number(c?.time))) : []),
    ...(Array.isArray(music?.onsets) ? music.onsets.map((o) => (typeof o === 'number' ? o : Number(o?.time))) : []),
    ...(Array.isArray(music?.beats) ? music.beats.map((b) => (typeof b === 'number' ? b : Number(b?.time))) : []),
  ].filter(Number.isFinite).sort((a, b) => a - b);

  const bpm = Number.isFinite(music?.bpm) && music.bpm > 0
    ? roundTo(music.bpm, 1)
    : tempoOf(allTimesForTempo);

  const beats = directBeats.length
    ? directBeats
    : cues.map((c) => c.at);

  const strongOnsets = directOnsets.length
    ? directOnsets.filter((o) => o.strength >= 0.7 || o.label)
    : cues.filter((c) => (Number.isFinite(c.strength) && c.strength >= 0.7) || Boolean(c.label));

  return {
    hasAudio: hasSeparateAudio,
    file: audioFile,
    bpm,
    shotStartSceneTime: roundTo(shotStartSceneTime, 2),
    cues,
    beats,
    strongOnsets,
  };
}

// ---- Shot resolution & segment construction ----

function resolveShot(scene, shotOrIndex) {
  const shots = Array.isArray(scene?.shots) ? scene.shots : [];
  if (shotOrIndex && typeof shotOrIndex === 'object') {
    const idx = shots.indexOf(shotOrIndex);
    return { shot: shotOrIndex, shotIndex: idx >= 0 ? idx : 0 };
  }
  if (typeof shotOrIndex === 'string') {
    const idx = shots.findIndex((s) => s?.id === shotOrIndex || s?.title === shotOrIndex);
    if (idx >= 0) return { shot: shots[idx], shotIndex: idx };
  }
  const index = Number.isSafeInteger(shotOrIndex) && shotOrIndex >= 0 && shotOrIndex < shots.length
    ? shotOrIndex
    : 0;
  return { shot: shots[index] || { title: 'Shot 1', duration: 3 }, shotIndex: index };
}

function buildRawIntervals(shot, duration) {
  const keys = Array.isArray(shot?.cameraKeys) && shot.cameraKeys.length
    ? [...shot.cameraKeys].sort((a, b) => a.time - b.time)
    : [];

  if (keys.length < 2) {
    const singleKey = keys[0] || null;
    return [{
      timelineStart: 0,
      timelineEnd: duration,
      ease: singleKey?.ease || 'linear',
      pathMeta: singleKey?.path ?? shot?.cameraPathMode ?? null,
      shudder: singleKey?.shudder ?? null,
      keyIndexStart: singleKey ? 0 : -1,
      keyIndexEnd: singleKey ? 0 : -1,
    }];
  }

  const intervals = [];
  if (keys[0].time > 0.01) {
    intervals.push({
      timelineStart: 0,
      timelineEnd: keys[0].time,
      ease: 'linear',
      pathMeta: null,
      shudder: null,
      keyIndexStart: -1,
      keyIndexEnd: 0,
    });
  }

  for (let i = 1; i < keys.length; i++) {
    const k0 = keys[i - 1];
    const k1 = keys[i];
    if (k1.time <= k0.time + 1e-6) continue;
    // Match src/camera-motion.mjs (#38) segment inheritance:
    // ease falls back to keys[i-1] unless i > 1 and keys[i-1].ease is 'hold'; path & shudder fall back only on segment 1.
    const prevEase = k0.ease;
    const ease = k1.ease !== undefined
      ? k1.ease
      : (prevEase !== undefined && (i === 1 || !isCutEase(prevEase)) ? prevEase : 'linear');
    const pathMeta = k1.path !== undefined
      ? k1.path
      : (i === 1 && k0.path !== undefined ? k0.path : (shot?.cameraPathMode === 'smooth' ? 'smooth' : 'straight'));
    const shudder = k1.shudder !== undefined ? k1.shudder : (i === 1 && k0.shudder !== undefined ? k0.shudder : null);
    intervals.push({
      timelineStart: k0.time,
      timelineEnd: k1.time,
      ease,
      pathMeta,
      shudder,
      keyIndexStart: i - 1,
      keyIndexEnd: i,
    });
  }

  const lastTime = keys[keys.length - 1].time;
  if (lastTime < duration - 0.01) {
    intervals.push({
      timelineStart: lastTime,
      timelineEnd: duration,
      ease: 'linear',
      pathMeta: null,
      shudder: null,
      keyIndexStart: keys.length - 1,
      keyIndexEnd: -1,
    });
  }

  return intervals.length
    ? intervals
    : [{
      timelineStart: 0,
      timelineEnd: duration,
      ease: 'linear',
      pathMeta: shot?.cameraPathMode ?? null,
      shudder: null,
      keyIndexStart: 0,
      keyIndexEnd: 0,
    }];
}

function formatSegmentLine(seg) {
  const angleParts = [`pitch ${seg.pitchDeg >= 0 ? '+' : ''}${seg.pitchDeg}°`];
  if (Math.abs(seg.rollDeg) >= 0.5) {
    angleParts.push(`Dutch roll ${seg.rollDeg >= 0 ? '+' : ''}${seg.rollDeg}°`);
  }
  const framing = [
    seg.shotSize,
    `${seg.lensMm}mm`,
    `${seg.cameraHeight} (${angleParts.join(', ')})`,
    seg.subjectBearing ? `${seg.subjectBearing} of ${seg.primarySubject}` : '',
  ].filter(Boolean).join(', ');

  const moveDesc = seg.moveType === 'cut/hold'
    ? `cut/hold (${seg.easeLabel})`
    : `${seg.pace} ${seg.moveType} (${seg.easeLabel})`;

  const extras = [];
  if (seg.shudder) extras.push(`shudder: ${seg.shudder}`);
  if (seg.cameraShake) extras.push(`shake: ${seg.cameraShake}`);
  if (seg.movingActors.length) {
    const list = seg.movingActors.map((a) => {
      const tags = [a.falling ? 'falling' : '', a.pose, a.clip, a.distance > 0 ? `${a.distance}m` : ''].filter(Boolean);
      return tags.length ? `${a.name} (${tags.join(', ')})` : a.name;
    }).join(', ');
    extras.push(`actors: ${list}`);
  }
  if (seg.activeProps.length) {
    const list = seg.activeProps.map((p) => (p.at !== undefined ? `${p.name} (${p.kind} at ${fmtSec(p.at)}s)` : `${p.name} (${p.kind})`)).join(', ');
    extras.push(`props: ${list}`);
  }
  if (seg.beats.length) {
    const list = seg.beats.map((b) => (b.label ? `${fmtSec(b.at)}s (${b.label})` : `${fmtSec(b.at)}s`)).join(', ');
    extras.push(`beats: ${list}`);
  }

  return `- ${seg.timestamp}: ${framing} | ${moveDesc}${extras.length ? ` | ${extras.join(' | ')}` : ''}`;
}

/**
 * Formats a camera brief (object from buildCameraBrief or raw string) into a compact,
 * prompt-ready block suitable for Seedance, Kling, Wan Fun Control, LTX-2.3, or MiniMax H3.
 */
export function formatCameraBriefPrompt(brief, options = {}) {
  if (!brief) return '';
  if (typeof brief === 'string') return brief.trim();

  const {
    includeHeader = true,
    includeMusic = true,
    includeOverrides = true,
    maxSegments = Infinity,
    videoTag = '',
  } = options;

  const lines = [];
  if (includeHeader) {
    const refPrefix = videoTag ? ` (${videoTag})` : '';
    lines.push(`Camera Brief${refPrefix}: ${brief.shotSummary || ''}`.trim());
  }

  const segs = Array.isArray(brief.segments) ? brief.segments.slice(0, maxSegments) : [];
  if (segs.length) {
    lines.push('Timed Camera & Blocking:');
    for (const seg of segs) {
      lines.push(formatSegmentLine(seg));
    }
  }

  const music = brief.metadata?.music;
  if (includeMusic && music && (music.bpm > 0 || music.cues?.length || music.strongOnsets?.length || music.beats?.length)) {
    const parts = [];
    if (music.bpm > 0) parts.push(`${music.bpm} BPM`);
    if (music.cues?.length) {
      parts.push(`cues: ${music.cues.map((c) => (c.label ? `${fmtSec(c.at)}s (${c.label})` : `${fmtSec(c.at)}s`)).join(', ')}`);
    } else if (music.beats?.length) {
      parts.push(`beats: ${music.beats.map((t) => `${fmtSec(t)}s`).join(', ')}`);
    }
    if (music.strongOnsets?.length) {
      parts.push(`strong onsets: ${music.strongOnsets.map((o) => `${fmtSec(o.at)}s`).join(', ')}`);
    }
    if (parts.length) lines.push(`Music & Beats: ${parts.join(' | ')}`);
  }

  if (includeOverrides) {
    if (brief.metadata?.hasActors) {
      lines.push(`Character Override: ${MANNEQUIN_OVERRIDE_CLAUSE}`);
    }
    if (brief.muteBlockoutVideo) {
      lines.push(`Reference Audio: ${MUTED_BLOCKOUT_CLAUSE}`);
    }
  }

  return lines.join('\n').trim();
}

/**
 * Generates an Auto 3D-to-Timed-Prompt Camera Brief for a shot in a 3D Studio scene.
 * Pure JS (zero DOM/Electron deps).
 *
 * @param {object} scene - Scene plan document (.scene JSON or normalized plan)
 * @param {number|string|object} [shotOrIndex=0] - Shot index, shot id/title, or shot object
 * @param {object} [options={}] - Optional overrides: { baseCamera, sensorHeightMm, defaultActorHeight, hasSeparateAudio, hasActors, audioPath, music }
 * @returns {{ text: string, promptBlock: string, segments: Array, shotSummary: string, metadata: object, muteBlockoutVideo: boolean }}
 */
export function buildCameraBrief(scene, shotOrIndex = 0, options = {}) {
  const { shot, shotIndex } = resolveShot(scene, shotOrIndex);
  const duration = Number.isFinite(shot?.duration) && shot.duration > 0 ? shot.duration : 3;
  const sensorHeightMm = Number.isFinite(options.sensorHeightMm) && options.sensorHeightMm > 0
    ? options.sensorHeightMm
    : FULL_FRAME_SENSOR_HEIGHT_MM;
  const defaultActorHeight = Number.isFinite(options.defaultActorHeight) && options.defaultActorHeight > 0
    ? options.defaultActorHeight
    : DEFAULT_ACTOR_HEIGHT_M;

  const baseCamera = options.baseCamera
    || (Array.isArray(scene?.cameras) && shot?.cameraId
      ? scene.cameras.find((c) => c?.id === shot.cameraId)
      : null)
    || null;

  // Evaluate geometry without random handheld shake noise; report shake explicitly
  const cleanShot = shot?.cameraShake ? { ...shot, cameraShake: undefined } : shot;
  const musicInfo = extractShotMusic(scene, shot, shotIndex, duration, options);
  const muteBlockoutVideo = Boolean(musicInfo.hasAudio || options.hasSeparateAudio);

  const hasActors = Boolean(
    options.hasActors === true ||
    (Array.isArray(scene?.characters) && scene.characters.length > 0) ||
    (Array.isArray(shot?.actorPaths) && shot.actorPaths.length > 0) ||
    (Array.isArray(shot?.staging?.actors) && shot.staging.actors.length > 0)
  );

  const rawIntervals = buildRawIntervals(shot, duration);
  const impactOutTime = Number.isFinite(shot?.cameraShake?.impactAt)
    ? unmapTime(shot, shot.cameraShake.impactAt, duration)
    : null;

  const segments = rawIntervals.map((iv, idx) => {
    const outStart = unmapTime(shot, iv.timelineStart, duration);
    const outEnd = unmapTime(shot, iv.timelineEnd, duration);
    const outDuration = Math.max(0.01, outEnd - outStart);
    const outMid = (outStart + outEnd) * 0.5;

    const tlStart = remapTime(shot, outStart, duration);
    const tlMid = remapTime(shot, outMid, duration);
    const tlEnd = remapTime(shot, outEnd, duration);

    const actorsStart = sampleActorsAt(scene, shot, tlStart, duration);
    const actorsMid = sampleActorsAt(scene, shot, tlMid, duration);
    const actorsEnd = sampleActorsAt(scene, shot, tlEnd, duration);

    const posArrStart = actorsStart.map((a) => a.position);
    const posArrMid = actorsMid.map((a) => a.position);
    const posArrEnd = actorsEnd.map((a) => a.position);

    const isCut = isCutEase(iv.ease);
    const p0 = cameraAt(baseCamera, cleanShot, outStart, posArrStart, shotIndex);
    const pMid = cameraAt(baseCamera, cleanShot, outMid, posArrMid, shotIndex);
    const p1 = cameraAt(baseCamera, cleanShot, outEnd, posArrEnd, shotIndex);

    // For a cut/hold segment, the held framing is p0; otherwise sample midpoint for representative framing
    const framePose = isCut ? p0 : pMid;
    const frameActors = isCut ? actorsStart : actorsMid;
    const primary = pickPrimarySubject(frameActors, framePose.target, shot);
    const actorHeight = primary ? primary.height : defaultActorHeight;

    const subjectPoint = primary
      ? [primary.position[0], primary.position[1] + actorHeight * 0.55, primary.position[2]]
      : framePose.target;
    const subjectBaseY = primary ? primary.position[1] : Math.min(framePose.target[1], 0);

    const camToSubjectDist = vecLen(vecSub(subjectPoint, framePose.position));
    const shotSizeInfo = classifyShotSize(camToSubjectDist, framePose.fov, actorHeight, sensorHeightMm);
    const bearingInfo = primary
      ? classifySubjectBearing(framePose.position, primary.position, primary.heading)
      : null;
    const heightInfo = classifyCameraHeight(framePose.position, framePose.target, subjectBaseY, actorHeight);

    const lensMm = Math.round(fovToLens(framePose.fov, sensorHeightMm));
    const startLensMm = Math.round(fovToLens(p0.fov, sensorHeightMm));
    const endLensMm = Math.round(fovToLens(p1.fov, sensorHeightMm));
    const rollDeg = roundTo(framePose.roll, 1);

    const moveInfo = classifyMoveAndPace({
      p0,
      pMid,
      p1,
      ease: iv.ease,
      pathMeta: iv.pathMeta,
      outDuration,
    });

    const movingActors = activeMovingActorsInSegment(actorsStart, actorsMid, actorsEnd);
    const activeProps = activePropsInSegment(scene, shot, shotIndex, outStart, outEnd);

    const segCues = musicInfo.cues.filter(
      (c) => c.at >= outStart - 1e-3 && (idx === rawIntervals.length - 1 ? c.at <= outEnd + 1e-3 : c.at < outEnd - 1e-3)
    );
    const segBeats = segCues.length
      ? segCues
      : musicInfo.beats
          .filter((t) => t >= outStart - 1e-3 && (idx === rawIntervals.length - 1 ? t <= outEnd + 1e-3 : t < outEnd - 1e-3))
          .map((at) => ({ at }));

    let cameraShakeDesc = null;
    if (shot?.cameraShake?.preset && shot.cameraShake.preset !== 'off') {
      if (impactOutTime !== null && impactOutTime >= outStart - 1e-3 && impactOutTime <= outEnd + 1e-3) {
        cameraShakeDesc = `${shot.cameraShake.preset} (impact at ${fmtSec(impactOutTime)}s)`;
      } else {
        cameraShakeDesc = shot.cameraShake.preset;
      }
    }

    const startRounded = roundTo(outStart, 2);
    const endRounded = roundTo(outEnd, 2);

    return {
      index: idx,
      start: startRounded,
      end: endRounded,
      duration: roundTo(outDuration, 2),
      timelineStart: roundTo(iv.timelineStart, 2),
      timelineEnd: roundTo(iv.timelineEnd, 2),
      timestamp: `${fmtSec(startRounded)}-${fmtSec(endRounded)}s`,
      shotSize: shotSizeInfo.code,
      shotSizeLabel: shotSizeInfo.label,
      distance: shotSizeInfo.distance,
      fovDeg: roundTo(framePose.fov, 1),
      lensMm,
      startLensMm,
      endLensMm,
      cameraHeight: heightInfo.label,
      relativeHeight: heightInfo.relativeHeight,
      pitchDeg: heightInfo.pitchDeg,
      rollDeg,
      primarySubject: primary ? primary.name : null,
      subjectBearing: bearingInfo ? bearingInfo.label : null,
      subjectBearingDeg: bearingInfo ? bearingInfo.degrees : null,
      moveType: moveInfo.moveType,
      pace: moveInfo.pace,
      displacement: moveInfo.displacement,
      peakCurveSpeed: moveInfo.peakCurveSpeed,
      ease: iv.ease,
      easeLabel: describeEase(iv.ease),
      shudder: describeShudder(iv.shudder),
      cameraShake: cameraShakeDesc,
      movingActors,
      activeProps,
      beats: segBeats,
    };
  });

  // Build concise shotSummary
  const title = shot?.title || `Shot ${shotIndex + 1}`;
  const lenses = [...new Set(segments.map((s) => s.lensMm))];
  const lensText = lenses.length === 1 ? `${lenses[0]}mm` : `${Math.min(...lenses)}-${Math.max(...lenses)}mm`;
  const sizes = [...new Set(segments.map((s) => s.shotSize))].join('/');
  const moves = [...new Set(segments.map((s) => s.moveType))].join(' -> ');
  const speedCurveLabel = typeof shot?.speedCurve === 'string' && shot.speedCurve !== 'normal'
    ? `speed-ramp: ${shot.speedCurve}`
    : (Array.isArray(shot?.speedCurve) ? 'speed-ramp: custom' : '');
  const shakeSummary = shot?.cameraShake?.preset && shot.cameraShake.preset !== 'off'
    ? `shake: ${shot.cameraShake.preset}${impactOutTime !== null ? ` @ ${fmtSec(impactOutTime)}s` : ''}`
    : '';

  const weatherDesc = describeWeatherPrompt(scene?.weather);
  const crowdsDesc = describeCrowdsPrompt(scene?.crowds);
  const shotSummary = [
    `${title} (${fmtSec(duration)}s)`,
    `${lensText} full-frame`,
    sizes,
    moves,
    speedCurveLabel,
    shakeSummary,
    weatherDesc,
    crowdsDesc,
    musicInfo.bpm > 0 ? `${musicInfo.bpm} BPM` : '',
  ].filter(Boolean).join(' | ');

  const metadata = {
    shotIndex,
    shotId: shot?.id || null,
    title,
    duration: roundTo(duration, 2),
    speedCurve: shot?.speedCurve || 'normal',
    hasActors,
    actorCount: Array.isArray(scene?.characters) ? scene.characters.length : 0,
    muteBlockoutVideo,
    mannequinOverride: hasActors ? MANNEQUIN_OVERRIDE_CLAUSE : null,
    mutedBlockoutInstruction: muteBlockoutVideo ? MUTED_BLOCKOUT_CLAUSE : null,
    cameraShake: shot?.cameraShake || null,
    cameraFollow: shot?.cameraFollow || null,
    weather: weatherDesc || null,
    ...(crowdsDesc ? { crowds: crowdsDesc } : {}),
    music: musicInfo,
  };

  const partialBrief = {
    segments,
    shotSummary,
    metadata,
    muteBlockoutVideo,
  };

  const promptBlock = formatCameraBriefPrompt(partialBrief, options);

  const textLines = [
    `CAMERA BRIEF — Shot ${shotIndex + 1}: ${title} (${fmtSec(duration)}s)`,
    `Summary: ${shotSummary}`,
  ];
  if (weatherDesc) {
    textLines.push(`Weather: ${weatherDesc}`);
  }
  if (crowdsDesc) {
    textLines.push(`Crowds: ${crowdsDesc}`);
  }
  if (hasActors) {
    textLines.push(`Mannequin Override: ${MANNEQUIN_OVERRIDE_CLAUSE}`);
  }
  if (muteBlockoutVideo) {
    textLines.push(`Audio Reference: ${MUTED_BLOCKOUT_CLAUSE}`);
  }
  if (musicInfo.bpm > 0 || musicInfo.cues.length || musicInfo.beats.length) {
    const mParts = [];
    if (musicInfo.bpm > 0) mParts.push(`${musicInfo.bpm} BPM`);
    if (musicInfo.file) mParts.push(musicInfo.file.split(/[\\/]/).pop());
    if (musicInfo.cues.length) {
      mParts.push(`cues: ${musicInfo.cues.map((c) => (c.label ? `${fmtSec(c.at)}s (${c.label})` : `${fmtSec(c.at)}s`)).join(', ')}`);
    } else if (musicInfo.beats.length) {
      mParts.push(`beats: ${musicInfo.beats.map((t) => `${fmtSec(t)}s`).join(', ')}`);
    }
    if (musicInfo.strongOnsets.length) {
      mParts.push(`strong onsets: ${musicInfo.strongOnsets.map((o) => `${fmtSec(o.at)}s`).join(', ')}`);
    }
    textLines.push(`Music: ${mParts.join(' | ')}`);
  }
  textLines.push('', 'Segments:');
  for (const seg of segments) {
    textLines.push(formatSegmentLine(seg));
  }

  return {
    text: textLines.join('\n'),
    promptBlock,
    segments,
    shotSummary,
    metadata,
    muteBlockoutVideo,
  };
}
