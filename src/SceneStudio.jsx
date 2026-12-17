import './scene-studio.css';
import { flushSync } from 'react-dom';
import { exportStudio3dBinary, getStudio3dBridge, supportsBinaryStudio3dExport } from './scene-engine.mjs';
import { addSceneCrowdLane, addScenePropsBatch, applySetTemplate, assignSceneCamera, changeSceneCamera, changeSceneProp, createSceneCamera, createSceneCommandSession, createSceneProp, describeScene, removeSceneCrowdLane, setSceneCrowds } from '../electron/scene-commands.mjs';
import platformEncounter from './platform-encounter.json';
import midnight from './midnight-platform.json';
import LineIcon from './LineIcon.jsx';
import SceneStage from './SceneStage.jsx';
import { actorAt, normalizeActorPaths, unpackActorKey } from './actor-path.mjs';
import { PUPPET_BUILDS, PUPPET_LIMITS, PUPPET_POSES, normalizePuppet, resolvePuppet } from './actor-puppet.mjs';
import {
  CAMERA_EASES,
  CAMERA_FOLLOW_MODES,
  CAMERA_LIMITS,
  CAMERA_PATH_MODES,
  CAMERA_SPEED_CURVES,
  DEFAULT_TRACK_OFFSET,
  cameraAt,
  normalizeCameraFollow,
  normalizeCameraKeys,
  normalizeCameraPath,
  normalizeCameraShake,
  normalizeSpeedCurve,
  remapTime,
} from './camera-motion.mjs';
import { buildCameraBrief } from './camera-brief.mjs';
import StudioPropGallery, { PropThumb } from './StudioPropGallery.jsx';
import StudioPosePicker, { PuppetPoseSvg } from './StudioPosePicker.jsx';
import { LIGHTING_PRESETS, resolveLightingPreset } from './studio-lighting.mjs';
import { RENDER_STYLE_PRESETS, resolveRenderStyle } from './studio-art-styles.mjs';
import { WEATHER_PRESETS, activeWeatherPresetId, describeWeatherPrompt, normalizeWeather } from './studio-weather.mjs';
import { CROWD_LIMITS, CROWD_PALETTES, CROWD_PALETTE_IDS, CROWD_PRESETS, CROWD_VEHICLES, countCrowdExtras, normalizeCrowds } from './studio-crowds.mjs';
import { CAMERA_FRAMING_PRESETS, CAMERA_MOVE_PRESETS, activeCameraPresetId, buildCameraMoveKeys, computeCameraPresetPose } from './studio-camera-presets.mjs';
import PhotorealPanel from './PhotorealPanel.jsx';
import FinalVideoCompare from './FinalVideoCompare.jsx';
import BrainCueBar, { useBrainToggle } from './BrainCueBar.jsx';
import FramingStrip from './FramingStrip.jsx';
import { LENS_FEELS, fovForMm, framingFrames, lensFeelFor, mmForFov } from './framing-check.mjs';
import { rigAdvice, rigCheckLines } from './glb-info.mjs';
import { CLOTH_PRESETS, DIRECTIONS, HINGE_EDGES, PHYSICS_MODES, PINS, PUSHES, WINDS, blockWall, normalizeCloth, normalizePhysics } from './prop-physics.mjs';
import { ShotTransport, useShotClock } from './ShotTransport.jsx';
import Picklist from './Picklist.jsx';
import SceneMusic from './SceneMusic.jsx';
import { cuesInShot } from './scene-music.mjs';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { normalizeScenePlan, normalizeStage, snapToStage, sceneLimits } from '../electron/scene-plan.mjs';
import { downloadJson } from './RunPanel.jsx';
import MediaZoom from './MediaZoom.jsx';
import { fileUrl } from './MediaPreview.jsx';
import { readBaseline, writePreference } from './save-state.mjs';
import { clearSceneStorage, isPathInsideScope, makeProjectEmptyPlan, nextSelectionAfterDelete, normalizeProjectScope, sceneStorageKeys } from './scene-project-scope.mjs';
import { characterFromCast } from './film-assets.mjs';
import { plainError } from './plain-error.mjs';

const loadSceneViewport3D = () => import('./SceneViewport3D.jsx');
const SceneViewport3D = lazy(loadSceneViewport3D);
const propThumbnails = import.meta.glob('./showcase-thumbs/*.png', { eager: true, query: '?url', import: 'default' });

const STORAGE = 'anythingoflow-scene-plan';
const linkedKey = ({ filmId, sceneId, root }) => 'anythingoflow-linked-scene:' + JSON.stringify([filmId, sceneId, root]);
const SCENE_BASELINE = 'anythingoflow-scene-file-baseline';
const INSPECTOR_WIDTH = 384;
const SECTIONS = [
  ['scene', 'Scene', 'Scene settings', 'sun'],
  ['characters', 'Characters', 'Characters', 'people'],
  ['assets', 'Assets', 'Assets and blocking', 'cube'],
  ['shots', 'Shots', 'Shot details', 'film'],
  ['camera', 'Camera', 'Shot camera', 'video'],
  ['music', 'Music', 'Music and beat cues', 'music'],
  ['render', 'Render', 'Render and export', 'bolt'],
  ['storyboard', 'Storyboard', 'Storyboard', 'layout'],
];

const ABSOLUTE_LOCAL_PATH_RE = /^(?:[A-Za-z]:[\\/]|\/(?!\/))/;
const PROJECT_SUBFOLDER_RE = /[\\/](?:assets|takes|threejs_render|scenes)[\\/]/i;

/**
 * Resolves the enclosing project root for the active 3D scene, prioritizing an explicitly opened
 * .scene file (and embedded local asset/take paths on restore) before any unrelated open topbar project.
 */
export function deriveSceneProjectRoot({ link, currentFilePath = '', projectHome = '', plan = null, folder = '' } = {}) {
  if (link?.root) return String(link.root);
  const filePath = typeof currentFilePath === 'string' ? currentFilePath.trim() : '';
  if (filePath) {
    if (/[\\/]scenes[\\/][^\\/]+$/i.test(filePath)) {
      return filePath.replace(/[\\/]scenes[\\/][^\\/]+$/i, '');
    }
    const parent = filePath.replace(/[\\/][^\\/]+$/, '');
    if (parent && parent !== filePath && !/^[A-Za-z]:$/.test(parent)) return parent;
  }
  if (plan && typeof plan === 'object') {
    const candidates = [
      ...(Array.isArray(plan.characters) ? plan.characters.map((c) => c?.reference) : []),
      ...(Array.isArray(plan.props) ? plan.props.flatMap((p) => [p?.source, p?.file, p?.path]) : []),
    ];
    for (const raw of candidates) {
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!trimmed || !ABSOLUTE_LOCAL_PATH_RE.test(trimmed)) continue;
      const match = PROJECT_SUBFOLDER_RE.exec(trimmed);
      if (match && match.index > 0) {
        const extracted = trimmed.slice(0, match.index);
        if (extracted && !/^[A-Za-z]:$/.test(extracted)) return extracted;
      }
    }
  }
  const homeScope = normalizeProjectScope(projectHome);
  if (homeScope) return homeScope;
  return typeof folder === 'string' ? folder.trim() : '';
}

const scenePathKey = (projectHome = '') => {
  const scope = normalizeProjectScope(projectHome);
  return scope ? `anythingoflow-project-scene-path:${scope}` : 'anythingoflow-scene-file-path';
};

const readSavedScenePath = (projectHome = '') => {
  try {
    const raw = localStorage.getItem(scenePathKey(projectHome));
    return typeof raw === 'string' ? raw.trim() : '';
  } catch {
    return '';
  }
};

const writeSavedScenePath = (projectHome = '', filePath = '') => {
  try {
    const key = scenePathKey(projectHome);
    const clean = typeof filePath === 'string' ? filePath.trim() : '';
    if (clean) localStorage.setItem(key, clean);
    else localStorage.removeItem(key);
  } catch { /* ignore storage errors */ }
};

const newCharacter = () => ({ name: '', details: '', reference: '' });
const newShot = () => ({ id: crypto.randomUUID(), title: '', action: '', camera: 'wide', movement: 'static', characterMovement: 'still', duration: 3, approval: 'draft' });
const emptyPlan = () => ({ id: crypto.randomUUID(), title: 'Untitled scene', location: '', style: '', description: '', setting: 'exterior', characters: [], shots: [newShot()] });
const showcase = () => identifyShots(normalizeScenePlan(midnight.plan));

export function unwrapScenePlan(parsed) {
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.kind === 'scene' && parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
    ? parsed.data
    : parsed;
}

function identifyShots(plan) {
  const seen = new Set();
  return { ...plan, id: plan.id || crypto.randomUUID(), ...(plan.props ? { props: plan.props.map(prop => ({ ...prop, id: prop.id || crypto.randomUUID() })) } : {}), shots: plan.shots.map((shot, index) => {
    let id = shot.id || `legacy-shot-${index + 1}`;
    if (seen.has(id)) id = crypto.randomUUID();
    seen.add(id);
    return { ...shot, id };
  }) };
}

function loadPlan(projectHome = '', projectName = '') {
  const keys = sceneStorageKeys(projectHome);
  for (const key of [keys.storage, keys.baseline]) {
    try {
      const saved = localStorage.getItem(key);
      if (saved) return { plan: identifyShots(normalizeScenePlan(unwrapScenePlan(JSON.parse(saved)))), sample: false, hasStored: true };
    } catch { /* Try the other recovery source. */ }
  }
  if (keys.scoped) {
    return { plan: makeProjectEmptyPlan(projectName, emptyPlan), sample: false, hasStored: false };
  }
  return { plan: showcase(), sample: true, hasStored: false };
}

// Excludes review state, which doesn't change the 3D scene.
// Approval and the paid-model picks (#188) don't change what Blender builds, so they don't make a build out of date.
const fingerprint = ({ onlineModel, ...plan }) => JSON.stringify({ ...plan, shots: plan.shots.map(({ approval, onlineModel: pick, ...shot }) => shot) });

function triggerDownload(dataUrl, name) {
  const link = document.createElement('a'); link.href = dataUrl; link.download = name; link.click();
}

async function createSheet(plan, result) {
  const canvas = document.createElement('canvas');
  const width = 1200, column = 380, imageHeight = 214, rowHeight = 330;
  canvas.width = width;
  canvas.height = 100 + result.shots.length * rowHeight;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0f172a'; ctx.font = 'bold 28px Segoe UI'; ctx.fillText(plan.title.slice(0, 60), 24, 42);
  ctx.font = '16px Segoe UI'; ctx.fillText(result?.engine === 'three' ? 'Storyboard • Three.js render' : 'Storyboard • Blender blockout', 24, 72);
  const load = (src) => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = src; });
  for (let i = 0; i < result.shots.length; i++) {
    const shot = result.shots[i], y = 100 + i * rowHeight;
    ctx.fillStyle = '#1e293b'; ctx.font = 'bold 20px Segoe UI';
    ctx.fillText(`${i + 1}. ${shot.title}`.slice(0, 80), 24, y + 20);
    const images = await Promise.all(shot.frames.map(load));
    images.forEach((image, n) => { ctx.drawImage(image, 24 + n * (column + 10), y + 32, column, imageHeight); });
    ctx.font = '15px Segoe UI'; ctx.fillStyle = '#475569';
    ctx.fillText(`${shot.camera} shot • ${shot.movement} camera • ${shot.duration}s`.slice(0, 110), 24, y + 273);
    ctx.fillText(shot.action.replace(/\s+/g, ' ').slice(0, 145), 24, y + 298);
  }
  return canvas.toDataURL('image/png');
}

export default function SceneStudio({ openedScenePlan, onNewScene, onBackToStoryboard, visible, onUseInWorkflow, darkMode, desktop, autoSave, onSceneStateChange, onHelp, projectHome = '', projectName = '' }) {
  const [initial] = useState(() => loadPlan(projectHome, projectName));
  const [link, setLink] = useState(null);
  const [standaloneAssets, setStandaloneAssets] = useState(null);
  const documents = useRef(new Map());
  const restoreFrame = useRef(null);
  const editorViews = useRef(new Map());
  const [linkedWarning, setLinkedWarning] = useState('');
  const [commandSession] = useState(createSceneCommandSession);
  const captureCamera = useRef(null);
  const sceneTool = useRef(null);
  const [sharedScene, setSharedScene] = useState(null);
  const [plan, setPlan] = useState(initial.plan);
  const [sample, setSample] = useState(initial.sample);
  const [previousProject, setPreviousProject] = useState(null);
  const [currentFilePath, setCurrentFilePath] = useState(() => (initial.hasStored ? readSavedScenePath(projectHome) : ''));
  const [dropActive, setDropActive] = useState(false);
  const [demoRequest, setDemoRequest] = useState(false);
  const [savedRevision, setSavedRevision] = useState(0);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [deletedToast, setDeletedToast] = useState(null);
  const [recoveredDraftTitle, setRecoveredDraftTitle] = useState(() => (!projectHome && initial.hasStored && initial.plan?.title ? String(initial.plan.title) : ''));
  const prevScopeRef = useRef(normalizeProjectScope(projectHome));
  const didInitScopeRef = useRef(false);
  const scopeReqRef = useRef(0);
  const openedScenePlanRef = useRef(openedScenePlan);
  openedScenePlanRef.current = openedScenePlan;
  const initialKeys = sceneStorageKeys(projectHome);
  const savedPlan = useRef(
    initialKeys.scoped && !initial.hasStored
      ? JSON.stringify(initial.plan)
      : readBaseline(localStorage, initialKeys.baseline,
          readBaseline(localStorage, initialKeys.storage, '') ? '' : JSON.stringify(initial.plan))
  );
  // The project folder the scene on screen belongs to. While switching projects the old scene is still on screen for a
  // moment after projectHome has changed; the draft autosave must not write it under the new project (25 Nov 2026).
  const planHomeRef = useRef(projectHome);
  const [blender, setBlender] = useState('');
  const [folder, setFolder] = useState('');
  const [topview, setTopview] = useState('');
  const [topviewProject, setTopviewProject] = useState('');
  const [topviewFrame, setTopviewFrame] = useState(null);
  const [result, setResult] = useState(null);
  const [motionBaseline, setMotionBaseline] = useState(null);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [threeQuality, setThreeQuality] = useState('hd');
  const [includeDepth, setIncludeDepth] = useState(true);
  const [threeProgress, setThreeProgress] = useState('');
  const [takesState, setTakesState] = useState({ takes: [], rendersMeta: null, handoff: null });
  const [sessionTakes, setSessionTakes] = useState([]);
  const [selectedTakePath, setSelectedTakePath] = useState('');
  const studioRootRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [polyModels, setPolyModels] = useState(null);
  const [polyLoading, setPolyLoading] = useState(false);
  const [polyDownloadingId, setPolyDownloadingId] = useState('');
  const [polyError, setPolyError] = useState('');
  const [projectGlbs, setProjectGlbs] = useState([]);
  const focusSelectedRef = useRef(null);
  const [assetImage, setAssetImage] = useState(null);
  const [assetGraph, setAssetGraph] = useState(null);
  const [assetBusy, setAssetBusy] = useState(false);
  const [generatedAsset, setGeneratedAsset] = useState(null);
  const [stageView, setStageView] = useState('3d');
  const [workspaceSection, setWorkspaceSection] = useState('shots');
  const [focusView, setFocusView] = useState(false);

  const [showTree, setShowTree] = useState(true);
  const [showInspector, setShowInspector] = useState(false);
  const [treeWidth, setTreeWidth] = useState(200);
  const [inspectorWidth, setInspectorWidth] = useState(INSPECTOR_WIDTH);
  const shotScroll = useRef(null);
  const lastInspectedShot = useRef(null);
  const sectionScroll = useRef(null);
  const sectionButtons = useRef(null);
  const draggedShot = useRef(null);
  const [dropShot, setDropShot] = useState(null);
  const [cameraSelection, setCameraSelection] = useState('');
  const [selectedProp, setSelectedProp] = useState(null);
  const [selectedShot, setSelectedShot] = useState(null);
  const [includedShots, setIncludedShots] = useState([]);
  const [playbackRange, setPlaybackRange] = useState(initial.sample ? 'all' : 'current');
  const job = useRef(null);
  const importInput = useRef(null);
  const planSignature = useMemo(() => JSON.stringify(plan), [plan]);
  const planFingerprint = useMemo(() => fingerprint(plan), [plan]);
  const stale = !!result && result.fingerprint !== planFingerprint;
  const frames = result?.shots.flatMap((shot, shotIndex) => shot.frames.map((src, frameIndex) => ({
    src, shotIndex, frameIndex, duration: shot.duration * 1000 / 3,
  }))) || [];

  useLayoutEffect(() => {
    if (!autoSave || sample) return;
    try {
      const signature = planSignature;
      if (link) {
        if (signature === savedPlan.current) localStorage.removeItem(linkedKey(link));
        else localStorage.setItem(linkedKey(link), JSON.stringify({ plan, baseline: savedPlan.current }));
      } else {
        if (normalizeProjectScope(planHomeRef.current) !== normalizeProjectScope(projectHome)) return;
        const keys = sceneStorageKeys(projectHome);
        if (signature === savedPlan.current && !localStorage.getItem(keys.baseline)) {
          localStorage.removeItem(keys.storage);
        } else {
          localStorage.setItem(keys.storage, signature);
        }
      }
    } catch { setError('Could not autosave this scene. Save the scene plan to keep it.'); }
  }, [plan, planSignature, autoSave, sample, link, savedRevision, projectHome]);
  useEffect(() => {
    if (desktop?.sceneSettings) desktop.sceneSettings().then((got) => { const settings = got || {}; setBlender(settings.executable || ''); setFolder(settings.outputRoot || ''); setTopview(settings.topview || ''); }).catch((err) => setError(plainError(err)));
  }, [desktop]);
  useEffect(() => { if (!visible) setPlaying(false); }, [visible]);
  useEffect(() => {
    if (!playing || !frames.length) return;
    const timer = setTimeout(() => setPreviewIndex((index) => (index + 1) % frames.length), frames[previewIndex % frames.length].duration);
    return () => clearTimeout(timer);
  }, [playing, previewIndex, result]);
  useEffect(() => () => { if (job.current) desktop?.cancelScene(job.current).catch(() => {}); }, [desktop]);

  const updatePlan = (patch) => setPlan((current) => ({ ...current, ...patch,
    shots: (patch.shots ?? current.shots).map((shot) => ({ ...shot, approval: 'draft' })) }));
  // Any 3D scene, from the story or new, can pull the film's cast and sets in.
  useEffect(() => {
    if (link || !visible || !desktop?.filmStudioAssets) return;
    let live = true;
    desktop.filmStudioAssets().then(assets => { if (live) setStandaloneAssets(assets); }).catch(() => { if (live) setStandaloneAssets(null); });
    return () => { live = false; };
  }, [link, visible, desktop]);
  const filmAssets = link ? link.assets : standaloneAssets;
  const castToAdd = (filmAssets?.cast || []).filter(actor => !plan.characters.some(character => character.castKey === actor.castKey));
  const addFromFilm = actor => updatePlan({ characters: [...plan.characters, characterFromCast(actor)] });
  const useFilmSet = set => {
    updatePlan({ location: set.name.slice(0, 120) });
    if (set.model) addProp('glb', { name: set.name, path: set.model });
  };
  const updateCharacter = (index, patch) => updatePlan({ characters: plan.characters.map((item, i) => i === index ? { ...item, ...patch } : item) });
  const updateShot = (index, patch) => setPlan((current) => ({ ...current, shots: current.shots.map((shot, i) => i === index
    ? { ...shot, ...patch, ...(Object.hasOwn(patch, 'approval') ? {} : { approval: 'draft' }) } : shot) }));

  const props = plan.props || [];
  const stage = normalizeStage(plan.stage);
  const cameras = plan.cameras ?? [];
  const selectedCamera = cameras.find(camera => camera.id === cameraSelection) ?? cameras[0];
  const updateCamera = patch => {
    try { setPlan(changeSceneCamera(plan, selectedCamera?.id, patch)); }
    catch (error) { setError(plainError(error)); }
  };
  const addCamera = (pose = {}) => {
    const id = crypto.randomUUID();
    try { setPlan(createSceneCamera(plan, { ...pose, id })); }
    catch (error) { setError(plainError(error)); return; }
    setCameraSelection(id);
    openSection('camera');
  };
  const recordUndo = (snapshot) => {
    setUndoStack((prev) => [...prev.slice(-29), snapshot]);
    setRedoStack([]);
  };
  const undoUserEdit = () => {
    if (running || readOnlyDemo || !undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-29), plan]);
    setPlan(prev);
    setDeletedToast(null);
    setSelectedProp((sel) => (sel != null && sel >= (prev.props || []).length ? null : sel));
  };
  const redoUserEdit = () => {
    if (running || readOnlyDemo || !redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-29), plan]);
    setPlan(next);
    setDeletedToast(null);
    setSelectedProp((sel) => (sel != null && sel >= (next.props || []).length ? null : sel));
  };
  const deleteProp = (index) => {
    if (running || readOnlyDemo) return;
    const target = (plan.props || [])[index];
    if (!target) return;
    if (target.locked) {
      setError(`Unlock "${target.name || `Object ${index + 1}`}" before deleting it.`);
      return;
    }
    const label = target.name || `${target.kind || 'Object'} ${index + 1}`;
    recordUndo(plan);
    const nextProps = (plan.props || []).filter((_, i) => i !== index);
    setSelectedProp((cur) => nextSelectionAfterDelete(cur, index, nextProps.length));
    updatePlan({ props: nextProps });
    setDeletedToast({ label });
    // Bug hunt 25 Nov 2026: deleting the focused row dropped focus to the page, so Ctrl+Z (undo) never reached 3D Studio.
    requestAnimationFrame(() => { const root = studioRootRef.current; if (root && !root.contains(document.activeElement)) root.focus({ preventScroll: true }); });
  };
  const toggleHideProp = (index) => {
    if (running || readOnlyDemo) return;
    const target = (plan.props || [])[index];
    if (!target) return;
    editProp(index, { hidden: !target.hidden });
  };
  const updateStage = patch => updatePlan({ stage: normalizeStage({ ...stage, ...patch }) });
  const addProp = (kind, file = {}) => {
    const nextIndex = (plan.props || []).length;
    if (nextIndex >= sceneLimits.props) return;
    recordUndo(plan);
    setDeletedToast(null);
    setPlan((current) => {
      const existing = current.props || [];
      if (existing.length >= sceneLimits.props) return current;
      return createSceneProp(current, { kind, id: crypto.randomUUID(), name: file.name?.slice(0, 80),
        parts: file.parts, file: file.path, credit: file.credit,
        position: [snapToStage(2 + existing.length % 3, stage.width, stage.snap), 0, -snapToStage(1 + Math.floor(existing.length / 3), stage.depth, stage.snap)] });
    });
    setSelectedProp(nextIndex);
  };
  const handleApplySetTemplate = (templateId, { replaceProps = true, applyCrowds = false } = {}) => {
    if (running || readOnlyDemo) return;
    try {
      const next = applySetTemplate(plan, templateId, {
        replaceProps,
        applyLighting: true,
        applyCamera: true,
        applyCrowds,
        makeId: () => crypto.randomUUID(),
      });
      recordUndo(plan);
      setDeletedToast(null);
      setSelectedProp(null);
      setPlan(next);
      setError('');
      if (stageView !== '3d' && stageView !== 'split') setStageView('3d');
    } catch (err) {
      setError(plainError(err));
    }
  };
  const crowds = Array.isArray(plan.crowds) ? plan.crowds : [];
  const totalCrowdExtras = countCrowdExtras(crowds);
  const handleAddCrowdPreset = (presetId) => {
    if (running || readOnlyDemo) return;
    const preset = CROWD_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    try {
      const laneOffset = crowds.length * 1.6;
      const basePts = preset.group.points.map(([x, y, z]) => [x, y, Math.max(-90, Math.min(90, z - laneOffset))]);
      const next = addSceneCrowdLane(
        plan,
        { ...preset.group, points: basePts, seed: (preset.group.seed || 101) + crowds.length * 37 },
        () => crypto.randomUUID(),
      );
      recordUndo(plan);
      setDeletedToast(null);
      setPlan(next);
      setError('');
    } catch (err) {
      setError(plainError(err));
    }
  };
  const handleUpdateCrowdGroup = (crowdId, patch) => {
    if (running || readOnlyDemo) return;
    try {
      const updated = crowds.map((g) => (g.id === crowdId ? { ...g, ...patch } : g));
      const next = setSceneCrowds(plan, normalizeCrowds(updated));
      recordUndo(plan);
      setDeletedToast(null);
      setPlan(next);
      setError('');
    } catch (err) {
      setError(plainError(err));
    }
  };
  const handleRemoveCrowdGroup = (crowdId) => {
    if (running || readOnlyDemo) return;
    try {
      const next = removeSceneCrowdLane(plan, crowdId);
      recordUndo(plan);
      setDeletedToast(null);
      setPlan(next);
      setError('');
    } catch (err) {
      setError(plainError(err));
    }
  };
  const handleClearCrowds = () => {
    if (running || readOnlyDemo || !crowds.length) return;
    try {
      const next = setSceneCrowds(plan, []);
      recordUndo(plan);
      setDeletedToast(null);
      setPlan(next);
      setError('');
    } catch (err) {
      setError(plainError(err));
    }
  };
  const handleCommitBrushBatch = (builtProps) => {
    if (running || readOnlyDemo || !Array.isArray(builtProps) || !builtProps.length) return;
    try {
      const next = addScenePropsBatch(plan, builtProps);
      recordUndo(plan);
      setDeletedToast(null);
      setSelectedProp(null);
      setPlan(next);
      setError('');
    } catch (err) {
      setError(plainError(err));
    }
  };
  useEffect(() => {
    if (!visible || !showInspector || workspaceSection !== 'assets' || !desktop?.projectAssetsList) return;
    let live = true;
    desktop.projectAssetsList({ query: '.glb' })
      .then((res) => {
        if (!live) return;
        const list = Array.isArray(res?.items) ? res.items.filter((item) => /\.glb$/i.test(item.name || '')) : [];
        setProjectGlbs(list.slice(0, 24));
      })
      .catch(() => { if (live) setProjectGlbs([]); });
    return () => { live = false; };
  }, [visible, showInspector, workspaceSection, desktop]);
  const handleLoadPolyhaven = async () => {
    if (!desktop?.polyhavenModels) return;
    setPolyLoading(true);
    setPolyError('');
    try { setPolyModels(await desktop.polyhavenModels()); }
    catch (err) { setPolyError(plainError(err)); }
    finally { setPolyLoading(false); }
  };
  const handleAddPolyhaven = async (item) => {
    if (!desktop?.polyhavenDownload || polyDownloadingId || running || readOnlyDemo) return;
    setPolyDownloadingId(item.id);
    setPolyError('');
    try {
      const got = await desktop.polyhavenDownload(item.id, item.name);
      if (got?.path) addProp('glb', { name: got.name || item.name, path: got.path, credit: got.credit || `${item.name} · Poly Haven (CC0)` });
    } catch (err) {
      setPolyError(plainError(err));
    } finally {
      setPolyDownloadingId('');
    }
  };
  const importProps = async () => {
    try {
      for (const file of await desktop.pickFiles('glb')) if (/\.glb$/i.test(file.name)) addProp('glb', file);
    } catch (err) { setError(plainError(err)); }
  };
  const pickAssetImage = async () => {
    try {
      const [file] = await desktop.pickFiles('picture');
      if (file) { setAssetImage(file); setGeneratedAsset(null); }
    } catch (err) { setError(plainError(err)); }
  };
  const loadAssetGraph = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error('Choose an API workflow smaller than 2 MB.');
      setAssetGraph({ name: file.name, graph: JSON.parse(await file.text()) });
      setError('');
    } catch (err) { setError(`Could not read the API workflow: ${err.message}`); }
  };
  const generateAsset = async () => {
    setAssetBusy(true);
    setGeneratedAsset(null);
    setError('');
    try { setGeneratedAsset(await desktop.generateSceneAsset(assetImage.path, assetGraph.graph)); }
    catch (err) { setError(plainError(err)); }
    finally { setAssetBusy(false); }
  };
  const editProp = (index, patch) => {
    try {
      const next = changeSceneProp(plan, index, patch);
      if (next !== plan) {
        recordUndo(plan);
        setDeletedToast(null);
      }
      setPlan(next);
    } catch (error) { setError(plainError(error)); }
  };

  const placeProp = (index, { x, y }) => {
    if (!props[index] || props[index].locked || readOnlyDemo) return;
    editProp(index, { x: snapToStage(x, stage.width, stage.snap), y: snapToStage(y, stage.depth, stage.snap) });
  };

  const transformProp = (index, patch) => {
    if (running || readOnlyDemo || !patch || typeof patch !== 'object') return;
    const target = (plan.props || [])[index];
    if (!target || target.locked) return;
    const cleanPatch = {};
    for (const key of ['x', 'y', 'elevation', 'rotation', 'scale']) {
      if (Object.hasOwn(patch, key) && patch[key] !== undefined) cleanPatch[key] = patch[key];
    }
    if (!Object.keys(cleanPatch).length) return;
    editProp(index, cleanPatch);
  };

  const updateCameraFromView = (cameraId, pose) => {
    if (running || readOnlyDemo || !cameraId || !pose || typeof pose !== 'object') return;
    const targetCamera = (plan.cameras || []).find((camera) => camera.id === cameraId);
    if (!targetCamera || targetCamera.locked) return;
    const patch = {};
    for (const key of ['position', 'target', 'fov']) {
      if (Object.hasOwn(pose, key) && pose[key] !== undefined) patch[key] = pose[key];
    }
    if (!Object.keys(patch).length) return;
    try {
      const next = changeSceneCamera(plan, cameraId, patch);
      if (next !== plan) {
        recordUndo(plan);
        setDeletedToast(null);
      }
      setPlan(next);
      setError('');
    } catch (err) { setError(plainError(err)); }
  };

  // Base view blocking: an actor's keyframes for the shot on screen (same cleaning as the Actor path card).
  const setPathKeys = (actorIndex, keys) => {
    if (readOnlyDemo || !activeShot) return;
    const existing = (activeShot.actorPaths || []).find(path => path.actor === actorIndex);
    const others = (activeShot.actorPaths || []).filter(path => path.actor !== actorIndex);
    const clean = normalizeActorPaths([...others, ...(keys.length ? [{ ...existing, actor: actorIndex, keys }] : [])], plan.characters.length, activeShot.duration)
      .sort((a, b) => a.actor - b.actor);
    updateShot(activeIndex, { actorPaths: clean.length ? clean : undefined });
  };

  const markPlanSaved = (signature) => {
    savedPlan.current = signature;
    if (!link) writePreference(localStorage, sceneStorageKeys(projectHome).baseline, signature);
    setSavedRevision((revision) => revision + 1);
  };
  const readOnlyDemo = sample && plan.fps === 24;
  const suspendedDirty = !!previousProject && JSON.stringify(previousProject.plan) !== savedPlan.current;
  const savePlan = async (saveAs = false) => {
    try {
      if (readOnlyDemo && !suspendedDirty) return false;
      const target = suspendedDirty ? previousProject.plan : plan;
      const signature = JSON.stringify(target);
      const normalized = normalizeScenePlan(target);
      if (link) await desktop.filmStudioSave(link, normalized);
      else if (desktop) {
        const savedPath = await desktop.saveScenePlan(JSON.stringify(normalized, null, 2), { filePath: currentFilePath, saveAs: !!saveAs });
        if (!savedPath) return false;
        setCurrentFilePath(savedPath);
        if (!suspendedDirty) writeSavedScenePath(projectHome, savedPath);
      } else downloadJson(normalized, 'scene-plan.scene');
      markPlanSaved(signature);
      if (!suspendedDirty) { setSample(false); setPreviousProject(null); }
      setRecoveredDraftTitle('');
      setError('');
      return true;
    } catch (err) { setError(`Could not save scene plan: ${err.message}`); return false; }
  };
  const hasDirtyDrafts = () => [...documents.current.values()].some(draft =>
    (draft.previousProject || !draft.sample) && JSON.stringify(draft.previousProject?.plan || draft.plan) !== draft.signature);
  const saveAllPlans = async () => {
    if ((suspendedDirty || (!sample && JSON.stringify(plan) !== savedPlan.current)) && !await savePlan(false)) return false;
    for (const draft of documents.current.values()) {
      if (draft.sample && !draft.previousProject) continue;
      const current = draft.previousProject?.plan || draft.plan;
      const signature = JSON.stringify(current);
      if (signature === draft.signature) continue;
      try {
        if (draft.link) {
          await desktop.filmStudioSave(draft.link, normalizeScenePlan(current));
          localStorage.removeItem(linkedKey(draft.link));
        } else {
          const normalized = normalizeScenePlan(current);
          if (desktop && !await desktop.saveScenePlan(JSON.stringify(normalized, null, 2), { filePath: currentFilePath })) return false;
          if (!desktop) downloadJson(normalized, 'scene-plan.scene');
          writePreference(localStorage, sceneStorageKeys(projectHome).baseline, signature);
        }
        draft.signature = signature;
      } catch (err) { setError('Could not save a 3D draft: ' + plainError(err)); return false; }
    }
    return true;
  };
  useLayoutEffect(() => {
    onSceneStateChange({ dirty: hasDirtyDrafts() || suspendedDirty || (!sample && JSON.stringify(plan) !== savedPlan.current), running, save: saveAllPlans });
  }, [plan, running, sample, suspendedDirty, savedRevision, link, onSceneStateChange]);

  const choose = async (fn, setter) => {
    try { const value = await fn(); if (value) { setter(value); setError(''); } }
    catch (err) { setError(plainError(err)); }
  };
  const openPlan = (loaded, filePath = '') => {
    planHomeRef.current = projectHome;
    const cleanPath = typeof filePath === 'string' ? filePath.trim() : '';
    setCurrentFilePath(cleanPath);
    writeSavedScenePath(projectHome, cleanPath);
    setSelectedProp(null);
    setUndoStack([]);
    setRedoStack([]);
    setDeletedToast(null);
    setRecoveredDraftTitle('');
    setPlan(loaded); setSample(false); setPreviousProject(null); setSelectedShot(loaded.shots[0].id); setIncludedShots([]); setPlaybackRange('current'); setMotionBaseline(null); markPlanSaved(JSON.stringify(loaded)); setResult(null); setError('');
  };
  const settleBeforeOpen = async (action = 'opening another plan') => {
    const isDirty = suspendedDirty || (!sample && JSON.stringify(plan) !== savedPlan.current);
    if (!isDirty) return true;
    const title = `Save changes to ${plan.title || 'this 3D scene'} before ${action}?`;
    const choice = desktop?.confirmSave
      ? await desktop.confirmSave(title, "If you don't save, the changes are lost.")
      : window.confirm(`${title}\n\nOK saves first. Cancel goes on without saving.`) ? 'save' : 'discard';
    if (choice === 'cancel') return false;
    if (choice === 'save') return savePlan(false);
    return true;
  };
  const openPlanDialog = async () => {
    if (suspendedDirty) return;
    if (!await settleBeforeOpen()) return;
    if (desktop?.openScenePlan) {
      try {
        const res = await desktop.openScenePlan();
        if (!res?.text) return;
        openPlan(identifyShots(normalizeScenePlan(unwrapScenePlan(JSON.parse(res.text)))), res.file || '');
      } catch (err) { setError(`Could not open scene plan: ${plainError(err)}`); }
      return;
    }
    importInput.current?.click();
  };
  const importPlan = async (event) => {
    try {
      const file = event.target.files?.[0];
      if (!file) return;
      if (!await settleBeforeOpen()) { event.target.value = ''; return; }
      const filePath = desktop?.pathForFile?.(file) || '';
      const loaded = identifyShots(normalizeScenePlan(unwrapScenePlan(JSON.parse(await file.text()))));
      openPlan(loaded, filePath);
    } catch (err) { setError(`Could not open scene plan: ${err.message}`); }
    event.target.value = '';
  };
  const projectRoot = useMemo(
    () => deriveSceneProjectRoot({ link, currentFilePath, projectHome, plan, folder }),
    [link, currentFilePath, projectHome, plan, folder],
  );
  const takesReqRef = useRef(0);
  const prevProjectRootRef = useRef(projectRoot);
  useLayoutEffect(() => {
    if (prevProjectRootRef.current !== projectRoot) {
      prevProjectRootRef.current = projectRoot;
      takesReqRef.current += 1;
      setTakesState({ takes: [], rendersMeta: null, handoff: null });
      setSessionTakes([]);
      setSelectedTakePath('');
    }
  }, [projectRoot]);
  const refreshTakes = async (overrideResultDir = '') => {
    if (!desktop?.projectListTakes) return;
    const resultDir = overrideResultDir || result?.directory || '';
    if (!projectRoot && !resultDir) return;
    const reqId = ++takesReqRef.current;
    const targetRoot = projectRoot;
    try {
      const got = await desktop.projectListTakes({ projectRoot: targetRoot, resultDir });
      if (takesReqRef.current !== reqId) return;
      if (got && Array.isArray(got.takes)) {
        setTakesState({
          takes: got.takes,
          rendersMeta: got.rendersMeta || null,
          handoff: got.handoff || null,
        });
      }
    } catch { /* Ignore when project folder is not ready. */ }
  };
  const render = async (motion = false) => {
    if (!desktop || running) return;
    let snapshot;
    try { snapshot = normalizeScenePlan(plan); } catch (err) { setError(plainError(err)); return; }
    const id = crypto.randomUUID(); job.current = id;
    setRunning(true); setPlaying(false); setError('');
    try {
      const output = await desktop.renderScene(id, snapshot, motion);
      setResult({ ...output, fingerprint: fingerprint(plan) }); setPreviewIndex(0);
      void refreshTakes(output?.directory || '');
    } catch (err) { setError(`Blender: ${err.message}`); }
    finally { job.current = null; setRunning(false); }
  };
  const renderWithThree = async (motion = true) => {
    if (!desktop?.threeRenderBegin || running) return;
    let snapshot;
    try { snapshot = normalizeScenePlan(plan); } catch (err) { setError(plainError(err)); return; }
    if (!captureCamera.current?.beginRenderSession) {
      setStageView('3d');
      for (let i = 0; i < 20 && !captureCamera.current?.beginRenderSession; i++) {
        await new Promise((r) => setTimeout(r, 80));
      }
    }
    const camApi = captureCamera.current;
    if (!camApi?.beginRenderSession) {
      setError('Open the 3D View and wait for the camera preview, then render with Three.js.');
      return;
    }
    const id = crypto.randomUUID();
    job.current = id;
    setRunning(true);
    setPlaying(false);
    setError('');
    setThreeProgress('Preparing Three.js frames…');
    let sessionStarted = false;
    try {
      const begun = await desktop.threeRenderBegin(id, snapshot, { motion, quality: threeQuality, includeDepth });
      camApi.beginRenderSession(begun.width, begun.height, { includeDepth });
      sessionStarted = true;
      const cameraSamplesByShot = [];
      let renderedFrames = 0;
      const totalToRender = begun.timeline.shots.reduce(
        (sum, s) => sum + (motion ? s.frameCount : s.stills.length),
        0,
      );
      for (const shotMeta of begun.timeline.shots) {
        const shotObj = snapshot.shots[shotMeta.index];
        const offsets = motion
          ? Array.from({ length: shotMeta.frameCount }, (_, i) => i)
          : [...new Set(shotMeta.stills)];
        const samples = [];
        for (const frameOffset of offsets) {
          if (job.current !== id) throw new Error('Render stopped.');
          const progressVal = shotMeta.frameCount > 1 ? frameOffset / (shotMeta.frameCount - 1) : 0;
          const secondsVal = progressVal * shotMeta.duration;
          const stillNumbers = shotMeta.stills.flatMap((s, i) => (s === frameOffset ? [i + 1] : []));
          const { dataUrl, depthDataUrl, camera } = camApi.capturePngFrame({
            shot: shotObj,
            shotIndex: shotMeta.index,
            seconds: secondsVal,
            progress: progressVal,
          });
          if (stillNumbers.length > 0 || frameOffset === 0 || frameOffset === shotMeta.frameCount - 1 || frameOffset % Math.max(1, Math.round(begun.fps / 2)) === 0) {
            if (camera) samples.push({ frame: shotMeta.start + frameOffset, ...camera });
          }
          await desktop.threeRenderFrame(id, {
            shotIndex: shotMeta.index,
            frameOffset,
            dataUrl,
            ...(depthDataUrl ? { depthDataUrl } : {}),
            stillNumbers,
          });
          renderedFrames += 1;
          setThreeProgress(`Shot ${shotMeta.index + 1}/${begun.timeline.shots.length} · frame ${renderedFrames}/${totalToRender}`);
          if (renderedFrames % 4 === 0) await new Promise((r) => setTimeout(r, 0));
        }
        cameraSamplesByShot[shotMeta.index] = samples;
      }
      setThreeProgress(motion ? 'Encoding motion video…' : 'Saving Three.js storyboard…');
      const output = await desktop.threeRenderFinish(id, { cameraSamplesByShot });
      setResult({ ...output, ...(output?.depthFile ? { depthFile: output.depthFile } : {}), fingerprint: fingerprint(plan) });
      setPreviewIndex(0);
      void refreshTakes(output?.directory || '');
    } catch (err) {
      setError(`Three.js: ${plainError(err)}`);
    } finally {
      if (sessionStarted) {
        try { camApi.endRenderSession?.(); } catch { /* ignore */ }
      }
      job.current = null;
      setThreeProgress('');
      setRunning(false);
    }
  };
  const studio3dBridge = getStudio3dBridge(desktop);
  const canBinary3dExport = supportsBinaryStudio3dExport(studio3dBridge);
  const exportBinaryMp4 = async () => {
    if (!canBinary3dExport || running || !folder) return;
    let snapshot;
    try { snapshot = normalizeScenePlan(plan); } catch (err) { setError(plainError(err)); return; }
    if (!captureCamera.current?.captureRgbaFrame) {
      setStageView('3d');
      for (let i = 0; i < 20 && !captureCamera.current?.captureRgbaFrame; i++) {
        await new Promise((r) => setTimeout(r, 80));
      }
    }
    const camApi = captureCamera.current;
    if (!camApi?.captureRgbaFrame) {
      setError('Open the 3D View and wait for the camera preview, then export MP4.');
      return;
    }
    const presetDims = threeQuality === 'h3' ? { width: 1152, height: 640 } : threeQuality === 'draft' ? { width: 960, height: 540 } : { width: 1280, height: 720 };
    const fps = snapshot.fps === 24 ? 24 : 12;
    const shots = (snapshot.shots || []).map((s, index) => ({
      index,
      id: s.id || `shot-${index + 1}`,
      duration: Math.max(0.1, Number(s.duration) || 1),
      frameCount: Math.max(2, Math.round(Math.max(0.1, Number(s.duration) || 1) * fps)),
    }));
    const safeTitle = String(snapshot.title || 'scene').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'scene';
    const sep = folder.includes('\\') ? '\\' : '/';
    const outPath = `${folder.replace(/[\\/]+$/, '')}${sep}${safeTitle}-direct-${Date.now()}.mp4`;
    const id = crypto.randomUUID();
    job.current = id;
    setRunning(true);
    setPlaying(false);
    setError('');
    setThreeProgress('Streaming RGBA frames to FFmpeg…');
    try {
      const done = await exportStudio3dBinary({
        bridge: studio3dBridge,
        captureApi: camApi,
        snapshot,
        timeline: { fps, shots },
        outPath,
        width: presetDims.width,
        height: presetDims.height,
        fps,
        mode: 'rgba',
        shouldAbort: () => job.current !== id,
        onProgress: ({ shotIndex: si, shotCount, frameIndex, totalFrames }) => {
          setThreeProgress(`Direct MP4 · Shot ${si + 1}/${shotCount} · frame ${frameIndex}/${totalFrames}`);
        },
      });
      if (done?.outPath) {
        setResult((prev) => ({
          ...(prev || {}),
          directory: folder,
          engine: 'three',
          motionFile: done.outPath,
          shots: prev?.shots || [],
          fingerprint: fingerprint(plan),
        }));
        void refreshTakes(folder);
      }
    } catch (err) {
      setError(`Direct MP4 export: ${plainError(err)}`);
    } finally {
      job.current = null;
      setThreeProgress('');
      setRunning(false);
    }
  };
  const saveSheet = async () => {
    try {
      const dataUrl = await createSheet(plan, result);
      if (desktop?.saveSceneSheet) await desktop.saveSceneSheet(dataUrl);
      else triggerDownload(dataUrl, 'storyboard.png');
    } catch (err) { setError(`Could not save storyboard: ${err.message || err}`); }
  };
  const openOutput = async (open, path) => {
    try { const problem = await open(path); if (problem) setError(problem); }
    catch (err) { setError(plainError(err)); }
  };
  const topviewAction = async (action) => {
    if (running) return;
    setRunning(true); setError('');
    try { await action(); } catch (err) { setError(`Topview: ${err.message}`); }
    finally { setRunning(false); }
  };

  const selectedIndex = Math.max(0, plan.shots.findIndex(shot => shot.id === selectedShot));
  const inspectedShot = plan.shots[selectedIndex];
  // Framing check (#192): start, middle and end from the live shot camera, cleared when the shot or plan changes.
  const [framing, setFraming] = useState(null);
  const [useBrain, setUseBrain] = useBrainToggle('3d');
  const framingKey = JSON.stringify([inspectedShot, plan.cameras, plan.fps]);
  useEffect(() => { setFraming(null); }, [framingKey]);
  const checkFraming = () => {
    const at = framingFrames(inspectedShot.duration, plan.fps);
    const shot = captureCamera.current?.({ shot: inspectedShot, frames: at });
    if (!shot?.frames) { setError('Open the 3D View and wait for the camera preview, then check the framing.'); return; }
    setFraming(at.map((frame, i) => ({ ...frame, src: shot.frames[i] })));
  };
  useLayoutEffect(() => {
    if (workspaceSection !== 'shots' || !showInspector || focusView || lastInspectedShot.current === inspectedShot.id) return;
    shotScroll.current.scrollTop = 0;
    lastInspectedShot.current = inspectedShot.id;
  }, [workspaceSection, showInspector, focusView, inspectedShot.id]);
  useLayoutEffect(() => { if (sectionScroll.current) sectionScroll.current.scrollTop = 0; }, [workspaceSection]);
  const indexedShots = plan.shots.map((shot, index) => ({ ...shot, index }));
  const chosenShots = indexedShots.filter(shot => includedShots.includes(shot.id));
  const range = playbackRange === 'all' ? indexedShots
    : playbackRange === 'selected' && chosenShots.length ? chosenShots : [indexedShots[selectedIndex]];
  const clock = useShotClock(range, visible && !running, plan.fps);
  const switchDocument = (nextLink, initialPlan, saved, warning = '', { forceReload = false } = {}) => {
    if (running || rigJob.current) { setError('Wait for the current 3D job to finish before opening another scene.'); return; }
    const currentKey = link ? linkedKey(link) : 'standalone';
    const nextKey = nextLink ? linkedKey(nextLink) : 'standalone';
    if (nextLink && currentKey === nextKey && !forceReload) { setLink(nextLink); return; }
    if (!forceReload || currentKey !== nextKey) {
      documents.current.set(currentKey, { link, plan, sample, previousProject, result, motionBaseline, currentFilePath,
        signature: savedPlan.current, selectedProp, selectedShot, includedShots, playbackRange, cameraSelection, frame: clock.frame });
    }
    const draft = forceReload ? null : documents.current.get(nextKey);
    documents.current.delete(nextKey);
    if (forceReload && nextLink) {
      try { localStorage.removeItem(nextKey); } catch { /* ignore */ }
    }
    let nextPlan = draft?.plan || initialPlan;
    const signature = draft?.signature ?? (saved ? JSON.stringify(nextPlan) : '');
    if (nextLink && !draft && autoSave && !forceReload) {
      try {
        const recovery = JSON.parse(localStorage.getItem(nextKey));
        if (recovery?.baseline === signature) nextPlan = identifyShots(normalizeScenePlan(unwrapScenePlan(recovery.plan)));
      } catch { /* The saved plan still opens. */ }
    }
    savedPlan.current = signature;
    setLink(nextLink);
    setCurrentFilePath(nextLink ? '' : (draft?.currentFilePath || ''));
    setPlan(nextPlan);
    setSample(draft?.sample ?? false);
    setPreviousProject(draft?.previousProject || null);
    setResult(draft?.result || null);
    setMotionBaseline(draft?.motionBaseline || null);
    setSelectedProp(draft?.selectedProp ?? null);
    setCameraSelection(draft?.cameraSelection || '');
    setSelectedShot(draft?.selectedShot || null);
    setIncludedShots(draft?.includedShots || []);
    setPlaybackRange(draft?.playbackRange || 'current');
    restoreFrame.current = draft?.frame || 0;
    setLinkedWarning(warning);
    setError('');
  };
  useLayoutEffect(() => {
    if (restoreFrame.current === null) return;
    clock.seek(restoreFrame.current);
    restoreFrame.current = null;
  });
  const startEmptyScene = ({ clearStorage = true } = {}) => {
    // A new scene belongs to the open project; a default scene still on its way from the old switch must not replace it.
    planHomeRef.current = projectHome;
    scopeReqRef.current += 1;
    const fresh = projectHome ? makeProjectEmptyPlan(projectName, emptyPlan) : emptyPlan();
    if (!projectHome) documents.current.delete('standalone');
    setLink(null);
    setLinkedWarning('');
    setCurrentFilePath('');
    setSample(false);
    setPreviousProject(null);
    setSelectedProp(null);
    setCameraSelection('');
    setSelectedShot(fresh.shots?.[0]?.id || null);
    setIncludedShots([]);
    setPlaybackRange('current');
    setResult(null);
    setTakesState({ takes: [], rendersMeta: null, handoff: null });
    setSessionTakes([]);
    setSelectedTakePath('');
    setMotionBaseline(null);
    setUndoStack([]);
    setRedoStack([]);
    setDeletedToast(null);
    setError('');
    setRecoveredDraftTitle('');
    clock.seek(0);
    savedPlan.current = JSON.stringify(fresh);
    setPlan(fresh);
    setSavedRevision((revision) => revision + 1);
    if (clearStorage) {
      clearSceneStorage(localStorage, projectHome);
      writeSavedScenePath(projectHome, '');
    }
  };
  const requestNewScene = async () => {
    if (running || rigJob.current) {
      setError('Wait for the current 3D job to finish before opening another scene.');
      return;
    }
    if (link) {
      const currentKey = linkedKey(link);
      documents.current.set(currentKey, {
        link, plan, sample, previousProject, result, motionBaseline,
        signature: savedPlan.current, selectedProp, selectedShot, includedShots, playbackRange, cameraSelection, frame: clock.frame,
      });
      if (documents.current.has('standalone')) {
        const standalone = documents.current.get('standalone');
        const targetPlan = standalone.previousProject?.plan || standalone.plan;
        const dirty = (standalone.previousProject || !standalone.sample) && JSON.stringify(targetPlan) !== standalone.signature;
        if (dirty) {
          const title = `Save changes to ${targetPlan?.title || 'this 3D scene'} before starting a new scene?`;
          const choice = desktop?.confirmSave
            ? await desktop.confirmSave(title, "If you don't save, the changes are lost.")
            : window.confirm(`${title}\n\nOK saves first. Cancel goes on without saving.`) ? 'save' : 'discard';
          if (choice === 'cancel') return;
          if (choice === 'save') {
            try {
              const normalized = normalizeScenePlan(targetPlan);
              if (desktop) {
                const savedPath = await desktop.saveScenePlan(JSON.stringify(normalized, null, 2), { filePath: '', saveAs: false });
                if (!savedPath) return;
              } else {
                downloadJson(normalized, 'scene-plan.scene');
              }
              writePreference(localStorage, sceneStorageKeys(projectHome).baseline, JSON.stringify(targetPlan));
            } catch (err) {
              setError(`Could not save scene plan: ${err.message}`);
              return;
            }
          }
        }
        documents.current.delete('standalone');
      }
      startEmptyScene({ clearStorage: true });
      return;
    }
    if (!await settleBeforeOpen('starting a new scene')) return;
    startEmptyScene({ clearStorage: true });
  };
  useEffect(() => {
    if (!openedScenePlan) return;
    if (openedScenePlan.linkedScene) {
      const { link: nextLink, plan: nextPlan, saved, warning } = openedScenePlan.linkedScene;
      switchDocument(nextLink, identifyShots({ ...nextPlan, id: nextPlan.id || nextLink.sceneId }), saved, warning, { forceReload: !!openedScenePlan.forceReload });
      return;
    }
    if (openedScenePlan.newScene) {
      void requestNewScene();
      return;
    }
    if (link && !openedScenePlan.forceReload) {
      if (documents.current.has('standalone')) {
        setError('Return to your standalone project before opening a different plan.');
        return;
      }
    }
    if (!openedScenePlan.forceReload && (suspendedDirty || (!sample && JSON.stringify(plan) !== savedPlan.current))) {
      setError('Save your current scene plan before opening another standalone project.');
      return;
    }
    if (typeof openedScenePlan.scenePlan !== 'string') return;
    try {
      if (link) {
        setLink(null);
        documents.current.delete('standalone');
      }
      openPlan(identifyShots(normalizeScenePlan(unwrapScenePlan(JSON.parse(openedScenePlan.scenePlan)))), openedScenePlan.file || '');
    }
    catch (err) { setError('Could not open scene plan: ' + plainError(err)); }
  }, [openedScenePlan]);
  useEffect(() => {
    const scope = normalizeProjectScope(projectHome);
    const keys = sceneStorageKeys(projectHome);
    if (!didInitScopeRef.current) {
      didInitScopeRef.current = true;
      prevScopeRef.current = scope;
      if (!scope) return;
      if (openedScenePlanRef.current?.linkedScene || openedScenePlanRef.current?.scenePlan || openedScenePlanRef.current?.newScene) return;
      if (link && isPathInsideScope(link.root, projectHome)) return;
      if (currentFilePath && isPathInsideScope(currentFilePath, projectHome)) return;
      if (!initial.hasStored && desktop?.projectDefaultScene) {
        const reqId = ++scopeReqRef.current;
        desktop.projectDefaultScene(projectHome).then((found) => {
          if (scopeReqRef.current !== reqId || !found?.text) return;
          try { openPlan(identifyShots(normalizeScenePlan(unwrapScenePlan(JSON.parse(found.text)))), found.file || ''); }
          catch { /* Ignore invalid default scene files. */ }
        }).catch(() => {});
      }
      return;
    }
    if (scope === prevScopeRef.current) return;
    prevScopeRef.current = scope;
    if (scope) setRecoveredDraftTitle('');
    const reqId = ++scopeReqRef.current;
    documents.current.clear();
    setUndoStack([]);
    setRedoStack([]);
    setDeletedToast(null);
    if (link && isPathInsideScope(link.root, projectHome)) { planHomeRef.current = projectHome; return; }
    setLink(null);
    setCurrentFilePath('');
    setSelectedProp(null);
    setSelectedShot(null);
    setIncludedShots([]);
    setResult(null);
    setTakesState({ takes: [], rendersMeta: null, handoff: null });
    setSessionTakes([]);
    setSelectedTakePath('');
    setMotionBaseline(null);
    setPreviousProject(null);
    setLinkedWarning('');
    setError('');
    const next = loadPlan(projectHome, projectName);
    setRecoveredDraftTitle(!scope && next.hasStored && next.plan?.title ? String(next.plan.title) : '');
    if (!next.hasStored && scope && desktop?.projectDefaultScene) {
      desktop.projectDefaultScene(projectHome).then((found) => {
        if (scopeReqRef.current !== reqId) return;
        if (found?.text) {
          try {
            openPlan(identifyShots(normalizeScenePlan(unwrapScenePlan(JSON.parse(found.text)))), found.file || '');
            return;
          } catch { /* Fall back to clean empty project scene. */ }
        }
        const fresh = makeProjectEmptyPlan(projectName, emptyPlan);
        planHomeRef.current = projectHome;
        savedPlan.current = JSON.stringify(fresh);
        setPlan(fresh);
        setSample(false);
        setSelectedShot(fresh.shots?.[0]?.id || null);
        setPlaybackRange('current');
        clock.seek(0);
        setSavedRevision((r) => r + 1);
      }).catch(() => {
        if (scopeReqRef.current !== reqId) return;
        const fresh = makeProjectEmptyPlan(projectName, emptyPlan);
        planHomeRef.current = projectHome;
        savedPlan.current = JSON.stringify(fresh);
        setPlan(fresh);
        setSample(false);
        setSelectedShot(fresh.shots?.[0]?.id || null);
        setPlaybackRange('current');
        clock.seek(0);
        setSavedRevision((r) => r + 1);
      });
      return;
    }
    savedPlan.current = keys.scoped && !next.hasStored
      ? JSON.stringify(next.plan)
      : readBaseline(localStorage, keys.baseline, readBaseline(localStorage, keys.storage, '') ? '' : JSON.stringify(next.plan));
    setCurrentFilePath(next.hasStored ? readSavedScenePath(projectHome) : '');
    planHomeRef.current = projectHome;
    setPlan(next.plan);
    setSample(next.sample);
    setSelectedShot(next.plan.shots?.[0]?.id || null);
    setPlaybackRange(next.sample ? 'all' : 'current');
    clock.seek(0);
    setSavedRevision((r) => r + 1);
  }, [projectHome]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (demoRequest && visible && playbackRange === 'all') {
      setDemoRequest(false);
      if (!clock.playing) clock.toggle();
    }
  }, [demoRequest, visible, playbackRange, clock]);
  const switchFromSample = (copy) => {
    if (!copy) {
      startEmptyScene({ clearStorage: true });
      return;
    }
    clock.seek(0);
    setCurrentFilePath('');
    writeSavedScenePath(projectHome, '');
    setSample(false);
    setPreviousProject(null);
    setSelectedProp(null);
    setIncludedShots([]);
    setPlaybackRange('current');
    setResult(null);
    setRecoveredDraftTitle('');
    const next = { ...plan, id: crypto.randomUUID(), title: `${plan.title} copy`, shots: plan.shots.map(shot => ({ ...shot, id: crypto.randomUUID() })) };
    setSelectedShot(next.shots[0].id);
    setPlan(next);
  };
  const viewSample = () => {
    setPreviousProject({ plan, result, motionBaseline, currentFilePath });
    setCurrentFilePath('');
    setPlan(showcase());
    setSample(true);
    setStageView('3d');
    setSelectedProp(null);
    setSelectedShot(null);
    setPlaybackRange('all');
    setIncludedShots([]);
    setResult(null);
    clock.seek(0);
  };
  const returnFromSample = () => {
    setPlan(previousProject.plan);
    setResult(previousProject.result);
    setMotionBaseline(previousProject.motionBaseline);
    setCurrentFilePath(previousProject.currentFilePath || '');
    setPreviousProject(null);
    setSample(false);
    setSelectedShot(null);
    setSelectedProp(null);
    setPlaybackRange('current');
    clock.seek(0);
  };
  const activeIndex = clock.shotIndex;
  const activeShot = plan.shots[activeIndex];
  const sceneId = link?.sceneId || plan.id;
  const starredScopeKey = link ? linkedKey(link) : (normalizeProjectScope(projectRoot) || sceneId || 'standalone');
  const starredStorageKey = `anythingoflow-starred-takes:${starredScopeKey}`;
  const [starredTakes, setStarredTakes] = useState(() => {
    try {
      const raw = localStorage.getItem(starredStorageKey);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
  });
  useEffect(() => {
    try {
      const raw = localStorage.getItem(starredStorageKey);
      const parsed = raw ? JSON.parse(raw) : {};
      setStarredTakes(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
    } catch { setStarredTakes({}); }
  }, [starredStorageKey]);
  const onToggleStar = (takePath) => {
    if (!takePath) return;
    setStarredTakes((prev) => {
      const next = { ...prev };
      if (next[takePath]) delete next[takePath];
      else next[takePath] = true;
      try { localStorage.setItem(starredStorageKey, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  useEffect(() => {
    if (!visible) return;
    void refreshTakes();
  }, [desktop, visible, projectRoot, currentFilePath, result?.directory, result?.motionFile, result?.depthFile]); // eslint-disable-line react-hooks/exhaustive-deps
  const takes = useMemo(() => {
    const byPath = new Map();
    const pushTake = (raw, fallbackKind = 'final') => {
      if (!raw) return;
      const takePath = typeof raw === 'string' ? raw : (raw.path || raw.video || '');
      if (!takePath) return;
      const norm = takePath.toLowerCase();
      if (byPath.has(norm)) return;
      const name = (typeof raw === 'object' && raw.name) || takePath.split(/[\\/]/).pop() || 'take.mp4';
      const folderPath = (typeof raw === 'object' && raw.folder) || takePath.replace(/[\\/][^\\/]*$/, '');
      const label = (typeof raw === 'object' && raw.label) || folderPath.split(/[\\/]/).pop() || name;
      byPath.set(norm, {
        id: (typeof raw === 'object' && raw.id) || takePath,
        name,
        label,
        path: takePath,
        url: (typeof raw === 'object' && raw.url) || desktop?.mediaFileUrl?.(takePath) || fileUrl(takePath),
        folder: folderPath,
        kind: (typeof raw === 'object' && raw.kind) || fallbackKind,
        size: Number(raw?.size) || 0,
        mtimeMs: Number(raw?.mtimeMs) || 0,
        shotIndex: Number.isInteger(raw?.shotIndex) ? raw.shotIndex : null,
        meta: raw?.meta || (Number.isFinite(raw?.seconds) ? { seconds: raw.seconds } : undefined),
      });
    };
    for (const item of takesState.takes || []) pushTake(item, 'final');
    for (const item of sessionTakes) pushTake(item, 'final');
    for (const item of result?.localTakes || []) pushTake(item, 'final');
    for (const item of result?.onlineTakes || []) pushTake(item, 'final');
    if (result?.motionFile) pushTake({ path: result.motionFile, kind: 'preview', label: 'Three.js Preview' }, 'preview');
    if (result?.depthFile) pushTake({ path: result.depthFile, kind: 'depth', label: 'Z-Depth Pass' }, 'depth');
    return Array.from(byPath.values());
  }, [takesState.takes, sessionTakes, result?.localTakes, result?.onlineTakes, result?.motionFile, result?.depthFile, desktop]);
  const finalTakes = useMemo(() => takes.filter((item) => item.kind === 'final'), [takes]);
  useEffect(() => {
    if (!takes.length) {
      if (selectedTakePath) setSelectedTakePath('');
      return;
    }
    if (selectedTakePath && takes.some((item) => item.path === selectedTakePath)) return;
    const preferred = finalTakes.find((item) => starredTakes[item.path]) || finalTakes[0] || takes[0];
    if (preferred?.path) setSelectedTakePath(preferred.path);
  }, [takes, finalTakes, selectedTakePath, starredTakes]);
  const handleTakeCreated = (take) => {
    if (!take) return;
    const takePath = typeof take === 'string' ? take : (take.path || take.video || '');
    if (takePath) {
      setSessionTakes((prev) => {
        const filtered = prev.filter((item) => (item?.path || item?.video) !== takePath);
        return [{ ...(typeof take === 'object' ? take : { path: takePath }), kind: 'final', mtimeMs: Date.now() }, ...filtered];
      });
      setSelectedTakePath(takePath);
    }
    void refreshTakes();
  };
  const handleOpenTake = (takeOrPath) => {
    const takePath = typeof takeOrPath === 'string' ? takeOrPath : (takeOrPath?.path || takeOrPath?.video || '');
    if (!takePath) return;
    setSelectedTakePath(takePath);
    if (stageView === '3d') {
      const btn = studioRootRef.current?.querySelector('[aria-label="Viewport layout"] button[data-layout="final"]')
        || Array.from(studioRootRef.current?.querySelectorAll('[aria-label="Viewport layout"] button') || [])
          .find((el) => /3D \+ Final/i.test(el.textContent || ''));
      if (btn) { btn.click(); return; }
    }
    setStageView('final');
  };
  const liveCameraNode = (
    <LiveCameraMirror
      captureCamera={captureCamera}
      shot={activeShot}
      seconds={clock.seconds}
      progress={clock.progress}
      frame={clock.frame}
      planSignature={planSignature}
    />
  );
  const sharing = !!sceneId && sharedScene === sceneId;
  const toolStateRef = useRef(null);
  toolStateRef.current = { plan, link, selectedProp, activeShot, clock, visible, sceneId, sharing, sample, running, assets: midnight.library };
  const revisionRef = useRef(0);
  useLayoutEffect(() => {
    revisionRef.current = commandSession.observe(plan);
    sceneTool.current = ({ name, args, client }) => {
      const s = toolStateRef.current;
      const revision = commandSession.observe(s.plan);
      revisionRef.current = revision;
      if (args.expectedSceneId && args.expectedSceneId !== s.sceneId) throw new Error('The active scene changed during this chat turn.');
      if (!s.visible || !s.sceneId) throw new Error('Open a scene in 3D Studio first.');
      if (client !== 'chat' && !s.sharing) throw new Error('Enable agent viewing for this scene in 3D Studio.');
      const context = describeScene(s.plan, { link: s.link, selected: s.selectedProp, shot: s.activeShot, clock: s.clock, revision,
        canEdit: (client === 'chat' || Boolean(args._allowExternalEdit)) && !s.sample && !s.running, canCapture: !!captureCamera.current, assets: s.assets });
      if (name === 'studio3d_context') return { status: 'completed', ...context };
      if (args.sceneId !== s.sceneId) throw new Error('That scene is no longer active.');
      if (name === 'studio3d_capture') {
        if (args.strip) {
          // Framing strip (#192): start, middle and end of the active shot side by side in one picture.
          const at = framingFrames(s.activeShot.duration, s.plan.fps);
          const shot = captureCamera.current?.({ shot: s.activeShot, frames: at });
          if (!shot?.strip) throw new Error('Open the 3D View and wait for the camera preview.');
          return { status: 'completed', sceneId: s.sceneId, shotId: s.activeShot.id, strip: at.map(({ label, frame }) => ({ label, frame })), image: shot.strip };
        }
        const image = captureCamera.current?.();
        if (!image) throw new Error('Open the 3D View and wait for the camera preview.');
        return { status: 'completed', sceneId: s.sceneId, shotId: s.activeShot.id, frame: s.clock.frame, image };
      }
      return commandSession.mutate({ name, args, context, plan: s.plan, assets: s.assets, makeId: () => crypto.randomUUID(),
        commit: next => flushSync(() => setPlan(next)) });
    };
  }, [plan, sceneId, visible, running]);
  useEffect(() => desktop?.onAgentCommand?.(command => {
    if (!command.name.startsWith('studio3d_')) return;
    try { desktop.agentReply(command.id, sceneTool.current(command)); }
    catch (error) { desktop.agentReply(command.id, { status: 'failed', message: error.message }); }
  }), [desktop]);
  useEffect(() => { setSharedScene(null); }, [visible, sceneId]);
  const pickShot = (index) => {
    setSelectedShot(plan.shots[index].id);
    if (!clock.seekShot(index) && playbackRange === 'selected') setPlaybackRange('current');
  };
  const jumpToShotTime = (targetShotIndex, sec) => {
    const shot = plan.shots[targetShotIndex];
    if (!shot) return;
    const clamped = Math.max(0, Math.min(shot.duration, sec));
    let offset = 0;
    for (const item of range) {
      const count = Math.max(2, Math.round((Number(item.duration) || 1) * clock.fps));
      if (item.index === targetShotIndex) {
        const localFrame = Math.min(count - 1, Math.max(0, Math.round(clamped * clock.fps)));
        clock.seek(offset + localFrame);
        return;
      }
      offset += count;
    }
    setSelectedShot(shot.id);
    setPlaybackRange('current');
    restoreFrame.current = Math.max(0, Math.round(clamped * clock.fps));
  };
  const changeRange = (value) => {
    setSelectedShot(activeShot.id);
    if (value === 'selected' && !chosenShots.length) setIncludedShots([activeShot.id]);
    setPlaybackRange(value);
  };
  const closeSection = () => {
    sectionButtons.current?.querySelector(`[data-section-button="${workspaceSection}"]`)?.focus();
    setShowInspector(false);
  };
  const moveShot = (id, target) => {
    const from = plan.shots.findIndex(shot => shot.id === id);
    if (running || from < 0 || from === target || target < 0 || target >= plan.shots.length) return;
    const shots = [...plan.shots];
    const [shot] = shots.splice(from, 1);
    shots.splice(target, 0, shot);
    setSelectedShot(inspectedShot.id);
    updatePlan({ shots });
  };
  const insertShot = (index, shot) => {
    updatePlan({ shots: plan.shots.toSpliced(index, 0, shot) });
    setSelectedShot(shot.id);
    if (playbackRange !== 'current') setPlaybackRange('current');
    openSection('shots');
  };
  const deleteShot = () => {
    if (plan.shots.length < 2 || !window.confirm(`Delete “${inspectedShot.title || 'Untitled shot'}”?`)) return;
    const shots = plan.shots.filter(shot => shot.id !== inspectedShot.id);
    setSelectedShot(shots[Math.min(selectedIndex, shots.length - 1)].id);
    setIncludedShots(current => current.filter(id => id !== inspectedShot.id));
    updatePlan({ shots });
  };
  const handleStudioKey = (event) => {
    if (event.defaultPrevented) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (!(readOnlyDemo && !suspendedDirty)) savePlan(false);
      return;
    }
    const editing = event.target.closest('input, textarea, select, [contenteditable]');
    if (event.key === 'Escape') {
      if (focusView) setFocusView(false);
      else if (workspaceSection && showInspector) closeSection();
    }
    if (running || editing) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) redoUserEdit();
      else undoUserEdit();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      redoUserEdit();
      return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && selectedProp != null && props[selectedProp] && !readOnlyDemo) {
      event.preventDefault();
      deleteProp(selectedProp);
      return;
    }
    if (event.code === 'Space' && !event.target.closest('button, a, summary, [role="separator"]')) {
      event.preventDefault();
      if (!event.repeat) clock.toggle();
    }
  };
  const openSection = (id) => {
    setFocusView(false);
    setShowInspector(true);
    setWorkspaceSection(id);
  };
  const activeFrame = !stale && result?.shots[activeIndex]?.frames[1];
  const shotsTotal = plan.shots.reduce((t, sh) => t + (Number(sh.duration) || 0), 0);
  const pickRef = async (index) => { try { const files = await desktop.pickFiles(); if (files.length) updateCharacter(index, { reference: files[0].path }); } catch (err) { setError(plainError(err)); } };
  // Rig this character (#190): which models are rigged, the running rig job, and each character's last rig check.
  const [modelInfo, setModelInfo] = useState({});
  const [rigging, setRigging] = useState(null); // { index, job, step }
  const rigJob = useRef('');
  useEffect(() => desktop?.onRigCharacter?.((update) => setRigging((now) => now && now.job === update.id ? { ...now, step: update } : now)), [desktop]);
  // Leaving Studio mid-rig stops Blender (the half-made folder is removed).
  useEffect(() => () => { if (rigJob.current) desktop?.cancelScene(rigJob.current).catch(() => {}); }, [desktop]);
  const [rigChecks, setRigChecks] = useState({}); // model path -> { report, pictures }
  const modelList = plan.characters.map((character) => character.model || '').join('\n');
  useEffect(() => {
    if (!desktop?.modelInfo) return;
    let live = true;
    for (const file of modelList.split('\n').filter(Boolean)) {
      if (modelInfo[file]) continue;
      desktop.modelInfo(file).then((info) => live && setModelInfo((all) => ({ ...all, [file]: info })))
        .catch(() => live && setModelInfo((all) => ({ ...all, [file]: { unknown: true } })));
    }
    return () => { live = false; };
  }, [desktop, modelList]); // eslint-disable-line react-hooks/exhaustive-deps
  const rigCharacter = async (index) => {
    const source = plan.characters[index].model;
    const sceneId = plan.id;
    const job = crypto.randomUUID();
    rigJob.current = job;
    setRigging({ index, job }); setError('');
    try {
      const rig = await desktop.rigCharacter(job, source);
      setModelInfo((all) => ({ ...all, [rig.model]: { rigged: true, joints: rig.report.bones, clips: rig.report.walk_clip ? [rig.report.walk_clip.name] : [] } }));
      setRigChecks((all) => ({ ...all, [rig.model]: rig }));
      // The rig takes ~30 s: apply it to the plan as it is now, to the character still using that model,
      // so edits made meanwhile are kept and another scene opened meanwhile is left alone.
      // The rig comes with an in-place walk loop; its stride keeps the feet planted on an actor path.
      const walk = rig.report.walk_clip;
      setPlan((current) => current.id !== sceneId ? current : { ...current,
        shots: current.shots.map((shot) => ({ ...shot, approval: 'draft' })),
        characters: current.characters.map((item) => item.model !== source ? item : { ...item, model: rig.model,
          originalModel: item.originalModel || source, ...(walk?.name ? { animation: walk.name, stride: walk.stride_m } : {}) }) });
    } catch (err) { if (!/stopped/i.test(err.message)) setError(plainError(err)); }
    finally { rigJob.current = ''; setRigging(null); }
  };
  const pickCharacterModel = async (index) => {
    try {
      const files = await desktop.pickFiles('glb');
      const model = files.find((file) => /\.glb$/i.test(file.name));
      if (model) {
        // Read the model's header again, in case the file changed since it was last chosen.
        setModelInfo((all) => { const { [model.path]: _old, ...rest } = all; return rest; });
        updateCharacter(index, { model: model.path, animation: '', originalModel: undefined });
      }
    } catch (err) { setError(plainError(err)); }
  };
  const short = (p) => (p ? p.split(/[\\/]/).slice(-2).join('\\') : '');
  const onStudioDragOver = (event) => {
    const types = Array.from(event.dataTransfer?.types || []);
    if (!types.includes('Files') || types.some((t) => /^application\/(anythingoflow|x-flows)/i.test(t))) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    setDropActive(true);
  };
  const onStudioDragLeave = (event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setDropActive(false);
  };
  const onStudioDrop = async (event) => {
    setDropActive(false);
    const files = Array.from(event.dataTransfer?.files || []);
    const sceneFile = files.find((f) => /\.scene$/i.test(f.name || ''));
    const glbFiles = files.filter((f) => /\.glb$/i.test(f.name || ''));
    if (!sceneFile && !glbFiles.length) return;
    event.preventDefault();
    event.stopPropagation();
    if (sceneFile) {
      if (!await settleBeforeOpen()) return;
      const filePath = desktop?.pathForFile?.(sceneFile) || '';
      try {
        if (filePath && desktop?.openScenePath) {
          const loaded = await desktop.openScenePath(filePath);
          if (loaded?.text) openPlan(identifyShots(normalizeScenePlan(unwrapScenePlan(JSON.parse(loaded.text)))), loaded.file || filePath);
        } else {
          openPlan(identifyShots(normalizeScenePlan(unwrapScenePlan(JSON.parse(await sceneFile.text())))), filePath);
        }
      } catch (err) { setError(`Could not open dropped scene: ${plainError(err)}`); }
      return;
    }
    for (const file of glbFiles) {
      const filePath = desktop?.pathForFile?.(file) || '';
      if (filePath) addProp('glb', { name: file.name, path: filePath });
    }
  };
  const activeLighting = resolveLightingPreset(plan.lighting);
  const activeRenderStyle = resolveRenderStyle(plan.renderStyle);
  const activeCamPreset = activeCameraPresetId(inspectedShot, cameras);
  const applyCameraPreset = (presetId) => {
    if (running || readOnlyDemo || !inspectedShot) return;
    if (presetId === 'wide' || presetId === 'medium' || presetId === 'close') {
      setPlan((current) => {
        const next = assignSceneCamera(current, inspectedShot.id, undefined);
        return {
          ...next,
          shots: next.shots.map((shot) => shot.id === inspectedShot.id ? { ...shot, camera: presetId, approval: 'draft' } : shot),
        };
      });
      return;
    }
    const playhead = activeShot?.id === inspectedShot.id ? clock.seconds : 0;
    const pose = computeCameraPresetPose(presetId, shotActorPositions(plan, inspectedShot, playhead));
    try {
      let nextPlan = plan;
      let targetCamera = (plan.cameras || []).find((c) => c.name.trim().toLowerCase() === pose.name.toLowerCase());
      if (targetCamera) {
        if (!targetCamera.locked) {
          nextPlan = changeSceneCamera(nextPlan, targetCamera.id, { position: pose.position, target: pose.target, fov: pose.fov });
        }
      } else {
        const id = crypto.randomUUID();
        nextPlan = createSceneCamera(nextPlan, { id, name: pose.name, position: pose.position, target: pose.target, fov: pose.fov });
        targetCamera = (nextPlan.cameras || []).find((c) => c.id === id);
      }
      if (targetCamera) {
        nextPlan = assignSceneCamera(nextPlan, inspectedShot.id, targetCamera.id);
        setCameraSelection(targetCamera.id);
      }
      setPlan(nextPlan);
    } catch (err) {
      setError(plainError(err));
    }
  };
  const applyCameraMovePreset = (moveId) => {
    if (running || readOnlyDemo || !inspectedShot) return;
    const assigned = cameras.find((c) => c.id === inspectedShot.cameraId);
    const actors = shotActorPositions(plan, inspectedShot, 0);
    const basePose = cameraAt(assigned, { ...inspectedShot, cameraKeys: undefined, cameraShake: undefined }, 0, actors, selectedIndex);
    const moveKeys = normalizeCameraKeys(buildCameraMoveKeys(moveId, basePose, inspectedShot.duration, actors), inspectedShot.duration);
    if (moveKeys.length) updateShot(selectedIndex, { cameraKeys: moveKeys });
  };
  return <div ref={studioRootRef} className={`scene-studio ss2 ${darkMode ? 'dark' : ''}${dropActive ? ' drop-over' : ''}`} tabIndex={-1} style={{ display: visible ? 'flex' : 'none' }} onKeyDown={handleStudioKey} onDragOver={onStudioDragOver} onDragLeave={onStudioDragLeave} onDrop={onStudioDrop}>
    <header className="ss-head">
      <div className="ss-head-left">
        {link && <button className="ss-back ss-storyboard-back" disabled={running} onClick={() => onBackToStoryboard(link)}><LineIcon name="back" size={16} />Back to storyboard</button>}
        <div className="ss-title"><strong title={link ? link.filmName + ' › ' + link.sceneName : currentFilePath || undefined}>{link ? link.filmName + ' › ' + link.sceneName : currentFilePath ? currentFilePath.split(/[\\/]/).pop().replace(/\.scene$/i, '') : '3D Studio'}</strong><span className={`ss-status-pill${!sample && planSignature !== savedPlan.current ? ' unsaved' : ''}`}>{sample ? 'Sample scene' : planSignature === savedPlan.current ? 'Saved' : 'Unsaved changes'}</span></div>
        <div className="ss-head-file">
          {link ? <button type="button" disabled={running} onClick={() => { setCurrentFilePath(''); writeSavedScenePath(projectHome, ''); switchDocument(null, showcase(), false); }}>Standalone scene</button>
            : <button type="button" disabled={suspendedDirty} onClick={openPlanDialog}><LineIcon name="folder" size={14} />Open plan</button>}
          {!link && !sample && <button type="button" disabled={running} onClick={() => { void requestNewScene(); }}>New scene</button>}
          <input ref={importInput} type="file" accept=".scene,.json" hidden onChange={importPlan} />
          <button type="button" disabled={readOnlyDemo && !suspendedDirty} title="Ctrl+S" onClick={() => savePlan(false)}>{suspendedDirty ? 'Save previous project' : 'Save plan'}</button>
          {!link && desktop && !suspendedDirty && <button type="button" disabled={readOnlyDemo} onClick={() => savePlan(true)}>Save as…</button>}
          {desktop?.onAgentCommand && <button type="button" className="ss-icon ss-agent-view-btn" aria-pressed={sharing} aria-label={sharing ? 'Agent viewing on' : 'Allow agent viewing'} title="Allow enabled external agents to view this scene until you leave it" onClick={() => setSharedScene(sharing ? null : sceneId)}><LineIcon name={sharing ? 'eye' : 'eyeOff'} size={15} /></button>}
        </div>
      </div>
      <div className="ss-row ss-view-modes" role="group" aria-label="Stage view">
        {[['base', 'Base'], ['3d', '3D View'], ['split', 'Base + 3D'], ['shot', 'Shot Preview'], ['final', 'Final Video']].map(([id, label]) =>
          <button key={id} type="button" aria-pressed={stageView === id} onClick={() => setStageView(id)}>
            {label}
            {id === 'final' && takes.length > 0 && (
              <span className={`ss-tab-badge${finalTakes.length > 0 ? '' : ' is-dot'}`} aria-hidden="true">
                {finalTakes.length > 0 ? finalTakes.length : ''}
              </span>
            )}
          </button>)}
      </div>
      <div className="ss-head-actions">
        {undoStack.length > 0 && !running && !readOnlyDemo && <button type="button" onClick={undoUserEdit} title="Undo last edit (Ctrl+Z)">Undo</button>}
        {commandSession.canUndo(plan, sceneId) && !running && <button type="button" onClick={() => {
          try { sceneTool.current({ name: 'studio3d_undo', client: 'chat', args: { sceneId,
            revision: commandSession.observe(plan), requestId: crypto.randomUUID() } }); }
          catch (error) { setError(plainError(error)); }
        }}>Undo agent change</button>}
        <button type="button" data-dock-toggle="tree" aria-pressed={showTree} onClick={() => setShowTree(!showTree)}>Scene tree</button>
        <button type="button" aria-pressed={showInspector && !focusView} onClick={() => {
          if (showInspector && !focusView) setShowInspector(false);
          else openSection(workspaceSection);
        }}>Inspector</button>
        {!sample && !link && <button type="button" disabled={running}
          title="Preview the sample and keep your project" onClick={viewSample}>View sample</button>}
        <button type="button" aria-pressed={focusView} onClick={() => setFocusView(!focusView)}>Focus view</button>
        <button type="button" className="ss-icon" onClick={onHelp} aria-label="Help and guide" title="Help and guide"><LineIcon name="help" size={16} /></button>
      </div>
    </header>
    <div className="ss-body" data-section={workspaceSection} data-focus={focusView}>
      {linkedWarning && <p className="ss-link-warning" role="status">{linkedWarning}</p>}
      {error && <div className="scene-error ss-error" role="alert"><span>{error}</span><button type="button" className="ss-icon" aria-label="Dismiss" title="Dismiss" onClick={() => setError('')}><LineIcon name="close" size={16} /></button></div>}
      <section className="ss-workspace" aria-label="Shot workspace" data-tree={showTree && !focusView} data-inspector={showInspector && !focusView}
        style={{ '--ss-tree-width': `${treeWidth}px`, '--ss-inspector-width': `${inspectorWidth}px` }}>
        <aside className="ss-card ss-workspace-side">
          <div className="ss-outliner-head">
            <div className="ss-outliner-title-row">
              <strong>{plan.title || 'Untitled scene'}</strong>
              <button type="button" className="ss-outliner-settings-btn" onClick={() => openSection('scene')}>Scene settings</button>
            </div>
            <span>{plan.location || 'Set location'}</span>
            <small>{plan.characters.length} characters · {plan.shots.length} shots</small>
          </div>
          <div className="ss-outliner-section">
            <div className="ss-outliner-section-head">
              <span className="ss-outliner-label">OBJECTS</span>
              <span className="ss-outliner-count">{props.length}</span>
              <button type="button" className="ss-icon ss-outliner-add" disabled={running || readOnlyDemo || props.length >= sceneLimits.props} aria-label="Add object" title="Add object in Assets" onClick={() => openSection('assets')}><LineIcon name="plus" size={12} /></button>
            </div>
            <div className="ss-object-list" aria-label="Scene objects">
              {props.length === 0 && <small>Add a box, wall or GLB to start building.</small>}
              {props.map((prop, index) => {
                const label = prop.name || `${prop.kind || 'Object'} ${index + 1}`;
                return <div key={prop.id || index} className={`ss-object-row${selectedProp === index ? ' is-selected' : ''}${prop.hidden ? ' is-hidden' : ''}`}>
                  <button type="button" className="ss-object-select" aria-pressed={selectedProp === index} onClick={() => { setSelectedProp(index); setStageView('3d'); }}>
                    <PropThumb prop={prop} library={midnight.library} thumbnails={propThumbnails} className="ss-tree-thumb" />
                    <span title={prop.name}>{label}</span>
                    {prop.locked && <span className="ss-tree-badge" title="Locked" aria-hidden="true"><LineIcon name="lock" size={11} /></span>}
                    {prop.hidden && <span className="ss-tree-badge" title="Hidden" aria-hidden="true"><LineIcon name="eyeOff" size={11} /></span>}
                  </button>
                  <div className="ss-tree-actions">
                    <button type="button" className="ss-icon" disabled={running || readOnlyDemo} aria-label={prop.hidden ? 'Show object' : 'Hide object'} title={prop.hidden ? `Show ${label}` : `Hide ${label}`} onClick={() => toggleHideProp(index)}><LineIcon name={prop.hidden ? 'eyeOff' : 'eye'} size={13} /></button>
                    <button type="button" className="ss-icon ss-tree-delete" disabled={running || readOnlyDemo || prop.locked} aria-label="Delete object" title={prop.locked ? 'Unlock to delete' : `Delete ${label}`} onClick={() => deleteProp(index)}><LineIcon name="trash" size={13} /></button>
                  </div>
                </div>;
              })}
            </div>
          </div>
          <div className="ss-outliner-section">
            <div className="ss-outliner-section-head">
              <span className="ss-outliner-label">CHARACTERS</span>
              <span className="ss-outliner-count">{plan.characters.length}</span>
              <button type="button" className="ss-icon ss-outliner-add" disabled={running || readOnlyDemo || plan.characters.length >= sceneLimits.characters} aria-label="Manage characters" title="Manage characters" onClick={() => openSection('characters')}><LineIcon name="plus" size={12} /></button>
            </div>
            <div className="ss-tree-chars" aria-label="Scene characters">
              {plan.characters.length === 0 && <small>No characters yet.</small>}
              {plan.characters.map((person, index) => {
                const puppet = resolvePuppet(person, index);
                return <button type="button" key={index} className="ss-tree-char-btn" onClick={() => openSection('characters')}>
                  <span className="ss-tree-dot" style={{ backgroundColor: puppet.shirt }} aria-hidden="true" />
                  <span title={person.name}>{person.name || `Character ${index + 1}`}</span>
                </button>;
              })}
            </div>
          </div>
          <div className="ss-outliner-section">
            <div className="ss-outliner-section-head">
              <span className="ss-outliner-label">CAMERAS</span>
              <span className="ss-outliner-count">{cameras.length}</span>
              <button type="button" className="ss-icon ss-outliner-add" disabled={running || readOnlyDemo || cameras.length >= 16} aria-label="New camera" title="Add camera" onClick={() => addCamera()}><LineIcon name="plus" size={12} /></button>
            </div>
            <div className="ss-tree-cameras" aria-label="Scene cameras">
              {cameras.length === 0 && <small>Shot preset ({inspectedShot?.camera || 'wide'})</small>}
              {cameras.map((cam) => {
                const isAssigned = inspectedShot?.cameraId === cam.id;
                const isSelectedCam = selectedCamera?.id === cam.id;
                return <button type="button" key={cam.id}
                  className={`ss-tree-cam-btn${isAssigned ? ' is-assigned' : ''}${isSelectedCam ? ' is-selected' : ''}`}
                  aria-pressed={isAssigned}
                  title={isAssigned ? `${cam.name} — active on Shot ${selectedIndex + 1}` : `Select & assign ${cam.name} to Shot ${selectedIndex + 1}`}
                  onClick={() => {
                    setCameraSelection(cam.id);
                    if (!running && !readOnlyDemo && inspectedShot && inspectedShot.cameraId !== cam.id) {
                      setPlan(assignSceneCamera(plan, inspectedShot.id, cam.id));
                    }
                    openSection('camera');
                  }}>
                  <LineIcon name="video" size={13} />
                  <span title={cam.name}>{cam.name}</span>
                  <small className="ss-tree-cam-lens">{Math.round(mmForFov(Number(cam.fov) || 50))}mm</small>
                </button>;
              })}
            </div>
          </div>
        </aside>
        {showTree && !focusView && <DockDivider side="tree" width={treeWidth} onResize={setTreeWidth} />}
        <div className="ss-workspace-center">
          {(stageView === '3d' || stageView === 'split') && <div className="ss-row ss-add-tools" aria-label="Add to scene">
            <button type="button" disabled={running || readOnlyDemo || props.length >= sceneLimits.props} onClick={() => addProp('box')}>+ Box</button>
            <button type="button" disabled={running || readOnlyDemo || props.length >= sceneLimits.props} onClick={() => addProp('wall')}>+ Wall</button>
            <button type="button" disabled={running || readOnlyDemo || props.length >= sceneLimits.props} onClick={() => addProp('assembly', blockWall())} title="A wall of 18 separate blocks that can fall apart">+ Block wall</button>
            {desktop && <button type="button" disabled={running || readOnlyDemo || props.length >= sceneLimits.props} onClick={importProps}>+ Add a 3D model (GLB)</button>}
            <button type="button" className="ss-quick-pill" onClick={() => openSection('assets')} title="Open visual prop and set-piece gallery"><LineIcon name="cube" size={13} />Props</button>
            <button type="button" className="ss-quick-pill" onClick={() => openSection('scene')} title="Switch scene lighting mood"><span className="ss-quick-swatch" style={{ background: activeLighting.swatch }} aria-hidden="true" />{activeLighting.label}</button>
            <button type="button" className="ss-quick-pill" onClick={() => openSection('scene')} title="Switch 3D look and material style"><span className="ss-quick-swatch" style={{ background: activeRenderStyle.swatch }} aria-hidden="true" />{activeRenderStyle.label}</button>
            {plan.characters.length > 0 && <button type="button" className="ss-quick-pill" onClick={() => openSection('characters')} title="Pick blocking puppet poses"><LineIcon name="people" size={13} />Poses</button>}
          </div>}
          {sample && <div className="ss-sample">
            <div><strong>Explore a sample scene</strong><small>Play the sequence, move the camera, or select an object to edit it.</small></div>
            <div className="ss-row">
              <button type="button" className="primary" onClick={() => { clock.seek(0); setPlaybackRange('all'); setDemoRequest(true); }}>Play demo</button>
              <button type="button" disabled={suspendedDirty} title={suspendedDirty ? 'Return to your project or save it first' : undefined} onClick={() => switchFromSample(true)}>{plan.fps === 24 ? 'Make an editable copy' : 'Make a copy'}</button>
              <button type="button" disabled={suspendedDirty} title={suspendedDirty ? 'Return to your project or save it first' : undefined} onClick={() => switchFromSample(false)}>Start empty</button>
              {plan.fps !== 24 && <button type="button" onClick={() => {
                clock.seek(0);
                setPlan(identifyShots(normalizeScenePlan(platformEncounter)));
                setSelectedProp(null);
                setSelectedShot(null);
                setPlaybackRange('all');
                setIncludedShots([]);
                setResult(null);
              }}>Open 24 fps demo</button>}
              {previousProject && <button type="button" onClick={returnFromSample}>Return to project</button>}
            </div>
          </div>}
          {recoveredDraftTitle && !sample && !link && (
            <div className="ss-recovery-banner" role="status">
              <span>Restored standalone draft: “{recoveredDraftTitle}”.</span>
              <div className="ss-row">
                <button type="button" onClick={() => startEmptyScene({ clearStorage: true })}>Start empty scene</button>
                <button type="button" className="ss-icon" aria-label="Dismiss" title="Dismiss" onClick={() => setRecoveredDraftTitle('')}><LineIcon name="close" size={14} /></button>
              </div>
            </div>
          )}
          {deletedToast && <div className="ss-undo-toast" role="status">
            <span>Removed “{deletedToast.label}”.</span>
            <div className="ss-row">
              <button type="button" onClick={undoUserEdit}>Undo</button>
              <button type="button" className="ss-icon" aria-label="Dismiss" title="Dismiss" onClick={() => setDeletedToast(null)}><LineIcon name="close" size={14} /></button>
            </div>
          </div>}
          {(() => {
            const persistentViewKey = link ? linkedKey(link) : (projectHome ? `project:${normalizeProjectScope(projectHome)}` : 'standalone');
            const showViewport = stageView === '3d' || stageView === 'split';
            return (
              <div className={stageView === 'split' ? 'ss-split-base' : 'ss-stage-shell'} aria-label={stageView === 'split' ? 'Base and 3D side by side' : undefined}>
                {stageView === 'split' && (
                  <div className="ss-split-pane">
                    <SceneStage plan={plan} shot={activeShot} shotIndex={activeIndex} progress={clock.progress} seconds={clock.seconds} mode="base" selected={selectedProp}
                      disabled={running || readOnlyDemo} onSelect={setSelectedProp} onPlace={placeProp} onPathChange={setPathKeys} />
                  </div>
                )}
                {stageView === 'final' && (
                  <FinalVideoCompare desktop={desktop} plan={plan} shot={activeShot} shotIndex={activeIndex} clock={clock} takes={takes} result={result} selectedTakePath={selectedTakePath} onSelectTakePath={setSelectedTakePath} starredTakes={starredTakes} onToggleStar={onToggleStar} onRefreshTakes={() => refreshTakes()} onOpenRender={() => openSection('render')} liveCameraNode={liveCameraNode} />
                )}
                {stageView !== 'split' && stageView !== '3d' && stageView !== 'final' && stageView !== 'shot' && (
                  <SceneStage plan={plan} shot={activeShot} shotIndex={activeIndex} progress={clock.progress} seconds={clock.seconds} mode={stageView} selected={selectedProp}
                    disabled={running || readOnlyDemo} onSelect={setSelectedProp} onPlace={placeProp} onPathChange={setPathKeys} />
                )}
                {stageView === 'shot' && (
                  <div className="ss-viewport" aria-label="Shot preview">
                    {activeFrame ? <img src={activeFrame} alt={activeShot.title || 'Rendered shot'} /> : <ShotSketch shot={activeShot} big />}
                    <span>{activeFrame ? (result?.engine === 'three' ? 'Three.js preview' : 'Blender preview') : 'Storyboard sketch'}</span>
                  </div>
                )}
                {/* Single persistent SceneViewport3D mount across all stageView modes: zero WebGL teardowns on layout switch, 0 idle rAF when hidden. */}
                <div className="ss-viewport-slot" hidden={!showViewport} aria-hidden={!showViewport || undefined}>
                  <Suspense fallback={<div className="ss-viewport" role="status" aria-live="polite"><span>Loading 3D viewport…</span></div>}>
                    <SceneViewport3D
                      captureCamera={captureCamera}
                      focusSelectedRef={focusSelectedRef}
                      active={visible && showViewport}
                      viewKey={persistentViewKey}
                      editorViews={editorViews.current}
                      shot={activeShot}
                      shotIndex={activeIndex}
                      progress={clock.progress}
                      seconds={clock.seconds}
                      plan={plan}
                      selected={selectedProp}
                      onSelect={setSelectedProp}
                      onPlace={placeProp}
                      onTransformProp={transformProp}
                      onCaptureCamera={addCamera}
                      onUpdateCamera={updateCameraFromView}
                      onDeleteProp={deleteProp}
                      onToggleHideProp={toggleHideProp}
                      onCommitBrushBatch={handleCommitBrushBatch}
                      isPlaying={clock.playing}
                      disabled={running || readOnlyDemo}
                      hasFinalTake={stageView === '3d' && Boolean(finalTakes.length)}
                      finalVideoSlot={stageView === '3d' ? <FinalVideoCompare compact desktop={desktop} plan={plan} shot={activeShot} shotIndex={activeIndex} clock={clock} takes={takes} result={result} selectedTakePath={selectedTakePath} onSelectTakePath={setSelectedTakePath} starredTakes={starredTakes} onToggleStar={onToggleStar} onRefreshTakes={() => refreshTakes()} onOpenRender={() => openSection('render')} liveCameraNode={liveCameraNode} /> : null}
                    />
                  </Suspense>
                </div>
              </div>
            );
          })()}

        </div>
        {showInspector && !focusView && <DockDivider side="inspector" width={inspectorWidth} onResize={setInspectorWidth} />}
      <aside className="ss-panel-container" id="ss-inspector" aria-labelledby="ss-inspector-heading" hidden={!showInspector || focusView}>
        <div className="ss-panel-top">
          <div><h2 id="ss-inspector-heading">{SECTIONS.find(([id]) => id === workspaceSection)?.[2]}</h2>
            {workspaceSection === 'shots' && <p title={inspectedShot.title}>Shot {selectedIndex + 1} · {inspectedShot.title || 'Untitled shot'}</p>}
          </div>
          <button type="button" className="ss-icon" aria-label="Close section" title="Close section" onClick={closeSection}><LineIcon name="close" size={18} /></button>
        </div>
        <div className="ss-panel-scroll" ref={shotScroll} hidden={workspaceSection !== 'shots'}>
          <ShotDetails key={inspectedShot.id} shot={inspectedShot} index={selectedIndex} plan={plan} modelInfo={modelInfo} disabled={running || readOnlyDemo}
            frame={!stale && result?.shots[selectedIndex]?.frames[1]}
            playhead={activeShot?.id === inspectedShot.id ? clock.seconds : 0}
            update={patch => updateShot(selectedIndex, patch)} onCharacters={() => openSection('characters')} />
        </div>
        {workspaceSection === 'shots' && <div className="ss-panel-footer">
          <button type="button" className="ss-delete-shot" disabled={running || readOnlyDemo || plan.shots.length <= 1} onClick={deleteShot}><LineIcon name="trash" size={15} />Delete shot</button>
          <button type="button" disabled={running || readOnlyDemo || plan.shots.length >= sceneLimits.shots}
            onClick={() => insertShot(selectedIndex + 1, { ...inspectedShot, id: crypto.randomUUID() })}>Duplicate shot</button>
        </div>}
        <div className="ss-panel-scroll" ref={sectionScroll} hidden={workspaceSection === 'shots'}>
      <div className="ss-layout" id="ss-plan-controls">
        <fieldset disabled={running || readOnlyDemo} className="ss-plan">
          <section className="ss-card" data-studio-panel="scene">
            <div className="ss-card-head"><span className="ss-num">1</span><div><b>The scene</b><small>Where it happens and how it should look.</small></div></div>
            <input className="ss-big" aria-label="Scene title" value={plan.title} placeholder="Scene title" onChange={(e) => updatePlan({ title: e.target.value })} />
            <div className="ss-stats"><span><b>{plan.characters.length}</b> {plan.characters.length === 1 ? 'character' : 'characters'}</span><span><b>{plan.shots.length}</b> {plan.shots.length === 1 ? 'shot' : 'shots'}</span><span><b>{shotsTotal}</b> seconds</span><span>{plan.setting === 'exterior' ? 'Exterior' : 'Interior'}</span></div>
            <div className="ss-grid3">
              <label>Location<input value={plan.location} placeholder="e.g. Train station" onChange={(e) => updatePlan({ location: e.target.value })} /></label>
              <label>Visual style<input value={plan.style} placeholder="e.g. cinematic, warm light" onChange={(e) => updatePlan({ style: e.target.value })} /></label>
              <label>Set<Picklist value={plan.setting} onChange={(e) => updatePlan({ setting: e.target.value })}><option value="interior">Interior</option><option value="exterior">Exterior</option></Picklist></label>
            </div>
            <div className="ss-lighting-block">
              <div className="ss-lighting-head">
                <strong>Scene mood &amp; lighting</strong>
                <small>{activeLighting.subtitle}</small>
              </div>
              <div className="ss-lighting-swatches" role="radiogroup" aria-label="Scene mood swatches">
                {LIGHTING_PRESETS.map((preset) => {
                  const checked = (plan.lighting || '') === preset.id;
                  return <button
                    key={preset.keyName}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    className={`ss-light-chip${checked ? ' active' : ''}`}
                    title={`${preset.label} — ${preset.subtitle}`}
                    onClick={() => updatePlan({ lighting: preset.id || undefined })}
                  >
                    <span className="ss-light-swatch" style={{ background: preset.swatch }} aria-hidden="true" />
                    <span className="ss-light-label">{preset.label}</span>
                  </button>;
                })}
              </div>
              <label className="ss-lighting-select">Lighting
                <select value={plan.lighting || ''} onChange={(e) => updatePlan({ lighting: e.target.value || undefined })}>
                  {LIGHTING_PRESETS.map((preset) => (
                    <option key={preset.keyName} value={preset.id}>{preset.selectLabel}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="ss-lighting-block ss-weather-block">
              <div className="ss-lighting-head">
                <strong>Weather &amp; atmosphere</strong>
                <small>{describeWeatherPrompt(plan.weather) || 'Dry air & calm wind'}</small>
              </div>
              <div className="ss-lighting-swatches" role="radiogroup" aria-label="Weather presets">
                {WEATHER_PRESETS.map((preset) => {
                  const checked = activeWeatherPresetId(plan.weather) === preset.id;
                  return <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    className={`ss-light-chip${checked ? ' active' : ''}`}
                    title={`${preset.label} — ${preset.subtitle}`}
                    onClick={() => updatePlan({ weather: normalizeWeather(preset.weather) || undefined })}
                  >
                    <span className="ss-light-swatch" style={{ background: preset.swatch }} aria-hidden="true" />
                    <span className="ss-light-label">{preset.label}</span>
                  </button>;
                })}
              </div>
              {plan.weather && (
                <div className="ss-weather-sliders">
                  {plan.weather.kind !== 'none' && (
                    <label>
                      <span>Intensity</span>
                      <input
                        type="range"
                        aria-label="Weather intensity"
                        min={0}
                        max={1}
                        step={0.05}
                        value={plan.weather.intensity}
                        onChange={(e) => updatePlan({ weather: normalizeWeather({ ...plan.weather, intensity: Number(e.target.value) }) || undefined })}
                      />
                      <small>{Math.round(plan.weather.intensity * 100)}%</small>
                    </label>
                  )}
                  <label>
                    <span>Wind</span>
                    <input
                      type="range"
                      aria-label="Weather wind"
                      min={0}
                      max={1}
                      step={0.05}
                      value={plan.weather.wind}
                      onChange={(e) => updatePlan({ weather: normalizeWeather({ ...plan.weather, wind: Number(e.target.value) }) || undefined })}
                    />
                    <small>{Math.round(plan.weather.wind * 100)}%</small>
                  </label>
                  <label>
                    <span>Wetness</span>
                    <input
                      type="range"
                      aria-label="Surface wetness"
                      min={0}
                      max={1}
                      step={0.05}
                      value={plan.weather.wetness}
                      onChange={(e) => updatePlan({ weather: normalizeWeather({ ...plan.weather, wetness: Number(e.target.value) }) || undefined })}
                    />
                    <small>{Math.round(plan.weather.wetness * 100)}%</small>
                  </label>
                  <label>
                    <span>Wind angle</span>
                    <input
                      type="range"
                      aria-label="Wind direction"
                      min={0}
                      max={355}
                      step={5}
                      value={Math.round(plan.weather.windAngle ?? 35)}
                      onChange={(e) => updatePlan({ weather: normalizeWeather({ ...plan.weather, windAngle: Number(e.target.value) }) || undefined })}
                    />
                    <small>{Math.round(plan.weather.windAngle ?? 35)}°</small>
                  </label>
                </div>
              )}
            </div>
            <div className="ss-lighting-block ss-style-block">
              <div className="ss-lighting-head">
                <strong>3D look &amp; material style</strong>
                <small>{activeRenderStyle.subtitle}</small>
              </div>
              <div className="ss-lighting-swatches" role="radiogroup" aria-label="3D look style swatches">
                {RENDER_STYLE_PRESETS.map((preset) => {
                  const checked = (plan.renderStyle || '') === preset.id;
                  return <button
                    key={preset.keyName}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    className={`ss-light-chip${checked ? ' active' : ''}`}
                    title={`${preset.label} — ${preset.subtitle}`}
                    onClick={() => updatePlan({ renderStyle: preset.id || undefined })}
                  >
                    <span className="ss-light-swatch" style={{ background: preset.swatch }} aria-hidden="true" />
                    <span className="ss-light-label">{preset.label}</span>
                  </button>;
                })}
              </div>
              <label className="ss-lighting-select">3D look style
                <select value={plan.renderStyle || ''} onChange={(e) => updatePlan({ renderStyle: e.target.value || undefined })}>
                  {RENDER_STYLE_PRESETS.map((preset) => (
                    <option key={preset.keyName} value={preset.id}>{preset.selectLabel}</option>
                  ))}
                </select>
              </label>
            </div>
            {!!link?.references?.length && <details className="ss-film-references"><summary>Film location and scene references</summary>
              {link.references.map((reference, index) => <MediaZoom key={reference} src={fileUrl(reference)} label={'Film reference ' + (index + 1)} className="media-zoom-thumb">
                <img src={fileUrl(reference)} alt={'Film reference ' + (index + 1)} loading="lazy" />
              </MediaZoom>)}
            </details>}
            <label>What happens<textarea rows={2} value={plan.description} placeholder="Describe what happens in this scene" onChange={(e) => updatePlan({ description: e.target.value })} /></label>
            <details className="ss-card" open>
              <summary>Stage and timing</summary>
              {[
                ['width', 'Stage width (m)', 2, 100, 1],
                ['depth', 'Stage depth (m)', 2, 100, 1],
                ['spacing', 'Grid spacing (m)', .25, 10, .25],
                ['snap', 'Translation snap (m)', 0, 10, .05],
              ].map(([key, label, min, max, step]) => <label key={key}>{label}
                <input type="number" min={min} max={max} step={step} key={stage[key]}
                  defaultValue={stage[key]} onBlur={event => updateStage({ [key]: event.target.valueAsNumber })}
                  onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
              </label>)}
              <label className="ss-check"><input type="checkbox" checked={stage.grid} onChange={event => updateStage({ grid: event.target.checked })} />Show editing grid</label>
              <small>Zero turns off translation snapping. The editing grid is a guide, separate from the floor geometry.</small>
              <label>Project frame rate
                <select value={plan.fps || 12} onChange={event => updatePlan({ fps: Number(event.target.value) })}>
                  <option value="12">12 fps</option><option value="24">24 fps</option>
                </select>
              </label>
              <small>Changing frame rate keeps shot durations in seconds and resets the playhead.</small>
            </details>
          </section>

          <section className="ss-card" data-studio-panel="characters">
            <div className="ss-card-head"><span className="ss-num">2</span><div><b>Characters</b><small>They appear as simple stand-ins in the blockout. Details and references are kept with the plan.</small></div><span className="ss-count">{plan.characters.length}</span></div>
            <div className="ss-chars">
              {plan.characters.map((character, index) => {
                const resolvedPuppet = resolvePuppet(character, index);
                return <div className="ss-char" key={index}>
                <div className="ss-char-top"><span className={`ss-avatar${!character.model ? ' ss-avatar-pose' : ''}`} title={character.castKey ? 'Linked to the film cast' : undefined}>{!character.model ? <PuppetPoseSvg poseId={resolvedPuppet.pose} puppet={resolvedPuppet} className="ss-char-pose-avatar" /> : (character.name || '?')[0].toUpperCase()}</span><input aria-label={`Character ${index + 1} name`} value={character.name} placeholder="Name" onChange={(e) => updateCharacter(index, { name: e.target.value })} />
                  <button className="ss-icon ss-remove" aria-label={`Delete ${character.name || `character ${index + 1}`}`} title="Delete character" onClick={() => updatePlan({ characters: plan.characters.filter((_, i) => i !== index),
                    // Issue #81: a deleted actor's path goes with them, and later actors keep their own paths.
                    shots: plan.shots.map(({ actorPaths, cameraFollow, ...shot }) => {
                      const kept = (actorPaths || []).filter(path => path.actor !== index).map(path => ({ ...path, actor: path.actor > index ? path.actor - 1 : path.actor }));
                      const nextFollow = cameraFollow && cameraFollow.actor !== index
                        ? { ...cameraFollow, actor: cameraFollow.actor > index ? cameraFollow.actor - 1 : cameraFollow.actor }
                        : undefined;
                      return { ...shot, ...(kept.length ? { actorPaths: kept } : {}), ...(nextFollow ? { cameraFollow: nextFollow } : {}) };
                    }) })}><LineIcon name="trash" size={14} /></button></div>
                {desktop && <div className="ss-row">
                  <button type="button" onClick={() => pickCharacterModel(index)}>{character.model ? 'Change GLB model' : 'Choose GLB model'}</button>
                  {character.model && <><small title={character.model}>{short(character.model)}</small>
                    <button type="button" onClick={() => updateCharacter(index, { model: '', originalModel: undefined })}>Use stand-in</button></>}
                </div>}
                {desktop && character.model && modelInfo[character.model] && <RigControls character={character} info={modelInfo[character.model]}
                  check={rigChecks[character.model]} running={rigging?.index === index} step={rigging?.index === index ? rigging.step : null} busy={Boolean(rigging) || running} hasBlender={Boolean(blender)}
                  onRig={() => rigCharacter(index)} onStop={() => desktop.cancelScene(rigging.job)}
                  onOriginal={() => updateCharacter(index, { model: character.originalModel, originalModel: undefined, animation: '', stride: undefined })} />}
                {character.model && <label>GLB animation clip<input value={character.animation || ''} placeholder="Clip name, e.g. run"
                  onChange={(e) => updateCharacter(index, { animation: e.target.value })} /></label>}
                {character.model && character.animation && <label>Stride (metres per clip loop)<input type="number" min="0.2" max="6" step="0.05" value={character.stride ?? ''}
                  placeholder="From the clip" title="On an actor path the clip plays one loop per stride, so the feet stay planted. Leave empty to measure it from the clip."
                  onChange={(e) => updateCharacter(index, { stride: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>}
                {!character.model && <CharacterPuppetControls character={character} index={index} onChange={(puppet) => updateCharacter(index, { puppet })} />}
                <textarea rows={2} aria-label="Appearance and personality" value={character.details} placeholder="Appearance, clothes, personality" onChange={(e) => updateCharacter(index, { details: e.target.value })} />
                <div className="ss-ref"><input aria-label="Reference" value={character.reference} placeholder="Reference picture or notes" onChange={(e) => updateCharacter(index, { reference: e.target.value })} />{desktop && <button type="button" title="Pick a reference picture" onClick={() => pickRef(index)}><LineIcon name="picture" size={15} /></button>}</div>
              </div>; })}
              <button className="ss-add" disabled={plan.characters.length >= sceneLimits.characters} onClick={() => updatePlan({ characters: [...plan.characters, newCharacter()] })}><LineIcon name="plus" size={18} />Add character</button>
              {!!(castToAdd.length || filmAssets?.sets?.length) && <div className="ss-film-assets" aria-label="From the film">
                <small>From {filmAssets.filmName || 'the film'}</small>
                {castToAdd.map(actor => <button type="button" key={actor.castKey} disabled={running || readOnlyDemo || plan.characters.length >= sceneLimits.characters}
                  title={actor.details} onClick={() => addFromFilm(actor)}>+ {actor.name}</button>)}
                {(filmAssets?.sets || []).map(set => <button type="button" key={'set:' + set.key} disabled={running || readOnlyDemo}
                  title={set.description} onClick={() => useFilmSet(set)}>Location: {set.name}</button>)}
              </div>}
            </div>
          </section>

          <section className="ss-card" data-studio-panel="assets">
            <div className="ss-card-head"><div><b>Props and blocking</b><small>Pick visual set pieces, shapes, or free CC0 3D models to drop straight into your scene.</small></div></div>
            {selectedProp != null && props[selectedProp] && (
              <div className="ss-selected-prop-bar" role="region" aria-label="Selected object">
                <div className="ss-selected-prop-info">
                  <PropThumb prop={props[selectedProp]} library={midnight.library} thumbnails={propThumbnails} className="ss-tree-thumb" />
                  <strong title={props[selectedProp].name}>{props[selectedProp].name || `${props[selectedProp].kind || 'Object'} ${selectedProp + 1}`}</strong>
                </div>
                <div className="ss-selected-prop-btns">
                  <button type="button" onClick={() => {
                    if (stageView !== '3d' && stageView !== 'split') setStageView('3d');
                    focusSelectedRef.current?.(selectedProp);
                  }}>Focus</button>
                  <button type="button" onClick={() => toggleHideProp(selectedProp)}>{props[selectedProp].hidden ? 'Show' : 'Hide'}</button>
                  <button type="button" className="ss-btn-danger" disabled={props[selectedProp].locked} onClick={() => deleteProp(selectedProp)}>Delete</button>
                </div>
              </div>
            )}
            <div className="ss-row">
              <button disabled={props.length >= sceneLimits.props} onClick={() => addProp('box')}>+ Box</button>
              <button disabled={props.length >= sceneLimits.props} onClick={() => addProp('wall')}>+ Wall</button>
              <button disabled={props.length >= sceneLimits.props} onClick={() => addProp('assembly', blockWall())} title="A wall of 18 separate blocks that can fall apart">+ Block wall</button>
              {desktop && <button disabled={props.length >= sceneLimits.props} onClick={importProps}>Add a 3D model (GLB)</button>}
            </div>
            <StudioPropGallery
              library={midnight.library}
              thumbnails={propThumbnails}
              disabled={running || readOnlyDemo}
              atLimit={props.length >= sceneLimits.props}
              existingPropCount={props.length}
              desktop={desktop}
              projectGlbs={projectGlbs}
              polyModels={polyModels}
              polyLoading={polyLoading}
              polyDownloadingId={polyDownloadingId}
              polyError={polyError}
              onAddPrimitive={(kind) => addProp(kind)}
              onAddAssembly={(asset) => addProp('assembly', asset)}
              onApplySetTemplate={handleApplySetTemplate}
              onImportGlb={importProps}
              onAddLocalGlb={(file) => addProp('glb', { name: file.name, path: file.path })}
              onLoadPolyhaven={handleLoadPolyhaven}
              onAddPolyhaven={handleAddPolyhaven}
            />
            <div className="ss-crowds-section" role="region" aria-label="Background crowds and vehicles">
              <div className="ss-crowds-head">
                <div>
                  <strong>Background crowds &amp; traffic</strong>
                  <small>Rendered in RGB &amp; Z-Depth · kept separate from Cast &amp; dialogue.</small>
                </div>
                <span className="ss-crowds-badge" aria-label="Background crowd extras count">
                  {totalCrowdExtras} / {CROWD_LIMITS.maxTotalExtras}
                </span>
              </div>
              <div className="ss-crowds-quick">
                {CROWD_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={running || readOnlyDemo || crowds.length >= CROWD_LIMITS.maxGroups || totalCrowdExtras >= CROWD_LIMITS.maxTotalExtras}
                    title={preset.subtitle}
                    onClick={() => handleAddCrowdPreset(preset.id)}
                  >
                    + {preset.label}
                  </button>
                ))}
                {crowds.length > 0 && (
                  <button
                    type="button"
                    disabled={running || readOnlyDemo}
                    onClick={handleClearCrowds}
                  >
                    Clear all
                  </button>
                )}
              </div>
              {crowds.length > 0 && (
                <div className="ss-crowd-list" aria-label="Active crowd lanes">
                  {crowds.map((group) => {
                    const maxForGroup = Math.min(CROWD_LIMITS.maxCount, CROWD_LIMITS.maxTotalExtras - (totalCrowdExtras - group.count));
                    const kindLabel = group.kind === 'drivers' ? 'Vehicles' : group.kind === 'milling' ? 'Milling' : 'Walkers';
                    return (
                      <div key={group.id} className="ss-crowd-card">
                        <div className="ss-crowd-card-head">
                          <span className="ss-crowd-kind-tag">{kindLabel}</span>
                          <input
                            aria-label={`${group.name} name`}
                            value={group.name}
                            maxLength={80}
                            onChange={(e) => handleUpdateCrowdGroup(group.id, { name: e.target.value })}
                          />
                          <button
                            type="button"
                            className="ss-icon"
                            aria-label={`Remove ${group.name}`}
                            title={`Remove ${group.name}`}
                            onClick={() => handleRemoveCrowdGroup(group.id)}
                          >
                            <LineIcon name="trash" size={14} />
                          </button>
                        </div>
                        <div className="ss-crowd-grid">
                          <label>
                            Count
                            <input
                              type="number"
                              aria-label={`${group.name} count`}
                              min={CROWD_LIMITS.minCount}
                              max={Math.max(1, maxForGroup)}
                              step={1}
                              value={group.count}
                              onChange={(e) => handleUpdateCrowdGroup(group.id, { count: Number(e.target.value) || 1 })}
                            />
                          </label>
                          <label>
                            Speed (m/s)
                            <input
                              type="number"
                              aria-label={`${group.name} speed`}
                              min={CROWD_LIMITS.minSpeed}
                              max={CROWD_LIMITS.maxSpeed}
                              step={0.2}
                              value={group.speed}
                              onChange={(e) => handleUpdateCrowdGroup(group.id, { speed: Number(e.target.value) || 1 })}
                            />
                          </label>
                          {group.kind === 'milling' ? (
                            <label>
                              Radius (m)
                              <input
                                type="number"
                                aria-label={`${group.name} radius`}
                                min={CROWD_LIMITS.minRadius}
                                max={CROWD_LIMITS.maxRadius}
                                step={0.5}
                                value={group.radius ?? 3}
                                onChange={(e) => handleUpdateCrowdGroup(group.id, { radius: Number(e.target.value) || 3 })}
                              />
                            </label>
                          ) : (
                            <label>
                              Loop
                              <select
                                aria-label={`${group.name} loop`}
                                value={group.loop}
                                onChange={(e) => handleUpdateCrowdGroup(group.id, { loop: e.target.value })}
                              >
                                <option value="wrap">Continuous wrap</option>
                                <option value="pingpong">Back &amp; forth</option>
                              </select>
                            </label>
                          )}
                          <label>
                            Palette
                            <select
                              aria-label={`${group.name} palette`}
                              value={group.palette}
                              onChange={(e) => handleUpdateCrowdGroup(group.id, { palette: e.target.value })}
                            >
                              {CROWD_PALETTE_IDS.map((pid) => (
                                <option key={pid} value={pid}>{CROWD_PALETTES[pid].label}</option>
                              ))}
                            </select>
                          </label>
                          {group.kind === 'drivers' && (
                            <label>
                              Vehicles
                              <select
                                aria-label={`${group.name} vehicle type`}
                                value={group.vehicle || 'mixed'}
                                onChange={(e) => handleUpdateCrowdGroup(group.id, { vehicle: e.target.value })}
                              >
                                {CROWD_VEHICLES.map((v) => (
                                  <option key={v} value={v}>
                                    {v === 'mixed' ? 'Mixed traffic' : v === 'sedan' ? 'Sedans' : v === 'auto' ? 'Auto-rickshaws' : 'Handcarts'}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            {desktop && <details open={assetBusy || undefined}>
              <summary>Image to 3D asset</summary>
              <fieldset className="ss-card" disabled={assetBusy}>
                <small>Use a local ComfyUI image-to-3D workflow to turn a picture into a GLB prop. Start ComfyUI before generating.</small>
                <button type="button" onClick={pickAssetImage}>{assetImage ? `Change image · ${assetImage.name}` : 'Choose source image'}</button>
                <label>ComfyUI workflow (API JSON)<input type="file" accept=".json" onChange={loadAssetGraph} /></label>
                {assetGraph && <small>{assetGraph.name}</small>}
                <button type="button" disabled={!assetImage || !assetGraph || !folder} onClick={generateAsset}>Generate GLB</button>
              </fieldset>
              {assetBusy && <p role="status">Generating the 3D asset in ComfyUI…</p>}
              {generatedAsset && <div className="ss-row">
                <span role="status">Ready · {generatedAsset.name}</span>
                <button type="button" onClick={() => openOutput(desktop.showFolder, generatedAsset.path.split(/[\\/]/).slice(0, -1).join('\\'))}>Show in folder</button>
                <button type="button" disabled={props.length >= sceneLimits.props} onClick={() => { addProp('glb', generatedAsset); setGeneratedAsset(null); }}>Add as prop</button>
              </div>}
            </details>}
            {props.map((prop, index) => <div key={index} className={`ss-card ss-placed-prop${selectedProp === index ? ' is-selected' : ''}`}>
              <div className="ss-prop-heading">
                <PropThumb prop={prop} library={midnight.library} thumbnails={propThumbnails} />
                <input aria-label={`Prop ${index + 1} name`} value={prop.name} onChange={(e) => editProp(index, { name: e.target.value })} />
                <button type="button" className={`ss-icon${prop.hidden ? ' active' : ''}`} aria-pressed={!!prop.hidden} title={prop.hidden ? 'Show prop' : 'Hide prop'} aria-label={prop.hidden ? `Show prop ${index + 1}` : `Hide prop ${index + 1}`} onClick={() => editProp(index, { hidden: !prop.hidden })}><LineIcon name={prop.hidden ? 'eyeOff' : 'eye'} size={14} /></button>
                <button type="button" className={`ss-icon${prop.locked ? ' active' : ''}`} aria-pressed={!!prop.locked} title={prop.locked ? 'Unlock placement' : 'Lock placement'} aria-label={prop.locked ? `Unlock prop ${index + 1}` : `Lock prop ${index + 1}`} onClick={() => editProp(index, { locked: !prop.locked })}><LineIcon name="lock" size={14} /></button>
                <button type="button" className="ss-icon" title="Delete prop" aria-label={`Delete prop ${index + 1}`} onClick={() => deleteProp(index)}><LineIcon name="trash" size={15} /></button>
              </div>
              <div className="ss-prop-quick-actions" aria-label={`Quick actions for prop ${index + 1}`}>
                <button type="button" disabled={prop.locked} title="Rotate 90 degrees" onClick={() => {
                  const rot = prop.rotation ?? [0, 0, 0];
                  editProp(index, { rotation: [rot[0], (rot[1] + 90) % 360, rot[2]] });
                }}>Turn 90°</button>
                <button type="button" disabled={prop.locked} title="Make smaller" aria-label={`Shrink prop ${index + 1}`} onClick={() => {
                  const sc = prop.scale ?? [1, 1, 1];
                  editProp(index, { scale: sc.map((v) => Math.max(0.05, Math.round(v * 0.85 * 100) / 100)) });
                }}>− Size</button>
                <button type="button" disabled={prop.locked} title="Make bigger" aria-label={`Grow prop ${index + 1}`} onClick={() => {
                  const sc = prop.scale ?? [1, 1, 1];
                  editProp(index, { scale: sc.map((v) => Math.min(20, Math.round(v * 1.15 * 100) / 100)) });
                }}>+ Size</button>
                <button type="button" disabled={prop.locked} title="Drop to floor (Y = 0)" onClick={() => editProp(index, { elevation: 0 })}>Floor</button>
                <button type="button" title="Frame this prop in 3D view" onClick={() => {
                  setSelectedProp(index);
                  if (stageView !== '3d' && stageView !== 'split') setStageView('3d');
                  focusSelectedRef.current?.(index);
                }}>Focus</button>
                <button type="button" disabled={props.length >= sceneLimits.props}
                  onClick={() => updatePlan({ props: [...props, { ...prop, id: crypto.randomUUID(), locked: false, name: `${prop.name} copy`, x: snapToStage(prop.x + (stage.snap || .5), stage.width, stage.snap), y: snapToStage(prop.y, stage.depth, stage.snap) }] })}>Duplicate prop</button>
              </div>
              <details className="ss-prop-transform">
                <summary>Base transform</summary>
                <div className="ss-transform-grid">
                  <TransformValue label="X (m)" value={prop.x} disabled={prop.locked} onCommit={x => editProp(index, { x })} />
                  <TransformValue label="Y (m)" value={prop.elevation ?? 0} disabled={prop.locked} onCommit={elevation => editProp(index, { elevation })} />
                  <TransformValue label="Z (m)" value={-prop.y} disabled={prop.locked} onCommit={z => editProp(index, { y: -z })} />
                  {['rotation', 'scale'].flatMap(group => ['X', 'Y', 'Z'].map((axis, n) => {
                    const isScale = group === 'scale';
                    const values = prop[group] ?? (isScale ? [1, 1, 1] : [0, 0, 0]);
                    return <TransformValue key={group + axis} label={`${isScale ? 'Scale' : 'Rotation'} ${axis}${isScale ? '' : ' (°)'}`}
                      min={isScale ? .01 : -360} max={isScale ? 20 : 360} step={isScale ? .05 : 1}
                      value={values[n]} disabled={prop.locked}
                      onCommit={value => editProp(index, { [group]: values.map((old, i) => i === n ? value : old) })} />;
                  }))}
                </div>
                <div className="ss-row">
                  <button type="button" disabled={prop.locked} onClick={() => editProp(index, { elevation: 0 })}>Reset height</button>
                  <button type="button" disabled={prop.locked} onClick={() => editProp(index, { rotation: [0, 0, 0] })}>Reset rotation</button>
                  <button type="button" disabled={prop.locked} onClick={() => editProp(index, { scale: [1, 1, 1] })}>Reset scale</button>
                </div>
                <label className="ss-check"><input type="checkbox" checked={!!prop.locked} onChange={e => editProp(index, { locked: e.target.checked })} />Lock placement</label>
                <label className="ss-check"><input type="checkbox" checked={!!prop.hidden} onChange={e => editProp(index, { hidden: e.target.checked })} />Hide prop</label>
              </details>
              <PropMotion prop={prop} index={index} shots={plan.shots} fps={plan.fps || 12} activeShotId={activeShot?.id} onChange={(patch) => editProp(index, patch)} />
              {prop.file && <small title={prop.file}>{short(prop.file)}</small>}
              {prop.kind === 'glb' && <label>Asset credit<input value={prop.credit} placeholder="Creator, asset URL and license" onChange={(e) => editProp(index, { credit: e.target.value })} /></label>}
            </div>)}
          </section>

          <section className="ss-card" data-studio-panel="music" aria-label="Music and beat cues">
            <div className="ss-card-head"><div><b>Music and beat cues</b><small>The scene's song, its beats, and where each falls in the shots</small></div></div>
            <SceneMusic plan={plan} setPlan={setPlan} desktop={desktop} clock={clock} range={range} readOnly={running || readOnlyDemo}
              onPickShot={(index) => pickShot(index)} onError={setError} />
          </section>
          <section className="ss-card" data-studio-panel="camera">
            <div className="ss-card-head"><div><b>{inspectedShot.title || 'Untitled shot'}</b><small>Shot {selectedIndex + 1} · 3D Studio camera</small></div></div>
            <div className="ss-cam-presets-block">
              <strong className="ss-cam-presets-title">Quick framing</strong>
              <div className="ss-cam-presets" role="radiogroup" aria-label="Camera framing presets">
                {CAMERA_FRAMING_PRESETS.map((preset) => {
                  const checked = activeCamPreset === preset.id;
                  return <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    className={`ss-cam-preset-chip${checked ? ' active' : ''}`}
                    title={`${preset.label} (${preset.mm} mm) — ${preset.subtitle}`}
                    onClick={() => applyCameraPreset(preset.id)}
                  >
                    <CameraFramingSvg presetId={preset.id} />
                    <span>{preset.label}</span>
                  </button>;
                })}
              </div>
            </div>
            <div className="ss-cam-presets-block">
              <strong className="ss-cam-presets-title">Camera moves</strong>
              <div className="ss-cam-presets" role="group" aria-label="Animated camera move presets">
                {CAMERA_MOVE_PRESETS.map((move) => (
                  <button
                    key={move.id}
                    type="button"
                    className="ss-cam-preset-chip"
                    title={`${move.label} — ${move.subtitle}`}
                    onClick={() => applyCameraMovePreset(move.id)}
                  >
                    <CameraMoveSvg moveId={move.id} />
                    <span>{move.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <label>Camera assigned to shot
              <select value={inspectedShot.cameraId ?? ''} onChange={event => setPlan(assignSceneCamera(plan, inspectedShot.id, event.target.value || undefined))}>
                <option value="">Shot preset</option>
                {cameras.map(camera => <option value={camera.id} key={camera.id}>{camera.name}</option>)}
              </select>
            </label>
            <ShotCameraControls shot={inspectedShot} update={patch => updateShot(selectedIndex, patch)} />
            <CameraMotionControls shot={inspectedShot} shotIndex={selectedIndex} plan={plan}
              playhead={activeShot?.id === inspectedShot.id ? clock.seconds : 0}
              editorView={editorViews.current.get((link ? linkedKey(link) : 'standalone') + (stageView === 'split' ? ':split' : ''))}
              onJump={sec => jumpToShotTime(selectedIndex, sec)}
              update={patch => updateShot(selectedIndex, patch)} />
            <div className="ss-row"><button type="button" onClick={checkFraming}><LineIcon name="layout" size={14} />Check framing</button></div>
            {framing && <FramingStrip frames={framing} note="From the 3D view's shot camera. The Render step shows the same three frames from Blender before any video is made." />}
            <hr />
            <div className="ss-row"><button type="button" disabled={cameras.length >= 16} onClick={() => addCamera()}>Add camera</button>
              {selectedCamera && <button type="button" disabled={cameras.length >= 16}
                onClick={() => addCamera({ ...selectedCamera, name: `${selectedCamera.name} copy` })}>Duplicate camera</button>}
            </div>
            {selectedCamera && <>
              <label>Camera to edit<select value={selectedCamera.id} onChange={event => setCameraSelection(event.target.value)}>
                {cameras.map(camera => <option value={camera.id} key={camera.id}>{camera.name}</option>)}
              </select></label>
              <label>Camera name<input value={selectedCamera.name} maxLength={80} onChange={event => updateCamera({ name: event.target.value })} /></label>
              <label>Lens feel
                <select value={lensFeelFor(selectedCamera.fov)?.id ?? ''} disabled={selectedCamera.locked}
                  onChange={event => { const feel = LENS_FEELS.find(item => item.id === event.target.value); if (feel) updateCamera({ fov: Math.round(fovForMm(feel.mm) * 10) / 10 }); }}>
                  <option value="">Custom ({Math.round(mmForFov(selectedCamera.fov))} mm)</option>
                  {LENS_FEELS.map(feel => <option key={feel.id} value={feel.id}>{feel.name}: {feel.mm} mm, {feel.use}</option>)}
                </select>
              </label>
              <TransformValue label="Vertical field of view (°)" min={10} max={110} step={1} disabled={selectedCamera.locked}
                value={selectedCamera.fov} onCommit={fov => updateCamera({ fov })} />
              <details className="ss-exact-coords">
                <summary>Exact position &amp; target</summary>
                <div className="ss-transform-grid">
                  {['position', 'target'].flatMap(field => ['X', 'Y', 'Z'].map((axis, index) =>
                    <TransformValue key={selectedCamera.id + field + axis} label={`${field === 'position' ? 'Position' : 'Look at'} ${axis} (m)`}
                      min={-500} max={500} disabled={selectedCamera.locked} value={selectedCamera[field][index]}
                      onCommit={value => updateCamera({ [field]: selectedCamera[field].map((old, i) => i === index ? value : old) })} />))}
                </div>
              </details>
              <details><summary>Advanced clipping</summary>
                <TransformValue label="Near (m)" min={.01} max={20} disabled={selectedCamera.locked} value={selectedCamera.near}
                  onCommit={near => updateCamera({ near, far: Math.max(selectedCamera.far, near + 1) })} />
                <TransformValue label="Far (m)" min={selectedCamera.near + 1} max={5000} disabled={selectedCamera.locked} value={selectedCamera.far}
                  onCommit={far => updateCamera({ far })} />
              </details>
              <label className="ss-check"><input type="checkbox" checked={!!selectedCamera.locked} onChange={e => updateCamera({ locked: e.target.checked })} />Lock camera</label>
              <button type="button" disabled={selectedCamera.locked} onClick={() => updatePlan({
                cameras: cameras.filter(camera => camera.id !== selectedCamera.id),
                shots: plan.shots.map(shot => shot.cameraId === selectedCamera.id ? { ...shot, cameraId: undefined } : shot),
              })}>Delete camera</button>
            </> }

          </section>
        </fieldset>

        <aside className="ss-side">
          <BrainCueBar desktop={desktop} area="3d" about={plan?.title || ''} enabled={useBrain} onToggle={setUseBrain} className="ss-brain-bar" />
          <section className="ss-card ss-build">
            <div className="ss-card-head"><span className="ss-num">4</span><div><b>Render 3D scene</b><small>Render fast with built-in Three.js (no Blender needed), or build in Blender for a .blend file.</small></div></div>
            {!desktop ? <p className="hint">Open the desktop app to render videos and stills. You can still plan and save here.</p> : <>
              <button className={`ss-pick${folder ? ' done' : ''}`} disabled={running} onClick={() => choose(desktop.chooseSceneFolder, setFolder)}><i>{folder ? <LineIcon name="check" size={13} /> : 'a'}</i><span>Save to</span><b title={folder}>{short(folder) || 'Choose a folder…'}</b></button>
              <strong>Built-in Three.js (no Blender)</strong>
              <label>Render size
                <select value={threeQuality} disabled={running} onChange={(e) => setThreeQuality(e.target.value)}>
                  <option value="hd">1280×720 (HD)</option>
                  <option value="h3">1152×640 (H3 Native)</option>
                  <option value="draft">960×540 (Fast)</option>
                </select>
              </label>
              <label className="ss-check">
                <input type="checkbox" checked={includeDepth} disabled={running} onChange={(e) => setIncludeDepth(e.target.checked)} />
                Also render Metric Z-Depth pass (Zero-Blender H3)
              </label>
              <button className="primary ss-go" disabled={running || !folder || !desktop?.threeRenderBegin} onClick={() => renderWithThree(true)}><LineIcon name="play" size={16} />{threeProgress ? 'Rendering…' : 'Render with Three.js (Fast)'}</button>
              {canBinary3dExport && <button type="button" disabled={running || !folder} onClick={exportBinaryMp4} title="Stream raw WebGL RGBA frames straight to FFmpeg stdin with zero temporary PNG files"><LineIcon name="bolt" size={16} />Direct MP4 export (Zero-copy)</button>}
              <button disabled={running || !folder || !desktop?.threeRenderBegin} onClick={() => renderWithThree(false)}><LineIcon name="cube" size={16} />Render stills only (Three.js)</button>
              {threeProgress && <>
                <small role="status">{threeProgress}</small>
                <button type="button" onClick={() => { const id = job.current; job.current = null; desktop.cancelScene(id); }}><LineIcon name="stop" size={14} />Stop render</button>
              </>}
              <hr />
              <strong>Blender (optional · .blend &amp; Z-Depth)</strong>
              <button className={`ss-pick${blender ? ' done' : ''}`} disabled={running} onClick={() => choose(desktop.chooseBlender, setBlender)}><i>{blender ? <LineIcon name="check" size={13} /> : 'b'}</i><span>Blender</span><b title={blender}>{short(blender) || 'Choose…'}</b></button>
              <button className="ss-go" disabled={running || !blender || !folder} onClick={() => render()}><LineIcon name="cube" size={16} />{running && !threeProgress ? 'Building…' : 'Build blockout and storyboard'}</button>
              <button disabled={running || !blender || !folder} onClick={() => render(true)}><LineIcon name="play" size={16} />Build motion preview</button>
              {running && !threeProgress && <button onClick={() => desktop.cancelScene(job.current)}><LineIcon name="stop" size={14} />Stop Blender</button>}
              <p className="hint">Each build makes a new folder with your shots and handoff files. Three.js renders in seconds; Blender also writes a .blend file.</p>
            </>}
          </section>
          <PhotorealPanel desktop={desktop} plan={plan} result={result} stale={stale} shotIndex={selectedIndex} busy={running}
            onFixCamera={() => openSection('camera')}
            onOpenTake={handleOpenTake}
            onTakeCreated={handleTakeCreated}
            onPlanChange={(patch) => setPlan((current) => ({ ...current, ...patch }))}
            onAddReference={({ camera, prop }) => { // throws (shown in the panel) when the scene is full
              const cameraId = crypto.randomUUID();
              const withCamera = createSceneCamera(plan, { id: cameraId, ...camera });
              const withSet = createSceneProp(withCamera, { id: crypto.randomUUID(), ...prop });
              const placed = withSet.props.map((item, i) => i === withSet.props.length - 1 ? { ...item, scale: prop.scale } : item);
              setPlan(assignSceneCamera({ ...withSet, props: placed }, plan.shots[selectedIndex].id, cameraId));
            }} />
          <section className="ss-card">
            <div className="ss-card-head"><span className="ss-num">5</span><div><b>Turn it into steps</b><small>A scene brief, one step per shot, review and output, with the frames attached.</small></div></div>
            <button disabled={running} onClick={() => { try { onUseInWorkflow(plan, !stale && result ? result.directory : '', !stale && Boolean(result?.motionFile)); } catch (err) { setError(plainError(err)); } }}><LineIcon name="nodes" size={15} />{!stale && result?.motionFile ? 'Use video handoff in workflow' : 'Create scene workflow'}</button>
          </section>
          <section className="ss-card">
          <strong>Motion review</strong>
          <small>Render a baseline, change one thing, then render a new take from the same camera.</small>
          {stale && <small role="status">The scene changed. Render a new preview to review those edits.</small>}
          <div className="ss-row" aria-label="Compare motion takes">
            <button type="button" disabled={!result?.motionFile || stale || result.motionFile === motionBaseline?.motionFile}
              onClick={() => setMotionBaseline({ motionFile: result.motionFile, title: plan.title })}>
              {motionBaseline ? 'Replace baseline' : 'Keep as baseline'}
            </button>
            {motionBaseline && <button type="button" onClick={() => openOutput(desktop.openFile, motionBaseline.motionFile)}>Play baseline</button>}
            {result?.motionFile && <button type="button" disabled={stale} onClick={() => openOutput(desktop.openFile, result.motionFile)}>Play current take</button>}
          </div>
          {motionBaseline && <small role="status">Baseline saved for this session. Compare direction, foot contact, and framing before handing off.</small>}
          </section>
          {desktop && <details className="ss-card ss-topview">
            <summary><b>Topview 3D</b><small>Optional separate app</small><LineIcon name="arrow" size={13} /></summary>
            <button className="ss-pick" disabled={running} onClick={() => choose(desktop.chooseTopview, setTopview)}><span>Topview</span><b title={topview}>{short(topview) || 'Choose topview-3d-cli…'}</b></button>
            <div className="ss-row"><button className="primary" disabled={running || !topview || !folder} onClick={() => topviewAction(async () => { const project = await desktop.createTopviewProject(plan); setTopviewProject(project); setTopviewFrame(null); })}>New project</button>
              <button disabled={running} onClick={() => choose(desktop.chooseTopviewProject, (project) => { setTopviewProject(project); setTopviewFrame(null); })}>Open project</button></div>
            <p className="hint">Project: {topviewProject ? short(topviewProject) : 'none'}</p>
            <div className="ss-row"><button disabled={running || !topview || !topviewProject} onClick={() => topviewAction(() => desktop.openTopviewStudio())}>Open 3D Studio</button>
              <button disabled={running || !topview || !topviewProject} onClick={() => topviewAction(async () => setTopviewFrame(await desktop.renderTopview()))}>Render frame</button></div>
            <p className="hint">Install Topview 3D Builder separately and pick its topview-3d-cli. New projects start with an empty set and camera; add and animate models in its Studio and save before rendering. Built-in assets © Topview, CC BY 4.0.</p>
            {topviewFrame && <div className="animatic"><MediaZoom src={topviewFrame.src} label="3D rendered frame" className="media-zoom-thumb"><img src={topviewFrame.src} alt="3D rendered frame" /></MediaZoom><span>Saved in: {topviewFrame.path}</span></div>}
          </details>}
        </aside>
      </div>

      {result ? <section className="ss-card ss-board">
        <div className="ss-card-head"><span className="ss-num"><LineIcon name="layout" size={14} /></span><div><b>Storyboard</b><small>The beginning, middle and end of every shot. Saved in {result.directory}</small></div>
          <div className="ss-row ss-board-actions"><button onClick={() => setPlaying((value) => !value)}><LineIcon name={playing ? 'stop' : 'play'} size={14} />{playing ? 'Pause' : 'Play preview'}</button><button disabled={stale} onClick={saveSheet}>Save sheet</button>
            {result.motionFile && <><button disabled={stale} onClick={() => openOutput(desktop.openFile, result.motionFile)}>Play motion video</button><button onClick={() => openOutput(desktop.showFolder, result.directory)}>Open handoff folder</button></>}
            {desktop && result.blendFile && <button onClick={() => desktop.openSceneBlend(result.blendFile).catch((err) => setError(plainError(err)))}>Open .blend</button>}</div></div>
        {stale && <p className="scene-callout">The plan changed after these frames were made. Build again to see the latest version.</p>}
        {playing && frames.length > 0 && <div className="animatic ss-player"><img src={frames[previewIndex % frames.length].src} alt="Timed storyboard preview" /><span>Shot {frames[previewIndex % frames.length].shotIndex + 1} · frame {frames[previewIndex % frames.length].frameIndex + 1} of 3</span></div>}
        <div className="ss-board-rows">{result.shots.map((shot, index) => <div className="ss-board-row" key={index}>
          <div className="ss-board-meta"><span className="ss-shot-num">{index + 1}</span><div><b>{shot.title}</b><small>{shot.camera} · {shot.movement} · {shot.duration} s</small><p>{shot.action}</p>
            {!stale && <Picklist aria-label={`Review shot ${index + 1}`} value={plan.shots[index]?.approval || 'draft'} onChange={(e) => updateShot(index, { approval: e.target.value })}><option value="draft">Needs review</option><option value="approved">Approved</option><option value="changes">Changes requested</option></Picklist>}</div></div>
          <div className="story-frames">{shot.frames.map((src, n) => <figure key={n}><MediaZoom src={src} label={`${shot.title}, ${['beginning', 'middle', 'end'][n]}`} className="media-zoom-thumb"><img src={src} alt={`${shot.title}, ${['beginning', 'middle', 'end'][n]}`} /></MediaZoom><figcaption>{['Beginning', 'Middle', 'End'][n]}</figcaption></figure>)}</div>
        </div>)}</div>
      </section> : <section className="ss-card ss-board">
        <div className="ss-card-head"><span className="ss-num"><LineIcon name="layout" size={14} /></span><div><b>Storyboard sketch</b><small>A quick sketch from your shot list. Build in Blender to replace it with real 3D frames, a beginning, middle and end for each shot.</small></div></div>
        <div className="ss-sketches">{plan.shots.map((shot, index) => <button type="button" key={shot.id} title={shot.title} onClick={() => { pickShot(index); openSection('shots'); }} className="ss-sketch-card"><ShotSketch shot={shot} big /><span><b>{index + 1}. {shot.title || 'Untitled shot'}</b><small>{[{ wide: 'Wide', medium: 'Medium', close: 'Close' }[shot.camera], { static: 'still camera', push: 'push in', pan: 'pan' }[shot.movement], `${shot.duration || 0} s`].filter(Boolean).join(' · ')}</small></span></button>)}</div>
      </section>}
        </div>
      </aside>
        <nav ref={sectionButtons} className="ss-section-nav" aria-label="3D Studio sections">
          {SECTIONS.map(([id, label, heading, icon]) => <button type="button" key={id} data-section-button={id}
            aria-pressed={workspaceSection === id && showInspector && !focusView} aria-controls="ss-inspector" title={heading}
            onClick={() => workspaceSection === id && !focusView && showInspector ? closeSection() : openSection(id)}>
            <LineIcon name={icon} size={15} />
            <span>{label}</span>
          </button>)}
        </nav>
      </section>
      <footer className="ss-timeline-dock">
        <ShotTransport clock={clock} disabled={running} range={playbackRange} onRange={changeRange} shotCount={plan.shots.length} />
        <section className="ss-sequence" aria-label="Shot sequence">
          <strong className="ss-sequence-title">Shot sequence</strong>
          <div className="ss-shot-strip" aria-label="Select a shot">
              {plan.shots.map((shot, index) => <div className="ss-shot-choice" key={shot.id} data-drop={dropShot === shot.id}
                onDragOver={event => {
                  if (!draggedShot.current || draggedShot.current === shot.id) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  setDropShot(shot.id);
                }}
                onDrop={event => {
                  if (!draggedShot.current) return;
                  event.preventDefault();
                  moveShot(draggedShot.current, index);
                  draggedShot.current = null;
                  setDropShot(null);
                }}>
                <button type="button" className="ss-shot-grip" draggable={!running && !readOnlyDemo && plan.shots.length > 1}
                  disabled={running || readOnlyDemo || plan.shots.length < 2} aria-label={`Reorder shot ${index + 1}`}
                  title="Drag to reorder or press Alt + Left / Right" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                  onDragStart={event => {
                    draggedShot.current = shot.id;
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', shot.id);
                  }}
                  onDragEnd={() => { draggedShot.current = null; setDropShot(null); }}
                  onKeyDown={event => {
                    if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                    event.preventDefault();
                    moveShot(shot.id, index + (event.key === 'ArrowLeft' ? -1 : 1));
                  }}><LineIcon name="grip" size={15} /></button>
                {playbackRange === 'selected' && <input type="checkbox" aria-label={`Include shot ${index + 1} in playback`}
                  checked={includedShots.includes(shot.id)} onChange={event => setIncludedShots(current => event.target.checked
                    ? [...current, shot.id] : current.filter(id => id !== shot.id))} />}
                <button type="button" className="ss-shot-select" aria-pressed={index === (showInspector && workspaceSection === 'shots' ? selectedIndex : activeIndex)}
                  aria-current={index === activeIndex ? 'step' : undefined} onClick={() => pickShot(index)}>
                  {!stale && result?.shots[index]?.frames[1] ? <img src={result.shots[index].frames[1]} alt="" /> : <ShotSketch shot={shot} />}
                  <span title={shot.title}>{index + 1}. {shot.title || 'Untitled shot'}</span>
                  <small className="ss-shot-dur" aria-hidden="true">{Number((Number(shot.duration) || 3).toFixed(2))}s</small>
                </button>
              </div>)}
            </div>
          <button type="button" className="ss-icon ss-add-shot" aria-label="Add shot" title="Add shot" disabled={running || readOnlyDemo || plan.shots.length >= sceneLimits.shots}
            onClick={() => insertShot(plan.shots.length, newShot())}><LineIcon name="plus" size={17} /></button>
        </section>
      </footer>
    </div>
  </div>;
}

function TransformValue({ label, value, onCommit, disabled, min = -100, max = 100, step = .01 }) {
  return <label>{label}<input type="number" key={value} defaultValue={value} disabled={disabled} min={min} max={max} step={step}
    onBlur={event => {
      const number = event.target.valueAsNumber;
      const next = Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : value;
      event.target.value = next;
      if (next !== value) onCommit(next);
    }}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
  /></label>;
}

function DockDivider({ side, width, onResize }) {
  const drag = useRef(null);
  const direction = side === 'tree' ? 1 : -1;
  const min = side === 'tree' ? 150 : 240;
  const max = side === 'tree' ? 300 : 420;
  const resize = (value) => onResize(Math.max(min, Math.min(max, value)));
  return <div className={`ss-dock-divider ss-dock-${side}`} role="separator" tabIndex={0}
    aria-label={side === 'tree' ? 'Resize scene tree' : 'Resize inspector'} aria-orientation="vertical"
    aria-valuenow={width} aria-valuemin={min} aria-valuemax={max}
    onPointerDown={event => {
      if (event.button !== 0) return;
      drag.current = { x: event.clientX, width };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      if (event.currentTarget.hasPointerCapture(event.pointerId) && drag.current) {
        resize(drag.current.width + (event.clientX - drag.current.x) * direction);
      }
    }}
    onLostPointerCapture={() => { drag.current = null; }}
    onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
      event.preventDefault();
      resize(event.key === 'Home' ? (side === 'tree' ? 200 : INSPECTOR_WIDTH) : width + (event.key === 'ArrowRight' ? 10 : -10) * direction);
    }} />;
}

const round2 = (value) => Math.round(value * 100) / 100;
const packActorKeys = (unpacked) => {
  const hasElevation = unpacked.some(([, , y]) => y !== 0);
  return unpacked.map(([t, x, y, z]) => hasElevation ? [t, x, y, z] : [t, x, z]);
};

function shotActorPositions(plan, shot, seconds) {
  const duration = Number(shot?.duration) || 1;
  const mappedSecs = remapTime(shot, seconds, duration);
  const progress = Math.max(0, Math.min(1, mappedSecs / duration));
  const direction = shot?.characterMovement || 'still';
  const offsetX = direction === 'left' ? -progress : direction === 'right' ? progress : 0;
  const offsetZ = direction === 'forward' ? progress : 0;
  const count = plan.characters?.length || 0;
  return (plan.characters || []).map((_, index) => {
    const entry = shot?.actorPaths?.find((item) => item.actor === index);
    if (entry?.keys?.length) {
      const at = actorAt(entry.keys, mappedSecs, { fallAt: entry.fallAt });
      const mark = shot?.staging?.actors?.[index];
      const hasY = entry.keys.some((key) => key.length === 4) || Number.isFinite(entry.fallAt);
      return [at.x, hasY ? at.y : (mark?.[1] ?? at.y), at.z];
    }
    const mark = shot?.staging?.actors?.[index];
    if (mark) {
      const [x, y, z, dx, , dz = 0] = mark;
      return [x + dx * progress + offsetX, y, z + dz * progress + offsetZ];
    }
    return [(index - (count - 1) / 2) * 1.35 + offsetX, 0, offsetZ];
  });
}

function OptionalNumberField({ label, value, min = 0, max = 60, step = 0.1, placeholder = '', onCommit }) {
  const [draft, setDraft] = useState(null);
  const shown = draft ?? (Number.isFinite(value) ? String(value) : '');
  return <label>{label}<input type="number" min={min} max={max} step={step} placeholder={placeholder} value={shown}
    onChange={event => {
      const raw = event.target.value;
      setDraft(raw);
      if (raw.trim() === '') { onCommit(undefined); return; }
      const n = Number(raw);
      if (Number.isFinite(n)) onCommit(Math.max(min, Math.min(max, n)));
    }}
    onBlur={() => setDraft(null)}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
  /></label>;
}

function ShotCameraControls({ shot, update }) {
  return <>
    <Seg label="Framing" value={shot.camera} onChange={camera => update({ camera })}
      options={[['wide', 'Wide'], ['medium', 'Medium'], ['close', 'Close']]} />
    <Seg label="Camera movement" value={shot.movement} onChange={movement => update({ movement })}
      options={[['static', 'Still'], ['push', 'Push in'], ['pan', 'Pan']]} />
  </>;
}

function pathTypeOf(path) {
  if (!path) return 'straight';
  if (typeof path === 'string') return path === 'smooth' ? 'smooth' : 'straight';
  if (typeof path === 'object' && typeof path.type === 'string') return path.type;
  return 'straight';
}

function buildPathForMode(mode, existingPath) {
  if (mode === 'straight') return undefined;
  if (mode === 'smooth') return 'smooth';
  if (mode === 'orbit') {
    const prev = existingPath && typeof existingPath === 'object' && existingPath.type === 'orbit' ? existingPath : {};
    return normalizeCameraPath({
      type: 'orbit',
      sweepDeg: Number.isFinite(prev.sweepDeg) ? prev.sweepDeg : 60,
      rise: Number.isFinite(prev.rise) ? prev.rise : 0,
      ...(Array.isArray(prev.center) ? { center: prev.center } : {}),
    });
  }
  if (mode === 'turn') return { type: 'turn' };
  if (mode === 'dollyZoom') return { type: 'dollyZoom' };
  return undefined;
}

function CameraMotionControls({ shot, shotIndex, plan, playhead = 0, editorView, onJump, update }) {
  const keys = shot.cameraKeys || [];
  const assignedCamera = plan.cameras?.find(camera => camera.id === shot.cameraId);
  const time = round2(Math.max(0, Math.min(shot.duration, playhead)));
  const hasCues = (plan.music?.cues?.length ?? 0) > 0;
  const shotCues = useMemo(() => cuesInShot(plan, shotIndex), [plan, shotIndex]);
  const follow = shot.cameraFollow;
  const shake = shot.cameraShake;
  const [showBrief, setShowBrief] = useState(false);
  const [briefCopied, setBriefCopied] = useState(false);
  const speedCurveValue = typeof shot.speedCurve === 'string'
    ? shot.speedCurve
    : (shot.speedCurve ? '__custom__' : 'normal');
  const cameraBrief = useMemo(() => (showBrief ? buildCameraBrief(plan, shotIndex) : null), [showBrief, plan, shotIndex]);

  const saveKeys = (nextKeys) => {
    const clean = normalizeCameraKeys(nextKeys, shot.duration);
    update({ cameraKeys: clean.length ? clean : undefined });
  };
  const addKeyAtPlayhead = () => {
    const pose = cameraAt(assignedCamera, { ...shot, cameraShake: undefined }, time, shotActorPositions(plan, shot, time), shotIndex);
    const roll = Number.isFinite(pose.roll) ? round2(pose.roll) : 0;
    saveKeys([...keys, {
      time,
      position: pose.position.map(round2),
      target: pose.target.map(round2),
      fov: Math.round(pose.fov * 10) / 10,
      ease: 'easeInOut',
      ...(roll !== 0 ? { roll } : {}),
    }]);
  };
  const updateKey = (idx, patch) => saveKeys(keys.map((item, i) => i === idx ? { ...item, ...patch } : item));
  const snapKeyToBeat = (idx) => {
    if (!shotCues.length) return;
    const target = keys[idx];
    if (!target) return;
    const usedTimes = new Set(keys.filter((_, i) => i !== idx).map(k => k.time));
    const pool = shotCues.filter(c => !usedTimes.has(c.at));
    const candidates = pool.length ? pool : shotCues;
    let best = candidates[0];
    for (const cue of candidates) {
      if (Math.abs(cue.at - target.time) < Math.abs(best.at - target.time)) best = cue;
    }
    updateKey(idx, { time: best.at });
  };
  const copyBrief = async () => {
    if (!cameraBrief?.promptBlock) return;
    try {
      await navigator.clipboard?.writeText(cameraBrief.promptBlock);
      setBriefCopied(true);
      setTimeout(() => setBriefCopied(false), 1800);
    } catch { /* clipboard unavailable in restricted environments */ }
  };

  return <div className="ss-cam-motion">
    <div className="ss-cam-motion-group" aria-label="Shot speed ramp">
      <label>Shot speed ramp
        <select aria-label="Shot speed ramp" value={speedCurveValue}
          onChange={e => update({ speedCurve: e.target.value === 'normal' ? undefined : normalizeSpeedCurve(e.target.value) })}>
          {CAMERA_SPEED_CURVES.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
          {speedCurveValue === '__custom__' && <option value="__custom__" disabled>Custom speed curve</option>}
        </select>
      </label>
    </div>

    <div className="ss-cam-motion-group" aria-label="Camera keyframes">
      <div className="ss-cam-group-head">
        <strong>Camera keyframes</strong>
        <small>{keys.length ? `${keys.length} / ${CAMERA_LIMITS.keys}` : 'Animate camera over time'}</small>
      </div>
      <button type="button" disabled={keys.length >= CAMERA_LIMITS.keys || keys.some(k => k.time === time)}
        onClick={addKeyAtPlayhead}>+ Add keyframe at playhead ({time} s)</button>
      {keys.length > 0 && <div className="ss-cam-keys">
        {keys.map((k, i) => {
          const fovValue = Number.isFinite(k.fov) ? k.fov : (assignedCamera?.fov ?? CAMERA_LIMITS.defaultFov);
          const rollValue = Number.isFinite(k.roll) ? k.roll : 0;
          const easeValueStr = typeof k.ease === 'string' ? k.ease : (k.ease ? '__custom__' : 'linear');
          const pathMode = pathTypeOf(k.path);
          return <div className="ss-cam-key" key={`${k.time}:${i}`} aria-label={`Camera keyframe ${i + 1}`}>
            <div className="ss-cam-key-top">
              <TransformValue label="Time (s)" min={0} max={shot.duration} step={0.05} value={k.time}
                onCommit={value => updateKey(i, { time: round2(value) })} />
              <label>Ease
                <select aria-label={`Camera keyframe ${i + 1} ease`} value={easeValueStr}
                  onChange={e => updateKey(i, { ease: e.target.value })}>
                  {CAMERA_EASES.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
                  {easeValueStr === '__custom__' && <option value="__custom__" disabled>Custom curve</option>}
                </select>
              </label>
            </div>
            <div className="ss-cam-key-top">
              <label>Path
                <select aria-label={`Camera keyframe ${i + 1} path`} value={pathMode}
                  onChange={e => updateKey(i, { path: buildPathForMode(e.target.value, k.path) })}>
                  {CAMERA_PATH_MODES.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
                </select>
              </label>
              <TransformValue label="Roll (°)" min={CAMERA_LIMITS.minRoll} max={CAMERA_LIMITS.maxRoll} step={1} value={rollValue}
                onCommit={value => updateKey(i, { roll: Math.abs(value) < 0.01 ? undefined : round2(value) })} />
            </div>
            <div className="ss-row ss-cam-key-actions">
              <button type="button" title="Jump playhead to this keyframe" aria-label={`Jump to camera keyframe ${i + 1}`}
                onClick={() => onJump(k.time)}>Jump</button>
              {hasCues && <button type="button" disabled={!shotCues.length}
                title={shotCues.length ? 'Snap this keyframe to the nearest beat cue in this shot' : 'No beat cues fall inside this shot'}
                onClick={() => snapKeyToBeat(i)}>Snap to nearest beat</button>}
              <button type="button" className="ss-icon ss-remove" aria-label={`Delete camera keyframe ${i + 1}`} title="Delete keyframe"
                onClick={() => saveKeys(keys.filter((_, n) => n !== i))}><LineIcon name="trash" size={14} /></button>
            </div>
            <details className="ss-cam-key-pose">
              <summary>Pose · ({k.position.map(round2).join(', ')}) · {Math.round(fovValue)}°{rollValue ? ` · ${rollValue > 0 ? '+' : ''}${round2(rollValue)}°` : ''}</summary>
              <div className="ss-transform-grid">
                {['position', 'target'].flatMap(field => ['X', 'Y', 'Z'].map((axis, a) =>
                  <TransformValue key={field + axis} label={`${field === 'position' ? 'Pos' : 'Look'} ${axis}`}
                    min={-CAMERA_LIMITS.reach} max={CAMERA_LIMITS.reach} step={0.1} value={k[field][a]}
                    onCommit={value => updateKey(i, { [field]: k[field].map((old, idx) => idx === a ? round2(value) : old) })} />))}
                <TransformValue label="FOV (°)" min={CAMERA_LIMITS.minFov} max={CAMERA_LIMITS.maxFov} step={1} value={fovValue}
                  onCommit={fov => updateKey(i, { fov })} />
              </div>
              {editorView && <button type="button" onClick={() => updateKey(i, {
                position: editorView.position.map(round2),
                target: editorView.target.map(round2),
              })}>Use current 3D view</button>}
            </details>
          </div>;
        })}
      </div>}
    </div>

    <div className="ss-cam-motion-group" aria-label="Follow actor">
      <Seg label="Follow actor" value={follow?.mode || ''} options={CAMERA_FOLLOW_MODES}
        disabledOptions={plan.characters.length ? [] : ['aim', 'track']}
        onChange={mode => {
          if (!mode) { update({ cameraFollow: undefined }); return; }
          const actorIdx = Number.isSafeInteger(follow?.actor) && follow.actor < plan.characters.length ? follow.actor : 0;
          const next = normalizeCameraFollow({
            actor: actorIdx,
            mode,
            ...(mode === 'track' ? { offset: follow?.offset || [...DEFAULT_TRACK_OFFSET] } : {}),
          }, plan.characters.length);
          update({ cameraFollow: next });
        }} />
      {!plan.characters.length && <small className="hint">Add a character to follow an actor.</small>}
      {follow && (follow.mode === 'aim' || follow.mode === 'track') && plan.characters.length > 0 && <>
        <label>Actor to follow
          <select value={follow.actor} onChange={e => update({
            cameraFollow: normalizeCameraFollow({ ...follow, actor: Number(e.target.value) }, plan.characters.length),
          })}>
            {plan.characters.map((person, idx) => <option key={idx} value={idx}>{person.name || `Character ${idx + 1}`}</option>)}
          </select>
        </label>
        {follow.mode === 'track' && <div className="ss-transform-grid">
          {['X', 'Y', 'Z'].map((axis, a) => {
            const offset = follow.offset || DEFAULT_TRACK_OFFSET;
            return <TransformValue key={axis} label={`Offset ${axis} (m)`} min={-CAMERA_LIMITS.offsetReach} max={CAMERA_LIMITS.offsetReach} step={0.1}
              value={offset[a]}
              onCommit={value => update({
                cameraFollow: normalizeCameraFollow({ ...follow, offset: offset.map((old, idx) => idx === a ? round2(value) : old) }, plan.characters.length),
              })} />;
          })}
        </div>}
      </>}
    </div>

    <div className="ss-cam-motion-group" aria-label="Handheld shake">
      <Seg label="Handheld shake" value={shake?.preset || 'off'}
        options={[['off', 'Off'], ['subtle', 'Subtle'], ['urgent', 'Urgent'], ['impact', 'Impact']]}
        onChange={preset => {
          if (preset === 'off') { update({ cameraShake: undefined }); return; }
          update({
            cameraShake: normalizeCameraShake({
              preset,
              ...(shake?.impactAt !== undefined ? { impactAt: shake.impactAt } : {}),
            }, shot.duration),
          });
        }} />
      {shake?.preset && shake.preset !== 'off' && <OptionalNumberField
        label="Impact at (s)" min={0} max={shot.duration} step={0.1}
        placeholder={shake.preset === 'impact' ? '0 (shot start)' : 'Optional'}
        value={shake.impactAt}
        onCommit={impactAt => update({
          cameraShake: normalizeCameraShake({
            preset: shake.preset,
            ...(impactAt !== undefined ? { impactAt } : {}),
          }, shot.duration),
        })} />}
    </div>

    <div className="ss-cam-motion-group" aria-label="Camera brief">
      <div className="ss-row">
        <button type="button" aria-expanded={showBrief} onClick={() => setShowBrief((v) => !v)}>
          {showBrief ? 'Hide Camera Brief' : 'Camera Brief'}
        </button>
        {showBrief && cameraBrief && <button type="button" onClick={copyBrief}>
          {briefCopied ? 'Copied!' : 'Copy brief'}
        </button>}
      </div>
      {showBrief && cameraBrief && <>
        <small>{cameraBrief.shotSummary}{cameraBrief.muteBlockoutVideo ? ' · Muted blockout recommended' : ''}</small>
        <textarea readOnly rows={6} aria-label="Camera brief preview" value={cameraBrief.promptBlock}
          style={{ fontSize: '11.5px', lineHeight: 1.45, fontFamily: 'ui-monospace, Consolas, monospace' }} />
      </>}
    </div>
  </div>;
}

function ShotDetails({ shot, index, plan, modelInfo = {}, disabled, frame, update, onCharacters, playhead = 0 }) {
  const [failedFrame, setFailedFrame] = useState(null);
  const showFrame = frame && frame !== failedFrame;
  const setDuration = value => update({ duration: Math.max(1, Math.min(sceneLimits.duration, Number(value) || 1)) });
  const buildPrompt = () => update({ prompt: [
    `Subject: ${plan.characters.map(person => [person.name, person.details].filter(Boolean).join(' — ')).join('; ') || 'Describe the subject'}`,
    `Action: ${shot.action || 'Describe the action'}`, `Setting: ${plan.location || 'Describe the setting'}`,
    `Camera: ${shot.camera}, ${shot.movement}; ${shot.duration} seconds`,
    'Light: describe the light and its direction', `Style: ${plan.style || 'Describe the look'}`,
    'Sound: describe sound cues for the edit',
  ].join('\n') });
  return <fieldset className="ss-shot-details" aria-label="Selected shot" disabled={disabled}>
    <figure className="ss-shot-preview">
      <div>{showFrame ? <img src={frame} alt={shot.title || 'Rendered shot'} onError={() => setFailedFrame(frame)} /> : <ShotSketch shot={shot} big />}</div>
      <figcaption>{showFrame ? 'Blender preview' : 'Framing sketch'}</figcaption>
    </figure>
    <section className="ss-card">
      <h3>Basic details</h3>
      <label>Title<input aria-label={`Shot ${index + 1} name`} value={shot.title} placeholder="Name this shot" onChange={e => update({ title: e.target.value })} /></label>
      <label htmlFor="ss-shot-duration">Duration (seconds)</label>
      <div className="ss-stepper">
        <button type="button" aria-label="Shorter" title="One second shorter" disabled={shot.duration <= 1} onClick={() => setDuration(shot.duration - 1)}>−</button>
        <input id="ss-shot-duration" type="number" min="1" max={sceneLimits.duration} step="0.25" value={shot.duration} onChange={e => setDuration(e.target.value)} />
        <button type="button" aria-label="Longer" title="One second longer" disabled={shot.duration >= sceneLimits.duration} onClick={() => setDuration(shot.duration + 1)}>+</button>
      </div>
    </section>
    <section className="ss-card">
      <h3>Action</h3>
      <label>What happens<textarea rows={3} value={shot.action} onChange={e => update({ action: e.target.value })} /></label>
      <div className="ss-shot-cast"><strong>Scene cast</strong>
        <small>{plan.characters.map(person => person.name || 'Unnamed character').join(', ') || 'No characters in this scene.'}</small>
        <button type="button" onClick={onCharacters}>Edit scene cast</button>
      </div>
      <Seg label="Actor movement" value={shot.characterMovement} onChange={characterMovement => update({ characterMovement })}
        options={[['still', 'Stay'], ['left', 'Left'], ['forward', 'Forward'], ['right', 'Right']]} />
    </section>
    {plan.characters.length > 0 && <ActorPathCard shot={shot} plan={plan} modelInfo={modelInfo} playhead={playhead} update={update} />}
    <section className="ss-card">
      <h3>Camera</h3>
      <small>3D Studio shot camera</small>
      <ShotCameraControls shot={shot} update={update} />
    </section>
    <details className="ss-card ss-shot-advanced">
      <summary>Advanced · Video prompt</summary>
      <p className="hint">Describe the light, a few natural imperfections, and any sound cues for the edit.</p>
      <button type="button" onClick={buildPrompt}>Create prompt from shot</button>
      <label>Video prompt<textarea rows={6} value={shot.prompt || ''} onChange={e => update({ prompt: e.target.value })} /></label>
    </details>
  </fieldset>;
}

/** Issue #81: one actor's timed path in this shot. Keys are [seconds, x, z] or [seconds, x, y, z] in editor metres. */
function ActorPathCard({ shot, plan, modelInfo = {}, playhead, update }) {
  const [actor, setActor] = useState(0);
  const [clipDraft, setClipDraft] = useState(null);
  const chosen = Math.min(actor, plan.characters.length - 1);
  const character = plan.characters[chosen];
  const paths = shot.actorPaths || [];
  const entry = paths.find(path => path.actor === chosen);
  const keys = entry?.keys || [];
  const poseKeys = entry?.poseKeys || [];
  const unpacked = keys.map(unpackActorKey);
  const defaultX = round2((chosen - (plan.characters.length - 1) / 2) * 1.35);
  const poseAtTime = (timeVal) => poseKeys.find(pk => Math.abs(pk.time - timeVal) < 1e-6)?.pose || '';
  const save = (nextKeys, metaPatch = null) => {
    const nextEntry = {
      actor: chosen,
      keys: nextKeys.length ? nextKeys : (metaPatch ? [[0, defaultX, 0]] : []),
      ...(entry?.clip ? { clip: entry.clip } : {}),
      ...(entry?.pose ? { pose: entry.pose } : {}),
      ...(entry?.fallAt !== undefined ? { fallAt: entry.fallAt } : {}),
      ...(poseKeys.length ? { poseKeys } : {}),
      ...(metaPatch || {}),
    };
    if (!nextEntry.clip) delete nextEntry.clip;
    if (!nextEntry.pose) delete nextEntry.pose;
    if (nextEntry.fallAt === undefined) delete nextEntry.fallAt;
    if (!nextEntry.poseKeys?.length) delete nextEntry.poseKeys;
    const clean = normalizeActorPaths([...paths.filter(path => path.actor !== chosen), ...(nextEntry.keys.length ? [nextEntry] : [])], plan.characters.length, shot.duration)
      .sort((a, b) => a.actor - b.actor);
    update({ actorPaths: clean.length ? clean : undefined });
  };
  const time = round2(Math.min(shot.duration, playhead));
  const spot = keys.length ? actorAt(keys, time, { fallAt: entry?.fallAt }) : { x: defaultX, y: 0, z: 0 };
  const knownClips = character?.model && Array.isArray(modelInfo[character.model]?.clips) ? modelInfo[character.model].clips : [];
  const clipOptions = entry?.clip && !knownClips.includes(entry.clip) ? [entry.clip, ...knownClips] : knownClips;
  const defaultClipLabel = character?.animation ? `Character clip (${character.animation})` : 'Character clip';
  const defaultPoseKey = character?.puppet?.pose || 'auto';
  const defaultPoseLabel = PUPPET_POSES.find(([id]) => id === defaultPoseKey)?.[1] || 'Auto';
  return <section className="ss-card ss-actor-path">
    <h3>Actor path</h3>
    <small>Where an actor stands at each second, including Y elevation. They walk in a straight line between keyframes. With no keyframes, Actor movement is used.</small>
    <label>Actor<select value={chosen} onChange={event => { setActor(Number(event.target.value)); setClipDraft(null); }}>
      {plan.characters.map((person, index) => <option key={index} value={index}>{person.name || `Character ${index + 1}`}</option>)}
    </select></label>
    <div className="ss-actor-meta-grid">
      <StudioPosePicker
        className="ss-actor-pose-field"
        label="Shot pose"
        value={entry?.pose || ''}
        allowDefault
        defaultLabel={defaultPoseLabel}
        puppet={resolvePuppet(character, chosen)}
        onChange={(pose) => save(keys, { pose })}
      />
      {knownClips.length > 0 ? <label>Shot clip
        <select value={entry?.clip || ''} onChange={e => save(keys, { clip: e.target.value || undefined })}>
          <option value="">{defaultClipLabel}</option>
          {clipOptions.map(clip => <option key={clip} value={clip}>{clip}</option>)}
        </select>
      </label> : <label>Shot clip
        <input type="text" maxLength={80} placeholder={defaultClipLabel} value={clipDraft ?? (entry?.clip || '')}
          onChange={e => {
            const raw = e.target.value;
            setClipDraft(raw);
            const trimmed = raw.trim();
            if (trimmed !== (entry?.clip || '')) save(keys, { clip: trimmed || undefined });
          }}
          onBlur={() => setClipDraft(null)}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      </label>}
      <OptionalNumberField label="Falls at (s)" min={0} max={shot.duration} step={0.1} placeholder="No fall"
        value={entry?.fallAt}
        onCommit={fallAt => save(keys, { fallAt })} />
    </div>
    {unpacked.map(([t, x, y, z], index) => <div className="ss-actor-key-card" key={`${t}:${index}`} aria-label={`Keyframe ${index + 1}`}>
      <div className="ss-actor-key-grid">
        <TransformValue label="Time (s)" min={0} max={shot.duration} value={t} onCommit={value => {
          const nextKeys = packActorKeys(unpacked.map((key, i) => i === index ? [value, key[1], key[2], key[3]] : key));
          const moved = poseKeys.find(pk => Math.abs(pk.time - t) < 1e-6);
          if (!moved) { save(nextKeys); return; }
          const nextPoseKeys = [
            ...poseKeys.filter(pk => Math.abs(pk.time - t) >= 1e-6 && Math.abs(pk.time - value) >= 1e-6),
            { time: value, pose: moved.pose },
          ];
          save(nextKeys, { poseKeys: nextPoseKeys.length ? nextPoseKeys : undefined });
        }} />
        <TransformValue label="X (m)" value={x} onCommit={value => save(packActorKeys(unpacked.map((key, i) => i === index ? [key[0], value, key[2], key[3]] : key)))} />
        <TransformValue label="Y (m)" value={y} onCommit={value => save(packActorKeys(unpacked.map((key, i) => i === index ? [key[0], key[1], value, key[3]] : key)))} />
        <TransformValue label="Z (m)" value={z} onCommit={value => save(packActorKeys(unpacked.map((key, i) => i === index ? [key[0], key[1], key[2], value] : key)))} />
      </div>
      <label>Pose
        <select value={poseAtTime(t)} onChange={e => {
          const nextPose = e.target.value;
          const kept = poseKeys.filter(pk => Math.abs(pk.time - t) >= 1e-6);
          const nextPoseKeys = nextPose ? [...kept, { time: t, pose: nextPose }] : kept;
          save(keys, { poseKeys: nextPoseKeys.length ? nextPoseKeys : undefined });
        }}>
          <option value="">Inherit</option>
          {PUPPET_POSES.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        </select>
      </label>
      <button type="button" onClick={() => {
        const nextKeys = packActorKeys(unpacked.filter((_, i) => i !== index));
        const keptPoseKeys = poseKeys.filter(pk => Math.abs(pk.time - t) >= 1e-6);
        save(nextKeys, { poseKeys: keptPoseKeys.length ? keptPoseKeys : undefined });
      }}>Remove keyframe</button>
    </div>)}
    <button type="button" disabled={keys.length >= 12 || unpacked.some(key => key[0] === time)}
      onClick={() => save(packActorKeys([...unpacked, [time, round2(spot.x), round2(spot.y ?? 0), round2(spot.z)]]))}>Add keyframe at playhead ({time} s)</button>
  </section>;
}

/** Articulated blocking puppet appearance and default pose for characters without a GLB model. */
function CharacterPuppetControls({ character, index, onChange }) {
  const resolved = resolvePuppet(character, index);
  const [heightDraft, setHeightDraft] = useState(null);
  const patch = (next) => onChange(normalizePuppet({ ...resolved, ...next }, index));
  const buildLabel = PUPPET_BUILDS.find(([id]) => id === resolved.build)?.[1] || 'Average';
  const shownHeight = heightDraft ?? String(resolved.height);
  return <details className="ss-puppet-card" open={Boolean(character.puppet) || undefined}>
    <summary>Blocking puppet · {resolved.height} m · {buildLabel}</summary>
    <div className="ss-puppet-grid">
      <label>Height (m)
        <input type="number" min={PUPPET_LIMITS.minHeight} max={PUPPET_LIMITS.maxHeight} step="0.02" value={shownHeight}
          onChange={e => {
            const raw = e.target.value;
            setHeightDraft(raw);
            const n = Number(raw);
            if (raw.trim() !== '' && Number.isFinite(n) && n >= PUPPET_LIMITS.minHeight && n <= PUPPET_LIMITS.maxHeight) {
              patch({ height: n });
            }
          }}
          onBlur={e => {
            const n = Number(e.target.value);
            setHeightDraft(null);
            if (e.target.value.trim() !== '' && Number.isFinite(n)) patch({ height: n });
          }}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      </label>
      <label>Build
        <select value={resolved.build} onChange={e => patch({ build: e.target.value })}>
          {PUPPET_BUILDS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        </select>
      </label>
      <StudioPosePicker
        className="ss-puppet-pose"
        label="Default pose"
        value={resolved.pose}
        puppet={resolved}
        onChange={(pose) => patch({ pose })}
      />
    </div>
    <div className="ss-puppet-colors" aria-label="Puppet colors">
      {[['shirt', 'Shirt'], ['pants', 'Pants'], ['skin', 'Skin'], ['hair', 'Hair']].map(([field, label]) =>
        <label key={field}>{label}
          <input type="color" value={resolved[field]} onChange={e => patch({ [field]: e.target.value })} />
        </label>)}
    </div>
    {character.puppet && <button type="button" className="ss-puppet-reset" onClick={() => onChange(undefined)}>Reset puppet defaults</button>}
  </details>;
}

/** Pure React 16:9 SVG framing diagram for the 5 quick camera framing preset chips. */
function CameraFramingSvg({ presetId }) {
  return <svg className="ss-cam-preset-svg" viewBox="0 0 64 36" aria-hidden="true">
    {presetId === 'wide' && <>
      <line x1="4" y1="29" x2="60" y2="29" stroke="currentColor" strokeOpacity="0.32" strokeWidth="1" />
      <rect x="7" y="16" width="9" height="13" rx="1" fill="currentColor" fillOpacity="0.2" />
      <rect x="48" y="12" width="10" height="17" rx="1" fill="currentColor" fillOpacity="0.2" />
      <circle cx="32" cy="17.5" r="2.6" fill="currentColor" />
      <path d="M29,29 L30,21 Q32,20 34,21 L35,29 Z" fill="currentColor" />
    </>}
    {presetId === 'medium' && <>
      <line x1="4" y1="30" x2="60" y2="30" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1" />
      <circle cx="32" cy="12" r="4.5" fill="currentColor" />
      <path d="M22,36 L24.5,19.5 Q32,16.5 39.5,19.5 L42,36 Z" fill="currentColor" />
    </>}
    {presetId === 'close' && <>
      <circle cx="32" cy="15.5" r="8.2" fill="currentColor" />
      <path d="M16,36 C18,26 24,24 32,24 C40,24 46,26 48,36 Z" fill="currentColor" />
    </>}
    {presetId === 'over-shoulder' && <>
      <circle cx="22" cy="13.5" r="4.2" fill="currentColor" />
      <path d="M14,32 L16,20 Q22,18 28,20 L30,32 Z" fill="currentColor" />
      <circle cx="48" cy="18" r="7.5" fill="currentColor" fillOpacity="0.4" />
      <path d="M35,36 C37,26 44,24 54,24 L62,27 L62,36 Z" fill="currentColor" fillOpacity="0.4" />
    </>}
    {presetId === 'low-angle' && <>
      <line x1="4" y1="32" x2="60" y2="32" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" />
      <path d="M6,34 L18,6 M58,34 L46,6" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1" strokeDasharray="2 2" />
      <circle cx="32" cy="8.5" r="3.4" fill="currentColor" />
      <path d="M24,33 L27.5,13 Q32,11.5 36.5,13 L40,33 Z" fill="currentColor" />
      <path d="M51,26 L51,16 M48.5,18.5 L51,16 L53.5,18.5" stroke="currentColor" strokeOpacity="0.65" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>}
  </svg>;
}

/** Crisp 16:9 SVG diagram for each of the 10 animated camera-move preset chips. */
function CameraMoveSvg({ moveId }) {
  return <svg className="ss-cam-preset-svg" viewBox="0 0 64 36" aria-hidden="true">
    {moveId === 'pan' && <>
      <circle cx="32" cy="18" r="3" fill="currentColor" />
      <path d="M12,18 L24,18 M16,14 L12,18 L16,22 M40,18 L52,18 M48,14 L52,18 L48,22" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>}
    {moveId === 'tilt' && <>
      <circle cx="32" cy="18" r="3" fill="currentColor" />
      <path d="M32,6 L32,13 M28,10 L32,6 L36,10 M32,23 L32,30 M28,26 L32,30 L36,26" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>}
    {moveId === 'orbit' && <>
      <circle cx="32" cy="18" r="3.4" fill="currentColor" />
      <path d="M15,21 A17,9 0 1,1 49,17" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
      <path d="M45,14 L49,17 L45,20" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>}
    {moveId === 'push-in' && <>
      <rect x="10" y="7" width="44" height="22" rx="2" stroke="currentColor" strokeOpacity="0.32" strokeWidth="1.2" fill="none" />
      <rect x="20" y="12" width="24" height="12" rx="1.5" stroke="currentColor" strokeWidth="1.6" fill="none" />
      <path d="M12,9 L19,13 M52,9 L45,13 M12,27 L19,23 M52,27 L45,23" stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.2" strokeLinecap="round" />
    </>}
    {moveId === 'truck' && <>
      <line x1="8" y1="27" x2="56" y2="27" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
      <rect x="14" y="13" width="12" height="9" rx="1.5" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.3" fill="none" />
      <rect x="38" y="13" width="12" height="9" rx="1.5" fill="currentColor" />
      <path d="M28,17.5 L36,17.5 M33,14.5 L36,17.5 L33,20.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>}
    {moveId === 'crane' && <>
      <circle cx="44" cy="24" r="3" fill="currentColor" />
      <path d="M16,27 Q18,12 36,9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
      <path d="M32,7 L36,9 L33,13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <line x1="36" y1="9" x2="43" y2="21" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.1" strokeDasharray="2 2" />
    </>}
    {moveId === 'pedestal' && <>
      <rect x="24" y="21" width="16" height="9" rx="1.5" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.3" fill="none" />
      <rect x="24" y="6" width="16" height="9" rx="1.5" fill="currentColor" />
      <path d="M47,26 L47,10 M43.5,13.5 L47,10 L50.5,13.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>}
    {moveId === 'zoom' && <>
      <circle cx="30" cy="18" r="8.5" stroke="currentColor" strokeWidth="1.6" fill="none" />
      <path d="M27,18 L33,18 M30,15 L30,21" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M36.5,24.5 L43,30" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </>}
    {moveId === 'dolly-zoom' && <>
      <path d="M8,6 L22,12 L22,24 L8,30 M56,6 L42,12 L42,24 L56,30" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.3" fill="none" />
      <circle cx="32" cy="15" r="3.2" fill="currentColor" />
      <path d="M27,26 L28.5,19 Q32,17.5 35.5,19 L37,26 Z" fill="currentColor" />
    </>}
    {moveId === 'dutch' && <g transform="rotate(-16 32 18)">
      <rect x="14" y="9" width="36" height="18" rx="2" stroke="currentColor" strokeWidth="1.6" fill="none" />
      <line x1="16" y1="21" x2="48" y2="21" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.3" />
      <circle cx="32" cy="15.5" r="2.6" fill="currentColor" />
    </g>}
  </svg>;
}

/** Tap-to-choose buttons for a few choices, instead of a drop-down list. */
function Seg({ label, value, options, onChange, disabledOptions = [] }) {
  return <div className="ss-seg-wrap"><span className="ss-seg-label">{label}</span><div className="ss-seg" role="radiogroup" aria-label={label}>
    {options.map(([v, text]) => <button key={v} type="button" role="radio" aria-checked={value === v} disabled={disabledOptions.includes(v)} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{text}</button>)}</div></div>;
}

/** A small drawing of the shot: how big the stand-in is (framing), the camera move, and where the stand-in goes. */
function ShotSketch({ shot, big = false }) {
  const scale = { wide: 0.42, medium: 1.35, close: 2.1 }[shot.camera] || 0.42;
  const cx = 80; const ground = { wide: 72, medium: 118, close: 136 }[shot.camera] || 72;
  const h = 46 * scale; const head = 7 * scale;
  const walk = { left: -1, right: 1 }[shot.characterMovement] || 0;
  return <svg className={`ss-sketchsvg${big ? ' big' : ''}`} viewBox="0 0 160 90" aria-hidden="true">
    <rect x="0" y="0" width="160" height="90" rx="6" className="ss-sk-bg" />
    {shot.camera === 'wide' && <line x1="0" y1="72" x2="160" y2="72" className="ss-sk-ground" />}
    {shot.camera === 'wide' && <><rect x="14" y="40" width="22" height="32" className="ss-sk-set" /><rect x="122" y="30" width="26" height="42" className="ss-sk-set" /></>}
    <g className="ss-sk-figure"><circle cx={cx} cy={ground - h - head} r={head} /><path d={`M${cx - head * 1.3} ${ground} L${cx - head * 1.1} ${ground - h + head * 0.6} Q${cx} ${ground - h - head * 0.2} ${cx + head * 1.1} ${ground - h + head * 0.6} L${cx + head * 1.3} ${ground} Z`} /></g>
    {walk !== 0 && <path d={`M${cx + walk * 22} 18 l${walk * 16} 0 m${-walk * 5} -5 l${walk * 5} 5 l${-walk * 5} 5`} className="ss-sk-move" />}
    {shot.characterMovement === 'forward' && <path d="M128 22 l0 -12 m-5 5 l5 -5 l5 5" className="ss-sk-move" />}
    {shot.movement === 'push' && <rect x="28" y="16" width="104" height="58" rx="3" className="ss-sk-cam" />}
    {shot.movement === 'pan' && <path d="M60 84 l40 0 m-5 -4 l5 4 l-5 4" className="ss-sk-cam-line" />}
  </svg>;
}

/** Rig this character (#190): the button, then the Rig check card with the bend pictures and plain words. */
function RigControls({ character, info, check, running, step, busy, hasBlender, onRig, onStop, onOriginal }) {
  const lines = check ? rigCheckLines(check.report) : [];
  const advice = check ? rigAdvice(check.report) : '';
  return <div className="ss-rig">
    {info.rigged
      ? <small className="ss-rig-state">Rigged: {info.joints} bones{info.clips?.length ? ` · clips: ${info.clips.join(', ')}` : ''}</small>
      : !info.unknown && <>
        <button type="button" className="primary" disabled={busy || !hasBlender} onClick={onRig}>{running ? 'Rigging… (about 30 s)' : 'Rig this character'}</button>
        {running && <button type="button" onClick={onStop}><LineIcon name="stop" size={14} />Stop</button>}
        {running && <small className="ss-rig-step" role="status">{step ? `Step ${step.step} of ${step.total}: ${step.words}…` : 'Starting Blender…'}</small>}
        <small>{hasBlender ? 'Adds a skeleton (22 bones, Mixamo names), skin and a walk loop with planted feet, then bends it to check. Stand the model upright with arms away from the body. The original file stays as it is.' : 'Choose Blender in Render first.'}</small>
      </>}
    {check && <div className="ss-rig-check" role="group" aria-label="Rig check">
      <b>Rig check {check.report.ok ? '· looks good' : '· needs a look'}</b>
      <div className="ss-rig-pictures">{check.pictures.map((src, i) => <img key={i} src={src} alt={['Bend test from the front', 'Bend test from the side', 'Bend test from three-quarter'][i]} />)}</div>
      <ul>{lines.map((line) => <li key={line.text} className={line.ok ? 'ok' : 'bad'}>{line.ok ? '✓' : '!'} {line.text}</li>)}</ul>
      {advice && <p className="hint">{advice}</p>}
    </div>}
    {character.originalModel && <button type="button" className="link" onClick={onOriginal}>Use the model before rigging</button>}
  </div>;
}

/** Physics and cloth on a prop (#191). Blender bakes them in the build; the 3D view shows the prop still. */
function PropMotion({ prop, index, shots, activeShotId, onChange }) {
  const ids = shots.map((shot) => shot.id).filter(Boolean);
  const physics = normalizePhysics(prop.physics, ids);
  const cloth = prop.kind === 'assembly' ? undefined : normalizeCloth(prop.cloth);
  const setPhysics = (patch) => onChange({ physics: normalizePhysics({ ...physics, shot: physics ? physics.shot ?? ids[0] : activeShotId ?? ids[0], ...patch }, ids), cloth: undefined });
  const setCloth = (patch) => onChange({ cloth: normalizeCloth({ pin: 'top', wind: 'off', ...cloth, ...patch }), physics: undefined });
  const shot = shots.find((item) => item.id === physics?.shot) || shots[0];
  const label = (list, key) => list.find(([id]) => id === key)?.[1];
  const summary = physics ? label(PHYSICS_MODES, physics.mode) : cloth ? `${label(CLOTH_PRESETS, cloth.preset)} cloth` : '';
  const isDynamic = physics?.mode === 'falls' || physics?.mode === 'hinged';
  return <details className="ss-prop-motion" open={Boolean(physics || cloth) || undefined}>
    <summary>Physics and cloth{summary ? ` · ${summary}` : ''}</summary>
    <small>Plays in the Blender build and render, baked so every render matches. The 3D view shows the prop still.</small>
    <label>Physics<select aria-label={`Prop ${index + 1} physics`} value={physics?.mode || ''}
      onChange={(event) => event.target.value ? setPhysics({ mode: event.target.value }) : onChange({ physics: undefined })}>
      {PHYSICS_MODES.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select></label>
    {isDynamic && <div className="ss-prop-motion-grid">
      {physics.mode === 'hinged' && <label>Hinge edge<select value={physics.hingeEdge || 'far'} onChange={(event) => setPhysics({ hingeEdge: event.target.value })}>
        {HINGE_EDGES.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select></label>}
      <label>Starts in<select value={shot?.id || ''} onChange={(event) => setPhysics({ shot: event.target.value })}>
        {shots.map((item, i) => <option key={item.id || i} value={item.id || ''}>Shot {i + 1}{item.title ? ` · ${item.title}` : ''}</option>)}
      </select></label>
      <label>Starts at (seconds)<input type="number" min="0" max="60" step="0.1" value={physics.at}
        onChange={(event) => setPhysics({ at: event.target.value === '' ? 0 : Number(event.target.value) })} /></label>
      <label>Push<select value={physics.push} onChange={(event) => setPhysics({ push: event.target.value })}>
        {PUSHES.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select></label>
      {physics.push !== 'none' && <label>Falls<select value={physics.toward} onChange={(event) => setPhysics({ toward: event.target.value })}>
        {DIRECTIONS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select></label>}
    </div>}
    {isDynamic && shot && physics.at > shot.duration && <small className="hint">{shot === shots.at(-1) ? `That is after the last shot ends (${shot.duration} s), so it never falls on screen.` : `That is after this shot ends (${shot.duration} s), so it falls in a later shot.`}</small>}
    {physics?.mode === 'falls' && physics.push === 'none' && <small className="hint">With no push a stack usually just stands there. Add a push to knock it over.</small>}
    {physics?.mode === 'hinged' && <small className="hint">Stays anchored along the chosen edge and swings down under gravity. The anchored edge is highlighted in the 3D editor view.</small>}
    {prop.kind !== 'assembly' && <label>Cloth<select aria-label={`Prop ${index + 1} cloth`} value={cloth?.preset || ''}
      onChange={(event) => event.target.value ? setCloth({ preset: event.target.value }) : onChange({ cloth: undefined })}>
      {CLOTH_PRESETS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select></label>}
    {cloth && <div className="ss-prop-motion-grid">
      <label>Pinned at<select value={cloth.pin} onChange={(event) => setCloth({ pin: event.target.value })}>
        {PINS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select></label>
      <label>Wind<select value={cloth.wind} onChange={(event) => setCloth({ wind: event.target.value })}>
        {WINDS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select></label>
      <small>{prop.kind === 'glb' ? 'The model becomes cloth.' : 'Becomes a hanging sheet the size of this prop.'} It settles for 2 seconds before the first shot, so it never falls in from mid-air.{cloth.pin === 'character' ? ' The pinned part moves with the nearest character.' : ''}</small>
    </div>}
  </details>;
}

/** Captures a live 16:9 JPEG frame from the mounted shot camera on each playhead/scene change without spawning extra WebGL contexts. */
function LiveCameraMirror({ captureCamera, shot, seconds, progress, frame, planSignature }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let timer = null;
    const captureFrame = () => {
      const cap = captureCamera.current;
      if (!cap) return false;
      try {
        const b64 = cap({ shot, seconds, progress });
        if (typeof b64 === 'string' && b64.length > 0) {
          setSrc(`data:image/jpeg;base64,${b64}`);
          return true;
        }
      } catch { /* Ignore capture errors while renderer initializes. */ }
      return false;
    };
    if (!captureFrame()) {
      timer = setTimeout(captureFrame, 80);
    }
    return () => { if (timer) clearTimeout(timer); };
  }, [captureCamera, shot, seconds, progress, frame, planSignature]);
  if (src) {
    return <img className="ss-compare-live-img" src={src} alt={shot?.title ? `Live 3D camera: ${shot.title}` : 'Live 3D camera'} />;
  }
  return shot ? <ShotSketch shot={shot} big /> : null;
}
