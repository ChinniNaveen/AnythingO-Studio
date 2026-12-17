// AI models and keys with a stand-in desktop (#224): three models on this computer, so Remove can be tried on screen.
// "wan22" was installed by Studio (removable, shares two files with InfiniteTalk), "qwen-edit" was put there by hand
// (nothing to remove), "qwen-image" stopped part way. ?light for the light theme. window.modelCalls lists what was sent.
import { createRoot } from 'react-dom/client';
import PluginsPanel from '../../src/PluginsPanel.jsx';
import { MODEL_PACKS } from '../../src/model-catalog.mjs';
import catalog from '../../src/plugin-catalog.json' with { type: 'json' };
import agentClients from '../../integrations/agent-plugin/server/clients.json' with { type: 'json' };
import '../../src/styles.css';

const state = { wan22: 'studio', 'qwen-edit': 'hand', 'qwen-image': 'part', infinitetalk: 'none', 'wan-vace': 'none' };
const view = () => MODEL_PACKS.map((pack) => {
  const how = state[pack.id];
  const have = how === 'studio' || how === 'hand';
  const files = pack.files.map((f, i) => ({ ...f, found: have, partBytes: how === 'part' && i === 0 ? 3.2e9 : 0 }));
  const removeBytes = how === 'studio' ? pack.files.slice(0, 4).reduce((sum, f) => sum + f.bytes, 0) : how === 'part' ? 3.2e9 : 0;
  return { ...pack, licenceAccepted: q.includes('accepted') && pack.id === 'qwen-image', files, known: true, installed: have, missingBytes: have ? 0 : pack.files.reduce((sum, f) => sum + f.bytes, 0), partBytes: how === 'part' ? 3.2e9 : 0, removeBytes, canRemove: removeBytes > 0, recorded: removeBytes > 0 };
});
// The computer the store recommends for: ?card8, ?mac, ?nocard, else a 12 GB NVIDIA PC. ?fulldisk leaves 5 GB free.
const q = location.search;
const gpu = q.includes('card8') ? { name: 'NVIDIA GeForce RTX 4060', totalGb: 8, vendor: 'nvidia' } : q.includes('mac') ? { name: 'Apple M3 Max', totalGb: 36, vendor: 'apple' } : q.includes('nocard') ? null : { name: 'NVIDIA GeForce RTX 4070', totalGb: 12, vendor: 'nvidia' };
const computer = { platform: q.includes('mac') ? 'darwin' : 'win32', gpu, ramGb: q.includes('mac') ? 36 : 32, freeBytes: q.includes('fulldisk') ? 5e9 : 52e9 };
// ?online adds two models as they would arrive from the signed list online (#227): one plain, one that needs a node.
const sha = 'a'.repeat(64);
const onlineOne = (id, name, more = {}) => ({ id, name, job: 'video', does: 'Short videos on small cards', makes: ['video'], licence: 'Apache 2.0', page: 'https://huggingface.co/QuantStack/Wan2.2-TI2V-5B-GGUF', ready: false, online: true, checked: '2026-11-17', tested: null,
  needs: { systems: ['win32', 'linux'], cards: ['nvidia'], gpuFloorGb: 6, ramGb: 16 },
  files: [{ file: 'Wan2.2-TI2V-5B-Q4_K_M.gguf', folder: 'unet', bytes: 3433116000, sha256: sha, url: 'https://huggingface.co/QuantStack/Wan2.2-TI2V-5B-GGUF/resolve/main/Wan2.2-TI2V-5B-Q4_K_M.gguf' }], ...more });
const pictures = 'https://studio-assets.example.invalid/pictures/';
const online = q.includes('online') ? [onlineOne('wan22-5b', 'Wan 2.2 small (5B)', { picture: { url: `${pictures}wan22-5b.png`, kind: q.includes('logo') ? 'logo' : 'sample' } }), onlineOne('wan22-5b-node', 'Wan 2.2 small, with a node', { picture: { url: `${pictures}not-there.png`, kind: 'illustration' }, nodes: [{ name: 'ComfyUI-GGUF', page: 'https://github.com/city96/ComfyUI-GGUF' }] })] : [];
window.modelCalls = [];
// ?plugins adds three online plugins (#226): one with a key and an update waiting, one that needs a key, one not installed.
const plug = { openai: { installed: true, hasKey: true }, fal: { installed: true, hasKey: false }, elevenlabs: { installed: false, hasKey: false }, ollama: { installed: true, hasKey: false } };
const providers = () => (q.includes('plugins') ? Object.entries(plug).map(([id, p]) => ({ id, name: catalog.plugins[id].name, local: !!catalog.plugins[id].local, keyless: false, enabled: true, ...p })) : []);
// ?newprice is a newer list (#233): fal changed the price of Wan 3.0 two days after the app's own list was read.
const listInUse = q.includes('newprice') ? { ...catalog, version: catalog.version + 1, profiles: { ...catalog.profiles, 'fal-wan3': { ...catalog.profiles['fal-wan3'], price: { ...catalog.profiles['fal-wan3'].price, usd: 0.12, text: '$0.12 a second at 720p', checked: '2026-11-19' } } } } : catalog;
const pluginView = () => ({ providers: providers(), budget: { limit: 0, enabled: false, reserved: 0 }, encryptionAvailable: !q.includes('nosafe') }); // ?nosafe: no encrypted storage
const desktop = {
  pluginStatus: async () => pluginView(),
  pluginCatalog: async () => ({ catalog: listInUse, updates: q.includes('plugins') ? [{ id: 'openai', name: catalog.plugins.openai.name, version: 3, changes: 'A newer picture model.' }] : [] }),
  pluginInstall: async (id) => { window.modelCalls.push(['install-plugin', id]); plug[id].installed = true; return pluginView(); },
  pluginSetKey: async (id) => { window.modelCalls.push(['key', id]); plug[id].hasKey = true; return pluginView(); },
  pluginOpenConsole: async (id) => { window.modelCalls.push(['console', id]); return null; },
  chatgptStatus: async () => ({ connected: false }), googleStatus: async () => ({ connected: false }),
  modelPacksStatus: async () => ({ installing: '', packs: view(), computer, online }),
  onModelPack: () => () => {},
  modelPackRemove: async (id) => { window.modelCalls.push(['remove', id]); const bytes = view().find((p) => p.id === id).removeBytes; state[id] = 'none'; return { removed: 4, bytes, kept: id === 'wan22' ? [{ file: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors', for: 'InfiniteTalk' }] : [] }; },
};
// ?tools (#226 part 3) adds ComfyUI (stopped, Start goes to Running), a page that is already running and has no program,
// Claude Code (installed, not connected) and Codex (not installed), and YouTube. ?youtube signs YouTube in with two
// Shorts in the queue. ?toolerror makes Start fail, ?starting leaves ComfyUI starting. ?ytproblem: signed in, channel unreadable.
if (q.includes('tools')) {
  const tools = [{ id: 'comfy', name: 'ComfyUI', url: 'http://127.0.0.1:8188/', command: 'D:/ComfyUI/python_embeded/python.exe', args: 'main.py --port 8188', autoStart: false, running: false, started: false },
    { id: 'voices', name: 'My voice page', url: 'http://127.0.0.1:7860/', command: '', args: '', autoStart: false, running: true, started: false }];
  // #239: ?toolbusy: a second ComfyUI holds the card, so Start is refused with why; ?toolcrash: it stopped soon after
  // Start and the log says why.
  const BUSY = 'Your graphics card is busy with another ComfyUI (port 8189, process 4321, 11.6 of 12 GB of graphics memory in use). Let it finish first. It runs from the same ComfyUI folder, so it also holds ComfyUI\\user\\comfyui.db, and a second one from that folder fails. Studio\'s films need ComfyUI on port 8188.';
  if (q.includes('toolcrash')) Object.assign(tools[0], { problem: 'ComfyUI ran out of graphics memory while starting. Another program (often a second ComfyUI) is using the graphics card: let it finish or close it, then press Start again.', log: 'C:/Users/me/AppData/Roaming/AnythingO Studio/logs/comfy.log' });
  const tview = () => ({ tools: tools.map((t) => ({ ...t })) });
  const agent = {
    server: 'C:\\Program Files\\AnythingO Studio\\agent\\server.mjs',
    studio3dWrite: false,
    clients: Object.fromEntries(agentClients.map((c) => [
      c.id,
      c.id === 'claude'
        ? { name: c.name, enabled: true, connected: false, why: 'Claude Code is not on this PC yet.' }
        : { name: c.name, enabled: false, connected: false },
    ])),
  };
  const signed = q.includes('youtube');
  const queue = { rhythm: { kind: 'interval', minutes: 720 }, firstAt: '', started: false, quota: { used: 1600 }, log: [],
    items: [{ id: 'a', title: 'Rain on the window', state: 'waiting' }, { id: 'b', title: 'A very long title for a Short about a violin solo in the rain at night', state: 'waiting' }] };
  Object.assign(desktop, {
    studioStatus: async () => tview(),
    studioStart: async (id) => { window.modelCalls.push(['start', id]); if (q.includes('toolerror')) throw new Error("Error invoking remote method 'studio-start': Error: ComfyUI did not start: python.exe was not found."); if (q.includes('toolbusy')) { tools[0].problem = BUSY; throw new Error(`Error invoking remote method 'studio-start': Error: ${BUSY}`); } Object.assign(tools.find((t) => t.id === id), { started: true, running: !q.includes('starting') }); return tview(); },
    studioStop: async (id) => { window.modelCalls.push(['stop', id]); Object.assign(tools.find((t) => t.id === id), { started: false, running: false }); return tview(); },
    studioOpenExternal: async (id) => { window.modelCalls.push(['open', id]); },
    studioOpenLog: async (id) => { window.modelCalls.push(['log', id]); return ''; },
    executeHttp: async (_id, request) => { window.modelCalls.push(['http', request.url]); return { status: 200 }; },
    agentBridgeStatus: async () => structuredClone(agent),
    agentBridgeSet: async (client, on) => {
      window.modelCalls.push(['agent', client, on]);
      agent.clients[client].enabled = on;
      if (client === 'custom') { agent.clients[client].connected = on; agent.clients[client].manual = true; }
      return structuredClone(agent);
    },
    agentBridgeSetStudio3dWrite: async (on) => {
      window.modelCalls.push(['agent-studio3d-write', !!on]);
      agent.studio3dWrite = !!on;
      return structuredClone(agent);
    },
    agentConnect: async (client) => { window.modelCalls.push(['connect', client]); agent.clients[client].connected = true; return structuredClone(agent); },
    youtubeStatus: async () => (q.includes('ytproblem') ? { connected: true, email: 'me@example.com', channel: null, problem: 'YouTube did not send your channel.' } : signed ? { connected: true, email: 'me@example.com', channel: { title: 'Rain Studio' } } : { connected: false }),
    youtubeQueue: async () => ({ channel: { title: 'Rain Studio' }, queue: structuredClone(queue), report: [] }),
    youtubeConnect: async () => { window.modelCalls.push(['youtube-sign-in']); return { connected: true, email: 'me@example.com', channel: { title: 'Rain Studio' } }; },
    youtubeQueueChange: async (action) => { window.modelCalls.push(['youtube', action.type, action.id || '']); if (action.type === 'move') { const i = queue.items.findIndex((x) => x.id === action.id); const [it] = queue.items.splice(i, 1); queue.items.splice(i + action.delta, 0, it); } return { channel: { title: 'Rain Studio' }, queue: structuredClone(queue), report: [] }; },
  });
}
// ?folder (#228) adds where models go: C: suggested, D: in use (with ?chosen), E: a USB drive, F: nearly full.
// ComfyUI is 'not' using the folder until the choice, then 'using' after a restart from Studio (?tools) or when Studio
// was not running it. ?comfyoutside: ComfyUI was started by hand. ?foldererror: saving fails.
if (q.includes('folder')) {
  // ?filled: the chosen folder holds 7 files (40.2 GB), so changing it moves them. ?slowmove waits for Stop.
  let chosen = q.includes('chosen') ? { folder: 'D:\\AnythingO Models', chosen: '2026-11-18T03:00:00.000Z', freeBytes: 52e9, files: q.includes('filled') ? 7 : 0, bytes: q.includes('filled') ? 40.2e9 : 0 } : null;
  let listener = () => {};
  let stopMove = null;
  let comfy = chosen ? 'using' : 'unknown';
  let picks = 0;
  const places = [{ root: 'C:\\', folder: 'C:\\AnythingO Models', freeBytes: 109e9, slow: false, disk: 'ssd', suggested: true },
    { root: 'D:\\', folder: 'D:\\AnythingO Models', freeBytes: 52e9, slow: false, disk: 'ssd', suggested: false },
    { root: 'E:\\', folder: 'E:\\AnythingO Models', freeBytes: 900e9, slow: true, disk: 'hdd', suggested: false },
    { root: 'F:\\', folder: 'F:\\AnythingO Models', freeBytes: 12e9, slow: false, disk: '', suggested: false }];
  const fstatus = () => ({ chosen, places, comfy, comfyTool: q.includes('comfyoutside') ? { id: 'comfy', started: false, canStart: true } : { id: 'comfy', started: q.includes('tools') && comfy !== 'unknown', canStart: true }, configFile: 'C:\\Users\\me\\AppData\\Roaming\\AnythingOFlow\\comfyui-model-paths.yaml' });
  Object.assign(desktop, {
    modelsFolderStatus: async () => structuredClone(fstatus()),
    modelsFolderPick: async () => { window.modelCalls.push(['pick']); picks += 1; return picks === 1 ? 'G:\\My very long folder name for all of the AI models on this computer\\Models' : ''; },
    modelsFolderChoose: async (folder) => {
      window.modelCalls.push(['choose', folder]);
      if (q.includes('foldererror')) throw new Error("Error invoking remote method 'models-folder-choose': Error: AnythingO Studio cannot save files in that folder (EACCES). Choose another one.");
      chosen = { folder, chosen: '2026-11-18T04:00:00.000Z', freeBytes: places.find((p) => p.folder === folder)?.freeBytes ?? 300e9 };
      comfy = q.includes('comfyoutside') || q.includes('tools') ? 'not' : 'unknown';
      return structuredClone(fstatus());
    },
    onModelsFolder: (callback) => { listener = callback; return () => { listener = () => {}; }; },
    modelsFolderMoveStop: async () => { window.modelCalls.push(['move-stop']); stopMove?.(); },
    modelsFolderMove: async (to) => {
      window.modelCalls.push(['move', to]);
      const from = chosen.folder, bytes = chosen.bytes, files = chosen.files;
      listener({ step: 'copy', files, file: 3, doneBytes: 16e9, totalBytes: bytes });
      if (q.includes('slowmove')) { await new Promise((resolve) => { stopMove = resolve; }); throw new Error("Error invoking remote method 'models-folder-move': Error: Stopped. The models are still in the old folder, and it is still in use."); }
      await new Promise((r) => setTimeout(r, 300));
      listener({ step: 'check', files, file: files, doneBytes: bytes, totalBytes: bytes });
      await new Promise((r) => setTimeout(r, 300));
      chosen = { folder: to, chosen: '2026-11-18T04:00:00.000Z', freeBytes: 60e9, files, bytes, oldCopy: { from, bytes } };
      comfy = 'unknown';
      return { result: { from, to, files, bytes, records: 2 }, status: structuredClone(fstatus()) };
    },
    // ?deletebusy: ComfyUI still has two of the old files open.
    modelsFolderDeleteOld: async () => { window.modelCalls.push(['delete-old']); const busy = q.includes('deletebusy') ? 2 : 0; if (!busy) delete chosen.oldCopy; return { result: { files: busy ? 5 : 7, bytes: busy ? 30e9 : 40.2e9, kept: 1, busy }, status: structuredClone(fstatus()) }; },
    modelPackInstall: async (id, answer) => { window.modelCalls.push(answer ? ['install', id, answer] : ['install', id]); return {}; },
  });
  if (q.includes('tools')) {
    const start = desktop.studioStart, stop = desktop.studioStop;
    desktop.studioStop = async (id) => { const r = await stop(id).catch(() => ({ tools: [] })); return r; };
    desktop.studioStart = async (id) => { const r = await start(id); comfy = 'using'; return r; };
  }
}
const dark = !location.search.includes('light');
createRoot(document.getElementById('root')).render(<div className={`app ${dark ? 'dark' : 'light'} film-ui desktop-app`}><PluginsPanel desktop={desktop} onClose={() => {}} /></div>);
