// Reference Video Pacing Breakdown Modal (Track 2A).
// Lets creators pick any local video, detect scene cuts at configurable sensitivity, inspect a contact sheet & shot table,
// and copy or send the pacing brief into Films -> Story.
import { useEffect, useMemo, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { fileUrl } from './MediaPreview.jsx';
import { plainError } from './plain-error.mjs';
import {
  VIDEO_BREAKDOWN_SENSITIVITIES,
  formatBreakdownBrief,
} from './video-breakdown.mjs';

const SELECT_STYLE = {
  backgroundColor: 'var(--st-raised, var(--panel, #1a1d26))',
  color: 'var(--st-text, var(--ink, #f0f2f6))',
  border: '1px solid var(--st-line-strong, var(--line, rgb(255 255 255 / 0.16)))',
  borderRadius: 8,
  padding: '7px 28px 7px 10px',
  fontSize: 13,
};

const METRIC_CARD_STYLE = {
  padding: '10px 12px',
  borderRadius: 10,
  border: '1px solid var(--st-line, var(--line, rgb(255 255 255 / 0.12)))',
  backgroundColor: 'var(--st-raised, var(--panel, #1a1d26))',
  display: 'flex',
  flexDirection: 'column',
  gap: 3,
};

const fileLabel = (rawPath) => String(rawPath || '').split(/[\\/]/).filter(Boolean).pop() || '';

const formatSec = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0.0';
  const rounded = Math.round(num * 100) / 100;
  const fixed = rounded.toFixed(2);
  return fixed.endsWith('0') ? rounded.toFixed(1) : fixed;
};

function resolveSheetSrc(result) {
  const raw = String(result?.contactSheetUrl || result?.contactSheet || '').trim();
  if (!raw) return '';
  if (/^(data:|blob:|file:|studio-media:)/i.test(raw)) return raw;
  return fileUrl(raw) || raw;
}

export default function VideoBreakdownModal({
  visible = false,
  desktop,
  onClose,
  onInsertBrief,
}) {
  const [file, setFile] = useState('');
  const [sensitivity, setSensitivity] = useState('normal');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (!visible) return undefined;
    setError('');
    setStatus('');
    return undefined;
  }, [visible]);

  useEffect(() => {
    if (!visible) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, onClose]);

  const activePreset = useMemo(
    () => VIDEO_BREAKDOWN_SENSITIVITIES.find((item) => item.id === sensitivity) || VIDEO_BREAKDOWN_SENSITIVITIES[1],
    [sensitivity],
  );

  const briefText = useMemo(
    () => (result ? formatBreakdownBrief(result) : ''),
    [result],
  );

  const sheetSrc = useMemo(
    () => resolveSheetSrc(result),
    [result],
  );

  if (!visible) return null;

  const handlePick = async () => {
    setError('');
    setStatus('');
    if (!desktop?.videoBreakdownPick) {
      setError('Video picker is available in the desktop app.');
      return;
    }
    try {
      const picked = await desktop.videoBreakdownPick();
      if (!picked || picked?.canceled) return;
      const pickedPath = typeof picked === 'string'
        ? picked
        : String(picked.file || picked.path || picked.filePath || '');
      if (pickedPath) {
        setFile(pickedPath);
        setResult(null);
      }
    } catch (err) {
      setError(plainError(err, 'Could not pick a reference video.'));
    }
  };

  const handleRun = async () => {
    setError('');
    setStatus('');
    if (!file) {
      setError('Pick a reference video first.');
      return;
    }
    if (!desktop?.videoBreakdownRun) {
      setError('Reference video breakdown is available in the desktop app.');
      return;
    }
    setBusy(true);
    try {
      const next = await desktop.videoBreakdownRun({
        file,
        threshold: activePreset.threshold,
      });
      setResult(next || null);
      if (next) {
        setStatus(`Found ${next.shotCount} shot${next.shotCount === 1 ? '' : 's'} (${next.paceLabel}).`);
      }
    } catch (err) {
      setError(plainError(err, 'Could not analyze that reference video.'));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyBrief = async () => {
    if (!briefText) return;
    setError('');
    try {
      if (!navigator?.clipboard?.writeText) {
        throw new Error('Clipboard access is not available here.');
      }
      await navigator.clipboard.writeText(briefText);
      setStatus('Copied pacing brief to clipboard.');
    } catch (err) {
      setError(plainError(err, 'Could not copy pacing brief.'));
    }
  };

  const handleSendToStory = async () => {
    if (!briefText) return;
    setError('');
    try {
      await onInsertBrief?.(briefText);
      setStatus('Sent pacing brief to Story.');
    } catch (err) {
      setError(plainError(err, 'Could not send pacing brief to Story.'));
    }
  };

  return (
    <div
      className="rp-backdrop video-breakdown-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div
        className="rp-modal w4-modal video-breakdown-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Reference video pacing breakdown"
        style={{
          width: 'min(900px, 100%)',
          maxHeight: 'min(calc(100vh - var(--flows-header, 56px) - 28px), 820px)',
        }}
      >
        <header className="rp-head video-breakdown-head">
          <div>
            <h2>Reference video breakdown</h2>
            <p className="rp-sub">
              Measure shot cuts, tempo, and visual beats from any local reference video and bring the pacing into Story.
            </p>
          </div>
          <button
            type="button"
            className="rp-close video-breakdown-close"
            aria-label="Close reference video breakdown"
            onClick={onClose}
          >
            <LineIcon name="close" size={15} />
          </button>
        </header>

        {error && <div className="rp-error video-breakdown-error" role="alert">{error}</div>}
        {status && (
          <div className="rp-status video-breakdown-status" role="status">
            <span>{status}</span>
          </div>
        )}

        <div className="rp-list video-breakdown-body" style={{ gap: 14 }}>
          <section className="rp-group video-breakdown-controls" style={{ gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="rp-btn video-breakdown-pick"
                disabled={busy}
                onClick={handlePick}
              >
                <LineIcon name="folder" size={14} /> {file ? 'Change video…' : 'Pick video…'}
              </button>

              <span
                className="video-breakdown-file"
                title={file || 'No video selected'}
                style={{
                  flex: '1 1 200px',
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  fontSize: 13,
                  color: file ? 'var(--st-text, var(--ink, #f0f2f6))' : 'var(--st-dim, var(--muted, #929aa8))',
                }}
              >
                {file ? fileLabel(file) : 'No reference video chosen yet (.mp4, .mov, .mkv, .webm, .avi, .m4v)'}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                <span style={{ color: 'var(--st-dim, var(--muted, #929aa8))' }}>Cut sensitivity</span>
                <select
                  aria-label="Cut detection sensitivity"
                  className="video-breakdown-sensitivity"
                  value={sensitivity}
                  disabled={busy}
                  onChange={(event) => setSensitivity(event.target.value)}
                  style={SELECT_STYLE}
                >
                  {VIDEO_BREAKDOWN_SENSITIVITIES.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label} ({preset.threshold})
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                className="rp-btn primary video-breakdown-run"
                disabled={busy || !file}
                onClick={handleRun}
              >
                <LineIcon name="chart" size={14} /> {busy ? 'Analyzing video…' : 'Run breakdown'}
              </button>
            </div>

            <div style={{ fontSize: 12, color: 'var(--st-dim, var(--muted, #929aa8))' }}>
              {activePreset.hint}
            </div>
          </section>

          {!result && (
            <div className="rp-empty-card video-breakdown-empty">
              <strong>No breakdown run yet</strong>
              <p>Pick a clip and press Run breakdown to see shot count, average cut length, contact sheet, and timing brief.</p>
            </div>
          )}

          {result && (
            <>
              <section
                className="video-breakdown-summary"
                aria-label="Pacing summary"
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                  gap: 10,
                }}
              >
                <div style={METRIC_CARD_STYLE}>
                  <span style={{ fontSize: 11.5, color: 'var(--st-dim, var(--muted, #929aa8))' }}>Shots</span>
                  <strong style={{ fontSize: 18 }}>{result.shotCount}</strong>
                </div>
                <div style={METRIC_CARD_STYLE}>
                  <span style={{ fontSize: 11.5, color: 'var(--st-dim, var(--muted, #929aa8))' }}>Duration</span>
                  <strong style={{ fontSize: 18 }}>{formatSec(result.duration)} s</strong>
                </div>
                <div style={METRIC_CARD_STYLE}>
                  <span style={{ fontSize: 11.5, color: 'var(--st-dim, var(--muted, #929aa8))' }}>Avg shot length</span>
                  <strong style={{ fontSize: 18 }}>{formatSec(result.avgShotSec)} s</strong>
                  <span style={{ fontSize: 11.5, color: 'var(--st-dim, var(--muted, #929aa8))' }}>
                    Range {formatSec(result.minShotSec)}–{formatSec(result.maxShotSec)} s
                  </span>
                </div>
                <div style={METRIC_CARD_STYLE}>
                  <span style={{ fontSize: 11.5, color: 'var(--st-dim, var(--muted, #929aa8))' }}>Pace</span>
                  <strong style={{ fontSize: 15, color: 'var(--st-gold, var(--accent, #e6b84c))' }}>
                    {result.paceLabel}
                  </strong>
                </div>
              </section>

              {sheetSrc && (
                <section className="rp-group video-breakdown-sheet" style={{ gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>Contact sheet</strong>
                    <span style={{ fontSize: 12, color: 'var(--st-dim, var(--muted, #929aa8))' }}>
                      {result.fileName || fileLabel(file)}
                    </span>
                  </div>
                  <img
                    src={sheetSrc}
                    alt={`Contact sheet for ${result.fileName || 'reference video'}`}
                    style={{
                      width: '100%',
                      maxHeight: 280,
                      objectFit: 'contain',
                      borderRadius: 8,
                      backgroundColor: 'var(--st-bg, var(--bg, #0b0c10))',
                      border: '1px solid var(--st-line, var(--line, rgb(255 255 255 / 0.1)))',
                    }}
                  />
                </section>
              )}

              <section className="rp-group video-breakdown-table-wrap" style={{ gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13 }}>Shot timings ({result.shots?.length || 0})</strong>
                  <div className="video-breakdown-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="rp-btn video-breakdown-copy"
                      disabled={!briefText}
                      onClick={handleCopyBrief}
                    >
                      <LineIcon name="story" size={14} /> Copy pacing brief
                    </button>
                    <button
                      type="button"
                      className="rp-btn primary video-breakdown-send"
                      disabled={!briefText}
                      onClick={handleSendToStory}
                    >
                      <LineIcon name="send" size={14} /> Send to Story
                    </button>
                  </div>
                </div>

                {Array.isArray(result.shots) && result.shots.length > 0 && (
                  <div style={{ overflowX: 'auto', maxHeight: 220, overflowY: 'auto' }}>
                    <table
                      className="video-breakdown-table"
                      style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}
                    >
                      <thead>
                        <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--st-line-strong, var(--line, rgb(255 255 255 / 0.16)))' }}>
                          <th style={{ padding: '6px 8px' }}>Shot</th>
                          <th style={{ padding: '6px 8px' }}>Start</th>
                          <th style={{ padding: '6px 8px' }}>End</th>
                          <th style={{ padding: '6px 8px' }}>Length</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.shots.map((shot) => (
                          <tr
                            key={shot.label}
                            style={{ borderBottom: '1px solid var(--st-line, var(--line, rgb(255 255 255 / 0.08)))' }}
                          >
                            <td style={{ padding: '6px 8px', fontWeight: 600 }}>{shot.label}</td>
                            <td style={{ padding: '6px 8px', fontVariantNumeric: 'tabular-nums' }}>{formatSec(shot.start)} s</td>
                            <td style={{ padding: '6px 8px', fontVariantNumeric: 'tabular-nums' }}>{formatSec(shot.end)} s</td>
                            <td style={{ padding: '6px 8px', fontVariantNumeric: 'tabular-nums' }}>{formatSec(shot.length)} s</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        <footer className="rp-foot video-breakdown-foot">
          <span>Esc closes · Sensitivity adjusts cut threshold</span>
          <button type="button" className="rp-btn" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
