import { useCallback, useEffect, useRef, useState } from 'react';
import Picklist from './Picklist.jsx';
import { agentModelText, flattenMessages } from './agent.mjs';
import { bestLocalWriter, scriptRequest } from './film-plan.mjs';
import { WRITERS } from './presets.js';
import { wantsHelp, helperMessages, cleanSuggestion, helperModels, googleAccountCall, lostText } from './box-helper.mjs';
import { plainError } from './plain-error.mjs';

const CHOSEN = 'flows-box-helper-model';
const remembered = () => { try { return localStorage.getItem(CHOSEN) || ''; } catch { return ''; } };
const remember = (value) => { try { localStorage.setItem(CHOSEN, value); } catch { /* it only saves a click */ } };
const labelOf = (box) => (box.getAttribute('aria-label') || box.closest('label')?.childNodes[0]?.textContent || '').trim();
const describe = (box) => ({ tag: box.tagName, type: box.getAttribute('type') || '', disabled: box.disabled, readOnly: box.readOnly, label: labelOf(box), placeholder: box.placeholder || '', className: box.className || '', optedIn: !!box.closest('[data-box-help]'), optedOut: !!box.closest('[data-no-box-help]') });

/** What is filled in around a box, so the model knows which film and shot this is. */
function aroundBox(box) {
  const area = box.closest('.shot-edit-details, .film-dialog, .movie-card, section, form') || box.parentElement;
  return [...area.querySelectorAll('textarea, input:not([type]), input[type=text]')].filter((other) => other !== box && other.value?.trim() && !/key|token|password/i.test(labelOf(other)))
    .map((other) => `${labelOf(other) || 'Note'}: ${other.value.trim().slice(0, 400)}`).join('\n');
}

/** Puts text in a box the way typing does, so the page sees and saves the change. */
function typeInto(box, text) {
  const proto = box.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(box, text);
  box.dispatchEvent(new Event('input', { bubbles: true }));
}

/** One button for every text box in the app. Added once here, so a new box gets it without any extra work. */
export default function BoxHelper({ desktop }) {
  const [box, setBox] = useState(null);
  const [place, setPlace] = useState(null);
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState([]);
  const [model, setModel] = useState('');
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [answer, setAnswer] = useState('');
  const [undo, setUndo] = useState(null);
  const openRef = useRef(false); openRef.current = open;
  const asked = useRef(0);
  const panel = useRef(null);

  const close = useCallback(() => { asked.current += 1; setOpen(false); setBusy(false); setAnswer(''); setError(''); setAsk(''); setUndo(null); }, []);
  const measure = useCallback((target) => { const r = target.getBoundingClientRect(); setPlace({ top: r.top, right: r.right, bottom: r.bottom, left: r.left }); }, []);

  useEffect(() => {
    if (!desktop?.executeHttp) return undefined;
    const focus = (event) => {
      const target = event.target;
      if (panel.current?.contains(target) || !target?.matches?.('textarea, input')) return;
      if (!wantsHelp(describe(target))) { if (!openRef.current) setBox(null); return; }
      if (openRef.current && target !== box) close();
      setBox(target); measure(target);
    };
    // A click somewhere else hides the button, unless it was on the helper itself.
    const press = (event) => { if (panel.current?.contains(event.target) || event.target === box) return; if (!openRef.current && !event.target?.matches?.('textarea, input')) setBox(null); };
    // The box can go away, or sit on a page that has been hidden. The button goes with it.
    const follow = () => { if (box?.isConnected && box.getClientRects().length) measure(box); else { setBox(null); close(); } };
    document.addEventListener('focusin', focus); document.addEventListener('mousedown', press);
    window.addEventListener('resize', follow); window.addEventListener('scroll', follow, true);
    const gone = setInterval(follow, 500);
    return () => { document.removeEventListener('focusin', focus); document.removeEventListener('mousedown', press); window.removeEventListener('resize', follow); window.removeEventListener('scroll', follow, true); clearInterval(gone); };
  }, [desktop, box, close, measure]);

  const start = async () => {
    setOpen(true); setError(''); setAnswer(''); setUndo(null);
    let local = ''; let keys = [];
    try { const tags = await desktop.executeHttp(crypto.randomUUID(), { method: 'GET', url: 'http://127.0.0.1:11434/api/tags', headers: {}, timeout: 12, token: '' }); const chosen = await Promise.resolve(desktop.localWriterGet?.()).catch(() => ''); local = bestLocalWriter(typeof tags === 'string' ? JSON.parse(tags) : tags, chosen); } catch { /* no models on this PC */ }
    try { keys = (await desktop.pluginStatus()).providers.filter((p) => p.hasKey && p.installed && p.enabled).map((p) => p.id); } catch { /* no keys to offer */ }
    let google = false; let chatgptModel = '';
    try { const status = await desktop.pluginStatus(); google = (await desktop.googleStatus()).connected && status.providers.some((p) => p.id === 'gemini' && p.enabled); } catch { /* not signed in */ }
    try { if ((await desktop.chatgptStatus())?.connected) { const found = await desktop.chatgptModels(); const first = found?.[0]; chatgptModel = typeof first === 'string' ? first : first?.id || first?.slug || ''; } } catch { /* not signed in */ }
    const list = helperModels(local, WRITERS, keys, { google, chatgptModel });
    setModels(list);
    setModel((now) => (list.some(([value]) => value === now) ? now : list.some(([value]) => value === remembered()) ? remembered() : list[0]?.[0] || ''));
    if (!list.length) setError('No AI model is ready. Add one in Plugins, on the top bar.');
  };

  /** A render holds the graphics card. A model on this PC would crawl beside it, so it waits. */
  const gpuBusy = async () => {
    if (!model.startsWith('ollama:')) return false;
    try { const raw = await desktop.executeHttp(crypto.randomUUID(), { method: 'GET', url: 'http://127.0.0.1:8188/queue', headers: {}, timeout: 3, token: '' }); const queue = typeof raw === 'string' ? JSON.parse(raw) : raw; return (queue.queue_running || []).length > 0; } catch { return false; }
  };

  const askModel = async (messages) => {
    if (model.startsWith('chatgpt:')) return agentModelText(model, await desktop.chatgptGenerate(crypto.randomUUID(), { model: model.slice('chatgpt:'.length), input: flattenMessages(messages) }));
    const { model: value, provider } = googleAccountCall(model);
    const call = scriptRequest(value, messages);
    if (!call) throw new Error('Choose a model first.');
    return agentModelText(value, await desktop.executeHttp(crypto.randomUUID(), { ...call, ...(provider ? { provider } : {}), token: '' }));
  };

  const suggest = async () => {
    const ticket = asked.current + 1; asked.current = ticket;
    setBusy(true); setError(''); setAnswer('');
    try {
      if (await gpuBusy()) throw new Error('A picture or video is being made. Try again when it has finished.');
      const info = describe(box);
      const messages = helperMessages({ label: info.label, placeholder: info.placeholder, text: box.value, around: aroundBox(box), ask });
      const made = cleanSuggestion(await askModel(messages), info.label);
      if (ticket !== asked.current) return;
      if (!made) throw new Error('The model gave back nothing. Try again, or choose another.');
      if (lostText(box.value, made)) throw new Error('The model gave back too little, so your text was kept as it was. Try again, or choose another.');
      setAnswer(made);
    } catch (e) { if (ticket === asked.current) setError(plainError(e?.message || e).replace(/^HTTP (\d+) \./, 'The company refused this (error $1).')); } finally { if (ticket === asked.current) setBusy(false); }
  };

  const use = () => { setUndo(box.value); typeInto(box, answer); setAnswer(''); box.focus(); };
  const takeBack = () => { typeInto(box, undo); setUndo(null); box.focus(); };

  if (!box || !place) return null;
  const wide = 380;
  const left = Math.max(8, Math.min(window.innerWidth - wide - 8, place.right - wide));
  const below = place.bottom + 340 < window.innerHeight;
  const hasText = !!box.value?.trim();
  return <div ref={panel} className="box-helper-layer">
    {!open && <button type="button" className="box-helper-button" style={{ top: Math.max(4, place.top + 4), left: Math.max(4, place.right - 34) }} aria-label={hasText ? 'Improve this with AI' : 'Write this with AI'} title={hasText ? 'Improve this with AI' : 'Write this with AI'} onMouseDown={(e) => e.preventDefault()} onClick={start}>✦</button>}
    {open && <section className="box-helper" role="dialog" aria-label="AI help for this box" style={{ left, width: wide, ...(below ? { top: place.bottom + 6 } : { bottom: window.innerHeight - place.top + 6 }) }}>
      <div className="box-helper-head"><strong>{hasText ? 'Improve this with AI' : 'Write this with AI'}</strong><button type="button" aria-label="Close AI help" title="Close" onClick={close}>✕</button></div>
      {models.length > 0 && <label>Model<Picklist aria-label="AI model" value={model} disabled={busy} onChange={(e) => { setModel(e.target.value); remember(e.target.value); }}>{models.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</Picklist></label>}
      <label>What you want (you can leave this empty)<input data-no-box-help value={ask} disabled={busy} placeholder="Sadder, shorter, more detail…" onChange={(e) => setAsk(e.target.value)} /></label>
      {!answer && undo === null && <button type="button" className="primary" disabled={busy || !model} onClick={suggest}>{busy ? 'Writing…' : 'Suggest'}</button>}
      {error && <p className="movie-message" role="alert">{error}</p>}
      {answer && <><div className="box-helper-answer" tabIndex={0}>{answer}</div><div className="box-helper-actions"><button type="button" className="primary" onClick={use}>Use this</button><button type="button" onClick={suggest} disabled={busy}>{busy ? 'Writing…' : 'Try again'}</button><button type="button" onClick={close}>Keep mine</button></div></>}
      {undo !== null && <div className="box-helper-actions"><span>Done.</span><button type="button" onClick={takeBack}>Undo</button><button type="button" onClick={close}>Close</button></div>}
    </section>}
  </div>;
}
