// Pre-render Animatic Player & Client Review Reel Modal (Track 4A).
// Powered by ./animatic.mjs and ./cut-model.mjs; uses Studio theme CSS tokens so all 5 themes x Dark/Light match.
import { useEffect, useMemo, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { plainError } from './plain-error.mjs';
import { buildAnimaticTimeline, animaticSegmentAt, formatTimecode } from './animatic.mjs';
import { fitAt } from './cut-model.mjs';

const REVIEW_MARK_MAP = { approve: 'OK', needs_change: 'TODO', remake: 'REDO' };
const REVIEW_LABEL_MAP = { approve: 'Approved', needs_change: 'Needs change', remake: 'Re-make' };

const SELECT_STYLE = {
  backgroundColor: 'var(--st-raised, var(--panel, #1a1d26))',
  color: 'var(--st-text, var(--ink, #f0f2f6))',
  border: '1px solid var(--st-line-strong, var(--line, rgb(255 255 255 / 0.16)))',
  borderRadius: 8,
  padding: '6px 28px 6px 10px',
  fontSize: 13,
};

function resolveMediaSrc(rawPath, mediaUrl, desktop) {
  const path = String(rawPath || '').trim();
  if (!path) return '';
  if (/^(data:|blob:|file:|studio-media:)/i.test(path)) return path;
  if (typeof mediaUrl === 'function') return mediaUrl(path) || '';
  if (typeof desktop?.filmFileUrl === 'function') return desktop.filmFileUrl(path) || '';
  return path;
}

function parseClientReviewLocal(raw, film) {
  const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!obj || typeof obj !== 'object' || obj.version !== 1 || !Array.isArray(obj.shots)) {
    throw new Error('This file is not a valid Studio client review (.review.json).');
  }
  const byId = new Map();
  const byNum = new Map();
  for (const shot of Array.isArray(film?.shots) ? film.shots : []) {
    if (shot?.id) byId.set(String(shot.id), shot);
    if (shot?.number) byNum.set(String(shot.number), shot);
  }
  const entries = [];
  const unmatched = [];
  for (const entry of obj.shots) {
    const status = String(entry?.status || '').toLowerCase();
    const note = String(entry?.note || '').trim();
    if (!status && !note) continue;
    const shot = (entry?.shotId && byId.get(String(entry.shotId))) || (entry?.shotNumber && byNum.get(String(entry.shotNumber))) || null;
    if (!shot) {
      unmatched.push(entry);
      continue;
    }
    entries.push({
      shotId: String(shot.id || shot.number),
      shotNumber: String(shot.number || ''),
      title: String(shot.title || 'Untitled shot'),
      currentMark: String(shot.mark || ''),
      nextMark: REVIEW_MARK_MAP[status] || String(shot.mark || ''),
      status,
      note,
    });
  }
  return {
    review: obj,
    reviewer: String(obj.reviewer || 'Reviewer'),
    entries,
    unmatched,
  };
}

export default function AnimaticPlayerModal({
  open,
  onClose,
  film,
  desktop,
  mediaUrl,
  initialScene = '',
  onExportReviewReel,
  onImportReviewJson,
  onApplyFeedback,
}) {
  const [sceneFilter, setSceneFilter] = useState(initialScene);
  const [kenBurns, setKenBurns] = useState(true);
  const [showCaptions, setShowCaptions] = useState(true);
  const [muted, setMuted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState(null);
  const [reviewDiff, setReviewDiff] = useState(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [appendNotes, setAppendNotes] = useState(true);

  const videoRef = useRef(null);
  const audioRef = useRef(null);
  const fileInputRef = useRef(null);
  const rafRef = useRef(0);
  const lastFrameTsRef = useRef(0);

  const sceneOptions = useMemo(() => {
    const scenes = Array.isArray(film?.scenes) ? film.scenes : [];
    return scenes.map((s, idx) => ({
      id: String(s?.scene ?? s?.id ?? idx + 1),
      title: String(s?.title || `Scene ${s?.scene ?? idx + 1}`),
    }));
  }, [film]);

  const timeline = useMemo(
    () => buildAnimaticTimeline(film || {}, { scene: sceneFilter, kenBurns }),
    [film, sceneFilter, kenBurns],
  );

  const active = useMemo(
    () => animaticSegmentAt(timeline, currentTime),
    [timeline, currentTime],
  );

  const wholeFilmShotCount = useMemo(
    () => (Array.isArray(film?.shots) ? film.shots.filter((s) => s && String(s.mark || '').toUpperCase() !== 'CUT').length : 0),
    [film],
  );

  // Reset playback state whenever modal opens or scene filter changes.
  useEffect(() => {
    if (!open) {
      setPlaying(false);
      return undefined;
    }
    setSceneFilter(initialScene);
    setCurrentTime(0);
    setPlaying(false);
    setError('');
    setStatus(null);
    setReviewDiff(null);
    setSelectedIds(new Set());
    return undefined;
  }, [open, initialScene]);

  useEffect(() => {
    setCurrentTime(0);
    setPlaying(false);
  }, [sceneFilter]);

  // Smooth playback loop driven by requestAnimationFrame while playing.
  useEffect(() => {
    if (!open || !playing || timeline.totalSeconds <= 0) {
      cancelAnimationFrame(rafRef.current);
      lastFrameTsRef.current = 0;
      return undefined;
    }
    let alive = true;
    const tick = (now) => {
      if (!alive) return;
      if (!lastFrameTsRef.current) lastFrameTsRef.current = now;
      const dt = Math.min(0.1, Math.max(0, (now - lastFrameTsRef.current) / 1000));
      lastFrameTsRef.current = now;
      setCurrentTime((prev) => {
        const next = prev + dt;
        if (next >= timeline.totalSeconds) {
          setPlaying(false);
          return timeline.totalSeconds;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(rafRef.current);
      lastFrameTsRef.current = 0;
    };
  }, [open, playing, timeline.totalSeconds]);

  // Keep <video> element synchronized with segment playback.
  const activeSegment = active?.segment || null;
  const activeLocalTime = active?.localTime || 0;
  const activeMediaSrc = useMemo(
    () => (activeSegment?.mediaPath ? resolveMediaSrc(activeSegment.mediaPath, mediaUrl, desktop) : ''),
    [activeSegment?.mediaPath, mediaUrl, desktop],
  );
  const activeVoiceSrc = useMemo(
    () => (activeSegment?.voice?.[0] ? resolveMediaSrc(activeSegment.voice[0], mediaUrl, desktop) : ''),
    [activeSegment?.voice, mediaUrl, desktop],
  );

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || activeSegment?.mediaKind !== 'video' || !activeMediaSrc) return;
    vid.muted = muted;
    if (Math.abs((vid.currentTime || 0) - activeLocalTime) > 0.35) {
      try { vid.currentTime = activeLocalTime; } catch { /* ignore seek before metadata */ }
    }
    if (playing) {
      vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [activeSegment?.shotId, activeSegment?.mediaKind, activeMediaSrc, activeLocalTime, playing, muted]);

  useEffect(() => {
    const aud = audioRef.current;
    if (!aud) return;
    aud.muted = muted;
    if (!open || !activeVoiceSrc) {
      aud.pause();
      return;
    }
    if (Math.abs((aud.currentTime || 0) - activeLocalTime) > 0.4) {
      try { aud.currentTime = activeLocalTime; } catch { /* ignore seek before metadata */ }
    }
    if (playing) {
      aud.play().catch(() => {});
    } else {
      aud.pause();
    }
  }, [open, activeSegment?.shotId, activeVoiceSrc, activeLocalTime, playing, muted]);

  const jumpToSegment = (index) => {
    if (!timeline.segments.length) return;
    const clamped = Math.max(0, Math.min(timeline.segments.length - 1, index));
    setCurrentTime(timeline.segments[clamped].start);
  };

  const togglePlay = () => {
    if (timeline.totalSeconds <= 0) return;
    if (!playing && currentTime >= timeline.totalSeconds - 0.05) {
      setCurrentTime(0);
    }
    setPlaying((p) => !p);
  };

  // Keyboard shortcuts: Space, ArrowLeft, ArrowRight, Escape.
  const keyStateRef = useRef({ activeIndex: 0, total: 0, togglePlay: () => {}, jump: () => {}, onClose: () => {} });
  keyStateRef.current = {
    activeIndex: active?.index ?? 0,
    total: timeline.segments.length,
    togglePlay,
    jump: jumpToSegment,
    onClose,
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      const tag = String(e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
        if (e.key === 'Escape') keyStateRef.current.onClose?.();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        keyStateRef.current.onClose?.();
      } else if (e.key === ' ') {
        e.preventDefault();
        keyStateRef.current.togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        keyStateRef.current.jump(keyStateRef.current.activeIndex - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        keyStateRef.current.jump(keyStateRef.current.activeIndex + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const kenBurnsStyle = useMemo(() => {
    if (!activeSegment || activeSegment.mediaKind !== 'still' || !kenBurns) {
      return { width: '100%', height: '100%', objectFit: 'contain' };
    }
    const at = fitAt(activeSegment.fit, active?.progress ?? 0);
    const tx = (0.5 - at.x) * 18;
    const ty = (0.5 - at.y) * 18;
    return {
      width: '100%',
      height: '100%',
      objectFit: 'cover',
      transform: `scale(${at.zoom.toFixed(4)}) translate(${tx.toFixed(2)}%, ${ty.toFixed(2)}%)`,
      transition: playing ? 'none' : 'transform 120ms ease-out',
    };
  }, [activeSegment, active?.progress, kenBurns, playing]);

  if (!open) return null;

  const handleExportReview = async () => {
    setError('');
    setStatus(null);
    setBusy('export');
    try {
      const fn = onExportReviewReel || desktop?.filmExportReviewReel || desktop?.exportReviewReel;
      if (!fn) {
        setStatus({ text: 'Review reel export is ready once connected to the desktop film folder.' });
        return;
      }
      const res = await fn({ film, timeline, scene: sceneFilter });
      if (res && !res.canceled) {
        setStatus({
          text: res.file ? `Saved offline review reel to ${res.file}` : 'Saved offline review reel (.html).',
          folder: res.folder || (res.file ? String(res.file).replace(/[\\/][^\\/]+$/, '') : ''),
        });
      }
    } catch (err) {
      setError(plainError(err) || 'Could not export the review reel.');
    } finally {
      setBusy('');
    }
  };

  const loadParsedDiff = (parsed) => {
    setReviewDiff(parsed);
    setSelectedIds(new Set(parsed.entries.map((e) => e.shotId)));
    setStatus({
      text: `Loaded review from ${parsed.reviewer}: ${parsed.entries.length} matching shot${parsed.entries.length === 1 ? '' : 's'}${parsed.unmatched.length ? `, ${parsed.unmatched.length} unmatched` : ''}.`,
    });
  };

  const handleImportReview = async () => {
    setError('');
    setStatus(null);
    const fn = onImportReviewJson || desktop?.filmImportReviewReel || desktop?.importReviewReel;
    if (!fn) {
      fileInputRef.current?.click();
      return;
    }
    setBusy('import');
    try {
      const res = await fn({ film });
      if (!res || res.canceled) return;
      if (Array.isArray(res.entries)) {
        loadParsedDiff(res);
      } else {
        loadParsedDiff(parseClientReviewLocal(res.review || res, film));
      }
    } catch (err) {
      setError(plainError(err) || 'Could not open that review file.');
    } finally {
      setBusy('');
    }
  };

  const handleLocalReviewFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    setStatus(null);
    try {
      const text = await file.text();
      loadParsedDiff(parseClientReviewLocal(text, film));
    } catch (err) {
      setError(plainError(err) || 'Could not read that review file.');
    }
  };

  const handleApplyFeedback = async () => {
    if (!reviewDiff) return;
    setError('');
    setStatus(null);
    setBusy('apply');
    try {
      const ids = Array.from(selectedIds);
      const fn = onApplyFeedback || desktop?.filmApplyReviewFeedback || desktop?.applyReviewFeedback;
      if (fn) {
        await fn({ review: reviewDiff.review, diff: reviewDiff, selectedIds: ids, appendNotes });
      }
      setStatus({ text: `Applied client feedback to ${ids.length} shot${ids.length === 1 ? '' : 's'}.` });
      setReviewDiff(null);
    } catch (err) {
      setError(plainError(err) || 'Could not apply review feedback.');
    } finally {
      setBusy('');
    }
  };

  const isTall = timeline.shape === 'tall';

  return (
    <div className="rp-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div
        className="rp-modal w4-modal w4-animatic"
        role="dialog"
        aria-modal="true"
        aria-label="Animatic player and client review"
        style={{ width: 'min(960px, 100%)', maxHeight: 'min(calc(100vh - var(--flows-header, 56px) - 28px), 820px)' }}
      >
        <header className="rp-head">
          <div>
            <h2>Animatic preview — {timeline.filmName}</h2>
            <p className="rp-sub">
              Watch your storyboard in order with motion and dialogue captions, or share an offline review reel for client notes.
            </p>
          </div>
          <button type="button" className="rp-close" aria-label="Close animatic preview" onClick={onClose}>
            <LineIcon name="close" size={15} />
          </button>
        </header>

        <div
          className="rp-tabs"
          style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--st-dim, var(--muted, #929aa8))' }}>
              <span>Scope</span>
              <select
                aria-label="Filter animatic by scene"
                value={sceneFilter}
                onChange={(e) => setSceneFilter(e.target.value)}
                style={SELECT_STYLE}
              >
                <option value="">Whole film ({wholeFilmShotCount} shots)</option>
                {sceneOptions.map((s) => (
                  <option key={s.id} value={s.id}>Scene {s.id}: {s.title}</option>
                ))}
              </select>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={kenBurns} onChange={(e) => setKenBurns(e.target.checked)} />
              <span>Ken Burns motion</span>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={showCaptions} onChange={(e) => setShowCaptions(e.target.checked)} />
              <span>Captions</span>
            </label>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="rp-btn" disabled={!!busy || !timeline.segments.length} onClick={handleExportReview}>
              {busy === 'export' ? 'Exporting…' : 'Export review reel (.html)'}
            </button>
            <button type="button" className="rp-btn" disabled={!!busy} onClick={handleImportReview}>
              {busy === 'import' ? 'Reading…' : 'Import client review (.review.json)'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.review.json"
              style={{ display: 'none' }}
              onChange={handleLocalReviewFile}
            />
          </div>
        </div>

        {error && <div className="rp-error" role="alert">{error}</div>}
        {status && (
          <div className="rp-status" role="status">
            <span>{status.text}</span>
            {status.folder && desktop?.showFolder && (
              <button type="button" className="rp-mini-btn" onClick={() => desktop.showFolder(status.folder).catch(() => {})}>
                <LineIcon name="folder" size={13} />Show in folder
              </button>
            )}
          </div>
        )}

        <div className="rp-list" style={{ gap: 14 }}>
          {/* Stage */}
          <div
            className="w4-animatic-stage"
            style={{
              position: 'relative',
              margin: '0 auto',
              width: isTall ? 'min(320px, 100%)' : 'min(100%, 680px)',
              aspectRatio: isTall ? '9 / 16' : '16 / 9',
              minHeight: isTall ? 260 : 210,
              maxHeight: reviewDiff ? 240 : 360,
              flexShrink: 0,
              backgroundColor: 'var(--st-bg, var(--bg, #0b0c10))',
              borderRadius: 12,
              border: '1px solid var(--st-line-strong, var(--line, rgb(255 255 255 / 0.16)))',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {!activeSegment ? (
              <div style={{ textAlign: 'center', padding: 24, color: 'var(--st-dim, var(--muted, #929aa8))' }}>
                <strong>No shots in this animatic yet</strong>
                <p style={{ margin: '6px 0 0', fontSize: 13 }}>Add shots to your film storyboard to preview the animatic.</p>
              </div>
            ) : activeSegment.mediaKind === 'video' && activeMediaSrc ? (
              <video
                ref={videoRef}
                src={activeMediaSrc}
                playsInline
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            ) : activeSegment.mediaKind === 'still' && activeMediaSrc ? (
              <img src={activeMediaSrc} alt={`Shot ${activeSegment.shotNumber}`} style={kenBurnsStyle} />
            ) : (
              <div style={{ textAlign: 'center', padding: 28, maxWidth: 520 }}>
                <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', color: 'var(--st-gold, var(--accent, #e6b84c))', textTransform: 'uppercase' }}>
                  Shot {activeSegment.shotNumber}{activeSegment.sceneTitle ? ` · ${activeSegment.sceneTitle}` : ''}
                </div>
                <h3 style={{ margin: '8px 0 6px', fontSize: 20, color: 'var(--st-text, var(--ink, #f0f2f6))' }}>
                  {activeSegment.title || 'Storyboard slate'}
                </h3>
                {activeSegment.action && (
                  <p style={{ margin: 0, fontSize: 13.5, color: 'var(--st-dim, var(--muted, #929aa8))', lineHeight: 1.5 }}>
                    {activeSegment.action}
                  </p>
                )}
              </div>
            )}

            {activeSegment && (
              <div
                style={{
                  position: 'absolute',
                  top: 10,
                  left: 10,
                  padding: '4px 10px',
                  borderRadius: 999,
                  backgroundColor: 'rgb(11 12 16 / 0.78)',
                  color: '#f0f2f6',
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                Shot {active.index + 1} of {timeline.segments.length} · #{activeSegment.shotNumber}
                {activeSegment.scene ? ` · Scene ${activeSegment.scene}` : ''}
              </div>
            )}

            {showCaptions && active?.activeCaption && (
              <div
                style={{
                  position: 'absolute',
                  left: 16,
                  right: 16,
                  bottom: 14,
                  textAlign: 'center',
                  pointerEvents: 'none',
                }}
              >
                <span
                  style={{
                    display: 'inline-block',
                    padding: '6px 14px',
                    borderRadius: 8,
                    backgroundColor: 'rgb(11 12 16 / 0.84)',
                    color: '#ffffff',
                    fontSize: 14,
                    fontWeight: 600,
                    lineHeight: 1.4,
                  }}
                >
                  {active.activeCaption.text}
                </span>
              </div>
            )}

            <audio ref={audioRef} src={activeVoiceSrc || undefined} />
          </div>

          {/* Transport bar */}
          <div className="rp-group" style={{ gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="rp-btn primary"
                disabled={!timeline.segments.length}
                onClick={togglePlay}
                aria-label={playing ? 'Pause animatic' : 'Play animatic'}
              >
                <LineIcon name={playing ? 'pause' : 'play'} size={14} /> {playing ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                className="rp-btn"
                disabled={!active || active.index <= 0}
                onClick={() => jumpToSegment((active?.index || 0) - 1)}
              >
                <LineIcon name="frameBack" size={14} /> Prev
              </button>
              <button
                type="button"
                className="rp-btn"
                disabled={!active || active.index >= timeline.segments.length - 1}
                onClick={() => jumpToSegment((active?.index || 0) + 1)}
              >
                Next <LineIcon name="frameOn" size={14} />
              </button>
              <button
                type="button"
                className="rp-btn"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              >
                <LineIcon name={muted ? 'muted' : 'speaker'} size={14} /> {muted ? 'Muted' : 'Sound'}
              </button>

              <span style={{ marginLeft: 'auto', fontSize: 12.5, fontVariantNumeric: 'tabular-nums', color: 'var(--st-dim, var(--muted, #929aa8))' }}>
                {formatTimecode(currentTime)} / {formatTimecode(timeline.totalSeconds)}
              </span>
            </div>

            <input
              type="range"
              aria-label="Animatic timeline position"
              min={0}
              max={Math.max(0.1, timeline.totalSeconds)}
              step={0.05}
              value={Math.min(currentTime, timeline.totalSeconds)}
              onChange={(e) => {
                setPlaying(false);
                setCurrentTime(Number(e.target.value) || 0);
              }}
              style={{ width: '100%', accentColor: 'var(--st-gold, var(--accent, #e6b84c))' }}
            />

            {/* Shot strip */}
            {timeline.segments.length > 0 && (
              <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
                {timeline.segments.map((seg, idx) => {
                  const isCurrent = active?.index === idx;
                  return (
                    <button
                      key={seg.shotId}
                      type="button"
                      className={`rp-tab ${isCurrent ? 'active' : ''}`}
                      onClick={() => jumpToSegment(idx)}
                      style={{ flexShrink: 0 }}
                    >
                      <span>{seg.shotNumber}</span>
                      <span style={{ opacity: 0.75, fontSize: 11 }}>{seg.duration}s</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Client review diff preview */}
          {reviewDiff && (
            <section className="rp-group" aria-label="Client review feedback preview" style={{ gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <strong>Client feedback from {reviewDiff.reviewer}</strong>
                  <div style={{ fontSize: 12.5, color: 'var(--st-dim, var(--muted, #929aa8))' }}>
                    Choose which notes to copy into your shots. Re-make shots are marked REDO automatically.
                  </div>
                </div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                  <input type="checkbox" checked={appendNotes} onChange={(e) => setAppendNotes(e.target.checked)} />
                  <span>Keep existing notes</span>
                </label>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 190, overflowY: 'auto' }}>
                {reviewDiff.entries.map((entry) => {
                  const checked = selectedIds.has(entry.shotId);
                  return (
                    <label
                      key={entry.shotId}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 8,
                        border: '1px solid var(--st-line, var(--line, rgb(255 255 255 / 0.1)))',
                        backgroundColor: 'var(--st-panel, var(--panel, #13151c))',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(entry.shotId);
                            else next.delete(entry.shotId);
                            return next;
                          });
                        }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
                          <strong>Shot {entry.shotNumber} — {entry.title}</strong>
                          {entry.status && (
                            <span style={{ fontSize: 11.5, padding: '1px 7px', borderRadius: 999, backgroundColor: 'var(--st-gold-wash, rgb(230 184 76 / 0.14))' }}>
                              {REVIEW_LABEL_MAP[entry.status] || entry.status} ({entry.nextMark})
                            </span>
                          )}
                        </div>
                        {entry.note && (
                          <div style={{ fontSize: 12.5, color: 'var(--st-dim, var(--muted, #929aa8))', marginTop: 2 }}>
                            {entry.note}
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="rp-btn" onClick={() => setReviewDiff(null)}>Dismiss</button>
                <button
                  type="button"
                  className="rp-btn primary"
                  disabled={busy === 'apply' || selectedIds.size === 0}
                  onClick={handleApplyFeedback}
                >
                  {busy === 'apply' ? 'Applying…' : `Apply feedback (${selectedIds.size})`}
                </button>
              </div>
            </section>
          )}
        </div>

        <footer className="rp-foot">
          <span>Shortcuts: Space play/pause · Left/Right jump shots · Esc close</span>
          <button type="button" className="rp-btn" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
