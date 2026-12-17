// Studio ships unpacked (#119). The Claude desktop app is an Electron app too: when it touches a path through Studio's
// app.asar it keeps the archive open until it quits, and then no installer can replace Studio. A plain resources\app
// folder has nothing another app can hold open. The real check is the Windows "Install while open" workflow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('the installed app is a plain folder, not an asar archive another app can hold open', () => {
  assert.equal(pkg.build.asar, false);
  assert.equal(pkg.build.asarUnpack, undefined, 'nothing is packed, so nothing needs unpacking');
});

test('the Python scripts Blender runs are still shipped', () => {
  assert.ok(pkg.build.files.includes('electron/**'));
});
