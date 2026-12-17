// 10 curated universal & cinematic 1-click 3D Set Templates for AnythingO Studio.
// Clean-room pure ESM (MIT): every generated prop is a normal editable `kind: 'assembly'` prop
// built from rich procedural primitives (box, cylinder, cone, sphere, capsule, torus).

const CREDIT = 'Original AnythingO Studio set template geometry';

const makeProp = (makeId, name, parts, x, y, extra = {}) => ({
  id: makeId(),
  kind: 'assembly',
  name,
  x,
  y,
  ...(extra.elevation ? { elevation: extra.elevation } : {}),
  ...(extra.rotation ? { rotation: extra.rotation } : {}),
  ...(extra.scale ? { scale: extra.scale } : {}),
  file: '',
  credit: CREDIT,
  parts,
});

/* ---------- Reusable parametric prop part kits ---------- */

const STREETLAMP_PARTS = Object.freeze([
  { at: [0, 0.14, 0], size: [0.42, 0.28, 0.42], color: '#2b313a', shape: 'cylinder', roughness: 0.7, metalness: 0.5 },
  { at: [0, 2.15, 0], size: [0.14, 3.85, 0.14], color: '#333b46', shape: 'cylinder', roughness: 0.6, metalness: 0.65 },
  { at: [0.36, 4.02, 0], size: [0.76, 0.08, 0.08], color: '#38414d', roughness: 0.6, metalness: 0.65 },
  { at: [0.68, 3.88, 0], size: [0.44, 0.22, 0.44], color: '#2b313a', shape: 'cone', roughness: 0.65, metalness: 0.5 },
  { at: [0.68, 3.74, 0], size: [0.24, 0.24, 0.24], color: '#ffd08a', shape: 'sphere', glow: true, roughness: 0.2 },
]);

const CRATE_CLUSTER_PARTS = Object.freeze([
  { at: [-0.42, 0.4, 0.05], size: [0.82, 0.8, 0.82], color: '#8f6944', roughness: 0.88 },
  { at: [0.44, 0.34, -0.08], size: [0.68, 0.68, 0.68], color: '#7a5838', roughness: 0.88 },
  { at: [-0.08, 1.06, -0.04], size: [0.58, 0.52, 0.58], color: '#a17950', roughness: 0.86 },
  { at: [0.78, 0.44, 0.46], size: [0.54, 0.88, 0.54], color: '#4d5d6b', shape: 'cylinder', roughness: 0.55, metalness: 0.45 },
]);

const PINE_TREE_PARTS = Object.freeze([
  { at: [0, 0.95, 0], size: [0.36, 1.9, 0.36], color: '#5c402c', shape: 'cylinder', roughness: 0.92 },
  { at: [0, 2.2, 0], size: [2.3, 1.8, 2.3], color: '#2b5236', shape: 'cone', roughness: 0.88, vegetation: true },
  { at: [0, 3.25, 0], size: [1.85, 1.6, 1.85], color: '#315e3d', shape: 'cone', roughness: 0.88, vegetation: true },
  { at: [0, 4.15, 0], size: [1.25, 1.3, 1.25], color: '#3a6b46', shape: 'cone', roughness: 0.86, vegetation: true },
]);

const COURTYARD_TREE_PARTS = Object.freeze([
  { at: [0, 1.25, 0], size: [0.54, 2.5, 0.54], color: '#614632', shape: 'cylinder', roughness: 0.92 },
  { at: [-0.55, 2.15, 0.2], size: [0.22, 1.2, 0.22], color: '#614632', shape: 'cylinder', rotation: [0, 0, 32], roughness: 0.92 },
  { at: [0.55, 2.2, -0.18], size: [0.22, 1.2, 0.22], color: '#614632', shape: 'cylinder', rotation: [0, 0, -28], roughness: 0.92 },
  { at: [0, 3.35, 0], size: [2.4, 1.65, 2.2], color: '#3b6b3e', shape: 'sphere', roughness: 0.86, vegetation: true },
  { at: [-1.1, 2.85, 0.4], size: [1.65, 1.3, 1.65], color: '#447846', shape: 'sphere', roughness: 0.86, vegetation: true },
  { at: [1.1, 2.9, -0.35], size: [1.7, 1.3, 1.6], color: '#335e36', shape: 'sphere', roughness: 0.86, vegetation: true },
  { at: [0.1, 2.95, 1.0], size: [1.5, 1.2, 1.5], color: '#4b824d', shape: 'sphere', roughness: 0.86, vegetation: true },
]);

const HAVELI_PILLAR_PARTS = Object.freeze([
  { at: [0, 0.16, 0], size: [0.76, 0.32, 0.76], color: '#b58d67', roughness: 0.88 },
  { at: [0, 0.38, 0], size: [0.62, 0.14, 0.62], color: '#c49d76', shape: 'torus', rotation: [90, 0, 0], roughness: 0.85 },
  { at: [0, 1.85, 0], size: [0.46, 2.9, 0.46], color: '#cfa982', shape: 'cylinder', roughness: 0.84 },
  { at: [0, 3.32, 0], size: [0.64, 0.14, 0.64], color: '#c49d76', shape: 'torus', rotation: [90, 0, 0], roughness: 0.85 },
  { at: [0, 3.54, 0], size: [0.84, 0.28, 0.84], color: '#b58d67', roughness: 0.88 },
]);

const HANGING_LANTERN_PARTS = Object.freeze([
  { at: [0, 3.35, 0], size: [0.05, 0.7, 0.05], color: '#3a3028', shape: 'cylinder', metalness: 0.6, roughness: 0.5 },
  { at: [0, 2.96, 0], size: [0.34, 0.14, 0.34], color: '#5c422a', shape: 'cone', metalness: 0.5, roughness: 0.5 },
  { at: [0, 2.74, 0], size: [0.24, 0.32, 0.24], color: '#ffbe63', shape: 'cylinder', glow: true, roughness: 0.2 },
  { at: [0, 2.54, 0], size: [0.22, 0.08, 0.22], color: '#5c422a', shape: 'cylinder', metalness: 0.5, roughness: 0.5 },
]);

const CAFE_TABLE_SET_PARTS = Object.freeze([
  { at: [0, 0.04, 0], size: [0.58, 0.08, 0.58], color: '#383d46', shape: 'cylinder', metalness: 0.6, roughness: 0.45 },
  { at: [0, 0.38, 0], size: [0.1, 0.68, 0.1], color: '#383d46', shape: 'cylinder', metalness: 0.6, roughness: 0.45 },
  { at: [0, 0.74, 0], size: [1.05, 0.06, 1.05], color: '#b8885c', shape: 'cylinder', roughness: 0.65 },
  // Two opposing café chairs
  { at: [-0.82, 0.44, 0], size: [0.46, 0.06, 0.46], color: '#7e4e35', shape: 'cylinder', roughness: 0.75 },
  { at: [-0.82, 0.22, 0], size: [0.08, 0.44, 0.08], color: '#383d46', shape: 'cylinder', metalness: 0.5, roughness: 0.5 },
  { at: [-1.02, 0.72, 0], size: [0.06, 0.48, 0.42], color: '#7e4e35', roughness: 0.75 },
  { at: [0.82, 0.44, 0], size: [0.46, 0.06, 0.46], color: '#7e4e35', shape: 'cylinder', roughness: 0.75 },
  { at: [0.82, 0.22, 0], size: [0.08, 0.44, 0.08], color: '#383d46', shape: 'cylinder', metalness: 0.5, roughness: 0.5 },
  { at: [1.02, 0.72, 0], size: [0.06, 0.48, 0.42], color: '#7e4e35', roughness: 0.75 },
]);

const PLATFORM_BENCH_PARTS = Object.freeze([
  { at: [-0.78, 0.22, 0], size: [0.1, 0.44, 0.54], color: '#3b434f', metalness: 0.55, roughness: 0.6 },
  { at: [0, 0.22, 0], size: [0.1, 0.44, 0.54], color: '#3b434f', metalness: 0.55, roughness: 0.6 },
  { at: [0.78, 0.22, 0], size: [0.1, 0.44, 0.54], color: '#3b434f', metalness: 0.55, roughness: 0.6 },
  { at: [0, 0.46, 0.06], size: [1.95, 0.07, 0.52], color: '#8f6743', roughness: 0.82 },
  { at: [0, 0.78, -0.22], size: [1.95, 0.42, 0.07], color: '#805a39', rotation: [-10, 0, 0], roughness: 0.82 },
]);

const MARKET_STALL_PARTS = Object.freeze([
  { at: [-1.1, 1.2, -0.7], size: [0.1, 2.4, 0.1], color: '#6b4d32', shape: 'cylinder', roughness: 0.88 },
  { at: [1.1, 1.2, -0.7], size: [0.1, 2.4, 0.1], color: '#6b4d32', shape: 'cylinder', roughness: 0.88 },
  { at: [-1.1, 1.05, 0.7], size: [0.1, 2.1, 0.1], color: '#6b4d32', shape: 'cylinder', roughness: 0.88 },
  { at: [1.1, 1.05, 0.7], size: [0.1, 2.1, 0.1], color: '#6b4d32', shape: 'cylinder', roughness: 0.88 },
  { at: [0, 2.34, 0], size: [2.5, 0.1, 1.8], color: '#c44935', rotation: [12, 0, 0], roughness: 0.9 },
  { at: [0, 0.45, 0.15], size: [2.2, 0.88, 0.95], color: '#8f6944', roughness: 0.88 },
  // Round spice & produce baskets
  { at: [-0.65, 1.0, 0.18], size: [0.44, 0.24, 0.44], color: '#d48d3b', shape: 'cylinder', roughness: 0.85 },
  { at: [0, 1.0, 0.18], size: [0.44, 0.24, 0.44], color: '#b83c32', shape: 'cylinder', roughness: 0.85 },
  { at: [0.65, 1.0, 0.18], size: [0.44, 0.24, 0.44], color: '#4d8242', shape: 'cylinder', roughness: 0.85 },
]);

const STONE_LAMP_PARTS = Object.freeze([
  { at: [0, 0.18, 0], size: [0.68, 0.36, 0.68], color: '#8d8478', roughness: 0.9 },
  { at: [0, 0.88, 0], size: [0.32, 1.06, 0.32], color: '#a3998b', shape: 'cylinder', roughness: 0.88 },
  { at: [0, 1.46, 0], size: [0.54, 0.16, 0.54], color: '#8d8478', shape: 'torus', rotation: [90, 0, 0], roughness: 0.88 },
  { at: [0, 1.62, 0], size: [0.36, 0.24, 0.36], color: '#ffb957', shape: 'cone', glow: true, roughness: 0.25 },
]);

const AC_UNIT_PARTS = Object.freeze([
  { at: [0, 0.48, 0], size: [1.1, 0.96, 0.54], color: '#7a828c', roughness: 0.62, metalness: 0.45 },
  { at: [-0.22, 0.5, 0.28], size: [0.48, 0.48, 0.08], color: '#2b313a', shape: 'cylinder', rotation: [90, 0, 0], roughness: 0.5, metalness: 0.6 },
  { at: [-0.22, 0.5, 0.31], size: [0.44, 0.44, 0.06], color: '#464f5c', shape: 'torus', roughness: 0.5, metalness: 0.6 },
]);

const BOULDER_PARTS = Object.freeze([
  { at: [0, 0.42, 0], size: [1.45, 0.92, 1.2], color: '#6b7075', shape: 'sphere', roughness: 0.94 },
  { at: [0.62, 0.26, 0.42], size: [0.78, 0.56, 0.72], color: '#5b6166', shape: 'sphere', roughness: 0.95 },
]);

const POTTED_PLANT_PARTS = Object.freeze([
  { at: [0, 0.24, 0], size: [0.42, 0.48, 0.42], color: '#a85f42', shape: 'cylinder', roughness: 0.82 },
  { at: [0, 0.76, 0], size: [0.7, 0.72, 0.7], color: '#3e7344', shape: 'sphere', roughness: 0.85, vegetation: true },
  { at: [0.22, 0.98, -0.1], size: [0.48, 0.52, 0.48], color: '#4d8753', shape: 'sphere', roughness: 0.85, vegetation: true },
]);

const BRIDGE_PYLON_PARTS = Object.freeze([
  { at: [-4.6, 4.2, 0], size: [0.9, 8.4, 0.9], color: '#5b6470', shape: 'cylinder', roughness: 0.75, metalness: 0.35 },
  { at: [4.6, 4.2, 0], size: [0.9, 8.4, 0.9], color: '#5b6470', shape: 'cylinder', roughness: 0.75, metalness: 0.35 },
  { at: [0, 7.6, 0], size: [9.8, 0.72, 0.72], color: '#687280', roughness: 0.72, metalness: 0.35 },
  { at: [-4.6, 4.6, -2.8], size: [0.12, 6.4, 0.12], color: '#7a8494', shape: 'cylinder', rotation: [38, 0, 0], metalness: 0.6, roughness: 0.4 },
  { at: [-4.6, 4.6, 2.8], size: [0.12, 6.4, 0.12], color: '#7a8494', shape: 'cylinder', rotation: [-38, 0, 0], metalness: 0.6, roughness: 0.4 },
  { at: [4.6, 4.6, -2.8], size: [0.12, 6.4, 0.12], color: '#7a8494', shape: 'cylinder', rotation: [38, 0, 0], metalness: 0.6, roughness: 0.4 },
  { at: [4.6, 4.6, 2.8], size: [0.12, 6.4, 0.12], color: '#7a8494', shape: 'cylinder', rotation: [-38, 0, 0], metalness: 0.6, roughness: 0.4 },
]);

/* ---------- 10 Curated Universal & Cinematic Set Templates ---------- */

export const SET_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'rainy-alley',
    name: 'Rainy Alley',
    category: 'Exterior',
    tagline: 'Noir street walls, streetlamps, awnings & wet road',
    setting: 'exterior',
    lighting: 'noir',
    stage: Object.freeze({ width: 24, depth: 24, spacing: 1, grid: true, snap: 0.1 }),
    defaultCamera: Object.freeze({ name: 'Alley Wide', position: [0.6, 2.1, 10.5], target: [0, 1.9, -4], fov: 42 }),
    defaultCrowds: Object.freeze([
      Object.freeze({
        id: 'alley-walkers-l',
        name: 'Alley passersby',
        kind: 'walkers',
        points: Object.freeze([[-1.5, 0.06, -8.5], [-1.5, 0.06, 7.5]]),
        count: 4,
        width: 1.4,
        speed: 1.35,
        loop: 'wrap',
        seed: 109,
        palette: 'evening',
      }),
      Object.freeze({
        id: 'alley-walkers-r',
        name: 'Alley oncoming',
        kind: 'walkers',
        points: Object.freeze([[1.5, 0.06, 7.5], [1.5, 0.06, -8.5]]),
        count: 3,
        width: 1.4,
        speed: 1.25,
        loop: 'wrap',
        seed: 211,
        palette: 'evening',
      }),
    ]),
    previewParts: Object.freeze([
      { at: [0, 0.04, 0], size: [3.2, 0.08, 4.2], color: '#242933' },
      { at: [-1.4, 1.5, 0], size: [0.4, 3.0, 4.0], color: '#3d4554' },
      { at: [1.4, 1.35, 0], size: [0.4, 2.7, 4.0], color: '#464f5e' },
      { at: [-0.95, 1.2, 0.8], size: [0.12, 2.4, 0.12], color: '#2c333d', shape: 'cylinder' },
      { at: [-0.7, 2.25, 0.8], size: [0.22, 0.22, 0.22], color: '#ffd08a', shape: 'sphere', glow: true },
      { at: [0.85, 0.35, 1.0], size: [0.55, 0.65, 0.55], color: '#8f6944' },
    ]),
    buildProps(makeId) {
      const buildingL = [
        { at: [0, 3.4, 0], size: [3.2, 6.8, 18], color: '#39414f', roughness: 0.9 },
        { at: [1.8, 2.7, -3.5], size: [0.9, 0.14, 4.2], color: '#6b3333', rotation: [0, 0, -14], roughness: 0.85 },
        { at: [1.8, 2.7, 3.5], size: [0.9, 0.14, 4.2], color: '#33526b', rotation: [0, 0, -14], roughness: 0.85 },
        { at: [1.65, 4.4, -4], size: [0.14, 1.3, 1.1], color: '#f2c172', glow: true, roughness: 0.2 },
        { at: [1.65, 4.4, 2.2], size: [0.14, 1.3, 1.1], color: '#7fa8d4', roughness: 0.25, metalness: 0.2 },
      ];
      const buildingR = [
        { at: [0, 3.0, 0], size: [3.2, 6.0, 18], color: '#434b59', roughness: 0.9 },
        { at: [-1.75, 2.6, 0], size: [0.85, 0.14, 4.8], color: '#4f5a69', rotation: [0, 0, 14], roughness: 0.8 },
        { at: [-1.65, 4.2, -2], size: [0.14, 1.2, 1.1], color: '#f2c172', glow: true, roughness: 0.2 },
      ];
      const road = [
        { at: [0, 0.03, 0], size: [6.8, 0.06, 20], color: '#20252e', roughness: 0.28, metalness: 0.12 },
        { at: [-3.5, 0.1, 0], size: [0.7, 0.2, 20], color: '#4d5461', roughness: 0.78 },
        { at: [3.5, 0.1, 0], size: [0.7, 0.2, 20], color: '#4d5461', roughness: 0.78 },
      ];
      const backArch = [
        { at: [-2.6, 2.6, 0], size: [1.8, 5.2, 1.2], color: '#343c48', roughness: 0.9 },
        { at: [2.6, 2.6, 0], size: [1.8, 5.2, 1.2], color: '#343c48', roughness: 0.9 },
        { at: [0, 4.6, 0], size: [7.0, 1.2, 1.2], color: '#3c4452', roughness: 0.9 },
      ];
      return [
        makeProp(makeId, 'Wet alley road', road, 0, 0),
        makeProp(makeId, 'Left alley facade', buildingL, -5.4, 0),
        makeProp(makeId, 'Right alley facade', buildingR, 5.4, 0),
        makeProp(makeId, 'Alley back archway', backArch, 0, 9.2),
        makeProp(makeId, 'Streetlamp 1', STREETLAMP_PARTS, -3.3, -6),
        makeProp(makeId, 'Streetlamp 2', STREETLAMP_PARTS, -3.3, 0.5),
        makeProp(makeId, 'Streetlamp 3', STREETLAMP_PARTS, -3.3, 7),
        makeProp(makeId, 'Streetlamp 4', STREETLAMP_PARTS, 3.3, -2.5, { rotation: [0, 180, 0] }),
        makeProp(makeId, 'Alley crates 1', CRATE_CLUSTER_PARTS, 2.5, -5.5),
        makeProp(makeId, 'Alley crates 2', CRATE_CLUSTER_PARTS, -2.5, 3.8, { rotation: [0, 90, 0] }),
        makeProp(makeId, 'Alley crates 3', CRATE_CLUSTER_PARTS, 2.4, 5.8, { rotation: [0, 180, 0] }),
      ];
    },
  }),

  Object.freeze({
    id: 'heritage-courtyard',
    name: 'Heritage Courtyard',
    category: 'Exterior',
    tagline: 'Colonnade pillars, veranda arches, tree & warm lanterns',
    setting: 'exterior',
    lighting: 'golden',
    stage: Object.freeze({ width: 24, depth: 24, spacing: 1, grid: true, snap: 0.1 }),
    defaultCamera: Object.freeze({ name: 'Courtyard View', position: [5.2, 3.1, 8.8], target: [-0.3, 1.8, -2.0], fov: 44 }),
    defaultCrowds: Object.freeze([
      Object.freeze({
        id: 'courtyard-milling',
        name: 'Courtyard guests',
        kind: 'milling',
        points: Object.freeze([[1.6, 0.08, -1.2]]),
        count: 5,
        radius: 2.6,
        width: 2.2,
        speed: 0.8,
        loop: 'wrap',
        seed: 313,
        palette: 'market',
      }),
      Object.freeze({
        id: 'courtyard-walkers',
        name: 'Veranda stroll',
        kind: 'walkers',
        points: Object.freeze([[-4.5, 0.08, -3.1], [4.5, 0.08, -3.1]]),
        count: 3,
        width: 1.2,
        speed: 1.15,
        loop: 'pingpong',
        seed: 419,
        palette: 'market',
      }),
    ]),
    previewParts: Object.freeze([
      { at: [0, 0.06, 0], size: [4.0, 0.12, 3.6], color: '#b59a7a' },
      { at: [-1.4, 1.1, -1.2], size: [0.28, 2.0, 0.28], color: '#cfa982', shape: 'cylinder' },
      { at: [0, 1.1, -1.2], size: [0.28, 2.0, 0.28], color: '#cfa982', shape: 'cylinder' },
      { at: [1.4, 1.1, -1.2], size: [0.28, 2.0, 0.28], color: '#cfa982', shape: 'cylinder' },
      { at: [0, 2.2, -1.2], size: [3.4, 0.32, 0.45], color: '#b58d67' },
      { at: [0.3, 0.9, 0.5], size: [0.26, 1.2, 0.26], color: '#614632', shape: 'cylinder' },
      { at: [0.3, 1.75, 0.5], size: [1.3, 0.95, 1.2], color: '#3b6b3e', shape: 'sphere' },
    ]),
    buildProps(makeId) {
      const courtyardFloor = [
        { at: [0, 0.04, 0], size: [16, 0.08, 16], color: '#c4ab8c', roughness: 0.9 },
        { at: [0, 0.24, -6.2], size: [14, 0.4, 3.4], color: '#b89674', roughness: 0.88 },
        { at: [0, 0.12, -4.2], size: [4.2, 0.24, 0.65], color: '#c9aa88', roughness: 0.88 },
        { at: [0, 3.85, -6.2], size: [14.4, 0.36, 3.8], color: '#a8815e', roughness: 0.9 },
      ];
      const backWall = [
        { at: [0, 2.2, 0], size: [14.2, 4.4, 0.4], color: '#d4b38e', roughness: 0.9 },
        { at: [0, 1.5, 0.25], size: [2.2, 2.8, 0.18], color: '#5c3c24', roughness: 0.82 },
        { at: [0, 2.9, 0.28], size: [2.4, 0.36, 0.28], color: '#9c724d', roughness: 0.85 },
      ];
      const sideWall = [
        { at: [0, 1.8, 0], size: [0.38, 3.6, 14], color: '#ccaa84', roughness: 0.9 },
        { at: [0, 3.72, 0], size: [0.54, 0.24, 14.2], color: '#b58d67', roughness: 0.88 },
      ];
      return [
        makeProp(makeId, 'Courtyard paving & veranda', courtyardFloor, 0, 0),
        makeProp(makeId, 'Haveli main wall', backWall, 0, 7.8),
        makeProp(makeId, 'West wall', sideWall, -7.2, 0.6),
        makeProp(makeId, 'East wall', sideWall, 7.2, 0.6),
        makeProp(makeId, 'Colonnade pillar 1', HAVELI_PILLAR_PARTS, -5.4, 4.6),
        makeProp(makeId, 'Colonnade pillar 2', HAVELI_PILLAR_PARTS, -1.8, 4.6),
        makeProp(makeId, 'Colonnade pillar 3', HAVELI_PILLAR_PARTS, 1.8, 4.6),
        makeProp(makeId, 'Colonnade pillar 4', HAVELI_PILLAR_PARTS, 5.4, 4.6),
        makeProp(makeId, 'Courtyard banyan tree', COURTYARD_TREE_PARTS, -2.6, -1.4),
        makeProp(makeId, 'Hanging lantern 1', HANGING_LANTERN_PARTS, -3.6, 4.4),
        makeProp(makeId, 'Hanging lantern 2', HANGING_LANTERN_PARTS, 0, 4.4),
        makeProp(makeId, 'Hanging lantern 3', HANGING_LANTERN_PARTS, 3.6, 4.4),
      ];
    },
  }),

  Object.freeze({
    id: 'rooftop-chase',
    name: 'Rooftop Chase',
    category: 'Action',
    tagline: 'Parapet walls, stairwell bulkhead, water tank & AC units',
    setting: 'exterior',
    lighting: 'moonlight',
    stage: Object.freeze({ width: 26, depth: 26, spacing: 1, grid: true, snap: 0.1 }),
    defaultCamera: Object.freeze({ name: 'Rooftop Action', position: [-9.2, 3.1, 8.8], target: [1, 1.8, -1.5], fov: 42 }),
    previewParts: Object.freeze([
      { at: [0, 0.08, 0], size: [4.2, 0.16, 3.6], color: '#4c525c' },
      { at: [-1.1, 0.85, -0.8], size: [1.3, 1.4, 1.1], color: '#6b727d' },
      { at: [1.1, 1.2, -0.9], size: [0.95, 1.1, 0.95], color: '#8a6849', shape: 'cylinder' },
      { at: [1.1, 1.9, -0.9], size: [1.05, 0.42, 1.05], color: '#6b4f36', shape: 'cone' },
      { at: [-0.2, 0.45, 0.9], size: [0.7, 0.55, 0.42], color: '#7a828c' },
    ]),
    buildProps(makeId) {
      const roofDeck = [
        { at: [0, 0.05, 0], size: [18, 0.1, 16], color: '#454b54', roughness: 0.92 },
        { at: [0, 0.6, -8], size: [18.2, 1.1, 0.36], color: '#5c636e', roughness: 0.9 },
        { at: [0, 0.6, 8], size: [18.2, 1.1, 0.36], color: '#5c636e', roughness: 0.9 },
        { at: [-9, 0.6, 0], size: [0.36, 1.1, 16], color: '#5c636e', roughness: 0.9 },
        { at: [9, 0.6, 0], size: [0.36, 1.1, 16], color: '#5c636e', roughness: 0.9 },
      ];
      const bulkhead = [
        { at: [0, 1.5, 0], size: [3.8, 3.0, 4.4], color: '#636b78', roughness: 0.88 },
        { at: [0, 3.1, 0], size: [4.1, 0.22, 4.7], color: '#4b525e', roughness: 0.85 },
        { at: [1.92, 1.1, 0.6], size: [0.1, 2.1, 1.05], color: '#39404a', metalness: 0.45, roughness: 0.55 },
        { at: [2.04, 2.38, 0.6], size: [0.22, 0.16, 0.22], color: '#ffbe6b', shape: 'sphere', glow: true },
      ];
      const waterTank = [
        { at: [-0.75, 1.1, -0.75], size: [0.14, 2.2, 0.14], color: '#4b525c', shape: 'cylinder', metalness: 0.6, roughness: 0.5 },
        { at: [0.75, 1.1, -0.75], size: [0.14, 2.2, 0.14], color: '#4b525c', shape: 'cylinder', metalness: 0.6, roughness: 0.5 },
        { at: [-0.75, 1.1, 0.75], size: [0.14, 2.2, 0.14], color: '#4b525c', shape: 'cylinder', metalness: 0.6, roughness: 0.5 },
        { at: [0.75, 1.1, 0.75], size: [0.14, 2.2, 0.14], color: '#4b525c', shape: 'cylinder', metalness: 0.6, roughness: 0.5 },
        { at: [0, 2.25, 0], size: [2.1, 0.14, 2.1], color: '#444b54', roughness: 0.75 },
        { at: [0, 3.45, 0], size: [2.1, 2.3, 2.1], color: '#8f6b4b', shape: 'cylinder', roughness: 0.86 },
        { at: [0, 4.95, 0], size: [2.3, 0.85, 2.3], color: '#634b38', shape: 'cone', roughness: 0.82 },
      ];
      const duct = [
        { at: [0, 0.52, 0], size: [6.4, 0.55, 0.65], color: '#8b939e', metalness: 0.55, roughness: 0.48 },
        { at: [-2.4, 0.14, 0], size: [0.16, 0.28, 0.72], color: '#4e5560' },
        { at: [0, 0.14, 0], size: [0.16, 0.28, 0.72], color: '#4e5560' },
        { at: [2.4, 0.14, 0], size: [0.16, 0.28, 0.72], color: '#4e5560' },
      ];
      const skyline = [
        { at: [-10, 4.5, 0], size: [4.2, 12, 4.2], color: '#1b2434', roughness: 0.9 },
        { at: [-3.5, 6.0, -2], size: [4.8, 15, 4.4], color: '#202b3d', roughness: 0.9 },
        { at: [4.5, 5.2, -1], size: [5.0, 13.5, 4.8], color: '#182130', roughness: 0.9 },
        { at: [11, 3.8, 1], size: [4.0, 10.5, 4.0], color: '#222e42', roughness: 0.9 },
      ];
      return [
        makeProp(makeId, 'Rooftop slab & parapets', roofDeck, 0, 0),
        makeProp(makeId, 'Stairwell bulkhead', bulkhead, -5.2, 3.2),
        makeProp(makeId, 'Water tank tower', waterTank, 5.4, 4.4),
        makeProp(makeId, 'Ventilation duct', duct, -0.4, 5.8),
        makeProp(makeId, 'AC unit 1', AC_UNIT_PARTS, 4.6, -2.5),
        makeProp(makeId, 'AC unit 2', AC_UNIT_PARTS, 6.2, -2.5),
        makeProp(makeId, 'AC unit 3', AC_UNIT_PARTS, -3.5, -5.2, { rotation: [0, 90, 0] }),
        makeProp(makeId, 'Skyline backdrop', skyline, 0, 14.5, { elevation: -3 }),
      ];
    },
  }),

  Object.freeze({
    id: 'midnight-platform',
    name: 'Midnight Train Platform',
    category: 'Exterior',
    tagline: 'Canopy columns, benches, lamps, rail tracks & signal post',
    setting: 'exterior',
    lighting: 'dusk',
    stage: Object.freeze({ width: 28, depth: 20, spacing: 1, grid: true, snap: 0.1 }),
    defaultCamera: Object.freeze({ name: 'Platform Perspective', position: [-9.8, 2.2, 5.8], target: [2.5, 1.7, -1.2], fov: 42 }),
    defaultCrowds: Object.freeze([
      Object.freeze({
        id: 'platform-commuters',
        name: 'Platform commuters',
        kind: 'walkers',
        points: Object.freeze([[-9.5, 0.7, 1.8], [9.5, 0.7, 1.8]]),
        count: 6,
        width: 1.8,
        speed: 1.45,
        loop: 'pingpong',
        seed: 521,
        palette: 'commuters',
      }),
    ]),
    previewParts: Object.freeze([
      { at: [0, 0.18, 0.4], size: [4.2, 0.36, 1.8], color: '#6b727d' },
      { at: [-1.2, 1.25, 0.4], size: [0.16, 1.8, 0.16], color: '#3e4856', shape: 'cylinder' },
      { at: [1.2, 1.25, 0.4], size: [0.16, 1.8, 0.16], color: '#3e4856', shape: 'cylinder' },
      { at: [0, 2.15, 0.4], size: [4.0, 0.14, 1.6], color: '#4c5666' },
      { at: [0, 0.08, -1.1], size: [4.2, 0.08, 0.12], color: '#8f98a6' },
      { at: [1.6, 1.2, -1.3], size: [0.12, 2.2, 0.12], color: '#3a424d', shape: 'cylinder' },
      { at: [1.6, 2.0, -1.2], size: [0.22, 0.22, 0.22], color: '#ef4444', shape: 'sphere', glow: true },
    ]),
    buildProps(makeId) {
      const platform = [
        { at: [0, 0.35, 0], size: [22, 0.7, 5.4], color: '#68707a', roughness: 0.88 },
        { at: [0, 0.71, -2.5], size: [22, 0.03, 0.26], color: '#d9b23b', roughness: 0.75 },
        { at: [0, 4.1, 0.2], size: [20, 0.22, 4.8], color: '#414a57', rotation: [4, 0, 0], roughness: 0.72, metalness: 0.35 },
      ];
      const tracks = [
        { at: [0, 0.04, 0], size: [24, 0.08, 3.2], color: '#33363b', roughness: 0.95 },
        { at: [0, 0.13, -0.72], size: [24, 0.1, 0.1], color: '#8d95a1', metalness: 0.7, roughness: 0.38 },
        { at: [0, 0.13, 0.72], size: [24, 0.1, 0.1], color: '#8d95a1', metalness: 0.7, roughness: 0.38 },
      ];
      const canopyPillar = [
        { at: [0, 0.2, 0], size: [0.42, 0.4, 0.42], color: '#454e5c', shape: 'cylinder', metalness: 0.4, roughness: 0.6 },
        { at: [0, 1.8, 0], size: [0.22, 3.3, 0.22], color: '#3c4552', shape: 'cylinder', metalness: 0.55, roughness: 0.5 },
        { at: [0, 3.35, 0], size: [0.46, 0.18, 0.46], color: '#535e6e', shape: 'torus', rotation: [90, 0, 0], metalness: 0.5, roughness: 0.5 },
      ];
      const signalPost = [
        { at: [0, 2.3, 0], size: [0.18, 4.6, 0.18], color: '#3a414c', shape: 'cylinder', metalness: 0.6, roughness: 0.5 },
        { at: [0, 4.0, 0.14], size: [0.44, 1.05, 0.28], color: '#262b33', roughness: 0.65 },
        { at: [0, 4.24, 0.29], size: [0.22, 0.22, 0.14], color: '#ef4444', shape: 'sphere', glow: true },
        { at: [0, 3.82, 0.29], size: [0.22, 0.22, 0.14], color: '#f59e0b', shape: 'sphere', glow: true },
      ];
      return [
        makeProp(makeId, 'Train platform & canopy', platform, 0, -2.6),
        makeProp(makeId, 'Railway track bed', tracks, 0, 2.2),
        makeProp(makeId, 'Canopy column 1', canopyPillar, -7.5, -2.6, { elevation: 0.7 }),
        makeProp(makeId, 'Canopy column 2', canopyPillar, -2.5, -2.6, { elevation: 0.7 }),
        makeProp(makeId, 'Canopy column 3', canopyPillar, 2.5, -2.6, { elevation: 0.7 }),
        makeProp(makeId, 'Canopy column 4', canopyPillar, 7.5, -2.6, { elevation: 0.7 }),
        makeProp(makeId, 'Platform bench 1', PLATFORM_BENCH_PARTS, -5, -3.4, { elevation: 0.7 }),
        makeProp(makeId, 'Platform bench 2', PLATFORM_BENCH_PARTS, 0, -3.4, { elevation: 0.7 }),
        makeProp(makeId, 'Platform bench 3', PLATFORM_BENCH_PARTS, 5, -3.4, { elevation: 0.7 }),
        makeProp(makeId, 'Platform lamp 1', STREETLAMP_PARTS, -6, -0.4, { elevation: 0.7 }),
        makeProp(makeId, 'Platform lamp 2', STREETLAMP_PARTS, 0, -0.4, { elevation: 0.7 }),
        makeProp(makeId, 'Platform lamp 3', STREETLAMP_PARTS, 6, -0.4, { elevation: 0.7 }),
        makeProp(makeId, 'Rail signal post', signalPost, 8.8, 3.8),
      ];
    },
  }),

  Object.freeze({
    id: 'cafe-diner',
    name: 'Café / Diner Interior',
    category: 'Interior',
    tagline: 'Counter bar, round café tables, window wall & pendant lamps',
    setting: 'interior',
    lighting: 'golden',
    stage: Object.freeze({ width: 16, depth: 14, spacing: 1, grid: true, snap: 0.1 }),
    defaultCamera: Object.freeze({ name: 'Café Seating', position: [5.8, 2.1, 5.4], target: [-0.8, 1.2, -1.6], fov: 44 }),
    previewParts: Object.freeze([
      { at: [0, 0.05, 0], size: [3.8, 0.1, 3.2], color: '#5c4b3c' },
      { at: [0, 0.55, -1.0], size: [2.8, 0.95, 0.65], color: '#7d5638' },
      { at: [-0.9, 0.42, 0.6], size: [0.78, 0.08, 0.78], color: '#b8885c', shape: 'cylinder' },
      { at: [0.9, 0.42, 0.6], size: [0.78, 0.08, 0.78], color: '#b8885c', shape: 'cylinder' },
      { at: [-0.6, 1.9, -0.9], size: [0.3, 0.25, 0.3], color: '#ffcf86', shape: 'cone', glow: true },
      { at: [0.6, 1.9, -0.9], size: [0.3, 0.25, 0.3], color: '#ffcf86', shape: 'cone', glow: true },
    ]),
    buildProps(makeId) {
      const counter = [
        { at: [0, 0.52, 0], size: [6.4, 1.04, 0.92], color: '#6b472d', roughness: 0.78 },
        { at: [0, 1.07, 0.05], size: [6.6, 0.08, 1.06], color: '#d4c3ad', roughness: 0.45 },
        { at: [-1.8, 1.38, -0.05], size: [0.72, 0.56, 0.52], color: '#9ca3af', metalness: 0.7, roughness: 0.3 },
        { at: [1.5, 1.32, 0], size: [1.1, 0.44, 0.55], color: '#cfe0eb', opacity: 0.45, roughness: 0.15 },
      ];
      const windowWall = [
        { at: [0, 0.52, 0], size: [0.24, 1.04, 10.5], color: '#5e493a', roughness: 0.86 },
        { at: [0, 3.1, 0], size: [0.24, 0.7, 10.5], color: '#5e493a', roughness: 0.86 },
        { at: [0, 1.9, -3.5], size: [0.26, 1.9, 0.2], color: '#45352a' },
        { at: [0, 1.9, 0], size: [0.26, 1.9, 0.2], color: '#45352a' },
        { at: [0, 1.9, 3.5], size: [0.26, 1.9, 0.2], color: '#45352a' },
        { at: [0, 1.9, 0], size: [0.06, 1.8, 10.2], color: '#9ec5e6', opacity: 0.28, roughness: 0.1 },
      ];
      const pendant = [
        { at: [0, 3.25, 0], size: [0.04, 1.1, 0.04], color: '#2b2d33', shape: 'cylinder' },
        { at: [0, 2.66, 0], size: [0.46, 0.28, 0.46], color: '#2e333c', shape: 'cone', metalness: 0.5, roughness: 0.4 },
        { at: [0, 2.52, 0], size: [0.2, 0.2, 0.2], color: '#ffd58a', shape: 'sphere', glow: true },
      ];
      return [
        makeProp(makeId, 'Espresso counter bar', counter, 0, 4.4),
        makeProp(makeId, 'Café window wall', windowWall, -6.2, 0),
        makeProp(makeId, 'Café table 1', CAFE_TABLE_SET_PARTS, -2.6, 0.4),
        makeProp(makeId, 'Café table 2', CAFE_TABLE_SET_PARTS, 2.4, 0.4),
        makeProp(makeId, 'Café table 3', CAFE_TABLE_SET_PARTS, -2.6, -3.2),
        makeProp(makeId, 'Café table 4', CAFE_TABLE_SET_PARTS, 2.4, -3.2),
        makeProp(makeId, 'Pendant lamp 1', pendant, -2.2, 4.2),
        makeProp(makeId, 'Pendant lamp 2', pendant, 0, 4.2),
        makeProp(makeId, 'Pendant lamp 3', pendant, 2.2, 4.2),
        makeProp(makeId, 'Corner plant', POTTED_PLANT_PARTS, -5.1, 4.6),
      ];
    },
  }),

  Object.freeze({
    id: 'forest-trail',
    name: 'Forest Trail',
    category: 'Nature',
    tagline: 'Pine & canopy trees (wind-ready), boulders & winding path',
    setting: 'exterior',
    lighting: '',
    stage: Object.freeze({ width: 28, depth: 28, spacing: 1, grid: true, snap: 0.1 }),
    defaultCamera: Object.freeze({ name: 'Trail Clearing', position: [0.8, 2.0, 11.2], target: [0, 1.8, -3], fov: 44 }),
    previewParts: Object.freeze([
      { at: [0, 0.04, 0], size: [4.0, 0.08, 4.0], color: '#45593b' },
      { at: [-1.1, 0.5, -0.7], size: [0.22, 0.9, 0.22], color: '#5c402c', shape: 'cylinder' },
      { at: [-1.1, 1.35, -0.7], size: [1.1, 1.35, 1.1], color: '#2b5236', shape: 'cone' },
      { at: [1.1, 0.55, -0.5], size: [0.24, 1.0, 0.24], color: '#614632', shape: 'cylinder' },
      { at: [1.1, 1.35, -0.5], size: [1.25, 0.95, 1.2], color: '#3b6b3e', shape: 'sphere' },
      { at: [0.5, 0.25, 1.0], size: [0.75, 0.45, 0.65], color: '#6b7075', shape: 'sphere' },
    ]),
    buildProps(makeId) {
      const trailPath = [
        { at: [0, 0.03, 7], size: [2.6, 0.06, 6], color: '#7a6349', roughness: 0.96 },
        { at: [0.4, 0.03, 1], size: [2.5, 0.06, 6.4], color: '#7a6349', rotation: [0, -8, 0], roughness: 0.96 },
        { at: [-0.3, 0.03, -5.2], size: [2.5, 0.06, 6.4], color: '#7a6349', rotation: [0, 10, 0], roughness: 0.96 },
      ];
      const fallenLog = [
        { at: [0, 0.24, 0], size: [0.46, 3.2, 0.46], color: '#593e2b', shape: 'cylinder', rotation: [0, 18, 86], roughness: 0.95 },
      ];
      return [
        makeProp(makeId, 'Forest dirt path', trailPath, 0, 0),
        makeProp(makeId, 'Pine tree 1', PINE_TREE_PARTS, -4.6, -6.5),
        makeProp(makeId, 'Pine tree 2', PINE_TREE_PARTS, -6.4, -1.8, { scale: [1.15, 1.2, 1.15] }),
        makeProp(makeId, 'Pine tree 3', PINE_TREE_PARTS, -4.4, 4.6),
        makeProp(makeId, 'Pine tree 4', PINE_TREE_PARTS, 4.8, -5.8, { scale: [0.95, 1.1, 0.95] }),
        makeProp(makeId, 'Pine tree 5', PINE_TREE_PARTS, 6.8, 0.8),
        makeProp(makeId, 'Pine tree 6', PINE_TREE_PARTS, 4.5, 6.8, { scale: [1.1, 1.15, 1.1] }),
        makeProp(makeId, 'Canopy tree 1', COURTYARD_TREE_PARTS, -7.8, 5.2),
        makeProp(makeId, 'Canopy tree 2', COURTYARD_TREE_PARTS, 7.6, -4.2, { rotation: [0, 65, 0] }),
        makeProp(makeId, 'Canopy tree 3', COURTYARD_TREE_PARTS, -0.8, 9.6, { rotation: [0, 130, 0] }),
        makeProp(makeId, 'Moss boulder 1', BOULDER_PARTS, 3.2, -1.8),
        makeProp(makeId, 'Moss boulder 2', BOULDER_PARTS, -3.4, 1.6, { rotation: [0, 110, 0] }),
        makeProp(makeId, 'Moss boulder 3', BOULDER_PARTS, 2.8, 4.4, { scale: [0.85, 0.85, 0.85] }),
        makeProp(makeId, 'Fallen log', fallenLog, -3.6, -3.8),
      ];
    },
  }),

  Object.freeze({
    id: 'modern-living-room',
    name: 'Modern Living Room',
    category: 'Interior',
    tagline: 'Sofa, coffee table, bookshelf, floor lamp & window wall',
    setting: 'interior',
    lighting: 'studio-rim',
    stage: Object.freeze({ width: 14, depth: 12, spacing: 1, grid: true, snap: 0.1 }),
    defaultCamera: Object.freeze({ name: 'Living Room Wide', position: [4.8, 2.0, 5.4], target: [-0.4, 1.1, -1.2], fov: 45 }),
    previewParts: Object.freeze([
      { at: [0, 0.04, 0], size: [3.6, 0.08, 3.0], color: '#5c554c' },
      { at: [0, 0.42, -0.75], size: [2.1, 0.68, 0.78], color: '#4b637a' },
      { at: [0, 0.25, 0.35], size: [1.2, 0.3, 0.65], color: '#9c734e' },
      { at: [1.3, 0.9, -0.7], size: [0.1, 1.7, 0.1], color: '#3b424c', shape: 'cylinder' },
      { at: [1.3, 1.72, -0.7], size: [0.42, 0.34, 0.42], color: '#ffe0a3', shape: 'cone', glow: true },
    ]),
    buildProps(makeId) {
      const sofa = [
        { at: [0, 0.24, 0], size: [2.6, 0.48, 0.96], color: '#475f78', roughness: 0.92 },
        { at: [0, 0.68, -0.38], size: [2.6, 0.56, 0.22], color: '#3d5269', roughness: 0.92 },
        { at: [-1.22, 0.48, 0], size: [0.22, 0.48, 0.96], color: '#3d5269', roughness: 0.92 },
        { at: [1.22, 0.48, 0], size: [0.22, 0.48, 0.96], color: '#3d5269', roughness: 0.92 },
      ];
      const coffeeTable = [
        { at: [-0.55, 0.2, -0.28], size: [0.07, 0.4, 0.07], color: '#353a42', shape: 'cylinder', metalness: 0.5, roughness: 0.45 },
        { at: [0.55, 0.2, -0.28], size: [0.07, 0.4, 0.07], color: '#353a42', shape: 'cylinder', metalness: 0.5, roughness: 0.45 },
        { at: [-0.55, 0.2, 0.28], size: [0.07, 0.4, 0.07], color: '#353a42', shape: 'cylinder', metalness: 0.5, roughness: 0.45 },
        { at: [0.55, 0.2, 0.28], size: [0.07, 0.4, 0.07], color: '#353a42', shape: 'cylinder', metalness: 0.5, roughness: 0.45 },
        { at: [0, 0.43, 0], size: [1.4, 0.07, 0.76], color: '#a87c54', roughness: 0.65 },
      ];
      const bookshelf = [
        { at: [0, 1.15, 0], size: [1.9, 2.3, 0.42], color: '#6b4c35', roughness: 0.82 },
        { at: [-0.45, 0.52, 0.06], size: [0.65, 0.34, 0.28], color: '#8f473d' },
        { at: [0.38, 1.05, 0.06], size: [0.75, 0.36, 0.28], color: '#466885' },
        { at: [-0.25, 1.58, 0.06], size: [0.85, 0.34, 0.28], color: '#647d57' },
      ];
      const floorLamp = [
        { at: [0, 0.04, 0], size: [0.42, 0.08, 0.42], color: '#323740', shape: 'cylinder', metalness: 0.65, roughness: 0.4 },
        { at: [0, 0.92, 0], size: [0.06, 1.74, 0.06], color: '#3a404a', shape: 'cylinder', metalness: 0.65, roughness: 0.4 },
        { at: [0, 1.82, 0], size: [0.52, 0.38, 0.52], color: '#ffe1a6', shape: 'cone', glow: true, roughness: 0.3 },
      ];
      const rug = [
        { at: [0, 0.015, 0], size: [4.2, 0.03, 3.0], color: '#87796a', roughness: 0.96 },
      ];
      return [
        makeProp(makeId, 'Living room rug', rug, 0, -0.2),
        makeProp(makeId, 'Sofa', sofa, 0, 1.6),
        makeProp(makeId, 'Coffee table', coffeeTable, 0, -0.4),
        makeProp(makeId, 'Bookshelf', bookshelf, -4.4, 2.8, { rotation: [0, 90, 0] }),
        makeProp(makeId, 'Floor lamp', floorLamp, 2.2, 1.8),
        makeProp(makeId, 'Potted plant 1', POTTED_PLANT_PARTS, -2.5, 2.1),
        makeProp(makeId, 'Potted plant 2', POTTED_PLANT_PARTS, 3.8, -2.2),
      ];
    },
  }),

  Object.freeze({
    id: 'street-bazaar',
    name: 'Street Market / Bazaar',
    category: 'Exterior',
    tagline: 'Canopy market stalls, spice baskets, crates & warm lights',
    setting: 'exterior',
    lighting: 'golden',
    stage: Object.freeze({ width: 26, depth: 20, spacing: 1, grid: true, snap: 0.1 }),
    defaultCamera: Object.freeze({ name: 'Bazaar Walkway', position: [0.4, 2.1, 9.8], target: [0, 1.7, -3.5], fov: 44 }),
    defaultCrowds: Object.freeze([
      Object.freeze({
        id: 'bazaar-walkers-a',
        name: 'Bazaar shoppers',
        kind: 'walkers',
        points: Object.freeze([[-0.95, 0.06, -8.2], [-0.95, 0.06, 7.6]]),
        count: 5,
        width: 1.3,
        speed: 1.25,
        loop: 'wrap',
        seed: 631,
        palette: 'market',
      }),
      Object.freeze({
        id: 'bazaar-walkers-b',
        name: 'Bazaar oncoming',
        kind: 'walkers',
        points: Object.freeze([[0.95, 0.06, 7.6], [0.95, 0.06, -8.2]]),
        count: 4,
        width: 1.3,
        speed: 1.2,
        loop: 'wrap',
        seed: 733,
        palette: 'market',
      }),
    ]),
    previewParts: Object.freeze([
      { at: [0, 0.04, 0], size: [3.8, 0.08, 4.0], color: '#786b5c' },
      { at: [-1.1, 0.85, -0.5], size: [1.1, 0.14, 2.6], color: '#c44935', rotation: [0, 0, -14] },
      { at: [1.1, 0.85, -0.5], size: [1.1, 0.14, 2.6], color: '#d48d3b', rotation: [0, 0, 14] },
      { at: [-1.1, 0.35, -0.5], size: [0.9, 0.55, 2.2], color: '#8f6944' },
      { at: [1.1, 0.35, -0.5], size: [0.9, 0.55, 2.2], color: '#8f6944' },
      { at: [0, 1.55, 0], size: [0.22, 0.22, 0.22], color: '#ffd08a', shape: 'sphere', glow: true },
    ]),
    buildProps(makeId) {
      const walkway = [
        { at: [0, 0.03, 0], size: [5.4, 0.06, 20], color: '#8a7c6b', roughness: 0.94 },
      ];
      return [
        makeProp(makeId, 'Bazaar stone walkway', walkway, 0, 0),
        makeProp(makeId, 'Market stall L1', MARKET_STALL_PARTS, -3.8, -5.2, { rotation: [0, 90, 0] }),
        makeProp(makeId, 'Market stall L2', MARKET_STALL_PARTS, -3.8, -1.2, { rotation: [0, 90, 0] }),
        makeProp(makeId, 'Market stall L3', MARKET_STALL_PARTS, -3.8, 2.8, { rotation: [0, 90, 0] }),
        makeProp(makeId, 'Market stall R1', MARKET_STALL_PARTS, 3.8, -5.2, { rotation: [0, -90, 0] }),
        makeProp(makeId, 'Market stall R2', MARKET_STALL_PARTS, 3.8, -1.2, { rotation: [0, -90, 0] }),
        makeProp(makeId, 'Market stall R3', MARKET_STALL_PARTS, 3.8, 2.8, { rotation: [0, -90, 0] }),
        makeProp(makeId, 'Bazaar lantern 1', HANGING_LANTERN_PARTS, 0, -4.5),
        makeProp(makeId, 'Bazaar lantern 2', HANGING_LANTERN_PARTS, 0, 0),
        makeProp(makeId, 'Bazaar lantern 3', HANGING_LANTERN_PARTS, 0, 4.5),
        makeProp(makeId, 'Cargo crates 1', CRATE_CLUSTER_PARTS, -2.5, 6.4),
        makeProp(makeId, 'Cargo crates 2', CRATE_CLUSTER_PARTS, 2.6, 6.2, { rotation: [0, 90, 0] }),
      ];
    },
  }),

  Object.freeze({
    id: 'night-bridge',
    name: 'Night Bridge / Overpass',
    category: 'Action',
    tagline: 'Road deck, suspension pylons, guardrails & streetlamps',
    setting: 'exterior',
    lighting: 'moonlight',
    stage: Object.freeze({ width: 32, depth: 18, spacing: 1, grid: true, snap: 0.1 }),
    defaultCamera: Object.freeze({ name: 'Bridge Approach', position: [1.4, 2.3, 12.2], target: [0, 2.2, -5], fov: 44 }),
    defaultCrowds: Object.freeze([
      Object.freeze({
        id: 'bridge-traffic-in',
        name: 'Bridge traffic lane 1',
        kind: 'drivers',
        points: Object.freeze([[-2.1, 0.24, -12.5], [-2.1, 0.24, 12.5]]),
        count: 3,
        width: 0.8,
        speed: 6.2,
        loop: 'wrap',
        seed: 829,
        palette: 'evening',
        vehicle: 'mixed',
      }),
      Object.freeze({
        id: 'bridge-traffic-out',
        name: 'Bridge traffic lane 2',
        kind: 'drivers',
        points: Object.freeze([[2.1, 0.24, 12.5], [2.1, 0.24, -12.5]]),
        count: 2,
        width: 0.8,
        speed: 6.8,
        loop: 'wrap',
        seed: 911,
        palette: 'evening',
        vehicle: 'sedan',
      }),
    ]),
    previewParts: Object.freeze([
      { at: [0, 0.12, 0], size: [2.4, 0.22, 4.4], color: '#2b313c' },
      { at: [-1.05, 1.25, -0.8], size: [0.22, 2.3, 0.22], color: '#5b6470', shape: 'cylinder' },
      { at: [1.05, 1.25, -0.8], size: [0.22, 2.3, 0.22], color: '#5b6470', shape: 'cylinder' },
      { at: [0, 2.25, -0.8], size: [2.4, 0.22, 0.22], color: '#687280' },
      { at: [-0.9, 1.2, 1.0], size: [0.1, 1.5, 0.1], color: '#333b46', shape: 'cylinder' },
      { at: [-0.7, 1.85, 1.0], size: [0.2, 0.2, 0.2], color: '#ffd08a', shape: 'sphere', glow: true },
    ]),
    buildProps(makeId) {
      const deck = [
        { at: [0, 0.12, 0], size: [9.2, 0.24, 28], color: '#242933', roughness: 0.42, metalness: 0.08 },
        { at: [0, 0.25, 0], size: [0.16, 0.02, 26], color: '#d4b346', roughness: 0.7 },
        { at: [-4.4, 0.65, 0], size: [0.42, 0.9, 28], color: '#5b6370', roughness: 0.85 },
        { at: [4.4, 0.65, 0], size: [0.42, 0.9, 28], color: '#5b6370', roughness: 0.85 },
      ];
      return [
        makeProp(makeId, 'Bridge road deck & barriers', deck, 0, 0),
        makeProp(makeId, 'Bridge pylon 1', BRIDGE_PYLON_PARTS, 0, -7.5),
        makeProp(makeId, 'Bridge pylon 2', BRIDGE_PYLON_PARTS, 0, 0.5),
        makeProp(makeId, 'Bridge pylon 3', BRIDGE_PYLON_PARTS, 0, 8.5),
        makeProp(makeId, 'Bridge lamp L1', STREETLAMP_PARTS, -4.1, -9.5),
        makeProp(makeId, 'Bridge lamp L2', STREETLAMP_PARTS, -4.1, -3.5),
        makeProp(makeId, 'Bridge lamp L3', STREETLAMP_PARTS, -4.1, 3.5),
        makeProp(makeId, 'Bridge lamp R1', STREETLAMP_PARTS, 4.1, -6.5, { rotation: [0, 180, 0] }),
        makeProp(makeId, 'Bridge lamp R2', STREETLAMP_PARTS, 4.1, 0.5, { rotation: [0, 180, 0] }),
        makeProp(makeId, 'Bridge lamp R3', STREETLAMP_PARTS, 4.1, 7.5, { rotation: [0, 180, 0] }),
      ];
    },
  }),

  Object.freeze({
    id: 'stone-sanctuary',
    name: 'Stone Sanctuary Steps',
    category: 'Exterior',
    tagline: 'Tiered stone steps, carved pillars, arch & glowing stone lamps',
    setting: 'exterior',
    lighting: 'golden',
    stage: Object.freeze({ width: 26, depth: 26, spacing: 1, grid: true, snap: 0.1 }),
    defaultCamera: Object.freeze({ name: 'Sanctuary Hero', position: [0.4, 2.3, 11.4], target: [0, 2.6, -4], fov: 42 }),
    previewParts: Object.freeze([
      { at: [0, 0.15, 1.1], size: [3.2, 0.3, 0.7], color: '#9c9284' },
      { at: [0, 0.35, 0.45], size: [3.2, 0.55, 0.7], color: '#a69c8e' },
      { at: [0, 0.55, -0.45], size: [3.6, 0.9, 1.4], color: '#b0a697' },
      { at: [-1.1, 1.75, -0.6], size: [0.34, 1.7, 0.34], color: '#bfb5a6', shape: 'cylinder' },
      { at: [1.1, 1.75, -0.6], size: [0.34, 1.7, 0.34], color: '#bfb5a6', shape: 'cylinder' },
      { at: [0, 2.7, -0.6], size: [2.8, 0.38, 0.52], color: '#9c9284' },
      { at: [-1.45, 0.75, 1.0], size: [0.22, 0.24, 0.22], color: '#ffb957', shape: 'cone', glow: true },
      { at: [1.45, 0.75, 1.0], size: [0.22, 0.24, 0.22], color: '#ffb957', shape: 'cone', glow: true },
    ]),
    buildProps(makeId) {
      const stepsAndPlinth = [
        { at: [0, 0.15, 2.4], size: [9.6, 0.3, 1.2], color: '#948b7e', roughness: 0.92 },
        { at: [0, 0.3, 1.2], size: [9.6, 0.6, 1.2], color: '#9c9386', roughness: 0.92 },
        { at: [0, 0.45, 0], size: [9.6, 0.9, 1.2], color: '#a39a8d', roughness: 0.92 },
        { at: [0, 0.6, -1.2], size: [9.6, 1.2, 1.2], color: '#aba294', roughness: 0.92 },
        { at: [0, 0.75, -4.4], size: [11.2, 1.5, 5.4], color: '#b3a99b', roughness: 0.9 },
      ];
      const thresholdArch = [
        { at: [-2.4, 2.2, 0], size: [1.1, 4.4, 1.1], color: '#a69d90', roughness: 0.9 },
        { at: [2.4, 2.2, 0], size: [1.1, 4.4, 1.1], color: '#a69d90', roughness: 0.9 },
        { at: [0, 4.6, 0], size: [6.4, 0.78, 1.35], color: '#999083', roughness: 0.9 },
        { at: [0, 5.32, 0], size: [4.8, 0.7, 1.05], color: '#aba193', roughness: 0.9 },
        { at: [0, 5.98, 0], size: [2.2, 0.75, 0.85], color: '#b5ab9c', shape: 'cone', roughness: 0.88 },
      ];
      return [
        makeProp(makeId, 'Sanctuary steps & plinth', stepsAndPlinth, 0, 1.5),
        makeProp(makeId, 'Sanctuary threshold arch', thresholdArch, 0, 5.8, { elevation: 1.5 }),
        makeProp(makeId, 'Carved pillar 1', HAVELI_PILLAR_PARTS, -4.6, 4.2, { elevation: 1.5 }),
        makeProp(makeId, 'Carved pillar 2', HAVELI_PILLAR_PARTS, 4.6, 4.2, { elevation: 1.5 }),
        makeProp(makeId, 'Carved pillar 3', HAVELI_PILLAR_PARTS, -4.6, 7.2, { elevation: 1.5 }),
        makeProp(makeId, 'Carved pillar 4', HAVELI_PILLAR_PARTS, 4.6, 7.2, { elevation: 1.5 }),
        makeProp(makeId, 'Stone lamp 1', STONE_LAMP_PARTS, -5.4, -1.6),
        makeProp(makeId, 'Stone lamp 2', STONE_LAMP_PARTS, 5.4, -1.6),
        makeProp(makeId, 'Stone lamp 3', STONE_LAMP_PARTS, -5.4, 2.2, { elevation: 0.9 }),
        makeProp(makeId, 'Stone lamp 4', STONE_LAMP_PARTS, 5.4, 2.2, { elevation: 0.9 }),
        makeProp(makeId, 'Sanctuary tree L', COURTYARD_TREE_PARTS, -8.4, -2.5),
        makeProp(makeId, 'Sanctuary tree R', COURTYARD_TREE_PARTS, 8.4, -2.5, { rotation: [0, 120, 0] }),
      ];
    },
  }),
]);

export const SET_TEMPLATE_IDS = Object.freeze(SET_TEMPLATES.map((t) => t.id));

export function getSetTemplate(templateId) {
  if (typeof templateId !== 'string') return null;
  const clean = templateId.trim().toLowerCase();
  return SET_TEMPLATES.find((t) => t.id === clean) || null;
}

export function listSetTemplateSummaries() {
  return SET_TEMPLATES.map(({ id, name, category, tagline, setting, lighting, stage, defaultCrowds }) => ({
    id,
    name,
    category,
    tagline,
    setting,
    lighting: lighting || 'daylight',
    stage: { width: stage.width, depth: stage.depth },
    hasDefaultCrowds: Boolean(defaultCrowds?.length),
  }));
}
