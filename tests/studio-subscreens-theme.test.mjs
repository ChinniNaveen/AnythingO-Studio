// Theme completeness across all Make sub-forms and all 18 Studio sub-screens (0.6.245).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const CSS_URL = new URL('../src/studio-theme.css', import.meta.url);
const ART_STYLES = ['painterly', 'anime', 'pencil', 'sunset'];

test('studio-theme.css preserves --st-bg: #0b0c10 on .app.film-ui and never uses background shorthand on <select>', async () => {
  const css = await readFile(CSS_URL, 'utf8');
  assert.match(css, /\.app\.film-ui\s*\{[^}]*--st-bg:\s*#0b0c10\s*;/, 'preserves --st-bg: #0b0c10 on .app.film-ui');

  // Inspect every CSS rule whose selector list includes a <select> element to make sure it never resets the chevron via `background:`.
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  const badSelectRules = [];
  for (const match of stripped.matchAll(ruleRe)) {
    const selector = match[1].trim();
    const body = match[2];
    if (/\bselect\b/.test(selector) && /(?:^|;)\s*background\s*:/.test(body)) {
      badSelectRules.push(selector);
    }
  }
  assert.deepEqual(badSelectRules, [], `avoid background shorthand on <select> rules: ${badSelectRules.join(', ')}`);
});

test('studio-theme.css themes Make forms, recent list, child tokens, primary buttons, and all 18 sub-screens across all 4 artistic styles (dark & light)', async () => {
  const css = await readFile(CSS_URL, 'utf8');

  for (const style of ART_STYLES) {
    const dark = `.app.film-ui[data-style="${style}"]`;
    const light = `.app.film-ui.light[data-style="${style}"]`;
    assert.ok(css.includes(`${dark} .film-dark`), `${style} dark sets artistic tokens on .film-dark`);
    assert.ok(css.includes(`${light} .film-dark`), `${style} light sets artistic tokens on .film-dark`);
    assert.ok(css.includes(`${dark} .chat-panel`), `${style} dark sets artistic tokens on .chat-panel`);
    assert.ok(css.includes(`${light} .chat-panel`), `${style} light sets artistic tokens on .chat-panel`);
    assert.ok(css.includes(`${dark} .about-page .about-card`), `${style} dark themes .about-card`);
    assert.ok(css.includes(`${light} .about-page .about-card`), `${style} light themes .about-card`);
    assert.ok(css.includes(`.app.film-ui.film-ui[data-style="${style}"] button.primary.primary:not(:disabled)`), `${style} dark overrides high-specificity enabled primary buttons`);
    assert.ok(css.includes(`.app.film-ui.film-ui.light[data-style="${style}"] button.primary.primary:not(:disabled)`), `${style} light overrides high-specificity enabled primary buttons`);
    assert.ok(css.includes(`.scene-studio.ss2 button.primary`), `overrides 3D Studio primary buttons`);
  }

  for (const requiredSelector of [
    '.simple-view.simple-run',
    '.simple-run .simple-card',
    '.simple-run .simple-make',
    '.start-recent-list ul',
    '.app-upgrade',
    'main .react-flow',
    'aside.panel',
    '.step',
    '.react-flow__controls button',
    '.board-main',
    '.shot-tile',
    '.story-hero',
    '.video-maker',
    '.song-step',
    '.film-dark .movie-card',
    '.film-dark .movie-actions button.primary:disabled',
    'header .save-settings-menu button.style-chip',
    '.brain-page .brain-list',
    '.cut-inspector',
    '.cut-timeline-box',
    '.plugin-cards .plugin-row',
    '.plugin-detail',
    '.model-card',
    '.brain-popup .brain-card',
    '.template-gallery .template-card',
    '.schedule-form',
    '.first-run-jobs',
    '.welcome-steps',
    '.help-content',
    '.media-zoom-header',
    '.panel-crashed-page',
    '.update-title h3',
  ]) {
    assert.ok(css.includes(requiredSelector), `studio-theme.css covers ${requiredSelector}`);
  }

  // Ensure display-font rules target .update-title h3 rather than bare .update-title (which breaks .update-chip pills).
  assert.doesNotMatch(css, /\.update-title\s*[,{]/, 'display font targets .update-title h3, not bare .update-title');
});
