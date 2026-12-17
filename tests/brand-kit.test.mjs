import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCommand, newCut, HOUSE_STYLES, STUDIO_FONTS } from '../src/cut-model.mjs';
import { pageProblems } from '../src/motion-short.mjs';
import {
  normalizeBrandKit,
  validateBrandKit,
  brandToCutStyle,
  brandApplyCommands,
} from '../src/brand-kit.mjs';
import { createBrandStore } from '../electron/brand-store.mjs';
import { MOTION_PRESET_IDS, MOTION_PRESETS, buildMotionPresetHtml } from '../src/motion-presets.mjs';

test('normalizeBrandKit and validateBrandKit enforce schema, bundled fonts, colors, and safe logo paths', () => {
  const brand = normalizeBrandKit({
    name: 'Bright Tech',
    handle: '@brighttech',
    cta: 'Follow for Part 2',
    palette: { primary: '#ff9900', background: '#111827', text: '#ffffff', accent: '#38bdf8' },
    headingFont: 'Bebas Neue',
    bodyFont: 'Inter SemiBold',
    captionStyle: 'pill',
    introSeconds: 2,
    outroSeconds: 4,
  });
  assert.equal(brand.name, 'Bright Tech');
  assert.equal(brand.palette.primary, '#FF9900');
  assert.ok(STUDIO_FONTS.includes(brand.headingFont));
  assert.ok(brand.captionStyle in HOUSE_STYLES);

  const bad = validateBrandKit({ name: '', palette: { primary: 'not-a-color' }, logoPath: '\\\\server\\share\\logo.png' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length >= 2);

  // Empty/null introSeconds & outroSeconds must preserve defaults rather than collapsing to 0 (explicit 0 still works).
  const defaultsKept = normalizeBrandKit({ name: 'Acme', introSeconds: '', outroSeconds: null });
  assert.equal(defaultsKept.introSeconds, 2.5);
  assert.equal(defaultsKept.outroSeconds, 3.5);
  const explicitZero = normalizeBrandKit({ name: 'Acme', introSeconds: 0, outroSeconds: '0' });
  assert.equal(explicitZero.introSeconds, 0);
  assert.equal(explicitZero.outroSeconds, 0);

  const cut = newCut({ width: 1080, height: 1920, fps: 30 });
  const style = brandToCutStyle(brand, 'caption');
  assert.equal(style.font, 'Inter SemiBold');
  const batch = brandApplyCommands(cut, brand);
  assert.equal(batch.command, 'batch');
  const { cut: styled } = applyCommand(cut, batch);
  assert.equal(styled.lanes.find((l) => l.id === 'caption').style.font, 'Inter SemiBold');
});

test('createBrandStore performs atomic CRUD, rejects duplicates, and recovers from .prev on corruption', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'brand-store-'));
  const store = createBrandStore(dir);

  assert.deepEqual((await store.list()).brands, []);
  const created = await store.create({ name: 'Studio Noir', palette: { primary: '#E6B84C' }, introSeconds: '', outroSeconds: null });
  assert.equal(created.brand.name, 'Studio Noir');
  assert.equal(created.brand.introSeconds, 2.5);
  assert.equal(created.brand.outroSeconds, 3.5);
  assert.equal(created.brands.length, 1);

  await assert.rejects(() => store.create({ name: 'studio noir' }), /already exists/i);

  const second = await store.create({ name: 'Bright Tech', captionStyle: 'bold' });
  await store.setActive(second.brand.id);
  assert.equal((await store.getActive()).id, second.brand.id);

  const updated = await store.update(created.brand.id, { cta: 'Subscribe now' });
  assert.equal(updated.brand.cta, 'Subscribe now');

  // Corrupt brands.json -> should auto-recover from .prev backup!
  await writeFile(join(dir, 'brands.json'), '{broken json', 'utf8');
  const recovered = await store.list();
  assert.ok(recovered.brands.length >= 2, 'should recover brands from .prev backup');

  await store.remove(second.brand.id);
  assert.equal((await store.list()).brands.length, 1);

  // Unrecoverably corrupt brands.json (no .prev backup) must throw rather than wipe data.
  const brokenDir = await mkdtemp(join(tmpdir(), 'brand-store-corrupt-'));
  await writeFile(join(brokenDir, 'brands.json'), '{not valid json', 'utf8');
  const brokenStore = createBrandStore(brokenDir);
  await assert.rejects(() => brokenStore.list(), /damaged/i);
  await assert.rejects(() => brokenStore.create({ name: 'Should Not Wipe' }), /damaged/i);
});

test('all 4 motion presets generate deterministic zero-network seek(t) HTML passing pageProblems() in 16:9 and 9:16', () => {
  assert.deepEqual(MOTION_PRESET_IDS, ['hook-title', 'lower-third', 'chapter-countdown', 'logo-end-card']);
  assert.equal(MOTION_PRESETS.length, 4);

  const brand = normalizeBrandKit({
    name: 'Creator Lab',
    handle: '@creatorlab',
    cta: 'Watch the full story',
    palette: { primary: '#E6B84C', secondary: '#1A1D26', background: '#0B0C10', text: '#FFFFFF', accent: '#5B8DEF' },
  });

  for (const presetId of MOTION_PRESET_IDS) {
    for (const format of ['wide', 'vertical']) {
      const html = buildMotionPresetHtml(presetId, {
        brand,
        format,
        duration: 3.5,
        title: 'Episode 1 </script><img onerror=alert(1)>',
        subtitle: 'Opening Scene',
        label: 'CHAPTER 01',
        countFrom: 3,
        countTo: 0,
        cta: 'Follow for more',
      });
      const problems = pageProblems(html);
      assert.deepEqual(problems, [], `${presetId} (${format}) failed pageProblems: ${problems.join('; ')}`);
      assert.match(html, /clearRect\s*\(/, 'transparent preset must clear canvas each seek(t)');
      assert.doesNotMatch(html, /<\/script><img/, 'must escape embedded script payloads');
      assert.match(html, format === 'vertical' ? /width="1080" height="1920"/ : /width="1920" height="1080"/);

      // Execute the generated preset script in a lightweight mock-canvas VM to verify zero runtime errors & determinism.
      const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html);
      assert.ok(scriptMatch, `${presetId} must include inline script`);
      const calls = [];
      const mockCtx = new Proxy(
        {
          measureText: (txt) => ({ width: String(txt).length * 14 }),
          clearRect: (...args) => calls.push(['clearRect', ...args]),
          fillText: (...args) => calls.push(['fillText', ...args]),
          beginPath: () => {},
          closePath: () => {},
          moveTo: () => {},
          arcTo: () => {},
          arc: () => {},
          fill: () => {},
          stroke: () => {},
          save: () => {},
          restore: () => {},
          translate: () => {},
          scale: () => {},
        },
        {
          set(target, prop, val) {
            target[prop] = val;
            return true;
          },
        },
      );
      const sandbox = {
        window: {},
        document: { getElementById: () => ({ getContext: () => mockCtx }) },
        Math,
        Number,
        String,
        Array,
        parseInt,
      };
      vm.runInNewContext(scriptMatch[1], sandbox);
      assert.equal(sandbox.window.READY, true);
      assert.equal(sandbox.window.DUR, 3.5);
      calls.length = 0;
      sandbox.window.seek(1.4);
      const firstRun = JSON.stringify(calls);
      calls.length = 0;
      sandbox.window.seek(1.4);
      assert.equal(JSON.stringify(calls), firstRun, `${presetId} (${format}) seek(t) must be 100% deterministic`);
      sandbox.window.seek(3.5);
    }
  }

  // Zero-valued hex channels (#000000, #0088FF) must stay 0 in hexRgba() rather than turning into 255.
  const darkBrand = normalizeBrandKit({
    name: 'Dark Lab',
    palette: { background: '#000000', primary: '#0088FF', text: '#FFFFFF', accent: '#00FF00' },
  });
  for (const presetId of ['lower-third', 'hook-title']) {
    const html = buildMotionPresetHtml(presetId, { brand: darkBrand, format: 'wide', duration: 3.0, title: 'Zero Channel Check' });
    const scriptBody = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
    const fillStyles = [];
    const mockCtx = new Proxy(
      {
        measureText: (txt) => ({ width: String(txt).length * 14 }),
        clearRect: () => {},
        fillText: () => {},
        beginPath: () => {},
        closePath: () => {},
        moveTo: () => {},
        arcTo: () => {},
        arc: () => {},
        fill: () => {},
        stroke: () => {},
        save: () => {},
        restore: () => {},
        translate: () => {},
        scale: () => {},
      },
      {
        set(target, prop, val) {
          if (prop === 'fillStyle') fillStyles.push(val);
          target[prop] = val;
          return true;
        },
      },
    );
    const sandbox = {
      window: {},
      document: { getElementById: () => ({ getContext: () => mockCtx }) },
      Math,
      Number,
      String,
      Array,
      parseInt,
      isNaN,
    };
    vm.runInNewContext(scriptBody, sandbox);
    sandbox.window.seek(1.5);
    if (presetId === 'lower-third') {
      assert.ok(fillStyles.includes('rgba(0,0,0,0.88)'), `expected rgba(0,0,0,0.88), got ${JSON.stringify(fillStyles)}`);
      assert.ok(!fillStyles.includes('rgba(255,255,255,0.88)'), 'black background must never become white');
    } else {
      assert.ok(fillStyles.some((s) => String(s).startsWith('rgba(0,136,255,')), `expected rgba(0,136,255,...), got ${JSON.stringify(fillStyles)}`);
    }
  }

  assert.throws(() => buildMotionPresetHtml('unknown-preset'), /preset/i);
});
