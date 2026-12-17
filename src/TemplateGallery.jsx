import './template-gallery.css';
import { useRef, useState } from 'react';
import { EXAMPLE_GROUPS, searchExamples } from './examples.js';
import LineIcon from './LineIcon.jsx';
import { useModalDialog } from './useModalDialog.js';

// Full-screen gallery of ready-made workflows, grouped by what they help you make.
export default function TemplateGallery({ onPick, onClose }) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('all');
  const dialogRef = useRef(null);
  const search = useRef(null);
  const found = searchExamples(query);
  useModalDialog(dialogRef, { onClose, initialFocusRef: search });
  const groups = EXAMPLE_GROUPS.map((name) => ({ name, items: found.filter((example) => example.group === name) })).filter((g) => g.items.length);
  const shown = group === 'all' || !groups.some((g) => g.name === group) ? found : found.filter((example) => example.group === group);
  return <div ref={dialogRef} tabIndex={-1} className="gallery-backdrop" role="dialog" aria-modal="true" aria-labelledby="gallery-title" onClick={onClose}>
    <div className="gallery template-gallery" onClick={(event) => event.stopPropagation()}>
      <div className="gallery-head">
        <div><h2 id="gallery-title">Start from a template</h2><p className="hint">Ready-made steps you can open and change.</p></div>
        <button className="gallery-close" aria-label="Close templates" title="Close" onClick={onClose}><LineIcon name="close" size={16} /></button>
      </div>
      <div className="tg-search"><LineIcon name="search" size={16} /><input ref={search} className="gallery-search" type="search" placeholder="Search templates (e.g. voice, scene, loop)"
        value={query} onChange={(event) => setQuery(event.target.value)} /></div>
      <div className="tg-body">
        <nav className="tg-groups" aria-label="Template groups">
          <button className={group === 'all' ? 'on' : ''} onClick={() => setGroup('all')}><span>All templates</span><small>{found.length}</small></button>
          {groups.map((g) => <button key={g.name} className={group === g.name ? 'on' : ''} onClick={() => setGroup(g.name)}><span>{g.name}</span><small>{g.items.length}</small></button>)}
        </nav>
        <div className="tg-list">
          {!found.length && <p className="hint">No template matches “{query}”.</p>}
          <div className="gallery-grid">
            {shown.map((example) => <button key={example.key} className="template-card" onClick={() => onPick(example.key)}>
              <span className="template-icon" aria-hidden="true">{example.icon}</span>
              <span className="tg-text"><strong>{example.label}</strong>
                <small>{example.blurb}</small>
                <span className="template-meta">{group === 'all' && <em>{example.group}</em>}{example.flow.nodes.length} steps</span></span>
            </button>)}
          </div>
        </div>
      </div>
    </div>
  </div>;
}
