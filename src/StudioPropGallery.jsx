import { useEffect, useMemo, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { STARTER_PRIMITIVES, STARTER_SET_PIECES, projectAssemblyIso } from './studio-prop-previews.mjs';
import { SET_TEMPLATES } from './studio-set-templates.mjs';

const CATEGORIES = ['All', 'Starter', 'Buildings', 'Furniture', 'Props', 'Lights'];
const POLY_CATEGORIES = ['All', 'Furniture', 'Props', 'Nature', 'Architecture', 'Vehicles'];

/** Pure React isometric SVG preview for any assembly's `parts[]` (zero WebGL contexts). */
export function AssemblyIsoSvg({ parts, width = 96, height = 64, className = 'ss-prop-svg' }) {
  const { viewBox, faces, shadow } = useMemo(() => projectAssemblyIso(parts, { width, height }), [parts, width, height]);
  return (
    <svg className={className} viewBox={viewBox} aria-hidden="true">
      <ellipse cx={shadow.cx} cy={shadow.cy} rx={shadow.rx} ry={shadow.ry} fill="currentColor" fillOpacity="0.16" />
      {faces.map((face, i) => (
        <polygon
          key={i}
          points={face.points}
          fill={face.fill}
          fillOpacity={face.opacity !== undefined ? face.opacity : (face.glow ? 0.96 : 1)}
          stroke={face.stroke}
          strokeWidth="0.55"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}

/** Crisp isometric SVG icon for box, wall, or imported GLB models. */
function PrimitiveIsoSvg({ kind, className = 'ss-prop-svg' }) {
  if (kind === 'box') {
    return <AssemblyIsoSvg className={className} parts={[{ at: [0, 0.5, 0], size: [1, 1, 1], color: '#7f9bb3' }]} />;
  }
  if (kind === 'wall') {
    return <AssemblyIsoSvg className={className} parts={[{ at: [0, 1.25, 0], size: [2.5, 2.5, 0.24], color: '#a89f91' }]} />;
  }
  return (
    <svg className={className} viewBox="0 0 96 64" aria-hidden="true">
      <ellipse cx="48" cy="54" rx="22" ry="5" fill="currentColor" fillOpacity="0.16" />
      <polygon points="48,10 72,22 48,34 24,22" fill="#9a86cf" fillOpacity="0.88" stroke="#5b468f" strokeWidth="1.1" strokeLinejoin="round" />
      <polygon points="24,22 48,34 48,54 24,42" fill="#7762b0" fillOpacity="0.88" stroke="#5b468f" strokeWidth="1.1" strokeLinejoin="round" />
      <polygon points="72,22 48,34 48,54 72,42" fill="#8974c2" fillOpacity="0.88" stroke="#5b468f" strokeWidth="1.1" strokeLinejoin="round" />
      <path d="M48,10 L48,34 M36,16 L60,28 M60,16 L36,28" stroke="#ede9fe" strokeOpacity="0.52" strokeWidth="0.9" fill="none" />
    </svg>
  );
}

/** Compact live thumbnail for placed props in Assets cards and the Scene Tree. */
export function PropThumb({ prop, library = [], thumbnails = {}, className = 'ss-prop-mini-thumb' }) {
  const matched = useMemo(() => {
    if (!prop?.name || !library?.length) return null;
    const base = prop.name.replace(/\s+copy$/i, '').trim().toLowerCase();
    return library.find((item) => item.name.toLowerCase() === base) || null;
  }, [prop?.name, library]);

  const pngSrc = matched?.thumbnail ? thumbnails[`./showcase-thumbs/${matched.thumbnail}`] : '';
  if (pngSrc) {
    return <span className={className} aria-hidden="true"><img src={pngSrc} alt="" loading="lazy" /></span>;
  }
  if (prop?.kind === 'assembly' && Array.isArray(prop.parts) && prop.parts.length) {
    return <span className={className} aria-hidden="true"><AssemblyIsoSvg parts={prop.parts} className="ss-prop-svg" /></span>;
  }
  return <span className={className} aria-hidden="true"><PrimitiveIsoSvg kind={prop?.kind || 'box'} className="ss-prop-svg" /></span>;
}

/**
 * Visual Prop & Set-Piece Preview Gallery for 3D Studio Assets.
 * Renders crisp zero-WebGL previews for starter primitives, general-purpose set pieces,
 * bundled showcase props, local project GLB models, and 1-click Poly Haven CC0 drop-in.
 */
export default function StudioPropGallery({
  library = [],
  thumbnails = {},
  disabled = false,
  atLimit = false,
  existingPropCount = 0,
  desktop = null,
  projectGlbs = [],
  polyModels = null,
  polyLoading = false,
  polyDownloadingId = '',
  polyError = '',
  onAddPrimitive,
  onAddAssembly,
  onApplySetTemplate,
  onImportGlb,
  onAddLocalGlb,
  onLoadPolyhaven,
  onAddPolyhaven,
}) {
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');
  const [polySearch, setPolySearch] = useState('');
  const [polyCategory, setPolyCategory] = useState('All');
  const [setsExpanded, setSetsExpanded] = useState(false);
  const [includeSetCrowds, setIncludeSetCrowds] = useState(false);
  const [pendingSet, setPendingSet] = useState(null);
  const confirmDialogRef = useRef(null);

  useEffect(() => {
    const dlg = confirmDialogRef.current;
    if (!dlg) return;
    if (pendingSet && !dlg.open) dlg.showModal();
    else if (!pendingSet && dlg.open) dlg.close();
  }, [pendingSet]);

  const requestApplySet = (template) => {
    if (disabled || !onApplySetTemplate) return;
    if (existingPropCount > 0) {
      setPendingSet(template);
      return;
    }
    onApplySetTemplate(template.id, {
      replaceProps: true,
      applyCrowds: includeSetCrowds && Boolean(template.defaultCrowds?.length),
    });
  };

  const confirmApplySet = (replaceProps) => {
    const target = pendingSet;
    setPendingSet(null);
    if (target) {
      onApplySetTemplate?.(target.id, {
        replaceProps,
        applyCrowds: includeSetCrowds && Boolean(target.defaultCrowds?.length),
      });
    }
  };

  const allBuiltIn = useMemo(() => {
    const primitives = STARTER_PRIMITIVES.map((item) => ({ ...item, source: 'primitive' }));
    const starters = STARTER_SET_PIECES.map((item) => ({ ...item, kind: 'assembly', source: 'starter' }));
    const showcase = (library || []).map((item) => ({
      id: `showcase:${item.thumbnail || item.name}`,
      name: item.name,
      category: item.category || 'Props',
      kind: 'assembly',
      parts: item.parts,
      thumbnail: item.thumbnail,
      credit: 'Original AnythingO Studio showcase geometry',
      source: 'showcase',
    }));
    return [...primitives, ...starters, ...showcase];
  }, [library]);

  const filteredBuiltIn = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allBuiltIn.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (!q) return true;
      return `${item.name} ${item.category} ${item.description || ''}`.toLowerCase().includes(q);
    });
  }, [allBuiltIn, category, query]);

  const filteredPoly = useMemo(() => {
    if (!Array.isArray(polyModels)) return [];
    const q = polySearch.trim().toLowerCase();
    const cat = polyCategory.toLowerCase();
    return polyModels.filter((item) => {
      const hay = `${item.name} ${(item.tags || []).join(' ')}`.toLowerCase();
      if (polyCategory !== 'All' && !hay.includes(cat)) return false;
      if (!q) return true;
      return hay.includes(q);
    }).slice(0, 30);
  }, [polyModels, polySearch, polyCategory]);

  const blocked = disabled || atLimit;

  const addBuiltIn = (item) => {
    if (blocked) return;
    if (item.source === 'primitive' && item.kind !== 'assembly') {
      onAddPrimitive?.(item.kind);
    } else {
      onAddAssembly?.({ name: item.name, parts: item.parts, credit: item.credit || 'Original AnythingO Studio geometry' });
    }
  };

  return (
    <div className="ss-prop-gallery-wrap">
      {onApplySetTemplate && (
        <div className="ss-sets-section" role="region" aria-label="One-click set templates">
          <div className="ss-sets-head">
            <div className="ss-sets-title">
              <strong>Sets</strong>
              <small>{SET_TEMPLATES.length} ready stages</small>
            </div>
            <label className="ss-sets-crowd-toggle" title="Include living background pedestrians or vehicles on supported outdoor sets">
              <input
                type="checkbox"
                checked={includeSetCrowds}
                disabled={disabled}
                onChange={(e) => setIncludeSetCrowds(e.target.checked)}
              />
              <span>Add background crowd</span>
            </label>
            <button
              type="button"
              className="ss-sets-toggle"
              aria-expanded={setsExpanded}
              onClick={() => setSetsExpanded((v) => !v)}
            >
              {setsExpanded ? 'Compact strip' : `All ${SET_TEMPLATES.length}`}
            </button>
          </div>
          <div className={setsExpanded ? 'ss-sets-grid' : 'ss-sets-strip'} aria-label="Set templates">
            {SET_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="ss-set-card"
                disabled={disabled}
                title={`${tpl.name} (${tpl.category}) — ${tpl.tagline || tpl.description || ''}`}
                aria-label={`Apply set ${tpl.name}`}
                onClick={() => requestApplySet(tpl)}
              >
                <span className="ss-set-card-art" aria-hidden="true">
                  <AssemblyIsoSvg parts={tpl.previewParts} width={112} height={72} />
                </span>
                <span className="ss-set-card-meta">
                  <b>{tpl.name}</b>
                  <small>{tpl.category}</small>
                </span>
              </button>
            ))}
          </div>
          <dialog
            ref={confirmDialogRef}
            className="ss-set-confirm-dialog"
            closedby="any"
            aria-labelledby="ss-set-confirm-title"
            onClose={() => setPendingSet(null)}
          >
            {pendingSet && (
              <div className="ss-set-confirm-body">
                <h3 id="ss-set-confirm-title">Apply “{pendingSet.name}” set?</h3>
                <p>
                  This scene already has {existingPropCount} {existingPropCount === 1 ? 'prop' : 'props'}.
                  Replace them with this set, or keep your current props and add the set alongside them?
                </p>
                <small className="ss-set-confirm-note">Characters and shots stay untouched. Ctrl+Z undoes in one step.</small>
                {Boolean(pendingSet.defaultCrowds?.length) && (
                  <label className="ss-check ss-set-confirm-crowd">
                    <input
                      type="checkbox"
                      checked={includeSetCrowds}
                      onChange={(e) => setIncludeSetCrowds(e.target.checked)}
                    />
                    Add background crowd ({pendingSet.defaultCrowds.reduce((n, g) => n + g.count, 0)} extras)
                  </label>
                )}
                <div className="ss-set-confirm-actions">
                  <button type="button" className="ss-set-confirm-primary" onClick={() => confirmApplySet(true)}>
                    Replace props
                  </button>
                  <button type="button" disabled={atLimit} onClick={() => confirmApplySet(false)}>
                    Keep &amp; add
                  </button>
                  <button type="button" onClick={() => setPendingSet(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </dialog>
        </div>
      )}

      <div className="ss-prop-search-row">
        <input
          type="search"
          aria-label="Filter built-in props"
          placeholder="Search props & set pieces…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="ss-prop-cats" role="group" aria-label="Prop categories">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            className={`ss-cat-chip${category === cat ? ' active' : ''}`}
            aria-pressed={category === cat}
            onClick={() => setCategory(cat)}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="ss-prop-gallery" aria-label="Visual prop library">
        {filteredBuiltIn.map((item) => {
          const thumbSrc = item.thumbnail ? thumbnails[`./showcase-thumbs/${item.thumbnail}`] : '';
          return (
            <div key={item.id} className="ss-prop-tile">
              <button
                type="button"
                className="ss-prop-tile-btn"
                disabled={blocked}
                title={item.description ? `${item.name} — ${item.description}` : `Add ${item.name}`}
                aria-label={`Add ${item.name}`}
                onClick={() => addBuiltIn(item)}
              >
                <span className="ss-prop-tile-art" aria-hidden="true">
                  {thumbSrc
                    ? <img src={thumbSrc} alt="" loading="lazy" />
                    : item.kind === 'assembly' && item.parts
                      ? <AssemblyIsoSvg parts={item.parts} />
                      : <PrimitiveIsoSvg kind={item.kind} />}
                </span>
                <span className="ss-prop-tile-meta">
                  <b>{item.name}</b>
                  <span className="ss-prop-tile-add" aria-hidden="true"><LineIcon name="plus" size={13} /></span>
                </span>
              </button>
            </div>
          );
        })}
        {filteredBuiltIn.length === 0 && (
          <small className="ss-prop-empty">No matching props in {category}.</small>
        )}
      </div>

      {desktop && (
        <div className="ss-prop-local-section">
          <div className="ss-prop-subhead">
            <strong>Your 3D models (GLB)</strong>
            <button type="button" disabled={blocked} onClick={onImportGlb}>
              <LineIcon name="plus" size={13} />Browse GLB…
            </button>
          </div>
          {projectGlbs.length > 0 && (
            <div className="ss-prop-gallery ss-prop-glb-grid" aria-label="Project 3D models">
              {projectGlbs.map((file) => (
                <div key={file.path} className="ss-prop-tile">
                  <button
                    type="button"
                    className="ss-prop-tile-btn"
                    disabled={blocked}
                    title={file.path}
                    aria-label={`Add ${file.name}`}
                    onClick={() => onAddLocalGlb?.(file)}
                  >
                    <span className="ss-prop-tile-art" aria-hidden="true">
                      <PrimitiveIsoSvg kind="glb" />
                    </span>
                    <span className="ss-prop-tile-meta">
                      <b>{file.name.replace(/\.glb$/i, '')}</b>
                      {file.sizeLabel && <small>{file.sizeLabel}</small>}
                    </span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {desktop && (
        <details className="ss-card ss-poly-section">
          <summary>Find models on Poly Haven</summary>
          <p className="hint">Browse free CC0 3D models from Poly Haven and add them straight to your scene in one click. Enable the free Poly Haven plugin in Plugins first.</p>
          <div className="ss-row">
            <button type="button" disabled={polyLoading} onClick={onLoadPolyhaven}>
              {polyLoading ? 'Loading…' : polyModels ? 'Refresh models' : 'Load free models'}
            </button>
          </div>
          {polyError && <p className="hint" role="alert">{polyError}</p>}
          {polyModels && (
            <>
              <label>Search models
                <input
                  value={polySearch}
                  onChange={(e) => setPolySearch(e.target.value)}
                  placeholder="Search by name or material"
                />
              </label>
              <div className="ss-prop-cats" role="group" aria-label="Poly Haven categories">
                {POLY_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`ss-cat-chip${polyCategory === cat ? ' active' : ''}`}
                    aria-pressed={polyCategory === cat}
                    onClick={() => setPolyCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <div className="ss-poly-grid">
                {filteredPoly.map((item) => {
                  const busyThis = polyDownloadingId === item.id;
                  return (
                    <div className="ss-poly-card" key={item.id}>
                      <div className="ss-poly-thumb">
                        {item.thumbnail
                          ? <img src={item.thumbnail} alt="" loading="lazy" />
                          : <PrimitiveIsoSvg kind="glb" />}
                        <span className="ss-poly-badge">CC0</span>
                      </div>
                      <div className="ss-poly-meta">
                        <b title={item.name}>{item.name}</b>
                        <a
                          className="ss-poly-ext"
                          href={`https://polyhaven.com/a/${encodeURIComponent(item.id)}`}
                          target="_blank"
                          rel="noreferrer"
                          title={`Open ${item.name} on Poly Haven`}
                          aria-label={`Open ${item.name} on Poly Haven`}
                        >
                          ↗
                        </a>
                      </div>
                      <button
                        type="button"
                        className="ss-poly-add"
                        disabled={blocked || Boolean(polyDownloadingId)}
                        onClick={() => onAddPolyhaven?.(item)}
                      >
                        {busyThis ? 'Adding…' : 'Add to scene'}
                      </button>
                    </div>
                  );
                })}
              </div>
              <small className="hint">Showing up to 30 CC0 models. Downloaded once and cached for reuse.</small>
            </>
          )}
        </details>
      )}
    </div>
  );
}
