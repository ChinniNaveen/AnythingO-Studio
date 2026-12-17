import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { formatTimecode } from './ShotTransport.jsx';
import { fileUrl } from './media-locator.mjs';

const mediaUrl = (filePath) => fileUrl(filePath);

const basename = (filePath) => String(filePath || '').split(/[\\/]/).pop() || '';
const dirname = (filePath) => {
  const value = String(filePath || '');
  const idx = Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'));
  return idx > 0 ? value.slice(0, idx) : '';
};

function inferShotIndex(filePath) {
  const match = basename(filePath).match(/^shot-(\d+)/i);
  if (!match) return null;
  const idx = Number.parseInt(match[1], 10) - 1;
  return Number.isFinite(idx) && idx >= 0 ? idx : null;
}

function resolveTakeKind(raw) {
  if (raw?.kind === 'final' || raw?.kind === 'preview' || raw?.kind === 'depth') return raw.kind;
  const name = basename(raw?.path || raw?.video).toLowerCase();
  if (/depth/.test(name)) return 'depth';
  if (/^(?:previs|shot-\d+-motion)\./.test(name)) return 'preview';
  return 'final';
}

function formatBytes(size) {
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function resolveVideoUrl(filePath, desktop, fallbackUrl = '') {
  const raw = String(filePath || '').trim();
  if (!raw) return fallbackUrl || '';
  if (/^(?:https?:|data:|blob:|flows-media:|flows-preview:|file:)/i.test(raw)) return raw;
  return desktop?.mediaFileUrl?.(raw) || fallbackUrl || mediaUrl(raw);
}

function computeTargetTime(videoDuration, { shotSeconds, timelineSeconds, shotDuration, totalSeconds }) {
  const hasDuration = Number.isFinite(videoDuration) && videoDuration > 0;
  const isSingleShotClip = hasDuration
    && shotDuration > 0
    && videoDuration <= shotDuration * 1.5
    && totalSeconds > shotDuration * 1.05
    && videoDuration < totalSeconds * 0.95;
  const raw = isSingleShotClip ? shotSeconds : timelineSeconds;
  if (!hasDuration) return Math.max(0, raw);
  return Math.max(0, Math.min(Math.max(0, videoDuration - 0.001), raw));
}

function syncMediaElement(el, state, muted, forceSeek = false) {
  if (!el) return;
  const { playing, loop, speed, shotSeconds, timelineSeconds, shotDuration, totalSeconds, shotChanged } = state;
  if (Math.abs((el.playbackRate || 1) - speed) > 0.001) {
    try { el.playbackRate = speed; } catch { /* unsupported rate */ }
  }
  el.muted = Boolean(muted);
  el.loop = Boolean(loop);

  if (el.readyState >= 1) {
    const targetTime = computeTargetTime(el.duration, { shotSeconds, timelineSeconds, shotDuration, totalSeconds });
    const diff = Math.abs((el.currentTime || 0) - targetTime);
    if (!playing) {
      if (!el.paused) el.pause();
      if (forceSeek || diff > 0.045) {
        try { el.currentTime = targetTime; } catch { /* ignore unseekable state */ }
      }
      return;
    }
    if (forceSeek || shotChanged || diff > 0.28) {
      try { el.currentTime = targetTime; } catch { /* ignore unseekable state */ }
    }
  } else if (!playing && !el.paused) {
    el.pause();
  }

  if (playing && el.paused) {
    const p = el.play?.();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  }
}

function useSyncedVideo(src, syncState, muted) {
  const ref = useRef(null);
  const prevStateRef = useRef({ playing: false, shotIndex: syncState.activeShotIndex, src: '' });

  useEffect(() => {
    const el = ref.current;
    if (!el || !src) return;
    const prev = prevStateRef.current;
    const justStarted = syncState.playing && !prev.playing;
    const shotChanged = syncState.activeShotIndex !== prev.shotIndex;
    const srcChanged = src !== prev.src;
    syncMediaElement(
      el,
      { ...syncState, shotChanged },
      muted,
      justStarted || srcChanged,
    );
    prevStateRef.current = { playing: syncState.playing, shotIndex: syncState.activeShotIndex, src };
  }, [
    src,
    muted,
    syncState.playing,
    syncState.loop,
    syncState.speed,
    syncState.shotSeconds,
    syncState.timelineSeconds,
    syncState.shotDuration,
    syncState.totalSeconds,
    syncState.activeShotIndex,
  ]);

  const handleLoadedMetadata = useCallback((el) => {
    syncMediaElement(el, { ...syncState, shotChanged: true }, muted, true);
  }, [
    muted,
    syncState.playing,
    syncState.loop,
    syncState.speed,
    syncState.shotSeconds,
    syncState.timelineSeconds,
    syncState.shotDuration,
    syncState.totalSeconds,
  ]);

  return { ref, handleLoadedMetadata };
}

const KIND_LABELS = {
  final: 'Final',
  depth: 'Depth',
  preview: 'Preview',
};

const COMPARE_LAYOUTS = [
  ['side', 'Side-by-Side'],
  ['wipe', 'Before/After Wipe'],
  ['final', 'Final Only'],
];

/**
 * Lockstep Side-by-Side, Before/After Wipe, and Final-Only + PIP comparison stage for rendered 3D Studio takes.
 */
export default function FinalVideoCompare({
  desktop,
  plan,
  shot,
  shotIndex = 0,
  clock,
  takes = [],
  result,
  selectedTakePath = '',
  onSelectTakePath,
  starredTakes = {},
  onToggleStar,
  onRefreshTakes,
  onOpenRender,
  liveCameraNode = null,
  compact = false,
}) {
  const uid = useId();
  const activeShotIndex = Number.isInteger(shotIndex)
    ? shotIndex
    : (Number.isInteger(clock?.shotIndex) ? clock.shotIndex : 0);
  const activeShot = shot || plan?.shots?.[activeShotIndex] || null;
  const shotDuration = Number(activeShot?.duration) || Number(clock?.shotDuration) || 0;

  const [layout, setLayout] = useState(() => (compact ? 'final' : 'side'));
  const userPickedLayoutRef = useRef(false);
  const [leftDriver, setLeftDriver] = useState('live3d');
  const [wipePercent, setWipePercent] = useState(50);
  const [draggingWipe, setDraggingWipe] = useState(false);
  const [showPip, setShowPip] = useState(() => !compact);
  const userPickedPipRef = useRef(false);
  const [userMuted, setUserMuted] = useState(false);
  const [internalSelectedPath, setInternalSelectedPath] = useState('');
  const [rightMeta, setRightMeta] = useState({ path: '', width: 0, height: 0, duration: 0 });
  const [rightError, setRightError] = useState('');
  const [leftError, setLeftError] = useState('');
  const wipeStageRef = useRef(null);

  useEffect(() => {
    if (!userPickedLayoutRef.current) setLayout(compact ? 'final' : 'side');
    if (!userPickedPipRef.current) setShowPip(!compact);
  }, [compact]);

  const selectCompareLayout = (nextLayout) => {
    userPickedLayoutRef.current = true;
    setLayout(nextLayout);
  };

  const normalizedTakes = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const raw of (Array.isArray(takes) ? takes : [])) {
      if (!raw) continue;
      const filePath = String(raw.path || raw.video || '').trim();
      if (!filePath || seen.has(filePath)) continue;
      seen.add(filePath);
      const name = raw.name || basename(filePath);
      const kind = resolveTakeKind(raw);
      list.push({
        ...raw,
        path: filePath,
        name,
        label: raw.label || name,
        kind,
        folder: raw.folder || dirname(filePath),
        shotIndex: typeof raw.shotIndex === 'number' ? raw.shotIndex : inferShotIndex(filePath),
      });
    }
    return list;
  }, [takes]);

  const finalTakes = useMemo(() => normalizedTakes.filter((t) => t.kind === 'final'), [normalizedTakes]);

  const effectiveSelectedPath = selectedTakePath || internalSelectedPath;
  const selectTake = (path) => {
    setInternalSelectedPath(path);
    onSelectTakePath?.(path);
  };

  const selectedTake = useMemo(() => {
    if (effectiveSelectedPath) {
      const explicit = normalizedTakes.find((t) => t.path === effectiveSelectedPath);
      if (explicit) return explicit;
    }
    return finalTakes.find((t) => starredTakes?.[t.path]) || finalTakes[0] || null;
  }, [effectiveSelectedPath, normalizedTakes, finalTakes, starredTakes]);

  const shotTag = `shot-${String(activeShotIndex + 1).padStart(2, '0')}`;

  const previewDriverPath = useMemo(() => {
    const shotMatch = normalizedTakes.find((t) => (
      t.kind === 'preview'
      && (t.shotIndex === activeShotIndex || basename(t.path).toLowerCase().startsWith(`${shotTag}-motion`))
    ));
    if (shotMatch) return shotMatch.path;
    if (result?.shots?.[activeShotIndex]?.motionFile) return result.shots[activeShotIndex].motionFile;
    const previs = normalizedTakes.find((t) => t.kind === 'preview' && /previs\.mp4$/i.test(t.path))
      || normalizedTakes.find((t) => t.kind === 'preview');
    return previs?.path || result?.motionFile || '';
  }, [normalizedTakes, activeShotIndex, shotTag, result]);

  const depthDriverPath = useMemo(() => {
    const shotMatch = normalizedTakes.find((t) => (
      t.kind === 'depth'
      && (t.shotIndex === activeShotIndex || basename(t.path).toLowerCase().startsWith(`${shotTag}-depth`))
    ));
    if (shotMatch) return shotMatch.path;
    if (result?.shots?.[activeShotIndex]?.depthFile) return result.shots[activeShotIndex].depthFile;
    const previsDepth = normalizedTakes.find((t) => t.kind === 'depth' && /previs-depth\.mp4$/i.test(t.path))
      || normalizedTakes.find((t) => t.kind === 'depth');
    return previsDepth?.path || result?.depthFile || '';
  }, [normalizedTakes, activeShotIndex, shotTag, result]);

  const leftTake = useMemo(() => {
    if (!leftDriver.startsWith('take:')) return null;
    const targetPath = leftDriver.slice(5);
    return normalizedTakes.find((t) => t.path === targetPath) || null;
  }, [leftDriver, normalizedTakes]);

  const resolvedLeftDriver = useMemo(() => {
    if (leftDriver === 'depth' && !depthDriverPath) return previewDriverPath ? 'preview' : 'live3d';
    if (leftDriver === 'preview' && !previewDriverPath) return 'live3d';
    if (leftDriver.startsWith('take:') && !leftTake) return previewDriverPath ? 'preview' : 'live3d';
    return leftDriver;
  }, [leftDriver, depthDriverPath, previewDriverPath, leftTake]);

  const leftVideoPath = resolvedLeftDriver === 'preview'
    ? previewDriverPath
    : resolvedLeftDriver === 'depth'
      ? depthDriverPath
      : leftTake?.path || '';
  const leftSrc = leftVideoPath ? resolveVideoUrl(leftVideoPath, desktop, leftTake?.url || '') : '';
  const rightSrc = selectedTake ? resolveVideoUrl(selectedTake.path, desktop, selectedTake.url || '') : '';

  useEffect(() => { setRightError(''); }, [rightSrc]);
  useEffect(() => { setLeftError(''); }, [leftSrc]);

  const fps = Number(clock?.fps) || Number(plan?.fps) || 24;
  const speed = Number(clock?.speed ?? clock?.rate ?? 1) || 1;
  const autoMuted = speed <= 0.51;
  const effectiveMuted = autoMuted ? true : userMuted;
  const shotSeconds = Number(clock?.shotSeconds ?? clock?.seconds ?? 0) || 0;
  const totalSeconds = Number(clock?.totalSeconds ?? clock?.duration ?? shotDuration) || 0;
  const timelineSeconds = Number(
    clock?.timelineSeconds
    ?? (clock?.shotSeconds != null ? clock?.seconds : (clock?.frame != null ? clock.frame / fps : shotSeconds))
  ) || 0;

  const syncState = {
    playing: Boolean(clock?.playing),
    loop: Boolean(clock?.loop),
    speed,
    shotSeconds,
    timelineSeconds,
    shotDuration,
    totalSeconds,
    activeShotIndex,
  };

  const rightVideo = useSyncedVideo(rightSrc, syncState, effectiveMuted);
  const leftVideo = useSyncedVideo(leftSrc, syncState, true);

  const leftLabel = resolvedLeftDriver === 'live3d'
    ? 'Live 3D Camera'
    : resolvedLeftDriver === 'preview'
      ? 'Three.js Preview'
      : resolvedLeftDriver === 'depth'
        ? 'Z-Depth Pass'
        : (leftTake?.label || 'Compare Take');

  const metaParts = useMemo(() => {
    if (!selectedTake) return [];
    const activeMeta = rightMeta.path === selectedTake.path ? rightMeta : null;
    const width = activeMeta?.width || selectedTake.meta?.width || 0;
    const height = activeMeta?.height || selectedTake.meta?.height || 0;
    const dur = (activeMeta?.duration > 0 ? activeMeta.duration : 0)
      || Number(selectedTake.meta?.seconds || selectedTake.seconds || 0);
    const takeFps = Number(selectedTake.meta?.fps || plan?.fps || 24);
    const parts = [];
    if (width && height) parts.push(`${width}×${height}`);
    if (takeFps) parts.push(`${takeFps} fps`);
    if (dur > 0) parts.push(formatTimecode(dur));
    parts.push(KIND_LABELS[selectedTake.kind] || 'Final');
    return parts;
  }, [selectedTake, rightMeta, plan?.fps]);

  const showInFolder = (take) => {
    if (!take?.path) return;
    if (desktop?.showItemInFolder) Promise.resolve(desktop.showItemInFolder(take.path)).catch(() => {});
    else if (desktop?.showFolder) Promise.resolve(desktop.showFolder(take.path)).catch(() => {});
  };

  const updateWipeFromClientX = (clientX) => {
    const box = wipeStageRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const pct = ((clientX - box.left) / box.width) * 100;
    setWipePercent(Math.max(0, Math.min(100, Math.round(pct * 10) / 10)));
  };

  const renderLeftContent = (inPip = false) => {
    if (resolvedLeftDriver === 'live3d') {
      if (liveCameraNode) {
        return <div className="ss-compare-live-camera">{liveCameraNode}</div>;
      }
      return (
        <div className="ss-compare-live3d-placeholder">
          <LineIcon name="video" size={inPip ? 18 : 26} />
          <strong>Live 3D Camera</strong>
          {!inPip && <p className="hint">Switch to 3D View to drive live camera preview, or pick Three.js Preview / Z-Depth Pass above.</p>}
          {previewDriverPath && (
            <button type="button" onClick={() => setLeftDriver('preview')}>Use Three.js Preview</button>
          )}
        </div>
      );
    }
    return (
      <>
        <video
          ref={leftVideo.ref}
          src={leftSrc}
          className="ss-compare-video"
          playsInline
          preload="auto"
          muted
          loop={Boolean(clock?.loop)}
          aria-label={`Before comparison: ${leftLabel}`}
          onLoadedMetadata={(e) => { setLeftError(''); leftVideo.handleLoadedMetadata(e.currentTarget); }}
          onError={() => setLeftError(`Could not load ${leftLabel}.`)}
        />
        {leftError && (
          <div className="ss-compare-video-error" role="status">
            <span>{leftError}</span>
          </div>
        )}
      </>
    );
  };

  const renderRightContent = () => {
    if (!selectedTake) {
      return (
        <div className="ss-compare-empty">
          <LineIcon name="film" size={28} />
          <strong>No final video takes yet</strong>
          <p className="hint">Generate a Local H3 or Online take in Render, then inspect it side by side here.</p>
          <div className="ss-row">
            <button type="button" className="primary" onClick={() => onOpenRender?.()}>Open Render tab</button>
            <button type="button" onClick={() => onRefreshTakes?.()}><LineIcon name="refresh" size={14} />Refresh takes</button>
          </div>
        </div>
      );
    }
    return (
      <>
        <video
          ref={rightVideo.ref}
          src={rightSrc}
          className="ss-compare-video"
          playsInline
          preload="auto"
          muted={effectiveMuted}
          loop={Boolean(clock?.loop)}
          aria-label={`Final take: ${selectedTake.label || selectedTake.name}`}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            setRightMeta({
              path: selectedTake.path,
              width: el.videoWidth || 0,
              height: el.videoHeight || 0,
              duration: Number.isFinite(el.duration) ? el.duration : 0,
            });
            setRightError('');
            rightVideo.handleLoadedMetadata(el);
          }}
          onError={() => setRightError('Could not load final video preview.')}
        />
        {metaParts.length > 0 && (
          <div className="ss-compare-meta-pill" aria-label="Final video metadata">
            {metaParts.join(' · ')}
          </div>
        )}
        {autoMuted && (
          <div className="ss-compare-mute-badge" role="status">
            <LineIcon name="muted" size={12} />
            <span>Muted at {speed === 0.5 ? '0.5×' : `${speed}×`}</span>
          </div>
        )}
        {rightError && (
          <div className="ss-compare-video-error" role="status">
            <span>{rightError}</span>
            {desktop?.openFile && (
              <button type="button" onClick={() => desktop.openFile(selectedTake.path)}>Open externally</button>
            )}
          </div>
        )}
      </>
    );
  };

  return (
    <section
      className={`ss-compare${compact ? ' is-compact' : ''}`}
      aria-label="Final video compare"
      style={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}
    >
      <div className="ss-compare-toolbar">
        <div className="ss-row ss-compare-layouts" role="group" aria-label="Compare layout">
          {COMPARE_LAYOUTS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={layout === id}
              onClick={() => selectCompareLayout(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {!(compact && layout === 'final' && !showPip) && (
          <label className="ss-compare-driver-label" htmlFor={`${uid}-left-driver`}>
            <span>Left driver</span>
            <select
              id={`${uid}-left-driver`}
              aria-label="Left driver"
              value={resolvedLeftDriver}
              onChange={(e) => setLeftDriver(e.target.value)}
            >
              <option value="live3d">Live 3D Camera</option>
              <option value="preview" disabled={!previewDriverPath}>
                {previewDriverPath ? 'Three.js Preview' : 'Three.js Preview (render first)'}
              </option>
              {depthDriverPath && <option value="depth">Z-Depth Pass</option>}
              {normalizedTakes.length > 0 && (
                <optgroup label="Compare Take A vs Take B">
                  {normalizedTakes.map((take) => (
                    <option key={take.path} value={`take:${take.path}`}>
                      {take.label || take.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        )}

        {layout === 'final' && (
          <button
            type="button"
            className="ss-compare-pip-toggle"
            aria-pressed={showPip}
            onClick={() => {
              userPickedPipRef.current = true;
              setShowPip((v) => !v);
            }}
          >
            {showPip ? 'Hide PIP' : 'Show PIP'}
          </button>
        )}

        {layout === 'wipe' && (
          <label className="ss-compare-wipe-control" htmlFor={`${uid}-wipe-range`}>
            <span>Wipe</span>
            <input
              id={`${uid}-wipe-range`}
              className="ss-compare-wipe-range"
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(wipePercent)}
              aria-label="Before and after wipe position"
              onChange={(e) => setWipePercent(Number(e.target.value))}
            />
            <span className="ss-range-val">{Math.round(wipePercent)}%</span>
          </label>
        )}

        <div className="ss-row ss-compare-actions">
          {selectedTake && (
            <button
              type="button"
              className="ss-icon"
              disabled={autoMuted}
              aria-pressed={effectiveMuted}
              aria-label={autoMuted ? 'Muted automatically at slow motion' : effectiveMuted ? 'Unmute final video' : 'Mute final video'}
              title={autoMuted ? `Muted at ${speed === 0.5 ? '0.5×' : `${speed}×`}` : effectiveMuted ? 'Unmute' : 'Mute'}
              onClick={() => setUserMuted((v) => !v)}
            >
              <LineIcon name={effectiveMuted ? 'muted' : 'speaker'} size={14} />
            </button>
          )}
          {onRefreshTakes && (
            <button
              type="button"
              className="ss-icon"
              aria-label="Refresh takes"
              title="Refresh takes"
              onClick={() => onRefreshTakes()}
            >
              <LineIcon name="refresh" size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="ss-compare-body" style={{ display: 'flex', flexDirection: compact ? 'column' : undefined, flex: 1, minHeight: 0 }}>
        <div className="ss-compare-stage" style={{ flex: 1, minWidth: 0, minHeight: 0, position: 'relative' }}>
          {layout === 'side' && (
            <div
              className="ss-compare-side"
              style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 8, height: '100%', minHeight: 0 }}
            >
              <div className="ss-compare-pane ss-compare-pane-left" style={{ position: 'relative', minWidth: 0, minHeight: 0 }}>
                <span className="ss-compare-pane-label">{leftLabel}</span>
                {renderLeftContent(false)}
              </div>
              <div className="ss-compare-pane ss-compare-pane-right" style={{ position: 'relative', minWidth: 0, minHeight: 0 }}>
                <span className="ss-compare-pane-label">{selectedTake ? (selectedTake.label || selectedTake.name) : 'Final Real Video'}</span>
                {renderRightContent()}
              </div>
            </div>
          )}

          {layout === 'wipe' && (
            <div
              ref={wipeStageRef}
              className="ss-compare-wipe"
              style={{ position: 'relative', width: '100%', height: '100%', minHeight: 0, overflow: 'hidden' }}
            >
              <div className="ss-compare-pane ss-compare-pane-right" style={{ position: 'absolute', inset: 0 }}>
                <span className="ss-compare-pane-label ss-compare-label-after">After · {selectedTake ? (selectedTake.label || selectedTake.name) : 'Final'}</span>
                {renderRightContent()}
              </div>
              <div
                className="ss-compare-pane ss-compare-pane-left ss-compare-wipe-before"
                style={{
                  position: 'absolute',
                  inset: 0,
                  clipPath: `inset(0 ${Math.max(0, 100 - wipePercent)}% 0 0)`,
                  pointerEvents: 'none',
                }}
              >
                <span className="ss-compare-pane-label ss-compare-label-before">Before · {leftLabel}</span>
                {renderLeftContent(false)}
              </div>
              <div
                className={`ss-compare-wipe-divider${draggingWipe ? ' is-dragging' : ''}`}
                role="separator"
                tabIndex={0}
                aria-orientation="vertical"
                aria-label="Wipe divider"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(wipePercent)}
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${wipePercent}%`,
                  transform: 'translateX(-50%)',
                  zIndex: 5,
                  cursor: 'ew-resize',
                }}
                onKeyDown={(e) => {
                  const step = e.shiftKey ? 10 : 2;
                  if (e.key === 'ArrowLeft') { e.preventDefault(); setWipePercent((v) => Math.max(0, v - step)); }
                  else if (e.key === 'ArrowRight') { e.preventDefault(); setWipePercent((v) => Math.min(100, v + step)); }
                  else if (e.key === 'Home') { e.preventDefault(); setWipePercent(0); }
                  else if (e.key === 'End') { e.preventDefault(); setWipePercent(100); }
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 && e.pointerType === 'mouse') return;
                  e.preventDefault();
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                  setDraggingWipe(true);
                  updateWipeFromClientX(e.clientX);
                }}
                onPointerMove={(e) => {
                  if (!draggingWipe) return;
                  updateWipeFromClientX(e.clientX);
                }}
                onPointerUp={(e) => {
                  if (!draggingWipe) return;
                  e.currentTarget.releasePointerCapture?.(e.pointerId);
                  setDraggingWipe(false);
                }}
                onPointerCancel={() => setDraggingWipe(false)}
              >
                <span className="ss-compare-wipe-handle" aria-hidden="true">↔</span>
              </div>
            </div>
          )}

          {layout === 'final' && (
            <div className="ss-compare-final-only" style={{ position: 'relative', width: '100%', height: '100%', minHeight: 0 }}>
              <div className="ss-compare-pane ss-compare-pane-right" style={{ position: 'relative', width: '100%', height: '100%', minHeight: 0 }}>
                <span className="ss-compare-pane-label">{selectedTake ? (selectedTake.label || selectedTake.name) : 'Final Real Video'}</span>
                {renderRightContent()}
              </div>
              {showPip && (
                <div
                  className="ss-compare-pip"
                  aria-label="Left driver picture-in-picture"
                  style={{ position: 'absolute', right: 12, bottom: 12, width: 224, height: 126, zIndex: 4, overflow: 'hidden' }}
                >
                  <span className="ss-compare-pip-label">{leftLabel}</span>
                  {renderLeftContent(true)}
                </div>
              )}
            </div>
          )}
        </div>

        {compact ? (
          <div className="ss-compare-takes ss-compare-takes-strip" aria-label="Rendered takes" style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none', overflowX: 'auto' }}>
            <strong className="ss-compare-takes-strip-title">Takes ({normalizedTakes.length})</strong>
            {normalizedTakes.length === 0 ? (
              <span className="hint">No rendered takes yet.</span>
            ) : (
              <div className="ss-compare-takes-chips" role="list" style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0, overflowX: 'auto' }}>
                {normalizedTakes.map((take) => {
                  const isSelected = selectedTake?.path === take.path;
                  const isStarred = Boolean(starredTakes?.[take.path]);
                  const badgeText = KIND_LABELS[take.kind] || 'Final';
                  const titleText = take.label || take.name;
                  return (
                    <div
                      key={take.path}
                      role="listitem"
                      className={`ss-compare-take-chip${isSelected ? ' is-selected' : ''}${isStarred ? ' is-starred' : ''}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flex: '0 0 auto' }}
                    >
                      <button
                        type="button"
                        className="ss-compare-take-chip-select"
                        aria-current={isSelected ? 'true' : undefined}
                        title={take.path}
                        onClick={() => selectTake(take.path)}
                      >
                        <span className={`ss-compare-take-badge is-${take.kind}`}>{badgeText}</span>
                        <span className="ss-compare-take-chip-name">{titleText}</span>
                      </button>
                      <button
                        type="button"
                        className={`ss-icon ss-compare-star${isStarred ? ' is-starred' : ''}`}
                        aria-pressed={isStarred}
                        aria-label={isStarred ? `Unstar ${titleText}` : `Star ${titleText}`}
                        title={isStarred ? 'Unmark winning take' : 'Star winning take'}
                        onClick={() => onToggleStar?.(take.path)}
                      >
                        <LineIcon name="star" size={12} />
                      </button>
                      <button
                        type="button"
                        className="ss-icon"
                        aria-label={`Open ${titleText} externally`}
                        title="Open externally"
                        onClick={() => desktop?.openFile?.(take.path)}
                      >
                        <LineIcon name="external" size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            {onRefreshTakes && (
              <button
                type="button"
                className="ss-icon"
                aria-label="Refresh takes list"
                title="Refresh takes"
                onClick={() => onRefreshTakes()}
              >
                <LineIcon name="refresh" size={12} />
              </button>
            )}
          </div>
        ) : (
          <aside className="ss-compare-takes" aria-label="Rendered takes">
            <div className="ss-compare-takes-head">
              <strong>Takes ({normalizedTakes.length})</strong>
              {onRefreshTakes && (
                <button type="button" className="ss-icon" aria-label="Refresh takes list" title="Refresh takes" onClick={() => onRefreshTakes()}>
                  <LineIcon name="refresh" size={13} />
                </button>
              )}
            </div>
            {normalizedTakes.length === 0 ? (
              <p className="hint">No rendered takes or previews found yet for this scene.</p>
            ) : (
              <ul className="ss-compare-takes-list">
                {normalizedTakes.map((take) => {
                  const isSelected = selectedTake?.path === take.path;
                  const isStarred = Boolean(starredTakes?.[take.path]);
                  const isLeftActive = resolvedLeftDriver === `take:${take.path}`;
                  const sizeText = formatBytes(take.size);
                  const badgeText = KIND_LABELS[take.kind] || 'Final';
                  return (
                    <li
                      key={take.path}
                      className={`ss-compare-take-card${isSelected ? ' is-selected' : ''}${isStarred ? ' is-starred' : ''}`}
                    >
                      <button
                        type="button"
                        className="ss-compare-take-select"
                        aria-current={isSelected ? 'true' : undefined}
                        onClick={() => selectTake(take.path)}
                      >
                        <span className={`ss-compare-take-thumb is-${take.kind}`} aria-hidden="true">
                          {take.thumbUrl
                            ? <img src={take.thumbUrl} alt="" />
                            : <LineIcon name={take.kind === 'depth' ? 'cube' : take.kind === 'preview' ? 'video' : 'film'} size={15} />}
                        </span>
                        <span className="ss-compare-take-info">
                          <strong title={take.path}>{take.label || take.name}</strong>
                          <small>
                            <span className={`ss-compare-take-badge is-${take.kind}`}>{badgeText}</span>
                            {take.shotIndex != null ? ` · Shot ${take.shotIndex + 1}` : ''}
                            {sizeText ? ` · ${sizeText}` : ''}
                          </small>
                        </span>
                      </button>
                      <div className="ss-compare-take-actions">
                        <button
                          type="button"
                          className={`ss-icon ss-compare-star${isStarred ? ' is-starred' : ''}`}
                          aria-pressed={isStarred}
                          aria-label={isStarred ? `Unstar ${take.label || take.name}` : `Star ${take.label || take.name}`}
                          title={isStarred ? 'Unmark winning take' : 'Star winning take'}
                          onClick={() => onToggleStar?.(take.path)}
                        >
                          <LineIcon name="star" size={13} />
                        </button>
                        <button
                          type="button"
                          className={`ss-compare-left-btn${isLeftActive ? ' is-active' : ''}`}
                          aria-pressed={isLeftActive}
                          title="Compare this take in the Left pane"
                          onClick={() => {
                            setLeftDriver(`take:${take.path}`);
                            if (layout === 'final') {
                              userPickedPipRef.current = true;
                              setShowPip(true);
                            }
                          }}
                        >
                          Left
                        </button>
                        <button
                          type="button"
                          className="ss-icon"
                          aria-label={`Show ${take.label || take.name} in folder`}
                          title="Show in folder"
                          onClick={() => showInFolder(take)}
                        >
                          <LineIcon name="folder" size={13} />
                        </button>
                        <button
                          type="button"
                          className="ss-icon"
                          aria-label={`Open ${take.label || take.name} externally`}
                          title="Open externally"
                          onClick={() => desktop?.openFile?.(take.path)}
                        >
                          <LineIcon name="external" size={13} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
