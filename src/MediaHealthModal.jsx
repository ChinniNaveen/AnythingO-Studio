import './project-tools.css';
import { useEffect, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { plainError } from './plain-error.mjs';

const KIND_LABELS = {
  video: 'Video',
  frame: 'Frame',
  audio: 'Audio',
  voice: 'Voice',
  music: 'Music',
  overlay: 'Overlay',
  image: 'Image',
  'character-image': 'Character',
  'scene-picture': 'Location',
  'model-3d': '3D Model',
  scene: '3D Scene',
  cut: 'Timeline',
  film: 'Film',
  workflow: 'Workflow',
  'workflow-file': 'Attachment',
  layout: 'Layout',
};

function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1).replace(/\.0$/, '')} MB`;
  return `${(n / 1024 ** 3).toFixed(2).replace(/\.00$/, '')} GB`;
}

function baseNameOf(filePath) {
  return String(filePath || '').split(/[\\/]+/).filter(Boolean).pop() || String(filePath || '');
}

export default function MediaHealthModal({ open, onClose, desktop, scan, onScanChange, onOpenRestorePoints, onUpdated }) {
  const [tab, setTab] = useState('missing');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [locatePreview, setLocatePreview] = useState(null); // { item, locatedPath, siblingMatches }

  const refreshScan = async () => {
    if (!desktop?.mediaHealthScan) return;
    setLoading(true);
    setError('');
    try {
      const next = await desktop.mediaHealthScan();
      if (next) onScanChange?.(next);
    } catch (err) {
      setError(plainError(err) || 'Could not scan project files.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return undefined;
    setError('');
    setStatus('');
    setLocatePreview(null);
    const missingTotal = (scan?.missing?.length || 0) + (scan?.brokenCuts?.length || 0);
    const externalTotal = scan?.external?.length || 0;
    setTab(missingTotal > 0 || externalTotal === 0 ? 'missing' : 'external');
    refreshScan();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, desktop]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const missing = Array.isArray(scan?.missing) ? scan.missing : [];
  const external = Array.isArray(scan?.external) ? scan.external : [];
  const brokenCuts = Array.isArray(scan?.brokenCuts) ? scan.brokenCuts : [];
  const okCount = Number(scan?.summary?.okCount) || 0;
  const missingTabCount = missing.length + brokenCuts.length;

  const locateMissing = async (item) => {
    if (!desktop?.mediaHealthLocate) return;
    setError('');
    setStatus('');
    setBusy(`locate:${item.refId}`);
    try {
      const res = await desktop.mediaHealthLocate(item);
      if (res && !res.canceled && res.locatedPath) {
        setLocatePreview({
          item: res.item || item,
          locatedPath: res.locatedPath,
          siblingMatches: Array.isArray(res.siblingMatches) ? res.siblingMatches : [],
        });
      }
    } catch (err) {
      setError(plainError(err) || 'Could not locate that file.');
    } finally {
      setBusy('');
    }
  };

  const confirmRelink = async () => {
    if (!locatePreview || !desktop?.mediaHealthRelink) return;
    setError('');
    setStatus('');
    setBusy('relink');
    try {
      const { item, locatedPath, siblingMatches } = locatePreview;
      const relinks = [
        {
          refId: item.refId,
          sourceFile: item.sourceFile,
          oldPath: item.oldPath || item.resolvedPath || item.storedPath,
          storedPath: item.storedPath,
          newPath: locatedPath,
        },
        ...siblingMatches.map((m) => ({
          refId: m.refId,
          sourceFile: m.sourceFile,
          oldPath: m.oldPath,
          storedPath: m.storedPath,
          newPath: m.newPath,
        })),
      ];
      const res = await desktop.mediaHealthRelink({ relinks });
      if (res?.scan) onScanChange?.(res.scan);
      setLocatePreview(null);
      const n = Number(res?.relinkedCount) || relinks.length;
      setStatus(`Relinked ${n} file${n === 1 ? '' : 's'}. Earlier versions were backed up automatically.`);
      onUpdated?.(res);
    } catch (err) {
      setError(plainError(err) || 'Could not relink those files.');
    } finally {
      setBusy('');
    }
  };

  const collectExternal = async () => {
    if (!desktop?.mediaHealthCollect) return;
    setError('');
    setStatus('');
    setBusy('collect');
    try {
      const res = await desktop.mediaHealthCollect();
      if (res?.scan) onScanChange?.(res.scan);
      const copiedCount = Array.isArray(res?.copied) ? res.copied.length : 0;
      const reusedCount = Array.isArray(res?.reused) ? res.reused.length : 0;
      const skippedCount = Array.isArray(res?.skipped) ? res.skipped.length : 0;
      const parts = [];
      if (copiedCount) parts.push(`Copied ${copiedCount} file${copiedCount === 1 ? '' : 's'} (${formatBytes(res.bytesCopied)})`);
      if (reusedCount) parts.push(`reused ${reusedCount} existing match${reusedCount === 1 ? '' : 'es'}`);
      if (skippedCount) parts.push(`${skippedCount} skipped`);
      setStatus(parts.length
        ? `${parts.join(', ')} into media/ — references updated to portable project paths.`
        : 'All external files are already inside this project.');
      onUpdated?.(res);
    } catch (err) {
      setError(plainError(err) || 'Could not copy external files into this project.');
    } finally {
      setBusy('');
    }
  };

  const totalPreviewMatches = locatePreview ? 1 + (locatePreview.siblingMatches?.length || 0) : 0;

  return (
    <div className="mh-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mh-modal" role="dialog" aria-modal="true" aria-label="Project file health">
        <header className="mh-head">
          <div>
            <h2>Check &amp; fix project files</h2>
            <p className="mh-sub">
              {scan?.summary?.headline || 'Check for moved, missing, or external media referenced by this workspace.'}
            </p>
          </div>
          <button type="button" className="mh-close" aria-label="Close project file health" onClick={onClose}>✕</button>
        </header>

        <div className="mh-tabs-bar">
          <div className="mh-tabs" role="tablist" aria-label="File health sections">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'missing'}
              className={`mh-tab ${tab === 'missing' ? 'active' : ''}`}
              onClick={() => setTab('missing')}
            >
              <span>Missing files</span>
              <em className={`mh-count ${missingTabCount > 0 ? 'warn' : ''}`}>{missingTabCount}</em>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'external'}
              className={`mh-tab ${tab === 'external' ? 'active' : ''}`}
              onClick={() => setTab('external')}
            >
              <span>External files</span>
              <em className={`mh-count ${external.length > 0 ? 'info' : ''}`}>{external.length}</em>
            </button>
          </div>
          <button type="button" className="mh-btn" disabled={loading || !!busy} onClick={refreshScan}>
            {loading ? 'Checking…' : 'Scan again'}
          </button>
        </div>

        {error && <div className="mh-error" role="alert">{error}</div>}
        {status && <div className="mh-status" role="status">{status}</div>}

        <div className="mh-body">
          {tab === 'missing' && (
            <>
              {missingTabCount > 0 && (
                <p className="mh-tab-hint">Studio checked the file paths saved inside this project on your PC and couldn&apos;t find these files where they used to be. Locate one file from a moved folder to relink the rest together.</p>
              )}
              {locatePreview && (
                <section className="mh-preview" aria-label="Matched files preview">
                  <div className="mh-preview-head">
                    <strong>
                      {locatePreview.siblingMatches.length > 0
                        ? `Found ${locatePreview.siblingMatches.length} matching sibling file${locatePreview.siblingMatches.length === 1 ? '' : 's'} in the same folder`
                        : 'Ready to relink this file'}
                    </strong>
                    <span>Earlier versions are backed up automatically before updating references.</span>
                  </div>
                  <div className="mh-preview-list">
                    <div className="mh-preview-row">
                      <strong>{locatePreview.item.label || baseNameOf(locatePreview.locatedPath)}</strong>
                      <span className="mh-path" title={locatePreview.locatedPath}>{locatePreview.locatedPath}</span>
                    </div>
                    {locatePreview.siblingMatches.map((m) => (
                      <div key={`${m.sourceFile}|${m.refId}`} className="mh-preview-row sibling">
                        <div>
                          <strong>{m.label || baseNameOf(m.newPath)}</strong>
                          <em className="mh-match-tag">Auto-matched</em>
                        </div>
                        <span className="mh-path" title={m.newPath}>{m.newPath}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mh-preview-actions">
                    <button type="button" className="mh-btn" disabled={busy === 'relink'} onClick={() => setLocatePreview(null)}>
                      Cancel
                    </button>
                    <button type="button" className="mh-btn primary" disabled={busy === 'relink'} onClick={confirmRelink}>
                      {busy === 'relink'
                        ? 'Relinking…'
                        : totalPreviewMatches > 1
                          ? `Relink all ${totalPreviewMatches} matched files`
                          : 'Relink file'}
                    </button>
                  </div>
                </section>
              )}

              {brokenCuts.length > 0 && (
                <section className="mh-damaged-section" aria-label="Damaged timelines">
                  <div className="mh-section-title">Damaged timeline files</div>
                  {brokenCuts.map((cut) => (
                    <div key={cut.file} className="mh-row damaged">
                      <div className="mh-info">
                        <div className="mh-row-top">
                          <span className="mh-kind-badge warn">Damaged timeline</span>
                          <strong>{cut.name}.cut.json</strong>
                        </div>
                        <p className="mh-desc">{cut.reason}</p>
                        <div className="mh-path" title={cut.file}>{cut.file}</div>
                      </div>
                      <div className="mh-actions">
                        <button
                          type="button"
                          className="mh-btn primary"
                          onClick={() => onOpenRestorePoints?.(cut.file)}
                        >
                          Restore earlier version…
                        </button>
                      </div>
                    </div>
                  ))}
                </section>
              )}

              {missing.length > 0 ? (
                <div className="mh-list">
                  {missing.map((item) => {
                    const isLocating = busy === `locate:${item.refId}`;
                    return (
                      <div key={`${item.sourceFile}|${item.refId}`} className="mh-row">
                        <div className="mh-info">
                          <div className="mh-row-top">
                            <span className="mh-kind-badge">{KIND_LABELS[item.kind] || 'File'}</span>
                            <strong>{item.label || baseNameOf(item.storedPath)}</strong>
                            <span className="mh-source">in {baseNameOf(item.sourceFile)}</span>
                          </div>
                          {item.reason && <p className="mh-desc">{item.reason}</p>}
                          <div className="mh-path" title={item.resolvedPath || item.storedPath}>
                            {item.resolvedPath || item.storedPath}
                          </div>
                        </div>
                        <div className="mh-actions">
                          <button
                            type="button"
                            className="mh-btn primary"
                            disabled={!!busy || item.blocked}
                            onClick={() => locateMissing(item)}
                          >
                            {isLocating ? 'Opening…' : 'Locate…'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : brokenCuts.length === 0 ? (
                <div className="mh-empty-card">
                  <strong>No missing files found</strong>
                  <p>{okCount > 0 ? `All ${okCount} linked files inside this workspace are present and reachable.` : 'Open a project or film with linked media to check its files.'}</p>
                </div>
              ) : null}
            </>
          )}

          {tab === 'external' && (
            <>
              {external.length > 0 && (
                <p className="mh-tab-hint">These files live in other folders on this PC, outside your project folder. They work fine here — copy them into the project only if you want to move, back up, or share this project on another computer.</p>
              )}
              <div className="mh-collect-banner">
                <div>
                  <strong>Keep this project portable</strong>
                  <p>Copy external files into this project&apos;s <code>media/</code> folder so moving or sharing the folder never breaks links. Original files stay untouched, and identical files are matched by content.</p>
                </div>
                <button
                  type="button"
                  className="mh-btn primary"
                  disabled={!external.length || !!busy}
                  onClick={collectExternal}
                >
                  <LineIcon name="folder" size={14} />
                  {busy === 'collect' ? 'Copying…' : 'Copy into project (media/)'}
                </button>
              </div>

              {external.length > 0 ? (
                <div className="mh-list">
                  {external.map((item) => (
                    <div key={`${item.sourceFile}|${item.refId}`} className="mh-row">
                      <div className="mh-info">
                        <div className="mh-row-top">
                          <span className="mh-kind-badge info">{KIND_LABELS[item.kind] || 'File'}</span>
                          <strong>{item.label || baseNameOf(item.resolvedPath)}</strong>
                          <span className="mh-source">in {baseNameOf(item.sourceFile)}</span>
                        </div>
                        <div className="mh-path" title={item.resolvedPath || item.storedPath}>
                          {item.resolvedPath || item.storedPath}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mh-empty-card">
                  <strong>Everything is inside this project</strong>
                  <p>No files are linked from outside this project folder.</p>
                </div>
              )}
            </>
          )}
        </div>

        <footer className="mh-foot">
          <span>{okCount} healthy file{okCount === 1 ? '' : 's'} checked in this workspace.</span>
          <button type="button" className="mh-btn" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
