// Your own tools on this PC (ComfyUI, a script, any local page), shown in Plugins under On this PC.
// Before 0.6.51 these were in the Studio tab, which now only holds the video editor.
import { useEffect, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { MusicNotesSetup } from './MusicNotes.jsx';
import { StoreShell } from './StorePage.jsx';
import { JobArt } from './ModelStore.jsx';
import { plainError } from './plain-error.mjs';

const BLANK = { name: '', url: '', command: '', args: '', autoStart: false };
const clean = (e) => plainError(e?.message || e);
export const isComfy = (t) => /:8188\b/.test(t?.url || '') || /comfy/i.test(t?.name || '');
export const toolState = (t) => (t.running ? ['ready', 'Running'] : t.started ? ['warn', 'Starting…'] : ['off', 'Stopped']);

/**
 * One tool's page, laid out like every other page in Plugins (#226): the picture, name and Start or Stop at the top, then
 * Details (what it does, Free GPU memory, show it here) and Set up (its address, whether it starts with Studio), with the
 * facts down the side.
 */
export function ToolPage({ desktop, tool, onTools, onEdit, modelsFolder = '', onModels }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [showHere, setShowHere] = useState(false);
  const act = async (action, done = '') => { setBusy(true); setMessage(''); try { const next = await action(); if (next?.tools) onTools(next.tools); if (done) setMessage(done); } catch (e) { setMessage(clean(e)); } finally { setBusy(false); } };
  const comfy = isComfy(tool);
  const [dot, label] = toolState(tool);
  const start = !tool.started && !tool.running && tool.command;
  // When it starts, in words that are true for this tool: only ComfyUI is started for a job (ensureComfy), and Studio
  // can start a tool only when it knows the program.
  const starts = tool.autoStart && tool.command ? ['It starts with AnythingO Studio.', 'With AnythingO Studio']
    : comfy && tool.command ? ['It starts when a job needs it, or when you press Start.', 'When a job needs it']
      : tool.command ? ['It starts when you press Start.', 'When you press Start']
        : ['AnythingO Studio has no program to start it, so start it yourself.', 'By you'];
  const details = <>
    <h5>What it does</h5>
    <p>{comfy ? `ComfyUI makes the pictures, videos, lip sync and music for your films, on this computer. AnythingO Studio ${tool.command ? 'starts it by itself when a job needs it, and ' : ''}sends one job at a time to the graphics card.` : `Your own tool on this computer. AnythingO Studio can ${tool.command ? 'start and stop it, and ' : ''}show it here.`}</p>
    <div className="movie-actions">
      {comfy && tool.running && <button type="button" disabled={busy} title="Unloads the models ComfyUI keeps in memory" onClick={() => act(async () => { await desktop.executeHttp(crypto.randomUUID(), { method: 'POST', url: new URL('/free', tool.url).href, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }), timeout: 30, token: '' }); }, 'Models unloaded. The graphics card memory is free.')}>Free GPU memory</button>}
      {tool.running && <button type="button" disabled={busy} aria-expanded={showHere} onClick={() => setShowHere(!showHere)}>{showHere ? 'Hide it' : 'Show it here'}</button>}
      {tool.url && <button type="button" disabled={busy} onClick={() => desktop.studioOpenExternal(tool.id)}><LineIcon name="external" /> Open in browser</button>}
      <button type="button" disabled={busy} onClick={() => act(() => desktop.studioStatus())}>Check again</button>
      {tool.log && desktop.studioOpenLog && <button type="button" disabled={busy} title={tool.log} onClick={() => act(async () => { const said = await desktop.studioOpenLog(tool.id); if (said) throw new Error(said); })}>Open the log</button>}
    </div>
    {!tool.command && !tool.running && <p className="hint">AnythingO Studio doesn't know how to start this one. Start it yourself, then press Check again, or add how it starts on the Set up tab.</p>}
    {tool.started && !tool.running && <p className="hint">It opens here as soon as it answers.</p>}
    {showHere && tool.running && <iframe className="plugin-tool-frame" title={tool.name} src={tool.url} />}
    <h5>What it costs</h5><p>{comfy ? 'Free. It runs on this computer and uses its graphics card.' : 'Nothing in AnythingO Studio. It runs on this computer.'}</p>
  </>;
  const setup = <>
    <p>Address: <code>{tool.url || 'none'}</code></p>
    <p>{starts[0]}</p>
    {tool.command ? <p className="hint">Started with: <code>{[tool.command, tool.args].filter(Boolean).join(' ')}</code></p> : <p className="hint">No program is set to start it.</p>}
    {comfy && modelsFolder && <><h5>Where models go</h5><p>{modelsFolder}</p></>}
    <div className="movie-actions"><button type="button" onClick={onEdit}>Add or change tools</button>{comfy && modelsFolder && onModels && <button type="button" onClick={onModels}>Change where models go</button>}</div>
  </>;
  return <StoreShell key={tool.id} art={<JobArt job={comfy ? 'nodes' : 'plugin'} />} title={tool.name}
    by={comfy ? 'Tool on this computer · makes pictures, video and music · free' : 'Tool on this computer · free'}
    does={comfy ? 'The engine that makes your films on this computer.' : 'Your own tool on this computer.'}
    actions={<><span className={`plugin-status ${dot}`}>{label}</span>
      {start && <button type="button" className="primary" disabled={busy} onClick={() => act(() => desktop.studioStart(tool.id), `Starting ${tool.name}. ${comfy ? 'ComfyUI can take a minute.' : ''}`.trim())}><LineIcon name="play" /> Start</button>}
      {tool.started && <button type="button" disabled={busy} title="Stops it to free the graphics card. Let any job finish first." onClick={() => act(() => desktop.studioStop(tool.id), `${tool.name} stopped.`)}>Stop</button>}</>}
    notes={<>{message && <p className="movie-message" role="status">{message}</p>}{tool.problem && !tool.started && !message.startsWith(tool.problem) && <p className="movie-message" role="alert">{tool.problem}{tool.log && desktop.studioOpenLog && <> <button type="button" className="link-button" onClick={() => desktop.studioOpenLog(tool.id)}>Open the log</button></>}</p>}</>}
    tabs={[['details', 'Details', details], ['setup', 'Set up', setup]]}
    facts={[['Kind', 'Tool on this computer'], ['Makes', comfy ? 'Pictures, video, lip sync, music' : ''], ['Status', label], ['Address', tool.url], ['Starts', starts[1]],
      ['Links', comfy ? <a href="https://github.com/comfyanonymous/ComfyUI" target="_blank" rel="noreferrer">ComfyUI's own page ↗</a> : null]]} />;
}

/** The list of tools to add, change or remove. */
export function ToolSettings({ desktop, tools, onSaved }) {
  const [rows, setRows] = useState(tools || []);
  const [message, setMessage] = useState('');
  useEffect(() => { setRows(tools || []); }, [tools]);
  const setRow = (i, patch) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const pick = async (kind) => { setMessage(''); try { const found = await desktop.studioPick(kind); if (found) setRows([...rows, { ...BLANK, ...found }]); } catch (e) { setMessage(clean(e)); } };
  const save = async () => {
    const missing = rows.find((r) => !String(r.url || '').trim());
    if (missing) { setMessage(`Type the address ${missing.name || 'the new tool'} opens, such as http://127.0.0.1:7860/ (or just 7860).`); return; }
    try {
      await desktop.studioSave({ tools: rows });
      let next = (await desktop.studioStatus()).tools;
      for (const t of next) if (t.command && t.autoStart && !t.running && !t.started) next = (await desktop.studioStart(t.id)).tools;
      setMessage('Saved.'); onSaved(next);
    } catch (e) { setMessage(clean(e)); }
  };
  return <section className="studio-settings">
    <div className="plugin-detail-head"><span className="plugin-icon big"><LineIcon name="plus" size={22} /></span><div><h2>Tools on this PC</h2><div className="plugin-makes"><span>ComfyUI</span><span>scripts</span><span>local pages</span></div></div></div>
    <p className="plugin-desc">Add tools that run on this PC, such as ComfyUI. AnythingO Studio can start and stop them for you.</p>
    {message && <p className="movie-message" role="status">{message}</p>}
    {rows.map((r, i) => <div key={i} className="studio-tool">
      <div className="studio-tool-head"><input className="studio-name" value={r.name} placeholder="Name" aria-label="Name" onChange={(e) => setRow(i, { name: e.target.value })} />
        <label className="plugin-toggle"><input type="checkbox" checked={!!r.autoStart} onChange={(e) => setRow(i, { autoStart: e.target.checked })} /> Start with AnythingO Studio</label>
        <button onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button></div>
      <label>Address it opens<input value={r.url} placeholder="http://127.0.0.1:7860/" onChange={(e) => setRow(i, { url: e.target.value })} />
        {!r.url && <small className="hint">Type the address your tool shows when it starts, such as http://127.0.0.1:7860/.</small>}</label>
      <details><summary>Advanced: how it starts</summary>
        <label>Program<input value={r.command} placeholder="python" onChange={(e) => setRow(i, { command: e.target.value })} /></label>
        <label>Arguments<input value={r.args} onChange={(e) => setRow(i, { args: e.target.value })} /><small className="hint">Put paths with spaces in "quotes".</small></label></details>
    </div>)}
    <h3 className="studio-add-title">Add a tool</h3>
    <div className="studio-add">
      {!rows.some((r) => /:8188\b/.test(r.url)) && <button className="studio-add-card" onClick={() => pick('comfyui')}><b><LineIcon name="nodes" size={20} /> ComfyUI</b><span>Choose your ComfyUI folder. AnythingO Studio sets up the rest.</span></button>}
      <button className="studio-add-card" onClick={() => pick('script')}><b><LineIcon name="code" size={20} /> A script on this PC</b><span>Choose the .py or .bat file that starts your tool.</span></button>
      <button className="studio-add-card" onClick={() => setRows([...rows, { ...BLANK, name: 'My tool' }])}><b><LineIcon name="globe" size={20} /> A page that's already running</b><span>Just type its address.</span></button>
    </div>
    <div className="movie-actions"><button className="primary" onClick={save}>Save</button><button onClick={() => setRows(tools || [])}>Undo changes</button></div>
    {desktop?.toolPathsStatus && <VoiceTools desktop={desktop} />}
    {desktop?.musicSkillStatus && <NotesTools desktop={desktop} />}
  </section>;
}

/** Voice and speech tools (issue #66): found on any drive, or chosen here. Nothing is fixed to one PC's folders. */
export function VoiceTools({ desktop }) {
  const [list, setList] = useState(null);
  const [message, setMessage] = useState('');
  const load = () => desktop.toolPathsStatus().then(setList).catch((e) => setMessage(clean(e)));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (action) => { setMessage(''); try { const found = await action(); if (found) await load(); } catch (e) { setMessage(clean(e)); } };
  return <div className="plugin-section voice-tools">
    <h3 className="studio-add-title">Voice and speech tools</h3>
    <p className="hint">AnythingO Studio looks for these in your home folder, AppData, Downloads, Documents and on every drive. If one is somewhere else, choose it.</p>
    {message && <p className="movie-message" role="status">{message}</p>}
    {!list && !message && <p className="hint">Looking…</p>}
    {list?.map((t) => <div key={t.id} className="studio-tool">
      <div className="studio-tool-head"><b>{t.name}</b><span className={`plugin-status ${t.path ? 'ready' : 'off'}`}>{t.path ? (t.from === 'chosen' ? 'Chosen' : 'Found') : 'Not found'}</span></div>
      <small className="hint">{t.what}</small>
      {t.path && <code className="tool-path">{t.path}</code>}
      <div className="movie-actions"><button onClick={() => act(() => desktop.toolPathsChoose(t.id))}>Choose…</button>
        {t.from === 'chosen' && <button onClick={() => act(() => desktop.toolPathsForget(t.id))}>Find it by itself</button>}</div>
    </div>)}
  </div>;
}

/** Note-writing music (music-skill, issue #97): the same Set up card as Sound > Music. */
export function NotesTools({ desktop }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { desktop.musicSkillStatus().then(setStatus).catch(() => {}); }, [desktop]);
  return <div className="plugin-section voice-tools">
    <h3 className="studio-add-title">Note-writing music</h3>
    <p className="hint">Used by Sound &gt; Music &gt; Write the notes: an AI writes every note, and this PC plays them on recorded instruments. No graphics card needed.</p>
    <MusicNotesSetup desktop={desktop} status={status} onStatus={setStatus} busy={busy} setBusy={setBusy} />
  </div>;
}
