// A copy of Studio run from the code (npm start, or electron .) runs node_modules' electron.exe, which Task Manager lists as
// "Electron" with Electron's icon. This writes our name and icon into that exe, the same way the installer does for
// AnythingO Studio.exe, using the rcedit that electron-builder already downloaded. Windows only. It never fails the
// command it runs before: with no rcedit yet (no installer built on this PC) or the exe in use, it says so and goes on.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);

export const DEV_NAME = 'AnythingO Studio';

/** Where electron-builder keeps its downloads, as it decides it. */
export function builderCache(env = process.env) {
  if (env.ELECTRON_BUILDER_CACHE) return env.ELECTRON_BUILDER_CACHE;
  return join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'electron-builder', 'Cache');
}

/** The newest rcedit-x64.exe under the cache's winCodeSign folders, or ''. */
export function findRcedit(cache, fs = { existsSync, readdirSync, statSync }) {
  const base = join(cache, 'winCodeSign');
  if (!fs.existsSync(base)) return '';
  const found = [];
  for (const name of fs.readdirSync(base)) {
    const file = join(base, name, 'rcedit-x64.exe');
    if (fs.existsSync(file)) found.push({ file, at: fs.statSync(file).mtimeMs });
  }
  found.sort((a, b) => b.at - a.at);
  return found[0]?.file || '';
}

/** The rcedit arguments for the exe. */
export function rceditArgs(exe, icon, version) {
  return [exe, '--set-icon', icon, '--set-version-string', 'FileDescription', DEV_NAME, '--set-version-string', 'ProductName', DEV_NAME, '--set-product-version', version];
}

const main = () => {
  if (process.platform !== 'win32') return;
  const root = resolve(dirname(here), '..');
  let exe;
  try { exe = createRequire(join(root, 'package.json'))('electron'); } catch { return; }
  if (!exe || !existsSync(exe)) return;
  const icon = join(root, 'build', 'icon.ico');
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  // Done once per electron.exe: a new one comes with each Electron update, and the mark says which exe was named.
  const mark = join(dirname(exe), '.anythingo-named');
  const stamp = `${statSync(exe).size}`;
  if (existsSync(mark) && readFileSync(mark, 'utf8') === stamp) return;
  const rcedit = findRcedit(builderCache());
  if (!rcedit) { console.log('Task Manager will show this copy as Electron until an installer has been built once on this PC (npm run dist:installer).'); return; }
  try {
    execFileSync(rcedit, rceditArgs(exe, icon, version), { stdio: 'ignore' });
    writeFileSync(mark, `${statSync(exe).size}`);
    console.log(`Named ${exe} "${DEV_NAME}" for Task Manager.`);
  } catch (error) {
    console.log(`Could not name electron.exe for Task Manager (${String(error?.message || error).split('\n')[0]}). Studio still starts.`);
  }
};

if (process.argv[1] && resolve(process.argv[1]) === here) main();
