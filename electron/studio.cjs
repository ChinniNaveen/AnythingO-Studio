// "Studio" tab: your own local web tools (image or video studios, storyboard pages, any page served on this PC)
// shown inside Flows, one tab each. Each tool has an address and, optionally, a program that starts it.
// Nothing here names a particular project.
const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');
const { spawn, execFile, execFileSync } = require('child_process');

/**
 * Kills a spawned child process and any grandchildren it started (e.g. a .bat-wrapped ComfyUI
 * launching Python holding ~12 GB VRAM). Uses `taskkill /pid <pid> /T /F` on Windows with a
 * graceful fallback to `child.kill()`.
 */
function killProcessTree(child, {
  platform = process.platform,
  sync = false,
  execFile: runExec = execFile,
  execFileSync: runSync = execFileSync,
} = {}) {
  if (!child) return sync ? undefined : Promise.resolve();
  const fallback = () => { try { child.kill(); } catch {} };
  if (platform === 'win32' && child.pid) {
    const args = ['/pid', String(child.pid), '/T', '/F'];
    if (sync) {
      try { runSync('taskkill', args, { windowsHide: true, stdio: 'ignore', timeout: 3000 }); }
      catch { fallback(); }
      return undefined;
    }
    return new Promise((resolve) => {
      try {
        runExec('taskkill', args, { windowsHide: true, timeout: 3000 }, (err) => {
          if (err) fallback();
          resolve();
        });
      } catch {
        fallback();
        resolve();
      }
    });
  }
  fallback();
  return sync ? undefined : Promise.resolve();
}

const TOOL = { name: 'Studio', url: '', command: '', args: '', autoStart: false };
const LOCAL = ['127.0.0.1', 'localhost', '[::1]'];

function cleanTool(tool, index) {
  let url = String(tool?.url || '').trim();
  if (/^\d{2,5}$/.test(url)) url = `http://127.0.0.1:${url}/`; // Just a port number.
  else if (/^(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url)) url = `http://${url}`;
  if (url) {
    let parsed;
    try { parsed = new URL(url); } catch { throw new Error(`"${url}" is not a web address.`); }
    if (!['http:', 'https:'].includes(parsed.protocol) || !LOCAL.includes(parsed.hostname))
      throw new Error('A studio address must be on this PC, such as http://127.0.0.1:7860.');
  }
  return { id: String(tool?.id || `tool-${index + 1}`).replace(/[^\w-]/g, '').slice(0, 40) || `tool-${index + 1}`,
    name: String(tool?.name || 'Studio').slice(0, 40), url, command: String(tool?.command || '').trim(), args: String(tool?.args || '').trim(), autoStart: !!tool?.autoStart };
}
const origin = (url) => { try { return new URL(url).origin; } catch { return ''; } };

// #239: each tool's output goes to <logDir>/<id>.log (the run before is <id>.1.log, the one before that <id>.2.log), at
// most LOG_CAP bytes a run, so a start that fails can say why.
const LOG_CAP = 2 * 1024 * 1024;
const QUICK_STOP_MS = 3 * 60 * 1000; // a tool that stops this soon after Start failed to start
function rotateLog(file) {
  for (const [from, to] of [[file.replace(/\.log$/, '.1.log'), file.replace(/\.log$/, '.2.log')], [file, file.replace(/\.log$/, '.1.log')]]) {
    try { if (fs.existsSync(from)) fs.renameSync(from, to); } catch { /* an old log in use stays */ }
  }
}
/** The last lines of a log (up to 64 KB from its end). */
function logTail(file, bytes = 64 * 1024) {
  try {
    const size = fs.statSync(file).size; const fd = fs.openSync(file, 'r');
    try { const length = Math.min(size, bytes); const buffer = Buffer.alloc(length); fs.readSync(fd, buffer, 0, length, size - length); return buffer.toString('utf8'); } finally { fs.closeSync(fd); }
  } catch { return ''; }
}

/**
 * directory: where studio.json is. extraArgs(tool): optional, gives the arguments to start a tool with when they differ
 * from the saved ones (ComfyUI gets Studio's models folder file, #228); the saved arguments are never changed.
 * #239: logDir: where each tool's output is kept. reason(text, name): the plain reason in a log's last lines, or ''.
 * preflight(tool): before a start, words to say instead of starting (a busy graphics card), or ''.
 */
function createStudio(directory, { extraArgs, logDir = '', reason = () => '', preflight = null } = {}) {
  const file = path.join(directory, 'studio.json');
  const children = new Map(); // command line → child process, so tools served by one program start it once
  const problems = new Map(); // command line → why it last failed to start or stopped, shown on the tab
  let cache = null; // { exists, mtimeMs, size, tools } — avoids sync readFileSync on every localhost request
  const cloneTools = (tools) => ({ tools: tools.map((t) => ({ ...t })) });
  function read() {
    let stat = null;
    try { stat = fs.statSync(file); } catch { stat = null; }
    if (!stat) {
      cache = { exists: false, mtimeMs: 0, size: 0, tools: [] };
      return { tools: [] };
    }
    if (cache && cache.exists && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) {
      return cloneTools(cache.tools);
    }
    let raw;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch {
      cache = { exists: true, mtimeMs: stat.mtimeMs, size: stat.size, tools: [] };
      return { tools: [] };
    }
    const list = Array.isArray(raw.tools) ? raw.tools : raw.url || raw.command ? [raw] : []; // Older files held one tool.
    const tools = list.map((t, i) => { try { return cleanTool(t, i); } catch { return null; } }).filter(Boolean);
    cache = { exists: true, mtimeMs: stat.mtimeMs, size: stat.size, tools };
    return cloneTools(tools);
  }
  function save(next) {
    const tools = (Array.isArray(next?.tools) ? next.tools : []).slice(0, 12).map(cleanTool);
    const ids = new Set();
    for (const t of tools) { while (ids.has(t.id)) t.id += '-2'; ids.add(t.id); }
    fs.mkdirSync(directory, { recursive: true });
    const tmp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify({ tools }, null, 2));
      fs.renameSync(tmp, file);
    } catch (error) {
      cache = null;
      try { fs.rmSync(tmp, { force: true }); } catch {}
      throw error;
    }
    try {
      const stat = fs.statSync(file);
      cache = { exists: true, mtimeMs: stat.mtimeMs, size: stat.size, tools: tools.map((t) => ({ ...t })) };
    } catch {
      cache = null;
    }
    return cloneTools(tools);
  }
  async function reachable(url) {
    if (!url) return false;
    try { const res = await fetch(url, { signal: AbortSignal.timeout(1500) }); return res.status < 500; } catch { return false; }
  }
  const key = (t) => `${t.command}\u0000${t.args}`;
  const logOf = (t) => (logDir ? path.join(logDir, `${t.id}.log`) : '');
  async function status() {
    const { tools } = read();
    return { tools: await Promise.all(tools.map(async (t) => ({ ...t, running: await reachable(t.url), started: children.has(key(t)), problem: problems.get(key(t)) || '', ...(logOf(t) && fs.existsSync(logOf(t)) ? { log: logOf(t) } : {}) }))) };
  }
  /** Starts a tool's program unless its page already answers. Arguments are split on spaces; quote paths with "". */
  async function start(id) {
    const tool = read().tools.find((t) => t.id === id);
    if (!tool) throw new Error('That studio is not set up.');
    if (!tool.command) throw new Error(`Set the program that starts ${tool.name} first.`);
    if (await reachable(tool.url) || children.has(key(tool))) return status();
    const k = key(tool);
    if (preflight) {
      let busy = '';
      try { busy = String(await preflight(tool) || ''); } catch { busy = ''; } // a check that fails never stops the start
      if (busy) { problems.set(k, busy); throw new Error(busy); }
    }
    let args = tool.args;
    if (extraArgs) { try { args = String(await extraArgs(tool) ?? tool.args); } catch { args = tool.args; } } // a broken extra never stops the start
    const list = (args.match(/"[^"]*"|\S+/g) || []).map((a) => a.replace(/^"|"$/g, ''));
    const script = list.find((a) => /\.(py|bat|cmd|ps1|js|mjs)$/i.test(a));
    const log = logOf(tool);
    let out = null; let written = 0;
    if (log) { try { fs.mkdirSync(logDir, { recursive: true }); rotateLog(log); out = fs.createWriteStream(log, { flags: 'w' }); out.on('error', () => { out = null; }); out.write(`AnythingO Studio started ${tool.name} at ${new Date().toISOString()}: ${tool.command} ${args}\n`); } catch { out = null; } }
    const child = spawn(tool.command, list, { shell: false, windowsHide: true, stdio: ['ignore', out ? 'pipe' : 'ignore', out ? 'pipe' : 'ignore'], cwd: script && path.isAbsolute(script) ? path.dirname(script) : undefined });
    let tail = ''; // the last 64 KB said, so a crash hours in is read from its own last lines, not the start of the log
    const keep = (chunk) => { tail = (tail + chunk.toString('utf8')).slice(-64 * 1024); if (out && written < LOG_CAP) { const part = chunk.subarray(0, LOG_CAP - written); written += part.length; out.write(part); if (written >= LOG_CAP) out.write('\n[The log is full for this run.]\n'); } };
    child.stdout?.on('data', keep); child.stderr?.on('data', keep);
    const began = Date.now();
    children.set(k, child);
    problems.delete(k);
    child.on('exit', (code) => {
      const finish = () => {
        if (children.get(k) !== child) return;
        children.delete(k);
        const quick = Date.now() - began < QUICK_STOP_MS;
        const why = code || quick ? String(reason(tail || (log ? logTail(log) : ''), tool.name) || '') : '';
        if (code || (quick && why)) problems.set(k, why || `${tool.name} stopped with error code ${code}. Check its program and arguments in Settings, or open its log to see the message.`);
      };
      // A moment for the last output still in the pipes (waiting for 'close' would wait for any child the tool left running).
      setTimeout(() => { if (out) out.end(finish); else finish(); }, 300);
    });
    child.on('error', (error) => { children.delete(k);
      problems.set(k, error.code === 'ENOENT' ? `AnythingO Studio could not find the program "${tool.command}". It may have moved or been deleted: fix the path in Settings.` : `${tool.name} could not start: ${error.message}`); });
    return status();
  }
  async function startAll() {
    const started = new Set();
    for (const t of read().tools) if (t.autoStart && t.command && !started.has(key(t))) { started.add(key(t)); await start(t.id).catch(() => {}); }
  }
  function urlOf(id) { return read().tools.find((t) => t.id === id)?.url || ''; }
  /** Stops one tool's program if Flows started it (a program started by hand keeps running). */
  async function stopOne(id) {
    const tool = read().tools.find((t) => t.id === id);
    const child = tool && children.get(key(tool));
    if (!child) throw new Error(`${tool?.name || 'This tool'} was not started by AnythingO Studio, so close it where you started it.`);
    children.delete(key(tool));
    await killProcessTree(child, { sync: false });
    return status();
  }
  /** The addresses of the tools whose program Studio started and is still running (Studio stops them when it closes). */
  function startedUrls() { return read().tools.filter((t) => children.has(key(t))).map((t) => t.url); }
  function stop() { for (const child of children.values()) killProcessTree(child, { sync: true }); children.clear(); }
  return { read, save, status, start, startAll, urlOf, stop, stopOne, startedUrls, origin };
}

/**
 * Works out how to start a tool from what the user picked, so nobody types programs or arguments:
 * a ComfyUI folder (portable or a git install), a .py script, or a .bat/.cmd file.
 * Returns { name, url, command, args } or throws a plain-words error.
 */
function detectTool(picked, { exists = fs.existsSync } = {}) {
  const q = (p) => (/\s/.test(p) ? `"${p}"` : p);
  const ext = path.extname(picked).toLowerCase();
  if (!ext) {
    const portable = [path.join(picked, 'python_embeded', 'python.exe'), path.join(picked, 'ComfyUI', 'main.py')];
    if (portable.every((f) => exists(f))) return { name: 'ComfyUI', url: 'http://127.0.0.1:8188/', command: portable[0], args: `-s ${q(portable[1])} --windows-standalone-build --disable-auto-launch` };
    const main = path.join(picked, 'main.py');
    if (exists(main) && exists(path.join(picked, 'comfy'))) {
      const venv = ['venv', '.venv'].map((v) => path.join(picked, v, 'Scripts', 'python.exe')).find((f) => exists(f));
      return { name: 'ComfyUI', url: 'http://127.0.0.1:8188/', command: venv || 'python', args: q(main) };
    }
    throw new Error('That folder does not look like ComfyUI. Pick the folder that has run_nvidia_gpu.bat (portable) or main.py in it.');
  }
  const name = path.basename(picked, ext).replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 40);
  if (ext === '.py') return { name, url: '', command: 'python', args: `-I ${q(picked)}` };
  if (ext === '.bat' || ext === '.cmd') return { name, url: '', command: 'cmd.exe', args: `/c ${q(picked)}` };
  throw new Error('Pick a ComfyUI folder, a Python script (.py) or a .bat file.');
}

/**
 * True when a request is Flows' own Studio frame opening one of the saved tools.
 * ComfyUI (and similar servers) refuse requests marked Sec-Fetch-Site: cross-site with an empty 403,
 * and Flows' page is file://, so the frame's request is always "cross-site". Only that header is dropped,
 * only for a top-level frame of Flows' window, and only for a saved tool's own origin.
 */
function isStudioFrame({ url, resourceType, topLevelFrame }, tools) {
  if (resourceType !== 'subFrame' || !topLevelFrame) return false;
  const o = origin(url);
  return !!o && tools.some((t) => origin(t.url) === o);
}
/**
 * True for a picture, video or sound that Flows' own page shows from a tool on this PC (for example a ComfyUI result
 * at http://127.0.0.1:8188/view?...). ComfyUI refuses these "cross-site" requests too. Only loopback addresses reach
 * this check (see the URL filter in main.cjs).
 */
function isLocalResult({ url, resourceType, fromFlowsPage }) {
  if (!fromFlowsPage || !['image', 'media'].includes(resourceType)) return false;
  try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname); } catch { return false; }
}
module.exports = { createStudio, detectTool, isStudioFrame, isLocalResult, killProcessTree, TOOL };
