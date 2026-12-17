import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const layer = (name) => Number(new RegExp(`(?:^|\\n)\\.${name} \\{[^}]*z-index: (\\d+)`).exec(css)?.[1]);

test('every tool on the top bar closes the others first', () => {
  const bar = app.slice(app.indexOf('className="app-shell-header"'), app.indexOf('</header>', app.indexOf('className="app-shell-header"')));
  for (const open of ['setShowPlugins(true)', 'setShowTemplates(true)', 'setShowHelp(true)', 'setShowAbout(true)']) {
    assert.match(bar, new RegExp(`openTool\\(\\(\\) => (?:\\{[^}]*)?${open.replace(/[()]/g, '\\$&')}`), open);
  }
  for (const close of ['setShowPlugins', 'setShowTemplates', 'setShowSchedules', 'setShowHelp', 'setShowAbout']) {
    assert.match(app.slice(app.indexOf('const closeTools'), app.indexOf('const openTool')), new RegExp(`${close}\\(false\\)`), close);
  }
  assert.match(app.slice(app.indexOf('className="workflow-controls"')), /openTool\(\(\) => setShowSchedules\(true\)\)/, 'Schedule stays reachable from Steps > More');
  assert.match(app.slice(app.indexOf('const openTab'), app.indexOf('const openTab') + 60), /closeTools\(\)/, 'changing tab closes them too');
});

test('tool windows are never drawn behind the pages', () => {
  const page = layer('movie-page');
  assert.ok(page > 0, 'the page layer was found');
  for (const tool of ['gallery-backdrop', 'scene-studio', 'help-page', 'plugins-page', 'film-dialog-backdrop']) assert.ok(layer(tool) > page, `${tool} (${layer(tool)}) is above the pages (${page})`);
  assert.ok(layer('gallery-backdrop') > layer('plugins-page'), 'a window opened from Plugins is in front of it');
});
