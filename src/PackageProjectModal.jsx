import './project-tools.css';
import { useEffect, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { plainError } from './plain-error.mjs';

function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1).replace(/\.0$/, '')} MB`;
  return `${(n / 1024 ** 3).toFixed(2).replace(/\.00$/, '')} GB`;
}

export default function PackageProjectModal({
  open,
  onClose,
  desktop,
  projectName = '',
  scan = null,
  onScanChange,
  onOpenMediaHealth,
}) {
  const [mode, setMode] = useState('clean');
  const [zip, setZip] = useState(false);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    setError('');
    setResult(null);
    if (desktop?.mediaHealthScan) {
      setChecking(true);
      desktop.mediaHealthScan()
        .then((next) => { if (next) onScanChange?.(next); })
        .catch(() => {})
        .finally(() => setChecking(false));
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, desktop]);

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

  const missingCount = (scan?.missing?.length || 0) + (scan?.brokenCuts?.length || 0);
  const externalCount = scan?.external?.length || 0;

  const runPackage = async () => {
    if (!desktop?.projectPackage) return;
    setBusy(true);
    setError('');
    try {
      const res = await desktop.projectPackage({ mode, zip });
      if (res && !res.canceled) {
        setResult(res);
      }
    } catch (err) {
      setError(plainError(err) || 'Could not package this project.');
    } finally {
      setBusy(false);
    }
  };

  const revealResult = async () => {
    if (!result?.destPath) return;
    setError('');
    try {
      if (desktop?.projectPackageReveal) {
        await desktop.projectPackageReveal();
        return;
      }
      if (desktop?.showFolder) {
        const target = result.zip
          ? String(result.destPath).replace(/[\\/][^\\/]+$/, '') || result.destPath
          : result.destPath;
        const msg = await desktop.showFolder(target);
        if (typeof msg === 'string' && msg) setError(msg);
      }
    } catch (err) {
      setError(plainError(err) || 'Could not open that folder.');
    }
  };

  return (
    <div className="pk-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="pk-modal" role="dialog" aria-modal="true" aria-labelledby="pk-title">
        <div className="pk-head">
          <div>
            <h2 id="pk-title">Package project</h2>
            <p className="pk-sub">
              Create a self-contained portable copy of <strong>{projectName || 'this project'}</strong> that opens cleanly on another drive or computer.
            </p>
          </div>
          <button type="button" className="pk-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <LineIcon name="close" size={16} />
          </button>
        </div>

        <div className="pk-body">
          {/* File health pre-check */}
          <div className={`pk-precheck ${missingCount > 0 ? 'warn' : 'ok'}`} role="status">
            <div className="pk-precheck-text">
              <strong>
                {checking
                  ? 'Checking project files…'
                  : missingCount > 0
                    ? `${missingCount} missing file${missingCount === 1 ? '' : 's'}${externalCount > 0 ? ` · ${externalCount} external file${externalCount === 1 ? '' : 's'}` : ''}`
                    : externalCount > 0
                      ? `${externalCount} external file${externalCount === 1 ? '' : 's'} will be copied into the package`
                      : 'All project files are ready to package'}
              </strong>
              <p>
                {missingCount > 0
                  ? 'Relink missing files first so nothing is left out of your packaged copy. External files outside this folder are copied in automatically.'
                  : externalCount > 0
                    ? 'External media will be copied into the package media folder with portable paths. Your originals stay untouched.'
                    : 'Every referenced image, video, audio clip, 3D scene, and timeline was found.'}
              </p>
            </div>
            {(missingCount > 0 || externalCount > 0) && onOpenMediaHealth && (
              <button
                type="button"
                className="pk-btn"
                onClick={() => { onClose(); onOpenMediaHealth(); }}
              >
                Fix files
              </button>
            )}
          </div>

          {/* What to include */}
          <fieldset className="pk-group">
            <legend>What to include</legend>
            <label className={`pk-choice ${mode === 'clean' ? 'active' : ''}`}>
              <input
                type="radio"
                name="package-mode"
                value="clean"
                checked={mode === 'clean'}
                onChange={() => setMode('clean')}
              />
              <div>
                <strong>Clean handoff <span className="pk-tag">Recommended</span></strong>
                <span>Chosen takes, stills, scripts, workflows, 3D scenes, cuts, and exports. Skips unpicked takes, intermediates, and preview caches.</span>
              </div>
            </label>
            <label className={`pk-choice ${mode === 'full' ? 'active' : ''}`}>
              <input
                type="radio"
                name="package-mode"
                value="full"
                checked={mode === 'full'}
                onChange={() => setMode('full')}
              />
              <div>
                <strong>Full backup</strong>
                <span>Every file in your project folder, including alternate takes and raw intermediate clips.</span>
              </div>
            </label>
          </fieldset>

          {/* Output format */}
          <fieldset className="pk-group">
            <legend>Output format</legend>
            <div className="pk-format-row">
              <label className={`pk-choice compact ${!zip ? 'active' : ''}`}>
                <input
                  type="radio"
                  name="package-format"
                  value="folder"
                  checked={!zip}
                  onChange={() => setZip(false)}
                />
                <div>
                  <strong>Portable folder</strong>
                  <span>Ready to open directly from another drive.</span>
                </div>
              </label>
              <label className={`pk-choice compact ${zip ? 'active' : ''}`}>
                <input
                  type="radio"
                  name="package-format"
                  value="zip"
                  checked={zip}
                  onChange={() => setZip(true)}
                />
                <div>
                  <strong>Single .zip archive</strong>
                  <span>One compressed file for sharing or uploading.</span>
                </div>
              </label>
            </div>
          </fieldset>

          {error && <div className="pk-alert" role="alert"><LineIcon name="alert" size={15} /><span>{error}</span></div>}

          {result && (
            <div className="pk-done" role="status">
              <div className="pk-done-head">
                <LineIcon name="check" size={16} />
                <strong>Package ready</strong>
              </div>
              <p className="pk-done-path">{result.destPath}</p>
              <p className="pk-done-stats">
                {result.filesCopied} file{result.filesCopied === 1 ? '' : 's'} ({result.sizeLabel || formatBytes(result.totalBytes)})
                {result.externalCollected > 0 ? ` · ${result.externalCollected} external file${result.externalCollected === 1 ? '' : 's'} copied in` : ''}
                {result.skippedCount > 0 ? ` · ${result.skippedCount} unpicked/cache file${result.skippedCount === 1 ? '' : 's'} skipped (${formatBytes(result.skippedBytes)} saved)` : ''}
              </p>
              <div className="pk-done-actions">
                <button type="button" className="pk-btn primary" onClick={revealResult}>
                  <LineIcon name="folder" size={14} />
                  <span>Show in folder</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <footer className="pk-foot">
          <span className="pk-foot-note">Paths inside the package are saved relative to the project folder.</span>
          <div className="pk-foot-actions">
            <button type="button" className="pk-btn" onClick={onClose}>Close</button>
            <button
              type="button"
              className="pk-btn primary"
              disabled={busy || !desktop?.projectPackage}
              onClick={runPackage}
            >
              <LineIcon name="folder" size={14} />
              <span>{busy ? 'Packaging…' : 'Package project'}</span>
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
