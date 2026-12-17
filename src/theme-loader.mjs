// Lazy artistic theme CSS loader: keeps non-Classic theme CSS out of the startup bundle
// and loads only the active artistic theme chunk on demand.
const loadedThemes = new Set();

const THEME_LOADERS = {
  painterly: () => import('./themes/painterly.css'),
  anime: () => import('./themes/anime.css'),
  pencil: () => import('./themes/pencil.css'),
  sunset: () => import('./themes/sunset.css'),
};

export const LAZY_ART_THEMES = Object.freeze(Object.keys(THEME_LOADERS));

export function loadArtStyleTheme(styleId) {
  const loader = THEME_LOADERS[styleId];
  if (!loader) return Promise.resolve(false);
  if (loadedThemes.has(styleId)) return Promise.resolve(true);
  return loader().then(() => {
    loadedThemes.add(styleId);
    return true;
  }).catch(() => false);
}

export function isArtStyleThemeLoaded(styleId) {
  return styleId === 'classic' || loadedThemes.has(styleId);
}
