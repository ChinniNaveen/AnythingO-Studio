import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';

import {
  FORENSIC_STYLE_LAYERS,
  captureBrandTokensFromCss,
  extractStyleTokens,
  formatMotionShortStyleLock,
  injectStyleIntoImagePrompt,
  normalizeForensicStyle,
  validateForensicStyle,
} from '../src/forensic-style.mjs';
import {
  brandCaptureFromCss,
  brandInjectImagePrompt,
  brandMotionShortStyleLock,
  brandStylePromptSeed,
  normalizeBrandKit,
  validateBrandKit,
} from '../src/brand-kit.mjs';
import { createBrandStore } from '../electron/brand-store.mjs';
import { shotPrompts } from '../src/shot-prompt.mjs';
import { motionMessages, pageRules } from '../src/motion-short.mjs';
import { thumbnailCut } from '../electron/cut-thumbnail.mjs';
import { newCut } from '../src/cut-model.mjs';
import {
  checkCodeShortQA,
  evaluateDeterminismCheck,
  evaluateMobileReadability,
  generateCampaignJs,
  validateCampaignManifest,
} from '../src/code-short.mjs';
import {
  computeBufferMd5,
  verifySeekDeterminism,
} from '../electron/code-short-runner.mjs';
import {
  evaluateExportContract,
  parseFfmpegBlackDetect,
  parseFfmpegHasAudio,
} from '../src/export-verify.mjs';
import { verifyExportFile } from '../electron/verify-export.mjs';
import {
  applyMaterialToPart,
  listMaterialPresets,
  lookupMaterial,
  resolveMaterialPbr,
} from '../src/material-registry.mjs';
import { runRenderDiagnostics } from '../electron/render-diagnostics.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SAMPLE_STYLE_JSON = {
  medium: {
    classification: 'ui',
    rendering_technique: 'Crisp flat vector-editorial infographic layout with 1px hairline strokes.',
    era_or_movement: 'Swiss-grid technical editorial bento UI.',
  },
  palette: {
    polarity: 'light',
    temperature: 'neutral',
    colors: [
      { role: 'ground', hex: '#F4F4F4', dominance_pct: 52 },
      { role: 'surface', hex: '#FFFFFF', dominance_pct: 28 },
      { role: 'surface', hex: '#ECECEE', dominance_pct: 9 },
      { role: 'secondary_ink', hex: '#6E6E73', dominance_pct: 5 },
      { role: 'accent', hex: '#FFEEF0', dominance_pct: 4 },
      { role: 'primary_ink', hex: '#111111', dominance_pct: 1.5 },
      { role: 'accent', hex: '#F23533', dominance_pct: 0.5 },
    ],
    saturation_ceiling: 'muted',
    banned_hues: ['blue', 'cyan', 'green', 'yellow', 'purple'],
  },
  lighting_and_atmosphere: {
    key_light_direction: 'Flat orthographic top-down digital illumination.',
    shadows: 'Ultra-soft 1-2px neutral card elevation shadow.',
    highlights_and_glow: 'Strictly flat; zero gradients or neon bloom.',
    texture_and_grain: 'Smooth pure digital vector surface.',
  },
  composition_and_camera: {
    aspect_ratio: '4:5',
    layout_grammar: 'Symmetrical 3-tier modular bento grid.',
    focal_hierarchy: 'Centered display title -> 3-column step row -> framed panel.',
    depth_and_lens: 'Strictly flat 2D orthographic UI plane.',
    negative_space_ratio: 'balanced; generous 4-5% outer canvas margins.',
  },
  materials_and_geometry: {
    surfaces: 'Matte white cards over #F4F4F4 ground.',
    shapes_and_edges: 'Uniform 8-12px rounded card corners, 1px #E2E2E6 hairlines.',
    icon_and_line_style: '1.25px monoline geometric outline icons.',
  },
  typography: {
    primary_font_feel: 'Geometric neo-grotesque sans-serif, semibold 600-700.',
    secondary_and_mono: 'Regular 400 sans-serif paired with monospace tabular indices.',
    text_treatment: 'Centered display title with #FFEEF0 highlighter bar.',
  },
  reproduction_guardrails: {
    must_preserve: [
      'Achromatic light ground (#F4F4F4) and white cards (#FFFFFF) comprising ~80% area.',
      'Surgical vermilion accent (#F23533) <=1% area.',
    ],
    never_do: [
      'Never introduce dark mode, neon glows, or gradients.',
      'Never add blue, green, yellow, or purple hues.',
    ],
    style_prompt_seed: 'Flat 4:5 Swiss-grid technical bento UI on #F4F4F4 matte light ground, #FFFFFF rounded cards, 1px #E2E2E6 hairlines, #111111 geometric sans-serif and monospace labels, surgical #F23533 vermilion arrows and #FFEEF0 blush highlights only; zero gradients, zero 3D, zero blue/green/yellow/purple hues.',
  },
};

// Minimal pure-JS PNG writer (8-bit RGBA, filter=0) for zero-dependency render_diagnostics.py tests.
function writeTestPng(width, height, pixelFn) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const row = y * (1 + width * 4);
    raw[row] = 0; // filter None
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixelFn(x, y);
      const p = row + 1 + x * 4;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
      raw[p + 3] = a;
    }
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ---------------------------------------------------------------------------
// Pillar A: Brand Kit 7-Layer Forensic style.json & Brand-Capture Tokens
// ---------------------------------------------------------------------------

test('Pillar A: 7-layer forensic style.json validates, persists in BrandStore, and injects into Qwen-Image 2512, Motion Shorts, and Thumbnails', async () => {
  assert.equal(FORENSIC_STYLE_LAYERS.length, 7);
  const check = validateForensicStyle(SAMPLE_STYLE_JSON);
  assert.equal(check.ok, true);
  assert.equal(check.stats.layers, 7);
  assert.equal(check.stats.dominanceSum, 100);
  assert.equal(check.stats.bannedHueCount, 5);

  const badCheck = validateForensicStyle({ medium: {}, palette: { colors: [] } });
  assert.equal(badCheck.ok, false);
  assert.ok(badCheck.errors.length >= 5);
  const allNullCheck = validateForensicStyle({
    medium: null,
    palette: null,
    lighting_and_atmosphere: null,
    composition_and_camera: null,
    materials_and_geometry: null,
    typography: null,
    reproduction_guardrails: null,
  });
  assert.equal(allNullCheck.ok, false);

  // Idempotence when seed does not mention "zero ... hues"
  const plainSeedStyle = {
    ...SAMPLE_STYLE_JSON,
    reproduction_guardrails: {
      ...SAMPLE_STYLE_JSON.reproduction_guardrails,
      style_prompt_seed: 'Flat Swiss-grid UI on #F4F4F4 light ground with #FFFFFF cards and #111111 ink.',
    },
  };
  const inj1 = injectStyleIntoImagePrompt('Dashboard card', plainSeedStyle);
  const inj2 = injectStyleIntoImagePrompt(inj1.prompt, plainSeedStyle);
  assert.equal(inj2.prompt, inj1.prompt, 'Strictly exclude guard must be idempotent');

  const tokens = extractStyleTokens(SAMPLE_STYLE_JSON);
  assert.equal(tokens.polarity, 'light');
  assert.equal(tokens.palette.background, '#F4F4F4');
  assert.equal(tokens.palette.primary, '#F23533');
  assert.equal(tokens.palette.text, '#111111');
  assert.equal(tokens.cssVars['--sj-ground'], '#F4F4F4');

  // Brand Kit schema + atomic store persistence
  const dir = await mkdtemp(path.join(tmpdir(), 'brand-style-'));
  const store = createBrandStore(dir);
  const created = await store.create({
    name: 'Swiss Editorial Client',
    palette: tokens.palette,
    styleJson: SAMPLE_STYLE_JSON,
  });
  assert.equal(created.brand.styleJson.palette.polarity, 'light');
  assert.equal(brandStylePromptSeed(created.brand), SAMPLE_STYLE_JSON.reproduction_guardrails.style_prompt_seed);

  const reloaded = await store.get(created.brand.id);
  assert.equal(reloaded.styleJson.palette.colors.length, 7);

  // Qwen-Image 2512 prompt injection (idempotent + negative guardrails)
  const injected = brandInjectImagePrompt('Artisan coffee roaster telemetry dashboard', reloaded, { model: 'qwen-image-2512' });
  assert.equal(injected.applied, true);
  assert.ok(injected.prompt.startsWith('Flat 4:5 Swiss-grid technical bento UI'));
  assert.ok(injected.negativePrompt.includes('banned hues: blue'));
  const twice = injectStyleIntoImagePrompt(injected.prompt, SAMPLE_STYLE_JSON);
  assert.equal(twice.prompt, injected.prompt, 'injection must be idempotent');

  // shotPrompts integration
  const sp = shotPrompts({ stillPrompt: 'Telemetry card', action: 'Zoom in' }, { brandKit: reloaded });
  assert.ok(sp.still.includes('#F4F4F4'));
  assert.ok(sp.styleGuardrails.bannedHues.includes('blue'));

  // Motion Short rule & message injection
  const rules = pageRules({ format: 'vertical', brandKit: reloaded });
  assert.ok(rules.includes('Brand Forensic Style Lock'));
  assert.ok(rules.includes('#F23533'));
  assert.ok(brandMotionShortStyleLock(reloaded).includes('Banned hues'));
  const msgs = motionMessages({ idea: 'Coffee telemetry', seconds: 20, format: 'vertical', styleJson: SAMPLE_STYLE_JSON });
  assert.ok(msgs[0].content.includes('Brand Forensic Style Lock'));

  // Thumbnail palette injection
  const cut = newCut({ width: 1920, height: 1080, fps: 30 });
  const thumb = thumbnailCut(cut, 'frame.png', { words: 'BIG PROOF', brandKit: reloaded });
  assert.equal(thumb.background, '#F4F4F4');
  const titleItem = thumb.lanes.find((l) => l.id === 'title').items[0];
  assert.equal(titleItem.style.colour, '#111111');
});

test('Pillar A/C: Brand-Capture CSS/HTML token extractor produces valid palette & starter style.json with zero network', () => {
  const css = `
    :root {
      --bg-canvas: #F4F4F4;
      --card-surface: #FFFFFF;
      --ink-primary: #111111;
      --accent-cta: #F23533;
    }
    body { font-family: "Inter", sans-serif; border-radius: 10px; }
  `;
  const cap = brandCaptureFromCss(css, { name: 'Acme Swiss' });
  assert.equal(cap.palette.background, '#F4F4F4');
  assert.equal(cap.palette.text, '#111111');
  assert.equal(cap.palette.primary, '#F23533');
  assert.ok(cap.fonts.includes('Inter'));
  const check = validateForensicStyle(cap.styleJson);
  assert.equal(check.ok, true);
  assert.equal(validateBrandKit({ name: 'Acme', palette: cap.palette, styleJson: cap.styleJson }).ok, true);
});

// ---------------------------------------------------------------------------
// Pillar B: MotionKit v1.1 (Superposed Springs, window.CAMPAIGN, 360px & MD5 Gate)
// ---------------------------------------------------------------------------

test('Pillar B: MotionKit v1.1 superposed damped springs (follow/stretch) and window.CAMPAIGN 3x2x3 manifest are deterministic', () => {
  const mkSrc = readFileSync(path.join(REPO_ROOT, 'vendor', 'motion-kit', 'motion-kit.js'), 'utf8');
  const sandbox = {
    window: { location: { search: '?hook=hook-2&format=16:9&lang=te' } },
    Math,
    Number,
    Object,
    Array,
    String,
    decodeURIComponent,
  };
  vm.createContext(sandbox);
  vm.runInContext(mkSrc, sandbox);
  const MK = sandbox.window.MotionKit;

  assert.equal(MK.version, '1.1.0');
  assert.ok(MK.SPRING_PRESETS.follow && MK.SPRING_PRESETS.stretch);

  // Analytical superposition: identical results regardless of evaluation order (zero state)
  const kfs = [
    { t: 0, value: 0 },
    { t: 0.5, value: 100 },
    { t: 1.2, value: 40 },
  ];
  const a1 = MK.springFollow(0.85, kfs, 'follow');
  const a2 = MK.springFollow(2.5, kfs, 'follow');
  const a1Again = MK.springFollow(0.85, kfs, 'follow');
  assert.equal(a1, a1Again, 'springFollow must be pure and stateless');
  assert.ok(Math.abs(a2 - 40) < 0.5, `expected settled near 40, got ${a2}`);

  // Superposed stretch rect stretches mid-flight and settles on target
  const rectKfs = [
    { t: 0, x: 100, w: 80 },
    { t: 0.5, x: 400, w: 120 },
  ];
  const midRect = MK.springStretchRect(0.62, rectKfs);
  const settledRect = MK.springStretchRect(2.5, rectKfs);
  assert.ok(midRect.w > 120, `leading edge should stretch pill wider mid-flight (got ${midRect.w})`);
  assert.ok(Math.abs(settledRect.x - 400) < 1 && Math.abs(settledRect.w - 120) < 1);

  // window.CAMPAIGN 3 hooks x 2 formats x 3 languages = 18 variants
  const campaign = {
    id: 'launch-proof',
    hooks: [
      { id: 'hook-1', text: 'Hook 1 EN', localized: { te: 'Hook 1 TE', hi: 'Hook 1 HI' } },
      { id: 'hook-2', text: 'Hook 2 EN', localized: { te: 'Hook 2 TE', hi: 'Hook 2 HI' } },
      { id: 'hook-3', text: 'Hook 3 EN', localized: { te: 'Hook 3 TE', hi: 'Hook 3 HI' } },
    ],
    formats: ['9:16', '16:9'],
    languages: ['en', 'te', 'hi'],
  };
  const variants = MK.listCampaignVariants(campaign);
  assert.equal(variants.length, 18);

  const active = MK.resolveCampaignVariant(campaign);
  assert.equal(active.hookId, 'hook-2');
  assert.equal(active.format, '16:9');
  assert.equal(active.lang, 'te');
  assert.equal(active.width, 1920);
  assert.equal(active.height, 1080);
  assert.equal(active.text, 'Hook 2 TE');
  assert.equal(active.variantKey, 'hook-2__16x9__te');

  // String hooks preserve hook-2 id, custom format objects preserve width/height, malformed query never throws
  sandbox.window.location.search = '?hook=%E0%A4%A&format=1:1';
  const customActive = MK.resolveCampaignVariant({
    hooks: ['First hook', 'Second hook'],
    formats: [{ id: '1:1', width: 1080, height: 1080 }],
    languages: ['en'],
  }, { hookId: 'hook-2', format: '1:1', lang: 'en' });
  assert.equal(customActive.hookId, 'hook-2');
  assert.equal(customActive.text, 'Second hook');
  assert.equal(customActive.width, 1080);
  assert.equal(customActive.height, 1080);
  assert.equal(customActive.variantKey, 'hook-2__1x1__en');

  // src/code-short.mjs campaign manifest validator + campaign.js generator
  const validated = validateCampaignManifest(campaign);
  assert.equal(validated.ok, true);
  assert.equal(validated.variantCount, 18);
  assert.ok(generateCampaignJs(campaign).startsWith('window.CAMPAIGN='));
});

test('Pillar B: 360px mobile readability and MD5 determinism checks gate contact-sheet QA', async () => {
  const passMob = evaluateMobileReadability({ width: 1080, height: 1920, captionFontPx: 42, titleFontPx: 64 });
  assert.equal(passMob.ok, true);
  assert.equal(passMob.scaledCaptionPx, 14);

  const failMob = evaluateMobileReadability({ width: 1080, height: 1920, captionFontPx: 24, horizontalOverflowPx: 12 });
  assert.equal(failMob.ok, false);
  assert.equal(failMob.issues.length, 2);

  const detPass = evaluateDeterminismCheck([{ t: 0.5, md5: 'abc123' }], [{ t: 0.5, md5: 'abc123' }]);
  assert.equal(detPass.ok, true);
  const detFail = evaluateDeterminismCheck([{ t: 0.5, md5: 'abc123' }], [{ t: 0.5, md5: 'deadbeef' }]);
  assert.equal(detFail.ok, false);
  assert.equal(detFail.mismatchedFrames.length, 1);

  // checkCodeShortQA integrates both gates
  const qa = checkCodeShortQA({
    durationSec: 30,
    expectedDurationSec: 30,
    lufs: -14.0,
    truePeakDb: -1.5,
    mobileReadability: failMob,
    determinism: detFail,
  });
  assert.equal(qa.ok, false);
  assert.ok(qa.checks.some((c) => c.id === 'mobile_readability_360px' && !c.ok));
  assert.ok(qa.checks.some((c) => c.id === 'md5_determinism' && !c.ok));

  // verifySeekDeterminism against synthetic PNG captures
  const workDir = await mkdtemp(path.join(tmpdir(), 'det-check-'));
  let passCount = 0;
  const detRun = await verifySeekDeterminism({
    workDir,
    times: [0.5, 1.5],
    captureStills: async ({ outDir, times }) => {
      passCount += 1;
      const stills = [];
      for (const t of times) {
        const f = path.join(outDir, `f-${t}.png`);
        await writeFile(f, Buffer.from(`deterministic-frame-${t}`), 'utf8');
        stills.push({ t, file: f });
      }
      return stills;
    },
  });
  assert.equal(passCount, 2);
  assert.equal(detRun.ok, true);
  assert.equal(detRun.checkedFrames, 2);
  assert.equal(computeBufferMd5(Buffer.from('abc')).length, 32);
});

// ---------------------------------------------------------------------------
// Pillar C: verify-export Contract, Python Stdlib Render Diagnostics, PBR Material Registry
// ---------------------------------------------------------------------------

test('Pillar C: post-export verify-export contract validates resolution, fps, audio, blackdetect, and LUFS', async () => {
  const sampleStderr = [
    '  Duration: 00:00:25.00, start: 0.000000, bitrate: 4200 kb/s',
    '  Stream #0:0(und): Video: h264, yuv420p, 1080x1920, 30 fps, 30 tbr',
    '  Stream #0:1(und): Audio: aac, 48000 Hz, stereo, fltp, 192 kb/s',
    '[blackdetect @ 0x1] black_start:0 black_end:0.2 black_duration:0.2',
    '    I:         -14.1 LUFS',
    '    Peak:      -1.4 dBFS',
  ].join('\n');

  assert.equal(parseFfmpegHasAudio(sampleStderr), true);
  const black = parseFfmpegBlackDetect(sampleStderr, 25);
  assert.equal(black.blackDurationSec, 0.2);
  assert.equal(black.blackFrameRatio, 0.008);

  const dir = await mkdtemp(path.join(tmpdir(), 'verify-exp-'));
  const fakeMp4 = path.join(dir, 'out.mp4');
  await writeFile(fakeMp4, Buffer.alloc(4096, 1));

  const passRes = await verifyExportFile(fakeMp4, {
    width: 1080,
    height: 1920,
    fps: 30,
    expectedDurationSec: 25,
    requireAudio: true,
    maxBlackFrameRatio: 0.05,
    targetLufs: -14,
  }, { ffmpeg: async () => sampleStderr });
  assert.equal(passRes.ok, true);
  assert.equal(passRes.verdict, 'PASS');

  const failRes = evaluateExportContract({
    fileBytes: 4096,
    width: 1080,
    height: 1920,
    fps: 24,
    durationSec: 25,
    hasAudio: false,
    blackFrameRatio: 0.45,
  }, { width: 1080, height: 1920, fps: 30, requireAudio: true, maxBlackFrameRatio: 0.1 });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.verdict, 'FAIL');
  assert.ok(failRes.errors.length >= 3);
});

test('Pillar C: zero-dep Python stdlib render_diagnostics.py computes Silhouette IoU, largest-CC bbox, and pass-aware Lab deltaE', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'render-diag-'));
  const refPath = path.join(dir, 'ref.png');
  const candSamePath = path.join(dir, 'cand-same.png');
  const candRecolorPath = path.join(dir, 'cand-recolor.png');

  // 48x48 PNG with a centered 20x20 red square on transparent background
  const makeSquare = (r, g, b, strayPixel = false) => writeTestPng(48, 48, (x, y) => {
    if (x >= 14 && x < 34 && y >= 14 && y < 34) return [r, g, b, 255];
    if (strayPixel && x === 1 && y === 1) return [255, 255, 255, 255]; // stray corner pixel!
    return [0, 0, 0, 0];
  });

  await writeFile(refPath, makeSquare(220, 40, 40, false));
  await writeFile(candSamePath, makeSquare(220, 40, 40, true)); // stray pixel must be ignored by largest-CC!
  await writeFile(candRecolorPath, makeSquare(40, 90, 230, false)); // same silhouette, huge Lab deltaE

  const passReport = await runRenderDiagnostics({
    candidatePath: candSamePath,
    referencePath: refPath,
    passStage: 'material',
  });
  assert.equal(passReport.ok, true);
  assert.equal(passReport.metrics.silhouetteIou, 1.0);
  assert.deepEqual(passReport.metrics.candidateBbox, [14, 14, 33, 33]);
  assert.equal(passReport.metrics.labDeltaE, 0);

  // Blockout pass skips Lab deltaE gating even when color differs drastically
  const blockoutReport = await runRenderDiagnostics({
    candidatePath: candRecolorPath,
    referencePath: refPath,
    passStage: 'blockout',
  });
  assert.equal(blockoutReport.ok, true);
  assert.equal(blockoutReport.colorGated, false);

  // Material pass enforces Lab deltaE gating and fails on mismatched color
  const materialFail = await runRenderDiagnostics({
    candidatePath: candRecolorPath,
    referencePath: refPath,
    passStage: 'material',
  });
  assert.equal(materialFail.ok, false);
  assert.equal(materialFail.colorGated, true);
  assert.ok(materialFail.metrics.labDeltaE > 50);
});

test('Pillar C: versioned Three.js PBR material-reference.json registry resolves known materials and refuses low-confidence queries', () => {
  const all = listMaterialPresets();
  assert.ok(all.length >= 12);
  assert.ok(listMaterialPresets('metal').length >= 3);

  const exact = resolveMaterialPbr('brushed-aluminum');
  assert.equal(exact.ok, true);
  assert.equal(exact.pbr.metalness, 0.92);
  assert.equal(exact.pbr.roughness, 0.32);

  const alias = lookupMaterial('wet road');
  assert.equal(alias.material.id, 'wet-asphalt');
  assert.ok(alias.confidence >= 0.9);

  // Explicit low-confidence refusal (never hallucinate PBR from vague/unknown strings)
  const refused = resolveMaterialPbr('mystical dragon plasma #3399ff');
  assert.equal(refused.ok, false);
  assert.equal(refused.refused, true);
  assert.match(refused.reason, /refusing to hallucinate/i);

  const merged = applyMaterialToPart({ at: [0, 1, 0], size: [1, 1, 1], color: '#CCCCCC' }, 'aged-brass');
  assert.equal(merged.ok, true);
  assert.equal(merged.part.metalness, 0.88);
  assert.equal(merged.part.roughness, 0.38);
});
