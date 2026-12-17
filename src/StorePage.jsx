// One page layout for everything in Plugins (#226): a head with a picture, the name and the main button, then tabs,
// and a side column of facts. Models, online plugins and accounts all use it, so they read the same way.
import { useId, useRef, useState } from 'react';

/**
 * art: the picture (a node). title, by (the small line under it), does (one sentence). actions: the buttons in the head.
 * notes: anything that needs attention, shown between the head and the tabs. tabs: [[key, label, body]]; a tab with no
 * body is left out. facts: [[label, value]]; a fact with no value is left out. tab and onTab: let the caller choose the
 * tab (for a button that opens one); without them the page keeps its own.
 */
export function StoreShell({ art, title, by, does, actions, notes, tabs, facts = [], tab: asked, onTab }) {
  const shown = tabs.filter(([, , body]) => body);
  const [own, setOwn] = useState(shown[0]?.[0]);
  const wanted = asked ?? own;
  const tab = shown.some(([key]) => key === wanted) ? wanted : shown[0]?.[0];
  const set = (key) => { setOwn(key); onTab?.(key); };
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const tabRefs = useRef({});
  // Arrow keys move between tabs and show the tab they land on; Tab leaves the row.
  const onKey = (event) => {
    const at = shown.findIndex(([key]) => key === tab);
    const to = event.key === 'ArrowRight' ? (at + 1) % shown.length : event.key === 'ArrowLeft' ? (at + shown.length - 1) % shown.length : event.key === 'Home' ? 0 : event.key === 'End' ? shown.length - 1 : -1;
    if (to < 0) return;
    event.preventDefault(); set(shown[to][0]); tabRefs.current[shown[to][0]]?.focus();
  };
  const rows = facts.filter(([, value]) => value);
  return <div className="store-page">
    <div className="store-head">
      {art}
      <div className="store-title"><h2>{title}</h2>
        {by && <p className="store-by">{by}</p>}
        {does && <p className="store-does">{does}</p>}
        {actions && <div className="store-actions">{actions}</div>}
      </div>
    </div>
    {notes}
    <div className="store-body">
      <div className="store-main">
        <div className="store-tabs" role="tablist" aria-label={`About ${title}`} onKeyDown={onKey}>
          {shown.map(([key, label]) => <button key={key} type="button" role="tab" id={`${uid}-tab-${key}`} aria-controls={`${uid}-panel-${key}`} ref={(el) => { tabRefs.current[key] = el; }} aria-selected={tab === key} tabIndex={tab === key ? 0 : -1} onClick={() => set(key)}>{label}</button>)}
        </div>
        {shown.map(([key, , body]) => <div key={key} role="tabpanel" id={`${uid}-panel-${key}`} aria-labelledby={`${uid}-tab-${key}`} hidden={tab !== key}><div className="store-panel">{body}</div></div>)}
      </div>
      {rows.length > 0 && <aside className="store-side" aria-label="Facts"><dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></aside>}
    </div>
  </div>;
}
