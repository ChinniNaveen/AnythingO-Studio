import SafeFrame from './SafeFrame.jsx';
import { useEffect, useState } from 'react';
import { findMedia, localMedia } from './MediaPreview.jsx';
import LineIcon from './LineIcon.jsx';
import RunPanel from './RunPanel.jsx';
import FormField from './FormField.jsx';
import MediaZoom from './MediaZoom.jsx';
import { simpleScreen, simpleAnswers, simpleResults, simpleTextResults, simpleStatus, groupFields } from './simple-view.mjs';

const media = (output) => [...findMedia(output), ...localMedia(output)];

// The first thing people see: what do you want to make? Flagship Studio workspaces plus quick AI flows.
export const START_CHOICES = [
  { key: 'picture', tab: 'image', title: 'A picture', text: 'Create a picture or change one you have.', art: 'linear-gradient(135deg,#6b4a3a,#20150f)', icon: 'picture' },
  { key: 'video', tab: 'video', title: 'A video', text: 'Choose a picture and turn it into a video.', art: 'linear-gradient(135deg,#2e3f5a,#0f1520)', icon: 'video' },
  { key: 'film', tab: 'films', title: 'A film', text: 'Plan a story, cast, shots, voices and rough cut.', art: 'linear-gradient(135deg,#5a3548,#1b0f17)', icon: 'film' },
  { key: 'sound', tab: 'sound', title: 'Music & voice', text: 'Make songs with lyrics, backing tracks or narrations.', art: 'linear-gradient(135deg,#1f4542,#0b1918)', icon: 'music' },
  { key: 'editor', tab: 'editor', title: 'Edit a video', text: 'Trim clips, add subtitles, voice tracks and export.', art: 'linear-gradient(135deg,#4f3a2a,#1b130d)', icon: 'cut' },
  { key: 'idea-to-short', title: 'A Short', text: 'Turn one idea into a 30 s Short with sound.', art: 'linear-gradient(135deg,#5a4224,#1d140a)', icon: 'short' },
  { key: '3d-scene', tab: '3d', title: 'A 3D scene', text: 'Stage sets, blocking puppets, cameras and lights in 3D.', art: 'linear-gradient(135deg,#2a3e5e,#0f1624)', icon: 'cube' },
];

export const QUICK_FLOW_CHOICES = [
  { key: 'speech', sample: true, title: 'A voice', text: 'Type a line and hear it spoken.', art: 'linear-gradient(135deg,#1d3a2a,#0b1610)', icon: 'voice' },
  { key: 'ask-ai', title: 'Ask or write with AI', text: 'Summarise, rewrite or ask a question. Free on your PC.', art: 'linear-gradient(135deg,#4a432a,#16130b)', icon: 'write' },
  { key: 'agent-logline', title: 'An AI agent', text: 'An AI that asks you questions and uses tools to finish a job.', art: 'linear-gradient(135deg,#2a3f4a,#0b1418)', icon: 'agent' },
  { key: 'idea-to-shots', title: 'Shots from a story idea', text: 'One line in. A plan, character sheets and a shot list out.', art: 'linear-gradient(135deg,#3a2f4a,#14101c)', icon: 'shots' },
];

const LINKS_KEY = 'flows-start-links';
const readLinks = () => { try { return JSON.parse(localStorage.getItem(LINKS_KEY) || '{}') || {}; } catch { return {}; } };

const ICONS = {
  picture: <><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-8 8" /></>,
  video: <><rect x="2" y="6" width="14" height="12" rx="2" /><path d="M16 10l6-3v10l-6-3" /></>,
  film: <><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M7 3v18M17 3v18M3 8h4M3 16h4M17 8h4M17 16h4" /></>,
  music: <><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></>,
  cut: <><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12" /></>,
  short: <path d="M13 2.5 4.5 13.5H12l-1 8 8.5-11H12z" />,
  cube: <><path d="M12 3 4 7.5v9L12 21l8-4.5v-9z" /><path d="M4 7.5 12 12l8-4.5M12 12v9" /></>,
  voice: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  write: <><path d="M4 5h16v11H8l-4 4z" /><path d="M8 9h8M8 12h5" /></>,
  agent: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4-6 8-6s7 2 8 6" /></>,
  shots: <><path d="M4 4h16v16H4z" /><path d="M4 9h16M9 9v11M4 14h5" /></>,
};

const RECENT_LABELS = {
  project: 'Project',
  film: 'Film',
  scene: '3D Scene',
  workflow: 'Workflow',
  flow: 'Workflow',
};

const RECENT_ICONS = {
  project: 'folder',
  film: 'film',
  scene: 'cube',
  workflow: 'story',
  flow: 'story',
};

const recentKind = (f) => {
  if (f?.kind && RECENT_LABELS[f.kind]) return f.kind === 'flow' ? 'workflow' : f.kind;
  const lower = String(f?.path || '').toLowerCase();
  if (lower.endsWith('.anythingo')) return 'project';
  if (lower.endsWith('.films')) return 'film';
  if (lower.endsWith('.scene')) return 'scene';
  return 'workflow';
};

function StartScreen({ onHelp, desktop, onPlugins, onPick, onPickFile, onOpen, onOpenRecent, onOpenTab }) {
  const [recent, setRecent] = useState([]);
  const [recentFilter, setRecentFilter] = useState('all');
  const [links, setLinks] = useState(readLinks);
  const saveLinks = (next) => { setLinks(next); try { localStorage.setItem(LINKS_KEY, JSON.stringify(next)); } catch { /* convenience only */ } };
  const link = async (key) => { const picked = await desktop?.pickFlow?.(); if (picked) saveLinks({ ...links, [key]: picked }); };
  useEffect(() => { desktop?.recentFiles?.().then((r) => setRecent(Array.isArray(r) ? r.slice(0, 10) : []), () => {}); }, [desktop]);

  const relocate = async (filePath) => {
    if (!desktop?.recentRelocate) return;
    try {
      const res = await desktop.recentRelocate(filePath);
      if (Array.isArray(res?.items)) setRecent(res.items.slice(0, 10));
      else if (desktop?.recentFiles) setRecent((await desktop.recentFiles())?.slice(0, 10) || []);
    } catch {}
  };

  const remove = async (filePath) => {
    if (!desktop?.recentRemove) return;
    try {
      const next = await desktop.recentRemove(filePath);
      if (Array.isArray(next)) setRecent(next.slice(0, 10));
      else if (desktop?.recentFiles) setRecent((await desktop.recentFiles())?.slice(0, 10) || []);
    } catch {}
  };

  const filteredRecent = recent.filter((f) => {
    const k = recentKind(f);
    if (recentFilter === 'projects') return k === 'project' || k === 'film';
    if (recentFilter === 'workflows') return k === 'workflow' || k === 'scene';
    return true;
  });

  const tints = {
    picture: '#e08a4a',
    video: '#5b8def',
    film: '#d66b93',
    music: '#39b8a3',
    cut: '#cf824b',
    short: '#e8a838',
    cube: '#6d94f2',
    voice: '#3fbf7f',
    write: '#e0b04a',
    agent: '#38b2c9',
    shots: '#a77bea',
  };
  const renderCard = (c) => <div key={c.key} className="start-cell" style={{ '--tint': tints[c.icon] }}>
    <button className="start-choice" onClick={() => (links[c.key] ? onPickFile(links[c.key].path) : c.tab && onOpenTab ? onOpenTab(c.tab) : onPick(c.key))}>
      <span className="start-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[c.icon]}</svg></span>
      <span className="start-text"><b>{c.title}</b><span>{c.text}</span>
        {links[c.key] && <span className="start-uses">Uses {links[c.key].name}</span>}</span>
      <span className="start-go" aria-hidden="true"><LineIcon name="arrow" size={16} /></span>
    </button>
    {desktop?.pickFlow && <details className="start-link"><summary aria-label={`Customize ${c.title}`} title="Use your own saved flow for this card"><LineIcon name="more" size={16} /></summary>
      <div className="start-link-menu">
        <button onClick={() => link(c.key)}>{links[c.key] ? 'Change linked flow' : 'Use my own flow for this'}</button>
        {links[c.key] && <button onClick={() => { const { [c.key]: _gone, ...rest } = links; saveLinks(rest); }}>Use the ready-made one</button>}
      </div>
    </details>}
  </div>;
  return <div className="start-screen start-v2">
    <div className="start-top">
      <div>
        <h1>What do you want to <em>make</em>?</h1>
        <p className="start-sub">Pick a workspace or quick flow. AnythingO Studio asks only what it needs.</p>
      </div>
      <div className="start-actions">
        <button className="start-action" onClick={() => onOpenTab("new-scene")}><LineIcon name="cube" size={16} />Create 3D scene</button>
        <button className="start-action" onClick={onOpen}><LineIcon name="folder" size={16} />Open my own flow</button>
      </div>
    </div>
    <section className="start-section" aria-label="Create in Studio">
      <h2 className="start-section-head">Create in Studio</h2>
      <div className="start-choices">
        {START_CHOICES.map(renderCard)}
      </div>
    </section>
    <section className="start-section start-quick-flows" aria-label="Quick AI flows">
      <h2 className="start-section-head">Quick AI flows</h2>
      <div className="start-choices">
        {QUICK_FLOW_CHOICES.map(renderCard)}
      </div>
    </section>
    {recent.length > 0 && <section className="start-recent-list" aria-label="Recent work">
      <div className="start-recent-head">
        <h2>Continue where you left off</h2>
        <div className="start-recent-filters" role="group" aria-label="Filter recent items">
          <button type="button" className={recentFilter === 'all' ? 'active' : ''} aria-pressed={recentFilter === 'all'} onClick={() => setRecentFilter('all')}>All</button>
          <button type="button" className={recentFilter === 'projects' ? 'active' : ''} aria-pressed={recentFilter === 'projects'} onClick={() => setRecentFilter('projects')}>Projects &amp; Films</button>
          <button type="button" className={recentFilter === 'workflows' ? 'active' : ''} aria-pressed={recentFilter === 'workflows'} onClick={() => setRecentFilter('workflows')}>Workflows</button>
        </div>
      </div>
      <ul>{filteredRecent.map((f) => {
        const kind = recentKind(f);
        const label = RECENT_LABELS[kind] || 'Workflow';
        const icon = RECENT_ICONS[kind] || 'story';
        const cleanName = f.name || f.path.split(/[\\/]/).pop().replace(/\.(anythingo|films|scene|flow(\.json)?|json)$/i, '');
        const parts = f.path.split(/[\\/]/).filter(Boolean);
        const parent1 = parts.slice(-2, -1)[0] || '';
        const parent2 = parts.slice(-3, -2)[0] || '';
        const folderHint = parent1.toLowerCase() === cleanName.toLowerCase() ? (parent2 || parent1) : parent1;
        if (f.missing) {
          return <li key={f.path} className="start-recent-row missing">
            <div className="start-recent start-recent-missing" title={`Not found: ${f.path}`}>
              <span className="start-recent-icon"><LineIcon name={icon} size={16} /></span>
              <span className="start-recent-name">{cleanName}</span>
              <span className={`recent-kind-badge kind-${kind}`}>{label}</span>
              <span className="start-recent-where missing-note">Moved or missing</span>
              <span className="start-recent-actions">
                <button type="button" className="recent-mini-btn" onClick={() => relocate(f.path)}>Locate…</button>
                <button type="button" className="recent-mini-btn" onClick={() => remove(f.path)}>Remove</button>
              </span>
            </div>
          </li>;
        }
        return <li key={f.path} className="start-recent-row"><button className="start-recent" aria-label={cleanName} title={f.path} onClick={() => onOpenRecent(f.path)}>
          <span className="start-recent-icon"><LineIcon name={icon} size={16} /></span>
          <span className="start-recent-name">{cleanName}</span>
          <span className={`recent-kind-badge kind-${kind}`}>{label}</span>
          <span className="start-recent-where">{folderHint}</span>
          {f.modified && <small>{new Date(f.modified).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</small>}
        </button></li>;
      })}</ul>
      {filteredRecent.length === 0 && <p className="start-recent-empty">Nothing in this category yet.</p>}
    </section>}
  </div>;
}

// The simple screen: the flow's first question as a form, one Make button, then the results.
export default function SimpleView({ flowKey = '', onOpenTab, onHelp, onPickFile, onPlugins, showStart, onPick, onOpen, onOpenRecent, onStartOver, name, orderedNodes, run, busy, pending, onRespond, onRun, onStop, onAdvanced, answersRef, desktop, logs, vars, notice, onDismissNotice, onStoryboard }) {
  const screen = simpleScreen(orderedNodes);
  const cardKey = showStart ? '' : `${flowKey}\u0000${name || ''}\u0000${screen?.id || ''}\u0000${screen?.title || ''}\u0000${screen?.prompt || ''}\u0000${(screen?.fields || []).map((f) => `${f.name}:${f.label || ''}`).join('|')}`;
  const [typedState, setTypedState] = useState({ key: cardKey, values: {} });
  const typed = typedState.key === cardKey ? typedState.values : {};
  const setTyped = (updater) => setTypedState((prev) => {
    const base = prev.key === cardKey ? prev.values : {};
    return { key: cardKey, values: typeof updater === 'function' ? updater(base) : updater };
  });
  const [backNote, setBackNote] = useState('');
  useEffect(() => {
    setTypedState((prev) => (prev.key === cardKey ? prev : { key: cardKey, values: {} }));
    setBackNote('');
  }, [cardKey]);
  const answers = simpleAnswers(screen, typed);
  answersRef.current = screen ? { id: screen.id, answers, input: !!screen.input } : null;
  const results = simpleResults(run, orderedNodes, media);
  const textResults = simpleTextResults(run, orderedNodes);
  const status = simpleStatus(run, orderedNodes);
  const message = notice && <div className="notice simple-notice" role="alert">{notice}<button type="button" aria-label="Dismiss message" onClick={onDismissNotice}>✕</button></div>;
  if (showStart) return <div className="simple-view simple-start">{message}<StartScreen onOpenTab={onOpenTab} onHelp={onHelp} desktop={desktop} onPick={onPick} onOpen={onOpen} onOpenRecent={onOpenRecent} onPlugins={onPlugins} onPickFile={onPickFile} /></div>;
  const otherQuestion = pending && !(screen && pending.kind === 'screen' && pending.id === screen.id);
  const fieldGroups = screen ? groupFields(screen.fields) : [];
  const percent = busy && /(\d+)%\)/.test(status || '') ? Number(status.match(/(\d+)%\)/)[1]) : null;
  return <div className="simple-view simple-run">
    <div className="simple-hero">
      <button className="simple-back" onClick={busy ? () => setBackNote('Press Stop first, then Back.') : onStartOver} title="Back to What do you want to make?" aria-label="Back"><LineIcon name="back" size={16} /></button>
      <div className="simple-hero-text">
        <span className="simple-kicker">Make</span>
        <h2 className="simple-title" title={name}>{name || 'Untitled flow'}</h2>
        {screen && screen.prompt && <p className="simple-hint">{screen.prompt}</p>}
      </div>
      <div className="simple-links">
        <button className="simple-advanced" onClick={onAdvanced} title="Open this workflow in Steps"><LineIcon name="layout" size={15} />See the steps</button>
        {onStoryboard && <button className="simple-advanced" onClick={onStoryboard}><LineIcon name="film" size={15} />Open film storyboard</button>}
        <button className="simple-advanced" disabled={busy} onClick={onStartOver}><LineIcon name="plus" size={15} />Make something else</button>
      </div>
    </div>
    <section className="simple-card simple-form">
      {message}
      {backNote && busy && <p className="simple-hint" role="status">{backNote}</p>}
      <div className="simple-card-head"><h3>Your answers</h3>{fieldGroups.length > 0 && <small>{fieldGroups.length} {fieldGroups.length === 1 ? 'question' : 'questions'}</small>}</div>
      {!orderedNodes.length && <p className="simple-hint">This flow has no steps yet. Open the flow view to add some, or pick a template.</p>}
      <ol className="simple-steps">
      {fieldGroups.map((group, i) => group.length > 1
        ? <li className="simple-step" key={group[0].name}>
          <div className="simple-step-head"><span className="simple-num">{i + 1}</span><span>Pictures</span></div>
          <div className="simple-pic-row">{group.map((field) => <div className="simple-pic" key={field.name}>
            <span className="simple-pic-label">{field.label || field.name}</span>
            <FormField field={field} value={answers[field.name]} desktop={desktop} onChange={(v) => setTyped((t) => ({ ...t, [field.name]: v }))} />
          </div>)}</div>
        </li>
        : <li className="simple-step" key={group[0].name}>
          <div className="simple-step-head"><span className="simple-num">{i + 1}</span><span>{group[0].label || group[0].name}</span></div>
          <FormField field={group[0]} value={answers[group[0].name]} desktop={desktop} onChange={(v) => setTyped((t) => ({ ...t, [group[0].name]: v }))} />
        </li>)}
      </ol>
      {!screen && orderedNodes.length > 0 && <p className="simple-hint">This flow doesn't ask anything first. Press Make to run it.</p>}
      <div className="simple-make-row">
        {busy ? <button className="simple-make stop" onClick={onStop}><LineIcon name="stop" size={16} />Stop</button>
          : <button className="simple-make" disabled={!orderedNodes.length} onClick={onRun}><LineIcon name="play" size={16} />Make</button>}
        {status && <p className="simple-status" role="status">{status}</p>}
        {percent !== null && <div className="simple-bar" aria-hidden="true"><i style={{ width: `${percent}%` }} /></div>}
      </div>
    </section>
    <section className="simple-card simple-results">
      <div className="simple-card-head"><h3>Results</h3>{results.length > 0 && <small>{results.length} made</small>}</div>
      {otherQuestion && <RunPanel run={run} nodes={orderedNodes} pending={pending} onRespond={onRespond} logs={logs} vars={vars} onClear={() => {}} onSelect={() => {}} />}
      {textResults.map((item) => <details key={item.id} className="simple-text-result" open><summary>{item.title}</summary><pre>{item.text}</pre></details>)}
      {results.length ? <div className="simple-grid">{results.map((m, i) => <figure key={(m.src || '') + i}>
        {m.kind === 'image' ? <MediaZoom src={m.src} label={m.step || 'Generated picture'} className="media-zoom-thumb"><img src={m.src} alt={m.step || 'Generated picture'} /></MediaZoom> : m.kind === 'video' ? <><video src={m.src} controls /><MediaZoom src={m.src} kind="video" label={m.step || 'Generated video'} /></>
          : m.kind === 'audio' ? <audio src={m.src} controls /> : <SafeFrame title="Result" html={m.html} />}
        <figcaption>{m.step}</figcaption>
      </figure>)}</div>
        : !textResults.length && !otherQuestion && <div className="simple-empty-state">
          <span className="simple-empty-icon"><LineIcon name={busy ? 'clock' : 'picture'} size={28} /></span>
          <strong>{busy ? 'Making…' : 'Nothing made yet'}</strong>
          <p className="simple-empty">{busy ? 'Your results will show here when they are ready.' : 'Fill in your answers and press Make. Pictures, videos and sounds show here.'}</p>
          <div className="simple-ghosts" aria-hidden="true"><i /><i /><i /></div>
        </div>}
    </section>
  </div>;
}
