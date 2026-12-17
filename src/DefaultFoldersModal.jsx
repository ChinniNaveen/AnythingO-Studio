import './project-tools.css';
import { useEffect, useState } from 'react';
import LineIcon from './LineIcon.jsx';

function formatFree(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let u = 0;
  while (n >= 1024 && u < units.length - 1) { n /= 1024; u += 1; }
  return `${n >= 100 ? Math.round(n) : n >= 10 ? n.toFixed(1) : n.toFixed(2)} ${units[u]} free`;
}

function normalizeRoots(data) {
  const list = Array.isArray(data?.roots) ? data.roots : [];
  return list.map((r) => ({
    key: r.key || r.id,
    label: r.label || r.key || r.id,
    description: r.description || r.note || '',
    path: r.path || '',
    defaultPath: r.defaultPath || '',
    isCustom: !!(r.isCustom ?? r.custom),
    freeBytes: Number.isFinite(r.freeBytes) ? r.freeBytes : null,
  }));
}

export default function DefaultFoldersModal({ open, onClose, desktop }) {
  const [roots, setRoots] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !desktop?.studioFoldersGet) return undefined;
    let alive = true;
    setLoading(true);
    setError('');
    desktop.studioFoldersGet()
      .then((res) => { if (alive) setRoots(normalizeRoots(res)); })
      .catch((err) => { if (alive) setError(err?.message || 'Could not load default folders.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, desktop]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const openFolder = async (folder) => {
    if (!folder || !desktop?.showFolder) return;
    setError('');
    try {
      const msg = await desktop.showFolder(folder);
      if (typeof msg === 'string' && msg) setError(msg);
    } catch (err) {
      setError(err?.message || 'Could not open that folder.');
    }
  };

  const changeFolder = async (row) => {
    if (!desktop?.studioFoldersSet) return;
    setError('');
    setBusyKey(row.key);
    try {
      let picked = '';
      if (desktop.pickFolder) {
        picked = await desktop.pickFolder(`Choose default folder for ${row.label}`, row.path || row.defaultPath || '');
        if (!picked) return;
      }
      const res = picked
        ? await desktop.studioFoldersSet(row.key, picked)
        : await desktop.studioFoldersSet(row.key);
      if (res?.roots) setRoots(normalizeRoots(res));
    } catch (err) {
      setError(err?.message || `Could not change the ${row.label} folder.`);
    } finally {
      setBusyKey('');
    }
  };

  const resetFolder = async (row) => {
    if (!desktop?.studioFoldersReset) return;
    setError('');
    setBusyKey(row.key);
    try {
      const res = await desktop.studioFoldersReset(row.key);
      if (res?.roots) setRoots(normalizeRoots(res));
    } catch (err) {
      setError(err?.message || `Could not reset the ${row.label} folder.`);
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="df-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="df-modal" role="dialog" aria-modal="true" aria-label="Default folders">
        <header className="df-head">
          <div>
            <h2>Default folders</h2>
            <p className="df-sub">Where AnythingO Studio saves new work when you do not choose another place.</p>
          </div>
          <button type="button" className="df-close" aria-label="Close default folders" onClick={onClose}>✕</button>
        </header>
        {error && <div className="df-error" role="alert">{error}</div>}
        <div className="df-list">
          {loading && !roots.length && <p className="df-empty">Checking folders…</p>}
          {roots.map((row) => {
            const free = formatFree(row.freeBytes);
            const isBusy = busyKey === row.key;
            return (
              <div key={row.key} className="df-row">
                <div className="df-info">
                  <div className="df-row-head">
                    <strong>{row.label}</strong>
                    {row.isCustom && <span className="df-badge">Custom</span>}
                    {free && <span className="df-free">{free}</span>}
                  </div>
                  {row.description && <p className="df-desc">{row.description}</p>}
                  <div className="df-path" title={row.path || row.defaultPath}>{row.path || row.defaultPath || 'Not set yet'}</div>
                </div>
                <div className="df-actions">
                  <button type="button" className="df-btn" disabled={!row.path || isBusy} onClick={() => openFolder(row.path)}>
                    <LineIcon name="folder" size={14} />Open
                  </button>
                  <button type="button" className="df-btn primary" disabled={isBusy} onClick={() => changeFolder(row)}>
                    Change…
                  </button>
                  {row.isCustom && (
                    <button type="button" className="df-btn" disabled={isBusy} onClick={() => resetFolder(row)}>
                      Reset
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <footer className="df-foot">
          <span>Changing a default folder applies to new items. Existing projects, films and files stay where they are.</span>
          <button type="button" className="df-btn" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
