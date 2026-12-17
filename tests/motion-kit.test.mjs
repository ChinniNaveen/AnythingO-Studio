import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  ANIMATION_CSP,
  MOTION_CSP,
  STUDIO_LIB_FILES,
  STUDIO_LIB_PATH,
  insideFolder,
  motionRoute,
  studioLibRoot,
  withMotionKitSupport,
  withThreeSupport,
} from '../electron/motion-render.mjs';
import { pageProblems, pageRules } from '../src/motion-short.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR_DIR = path.join(REPO_ROOT, 'vendor', 'motion-kit');
const DEMO_FILE = path.join(REPO_ROOT, 'examples', 'sketch-motion-demo', 'index.html');

const EXPECTED_SHA256 = Object.freeze({
  'anime.min.js': 'b5ce1be3c3f530f192e0f2571d1942846096d66119cbada34bfdc912c4873f35',
  'rough.js': '6853af8619532f3939b156cd16824d2e14f31e71d3df306ad5558eeafacab194',
  'motion-kit.js': '5a406d8697c0f151ea5fda7e132e42079a174623c89a46378b6badd99c1150b0',
  'LICENSES-VENDOR.md': 'e6d46c4cf5b27bd148ff027bbdeb9f438b15b823803d5ddf92927b993d7efc69',
});

const sha256Lf = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n'), 'utf8').digest('hex');

test('vendored MotionKit MIT files exist with pinned SHA-256 digests and zero external network URLs', () => {
  for (const [name, expected] of Object.entries(EXPECTED_SHA256)) {
    const filePath = path.join(VENDOR_DIR, name);
    assert.ok(existsSync(filePath), `missing vendored file: ${filePath}`);
    const text = readFileSync(filePath, 'utf8');
    assert.equal(sha256Lf(text), expected, `SHA-256 mismatch for ${name}`);
  }

  const licensesMd = readFileSync(path.join(VENDOR_DIR, 'LICENSES-VENDOR.md'), 'utf8');
  assert.ok(licensesMd.includes(EXPECTED_SHA256['anime.min.js'].slice(0, 16)));
  assert.ok(licensesMd.includes(EXPECTED_SHA256['rough.js'].slice(0, 16)));

  for (const jsName of ['anime.min.js', 'rough.js', 'motion-kit.js']) {
    const src = readFileSync(path.join(VENDOR_DIR, jsName), 'utf8');
    assert.doesNotMatch(src, /https:\/\//i, `${jsName} must contain zero https:// URLs`);
    const withoutSvgNs = src.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
    assert.doesNotMatch(withoutSvgNs, /http:\/\//i, `${jsName} must contain zero external http:// URLs`);
  }
});

test('STUDIO_LIB_FILES, motionRoute, and studioLibRoot serve MotionKit alongside Three.js with traversal protection', () => {
  assert.equal(STUDIO_LIB_PATH, '__studio-libs');
  for (const name of ['three.module.js', 'three.core.js', 'anime.min.js', 'rough.js', 'motion-kit.js']) {
    assert.equal(STUDIO_LIB_FILES[name], 'text/javascript; charset=utf-8');
  }

  // Backward-compatible string page.libs (packaged mode & motion-render.test.mjs contract)
  const packedDir = path.resolve('/app/resources/motion-libs');
  const packedPage = { name: '', folder: '', libs: packedDir };
  for (const name of ['three.module.js', 'three.core.js', 'anime.min.js', 'rough.js', 'motion-kit.js']) {
    assert.deepEqual(motionRoute(packedPage, `__studio-libs/${name}`), {
      file: path.join(packedDir, name),
      type: 'text/javascript; charset=utf-8',
      libs: true,
    });
    assert.equal(studioLibRoot(packedPage, `__studio-libs/${name}`), packedDir);
  }
  assert.deepEqual(motionRoute(packedPage, '__studio-libs/../secret.js'), { refused: '' });
  assert.deepEqual(motionRoute(packedPage, '__studio-libs/other.js'), { refused: '' });

  // Dev-mode per-file map page.libs: Three.js from node_modules, MotionKit from vendor/motion-kit
  const threeDir = path.join(REPO_ROOT, 'node_modules', 'three', 'build');
  const devPage = {
    name: 'index.html',
    folder: path.dirname(DEMO_FILE),
    libs: {
      'three.module.js': threeDir,
      'three.core.js': threeDir,
      'anime.min.js': VENDOR_DIR,
      'rough.js': VENDOR_DIR,
      'motion-kit.js': VENDOR_DIR,
    },
  };
  for (const name of ['anime.min.js', 'rough.js', 'motion-kit.js']) {
    const rel = `__studio-libs/${name}`;
    const route = motionRoute(devPage, rel);
    assert.deepEqual(route, {
      file: path.join(VENDOR_DIR, name),
      type: 'text/javascript; charset=utf-8',
      libs: true,
    });
    const root = studioLibRoot(devPage, rel);
    assert.equal(root, VENDOR_DIR);
    assert.equal(insideFolder(realpathSync(root), realpathSync(route.file)), true);
  }
  assert.deepEqual(motionRoute(devPage, '__studio-libs/three.module.js'), {
    file: path.join(threeDir, 'three.module.js'),
    type: 'text/javascript; charset=utf-8',
    libs: true,
  });

  // Separate page.motionLibs fallback also resolves MotionKit libs cleanly
  const splitPage = { name: '', folder: '', libs: threeDir, motionLibs: VENDOR_DIR };
  assert.deepEqual(motionRoute(splitPage, '__studio-libs/motion-kit.js'), {
    file: path.join(VENDOR_DIR, 'motion-kit.js'),
    type: 'text/javascript; charset=utf-8',
    libs: true,
  });
  assert.equal(studioLibRoot(splitPage, '__studio-libs/motion-kit.js'), VENDOR_DIR);
  assert.equal(studioLibRoot(splitPage, '__studio-libs/three.module.js'), threeDir);
});

test('withMotionKitSupport rewrites dev/shorts-kit script paths idempotently without relaxing CSP', () => {
  const raw = [
    '<!doctype html><html><head><meta charset="utf-8"></head><body>',
    '<canvas id="c"></canvas>',
    '<script src="../../kit/vendor/anime.min.js"></script>',
    '<script src=\'../../kit/vendor/rough.js\' defer></script>',
    '<script type="text/javascript" src="../../kit/motion-kit.js"></script>',
    '<script src="anime.min.js"></script>',
    '<script src="./rough.js"></script>',
    '<script src="vendor/motion-kit/motion-kit.js"></script>',
    '<script src="./__studio-libs/anime.min.js"></script>',
    '<script src="__studio-libs/rough.js"></script>',
    '<script src="https://cdn.example.com/anime.min.js"></script>',
    '<script src="/vendor/anime.min.js"></script>',
    '<script data-src="anime.min.js" src="custom-rough.js"></script>',
    '<script>const note = "<script src=\\"anime.min.js\\">";</script>',
    '</body></html>',
  ].join('\n');

  const once = withMotionKitSupport(raw);
  assert.ok(once.includes('<script src="./__studio-libs/anime.min.js"></script>'));
  assert.ok(once.includes('<script src=\'./__studio-libs/rough.js\' defer></script>'));
  assert.ok(once.includes('<script type="text/javascript" src="./__studio-libs/motion-kit.js"></script>'));
  assert.ok(once.includes('<script src="./__studio-libs/rough.js"></script>'));
  assert.ok(once.includes('<script src="./__studio-libs/motion-kit.js"></script>'));
  // Untouched: already under __studio-libs/, external URL, root-relative, non-matching filename, data-src, inline string
  assert.ok(once.includes('<script src="__studio-libs/rough.js"></script>'));
  assert.ok(once.includes('<script src="https://cdn.example.com/anime.min.js"></script>'));
  assert.ok(once.includes('<script src="/vendor/anime.min.js"></script>'));
  assert.ok(once.includes('<script data-src="anime.min.js" src="custom-rough.js"></script>'));
  assert.ok(once.includes('const note = "<script src=\\"anime.min.js\\">";'));
  assert.doesNotMatch(once, /\.\.\/\.\.\/kit\//);

  // Strict idempotency and composition with withThreeSupport
  assert.equal(withMotionKitSupport(once), once);
  const combined = withMotionKitSupport(withThreeSupport(once));
  assert.equal(withMotionKitSupport(withThreeSupport(combined)), combined);

  // CSP keeps 'self' + 'unsafe-inline' with zero external origins
  for (const csp of [MOTION_CSP, ANIMATION_CSP]) {
    assert.match(csp, /script-src 'self' 'unsafe-inline'/);
    assert.doesNotMatch(csp, /https?:|\*/i);
  }
});

test('src/motion-short.mjs pageRules documents offline MotionKit helpers alongside window.seek(t)', () => {
  for (const format of ['vertical', 'wide']) {
    const rules = pageRules({ format });
    for (const token of [
      './__studio-libs/anime.min.js',
      './__studio-libs/rough.js',
      './__studio-libs/motion-kit.js',
      'window.MotionKit',
      'createSeekTimeline',
      'createRough',
      'withRevealClip',
      'twoEdgeRect',
      'springStep',
      'window.seek(t)',
    ]) {
      assert.ok(rules.includes(token), `pageRules(${format}) missing ${token}`);
    }
  }
});

test('examples/sketch-motion-demo/index.html is offline, deterministic, and renders via MotionKit in VM', () => {
  assert.ok(existsSync(DEMO_FILE), 'missing examples/sketch-motion-demo/index.html');
  const html = readFileSync(DEMO_FILE, 'utf8');
  assert.deepEqual(pageProblems(html), []);
  assert.doesNotMatch(html, /https?:\/\//i);
  assert.match(html, /background:\s*transparent/i);
  assert.match(html, /window\.DUR\s*=\s*6\.0/);
  assert.match(html, /window\.seek\s*=/);
  assert.match(html, /window\.READY\s*=\s*true/);
  assert.ok(html.includes('<script src="./__studio-libs/anime.min.js"></script>'));
  assert.ok(html.includes('<script src="./__studio-libs/rough.js"></script>'));
  assert.ok(html.includes('<script src="./__studio-libs/motion-kit.js"></script>'));
  assert.equal(withMotionKitSupport(html), html);

  // Run vendored anime.min.js + rough.js + motion-kit.js + demo inline script deterministically
  const calls = [];
  const mockCtx = new Proxy(
    {
      clearRect: (...a) => calls.push(['clearRect', ...a]),
      fillText: (...a) => calls.push(['fillText', ...a]),
      beginPath: () => calls.push(['beginPath']),
      closePath: () => calls.push(['closePath']),
      moveTo: (...a) => calls.push(['moveTo', ...a]),
      lineTo: (...a) => calls.push(['lineTo', ...a]),
      bezierCurveTo: (...a) => calls.push(['bezierCurveTo', ...a]),
      arc: (...a) => calls.push(['arc', ...a]),
      rect: (...a) => calls.push(['rect', ...a]),
      clip: () => calls.push(['clip']),
      fill: () => calls.push(['fill']),
      stroke: () => calls.push(['stroke']),
      save: () => calls.push(['save']),
      restore: () => calls.push(['restore']),
      translate: (...a) => calls.push(['translate', ...a]),
      scale: (...a) => calls.push(['scale', ...a]),
    },
    {
      set(target, prop, value) {
        target[prop] = value;
        return true;
      },
    },
  );
  const canvas = { width: 1080, height: 1920, getContext: () => mockCtx };
  class DummyDom {}
  const sandbox = {
    window: {},
    document: { getElementById: () => canvas, addEventListener: () => {}, removeEventListener: () => {} },
    SVGElement: DummyDom,
    HTMLInputElement: DummyDom,
    NodeList: DummyDom,
    HTMLCollection: DummyDom,
    Math,
    Number,
    String,
    Array,
    Object,
    Boolean,
    Error,
    Promise,
    parseFloat,
    parseInt,
    isNaN,
    isFinite,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  for (const libName of ['anime.min.js', 'rough.js', 'motion-kit.js']) {
    vm.runInNewContext(readFileSync(path.join(VENDOR_DIR, libName), 'utf8'), sandbox);
  }
  const inlineMatch = /<script>\s*([\s\S]*?)<\/script>\s*<\/body>/i.exec(html);
  assert.ok(inlineMatch, 'demo HTML must contain inline render script');
  vm.runInNewContext(inlineMatch[1], sandbox);

  assert.equal(sandbox.window.READY, true);
  assert.equal(sandbox.window.DUR, 6);
  assert.equal(typeof sandbox.window.MotionKit.createSeekTimeline, 'function');
  assert.equal(typeof sandbox.window.MotionKit.createRough, 'function');

  calls.length = 0;
  sandbox.window.seek(1.8);
  const frameAt18A = JSON.stringify(calls);
  assert.ok(calls.length > 50, 'seek(1.8) should draw sketch overlay primitives');

  // Out-of-order seek to another timestamp then back to 1.8 must be bit-identical
  calls.length = 0;
  sandbox.window.seek(5.5);
  calls.length = 0;
  sandbox.window.seek(1.8);
  const frameAt18B = JSON.stringify(calls);
  assert.equal(frameAt18B, frameAt18A, 'window.seek(t) must be 100% deterministic across non-sequential seeks');
});

test('THIRD_PARTY_NOTICES.md documents animejs, roughjs, and MotionKit under MIT', () => {
  const notices = readFileSync(path.join(REPO_ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  assert.match(notices, /animejs.*3\.2\.2.*MIT/i);
  assert.match(notices, /roughjs.*4\.6\.6.*MIT/i);
  assert.match(notices, /MotionKit.*MIT/i);
});
