// Unified Studio visual theme (0.6.243): single neutral-obsidian + warm-gold token layer across all workspaces
// in both Dark and Light modes, imported after base styles.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('main.jsx imports studio-theme.css after base styles.css', async () => {
  const main = await readFile(new URL('../src/main.jsx', import.meta.url), 'utf8');
  const baseIdx = main.indexOf("import './styles.css'");
  const themeIdx = main.indexOf("import './studio-theme.css'");
  assert.ok(baseIdx >= 0, 'main.jsx imports styles.css');
  assert.ok(themeIdx > baseIdx, 'main.jsx imports studio-theme.css after styles.css');
});

test('studio-theme.css unifies all four workspace token groups in dark and light modes with focus rings', async () => {
  const css = await readFile(new URL('../src/studio-theme.css', import.meta.url), 'utf8');
  for (const token of ['--fu-bg:', '--fd-bg:', '--ss-bg:', '--ch-bg:', '--st-bg:', '--st-gold:']) {
    assert.ok(css.includes(token), `studio-theme.css defines ${token}`);
  }
  assert.match(css, /\.app\.light/, 'studio-theme.css styles light mode');
  assert.match(css, /:focus-visible/, 'studio-theme.css includes keyboard focus rings');
});
