// Pure project-scoping & selection helpers for 3D Studio so opening or switching projects
// never leaks another project's standalone 3D scene draft or selection state.

export const STANDALONE_SCENE_STORAGE = 'anythingoflow-scene-plan';
export const STANDALONE_SCENE_BASELINE = 'anythingoflow-scene-file-baseline';
const SCOPED_STORAGE_PREFIX = 'anythingoflow-project-scene:';
const SCOPED_BASELINE_PREFIX = 'anythingoflow-project-scene-baseline:';

/** Normalizes a project folder path into a stable case-insensitive POSIX key, or '' when empty. */
export function normalizeProjectScope(projectHome) {
  if (typeof projectHome !== 'string') return '';
  let clean = projectHome.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!clean) return '';
  // Preserve Windows drive root slash only if bare "d:" (never treat drive root as a project though)
  return clean.toLowerCase();
}

/**
 * Returns localStorage keys for 3D Studio's standalone draft & saved baseline.
 * When `projectHome` is empty, preserves standalone keys used outside projects;
 * when a project is open, isolates storage strictly to that project's folder.
 */
export function sceneStorageKeys(projectHome) {
  const scope = normalizeProjectScope(projectHome);
  if (!scope) {
    return {
      storage: STANDALONE_SCENE_STORAGE,
      baseline: STANDALONE_SCENE_BASELINE,
      scoped: false,
      scope: '',
    };
  }
  return {
    storage: `${SCOPED_STORAGE_PREFIX}${scope}`,
    baseline: `${SCOPED_BASELINE_PREFIX}${scope}`,
    scoped: true,
    scope,
  };
}

/** Case-insensitive normalized prefix check: true when `filePath` is equal to or inside `projectHome`. */
export function isPathInsideScope(filePath, projectHome) {
  const scope = normalizeProjectScope(projectHome);
  const target = normalizeProjectScope(filePath);
  if (!scope || !target) return false;
  return target === scope || target.startsWith(`${scope}/`);
}

/** Builds a clean empty 3D scene plan named after the active project when one is open. */
export function makeProjectEmptyPlan(projectName, emptyPlanFn) {
  const base = emptyPlanFn();
  const cleanName = typeof projectName === 'string' ? projectName.trim().slice(0, 100) : '';
  return cleanName ? { ...base, title: `${cleanName} — 3D Scene` } : base;
}

/** Computes the next `selectedProp` index after deleting `deletedIndex` from a props array. */
export function nextSelectionAfterDelete(selectedProp, deletedIndex, nextLength) {
  if (selectedProp == null || nextLength <= 0) return null;
  if (selectedProp === deletedIndex) return null;
  if (selectedProp > deletedIndex) return Math.min(selectedProp - 1, nextLength - 1);
  return Math.min(selectedProp, nextLength - 1);
}

function readStorageItem(storage, key) {
  if (!storage || !key) return null;
  if (typeof storage.getItem === 'function') return storage.getItem(key);
  return Object.hasOwn(storage, key) ? storage[key] : null;
}

function writeStorageItem(storage, key, value) {
  if (!storage || !key) return;
  if (typeof storage.setItem === 'function') storage.setItem(key, value);
  else storage[key] = value;
}

function removeStorageItem(storage, key) {
  if (!storage || !key) return;
  if (typeof storage.removeItem === 'function') storage.removeItem(key);
  else if (typeof storage.setItem === 'function') storage.setItem(key, '');
  else delete storage[key];
}

const hasNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

/** Persists the active project reference regardless of auto-save so close/reopen keeps the active project. */
export function persistLastProject(storage, key, project) {
  if (!storage || !key) return;
  try {
    if (project && (hasNonEmptyString(project.file) || hasNonEmptyString(project.film))) {
      writeStorageItem(storage, key, JSON.stringify({
        file: typeof project.file === 'string' ? project.file : '',
        name: typeof project.name === 'string' ? project.name : '',
        purpose: typeof project.purpose === 'string' ? project.purpose : '',
        created: typeof project.created === 'string' ? project.created : '',
        film: typeof project.film === 'string' ? project.film : '',
        scenes: Array.isArray(project.scenes) ? project.scenes : [],
        edits: Array.isArray(project.edits) ? project.edits : [],
      }));
    } else {
      removeStorageItem(storage, key);
    }
  } catch { /* Storage unavailability should never break project state. */ }
}

/** Restores the last open project reference safely regardless of auto-save. */
export function restoreLastProject(storage, key, emptyProject) {
  if (!storage || !key) return emptyProject;
  try {
    const raw = readStorageItem(storage, key);
    if (!raw || typeof raw !== 'string') return emptyProject;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyProject;
    if (!hasNonEmptyString(parsed.file) && !hasNonEmptyString(parsed.film)) return emptyProject;
    return { ...emptyProject, ...parsed };
  } catch {
    return emptyProject;
  }
}

/** Removes both the draft storage key and saved baseline key for the given project scope. */
export function clearSceneStorage(storage, projectHome = '') {
  if (!storage) return;
  const keys = sceneStorageKeys(projectHome);
  for (const key of [keys.storage, keys.baseline]) {
    try { removeStorageItem(storage, key); } catch { /* ignore */ }
  }
}
