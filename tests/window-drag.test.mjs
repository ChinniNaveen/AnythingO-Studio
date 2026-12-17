import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Naveen, 13 Nov 2026: "when i select sound not able to move the window". Full pages (Sound, Films, 3D Studio, Make,
// Editor) start below the top bar, so the bar must stay draggable while one is open.
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ sel: sel.trim(), body }));

test('an open page does not turn off dragging the window by its top bar', () => {
  const offenders = rules.filter((r) => /app-region:\s*no-drag/.test(r.body) && r.sel.split(',').some((s) => /\.app\.page-open\s*>\s*header\s*$/.test(s.trim())));
  assert.deepEqual(offenders.map((r) => r.sel), []);
});

test('full pages start below the top bar, so it stays reachable', () => {
  assert.match(css, /\.app > \.movie-page \{ top: var\(--flows-header/);
  assert.match(css, /\.app > \.scene-studio\.ss2 \{ top: var\(--flows-header/);
});

test('popups still stop the bar dragging, so their buttons click', () => {
  assert.ok(rules.some((r) => /app-region:\s*no-drag/.test(r.body) && /\.app\.popup-open\s*>\s*header/.test(r.sel)));
  assert.ok(rules.some((r) => /app-region:\s*no-drag/.test(r.body) && /\.app\.tool-open/.test(r.sel)));
});
