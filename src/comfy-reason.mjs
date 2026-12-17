// #239: why ComfyUI didn't start, in plain words. Studio threw ComfyUI's output away (stdio: 'ignore'), so a start that
// failed said only "error code 1". On 18 Nov 2026 another ComfyUI from the same folder, started by a different session
// for a Shorts render on port 8189, held 11.6 of 12 GB of graphics memory and locked ComfyUI\user\comfyui.db.
// Plain data and rules only: the main side reads the log and the processes, this decides the words.

/** The reason in the last lines of a tool's log, or ''. name: the tool's name. */
export function startFailReason(text = '', name = 'ComfyUI') {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const all = lines.join('\n');
  if (/out of memory|OutOfMemoryError|CUDA error: out of memory|cudaMalloc failed|not enough memory/i.test(all)) {
    return `${name} ran out of graphics memory while starting. Another program (often a second ComfyUI) is using the graphics card: let it finish or close it, then press Start again.`;
  }
  if (/database is locked|comfyui\.db[^\n]*locked|locked[^\n]*comfyui\.db/i.test(all)) {
    return `${name}'s database (ComfyUI\\user\\comfyui.db) is locked, so another ComfyUI from the same folder is running. Let it finish or close it, then press Start again.`;
  }
  const portLine = lines.find((l) => /address already in use|Errno 98|Errno 10048|only one usage of each socket address/i.test(l));
  if (portLine) {
    const number = (/(?::|,\s*|port\D{0,6})(\d{4,5})\b/i.exec(portLine) || [])[1];
    return `${name}'s port${number ? ` ${number}` : ''} is already in use by another program (often a second ComfyUI). Close it, or let it finish, then press Start again.`;
  }
  const missing = /ModuleNotFoundError: No module named '([^']+)'/.exec(all);
  if (missing) return `${name} is missing the Python package "${missing[1]}". Install it in ${name}'s own Python (or update ${name}), then press Start again.`;
  if (/Traceback \(most recent call last\)/.test(all)) {
    const last = [...lines].reverse().find((l) => /^[A-Za-z_.]*(Error|Exception)\b[:]/.test(l)) || lines.at(-1);
    return `${name} stopped with a Python error: ${last.slice(0, 300)}`;
  }
  return '';
}

/** The ComfyUI processes in a process list ({ pid, name, command }), each with its port (8188 unless --port says). */
export function comfyProcesses(processes = []) {
  return processes.filter((p) => /comfy/i.test(String(p.command || '')) && /main\.py/i.test(String(p.command || '')))
    .map((p) => ({ pid: p.pid, port: Number((/--port[=\s]+(\d{2,5})/.exec(p.command) || [])[1]) || 8188, command: String(p.command) }));
}

const folderOf = (command = '') => { const m = /([A-Za-z]:\\[^"]*?|\/[^"\s]*?)[\\/]+(?:ComfyUI[\\/]+)?main\.py/i.exec(command); return m ? m[1].replace(/[\\/]+ComfyUI$/i, '').toLowerCase() : ''; };

/**
 * Before Studio starts its ComfyUI: is the graphics card busy with another one, or with any program? Returns the words
 * to say instead of starting into a failure, or ''. gpu: { totalGb, usedGb } (null when unknown); processes: as above;
 * tool: the ComfyUI Studio would start ({ url, command, args }). Busy means 80% or more of the graphics memory in use.
 */
export function busyCard({ gpu = null, processes = [], tool = {} } = {}) {
  let ownPort = 8188;
  try { ownPort = Number(new URL(tool.url).port) || 8188; } catch { /* the usual port */ }
  const ours = folderOf(`${tool.command || ''} ${tool.args || ''}`);
  const others = comfyProcesses(processes).filter((p) => p.port !== ownPort);
  const used = gpu && gpu.totalGb ? `${gpu.usedGb} of ${gpu.totalGb} GB of graphics memory in use` : '';
  const full = !!(gpu && gpu.totalGb && gpu.usedGb / gpu.totalGb >= 0.8);
  // Another ComfyUI counts when it runs from the same folder (it holds comfyui.db), or the card is full or can't be read.
  const counted = others.filter((p) => (ours && folderOf(p.command) === ours) || full || !gpu?.totalGb);
  if (counted.length) {
    const one = counted[0];
    const same = ours && folderOf(one.command) === ours;
    return `Your graphics card is busy with another ComfyUI (port ${one.port}, process ${one.pid}${used ? `, ${used}` : ''}). Let it finish first.${same ? ' It runs from the same ComfyUI folder, so it also holds ComfyUI\\user\\comfyui.db, and a second one from that folder fails.' : ''} Studio's films need ComfyUI on port ${ownPort}.`;
  }
  if (full) return `Your graphics card is busy: ${used} by another program. Let it finish first, or close it, then press Start again.`;
  return '';
}
