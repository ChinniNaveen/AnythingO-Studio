// Crash-safe atomic Brand Kit store built on electron/safe-fs.mjs (Track 4B).
// Stores brand kits in `<directory>/brands.json` with `.prev` sibling backup recovery,
// serialized per-file mutations, duplicate-name checks, and refusal to overwrite unrecoverably corrupt files.
// Imports only packaged modules (`./safe-fs.mjs`, `../src/cut-model.mjs`) so packaged builds always load cleanly.
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { atomicWrite, isUncPath, readJsonSafe, withFileQueue } from './safe-fs.mjs';
import { HOUSE_STYLES, STUDIO_FONTS } from '../src/cut-model.mjs';
import { normalizeForensicStyle, validateForensicStyle } from '../src/forensic-style.mjs';

export const BRANDS_FILE = 'brands.json';
export const MAX_BRANDS = 50;
const BRAND_KIT_VERSION = 1;

const DEFAULT_PALETTE = Object.freeze({
  primary: '#E6B84C',
  secondary: '#1E2430',
  background: '#0E1015',
  text: '#FFFFFF',
  accent: '#4FA3FF',
});

const HEX_COLOUR_RE = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;
const URL_SCHEME_RE = /^(https?|file|ftp|javascript|data):/i;
const emptyStore = () => ({ version: BRAND_KIT_VERSION, activeId: '', brands: [] });
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function isUnsafeLogo(value) {
  const raw = String(value ?? '');
  if (raw.includes('\0')) return true;
  const text = clean(raw);
  return Boolean(text && (URL_SCHEME_RE.test(text) || isUncPath(text)));
}

function validateBrandKit(input) {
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
      for (const key of Object.keys(DEFAULT_PALETTE)) {
        if (input.palette[key] !== undefined && input.palette[key] !== '') {
          if (!HEX_COLOUR_RE.test(clean(input.palette[key]))) {
            errors.push(`Palette colour "${key}" must be a hex colour like #E6B84C.`);
          }
        }
      }
    }
  }
  if (input.headingFont !== undefined && clean(input.headingFont) && !STUDIO_FONTS.includes(clean(input.headingFont))) {
    errors.push('Heading font must be one of the bundled Studio fonts.');
  }
  if (input.bodyFont !== undefined && clean(input.bodyFont) && !STUDIO_FONTS.includes(clean(input.bodyFont))) {
    errors.push('Body font must be one of the bundled Studio fonts.');
  }
  if (input.captionStyle !== undefined && clean(input.captionStyle) && !Object.prototype.hasOwnProperty.call(HOUSE_STYLES, clean(input.captionStyle))) {
    errors.push(`Caption style "${clean(input.captionStyle)}" is not a Studio house style.`);
  }
  if (input.logoPath !== undefined && isUnsafeLogo(input.logoPath)) {
    errors.push('Logo path must be a local file path (network shares and web URLs are not allowed).');
  }
  for (const [field, label] of [['introSeconds', 'Intro length'], ['outroSeconds', 'Outro length']]) {
    if (input[field] !== undefined && input[field] !== null && input[field] !== '') {
      const n = Number(input[field]);
      if (!Number.isFinite(n) || n < 0 || n > 15) errors.push(`${label} must be between 0 and 15 seconds.`);
    }
  }
  if (input.styleJson !== undefined && input.styleJson !== null && input.styleJson !== '') {
    const check = validateForensicStyle(input.styleJson);
    if (!check.ok) errors.push(...check.errors.map((e) => `style.json: ${e}`));
  }
  return { ok: errors.length === 0, errors };
}

function normalizeBrandKit(input = {}, { id, now } = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const name = clean(src.name).slice(0, 80) || 'Untitled Brand';
  const rawPalette = src.palette && typeof src.palette === 'object' ? src.palette : {};
  const normHex = (val, fb) => (HEX_COLOUR_RE.test(clean(val)) ? clean(val).toUpperCase() : fb);
  const clampSec = (val, fb) => {
    if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) return fb;
    const n = Number(val);
    return Number.isFinite(n) ? Math.round(Math.max(0, Math.min(15, n)) * 100) / 100 : fb;
  };
  const heading = clean(src.headingFont);
  const body = clean(src.bodyFont);
  const caption = clean(src.captionStyle);
  const logo = clean(src.logoPath);
  const styleJson = src.styleJson ? normalizeForensicStyle(src.styleJson) : null;

  return {
    version: BRAND_KIT_VERSION,
    id: clean(id || src.id) || (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'brand'),
    name,
    handle: clean(src.handle).slice(0, 60),
    cta: clean(src.cta).slice(0, 140),
    tagline: clean(src.tagline).slice(0, 140),
    palette: {
      primary: normHex(rawPalette.primary, DEFAULT_PALETTE.primary),
      secondary: normHex(rawPalette.secondary, DEFAULT_PALETTE.secondary),
      background: normHex(rawPalette.background, DEFAULT_PALETTE.background),
      text: normHex(rawPalette.text, DEFAULT_PALETTE.text),
      accent: normHex(rawPalette.accent, DEFAULT_PALETTE.accent),
    },
    headingFont: STUDIO_FONTS.includes(heading) ? heading : 'Bebas Neue',
    bodyFont: STUDIO_FONTS.includes(body) ? body : 'Inter SemiBold',
    captionStyle: Object.prototype.hasOwnProperty.call(HOUSE_STYLES, caption) ? caption : 'caption',
    logoPath: logo && !isUnsafeLogo(logo) ? logo : '',
    introSeconds: clampSec(src.introSeconds, 2.5),
    outroSeconds: clampSec(src.outroSeconds, 3.5),
    styleJson,
    updatedAt: clean(now || src.updatedAt) || new Date().toISOString(),
  };
}

function makeUniqueId(name, existingIds) {
  const base = clean(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24) || 'brand';
  let candidate = `${base}-${randomUUID().slice(0, 6)}`;
  while (existingIds.has(candidate)) {
    candidate = `${base}-${randomUUID().slice(0, 6)}`;
  }
  return candidate;
}

/**
 * Create a Brand Kit store rooted in `directory`.
 */
export function createBrandStore(directory) {
  const raw = String(directory ?? '');
  const rawDir = clean(raw);
  if (!rawDir || raw.includes('\0') || isUncPath(rawDir)) {
    throw new Error('Brand store directory must be a local folder path.');
  }
  const dirPath = path.resolve(rawDir);
  const filePath = path.join(dirPath, BRANDS_FILE);

  async function loadUnlocked() {
    const res = await readJsonSafe(filePath, {
      fallback: emptyStore,
      backup: true,
      validate: (d) => Boolean(d && typeof d === 'object' && !Array.isArray(d) && Array.isArray(d.brands)),
    });
    if (res.error) {
      throw new Error(
        `Could not read ${BRANDS_FILE} because the file is damaged and no backup could be recovered.`,
      );
    }
    const raw = res.data || emptyStore();
    const brands = raw.brands.map((item) => normalizeBrandKit(item));
    const activeId = clean(raw.activeId);
    const validActiveId = brands.some((b) => b.id === activeId) ? activeId : '';
    return {
      version: BRAND_KIT_VERSION,
      activeId: validActiveId,
      brands,
      recoveredFromBackup: Boolean(res.recoveredFromBackup),
      corruptPath: res.corruptPath || '',
    };
  }

  async function saveUnlocked(state) {
    const payload = {
      version: BRAND_KIT_VERSION,
      activeId: state.activeId || '',
      brands: state.brands,
    };
    await atomicWrite(filePath, `${JSON.stringify(payload, null, 2)}\n`, { backup: true });
  }

  return {
    filePath,

    async list() {
      const state = await loadUnlocked();
      return {
        brands: state.brands,
        activeId: state.activeId,
        recoveredFromBackup: state.recoveredFromBackup,
      };
    },

    async get(id) {
      const target = clean(id);
      if (!target) return null;
      const state = await loadUnlocked();
      return state.brands.find((b) => b.id === target) || null;
    },

    async getActive() {
      const state = await loadUnlocked();
      if (!state.activeId) return null;
      return state.brands.find((b) => b.id === state.activeId) || null;
    },

    async create(input) {
      return withFileQueue(filePath, async () => {
        const check = validateBrandKit(input);
        if (!check.ok) throw new Error(check.errors.join(' '));

        const state = await loadUnlocked();
        if (state.brands.length >= MAX_BRANDS) {
          throw new Error(`You can save at most ${MAX_BRANDS} brand kits.`);
        }
        const wantedName = clean(input.name).toLowerCase();
        if (state.brands.some((b) => b.name.toLowerCase() === wantedName)) {
          throw new Error(`A brand named "${clean(input.name)}" already exists.`);
        }

        const existingIds = new Set(state.brands.map((b) => b.id));
        const id = input.id && !existingIds.has(clean(input.id))
          ? clean(input.id)
          : makeUniqueId(input.name, existingIds);
        const brand = normalizeBrandKit(input, { id, now: new Date().toISOString() });
        state.brands.push(brand);
        await saveUnlocked(state);
        return { brand, brands: state.brands, activeId: state.activeId };
      });
    },

    async update(id, patch) {
      return withFileQueue(filePath, async () => {
        const target = clean(id);
        const state = await loadUnlocked();
        const idx = state.brands.findIndex((b) => b.id === target);
        if (idx < 0) throw new Error(`Brand kit "${target}" was not found.`);

        const current = state.brands[idx];
        const merged = {
          ...current,
          ...(patch && typeof patch === 'object' ? patch : {}),
          palette: {
            ...current.palette,
            ...(patch && typeof patch.palette === 'object' ? patch.palette : {}),
          },
          id: current.id,
        };
        const check = validateBrandKit(merged);
        if (!check.ok) throw new Error(check.errors.join(' '));

        const wantedName = clean(merged.name).toLowerCase();
        if (state.brands.some((b, i) => i !== idx && b.name.toLowerCase() === wantedName)) {
          throw new Error(`A brand named "${clean(merged.name)}" already exists.`);
        }

        const updated = normalizeBrandKit(merged, { id: current.id, now: new Date().toISOString() });
        state.brands[idx] = updated;
        await saveUnlocked(state);
        return { brand: updated, brands: state.brands, activeId: state.activeId };
      });
    },

    async remove(id) {
      return withFileQueue(filePath, async () => {
        const target = clean(id);
        const state = await loadUnlocked();
        const idx = state.brands.findIndex((b) => b.id === target);
        if (idx < 0) throw new Error(`Brand kit "${target}" was not found.`);

        state.brands.splice(idx, 1);
        if (state.activeId === target) state.activeId = '';
        await saveUnlocked(state);
        return { removedId: target, brands: state.brands, activeId: state.activeId };
      });
    },

    async setActive(id) {
      return withFileQueue(filePath, async () => {
        const target = clean(id);
        const state = await loadUnlocked();
        if (!target) {
          state.activeId = '';
          await saveUnlocked(state);
          return { activeId: '', brand: null, brands: state.brands };
        }
        const found = state.brands.find((b) => b.id === target);
        if (!found) throw new Error(`Brand kit "${target}" was not found.`);
        state.activeId = found.id;
        await saveUnlocked(state);
        return { activeId: found.id, brand: found, brands: state.brands };
      });
    },
  };
}
