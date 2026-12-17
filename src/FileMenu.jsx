import LineIcon from './LineIcon.jsx';
import { useEffect, useRef, useState } from 'react';

const RECENT_BADGE = {
  project: 'Project',
  film: 'Film',
  scene: '3D Scene',
  workflow: 'Workflow',
  flow: 'Workflow',
};

const kindOf = (file) => {
  if (file?.kind && RECENT_BADGE[file.kind]) return file.kind;
  const lower = String(file?.path || '').toLowerCase();
  if (lower.endsWith('.anythingo')) return 'project';
  if (lower.endsWith('.films')) return 'film';
  if (lower.endsWith('.scene')) return 'scene';
  return 'workflow';
};

// "File" drop-down for workflow file commands, so the header keeps only the everyday actions.
export default function FileMenu({ open, setOpen, busy, desktop, onNew, onOpen, onOpenRecent, onBrowserOpen, onSave, onSaveAs, onNewProject, onOpenProject, onOpenProjectFolder, onProjectFiles, onPackageProject, onRestorePoints, onCheckFiles, projectHome, onExport, projectName, onWelcome, showOrder, onToggleOrder }) {
  const [recent, setRecent] = useState([]);
  useEffect(() => { if (open && desktop?.recentFiles) desktop.recentFiles().then((list) => setRecent(Array.isArray(list) ? list : []), () => setRecent([])); }, [open, desktop]);
  const menu = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => { if (event.type === 'keydown' ? event.key === 'Escape' : !menu.current?.contains(event.target)) setOpen(false); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', close); };
  }, [open]);

  const relocate = async (filePath) => {
    if (!desktop?.recentRelocate) return;
    try {
      const res = await desktop.recentRelocate(filePath);
      if (Array.isArray(res?.items)) setRecent(res.items);
      else if (desktop?.recentFiles) setRecent(await desktop.recentFiles());
    } catch {}
  };

  const remove = async (filePath) => {
    if (!desktop?.recentRemove) return;
    try {
      const next = await desktop.recentRemove(filePath);
      if (Array.isArray(next)) setRecent(next);
      else if (desktop?.recentFiles) setRecent(await desktop.recentFiles());
    } catch {}
  };

  const item = (label, shortcut, action, disabled = false) => <button role="menuitem" disabled={disabled}
    onClick={() => { setOpen(false); action(); }}><span>{label}</span>{shortcut && <kbd>{shortcut}</kbd>}</button>;
  return <div className="menu file-menu" ref={menu}>
    <button className="file-menu-btn" aria-haspopup="menu" aria-expanded={open} title="New, open and save projects and workflows" onClick={() => setOpen(!open)}>
      <LineIcon name="folder" size={16} /><span>File</span><svg className="file-menu-caret" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5L7.5 4" /></svg></button>
    {open && <div className="menu-list" role="menu">
      {onNewProject && <div className="menu-heading">Project{projectName ? `: ${projectName}` : ''}</div>}
      {onNewProject && item('New project…', '', onNewProject, busy)}
      {onOpenProject && desktop && item('Open project…', '', onOpenProject, busy)}
      {desktop && projectHome && onOpenProjectFolder && item('Open project folder', '', onOpenProjectFolder, false)}
      {desktop && <div className="menu-recent">
        <div className="menu-heading">Open recent</div>
        {recent.length ? <div className="file-menu-recent-scroll" role="group" aria-label="Recent files">{recent.map((file) => {
          const kind = kindOf(file);
          const badge = RECENT_BADGE[kind] || 'Workflow';
          if (file.missing) {
            return <div key={file.path} className="menu-recent-missing" title={`Not found: ${file.path}`}>
              <div className="menu-recent-title"><span>{file.name}</span><em className={`recent-kind-badge kind-${kind}`}>{badge}</em></div>
              <small className="menu-recent-missing-note">Moved or missing</small>
              <div className="menu-recent-missing-actions">
                <button type="button" className="recent-mini-btn" disabled={busy} onClick={() => relocate(file.path)}>Locate…</button>
                <button type="button" className="recent-mini-btn" disabled={busy} onClick={() => remove(file.path)}>Remove</button>
              </div>
            </div>;
          }
          return <button key={file.path} role="menuitem" disabled={busy}
            title={file.path} onClick={() => { setOpen(false); onOpenRecent(file.path); }}>
            <span>
              <span className="menu-recent-title">{file.name}<em className={`recent-kind-badge kind-${kind}`}>{badge}</em></span>
              <small>{file.folder}</small>
            </span></button>;
        })}</div>
          : <div className="menu-empty">Projects, films, scenes and workflows you open or save show here.</div>}
      </div>}
      {item('Save project', 'Ctrl+S', onSave)}
      {onSaveAs && item('Save project as…', '', onSaveAs)}
      {desktop && onProjectFiles && item('Project files', 'Ctrl+B', onProjectFiles, false)}
      {desktop && onPackageProject && item('Package project…', '', onPackageProject, busy)}
      {desktop && onRestorePoints && item('Restore earlier version…', '', onRestorePoints, busy)}
      {desktop && onCheckFiles && item('Check project files…', '', onCheckFiles, busy)}
      <hr />
      <div className="menu-heading">Workflow</div>
      {item('New workflow', 'Ctrl+N', onNew, busy)}
      {desktop ? item('Add a .flow file…', 'Ctrl+O', onOpen, busy)
        : <label className={`menu-file ${busy ? 'disabled' : ''}`}><span>Open…</span><kbd>Ctrl+O</kbd>
          <input disabled={busy} type="file" accept=".flow,.json,.anythingo" hidden onChange={(event) => { setOpen(false); onBrowserOpen(event.target.files[0]); event.target.value = ''; }} /></label>}
      {onExport && item('Export as .flow…', '', onExport)}
      <hr />
      {item(showOrder ? 'Hide run order' : 'Show run order', '', onToggleOrder)}
      {item('Welcome screen', '', onWelcome)}
    </div>}
  </div>;
}
