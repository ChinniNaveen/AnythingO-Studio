import './project-tools.css';
import { useEffect, useMemo, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { plainError } from './plain-error.mjs';

const KIND_ORDER = ['project', 'film', 'cut', 'scene', 'file'];
const KIND_TABS = [
  ['all', 'All'],
  ['project', 'Project'],
  ['film', 'Film'],
  ['cut', 'Editor Cut'],
  ['scene', '3D Scene'],
];

const samePath = (a, b) => String(a || '').replaceAll('/', '\\').toLowerCase() === String(b || '').replaceAll('/', '\\').toLowerCase();

export default function RestorePointsModal({ open, onClose, desktop, initialTargetFile = '', onRestored }) {
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('all');
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState(null); // { text, folder? }

  const loadList = async () => {
    if (!desktop?.restorePointsList) return;
    setLoading(true);
    setError('');
    try {
      const res = await desktop.restorePointsList();
      const list = Array.isArray(res?.groups) ? res.groups : [];
      list.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
      setGroups(list);
      if (initialTargetFile) {
        const hit = list.find((g) => samePath(g.targetFile, initialTargetFile));
        if (hit) setActiveTab(hit.kind);
      }
    } catch (err) {
      setError(plainError(err) || 'Could not load earlier versions.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return undefined;
    setStatus(null);
    setActiveTab('all');
    loadList();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, desktop, initialTargetFile]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const counts = useMemo(() => {
    const map = { all: 0 };
    for (const g of groups) {
      const n = Array.isArray(g.snapshots) ? g.snapshots.length : 0;
      map.all += n;
      map[g.kind] = (map[g.kind] || 0) + n;
    }
    return map;
  }, [groups]);

  const visibleGroups = useMemo(() => {
    if (activeTab === 'all') return groups;
    return groups.filter((g) => g.kind === activeTab);
  }, [groups, activeTab]);

  if (!open) return null;

  const applyRestore = async (group, snap) => {
    if (!desktop?.restorePointsApply) return;
    setError('');
    setStatus(null);
    setBusyKey(`restore:${snap.file}`);
    try {
      const res = await desktop.restorePointsApply({
        targetFile: group.targetFile,
        snapshotFile: snap.file,
      });
      setStatus({
        text: `Restored ${group.targetName} (${snap.displayTime || snap.savedAt}). Your previous version was saved automatically in history.`,
      });
      await loadList();
      onRestored?.(res);
    } catch (err) {
      setError(plainError(err) || 'Could not restore that version.');
    } finally {
      setBusyKey('');
    }
  };

  const saveCopy = async (group, snap) => {
    if (!desktop?.restorePointsSaveCopy) return;
    setError('');
    setStatus(null);
    setBusyKey(`copy:${snap.file}`);
    try {
      const res = await desktop.restorePointsSaveCopy({
        targetFile: group.targetFile,
        snapshotFile: snap.file,
      });
      if (res?.saved && res.file) {
        const folder = res.file.replace(/[\\/][^\\/]+$/, '');
        setStatus({ text: `Saved copy to ${res.file}`, folder });
      }
    } catch (err) {
      setError(plainError(err) || 'Could not save a copy of that version.');
    } finally {
      setBusyKey('');
    }
  };

  const openFolder = (folder) => {
    if (!folder || !desktop?.showFolder) return;
    desktop.showFolder(folder).catch(() => {});
  };

  return (
    <div className="rp-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="rp-modal" role="dialog" aria-modal="true" aria-label="Restore earlier version">
        <header className="rp-head">
          <div>
            <h2>Restore earlier version</h2>
            <p className="rp-sub">Studio keeps up to 10 automatic snapshots per file. Restoring saves your current file first, so you can always switch back.</p>
          </div>
          <button type="button" className="rp-close" aria-label="Close restore earlier version" onClick={onClose}>✕</button>
        </header>

        <div className="rp-tabs" role="tablist" aria-label="Version categories">
          {KIND_TABS.filter(([id]) => id === 'all' || (counts[id] || 0) > 0).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              className={`rp-tab ${activeTab === id ? 'active' : ''}`}
              onClick={() => setActiveTab(id)}
            >
              <span>{label}</span>
              <em className="rp-count">{counts[id] || 0}</em>
            </button>
          ))}
        </div>

        {error && <div className="rp-error" role="alert">{error}</div>}
        {status && (
          <div className="rp-status" role="status">
            <span>{status.text}</span>
            {status.folder && desktop?.showFolder && (
              <button type="button" className="rp-mini-btn" onClick={() => openFolder(status.folder)}>
                <LineIcon name="folder" size={13} />Show in folder
              </button>
            )}
          </div>
        )}

        <div className="rp-list">
          {loading && !groups.length && <p className="rp-empty">Checking saved history…</p>}
          {!loading && !visibleGroups.length && (
            <div className="rp-empty-card">
              <strong>No earlier versions saved yet</strong>
              <p>Whenever you save changes to a project, film, timeline cut, or 3D scene, Studio keeps the previous copy in a local <code>.history</code> folder so you can roll back any time.</p>
            </div>
          )}
          {visibleGroups.map((group) => (
            <section key={group.targetFile} className={`rp-group ${initialTargetFile && samePath(group.targetFile, initialTargetFile) ? 'focused' : ''}`}>
              <div className="rp-group-head">
                <span className={`rp-kind-badge kind-${group.kind}`}>{group.label}</span>
                <strong>{group.targetName}</strong>
                <span className="rp-target-path" title={group.targetFile}>{group.targetFile}</span>
              </div>
              <div className="rp-items">
                {(group.snapshots || []).map((snap) => {
                  const isRestoring = busyKey === `restore:${snap.file}`;
                  const isCopying = busyKey === `copy:${snap.file}`;
                  const anyBusy = !!busyKey;
                  return (
                    <div key={snap.file} className="rp-row">
                      <div className="rp-info">
                        <div className="rp-row-top">
                          <strong className="rp-time">{snap.displayTime || snap.savedAt}</strong>
                          {snap.sizeLabel && <span className="rp-size">{snap.sizeLabel}</span>}
                        </div>
                        <p className="rp-summary">{snap.summary || 'Saved version'}</p>
                      </div>
                      <div className="rp-actions">
                        <button
                          type="button"
                          className="rp-btn"
                          disabled={anyBusy}
                          onClick={() => saveCopy(group, snap)}
                        >
                          {isCopying ? 'Saving…' : 'Save copy…'}
                        </button>
                        <button
                          type="button"
                          className="rp-btn primary"
                          disabled={anyBusy}
                          onClick={() => applyRestore(group, snap)}
                        >
                          {isRestoring ? 'Restoring…' : 'Restore'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        <footer className="rp-foot">
          <span>Earlier versions stay on this computer inside each folder&apos;s <code>.history</code> subfolder.</span>
          <button type="button" className="rp-btn" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
