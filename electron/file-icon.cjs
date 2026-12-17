// Windows: makes saved .flow, .anythingo and .films files show the Flows logo and open in Flows on double-click, for this user only (HKCU).
// The unpacked build has no installer to do this, so the app does it itself when it starts, and only changes keys
// that are missing or point somewhere else (such as an older copy of Flows).
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

/** The registry values .flow files need for this Flows.exe. */
function flowFileKeys(exe, exists = fs.existsSync) {
  const ico = path.join(path.dirname(exe), 'Flows.ico');
  const icon = exists(ico) ? ico : `${exe},0`;
  return [
    ['HKCU\\Software\\Classes\\.flow', 'Flows.Workflow'],
    ['HKCU\\Software\\Classes\\Flows.Workflow', 'AnythingO Studio workflow'],
    ['HKCU\\Software\\Classes\\Flows.Workflow\\DefaultIcon', icon],
    [`HKCU\\Software\\Classes\\Applications\\${path.basename(exe)}\\DefaultIcon`, icon],
    [`HKCU\\Software\\Classes\\Applications\\${path.basename(exe)}\\shell\\open\\command`, `"${exe}" "%1"`],
    ['HKCU\\Software\\Classes\\Flows.Workflow\\shell\\open\\command', `"${exe}" "%1"`],
    // Projects (.anythingo) and films (.films) open in AnythingO Studio too.
    ...[['.anythingo', 'AnythingO.Project', 'AnythingO Studio project'], ['.films', 'AnythingO.Film', 'AnythingO Studio film'], ['.scene', 'AnythingO.Scene', 'AnythingO Scene']].flatMap(([ext, id, label]) => [
      [`HKCU\\Software\\Classes\\${ext}`, id],
      [`HKCU\\Software\\Classes\\${id}`, label],
      [`HKCU\\Software\\Classes\\${id}\\DefaultIcon`, icon],
      [`HKCU\\Software\\Classes\\${id}\\shell\\open\\command`, `"${exe}" "%1"`],
    ]),
  ];
}

const run = (file, args) => new Promise((resolve) => execFile(file, args, { windowsHide: true, timeout: 10000 }, (error, stdout) => resolve(error ? null : String(stdout))));

async function registerFlowFiles(exe, { platform = process.platform, exec = run } = {}) {
  if (platform !== 'win32') return false;
  let changed = false;
  for (const [key, value] of flowFileKeys(exe)) {
    const now = await exec('reg', ['query', key, '/ve']);
    if (now && now.includes(value)) continue;
    await exec('reg', ['add', key, '/ve', '/d', value, '/f']);
    changed = true;
  }
  if (changed) await exec(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'ie4uinit.exe'), ['-show']); // Refresh Explorer's icons.
  return changed;
}

module.exports = { flowFileKeys, registerFlowFiles };
