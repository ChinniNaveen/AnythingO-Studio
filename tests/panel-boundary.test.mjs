// Per-workspace ErrorBoundaries: a crash in one tab (3D Studio, Editor, Sound, Plugins, Chat...) stays inside that
// workspace instead of taking down the whole Studio window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { crashDetails, panelCrashCopy } from '../src/panel-boundary.mjs';

const WORKSPACES = [
  'PluginsPanel',
  'MovieEditor',
  'SceneStudio',
  'PictureEditor',
  'StudioPage',
  'HelpPage',
  'BrainWindow',
  'FirstRun',
  'AboutPage',
  'Welcome',
  'SchedulePanel',
  'TemplateGallery',
  'ChatPanel',
];

test('crashDetails keeps bug-report text short (at most 6 lines) and handles plain strings or null', () => {
  const long = new Error('boom');
  long.stack = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n');
  assert.equal(crashDetails(long).split('\n').length, 6);
  assert.equal(crashDetails('plain problem'), 'plain problem');
  assert.equal(crashDetails(null), 'Unknown error');
});

test('panelCrashCopy returns plain user-facing words naming the workspace', () => {
  const copy = panelCrashCopy('3D Studio');
  assert.equal(copy.heading, '3D Studio ran into a problem');
  assert.match(copy.body, /saved files are safe/i);
  assert.match(copy.body, /rest of Studio/i);
  assert.equal(panelCrashCopy('').heading, 'This panel ran into a problem');
});

test('PanelBoundary supports crash capture, hidden-tab suppression, retry remount, close, and folded details', async () => {
  const src = await readFile(new URL('../src/PanelBoundary.jsx', import.meta.url), 'utf8');
  assert.match(src, /static getDerivedStateFromError\(/);
  assert.match(src, /componentDidCatch\(/);
  assert.match(src, /visible === false/);
  assert.match(src, /Try again/);
  assert.match(src, /<details>/);
  assert.match(src, /role="alert"/);
});

test('App.jsx wraps every lazy workspace inside PanelBoundary', async () => {
  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /import PanelBoundary from '\.\/PanelBoundary\.jsx'/);
  for (const name of WORKSPACES) {
    const idx = app.indexOf(`<${name}`);
    assert.ok(idx > -1, `App.jsx renders <${name}`);
    const before = app.slice(Math.max(0, idx - 260), idx);
    assert.match(before, /<PanelBoundary\b/, `<${name} is wrapped in PanelBoundary`);
  }
});
