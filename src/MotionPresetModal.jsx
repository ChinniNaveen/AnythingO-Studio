// Deterministic Transparent Motion Graphic Preset Picker & Live Preview Modal (Track 4B).
// Powered by ./motion-presets.mjs and ./brand-kit.mjs; drives live seek(t) canvas preview with the active Brand Kit.
import { useEffect, useMemo, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { plainError } from './plain-error.mjs';
import { MOTION_PRESETS, buildMotionPresetHtml, presetCanvasSize, renderMotionPresetFrame } from './motion-presets.mjs';
import { normalizeBrandKit } from './brand-kit.mjs';

const INPUT_STYLE = {
  backgroundColor: 'var(--st-raised, var(--panel, #1a1d26))',
  color: 'var(--st-text, var(--ink, #f0f2f6))',
  border: '1px solid var(--st-line-strong, var(--line, rgb(255 255 255 / 0.16)))',
  borderRadius: 8,
  padding: '7px 10px',
  fontSize: 13,
  width: '100%',
};

const CHECKER_STYLE = {
  backgroundColor: '#141821',
  backgroundImage:
    'linear-gradient(45deg, #1f2534 25%, transparent 25%), ' +
    'linear-gradient(-45deg, #1f2534 25%, transparent 25%), ' +
    'linear-gradient(45deg, transparent 75%, #1f2534 75%), ' +
    'linear-gradient(-45deg, transparent 75%, #1f2534 75%)',
  backgroundSize: '18px 18px',
  backgroundPosition: '0 0, 0 9px, 9px -9px, -9px 0px',
};

export default function MotionPresetModal({
  open,
  onClose,
  activeBrand,
  initialFormat = 'wide',
  onAddToTimeline,
}) {
  const brand = useMemo(() => normalizeBrandKit(activeBrand || {}), [activeBrand]);
  const [presetId, setPresetId] = useState(MOTION_PRESETS[0].id);
  const [format, setFormat] = useState(initialFormat === 'vertical' || initialFormat === 'tall' ? 'vertical' : 'wide');
  const [duration, setDuration] = useState(MOTION_PRESETS[0].defaultDuration);
  const [title, setTitle] = useState('Chapter One');
  const [subtitle, setSubtitle] = useState('Behind the scenes');
  const [label, setLabel] = useState('PART 01');
  const [handle, setHandle] = useState(brand.handle || '@studio');
  const [cta, setCta] = useState(brand.cta || 'Follow for more');
  const [countFrom, setCountFrom] = useState(3);
  const [countTo, setCountTo] = useState(0);
  const [previewTime, setPreviewTime] = useState(1.2);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const canvasRef = useRef(null);
  const rafRef = useRef(0);
  const lastTsRef = useRef(0);

  const selectedMeta = useMemo(
    () => MOTION_PRESETS.find((p) => p.id === presetId) || MOTION_PRESETS[0],
    [presetId],
  );

  useEffect(() => {
    if (!open) {
      setPlaying(false);
      return undefined;
    }
    setFormat(initialFormat === 'vertical' || initialFormat === 'tall' ? 'vertical' : 'wide');
    setHandle(brand.handle || '@studio');
    setCta(brand.cta || 'Follow for more');
    setError('');
    return undefined;
  }, [open, initialFormat, brand.handle, brand.cta]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const safeDuration = Math.max(0.5, Math.min(30, Number(duration) || selectedMeta.defaultDuration));
  const canvasSize = useMemo(() => presetCanvasSize(format), [format]);

  const options = useMemo(
    () => ({
      brand,
      format,
      duration: safeDuration,
      title,
      subtitle,
      label,
      handle,
      cta,
      countFrom: Number(countFrom),
      countTo: Number(countTo),
    }),
    [brand, format, safeDuration, title, subtitle, label, handle, cta, countFrom, countTo],
  );

  const seekCanvas = (t) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderMotionPresetFrame(ctx, presetId, options, Math.min(t, safeDuration));
  };

  useEffect(() => {
    if (!open) return;
    seekCanvas(previewTime);
  }, [open, previewTime, safeDuration, presetId, options]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !playing) {
      cancelAnimationFrame(rafRef.current);
      lastTsRef.current = 0;
      return undefined;
    }
    let alive = true;
    const step = (now) => {
      if (!alive) return;
      if (!lastTsRef.current) lastTsRef.current = now;
      const dt = Math.min(0.1, Math.max(0, (now - lastTsRef.current) / 1000));
      lastTsRef.current = now;
      setPreviewTime((prev) => {
        const next = prev + dt;
        return next > safeDuration ? 0 : next;
      });
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => {
      alive = false;
      cancelAnimationFrame(rafRef.current);
      lastTsRef.current = 0;
    };
  }, [open, playing, safeDuration]);

  if (!open) return null;

  const choosePreset = (preset) => {
    setPresetId(preset.id);
    setDuration(preset.defaultDuration);
    setPreviewTime(Math.min(1.2, preset.defaultDuration * 0.4));
    setPlaying(false);
  };

  const handleAdd = async () => {
    setError('');
    setBusy(true);
    try {
      await onAddToTimeline?.({
        presetId,
        format,
        duration: safeDuration,
        width: canvasSize.width,
        height: canvasSize.height,
        html: buildMotionPresetHtml(presetId, options),
        options,
        brand,
      });
      onClose?.();
    } catch (err) {
      setError(plainError(err) || 'Could not add that motion graphic to the timeline.');
    } finally {
      setBusy(false);
    }
  };

  const fields = selectedMeta.fields || [];
  const isVertical = format === 'vertical';

  return (
    <div className="rp-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div
        className="rp-modal w4-modal w4-motion-presets"
        role="dialog"
        aria-modal="true"
        aria-label="Motion graphic presets"
        style={{ width: 'min(960px, 100%)', maxHeight: 'min(calc(100vh - var(--flows-header, 56px) - 28px), 820px)' }}
      >
        <header className="rp-head">
          <div>
            <h2>Motion graphic presets</h2>
            <p className="rp-sub">
              Pick a transparent animated overlay styled with your active brand kit, scrub the preview, and drop it onto your timeline.
            </p>
          </div>
          <button type="button" className="rp-close" aria-label="Close motion graphic presets" onClick={onClose}>
            <LineIcon name="close" size={15} />
          </button>
        </header>

        {error && <div className="rp-error" role="alert">{error}</div>}

        <div className="rp-list" style={{ gap: 14 }}>
          {/* Visual picker for all 4 presets */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}>
            {MOTION_PRESETS.map((preset) => {
              const active = preset.id === presetId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`w4-preset-card ${active ? 'active' : ''}`}
                  aria-pressed={active}
                  onClick={() => choosePreset(preset)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    textAlign: 'left',
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: `1px solid ${active ? 'var(--st-gold, var(--accent, #e6b84c))' : 'var(--st-line, var(--line, rgb(255 255 255 / 0.1)))'}`,
                    backgroundColor: active ? 'var(--st-gold-wash, rgb(230 184 76 / 0.14))' : 'var(--st-raised, var(--panel, #1a1d26))',
                    color: 'var(--st-text, var(--ink, #f0f2f6))',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>{preset.name}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--st-dim, var(--muted, #929aa8))', marginTop: 4, lineHeight: 1.35 }}>
                    {preset.description}
                  </div>
                </button>
              );
            })}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.25fr) minmax(260px, 1fr)', gap: 16, alignItems: 'start' }}>
            {/* Live scrubbable transparent canvas preview */}
            <div className="rp-group" style={{ gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ display: 'inline-flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`rp-tab ${!isVertical ? 'active' : ''}`}
                    aria-pressed={!isVertical}
                    onClick={() => setFormat('wide')}
                  >
                    16:9 Wide
                  </button>
                  <button
                    type="button"
                    className={`rp-tab ${isVertical ? 'active' : ''}`}
                    aria-pressed={isVertical}
                    onClick={() => setFormat('vertical')}
                  >
                    9:16 Vertical
                  </button>
                </div>
                <span style={{ fontSize: 12, color: 'var(--st-dim, var(--muted, #929aa8))' }}>
                  {canvasSize.width}×{canvasSize.height} · Transparent
                </span>
              </div>

              <div
                style={{
                  ...CHECKER_STYLE,
                  margin: '0 auto',
                  width: isVertical ? 'min(220px, 100%)' : '100%',
                  aspectRatio: isVertical ? '9 / 16' : '16 / 9',
                  borderRadius: 10,
                  border: '1px solid var(--st-line-strong, var(--line, rgb(255 255 255 / 0.16)))',
                  overflow: 'hidden',
                }}
              >
                <canvas
                  ref={canvasRef}
                  width={canvasSize.width}
                  height={canvasSize.height}
                  role="img"
                  aria-label={`${selectedMeta.name} preview`}
                  style={{ width: '100%', height: '100%', display: 'block', backgroundColor: 'transparent' }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="rp-btn"
                  onClick={() => setPlaying((p) => !p)}
                  aria-label={playing ? 'Pause preset preview' : 'Play preset preview'}
                >
                  <LineIcon name={playing ? 'pause' : 'play'} size={13} /> {playing ? 'Pause' : 'Play'}
                </button>
                <input
                  type="range"
                  aria-label="Scrub motion graphic preview"
                  min={0}
                  max={safeDuration}
                  step={0.05}
                  value={Math.min(previewTime, safeDuration)}
                  onChange={(e) => {
                    setPlaying(false);
                    setPreviewTime(Number(e.target.value) || 0);
                  }}
                  style={{ flex: 1, accentColor: 'var(--st-gold, var(--accent, #e6b84c))' }}
                />
                <span style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums', color: 'var(--st-dim, var(--muted, #929aa8))' }}>
                  {previewTime.toFixed(1)}s / {safeDuration.toFixed(1)}s
                </span>
              </div>
            </div>

            {/* Editable preset fields */}
            <div className="rp-group" style={{ gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <strong style={{ fontSize: 13.5 }}>{selectedMeta.name} settings</strong>
                <span style={{ fontSize: 11.5, color: 'var(--st-dim, var(--muted, #929aa8))' }}>
                  Brand: {brand.name}
                </span>
              </div>

              {fields.includes('label') && (
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                  <span>Tag / chapter label</span>
                  <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} style={INPUT_STYLE} />
                </label>
              )}

              {fields.includes('title') && (
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                  <span>Title text</span>
                  <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} style={INPUT_STYLE} />
                </label>
              )}

              {fields.includes('subtitle') && (
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                  <span>Subtitle / role</span>
                  <input type="text" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} style={INPUT_STYLE} />
                </label>
              )}

              {fields.includes('handle') && (
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                  <span>Channel handle</span>
                  <input type="text" value={handle} onChange={(e) => setHandle(e.target.value)} style={INPUT_STYLE} />
                </label>
              )}

              {fields.includes('cta') && (
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                  <span>Call to action</span>
                  <input type="text" value={cta} onChange={(e) => setCta(e.target.value)} style={INPUT_STYLE} />
                </label>
              )}

              {fields.includes('countFrom') && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                    <span>Count from</span>
                    <input type="number" value={countFrom} onChange={(e) => setCountFrom(e.target.value)} style={INPUT_STYLE} />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                    <span>Count to</span>
                    <input type="number" value={countTo} onChange={(e) => setCountTo(e.target.value)} style={INPUT_STYLE} />
                  </label>
                </div>
              )}

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                <span>Duration (seconds)</span>
                <input
                  type="number"
                  min={0.5}
                  max={30}
                  step={0.5}
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  style={INPUT_STYLE}
                />
              </label>
            </div>
          </div>
        </div>

        <footer className="rp-foot">
          <span>Renders offline at full resolution with transparent background.</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="rp-btn" onClick={onClose}>Cancel</button>
            <button type="button" className="rp-btn primary" disabled={busy} onClick={handleAdd}>
              {busy ? 'Adding…' : 'Add to timeline'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
