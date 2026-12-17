// Runs a program on this PC for a "Run a script" step. No shell is used: the program gets its arguments as-is.
import { spawn, execFile } from 'node:child_process';

const KEEP = 20_000;
const tail = (text) => (text.length > KEEP ? text.slice(-KEEP) : text);

export function runCommand(config, signal, onLine = () => {}) {
  if (typeof config?.command !== 'string' || !config.command.trim()) throw new Error('Choose a program to run.');
  const args = Array.isArray(config.args) ? config.args.map(String) : [];
  const timeout = Number(config.timeout);
  if (!Number.isFinite(timeout) || timeout < 1 || timeout > 86_400) throw new Error('Time limit must be between 1 second and 24 hours.');
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('Run stopped.', 'AbortError')); return; }
    let stdout = '';
    let stderr = '';
    let partial = '';
    let stoppedBy = '';
    const jobs = new Map();
    let cancellation = Promise.resolve();
    const child = spawn(config.command.trim(), args, { cwd: config.cwd || undefined, shell: false, windowsHide: true,
      env: config.bundledNode ? { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...(config.ffmpegPath ? { FILM_FFMPEG_PATH: config.ffmpegPath } : {}) } : process.env });
    const register = (line) => {
      if (!line.startsWith('ANYTHINGOFLOW_COMFY_JOB ')) return false;
      try {
        const job = JSON.parse(line.slice(24));
        const url = new URL(job.url);
        if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
            !/^[a-zA-Z0-9-]{1,128}$/.test(job.id)) return true;
        jobs.set(`${url.origin}:${job.id}`, { url: url.origin, id: job.id, targeted: job.targeted === true });
      } catch { /* Ignore malformed job notifications. */ }
      return true;
    };
    const cancelJobs = async () => {
      await Promise.all([...jobs.values()].map(async (job) => {
        try {
          const post = (endpoint, payload) => fetch(`${job.url}${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload), signal: AbortSignal.timeout(3000) });
          await post('/queue', { delete: [job.id] });
          if (job.targeted) await post('/interrupt', { prompt_id: job.id });
          else onLine('Queued ComfyUI jobs removed; check ComfyUI for a running job on an older server.');
        } catch { onLine('Could not confirm ComfyUI cancellation. Check its queue.'); }
      }));
    };
    // Stop the program and anything it started (e.g. a render worker).
    const kill = (reason) => {
      if (stoppedBy || child.exitCode !== null) return;
      stoppedBy = reason;
      cancellation = new Promise((resolve) => {
        const afterKill = () => setTimeout(() => resolve(cancelJobs()), 200);
        if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], afterKill);
        else { child.kill('SIGTERM'); afterKill(); }
      });
    };
    const abort = () => kill('abort');
    const timer = setTimeout(() => kill('timeout'), timeout * 1000);
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      const lines = (partial + text).split(/\r?\n|\r/);
      partial = lines.pop();
      const visible = lines.filter((line) => !register(line));
      if (visible.length) stdout = tail(stdout + visible.join('\n') + '\n');
      const last = visible.filter((line) => line.trim()).at(-1);
      if (last) onLine(last.slice(0, 200));
    });
    child.stderr.on('data', (chunk) => { stderr = tail(stderr + chunk.toString()); });
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
    child.on('error', (error) => {
      finish();
      reject(new Error(error.code === 'ENOENT' ? `Program not found: ${config.command}` : error.message));
    });
    child.on('close', async (code) => {
      finish();
      if (partial && !register(partial)) stdout = tail(stdout + partial);
      await cancellation;
      if (stoppedBy === 'abort') return reject(new DOMException('Run stopped.', 'AbortError'));
      if (stoppedBy === 'timeout') return reject(new Error(`The program was stopped after ${timeout} seconds.`));
      if (code !== 0) {
        const detail = (stderr || stdout).trim().split(/\r?\n/).slice(-6).join('\n');
        return reject(new Error(detail ? `${detail}\n(The program stopped with error code ${code}.)` : `The program ended with error code ${code}.`));
      }
      resolve({ exitCode: code, stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}
