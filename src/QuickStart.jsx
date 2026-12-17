import './template-gallery.css';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { QUICK_STARTS } from './examples.js';

// One button in the left panel that opens a pop-up of starters, one for each kind of work.
export default function QuickStart({ busy, onPick, onTemplates }) {
  const [open, setOpen] = useState(false);
  const first = useRef(null);
  const trigger = useRef(null);
  const close = () => { setOpen(false); requestAnimationFrame(() => trigger.current?.focus()); };
  useEffect(() => {
    if (!open) return undefined;
    first.current?.focus();
    const escape = (event) => { if (event.key === 'Escape') { setOpen(false); requestAnimationFrame(() => trigger.current?.focus()); } };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [open]);
  const pick = (key) => { setOpen(false); onPick(key); };
  return <section className="quick-start">
    <button ref={trigger} className="quick-start-btn" disabled={busy} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <span aria-hidden="true">⚡</span> Quick start
    </button>
    <p>Pick what you want to make. Each one opens a small workflow that is ready to run.</p>
    {/* Rendered on the page body so the palette's scroll area and button styles don't affect it. */}
    {open && createPortal(<div className="gallery-backdrop" role="dialog" aria-modal="true" aria-labelledby="quick-start-title" onClick={close}>
      <div className="gallery quick-start-popup" onClick={(event) => event.stopPropagation()}>
        <div className="gallery-head">
          <div><span className="help-kicker">QUICK START</span><h2 id="quick-start-title">What do you want to make?</h2></div>
          <button aria-label="Close quick start" onClick={close}>✕</button>
        </div>
        <div className="gallery-grid">
          {QUICK_STARTS.map(({ key, kind, icon, hint }, index) => <button key={key} ref={index === 0 ? first : undefined}
            className="template-card" onClick={() => pick(key)}>
            <span className="template-icon" aria-hidden="true">{icon}</span>
            <strong>{kind}</strong>
            <small>{hint}</small>
          </button>)}
        </div>
        <button className="link-btn quick-start-all" onClick={() => { setOpen(false); onTemplates(); }}>See all templates →</button>
      </div>
    </div>, document.querySelector('.app') || document.body)}
  </section>;
}
