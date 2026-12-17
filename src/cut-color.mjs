// Studio Cut colour grading & .cube 3D LUT helpers (Stage 1, 0.6.288).
// Pure ESM: no DOM, no Electron, no Node fs/path — safe in renderer, main process, and standalone tests.
import { GRADE_DEFAULTS, GRADE_PRESETS, GRADE_PRESET_IDS } from './cut-model.mjs';

const EPS = 1e-6;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r4 = (n) => Math.round(n * 1e4) / 1e4;
const ffn = (n) => String(r4(n));

const SWATCHES = Object.freeze({
  neutral: 'linear-gradient(135deg, #2c3440 0%, #6d7888 50%, #c8d0dc 100%)',
  'warm-cinema': 'linear-gradient(135deg, #2a1b14 0%, #9b6036 52%, #e8be82 100%)',
  'cool-noir': 'linear-gradient(135deg, #0d1624 0%, #2c4a6b 55%, #89abc4 100%)',
  'golden-hour': 'linear-gradient(135deg, #3c1e12 0%, #c9772c 52%, #ffd788 100%)',
  'soft-film': 'linear-gradient(135deg, #3a3436 0%, #8e7f7b 52%, #ded2c5 100%)',
  'crisp-doc': 'linear-gradient(135deg, #1b2733 0%, #52738a 52%, #d5e4ee 100%)',
  'bleach-bypass': 'linear-gradient(135deg, #14171c 0%, #5a6169 52%, #cfd4d8 100%)',
  'vintage-fade': 'linear-gradient(135deg, #433731 0%, #967e66 52%, #dcc9ad 100%)',
});

/** Eight universal, IP-free colour look presets for Studio Cut. */
export const COLOR_LOOK_PRESETS = Object.freeze(
  GRADE_PRESET_IDS.map((id) => ({
    id,
    name: GRADE_PRESETS[id].name,
    words: GRADE_PRESETS[id].words,
    swatch: SWATCHES[id] || SWATCHES.neutral,
    grade: { ...GRADE_DEFAULTS, ...GRADE_PRESETS[id].grade },
  })),
);

/** Fills in neutral defaults for any missing fields on a clip's grade object. */
export function resolveGrade(grade) {
  const g = grade && typeof grade === 'object' ? grade : {};
  return {
    preset: typeof g.preset === 'string' && GRADE_PRESET_IDS.includes(g.preset) ? g.preset : '',
    exposure: Number.isFinite(Number(g.exposure)) ? clamp(Number(g.exposure), -2, 2) : GRADE_DEFAULTS.exposure,
    contrast: Number.isFinite(Number(g.contrast)) ? clamp(Number(g.contrast), 0.5, 1.8) : GRADE_DEFAULTS.contrast,
    saturation: Number.isFinite(Number(g.saturation)) ? clamp(Number(g.saturation), 0, 2) : GRADE_DEFAULTS.saturation,
    temperature: Number.isFinite(Number(g.temperature)) ? clamp(Number(g.temperature), -1, 1) : GRADE_DEFAULTS.temperature,
    tint: Number.isFinite(Number(g.tint)) ? clamp(Number(g.tint), -1, 1) : GRADE_DEFAULTS.tint,
    highlights: Number.isFinite(Number(g.highlights)) ? clamp(Number(g.highlights), -1, 1) : GRADE_DEFAULTS.highlights,
    shadows: Number.isFinite(Number(g.shadows)) ? clamp(Number(g.shadows), -1, 1) : GRADE_DEFAULTS.shadows,
    lut: typeof g.lut === 'string' ? g.lut.trim() : '',
    lutStrength: Number.isFinite(Number(g.lutStrength)) ? clamp(Number(g.lutStrength), 0, 1) : GRADE_DEFAULTS.lutStrength,
  };
}

/** True when the clip has no colour adjustments and no active .cube LUT. */
export function isNeutralGrade(grade) {
  if (!grade || typeof grade !== 'object') return true;
  const g = resolveGrade(grade);
  return Math.abs(g.exposure - GRADE_DEFAULTS.exposure) <= EPS
    && Math.abs(g.contrast - GRADE_DEFAULTS.contrast) <= EPS
    && Math.abs(g.saturation - GRADE_DEFAULTS.saturation) <= EPS
    && Math.abs(g.temperature - GRADE_DEFAULTS.temperature) <= EPS
    && Math.abs(g.tint - GRADE_DEFAULTS.tint) <= EPS
    && Math.abs(g.highlights - GRADE_DEFAULTS.highlights) <= EPS
    && Math.abs(g.shadows - GRADE_DEFAULTS.shadows) <= EPS
    && !g.lut;
}

/**
 * Live CSS filter approximation for Play preview (<video>/<img>) and lightweight canvas fixtures.
 * Returns '' for neutral grades so ungraded clips pay zero compositing overhead.
 * Paused still frames (cut_frame) and MP4 exports use the exact FFmpeg filtergraph including full 3D .cube LUTs.
 */
export function gradeCssFilter(grade) {
  if (isNeutralGrade(grade)) return '';
  const g = resolveGrade(grade);
  const parts = [];
  const bright = clamp((2 ** (g.exposure * 0.45)) * (1 + g.highlights * 0.12 + g.shadows * 0.12), 0.25, 2.8);
  if (Math.abs(bright - 1) > 0.005) parts.push(`brightness(${r4(bright)})`);
  const contrast = clamp(g.contrast * (1 + (g.highlights - g.shadows) * 0.12), 0.4, 2.2);
  if (Math.abs(contrast - 1) > 0.005) parts.push(`contrast(${r4(contrast)})`);
  if (Math.abs(g.saturation - 1) > 0.005) parts.push(`saturate(${r4(g.saturation)})`);
  if (g.temperature > 0.01) {
    parts.push(`sepia(${r4(clamp(g.temperature * 0.38, 0, 0.45))})`);
    parts.push(`hue-rotate(${r4(-g.temperature * 10)}deg)`);
  } else if (g.temperature < -0.01) {
    parts.push(`hue-rotate(${r4(-g.temperature * 18)}deg)`);
  }
  if (Math.abs(g.tint) > 0.01) parts.push(`hue-rotate(${r4(g.tint * 22)}deg)`);
  return parts.join(' ');
}

/**
 * Parses and validates an Adobe / Iridas `.cube` 3D (or 1D) LUT file.
 * Throws a plain-word Error if the header or RGB sample table is malformed.
 */
export function parseCubeLut(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('The .cube LUT file is empty.');
  const lines = text.split(/\r?\n/);
  let title = '';
  let size3d = 0;
  let size1d = 0;
  let domainMin = [0, 0, 0];
  let domainMax = [1, 1, 1];
  let entries = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('#')) continue;
    const upper = raw.toUpperCase();
    if (upper.startsWith('TITLE')) {
      const m = /^TITLE\s+"?([^"]*)"?$/i.exec(raw);
      title = (m?.[1] || '').trim();
      continue;
    }
    if (upper.startsWith('LUT_3D_SIZE')) {
      const n = Number(raw.split(/\s+/)[1]);
      if (!Number.isInteger(n) || n < 2 || n > 65) throw new Error('The .cube file has an invalid LUT_3D_SIZE (expected a whole number from 2 to 65).');
      size3d = n;
      continue;
    }
    if (upper.startsWith('LUT_1D_SIZE')) {
      const n = Number(raw.split(/\s+/)[1]);
      if (!Number.isInteger(n) || n < 2 || n > 65536) throw new Error('The .cube file has an invalid LUT_1D_SIZE (expected a whole number from 2 to 65536).');
      size1d = n;
      continue;
    }
    if (upper.startsWith('DOMAIN_MIN') || upper.startsWith('DOMAIN_MAX')) {
      const parts = raw.split(/\s+/).slice(1).map(Number);
      if (parts.length !== 3 || parts.some((v) => !Number.isFinite(v))) throw new Error(`The .cube file has an invalid ${upper.split(/\s+/)[0]} line.`);
      if (upper.startsWith('DOMAIN_MIN')) domainMin = parts;
      else domainMax = parts;
      continue;
    }
    if (/^(LUT_3D_INPUT_RANGE|LUT_1D_INPUT_RANGE|LUT_IN_VIDEO_RANGE|LUT_OUT_VIDEO_RANGE)\b/i.test(raw)) continue;

    const rgb = raw.split(/\s+/).map(Number);
    if (rgb.length !== 3 || rgb.some((v) => !Number.isFinite(v))) {
      throw new Error(`The .cube file has invalid RGB values on line ${i + 1}.`);
    }
    entries += 1;
  }

  if (size3d && size1d) throw new Error('The .cube file cannot declare both LUT_3D_SIZE and LUT_1D_SIZE.');
  if (!size3d && !size1d) throw new Error('The .cube file is missing LUT_3D_SIZE (or LUT_1D_SIZE).');
  const expected = size3d ? size3d * size3d * size3d : size1d;
  if (entries !== expected) {
    throw new Error(`The .cube file declares ${expected} colour entries, but contains ${entries}.`);
  }
  return { ok: true, kind: size3d ? '3d' : '1d', size: size3d || size1d, title, domainMin, domainMax, count: entries };
}

/**
 * Default FFmpeg filter path escaper (matches electron/safe-fs.mjs escapeFfmpegFilterPath).
 */
function defaultEscapePath(file) {
  return `'${String(file).replaceAll('\\', '/').replaceAll(':', '\\:').replaceAll("'", "\\'")}'`;
}

/**
 * Builds the FFmpeg video filtergraph snippet for a clip's colour grade (`eq`, `colorbalance`, and `.cube` `lut3d`).
 * Returns '' for neutral grades so legacy/ungraded cuts generate the exact same FFmpeg filtergraph byte-for-byte.
 *
 * When a `.cube` LUT is active with `0 < lutStrength < 1`, splits the stream and blends the LUT output over the
 * graded base using planar `gbrp` so zero chroma subsampling loss occurs and FFmpeg `blend` accepts the format.
 */
export function gradeFilterChain(grade, { lutPath = '', escapePath = defaultEscapePath, label = 'gr' } = {}) {
  if (isNeutralGrade(grade)) return '';
  const g = resolveGrade(grade);
  const filters = [];

  // 1. Exposure, contrast & saturation via eq
  const hasEq = Math.abs(g.exposure) > EPS || Math.abs(g.contrast - 1) > EPS || Math.abs(g.saturation - 1) > EPS;
  if (hasEq) {
    const brightness = clamp(g.exposure * 0.14, -1, 1);
    const gamma = clamp(2 ** (g.exposure * 0.42), 0.1, 10);
    const eqParts = [];
    if (Math.abs(brightness) > EPS) eqParts.push(`brightness=${ffn(brightness)}`);
    if (Math.abs(gamma - 1) > EPS) eqParts.push(`gamma=${ffn(gamma)}`);
    if (Math.abs(g.contrast - 1) > EPS) eqParts.push(`contrast=${ffn(g.contrast)}`);
    if (Math.abs(g.saturation - 1) > EPS) eqParts.push(`saturation=${ffn(g.saturation)}`);
    if (eqParts.length) filters.push(`eq=${eqParts.join(':')}`);
  }

  // 2. Warmth (temperature), green/magenta tint, highlights & shadows via colorbalance
  const hasBalance = Math.abs(g.temperature) > EPS || Math.abs(g.tint) > EPS || Math.abs(g.highlights) > EPS || Math.abs(g.shadows) > EPS;
  if (hasBalance) {
    const tR = g.temperature * 0.28;
    const tG = g.temperature * 0.04;
    const tB = -g.temperature * 0.28;
    const mR = g.tint * 0.08;
    const mG = -g.tint * 0.24;
    const mB = g.tint * 0.08;
    const sh = g.shadows * 0.35;
    const hi = g.highlights * 0.35;
    const vals = {
      rs: clamp(sh + tR * 0.7 + mR * 0.7, -1, 1),
      gs: clamp(sh + tG * 0.7 + mG * 0.7, -1, 1),
      bs: clamp(sh + tB * 0.7 + mB * 0.7, -1, 1),
      rm: clamp(tR + mR, -1, 1),
      gm: clamp(tG + mG, -1, 1),
      bm: clamp(tB + mB, -1, 1),
      rh: clamp(hi + tR * 0.8 + mR * 0.8, -1, 1),
      gh: clamp(hi + tG * 0.8 + mG * 0.8, -1, 1),
      bh: clamp(hi + tB * 0.8 + mB * 0.8, -1, 1),
    };
    const cbParts = Object.entries(vals)
      .filter(([, v]) => Math.abs(v) > EPS)
      .map(([k, v]) => `${k}=${ffn(v)}`);
    if (cbParts.length) filters.push(`colorbalance=${cbParts.join(':')}`);
  }

  // 3. Optional .cube 3D LUT (full strength or blended in lossless planar gbrp)
  const resolvedLut = String(lutPath || g.lut || '').trim();
  const lutStrength = g.lutStrength;
  if (resolvedLut && lutStrength > EPS) {
    const escaped = escapePath(resolvedLut);
    const prefix = filters.length ? `${filters.join(',')},` : '';
    if (lutStrength >= 1 - EPS) {
      return `${prefix}format=gbrp,lut3d=file=${escaped}:interp=tetrahedral`;
    }
    return `${prefix}format=gbrp,split[${label}a][${label}b];[${label}b]lut3d=file=${escaped}:interp=tetrahedral[${label}l];[${label}a][${label}l]blend=all_mode=normal:all_opacity=${ffn(lutStrength)}`;
  }

  return filters.join(',');
}
