// Deterministic transparent HTML5 canvas motion-graphic presets (Track 4B).
// Zero network, zero timers, seeded PRNG, strict window.DUR + window.seek(t) contract passing pageProblems().
import { normalizeBrandKit } from './brand-kit.mjs';

export const MOTION_PRESET_IDS = Object.freeze([
  'hook-title',
  'lower-third',
  'chapter-countdown',
  'logo-end-card',
]);

export const MOTION_PRESETS = Object.freeze([
  Object.freeze({
    id: 'hook-title',
    name: 'Hook Title',
    description: 'Kinetic opening title with animated accent rule and clean safe-zone framing.',
    defaultDuration: 3.5,
    fields: Object.freeze(['title', 'subtitle', 'label']),
  }),
  Object.freeze({
    id: 'lower-third',
    name: 'Lower Third',
    description: 'Broadcast-style animated name and role ribbon with brand colour bar.',
    defaultDuration: 4.0,
    fields: Object.freeze(['title', 'subtitle', 'handle']),
  }),
  Object.freeze({
    id: 'chapter-countdown',
    name: 'Chapter Countdown',
    description: 'Stepped countdown ring with chapter tag and subtitle.',
    defaultDuration: 4.5,
    fields: Object.freeze(['label', 'title', 'countFrom', 'countTo']),
  }),
  Object.freeze({
    id: 'logo-end-card',
    name: 'Logo End Card',
    description: 'Branded monogram emblem, handle, and call-to-action pill.',
    defaultDuration: 4.0,
    fields: Object.freeze(['title', 'handle', 'cta']),
  }),
]);

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function safeInlineJson(data) {
  return JSON.stringify(data)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

/** Resolve canvas pixel dimensions for `wide` (1920x1080) or `vertical` (1080x1920). */
export function presetCanvasSize(format = 'wide') {
  const isVertical = format === 'vertical' || format === 'tall';
  return isVertical
    ? { width: 1080, height: 1920, format: 'vertical' }
    : { width: 1920, height: 1080, format: 'wide' };
}

/** Normalize preset options into the concrete render configuration shared by live preview & exported HTML. */
export function resolveMotionPresetConfig(presetId, options = {}) {
  const meta = MOTION_PRESETS.find((p) => p.id === presetId);
  if (!meta) {
    throw new Error(`Unknown motion preset "${presetId}". Expected one of: ${MOTION_PRESET_IDS.join(', ')}.`);
  }

  const brand = normalizeBrandKit(options.brand || {});
  const { width, height, format } = presetCanvasSize(options.format);
  const rawDur = Number(options.duration);
  const duration = Number.isFinite(rawDur) && rawDur > 0
    ? Math.round(Math.max(0.5, Math.min(30, rawDur)) * 100) / 100
    : meta.defaultDuration;

  const seed = Number.isFinite(Number(options.seed)) ? Math.trunc(Number(options.seed)) : 1337;
  const countFrom = Number.isFinite(Number(options.countFrom)) ? Number(options.countFrom) : 3;
  const countTo = Number.isFinite(Number(options.countTo)) ? Number(options.countTo) : 0;

  return {
    presetId,
    format,
    width,
    height,
    duration,
    seed,
    title: clean(options.title || brand.name || 'Headline').slice(0, 120),
    subtitle: clean(options.subtitle || brand.tagline || '').slice(0, 140),
    label: clean(options.label || 'CHAPTER 01').slice(0, 48),
    handle: clean(options.handle || brand.handle || '').slice(0, 60),
    cta: clean(options.cta || brand.cta || 'Follow for more').slice(0, 100),
    brandName: brand.name,
    headingFont: brand.headingFont,
    bodyFont: brand.bodyFont,
    palette: brand.palette,
    countFrom,
    countTo,
  };
}

/**
 * Draw a single deterministic frame at `timeSeconds` directly onto a 2D canvas context
 * (used by MotionPresetModal for CSP-safe, zero-flicker live preview without inline iframe scripts).
 */
export function renderMotionPresetFrame(ctx, presetId, options = {}, timeSeconds = 0) {
  if (!ctx) return;
  const CFG = resolveMotionPresetConfig(presetId, options);
  const W = CFG.width;
  const H = CFG.height;
  const vertical = CFG.format === 'vertical';
  const t = Math.max(0, Math.min(CFG.duration, Number(timeSeconds) || 0));

  const mulberry32 = (seed) => {
    let a = seed >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let x = Math.imul(a ^ (a >>> 15), 1 | a);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  };
  const clamp01 = (v) => (v < 0 ? 0 : (v > 1 ? 1 : v));
  const easeOutCubic = (p) => { const q = 1 - clamp01(p); return 1 - q * q * q; };
  const easeInOutCubic = (p) => { const q = clamp01(p); return q < 0.5 ? 4 * q * q * q : 1 - Math.pow(-2 * q + 2, 3) / 2; };
  const hexRgba = (hex, alpha) => {
    const cleanHex = String(hex || '#FFFFFF').replace('#', '');
    let r = parseInt(cleanHex.slice(0, 2), 16);
    let g = parseInt(cleanHex.slice(2, 4), 16);
    let b = parseInt(cleanHex.slice(4, 6), 16);
    if (Number.isNaN(r)) r = 255;
    if (Number.isNaN(g)) g = 255;
    if (Number.isNaN(b)) b = 255;
    return `rgba(${r},${g},${b},${alpha})`;
  };
  const roundRect = (x, y, w, h, r) => {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  };
  const fontSpec = (weight, size, family) => `${weight} ${Math.round(size)}px "${family}", Arial, sans-serif`;
  const envelope = (sec, dur, enterSec, exitSec) => {
    const eIn = enterSec > 0 ? easeOutCubic(sec / enterSec) : 1;
    const eOut = exitSec > 0 ? easeOutCubic((dur - sec) / exitSec) : 1;
    return Math.min(eIn, eOut);
  };
  const wrapLines = (text, maxWidth) => {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) current = candidate;
      else { lines.push(current); current = words[i]; }
    }
    lines.push(current);
    return lines.slice(0, 3);
  };

  const rng = mulberry32(CFG.seed);
  const motes = [];
  for (let m = 0; m < 18; m += 1) {
    motes.push({ x: rng(), y: rng(), r: 2 + rng() * 5, vx: (rng() - 0.5) * 0.04, vy: -0.02 - rng() * 0.04, alpha: 0.15 + rng() * 0.35 });
  }
  const drawMotes = (env, cx, cy, spreadX, spreadY) => {
    ctx.save();
    for (const pt of motes) {
      const px = cx + ((pt.x - 0.5) + pt.vx * t) * spreadX;
      const py = cy + ((pt.y - 0.5) + pt.vy * t) * spreadY;
      ctx.fillStyle = hexRgba(CFG.palette.primary, pt.alpha * env);
      ctx.beginPath();
      ctx.arc(px, py, pt.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  ctx.clearRect(0, 0, W, H);

  if (CFG.presetId === 'hook-title') {
    const env = envelope(t, CFG.duration, 0.55, 0.45);
    const slide = (1 - easeOutCubic(t / 0.55)) * 42;
    const safeY = vertical ? H * 0.42 : H * 0.46;
    const maxTextW = W * (vertical ? 0.80 : 0.72);
    drawMotes(env, W * 0.5, safeY, maxTextW, H * 0.28);
    ctx.save();
    ctx.globalAlpha = env;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (CFG.label) {
      const pillSize = vertical ? 30 : 24;
      ctx.font = fontSpec('700', pillSize, CFG.bodyFont);
      const lblW = ctx.measureText(CFG.label).width + 44;
      const lblH = pillSize + 20;
      const lblY = safeY - (vertical ? 150 : 120) + slide * 0.5;
      ctx.fillStyle = hexRgba(CFG.palette.background, 0.84);
      roundRect(W * 0.5 - lblW / 2, lblY - lblH / 2, lblW, lblH, lblH / 2);
      ctx.fill();
      ctx.strokeStyle = hexRgba(CFG.palette.primary, 0.9);
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = CFG.palette.primary;
      ctx.fillText(CFG.label, W * 0.5, lblY + 1);
    }
    const titleSize = vertical ? 86 : 92;
    ctx.font = fontSpec('800', titleSize, CFG.headingFont);
    const lines = wrapLines(CFG.title, maxTextW);
    const lineHeight = titleSize * 1.12;
    const topY = safeY - ((lines.length - 1) * lineHeight) / 2 + slide;
    ctx.shadowColor = hexRgba(CFG.palette.background, 0.88);
    ctx.shadowBlur = 24;
    ctx.fillStyle = CFG.palette.text;
    for (let i = 0; i < lines.length; i += 1) ctx.fillText(lines[i], W * 0.5, topY + i * lineHeight);
    ctx.shadowBlur = 0;
    const barW = Math.min(maxTextW * 0.55, 380) * easeInOutCubic(Math.min(1, t / 0.65));
    const barY = topY + (lines.length - 0.5) * lineHeight + 22;
    ctx.fillStyle = CFG.palette.primary;
    roundRect(W * 0.5 - barW / 2, barY, barW, 8, 4);
    ctx.fill();
    if (CFG.subtitle) {
      const subSize = vertical ? 36 : 32;
      ctx.font = fontSpec('600', subSize, CFG.bodyFont);
      ctx.fillStyle = hexRgba(CFG.palette.text, 0.92);
      ctx.fillText(CFG.subtitle, W * 0.5, barY + 52);
    }
    ctx.restore();
  } else if (CFG.presetId === 'lower-third') {
    const enter = easeOutCubic(t / 0.5);
    const env = envelope(t, CFG.duration, 0.45, 0.45);
    const xBase = vertical ? W * 0.08 : W * 0.07;
    const yBase = vertical ? H * 0.66 : H * 0.78;
    const maxW = W * (vertical ? 0.84 : 0.54);
    ctx.save();
    ctx.globalAlpha = env;
    const titleSize = vertical ? 46 : 42;
    const subSize = vertical ? 28 : 24;
    ctx.font = fontSpec('800', titleSize, CFG.headingFont);
    const titleW = ctx.measureText(CFG.title).width;
    ctx.font = fontSpec('600', subSize, CFG.bodyFont);
    const subText = CFG.subtitle || CFG.handle || CFG.brandName;
    const subW = subText ? ctx.measureText(subText).width : 0;
    const boxW = Math.min(maxW, Math.max(titleW, subW) + 84);
    const boxH = subText ? (vertical ? 142 : 122) : (vertical ? 96 : 84);
    const offsetX = (1 - enter) * -60;
    ctx.fillStyle = hexRgba(CFG.palette.background, 0.88);
    roundRect(xBase + offsetX, yBase, boxW, boxH, 14);
    ctx.fill();
    ctx.fillStyle = CFG.palette.primary;
    roundRect(xBase + offsetX, yBase, 10, boxH, 5);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = fontSpec('800', titleSize, CFG.headingFont);
    ctx.fillStyle = CFG.palette.text;
    ctx.fillText(CFG.title, xBase + offsetX + 34, yBase + (subText ? boxH * 0.37 : boxH * 0.5), boxW - 56);
    if (subText) {
      ctx.font = fontSpec('600', subSize, CFG.bodyFont);
      ctx.fillStyle = CFG.palette.accent;
      ctx.fillText(subText, xBase + offsetX + 34, yBase + boxH * 0.72, boxW - 56);
    }
    ctx.restore();
  } else if (CFG.presetId === 'chapter-countdown') {
    const env = envelope(t, CFG.duration, 0.4, 0.4);
    const p = clamp01(t / Math.max(0.01, CFG.duration));
    const cx = W * 0.5;
    const cy = vertical ? H * 0.47 : H * 0.50;
    const radius = vertical ? 175 : 155;
    ctx.save();
    ctx.globalAlpha = env;
    ctx.fillStyle = hexRgba(CFG.palette.background, 0.84);
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = hexRgba(CFG.palette.secondary, 0.9);
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = CFG.palette.primary;
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - p));
    ctx.stroke();
    const rawVal = CFG.countFrom + (CFG.countTo - CFG.countFrom) * p;
    const down = CFG.countTo < CFG.countFrom;
    const shown = down ? Math.ceil(rawVal - 1e-6) : Math.floor(rawVal + 1e-6);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = fontSpec('800', vertical ? 150 : 136, CFG.headingFont);
    ctx.fillStyle = CFG.palette.text;
    ctx.fillText(String(shown), cx, cy + 6);
    if (CFG.label) {
      ctx.font = fontSpec('700', vertical ? 34 : 28, CFG.bodyFont);
      ctx.fillStyle = CFG.palette.primary;
      ctx.fillText(CFG.label, cx, cy - radius - 58);
    }
    if (CFG.title) {
      ctx.font = fontSpec('700', vertical ? 44 : 38, CFG.bodyFont);
      ctx.fillStyle = CFG.palette.text;
      ctx.fillText(CFG.title, cx, cy + radius + 68, W * 0.8);
    }
    ctx.restore();
  } else if (CFG.presetId === 'logo-end-card') {
    const env = envelope(t, CFG.duration, 0.55, 0.45);
    const scale = 0.88 + 0.12 * easeOutCubic(t / 0.55);
    const cx = W * 0.5;
    const cy = vertical ? H * 0.46 : H * 0.48;
    drawMotes(env, cx, cy, W * 0.7, H * 0.4);
    ctx.save();
    ctx.globalAlpha = env;
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    const cardW = vertical ? 780 : 860;
    const cardH = vertical ? 540 : 440;
    ctx.fillStyle = hexRgba(CFG.palette.background, 0.88);
    roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 28);
    ctx.fill();
    ctx.strokeStyle = hexRgba(CFG.palette.primary, 0.75);
    ctx.lineWidth = 3;
    ctx.stroke();
    const words = String(CFG.brandName || 'B').split(/\s+/).filter(Boolean);
    const mono = (words.length >= 2 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
    const emblemY = -cardH * 0.24;
    ctx.fillStyle = CFG.palette.primary;
    ctx.beginPath();
    ctx.arc(0, emblemY, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = fontSpec('800', 48, CFG.headingFont);
    ctx.fillStyle = CFG.palette.background;
    ctx.fillText(mono, 0, emblemY + 2);
    ctx.font = fontSpec('800', vertical ? 64 : 58, CFG.headingFont);
    ctx.fillStyle = CFG.palette.text;
    ctx.fillText(CFG.brandName, 0, 22, cardW - 80);
    if (CFG.handle) {
      ctx.font = fontSpec('600', 30, CFG.bodyFont);
      ctx.fillStyle = CFG.palette.accent;
      ctx.fillText(CFG.handle, 0, 82, cardW - 80);
    }
    if (CFG.cta) {
      ctx.font = fontSpec('700', 28, CFG.bodyFont);
      const ctaW = Math.min(cardW - 80, ctx.measureText(CFG.cta).width + 64);
      const ctaY = cardH * 0.34;
      ctx.fillStyle = CFG.palette.primary;
      roundRect(-ctaW / 2, ctaY - 28, ctaW, 56, 28);
      ctx.fill();
      ctx.fillStyle = CFG.palette.background;
      ctx.fillText(CFG.cta, 0, ctaY + 1, ctaW - 24);
    }
    ctx.restore();
  }
}

/**
 * Build a deterministic, self-contained, zero-network transparent canvas HTML page for one of the 4 presets.
 */
export function buildMotionPresetHtml(presetId, options = {}) {
  const cfg = resolveMotionPresetConfig(presetId, options);
  const { width, height } = cfg;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; }
  canvas { display: block; width: 100%; height: 100%; background: transparent; }
</style>
</head>
<body>
<canvas id="stage" width="${width}" height="${height}"></canvas>
<script>
(function () {
  var CFG = ${safeInlineJson(cfg)};
  var canvas = document.getElementById('stage');
  var ctx = canvas.getContext('2d');
  var W = CFG.width;
  var H = CFG.height;
  var vertical = CFG.format === 'vertical';

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function easeOutCubic(p) { var q = 1 - clamp01(p); return 1 - q * q * q; }
  function easeInOutCubic(p) {
    var q = clamp01(p);
    return q < 0.5 ? 4 * q * q * q : 1 - Math.pow(-2 * q + 2, 3) / 2;
  }

  function hexRgba(hex, alpha) {
    var cleanHex = String(hex || '#FFFFFF').replace('#', '');
    var r = parseInt(cleanHex.slice(0, 2), 16);
    var g = parseInt(cleanHex.slice(2, 4), 16);
    var b = parseInt(cleanHex.slice(4, 6), 16);
    if (isNaN(r)) r = 255;
    if (isNaN(g)) g = 255;
    if (isNaN(b)) b = 255;
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  function roundRect(x, y, w, h, r) {
    var radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function fontSpec(weight, size, family) {
    return weight + ' ' + Math.round(size) + 'px "' + family + '", Arial, sans-serif';
  }

  function envelope(t, dur, enterSec, exitSec) {
    var eIn = enterSec > 0 ? easeOutCubic(t / enterSec) : 1;
    var eOut = exitSec > 0 ? easeOutCubic((dur - t) / exitSec) : 1;
    return Math.min(eIn, eOut);
  }

  function wrapLines(text, maxWidth) {
    var words = String(text || '').split(/\\s+/).filter(Boolean);
    if (!words.length) return [];
    var lines = [];
    var current = words[0];
    for (var i = 1; i < words.length; i += 1) {
      var candidate = current + ' ' + words[i];
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
    return lines.slice(0, 3);
  }

  // Pre-seeded ambient dust motes for deterministic motion across seek(t) calls.
  var rng = mulberry32(CFG.seed);
  var motes = [];
  for (var m = 0; m < 18; m += 1) {
    motes.push({
      x: rng(),
      y: rng(),
      r: 2 + rng() * 5,
      vx: (rng() - 0.5) * 0.04,
      vy: -0.02 - rng() * 0.04,
      alpha: 0.15 + rng() * 0.35
    });
  }

  function drawMotes(t, env, cx, cy, spreadX, spreadY) {
    ctx.save();
    for (var i = 0; i < motes.length; i += 1) {
      var pt = motes[i];
      var px = cx + ((pt.x - 0.5) + pt.vx * t) * spreadX;
      var py = cy + ((pt.y - 0.5) + pt.vy * t) * spreadY;
      ctx.fillStyle = hexRgba(CFG.palette.primary, pt.alpha * env);
      ctx.beginPath();
      ctx.arc(px, py, pt.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawHookTitle(t, dur) {
    var env = envelope(t, dur, 0.55, 0.45);
    var slide = (1 - easeOutCubic(t / 0.55)) * 42;
    var safeY = vertical ? H * 0.42 : H * 0.46;
    var maxTextW = W * (vertical ? 0.80 : 0.72);

    drawMotes(t, env, W * 0.5, safeY, maxTextW, H * 0.28);

    ctx.save();
    ctx.globalAlpha = env;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (CFG.label) {
      var pillSize = vertical ? 30 : 24;
      ctx.font = fontSpec('700', pillSize, CFG.bodyFont);
      var lblW = ctx.measureText(CFG.label).width + 44;
      var lblH = pillSize + 20;
      var lblY = safeY - (vertical ? 150 : 120) + slide * 0.5;
      ctx.fillStyle = hexRgba(CFG.palette.background, 0.84);
      roundRect(W * 0.5 - lblW / 2, lblY - lblH / 2, lblW, lblH, lblH / 2);
      ctx.fill();
      ctx.strokeStyle = hexRgba(CFG.palette.primary, 0.9);
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = CFG.palette.primary;
      ctx.fillText(CFG.label, W * 0.5, lblY + 1);
    }

    var titleSize = vertical ? 86 : 92;
    ctx.font = fontSpec('800', titleSize, CFG.headingFont);
    var lines = wrapLines(CFG.title, maxTextW);
    var lineHeight = titleSize * 1.12;
    var topY = safeY - ((lines.length - 1) * lineHeight) / 2 + slide;

    ctx.shadowColor = hexRgba(CFG.palette.background, 0.88);
    ctx.shadowBlur = 24;
    ctx.fillStyle = CFG.palette.text;
    for (var i = 0; i < lines.length; i += 1) {
      ctx.fillText(lines[i], W * 0.5, topY + i * lineHeight);
    }
    ctx.shadowBlur = 0;

    var barW = Math.min(maxTextW * 0.55, 380) * easeInOutCubic(Math.min(1, t / 0.65));
    var barY = topY + (lines.length - 0.5) * lineHeight + 22;
    ctx.fillStyle = CFG.palette.primary;
    roundRect(W * 0.5 - barW / 2, barY, barW, 8, 4);
    ctx.fill();

    if (CFG.subtitle) {
      var subSize = vertical ? 36 : 32;
      ctx.font = fontSpec('600', subSize, CFG.bodyFont);
      ctx.fillStyle = hexRgba(CFG.palette.text, 0.92);
      ctx.fillText(CFG.subtitle, W * 0.5, barY + 52);
    }
    ctx.restore();
  }

  function drawLowerThird(t, dur) {
    var enter = easeOutCubic(t / 0.5);
    var env = envelope(t, dur, 0.45, 0.45);
    var xBase = vertical ? W * 0.08 : W * 0.07;
    var yBase = vertical ? H * 0.66 : H * 0.78;
    var maxW = W * (vertical ? 0.84 : 0.54);

    ctx.save();
    ctx.globalAlpha = env;

    var titleSize = vertical ? 46 : 42;
    var subSize = vertical ? 28 : 24;
    ctx.font = fontSpec('800', titleSize, CFG.headingFont);
    var titleW = ctx.measureText(CFG.title).width;
    ctx.font = fontSpec('600', subSize, CFG.bodyFont);
    var subText = CFG.subtitle || CFG.handle || CFG.brandName;
    var subW = subText ? ctx.measureText(subText).width : 0;

    var boxW = Math.min(maxW, Math.max(titleW, subW) + 84);
    var boxH = subText ? (vertical ? 142 : 122) : (vertical ? 96 : 84);
    var offsetX = (1 - enter) * -60;

    ctx.fillStyle = hexRgba(CFG.palette.background, 0.88);
    roundRect(xBase + offsetX, yBase, boxW, boxH, 14);
    ctx.fill();

    ctx.fillStyle = CFG.palette.primary;
    roundRect(xBase + offsetX, yBase, 10, boxH, 5);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = fontSpec('800', titleSize, CFG.headingFont);
    ctx.fillStyle = CFG.palette.text;
    ctx.fillText(CFG.title, xBase + offsetX + 34, yBase + (subText ? boxH * 0.37 : boxH * 0.5), boxW - 56);

    if (subText) {
      ctx.font = fontSpec('600', subSize, CFG.bodyFont);
      ctx.fillStyle = CFG.palette.accent;
      ctx.fillText(subText, xBase + offsetX + 34, yBase + boxH * 0.72, boxW - 56);
    }
    ctx.restore();
  }

  function drawChapterCountdown(t, dur) {
    var env = envelope(t, dur, 0.4, 0.4);
    var p = clamp01(t / Math.max(0.01, dur));
    var cx = W * 0.5;
    var cy = vertical ? H * 0.47 : H * 0.50;
    var radius = vertical ? 175 : 155;

    ctx.save();
    ctx.globalAlpha = env;

    // Backing disc
    ctx.fillStyle = hexRgba(CFG.palette.background, 0.84);
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 24, 0, Math.PI * 2);
    ctx.fill();

    // Track ring
    ctx.strokeStyle = hexRgba(CFG.palette.secondary, 0.9);
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    // Progress arc
    ctx.strokeStyle = CFG.palette.primary;
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - p));
    ctx.stroke();

    var rawVal = CFG.countFrom + (CFG.countTo - CFG.countFrom) * p;
    var down = CFG.countTo < CFG.countFrom;
    var shown = down ? Math.ceil(rawVal - 1e-6) : Math.floor(rawVal + 1e-6);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = fontSpec('800', vertical ? 150 : 136, CFG.headingFont);
    ctx.fillStyle = CFG.palette.text;
    ctx.fillText(String(shown), cx, cy + 6);

    if (CFG.label) {
      ctx.font = fontSpec('700', vertical ? 34 : 28, CFG.bodyFont);
      ctx.fillStyle = CFG.palette.primary;
      ctx.fillText(CFG.label, cx, cy - radius - 58);
    }
    if (CFG.title) {
      ctx.font = fontSpec('700', vertical ? 44 : 38, CFG.bodyFont);
      ctx.fillStyle = CFG.palette.text;
      ctx.fillText(CFG.title, cx, cy + radius + 68, W * 0.8);
    }
    ctx.restore();
  }

  function drawLogoEndCard(t, dur) {
    var env = envelope(t, dur, 0.55, 0.45);
    var scale = 0.88 + 0.12 * easeOutCubic(t / 0.55);
    var cx = W * 0.5;
    var cy = vertical ? H * 0.46 : H * 0.48;

    drawMotes(t, env, cx, cy, W * 0.7, H * 0.4);

    ctx.save();
    ctx.globalAlpha = env;
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    var cardW = vertical ? 780 : 860;
    var cardH = vertical ? 540 : 440;
    ctx.fillStyle = hexRgba(CFG.palette.background, 0.88);
    roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 28);
    ctx.fill();
    ctx.strokeStyle = hexRgba(CFG.palette.primary, 0.75);
    ctx.lineWidth = 3;
    ctx.stroke();

    // Monogram emblem
    var words = String(CFG.brandName || 'B').split(/\\s+/).filter(Boolean);
    var mono = (words.length >= 2 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
    var emblemY = -cardH * 0.24;
    ctx.fillStyle = CFG.palette.primary;
    ctx.beginPath();
    ctx.arc(0, emblemY, 56, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = fontSpec('800', 48, CFG.headingFont);
    ctx.fillStyle = CFG.palette.background;
    ctx.fillText(mono, 0, emblemY + 2);

    ctx.font = fontSpec('800', vertical ? 64 : 58, CFG.headingFont);
    ctx.fillStyle = CFG.palette.text;
    ctx.fillText(CFG.brandName, 0, 22, cardW - 80);

    if (CFG.handle) {
      ctx.font = fontSpec('600', 30, CFG.bodyFont);
      ctx.fillStyle = CFG.palette.accent;
      ctx.fillText(CFG.handle, 0, 82, cardW - 80);
    }

    if (CFG.cta) {
      ctx.font = fontSpec('700', 28, CFG.bodyFont);
      var ctaW = Math.min(cardW - 80, ctx.measureText(CFG.cta).width + 64);
      var ctaY = cardH * 0.34;
      ctx.fillStyle = CFG.palette.primary;
      roundRect(-ctaW / 2, ctaY - 28, ctaW, 56, 28);
      ctx.fill();
      ctx.fillStyle = CFG.palette.background;
      ctx.fillText(CFG.cta, 0, ctaY + 1, ctaW - 24);
    }
    ctx.restore();
  }

  window.DUR = CFG.duration;
  window.seek = function seek(timeSeconds) {
    var t = Math.max(0, Math.min(CFG.duration, Number(timeSeconds) || 0));
    ctx.clearRect(0, 0, W, H);
    if (CFG.presetId === 'hook-title') drawHookTitle(t, CFG.duration);
    else if (CFG.presetId === 'lower-third') drawLowerThird(t, CFG.duration);
    else if (CFG.presetId === 'chapter-countdown') drawChapterCountdown(t, CFG.duration);
    else if (CFG.presetId === 'logo-end-card') drawLogoEndCard(t, CFG.duration);
  };
  window.READY = true;
  window.seek(0);
})();
</script>
</body>
</html>`;
}
