import './scene-studio.css';
import { normalizeStage, sceneLimits } from '../electron/scene-plan.mjs';
import { useEffect, useRef, useState } from 'react';
import {
  bumpGeometryVersion,
  computeFocusBoundsKey,
  computePreviewRenderKey,
  computeRenderStyleKey,
  createRendererPair,
  createSceneDirtyState,
  diffDescriptorList,
  readWebGLRgbaFrame,
  shouldApplyRenderStyle,
  shouldRecomputeFocusBounds,
  shouldRenderShotPreview,
} from './scene-engine.mjs';
import LineIcon from './LineIcon.jsx';
import { AssemblyIsoSvg } from './StudioPropGallery.jsx';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { fileUrl } from './media-locator.mjs';
import { createActorPose } from './scene-actor-pose.mjs';
import { actorAt, poseAt, unpackActorKey } from './actor-path.mjs';
import { PUPPET_BUILD_WIDTH, PUPPET_LIMITS, PUPPET_RIG, blendPuppetPoses, puppetPoseAt, resolvePuppet } from './actor-puppet.mjs';
import { cameraAt, remapTime } from './camera-motion.mjs';
import { mmForFov } from './framing-check.mjs';
import { strideOf } from './walk-sync.mjs';
import { disposeObject3D, disposeRenderer } from './viewport-dispose.mjs';
import { resolveLightingPreset } from './studio-lighting.mjs';
import { resolveRenderStyle } from './studio-art-styles.mjs';
import { buildAssemblyInto, createCrossPropInstanceLayer, createProceduralPartsCache } from './studio-procedural-parts.mjs';
import {
  BRUSH_LIMITS,
  BRUSH_PRESETS,
  buildBrushProps,
  collectSceneFootprints,
  getBrushPreset,
  sampleLineStroke,
  sampleScatterStroke,
} from './studio-prop-brush.mjs';
import {
  WEATHER_VOLUME,
  computeWeatherFog,
  createWeatherSeeds,
  evaluateWeatherParticle,
  sampleWeatherAt,
} from './studio-weather.mjs';
import {
  CROWD_VEHICLE_PARTS,
  evaluateCrowdsAt,
} from './studio-crowds.mjs';
import {
  ORIENTATION_DIRECTIONS,
  computeArrowPan,
  computeDepthRange,
  computeFlyStep,
  computeFramePose,
  computeLookRotation,
  computeZoomScale,
  floorPlaneHeight,
  formatCameraTelemetry,
  isDirectionalMovementCode,
  layoutProjectedLabels,
  propPatchFromObject,
  shouldAutoFrameScene,
} from './viewport-controls.mjs';

function makeFloorFadeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 124);
    grad.addColorStop(0, 'rgba(255,255,255,0.94)');
    grad.addColorStop(0.58, 'rgba(255,255,255,0.68)');
    grad.addColorStop(0.84, 'rgba(255,255,255,0.18)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function makeContactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(6, 10, 16, 0.92)');
    grad.addColorStop(0.55, 'rgba(6, 10, 16, 0.55)');
    grad.addColorStop(0.84, 'rgba(6, 10, 16, 0.14)');
    grad.addColorStop(1, 'rgba(6, 10, 16, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function makeToonGradient(steps = 3) {
  const count = Math.max(2, Math.min(8, Math.round(steps)));
  const data = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const shade = Math.round(((i + 0.5) / count) * 255);
    data[i * 4] = shade;
    data[i * 4 + 1] = shade;
    data[i * 4 + 2] = shade;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, count, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// Unified 12-part articulated blocking puppet driven by src/actor-puppet.mjs (exact parity with blender_scene.py).
function makeBlockingActor(root) {
  const rig = new THREE.Group();
  root.add(rig);

  const shirtMat = new THREE.MeshStandardMaterial({ color: '#3b6ea5', roughness: 0.78 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: '#252d39', roughness: 0.85 });
  const skinMat = new THREE.MeshStandardMaterial({ color: '#c88e71', roughness: 0.72 });
  const hairMat = new THREE.MeshStandardMaterial({ color: '#26201c', roughness: 0.85 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: '#222428', roughness: 0.82 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#17191d', roughness: 0.4 });

  const joint = (parent, x = 0, y = 0, z = 0) => {
    const g = new THREE.Group();
    g.rotation.order = 'YXZ';
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  };
  const part = (parent, geo, mat, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  const R = PUPPET_RIG;
  const hips = joint(rig, 0, R.hipHeight, 0);
  const pelvis = part(hips, new THREE.BoxGeometry(R.torsoWidth * 0.88, 0.14, R.torsoDepth * 0.94), pantsMat, 0, 0.01, 0);

  const torso = joint(hips, 0, 0, 0);
  const chest = part(torso, new THREE.BoxGeometry(R.torsoWidth, R.torsoHeight, R.torsoDepth), shirtMat, 0, R.torsoHeight / 2 + 0.02, 0);
  part(torso, new THREE.CylinderGeometry(0.052, 0.058, 0.08, 10), skinMat, 0, R.neckY, 0);
  const leftShoulderCap = part(torso, new THREE.SphereGeometry(0.064, 10, 8), shirtMat, R.torsoWidth / 2 + 0.015, R.shoulderY, 0);
  const rightShoulderCap = part(torso, new THREE.SphereGeometry(0.064, 10, 8), shirtMat, -(R.torsoWidth / 2 + 0.015), R.shoulderY, 0);

  const head = joint(torso, 0, R.neckY, 0);
  const headCenterY = R.headRadius * 1.12 + 0.015;
  const headMesh = part(head, new THREE.SphereGeometry(R.headRadius, 16, 12), skinMat, 0, headCenterY, 0);
  headMesh.scale.set(0.94, 1.12, 1.0);
  const hairMesh = part(head, new THREE.SphereGeometry(R.headRadius * 1.045, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat, 0, headCenterY + 0.012, -0.008);
  hairMesh.scale.set(0.96, 1.12, 1.02);
  // Distinct eye & nose markers on +Z face so facing direction is unambiguous from any angle.
  part(head, new THREE.SphereGeometry(0.016, 8, 8), eyeMat, 0.038, headCenterY + 0.016, R.headRadius * 0.92);
  part(head, new THREE.SphereGeometry(0.016, 8, 8), eyeMat, -0.038, headCenterY + 0.016, R.headRadius * 0.92);
  part(head, new THREE.BoxGeometry(0.02, 0.032, 0.024), skinMat, 0, headCenterY - 0.008, R.headRadius * 0.97);

  const limbMeshes = [];
  const makeArm = (side) => {
    const upper = joint(torso, side * (R.torsoWidth / 2 + R.shoulderOutset), R.shoulderY, 0);
    const upperMesh = part(upper, new THREE.CylinderGeometry(0.052, 0.044, R.upperArmLength, 10), shirtMat, 0, -R.upperArmLength / 2, 0);
    const elbowMesh = part(upper, new THREE.SphereGeometry(0.042, 8, 8), shirtMat, 0, -R.upperArmLength, 0);
    const fore = joint(upper, 0, -R.upperArmLength, 0);
    const foreLen = R.foreArmLength * 0.78;
    const foreMesh = part(fore, new THREE.CylinderGeometry(0.040, 0.032, foreLen, 10), skinMat, 0, -foreLen / 2, 0);
    const handMesh = part(fore, new THREE.SphereGeometry(0.042, 8, 8), skinMat, 0, -R.foreArmLength + 0.032, 0);
    limbMeshes.push(upperMesh, elbowMesh, foreMesh, handMesh);
    return { upper, fore };
  };
  const leftArmRig = makeArm(1);
  const rightArmRig = makeArm(-1);

  const makeLeg = (side) => {
    const thigh = joint(hips, side * R.hipHalfSpan, 0, 0);
    const thighMesh = part(thigh, new THREE.CylinderGeometry(0.072, 0.058, R.thighLength, 10), pantsMat, 0, -R.thighLength / 2, 0);
    const kneeMesh = part(thigh, new THREE.SphereGeometry(0.056, 8, 8), pantsMat, 0, -R.thighLength, 0);
    const shin = joint(thigh, 0, -R.thighLength, 0);
    const shinTube = R.shinLength - 0.075;
    const shinMesh = part(shin, new THREE.CylinderGeometry(0.054, 0.042, shinTube, 10), pantsMat, 0, -shinTube / 2, 0);
    const shoeMesh = part(shin, new THREE.BoxGeometry(0.108, 0.075, 0.215), shoeMat, 0, -R.shinLength + 0.0375, 0.045);
    limbMeshes.push(thighMesh, kneeMesh, shinMesh, shoeMesh);
    return { thigh, shin };
  };
  const leftLegRig = makeLeg(1);
  const rightLegRig = makeLeg(-1);

  let configKey = '';
  const applyConfig = (puppet) => {
    const nextKey = `${puppet.height}:${puppet.build}:${puppet.shirt}:${puppet.pants}:${puppet.skin}:${puppet.hair}`;
    if (nextKey === configKey) return;
    configKey = nextKey;
    const scale = puppet.height / R.referenceHeight;
    const bw = PUPPET_BUILD_WIDTH[puppet.build] ?? 1.0;
    const limbScale = 0.85 + 0.15 * bw;
    rig.scale.setScalar(scale);
    chest.scale.set(bw, 1, 0.92 + 0.08 * bw);
    pelvis.scale.set(bw, 1, 0.94 + 0.06 * bw);
    const shoulderX = R.torsoWidth * bw * 0.5 + R.shoulderOutset;
    const capX = R.torsoWidth * bw * 0.5 + 0.015;
    const hipX = R.hipHalfSpan * bw;
    leftShoulderCap.position.x = capX;
    rightShoulderCap.position.x = -capX;
    leftArmRig.upper.position.x = shoulderX;
    rightArmRig.upper.position.x = -shoulderX;
    leftLegRig.thigh.position.x = hipX;
    rightLegRig.thigh.position.x = -hipX;
    for (const mesh of limbMeshes) mesh.scale.set(limbScale, 1, limbScale);
    shirtMat.color.set(puppet.shirt);
    pantsMat.color.set(puppet.pants);
    skinMat.color.set(puppet.skin);
    hairMat.color.set(puppet.hair);
  };

  const applyPose = (pose) => {
    hips.position.y = R.hipHeight + pose.hipY;
    hips.rotation.set(pose.hipPitch, pose.hipYaw, 0);
    torso.rotation.set(pose.torsoPitch, pose.torsoYaw, 0);
    head.rotation.set(pose.headPitch, pose.headYaw, 0);
    leftArmRig.upper.rotation.set(pose.leftArm[0], 0, pose.leftArm[1]);
    leftArmRig.fore.rotation.set(pose.leftForeArm, 0, 0);
    rightArmRig.upper.rotation.set(pose.rightArm[0], 0, pose.rightArm[1]);
    rightArmRig.fore.rotation.set(pose.rightForeArm, 0, 0);
    leftLegRig.thigh.rotation.set(pose.leftThigh, 0, 0);
    leftLegRig.shin.rotation.set(pose.leftShin, 0, 0);
    rightLegRig.thigh.rotation.set(pose.rightThigh, 0, 0);
    rightLegRig.shin.rotation.set(pose.rightShin, 0, 0);
  };

  return { applyConfig, applyPose };
}

// Subtle world-space line segments along the anchored edge of a hinged prop (editor overlay only).
function pushHingeMarker(out, root, edge = 'far') {
  const bounds = root.userData.localBounds || { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };
  const [minX, minY, minZ] = bounds.min;
  const [maxX, maxY, maxZ] = bounds.max;
  const y = maxY + 0.03;
  const tickY = Math.max(minY, maxY - Math.min(0.22, Math.max(0.08, (maxY - minY) * 0.25)));
  const spanX = Math.max(0.08, maxX - minX);
  const spanZ = Math.max(0.08, maxZ - minZ);
  const inX = Math.min(0.24, spanX * 0.2);
  const inZ = Math.min(0.24, spanZ * 0.2);
  let a; let b; let tickA; let tickB;
  if (edge === 'near') {
    a = [minX, y, maxZ]; b = [maxX, y, maxZ];
    tickA = [minX, y, maxZ - inZ]; tickB = [maxX, y, maxZ - inZ];
  } else if (edge === 'left') {
    a = [minX, y, minZ]; b = [minX, y, maxZ];
    tickA = [minX + inX, y, minZ]; tickB = [minX + inX, y, maxZ];
  } else if (edge === 'right') {
    a = [maxX, y, minZ]; b = [maxX, y, maxZ];
    tickA = [maxX - inX, y, minZ]; tickB = [maxX - inX, y, maxZ];
  } else {
    a = [minX, y, minZ]; b = [maxX, y, minZ];
    tickA = [minX, y, minZ + inZ]; tickB = [maxX, y, minZ + inZ];
  }
  const v = new THREE.Vector3();
  const addSeg = (p, q) => {
    v.set(p[0], p[1], p[2]).applyMatrix4(root.matrixWorld);
    out.push(v.x, v.y, v.z);
    v.set(q[0], q[1], q[2]).applyMatrix4(root.matrixWorld);
    out.push(v.x, v.y, v.z);
  };
  addSeg(a, b);
  addSeg(a, tickA);
  addSeg(b, tickB);
  addSeg(a, [a[0], tickY, a[2]]);
  addSeg(b, [b[0], tickY, b[2]]);
}

const roundCameraVec = (arr) => arr.map((n) => Math.round(n * 1000) / 1000);

const DEPTH_VERT_SHADER = `
  varying float vViewZ;
  #include <common>
  #include <skinning_pars_vertex>
  void main() {
    #include <skinbase_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
    vViewZ = -mvPosition.z;
  }
`;

const DEPTH_FRAG_SHADER = `
  uniform float uNear;
  uniform float uFar;
  varying float vViewZ;
  void main() {
    float z = max(vViewZ, 0.001);
    float invNear = 1.0 / uNear;
    float invFar = 1.0 / uFar;
    float lin = clamp((1.0 / z - invFar) / (invNear - invFar), 0.0, 1.0);
    float srgb = lin <= 0.0031308 ? lin * 12.92 : 1.055 * pow(lin, 1.0 / 2.4) - 0.055;
    gl_FragColor = vec4(srgb, srgb, srgb, 1.0);
  }
`;

export default function SceneViewport3D({
  captureCamera,
  focusSelectedRef,
  plan,
  viewKey,
  editorViews,
  selected,
  selectedActor,
  onSelect,
  onSelectActor,
  onPlace,
  onTransformProp,
  onTransformActor,
  onPathChange,
  onCaptureCamera,
  onUpdateCamera,
  onDeleteProp,
  onToggleHideProp,
  onCommitBrushBatch,
  disabled,
  isPlaying = false,
  shot,
  shotIndex = 0,
  progress = 0,
  seconds = 0,
  active = true,
  hasFinalTake = false,
  finalVideoSlot = null,
  viewportLayout,
  onViewportLayoutChange,
}) {
  const host = useRef(null);
  const shotHost = useRef(null);
  const navigation = useRef(null);
  const [warning, setWarning] = useState('');
  const [placing, setPlacing] = useState(false);
  const [transformMode, setTransformMode] = useState('select');
  const [transformSpace, setTransformSpace] = useState('world');
  const [snapEnabled, setSnapEnabled] = useState(false);
  const [brushActive, setBrushActive] = useState(false);
  const [brushMode, setBrushMode] = useState('scatter');
  const [brushPresetId, setBrushPresetId] = useState(BRUSH_PRESETS[0].id);
  const [brushRadius, setBrushRadius] = useState(BRUSH_PRESETS[0].defaultRadius);
  const [brushSpacing, setBrushSpacing] = useState(BRUSH_PRESETS[0].defaultSpacing);
  const [brushAlign, setBrushAlign] = useState('tangent');
  const [brushAvoidCollisions, setBrushAvoidCollisions] = useState(true);
  const [brushSeed, setBrushSeed] = useState(101);
  const [brushPreviewCount, setBrushPreviewCount] = useState(0);
  const cancelBrushRef = useRef(null);
  const cancelActiveStrokeRef = useRef(null);
  const activeBrushPreset = getBrushPreset(brushPresetId) || BRUSH_PRESETS[0];
  const remainingProps = Math.max(0, sceneLimits.props - (plan.props?.length || 0));
  const brushUnavailable = disabled || isPlaying || !onCommitBrushBatch || remainingProps <= 0;

  useEffect(() => {
    if (brushActive && brushUnavailable) {
      cancelBrushRef.current?.();
      setBrushActive(false);
    }
  }, [brushActive, brushUnavailable]);

  const toggleBrushMode = () => {
    if (brushActive) {
      cancelBrushRef.current?.();
      setBrushActive(false);
      return;
    }
    if (brushUnavailable) return;
    setPlacing(false);
    setTransformMode('select');
    setBrushActive(true);
  };

  const selectBrushPreset = (nextId) => {
    const preset = getBrushPreset(nextId) || BRUSH_PRESETS[0];
    setBrushPresetId(preset.id);
    setBrushSpacing(preset.defaultSpacing);
    setBrushRadius(preset.defaultRadius);
  };
  const sceneLayoutKey = `${viewKey || ''}:${plan?.id || ''}`;
  const userChoseLayoutRef = useRef(false);
  const prevSceneLayoutKeyRef = useRef(sceneLayoutKey);
  const onViewportLayoutChangeRef = useRef(onViewportLayoutChange);
  onViewportLayoutChangeRef.current = onViewportLayoutChange;
  const [internalLayout, setInternalLayout] = useState(() => (hasFinalTake ? 'final' : 'split'));
  const rawLayout = viewportLayout ?? internalLayout;
  const layout = rawLayout === 'final' && !hasFinalTake ? 'split' : rawLayout;
  const selectLayout = (next) => {
    userChoseLayoutRef.current = true;
    onViewportLayoutChangeRef.current?.(next);
    if (viewportLayout === undefined) setInternalLayout(next);
  };
  const [orientation, setOrientation] = useState('perspective');
  const [cameraMode, setCameraMode] = useState('orbit');
  const [showLabels, setShowLabels] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const shortcutsRef = useRef(null);
  const [localSelectedActor, setLocalSelectedActor] = useState(null);
  const [selectionTarget, setSelectionTarget] = useState('prop');
  const activeSelectedActor = selectedActor !== undefined ? selectedActor : (selectionTarget === 'actor' ? localSelectedActor : null);
  const effectiveSelectedActor = activeSelectedActor != null && plan.characters?.[activeSelectedActor]
    ? activeSelectedActor
    : null;
  const [displayMode, setDisplayMode] = useState('materials');
  const [split, setSplit] = useState(50);
  const splitHost = useRef(null);
  const labelsLayerRef = useRef(null);
  const telemetryRef = useRef(null);
  const shotFocalRef = useRef(null);
  const live = useRef(null);
  const activeRef = useRef(active);
  const scheduleRef = useRef(null);
  const resizeNowRef = useRef(null);
  const cancelFrameRef = useRef(null);
  const stopFlyRef = useRef(null);
  const syncGizmoRef = useRef(null);
  const updateSnapRef = useRef(null);
  const shadowsDirtyRef = useRef(true);
  const previewShadowsDirtyRef = useRef(true);
  const markShadowsDirty = () => {
    shadowsDirtyRef.current = true;
    previewShadowsDirtyRef.current = true;
  };
  const localActorOverridesRef = useRef(new Map());
  const savedOrbitPoseRef = useRef(null);
  const ctrlHeldRef = useRef(false);
  const rightMouseDownRef = useRef(false);
  const orientationRef = useRef(orientation);
  const prevLayoutRef = useRef(layout);
  const [clipNotice, setClipNotice] = useState('');

  useEffect(() => {
    if (prevSceneLayoutKeyRef.current !== sceneLayoutKey) {
      prevSceneLayoutKeyRef.current = sceneLayoutKey;
      userChoseLayoutRef.current = false;
    }
    if (hasFinalTake && !userChoseLayoutRef.current) {
      if (rawLayout !== 'final') {
        onViewportLayoutChangeRef.current?.('final');
        if (viewportLayout === undefined) setInternalLayout('final');
      }
    } else if (!hasFinalTake && rawLayout === 'final') {
      onViewportLayoutChangeRef.current?.('split');
      if (viewportLayout === undefined) setInternalLayout('split');
    }
  }, [sceneLayoutKey, hasFinalTake, rawLayout, viewportLayout]);

  useEffect(() => {
    if (!showShortcuts) return undefined;
    const onOutsidePointerDown = (e) => {
      if (shortcutsRef.current && !shortcutsRef.current.contains(e.target)) {
        setShowShortcuts(false);
      }
    };
    const onShortcutEsc = (e) => {
      if (e.key === 'Escape') setShowShortcuts(false);
    };
    window.addEventListener('pointerdown', onOutsidePointerDown);
    window.addEventListener('keydown', onShortcutEsc);
    return () => {
      window.removeEventListener('pointerdown', onOutsidePointerDown);
      window.removeEventListener('keydown', onShortcutEsc);
    };
  }, [showShortcuts]);

  useEffect(() => {
    if (selected != null) {
      setSelectionTarget('prop');
      if (localSelectedActor != null) setLocalSelectedActor(null);
    }
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    localActorOverridesRef.current.clear();
  }, [shot?.id, viewKey, plan.characters?.length, shot?.actorPaths]);

  activeRef.current = active;
  orientationRef.current = orientation;
  live.current = {
    displayMode,
    lighting: plan.lighting,
    renderStyle: plan.renderStyle,
    stage: plan.stage,
    shot,
    shotIndex,
    shots: plan.shots,
    cameras: plan.cameras,
    assignedCamera: plan.cameras?.find((camera) => camera.id === shot?.cameraId),
    progress,
    seconds,
    people: plan.characters,
    selected,
    selectedActor: effectiveSelectedActor,
    onSelect,
    onSelectActor,
    onPlace,
    onTransformProp,
    onTransformActor,
    onPathChange,
    onUpdateCamera,
    onDeleteProp,
    disabled,
    isPlaying,
    placing,
    transformMode,
    transformSpace,
    snapEnabled,
    cameraMode,
    showLabels,
    plan,
    weather: plan.weather || null,
    crowds: plan.crowds || [],
    setting: plan.setting || 'exterior',
    props: plan.props || [],
    onCommitBrushBatch,
    brush: {
      active: brushActive && !brushUnavailable,
      mode: brushMode,
      preset: activeBrushPreset,
      radius: brushRadius,
      spacing: brushSpacing,
      align: brushAlign,
      avoidCollisions: brushAvoidCollisions,
      seed: brushSeed,
      remainingProps,
    },
  };

  const propModels = JSON.stringify((plan.props || []).map(({ kind, file, parts, physics, cloth }) => [kind, file || '', parts, Boolean(physics || cloth)]));
  const characterModels = JSON.stringify((plan.characters || []).map(({ model }) => model || ''));
  const reconcileModelsRef = useRef(null);

  useEffect(() => {
    setWarning('');
    setClipNotice('');
    const el = host.current;
    if (!el) return;

    let renderer;
    let preview;
    try {
      const pair = createRendererPair(THREE, {
        mainContainer: el,
        previewContainer: shotHost.current,
        pixelRatio: devicePixelRatio,
      });
      renderer = pair.renderer;
      preview = pair.preview;
    } catch {
      setWarning('3D view is unavailable on this device. Use Base view.');
      return;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#223346');
    const dirtyState = createSceneDirtyState();

    const camera = new THREE.PerspectiveCamera(45, (el.clientWidth || 640) / (el.clientHeight || 440), 0.1, 2000);
    const defaultCamPos = live.current.lighting === 'dusk' ? [10.7, 5.4, -11.2] : [10, 9, 14];
    camera.position.set(...defaultCamPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.rotateSpeed = 0.85;
    controls.panSpeed = 0.95;
    controls.zoomSpeed = 1.15;
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    controls.minDistance = 0.6;
    const initStage = normalizeStage(live.current.stage);
    controls.maxDistance = Math.max(120, Math.max(initStage.width, initStage.depth) * 4);
    controls.minPolarAngle = 0.04;
    controls.maxPolarAngle = Math.PI - 0.04;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.PAN,
    };

    const transformControls = new TransformControls(camera, renderer.domElement);
    const gizmoHelper = transformControls.getHelper();
    gizmoHelper.visible = false;
    gizmoHelper.traverse((obj) => {
      if (obj.material) obj.material.allowOverride = false;
    });
    scene.add(gizmoHelper);

    let id = 0;
    let cancelled = false;
    let inRender = false;
    let programmaticNav = false;
    let gizmoDragging = false;
    let gizmoGestureActive = false;

    const scheduleRender = () => {
      if (cancelled || !activeRef.current || id) return;
      id = requestAnimationFrame(tick);
    };

    navigation.current = {
      camera,
      controls,
      frameSelected: () => {},
      frameScene: () => {},
      setView: () => {},
      zoomBy: () => {},
      setCameraMode: (nextMode) => {
        if (nextMode === 'stage') {
          if (live.current.cameraMode !== 'stage') {
            savedOrbitPoseRef.current = {
              position: camera.position.toArray(),
              target: controls.target.toArray(),
              fov: camera.fov,
            };
          }
        } else if (nextMode === 'orbit' && savedOrbitPoseRef.current) {
          const saved = savedOrbitPoseRef.current;
          savedOrbitPoseRef.current = null;
          programmaticNav = true;
          try {
            camera.position.fromArray(saved.position);
            controls.target.fromArray(saved.target);
            if (camera.fov !== (saved.fov || 45)) {
              camera.fov = saved.fov || 45;
              camera.updateProjectionMatrix();
            }
            controls.update();
          } finally {
            programmaticNav = false;
          }
        }
        scheduleRender();
      },
    };

    const remember = () => {
      editorViews.set(viewKey, { position: camera.position.toArray(), target: controls.target.toArray() });
      if (!inRender && !programmaticNav && (controls.state === 0 || controls.state === 3 || controls.state === 6)) {
        if (orientationRef.current !== 'perspective') setOrientation('perspective');
        if (live.current.cameraMode === 'stage') {
          if (camera.fov !== 45) {
            camera.fov = 45;
            camera.updateProjectionMatrix();
          }
          setCameraMode('orbit');
        }
      }
      if (!inRender) scheduleRender();
    };
    controls.addEventListener('change', remember);
    controls.addEventListener('start', scheduleRender);

    const shotCamera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 2000);
    const helper = new THREE.CameraHelper(shotCamera);
    scene.add(helper);

    let renderSessionSize = null;

    const floorAlpha = makeFloorFadeTexture();
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#2b3b4e',
      roughness: 0.96,
      metalness: 0.02,
      transparent: true,
      alphaMap: floorAlpha,
      depthWrite: false,
    });
    floorMat.allowOverride = false;
    const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -0.004;
    floorMesh.receiveShadow = true;

    const grid = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#7f98b0', transparent: true, opacity: 0.34 }));
    grid.material.allowOverride = false;
    const minorGrid = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#556c82', transparent: true, opacity: 0.14 }));
    minorGrid.material.allowOverride = false;
    const axes = new THREE.AxesHelper(2);
    axes.material.allowOverride = false;
    axes.position.y = 0.025;
    let lastStage = null;

    const ambient = new THREE.HemisphereLight('#e6f0ff', '#3b424d', 0.95);
    const keyLight = new THREE.DirectionalLight('#fff5e4', 1.75);
    keyLight.position.set(14, 22, 16);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 120;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.03;
    keyLight.shadow.radius = 2.5;
    const fillLight = new THREE.DirectionalLight('#a8c8f0', 0.52);
    fillLight.position.set(-14, 10, -8);
    const rimLight = new THREE.DirectionalLight('#ffe0b8', 0.4);
    rimLight.position.set(-6, 12, -16);
    rimLight.target.position.set(0, 1.5, 0);
    scene.add(ambient, keyLight, keyLight.target, fillLight, rimLight, rimLight.target, floorMesh, minorGrid, grid, axes);

    const focusBounds = new THREE.Box3Helper(new THREE.Box3(), 0xf1bc58);
    focusBounds.visible = false;
    focusBounds.material.allowOverride = false;
    const selectionRingMat = new THREE.MeshBasicMaterial({ color: 0xf1bc58, transparent: true, opacity: 0.82, side: THREE.DoubleSide, depthWrite: false });
    selectionRingMat.allowOverride = false;
    const selectionRing = new THREE.Mesh(new THREE.RingGeometry(0.92, 1.0, 48), selectionRingMat);
    selectionRing.rotation.x = -Math.PI / 2;
    selectionRing.position.y = 0.03;
    selectionRing.visible = false;
    scene.add(focusBounds, selectionRing);

    const hingeLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#f0b849', transparent: true, opacity: 0.92 }));
    hingeLines.material.allowOverride = false;
    hingeLines.visible = false;
    scene.add(hingeLines);
    let lastHingeSignature = '';

    // Stage 2: Collision-Aware Procedural Prop Brush overlay (ground ring/line + lightweight InstancedMesh ghosts).
    const brushOverlayGroup = new THREE.Group();
    brushOverlayGroup.name = 'prop-brush-overlay';
    brushOverlayGroup.visible = false;
    scene.add(brushOverlayGroup);

    const brushRingGeo = new THREE.RingGeometry(0.92, 1.0, 48);
    const brushRingMat = new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.88, side: THREE.DoubleSide, depthWrite: false });
    brushRingMat.allowOverride = false;
    const brushRingMesh = new THREE.Mesh(brushRingGeo, brushRingMat);
    brushRingMesh.rotation.x = -Math.PI / 2;
    brushRingMesh.position.y = 0.04;
    brushOverlayGroup.add(brushRingMesh);

    const brushFillGeo = new THREE.CircleGeometry(0.92, 48);
    const brushFillMat = new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false });
    brushFillMat.allowOverride = false;
    const brushFillMesh = new THREE.Mesh(brushFillGeo, brushFillMat);
    brushFillMesh.rotation.x = -Math.PI / 2;
    brushFillMesh.position.y = 0.035;
    brushOverlayGroup.add(brushFillMesh);

    const brushLineGeo = new THREE.BufferGeometry();
    const brushLineMat = new THREE.LineBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.95 });
    brushLineMat.allowOverride = false;
    const brushLineMesh = new THREE.Line(brushLineGeo, brushLineMat);
    brushLineMesh.visible = false;
    brushOverlayGroup.add(brushLineMesh);

    const brushGhostMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: '#0284c7',
      emissiveIntensity: 0.3,
      roughness: 0.45,
      metalness: 0.1,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    brushGhostMat.allowOverride = false;
    const brushGhostGroup = new THREE.Group();
    brushGhostGroup.name = 'prop-brush-ghosts';
    brushOverlayGroup.add(brushGhostGroup);

    let brushGhostPresetId = '';
    let brushGhostBuckets = [];
    const brushState = {
      dragging: false,
      points: [],
      obstacles: [],
      placements: [],
      seed: 101,
    };
    const brushPosScratch = new THREE.Vector3();
    const brushEulerScratch = new THREE.Euler(0, 0, 0, 'XYZ');
    const brushQuatScratch = new THREE.Quaternion();
    const brushScaleScratch = new THREE.Vector3();
    const brushPropMat = new THREE.Matrix4();
    const brushWorldMat = new THREE.Matrix4();
    const brushFloorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const brushHitScratch = new THREE.Vector3();

    const clearBrushGhostMeshes = () => {
      while (brushGhostGroup.children.length) {
        brushGhostGroup.remove(brushGhostGroup.children[brushGhostGroup.children.length - 1]);
      }
      brushGhostBuckets = [];
      brushGhostPresetId = '';
    };

    const ensureBrushGhostBuckets = (preset) => {
      if (!preset) { clearBrushGhostMeshes(); return; }
      if (brushGhostPresetId === preset.id && brushGhostBuckets.length) return;
      clearBrushGhostMeshes();
      const deg = Math.PI / 180;
      const byShape = new Map();
      for (const part of preset.parts || []) {
        const shape = part.shape || 'box';
        if (!byShape.has(shape)) byShape.set(shape, []);
        brushPosScratch.set(part.at[0], part.at[1], part.at[2]);
        const [rx, ry, rz] = Array.isArray(part.rotation) ? part.rotation : [0, 0, 0];
        brushEulerScratch.set(rx * deg, ry * deg, rz * deg, 'XYZ');
        brushQuatScratch.setFromEuler(brushEulerScratch);
        brushScaleScratch.set(part.size[0], part.size[1], part.size[2]);
        byShape.get(shape).push(new THREE.Matrix4().compose(brushPosScratch, brushQuatScratch, brushScaleScratch));
      }
      for (const [shape, localMatrices] of byShape.entries()) {
        const geo = partsCache.getGeometry(shape);
        const maxInstances = BRUSH_LIMITS.maxPerStroke * localMatrices.length;
        const im = new THREE.InstancedMesh(geo, brushGhostMat, maxInstances);
        im.count = 0;
        im.castShadow = false;
        im.receiveShadow = false;
        im.frustumCulled = false;
        brushGhostGroup.add(im);
        brushGhostBuckets.push({ mesh: im, localMatrices });
      }
      brushGhostPresetId = preset.id;
    };

    const syncBrushGhostPlacements = (preset, placements) => {
      if (!placements?.length) {
        for (const b of brushGhostBuckets) b.mesh.count = 0;
        return;
      }
      ensureBrushGhostBuckets(preset);
      const deg = Math.PI / 180;
      for (const bucket of brushGhostBuckets) {
        let cursor = 0;
        for (const p of placements) {
          brushPosScratch.set(p.worldX, p.elevation || 0, p.worldZ);
          const [rx, ry, rz] = p.rotation || [0, 0, 0];
          brushEulerScratch.set(rx * deg, ry * deg, rz * deg, 'XYZ');
          brushQuatScratch.setFromEuler(brushEulerScratch);
          const [sx, sy, sz] = p.scale || [1, 1, 1];
          brushScaleScratch.set(sx, sy, sz);
          brushPropMat.compose(brushPosScratch, brushQuatScratch, brushScaleScratch);
          for (let k = 0; k < bucket.localMatrices.length; k += 1) {
            brushWorldMat.multiplyMatrices(brushPropMat, bucket.localMatrices[k]);
            bucket.mesh.setMatrixAt(cursor, brushWorldMat);
            cursor += 1;
          }
        }
        bucket.mesh.count = cursor;
        bucket.mesh.instanceMatrix.needsUpdate = true;
      }
    };

    const cancelBrushStroke = (hideAll = true) => {
      const wasDragging = brushState.dragging;
      brushState.dragging = false;
      brushState.points = [];
      brushState.obstacles = [];
      brushState.placements = [];
      for (const b of brushGhostBuckets) b.mesh.count = 0;
      brushLineMesh.visible = false;
      if (hideAll) brushOverlayGroup.visible = false;
      if (wasDragging) {
        controls.enabled = !gizmoDragging && !rmbFlyActive;
      }
      setBrushPreviewCount(0);
      scheduleRender();
    };
    cancelBrushRef.current = () => {
      cancelBrushStroke(true);
      clearBrushGhostMeshes();
    };
    cancelActiveStrokeRef.current = () => {
      if (!brushState.dragging) return false;
      cancelBrushStroke(false);
      return true;
    };

    const fogCache = new Map();
    const getFog = (spec) => {
      if (!spec) return null;
      const key = `${spec.color}:${spec.near}:${spec.far}`;
      if (!fogCache.has(key)) fogCache.set(key, new THREE.Fog(spec.color, spec.near, spec.far));
      return fogCache.get(key);
    };

    const windUniforms = {
      uWindTime: { value: 0 },
      uWindX: { value: 0 },
      uWindZ: { value: 0 },
    };
    const partsCache = createProceduralPartsCache(THREE, { windUniforms });

    // Stage 3: Deterministic GPU-instanced weather particles (1 draw call, excluded from Z-Depth pass).
    const weatherParticlesGroup = new THREE.Group();
    weatherParticlesGroup.name = 'weather-particles';
    weatherParticlesGroup.userData.excludeFromDepth = true;
    weatherParticlesGroup.visible = false;
    scene.add(weatherParticlesGroup);

    const weatherParticleGeo = new THREE.BoxGeometry(1, 1, 1);
    const weatherParticleMat = new THREE.MeshBasicMaterial({
      color: '#cfe5ff',
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    weatherParticleMat.allowOverride = false;
    const weatherParticlesMesh = new THREE.InstancedMesh(weatherParticleGeo, weatherParticleMat, WEATHER_VOLUME.maxParticles);
    weatherParticlesMesh.userData.excludeFromDepth = true;
    weatherParticlesMesh.castShadow = false;
    weatherParticlesMesh.receiveShadow = false;
    weatherParticlesMesh.frustumCulled = false;
    weatherParticlesMesh.count = 0;
    weatherParticlesGroup.add(weatherParticlesMesh);

    const weatherSeeds = createWeatherSeeds(WEATHER_VOLUME.maxParticles);
    const weatherPosScratch = new THREE.Vector3();
    const weatherEulerScratch = new THREE.Euler(0, 0, 0, 'XYZ');
    const weatherQuatScratch = new THREE.Quaternion();
    const weatherScaleScratch = new THREE.Vector3();
    const weatherMatScratch = new THREE.Matrix4();

    const syncWeatherVisuals = (weatherCfg, timeSeconds, activeMode, isExterior) => {
      const sample = sampleWeatherAt(weatherCfg, timeSeconds);
      windUniforms.uWindTime.value = sample.time;
      windUniforms.uWindX.value = sample.swayX;
      windUniforms.uWindZ.value = sample.swayZ;
      partsCache.applyWetness(sample.wetness, isExterior);

      if (sample.particleCount > 0 && activeMode === 'materials') {
        if (sample.kind === 'rain') {
          weatherParticleMat.color.set('#cfe5ff');
          weatherParticleMat.opacity = 0.44 + sample.intensity * 0.2;
        } else if (sample.kind === 'snow') {
          weatherParticleMat.color.set('#f2f7ff');
          weatherParticleMat.opacity = 0.78 + sample.intensity * 0.14;
        } else {
          weatherParticleMat.color.set('#d9b98c');
          weatherParticleMat.opacity = 0.34 + sample.intensity * 0.22;
        }
        const count = Math.min(sample.particleCount, weatherSeeds.length);
        for (let i = 0; i < count; i += 1) {
          const p = evaluateWeatherParticle(weatherSeeds[i], sample, [0, 0, 0]);
          weatherPosScratch.set(p.x, p.y, p.z);
          weatherEulerScratch.set(p.rx, p.ry, p.rz, 'XYZ');
          weatherQuatScratch.setFromEuler(weatherEulerScratch);
          weatherScaleScratch.set(p.sx, p.sy, p.sz);
          weatherMatScratch.compose(weatherPosScratch, weatherQuatScratch, weatherScaleScratch);
          weatherParticlesMesh.setMatrixAt(i, weatherMatScratch);
        }
        weatherParticlesMesh.count = count;
        weatherParticlesMesh.instanceMatrix.needsUpdate = true;
        weatherParticlesGroup.visible = true;
      } else {
        weatherParticlesMesh.count = 0;
        weatherParticlesGroup.visible = false;
      }
      return sample;
    };

    // Stage 4: Deterministic background walking crowds, milling extras & moving vehicles.
    // Rendered in BOTH RGB and Metric Z-Depth (only ground contact shadows are excluded from depth).
    const crowdsGroup = new THREE.Group();
    crowdsGroup.name = 'background-crowds';
    scene.add(crowdsGroup);
    const crowdShadows = new THREE.Group();
    crowdShadows.name = 'background-crowd-shadows';
    crowdShadows.userData.excludeFromDepth = true;
    scene.add(crowdShadows);

    let lastCrowdSignature = '';
    const crowdPool = new Map();

    const clearCrowdPool = () => {
      for (const entry of crowdPool.values()) {
        crowdsGroup.remove(entry.root);
        if (entry.shadow) {
          crowdShadows.remove(entry.shadow);
          entry.shadow.material?.dispose?.();
        }
        for (const mat of entry.materials) mat.dispose();
      }
      crowdPool.clear();
      lastCrowdSignature = '';
    };

    const buildCrowdExtraEntry = (extra) => {
      const root = new THREE.Group();
      root.userData.crowdId = extra.id;
      root.userData.crowdKind = extra.kind;
      const materials = [];
      const makeMat = (opts) => {
        const m = new THREE.MeshStandardMaterial(opts);
        materials.push(m);
        return m;
      };

      if (extra.kind === 'drivers') {
        const parts = CROWD_VEHICLE_PARTS[extra.vehicleKind] || CROWD_VEHICLE_PARTS.sedan;
        const bodyMat = makeMat({ color: extra.color || '#4b5c70', roughness: 0.45, metalness: 0.32 });
        const cabinColor = new THREE.Color(extra.color || '#4b5c70').multiplyScalar(0.84);
        const cabinMat = makeMat({ color: cabinColor, roughness: 0.38, metalness: 0.22 });
        const partMats = new Map();
        const wheels = [];
        const deg = Math.PI / 180;

        for (const part of parts) {
          let mat;
          if (part.role === 'body') mat = bodyMat;
          else if (part.role === 'cabin') mat = cabinMat;
          else {
            const key = `${part.color || '#333'}:${part.glow ? 1 : 0}:${part.roughness ?? 0.7}:${part.metalness ?? 0}`;
            mat = partMats.get(key);
            if (!mat) {
              mat = makeMat({
                color: part.color || '#333333',
                roughness: part.roughness ?? 0.72,
                metalness: part.metalness ?? 0.1,
                ...(part.glow ? { emissive: part.color || '#ffebb0', emissiveIntensity: 1.4 } : {}),
              });
              partMats.set(key, mat);
            }
          }
          const geo = partsCache.getGeometry(part.shape || 'box');
          if (part.role === 'wheel') {
            const pivot = new THREE.Group();
            pivot.position.set(part.at[0], part.at[1], part.at[2]);
            const wheelMesh = new THREE.Mesh(geo, mat);
            wheelMesh.scale.set(part.size[0], part.size[1], part.size[2]);
            if (Array.isArray(part.rotation)) {
              wheelMesh.rotation.set(part.rotation[0] * deg, part.rotation[1] * deg, part.rotation[2] * deg);
            }
            wheelMesh.castShadow = true;
            wheelMesh.receiveShadow = true;
            pivot.add(wheelMesh);
            root.add(pivot);
            wheels.push(pivot);
          } else {
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.set(part.at[0], part.at[1], part.at[2]);
            mesh.scale.set(part.size[0], part.size[1], part.size[2]);
            if (Array.isArray(part.rotation)) {
              mesh.rotation.set(part.rotation[0] * deg, part.rotation[1] * deg, part.rotation[2] * deg);
            }
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            root.add(mesh);
          }
        }
        crowdsGroup.add(root);
        return { root, kind: 'drivers', materials, shadow: null, wheels };
      }

      const hScale = (extra.height || 1.7) / 1.72;
      const rig = new THREE.Group();
      rig.scale.setScalar(hScale);
      root.add(rig);

      const boxGeo = partsCache.getGeometry('box');
      const sphereGeo = partsCache.getGeometry('sphere');
      const topMat = makeMat({ color: extra.color || '#47586b', roughness: 0.84 });
      const bottomMat = makeMat({ color: extra.bottomColor || '#282f3a', roughness: 0.88 });
      const skinMat = makeMat({ color: extra.skinColor || '#c9977b', roughness: 0.74 });
      const hairMat = makeMat({ color: '#26211e', roughness: 0.88 });

      const torso = new THREE.Mesh(boxGeo, topMat);
      torso.scale.set(0.36, 0.54, 0.22);
      torso.position.set(0, 1.13, 0);
      torso.castShadow = true;
      torso.receiveShadow = true;
      rig.add(torso);

      const headPivot = new THREE.Group();
      headPivot.position.set(0, 1.42, 0);
      const head = new THREE.Mesh(sphereGeo, skinMat);
      head.scale.set(0.22, 0.24, 0.22);
      head.position.set(0, 0.14, 0);
      head.castShadow = true;
      head.receiveShadow = true;
      headPivot.add(head);
      const hair = new THREE.Mesh(sphereGeo, hairMat);
      hair.scale.set(0.23, 0.13, 0.23);
      hair.position.set(0, 0.21, -0.015);
      hair.castShadow = true;
      headPivot.add(hair);
      rig.add(headPivot);

      const makeLimb = (x, y, sx, sy, sz, mat) => {
        const pivot = new THREE.Group();
        pivot.position.set(x, y, 0);
        const mesh = new THREE.Mesh(boxGeo, mat);
        mesh.scale.set(sx, sy, sz);
        mesh.position.set(0, -sy * 0.5, 0);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        pivot.add(mesh);
        rig.add(pivot);
        return pivot;
      };
      const leftLeg = makeLimb(-0.095, 0.86, 0.13, 0.86, 0.15, bottomMat);
      const rightLeg = makeLimb(0.095, 0.86, 0.13, 0.86, 0.15, bottomMat);
      const leftArm = makeLimb(-0.245, 1.36, 0.105, 0.56, 0.115, topMat);
      const rightArm = makeLimb(0.245, 1.36, 0.105, 0.56, 0.115, topMat);

      const shadowMat = new THREE.MeshBasicMaterial({ map: contactShadowTex, transparent: true, opacity: 0.36, depthWrite: false });
      shadowMat.allowOverride = false;
      const shadow = new THREE.Mesh(contactShadowGeo, shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      shadow.scale.setScalar(0.82);
      shadow.userData.isContactShadow = true;
      shadow.userData.excludeFromDepth = true;
      shadow.renderOrder = 1;
      crowdShadows.add(shadow);

      crowdsGroup.add(root);
      return { root, kind: extra.kind, materials, shadow, headPivot, leftLeg, rightLeg, leftArm, rightArm };
    };

    const syncCrowds = (crowdsCfg, timeSeconds, activeMode, styleShadow) => {
      const extras = evaluateCrowdsAt(crowdsCfg, timeSeconds);
      if (!extras.length) {
        if (crowdPool.size) clearCrowdPool();
        return;
      }
      const sig = extras.map((e) => `${e.id}:${e.kind}:${e.vehicleKind || ''}:${e.color}:${e.bottomColor || ''}:${e.height || ''}`).join('|');
      if (sig !== lastCrowdSignature) {
        clearCrowdPool();
        for (const extra of extras) {
          crowdPool.set(extra.id, buildCrowdExtraEntry(extra));
        }
        lastCrowdSignature = sig;
      }
      for (const extra of extras) {
        const entry = crowdPool.get(extra.id);
        if (!entry) continue;
        entry.root.position.set(extra.position[0], extra.position[1] + (extra.bobY || 0), extra.position[2]);
        entry.root.rotation.y = extra.yaw;
        if (entry.kind === 'drivers') {
          for (const wheel of entry.wheels) {
            wheel.rotation.x = extra.phase;
          }
        } else {
          const sw = extra.swing || 0;
          entry.leftLeg.rotation.x = -0.52 * sw;
          entry.rightLeg.rotation.x = 0.52 * sw;
          entry.leftArm.rotation.x = 0.38 * sw;
          entry.rightArm.rotation.x = -0.38 * sw;
          entry.headPivot.rotation.y = extra.headYaw || 0;
          if (entry.shadow) {
            entry.shadow.visible = activeMode !== 'blockout';
            entry.shadow.position.set(extra.position[0], extra.position[1] + 0.015, extra.position[2]);
            entry.shadow.material.opacity = 0.36 * styleShadow;
          }
        }
      }
    };
    const blockout = new THREE.MeshBasicMaterial({ color: '#b2c5d0' });
    const clay = new THREE.MeshStandardMaterial({ color: '#d5c9be', roughness: 1 });
    const toonGradientMap = makeToonGradient(3);
    const contactShadowTex = makeContactShadowTexture();
    const contactShadowGeo = new THREE.PlaneGeometry(1.15, 1.15);
    const actorShadows = new THREE.Group();
    scene.add(actorShadows);
    const styleMaterials = new Map();
    const tintScratch = new THREE.Color();
    const styleColorInto = (baseColor, styleSpec, targetColor) => {
      if (!baseColor || !targetColor) return;
      targetColor.copy(baseColor);
      if (styleSpec.monochrome) {
        const luma = 0.299 * targetColor.r + 0.587 * targetColor.g + 0.114 * targetColor.b;
        targetColor.setRGB(luma, luma, luma);
      }
      if (styleSpec.colorTint && styleSpec.tintStrength > 0) {
        tintScratch.set(styleSpec.colorTint);
        targetColor.lerp(tintScratch, styleSpec.tintStrength);
      }
    };
    const applyRenderStyleMaterials = (roots, styleSpec, activeMode) => {
      const useStyle = activeMode === 'materials' && Boolean(styleSpec?.id);
      for (const container of roots) {
        container.traverse((obj) => {
          if (!obj.isMesh || obj.userData.isContactShadow) return;
          if (!obj.userData._baseMaterial) obj.userData._baseMaterial = obj.material;
          const baseMat = obj.userData._baseMaterial;
          if (!useStyle || Array.isArray(baseMat)) {
            if (obj.material !== baseMat) obj.material = baseMat;
            return;
          }
          const cacheKey = `${styleSpec.id}:${baseMat.uuid}`;
          let styled = styleMaterials.get(cacheKey);
          if (!styled) {
            const common = {
              color: baseMat.color ? baseMat.color.clone() : new THREE.Color('#ffffff'),
              map: baseMat.map || null,
              side: baseMat.side ?? THREE.FrontSide,
              emissive: baseMat.emissive ? baseMat.emissive.clone() : new THREE.Color('#000000'),
              emissiveIntensity: baseMat.emissiveIntensity ?? 1,
              ...(baseMat.transparent && !styleSpec.transparent ? { transparent: true, opacity: baseMat.opacity ?? 1, depthWrite: baseMat.depthWrite } : {}),
            };
            if (styleSpec.toon) {
              styled = new THREE.MeshToonMaterial({ ...common, gradientMap: toonGradientMap });
            } else if (styleSpec.clearcoat > 0 || styleSpec.sheen > 0 || styleSpec.transparent) {
              styled = new THREE.MeshPhysicalMaterial({
                ...common,
                roughness: styleSpec.roughness ?? 0.5,
                metalness: styleSpec.metalness ?? 0,
                clearcoat: styleSpec.clearcoat ?? 0,
                sheen: styleSpec.sheen ?? 0,
                sheenColor: new THREE.Color('#ffffff'),
                opacity: styleSpec.opacity ?? 1,
                transparent: Boolean(styleSpec.transparent),
              });
            } else {
              styled = new THREE.MeshStandardMaterial({
                ...common,
                roughness: styleSpec.roughness ?? 0.85,
                metalness: styleSpec.metalness ?? 0,
                flatShading: Boolean(styleSpec.flatShading),
              });
            }
            styleMaterials.set(cacheKey, styled);
          }
          if (baseMat.color && styled.color) {
            styleColorInto(baseMat.color, styleSpec, styled.color);
          }
          if (obj.material !== styled) obj.material = styled;
        });
      }
    };
    const loader = new GLTFLoader();
    const group = new THREE.Group();
    scene.add(group);

    let propEntries = [];
    let scenePointLights = 0;
    const createPropRoot = (index, [kind, file, parts]) => {
      const root = new THREE.Group();
      root.userData.propIndex = index;
      let lightsAdded = 0;
      if (kind === 'glb' && file) {
        root.userData.localBounds = { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };
        loader.load(fileUrl(file), (gltf) => {
          if (cancelled) { disposeObject3D(gltf.scene); return; }
          if (root.userData._disposed) { disposeObject3D(gltf.scene); return; }
          gltf.scene.traverse((obj) => { if (obj.isMesh) { obj.castShadow = true; obj.receiveShadow = true; } });
          const box = new THREE.Box3().setFromObject(gltf.scene);
          if (!box.isEmpty()) root.userData.localBounds = { min: box.min.toArray(), max: box.max.toArray() };
          root.add(gltf.scene);
          bumpGeometryVersion(dirtyState);
          markShadowsDirty();
          scheduleRender();
        }, undefined, () => {
          if (!cancelled && !root.userData._disposed) setWarning('A model could not be loaded in the 3D view. It can still be rendered in Blender.');
        });
      } else if (kind === 'assembly') {
        const built = buildAssemblyInto(THREE, root, parts, partsCache, {
          allowPointLights: scenePointLights < 6,
          maxPointLights: Math.max(0, 6 - scenePointLights),
        });
        lightsAdded = built.lightsAdded || 0;
        scenePointLights += lightsAdded;
        if (built.localBounds) root.userData.localBounds = built.localBounds;
      } else {
        const isWall = kind === 'wall';
        root.userData.localBounds = isWall ? { min: [-1.25, 0, -0.1], max: [1.25, 2.5, 0.1] } : { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };
        const geo = new THREE.BoxGeometry(isWall ? 2.5 : 1, isWall ? 2.5 : 1, isWall ? 0.2 : 1);
        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#8aa1b5', roughness: 0.82 }));
        mesh.position.y = isWall ? 1.25 : 0.5;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        root.add(mesh);
      }
      root.userData._lightsAdded = lightsAdded;
      return root;
    };

    let crossPropLayer = null;
    const rebuildCrossPropLayer = () => {
      if (crossPropLayer?.group) {
        scene.remove(crossPropLayer.group);
        disposeObject3D(crossPropLayer.group);
      }
      crossPropLayer = createCrossPropInstanceLayer(THREE, live.current.props || [], group, partsCache);
      scene.add(crossPropLayer.group);
    };

    const reconcileProps = (serializedPropModels) => {
      const parsed = JSON.parse(serializedPropModels || '[]');
      const nextSigs = parsed.map((desc) => JSON.stringify(desc));
      const prevSigs = propEntries.map((entry) => entry.sig);
      const diff = diffDescriptorList(prevSigs, nextSigs);
      if (!diff.changed && crossPropLayer) return;

      for (const oldIdx of diff.removed) {
        const old = propEntries[oldIdx];
        if (!old) continue;
        if (transformControls.object === old.root) transformControls.detach();
        old.root.userData._disposed = true;
        scenePointLights = Math.max(0, scenePointLights - (old.root.userData._lightsAdded || 0));
        group.remove(old.root);
        disposeObject3D(old.root);
      }
      // Rebuild ordered child list without recreating reused GLTFs/assemblies
      const nextEntries = diff.plan.map((step) => {
        if (step.action === 'reuse') {
          const entry = propEntries[step.prevIndex];
          entry.root.userData.propIndex = step.nextIndex;
          return entry;
        }
        const root = createPropRoot(step.nextIndex, parsed[step.nextIndex]);
        return { sig: step.sig, root };
      });
      while (group.children.length) group.remove(group.children[group.children.length - 1]);
      for (const entry of nextEntries) group.add(entry.root);
      propEntries = nextEntries;
      rebuildCrossPropLayer();
      bumpGeometryVersion(dirtyState);
      markShadowsDirty();
    };

    const characters = new THREE.Group();
    scene.add(characters);
    let actorEntries = [];
    const actors = [];
    let previousNotice = '';

    const createActorEntry = (index, model, totalCount) => {
      const root = new THREE.Group();
      root.userData.actorIndex = index;
      root.position.x = (index - (totalCount - 1) / 2) * 1.35;
      const shadowMat = new THREE.MeshBasicMaterial({ map: contactShadowTex, transparent: true, opacity: 0.42, depthWrite: false });
      shadowMat.allowOverride = false;
      const shadow = new THREE.Mesh(contactShadowGeo, shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.set(root.position.x, 0.015, root.position.z);
      shadow.userData.isContactShadow = true;
      shadow.renderOrder = 1;
      actorShadows.add(shadow);
      const actor = { model: null, clips: [], pose: null, puppet: null, shadow, key: '', loaded: !model };
      const attachPuppet = () => { actor.puppet = makeBlockingActor(root); };
      if (model) {
        loader.load(fileUrl(model), (gltf) => {
          if (cancelled) { disposeObject3D(gltf.scene); return; }
          if (root.userData._disposed) { disposeObject3D(gltf.scene); return; }
          gltf.scene.traverse((obj) => { if (obj.isMesh) { obj.castShadow = true; obj.receiveShadow = true; } });
          actor.model = gltf.scene;
          actor.clips = gltf.animations;
          actor.loaded = true;
          root.add(gltf.scene);
          bumpGeometryVersion(dirtyState);
          markShadowsDirty();
          scheduleRender();
        }, undefined, () => {
          if (cancelled || root.userData._disposed) return;
          actor.loaded = true;
          attachPuppet();
          setWarning('A character model could not be loaded. Showing its stand-in.');
          bumpGeometryVersion(dirtyState);
          markShadowsDirty();
          scheduleRender();
        });
      } else {
        attachPuppet();
      }
      return { sig: String(model || ''), root, actor };
    };

    const reconcileCharacters = (serializedCharModels) => {
      const parsed = JSON.parse(serializedCharModels || '[]');
      const nextSigs = parsed.map((m) => String(m || ''));
      const prevSigs = actorEntries.map((entry) => entry.sig);
      const diff = diffDescriptorList(prevSigs, nextSigs);
      if (!diff.changed && actorEntries.length === nextSigs.length) return;

      for (const oldIdx of diff.removed) {
        const old = actorEntries[oldIdx];
        if (!old) continue;
        if (transformControls.object === old.root) transformControls.detach();
        old.root.userData._disposed = true;
        old.actor.pose?.dispose?.();
        if (old.actor.shadow) {
          actorShadows.remove(old.actor.shadow);
          old.actor.shadow.material?.dispose?.();
        }
        characters.remove(old.root);
        disposeObject3D(old.root);
      }
      const nextEntries = diff.plan.map((step) => {
        if (step.action === 'reuse') {
          const entry = actorEntries[step.prevIndex];
          entry.root.userData.actorIndex = step.nextIndex;
          return entry;
        }
        return createActorEntry(step.nextIndex, parsed[step.nextIndex], parsed.length);
      });
      while (characters.children.length) characters.remove(characters.children[characters.children.length - 1]);
      actors.length = 0;
      for (const entry of nextEntries) {
        characters.add(entry.root);
        actors.push(entry.actor);
      }
      actorEntries = nextEntries;
      bumpGeometryVersion(dirtyState);
      markShadowsDirty();
    };

    reconcileProps(propModels);
    reconcileCharacters(characterModels);
    reconcileModelsRef.current = (nextPropsJson, nextCharsJson) => {
      reconcileProps(nextPropsJson);
      reconcileCharacters(nextCharsJson);
      syncGizmoRef.current?.();
      scheduleRender();
    };

    const syncPropMeshes = (props, sel, at, hingeVerts = null) => {
      group.children.forEach((root, index) => {
        const prop = props[index];
        if (!prop) return;
        const preserveActiveDrag = !at && transformControls.dragging && transformControls.object === root;
        if (!preserveActiveDrag) {
          root.position.set(prop.x || 0, prop.elevation ?? 0, -(prop.y || 0));
          const [rx, ry, rz] = prop.rotation ?? [0, 0, 0];
          root.rotation.set(rx * Math.PI / 180, ry * Math.PI / 180, rz * Math.PI / 180);
          root.scale.set(...(prop.scale ?? [1, 1, 1]));
        }
        root.visible = !prop.hidden;
        if (prop.kind === 'box' || prop.kind === 'wall') {
          const boxMat = root.children[0]?.userData?._baseMaterial || root.children[0]?.material;
          boxMat?.color?.set(index === sel ? '#e5b84d' : '#8aa1b5');
        }
        if (hingeVerts && root.visible && prop.physics?.mode === 'hinged') {
          root.updateMatrixWorld();
          pushHingeMarker(hingeVerts, root, prop.physics.hingeEdge || 'far');
        }
      });
      crossPropLayer.sync(props, sel);
    };

    const syncActors = (now, updateNotice = true, at = null) => {
      const { progress: rawProg, seconds: rawSecs, shot: currentShot, people } = now;
      const shotDuration = Number(currentShot?.duration) > 0 ? Number(currentShot.duration) : 1;
      const secs = remapTime(currentShot, rawSecs, shotDuration);
      const prog = currentShot?.speedCurve ? Math.max(0, Math.min(1, secs / shotDuration)) : rawProg;
      const staging = currentShot?.staging;
      const direction = currentShot?.characterMovement || 'still';
      const offset = [direction === 'left' ? -prog : direction === 'right' ? prog : 0, direction === 'forward' ? prog : 0];
      const missing = [];
      const actorPositions = [];
      actors.forEach((actor, index) => {
        const person = people[index];
        const pathEntry = currentShot?.actorPaths?.find((item) => item.actor === index);
        const path = pathEntry?.keys;
        const name = (pathEntry?.clip || person?.animation || '').trim().toLowerCase();
        const moving = path ? path.length > 1 : direction !== 'still';
        const key = `${name}:${moving}`;
        if (actor.model && actor.key !== key) {
          actor.pose?.dispose();
          const clip = actor.clips.find((c) => c.name.toLowerCase() === name);
          actor.pose = clip ? createActorPose(actor.model, clip, moving) : null;
          actor.key = key;
        }
        const root = characters.children[index];
        const mark = staging?.actors[index];
        const pathAt = path ? actorAt(path, secs, { fallAt: pathEntry?.fallAt }) : null;
        // Walk speed follows the path: the clip advances by distance walked, one loop per stride.
        const stride = pathAt ? (pathAt.falling && pathEntry?.clip ? 0 : strideOf(person?.stride, actor.pose?.measuredStride)) : 0;
        actor.pose?.seek(secs, pathAt?.distance ?? 0, stride);
        let walkDistance = 0;
        let walkSpeed = 0;
        let isFalling = false;
        const preserveActiveActorDrag = !at && transformControls.dragging && transformControls.object === root;
        const localOverride = !at ? localActorOverridesRef.current.get(index) : null;
        let nextX = (index - (actors.length - 1) / 2) * 1.35;
        let nextY = 0;
        let nextZ = 0;
        let nextHeading = 0;
        if (path) {
          // Issue #81: the actor's own timed path, in stage coordinates (the cast-wide movement is taken back out).
          const atPos = pathAt;
          const hasElevation = path.some((item) => item.length === 4) || Number.isFinite(pathEntry?.fallAt);
          const actorY = hasElevation ? atPos.y : (mark?.[1] ?? atPos.y);
          nextX = atPos.x - offset[0];
          nextY = actorY;
          nextZ = atPos.z - offset[1];
          nextHeading = atPos.heading;
          walkDistance = atPos.distance;
          walkSpeed = atPos.speed;
          isFalling = atPos.falling;
        } else if (mark) {
          const [x, y, z, dx, turn = 0, dz = 0] = mark;
          nextX = x + dx * prog;
          nextY = y;
          nextZ = z + dz * prog;
          const [heading, distanceOffset] = staging.actorStarts?.[index] ?? [dx || dz ? Math.atan2(dx, dz) : 0.55, 0];
          nextHeading = heading + turn * prog;
          const travel = Math.hypot(dx, dz);
          walkDistance = distanceOffset + travel * prog;
          walkSpeed = travel / shotDuration;
        } else if (direction !== 'still') {
          walkDistance = prog;
          walkSpeed = 1 / shotDuration;
        }
        if (!preserveActiveActorDrag) {
          if (localOverride) {
            root.position.set(localOverride.x - offset[0], localOverride.y, localOverride.z - offset[1]);
            root.rotation.y = localOverride.heading;
          } else {
            root.position.set(nextX, nextY, nextZ);
            root.rotation.y = nextHeading;
          }
        }
        let puppetHeight = 1.72;
        if (actor.puppet) {
          const puppetCfg = resolvePuppet(person, index);
          puppetHeight = puppetCfg.height || 1.72;
          actor.puppet.applyConfig(puppetCfg);
          const strideLen = person?.stride || PUPPET_LIMITS.defaultStride;
          const poseState = poseAt(pathEntry, secs, puppetCfg.pose || 'auto');
          const targetPose = puppetPoseAt({
            pose: poseState.pose,
            seconds: secs,
            distance: walkDistance,
            speed: walkSpeed,
            falling: isFalling,
            stride: strideLen,
          });
          const pose = poseState.prevPose && poseState.blend < 1
            ? blendPuppetPoses(
                puppetPoseAt({
                  pose: poseState.prevPose,
                  seconds: secs,
                  distance: walkDistance,
                  speed: walkSpeed,
                  falling: isFalling,
                  stride: strideLen,
                }),
                targetPose,
                poseState.blend,
              )
            : targetPose;
          actor.puppet.applyPose(pose);
        }
        root.userData.height = puppetHeight;
        actorPositions[index] = [root.position.x + offset[0], root.position.y, root.position.z + offset[1]];
        if (actor.shadow) {
          const lift = Math.max(0, root.position.y);
          const fade = Math.max(0.08, 1 - lift / 2.2);
          const styleShadow = resolveRenderStyle(now.renderStyle).contactShadow;
          actor.shadow.visible = now.displayMode !== 'blockout';
          actor.shadow.position.set(root.position.x + offset[0], 0.015, root.position.z + offset[1]);
          const shadowScale = 0.72 + 0.36 * fade;
          actor.shadow.scale.setScalar(shadowScale);
          actor.shadow.material.opacity = fade * styleShadow;
        }
        if (actor.loaded && actor.model && !actor.pose && (name || moving)) missing.push(person?.name || `Actor ${index + 1}`);
      });
      if (updateNotice) {
        const notice = missing.length ? `Animation needed: ${missing.join(', ')}. Assign a matching clip in Characters.` : '';
        if (notice !== previousNotice) {
          previousNotice = notice;
          setClipNotice(notice);
        }
      }
      characters.position.set(offset[0], 0, offset[1]);
      return actorPositions;
    };

    const computeActorsBounds = () => {
      if (!characters.children.length || !characters.visible) return null;
      characters.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(characters);
      return box.isEmpty() ? null : box;
    };

    const computeSceneBounds = (includeStageWhenGrounded = true) => {
      syncPropMeshes(live.current.props, live.current.selected, null);
      const propBounds = new THREE.Box3();
      for (const root of group.children) {
        if (!root.visible) continue;
        root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(root);
        if (!box.isEmpty()) {
          propBounds.union(box);
        } else if (root.userData.localBounds) {
          const { min, max } = root.userData.localBounds;
          propBounds.expandByPoint(new THREE.Vector3(...min).applyMatrix4(root.matrixWorld));
          propBounds.expandByPoint(new THREE.Vector3(...max).applyMatrix4(root.matrixWorld));
        }
      }
      const actorBounds = computeActorsBounds();
      const bounds = new THREE.Box3();
      if (!propBounds.isEmpty()) bounds.union(propBounds);
      if (actorBounds) bounds.union(actorBounds);
      const autoFrame = shouldAutoFrameScene(live.current.props, actorBounds);
      const { width, depth } = normalizeStage(live.current.stage);
      if ((!autoFrame && includeStageWhenGrounded) || bounds.isEmpty()) {
        bounds.expandByPoint(new THREE.Vector3(-width / 2, 0, -depth / 2));
        bounds.expandByPoint(new THREE.Vector3(width / 2, 0, depth / 2));
      }
      return bounds;
    };

    const applyFrameBounds = (bounds, directionVector = null) => {
      if (!bounds || bounds.isEmpty()) return;
      if (live.current.cameraMode === 'stage') {
        savedOrbitPoseRef.current = null;
        if (camera.fov !== 45) {
          camera.fov = 45;
          camera.updateProjectionMatrix();
        }
        setCameraMode('orbit');
      }
      const sphere = bounds.getBoundingSphere(new THREE.Sphere());
      const dir = directionVector || camera.position.clone().sub(controls.target).toArray();
      const pose = computeFramePose({
        center: sphere.center.toArray(),
        radius: sphere.radius,
        direction: dir,
        fovDeg: camera.fov,
        aspect: camera.aspect,
      });
      programmaticNav = true;
      try {
        controls.target.fromArray(pose.target);
        camera.position.fromArray(pose.position);
        controls.update();
      } finally {
        programmaticNav = false;
      }
      scheduleRender();
    };

    const frameActor = (actorIndex) => {
      const root = characters.children[actorIndex];
      if (!root) return;
      syncActors(live.current, false);
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      if (!box.isEmpty()) applyFrameBounds(box);
    };

    navigation.current.frameSelected = (targetIndex) => {
      if (typeof targetIndex !== 'number' && live.current.selectedActor != null) {
        frameActor(live.current.selectedActor);
        return;
      }
      const idx = typeof targetIndex === 'number' ? targetIndex : live.current.selected;
      if (idx == null) return;
      const root = group.children[idx];
      if (!root) return;
      syncPropMeshes(live.current.props, live.current.selected, null);
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      if (box.isEmpty() && root.userData.localBounds) {
        const { min, max } = root.userData.localBounds;
        box.expandByPoint(new THREE.Vector3(...min).applyMatrix4(root.matrixWorld));
        box.expandByPoint(new THREE.Vector3(...max).applyMatrix4(root.matrixWorld));
      }
      applyFrameBounds(box);
    };
    if (focusSelectedRef) focusSelectedRef.current = navigation.current.frameSelected;

    navigation.current.frameScene = () => {
      applyFrameBounds(computeSceneBounds(true));
    };

    navigation.current.setView = (view) => {
      const dir = ORIENTATION_DIRECTIONS[view] || ORIENTATION_DIRECTIONS.perspective;
      const hasProps = (live.current.props || []).some((p) => p && !p.hidden);
      const actorBounds = computeActorsBounds();
      if (view === 'perspective' && !hasProps && !shouldAutoFrameScene([], actorBounds)) {
        if (live.current.cameraMode === 'stage') {
          savedOrbitPoseRef.current = null;
          if (camera.fov !== 45) {
            camera.fov = 45;
            camera.updateProjectionMatrix();
          }
          setCameraMode('orbit');
        }
        const resetPos = live.current.lighting === 'dusk' ? [10.7, 5.4, -11.2] : [10, 9, 14];
        programmaticNav = true;
        try {
          camera.position.set(...resetPos);
          controls.target.set(0, 1, 0);
          controls.update();
        } finally {
          programmaticNav = false;
        }
        scheduleRender();
        return;
      }
      applyFrameBounds(computeSceneBounds(true), dir);
    };

    navigation.current.zoomBy = (direction, fine = false) => {
      const scale = computeZoomScale(direction, { fine, zoomSpeed: controls.zoomSpeed });
      const offset = camera.position.clone().sub(controls.target);
      const dist = offset.length() || 1;
      const nextDist = Math.max(controls.minDistance, Math.min(controls.maxDistance, dist * scale));
      offset.setLength(nextDist);
      programmaticNav = true;
      try {
        camera.position.copy(controls.target).add(offset);
        controls.update();
      } finally {
        programmaticNav = false;
      }
      scheduleRender();
    };

    const updateTransformSnap = () => {
      const stageSnap = normalizeStage(live.current.stage).snap;
      const useSnap = live.current.snapEnabled !== ctrlHeldRef.current;
      const tSnap = useSnap ? (stageSnap || 0.25) : null;
      const rSnap = useSnap ? THREE.MathUtils.degToRad(15) : null;
      const sSnap = useSnap ? 0.1 : null;
      if (transformControls.translationSnap !== tSnap) transformControls.setTranslationSnap(tSnap);
      if (transformControls.rotationSnap !== rSnap) transformControls.setRotationSnap(rSnap);
      if (transformControls.scaleSnap !== sSnap) transformControls.setScaleSnap(sSnap);
    };
    updateSnapRef.current = updateTransformSnap;

    const syncGizmo = () => {
      const {
        selected: sel,
        selectedActor: actorSel,
        transformMode: mode,
        transformSpace: space,
        disabled: isDis,
        props: propList,
      } = live.current;
      const prop = sel != null ? propList[sel] : null;
      const propRoot = sel != null ? group.children[sel] : null;
      const actorRoot = actorSel != null ? characters.children[actorSel] : null;
      const canAttachActor = !live.current.brush?.active && !!actorRoot?.visible && (mode === 'translate' || mode === 'rotate') && !isDis;
      const canAttachProp = !live.current.brush?.active && !canAttachActor && sel != null && mode !== 'select' && !isDis && prop && !prop.locked && !prop.hidden && !!propRoot?.visible;
      const targetRoot = canAttachActor ? actorRoot : (canAttachProp ? propRoot : null);
      if (targetRoot) {
        if (transformControls.mode !== mode) transformControls.setMode(mode);
        const nextSpace = space === 'local' ? 'local' : 'world';
        if (transformControls.space !== nextSpace) transformControls.setSpace(nextSpace);
        updateTransformSnap();
        if (transformControls.object !== targetRoot) transformControls.attach(targetRoot);
        gizmoHelper.visible = true;
      } else {
        if (transformControls.object !== undefined) transformControls.detach();
        gizmoHelper.visible = false;
        if (gizmoDragging) {
          gizmoDragging = false;
          controls.enabled = true;
        }
      }
    };
    syncGizmoRef.current = syncGizmo;

    const commitActorTransform = (actorIdx, root, mode) => {
      const currentShot = live.current.shot;
      const shotDuration = Number(currentShot?.duration) > 0 ? Number(currentShot.duration) : 1;
      const mappedSecs = remapTime(currentShot, live.current.seconds, shotDuration);
      const prog = currentShot?.speedCurve
        ? Math.max(0, Math.min(1, mappedSecs / shotDuration))
        : (live.current.progress ?? 0);
      const direction = currentShot?.characterMovement || 'still';
      const offset = [
        direction === 'left' ? -prog : direction === 'right' ? prog : 0,
        direction === 'forward' ? prog : 0,
      ];
      const stageSnap = normalizeStage(live.current.stage).snap;
      const effectiveSnap = live.current.snapEnabled !== ctrlHeldRef.current;
      const step = stageSnap || 0.25;
      const applySnap = (val, s) => (effectiveSnap && s > 0 ? Math.round(val / s) * s : val);
      const round3 = (v) => Math.round(v * 1000) / 1000;
      const x = round3(Math.max(-100, Math.min(100, applySnap(root.position.x + offset[0], step))));
      const y = round3(Math.max(-100, Math.min(100, applySnap(root.position.y, step))));
      const z = round3(Math.max(-100, Math.min(100, applySnap(root.position.z + offset[1], step))));
      const heading = root.rotation.y;

      if (live.current.onTransformActor) {
        live.current.onTransformActor(actorIdx, { mode, x, y, z, heading, seconds: mappedSecs });
        return;
      }
      if (live.current.onPathChange) {
        const pathEntry = currentShot?.actorPaths?.find((item) => item.actor === actorIdx);
        const existingKeys = (pathEntry?.keys || []).map(unpackActorKey);
        const time = Math.round(Math.min(shotDuration, Math.max(0, mappedSecs)) * 100) / 100;
        const rest = existingKeys.filter(([t]) => Math.abs(t - time) > 0.04);
        if (rest.length < 12) {
          const nextUnpacked = [...rest, [time, x, y, z]].sort((a, b) => a[0] - b[0]);
          const hasElev = nextUnpacked.some(([, , ky]) => Math.abs(ky) > 1e-4);
          const packed = nextUnpacked.map(([kt, kx, ky, kz]) => (hasElev ? [kt, kx, ky, kz] : [kt, kx, kz]));
          live.current.onPathChange(actorIdx, packed);
        }
        return;
      }
      localActorOverridesRef.current.set(actorIdx, { x, y, z, heading });
    };

    const onGizmoDraggingChanged = (event) => {
      const nextDragging = !!event.value;
      controls.enabled = !nextDragging;
      if (nextDragging) {
        gizmoDragging = true;
        gizmoGestureActive = true;
        markShadowsDirty();
        scheduleRender();
        return;
      }
      if (gizmoDragging && !nextDragging) {
        gizmoDragging = false;
        markShadowsDirty();
        const root = transformControls.object;
        const sel = live.current.selected;
        const mode = live.current.transformMode;
        const prop = sel != null ? live.current.props[sel] : null;
        if (root && root.userData.actorIndex !== undefined && !live.current.disabled) {
          commitActorTransform(root.userData.actorIndex, root, mode);
        } else if (root && root.userData.propIndex !== undefined && sel != null && prop && !prop.locked && !live.current.disabled) {
          const stageSnap = normalizeStage(live.current.stage).snap;
          const effectiveSnap = live.current.snapEnabled !== ctrlHeldRef.current;
          const patch = propPatchFromObject({
            mode,
            position: root.position.toArray(),
            rotationDeg: [
              THREE.MathUtils.radToDeg(root.rotation.x),
              THREE.MathUtils.radToDeg(root.rotation.y),
              THREE.MathUtils.radToDeg(root.rotation.z),
            ],
            scale: root.scale.toArray(),
            snap: effectiveSnap,
            gridSnap: stageSnap || 0.25,
          });
          if (patch) {
            if (live.current.onTransformProp) {
              live.current.onTransformProp(sel, patch);
            } else if (mode === 'translate' && live.current.onPlace) {
              live.current.onPlace(sel, { x: patch.x, y: patch.y });
            }
          }
        }
        scheduleRender();
      }
    };
    const onGizmoObjectChange = () => {
      markShadowsDirty();
      scheduleRender();
    };
    const onGizmoChange = () => {
      if (!inRender) scheduleRender();
    };
    transformControls.addEventListener('dragging-changed', onGizmoDraggingChanged);
    transformControls.addEventListener('objectChange', onGizmoObjectChange);
    transformControls.addEventListener('change', onGizmoChange);

    const ray = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    let down = null;
    const heldKeys = new Set();
    let flyRafId = 0;
    let lastFlyTs = 0;
    let rmbFlyActive = false;
    let lastPointerPos = null;

    const hasActiveMovementKey = () => {
      for (const code of heldKeys) {
        if (isDirectionalMovementCode(code, rightMouseDownRef.current)) return true;
      }
      return false;
    };

    const stopFlyLoop = () => {
      if (flyRafId) {
        cancelAnimationFrame(flyRafId);
        flyRafId = 0;
      }
      lastFlyTs = 0;
    };
    stopFlyRef.current = stopFlyLoop;

    const flyStepTick = (now) => {
      flyRafId = 0;
      if (cancelled || !activeRef.current || !hasActiveMovementKey() || live.current.cameraMode === 'stage') {
        stopFlyLoop();
        return;
      }
      const rawMs = lastFlyTs ? (now - lastFlyTs) : 16;
      lastFlyTs = now;
      const dt = Math.max(0.001, Math.min(0.05, rawMs / 1000));
      const step = computeFlyStep({
        keys: heldKeys,
        dt,
        cameraPosition: camera.position.toArray(),
        target: controls.target.toArray(),
      });
      if (step.moved) {
        programmaticNav = true;
        try {
          camera.position.fromArray(step.position);
          controls.target.fromArray(step.target);
          controls.update();
        } finally {
          programmaticNav = false;
        }
        scheduleRender();
      }
      if (hasActiveMovementKey()) {
        flyRafId = requestAnimationFrame(flyStepTick);
      } else {
        lastFlyTs = 0;
      }
    };

    const startFlyLoop = () => {
      if (flyRafId || cancelled || !activeRef.current || !hasActiveMovementKey() || live.current.cameraMode === 'stage') return;
      lastFlyTs = performance.now();
      flyRafId = requestAnimationFrame(flyStepTick);
    };

    const resolveSceneHit = (hit) => {
      if (!hit) return null;
      if (hit.object?.userData?.instancePropIndices && hit.instanceId != null) {
        const propIndex = hit.object.userData.instancePropIndices[hit.instanceId];
        if (propIndex !== undefined) return { kind: 'prop', index: propIndex };
      }
      let object = hit.object;
      while (object && object.parent && object.parent !== group && object.parent !== characters) {
        object = object.parent;
      }
      if (object?.parent === group && object.userData.propIndex !== undefined) {
        return { kind: 'prop', index: object.userData.propIndex };
      }
      if (object?.parent === characters && object.userData.actorIndex !== undefined) {
        return { kind: 'actor', index: object.userData.actorIndex };
      }
      return null;
    };

    const pickSceneTarget = ({ selectedProp, hasExternalActorSelect }) => {
      const pickables = [
        ...group.children.filter((root) => root.visible),
        ...(crossPropLayer.group.children.length ? [crossPropLayer.group] : []),
        ...characters.children.filter((root) => root.visible),
      ];
      const hits = ray.intersectObjects(pickables, true);
      const hit = hits[0];
      let resolved = resolveSceneHit(hit);
      // When a prop and actor share the exact same spot (e.g. both placed at origin) and the host
      // doesn't wire external actor selection, prefer the unselected overlapping prop on first click
      // while allowing subsequent clicks or unobstructed actors to select the actor directly.
      if (resolved?.kind === 'actor' && !hasExternalActorSelect) {
        const overlappingProp = hits.slice(1).find((candidate) => {
          const item = resolveSceneHit(candidate);
          if (item?.kind !== 'prop') return false;
          const propRoot = group.children[item.index];
          const actorRoot = characters.children[resolved.index];
          if (!propRoot || !actorRoot) return false;
          const sameFootprint = Math.hypot(
            propRoot.position.x - actorRoot.position.x,
            propRoot.position.z - actorRoot.position.z,
          ) <= 0.65;
          return sameFootprint && Math.abs(candidate.distance - hit.distance) <= 0.85;
        });
        const overlapResolved = overlappingProp ? resolveSceneHit(overlappingProp) : null;
        if (overlapResolved && selectedProp !== overlapResolved.index) {
          resolved = overlapResolved;
        }
      }
      return resolved;
    };

    const raycastBrushFloor = (e) => {
      const r = renderer.domElement.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(mouse, camera);
      if (!ray.ray.intersectPlane(brushFloorPlane, brushHitScratch)) return null;
      return { x: brushHitScratch.x, z: brushHitScratch.z };
    };

    const recomputeBrushPreview = () => {
      const b = live.current.brush;
      if (!b?.active || !brushState.points.length) return;
      const maxCount = Math.min(BRUSH_LIMITS.maxPerStroke, b.remainingProps);
      let sampled;
      if (b.mode === 'line') {
        const start = brushState.points[0];
        const end = brushState.points[brushState.points.length - 1];
        sampled = sampleLineStroke({
          start,
          end,
          template: b.preset,
          spacing: b.spacing,
          align: b.align,
          seed: brushState.seed,
          scaleJitter: 0,
          avoidCollisions: b.avoidCollisions,
          stage: live.current.stage,
          obstacles: brushState.obstacles,
          maxCount,
        });
        brushLineMesh.geometry.dispose();
        brushLineMesh.geometry = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(start.x, 0.06, start.z),
          new THREE.Vector3(end.x, 0.06, end.z),
        ]);
        brushLineMesh.visible = true;
      } else {
        sampled = sampleScatterStroke({
          points: brushState.points,
          template: b.preset,
          radius: b.radius,
          spacing: b.spacing,
          seed: brushState.seed,
          scaleJitter: 0.15,
          randomYaw: true,
          avoidCollisions: b.avoidCollisions,
          stage: live.current.stage,
          obstacles: brushState.obstacles,
          maxCount,
        });
        brushLineMesh.visible = false;
      }
      brushState.placements = sampled.placements;
      syncBrushGhostPlacements(b.preset, sampled.placements);
      setBrushPreviewCount(sampled.placements.length);
      scheduleRender();
    };

    const pointerDown = (e) => {
      el.focus({ preventScroll: true });
      if (!!e.ctrlKey !== ctrlHeldRef.current) {
        ctrlHeldRef.current = !!e.ctrlKey;
        updateSnapRef.current?.();
      }
      if (e.button === 2) {
        rightMouseDownRef.current = true;
        lastPointerPos = [e.clientX, e.clientY];
        rmbFlyActive = Boolean(e.altKey) || hasActiveMovementKey();
        if (rmbFlyActive) controls.enabled = false;
      }
      if (e.button === 0 && live.current.brush?.active && !gizmoDragging) {
        const pt = raycastBrushFloor(e);
        if (pt) {
          brushState.dragging = true;
          brushState.points = [pt];
          brushState.obstacles = collectSceneFootprints(live.current.plan, live.current.shot);
          brushState.seed = live.current.brush.seed;
          controls.enabled = false;
          brushOverlayGroup.visible = true;
          const r = live.current.brush.mode === 'line' ? 0.45 : live.current.brush.radius;
          brushRingMesh.position.set(pt.x, 0.04, pt.z);
          brushRingMesh.scale.set(r, r, 1);
          brushFillMesh.position.set(pt.x, 0.035, pt.z);
          brushFillMesh.scale.set(r, r, 1);
          recomputeBrushPreview();
          down = null;
          return;
        }
      }
      if (transformControls.dragging || (transformControls.object && transformControls.axis !== null)) {
        gizmoGestureActive = true;
      } else {
        gizmoGestureActive = false;
      }
      down = e.button === 0 ? [e.clientX, e.clientY] : null;
    };

    const onCanvasPointerMove = (e) => {
      const b = live.current.brush;
      if (!b?.active) {
        if (brushOverlayGroup.visible) {
          brushOverlayGroup.visible = false;
          scheduleRender();
        }
        return;
      }
      if (rightMouseDownRef.current) return;
      const pt = raycastBrushFloor(e);
      if (!pt) return;
      brushOverlayGroup.visible = true;
      const r = b.mode === 'line' ? 0.45 : b.radius;
      brushRingMesh.position.set(pt.x, 0.04, pt.z);
      brushRingMesh.scale.set(r, r, 1);
      brushFillMesh.position.set(pt.x, 0.035, pt.z);
      brushFillMesh.scale.set(r, r, 1);
      if (brushState.dragging) {
        if (b.mode === 'line') {
          if (brushState.points.length === 1) brushState.points.push(pt);
          else brushState.points[1] = pt;
          recomputeBrushPreview();
        } else {
          const prev = brushState.points[brushState.points.length - 1];
          if (!prev || Math.hypot(pt.x - prev.x, pt.z - prev.z) >= 0.35) {
            brushState.points.push(pt);
            recomputeBrushPreview();
          }
        }
      } else {
        scheduleRender();
      }
    };

    const onCanvasPointerLeave = () => {
      if (!brushState.dragging && brushOverlayGroup.visible) {
        brushOverlayGroup.visible = false;
        scheduleRender();
      }
    };

    const onWindowPointerMove = (e) => {
      if (!rightMouseDownRef.current) return;
      if (!rmbFlyActive) {
        lastPointerPos = [e.clientX, e.clientY];
        return;
      }
      if (live.current.cameraMode === 'stage') return;
      const prevX = lastPointerPos ? lastPointerPos[0] : e.clientX;
      const prevY = lastPointerPos ? lastPointerPos[1] : e.clientY;
      lastPointerPos = [e.clientX, e.clientY];
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      if (dx === 0 && dy === 0) return;

      const rot = computeLookRotation({
        offset: controls.target.clone().sub(camera.position).toArray(),
        deltaX: dx,
        deltaY: dy,
      });
      programmaticNav = true;
      try {
        controls.target.set(
          camera.position.x + rot.offset[0],
          camera.position.y + rot.offset[1],
          camera.position.z + rot.offset[2],
        );
        controls.update();
      } finally {
        programmaticNav = false;
      }
      if (orientationRef.current !== 'perspective') setOrientation('perspective');
      scheduleRender();
    };

    const finishBrushStroke = () => {
      if (!brushState.dragging) return;
      const placements = brushState.placements;
      const preset = live.current.brush?.preset;
      const commit = live.current.onCommitBrushBatch;
      cancelBrushStroke(false);
      if (placements.length && preset && commit) {
        const built = buildBrushProps(placements, preset, () => crypto.randomUUID());
        if (built.length) {
          commit(built);
          setBrushSeed((s) => ((s * 1664525 + 1013904223) >>> 0) % 99991 + 1);
        }
      }
    };

    const pointerUp = (e) => {
      if (e.button === 2) {
        rightMouseDownRef.current = false;
        rmbFlyActive = false;
        lastPointerPos = null;
        controls.enabled = !gizmoDragging;
        heldKeys.delete('KeyQ');
        if (!hasActiveMovementKey()) stopFlyLoop();
      }
      if (e.button !== 0) return;
      if (brushState.dragging) {
        finishBrushStroke();
        return;
      }
      if (gizmoGestureActive || transformControls.dragging) {
        gizmoGestureActive = false;
        down = null;
        return;
      }
      const {
        placing: isPlacing,
        selected: sel,
        disabled: isDis,
        onPlace: placeCb,
        onSelect: selectCb,
        onSelectActor: selectActorCb,
        props: propList,
      } = live.current;
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) {
        down = null;
        return;
      }
      down = null;
      const r = renderer.domElement.getBoundingClientRect();
      if (!r.width || !r.height) return;
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(mouse, camera);
      if (isPlacing && sel != null && !isDis && !propList[sel]?.locked) {
        const point = new THREE.Vector3();
        const planeY = floorPlaneHeight(propList[sel]);
        if (ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY), point)) {
          placeCb(sel, { x: point.x, y: -point.z });
          setPlacing(false);
        }
        return;
      }
      const resolved = pickSceneTarget({
        selectedProp: sel,
        hasExternalActorSelect: Boolean(selectActorCb),
      });
      if (resolved?.kind === 'prop') {
        setSelectionTarget('prop');
        setLocalSelectedActor(null);
        selectActorCb?.(null);
        selectCb?.(resolved.index);
      } else if (resolved?.kind === 'actor') {
        setSelectionTarget('actor');
        setLocalSelectedActor(resolved.index);
        if (selectActorCb) {
          selectCb?.(null);
          selectActorCb(resolved.index);
        }
      }
    };

    const doubleClick = (e) => {
      if (live.current.placing) return;
      const r = renderer.domElement.getBoundingClientRect();
      if (!r.width || !r.height) return;
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(mouse, camera);
      const resolved = pickSceneTarget({
        selectedProp: live.current.selected,
        hasExternalActorSelect: Boolean(live.current.onSelectActor),
      });
      if (resolved?.kind === 'prop' && live.current.props[resolved.index]) {
        setSelectionTarget('prop');
        setLocalSelectedActor(null);
        live.current.onSelectActor?.(null);
        live.current.onSelect?.(resolved.index);
        navigation.current?.frameSelected(resolved.index);
      } else if (resolved?.kind === 'actor' && live.current.people?.[resolved.index]) {
        setSelectionTarget('actor');
        setLocalSelectedActor(resolved.index);
        if (live.current.onSelectActor) {
          live.current.onSelect?.(null);
          live.current.onSelectActor(resolved.index);
        }
        frameActor(resolved.index);
      }
    };

    const onWindowPointerUp = (e) => {
      if (e.button === 0 && brushState.dragging) {
        finishBrushStroke();
      }
      if (e.button === 2) {
        rightMouseDownRef.current = false;
        rmbFlyActive = false;
        lastPointerPos = null;
        controls.enabled = !gizmoDragging;
        heldKeys.delete('KeyQ');
        if (!hasActiveMovementKey()) stopFlyLoop();
      }
    };

    const onWindowKeyDown = (e) => {
      const nextCtrl = !!e.ctrlKey;
      if (nextCtrl !== ctrlHeldRef.current) {
        ctrlHeldRef.current = nextCtrl;
        updateSnapRef.current?.();
      }
      if (!activeRef.current || e.defaultPrevented || el.offsetParent === null) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const targetEl = e.target;
      if (targetEl?.closest?.('input, textarea, select, [contenteditable]')) return;

      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.shiftKey) {
        heldKeys.add(e.code === 'ShiftRight' ? 'ShiftRight' : 'ShiftLeft');
      }

      const lower = e.key.toLowerCase();

      // Movement keys (WASD / QE when RMB held / Arrow keys) -> smooth delta-time rAF loop
      const isArrow = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key);
      if (isArrow && targetEl?.closest?.('[role="separator"], [role="radiogroup"], [role="radio"], [role="slider"], button, summary')) {
        return;
      }

      if (rightMouseDownRef.current && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'].includes(e.code)) {
        rmbFlyActive = true;
        controls.enabled = false;
      }

      if (isDirectionalMovementCode(e.code, rightMouseDownRef.current)) {
        e.preventDefault();
        if (rightMouseDownRef.current) e.stopPropagation();
        if (live.current.cameraMode === 'stage') {
          savedOrbitPoseRef.current = null;
          if (camera.fov !== 45) {
            camera.fov = 45;
            camera.updateProjectionMatrix();
          }
          setCameraMode('orbit');
        }
        if (!e.repeat && isArrow) {
          const pan = computeArrowPan({
            key: e.key,
            shiftKey: e.shiftKey,
            cameraPosition: camera.position.toArray(),
            target: controls.target.toArray(),
          });
          if (pan) {
            programmaticNav = true;
            try {
              camera.position.fromArray(pan.position);
              controls.target.fromArray(pan.target);
              controls.update();
            } finally {
              programmaticNav = false;
            }
            scheduleRender();
          }
        }
        heldKeys.add(e.code);
        startFlyLoop();
        return;
      }

      if (e.key === 'Escape') {
        if (brushState.dragging) {
          e.stopPropagation();
          cancelBrushStroke(false);
          return;
        }
        if (live.current.brush?.active) {
          e.stopPropagation();
          cancelBrushStroke(true);
          clearBrushGhostMeshes();
          setBrushActive(false);
          return;
        }
        if (live.current.placing) {
          e.stopPropagation();
          setPlacing(false);
          return;
        }
        if (live.current.transformMode !== 'select' && el.closest('.ss-design-view')?.contains(targetEl)) {
          e.stopPropagation();
          setTransformMode('select');
          return;
        }
        return;
      }

      if (lower === 'b' && live.current.onCommitBrushBatch && !live.current.disabled && !live.current.isPlaying) {
        e.preventDefault();
        if (live.current.brush?.active) {
          cancelBrushStroke(true);
          clearBrushGhostMeshes();
          setBrushActive(false);
        } else if (live.current.brush?.remainingProps > 0) {
          setPlacing(false);
          setTransformMode('select');
          setBrushActive(true);
        }
        return;
      }

      if (e.key === '1' || lower === 'q') {
        e.preventDefault();
        setTransformMode('select');
        return;
      }
      if (e.key === '2' || lower === 'g') {
        e.preventDefault();
        setTransformMode('translate');
        return;
      }
      if (e.key === '3' || lower === 'r') {
        e.preventDefault();
        setTransformMode('rotate');
        return;
      }
      if (e.key === '4' || lower === 't') {
        e.preventDefault();
        setTransformMode('scale');
        return;
      }
      if (lower === 'l') {
        e.preventDefault();
        setTransformSpace((prev) => (prev === 'world' ? 'local' : 'world'));
        return;
      }
      if (lower === 'x') {
        e.preventDefault();
        setSnapEnabled((prev) => !prev);
        return;
      }
      if (lower === 'f') {
        e.preventDefault();
        if (live.current.selected != null || live.current.selectedActor != null) navigation.current?.frameSelected();
        else navigation.current?.frameScene();
        return;
      }
      if (e.key === 'Home') {
        if (targetEl?.closest?.('[role="separator"], [role="slider"]')) return;
        e.preventDefault();
        navigation.current?.frameScene();
        return;
      }
      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
        e.preventDefault();
        navigation.current?.zoomBy('in');
        return;
      }
      if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        navigation.current?.zoomBy('out');
      }
    };

    const onWindowKeyUp = (e) => {
      const nextCtrl = !!e.ctrlKey;
      if (nextCtrl !== ctrlHeldRef.current) {
        ctrlHeldRef.current = nextCtrl;
        updateSnapRef.current?.();
      }
      heldKeys.delete(e.code);
      if (!e.shiftKey) {
        heldKeys.delete('ShiftLeft');
        heldKeys.delete('ShiftRight');
      }
      if (!hasActiveMovementKey()) stopFlyLoop();
    };

    const onWindowBlur = () => {
      if (brushState.dragging) cancelBrushStroke(true);
      heldKeys.clear();
      stopFlyLoop();
      rightMouseDownRef.current = false;
      rmbFlyActive = false;
      lastPointerPos = null;
      controls.enabled = !gizmoDragging;
      if (ctrlHeldRef.current) {
        ctrlHeldRef.current = false;
        updateSnapRef.current?.();
      }
    };

    renderer.domElement.addEventListener('pointerdown', pointerDown);
    renderer.domElement.addEventListener('pointermove', onCanvasPointerMove);
    renderer.domElement.addEventListener('pointerleave', onCanvasPointerLeave);
    renderer.domElement.addEventListener('pointerup', pointerUp);
    renderer.domElement.addEventListener('dblclick', doubleClick);
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('keydown', onWindowKeyDown);
    window.addEventListener('keyup', onWindowKeyUp);
    window.addEventListener('blur', onWindowBlur);

    const syncSize = () => {
      if (el.clientWidth && el.clientHeight) {
        renderer.setSize(el.clientWidth, el.clientHeight);
        camera.aspect = el.clientWidth / el.clientHeight;
        camera.updateProjectionMatrix();
      }
      if (renderSessionSize) return;
      const viewfinder = shotHost.current;
      if (viewfinder?.clientWidth && viewfinder.clientHeight) {
        const width = Math.min(viewfinder.clientWidth, viewfinder.clientHeight * 16 / 9);
        preview.setSize(width, width * 9 / 16);
      }
    };

    const resize = new ResizeObserver(() => {
      syncSize();
      scheduleRender();
    });
    resize.observe(el);
    if (shotHost.current) resize.observe(shotHost.current);

    let lastCameraSample = null;
    const depthBlack = new THREE.Color(0x000000);
    const labelWorldVec = new THREE.Vector3();
    const labelCamVec = new THREE.Vector3();
    const labelProjVec = new THREE.Vector3();

    const updateProjectedLabels = () => {
      const layer = labelsLayerRef.current;
      if (!layer) return;
      if (!live.current.showLabels || !el.clientWidth || !el.clientHeight) {
        if (layer.childElementCount > 0) layer.replaceChildren();
        return;
      }
      const { people, props, selected: sel, selectedActor: actorSel, assignedCamera, cameraMode: cMode } = live.current;
      const priorityItems = [];
      const selectedPropItems = [];
      const unselectedPropItems = [];
      characters.children.forEach((root, index) => {
        if (!root.visible) return;
        root.updateMatrixWorld();
        labelWorldVec.set(0, (root.userData.height || 1.72) + 0.16, 0).applyMatrix4(root.matrixWorld);
        if (labelCamVec.copy(labelWorldVec).applyMatrix4(camera.matrixWorldInverse).z >= -camera.near) return;
        labelProjVec.copy(labelWorldVec).project(camera);
        priorityItems.push({
          id: `actor:${index}`,
          text: people?.[index]?.name || `Actor ${index + 1}`,
          kind: 'actor',
          selected: actorSel === index,
          ndcX: labelProjVec.x,
          ndcY: labelProjVec.y,
          ndcZ: labelProjVec.z,
        });
      });
      if (cMode === 'orbit') {
        labelWorldVec.set(shotCamera.position.x, shotCamera.position.y + 0.32, shotCamera.position.z);
        if (labelCamVec.copy(labelWorldVec).applyMatrix4(camera.matrixWorldInverse).z < -camera.near) {
          labelProjVec.copy(labelWorldVec).project(camera);
          priorityItems.push({
            id: 'cam:stage',
            text: assignedCamera?.name ? `STAGE CAM · ${assignedCamera.name}` : 'STAGE CAM',
            kind: 'camera',
            selected: false,
            ndcX: labelProjVec.x,
            ndcY: labelProjVec.y,
            ndcZ: labelProjVec.z,
          });
        }
      }
      group.children.forEach((root, index) => {
        if (!root.visible) return;
        const prop = props?.[index];
        const lb = root.userData.localBounds || { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };
        root.updateMatrixWorld();
        labelWorldVec.set(
          (lb.min[0] + lb.max[0]) * 0.5,
          lb.max[1] + 0.14,
          (lb.min[2] + lb.max[2]) * 0.5,
        ).applyMatrix4(root.matrixWorld);
        if (labelCamVec.copy(labelWorldVec).applyMatrix4(camera.matrixWorldInverse).z >= -camera.near) return;
        const distSq = labelCamVec.lengthSq();
        labelProjVec.copy(labelWorldVec).project(camera);
        const isSelected = actorSel == null && sel === index;
        const entry = {
          id: `prop:${index}`,
          text: prop?.name || `${prop?.kind || 'Prop'} ${index + 1}`,
          kind: 'prop',
          selected: isSelected,
          ndcX: labelProjVec.x,
          ndcY: labelProjVec.y,
          ndcZ: labelProjVec.z,
          distSq,
        };
        if (isSelected) selectedPropItems.push(entry);
        else unselectedPropItems.push(entry);
      });
      unselectedPropItems.sort((a, b) => a.distSq - b.distSq);
      const raw = [...selectedPropItems, ...priorityItems, ...unselectedPropItems.slice(0, 6)];
      const placed = layoutProjectedLabels(raw, el.clientWidth, el.clientHeight, { maxLabels: 12 });
      const existing = new Map();
      for (const child of Array.from(layer.children)) {
        existing.set(child.dataset.labelId, child);
      }
      const keep = new Set();
      for (const item of placed) {
        keep.add(item.id);
        let node = existing.get(item.id);
        if (!node) {
          node = document.createElement('span');
          node.dataset.labelId = item.id;
          layer.appendChild(node);
        }
        const nextClass = `ss-3d-label${item.kind === 'camera' ? ' is-camera' : ''}${item.selected ? ' is-selected' : ''}`;
        if (node.className !== nextClass) node.className = nextClass;
        if (node.textContent !== item.text) node.textContent = item.text;
        const nextLeft = `${item.x}px`;
        const nextTop = `${item.y}px`;
        if (node.style.left !== nextLeft) node.style.left = nextLeft;
        if (node.style.top !== nextTop) node.style.top = nextTop;
      }
      for (const [key, node] of existing.entries()) {
        if (!keep.has(key)) node.remove();
      }
    };

    // captureFrame: true returns the shot camera as a JPEG (or PNG when at.format === 'png'). `at` = { shot, progress, seconds }
    // renders another moment or shot for that one capture (framing check #192 or Three.js render); the next frame shows live state again.
    const render = (captureFrame = false, at = null) => {
      inRender = true;
      const showGizmo = gizmoHelper.visible;
      try {
        const now = at?.shot
          ? { ...live.current, ...at, assignedCamera: live.current.cameras?.find((c) => c.id === at.shot.cameraId) }
          : live.current;
        const { displayMode: mode, lighting, renderStyle, shot: currentShot, props, selected: sel, selectedActor: actorSel, assignedCamera } = now;
        const styleSpec = resolveRenderStyle(renderStyle);
        // Apply the review look to both cameras without changing any imported material.
        scene.overrideMaterial = mode === 'blockout' ? blockout : mode === 'clay' ? clay : null;
        const preset = resolveLightingPreset(lighting);
        const isDusk = preset.keyName === 'dusk';
        const weatherSample = syncWeatherVisuals(live.current.weather, now.seconds, mode, live.current.setting !== 'interior');
        scene.background.set(preset.sky);
        scene.fog = getFog(computeWeatherFog(preset.fog, live.current.weather, preset.sky));
        renderer.toneMappingExposure = preset.exposure * styleSpec.exposureBoost;
        preview.toneMappingExposure = preset.exposure * styleSpec.exposureBoost;
        ambient.color.set(preset.hemi.sky);
        ambient.groundColor.set(preset.hemi.ground);
        ambient.intensity = preset.hemi.intensity;
        keyLight.color.set(preset.key.color);
        keyLight.intensity = preset.key.intensity;
        keyLight.position.set(...preset.key.position);
        fillLight.color.set(preset.fill.color);
        fillLight.intensity = preset.fill.intensity;
        fillLight.position.set(...preset.fill.position);
        rimLight.color.set(preset.rim.color);
        rimLight.intensity = preset.rim.intensity * styleSpec.rimBoost;
        rimLight.position.set(...preset.rim.position);
        rimLight.target.position.set(0, preset.keyName === 'moonlight' ? 8 : 1.5, 0);
        floorMat.color.set(preset.floor);
        if (weatherSample.wetness > 0) {
          floorMat.color.multiplyScalar(weatherSample.albedoScale);
        }
        floorMat.roughness = Math.max(0.08, 0.92 * weatherSample.roughnessScale);
        grid.material.color.set(preset.gridMajor);
        minorGrid.material.color.set(preset.gridMinor);

        const stageObj = normalizeStage(live.current.stage);
        controls.maxDistance = Math.max(120, Math.max(stageObj.width, stageObj.depth) * 4);

        if (lastStage !== live.current.stage || grid.geometry.attributes.position === undefined) {
          lastStage = live.current.stage;
          const { width, depth, spacing, grid: visible } = normalizeStage(lastStage);
          const majorLines = [];
          const minorLines = [];
          const majorEvery = Math.max(1, Math.round(5 / Math.max(0.25, spacing)));
          for (let i = -Math.floor(width / (2 * spacing)); i <= Math.floor(width / (2 * spacing)); i++) {
            const target = i % majorEvery === 0 ? majorLines : minorLines;
            target.push(i * spacing, 0.02, -depth / 2, i * spacing, 0.02, depth / 2);
          }
          for (let i = -Math.floor(depth / (2 * spacing)); i <= Math.floor(depth / (2 * spacing)); i++) {
            const target = i % majorEvery === 0 ? majorLines : minorLines;
            target.push(-width / 2, 0.02, i * spacing, width / 2, 0.02, i * spacing);
          }
          grid.geometry.dispose();
          grid.geometry = new THREE.BufferGeometry();
          if (majorLines.length) grid.geometry.setAttribute('position', new THREE.Float32BufferAttribute(majorLines, 3));
          minorGrid.geometry.dispose();
          minorGrid.geometry = new THREE.BufferGeometry();
          if (minorLines.length) minorGrid.geometry.setAttribute('position', new THREE.Float32BufferAttribute(minorLines, 3));
          const show = lastStage ? visible : !isDusk;
          grid.visible = show;
          minorGrid.visible = show;
          const floorSpan = Math.max(width, depth) * 1.45;
          floorMesh.scale.set(floorSpan, floorSpan, 1);
          const halfShadow = Math.max(14, Math.max(width, depth) * 0.65);
          keyLight.shadow.camera.left = -halfShadow;
          keyLight.shadow.camera.right = halfShadow;
          keyLight.shadow.camera.top = halfShadow;
          keyLight.shadow.camera.bottom = -halfShadow;
          keyLight.shadow.camera.updateProjectionMatrix();
          markShadowsDirty();
        } else if (!lastStage) {
          grid.visible = !isDusk;
          minorGrid.visible = !isDusk;
        }
        floorMesh.visible = mode === 'materials';

        const hingeVerts = [];
        syncPropMeshes(props, at?.clean ? -1 : sel, at, hingeVerts);

        const hingeSignature = hingeVerts.length ? hingeVerts.map((n) => Math.round(n * 1000)).join(',') : '';
        if (hingeSignature !== lastHingeSignature) {
          lastHingeSignature = hingeSignature;
          hingeLines.geometry.dispose();
          hingeLines.geometry = new THREE.BufferGeometry();
          if (hingeVerts.length) hingeLines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(hingeVerts, 3));
        }
        hingeLines.visible = hingeVerts.length > 0;

        const actorPositions = syncActors(now, !at, at);
        const crowdDuration = Number(currentShot?.duration) > 0 ? Number(currentShot.duration) : 1;
        const crowdSeconds = remapTime(currentShot, now.seconds, crowdDuration);
        const prevCrowdSig = lastCrowdSignature;
        syncCrowds(live.current.crowds, crowdSeconds, mode, styleSpec.contactShadow);
        if (lastCrowdSignature !== prevCrowdSig) bumpGeometryVersion(dirtyState);

        const nextStyleKey = computeRenderStyleKey({
          styleId: styleSpec.id || '',
          displayMode: mode,
          geometryVersion: dirtyState.geometryVersion,
        });
        if (shouldApplyRenderStyle(dirtyState, nextStyleKey)) {
          applyRenderStyleMaterials([group, crossPropLayer.group, characters, crowdsGroup], styleSpec, mode);
        }

        const selectedRoot = sel != null ? group.children[sel] : null;
        const selectedActorRoot = actorSel != null ? characters.children[actorSel] : null;
        const highlightRoot = selectedActorRoot?.visible ? selectedActorRoot : (selectedRoot?.visible ? selectedRoot : null);
        const nextFocusKey = computeFocusBoundsKey({
          rootId: highlightRoot?.uuid || '',
          clean: Boolean(at?.clean),
          position: highlightRoot ? [highlightRoot.position.x, highlightRoot.position.y, highlightRoot.position.z] : null,
          rotation: highlightRoot ? [highlightRoot.rotation.x, highlightRoot.rotation.y, highlightRoot.rotation.z] : null,
          scale: highlightRoot ? [highlightRoot.scale.x, highlightRoot.scale.y, highlightRoot.scale.z] : null,
          geometryVersion: dirtyState.geometryVersion,
        });
        if (!highlightRoot || at?.clean) {
          focusBounds.visible = false;
          selectionRing.visible = false;
          dirtyState.focusKey = nextFocusKey;
        } else if (shouldRecomputeFocusBounds(dirtyState, nextFocusKey)) {
          highlightRoot.updateMatrixWorld(true);
          focusBounds.box.setFromObject(highlightRoot);
          focusBounds.visible = !focusBounds.box.isEmpty();
          selectionRing.visible = false;
          if (focusBounds.visible) {
            const center = focusBounds.box.getCenter(new THREE.Vector3());
            const size = focusBounds.box.getSize(new THREE.Vector3());
            const radius = Math.max(0.55, Math.hypot(size.x, size.z) * 0.56);
            selectionRing.position.set(center.x, Math.max(0.03, focusBounds.box.min.y + 0.025), center.z);
            selectionRing.scale.set(radius, radius, 1);
            selectionRing.visible = true;
          }
        }

        const resolvedShotIndex = at?.shot
          ? Math.max(0, (live.current.shots || []).findIndex((item) => item === at.shot || (at.shot.id && item.id === at.shot.id)))
          : (now.shotIndex ?? 0);
        const cam = cameraAt(assignedCamera, currentShot, now.seconds, actorPositions, resolvedShotIndex);
        lastCameraSample = {
          position: cam.position.map((n) => Math.round(n * 1000) / 1000),
          target: cam.target.map((n) => Math.round(n * 1000) / 1000),
          fov: Math.round(cam.fov * 100) / 100,
        };
        shotCamera.up.set(0, 1, 0);
        shotCamera.position.set(cam.position[0], cam.position[1], cam.position[2]);
        shotCamera.lookAt(cam.target[0], cam.target[1], cam.target[2]);
        if (Number.isFinite(cam.roll) && Math.abs(cam.roll) > 1e-6) {
          shotCamera.rotateZ(THREE.MathUtils.degToRad(cam.roll));
        }
        const fov = cam.fov;
        const near = assignedCamera?.near ?? 0.1;
        const far = assignedCamera?.far ?? 2000;
        if (shotCamera.fov !== fov || shotCamera.near !== near || shotCamera.far !== far) {
          Object.assign(shotCamera, { fov, near, far });
          shotCamera.updateProjectionMatrix();
        }
        shotCamera.updateMatrixWorld();
        helper.update();

        if (!captureFrame && !at && live.current.cameraMode === 'stage') {
          programmaticNav = true;
          try {
            camera.position.set(cam.position[0], cam.position[1], cam.position[2]);
            controls.target.set(cam.target[0], cam.target[1], cam.target[2]);
            if (camera.fov !== fov) {
              camera.fov = fov;
              camera.updateProjectionMatrix();
            }
          } finally {
            programmaticNav = false;
          }
        }

        const controlsMoved = controls.update();
        if (!at?.clean && el.clientWidth) {
          const prevHelperVis = helper.visible;
          if (live.current.cameraMode === 'stage') helper.visible = false;
          if (shadowsDirtyRef.current) {
            renderer.shadowMap.needsUpdate = true;
            shadowsDirtyRef.current = false;
          }
          renderer.render(scene, camera);
          helper.visible = prevHelperVis;

          if (telemetryRef.current) {
            const tel = formatCameraTelemetry({
              position: camera.position.toArray(),
              target: controls.target.toArray(),
              fovDeg: camera.fov,
            });
            if (telemetryRef.current.textContent !== tel.text) telemetryRef.current.textContent = tel.text;
          }
          if (shotFocalRef.current) {
            const shotMm = `${Math.round(Math.max(8, Math.min(300, mmForFov(shotCamera.fov))))}mm`;
            if (shotFocalRef.current.textContent !== shotMm) shotFocalRef.current.textContent = shotMm;
          }
          updateProjectedLabels();
        }

        const propTransformKey = group.children.map((r) => `${r.visible ? 1 : 0}:${Math.round(r.position.x * 100)},${Math.round(r.position.y * 100)},${Math.round(r.position.z * 100)},${Math.round(r.rotation.y * 100)},${Math.round(r.scale.x * 100)}`).join(';');
        const actorTransformKey = actorPositions.map((p) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)},${Math.round(p[2] * 100)}`).join(';');
        const previewKey = computePreviewRenderKey({
          lighting: lighting || '',
          renderStyle: styleSpec.id || '',
          displayMode: mode,
          stageKey: `${stageObj.width}x${stageObj.depth}:${live.current.setting || ''}`,
          weatherKey: live.current.weather ? `${live.current.weather.kind}:${live.current.weather.intensity}:${live.current.weather.wind}:${live.current.weather.wetness}:${Math.round(now.seconds * 30)}` : '',
          crowdKey: live.current.crowds?.length ? `${lastCrowdSignature}:${Math.round(crowdSeconds * 30)}` : '',
          shotCameraPose: { ...lastCameraSample, roll: Math.round((Number(cam.roll) || 0) * 100) / 100 },
          propTransformKey,
          actorTransformKey,
          previewWidth: preview.domElement.width,
          previewHeight: preview.domElement.height,
          geometryVersion: dirtyState.geometryVersion,
        });
        const needPreviewRender = shouldRenderShotPreview(dirtyState, previewKey, {
          captureFrame,
          at,
          cameraMode: live.current.cameraMode,
          previewShadowsDirty: previewShadowsDirtyRef.current,
          hasPreviewHost: Boolean(shotHost.current?.clientWidth),
        });

        let image;
        if (needPreviewRender) {
          helper.visible = false;
          axes.visible = false;
          gizmoHelper.visible = false;
          const showGrid = grid.visible;
          const showMinorGrid = minorGrid.visible;
          const showHinges = hingeLines.visible;
          const showRing = selectionRing.visible;
          const showFocus = focusBounds.visible;
          const showBrush = brushOverlayGroup.visible;
          grid.visible = false;
          minorGrid.visible = false;
          hingeLines.visible = false;
          focusBounds.visible = false;
          selectionRing.visible = false;
          brushOverlayGroup.visible = false;
          if (at || previewShadowsDirtyRef.current) {
            preview.shadowMap.needsUpdate = true;
            if (!at) previewShadowsDirtyRef.current = false;
          }
          preview.render(scene, shotCamera);
          if (at) {
            shadowsDirtyRef.current = true;
            previewShadowsDirtyRef.current = true;
          }
          if (captureFrame === true) {
            if (at?.format === 'rgba') {
              const w = at.width || 1280;
              const h = at.height || 720;
              if (preview.domElement.width !== w || preview.domElement.height !== h) {
                preview.setSize(w, h, false);
                preview.render(scene, shotCamera);
              }
              image = readWebGLRgbaFrame(preview, w, h, at.rgbaBuffer);
            } else if (at?.format === 'png') {
              const w = at.width || 1280;
              const h = at.height || 720;
              const rw = preview.domElement.width;
              const rh = preview.domElement.height;
              if (rw === w && rh === h) {
                image = preview.domElement.toDataURL('image/png');
              } else {
                const scratch = at.pngCanvas ?? document.createElement('canvas');
                scratch.width = w;
                scratch.height = h;
                const ctx = scratch.getContext('2d');
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(preview.domElement, 0, 0, w, h);
                image = scratch.toDataURL('image/png');
              }
            } else {
              const canvas = at?.canvas ?? document.createElement('canvas');
              if (!at?.canvas) { canvas.width = 640; canvas.height = 360; }
              const [x, w, h] = at?.canvas ? [at.x, at.width, at.height] : [0, 640, 360];
              canvas.getContext('2d').drawImage(preview.domElement, x, 0, w, h);
              image = at?.canvas ? true : canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
            }
          }
          helper.visible = true;
          grid.visible = showGrid;
          minorGrid.visible = showMinorGrid;
          hingeLines.visible = showHinges;
          focusBounds.visible = showFocus;
          selectionRing.visible = showRing;
          brushOverlayGroup.visible = showBrush;
          axes.visible = true;
          gizmoHelper.visible = showGizmo;
        }
        if (captureFrame === true) return image;
        return controlsMoved;
      } finally {
        gizmoHelper.visible = showGizmo;
        inRender = false;
      }
    };

    const tick = () => {
      id = 0;
      if (cancelled || !activeRef.current) return;
      if (render(false, null)) scheduleRender();
    };

    const capture = (at) => {
      if (!at?.frames) return render(true, at);
      // Framing strip: each moment drawn side by side into one picture, plus each frame on its own.
      const width = at.width ?? 426;
      const height = Math.round(width * 9 / 16);
      const strip = document.createElement('canvas');
      strip.width = width * at.frames.length;
      strip.height = height;
      const frames = at.frames.map(({ progress: p, seconds: s }, i) => {
        render(true, { shot: at.shot, progress: p, seconds: s, canvas: strip, x: i * width, width, height });
        const one = document.createElement('canvas');
        one.width = width;
        one.height = height;
        one.getContext('2d').drawImage(strip, i * width, 0, width, height, 0, 0, width, height);
        return one.toDataURL('image/jpeg', 0.85);
      });
      return { frames, strip: strip.toDataURL('image/jpeg', 0.8).split(',')[1] };
    };

    let pngScratch = null;
    let rgbaScratch = null;
    let renderSessionDepth = null;
    capture.beginRenderSession = (width = 1280, height = 720, { includeDepth = false, depthRange = null } = {}) => {
      const styleSpec = resolveRenderStyle(live.current.renderStyle);
      const scale = styleSpec.pixelScale || 1;
      const rw = Math.max(64, Math.round(width * scale));
      const rh = Math.max(36, Math.round(height * scale));
      renderSessionSize = { width, height, rw, rh };
      preview.setPixelRatio(1);
      preview.setSize(rw, rh, false);
      shotCamera.aspect = width / height;
      shotCamera.updateProjectionMatrix();
      pngScratch = document.createElement('canvas');
      pngScratch.width = width;
      pngScratch.height = height;
      rgbaScratch = new Uint8Array(width * height * 4);
      if (renderSessionDepth?.material) {
        renderSessionDepth.material.dispose();
        renderSessionDepth = null;
      }
      if (includeDepth) {
        renderSessionDepth = {
          includeDepth: true,
          depthRange,
          material: new THREE.ShaderMaterial({
            vertexShader: DEPTH_VERT_SHADER,
            fragmentShader: DEPTH_FRAG_SHADER,
            uniforms: {
              uNear: { value: 3.5 },
              uFar: { value: 40.0 },
            },
          }),
          scratch: null,
        };
      }
    };
    capture.captureRgbaFrame = ({ shot: s, shotIndex: si, seconds: sec, progress: p }) => {
      const targetSize = renderSessionSize || { width: 1280, height: 720, rw: 1280, rh: 720 };
      const frame = render(true, {
        shot: s,
        shotIndex: si,
        seconds: sec,
        progress: p,
        clean: true,
        format: 'rgba',
        width: targetSize.width,
        height: targetSize.height,
        rgbaBuffer: rgbaScratch,
      });
      if (frame?.bytes) rgbaScratch = frame.bytes;
      return {
        bytes: frame.bytes,
        width: frame.width,
        height: frame.height,
        format: 'rgba',
        camera: lastCameraSample,
      };
    };
    capture.capturePngFrame = ({ shot: s, shotIndex: si, seconds: sec, progress: p }) => {
      const targetSize = renderSessionSize || { width: 1280, height: 720, rw: 1280, rh: 720 };
      const styleSpec = resolveRenderStyle(live.current.renderStyle);
      const scale = styleSpec.pixelScale || 1;
      const nextRw = Math.max(64, Math.round(targetSize.width * scale));
      const nextRh = Math.max(36, Math.round(targetSize.height * scale));
      if (targetSize.rw !== nextRw || targetSize.rh !== nextRh) {
        targetSize.rw = nextRw;
        targetSize.rh = nextRh;
        preview.setSize(nextRw, nextRh, false);
      }
      const dataUrl = render(true, {
        shot: s,
        shotIndex: si,
        seconds: sec,
        progress: p,
        clean: true,
        format: 'png',
        width: targetSize.width,
        height: targetSize.height,
        pngCanvas: pngScratch,
      });

      let depthDataUrl = '';
      if (renderSessionDepth?.includeDepth && renderSessionDepth.material) {
        const depthBox = new THREE.Box3();
        for (const root of group.children) {
          if (!root.visible) continue;
          root.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(root);
          if (!box.isEmpty()) {
            depthBox.union(box);
          } else if (root.userData.localBounds) {
            const { min, max } = root.userData.localBounds;
            depthBox.expandByPoint(new THREE.Vector3(...min).applyMatrix4(root.matrixWorld));
            depthBox.expandByPoint(new THREE.Vector3(...max).applyMatrix4(root.matrixWorld));
          }
        }
        if (characters.visible) {
          characters.updateMatrixWorld(true);
          const actorBox = new THREE.Box3().setFromObject(characters);
          if (!actorBox.isEmpty()) depthBox.union(actorBox);
        }
        if (crowdsGroup.visible && crowdsGroup.children.length) {
          crowdsGroup.updateMatrixWorld(true);
          const crowdBox = new THREE.Box3().setFromObject(crowdsGroup);
          if (!crowdBox.isEmpty()) depthBox.union(crowdBox);
        }
        const range = computeDepthRange({
          cameraPosition: shotCamera.position.toArray(),
          cameraTarget: lastCameraSample?.target || [0, 1, 0],
          boundsMin: depthBox.isEmpty() ? null : depthBox.min.toArray(),
          boundsMax: depthBox.isEmpty() ? null : depthBox.max.toArray(),
          depthRange: renderSessionDepth.depthRange,
        });
        renderSessionDepth.material.uniforms.uNear.value = range.near;
        renderSessionDepth.material.uniforms.uFar.value = range.far;

        const prevBg = scene.background;
        const prevFog = scene.fog;
        const prevOverride = scene.overrideMaterial;
        const prevToneMapping = preview.toneMapping;
        const prevHelperVis = helper.visible;
        const prevGridVis = grid.visible;
        const prevMinorGridVis = minorGrid.visible;
        const prevHingeVis = hingeLines.visible;
        const prevFocusVis = focusBounds.visible;
        const prevRingVis = selectionRing.visible;
        const prevAxesVis = axes.visible;
        const prevGizmoVis = gizmoHelper.visible;
        const prevActorShadowsVis = actorShadows.visible;
        const prevFloorVis = floorMesh.visible;
        const prevBrushVis = brushOverlayGroup.visible;
        const prevExcluded = [];
        const resizedForDepth = targetSize.rw !== targetSize.width || targetSize.rh !== targetSize.height;

        try {
          scene.traverse((obj) => {
            if (obj.userData?.excludeFromDepth && obj.visible) {
              prevExcluded.push(obj);
              obj.visible = false;
            }
          });
          helper.visible = false;
          grid.visible = false;
          minorGrid.visible = false;
          hingeLines.visible = false;
          focusBounds.visible = false;
          selectionRing.visible = false;
          axes.visible = false;
          gizmoHelper.visible = false;
          actorShadows.visible = false;
          floorMesh.visible = false;
          brushOverlayGroup.visible = false;
          scene.background = depthBlack;
          scene.fog = null;
          scene.overrideMaterial = renderSessionDepth.material;
          preview.toneMapping = THREE.NoToneMapping;
          if (resizedForDepth) preview.setSize(targetSize.width, targetSize.height, false);
          preview.render(scene, shotCamera);
          if (preview.domElement.width === targetSize.width && preview.domElement.height === targetSize.height) {
            depthDataUrl = preview.domElement.toDataURL('image/png');
          } else {
            const dScratch = renderSessionDepth.scratch ?? document.createElement('canvas');
            renderSessionDepth.scratch = dScratch;
            dScratch.width = targetSize.width;
            dScratch.height = targetSize.height;
            const dCtx = dScratch.getContext('2d');
            dCtx.imageSmoothingEnabled = false;
            dCtx.drawImage(preview.domElement, 0, 0, targetSize.width, targetSize.height);
            depthDataUrl = dScratch.toDataURL('image/png');
          }
        } finally {
          if (resizedForDepth) preview.setSize(targetSize.rw, targetSize.rh, false);
          scene.overrideMaterial = prevOverride;
          scene.background = prevBg;
          scene.fog = prevFog;
          preview.toneMapping = prevToneMapping;
          helper.visible = prevHelperVis;
          grid.visible = prevGridVis;
          minorGrid.visible = prevMinorGridVis;
          hingeLines.visible = prevHingeVis;
          focusBounds.visible = prevFocusVis;
          selectionRing.visible = prevRingVis;
          axes.visible = prevAxesVis;
          gizmoHelper.visible = prevGizmoVis;
          actorShadows.visible = prevActorShadowsVis;
          floorMesh.visible = prevFloorVis;
          brushOverlayGroup.visible = prevBrushVis;
          for (const obj of prevExcluded) obj.visible = true;
        }
      }
      return {
        dataUrl,
        ...(depthDataUrl ? { depthDataUrl } : {}),
        camera: lastCameraSample,
      };
    };
    capture.endRenderSession = () => {
      renderSessionSize = null;
      pngScratch = null;
      rgbaScratch = null;
      if (renderSessionDepth?.material) {
        renderSessionDepth.material.dispose();
      }
      renderSessionDepth = null;
      preview.setPixelRatio(Math.min(devicePixelRatio, 2));
      shotCamera.aspect = 16 / 9;
      shotCamera.updateProjectionMatrix();
      syncSize();
      dirtyState.previewKey = '';
      markShadowsDirty();
      scheduleRender();
    };

    captureCamera.current = capture;
    scheduleRef.current = scheduleRender;
    resizeNowRef.current = syncSize;
    cancelFrameRef.current = () => { if (id) { cancelAnimationFrame(id); id = 0; } };

    // Initialize camera pose (restore savedView, or auto-frame elevated/offset geometry cleanly)
    syncSize();
    syncPropMeshes(live.current.props, live.current.selected, null);
    syncActors(live.current, false);
    const savedView = editorViews.get(viewKey);
    if (savedView) {
      programmaticNav = true;
      try {
        camera.position.fromArray(savedView.position);
        controls.target.fromArray(savedView.target);
        controls.update();
      } finally {
        programmaticNav = false;
      }
    } else {
      const actorBounds = computeActorsBounds();
      if (shouldAutoFrameScene(live.current.props, actorBounds)) {
        applyFrameBounds(computeSceneBounds(false), ORIENTATION_DIRECTIONS.perspective);
      } else {
        programmaticNav = true;
        try {
          controls.update();
        } finally {
          programmaticNav = false;
        }
      }
    }
    syncGizmo();
    if (activeRef.current) render(false, null);

    return () => {
      if (captureCamera.current === capture) captureCamera.current = null;
      if (focusSelectedRef?.current === navigation.current?.frameSelected) focusSelectedRef.current = null;
      scheduleRef.current = null;
      resizeNowRef.current = null;
      cancelFrameRef.current = null;
      stopFlyRef.current = null;
      syncGizmoRef.current = null;
      updateSnapRef.current = null;
      cancelBrushRef.current = null;
      cancelActiveStrokeRef.current = null;
      cancelled = true;
      heldKeys.clear();
      stopFlyLoop();
      rightMouseDownRef.current = false;
      ctrlHeldRef.current = false;
      remember();
      navigation.current = null;
      controls.removeEventListener('change', remember);
      controls.removeEventListener('start', scheduleRender);
      transformControls.removeEventListener('dragging-changed', onGizmoDraggingChanged);
      transformControls.removeEventListener('objectChange', onGizmoObjectChange);
      transformControls.removeEventListener('change', onGizmoChange);
      transformControls.detach();
      scene.remove(gizmoHelper);
      transformControls.dispose();
      renderer.domElement.removeEventListener('pointerdown', pointerDown);
      renderer.domElement.removeEventListener('pointermove', onCanvasPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onCanvasPointerLeave);
      renderer.domElement.removeEventListener('pointerup', pointerUp);
      renderer.domElement.removeEventListener('dblclick', doubleClick);
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('keydown', onWindowKeyDown);
      window.removeEventListener('keyup', onWindowKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      if (id) cancelAnimationFrame(id);
      if (renderSessionDepth?.material) {
        renderSessionDepth.material.dispose();
        renderSessionDepth = null;
      }
      resize.disconnect();
      controls.dispose();
      actors.forEach((actor) => actor.pose?.dispose());
      keyLight.shadow?.map?.dispose?.();
      clearCrowdPool();
      disposeObject3D(scene);
      clearBrushGhostMeshes();
      brushRingGeo.dispose();
      brushRingMat.dispose();
      brushFillGeo.dispose();
      brushFillMat.dispose();
      brushLineMesh.geometry.dispose();
      brushLineMat.dispose();
      brushGhostMat.dispose();
      weatherParticleGeo.dispose();
      weatherParticleMat.dispose();
      partsCache.dispose();
      for (const mat of styleMaterials.values()) mat.dispose();
      styleMaterials.clear();
      toonGradientMap.dispose();
      contactShadowTex.dispose();
      contactShadowGeo.dispose();
      blockout.dispose();
      clay.dispose();
      reconcileModelsRef.current = null;
      disposeRenderer(preview);
      disposeRenderer(renderer);
    };
  }, [viewKey, editorViews, captureCamera]);

  // Diff prop & character model changes incrementally without tearing down WebGL contexts.
  useEffect(() => {
    reconcileModelsRef.current?.(propModels, characterModels);
  }, [propModels, characterModels]);

  useEffect(() => {
    markShadowsDirty();
  }, [
    displayMode,
    plan.lighting,
    plan.weather,
    plan.crowds,
    plan.setting,
    plan.renderStyle,
    plan.stage,
    shot,
    shotIndex,
    progress,
    seconds,
    plan.characters,
    plan.props,
  ]);

  useEffect(() => {
    if (active) {
      resizeNowRef.current?.();
      syncGizmoRef.current?.();
      scheduleRef.current?.();
    } else {
      stopFlyRef.current?.();
      cancelFrameRef.current?.();
    }
  }, [active]);

  useEffect(() => {
    if (!active) return;
    if (prevLayoutRef.current !== layout) {
      prevLayoutRef.current = layout;
      resizeNowRef.current?.();
    }
    syncGizmoRef.current?.();
    scheduleRef.current?.();
  }, [
    displayMode,
    plan.lighting,
    plan.weather,
    plan.crowds,
    plan.setting,
    plan.renderStyle,
    plan.stage,
    shot,
    shotIndex,
    plan.cameras,
    progress,
    seconds,
    plan.characters,
    selected,
    effectiveSelectedActor,
    plan.props,
    layout,
    split,
    active,
    transformMode,
    transformSpace,
    snapEnabled,
    cameraMode,
    showLabels,
    brushActive,
    disabled,
  ]);

  const resizeSplit = (event) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const box = splitHost.current.getBoundingClientRect();
    setSplit(Math.max(30, Math.min(70, Math.round((event.clientX - box.left) / box.width * 100))));
  };

  const stage = normalizeStage(plan.stage);
  const lightingPreset = resolveLightingPreset(plan.lighting);
  const assignedCamera = plan.cameras?.find((camera) => camera.id === shot?.cameraId);
  const cameraName = assignedCamera?.name;
  const selectedPropObj = selected != null ? plan.props?.[selected] : null;
  const gizmoActive = transformMode !== 'select' && !disabled && (
    (selectedPropObj && !selectedPropObj.locked && !selectedPropObj.hidden)
    || (effectiveSelectedActor != null && transformMode !== 'scale')
  );
  const shotFov = Number.isFinite(assignedCamera?.fov) ? assignedCamera.fov : 50;
  const shotMm = Math.round(Math.max(8, Math.min(300, mmForFov(shotFov))));
  const initialTelemetry = formatCameraTelemetry({
    position: navigation.current?.camera?.position?.toArray() || (lightingPreset.keyName === 'dusk' ? [10.7, 5.4, -11.2] : [10, 9, 14]),
    target: navigation.current?.controls?.target?.toArray() || [0, 1, 0],
    fovDeg: navigation.current?.camera?.fov || 45,
  });
  const selectedActorName = effectiveSelectedActor != null ? (plan.characters?.[effectiveSelectedActor]?.name || `Actor ${effectiveSelectedActor + 1}`) : '';

  return <div className="ss-design-view" style={{ '--ss-stage-sky': lightingPreset.sky }}
    onKeyDown={(event) => {
      if (event.target?.closest?.('input, textarea, select, [contenteditable]')) return;
      if ((event.key === 'Delete' || event.key === 'Backspace') && !disabled && selected != null) {
        event.preventDefault();
        event.stopPropagation();
        onDeleteProp?.(selected);
        return;
      }
      if (event.key === 'Escape') {
        if (brushActive) {
          event.preventDefault();
          event.stopPropagation();
          if (!cancelActiveStrokeRef.current?.()) {
            cancelBrushRef.current?.();
            setBrushActive(false);
          }
          return;
        }
        if (placing) {
          event.stopPropagation();
          setPlacing(false);
          return;
        }
        if (transformMode !== 'select') {
          event.stopPropagation();
          setTransformMode('select');
        }
      }
    }}>
    <div className="ss-viewport-toolbar">
      <div role="group" aria-label="Viewport layout">
        {[
          ['scene', 'Scene only'],
          ['split', 'Split view'],
          ['camera', 'Camera only'],
          ...(hasFinalTake ? [['final', '3D + Final']] : []),
        ].map(([id, label]) =>
          <button type="button" key={id} data-layout={id} aria-pressed={layout === id} onClick={() => selectLayout(id)}>{label}</button>)}
      </div>
      <div role="group" aria-label="Display mode">
        {[['blockout', 'Blockout'], ['clay', 'Clay'], ['materials', 'Materials']].map(([id, label]) =>
          <button key={id} type="button" aria-pressed={displayMode === id} onClick={() => setDisplayMode(id)}>{label}</button>)}
      </div>
      <div role="group" aria-label="Transform tool">
        {[
          ['select', 'Select', 'cursor', 'Select tool (1 / Q)'],
          ['translate', 'Move', 'move', 'Move gizmo (2 / G)'],
          ['rotate', 'Rotate', 'rotate', 'Rotate gizmo (3 / R)'],
          ['scale', 'Scale', 'scale', 'Scale gizmo (4 / T)'],
        ].map(([mode, label, icon, title]) =>
          <button key={mode} type="button" aria-pressed={!brushActive && transformMode === mode} title={title} onClick={() => {
            if (brushActive) { cancelBrushRef.current?.(); setBrushActive(false); }
            setTransformMode(mode);
          }}>
            <LineIcon name={icon} size={13} />
            <span>{label}</span>
          </button>)}
        {onCommitBrushBatch && (
          <button
            type="button"
            className="ss-brush-toggle"
            aria-pressed={brushActive}
            disabled={brushUnavailable}
            title={remainingProps <= 0 ? `Scene is full (${sceneLimits.props} props)` : isPlaying ? 'Pause playback to use Prop Brush' : 'Paint props onto stage (B)'}
            onClick={toggleBrushMode}
          >
            <LineIcon name="brush" size={13} />
            <span>Brush</span>
          </button>
        )}
      </div>
      <button type="button" className="ss-snap-btn" aria-pressed={snapEnabled} aria-label="Snap transform" title="Snap transform (X, or hold Ctrl while dragging)" onClick={() => setSnapEnabled((v) => !v)}>
        <LineIcon name="magnet" size={13} />
      </button>
      <div className="ss-viewport-selection-actions" role="group" aria-label="Selected object actions">
        <button type="button" aria-pressed={placing} aria-label={placing ? 'Cancel place' : 'Place'} title="Click floor to place selected object" disabled={disabled || selected == null || selectedPropObj?.locked} onClick={() => setPlacing(!placing)}>
          <LineIcon name="pin" size={13} />
          <span>{placing ? 'Cancel place' : 'Place'}</span>
        </button>
        <button type="button" disabled={disabled || selected == null} aria-label={selectedPropObj?.hidden ? 'Show selected object' : 'Hide selected object'} title={selectedPropObj?.hidden ? 'Show selected object' : 'Hide selected object'} onClick={() => selected != null && onToggleHideProp?.(selected)}>
          <LineIcon name={selectedPropObj?.hidden ? 'eyeOff' : 'eye'} size={13} />
        </button>
        <button type="button" className="ss-btn-danger" disabled={disabled || selected == null || selectedPropObj?.locked} aria-label="Delete selected object" title={selectedPropObj?.locked ? 'Unlock object to delete' : 'Delete selected object (Delete / Backspace)'} onClick={() => selected != null && onDeleteProp?.(selected)}>
          <LineIcon name="trash" size={13} />
        </button>
      </div>
    </div>
    {brushActive && (
      <div className="ss-brush-bar" role="region" aria-label="Prop brush controls">
        <div className="ss-brush-modes" role="group" aria-label="Brush mode">
          <button type="button" aria-pressed={brushMode === 'scatter'} onClick={() => setBrushMode('scatter')}>Scatter</button>
          <button type="button" aria-pressed={brushMode === 'line'} onClick={() => setBrushMode('line')}>Line / Row</button>
        </div>
        <span className="ss-brush-thumb" aria-hidden="true">
          <AssemblyIsoSvg parts={activeBrushPreset.parts} width={44} height={30} className="ss-prop-svg" />
        </span>
        <select
          className="ss-brush-select"
          aria-label="Brush prop preset"
          value={brushPresetId}
          onChange={(e) => selectBrushPreset(e.target.value)}
        >
          {BRUSH_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>{p.name} ({p.category})</option>
          ))}
        </select>
        <label className="ss-brush-field">
          <span>Spacing</span>
          <input
            type="number"
            aria-label="Brush spacing (m)"
            min={BRUSH_LIMITS.minSpacing}
            max={BRUSH_LIMITS.maxSpacing}
            step={0.2}
            value={brushSpacing}
            onChange={(e) => setBrushSpacing(Math.max(BRUSH_LIMITS.minSpacing, Math.min(BRUSH_LIMITS.maxSpacing, Number(e.target.value) || 2)))}
          />
          <small>m</small>
        </label>
        {brushMode === 'scatter' ? (
          <label className="ss-brush-field">
            <span>Radius</span>
            <input
              type="number"
              aria-label="Brush radius (m)"
              min={BRUSH_LIMITS.minRadius}
              max={BRUSH_LIMITS.maxRadius}
              step={0.5}
              value={brushRadius}
              onChange={(e) => setBrushRadius(Math.max(BRUSH_LIMITS.minRadius, Math.min(BRUSH_LIMITS.maxRadius, Number(e.target.value) || 3)))}
            />
            <small>m</small>
          </label>
        ) : (
          <div className="ss-brush-modes" role="group" aria-label="Line alignment">
            <button type="button" aria-pressed={brushAlign === 'tangent'} onClick={() => setBrushAlign('tangent')}>Along</button>
            <button type="button" aria-pressed={brushAlign === 'perpendicular'} onClick={() => setBrushAlign('perpendicular')}>Facing</button>
          </div>
        )}
        <label className="ss-brush-check">
          <input
            type="checkbox"
            checked={brushAvoidCollisions}
            onChange={(e) => setBrushAvoidCollisions(e.target.checked)}
          />
          <span>Avoid overlap</span>
        </label>
        <button
          type="button"
          className="ss-brush-seed-btn"
          title="New random scatter seed"
          aria-label="Randomize brush seed"
          onClick={() => setBrushSeed((s) => ((s * 1664525 + 1013904223) >>> 0) % 99991 + 1)}
        >
          <LineIcon name="refresh" size={12} />
        </button>
        <span className="ss-brush-status" role="status">
          {brushPreviewCount > 0 ? `+${brushPreviewCount} · ` : ''}{Math.max(0, remainingProps - brushPreviewCount)} left
        </span>
        <button
          type="button"
          className="ss-brush-done-btn"
          onClick={() => { cancelBrushRef.current?.(); setBrushActive(false); }}
        >
          Done
        </button>
      </div>
    )}
    <div ref={splitHost} className={`ss-dual-stage ss-layout-${layout}`} style={{ '--scene-share': `${split}%`, '--ss-stage-sky': lightingPreset.sky }}>
      <section className="ss-stage-wrap" hidden={layout === 'camera'}>
        <div className="ss-viewport-stage" style={{ position: 'relative', flex: '1 1 auto', minHeight: '120px', display: 'flex', minWidth: 0 }}>
          <div ref={host} className="ss-viewport" aria-label="Interactive 3D scene" tabIndex={0} />
          <div ref={labelsLayerRef} className="ss-hud-labels-layer" aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 2 }} />
          <div className="ss-hud-layer" aria-label="Editor view controls" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '4px', gap: '4px', zIndex: 3 }}>
            <div className="ss-hud-row ss-hud-top" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '4px', pointerEvents: 'none' }}>
              <div className="ss-hud-shot" style={{ position: 'static', pointerEvents: 'auto' }}>
                <span className="ss-hud-shot-badge" title={`Shot ${shotIndex + 1} · ${shot?.title || 'Untitled shot'}`}>Shot {shotIndex + 1}{shot?.title ? ` · ${shot.title}` : ''}</span>
                <span ref={shotFocalRef} className="ss-hud-focal-tag">{shotMm}mm</span>
                <div className="ss-hud-mode-pill" role="group" aria-label="Viewport camera mode">
                  <button type="button" aria-pressed={cameraMode === 'orbit'} onClick={() => { setCameraMode('orbit'); navigation.current?.setCameraMode?.('orbit'); }}>Free Orbit</button>
                  <button type="button" aria-pressed={cameraMode === 'stage'} onClick={() => { setCameraMode('stage'); navigation.current?.setCameraMode?.('stage'); }}>Stage Cam</button>
                </div>
                <button type="button" className="ss-hud-icon-btn" aria-label="Match camera" disabled={!assignedCamera || assignedCamera.locked || disabled || !onUpdateCamera}
                  title={assignedCamera ? (assignedCamera.locked ? 'Unlock camera to match view' : `Match ${assignedCamera.name} to current editor view`) : 'Assign a camera to this shot to match it'}
                  onClick={() => {
                    const nav = navigation.current;
                    if (nav && assignedCamera && !assignedCamera.locked && !disabled && onUpdateCamera) {
                      onUpdateCamera(assignedCamera.id, {
                        position: roundCameraVec(nav.camera.position.toArray()),
                        target: roundCameraVec(nav.controls.target.toArray()),
                        fov: Math.round(nav.camera.fov * 10) / 10,
                      });
                    }
                  }}><LineIcon name="cameraMatch" size={14} /></button>
                <button type="button" className="ss-hud-icon-btn" aria-label="Create camera from view" title="Create camera from view" disabled={disabled || (plan.cameras?.length ?? 0) >= 16} onClick={() => {
                  const nav = navigation.current;
                  if (nav) onCaptureCamera({ position: roundCameraVec(nav.camera.position.toArray()), target: roundCameraVec(nav.controls.target.toArray()), fov: Math.round(nav.camera.fov * 10) / 10 });
                }}><LineIcon name="cameraAdd" size={14} /></button>
                {gizmoActive && (
                  <button type="button" className="ss-hud-gizmo-pill" aria-pressed={transformSpace === 'local'}
                    title="Toggle World / Local transform space (L)"
                    onClick={() => setTransformSpace((prev) => (prev === 'world' ? 'local' : 'world'))}>
                    {transformSpace === 'local' ? 'Local' : 'World'}
                  </button>
                )}
              </div>
              <div className="ss-hud-orient" style={{ position: 'static', pointerEvents: 'auto' }}>
                <button type="button" className="ss-hud-icon-btn ss-hud-labels-btn" aria-label="Toggle 3D viewport labels" aria-pressed={showLabels} title="Toggle 3D viewport labels"
                  onClick={() => setShowLabels((v) => !v)}><LineIcon name="tag" size={14} /></button>
                <div className="ss-axis-label" role="group" aria-label="World axes" style={{ position: 'static' }}>
                  <button type="button" className="ss-axis-btn ss-axis-x" aria-pressed={orientation === 'side'} aria-label="X — Side view" title="Side view (X)" onClick={() => { setOrientation('side'); navigation.current?.setView('side'); }}>X</button>
                  <button type="button" className="ss-axis-btn ss-axis-y" aria-pressed={orientation === 'top'} aria-label="Y — Top view" title="Top view (Y)" onClick={() => { setOrientation('top'); navigation.current?.setView('top'); }}>Y</button>
                  <button type="button" className="ss-axis-btn ss-axis-z" aria-pressed={orientation === 'front'} aria-label="Z — Front view" title="Front view (Z)" onClick={() => { setOrientation('front'); navigation.current?.setView('front'); }}>Z</button>
                  <span className="ss-axis-sep" aria-hidden="true" />
                  <button type="button" className="ss-axis-btn ss-axis-zoom" aria-label="Zoom out (-)" title="Zoom out (-)" onClick={() => navigation.current?.zoomBy('out')}>−</button>
                  <button type="button" className="ss-axis-btn ss-axis-zoom" aria-label="Zoom in (+)" title="Zoom in (+)" onClick={() => navigation.current?.zoomBy('in')}>+</button>
                </div>
                <button type="button" className="ss-hud-icon-btn" aria-label="Frame scene" title="Frame scene (F)" onClick={() => navigation.current?.frameScene()}><LineIcon name="frameAll" size={14} /></button>
                <button type="button" className="ss-hud-icon-btn" aria-label="Focus selected" title="Focus selected" disabled={selected == null && effectiveSelectedActor == null} onClick={() => navigation.current?.frameSelected()}><LineIcon name="focusTarget" size={14} /></button>
                <button type="button" className="ss-hud-icon-btn" aria-label="Reset editor view" title="Reset editor view" onClick={() => { setOrientation('perspective'); navigation.current?.setView('perspective'); }}><LineIcon name="resetView" size={14} /></button>
              </div>
            </div>
            <div className="ss-hud-row ss-hud-bottom" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: '4px', pointerEvents: 'none' }}>
              <div ref={shortcutsRef} className="ss-stage-navigation" style={{ position: 'relative', pointerEvents: 'auto' }}>
                <select aria-label="Editor orientation" value={orientation} onChange={(e) => { setOrientation(e.target.value); navigation.current?.setView(e.target.value); }}>
                  <option value="perspective">Perspective</option><option value="top">Top</option>
                  <option value="front">Front</option><option value="side">Side</option>
                </select>
                <button
                  type="button"
                  className="ss-hud-icon-btn ss-shortcuts-btn"
                  aria-label="Viewport shortcuts"
                  aria-expanded={showShortcuts}
                  title="Viewport shortcuts"
                  onClick={() => setShowShortcuts((v) => !v)}
                >
                  <LineIcon name="shortcuts" size={14} />
                </button>
                {showShortcuts && (
                  <div
                    className="ss-shortcuts-popover"
                    role="region"
                    aria-label="Viewport shortcuts"
                    style={{ position: 'absolute', bottom: 'calc(100% + 6px)', left: 0, zIndex: 10 }}
                  >
                    Left-drag orbit · Right-drag pan · Scroll zoom · 1–4 / Q G R T tools · L space · X snap · F frame · RMB+WASD/QE fly · Del remove
                  </div>
                )}
                {(placing || selectedActorName) && (
                  <small className="ss-hud-hint">
                    {placing ? 'Click stage to place · Esc cancel' : `${selectedActorName} · G/R · L space`}
                  </small>
                )}
              </div>
              <div className="ss-hud-telemetry" aria-label="Camera telemetry" style={{ position: 'static', pointerEvents: 'none' }}>
                <span className="ss-hud-stage-dims">{stage.width} × {stage.depth} m · {stage.spacing} m grid</span>
                <span className="ss-hud-sep" aria-hidden="true">·</span>
                <span ref={telemetryRef}>{initialTelemetry.text}</span>
              </div>
            </div>
          </div>
        </div>
      </section>
      <div hidden={layout !== 'split' && layout !== 'final'} role="separator" aria-label="Resize scene and camera views" aria-orientation="vertical" aria-valuemin={30} aria-valuemax={70} aria-valuenow={split} tabIndex={0} className="ss-view-divider"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={resizeSplit}
        onPointerUp={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }}
        onDoubleClick={() => setSplit(50)} onKeyDown={(e) => { if (['ArrowLeft', 'ArrowRight', 'Home'].includes(e.key)) { e.preventDefault(); setSplit((v) => e.key === 'Home' ? 50 : Math.max(30, Math.min(70, v + (e.key === 'ArrowLeft' ? -5 : 5)))); } }} />
      <section className="ss-camera-preview" hidden={layout === 'scene' || layout === 'final'}>
        <div ref={shotHost} className="ss-camera-canvas" />
        <div className="ss-camera-card-meta">
          <strong className="ss-camera-card-name">{cameraName || 'Shot camera'}</strong>
          <span aria-hidden="true">·</span>
          <span>{shotMm}mm · {Number((Number(shot?.duration ?? 3) || 3).toFixed(2))}s</span>
          {hasFinalTake && (
            <button type="button" className="ss-camera-compare-btn" onClick={() => selectLayout('final')}>
              Compare Final
            </button>
          )}
        </div>
      </section>
      {layout === 'final' && (
        <section className="ss-final-slot-pane" aria-label="Final video compare" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, overflow: 'hidden' }}>
          {finalVideoSlot}
        </section>
      )}
    </div>
    {placing && <small className="ss-navigation-hint" role="status">Click at the object height in Scene to place it, or press Esc to cancel.</small>}
    {warning && <p role="status">{warning}</p>}
    {clipNotice && <small className="ss-navigation-hint ss-clip-notice" title={clipNotice} role="status">{clipNotice}</small>}
  </div>;
}
