import './project-tools.css';
import { useCallback, useEffect, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { plainError } from './plain-error.mjs';

function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1).replace(/\.0$/, '')} MB`;
  return `${(n / 1024 ** 3).toFixed(2).replace(/\.00$/, '')} GB`;
}

export default function StorageManagerModal({
  open,
  onClose,
  desktop,
  onOpenModelsFolder,
}) {
  const [analysis, setAnalysis] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [cacheNote, setCacheNote] = useState('');
  const [pruneNote, setPruneNote] = useState('');
  const [includeIntermediates, setIncludeIntermediates] = useState(false);

  const loadStorage = useCallback(async () => {
    if (!desktop?.storageAnalyze) return;
    setLoading(true);
    setError('');
    try {
      const res = await desktop.storageAnalyze();
      setAnalysis(res || null);
    } catch (err) {
      setError(plainError(err) || 'Could not inspect storage usage.');
    } finally {
      setLoading(false);
    }
  }, [desktop]);

  useEffect(() => {
    if (!open) return undefined;
    setError('');
    setCacheNote('');
    setPruneNote('');
    loadStorage();
    return undefined;
  }, [open, loadStorage]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const safeCache = analysis?.safeCache || { totalBytes: 0, sizeLabel: '0 B', fileCount: 0, items: [] };
  const proj = analysis?.projectBreakdown || {
    totalBytes: 0,
    sizeLabel: '0 B',
    protectedCount: 0,
    keptFinals: { bytes: 0, sizeLabel: '0 B', count: 0, files: [] },
    intermediates: { bytes: 0, sizeLabel: '0 B', count: 0, files: [] },
    unpickedTakes: { bytes: 0, sizeLabel: '0 B', count: 0, files: [] },
  };
  const models = analysis?.models || { totalBytes: 0, sizeLabel: '0 B', fileCount: 0, sources: [], recordedPacks: [] };

  const tier2Total = Math.max(0, proj.totalBytes || (proj.keptFinals.bytes + proj.intermediates.bytes + proj.unpickedTakes.bytes));
  const pct = (part) => (tier2Total > 0 ? Math.max(part > 0 ? 4 : 0, Math.round((part / tier2Total) * 100)) : 0);
  const keptPct = pct(proj.keptFinals.bytes);
  const intermPct = pct(proj.intermediates.bytes);
  const unpickedPct = pct(proj.unpickedTakes.bytes);

  const pruneTargetCount = (proj.unpickedTakes?.count || 0) + (includeIntermediates ? (proj.intermediates?.count || 0) : 0);
  const pruneTargetBytes = (proj.unpickedTakes?.bytes || 0) + (includeIntermediates ? (proj.intermediates?.bytes || 0) : 0);

  const handleCleanCache = async () => {
    if (!desktop?.storageCleanCache) return;
    setBusy('cache');
    setError('');
    setCacheNote('');
    try {
      const res = await desktop.storageCleanCache();
      if (res?.analysis) setAnalysis(res.analysis);
      else await loadStorage();
      const label = res?.sizeLabel || formatBytes(res?.freedBytes || 0);
      const leftNote = res?.left ? ` (${res.left} in-use file${res.left === 1 ? '' : 's'} stayed)` : '';
      setCacheNote(`${label} freed.${leftNote}`);
    } catch (err) {
      setError(plainError(err) || 'Could not clean the safe cache.');
    } finally {
      setBusy('');
    }
  };

  const handlePruneUnpicked = async () => {
    if (!desktop?.storagePruneUnpicked) return;
    setBusy('prune');
    setError('');
    setPruneNote('');
    try {
      const res = await desktop.storagePruneUnpicked({ includeIntermediates });
      if (res?.analysis) setAnalysis(res.analysis);
      else await loadStorage();
      const label = res?.sizeLabel || formatBytes(res?.freedBytes || 0);
      const count = Number(res?.trashedCount) || 0;
      setPruneNote(
        count > 0
          ? `${label} moved to Recycle Bin (${count} file${count === 1 ? '' : 's'}). Nothing was permanently deleted.`
          : 'Everything left in this project is protected and stayed untouched.',
      );
    } catch (err) {
      setError(plainError(err) || 'Could not move unpicked takes to the Recycle Bin.');
    } finally {
      setBusy('');
    }
  };

  const openModelsDir = async () => {
    if (!analysis?.modelsFolder || !desktop?.showFolder) return;
    try {
      await desktop.showFolder(analysis.modelsFolder);
    } catch (err) {
      setError(plainError(err) || 'Could not open the models folder.');
    }
  };

  return (
    <div className="sm-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="sm-modal" role="dialog" aria-modal="true" aria-labelledby="sm-title">
        <div className="sm-head">
          <div>
            <h2 id="sm-title">Storage &amp; cleanup</h2>
            <p className="sm-sub">
              {analysis
                ? `Total scanned: ${analysis.sizeLabel || formatBytes(analysis.totalBytes)}. Clean safe caches or recycle unpicked takes without risking chosen work.`
                : 'Checking cache, project files, and local AI models on this computer…'}
            </p>
          </div>
          <div className="sm-head-actions">
            <button
              type="button"
              className="sm-btn"
              disabled={loading || !!busy}
              onClick={loadStorage}
              title="Re-scan disk usage"
            >
              <LineIcon name="refresh" size={14} />
              <span>{loading ? 'Scanning…' : 'Refresh'}</span>
            </button>
            <button type="button" className="sm-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
              <LineIcon name="close" size={16} />
            </button>
          </div>
        </div>

        {error && <div className="sm-alert" role="alert"><LineIcon name="alert" size={15} /><span>{error}</span></div>}

        <div className="sm-body">
          {/* Tier 1: Safe Cache */}
          <section className="sm-tier" aria-labelledby="sm-tier-cache">
            <div className="sm-tier-head">
              <div>
                <div className="sm-tier-title-row">
                  <h3 id="sm-tier-cache">Safe Cache</h3>
                  <span className="sm-badge safe">Tier 1 · Safe anytime</span>
                </div>
                <p className="sm-tier-desc">
                  Temporary files Studio rebuilds automatically (preview caches, finished job scratch, old logs, and downloaded installers).
                </p>
              </div>
              <strong className="sm-tier-total">{safeCache.sizeLabel || formatBytes(safeCache.totalBytes)}</strong>
            </div>

            {safeCache.items?.length > 0 ? (
              <ul className="sm-list">
                {safeCache.items.map((item) => (
                  <li key={item.key} className="sm-list-row">
                    <div className="sm-list-label">
                      <strong>{item.label}</strong>
                      <small>{item.files} file{item.files === 1 ? '' : 's'}</small>
                    </div>
                    <span className="sm-list-size">{item.sizeLabel || formatBytes(item.bytes)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sm-empty-note">Your safe cache is already clean.</p>
            )}

            <div className="sm-tier-actions">
              <button
                type="button"
                className="sm-btn primary"
                disabled={busy === 'cache' || loading || safeCache.totalBytes <= 0}
                onClick={handleCleanCache}
              >
                <LineIcon name="trash" size={14} />
                <span>{busy === 'cache' ? 'Cleaning…' : 'Clean safe cache'}</span>
              </button>
              {cacheNote && <span className="sm-status" role="status">{cacheNote}</span>}
            </div>
          </section>

          {/* Tier 2: Project & Film Space */}
          <section className="sm-tier" aria-labelledby="sm-tier-project">
            <div className="sm-tier-head">
              <div>
                <div className="sm-tier-title-row">
                  <h3 id="sm-tier-project">Project &amp; Film Space</h3>
                  <span className="sm-badge info">Tier 2 · Protected by Recycle Bin</span>
                </div>
                <p className="sm-tier-desc">
                  Chosen takes, stills, scripts, cuts, and exports stay protected. Only unpicked alternates are ever offered for cleanup.
                </p>
              </div>
              <strong className="sm-tier-total">{proj.sizeLabel || formatBytes(tier2Total)}</strong>
            </div>

            {tier2Total > 0 ? (
              <>
                <div className="sm-bar" role="img" aria-label={`Protected ${proj.keptFinals.sizeLabel}, Intermediates ${proj.intermediates.sizeLabel}, Unpicked takes ${proj.unpickedTakes.sizeLabel}`}>
                  {keptPct > 0 && <span className="sm-bar-seg kept" style={{ width: `${keptPct}%` }} />}
                  {intermPct > 0 && <span className="sm-bar-seg interm" style={{ width: `${intermPct}%` }} />}
                  {unpickedPct > 0 && <span className="sm-bar-seg unpicked" style={{ width: `${unpickedPct}%` }} />}
                </div>
                <div className="sm-legend">
                  <div className="sm-legend-item">
                    <i className="sm-swatch kept" aria-hidden="true" />
                    <div>
                      <strong>Protected / Kept</strong>
                      <span>{proj.keptFinals.sizeLabel} · {proj.keptFinals.count} file{proj.keptFinals.count === 1 ? '' : 's'} (never touched)</span>
                    </div>
                  </div>
                  <div className="sm-legend-item">
                    <i className="sm-swatch interm" aria-hidden="true" />
                    <div>
                      <strong>Intermediates</strong>
                      <span>{proj.intermediates.sizeLabel} · {proj.intermediates.count} file{proj.intermediates.count === 1 ? '' : 's'}</span>
                    </div>
                  </div>
                  <div className="sm-legend-item">
                    <i className="sm-swatch unpicked" aria-hidden="true" />
                    <div>
                      <strong>Unpicked takes</strong>
                      <span>{proj.unpickedTakes.sizeLabel} · {proj.unpickedTakes.count} file{proj.unpickedTakes.count === 1 ? '' : 's'}</span>
                    </div>
                  </div>
                </div>

                {proj.intermediates.count > 0 && (
                  <label className="sm-checkbox">
                    <input
                      type="checkbox"
                      checked={includeIntermediates}
                      onChange={(e) => setIncludeIntermediates(e.target.checked)}
                    />
                    <span>Also include raw intermediate clips ({proj.intermediates.sizeLabel})</span>
                  </label>
                )}

                <div className="sm-tier-actions">
                  <button
                    type="button"
                    className="sm-btn"
                    disabled={busy === 'prune' || loading || pruneTargetCount <= 0}
                    onClick={handlePruneUnpicked}
                  >
                    <LineIcon name="trash" size={14} />
                    <span>
                      {busy === 'prune'
                        ? 'Moving to Recycle Bin…'
                        : pruneTargetCount > 0
                          ? `Move unpicked takes to Recycle Bin (${formatBytes(pruneTargetBytes)})`
                          : 'Move unpicked takes to Recycle Bin'}
                    </span>
                  </button>
                  {pruneNote && <span className="sm-status" role="status">{pruneNote}</span>}
                </div>
              </>
            ) : (
              <p className="sm-empty-note">Open or save a project or film to inspect its space breakdown and unpicked takes.</p>
            )}
          </section>

          {/* Tier 3: AI Models */}
          <section className="sm-tier" aria-labelledby="sm-tier-models">
            <div className="sm-tier-head">
              <div>
                <div className="sm-tier-title-row">
                  <h3 id="sm-tier-models">AI Models</h3>
                  <span className="sm-badge">Tier 3 · Local weights</span>
                </div>
                <p className="sm-tier-desc">
                  Local models across Studio, ComfyUI, Hugging Face, Ollama, and music tools. Manage or move them to another drive anytime.
                </p>
              </div>
              <strong className="sm-tier-total">{models.sizeLabel || formatBytes(models.totalBytes)}</strong>
            </div>

            {models.sources?.length > 0 ? (
              <ul className="sm-list">
                {models.sources.map((src) => (
                  <li key={src.key} className="sm-list-row">
                    <div className="sm-list-label">
                      <strong>{src.label}</strong>
                      <small className="sm-mono">{src.path}</small>
                    </div>
                    <span className="sm-list-size">{src.sizeLabel || formatBytes(src.bytes)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sm-empty-note">No local AI model folders found yet.</p>
            )}

            <div className="sm-tier-actions">
              {onOpenModelsFolder && (
                <button type="button" className="sm-btn" onClick={() => { onClose(); onOpenModelsFolder(); }}>
                  <LineIcon name="folder" size={14} />
                  <span>Models folder</span>
                </button>
              )}
              {analysis?.modelsFolder && desktop?.showFolder && (
                <button type="button" className="sm-btn" onClick={openModelsDir}>
                  <LineIcon name="external" size={14} />
                  <span>Open folder</span>
                </button>
              )}
            </div>
          </section>
        </div>

        <footer className="sm-foot">
          <span>Your keys, sign-ins, chosen takes, and exports are never deleted by Storage &amp; cleanup.</span>
          <button type="button" className="sm-btn" onClick={onClose}>Done</button>
        </footer>
      </section>
    </div>
  );
}
