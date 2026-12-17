import { useEffect, useId, useMemo, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import './audit-modal.css';

function formatClock(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n < 0) return '';
  const mins = Math.floor(n / 60);
  const rem = (n % 60).toFixed(1).padStart(4, '0');
  return `${mins}:${rem}`;
}

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

function handleTabListKeyDown(e, count, activeIdx, onSelect) {
  if (count <= 1) return;
  let nextIdx = -1;
  if (e.key === 'ArrowRight') nextIdx = (activeIdx + 1) % count;
  else if (e.key === 'ArrowLeft') nextIdx = (activeIdx - 1 + count) % count;
  else if (e.key === 'Home') nextIdx = 0;
  else if (e.key === 'End') nextIdx = count - 1;
  if (nextIdx < 0 || nextIdx === activeIdx) return;
  e.preventDefault();
  onSelect(nextIdx);
  const tabs = e.currentTarget.querySelectorAll('[role="tab"]');
  tabs[nextIdx]?.focus();
}

export function AuditPreviewView({
  loading = false,
  error = '',
  result = null,
  mediaUrl,
  onRerun,
  onJumpToIssue,
  onShowFolder,
  exportPrompt = '',
  onExportAnyway = null,
  signedOff = false,
  onSignOff = null,
  onOpenFile = null,
  onClose = null,
  inline = false,
  visible = true,
  filmTitle = '',
  filmPath = '',
  titleId: externalTitleId,
}) {
  const autoId = useId();
  const titleId = externalTitleId || `${autoId}-title`;
  const sheetsTabId = `${autoId}-tab-sheets`;
  const videoTabId = `${autoId}-tab-video`;

  const videoRef = useRef(null);
  const timelineStripRef = useRef(null);
  const pendingVideoTabRef = useRef(false);
  const savedTimeRef = useRef(0);
  const pendingSeekRef = useRef(null);
  const prevResultKeyRef = useRef('');
  const prevResultScopeRef = useRef('');

  const [viewMode, setViewMode] = useState('sheets');
  const viewModeRef = useRef('sheets');
  viewModeRef.current = viewMode;

  const [pageIndex, setPageIndex] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [severityFilter, setSeverityFilter] = useState('all');
  const [cacheBust, setCacheBust] = useState(() => Date.now());
  const [singleMode, setSingleMode] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [signingOff, setSigningOff] = useState(false);

  const resultKey = result
    ? [
        result.generatedAt || '',
        result.jsonFile || '',
        result.title || '',
        result.mode || '',
        result.statusPill || '',
        result.totalBeats ?? '',
        result.sheets?.length ?? 0,
        result.sheets?.[0]?.file || '',
        result.video?.file || '',
        result.video?.bytes ?? '',
        result.single ?? '',
        result.issues?.length ?? 0,
      ].join('|')
    : '';

  const resultScope = result
    ? `${result.mode || ''}|${result.title || ''}|${result.jsonFile || ''}`
    : '';

  useEffect(() => {
    if (!result || !resultKey) {
      if (prevResultKeyRef.current) {
        prevResultKeyRef.current = '';
        prevResultScopeRef.current = '';
        savedTimeRef.current = 0;
        pendingSeekRef.current = null;
        setPageIndex(0);
        setZoomed(false);
        setSeverityFilter('all');
        setCurrentTime(0);
        setViewMode('sheets');
      }
      return;
    }

    if (resultKey === prevResultKeyRef.current) return;

    const sameScope = Boolean(prevResultScopeRef.current && prevResultScopeRef.current === resultScope);
    prevResultKeyRef.current = resultKey;
    prevResultScopeRef.current = resultScope;
    savedTimeRef.current = 0;
    pendingSeekRef.current = null;

    setPageIndex(0);
    setZoomed(false);
    setSeverityFilter('all');
    setCurrentTime(0);
    setCacheBust(Date.now());

    if (pendingVideoTabRef.current && result.video?.file) {
      setViewMode('video');
    } else if (sameScope && viewModeRef.current === 'video' && result.video?.file) {
      setViewMode('video');
    } else {
      setViewMode('sheets');
    }
    pendingVideoTabRef.current = false;

    if (typeof result.single === 'boolean') {
      setSingleMode(result.single);
    } else if (Array.isArray(result.sheets)) {
      setSingleMode(result.sheets.length === 1 && (result.totalBeats || 0) > 20);
    }
  }, [result, resultKey, resultScope]);

  const sheets = useMemo(() => (Array.isArray(result?.sheets) ? result.sheets : []), [result]);
  const safePageIndex = pageIndex < sheets.length ? pageIndex : 0;
  const activeSheet = sheets[safePageIndex] || sheets[0] || null;
  const issues = useMemo(() => (Array.isArray(result?.issues) ? result.issues : []), [result]);
  const beats = useMemo(() => (Array.isArray(result?.beats) ? result.beats : []), [result]);
  const counts = result?.counts || {
    error: issues.filter((i) => i.severity === 'error').length,
    warn: issues.filter((i) => i.severity === 'warn').length,
    info: issues.filter((i) => i.severity === 'info').length,
  };

  const filteredIssues = useMemo(() => {
    if (severityFilter === 'all') return issues;
    return issues.filter((i) => i.severity === severityFilter);
  }, [issues, severityFilter]);

  const beatStartByIndex = useMemo(() => {
    const map = new Map();
    for (const b of beats) {
      if (b && b.index != null && Number.isFinite(Number(b.start))) {
        map.set(Number(b.index), Number(b.start));
      }
    }
    return map;
  }, [beats]);

  const switchViewMode = (nextMode) => {
    if (nextMode === viewMode) return;
    if (viewMode === 'video' && videoRef.current) {
      const t = Number(videoRef.current.currentTime);
      if (Number.isFinite(t) && t >= 0) savedTimeRef.current = t;
      try { videoRef.current.pause(); } catch { /* ignore */ }
    }
    setViewMode(nextMode);
  };

  useEffect(() => {
    if (visible || !videoRef.current) return;
    const t = Number(videoRef.current.currentTime);
    if (Number.isFinite(t) && t >= 0) savedTimeRef.current = t;
    try { videoRef.current.pause(); } catch { /* ignore */ }
  }, [visible]);

  const pillClass = counts.error > 0 ? 'error' : counts.warn > 0 ? 'warn' : 'pass';
  const modeLabel = result?.mode === 'cut' ? 'Cut' : 'Board';

  const withCacheBust = (filePath) => {
    if (!filePath) return '';
    const base = typeof mediaUrl === 'function' ? mediaUrl(filePath) : filePath;
    if (!base) return '';
    if (/^(data:|blob:)/i.test(base)) return base;
    return `${base}${base.includes('?') ? '&' : '?'}v=${cacheBust}`;
  };

  const sheetUrl = withCacheBust(activeSheet?.file || activeSheet?.dataUrl);
  const videoInfo = result?.video || null;
  const videoUrl = withCacheBust(videoInfo?.file);

  const sheetSizeKb = activeSheet
    ? (Number.isFinite(Number(activeSheet.sizeKb))
      ? Math.round(Number(activeSheet.sizeKb))
      : Number.isFinite(Number(activeSheet.bytes))
        ? Math.round(Number(activeSheet.bytes) / 1024)
        : Number.isFinite(Number(activeSheet.size))
          ? Math.round(Number(activeSheet.size) / 1024)
          : null)
    : null;

  const toggleSingleSheet = () => {
    const next = !singleMode;
    setSingleMode(next);
    if (result) {
      onRerun?.({ single: next });
    }
  };

  const seekVideoTo = (sec, beatIndex = null) => {
    const target = Math.max(0, Number(sec) || 0);
    savedTimeRef.current = target;
    const vid = videoRef.current;
    if (vid && vid.readyState >= 1) {
      try {
        const clamped = Number.isFinite(vid.duration) && vid.duration > 0
          ? Math.min(target, vid.duration)
          : target;
        vid.currentTime = clamped;
      } catch {
        pendingSeekRef.current = target;
      }
      pendingSeekRef.current = null;
    } else {
      pendingSeekRef.current = target;
    }
    setCurrentTime(target);
    const matchingBeat = beatIndex != null
      ? beats.find((b) => Number(b.index) === Number(beatIndex))
      : beats.find((b) => target >= Number(b.start) && target < Number(b.end));
    if (matchingBeat && timelineStripRef.current) {
      const el = timelineStripRef.current.querySelector(`[data-beat-index="${CSS.escape(String(matchingBeat.index))}"]`);
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
      el?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
    }
  };

  const handleVideoLoadedMetadata = (e) => {
    const vid = e.currentTarget;
    const desired = pendingSeekRef.current ?? (savedTimeRef.current > 0 ? savedTimeRef.current : null);
    if (desired == null) return;
    pendingSeekRef.current = null;
    const clamped = Number.isFinite(vid.duration) && vid.duration > 0
      ? Math.min(Math.max(0, desired), vid.duration)
      : Math.max(0, desired);
    try {
      vid.currentTime = clamped;
      setCurrentTime(clamped);
    } catch { /* ignore */ }
  };

  const handleSignOff = async () => {
    if (!onSignOff || signingOff) return;
    setSigningOff(true);
    try {
      await onSignOff();
    } finally {
      setSigningOff(false);
    }
  };

  const lastBeatIndex = beats.length ? beats[beats.length - 1].index : null;
  const videoSizeText = videoInfo?.bytes != null ? formatBytes(videoInfo.bytes) : '';
  const videoResText = videoInfo?.width && videoInfo?.height ? `${videoInfo.width}×${videoInfo.height}` : '';
  const videoDurationText = Number.isFinite(Number(videoInfo?.duration))
    ? `${Math.round(Number(videoInfo.duration))}s`
    : (result?.totalSeconds != null ? `${Math.round(Number(result.totalSeconds))}s` : '');

  const headingText = result?.title || filmTitle || 'Audit & Preview';

  const content = (
    <>
      <div className="audit-modal-head">
        <div className="audit-modal-title-group">
          <div className="audit-modal-title-row">
            <h2 id={titleId} title={headingText}>{headingText}</h2>
            {result && <span className="audit-mode-badge">{modeLabel}</span>}
            {result?.statusPill && (
              <span className={`audit-status-pill ${pillClass}`}>{result.statusPill}</span>
            )}
          </div>
          {(result || (inline && filmPath)) && (
            <div className="audit-stats">
              {result && (
                <>
                  <span><strong>{result.totalBeats ?? 0}</strong> beats</span>
                  <span><strong>{result.uniqueMedia ?? 0}</strong> unique</span>
                  <span><strong>{result.repeatCount ?? 0}</strong> repeats</span>
                  <span><strong>{Math.round(Number(result.totalSeconds) || 0)}s</strong></span>
                  {result.resolution && <span>{result.resolution}</span>}
                </>
              )}
              {inline && filmPath && (
                <span className="audit-film-path" title={filmPath}>
                  <LineIcon name="folder" size={12} />
                  <span>{filmPath}</span>
                </span>
              )}
            </div>
          )}
        </div>
        <div className="audit-modal-actions">
          {onRerun && (
            <>
              <button
                type="button"
                className="audit-head-btn"
                disabled={loading}
                aria-pressed={singleMode}
                onClick={toggleSingleSheet}
                title="Put all beats onto a single preview sheet instead of paginating"
              >
                Single sheet
              </button>
              <button
                type="button"
                className="audit-head-btn"
                disabled={loading}
                onClick={() => onRerun?.(result ? { single: singleMode } : { single: singleMode, video: true })}
                title={result ? 'Re-run audit and regenerate preview sheets & video' : 'Run audit and generate preview sheets & video'}
              >
                <LineIcon name="refresh" size={14} /> {result ? 'Re-run' : 'Run audit'}
              </button>
            </>
          )}
          {onShowFolder && (result || inline) && (
            <button
              type="button"
              className="audit-head-btn"
              onClick={onShowFolder}
              title={result ? 'Open the folder containing the generated audit sheets' : 'Open the film folder'}
            >
              <LineIcon name="folder" size={14} /> Show folder
            </button>
          )}
          {onClose && (
            <button
              type="button"
              className="audit-close-btn"
              autoFocus={!inline}
              aria-label="Close audit preview"
              title="Close (Esc)"
              onClick={onClose}
            >
              <LineIcon name="close" size={16} />
            </button>
          )}
        </div>
      </div>

      {!loading && !error && result && onExportAnyway && counts.error > 0 && (
        <div className="audit-export-banner" role="alert">
          <div className="audit-export-banner-text">
            <LineIcon name="alert" size={16} />
            <span>
              {exportPrompt || `${counts.error} audit error${counts.error === 1 ? '' : 's'} detected`} — Review the issues below or Export Anyway
            </span>
          </div>
          <button type="button" className="primary" onClick={onExportAnyway}>
            Export Anyway
          </button>
        </div>
      )}

      {!loading && !error && result?.mode === 'board' && onSignOff && (
        <div className="audit-signoff-bar">
          {signedOff ? (
            <>
              <span className="audit-signoff-pill"><LineIcon name="check" size={13} /> Signed off for video generation</span>
              <span className="audit-signoff-hint">Pre-render storyboard sign-off is recorded on this film.</span>
            </>
          ) : (
            <>
              <span className="audit-signoff-hint">
                {counts.error > 0
                  ? `${counts.error} error${counts.error === 1 ? '' : 's'} flagged — review issues before generating video, or sign off if intentional.`
                  : 'Review the contact sheets and video preview, then approve to unlock video generation.'}
              </span>
              <button
                type="button"
                className={counts.error === 0 ? 'primary audit-signoff-btn pass' : 'audit-signoff-btn warn'}
                disabled={signingOff}
                onClick={handleSignOff}
              >
                <LineIcon name="check" size={14} /> {signingOff ? 'Signing off…' : 'Approve & Sign Off for Video Gen'}
              </button>
            </>
          )}
        </div>
      )}

      {loading ? (
        <div className="audit-modal-state" role="status" aria-live="polite">
          <div className="audit-spinner" aria-hidden="true" />
          <p>Generating preview sheets &amp; video audit with FFmpeg (zero GPU)...</p>
        </div>
      ) : error ? (
        <div className="audit-modal-state">
          <div className="audit-error-box" role="alert">
            <strong>Could not complete audit</strong>
            <p>{error}</p>
            <div className="audit-error-actions">
              {onRerun && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => onRerun({ single: singleMode, video: true })}
                >
                  <LineIcon name="refresh" size={14} /> Retry
                </button>
              )}
              {onClose && (
                <button type="button" onClick={onClose}>Close</button>
              )}
            </div>
          </div>
        </div>
      ) : result ? (
        <div className="audit-modal-body">
          <section
            className="audit-sheet-pane"
            aria-label={viewMode === 'video' ? 'Video audit player' : 'Preview contact sheets'}
          >
            <div className="audit-sheet-bar">
              <div className="audit-sheet-bar-left">
                <div
                  className="audit-view-switch"
                  role="tablist"
                  aria-label="Audit preview mode"
                  onKeyDown={(e) => handleTabListKeyDown(
                    e,
                    2,
                    viewMode === 'video' ? 1 : 0,
                    (idx) => switchViewMode(idx === 1 ? 'video' : 'sheets'),
                  )}
                >
                  <button
                    id={sheetsTabId}
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'sheets'}
                    tabIndex={viewMode === 'sheets' ? 0 : -1}
                    className={viewMode === 'sheets' ? 'active' : ''}
                    onClick={() => switchViewMode('sheets')}
                  >
                    Contact Sheets ({sheets.length})
                  </button>
                  <button
                    id={videoTabId}
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'video'}
                    tabIndex={viewMode === 'video' ? 0 : -1}
                    className={viewMode === 'video' ? 'active' : ''}
                    onClick={() => switchViewMode('video')}
                  >
                    Video Audit ({videoInfo?.hasAudio ? 'Audio Synced' : 'Preview'})
                  </button>
                </div>

                {viewMode === 'sheets' && sheets.length > 0 && (
                  <div
                    className="audit-page-tabs"
                    role="tablist"
                    aria-label="Sheet pages"
                    onKeyDown={(e) => handleTabListKeyDown(
                      e,
                      sheets.length,
                      safePageIndex,
                      (idx) => {
                        setPageIndex(idx);
                        setZoomed(false);
                      },
                    )}
                  >
                    {sheets.map((sheet, idx) => (
                      <button
                        key={sheet.page ?? idx}
                        type="button"
                        role="tab"
                        aria-selected={idx === safePageIndex}
                        tabIndex={idx === safePageIndex ? 0 : -1}
                        className={idx === safePageIndex ? 'active' : ''}
                        onClick={() => {
                          setPageIndex(idx);
                          setZoomed(false);
                        }}
                      >
                        Page {sheet.page ?? idx + 1}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {viewMode === 'sheets' && activeSheet && (
                <div className="audit-sheet-meta">
                  {(activeSheet.width && activeSheet.height) && (
                    <span>{activeSheet.width} × {activeSheet.height}</span>
                  )}
                  {sheetSizeKb !== null && <span>{sheetSizeKb} KB</span>}
                  <button
                    type="button"
                    aria-pressed={zoomed}
                    onClick={() => setZoomed((z) => !z)}
                    title={zoomed ? 'Fit sheet to available width' : 'Zoom in to 1.5x'}
                  >
                    {zoomed ? 'Fit width (1x)' : 'Zoom 1.5x'}
                  </button>
                </div>
              )}
            </div>

            {viewMode === 'video' ? (
              videoInfo?.file && videoUrl ? (
                <div className="audit-video-pane" role="tabpanel" aria-labelledby={videoTabId}>
                  <div className="audit-video-stage">
                    <video
                      ref={videoRef}
                      controls
                      preload="metadata"
                      src={videoUrl}
                      onLoadedMetadata={handleVideoLoadedMetadata}
                      onTimeUpdate={(e) => {
                        const t = e.currentTarget.currentTime;
                        savedTimeRef.current = t;
                        setCurrentTime(t);
                      }}
                      onSeeked={(e) => {
                        const t = e.currentTarget.currentTime;
                        savedTimeRef.current = t;
                        setCurrentTime(t);
                      }}
                    />
                  </div>
                  <div className="audit-video-meta">
                    <div className="audit-video-meta-items">
                      {videoResText && <span>{videoResText}</span>}
                      {videoDurationText && <span>{videoDurationText}</span>}
                      {videoSizeText && <span>{videoSizeText}</span>}
                      <span className={`audit-video-audio-badge${videoInfo.hasAudio ? ' synced' : ''}`}>
                        {videoInfo.hasAudio
                          ? `Audio synced (${videoInfo.audioTrackCount ?? 1} ${(videoInfo.audioTrackCount ?? 1) === 1 ? 'track' : 'tracks'})`
                          : 'Silent preview'}
                      </span>
                    </div>
                    {onOpenFile && (
                      <button
                        type="button"
                        onClick={() => onOpenFile(videoInfo.file)}
                        title="Open Video Audit MP4 in default player"
                      >
                        <LineIcon name="external" size={13} /> Open MP4
                      </button>
                    )}
                  </div>
                  {beats.length > 0 && (
                    <div className="audit-beat-strip" ref={timelineStripRef} aria-label="Beat timeline">
                      {beats.map((b) => {
                        const bStart = Number(b.start) || 0;
                        const bEnd = Number(b.end) || bStart;
                        const isActive = (currentTime >= bStart && currentTime < bEnd)
                          || (b.index === lastBeatIndex && currentTime >= bStart && currentTime <= bEnd + 0.05);
                        return (
                          <button
                            key={b.id || b.index}
                            type="button"
                            data-beat-index={b.index}
                            className={`audit-beat-pill status-${b.status || 'pass'}${isActive ? ' active' : ''}`}
                            onClick={() => seekVideoTo(bStart, b.index)}
                            title={`Seek to Beat #${b.index} (${formatClock(bStart)})`}
                          >
                            <span className="audit-beat-pill-top">
                              <span>#{b.index}</span>
                              <span>{Math.round((Number(b.duration) || 0) * 10) / 10}s</span>
                            </span>
                            <span className="audit-beat-pill-label">{b.label || `Beat ${b.index}`}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="audit-modal-state" role="tabpanel" aria-labelledby={videoTabId}>
                  <p>No video audit preview has been generated yet.</p>
                  {onRerun && (
                    <button
                      type="button"
                      className="primary"
                      disabled={loading}
                      onClick={() => {
                        pendingVideoTabRef.current = true;
                        onRerun({ single: singleMode, video: true });
                      }}
                    >
                      <LineIcon name="play" size={14} /> Generate Video Audit
                    </button>
                  )}
                </div>
              )
            ) : (
              <div
                className={`audit-sheet-viewport${zoomed ? ' zoomed' : ''}`}
                role="tabpanel"
                aria-labelledby={sheetsTabId}
              >
                {sheetUrl ? (
                  <img
                    src={sheetUrl}
                    alt={`Audit preview sheet page ${activeSheet?.page ?? safePageIndex + 1}`}
                    onClick={() => setZoomed((z) => !z)}
                    title={zoomed ? 'Click to fit width' : 'Click to zoom 1.5x'}
                  />
                ) : (
                  <div className="audit-issues-empty">No preview sheet image was generated.</div>
                )}
              </div>
            )}
          </section>

          <aside className="audit-issues-pane" aria-label="Audit issues">
            <div className="audit-issue-filters" role="group" aria-label="Filter issues by severity">
              <button
                type="button"
                aria-pressed={severityFilter === 'all'}
                className={severityFilter === 'all' ? 'active' : ''}
                onClick={() => setSeverityFilter('all')}
              >
                All ({issues.length})
              </button>
              <button
                type="button"
                aria-pressed={severityFilter === 'error'}
                className={`filter-error${severityFilter === 'error' ? ' active' : ''}`}
                onClick={() => setSeverityFilter('error')}
              >
                Errors ({counts.error ?? 0})
              </button>
              <button
                type="button"
                aria-pressed={severityFilter === 'warn'}
                className={`filter-warn${severityFilter === 'warn' ? ' active' : ''}`}
                onClick={() => setSeverityFilter('warn')}
              >
                Warnings ({counts.warn ?? 0})
              </button>
              <button
                type="button"
                aria-pressed={severityFilter === 'info'}
                className={`filter-info${severityFilter === 'info' ? ' active' : ''}`}
                onClick={() => setSeverityFilter('info')}
              >
                Info ({counts.info ?? 0})
              </button>
            </div>
            <div className="audit-issues-list">
              {filteredIssues.length === 0 ? (
                <div className="audit-issues-empty">
                  {issues.length === 0
                    ? 'All checks passed — no issues found.'
                    : 'No issues match this filter.'}
                </div>
              ) : (
                filteredIssues.map((issue, idx) => {
                  const severity = issue.severity || 'info';
                  const startTime = Number.isFinite(Number(issue.start))
                    ? Number(issue.start)
                    : (issue.beatIndex != null ? beatStartByIndex.get(Number(issue.beatIndex)) : undefined);
                  const timeText = startTime != null ? formatClock(startTime) : '';
                  const beatText = issue.beatIndex != null ? `#${issue.beatIndex}` : 'Film';
                  const canSeek = viewMode === 'video' && Boolean(videoInfo?.file) && startTime != null;
                  const canJump = Boolean(onJumpToIssue && (issue.shotId || issue.itemId || issue.beatIndex != null));
                  const issueContent = (
                    <>
                      <span className="audit-issue-top">
                        <span className={`audit-issue-badge ${severity}`}>
                          {issue.badge || severity.toUpperCase()}
                        </span>
                        <span className="audit-issue-where">
                          {beatText}{timeText ? ` · ${timeText}` : ''}
                        </span>
                      </span>
                      <span className="audit-issue-msg">{issue.message}</span>
                    </>
                  );

                  if (viewMode === 'video') {
                    const interactive = canSeek || canJump;
                    return (
                      <div
                        key={issue.id || `${issue.checkId || 'issue'}-${idx}`}
                        className={`audit-issue-card severity-${severity}${interactive ? '' : ' static'}`}
                      >
                        {interactive ? (
                          <button
                            type="button"
                            className="audit-issue-main"
                            onClick={() => (canSeek ? seekVideoTo(startTime, issue.beatIndex) : onJumpToIssue?.(issue))}
                            title={canSeek ? 'Seek video to this beat' : 'Jump to this beat'}
                          >
                            {issueContent}
                          </button>
                        ) : (
                          <div className="audit-issue-main static">
                            {issueContent}
                          </div>
                        )}
                        {interactive && (
                          <div className="audit-issue-actions">
                            {canSeek && (
                              <button
                                type="button"
                                className="audit-issue-act"
                                aria-label={`Seek video to ${beatText}`}
                                onClick={() => seekVideoTo(startTime, issue.beatIndex)}
                              >
                                <LineIcon name="play" size={11} /> Seek
                              </button>
                            )}
                            {canJump && (
                              <button
                                type="button"
                                className="audit-issue-act"
                                aria-label={`Jump to ${beatText}`}
                                onClick={() => onJumpToIssue(issue)}
                              >
                                Jump
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  }

                  if (!canJump) {
                    return (
                      <div
                        key={issue.id || `${issue.checkId || 'issue'}-${idx}`}
                        className={`audit-issue-row severity-${severity} static`}
                      >
                        {issueContent}
                      </div>
                    );
                  }

                  return (
                    <button
                      key={issue.id || `${issue.checkId || 'issue'}-${idx}`}
                      type="button"
                      className={`audit-issue-row severity-${severity}`}
                      onClick={() => onJumpToIssue(issue)}
                      title="Jump to this beat"
                    >
                      {issueContent}
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      ) : (
        <div className="audit-modal-state audit-empty-state">
          <div className="audit-empty-card">
            <div className="audit-empty-icon" aria-hidden="true">
              <LineIcon name="layout" size={26} />
            </div>
            <h3>Audit &amp; Preview</h3>
            <p>
              Generate FFmpeg contact sheets and an audio-synced video preview to catch repeated clips, static holds, missing frames, and dialogue pacing issues — zero GPU.
            </p>
            {onRerun ? (
              <button
                type="button"
                className="primary audit-run-btn"
                disabled={loading}
                onClick={() => onRerun?.({ single: singleMode, video: true })}
              >
                <LineIcon name="play" size={14} /> Run Audit &amp; Preview
              </button>
            ) : (
              <p className="audit-empty-hint">Add shots on Storyboard first to run Audit &amp; Preview.</p>
            )}
          </div>
        </div>
      )}
    </>
  );

  if (inline) {
    return (
      <section className="audit-inline-panel audit-view" aria-labelledby={titleId}>
        {content}
      </section>
    );
  }

  return (
    <div className="audit-modal-inner audit-view">
      {content}
    </div>
  );
}

export default function AuditPreviewModal({
  open,
  onClose,
  titleId: externalTitleId,
  ...rest
}) {
  const autoTitleId = useId();
  const titleId = externalTitleId || autoTitleId;
  const dialogRef = useRef(null);

  const pauseEmbeddedMedia = () => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    dlg.querySelectorAll('video, audio').forEach((media) => {
      try { media.pause(); } catch { /* ignore */ }
    });
  };

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) dlg.showModal();
    } else {
      pauseEmbeddedMedia();
      if (dlg.open) dlg.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="audit-modal audit-view"
      closedby="any"
      aria-labelledby={titleId}
      onClose={() => {
        pauseEmbeddedMedia();
        if (open) onClose?.();
      }}
    >
      <AuditPreviewView
        {...rest}
        onClose={onClose}
        inline={false}
        titleId={titleId}
      />
    </dialog>
  );
}
