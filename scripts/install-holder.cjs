// Test helper for scripts/check-install-while-open.ps1 (#119). Run it with Electron: it acts like the Claude desktop app
// next to an installed Studio. It reads through Studio's install folder the way an Electron app's folder listing does
// (Electron opens an app.asar it touches as an archive and keeps it open), then stays running until it is stopped.
const fs = require('node:fs');
const path = require('node:path');

const folder = process.argv[process.argv.length - 2];
const ready = process.argv[process.argv.length - 1];
const resources = path.join(folder, 'resources');
const seen = [];
const walk = (dir, depth) => {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    let info;
    try { info = fs.statSync(full); } catch { continue; }
    seen.push(name);
    if (info.isDirectory() && depth < 2) { try { walk(full, depth + 1); } catch { /* not readable */ } }
  }
};
walk(resources, 0);
for (const file of [path.join(resources, 'app.asar', 'package.json'), path.join(resources, 'app', 'package.json')]) {
  try { fs.readFileSync(file); seen.push(file); } catch { /* this build has the other layout */ }
}
fs.writeFileSync(ready, `holding ${seen.length} entries, electron ${process.versions.electron || 'none'}\n`);
setInterval(() => {}, 1000);
