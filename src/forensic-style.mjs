// 7-Layer Forensic Visual Style (style.json) schema, validator, Brand-Capture CSS/HTML token extractor,
// and deterministic prompt/token injectors for Qwen-Image 2512, Motion Shorts, and Studio Thumbnails.
// Pure ESM module: zero Electron, Node, or external dependencies.

export const FORENSIC_STYLE_LAYERS = Object.freeze([
  'medium',
  'palette',
  'lighting_and_atmosphere',
  'composition_and_camera',
  'materials_and_geometry',
  'typography',
  'reproduction_guardrails',
]);

export const FORENSIC_COLOR_ROLES = Object.freeze([
  'ground',
  'surface',
  'primary_ink',
  'secondary_ink',
  'accent',
]);

export const FORENSIC_EXTRACTION_PROMPT = [
  'Perform a forensic visual style extraction of the attached image and output a single valid JSON object.',
  '',
  'Rules:',
  '1. Strip ALL subject matter (no objects, people, brands, or text copy from the image).',
  '2. Use concrete and measurable descriptors only (never vague adjectives like "modern", "clean", or "aesthetic").',
  '3. Set any absent layer/field to null — never guess.',
  '',
  'Return this exact 7-layer JSON schema:',
  '{ "medium": { "classification", "rendering_technique", "era_or_movement" },',
  '  "palette": { "polarity", "temperature", "colors": [{ "role", "hex", "dominance_pct" }], "saturation_ceiling", "banned_hues": [] },',
  '  "lighting_and_atmosphere": { "key_light_direction", "shadows", "highlights_and_glow", "texture_and_grain" },',
  '  "composition_and_camera": { "aspect_ratio", "layout_grammar", "focal_hierarchy", "depth_and_lens", "negative_space_ratio" },',
  '  "materials_and_geometry": { "surfaces", "shapes_and_edges", "icon_and_line_style" },',
  '  "typography": { "primary_font_feel", "secondary_and_mono", "text_treatment" },',
  '  "reproduction_guardrails": { "must_preserve": [], "never_do": [], "style_prompt_seed": "" } }',
].join('\n');

const HEX_RE = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;
const SHORT_HEX_RE = /^#([0-9A-Fa-f])([0-9A-Fa-f])([0-9A-Fa-f])$/;

const cleanStr = (v, max = 600) => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

const cleanList = (v, maxItems = 24, maxLen = 220) => {
  if (!Array.isArray(v)) return [];
  const out = [];
  const seen = new Set();
  for (const item of v) {
    const s = cleanStr(item, maxLen);
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
};

export function normalizeHexColor(raw) {
  const s = String(raw ?? '').trim();
  if (HEX_RE.test(s)) return s.toUpperCase();
  const short = SHORT_HEX_RE.exec(s);
  if (short) {
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
  }
  return null;
}

function hexLuminance(hex) {
  const h = normalizeHexColor(hex);
  if (!h) return 0.5;
  const r = parseInt(h.slice(1, 3), 16) / 255;
  const g = parseInt(h.slice(3, 5), 16) / 255;
  const b = parseInt(h.slice(5, 7), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function parseStyleInput(input) {
  if (input === null || input === undefined || input === '') return { parsed: null, parseError: null };
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input);
      return { parsed, parseError: null };
    } catch (err) {
      return { parsed: null, parseError: `style.json is not valid JSON: ${err.message}` };
    }
  }
  if (typeof input === 'object' && !Array.isArray(input)) {
    return { parsed: input, parseError: null };
  }
  return { parsed: null, parseError: 'style.json must be a JSON object.' };
}

/**
 * Validates a 7-layer forensic style.json object (or JSON string).
 * Returns `{ ok, errors, warnings, stats }`.
 */
export function validateForensicStyle(input) {
  const { parsed, parseError } = parseStyleInput(input);
  if (parseError) {
    return { ok: false, errors: [parseError], warnings: [], stats: null };
  }
  if (!parsed) {
    return { ok: false, errors: ['style.json is empty.'], warnings: [], stats: null };
  }

  const errors = [];
  const warnings = [];
  let presentLayers = 0;

  for (const layer of FORENSIC_STYLE_LAYERS) {
    const val = parsed[layer];
    if (val === undefined) {
      errors.push(`Missing required forensic style layer "${layer}".`);
    } else if (val !== null && (typeof val !== 'object' || Array.isArray(val))) {
      errors.push(`Layer "${layer}" must be an object or null.`);
    } else {
      presentLayers += 1;
    }
  }

  let dominanceSum = 0;
  let colorCount = 0;
  let bannedHueCount = 0;

  if (!parsed.palette || typeof parsed.palette !== 'object' || Array.isArray(parsed.palette)) {
    errors.push('palette layer is required and must be an object with colors.');
  } else {
    const colors = parsed.palette.colors;
    if (!Array.isArray(colors) || colors.length === 0) {
      errors.push('palette.colors must be a non-empty array of { role, hex, dominance_pct } entries.');
    } else {
      for (let i = 0; i < colors.length; i += 1) {
        const entry = colors[i];
        if (!entry || typeof entry !== 'object') {
          errors.push(`palette.colors[${i}] must be an object.`);
          continue;
        }
        if (!normalizeHexColor(entry.hex)) {
          errors.push(`palette.colors[${i}].hex must be a valid hex colour like #F4F4F4.`);
        }
        const pct = Number(entry.dominance_pct);
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
          errors.push(`palette.colors[${i}].dominance_pct must be between 0 and 100.`);
        } else {
          dominanceSum += pct;
        }
        colorCount += 1;
      }
      dominanceSum = Math.round(dominanceSum * 100) / 100;
      if (colorCount > 0 && (dominanceSum < 95 || dominanceSum > 105)) {
        warnings.push(`palette.colors dominance_pct sums to ${dominanceSum}% (expected ~100%).`);
      }
    }

    if (parsed.palette.banned_hues !== undefined && parsed.palette.banned_hues !== null && !Array.isArray(parsed.palette.banned_hues)) {
      errors.push('palette.banned_hues must be an array of hue names.');
    } else if (Array.isArray(parsed.palette.banned_hues)) {
      bannedHueCount = parsed.palette.banned_hues.filter((h) => cleanStr(h, 40)).length;
    }
  }

  let seedWords = 0;
  if (!parsed.reproduction_guardrails || typeof parsed.reproduction_guardrails !== 'object' || Array.isArray(parsed.reproduction_guardrails)) {
    errors.push('reproduction_guardrails layer is required and must include style_prompt_seed.');
  } else {
    const seed = cleanStr(parsed.reproduction_guardrails.style_prompt_seed, 800);
    if (!seed) {
      errors.push('reproduction_guardrails.style_prompt_seed is required.');
    } else {
      seedWords = seed.split(/\s+/).filter(Boolean).length;
      if (seedWords < 8) {
        warnings.push(`style_prompt_seed is very short (${seedWords} words); aim for ~30-50 dense words.`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      layers: presentLayers,
      colorCount,
      dominanceSum,
      bannedHueCount,
      seedWords,
    },
  };
}

/**
 * Normalizes a 7-layer forensic style.json object into a safe, deterministic record (or null when empty).
 */
export function normalizeForensicStyle(input) {
  const { parsed, parseError } = parseStyleInput(input);
  if (parseError || !parsed) return null;

  const obj = (val) => (val && typeof val === 'object' && !Array.isArray(val) ? val : null);

  const mediumRaw = obj(parsed.medium);
  const paletteRaw = obj(parsed.palette);
  const lightRaw = obj(parsed.lighting_and_atmosphere);
  const compRaw = obj(parsed.composition_and_camera);
  const matRaw = obj(parsed.materials_and_geometry);
  const typoRaw = obj(parsed.typography);
  const guardRaw = obj(parsed.reproduction_guardrails);

  const normColors = Array.isArray(paletteRaw?.colors)
    ? paletteRaw.colors
      .map((entry) => {
        if (!entry || typeof entry !== 'object') return null;
        const hex = normalizeHexColor(entry.hex);
        if (!hex) return null;
        const rawRole = cleanStr(entry.role, 32)?.toLowerCase() || 'surface';
        const role = FORENSIC_COLOR_ROLES.includes(rawRole) ? rawRole : rawRole;
        const pctNum = Number(entry.dominance_pct);
        const dominance_pct = Number.isFinite(pctNum)
          ? Math.round(Math.max(0, Math.min(100, pctNum)) * 100) / 100
          : 0;
        return { role, hex, dominance_pct };
      })
      .filter(Boolean)
      .slice(0, 16)
    : [];

  return {
    medium: mediumRaw
      ? {
          classification: cleanStr(mediumRaw.classification, 64),
          rendering_technique: cleanStr(mediumRaw.rendering_technique, 400),
          era_or_movement: cleanStr(mediumRaw.era_or_movement, 300),
        }
      : null,
    palette: paletteRaw
      ? {
          polarity: cleanStr(paletteRaw.polarity, 32),
          temperature: cleanStr(paletteRaw.temperature, 32),
          colors: normColors,
          saturation_ceiling: cleanStr(paletteRaw.saturation_ceiling, 32),
          banned_hues: cleanList(paletteRaw.banned_hues, 32, 48),
        }
      : null,
    lighting_and_atmosphere: lightRaw
      ? {
          key_light_direction: cleanStr(lightRaw.key_light_direction, 300),
          shadows: cleanStr(lightRaw.shadows, 300),
          highlights_and_glow: cleanStr(lightRaw.highlights_and_glow, 300),
          texture_and_grain: cleanStr(lightRaw.texture_and_grain, 300),
        }
      : null,
    composition_and_camera: compRaw
      ? {
          aspect_ratio: cleanStr(compRaw.aspect_ratio, 32),
          layout_grammar: cleanStr(compRaw.layout_grammar, 400),
          focal_hierarchy: cleanStr(compRaw.focal_hierarchy, 400),
          depth_and_lens: cleanStr(compRaw.depth_and_lens, 300),
          negative_space_ratio: cleanStr(compRaw.negative_space_ratio, 300),
        }
      : null,
    materials_and_geometry: matRaw
      ? {
          surfaces: cleanStr(matRaw.surfaces, 300),
          shapes_and_edges: cleanStr(matRaw.shapes_and_edges, 300),
          icon_and_line_style: cleanStr(matRaw.icon_and_line_style, 300),
        }
      : null,
    typography: typoRaw
      ? {
          primary_font_feel: cleanStr(typoRaw.primary_font_feel, 300),
          secondary_and_mono: cleanStr(typoRaw.secondary_and_mono, 300),
          text_treatment: cleanStr(typoRaw.text_treatment, 300),
        }
      : null,
    reproduction_guardrails: guardRaw
      ? {
          must_preserve: cleanList(guardRaw.must_preserve, 12, 260),
          never_do: cleanList(guardRaw.never_do, 12, 260),
          style_prompt_seed: cleanStr(guardRaw.style_prompt_seed, 800),
        }
      : null,
  };
}

/**
 * Extracts Brand Kit palette swatches, CSS custom properties, and negative guardrails
 * from a 7-layer forensic style.json object.
 */
export function extractStyleTokens(styleInput) {
  const style = normalizeForensicStyle(styleInput);
  if (!style) return null;

  const colors = Array.isArray(style.palette?.colors) ? style.palette.colors : [];
  const byRole = (role) => colors.filter((c) => c.role === role).sort((a, b) => b.dominance_pct - a.dominance_pct);

  const ground = byRole('ground')[0]?.hex || colors[0]?.hex || '#0E1015';
  const surfaces = byRole('surface');
  const surface = surfaces[0]?.hex || ground;
  const surfaceWell = surfaces[1]?.hex || surface;
  const primaryInk = byRole('primary_ink')[0]?.hex || (hexLuminance(ground) > 0.5 ? '#111111' : '#FFFFFF');
  const secondaryInk = byRole('secondary_ink')[0]?.hex || primaryInk;
  const accents = byRole('accent');
  // Surgical accent (smaller dominance or most saturated) is primary CTA; softer tint is accent-tint.
  const sortedAccentsBySat = [...accents].sort((a, b) => a.dominance_pct - b.dominance_pct);
  const accentPrimary = sortedAccentsBySat[0]?.hex || accents[0]?.hex || primaryInk;
  const accentTint = sortedAccentsBySat[1]?.hex || accents[0]?.hex || accentPrimary;

  const polarity = style.palette?.polarity || (hexLuminance(ground) > 0.5 ? 'light' : 'dark');
  const temperature = style.palette?.temperature || 'neutral';
  const bannedHues = style.palette?.banned_hues || [];
  const stylePromptSeed = style.reproduction_guardrails?.style_prompt_seed || '';
  const mustPreserve = style.reproduction_guardrails?.must_preserve || [];
  const neverDo = style.reproduction_guardrails?.never_do || [];

  const negativeBits = [];
  if (bannedHues.length) {
    negativeBits.push(`banned hues: ${bannedHues.join(', ')}`);
  }
  for (const item of neverDo.slice(0, 5)) {
    negativeBits.push(item.replace(/^never\s+/i, '').replace(/\.$/, ''));
  }

  return {
    polarity,
    temperature,
    palette: {
      primary: accentPrimary,
      secondary: surfaceWell,
      background: ground,
      text: primaryInk,
      accent: accentTint !== accentPrimary ? accentTint : accentPrimary,
    },
    cssVars: {
      '--sj-ground': ground,
      '--sj-surface': surface,
      '--sj-surface-well': surfaceWell,
      '--sj-ink-primary': primaryInk,
      '--sj-ink-secondary': secondaryInk,
      '--sj-accent': accentPrimary,
      '--sj-accent-tint': accentTint,
      '--sj-polarity': polarity,
      '--sj-temperature': temperature,
    },
    bannedHues,
    stylePromptSeed,
    mustPreserve,
    neverDo,
    negativePrompt: negativeBits.join('; '),
  };
}

/**
 * Clean-room Brand-Capture Token Extractor (inspired by Apache-2.0 openmotion brand-capture pattern).
 * Extracts hex colours, CSS custom properties, font families, and corner radii from pasted CSS/HTML
 * with zero network calls, returning a Brand Kit palette patch + starter 7-layer style.json.
 */
export function captureBrandTokensFromCss(cssOrHtml = '', { name = '' } = {}) {
  const src = String(cssOrHtml ?? '');
  const hexCounts = new Map();
  const cssVars = {};

  for (const m of src.matchAll(/(--[a-z0-9_-]+)\s*:\s*([^;}\n]+)/gi)) {
    const varName = m[1].trim();
    const val = m[2].trim();
    if (varName && val && Object.keys(cssVars).length < 64) {
      cssVars[varName] = val;
    }
  }

  for (const m of src.matchAll(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)) {
    const hex = normalizeHexColor(m[0]);
    if (!hex) continue;
    hexCounts.set(hex, (hexCounts.get(hex) || 0) + 1);
  }

  const rankedHex = [...hexCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([hex, count]) => ({ hex, count, lum: hexLuminance(hex) }));

  const fonts = [];
  const seenFonts = new Set();
  for (const m of src.matchAll(/font-family\s*:\s*([^;}\n]+)/gi)) {
    for (const raw of m[1].split(',')) {
      const f = raw.replace(/['"]/g, '').trim();
      if (!f || /^(sans-serif|serif|monospace|system-ui|inherit|initial|var\()/i.test(f)) continue;
      const key = f.toLowerCase();
      if (!seenFonts.has(key)) {
        seenFonts.add(key);
        fonts.push(f);
      }
    }
  }

  const radii = [];
  for (const m of src.matchAll(/border-radius\s*:\s*(\d+(?:\.\d+)?px)/gi)) {
    if (!radii.includes(m[1])) radii.push(m[1]);
  }

  const pickByVar = (re, excludeRe = null) => {
    for (const [k, v] of Object.entries(cssVars)) {
      if (excludeRe && excludeRe.test(k)) continue;
      if (re.test(k)) {
        const h = normalizeHexColor(v);
        if (h) return h;
      }
    }
    return null;
  };

  const bgVar = pickByVar(/bg|background|ground|canvas/i);
  const surfaceVar = pickByVar(/surface|card|panel/i);
  const textVar = pickByVar(/text|ink|fg|foreground/i);
  const accentVar = pickByVar(/accent|brand|cta/i, /bg|background|surface/i)
    || pickByVar(/primary/i, /text|ink|fg|foreground|bg|background/i);

  const ground = bgVar || rankedHex[0]?.hex || '#0E1015';
  const isLight = hexLuminance(ground) > 0.5;
  const surface = surfaceVar || rankedHex.find((c) => c.hex !== ground && Math.abs(c.lum - hexLuminance(ground)) < 0.25)?.hex || ground;
  const text = textVar || rankedHex.find((c) => Math.abs(c.lum - hexLuminance(ground)) >= 0.45)?.hex || (isLight ? '#111111' : '#FFFFFF');
  const accent = accentVar || rankedHex.find((c) => c.hex !== ground && c.hex !== surface && c.hex !== text)?.hex || (isLight ? '#F23533' : '#E6B84C');

  const colors = [
    { role: 'ground', hex: ground, dominance_pct: 55 },
    { role: 'surface', hex: surface, dominance_pct: 25 },
    { role: 'primary_ink', hex: text, dominance_pct: 12 },
    { role: 'accent', hex: accent, dominance_pct: 8 },
  ];

  const primaryFont = fonts[0] || 'Geometric sans-serif';
  const radiusDesc = radii.length ? `${radii.slice(0, 3).join('/')} rounded corners` : '8-12px uniform rounded corners';
  const polarity = isLight ? 'light' : 'dark';
  const seed = `${isLight ? 'Light' : 'Dark'} flat digital UI on ${ground} ground, ${surface} surfaces, ${text} ${primaryFont} typography, and surgical ${accent} accents; ${radiusDesc}; zero off-brand hues.`;

  const styleJson = normalizeForensicStyle({
    medium: {
      classification: 'ui',
      rendering_technique: `Captured digital design system (${rankedHex.length} hex tokens, ${Object.keys(cssVars).length} CSS variables).`,
      era_or_movement: name ? `${name} brand design system` : 'Captured brand token system',
    },
    palette: {
      polarity,
      temperature: 'neutral',
      colors,
      saturation_ceiling: 'balanced',
      banned_hues: [],
    },
    lighting_and_atmosphere: {
      key_light_direction: 'Flat orthographic UI illumination.',
      shadows: 'Subtle neutral elevation shadows only.',
      highlights_and_glow: 'Flat surfaces with zero neon bloom.',
      texture_and_grain: 'Smooth digital vector finish.',
    },
    composition_and_camera: {
      aspect_ratio: 'responsive',
      layout_grammar: 'Modular grid aligned to brand token spacing.',
      focal_hierarchy: `Primary ${text} headline anchored by ${accent} accent callouts.`,
      depth_and_lens: 'Flat 2D orthographic plane.',
      negative_space_ratio: 'balanced',
    },
    materials_and_geometry: {
      surfaces: `Matte ${surface} surfaces over ${ground} ground.`,
      shapes_and_edges: radiusDesc,
      icon_and_line_style: 'Crisp monoline vector strokes.',
    },
    typography: {
      primary_font_feel: primaryFont,
      secondary_and_mono: fonts[1] || 'Monospace tabular labels',
      text_treatment: 'Clean left-aligned hierarchy.',
    },
    reproduction_guardrails: {
      must_preserve: [
        `${polarity} ground (${ground}) and ${surface} surfaces`,
        `Primary ink ${text} with ${accent} accent only`,
        `${radiusDesc} and ${primaryFont} typography`,
      ],
      never_do: [
        `Never invert polarity away from ${polarity} mode`,
        'Never introduce off-brand chromatic gradients',
      ],
      style_prompt_seed: seed,
    },
  });

  return {
    hexCount: rankedHex.length,
    cssVarCount: Object.keys(cssVars).length,
    fonts,
    radii,
    cssVars,
    palette: {
      primary: accent,
      secondary: surface,
      background: ground,
      text,
      accent,
    },
    styleJson,
  };
}

/**
 * Injects a 7-layer forensic style.json into an image generation prompt (Qwen-Image 2512, Flux, Gemini, etc.).
 * Prepends `reproduction_guardrails.style_prompt_seed` idempotently and returns structured negative guardrails.
 */
export function injectStyleIntoImagePrompt(prompt = '', styleInput = null, { model = 'qwen-image-2512', includeGuardrails = true } = {}) {
  const base = String(prompt ?? '').trim();
  const tokens = extractStyleTokens(styleInput);
  if (!tokens || !tokens.stylePromptSeed) {
    return {
      prompt: base,
      negativePrompt: '',
      bannedHues: [],
      model,
      applied: false,
    };
  }

  const seed = tokens.stylePromptSeed.trim();
  const alreadyHasSeed = base.toLowerCase().includes(seed.toLowerCase());
  let out = alreadyHasSeed ? base : (base ? `${seed} ${base}` : seed);

  if (includeGuardrails && tokens.bannedHues.length && !/banned hues|strictly exclude\b.*hues|zero\s+[a-z0-9/-]+\s+hues/i.test(out)) {
    out = `${out} Strictly exclude ${tokens.bannedHues.slice(0, 8).join(', ')} hues.`.trim();
  }

  return {
    prompt: out.replace(/\s+/g, ' ').trim(),
    negativePrompt: tokens.negativePrompt,
    bannedHues: tokens.bannedHues,
    model,
    applied: true,
  };
}

/**
 * Formats a concise deterministic style-lock rule block for Motion Shorts / Code-Drawn Shorts writers.
 */
export function formatMotionShortStyleLock(styleInput) {
  const style = normalizeForensicStyle(styleInput);
  const tokens = extractStyleTokens(style);
  if (!style || !tokens) return '';

  const colorSpec = (style.palette?.colors || [])
    .map((c) => `${c.role} ${c.hex} (${c.dominance_pct}%)`)
    .join(', ');
  const parts = [
    `Brand Forensic Style Lock (${tokens.polarity} / ${tokens.temperature}): ${tokens.stylePromptSeed}`,
    colorSpec ? `Palette ratios: ${colorSpec}.` : '',
    tokens.bannedHues.length ? `Banned hues (NEVER use): ${tokens.bannedHues.join(', ')}.` : '',
    style.materials_and_geometry?.shapes_and_edges ? `Geometry: ${style.materials_and_geometry.shapes_and_edges}` : '',
    style.typography?.primary_font_feel ? `Typography: ${style.typography.primary_font_feel}` : '',
    tokens.neverDo.length ? `Never do: ${tokens.neverDo.slice(0, 3).join(' ')}` : '',
  ].filter(Boolean);

  return parts.join(' ');
}

/**
 * Maps a forensic style.json (or Brand Kit palette) to Studio Thumbnail colour overrides.
 */
export function styleToThumbnailPalette(styleInput, fallbackPalette = null) {
  const tokens = extractStyleTokens(styleInput);
  const pal = tokens?.palette || fallbackPalette || null;
  if (!pal) return null;
  return {
    background: pal.background || '#000000',
    colour: pal.text || '#FFFFFF',
    accent: pal.primary || pal.accent || '#E6B84C',
    boxColour: `${String(pal.background || '#000000').slice(0, 7)}CC`,
    outlineColour: String(pal.background || '#000000').slice(0, 7),
    polarity: tokens?.polarity || 'dark',
  };
}
