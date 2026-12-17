// Starts ComfyUI from the Studio tab's saved tool when a flow needs it, so nobody runs a .bat file by hand.

/** True when any program step in the flow talks to ComfyUI (mentions comfy or port 8188). */
export function needsComfy(nodes) {
  return nodes.some((node) => /comfy|:8188\b/i.test(JSON.stringify(node.data?.execution || {}) + JSON.stringify(node.data?.details || [])));
}

/** The saved ComfyUI tool in Studio settings, or null. */
export function comfyTool(tools = []) {
  return tools.find((t) => /comfy/i.test(`${t.name} ${t.url}`) && t.command) || null;
}

/**
 * Makes sure ComfyUI answers before the run. Returns '' when it is ready or not needed,
 * otherwise a plain sentence saying what to do.
 */
export async function ensureComfy(desktop, nodes, { onWait = () => {}, wait = (ms) => new Promise((r) => setTimeout(r, ms)), tries = 90, signal } = {}) {
  if (!desktop?.studioStatus || !needsComfy(nodes)) return '';
  const tool = comfyTool((await desktop.studioStatus()).tools);
  if (!tool) return '';
  if (tool.running) return '';
  onWait(`Getting the picture maker (${tool.name}) ready… this can take a minute.`);
  await desktop.studioStart(tool.id);
  for (let i = 0; i < tries; i += 1) {
    if (signal?.aborted) return 'Run stopped.';
    await wait(2000);
    const now = (await desktop.studioStatus()).tools.find((t) => t.id === tool.id);
    if (now?.running) return '';
    if (now?.problem) return now.problem;
  }
  return `${tool.name} did not start in time. Open the Studio tab to see it, then press Run again.`;
}

const NOT_SET_UP = 'ComfyUI is not running, and it is not set up in Studio (Plugins, ComfyUI), so Studio can\'t start it. Set it up there or start it, then try again.';

/**
 * #256: the quick check before an agent is told "started". It never waits for ComfyUI to finish loading (the run does
 * that), but it starts ComfyUI when Studio can, and refuses with the reason when it can't. Returns
 * { ok: true, comfyui: 'running' | 'starting' | 'unknown' } or { ok: false, problem }.
 */
export async function comfyGate(desktop, { wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  if (!desktop?.studioStatus) return { ok: true, comfyui: 'unknown' };
  const { tools = [] } = await desktop.studioStatus();
  const tool = comfyTool(tools);
  if (!tool) {
    // Saved with an address but no program (started by hand): Studio can only see whether it answers.
    const byHand = tools.find((t) => /comfy/i.test(`${t.name} ${t.url}`) && t.url);
    if (byHand) return byHand.running ? { ok: true, comfyui: 'running' } : { ok: false, problem: `${byHand.name} is not running, and Studio has no program to start it with (it is started by hand). Start it, or set its program in Plugins, then try again.` };
    if (!desktop.comfyReachable) return { ok: true, comfyui: 'unknown' };
    return (await desktop.comfyReachable().catch(() => false)) ? { ok: true, comfyui: 'running' } : { ok: false, problem: NOT_SET_UP };
  }
  if (tool.running) return { ok: true, comfyui: 'running' };
  try { await desktop.studioStart(tool.id); } catch (e) { return { ok: false, problem: `${tool.name} is not running, and Studio could not start it: ${String(e.message || e)}` }; }
  await wait(1000); // a program that isn't there fails at once
  const now = (await desktop.studioStatus()).tools.find((t) => t.id === tool.id);
  if (now?.problem) return { ok: false, problem: now.problem };
  return { ok: true, comfyui: now?.running ? 'running' : 'starting' };
}

const COMFY_PROMPT = [{ data: { execution: { url: 'http://127.0.0.1:8188/prompt' } } }];

/**
 * Brings ComfyUI back after a step failed or got stuck, so an overnight run carries on. When Studio started it, it is
 * stopped and started again. One started by hand can't be stopped from here, so its graphics card memory is freed
 * instead (free). Returns { how: 'started' | 'restarted' | 'freed' | 'none', problem }.
 */
export async function restartComfy(desktop, { onWait = () => {}, wait = (ms) => new Promise((r) => setTimeout(r, ms)), free = async () => {}, tries = 90 } = {}) {
  if (!desktop?.studioStatus) return { how: 'none', problem: 'Studio settings are not available here.' };
  const tool = comfyTool((await desktop.studioStatus()).tools);
  if (!tool) return { how: 'none', problem: 'ComfyUI is not set up in Plugins, so it could not be restarted.' };
  if (!tool.running) {
    onWait(`${tool.name} had stopped. Starting it again…`);
    const problem = await ensureComfy(desktop, COMFY_PROMPT, { onWait, wait, tries });
    return { how: 'started', problem };
  }
  if (!tool.started) {
    onWait(`Freeing the graphics card memory in ${tool.name}…`);
    await free(tool).catch(() => {});
    return { how: 'freed', problem: '' };
  }
  onWait(`Restarting ${tool.name}…`);
  await desktop.studioStop(tool.id).catch(() => {});
  for (let i = 0; i < 15; i += 1) {
    await wait(2000);
    const now = (await desktop.studioStatus()).tools.find((t) => t.id === tool.id);
    if (!now?.running) break;
  }
  const problem = await ensureComfy(desktop, COMFY_PROMPT, { onWait, wait, tries });
  return { how: 'restarted', problem };
}
