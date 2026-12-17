// Pure helpers for per-workspace crash screens (PanelBoundary.jsx): plain user copy and trimmed bug-report text.

const LOAD_ERROR = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading (?:CSS )?chunk \S+ failed/i;

/** True when a lazy-loaded workspace's JS/CSS file failed to load (React.lazy caches the failure until reload). */
export function isLoadError(error) {
  if (!error) return false;
  if (typeof error === 'object' && error.name === 'ChunkLoadError') return true;
  const text = typeof error === 'string' ? error : String(error?.message || error?.stack || '');
  return LOAD_ERROR.test(text);
}

/** Keep the technical stack short for the folded bug-report box. */
export function crashDetails(error) {
  if (error === null || error === undefined || error === '') return 'Unknown error';
  const raw = typeof error === 'string' ? error : (error?.stack || error?.message || String(error));
  const text = String(raw || '').trim();
  if (!text) return 'Unknown error';
  return text.split(/\r?\n/).slice(0, 6).join('\n');
}

/** Plain user-facing heading and reassurance for a crashed workspace or drawer. */
export function panelCrashCopy(name, error = null) {
  const label = String(name || '').trim() || 'This panel';
  if (isLoadError(error)) {
    return {
      heading: `${label} could not load`,
      body: 'Studio could not load this panel\'s file. Your saved files are safe on disk, and the rest of Studio is still running. Reload Studio to load it again, or switch to another tab.',
      needsReload: true,
    };
  }
  return {
    heading: `${label} ran into a problem`,
    body: 'Your saved files are safe on disk, and the rest of Studio is still running. Try opening this panel again, or switch to another tab.',
    needsReload: false,
  };
}
