// Selectable Studio visual themes: each supports both Dark and Light mode across all workspaces.
export const STYLE_STORAGE_KEY = 'flows-art-style';
export const DEFAULT_STUDIO_STYLE = 'painterly';

export const STUDIO_STYLES = [
  {
    id: 'painterly',
    label: 'Oil & Paint',
    note: 'Oil on canvas in dark, watercolor paper in light',
    swatches: ['#182852', '#f2be5c', '#c96424'],
  },
  {
    id: 'classic',
    label: 'Classic',
    note: 'Neutral studio charcoal with warm gold accents',
    swatches: ['#13151c', '#e6b84c', '#f5f6f8'],
  },
  {
    id: 'anime',
    label: 'Anime',
    note: 'Twilight sky and crisp cel-shaded outlines',
    swatches: ['#1d184b', '#ff74ad', '#56c2ff'],
  },
  {
    id: 'pencil',
    label: 'Pencil',
    note: 'Hand-drawn sketchbook paper and chalk board',
    swatches: ['#f4efe3', '#2b2622', '#b84225'],
  },
  {
    id: 'sunset',
    label: 'Sunset',
    note: 'Warm plum, saffron amber and rose gouache',
    swatches: ['#211119', '#f7824a', '#d9486e'],
  },
];

const VALID_IDS = new Set(STUDIO_STYLES.map((style) => style.id));

export function normalizeStudioStyle(value) {
  return typeof value === 'string' && VALID_IDS.has(value) ? value : DEFAULT_STUDIO_STYLE;
}

export function readStudioStyle(storage) {
  try {
    return normalizeStudioStyle(storage?.getItem?.(STYLE_STORAGE_KEY));
  } catch {
    return DEFAULT_STUDIO_STYLE;
  }
}

export function writeStudioStyle(storage, value) {
  const next = normalizeStudioStyle(value);
  try {
    storage?.setItem?.(STYLE_STORAGE_KEY, next);
  } catch {
    // Optional preference; ignore storage quota or privacy-mode errors.
  }
  return next;
}
