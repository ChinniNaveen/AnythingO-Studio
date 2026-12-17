import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { clampPan, fitSize, zoomAt, MAX_ZOOM } from './zoom.mjs';

// A picture in the preview that zooms: the mouse wheel (or a touchpad pinch) zooms toward the pointer, drag moves a zoomed
// picture, a double-click goes between fitting the window and a close look, and the header has −, +, the size and Fit.
function ZoomImage({ src, label, onError, view, setView }) {
  const box = useRef(null);
  const img = useRef(null);
  const drag = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [fit, setFit] = useState(null); // the picture's size fitted inside the window, worked out here: CSS max-height can't do it in a grid
  const measure = () => {
    const el = box.current; const pic = img.current;
    if (!el || !pic?.naturalWidth) return;
    const room = getComputedStyle(el); const w = el.clientWidth - parseFloat(room.paddingLeft) - parseFloat(room.paddingRight); const h = el.clientHeight - parseFloat(room.paddingTop) - parseFloat(room.paddingBottom);
    const size = fitSize(pic.naturalWidth, pic.naturalHeight, w, h);
    setFit((now) => (now && now.w === size.w && now.h === size.h ? now : size));
  };
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(() => measure());
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const sizes = () => ({ boxW: box.current?.clientWidth || 0, boxH: box.current?.clientHeight || 0, imgW: img.current?.offsetWidth || 0, imgH: img.current?.offsetHeight || 0 });
  const point = (event) => { const r = box.current.getBoundingClientRect(); return { x: event.clientX - r.left - r.width / 2, y: event.clientY - r.top - r.height / 2 }; };
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    // Not React's onWheel: it is passive, and the page must not scroll while the picture zooms.
    const wheel = (event) => { event.preventDefault(); const at = point(event); const by = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)); setView((now) => zoomAt(now, now.scale * by, at, sizes())); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [setView]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={box} className={`media-zoom-view zooming${view.scale > 1 ? ' zoomed' : ''}${dragging ? ' dragging' : ''}`}
    onDoubleClick={(event) => { const at = point(event); setView((now) => (now.scale > 1 ? { ...now, scale: 1, x: 0, y: 0 } : zoomAt(now, 2.5, at, sizes()))); }}
    onPointerDown={(event) => { if (view.scale <= 1 || event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX - view.x, y: event.clientY - view.y }; setDragging(true); }}
    onPointerMove={(event) => { if (!drag.current) return; const start = drag.current; setView((now) => ({ ...now, ...clampPan({ ...now, x: event.clientX - start.x, y: event.clientY - start.y }, sizes()) })); }}
    onPointerUp={() => { drag.current = null; setDragging(false); }} onPointerCancel={() => { drag.current = null; setDragging(false); }}>
    <img ref={img} src={src} alt={label} onError={onError} draggable={false}
      onLoad={(event) => { const natural = event.currentTarget.naturalWidth || 0; setView((now) => ({ ...now, natural })); measure(); }}
      style={{ ...(fit ? { width: fit.w, height: fit.h } : { visibility: 'hidden' }), transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }} />
  </div>;
}

// One accessible preview pattern shared by inputs, steps, results and film tools.
export default function MediaZoom({ src, kind = 'image', label = 'media', children, className = '', onError }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState({ scale: 1, x: 0, y: 0, natural: 0 });
  const trigger = useRef(null);
  const dialog = useRef(null);
  const close = () => { setOpen(false); requestAnimationFrame(() => trigger.current?.focus()); };
  const step = (by) => setView((now) => {
    const view = dialog.current?.querySelector('.media-zoom-view'); const img = view?.querySelector('img');
    return zoomAt(now, now.scale * by, { x: 0, y: 0 }, { boxW: view?.clientWidth || 0, boxH: view?.clientHeight || 0, imgW: img?.offsetWidth || 0, imgH: img?.offsetHeight || 0 });
  });
  const fit = () => setView((now) => ({ ...now, scale: 1, x: 0, y: 0 }));
  useEffect(() => { if (open) setView({ scale: 1, x: 0, y: 0, natural: 0 }); }, [open, src]);
  useEffect(() => {
    if (!open) return undefined;
    const key = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
      if (kind === 'video' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === '+' || event.key === '=') { event.preventDefault(); step(1.25); } else if (event.key === '-' || event.key === '_') { event.preventDefault(); step(0.8); } else if (event.key === '0') { event.preventDefault(); fit(); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!src) return null;
  const img = dialog.current?.querySelector('.media-zoom-view img');
  const percent = view.natural && img?.offsetWidth ? Math.round((img.offsetWidth * view.scale / view.natural) * 100) : Math.round(view.scale * 100);
  return <>
    <button ref={trigger} type="button" className={`media-zoom-trigger nodrag ${className}`} aria-label={`Open ${label} preview`} title={`Open ${label} preview`}
      onClick={(event) => { event.stopPropagation(); setOpen(true); }}>
      {children ? <>{children}<span className="media-zoom-hint" aria-hidden="true">Open preview</span></> : <span>Open preview</span>}
    </button>
    {open && createPortal(<div className="media-zoom-backdrop" onClick={close} role="presentation">
      <section ref={dialog} className="media-zoom-dialog" role="dialog" aria-modal="true" aria-label={`${label} preview`} onClick={(event) => event.stopPropagation()}>
        <div className="media-zoom-header"><strong>{label}</strong>
          <span className="media-zoom-tools">
            {kind !== 'video' && <span className="media-zoom-zoom" role="group" aria-label="Zoom">
              <button type="button" onClick={() => step(0.8)} disabled={view.scale <= 1} aria-label="Zoom out" title="Zoom out (−)">−</button>
              <output aria-live="polite" title="Size, where 100% is the picture's real pixels">{percent}%</output>
              <button type="button" onClick={() => step(1.25)} disabled={view.scale >= MAX_ZOOM} aria-label="Zoom in" title="Zoom in (+, or the mouse wheel)">+</button>
              <button type="button" onClick={fit} disabled={view.scale === 1} title="Fit the window (0, or double-click)">Fit</button>
            </span>}
            <button type="button" autoFocus onClick={close} aria-label="Close preview" title="Close">✕</button>
          </span>
        </div>
        {kind === 'video' ? <div className="media-zoom-view"><video src={src} controls autoPlay playsInline onError={onError} /></div>
          : <ZoomImage src={src} label={label} onError={onError} view={view} setView={setView} />}
        {kind !== 'video' && <p className="media-zoom-help">Scroll or pinch to zoom, drag to move, double-click to zoom in or fit.</p>}
      </section>
    </div>, document.body)}
  </>;
}
