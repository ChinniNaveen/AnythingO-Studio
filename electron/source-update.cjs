// Update from GitHub inside Studio (#148, Naveen 14 Nov 2026: "when we click it, it should automatically pull it and
// build it and update it"). Studio looks at the git checkout its update folder sits in (no GitHub token needed: the
// checkout is already on this PC), sees when origin/main has a newer version, and on one click runs the same steps as
// scripts/install-on-pc.ps1 -BuildOnly. The finished installer then goes through the usual checked Install update.
// Nothing here ever resets, cleans or deletes: a checkout with local changes is reported, not wiped.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { isNewer } = require('./app-update.cjs');

const LOCK = '.studio-building';
const LOCK_STALE_MS = 3 * 60 * 60 * 1000;

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true; // unknown/legacy lock: treat as alive until LOCK_STALE_MS
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
}

function isActiveBuildLock(lockPath) {
  let info;
  try { info = fs.statSync(lockPath); } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  if (Date.now() - info.mtimeMs >= LOCK_STALE_MS) return false;
  try {
    const raw = fs.readFileSync(lockPath, 'utf8').trim();
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw);
      if (Number.isInteger(parsed?.pid) && parsed.pid > 0 && !isPidAlive(parsed.pid)) {
        try { fs.rmSync(lockPath, { force: true }); } catch {}
        return false;
      }
    }
  } catch { /* unreadable/legacy lock falls back to mtime window */ }
  return true;
}

/** The steps the person sees on the card. Install (close, install, reopen) is done by the usual Install update. */
const STEPS = [
  { id: 'get', label: 'Get the new code', cmds: [['git', ['fetch', 'origin', 'main']], ['git', ['checkout', '-B', 'main', 'origin/main']]] },
  { id: 'parts', label: 'Install its parts', cmds: [['npm', ['ci']]] },
  // #203 (Naveen, 17 Nov 2026: "why can't we do locally"): the PC runs the tests on Windows before it builds, for free,
  // instead of GitHub's Windows check. A failure stops here, so a broken change is never built or installed.
  { id: 'test', label: 'Test it on this PC', cmds: [['npm', ['run', 'test:brief']]] },
  { id: 'build', label: 'Build the new Studio', cmds: [['npm', ['run', 'dist:installer']]] },
];
const INSTALL_STEP = { id: 'install', label: 'Close, install and open again' };

/** The steps for one update. skipTests (Update without the tests, after a test you trust failed) leaves out only the test step. */
const stepsFor = ({ skipTests = false } = {}) => (skipTests ? STEPS.filter((s) => s.id !== 'test') : STEPS);

/** The names of the failed tests in `npm run test:brief` output (lines starting with ✖), at most `most`, each once. */
function failedTests(log = [], most = 5) {
  const names = [];
  for (const line of log) {
    const name = /^\s*✖\s+(.+?)(?:\s+\([\d.]+m?s\))?\s*$/.exec(String(line))?.[1];
    if (name && !names.includes(name)) names.push(name);
    if (names.length >= most) break;
  }
  return names;
}

const isCheckout = (dir) => !!dir && fs.existsSync(path.join(dir, '.git')) && fs.existsSync(path.join(dir, 'package.json'));

/** The git checkout to build from: the update folder itself, or the folder that holds it (its release\). */
function buildFolder(updateFolder) {
  if (!updateFolder) return '';
  const dir = path.resolve(String(updateFolder));
  // Only the checkout's own release\ folder: that is where the build writes the installer and latest.yml.
  if (path.basename(dir).toLowerCase() !== 'release') return '';
  const parent = path.dirname(dir);
  return isCheckout(parent) ? parent : '';
}

/** CHANGELOG entries ("- **Title (0.6.149, #144).**" or under "## 0.6.285") newer than the installed version, newest first. */
function whatsNew(changelog, current, limit = 15) {
  const news = [];
  let sectionVersion = '';
  for (const line of String(changelog || '').split(/\r?\n/)) {
    const heading = /^##\s+v?(\d+\.\d+\.\d+)\b/.exec(line.trim());
    if (heading) { sectionVersion = heading[1]; continue; }
    if (/^##\s+/.test(line.trim())) { sectionVersion = ''; continue; }
    const m = /^- \*\*(.+?)\*\*/.exec(line);
    if (!m) continue;
    const version = (/\((\d+\.\d+\.\d+)/.exec(m[1]) || [])[1] || sectionVersion;
    if (!version || !isNewer(version, current)) continue;
    const title = m[1].replace(/\s*\([^)]*\)\.?\s*$/, '').replace(/\.$/, '').trim();
    news.push({ title, version });
    if (news.length >= limit) break;
  }
  return news;
}

const dirtyCheck = async (dir, run) => String(await run('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: dir })).trim() !== ''
  || (Number.parseInt(String(await run('git', ['rev-list', '--count', 'origin/main..HEAD'], { cwd: dir }).catch(() => '0')).trim(), 10) || 0) > 0;

/** Looks at GitHub main (read-only: fetch only). Returns null when Studio is up to date. */
async function checkSource({ dir, current, run }) {
  await run('git', ['fetch', 'origin', 'main'], { cwd: dir });
  let version = '';
  try { version = JSON.parse(await run('git', ['show', 'origin/main:package.json'], { cwd: dir })).version; } catch { return null; }
  if (!/^\d+\.\d+\.\d+$/.test(String(version)) || !isNewer(version, current)) return null;
  const changelog = await run('git', ['show', 'origin/main:CHANGELOG.md'], { cwd: dir }).catch(() => '');
  const commit = String(await run('git', ['rev-parse', '--short', 'origin/main'], { cwd: dir }).catch(() => '')).trim();
  return { version, commit, news: whatsNew(changelog, current), dirty: await dirtyCheck(dir, run), dir };
}

/** '' when git and npm are both there, else what to install, in plain words. */
async function missingTools(run) {
  const missing = [];
  try { await run('git', ['--version'], {}); } catch { missing.push('Git (git-scm.com)'); }
  try { await run('npm', ['--version'], {}); } catch { missing.push('Node.js (nodejs.org, the LTS version)'); }
  return missing.length ? `To build updates, this PC needs ${missing.join(' and ')}. Install it, then open Studio again.` : '';
}

/** How many jobs ComfyUI (port 8188) is running or has waiting: 0 when idle or not running. */
async function comfyJobs(fetcher = fetch) {
  try {
    const res = await fetcher('http://127.0.0.1:8188/queue', { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return 0;
    const q = await res.json();
    return (q.queue_running?.length || 0) + (q.queue_pending?.length || 0);
  } catch { return 0; }
}

// Naveen, 18 Nov 2026: "if some other operation is running the comfyUI why he need to wait for that ?" Getting, testing
// and building the update never wait for ComfyUI: they run at low priority and hardly touch the graphics card. Only
// closing Studio to install can lose work, and only work Studio itself holds: a film run, or a job on a ComfyUI that
// Studio started (Studio stops that ComfyUI when it closes). A ComfyUI started outside Studio keeps running, so its jobs
// never hold the install up.
/** Why the install has to wait: '' when Studio can close now. film: what the film run is doing, or ''. */
async function installBusy({ film = '', ownComfy = false, fetcher = fetch } = {}) {
  if (film) return `A film run is going (${film}). Closing Studio to install would stop it, so the install waits until it is done.`;
  if (!ownComfy) return '';
  const jobs = await comfyJobs(fetcher);
  return jobs ? `The ComfyUI that Studio started is making something (${jobs} job${jobs > 1 ? 's' : ''}). Closing Studio to install would stop it, so the install waits until it is done.` : '';
}

// The PC's older scheduled build ("Studio auto-build", Help → Updating Studio) works in the same checkout. While it, or
// any program started from inside the build folder, is running, Update now waits instead of tripping over its files.
// The check's own PowerShell has the folder in its command line, so it skips itself ($PID) and any other checker
// PowerShell Studio started; without that Update now waited for itself forever (16 Nov 2026).
const AUTO_BUILD_TASK = 'Studio auto-build';
const OTHER_BUILD_SCRIPT = (dir, self) => [
  "$ErrorActionPreference='SilentlyContinue'",
  `$t = Get-ScheduledTask -TaskName '${AUTO_BUILD_TASK}'; if ($t -and $t.State -eq 'Running') { 'TASK' }`,
  `$d = '${String(dir).replace(/'/g, "''").replace(/[\\/]+$/, '')}\\'`,
  `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.ProcessId -ne ${Number(self) || 0} -and -not ($_.ParentProcessId -eq ${Number(self) || 0} -and $_.Name -eq 'powershell.exe') -and (($_.ExecutablePath -and $_.ExecutablePath.StartsWith($d, 'OrdinalIgnoreCase')) -or ($_.CommandLine -and $_.CommandLine.IndexOf($d, [StringComparison]::OrdinalIgnoreCase) -ge 0)) } | ForEach-Object { 'PROC ' + $_.Name }`,
].join('; ');
/** What else is building in or running from the build folder: '' when nothing (or not on Windows). */
async function otherBuildBusy(dir, { run, platform = process.platform, self = process.pid } = {}) {
  if (platform !== 'win32' || !dir) return '';
  let out = '';
  try { out = String(await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', OTHER_BUILD_SCRIPT(dir, self)], {})); } catch { return ''; }
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.includes('TASK')) return `The older "${AUTO_BUILD_TASK}" task is building in the same folder right now. The update waits until it is done.`;
  const names = [...new Set(lines.filter((l) => l.startsWith('PROC ')).map((l) => l.slice(5)))];
  return names.length ? `${names.slice(0, 3).join(', ')} ${names.length > 1 ? 'are' : 'is'} running from your build folder. The update waits until ${names.length > 1 ? 'they close' : 'it closes'}.` : '';
}

/** Waits while the graphics card is busy, looking again every `everyMs`. false when stopped while waiting. */
async function waitUntilFree(busy, { signal, onWait = () => {}, everyMs = 60e3, lock = '' } = {}) {
  for (;;) {
    if (signal?.aborted) return false;
    const why = await busy();
    if (signal?.aborted) return false; // Stop pressed while busy() was still asking: don't sleep a full turn first
    if (!why) { onWait(''); return true; }
    onWait(why);
    if (lock) { try { const now = new Date(); fs.utimesSync(lock, now, now); } catch {} } // a long wait keeps the build lock fresh
    await new Promise((resolve) => {
      const done = () => { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); };
      const t = setTimeout(done, everyMs);
      signal?.addEventListener('abort', done, { once: true });
    });
  }
}

/**
 * Runs get → parts → build, waiting by itself while `busy` says so (before the update and before each step; Studio
 * passes only "another build is using this folder", never ComfyUI or a film run, see installBusy). Returns { ready, buildMs } when the installer is built, { skipped } when it already was, { stopped }, or
 * { failed: stepId, message, log }. Throws (before anything runs) for local changes or a build already running.
 */
const BUSY_FILE = /\b(EPERM|EBUSY|EACCES)\b/;
const BUSY_RETRIES = 3;
async function runUpdate({ dir, run, busy, signal, onStep = () => {}, onWait = () => {}, waitEveryMs = 60e3, alreadyBuilt = false, steps = STEPS, retryMs = 15e3 }) {
  const lock = path.join(dir, LOCK);
  if (isActiveBuildLock(lock)) throw new Error('Studio is already being built. Wait for it to finish.');
  if (await dirtyCheck(dir, run)) throw new Error(`The build folder ${dir} has local changes or commits that are not on GitHub, so it was not updated. Nothing was changed. Commit and push them, or remove them there, then try again.`);
  const wait = () => waitUntilFree(busy, { signal, onWait, everyMs: waitEveryMs, lock: fs.existsSync(lock) ? lock : '' });
  if (!(await wait())) return { stopped: true, log: [] };
  if (alreadyBuilt) return { ready: true, skipped: true, buildMs: 0, log: [] };
  const log = [];
  const started = Date.now();
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now() }));
  try {
    for (const step of steps) {
      if (!(await wait())) return { stopped: true, log };
      const t0 = Date.now();
      onStep({ id: step.id, state: 'running' });
      for (const [cmd, args] of step.cmds) {
        if (signal?.aborted) return { stopped: true, log };
        log.push(`> ${cmd} ${args.join(' ')}`);
        const once = () => run(cmd, args, { cwd: dir, signal, onLine: (line) => { log.push(line); if (log.length > 400) log.shift(); } });
        try {
          // Naveen, 14 Nov 2026: npm ci failed with EPERM on node_modules\ffmpeg-static\ffmpeg.exe, held by the PC's older
          // auto-build working in the same checkout, or the antivirus scanning what it wrote. A file that is only busy is
          // tried again up to three more times (after 15 s, 30 s and 60 s), waiting first for anything that is busy. Not the
          // test step (#203): a failed test that mentions EPERM in its output is a real failure, not a busy file.
          for (let attempt = 0; ; attempt += 1) {
            try { await once(); break; } catch (error) {
              const text = `${error.message || error}\n${log.slice(-20).join('\n')}`;
              if (signal?.aborted || step.id === 'test' || !BUSY_FILE.test(text) || attempt >= BUSY_RETRIES) { if (BUSY_FILE.test(text)) error.busyFile = true; throw error; }
              const ms = retryMs * 2 ** attempt;
              log.push(`A file was busy (${String(error.message || error).slice(0, 120)}). Trying again in ${Math.round(ms / 1000)} s.`);
              await new Promise((resolve) => setTimeout(resolve, ms));
              if (!(await wait())) return { stopped: true, log };
            }
          }
        } catch (error) {
          if (signal?.aborted) return { stopped: true, log };
          log.push(String(error.message || error));
          onStep({ id: step.id, state: 'failed', ms: Date.now() - t0 });
          if (step.id === 'test') {
            const names = failedTests(log);
            return { failed: 'test', failedTests: names, canSkipTests: true, message: `The tests found a problem, so nothing was built or installed. The Studio you have is unchanged.${names.length ? ` Failed: ${names.join('; ')}.` : ''} If you trust the change anyway, press Update without the tests.`, log };
          }
          const why = error.busyFile ? ' A file in the build folder stayed in use by another program. Close anything working in that folder (or wait for it to finish), then press Update now again.' : '';
          return { failed: step.id, message: `"${step.label}" did not work, so the update stopped there. The Studio you have is unchanged.${why}`, log };
        }
        if (signal?.aborted) return { stopped: true, log };
      }
      onStep({ id: step.id, state: 'done', ms: Date.now() - t0 });
    }
    return { ready: true, buildMs: Date.now() - started, log };
  } finally { fs.rmSync(lock, { force: true }); }
}

/** Runs one command for real: output line by line, below-normal priority, killed with its children on Stop. */
function spawnRun(cmd, args, { cwd, signal, onLine = () => {} } = {}) {
  const { spawn, execFile } = require('node:child_process');
  return new Promise((resolve, reject) => {
    const win = process.platform === 'win32';
    const child = spawn(win && cmd === 'npm' ? 'npm.cmd' : cmd, args, { cwd, windowsHide: true, shell: win && cmd === 'npm', env: { ...process.env, DISABLE_TELEMETRY: '1' } });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    let out = '';
    let tail = '';
    const take = (chunk) => { const text = tail + chunk.toString(); const lines = text.split(/\r?\n/); tail = lines.pop(); for (const l of lines) if (l.trim()) onLine(l); out += chunk.toString(); };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const kill = () => { if (win) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {}); else child.kill(); };
    signal?.addEventListener('abort', kill, { once: true });
    child.on('error', (e) => reject(new Error(`${cmd} could not start: ${e.message}`)));
    child.on('close', (code) => {
      signal?.removeEventListener('abort', kill);
      if (tail.trim()) onLine(tail);
      if (code === 0) resolve(out.trim()); else reject(new Error(`${cmd} ${args.join(' ')} exited with code ${code}`));
    });
  });
}

const minutesText = (ms) => (!(ms > 0) ? 'a few minutes' : `about ${Math.max(1, Math.round(ms / 60e3))} minute${Math.round(ms / 60e3) > 1 ? 's' : ''}`);


// Naveen, 14 Nov 2026: "otherwise the old files will pileup". Each build leaves a ~140 MB setup.exe in the release
// folder. After a build, only the newest `keep` installers (and their .blockmap) stay; one older is kept to go back to.
const INSTALLER = /^AnythingO-Studio-(\d+(?:\.\d+)*)-setup\.exe(\.blockmap)?$/i;
const versionParts = (v) => v.split('.').map(Number);
const newerFirst = (a, b) => { const x = versionParts(a); const y = versionParts(b); for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0); return 0; };
/** The installer files to delete from a release folder listing: all but the newest `keep` versions. */
function oldInstallers(names, keep = 2) {
  const versions = [...new Set(names.map((n) => INSTALLER.exec(n)?.[1]).filter(Boolean))].sort(newerFirst);
  const drop = new Set(versions.slice(keep));
  return names.filter((n) => drop.has(INSTALLER.exec(n)?.[1]));
}
/** Deletes old installers from the release folder; returns the names removed. Never throws. */
function pruneInstallers(folder, keep = 2) {
  try {
    const gone = oldInstallers(fs.readdirSync(folder), keep);
    for (const name of gone) fs.rmSync(path.join(folder, name), { force: true });
    return gone;
  } catch { return []; }
}

module.exports = { otherBuildBusy, AUTO_BUILD_TASK, oldInstallers, pruneInstallers, STEPS, INSTALL_STEP, stepsFor, failedTests, LOCK, buildFolder, whatsNew, checkSource, missingTools, comfyJobs, installBusy, waitUntilFree, runUpdate, spawnRun, minutesText };
