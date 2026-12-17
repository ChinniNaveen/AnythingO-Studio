import './project-tools.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { fileUrl } from './media-locator.mjs';
import { plainError } from './plain-error.mjs';

const TABS = [
  ['all', 'All'],
  ['film', 'Film & Shots'],
  ['workflows', 'Workflows'],
  ['scenes', '3D Scenes'],
  ['edits', 'Edits'],
  ['media', 'Media & Outputs'],
  ['exports', 'Exports'],
];

function iconForAsset(item) {
  if (item.isImage) return 'picture';
  if (item.isVideo) return 'video';
  if (item.isAudio) return 'music';
  if (item.category === 'workflows') return 'nodes';
  if (item.category === 'scenes') return 'cube';
  if (item.category === 'edits') return 'cut';
  if (item.category === 'film') return 'film';
  return 'folder';
}

function AssetThumb({ item }) {
  const [broken, setBroken] = useState(false);
  const src = item.thumbUrl || (item.isImage ? fileUrl(item.path) : '');
  if (item.isImage && src && !broken) {
    return (
      <div className="pf-thumb">
        <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} />
      </div>
    );
  }
  return (
    <div className={`pf-thumb pf-thumb-icon cat-${item.category || 'media'}`} aria-hidden="true">
      <LineIcon name={iconForAsset(item)} size={17} />
    </div>
  );
}

export default function ProjectFilesDrawer({
  open,
  onClose,
  desktop,
  projectName = '',
  projectHome = '',
  onOpenAsset,
  onOpenProject,
  onSaveProject,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const searchRef = useRef(null);

  const loadAssets = useCallback(async () => {
    if (!desktop?.projectAssetsList) return;
    setLoading(true);
    setError('');
    try {
      const res = await desktop.projectAssetsList();
      setData(res || { items: [], counts: { all: 0 }, roots: [], truncated: false });
    } catch (err) {
      setError(plainError(err) || 'Could not read project files.');
    } finally {
      setLoading(false);
    }
  }, [desktop]);

  useEffect(() => {
    if (!open) return undefined;
    loadAssets();
    return undefined;
  }, [open, projectHome, loadAssets]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      // If a modal dialog is open above the drawer, let the modal handle Escape first.
      if (document.querySelector('.rp-backdrop, .mh-backdrop, .df-backdrop, .sm-backdrop, .pk-backdrop, .about-page, .film-dialog-backdrop')) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const items = useMemo(() => (Array.isArray(data?.items) ? data.items : []), [data]);

  const filteredByQuery = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const hay = `${item.name || ''} ${item.relPath || ''} ${item.categoryLabel || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, query]);

  const counts = useMemo(() => {
    const next = { all: filteredByQuery.length, film: 0, workflows: 0, scenes: 0, edits: 0, media: 0, exports: 0 };
    for (const item of filteredByQuery) {
      next[item.category] = (next[item.category] || 0) + 1;
    }
    return next;
  }, [filteredByQuery]);

  const visibleItems = useMemo(() => {
    if (tab === 'all') return filteredByQuery;
    return filteredByQuery.filter((item) => item.category === tab);
  }, [filteredByQuery, tab]);

  if (!open) return null;

  const reveal = async (item) => {
    setError('');
    try {
      if (desktop?.projectAssetsReveal) await desktop.projectAssetsReveal(item.path);
      else if (desktop?.showFolder) await desktop.showFolder(item.path);
    } catch (err) {
      setError(plainError(err) || 'Could not show that file in its folder.');
    }
  };

  const copyPath = async (item) => {
    try {
      await navigator.clipboard?.writeText?.(item.path);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === item.id ? '' : cur)), 1600);
    } catch {
      setError('Could not copy the file path to the clipboard.');
    }
  };

  const startDrag = (event, item) => {
    try {
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData(
        'application/x-flows-asset',
        JSON.stringify({
          path: item.path,
          relPath: item.relPath,
          name: item.name,
          category: item.category,
          openKind: item.openKind,
        }),
      );
      event.dataTransfer.setData('text/plain', item.path);
    } catch {
      /* ignore browser drag restrictions */
    }
  };

  const hasRoots = Array.isArray(data?.roots) && data.roots.length > 0;

  return (
    <aside className="project-files-drawer" aria-label="Project files">
      <div className="pf-head">
        <div className="pf-head-title">
          <LineIcon name="folder" size={16} />
          <div>
            <h2>Project files</h2>
            <p className="pf-sub">{projectName || 'Current workspace'}</p>
          </div>
        </div>
        <div className="pf-head-actions">
          <button
            type="button"
            className="pf-icon-btn"
            aria-label="Refresh project files"
            title="Refresh"
            disabled={loading}
            onClick={loadAssets}
          >
            <LineIcon name="refresh" size={15} />
          </button>
          <button
            type="button"
            className="pf-icon-btn"
            aria-label="Close project files"
            title="Close (Esc or Ctrl+B)"
            onClick={onClose}
          >
            <LineIcon name="close" size={15} />
          </button>
        </div>
      </div>

      <div className="pf-search-wrap">
        <LineIcon name="search" size={14} />
        <input
          ref={searchRef}
          type="search"
          className="pf-search"
          placeholder="Search project files…"
          aria-label="Search project files"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            className="pf-clear-search"
            aria-label="Clear search"
            onClick={() => setQuery('')}
          >
            <LineIcon name="close" size={12} />
          </button>
        )}
      </div>

      <div className="pf-tabs" role="tablist" aria-label="Asset categories">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`pf-tab ${tab === id ? 'active' : ''}`}
            onClick={() => setTab(id)}
          >
            <span>{label}</span>
            <em className="pf-tab-count">{counts[id] || 0}</em>
          </button>
        ))}
      </div>

      {error && <div className="pf-alert" role="alert">{error}</div>}

      <div className="pf-list" role="region" aria-label="Project asset list">
        {loading && !data && (
          <div className="pf-empty">
            <p>Reading your project files…</p>
          </div>
        )}

        {!loading && !hasRoots && items.length === 0 && (
          <div className="pf-empty">
            <strong>No project folder open yet</strong>
            <p>Save or open a project to browse its films, workflows, 3D scenes, edits, media, and exports here.</p>
            <div className="pf-empty-actions">
              {onSaveProject && <button type="button" className="pf-mini-btn primary" onClick={onSaveProject}>Save project</button>}
              {onOpenProject && desktop && <button type="button" className="pf-mini-btn" onClick={onOpenProject}>Open project…</button>}
            </div>
          </div>
        )}

        {!loading && (hasRoots || items.length > 0) && visibleItems.length === 0 && (
          <div className="pf-empty">
            <strong>{query ? 'No matching files' : 'No files in this group yet'}</strong>
            <p>{query ? 'Try another search word or switch back to All.' : 'Files you create or export here will show up automatically.'}</p>
          </div>
        )}

        {visibleItems.map((item) => (
          <div
            key={item.id || item.path}
            className="pf-row"
            draggable
            onDragStart={(e) => startDrag(e, item)}
            title={`${item.relPath || item.path} — drag onto a workflow or editor`}
          >
            <AssetThumb item={item} />
            <div className="pf-meta">
              <div className="pf-name-row">
                <strong className="pf-name">{item.name}</strong>
                <span className="pf-size">{item.sizeLabel || ''}</span>
              </div>
              <span className="pf-rel">{item.relPath || item.path}</span>
              <div className="pf-row-actions">
                <button
                  type="button"
                  className="pf-action-btn primary"
                  onClick={() => onOpenAsset?.(item)}
                >
                  Open
                </button>
                <button
                  type="button"
                  className="pf-action-btn"
                  aria-label={`Show in folder: ${item.name}`}
                  title="Show in folder"
                  onClick={() => reveal(item)}
                >
                  Show in folder
                </button>
                <button
                  type="button"
                  className="pf-action-btn"
                  aria-label={`Copy path: ${item.name}`}
                  title="Copy full path"
                  onClick={() => copyPath(item)}
                >
                  {copiedId === item.id ? 'Copied' : 'Copy path'}
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <footer className="pf-foot">
        <span>
          {data?.truncated
            ? `Showing first ${items.length} files — use Search to narrow down.`
            : `${visibleItems.length} of ${items.length} file${items.length === 1 ? '' : 's'} · Drag files out or press Ctrl+B`}
        </span>
      </footer>
    </aside>
  );
}
