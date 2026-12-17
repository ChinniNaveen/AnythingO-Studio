import './plugins-panel.css';
import { useEffect, useRef, useState } from 'react';
import { applyCatalog, pluginGenerators, pluginMakes, PLUGIN_DESCRIPTIONS, PLUGIN_INFO } from './presets.js';
import { sizeText } from './model-catalog.mjs';
import { pluginPrices } from './model-profiles.mjs';
import { mergeAddons, storeItems } from './model-addons.mjs';
import { JobArt, ModelCards, ModelDetail, StorePicture } from './ModelStore.jsx';
import { StoreShell } from './StorePage.jsx';
import { ensureComfy } from './comfy-start.mjs';
import { ToolPage, ToolSettings, isComfy, toolState } from './LocalTools.jsx';
import LineIcon from './LineIcon.jsx';
import YouTubePage from './YouTubePage.jsx';
import ModelsFolder from './ModelsFolder.jsx';
import { plainError } from './plain-error.mjs';
import { useModalDialog } from './useModalDialog.js';
import agentClients from '../integrations/agent-plugin/server/clients.json' with { type: 'json' };

// Local model downloads were switched off on 5 Nov 2026 (customers used online models only). On 17 Nov 2026 Naveen
// asked for local models as downloadable add-ons (#222), so the list is shown again.
const SHOW_MODEL_DOWNLOADS = true;

const descriptions = PLUGIN_DESCRIPTIONS;
// Each plugin keeps its own colour, worked out from its name.
const hueOf = (name = '') => [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
// What a plugin makes, in the words the store uses, and the drawing for it.
const MAKE_WORD = { image: 'Pictures', video: 'Video', audio: 'Voice and music', text: 'Writing', upscale: 'Sharper pictures' };
const MAKE_ART = { image: 'pictures', video: 'video', audio: 'voice', text: 'writing', upscale: 'edit' };
const artFor = (id) => MAKE_ART[pluginMakes(id)[0]] || 'plugin';
const matches = (provider, query) => !query.trim() || `${provider.name} ${descriptions[provider.id] || ''} ${pluginMakes(provider.id).join(' ')}`
  .toLowerCase().includes(query.trim().toLowerCase());
const money = (amount) => `$${Number(amount || 0).toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;

const AGENT_ASKS = ['What would scene 1 of my film cost?', 'Which scenes still need work?', 'Read last night\'s morning report.', 'What can Studio do with nobody there?'];
const ago = (iso) => { const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.round(minutes / 60)} h ago` : new Date(iso).toLocaleDateString(); };
const AGENT_META = Object.fromEntries(agentClients.map((client) => [client.id, client]));
const fallbackAgentMeta = (client, name) => ({
  id: client,
  name: name || client,
  short: (name || client || 'M')[0].toUpperCase(),
  made: 'Any MCP-compatible AI',
  mode: 'manual',
  rootKey: 'mcpServers',
  configHint: "your AI client's MCP config",
  ready: `Studio is ready for ${name || client}.`,
  keywords: 'mcp agent ai',
});

/** External AI MCP clients as plugins: Install turns a client on, and the page explains setup and usage. */
export function AgentPage({ desktop, agent, setAgent, client }) {
  const one = agent.clients[client];
  const about = AGENT_META[client] || fallbackAgentMeta(client, one?.name);
  const [copied, setCopied] = useState('');
  const [problem, setProblem] = useState('');
  const [changing, setChanging] = useState(false);
  const copy = (text) => { navigator.clipboard?.writeText(text); setCopied(text); setTimeout(() => setCopied((now) => (now === text ? '' : now)), 2000); };
  const act = async (action) => { setProblem(''); setChanging(true); try { const next = await action(); if (next) setAgent(next); } catch (error) { setProblem(String(error?.message || error)); } finally { setChanging(false); } };
  const connect = () => act(() => desktop.agentConnect(client));
  const turn = (on) => act(() => desktop.agentBridgeSet(client, on));
  const serverSlash = String(agent.server || '').replace(/\\/g, '/');
  const mode = about.mode || 'manual';
  const isManual = mode === 'manual';
  const isJson = mode === 'json';
  const cliCommand = `${client} mcp add anythingo-studio -- node "${serverSlash}" --client ${client}`;
  const stdioCommand = `node "${serverSlash}" --client ${client}`;
  const jsonEntry = {
    ...(about.entryType ? { type: about.entryType } : {}),
    command: 'node',
    args: [serverSlash, '--client', client],
  };
  const jsonCommand = JSON.stringify({ [about.rootKey || 'mcpServers']: { 'anythingo-studio': jsonEntry } }, null, 2);
  const manualCommand = isJson ? jsonCommand : cliCommand;
  const on = one.enabled;
  const isConnected = isManual ? on : one.connected;
  const used = one.lastUse;
  const details = <>
    <h5>Use it for</h5>
    <p className="agent-note">{!on ? `Once installed, open ${one.name} and ask things like these.` : used ? `It's working. Last used ${ago(used.at)}.` : `Open ${one.name} and ask one of these. Click one to copy it.`}</p>
    <div className="agent-asks">{AGENT_ASKS.map((ask) => <button type="button" key={ask} onClick={() => copy(ask)} title="Copy">{copied === ask ? 'Copied' : ask}</button>)}</div>
    {on && !used && <div className="movie-actions"><button type="button" onClick={async () => setAgent(await desktop.agentBridgeStatus())}>Check again</button></div>}
    <h5>What keeps you safe</h5><ul className="agent-safe">
      <li>Only {one.name} on this PC can use it. Websites and other computers can't.</li>
      <li>It never spends money unless you agree an amount first.</li>
      <li>Starting a scene uses your graphics card for a long time, so it should ask you first.</li>
      <li>It can't pass a recipe's approval stops, change your keys or settings, or open Studio.</li>
    </ul>
    <h5>What it costs</h5><p>Nothing in AnythingO Studio. {isManual ? 'Your AI client uses its own plan or API key.' : `${one.name} itself uses your own ${about.made} plan.`}</p>
  </>;
  const setup = on && <>
    <h5>Connection</h5>
    {isManual ? <>
      <p className="agent-note agent-ok">✓ {about.ready}</p>
      <p className="agent-note">Paste this JSON into {about.configHint || "your AI client's MCP config"}.</p>
      <div className="agent-command"><code>{jsonCommand}</code><button type="button" onClick={() => copy(jsonCommand)}>{copied === jsonCommand ? 'Copied' : 'Copy'}</button></div>
      <p className="agent-note">Or run this stdio command.</p>
      <div className="agent-command"><code>{stdioCommand}</code><button type="button" onClick={() => copy(stdioCommand)}>{copied === stdioCommand ? 'Copied' : 'Copy'}</button></div>
    </> : <>
      {one.connected ? <p className="agent-note agent-ok">✓ {about.ready}</p> : <><p className="agent-note">{one.why || `Studio couldn't add itself to ${one.name}.`}</p><button type="button" className="primary" disabled={changing} onClick={connect}>{changing ? 'Connecting…' : 'Connect'}</button></>}
      <details className="agent-by-hand"><summary>Connect it by hand instead</summary><p className="agent-note">{isJson ? `Add this to ${about.configHint}.` : 'Run this command in a terminal.'}</p><div className="agent-command"><code>{manualCommand}</code><button type="button" onClick={() => copy(manualCommand)}>{copied === manualCommand ? 'Copied' : 'Copy'}</button></div></details>
    </>}
    <div className="plugin-section">
      <h5>3D Studio</h5>
      <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer' }}>
        <input
          type="checkbox"
          style={{ width: 'auto', margin: '3px 0 0' }}
          checked={Boolean(agent?.studio3dWrite)}
          disabled={changing || !desktop?.agentBridgeSetStudio3dWrite}
          onChange={(e) => act(() => desktop.agentBridgeSetStudio3dWrite(e.target.checked))}
        />
        <span>Allow external AI to edit open 3D scenes</span>
      </label>
      <p className="agent-note" style={{ marginTop: '6px' }}>
        Off by default for safety, so external AI clients can only look at open 3D scenes. Turn this on to enable reversible edits when Agent viewing is on in 3D Studio (refresh MCP tools if your client already loaded them).
      </p>
    </div>
    <div className="plugin-danger"><button type="button" disabled={changing} onClick={() => { if (confirm(`Uninstall ${one.name}? It stops working with Studio until you install it again.`)) turn(false); }}>Uninstall</button></div>
  </>;
  return <StoreShell key={client} art={<JobArt job="agent" />} title={one.name} by={`Your own AI · by ${about.made} · this PC only`}
    does={`Use ${one.name} on this PC to work with Studio. It can plan a new film, tell you what a scene will cost, start a scene, and read the morning report.`}
    actions={!on ? <button type="button" className="primary" disabled={changing} onClick={() => turn(true)}>{changing ? 'Installing…' : 'Install'}</button> : isConnected ? <span className="plugin-status ready">{used ? 'Working' : 'Connected'}</span> : <span className="plugin-status warn">Not connected</span>}
    notes={problem ? <p className="agent-problem" role="alert">{problem}</p> : null}
    tabs={[['details', 'Details', details], ['setup', 'Set up', setup]]}
    facts={[['Kind', 'Your own AI'], ['Made by', about.made], ['Works', 'On this PC only'], ['Installed', on ? 'Yes' : 'No'], ['Connected', on ? (isConnected ? 'Yes' : 'No') : ''], ['Last used', used ? ago(used.at) : '']]} />;
}

/** #279: a missing or partial answer from the desktop is read as no companies and no spending limit, never as a crash. */
const fullStatus = (value) => ({ ...(value || {}), providers: Array.isArray(value?.providers) ? value.providers : [], budget: { limit: 0, enabled: false, reserved: 0, ...(value?.budget || {}) } });

export default function PluginsPanel({ desktop, onClose, initialSelected = null }) {

  const [status, setStatus] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState({});
  const [limit, setLimit] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [chatgpt, setChatgpt] = useState(null);
  const [models, setModels] = useState([]);
  const [google, setGoogle] = useState(null);
  const [youtube, setYoutube] = useState(null);
  const [testEstimate, setTestEstimate] = useState('');
  const [sarvamCheck, setSarvamCheck] = useState(null);
  const [selected, setSelected] = useState(initialSelected);
  useEffect(() => { if (initialSelected) setSelected(initialSelected); }, [initialSelected]);
  const [filter, setFilter] = useState('all');
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [tools, setTools] = useState([]); // ComfyUI and other tools on this PC (studio.cjs)
  const [modelsFolder, setModelsFolder] = useState(null); // where models go (#228): { chosen, places, comfy, ... }
  const [folderNote, setFolderNote] = useState('');
  const [query, setQuery] = useState('');
  const [packs, setPacks] = useState([]);
  const [packsError, setPacksError] = useState('');
  const [packsLoading, setPacksLoading] = useState(false);
  const packsReq = useRef(0);
  const [computer, setComputer] = useState({}); // this computer's card, RAM and free space, for the model store
  const [modelView, setModelView] = useState('all');
  const [onlineModels, setOnlineModels] = useState([]); // local models from our signed list online, already checked
  const [updates, setUpdates] = useState([]);
  const [account, setAccount] = useState(null);
  const [agent, setAgent] = useState(null);
  const [installing, setInstalling] = useState('');
  const [progress, setProgress] = useState(null);
  const [removing, setRemoving] = useState(''); // the model whose Remove is asking "are you sure"
  const [removeFocus, setRemoveFocus] = useState(''); // where the keyboard goes when the question closes: 'remove' or 'install'
  const loadPacks = () => {
    if (!desktop?.modelPacksStatus) return undefined;
    const reqId = ++packsReq.current;
    setPacksLoading(true);
    return Promise.resolve(desktop.modelPacksStatus())
      .then((s) => {
        if (reqId !== packsReq.current) return;
        if (!s || typeof s !== 'object' || !Array.isArray(s.packs)) {
          throw new Error('Could not check models on this PC.');
        }
        setPacks(s.packs);
        setComputer(s.computer && typeof s.computer === 'object' ? s.computer : {});
        setOnlineModels(Array.isArray(s.online) ? s.online : []);
        setInstalling(typeof s.installing === 'string' ? s.installing : '');
        setPacksError('');
      })
      .catch((error) => {
        if (reqId !== packsReq.current) return;
        setPacksError(plainError(error, 'Could not check models on this PC.'));
      })
      .finally(() => {
        if (reqId === packsReq.current) setPacksLoading(false);
      });
  };
  useEffect(() => { desktop?.modelsFolderStatus?.().then(setModelsFolder).catch(() => {}); }, [desktop]);
  useEffect(() => { desktop?.studioStatus?.().then((s) => setTools(s.tools)).catch(() => {}); }, [desktop]);
  const toolStarting = tools.some((t) => t.started && !t.running);
  useEffect(() => {
    if (!toolStarting) return undefined;
    let tries = 0;
    const timer = setInterval(async () => {
      try {
        const next = (await desktop.studioStatus()).tools;
        setTools(next);
        if (!next.some((t) => t.started && !t.running)) {
          clearInterval(timer);
          loadPacks();
        } else if (++tries > 45) {
          clearInterval(timer);
        }
      } catch {
        clearInterval(timer);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [toolStarting, desktop]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { desktop?.agentBridgeStatus?.().then(setAgent).catch(() => {}); }, [desktop]);
  const loadAccount = () => desktop?.flowsAccountStatus?.().then(setAccount).catch(() => {});
  useEffect(() => { loadAccount(); }, [desktop]); // eslint-disable-line react-hooks/exhaustive-deps
  const updatePlugin = (id, name) => act(async () => { const view = await desktop.pluginUpdate(id); applyCatalog(view.catalog); setUpdates(view.updates); return desktop.pluginStatus(); }, `${name} is up to date.`);
  useEffect(() => { loadPacks(); return desktop?.onModelPack?.((update) => setProgress(update)); }, [desktop]); // eslint-disable-line react-hooks/exhaustive-deps
  // #228: models go into one folder the person chose, so the first Install asks where, once (before the licence, #226).
  const packReady = (pack) => {
    if (desktop?.modelsFolderStatus && modelsFolder && !modelsFolder.chosen) { setFolderNote(`Choose where models go first. Then press Install on ${pack.name} again.`); setSelected('models-folder'); return false; }
    return true;
  };
  const installPack = async (pack, answer) => {
    if (!packReady(pack)) return;
    setMessage(''); setInstalling(pack.id); setProgress(null);
    try {
      const issue = await ensureComfy(desktop, [{ data: { execution: { url: 'http://127.0.0.1:8188/prompt' } } }], { onWait: setMessage });
      if (issue) throw new Error(issue);
      setMessage('');
      const result = await desktop.modelPackInstall(pack.id, answer);
      setMessage(result?.stopped ? `Stopped. Press Install to carry on from where ${pack.name} stopped.` : `${pack.name} is installed.`);
    } catch (error) { setMessage(plainError(error.message)); }
    finally { setInstalling(''); setProgress(null); loadPacks(); }
  };
  useEffect(() => { setRemoving(''); setRemoveFocus(''); if (selected !== 'models-folder') setFolderNote(''); }, [selected]); // another item: no question left open, no button grabbing the keyboard
  // Remove (#224): Studio deletes only the files it downloaded for this model; the main process works out which.
  const removePack = async (pack) => {
    setMessage(''); setRemoving(''); setRemoveFocus('install');
    try {
      const result = await desktop.modelPackRemove(pack.id);
      const kept = (result?.kept || []).length ? ` ${result.kept.length === 1 ? 'One file was' : `${result.kept.length} files were`} kept because ${result.kept[0].for} needs ${result.kept.length === 1 ? 'it' : 'them'}.` : '';
      const left = (result?.left || []).length ? ` ${result.left.length === 1 ? 'One file was' : `${result.left.length} files were`} left where ${result.left.length === 1 ? 'it is' : 'they are'}, because ComfyUI no longer lists ${result.left.length === 1 ? 'its' : 'their'} folder: ${result.left.join(', ')}.` : '';
      setMessage(`${pack.name} was removed. ${sizeText(result?.bytes || 0)} freed.${kept}${left}`);
    } catch (error) { setMessage(plainError(error.message)); }
    finally { loadPacks(); }
  };
  useEffect(() => {
    if (!desktop?.pluginStatus) return;
    desktop.pluginCatalog?.().then((view) => { if (view?.catalog) applyCatalog(view.catalog); setUpdates(view?.updates || []); return desktop.pluginStatus(); }).then((value) => setStatus(fullStatus(value))).catch(() => {});
    desktop.pluginStatus().then((value) => { const st = fullStatus(value); setStatus(st); setLimit(String(st.budget.limit || '')); setEnabled(!!st.budget.enabled); })
      .catch((error) => setMessage(plainError(error.message)));
    // A sign-in that can't be read just shows as not connected on its own row, not as an error across the page.
    desktop.chatgptStatus?.().then(setChatgpt).catch(() => setChatgpt({ connected: false }));
    desktop.googleStatus?.().then(setGoogle).catch(() => setGoogle({ connected: false }));
    desktop.youtubeStatus?.().then(setYoutube).catch(() => setYoutube({ connected: false }));
  }, [desktop]);
  async function act(action, success) {
    setBusy(true); setMessage('');
    try { const next = await action(); if (next) setStatus(fullStatus(next)); if (success) setMessage(success); return true; }
    catch (error) { setMessage(plainError(error.message)); return false; }
    finally { setBusy(false); }
  }
  const providers = status?.providers || [];
  const installed = providers.filter((p) => p.installed && matches(p, query));
  const agentQuery = query.trim().toLowerCase();
  const agents = Object.entries(agent?.clients || {}).filter(([id, one]) => {
    if (!agentQuery) return true;
    const about = AGENT_META[id];
    return `${one.name || ''} ${id} ${about?.made || ''} ${about?.keywords || ''} mcp agent ai`.toLowerCase().includes(agentQuery);
  });
  const agentsIn = agents.filter(([, one]) => one.enabled); const agentsOut = agents.filter(([, one]) => !one.enabled);
  const available = providers.filter((p) => !p.installed && matches(p, query));
  const accounts = [{ id: 'acct-chatgpt', name: 'ChatGPT account', ok: chatgpt?.connected }, { id: 'acct-google', name: 'Google account (Gemini)', ok: google?.connected },
    { id: 'acct-youtube', name: 'YouTube', ok: !!youtube?.channel, note: youtube?.channel?.title || 'Post Shorts on a schedule' }]
    .filter((a) => !query.trim() || a.name.toLowerCase().includes(query.trim().toLowerCase()));
  const current = selected || '';
  // Escape closes the open page first, then Plugins. The keyboard goes into a page when it opens and back to the row
  // or card that opened it when it closes.
  const dialogRef = useRef(null), detailRef = useRef(null), openerRef = useRef(null);
  useModalDialog(dialogRef, {
    onClose,
    keepHeaderInteractive: true,
    onEscape: (event) => {
      event.preventDefault();
      if (current) setSelected(null);
      else onClose();
    },
  });
  useEffect(() => {
    if (current) { if (!detailRef.current?.contains(document.activeElement)) { openerRef.current = document.activeElement; detailRef.current?.focus(); } }
    else if (openerRef.current) { if (openerRef.current.isConnected) openerRef.current.focus(); openerRef.current = null; }
  }, [current]);
  const [pluginTab, setPluginTab] = useState('details');
  useEffect(() => { setPluginTab('details'); }, [current]);
  const provider = providers.find((p) => p.id === current);
  const addedUpdates = updates.filter((u) => providers.some((p) => p.id === u.id && p.installed));
  const update = updates.find((u) => u.id === current);
  const storeModels = SHOW_MODEL_DOWNLOADS && packs.length ? storeItems(packs, computer, mergeAddons(undefined, onlineModels)) : [];
  const pack = storeModels.find((p) => `pack-${p.id}` === current);
  // A local plugin is only Ready when its tool is set up and running: ComfyUI follows its tool in On this PC (stopped or
  // not set up shows Off, not a green Ready). Ollama has no status here, so it says it is added, with no dot.
  const localState = (p) => {
    if (p.id !== 'comfyui') return [null, 'Added'];
    const comfy = tools.find(isComfy);
    return comfy ? toolState(comfy) : ['off', 'Not set up'];
  };
  const state = (p) => !p.enabled ? ['off', 'Turned off'] : p.local ? localState(p) : p.keyless || p.hasKey ? ['ready', 'Ready'] : ['warn', 'Needs key'];
  const used = Number(status?.budget.reserved || 0), cap = Number(status?.budget.limit || 0);
  const pct = cap > 0 ? Math.min(100, (used / cap) * 100) : 0;
  const row = (id, name, dot, note, extra) => <button type="button" key={id} className={`plugin-row${current === id ? ' active' : ''}`} aria-pressed={current === id} onClick={() => setSelected(id)}>
    <span className="plugin-icon" style={{ '--hue': hueOf(name) }}>{name[0]}</span><span className="plugin-row-text"><strong>{name}</strong><small>{note}</small></span>
    {dot ? <span className={`plugin-state ${dot}`}><i />{{ ready: 'Ready', warn: 'Needs you', off: 'Off' }[dot] || ''}</span> : extra}</button>;
  const show = (key) => filter === 'all' || filter === key;
  const FILTERS = [['all', 'All'], ['added', 'Added'], ['pc', 'On this PC'], ['accounts', 'Accounts'], ['more', 'Add more']];
  return <div ref={dialogRef} tabIndex={-1} className="plugins-page" role="dialog" aria-modal="true" aria-labelledby="plugins-title">
    <div className="help-header"><div><h1 id="plugins-title">Plugins</h1><p className="plugins-sub">AI models, keys and the tools on this PC</p></div>
      <div className="plugins-head-tools">
        {status && <button className="plugins-pill" aria-expanded={budgetOpen} onClick={() => setBudgetOpen(!budgetOpen)} title="Spending limit and your AnythingO account">
          <LineIcon name="chart" size={15} /><span><b>{money(used)}</b> spent</span><em>{status.budget.enabled ? `limit ${money(cap)}` : 'no limit'}</em>
          {account?.open && <em>{account.signedIn ? account.email : 'not signed in'}</em>}</button>}
        <button className="icon-btn" aria-label="Close" title="Close" onClick={onClose}><LineIcon name="close" size={16} /></button>
      </div></div>
    {!desktop && <p className="help-info plugins-note">Open the desktop app to manage encrypted keys and the estimated budget.</p>}
    {message && <p className="movie-message plugins-note" role="status">{message}</p>}
    {status && <>
      {budgetOpen && <div className="plugins-top">
      <section className="budget-strip">
        <div className="budget-meter"><div className="budget-numbers"><strong>{money(used)}</strong> used{status.budget.enabled ? <> of <strong>{money(cap)}</strong></> : ' · no cap set'}</div>
          <div className="budget-bar" aria-hidden="true"><span className={pct >= 90 ? 'high' : ''} style={{ width: `${status.budget.enabled ? pct : 0}%` }} /></div></div>
        <label className="plugin-toggle"><input type="checkbox" checked={enabled} disabled={busy} onChange={(e) => setEnabled(e.target.checked)} /> Stop spending at</label>
        <label className="budget-cap">$<input type="number" min="0" step="0.01" value={limit} disabled={busy} onChange={(e) => setLimit(e.target.value)} placeholder="25.00" aria-label="Cap in USD" /></label>
        <button className="primary" disabled={busy} onClick={() => act(() => desktop.pluginBudget(enabled, Number(limit || 0)), 'Budget saved.')}>Save</button>
        <button disabled={busy || !used} onClick={() => { if (confirm('Start a new budget period? The used total goes back to zero.')) act(() => desktop.pluginResetBudget(), 'Budget period reset.'); }}>Reset</button>
        <details className="budget-help"><summary>How this works</summary><p>Each paid step has a cost estimate. AnythingO Studio adds it up before every request and stops when the cap would be passed. It is an estimate, not your provider's bill: real prices, retries and requests made outside AnythingO Studio aren't counted, and failed requests still count because a provider may still charge. Set limits with your providers too.</p></details>
      </section>
      {account?.open && <section className="flows-account" aria-label="Your AnythingO Studio account">{account.signedIn ? <><div><strong>{account.email}</strong><small>{!account.jobs ? 'You are signed in. Online making opens soon.' : account.balance === null || account.balance === undefined ? 'Could not read your credits just now.' : `$${Number(account.balance).toFixed(2)} of credits left`}</small></div><div className="movie-actions">{(account.packs || []).map((pack) => <button key={pack.id} disabled={busy} title={`$${pack.credits} of credits`} onClick={() => act(() => desktop.flowsAccountBuy(pack.id).then(() => null), 'The payment page opened in your browser. Credits arrive once it is paid.')}>Buy {pack.label}: ₹{pack.rupees}</button>)}<button disabled={busy} onClick={loadAccount}>Refresh</button><button disabled={busy} onClick={() => act(async () => { await desktop.flowsAccountSignOut(); await loadAccount(); })}>Sign out</button></div></> : <><div><strong>Your AnythingO account</strong><small>Your browser opens to sign in with Google.</small></div><button className="primary" disabled={busy} onClick={() => act(async () => { await desktop.flowsAccountSignIn(); await loadAccount(); }, 'You are signed in.')}>Sign in</button></>}</section>}
      </div>}
      <div className="plugins-toolbar">
        <div className="plugins-search"><LineIcon name="search" size={16} /><input type="search" aria-label="Search plugins" placeholder="Search, e.g. video, voice, Gemini" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
        <div className="plugins-filters" role="tablist" aria-label="Show">{FILTERS.map(([key, label]) => <button key={key} role="tab" aria-selected={filter === key} className={filter === key ? 'on' : ''} onClick={() => setFilter(key)}>{label}</button>)}</div>
      </div>
      <div className="plugins-layout">
        <aside className="plugin-list">
          {addedUpdates.length > 0 && <div className="plugin-updates"><h4>UPDATES · {addedUpdates.length}</h4>{addedUpdates.map((u) => row(u.id, u.name, 'warn', `Version ${u.version} is ready`))}</div>}
          {show('added') && <><h4>Added <span>{installed.length + agentsIn.length}</span></h4><div className="plugin-cards">
          {installed.map((p) => { const [dot, word] = state(p); return row(p.id, p.name, dot, pluginMakes(p.id).map((m) => MAKE_WORD[m] || m).join(', ') || (p.local ? 'Runs on this PC' : 'Online'), dot ? undefined : <span className="plugin-get ok">{word}</span>); })}
          {agentsIn.map(([id, one]) => row(`agent-${id}`, one.name, one.connected || AGENT_META[id]?.mode === 'manual' ? 'ready' : 'warn', one.lastUse ? `Working · used ${ago(one.lastUse.at)}` : 'Your own AI'))}
          </div>
          {!installed.length && !agentsIn.length && <p className="hint">Nothing installed{query ? ' matches' : ' yet'}.</p>}</>}
          {SHOW_MODEL_DOWNLOADS && (storeModels.length > 0 || Boolean(packsError)) && show('pc') && <><h4>MODELS ON THIS PC</h4>
            {desktop?.modelsFolderStatus && <div className="plugin-cards">{row('models-folder', 'Where models go', null, modelsFolder?.chosen?.folder || 'Not chosen yet', <span className={`plugin-get${modelsFolder?.chosen ? ' ok' : ''}`}>{modelsFolder?.chosen ? 'Change' : 'Choose'}</span>)}</div>}
            {packsError && <div className="movie-message" role="status" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, margin: '8px 0 12px' }}><span>{packsError}</span><button type="button" disabled={packsLoading} onClick={loadPacks}>{packsLoading ? 'Checking…' : 'Retry'}</button></div>}
            {storeModels.length > 0 && <ModelCards items={storeModels} current={current} onOpen={setSelected} view={modelView} setView={setModelView} query={query} />}</>}
          {desktop?.studioStatus && show('pc') && <><h4>On this PC</h4><div className="plugin-cards">
            {tools.filter((t) => !query.trim() || `${t.name} comfyui local tool`.toLowerCase().includes(query.trim().toLowerCase())).map((t) => row(`tool-${t.id}`, t.name, toolState(t)[0], isComfy(t) ? `${toolState(t)[1]} · pictures, video, music` : toolState(t)[1]))}
            {row('tool-add', 'Add or change tools', null, 'ComfyUI, a script or a local page', <span className="plugin-get"><LineIcon name="plus" size={14} /></span>)}</div></>}
          {show('accounts') && <><h4>Accounts</h4><div className="plugin-cards">
          {accounts.map((a) => row(a.id, a.name, null, a.note || (a.ok ? 'Connected' : 'Sign in to use your plan'), <span className={`plugin-get${a.ok ? ' ok' : ''}`}>{a.ok ? 'Connected' : 'Connect'}</span>))}
          </div></>}
          {show('more') && <><h4>Add more <span>{available.length + agentsOut.length}</span></h4><div className="plugin-cards">
          {agentsOut.map(([id, one]) => row(`agent-${id}`, one.name, null, 'Your own AI', <span className="plugin-get">Install</span>))}
          {available.map((p) => row(p.id, p.name, null, pluginMakes(p.id).map((m) => MAKE_WORD[m] || m).join(', ') || (p.local ? 'Local' : 'API'),
            <span className="plugin-get">Install</span>))}
          </div>
          {!available.length && !agentsOut.length && <p className="hint">{query.trim() ? 'No additional plugins match your search.' : 'All available plugins have been added.'}</p>}</>}
          <p className="plugin-lock">{status.encryptionAvailable ? 'Keys are encrypted on this PC and never saved in flow files.' : 'Encrypted key storage is unavailable on this PC.'}</p>
        </aside>
        {current && <div className="plugin-drawer-backdrop" onClick={() => setSelected(null)} />}
        {current && <main ref={detailRef} tabIndex={-1} className={`plugin-detail${current !== 'tool-add' && current !== 'models-folder' ? ' wide' : ''}`} aria-label="Plugin details">
          <button className="plugin-drawer-close icon-btn" aria-label="Close details" title="Close" onClick={() => setSelected(null)}><LineIcon name="close" size={16} /></button>
          {pack && <ModelDetail key={pack.id} item={pack} computer={computer} installing={installing} progress={progress} removing={removing === pack.id} focus={removeFocus}
            actions={{ ready: packReady, install: installPack, stop: () => desktop.modelPackStop(), askRemove: () => setRemoving(pack.id), cancelRemove: () => { setRemoving(''); setRemoveFocus('remove'); }, remove: removePack }} />}
          {provider && (() => {
            const makes = pluginMakes(provider.id), gens = pluginGenerators(provider.id), info = PLUGIN_INFO[provider.id] || {};
            const needsKey = !provider.local && !provider.keyless;
            const prices = provider.local || provider.keyless ? [] : pluginPrices(provider.id);
            const pay = provider.local ? 'Free. It runs on this computer.' : provider.keyless ? 'Free. It needs no key.' : 'You pay the company directly, through your own key. AnythingO Studio counts an estimate for each paid step towards your spending limit.';
            const details = <>
              {gens.length > 0 && <><h5>What you get</h5><ul className="store-gens">{gens.map((g) => <li key={g.key}><span>{g.label}</span><small>{g.makes.map((m) => MAKE_WORD[m] || m).join(', ')}</small></li>)}</ul></>}
              <h5 id="plugin-cost-title">What it costs</h5><p>{pay}</p>
              {prices.length > 0 && <div className="store-prices" role="region" aria-labelledby="plugin-cost-title" tabIndex={0}><table role="table">
                <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Model</th><th role="columnheader" scope="col">Price</th><th role="columnheader" scope="col">Checked</th></tr></thead>
                <tbody role="rowgroup">{prices.map((row) => <tr role="row" key={row.id}><th role="rowheader" scope="row">{row.name}</th>
                  <td role="cell">{row.text}{row.note && <small>{row.note}</small>}</td>
                  <td role="cell">{row.checked}{row.stale && <small className="price-stale">May have changed</small>}{row.source && <small><a href={row.source} target="_blank" rel="noreferrer" aria-label={`${row.name}: the company's price page`}>Price page</a></small>}</td></tr>)}</tbody>
              </table></div>}
              {prices.length > 0 && <p className="hint">We read each price on the company's own page on the day shown. Your bill comes from the company, so check its page before a big run.</p>}
              {provider.id === 'seedance' && <p className="hint">Model access and an API key are separate from a Dreamina subscription.</p>}
              {!provider.installed && <p className="hint">Install adds it to your list. {needsKey ? 'You then paste your key on the Set up tab.' : 'Nothing else is needed.'}</p>}
            </>;
            const setup = provider.installed && <>
              <label className="plugin-toggle"><input type="checkbox" checked={provider.enabled} disabled={busy} onChange={(e) => act(() => desktop.pluginEnable(provider.id, e.target.checked), e.target.checked ? 'Turned on.' : 'Turned off.')} /> Use in my flows</label>
              {!provider.local && !provider.keyless && <div className="plugin-section"><h5>API key {provider.hasKey && <span className="plugin-status ready">saved</span>}</h5>
                <div className="plugin-key"><input type="password" autoComplete="off" value={drafts[provider.id] || ''} placeholder={provider.hasKey ? 'Paste a new key to replace it' : 'Paste API key'} disabled={busy || !status.encryptionAvailable}
                  onChange={(e) => setDrafts({ ...drafts, [provider.id]: e.target.value })} />
                  <button className="primary" disabled={busy || !drafts[provider.id]?.trim() || !status.encryptionAvailable} onClick={async () => {
                    if (await act(() => desktop.pluginSetKey(provider.id, drafts[provider.id]), 'Key saved.')) setDrafts((c) => ({ ...c, [provider.id]: '' }));
                  }}>Save key</button></div>
                <div className="movie-actions"><button onClick={() => act(() => desktop.pluginOpenConsole(provider.id))} disabled={busy}>Get a key ↗</button>
                  {provider.hasKey && <button disabled={busy} onClick={() => act(() => desktop.pluginDeleteKey(provider.id), 'Key removed from this PC.')}>Remove key</button>}</div></div>}
              {provider.id === 'sarvam' && <div className="plugin-section"><h5>Sarvam tools</h5>
                <div className="movie-actions"><button disabled={busy || !status.encryptionAvailable} onClick={() => act(async () => {
                  const next = await desktop.sarvamImportKey(); if (next) { setSarvamCheck(null); setMessage('Sarvam key imported and encrypted.'); } return next;
                })}>Import key from .env</button>
                  <button disabled={busy || !provider.enabled || !provider.hasKey || (status.budget.enabled && !(Number(testEstimate) > 0))} onClick={() => act(async () => {
                    setSarvamCheck(null);
                    try { setSarvamCheck(await desktop.sarvamTest(testEstimate === '' ? undefined : Number(testEstimate))); }
                    finally { setStatus(fullStatus(await desktop.pluginStatus())); }
                  })}>Test connection</button></div>
                {status.budget.enabled && <label>Estimated test cost (USD)<input type="number" min="0.000001" step="0.000001" value={testEstimate} onChange={(e) => setTestEstimate(e.target.value)} /></label>}
                {sarvamCheck && <p role="status">Test passed at {new Date(sarvamCheck.checkedAt).toLocaleTimeString()}: {sarvamCheck.reply}</p>}
                <p className="hint">The test sends one short chat request (may use credits). For a voice test, open Ready-made workflows → Sarvam — voice test.</p></div>}
              <div className="plugin-danger"><button disabled={busy} onClick={() => {
                if (confirm(`Uninstall ${provider.name}? Its saved key is removed from this PC, and steps that use it stop working until you install it again.`))
                  act(() => desktop.pluginUninstall(provider.id), `${provider.name} uninstalled.`);
              }}>Uninstall</button></div>
            </>;
            const changes = <ul className="store-changes">
              {update && provider.installed && <li><strong>Version {update.version} is ready</strong><span>{update.changes || 'This plugin has new details from the company.'}</span></li>}
              {info.version > 0 ? <li><strong>Version {info.version}</strong><span>{info.changes || 'No notes for this version.'}</span></li> : <li><span>No changes have been recorded for this plugin yet.</span></li>}
            </ul>;
            const notes = update && provider.installed ? <section className="plugin-update-card" role="status"><div><strong>Update ready: version {update.version}</strong><p>{update.changes || 'This plugin has new details from the company.'}</p></div><button className="primary" disabled={busy} onClick={() => updatePlugin(update.id, update.name)}>Update</button></section> : null;
            return <StoreShell key={provider.id} notes={notes} art={<StorePicture job={artFor(provider.id)} picture={info.picture} />} title={provider.name} tab={pluginTab} onTab={setPluginTab}
              by={<>{provider.local ? 'Runs on this computer' : 'Online plugin'} · {provider.local ? 'no key' : provider.keyless ? 'no API key' : 'uses your own API key'}{info.host ? ` · talks to ${info.host}` : ''}</>}
              does={descriptions[provider.id]}
              actions={provider.installed ? <><span className={`plugin-status ${state(provider)[0] || ''}`}>{state(provider)[1]}</span>{needsKey && !provider.hasKey && pluginTab !== 'setup' && <button type="button" className="primary" onClick={() => { setPluginTab('setup'); setTimeout(() => detailRef.current?.querySelector('.plugin-key input')?.focus(), 0); }}>Add your key</button>}</>
                : <button type="button" className="primary" disabled={busy} onClick={() => act(() => desktop.pluginInstall(provider.id), `${provider.name} installed.`)}>Install</button>}
              tabs={[['details', 'Details', details], ['setup', 'Set up', setup], ['changes', 'Changes', changes]]}
              facts={[['Kind', provider.local ? 'Tool on this computer' : 'Online plugin'], ['Makes', makes.map((m) => MAKE_WORD[m] || m).join(', ')],
                ['Key', provider.local || provider.keyless ? 'Not needed' : provider.hasKey ? 'Saved on this PC' : 'Needed'],
                ['In my flows', !provider.installed ? 'Not installed' : provider.enabled ? 'On' : 'Off'], ['Talks to', info.host], ['Version', info.version > 0 ? String(info.version) : ''],
                ['Links', needsKey ? <button type="button" className="link" disabled={busy} onClick={() => act(() => desktop.pluginOpenConsole(provider.id))}>Get a key ↗</button> : null]]} />;
          })()}
          {current.startsWith('tool-') && current !== 'tool-add' && tools.find((t) => `tool-${t.id}` === current) && <ToolPage key={current} desktop={desktop} tool={tools.find((t) => `tool-${t.id}` === current)} onTools={setTools} onEdit={() => setSelected('tool-add')} modelsFolder={desktop?.modelsFolderStatus ? (modelsFolder?.chosen?.folder || 'Not chosen yet') : ''} onModels={() => setSelected('models-folder')} />}
          {current === 'models-folder' && <ModelsFolder desktop={desktop} note={folderNote} onChosen={(next) => { setModelsFolder(next); setFolderNote(''); loadPacks(); }} />}
          {current === 'tool-add' && <ToolSettings desktop={desktop} tools={tools} onSaved={(next) => { setTools(next); setSelected(next[0] ? `tool-${next[0].id}` : 'tool-add'); }} />}
          {/^agent-/.test(current) && agent?.clients?.[current.slice(6)] && <AgentPage key={current} desktop={desktop} agent={agent} setAgent={setAgent} client={current.slice(6)} />}
          {current === 'acct-chatgpt' && <StoreShell art={<JobArt job="account" />} title="ChatGPT account" by="Account · writing · uses your ChatGPT plan"
            does="Use your ChatGPT plan for text steps instead of an API key. Your conversations are not connected."
            actions={chatgpt?.connected ? <span className="plugin-status ready">Connected</span>
              : <button type="button" className="primary" disabled={busy || !status.encryptionAvailable} onClick={() => act(async () => {
                setMessage('Finish sign-in in your browser.'); setChatgpt(await desktop.chatgptConnect());
              }, 'ChatGPT sign-in completed.')}>Continue with ChatGPT</button>}
            tabs={[['details', 'Details', <>
              <h5>What you get</h5><p>Writing steps (story, shot plans, prompts) made with the models in your ChatGPT plan.</p>
              <h5>What it costs</h5><p>It uses your ChatGPT plan. Plan usage is separate from API billing and from your spending limit in AnythingO Studio.</p>
            </>], ['setup', 'Set up', chatgpt?.connected ? <>
              <p><strong>{chatgpt.email || chatgpt.name || 'ChatGPT account'}</strong> · {chatgpt.sharing ? 'Plan usage allowed' : 'Plan usage not allowed yet'}</p>
              <div className="movie-actions"><button disabled={busy} onClick={() => act(async () => { setChatgpt(await desktop.chatgptConnect()); }, 'ChatGPT sign-in completed.')}>Reconnect</button>
                <button disabled={busy || !chatgpt.sharing} onClick={() => act(async () => { setModels(await desktop.chatgptModels()); }, 'Models loaded.')}>Show models</button>
                <button disabled={busy} onClick={() => act(() => desktop.chatgptManageUsage())}>Manage usage ↗</button>
                <button disabled={busy} onClick={() => act(async () => { setChatgpt(await desktop.chatgptDisconnect()); setModels([]); }, 'ChatGPT disconnected.')}>Disconnect</button></div>
              {models.length > 0 && <div className="plugin-models"><ul>{models.map((m) => <li key={m.slug}>{m.name} — <code>{m.slug}</code></li>)}</ul></div>}
            </> : null]]}
            facts={[['Kind', 'Account'], ['Makes', 'Writing'], ['Signed in', chatgpt?.connected ? (chatgpt.email || chatgpt.name || 'Yes') : 'No'], ['Key', 'Not needed'], ['Kept', 'Your sign-in, encrypted on this PC']]} />}
          {current === 'acct-google' && <StoreShell art={<JobArt job="account" />} title="Google account (Gemini)" by="Account · writing · your own Google Cloud project"
            does="Sign in with Google to use Gemini through your own Cloud project. You need the project's desktop OAuth JSON file; the guide shows how."
            actions={<>{google?.connected && <span className="plugin-status ready">Connected</span>}
              <button type="button" className={google?.connected ? '' : 'primary'} disabled={busy || !status.encryptionAvailable} onClick={() => act(async () => {
                const next = await desktop.googleConnect(); if (next) { setGoogle(next); setMessage('Google account connected.'); }
              })}>{google?.connected ? 'Reconnect' : 'Connect Google account'}</button>
              <button type="button" disabled={busy} onClick={() => act(() => desktop.googleOauthGuide())}>Setup guide ↗</button></>}
            tabs={[['details', 'Details', <>
              <h5>What you get</h5><p>Writing steps made with Gemini, through your own Google Cloud project.</p>
              <h5>What it costs</h5><p>Billing belongs to the Cloud project. A Gemini website subscription is not used.</p>
            </>], ['setup', 'Set up', google?.connected ? <>
              <p><strong>{google.email || 'Google account'}</strong> · project {google.projectId}</p>
              <div className="movie-actions"><button disabled={busy} onClick={() => act(async () => { setGoogle(await desktop.googleDisconnect()); }, 'Google disconnected.')}>Disconnect</button></div>
            </> : null]]}
            facts={[['Kind', 'Account'], ['Makes', 'Writing'], ['Signed in', google?.connected ? (google.email || 'Yes') : 'No'], ['Project', google?.connected ? google.projectId : ''], ['Kept', 'Your sign-in, encrypted on this PC']]} />}
          {current === 'acct-youtube' && <YouTubePage desktop={desktop} youtube={youtube} setYoutube={setYoutube} encryptionAvailable={status?.encryptionAvailable} />}
        </main>}
      </div>
    </>}
  </div>;
}
