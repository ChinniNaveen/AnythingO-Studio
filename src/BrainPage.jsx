// The Studio brain (#115), opened by the brain button in the top bar. Two brains on one page: the Studio brain, which
// holds for every project (films, music, pictures, 3D), and the open film's own brain. Each has four lists (facts,
// rules, verdicts, decisions) that the steps read together: picture and video prompts take the rules, facts and
// decisions for their area (src/shot-prompt.mjs shotBrain). Search, add, edit, pause and delete.
// The files are <Studio data>/brain/brain.json and <film>/brain/brain.json, plain JSON any tool can read.
import { useCallback, useEffect, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { AREA_WORDS, BRAIN_AREAS, BRAIN_KINDS, KIND_HELP, KIND_WORDS, rememberSuggestion, searchBrain } from './project-brain.mjs';
import './brain-page.css';
import { plainError } from './plain-error.mjs';
import { useModalDialog } from './useModalDialog.js';

const clean = (e) => plainError(e?.message || e);
const blank = (kind, scope) => ({ kind, text: '', area: 'all', about: '', scope });
export const SCOPE_WORDS = { studio: 'All of Studio', film: 'This film' };

export default function BrainPage({ desktop, visible }) {
  const [brains, setBrains] = useState({ studio: null, film: null, filmName: '', root: '' });
  const [scope, setScope] = useState('studio');
  const [problem, setProblem] = useState('');
  const [query, setQuery] = useState('');
  const [area, setArea] = useState('');
  const [draft, setDraft] = useState(null); // a new item: { kind, text, area, about, scope }
  const [editing, setEditing] = useState(null); // { id, kind, text, area, about }
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    if (!desktop?.brainRead) return;
    try { const got = await desktop.brainRead(); setBrains({ studio: got?.studio || null, film: got?.film || null, filmName: got?.filmName || '', root: got?.root || '' }); setProblem(got?.problem || ''); if (!got?.root) setScope('studio'); } catch (e) { setProblem(clean(e)); }
  }, [desktop]);
  useEffect(() => { if (visible) load(); }, [visible, load]);

  const change = async (what, note = '') => {
    setMessage('');
    try { const got = await desktop.brainChange(what); setBrains((b) => ({ ...b, [got.scope === 'studio' ? 'studio' : 'film']: got.brain })); if (note) setMessage(note); return true; } catch (e) { setMessage(clean(e)); return false; }
  };
  const add = async (e) => { e.preventDefault(); const { kind, scope: where, ...item } = draft; if (await change({ scope: where, kind, add: item }, where === 'studio' ? 'Saved for all of Studio. Every project uses it from now on.' : 'Saved for this film. Its next pictures and videos use it.')) { setDraft(null); setScope(where); } };
  const save = async (e) => { e.preventDefault(); const { id, kind, ...item } = editing; if (await change({ scope, id, kind, edit: item })) setEditing(null); };

  if (!desktop?.brainRead) return <main className="movie-content"><p className="help-info">Open the AnythingO Studio desktop app to use the Studio brain.</p></main>;
  const brain = brains[scope];
  const shown = brain ? searchBrain(brain, query) : null;
  const count = (b) => (b ? BRAIN_KINDS.reduce((n, k) => n + b[k].length, 0) : 0);
  const filtered = (kind) => (shown?.[kind] || []).filter((i) => !area || i.area === area);
  const scopes = brains.root ? ['studio', 'film'] : ['studio'];

  return <main className="movie-content board-wide brain-page">
    <div className="film-section-heading"><div><h2>Studio brain</h2>
      <p>What Studio has decided and learned. Every step starts from it, with any model: what is kept for all of Studio holds in every project, and each film adds its own. A fix you write here holds for the next shots too.</p></div>
      <button className="primary" onClick={() => { setDraft(blank('rules', scope)); setEditing(null); }}><LineIcon name="plus" /> Add</button></div>
    <div className="movie-tabs brain-scopes" role="tablist" aria-label="Which brain">
      {scopes.map((id) => <button key={id} role="tab" aria-selected={scope === id} className={scope === id ? 'active' : ''} onClick={() => { setScope(id); setEditing(null); }}>
        {id === 'film' ? `This film: ${brains.filmName || 'open film'}` : SCOPE_WORDS.studio} <small>{count(brains[id])}</small></button>)}
    </div>
    {!brains.root && <p className="hint">Open a film in Films to see and add to its own brain too.</p>}
    {problem && <p className="movie-message" role="alert">{problem}</p>}
    {message && <p className="movie-message" role="status">{message}</p>}
    <div className="brain-tools">
      <label className="brain-search">Search<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Words, a name, a place" /></label>
      <label>Step<select value={area} onChange={(e) => setArea(e.target.value)}><option value="">All steps</option>{BRAIN_AREAS.map((a) => <option key={a} value={a}>{AREA_WORDS[a]}</option>)}</select></label>
      <span className="hint">{scope === 'studio' ? 'Saved in Studio\'s own folder, used by every project' : 'Saved in the film\'s brain folder'}</span>
    </div>
    {draft && <ItemForm title="Remember something new" value={draft} onChange={setDraft} onSubmit={add} onCancel={() => setDraft(null)} submit="Save" scopes={scopes} />}
    {shown && <div className="brain-lists">{BRAIN_KINDS.map((kind) => <section key={kind} className="brain-list" aria-label={KIND_WORDS[kind]}>
      <header><h3>{KIND_WORDS[kind]}</h3><button onClick={() => { setDraft(blank(kind, scope)); setEditing(null); }} aria-label={`Add to ${KIND_WORDS[kind]}`} title="Add"><LineIcon name="plus" size={14} /></button></header>
      <p className="hint">{KIND_HELP[kind]}</p>
      {filtered(kind).length === 0 && <p className="hint brain-none">{query || area ? 'Nothing matches.' : 'Nothing yet.'}</p>}
      <ul>{filtered(kind).map((item) => editing?.id === item.id
        ? <li key={item.id}><ItemForm title="Change it" value={editing} onChange={setEditing} onSubmit={save} onCancel={() => setEditing(null)} submit="Save" /></li>
        : <li key={item.id} className={`brain-item${item.paused ? ' paused' : ''}`}>
          <p>{item.text}</p>
          <small>{AREA_WORDS[item.area]}{item.about ? ` · ${item.about}` : ''} · {item.source}, {item.date}{item.used ? ` · helped ${item.used} time${item.used === 1 ? '' : 's'}` : ''}{item.seeded ? ' · already in every prompt' : ''}{item.paused ? ' · paused' : ''}</small>
          <span className="brain-actions">
            <button onClick={() => { setEditing({ id: item.id, kind, text: item.text, area: item.area, about: item.about }); setDraft(null); }}>Edit</button>
            <button onClick={() => change({ scope, id: item.id, pause: !item.paused })} title={item.paused ? 'Use it again' : 'Keep it, but leave it out of prompts for now'}>{item.paused ? 'Use again' : 'Pause'}</button>
            <button className="brain-delete" onClick={() => change({ scope, id: item.id, remove: true })} aria-label={`Delete: ${item.text}`}><LineIcon name="trash" size={14} /></button>
          </span>
        </li>)}</ul>
    </section>)}</div>}
  </main>;
}

/** The add and edit form: which list, the words, which step it is for and who or what it is about. */
export function ItemForm({ title, value, onChange, onSubmit, onCancel, submit, scopes = null }) {
  const set = (key) => (e) => onChange({ ...value, [key]: e.target.value });
  return <form className="brain-form" onSubmit={onSubmit} aria-label={title}>
    <strong>{title}</strong>
    <label>Words<textarea autoFocus rows="2" value={value.text} onChange={set('text')} placeholder={value.kind === 'rules' ? 'Sky has exactly two arms; her left hand holds the lantern.' : 'Write it the way you would tell a person.'} /></label>
    <div className="brain-form-row">
      <label>List<select value={value.kind} onChange={set('kind')}>{BRAIN_KINDS.map((k) => <option key={k} value={k}>{KIND_WORDS[k]}</option>)}</select></label>
      <label>For<select value={value.area} onChange={set('area')}>{BRAIN_AREAS.map((a) => <option key={a} value={a}>{AREA_WORDS[a]}</option>)}</select></label>
      <label>About (optional)<input value={value.about} onChange={set('about')} placeholder="A character, place or thing" /></label>
      {scopes && scopes.length > 1 && <label>Keep for<select value={value.scope} onChange={set('scope')}>{scopes.map((id) => <option key={id} value={id}>{SCOPE_WORDS[id]}</option>)}</select></label>}
    </div>
    <p className="hint">With a name in About, it is used only in shots with that name. Say what should be there, not what shouldn't: a model tends to draw whatever is named.</p>
    <div className="brain-form-row"><button className="primary" type="submit" disabled={!value.text.trim()}>{submit}</button><button type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

/**
 * "Remember this" under a shot's marks: turns what went wrong (or right) into a brain item, so the fix holds for the
 * next shots instead of only this one. It starts from the shot's mark, note and failed check (rememberSuggestion).
 */
export function RememberThis({ shot, onSave }) {
  const [form, setForm] = useState(null);
  const [hint, setHint] = useState('');
  const start = () => { const s = rememberSuggestion(shot); setHint(s.hint); setForm({ kind: s.kind, text: s.text, area: s.area, about: s.about, scope: 'film' }); };
  const submit = async (e) => { e.preventDefault(); const { kind, scope, ...item } = form; if (await onSave(kind, { ...item, source: `Shot ${shot.number}` }, scope)) setForm(null); };
  if (!form) return <div className="remember-this"><button onClick={start} title="Save a rule or verdict in the brain, so the next shots use it too"><LineIcon name="brain" size={14} /> Remember this</button></div>;
  return <div className="remember-this brain-page">{hint && <p className="hint">{hint}</p>}<ItemForm title="Remember this for the next shots" value={form} onChange={setForm} onSubmit={submit} onCancel={() => setForm(null)} submit="Save in the brain" scopes={['film', 'studio']} /></div>;
}

/**
 * The Studio brain as a popup over any page, in the same window as About and Templates (0.6.164, Naveen: "in brain
 * cross button"): a fixed header with the close button in the corner, the brain scrolling below. Escape or × closes it.
 */
export function BrainWindow({ desktop, onClose }) {
  const dialogRef = useRef(null);
  useModalDialog(dialogRef, {
    onClose,
    onEscape: (event) => {
      if (event.target?.closest?.('.brain-form') && /input|textarea|select/i.test(event.target?.tagName || '')) return;
      event.preventDefault();
      onClose();
    },
  });
  return <div ref={dialogRef} tabIndex={-1} className="film-dialog-backdrop brain-popup" role="dialog" aria-modal="true" aria-label="Studio brain" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
   <section className="brain-card film-dark">
    <header className="brain-card-head"><span className="brain-card-mark" aria-hidden="true"><LineIcon name="brain" size={20} /></span>
      <div><h2>Studio brain</h2><p>What Studio has decided and learned. Every step starts from it, with any model.</p></div>
      <button className="brain-card-close" type="button" aria-label="Close the brain" title="Close (Esc)" onClick={onClose}><LineIcon name="close" size={16} /></button></header>
    <BrainPage desktop={desktop} visible />
   </section>
  </div>;
}
