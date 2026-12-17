import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RENDER_STYLE,
  RENDER_STYLE_PLAN_VALUES,
  RENDER_STYLE_PRESETS,
  resolveRenderStyle,
} from '../src/studio-art-styles.mjs';

test('3D visual style presets expose 8 frozen options and 7 non-default plan values', () => {
  assert.equal(DEFAULT_RENDER_STYLE, '');
  assert.equal(RENDER_STYLE_PRESETS.length, 8);
  assert.equal(RENDER_STYLE_PLAN_VALUES.length, 7);
  assert.deepEqual(
    RENDER_STYLE_PLAN_VALUES,
    ['claymation', 'puffy', 'diorama', 'cel', 'glass', 'ps1', 'noir-sculpt'],
  );
  for (const preset of RENDER_STYLE_PRESETS) {
    assert.ok(preset.label);
    assert.ok(preset.selectLabel);
    assert.ok(preset.subtitle);
    assert.match(preset.swatch, /gradient\(/);
    assert.ok(preset.contactShadow > 0 && preset.contactShadow <= 1);
  }
});

test('resolveRenderStyle returns matching recipe flags and falls back to Studio Standard', () => {
  assert.equal(resolveRenderStyle().keyName, 'default');
  assert.equal(resolveRenderStyle('unknown-style').keyName, 'default');

  const clay = resolveRenderStyle('claymation');
  assert.equal(clay.roughness, 0.94);
  assert.equal(clay.metalness, 0);
  assert.equal(clay.tintStrength, 0.14);

  const puffy = resolveRenderStyle('puffy');
  assert.equal(puffy.clearcoat, 0.35);
  assert.equal(puffy.sheen, 0.65);

  const cel = resolveRenderStyle('cel');
  assert.equal(cel.toon, true);
  assert.equal(cel.toonSteps, 3);

  const glass = resolveRenderStyle('glass');
  assert.equal(glass.transparent, true);
  assert.equal(glass.opacity, 0.86);

  const ps1 = resolveRenderStyle('ps1');
  assert.equal(ps1.flatShading, true);
  assert.equal(ps1.pixelScale, 0.45);

  const noir = resolveRenderStyle('noir-sculpt');
  assert.equal(noir.monochrome, true);
  assert.equal(noir.rimBoost, 1.8);
});
