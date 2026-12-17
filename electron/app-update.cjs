// Upgrades to Flows itself. The signed plugin list names the newest version, its address and its checksum, so a changed
// list or a changed download is refused. Nothing runs until the person presses the button.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { once } = require('node:events');

const parts = (version) => String(version).split('.').map((n) => Number.parseInt(n, 10) || 0);
function isNewer(next, current) {
  const a = parts(next); const b = parts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); }
  return false;
}

/** Where the installer is: one address (url), or pieces downloaded in order (parts), for hosts with a file size limit. */
function upgradeUrls(app) {
  const urls = Array.isArray(app?.parts) && app.parts.length ? app.parts : [app?.url];
  if (urls.length > 40) return null;
  try { return urls.every((u) => new URL(u).protocol === 'https:') ? urls.map(String) : null; } catch { return null; }
}

/** What's on offer, or null. Anything odd about the entry means no offer. */
function availableUpgrade(catalog, current) {
  const app = catalog?.app;
  if (!app || !/^\d+\.\d+\.\d+$/.test(String(app.version)) || !isNewer(app.version, current)) return null;
  const urls = upgradeUrls(app);
  if (!urls) return null;
  if (!/^[a-f0-9]{64}$/.test(String(app.sha256)) || !(Number(app.bytes) > 0)) return null;
  return { version: app.version, url: urls[0], urls, sha256: app.sha256, bytes: Number(app.bytes), notes: String(app.notes || '').slice(0, 2000) };
}

/** Downloads the installer (all its pieces, in order) and checks it. A bad download is removed and never run. */
async function downloadUpgrade(upgrade, directory, { fetcher = fetch, signal, onBytes = () => {} } = {}) {
  fs.mkdirSync(directory, { recursive: true });
  const target = path.join(directory, `AnythingO-Studio-${upgrade.version}-setup.exe`);
  const part = `${target}.part`;
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(part);
  const closed = new Promise((resolve, reject) => { out.once('close', resolve); out.once('error', reject); });
  let done = 0;
  try {
    for (const url of upgrade.urls || [upgrade.url]) {
      signal?.throwIfAborted();
      const res = await fetcher(url, { signal, redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error('The upgrade could not be downloaded. Try again later.');
      for await (const chunk of Readable.fromWeb(res.body)) {
        signal?.throwIfAborted();
        done += chunk.length;
        if (done > upgrade.bytes) throw new Error('The upgrade is larger than it should be.');
        hash.update(chunk); onBytes(done, upgrade.bytes);
        if (!out.write(chunk)) await once(out, 'drain', { signal });
      }
    }
    out.end(); await closed;
    if (done !== upgrade.bytes || hash.digest('hex') !== upgrade.sha256) throw new Error('The upgrade did not pass its safety check, so it was not installed.');
    fs.renameSync(part, target);
    return target;
  } catch (error) { out.destroy(); await closed.catch(() => {}); fs.rmSync(part, { force: true }); throw error; }
}


// Updates from a folder (13 Nov 2026, #122): the person's own build folder, or a shared folder, holds the installer and
// the latest.yml that electron-builder writes next to it. The installer's sha512 and size from latest.yml are checked
// before anything runs, so a folder without latest.yml offers nothing.

/** The few fields of electron-builder's latest.yml that matter here. */
function parseLatestYml(text) {
  const top = (key) => (String(text).match(new RegExp(`^${key}:\\s*['"]?([^'"\\r\\n]+?)['"]?\\s*$`, 'm')) || [])[1] || '';
  const size = (String(text).match(/^\s+size:\s*(\d+)\s*$/m) || [])[1];
  return { version: top('version'), path: top('path'), sha512: top('sha512'), bytes: size ? Number(size) : 0 };
}

/** What the folder offers that is newer than `current`, or null. Anything odd means no offer. Async, so a slow or
 *  unplugged network folder never freezes the window. */
async function folderUpgrade(folder, current, { fsys = fs } = {}) {
  if (!folder) return null;
  let yml;
  try { yml = parseLatestYml(await fsys.promises.readFile(path.join(folder, 'latest.yml'), 'utf8')); } catch { return null; }
  if (!/^\d+\.\d+\.\d+$/.test(yml.version) || !isNewer(yml.version, current)) return null;
  if (!yml.path || yml.path !== path.basename(yml.path) || !yml.path.toLowerCase().endsWith('.exe')) return null;
  if (!/^[A-Za-z0-9+/]{86}==$/.test(yml.sha512)) return null;
  const file = path.join(folder, yml.path);
  let stat;
  try { stat = await fsys.promises.stat(file); } catch { return null; }
  return { version: yml.version, file, sha512: yml.sha512, bytes: yml.bytes || stat.size, notes: '', folder: true };
}

/** Checks a folder installer against its latest.yml before it runs. A mismatch is refused. */
async function checkFolderInstaller(upgrade, { fsys = fs } = {}) {
  const refuse = () => { throw new Error('The update in the folder did not pass its safety check, so it was not installed.'); };
  if (!upgrade.sha512) refuse();
  const stat = await fsys.promises.stat(upgrade.file);
  if (upgrade.bytes && stat.size !== upgrade.bytes) refuse();
  const hash = crypto.createHash('sha512');
  for await (const chunk of fsys.createReadStream(upgrade.file)) hash.update(chunk);
  if (hash.digest('base64') !== upgrade.sha512) refuse();
  const head = Buffer.alloc(2);
  const fd = fsys.openSync(upgrade.file, 'r');
  try { fsys.readSync(fd, head, 0, 2, 0); } finally { fsys.closeSync(fd); }
  if (head.toString('latin1') !== 'MZ') throw new Error('The file in the update folder is not an installer.');
  return upgrade.file;
}

/** Starts the checked installer on its own and closes Studio; the installer opens the new version (--force-run). */
function runInstaller(file, execPath, { spawn = require('node:child_process').spawn, quit = () => {} } = {}) {
  const child = spawn(file, installerArgs(execPath), { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  quit();
  return child.pid;
}

/**
 * Quits for an install, and if Studio is still running with no window after waitMs (17 Nov 2026: after an update
 * restart 0.6.174 stayed as three processes with no window, holding the single-instance lock, so the new copy could not
 * open), ends it. A window still open (a "save your work?" question) is never cut off.
 */
function quitForInstall(app, windows, { waitMs = 15000, setTimer = setTimeout, beforeExit = () => {} } = {}) {
  app.quit();
  const timer = setTimer(() => { if (!windows().length) { try { beforeExit(); } catch {} app.exit(0); } }, waitMs);
  timer?.unref?.();
  return timer;
}

/** The newer of the plugin-list offer and the folder offer. */
function pickUpgrade(...offers) {
  return offers.filter(Boolean).reduce((best, next) => (!best || isNewer(next.version, best.version) ? next : best), null);
}

/** Installer switches: a per-user copy stays per-user and needs no admin; an all-users copy (Program Files) keeps its mode. */
function installerArgs(execPath, programFiles = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
  const exe = String(execPath || '').toLowerCase();
  const allUsers = programFiles.filter(Boolean).some((dir) => exe.startsWith(`${String(dir).toLowerCase().replace(/[\\/]+$/, '')}\\`));
  return allUsers ? ['/S', '/allusers', '--updated', '--force-run'] : ['/S', '/currentuser', '--updated', '--force-run'];
}

module.exports = { quitForInstall, availableUpgrade, downloadUpgrade, isNewer, upgradeUrls, parseLatestYml, folderUpgrade, checkFolderInstaller, pickUpgrade, installerArgs, runInstaller };
