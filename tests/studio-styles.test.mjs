// Five selectable Studio visual styles (0.6.244): Oil & Paint (default), Classic, Anime, Pencil, Sunset.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { STUDIO_STYLES, DEFAULT_STUDIO_STYLE, STYLE_STORAGE_KEY, normalizeStudioStyle, readStudioStyle, writeStudioStyle } from '../src/studio-styles.mjs';

test('STUDIO_STYLES defines all five styles with painterly as default', () => {
  assert.equal(STUDIO_STYLES.length, 5);
  assert.deepEqual(STUDIO_STYLES.map((s) => s.id), ['painterly', 'classic', 'anime', 'pencil', 'sunset']);
  assert.equal(DEFAULT_STUDIO_STYLE, 'painterly');
  for (const style of STUDIO_STYLES) {
    assert.ok(style.label && style.label.length >= 4, `${style.id} has a clear label`);
    assert.ok(style.note && style.note.length >= 8, `${style.id} has a plain-language note`);
    assert.ok(Array.isArray(style.swatches) && style.swatches.length === 3, `${style.id} has 3 preview swatches`);
  }
});

test('normalizeStudioStyle, readStudioStyle, and writeStudioStyle handle valid, missing, and invalid values safely', () => {
  assert.equal(normalizeStudioStyle('anime'), 'anime');
  assert.equal(normalizeStudioStyle('pencil'), 'pencil');
  assert.equal(normalizeStudioStyle('classic'), 'classic');
  assert.equal(normalizeStudioStyle('sunset'), 'sunset');
  assert.equal(normalizeStudioStyle('painterly'), 'painterly');
  assert.equal(normalizeStudioStyle('unknown'), DEFAULT_STUDIO_STYLE);
  assert.equal(normalizeStudioStyle(null), DEFAULT_STUDIO_STYLE);
  assert.equal(normalizeStudioStyle(''), DEFAULT_STUDIO_STYLE);

  const mem = new Map();
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  assert.equal(readStudioStyle(store), DEFAULT_STUDIO_STYLE);
  writeStudioStyle(store, 'pencil');
  assert.equal(mem.get(STYLE_STORAGE_KEY), 'pencil');
  assert.equal(readStudioStyle(store), 'pencil');
  writeStudioStyle(store, 'bogus');
  assert.equal(mem.get(STYLE_STORAGE_KEY), DEFAULT_STUDIO_STYLE);
  // Broken storage (private mode / quota error) must never throw.
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };
  assert.equal(readStudioStyle(broken), DEFAULT_STUDIO_STYLE);
  assert.doesNotThrow(() => writeStudioStyle(broken, 'anime'));
});

test('studio-theme.css styles all five themes across all major Studio pages in dark and light modes', async () => {
  const css = await readFile(new URL('../src/studio-theme.css', import.meta.url), 'utf8');
  for (const styleAttr of [
    '[data-style="painterly"]',
    '[data-style="anime"]',
    '[data-style="pencil"]',
    '[data-style="sunset"]',
  ]) {
    assert.ok(css.includes(styleAttr), `studio-theme.css styles ${styleAttr}`);
    assert.ok(css.includes(`.app.film-ui.light${styleAttr}`), `studio-theme.css styles light mode for ${styleAttr}`);
  }
  for (const fontFile of ['PlayfairDisplay.ttf', 'Poppins-ExtraBold.ttf', 'PermanentMarker-Regular.ttf', 'SpecialElite-Regular.ttf']) {
    assert.ok(css.includes(fontFile), `studio-theme.css references bundled font ${fontFile}`);
  }
  for (const surface of [
    '.gallery', '.help-page', '.plugins-page', '.brain-page',
    '.chat-panel', '.scene-studio', '.panel-crashed-card',
    '.save-settings-menu', '.style-options', '.update-card',
  ]) {
    assert.ok(css.includes(surface), `studio-theme.css covers ${surface}`);
  }
});
