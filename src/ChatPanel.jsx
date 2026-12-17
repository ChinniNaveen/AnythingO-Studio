import './chat-panel.css';
import React, { useEffect, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { modelLabel } from '../electron/film-chat.mjs';
import { isSendEnter } from './enter-key.mjs';
import { plainError } from './plain-error.mjs';

// Point 9 (Naveen, 7 Nov 2026): a chat panel on every page. The person types; Claude Code on this PC, a Qwen model in Ollama,
// GPT (their OpenAI key) or Gemini (their Google key or account) answers with Studio's own film tools. Anything that uses
// the graphics card or money shows Allow and No here first.
export const CHAT_BRAINS = [
  { id: 'claude', name: 'Claude', icon: 'sparkle', note: 'Your Claude plan', label: 'Claude Code (your Claude plan)', missing: 'Claude Code is not installed on this PC.' },
  { id: 'qwen', name: 'On this PC', icon: 'chip', note: 'Free, on this PC', label: 'A model on this PC (free)', missing: 'No model on this PC that can use tools was found in Ollama. Start Ollama, or add one such as qwen3:8b.' },
  { id: 'gpt', name: 'GPT', icon: 'cloud', note: 'Your OpenAI key', label: 'GPT (your OpenAI key, paid)', missing: 'GPT is not set up. Install GPT / OpenAI in Plugins and add your key.', plugins: true },
  { id: 'gemini', name: 'Gemini', icon: 'star', note: 'Your key or Google sign-in', label: 'Gemini (your Google key or account)', missing: 'Gemini is not set up. Install Gemini in Plugins and add your key, or sign in with Google.', plugins: true },
];
const EXAMPLES = [['search', 'Why does shot 1.1 have three people?'], ['check', 'Check the plan and fix what you can'], ['clock', 'What is left to make, and how long will it take?']];
const chatAreaForPage = (page) => {
  const p = String(page || '').toLowerCase();
  if (/music|sound|voice|song/.test(p)) return 'music';
  if (/3d|scene/.test(p)) return '3d';
  if (/video|cut|edit/.test(p)) return 'video';
  if (/picture|image/.test(p)) return 'pictures';
  if (/story|film|board/.test(p)) return 'story';
  return 'all';
};
const remembered = () => { try { const id = localStorage.getItem('flows-chat-brain') || ''; return CHAT_BRAINS.some((b) => b.id === id) ? id : ''; } catch { return ''; } };
const blank = () => ({ claude: '', qwen: [], gpt: [], gemini: [] });

/** The brain to start on: the one picked last time, else the first that is ready. */
export function firstBrain(found = {}, now = '') {
  if (now) return now;
  return CHAT_BRAINS.find((b) => found[b.id])?.id || 'claude';
}

export default function ChatPanel({ desktop, open, onClose, onOpenPlugins, page = '' }) {
  const [brains, setBrains] = useState(null); // { claude: bool, qwen, gpt, gemini: model name or '' }
  const [checkingBrains, setCheckingBrains] = useState(false);
  const [brain, setBrain] = useState(remembered);
  const [items, setItems] = useState([]); // { kind: 'you' | 'text' | 'tool' | 'ask' | 'error', text, id?, answered? }
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false); // the who-answers menu, opening upward from the message box
  const session = useRef(blank()); // Claude keeps its own conversation (an id); the others are passed back each turn
  const list = useRef(null);
  const input = useRef(null);
  const answering = useRef(''); // who is answering, so each answer keeps its own icon
  const chatId = useRef(''); // this conversation's saved file, made on the first question
  const [view, setView] = useState('chat'); // 'chat' or 'history'
  const [saved, setSaved] = useState(null); // History: the saved chats, newest first
  const [confirm, setConfirm] = useState(''); // the saved chat waiting for "Delete" or "Keep"
  const [savedBrainIdx, setSavedBrainIdx] = useState(() => new Set());
  const [brainToast, setBrainToast] = useState('');
  const brainToastTimer = useRef(null);
  useEffect(() => () => { if (brainToastTimer.current) clearTimeout(brainToastTimer.current); }, []);

  const look = async (fresh = false) => {
    if (!desktop?.chatBrains) return;
    setCheckingBrains(true);
    try {
      const raw = await desktop.chatBrains(fresh ? { fresh: true } : undefined);
      const found = raw && typeof raw === 'object' ? raw : { claude: false, qwen: '', gpt: '', gemini: '' };
      setBrains(found);
      setBrain((now) => firstBrain(found, now));
    } catch {
      setBrains({ claude: false, qwen: '', gpt: '', gemini: '' });
    } finally {
      setCheckingBrains(false);
    }
  };
  useEffect(() => { if (open && desktop?.chatBrains) look(); }, [open, desktop]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  // Esc closes the who-answers menu, then History, then the panel.
  useEffect(() => {
    if (!open) return undefined;
    const key = (e) => { if (e.key !== 'Escape' || e.defaultPrevented) return; if (picking) setPicking(false); else if (confirm) setConfirm(''); else if (view === 'history') setView('chat'); else onClose?.(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, picking, onClose, confirm, view]);
  useEffect(() => desktop?.onChatEvent?.((event) => setItems((now) => [...now, { ...event, brain: answering.current }])), [desktop]);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' }); }, [items, busy]);
  // Save the conversation after each answer, so History can bring it back after Studio is closed.
  useEffect(() => {
    if (busy || !chatId.current || !items.some((item) => item.kind === 'you') || !desktop?.chatHistorySave) return;
    Promise.resolve(desktop.chatHistorySave({ id: chatId.current, items, session: session.current, brain: answering.current || brain, model: brains?.qwen && (answering.current || brain) === 'qwen' ? brains.qwen : '' })).catch(() => {});
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const showHistory = async () => {
    if (view === 'history') { setView('chat'); return; }
    setConfirm(''); setSaved(null); setView('history');
    try { setSaved(await desktop.chatHistoryList()); } catch { setSaved([]); }
  };
  const openSaved = async (id) => {
    try {
      const chat = await desktop.chatHistoryLoad(id);
      chatId.current = chat.id; session.current = { ...blank(), ...chat.session }; setItems(chat.items || []);
      if (CHAT_BRAINS.some((b) => b.id === chat.brain)) setBrain(chat.brain);
      setView('chat');
    } catch (error) { setSaved((now) => now?.filter((c) => c.id !== id) || []); }
  };
  const removeSaved = async (id) => {
    setConfirm('');
    try { await desktop.chatHistoryDelete(id); } catch { /* already gone */ }
    setSaved((now) => (now || []).filter((c) => c.id !== id));
    if (id === chatId.current) { chatId.current = ''; session.current = blank(); setItems([]); }
  };

  const pick = (id) => { setPicking(false); setBrain(id); try { localStorage.setItem('flows-chat-brain', id); } catch { /* only a convenience */ } };
  // A model on this PC, picked in the menu: saved as Studio's local writer too, so the chat, the writer and the box helper agree.
  const pickLocal = (name) => {
    pick('qwen');
    setBrains((now) => ({ ...now, qwen: name }));
    Promise.resolve(desktop.localWriterSet?.(name)).catch(() => {});
  };
  const fresh = () => { session.current = blank(); chatId.current = ''; setItems([]); setSavedBrainIdx(new Set()); setBrainToast(''); setView('chat'); };
  const saveMessageToBrain = async (index, text) => {
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 480);
    if (!clean || !desktop?.brainChange) return;
    try {
      await desktop.brainChange({
        scope: 'studio',
        kind: 'facts',
        add: { text: clean, area: chatAreaForPage(page), source: 'From chat' },
      });
      setSavedBrainIdx((prev) => new Set([...prev, index]));
      setBrainToast('Saved to Studio Brain.');
      window.dispatchEvent(new Event('flows-brain-changed'));
      if (brainToastTimer.current) clearTimeout(brainToastTimer.current);
      brainToastTimer.current = setTimeout(() => setBrainToast(''), 3200);
    } catch (error) {
      setBrainToast(plainError(error, 'Could not save to Studio Brain.'));
    }
  };
  const send = async (words = draft) => {
    const text = words.trim();
    if (!text || busy) return;
    setDraft(''); setBusy(true); setView('chat');
    if (!chatId.current && desktop.chatHistoryNewId) chatId.current = await Promise.resolve(desktop.chatHistoryNewId()).catch(() => '') || '';
    setItems((now) => [...now, { kind: 'you', text }]);
    const used = brain;
    answering.current = used;
    try {
      const done = await desktop.chatSend({ brain: used, text, sessionId: session.current.claude, history: used === 'claude' ? [] : session.current[used], page });
      if (used === 'claude') session.current.claude = done?.sessionId || session.current.claude;
      else session.current[used] = done?.history || session.current[used];
      if (done?.stopped) setItems((now) => [...now, { kind: 'tool', text: 'Stopped.' }]);
    } catch (error) {
      setItems((now) => [...now, { kind: 'error', text: plainError(error?.message || error) }]);
    } finally { setBusy(false); }
  };
  const answer = (id, yes) => { desktop.chatAnswer(id, yes); setItems((now) => now.map((item) => (item.id === id ? { ...item, answered: yes ? 'Allowed' : 'Not allowed' } : item))); };

  if (!desktop?.chatSend) return null;
  const chosen = CHAT_BRAINS.find((b) => b.id === brain) || CHAT_BRAINS[0];
  const ready = (b) => !brains || !!brains[b.id];
  const missing = ready(chosen) ? '' : chosen.missing;
  const model = chosen.id !== 'claude' && typeof brains?.[chosen.id] === 'string' ? brains[chosen.id] : '';
  const locals = Array.isArray(brains?.locals) ? brains.locals : [];
  const size = (bytes) => (bytes ? `${(bytes / 1e9).toFixed(1)} GB` : '');
  const lastTool = items.map((item) => item.kind).lastIndexOf('tool');
  return <aside className={`chat-panel${open ? ' open' : ''}`} aria-label="Chat" aria-hidden={!open} inert={open ? undefined : ''}>
    <div className="chat-head">
      <span className="chat-head-icon"><LineIcon name="chat" size={18} /></span>
      <div className="chat-head-title"><strong>Chat</strong><small>{page ? `Working on the ${page} page` : 'Ask about your film'}</small></div>
      {desktop.chatHistoryList && <button className={`chat-icon${view === 'history' ? ' on' : ''}`} onClick={showHistory} disabled={busy} title="Saved chats" aria-label="Saved chats" aria-pressed={view === 'history'}><LineIcon name="clock" size={18} /></button>}
      <button className="chat-icon" onClick={fresh} disabled={busy} title="Start a new chat" aria-label="New chat"><LineIcon name="plus" size={18} /></button>
      <button className="chat-icon" onClick={onClose} title="Close the chat" aria-label="Close the chat"><LineIcon name="close" size={18} /></button>
    </div>
    {view === 'history' ? <div className="chat-list chat-history">
      <h3>Saved chats</h3>
      {saved === null ? <div className="chat-step running"><i className="chat-spin" aria-hidden="true" /><span>Loading</span></div>
        : !saved.length ? <p className="chat-history-none">No saved chats yet. Each chat is saved here after its first answer.</p>
          : saved.map((c) => <div key={c.id} className={`chat-saved${c.id === chatId.current ? ' current' : ''}`}>
            {confirm === c.id ? <div className="chat-saved-confirm"><span>Delete “{c.title}”? This can’t be undone.</span><div><button onClick={() => setConfirm('')}>Keep</button><button className="danger" onClick={() => removeSaved(c.id)}>Delete</button></div></div>
              : <><button className="chat-saved-open" onClick={() => openSaved(c.id)} title="Open this chat and carry on">
                <span className="chat-avatar"><LineIcon name={(CHAT_BRAINS.find((b) => b.id === c.brain) || CHAT_BRAINS[0]).icon} size={14} /></span>
                <span className="chat-saved-words"><strong>{c.title}</strong><small>{[new Date(c.updated).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), c.brain === 'qwen' && c.model ? modelLabel(c.model) : (CHAT_BRAINS.find((b) => b.id === c.brain) || CHAT_BRAINS[0]).name, `${c.count} ${c.count === 1 ? 'question' : 'questions'}`].join(' · ')}</small></span>
              </button>
              <button className="chat-icon chat-saved-delete" onClick={() => setConfirm(c.id)} title="Delete this chat" aria-label={`Delete ${c.title}`}><LineIcon name="trash" size={16} /></button></>}
          </div>)}
    </div> : <div className="chat-list" ref={list}>
      {!items.length && <div className="chat-empty">
        <span className="chat-empty-icon"><LineIcon name={chosen.icon} size={26} /></span>
        <h3>Ask about your film</h3>
        <p>It can look at every shot and its frames, check and fix the plan, and start making. Anything that uses the graphics card asks you first.</p>
        {EXAMPLES.map(([icon, e]) => <button key={e} className="chat-example" onClick={() => send(e)} disabled={busy || !!missing}><LineIcon name={icon} size={16} /><span>{e}</span></button>)}
      </div>}
      {items.map((item, i) => {
        if (item.kind === 'ask') return <div key={i} className="chat-ask">
          <div className="chat-ask-top"><LineIcon name="bolt" size={16} /><strong>Waiting for approval</strong></div>
          <p>{item.text}</p>
          {item.answered ? <small className={item.answered === 'Allowed' ? 'yes' : 'no'}><LineIcon name={item.answered === 'Allowed' ? 'check' : 'close'} size={14} />{item.answered}</small>
            : <div className="chat-ask-buttons"><button onClick={() => answer(item.id, false)}>No</button><button className="primary" onClick={() => answer(item.id, true)}>Allow</button></div>}
        </div>;
        if (item.kind === 'tool') {
          const running = busy && i === lastTool && i === items.length - 1;
          return <div key={i} className={`chat-step${running ? ' running' : ''}`}>{running ? <i className="chat-spin" aria-hidden="true" /> : <LineIcon name={item.text === 'Stopped.' ? 'stop' : 'check'} size={13} />}<span>{item.text === 'Stopped.' ? 'Stopped' : item.text}</span></div>;
        }
        if (item.kind === 'text') {
          const wasSaved = savedBrainIdx.has(i);
          return <div key={i} className="chat-row ai">
            <span className="chat-avatar"><LineIcon name={(CHAT_BRAINS.find((b) => b.id === item.brain) || chosen).icon} size={14} /></span>
            <div className="chat-ai-body">
              <div className="chat-item text">{item.text}</div>
              {desktop?.brainChange && item.text?.trim() && (
                <button
                  type="button"
                  className={`chat-save-brain${wasSaved ? ' saved' : ''}`}
                  disabled={wasSaved}
                  onClick={() => saveMessageToBrain(i, item.text)}
                  title="Remember this note in Studio Brain"
                >
                  <LineIcon name={wasSaved ? 'check' : 'brain'} size={12} />
                  <span>{wasSaved ? 'Saved to Brain' : 'Save to Brain'}</span>
                </button>
              )}
            </div>
          </div>;
        }
        if (item.kind === 'memory') return <div key={i} className="chat-step memory" title={(item.list || []).join('\n')}><LineIcon name="brain" size={14} /><span>{item.text}</span></div>;
        if (item.kind === 'error') return <div key={i} className="chat-item error"><LineIcon name="alert" size={16} /><span>{item.text}</span></div>;
        return <div key={i} className="chat-item you">{item.text}</div>;
      })}
      {busy && !items.some(item => item.kind === 'ask' && !item.answered) && items[items.length - 1]?.kind !== 'tool' && <div className="chat-step running"><i className="chat-spin" aria-hidden="true" /><span>Thinking</span></div>}
    </div>}
    {brainToast && <div className="chat-brain-toast" role="status"><LineIcon name="brain" size={14} /><span>{brainToast}</span></div>}
    {missing && <div className="chat-missing"><LineIcon name="info" size={16} /><p>{missing}</p><div>{chosen.plugins && onOpenPlugins && <button className="chat-link" onClick={onOpenPlugins}>Open Plugins</button>}<button type="button" className="chat-link" disabled={checkingBrains} onClick={() => look(true)}>{checkingBrains ? 'Checking…' : 'Check again'}</button></div></div>}
    <form className="chat-input" data-no-box-help onSubmit={(e) => { e.preventDefault(); send(); }}>
      <textarea ref={input} rows={2} value={draft} placeholder={`Ask ${chosen.name} about your film…`} aria-label="Your message" onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (isSendEnter(e)) { e.preventDefault(); send(); } }} />
      <div className="chat-input-bar">
        <div className="chat-pick">
          <button type="button" className={`chat-pick-btn${picking ? ' open' : ''}`} disabled={busy} aria-haspopup="menu" aria-expanded={picking} title="Who answers" onClick={() => setPicking((now) => !now)}>
            <LineIcon name={chosen.icon} size={16} /><span>{chosen.id === 'qwen' && model ? modelLabel(model) : chosen.name}{model && chosen.id !== 'qwen' ? <small>{model}</small> : null}</span>{ready(chosen) ? null : <i className="chat-pick-warn" aria-label="not set up" />}<LineIcon name="chevron" size={14} />
          </button>
          {picking && <>
            <div className="chat-pick-shade" onClick={() => setPicking(false)} />
            <div className="chat-pick-menu" role="menu" aria-label="Who answers" onKeyDown={(e) => { if (e.key === 'Escape') setPicking(false); }}>
              {CHAT_BRAINS.map((b) => (b.id === 'qwen' && locals.length ? <div key={b.id} className="chat-pick-group" role="group" aria-label="On this PC (free)">
                <div className="chat-pick-head">On this PC · free</div>
                {locals.map((m) => { const on = chosen.id === 'qwen' && brains?.qwen === m.name; return <button key={m.name} type="button" role="menuitemradio" aria-checked={on} className={`chat-pick-item${on ? ' on' : ''}`} title={m.name} onClick={() => pickLocal(m.name)}>
                  <span className="chat-pick-icon"><LineIcon name="chip" size={18} /></span>
                  <span className="chat-pick-words"><strong>{modelLabel(m.name)}</strong><small>{[m.family, size(m.size), m.uncensored ? 'uncensored' : ''].filter(Boolean).join(' · ')}</small></span>
                  {on ? <LineIcon name="check" size={16} /> : null}
                </button>; })}
              </div> : <button key={b.id} type="button" role="menuitemradio" aria-checked={b.id === chosen.id} className={`chat-pick-item${b.id === chosen.id ? ' on' : ''}`} onClick={() => pick(b.id)}>
                <span className="chat-pick-icon"><LineIcon name={b.icon} size={18} /></span>
                <span className="chat-pick-words"><strong>{b.label.replace(/ \(.*\)$/, '')}</strong><small>{b.note}{b.id !== 'claude' && typeof brains?.[b.id] === 'string' && brains[b.id] ? ` · ${brains[b.id]}` : ''}</small></span>
                {ready(b) ? (b.id === chosen.id ? <LineIcon name="check" size={16} /> : null) : <em>Set up</em>}
              </button>))}
            </div>
          </>}
        </div>
        {busy ? <button type="button" className="chat-send stop" onClick={() => desktop.chatStop()} title="Stop" aria-label="Stop"><LineIcon name="stop" size={16} /></button>
          : <button type="submit" className="chat-send primary" disabled={!draft.trim() || !!missing} title="Send (Enter)" aria-label="Send"><LineIcon name="send" size={18} /></button>}
      </div>
    </form>
  </aside>;
}
