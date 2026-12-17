// Naveen, 13 Nov 2026: "i am not seeing it". A new build was in the update folder, but About only looked when
// "Check for updates" was pressed, and the check at start was skipped whenever the plugin list failed to load.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const about = await readFile(new URL('../src/AboutPage.jsx', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('opening About looks for an update by itself', () => {
  assert.match(about, /useEffect\(\(\) => \{ if \(desktop\?\.appUpgradeCheck\) checkUpdate\(\); \}, \[desktop\]\)/);
});

test('the update check at start runs even when the plugin list fails to load', () => {
  const line = app.split('\n').find((l) => l.includes('pluginCatalog?.()') && l.includes('appUpgradeCheck'));
  assert.ok(line, 'the start-up effect checks for updates');
  const catalogFailure = line.indexOf('.catch(() => {})');
  assert.ok(catalogFailure > -1 && catalogFailure < line.indexOf('appUpgradeCheck'), 'a failed plugin list is caught before the update check');
});
