// Brand Kit schema, validation, normalization, 7-layer forensic style.json slot, and Studio Cut style bridge (Track 4B).
// Pure ESM module: zero Electron or filesystem calls, zero hardcoded owner branding.
import { HOUSE_STYLES, STUDIO_FONTS } from './cut-model.mjs';
import {
  captureBrandTokensFromCss,
  extractStyleTokens,
  formatMotionShortStyleLock,
  injectStyleIntoImagePrompt,
  normalizeForensicStyle,
  styleToThumbnailPalette,
  validateForensicStyle,
} from './forensic-style.mjs';

export const BRAND_KIT_VERSION = 1;

export const DEFAULT_BRAND_PALETTE = Object.freeze({
  primary: '#E6B84C',
  secondary: '#1E2430',
  background: '#0E1015',
  text: '#FFFFFF',
  accent: '#4FA3FF',
});

const HEX_COLOUR_RE = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;
const URL_SCHEME_RE = /^(https?|file|ftp|javascript|data):/i;

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

function isUncOrRemotePath(value) {
  const text = String(value ?? '').trim();
  if (!text) return false;
  if (URL_SCHEME_RE.test(text)) return true;
  if (/^[\\/]{2}\?[\\/]UNC[\\/]/i.test(text)) return true;
  if (/^[\\/]{2}\?[\\/][A-Za-z]:[\\/]/.test(text)) return false;
  return /^[\\/]{2}/.test(text);
}

function slugId(name) {
  const slug = clean(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug || 'brand';
}

function normalizeHex(value, fallback) {
  const text = clean(value);
  return HEX_COLOUR_RE.test(text) ? text.toUpperCase() : fallback;
}

function clampSeconds(value, fallback) {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    return fallback;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(0, Math.min(15, n)) * 100) / 100;
}

/**
 * Validate a candidate Brand Kit payload and return `{ ok, errors }` with plain-word messages.
 */
export function validateBrandKit(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['Brand kit must be an object.'] };
  }

  const name = clean(input.name);
  if (!name) errors.push('Brand name is required.');
  else if (name.length > 80) errors.push('Brand name must be 80 characters or fewer.');

  if (input.palette !== undefined) {
    if (!input.palette || typeof input.palette !== 'object' || Array.isArray(input.palette)) {
      errors.push('Brand palette must be an object of hex colours.');
    } else {
      for (const key of Object.keys(DEFAULT_BRAND_PALETTE)) {
        if (input.palette[key] !== undefined && input.palette[key] !== '') {
          const colour = clean(input.palette[key]);
          if (!HEX_COLOUR_RE.test(colour)) {
            errors.push(`Palette colour "${key}" must be a hex colour like #E6B84C.`);
          }
        }
      }
    }
  }

  if (input.headingFont !== undefined && clean(input.headingFont) && !STUDIO_FONTS.includes(clean(input.headingFont))) {
    errors.push(`Heading font must be one of the bundled Studio fonts.`);
  }
  if (input.bodyFont !== undefined && clean(input.bodyFont) && !STUDIO_FONTS.includes(clean(input.bodyFont))) {
    errors.push(`Body font must be one of the bundled Studio fonts.`);
  }
  if (input.captionStyle !== undefined && clean(input.captionStyle) && !Object.prototype.hasOwnProperty.call(HOUSE_STYLES, clean(input.captionStyle))) {
    errors.push(`Caption style "${clean(input.captionStyle)}" is not a Studio house style.`);
  }

  if (input.logoPath !== undefined && clean(input.logoPath)) {
    if (isUncOrRemotePath(input.logoPath)) {
      errors.push('Logo path must be a local file path (network shares and web URLs are not allowed).');
    }
  }

  for (const [field, label] of [['introSeconds', 'Intro length'], ['outroSeconds', 'Outro length']]) {
    if (input[field] !== undefined && input[field] !== null && input[field] !== '') {
      const n = Number(input[field]);
      if (!Number.isFinite(n) || n < 0 || n > 15) {
        errors.push(`${label} must be between 0 and 15 seconds.`);
      }
    }
  }

  if (input.styleJson !== undefined && input.styleJson !== null && input.styleJson !== '') {
    const check = validateForensicStyle(input.styleJson);
    if (!check.ok) {
      errors.push(...check.errors.map((e) => `style.json: ${e}`));
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Normalize a Brand Kit object into a safe, complete, deterministic record.
 */
export function normalizeBrandKit(input = {}, { id, now } = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const name = clean(src.name).slice(0, 80) || 'Untitled Brand';
  const rawPalette = src.palette && typeof src.palette === 'object' ? src.palette : {};

  const palette = {
    primary: normalizeHex(rawPalette.primary, DEFAULT_BRAND_PALETTE.primary),
    secondary: normalizeHex(rawPalette.secondary, DEFAULT_BRAND_PALETTE.secondary),
    background: normalizeHex(rawPalette.background, DEFAULT_BRAND_PALETTE.background),
    text: normalizeHex(rawPalette.text, DEFAULT_BRAND_PALETTE.text),
    accent: normalizeHex(rawPalette.accent, DEFAULT_BRAND_PALETTE.accent),
  };

  const headingCandidate = clean(src.headingFont);
  const bodyCandidate = clean(src.bodyFont);
  const captionCandidate = clean(src.captionStyle);
  const logoCandidate = clean(src.logoPath);
  const styleJson = src.styleJson ? normalizeForensicStyle(src.styleJson) : null;

  return {
    version: BRAND_KIT_VERSION,
    id: clean(id || src.id) || slugId(name),
    name,
    handle: clean(src.handle).slice(0, 60),
    cta: clean(src.cta).slice(0, 140),
    tagline: clean(src.tagline).slice(0, 140),
    palette,
    headingFont: STUDIO_FONTS.includes(headingCandidate) ? headingCandidate : 'Bebas Neue',
    bodyFont: STUDIO_FONTS.includes(bodyCandidate) ? bodyCandidate : 'Inter SemiBold',
    captionStyle: Object.prototype.hasOwnProperty.call(HOUSE_STYLES, captionCandidate) ? captionCandidate : 'caption',
    logoPath: logoCandidate && !isUncOrRemotePath(logoCandidate) ? logoCandidate : '',
    introSeconds: clampSeconds(src.introSeconds, 2.5),
    outroSeconds: clampSeconds(src.outroSeconds, 3.5),
    styleJson,
    updatedAt: clean(now || src.updatedAt) || new Date().toISOString(),
  };
}

/**
 * Map a Brand Kit to a valid Studio Cut text style object for either a `title` or `caption` lane.
 */
export function brandToCutStyle(brandInput, laneKind = 'caption') {
  const brand = normalizeBrandKit(brandInput);
  if (laneKind === 'title') {
    return {
      font: brand.headingFont,
      size: 0.055,
      colour: brand.palette.text,
      outline: 0,
      box: false,
      halo: 0.008,
      haloColour: `${brand.palette.background.slice(0, 7)}B3`,
      x: 0.5,
      y: 0.3,
    };
  }

  const base = HOUSE_STYLES[brand.captionStyle]?.style || HOUSE_STYLES.caption.style;
  const style = {
    ...base,
    font: brand.bodyFont,
    colour: brand.palette.text,
  };
  if (style.box) {
    style.boxColour = `${brand.palette.background.slice(0, 7)}CC`;
  } else if (style.outline > 0) {
    style.outlineColour = brand.palette.background.slice(0, 7);
  }
  return style;
}

/**
 * Build a Studio Cut `batch` command that applies a Brand Kit's title and caption styles to every text lane.
 */
export function brandApplyCommands(cut, brandInput) {
  const brand = normalizeBrandKit(brandInput);
  const textLanes = Array.isArray(cut?.lanes)
    ? cut.lanes.filter((lane) => lane && (lane.kind === 'title' || lane.kind === 'caption'))
    : [
        { id: 'title', kind: 'title' },
        { id: 'caption', kind: 'caption' },
      ];

  const commands = textLanes.map((lane) => ({
    command: 'setLaneStyle',
    lane: lane.id,
    style: brandToCutStyle(brand, lane.kind),
    apply: true,
  }));

  return { command: 'batch', commands };
}

/**
 * Returns the forensic style_prompt_seed for a Brand Kit (or '' when no style.json is attached).
 */
export function brandStylePromptSeed(brandInput) {
  const brand = normalizeBrandKit(brandInput);
  return brand.styleJson?.reproduction_guardrails?.style_prompt_seed || '';
}

/**
 * Injects the Brand Kit's 7-layer forensic style.json into an image prompt (Qwen-Image 2512, etc.).
 */
export function brandInjectImagePrompt(prompt, brandInput, opts = {}) {
  const brand = normalizeBrandKit(brandInput);
  return injectStyleIntoImagePrompt(prompt, brand.styleJson, opts);
}

/**
 * Formats the Brand Kit's 7-layer forensic style.json as a Motion Short style-lock rule block.
 */
export function brandMotionShortStyleLock(brandInput) {
  const brand = normalizeBrandKit(brandInput);
  return formatMotionShortStyleLock(brand.styleJson);
}

/**
 * Extracts Brand Kit palette swatches & starter 7-layer style.json from pasted CSS/HTML tokens.
 */
export function brandCaptureFromCss(cssOrHtml, opts = {}) {
  return captureBrandTokensFromCss(cssOrHtml, opts);
}

export {
  extractStyleTokens,
  normalizeForensicStyle,
  styleToThumbnailPalette,
  validateForensicStyle,
};
