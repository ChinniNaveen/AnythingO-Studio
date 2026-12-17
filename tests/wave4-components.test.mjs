// Standalone verification suite for Wave 4 React components (Tracks 4A, 4B, 4C):
// verifies clean JSX compilation via esbuild, expected exports, plain-words compliance,
// Studio theme token usage, and absence of forbidden inline patterns (e.g. `background:` shorthand on <select>).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build, transform } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const FORBIDDEN_WORDS = /Like the Rain|Last Light|Dance Relay|Old Faithful|Two Windows|BLACKOUT|Naveen|RTX 4070|\b4070\b|D:\\\\AI-|F:\\\\Projects/;

const COMPONENTS = [
  {
    file: 'src/AnimaticPlayerModal.jsx',
    requiredImports: ['./animatic.mjs'],
    requiredMarkers: ['Export review reel', 'Import client review', 'Apply feedback', 'Ken Burns'],
  },
  {
    file: 'src/BrandKitModal.jsx',
    requiredImports: ['./brand-kit.mjs'],
    requiredMarkers: ['Apply to current cut', 'Heading font', 'Body font', 'Caption style'],
  },
  {
    file: 'src/MotionPresetModal.jsx',
    requiredImports: ['./motion-presets.mjs'],
    requiredMarkers: ['Add to timeline', '16:9', '9:16', 'seek'],
  },
  {
    file: 'src/ContinuityMatrixPanel.jsx',
    requiredImports: ['./continuity-matrix.mjs'],
    requiredMarkers: ['Run continuity check', 'Generate variant sheet', 'Send to re-make list', 'toneLock'],
  },
];

test('all 4 Wave 4 JSX components compile cleanly with esbuild and export a default component', async () => {
  for (const spec of COMPONENTS) {
    const absPath = join(root, spec.file);
    const source = await readFile(absPath, 'utf8');

    const result = await transform(source, {
      loader: 'jsx',
      jsx: 'automatic',
      format: 'esm',
      target: 'es2022',
      sourcefile: spec.file,
    });

    assert.equal(result.warnings.length, 0, `${spec.file} produced esbuild warnings: ${JSON.stringify(result.warnings)}`);
    assert.match(result.code, /(?:export\s+default\s+|\bas\s+default\b)/, `${spec.file} must export a default React component`);

    // Verify all relative module imports resolve and bundle cleanly (no broken paths or missing named exports).
    const bundled = await build({
      entryPoints: [absPath],
      bundle: true,
      write: false,
      format: 'esm',
      jsx: 'automatic',
      external: ['react', 'react/jsx-runtime'],
      logLevel: 'silent',
    });
    assert.equal(bundled.errors.length, 0, `${spec.file} bundle errors: ${JSON.stringify(bundled.errors)}`);
    assert.equal(bundled.warnings.length, 0, `${spec.file} bundle warnings: ${JSON.stringify(bundled.warnings)}`);
    assert.match(bundled.outputFiles[0].text, /(?:export\s+default\s+|\bas\s+default\b)/, `${spec.file} bundle must expose default export`);

    // Verify every <LineIcon name="..." /> referenced in the component exists in src/LineIcon.jsx.
    const iconSource = await readFile(join(root, 'src/LineIcon.jsx'), 'utf8');
    const usedIcons = [...source.matchAll(/<LineIcon\s+name=['"]([A-Za-z0-9_]+)['"]/g)].map((m) => m[1]);
    for (const iconName of usedIcons) {
      assert.match(iconSource, new RegExp(`\\b${iconName}\\s*:`), `${spec.file} uses unknown LineIcon "${iconName}"`);
    }

    // Verify no React hook is called after an early `if (!open) return null;` guard.
    const earlyReturnIdx = source.indexOf('if (!open) return null;');
    if (earlyReturnIdx >= 0) {
      const afterEarlyReturn = source.slice(earlyReturnIdx);
      assert.doesNotMatch(
        afterEarlyReturn,
        /\buse(State|Effect|Memo|Ref|Callback|LayoutEffect)\s*\(/,
        `${spec.file} calls a React hook after "if (!open) return null;"`,
      );
    }

    for (const imp of spec.requiredImports) {
      assert.ok(source.includes(imp), `${spec.file} must import ${imp}`);
    }
    for (const marker of spec.requiredMarkers) {
      assert.ok(source.includes(marker), `${spec.file} missing expected UI marker "${marker}"`);
    }
  }
});

test('Wave 4 JSX components respect Studio plain-words, theme tokens, and safe inline style rules', async () => {
  for (const spec of COMPONENTS) {
    const absPath = join(root, spec.file);
    const source = await readFile(absPath, 'utf8');

    // 1. Plain-words check (non-comment lines)
    const shown = source
      .split(/\r?\n/)
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
      .join('\n');
    assert.doesNotMatch(shown, FORBIDDEN_WORDS, `${spec.file} contains forbidden personal/film/PC words`);

    // 2. Uses Studio theme CSS tokens so all 5 themes x Dark/Light work cleanly
    assert.match(source, /var\(--st-|var\(--bg|var\(--panel|var\(--accent/, `${spec.file} must use Studio theme CSS variables`);

    // 3. Never inlines `background:` shorthand on any <select> element (breaks Studio dropdown arrow styling)
    const selectTags = source.match(/<select\b[\s\S]*?>/g) || [];
    for (const tag of selectTags) {
      assert.doesNotMatch(
        tag,
        /\bbackground\s*:/,
        `${spec.file} must NEVER inline background shorthand on <select>: ${tag.slice(0, 140)}`,
      );
    }

    // 4. Security hygiene: no dangerouslySetInnerHTML, eval, or external network URLs
    assert.doesNotMatch(source, /dangerouslySetInnerHTML/, `${spec.file} must not use dangerouslySetInnerHTML`);
    assert.doesNotMatch(source, /\beval\s*\(/, `${spec.file} must not call eval()`);
    assert.doesNotMatch(source, /https?:\/\//i, `${spec.file} must not embed external HTTP(S) URLs`);
  }
});
