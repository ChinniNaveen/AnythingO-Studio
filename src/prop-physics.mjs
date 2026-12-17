// Physics and cloth on a 3D Studio prop (#191). The Blender preview and render bake them
// (electron/blender_physics.py); the 3D view shows the props still.

export const PHYSICS_MODES = [
  ['', 'None'],
  ['falls', 'Falls (solid)'],
  ['hinged', 'Hinged fall (stays attached at one edge)'],
  ['static', 'Floor or wall (does not move)'],
];
export const HINGE_EDGES = [
  ['near', 'Near edge (+Z)'],
  ['far', 'Far edge (-Z)'],
  ['left', 'Left edge (-X)'],
  ['right', 'Right edge (+X)'],
];
export const PUSHES = [['none', 'No push'], ['gentle', 'Gentle push'], ['strong', 'Strong push']];
export const DIRECTIONS = [['front', 'Toward the front'], ['back', 'Toward the back'], ['left', 'To the left'], ['right', 'To the right']];
export const CLOTH_PRESETS = [['', 'Not cloth'], ['cape', 'Cape'], ['scarf', 'Scarf'], ['flag', 'Flag'], ['dress', 'Dress'], ['coat', 'Coat']];
export const PINS = [['top', 'Top edge'], ['character', 'Touching a character']];
export const WINDS = [['off', 'No wind'], ['light', 'Light wind'], ['strong', 'Strong wind']];

const keys = (list) => list.map(([key]) => key);
const pick = (value, list, fallback) => keys(list).includes(value) ? value : fallback;

/** A prop's physics, or undefined. `at` is seconds into `shot` (a shot id; the first shot when missing). */
export function normalizePhysics(value, shotIds = []) {
  if (!value || !['falls', 'hinged', 'static'].includes(value.mode)) return undefined;
  if (value.mode === 'static') return { mode: 'static' };
  const at = Number(value.at);
  return {
    mode: value.mode,
    ...(value.mode === 'hinged' ? { hingeEdge: pick(value.hingeEdge, HINGE_EDGES, 'far') } : {}),
    ...(typeof value.shot === 'string' && shotIds.includes(value.shot) ? { shot: value.shot } : {}),
    at: Number.isFinite(at) ? Math.round(Math.max(0, Math.min(60, at)) * 100) / 100 : 0,
    push: pick(value.push, PUSHES, 'none'),
    toward: pick(value.toward, DIRECTIONS, 'front'),
  };
}

/** A prop's cloth, or undefined. */
export function normalizeCloth(value) {
  if (!value || !keys(CLOTH_PRESETS).slice(1).includes(value.preset)) return undefined;
  return { preset: value.preset, pin: pick(value.pin, PINS, 'top'), wind: pick(value.wind, WINDS, 'off') };
}

/** Physics and cloth exclude each other: a prop is either a solid or a cloth. Assemblies can't be cloth. */
export function propMotion(prop, shotIds) {
  const cloth = prop?.kind === 'assembly' ? undefined : normalizeCloth(prop?.cloth);
  const physics = cloth ? undefined : normalizePhysics(prop?.physics, shotIds);
  return { ...(physics ? { physics } : {}), ...(cloth ? { cloth } : {}) };
}

/** First frame of each shot, the way blender_scene.py lays the shots end to end from frame 1. */
export function shotStartFrames(shots, fps) {
  let frame = 1;
  return shots.map((shot) => {
    const start = frame;
    frame = start + Math.max(1, Math.floor(shot.duration * fps + 0.5));
    return start;
  });
}

/** A block wall made of separate blocks, so it can break apart (6 x 3 blocks of 0.5 x 0.5 x 0.3 m). */
export function blockWall(columns = 6, rows = 3, size = [0.5, 0.5, 0.3]) {
  const [w, h, d] = size;
  const parts = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      parts.push({ at: [(col - (columns - 1) / 2) * w, h / 2 + row * h, 0], size: [w * 0.98, h, d], color: (row + col) % 2 ? '#a3876b' : '#8f7459' });
    }
  }
  return { name: 'Block wall', parts };
}
