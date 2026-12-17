// Brand Kit Manager Modal (Track 4B).
// Powered by ./brand-kit.mjs and ./cut-model.mjs; supports create, edit, duplicate, delete, set active, and apply to cut.
import { useEffect, useMemo, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { plainError } from './plain-error.mjs';
import {
  DEFAULT_BRAND_PALETTE,
  normalizeBrandKit,
  validateBrandKit,
  brandApplyCommands,
  brandCaptureFromCss,
  extractStyleTokens,
  validateForensicStyle,
} from './brand-kit.mjs';
import { FORENSIC_EXTRACTION_PROMPT } from './forensic-style.mjs';
import { HOUSE_STYLES, STUDIO_FONTS } from './cut-model.mjs';

const SWATCH_FIELDS = [
  ['primary', 'Primary'],
  ['background', 'Background'],
  ['text', 'Text'],
  ['accent', 'Accent'],
];

const SELECT_STYLE = {
  backgroundColor: 'var(--st-raised, var(--panel, #1a1d26))',
  color: 'var(--st-text, var(--ink, #f0f2f6))',
  border: '1px solid var(--st-line-strong, var(--line, rgb(255 255 255 / 0.16)))',
  borderRadius: 8,
  padding: '7px 28px 7px 10px',
  fontSize: 13,
  width: '100%',
};

const INPUT_STYLE = {
  backgroundColor: 'var(--st-raised, var(--panel, #1a1d26))',
  color: 'var(--st-text, var(--ink, #f0f2f6))',
  border: '1px solid var(--st-line-strong, var(--line, rgb(255 255 255 / 0.16)))',
  borderRadius: 8,
  padding: '7px 10px',
  fontSize: 13,
  width: '100%',
};

function makeBlankDraft() {
  return {
    id: '',
    name: '',
    handle: '',
    cta: 'Follow for more',
    tagline: '',
    palette: { ...DEFAULT_BRAND_PALETTE },
    headingFont: 'Bebas Neue',
    bodyFont: 'Inter SemiBold',
    captionStyle: 'caption',
    logoPath: '',
    introSeconds: 2.5,
    outroSeconds: 3.5,
    styleJson: null,
  };
}

export default function BrandKitModal({
  open,
  onClose,
  brands: controlledBrands,
  activeBrandId: controlledActiveId = '',
  desktop,
  cut,
  onChange,
  onSaveBrand,
  onDeleteBrand,
  onSetActive,
  onPickLogo,
  onApplyToCut,
}) {
  const [brands, setBrands] = useState(() => (Array.isArray(controlledBrands) ? controlledBrands : []));
  const [activeId, setActiveId] = useState(controlledActiveId);
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState(() => makeBlankDraft());
  const [isNew, setIsNew] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [styleOpen, setStyleOpen] = useState(false);
  const [styleRaw, setStyleRaw] = useState('');
  const [captureCssRaw, setCaptureCssRaw] = useState('');
  const [captureOpen, setCaptureOpen] = useState(false);

  useEffect(() => {
    if (Array.isArray(controlledBrands)) setBrands(controlledBrands);
  }, [controlledBrands]);

  useEffect(() => {
    if (controlledActiveId !== undefined) setActiveId(controlledActiveId);
  }, [controlledActiveId]);

  useEffect(() => {
    if (!open) return undefined;
    setError('');
    setStatus('');
    let alive = true;
    const load = async () => {
      let list = Array.isArray(controlledBrands) ? controlledBrands : brands;
      let curActive = controlledActiveId || activeId;
      if (desktop?.brandList) {
        try {
          const res = await desktop.brandList();
          if (!alive) return;
          if (Array.isArray(res?.brands)) list = res.brands;
          if (typeof res?.activeId === 'string') curActive = res.activeId;
          setBrands(list);
          setActiveId(curActive);
        } catch (err) {
          if (alive) setError(plainError(err) || 'Could not load saved brand kits.');
        }
      }
      if (!alive) return;
      const initial = list.find((b) => b.id === curActive) || list[0] || null;
      if (initial) {
        const norm = normalizeBrandKit(initial);
        setSelectedId(initial.id);
        setDraft(norm);
        setStyleRaw(norm.styleJson ? JSON.stringify(norm.styleJson, null, 2) : '');
        setIsNew(false);
      } else {
        setSelectedId('');
        setDraft(makeBlankDraft());
        setStyleRaw('');
        setIsNew(true);
      }
    };
    load();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, desktop]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const validation = useMemo(() => validateBrandKit(draft), [draft]);
  const previewBrand = useMemo(() => normalizeBrandKit(draft), [draft]);
  const styleValidation = useMemo(
    () => (styleRaw.trim() ? validateForensicStyle(styleRaw) : null),
    [styleRaw],
  );

  useEffect(() => {
    if (typeof draft.styleJson === 'string') return;
    setStyleRaw(draft.styleJson ? JSON.stringify(draft.styleJson, null, 2) : '');
  }, [selectedId, isNew, open]);

  if (!open) return null;

  const updateField = (key, value) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const updatePalette = (key, value) => {
    setDraft((prev) => ({
      ...prev,
      palette: { ...(prev.palette || DEFAULT_BRAND_PALETTE), [key]: value },
    }));
  };

  const selectBrand = (brand) => {
    setError('');
    setStatus('');
    setSelectedId(brand.id);
    setDraft(normalizeBrandKit(brand));
    setIsNew(false);
  };

  const startNew = () => {
    setError('');
    setStatus('');
    setSelectedId('');
    setDraft(makeBlankDraft());
    setIsNew(true);
  };

  const duplicateSelected = () => {
    setError('');
    setStatus('');
    const copyName = `${(draft.name || 'Brand').trim()} Copy`;
    setSelectedId('');
    setDraft({ ...draft, id: '', name: copyName });
    setIsNew(true);
  };

  const handleSave = async () => {
    setError('');
    setStatus('');
    if (!validation.ok) {
      setError(validation.errors.join(' '));
      return;
    }
    setBusy('save');
    try {
      let nextBrands = brands;
      let savedBrand = normalizeBrandKit(draft, { id: isNew ? `brand-${Date.now().toString(36)}` : draft.id });
      let nextActive = activeId;

      if (onSaveBrand) {
        const res = await onSaveBrand(draft, isNew);
        if (res?.brand) savedBrand = res.brand;
        if (Array.isArray(res?.brands)) nextBrands = res.brands;
        else nextBrands = isNew ? [...brands, savedBrand] : brands.map((b) => (b.id === savedBrand.id ? savedBrand : b));
        if (typeof res?.activeId === 'string') nextActive = res.activeId;
      } else if (isNew && desktop?.brandCreate) {
        const res = await desktop.brandCreate(draft);
        savedBrand = res.brand;
        nextBrands = res.brands;
        nextActive = res.activeId ?? nextActive;
      } else if (!isNew && desktop?.brandUpdate) {
        const res = await desktop.brandUpdate(draft.id, draft);
        savedBrand = res.brand;
        nextBrands = res.brands;
        nextActive = res.activeId ?? nextActive;
      } else {
        nextBrands = isNew ? [...brands, savedBrand] : brands.map((b) => (b.id === savedBrand.id ? savedBrand : b));
      }

      setBrands(nextBrands);
      setActiveId(nextActive);
      setSelectedId(savedBrand.id);
      setDraft(normalizeBrandKit(savedBrand));
      setIsNew(false);
      onChange?.({ brands: nextBrands, activeId: nextActive });
      setStatus(`Saved "${savedBrand.name}".`);
    } catch (err) {
      setError(plainError(err) || 'Could not save this brand kit.');
    } finally {
      setBusy('');
    }
  };

  const handleDelete = async (id) => {
    if (!id) return;
    setError('');
    setStatus('');
    setBusy('delete');
    try {
      let nextBrands = brands.filter((b) => b.id !== id);
      let nextActive = activeId === id ? '' : activeId;
      if (onDeleteBrand) {
        const res = await onDeleteBrand(id);
        if (Array.isArray(res?.brands)) nextBrands = res.brands;
        if (typeof res?.activeId === 'string') nextActive = res.activeId;
      } else if (desktop?.brandRemove) {
        const res = await desktop.brandRemove(id);
        nextBrands = res.brands;
        nextActive = res.activeId;
      }
      setBrands(nextBrands);
      setActiveId(nextActive);
      onChange?.({ brands: nextBrands, activeId: nextActive });
      const fallback = nextBrands[0] || null;
      if (fallback) {
        selectBrand(fallback);
      } else {
        startNew();
      }
      setStatus('Deleted brand kit.');
    } catch (err) {
      setError(plainError(err) || 'Could not delete that brand kit.');
    } finally {
      setBusy('');
    }
  };

  const handleSetActive = async (id) => {
    if (!id) return;
    setError('');
    setStatus('');
    setBusy('active');
    try {
      let nextActive = id;
      let nextBrands = brands;
      if (onSetActive) {
        const res = await onSetActive(id);
        if (typeof res?.activeId === 'string') nextActive = res.activeId;
        if (Array.isArray(res?.brands)) nextBrands = res.brands;
      } else if (desktop?.brandSetActive) {
        const res = await desktop.brandSetActive(id);
        nextActive = res.activeId;
        if (Array.isArray(res?.brands)) nextBrands = res.brands;
      }
      setActiveId(nextActive);
      setBrands(nextBrands);
      onChange?.({ brands: nextBrands, activeId: nextActive });
      setStatus('Updated active brand kit.');
    } catch (err) {
      setError(plainError(err) || 'Could not set active brand.');
    } finally {
      setBusy('');
    }
  };

  const handlePickLogo = async () => {
    const picker = onPickLogo || desktop?.pickLogoFile || desktop?.pickImage;
    if (!picker) return;
    setError('');
    try {
      const picked = await picker();
      const filePath = typeof picked === 'string' ? picked : (picked?.path || picked?.file || '');
      if (filePath) updateField('logoPath', filePath);
    } catch (err) {
      setError(plainError(err) || 'Could not pick a logo picture.');
    }
  };

  const handleApplyToCut = async () => {
    setError('');
    setStatus('');
    if (!validation.ok) {
      setError(validation.errors.join(' '));
      return;
    }
    setBusy('apply');
    try {
      const commands = brandApplyCommands(cut, previewBrand);
      if (onApplyToCut) {
        await onApplyToCut(previewBrand, commands);
      }
      setStatus(`Applied "${previewBrand.name}" styles to the current timeline cut.`);
    } catch (err) {
      setError(plainError(err) || 'Could not apply this brand to the current cut.');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="rp-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div
        className="rp-modal w4-modal w4-brand-kit"
        role="dialog"
        aria-modal="true"
        aria-label="Brand kits"
        style={{ width: 'min(920px, 100%)', maxHeight: 'min(calc(100vh - var(--flows-header, 56px) - 28px), 820px)' }}
      >
        <header className="rp-head">
          <div>
            <h2>Brand kits</h2>
            <p className="rp-sub">
              Save colours, local fonts, caption looks, and channel details so every edit and motion graphic stays on-brand.
            </p>
          </div>
          <button type="button" className="rp-close" aria-label="Close brand kits" onClick={onClose}>
            <LineIcon name="close" size={15} />
          </button>
        </header>

        {error && <div className="rp-error" role="alert">{error}</div>}
        {status && <div className="rp-status" role="status"><span>{status}</span></div>}

        <div
          className="rp-list"
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(210px, 240px) minmax(0, 1fr)',
            gap: 16,
            alignItems: 'start',
          }}
        >
          {/* Left column: saved brands list */}
          <aside className="rp-group" style={{ gap: 8 }}>
            <button type="button" className="rp-btn primary" onClick={startNew} style={{ width: '100%' }}>
              <LineIcon name="plus" size={14} /> New brand kit
            </button>

            {brands.length === 0 && (
              <p style={{ margin: '6px 2px', fontSize: 12.5, color: 'var(--st-dim, var(--muted, #929aa8))' }}>
                No brand kits saved yet. Fill in the details on the right and click Save brand.
              </p>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {brands.map((brand) => {
                const isSelected = !isNew && brand.id === selectedId;
                const isActive = brand.id === activeId;
                return (
                  <button
                    key={brand.id}
                    type="button"
                    onClick={() => selectBrand(brand)}
                    style={{
                      textAlign: 'left',
                      padding: '9px 10px',
                      borderRadius: 10,
                      border: `1px solid ${isSelected ? 'var(--st-gold, var(--accent, #e6b84c))' : 'var(--st-line, var(--line, rgb(255 255 255 / 0.1)))'}`,
                      backgroundColor: isSelected ? 'var(--st-gold-wash, rgb(230 184 76 / 0.13))' : 'var(--st-panel, var(--panel, #13151c))',
                      color: 'var(--st-text, var(--ink, #f0f2f6))',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <strong style={{ fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {brand.name}
                      </strong>
                      {isActive && (
                        <span style={{ fontSize: 10.5, fontWeight: 700, padding: '1px 6px', borderRadius: 999, backgroundColor: 'var(--st-gold, var(--accent, #e6b84c))', color: 'var(--st-gold-ink, #171104)' }}>
                          Active
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      {[brand.palette?.primary, brand.palette?.background, brand.palette?.text, brand.palette?.accent].map((hex, i) => (
                        <span
                          key={i}
                          style={{
                            width: 12,
                            height: 12,
                            borderRadius: 999,
                            backgroundColor: hex || '#888888',
                            border: '1px solid rgb(255 255 255 / 0.25)',
                          }}
                        />
                      ))}
                      {brand.handle && (
                        <span style={{ fontSize: 11.5, color: 'var(--st-dim, var(--muted, #929aa8))', marginLeft: 'auto' }}>
                          {brand.handle}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right column: live banner preview + editor */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
            {/* Live brand banner preview */}
            <div
              aria-label="Live brand preview"
              style={{
                borderRadius: 12,
                padding: '18px 20px',
                backgroundColor: previewBrand.palette.background,
                color: previewBrand.palette.text,
                border: `2px solid ${previewBrand.palette.primary}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 14,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '0.08em', color: previewBrand.palette.accent, textTransform: 'uppercase' }}>
                  {previewBrand.handle || '@yourchannel'}
                </div>
                <div style={{ fontSize: 24, fontWeight: 800, fontFamily: `"${previewBrand.headingFont}", Arial, sans-serif`, marginTop: 2 }}>
                  {previewBrand.name}
                </div>
                <div style={{ fontSize: 13, opacity: 0.88, fontFamily: `"${previewBrand.bodyFont}", Arial, sans-serif`, marginTop: 2 }}>
                  {previewBrand.tagline || 'Caption preview in your chosen body font'}
                </div>
              </div>
              {previewBrand.cta && (
                <span
                  style={{
                    padding: '8px 14px',
                    borderRadius: 999,
                    backgroundColor: previewBrand.palette.primary,
                    color: previewBrand.palette.background,
                    fontWeight: 700,
                    fontSize: 13,
                    fontFamily: `"${previewBrand.bodyFont}", Arial, sans-serif`,
                  }}
                >
                  {previewBrand.cta}
                </span>
              )}
            </div>

            {/* Identity fields */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                <span>Brand name</span>
                <input
                  type="text"
                  placeholder="My Channel"
                  value={draft.name}
                  onChange={(e) => updateField('name', e.target.value)}
                  style={INPUT_STYLE}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                <span>Channel handle</span>
                <input
                  type="text"
                  placeholder="@mychannel"
                  value={draft.handle}
                  onChange={(e) => updateField('handle', e.target.value)}
                  style={INPUT_STYLE}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                <span>Call to action</span>
                <input
                  type="text"
                  placeholder="Follow for Part 2"
                  value={draft.cta}
                  onChange={(e) => updateField('cta', e.target.value)}
                  style={INPUT_STYLE}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                <span>Logo picture (local file)</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="text"
                    placeholder="Choose a local PNG or JPG…"
                    value={draft.logoPath}
                    onChange={(e) => updateField('logoPath', e.target.value)}
                    style={INPUT_STYLE}
                  />
                  <button type="button" className="rp-btn" onClick={handlePickLogo} style={{ flexShrink: 0 }}>
                    Choose…
                  </button>
                </div>
              </label>
            </div>

            {/* 4 Palette swatches */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}>
              {SWATCH_FIELDS.map(([key, label]) => {
                const value = draft.palette?.[key] || DEFAULT_BRAND_PALETTE[key];
                const pickerValue = /^#[0-9A-Fa-f]{6}$/.test(value) ? value : DEFAULT_BRAND_PALETTE[key];
                return (
                  <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                    <span>{label}</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="color"
                        aria-label={`${label} colour picker`}
                        value={pickerValue}
                        onChange={(e) => updatePalette(key, e.target.value.toUpperCase())}
                        style={{ width: 32, height: 32, padding: 0, border: 'none', backgroundColor: 'transparent', cursor: 'pointer' }}
                      />
                      <input
                        type="text"
                        aria-label={`${label} hex colour`}
                        value={value}
                        onChange={(e) => updatePalette(key, e.target.value)}
                        style={INPUT_STYLE}
                      />
                    </div>
                  </label>
                );
              })}
            </div>

            {/* Fonts & caption style */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                <span>Heading font</span>
                <select
                  aria-label="Heading font"
                  value={draft.headingFont}
                  onChange={(e) => updateField('headingFont', e.target.value)}
                  style={SELECT_STYLE}
                >
                  {STUDIO_FONTS.map((font) => (
                    <option key={font} value={font}>{font}</option>
                  ))}
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                <span>Body font</span>
                <select
                  aria-label="Body font"
                  value={draft.bodyFont}
                  onChange={(e) => updateField('bodyFont', e.target.value)}
                  style={SELECT_STYLE}
                >
                  {STUDIO_FONTS.map((font) => (
                    <option key={font} value={font}>{font}</option>
                  ))}
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                <span>Caption style</span>
                <select
                  aria-label="Caption style"
                  value={draft.captionStyle}
                  onChange={(e) => updateField('captionStyle', e.target.value)}
                  style={SELECT_STYLE}
                >
                  {Object.entries(HOUSE_STYLES).map(([id, def]) => (
                    <option key={id} value={id}>{def.name}</option>
                  ))}
                </select>
              </label>
            </div>

            {/* Intro & outro timing */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                <span>Intro length (seconds)</span>
                <input
                  type="number"
                  min={0}
                  max={15}
                  step={0.5}
                  value={draft.introSeconds}
                  onChange={(e) => updateField('introSeconds', e.target.value)}
                  style={INPUT_STYLE}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                <span>Outro length (seconds)</span>
                <input
                  type="number"
                  min={0}
                  max={15}
                  step={0.5}
                  value={draft.outroSeconds}
                  onChange={(e) => updateField('outroSeconds', e.target.value)}
                  style={INPUT_STYLE}
                />
              </label>
            </div>

            {/* 7-Layer Forensic style.json & Brand-Capture token slot */}
            <div
              style={{
                borderRadius: 10,
                border: '1px solid var(--st-line-strong, var(--line, rgb(255 255 255 / 0.14)))',
                backgroundColor: 'var(--st-panel, var(--panel, #13151c))',
                padding: '10px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 12.5 }}>7-Layer Forensic style.json</strong>
                  {draft.styleJson && (
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        padding: '2px 7px',
                        borderRadius: 999,
                        backgroundColor: 'var(--st-gold-wash, rgb(230 184 76 / 0.16))',
                        color: 'var(--st-text, var(--ink, #f0f2f6))',
                      }}
                    >
                      Locked · {(draft.styleJson.palette?.colors || []).length} colours · {(draft.styleJson.palette?.banned_hues || []).length} banned hues
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="rp-btn"
                    onClick={() => setCaptureOpen((v) => !v)}
                    style={{ fontSize: 11.5, padding: '4px 8px' }}
                  >
                    {captureOpen ? 'Hide CSS capture' : 'Capture from CSS/HTML'}
                  </button>
                  <button
                    type="button"
                    className="rp-btn"
                    onClick={() => setStyleOpen((v) => !v)}
                    style={{ fontSize: 11.5, padding: '4px 8px' }}
                  >
                    {styleOpen ? 'Hide style.json' : (draft.styleJson ? 'Edit style.json' : 'Attach style.json')}
                  </button>
                </div>
              </div>

              {captureOpen && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <textarea
                    rows={4}
                    aria-label="Paste CSS or HTML brand tokens"
                    placeholder="Paste CSS variables (:root { --bg: #F4F4F4; --accent: #F23533; }) or HTML snippet to extract brand palette & starter style.json…"
                    value={captureCssRaw}
                    onChange={(e) => setCaptureCssRaw(e.target.value)}
                    style={{ ...INPUT_STYLE, fontFamily: 'Consolas, monospace', fontSize: 11.5, resize: 'vertical' }}
                  />
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="rp-btn primary"
                      disabled={!captureCssRaw.trim()}
                      onClick={() => {
                        const cap = brandCaptureFromCss(captureCssRaw, { name: draft.name });
                        setDraft((prev) => ({
                          ...prev,
                          palette: { ...prev.palette, ...cap.palette },
                          styleJson: cap.styleJson,
                        }));
                        setStyleRaw(JSON.stringify(cap.styleJson, null, 2));
                        setStyleOpen(true);
                        setCaptureOpen(false);
                        setStatus(`Captured ${cap.hexCount} hex tokens & ${cap.cssVarCount} CSS variables into style.json.`);
                      }}
                      style={{ fontSize: 11.5, padding: '4px 10px' }}
                    >
                      Extract brand tokens
                    </button>
                  </div>
                </div>
              )}

              {styleOpen && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <textarea
                    rows={6}
                    aria-label="Forensic style.json"
                    placeholder='Paste 7-layer forensic style.json (medium, palette, lighting_and_atmosphere, composition_and_camera, materials_and_geometry, typography, reproduction_guardrails)…'
                    value={styleRaw}
                    onChange={(e) => {
                      const next = e.target.value;
                      setStyleRaw(next);
                      if (!next.trim()) {
                        updateField('styleJson', null);
                        return;
                      }
                      try {
                        const parsed = JSON.parse(next);
                        updateField('styleJson', parsed);
                      } catch {
                        updateField('styleJson', next);
                      }
                    }}
                    style={{ ...INPUT_STYLE, fontFamily: 'Consolas, monospace', fontSize: 11.5, resize: 'vertical' }}
                  />
                  {styleValidation && (
                    <div style={{ fontSize: 11.5, color: styleValidation.ok ? 'var(--st-dim, var(--muted, #929aa8))' : 'var(--st-danger, #f87171)' }}>
                      {styleValidation.ok
                        ? `Valid 7-layer style.json · dominance ${styleValidation.stats.dominanceSum}% · ${styleValidation.stats.bannedHueCount} banned hues · ${styleValidation.stats.seedWords} seed words`
                        : styleValidation.errors[0]}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="rp-btn"
                      disabled={!draft.styleJson || !styleValidation?.ok}
                      onClick={() => {
                        const tokens = extractStyleTokens(draft.styleJson);
                        if (tokens?.palette) {
                          setDraft((prev) => ({ ...prev, palette: { ...prev.palette, ...tokens.palette } }));
                          setStatus('Synced Brand Kit palette swatches from style.json.');
                        }
                      }}
                      style={{ fontSize: 11.5, padding: '4px 8px' }}
                    >
                      Sync palette from style.json
                    </button>
                    <button
                      type="button"
                      className="rp-btn"
                      onClick={() => {
                        if (navigator?.clipboard?.writeText) {
                          navigator.clipboard.writeText(FORENSIC_EXTRACTION_PROMPT).catch(() => {});
                        }
                        setStatus('Copied 7-layer forensic extraction prompt.');
                      }}
                      style={{ fontSize: 11.5, padding: '4px 8px' }}
                    >
                      Copy extraction prompt
                    </button>
                    {styleRaw.trim() && (
                      <button
                        type="button"
                        className="rp-btn"
                        onClick={() => {
                          setStyleRaw('');
                          updateField('styleJson', null);
                          setStatus('Cleared style.json slot.');
                        }}
                        style={{ fontSize: 11.5, padding: '4px 8px' }}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Editor actions */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', paddingTop: 4 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {!isNew && selectedId && (
                  <>
                    <button type="button" className="rp-btn" disabled={!!busy} onClick={duplicateSelected}>
                      Duplicate
                    </button>
                    <button
                      type="button"
                      className="rp-btn"
                      disabled={!!busy || activeId === selectedId}
                      onClick={() => handleSetActive(selectedId)}
                    >
                      {activeId === selectedId ? 'Active brand' : 'Set as active'}
                    </button>
                    <button
                      type="button"
                      className="rp-btn"
                      disabled={!!busy}
                      onClick={() => handleDelete(selectedId)}
                    >
                      <LineIcon name="trash" size={13} /> Delete
                    </button>
                  </>
                )}
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {(cut || onApplyToCut) && (
                  <button type="button" className="rp-btn" disabled={!!busy || !validation.ok} onClick={handleApplyToCut}>
                    Apply to current cut
                  </button>
                )}
                <button type="button" className="rp-btn primary" disabled={!!busy} onClick={handleSave}>
                  {busy === 'save' ? 'Saving…' : (isNew ? 'Create brand' : 'Save changes')}
                </button>
              </div>
            </div>
          </div>
        </div>

        <footer className="rp-foot">
          <span>Brand kits are stored locally on this computer and use Studio&apos;s bundled fonts.</span>
          <button type="button" className="rp-btn" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
