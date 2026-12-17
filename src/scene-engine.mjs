// Headless Three.js scene lifecycle, dirty-flagging, model diffing, and zero-copy binary export engine (Wave 2/3).
// Pure ESM with zero React/DOM module-load requirements so Node tests can verify every helper directly.

/**
 * Create and configure the main viewport and shot-preview WebGLRenderers with ACESFilmic tone mapping
 * and dirty-flagged soft shadows (shadowMap.autoUpdate = false).
 */
export function createRendererPair(THREE, { mainContainer, previewContainer = null, pixelRatio = 1 } = {}) {
  const ratio = Math.min(Number(pixelRatio) || 1, 2);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(ratio);
  renderer.setSize(mainContainer?.clientWidth || 640, mainContainer?.clientHeight || 440);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  mainContainer?.appendChild?.(renderer.domElement);

  const preview = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  preview.setPixelRatio(ratio);
  preview.setSize(320, 180);
  preview.toneMapping = THREE.ACESFilmicToneMapping;
  preview.toneMappingExposure = 1.06;
  preview.shadowMap.enabled = true;
  preview.shadowMap.type = THREE.PCFSoftShadowMap;
  preview.shadowMap.autoUpdate = false;
  previewContainer?.appendChild?.(preview.domElement);

  return { renderer, preview };
}

/** Mutable dirty-tracking state for skipping redundant render passes and scene traversals. */
export function createSceneDirtyState() {
  return {
    geometryVersion: 0,
    styleKey: '',
    focusKey: '',
    previewKey: '',
    previewRenders: 0,
    previewSkips: 0,
    styleApplies: 0,
    styleSkips: 0,
    focusRecomputes: 0,
    focusSkips: 0,
  };
}

export function bumpGeometryVersion(state) {
  if (!state) return 0;
  state.geometryVersion += 1;
  state.styleKey = '';
  state.focusKey = '';
  state.previewKey = '';
  return state.geometryVersion;
}

export function computeRenderStyleKey({ styleId = '', displayMode = 'materials', geometryVersion = 0 } = {}) {
  return `${styleId}|${displayMode}|${geometryVersion}`;
}

export function shouldApplyRenderStyle(state, nextKey) {
  if (!state) return true;
  if (state.styleKey === nextKey) {
    state.styleSkips += 1;
    return false;
  }
  state.styleKey = nextKey;
  state.styleApplies += 1;
  return true;
}

export function computeFocusBoundsKey({
  rootId = '',
  clean = false,
  position = null,
  rotation = null,
  scale = null,
  geometryVersion = 0,
} = {}) {
  if (!rootId || clean) return `none|${clean ? 1 : 0}`;
  const fmt = (v) => (Array.isArray(v) ? v.map((n) => Math.round((Number(n) || 0) * 1000)).join(',') : '');
  return `${rootId}|${geometryVersion}|${fmt(position)}|${fmt(rotation)}|${fmt(scale)}`;
}

export function shouldRecomputeFocusBounds(state, nextKey) {
  if (!state) return true;
  if (state.focusKey === nextKey) {
    state.focusSkips += 1;
    return false;
  }
  state.focusKey = nextKey;
  state.focusRecomputes += 1;
  return true;
}

export function computePreviewRenderKey({
  lighting = '',
  renderStyle = '',
  displayMode = 'materials',
  stageKey = '',
  weatherKey = '',
  crowdKey = '',
  shotCameraPose = null,
  propTransformKey = '',
  actorTransformKey = '',
  previewWidth = 0,
  previewHeight = 0,
  geometryVersion = 0,
} = {}) {
  const cam = shotCameraPose
    ? `${shotCameraPose.position?.join(',') || ''}|${shotCameraPose.target?.join(',') || ''}|${shotCameraPose.fov ?? ''}|${shotCameraPose.roll ?? 0}`
    : '';
  return [
    geometryVersion,
    lighting,
    renderStyle,
    displayMode,
    stageKey,
    weatherKey,
    crowdKey,
    cam,
    propTransformKey,
    actorTransformKey,
    previewWidth,
    previewHeight,
  ].join('#');
}

/**
 * Decide whether the secondary shot-camera preview renderer needs to draw this frame.
 * During Free Orbit, when only the editor orbit camera moved and the scene + shotCamera are unchanged,
 * returns false to avoid doubling GPU work on every orbit frame.
 */
export function shouldRenderShotPreview(state, nextKey, {
  captureFrame = false,
  at = null,
  cameraMode = 'orbit',
  previewShadowsDirty = false,
  hasPreviewHost = true,
} = {}) {
  if (captureFrame === true || Boolean(at)) {
    if (state) {
      state.previewKey = '';
      state.previewRenders += 1;
    }
    return true;
  }
  if (!hasPreviewHost) return false;
  if (!state) return true;
  if (previewShadowsDirty || state.previewKey !== nextKey) {
    state.previewKey = nextKey;
    state.previewRenders += 1;
    return true;
  }
  // Free orbit (or stage view with identical scene/camera): skip redundant preview pass.
  if (cameraMode === 'orbit' || state.previewKey === nextKey) {
    state.previewSkips += 1;
    return false;
  }
  state.previewKey = nextKey;
  state.previewRenders += 1;
  return true;
}

/**
 * Diff two descriptor signature arrays so Three.js scene objects can be updated incrementally
 * without tearing down WebGL contexts or reloading unchanged GLB models.
 */
export function diffDescriptorList(prevSigs = [], nextSigs = []) {
  const prevBuckets = new Map();
  for (let i = 0; i < prevSigs.length; i += 1) {
    const sig = prevSigs[i];
    if (!prevBuckets.has(sig)) prevBuckets.set(sig, []);
    prevBuckets.get(sig).push(i);
  }
  const usedPrev = new Set();
  const plan = nextSigs.map((sig, nextIndex) => {
    const bucket = prevBuckets.get(sig);
    if (bucket && bucket.length) {
      const prevIndex = bucket.shift();
      usedPrev.add(prevIndex);
      return { action: 'reuse', prevIndex, nextIndex, sig };
    }
    return { action: 'create', prevIndex: -1, nextIndex, sig };
  });
  const removed = [];
  for (let i = 0; i < prevSigs.length; i += 1) {
    if (!usedPrev.has(i)) removed.push(i);
  }
  const changed = removed.length > 0
    || plan.some((p) => p.action === 'create' || p.prevIndex !== p.nextIndex);
  return { plan, removed, changed };
}

/**
 * Zero-copy WebGL RGBA pixel readback into a reusable Uint8Array(width * height * 4).
 * Rows are bottom-up (native OpenGL order); pair with FFmpeg vflip: true to avoid JS row-flipping.
 */
export function readWebGLRgbaFrame(renderer, width, height, targetBuffer = null) {
  const w = Math.max(1, Math.round(Number(width) || renderer?.domElement?.width || 0));
  const h = Math.max(1, Math.round(Number(height) || renderer?.domElement?.height || 0));
  const byteLength = w * h * 4;
  const bytes = (targetBuffer instanceof Uint8Array && targetBuffer.byteLength === byteLength)
    ? targetBuffer
    : new Uint8Array(byteLength);
  const gl = renderer?.getContext?.();
  if (!gl) throw new Error('WebGL context unavailable for RGBA frame capture.');
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  return { bytes, width: w, height: h, format: 'rgba' };
}

export function getStudio3dBridge(desktop = null) {
  if (desktop?.studio3dExportStart) return desktop;
  if (typeof window !== 'undefined') {
    if (window.desktop?.studio3dExportStart) return window.desktop;
    if (window.flows?.studio3dExportStart) return window.flows;
  }
  return desktop || (typeof window !== 'undefined' ? (window.desktop || window.flows || null) : null);
}

export function supportsBinaryStudio3dExport(bridge) {
  return Boolean(
    bridge &&
    typeof bridge.studio3dExportStart === 'function' &&
    typeof bridge.studio3dExportFrame === 'function' &&
    typeof bridge.studio3dExportFinish === 'function',
  );
}

/**
 * Stream raw RGBA Uint8Array frames over Electron binary IPC straight to FFmpeg stdin
 * (0 temp PNG writes, 0 toDataURL/base64 overhead). Falls back/aborts cleanly on cancellation.
 */
export async function exportStudio3dBinary({
  bridge,
  captureApi,
  snapshot,
  timeline,
  outPath,
  width = 1280,
  height = 720,
  fps = 24,
  codec = 'libx264',
  mode = 'rgba',
  crf = 18,
  preset = 'medium',
  onProgress = null,
  shouldAbort = null,
}) {
  if (!supportsBinaryStudio3dExport(bridge)) {
    throw new Error('Binary 3D export IPC is unavailable.');
  }
  if (!captureApi?.beginRenderSession || typeof captureApi.captureRgbaFrame !== 'function') {
    throw new Error('3D viewport RGBA frame capture API is unavailable.');
  }
  const shots = Array.isArray(timeline?.shots) ? timeline.shots : [];
  const totalFrames = shots.reduce((sum, s) => sum + (Number(s.frameCount) || 0), 0);
  if (!totalFrames) throw new Error('Scene has no frames to export.');

  const started = await bridge.studio3dExportStart({
    outPath,
    width,
    height,
    fps,
    codec,
    mode,
    crf,
    preset,
    vflip: mode === 'rgba',
  });
  const sessionId = started?.sessionId;
  if (!sessionId) throw new Error('Binary 3D export session did not return a sessionId.');

  let sessionStarted = false;
  let frameIndex = 0;
  try {
    captureApi.beginRenderSession(width, height, { includeDepth: false });
    sessionStarted = true;
    for (const shotMeta of shots) {
      const shotObj = snapshot?.shots?.[shotMeta.index] || shotMeta;
      const count = Math.max(1, Number(shotMeta.frameCount) || 1);
      for (let frameOffset = 0; frameOffset < count; frameOffset += 1) {
        if (shouldAbort?.()) throw new Error('Render stopped.');
        const progress = count > 1 ? frameOffset / (count - 1) : 0;
        const seconds = progress * (Number(shotMeta.duration) || 1);
        const frame = captureApi.captureRgbaFrame({
          shot: shotObj,
          shotIndex: shotMeta.index,
          seconds,
          progress,
        });
        await bridge.studio3dExportFrame({
          sessionId,
          frameIndex,
          bytes: frame.bytes,
          format: frame.format || mode,
        });
        frameIndex += 1;
        onProgress?.({
          shotIndex: shotMeta.index,
          shotCount: shots.length,
          frameIndex,
          totalFrames,
        });
        if (frameIndex % 8 === 0) await new Promise((r) => setTimeout(r, 0));
      }
    }
    return await bridge.studio3dExportFinish({ sessionId });
  } catch (err) {
    try { await bridge.studio3dExportAbort?.({ sessionId }); } catch { /* ignore abort error */ }
    throw err;
  } finally {
    if (sessionStarted) {
      try { captureApi.endRenderSession?.(); } catch { /* ignore */ }
    }
  }
}
