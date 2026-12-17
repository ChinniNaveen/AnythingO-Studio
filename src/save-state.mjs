import { normalizeWorkflow } from './workflow.mjs';

// React Flow stores selection and layout measurements alongside document data.
// Only actual workflow contents should make a previously saved document dirty.
export function workflowSignature(name, nodes, edges) {
  return JSON.stringify(normalizeWorkflow({ name, nodes, edges }));
}

/** A saved yes/no; `fallback` when it was never set (or storage can't be read). */
export function readBoolean(storage, key, fallback = false) {
  try { const value = storage.getItem(key); return value === null ? fallback : value === 'true'; } catch { return fallback; }
}

export function readBaseline(storage, key, fallback) {
  try { return storage.getItem(key) ?? fallback; } catch { return fallback; }
}

export function writePreference(storage, key, value) {
  try { storage.setItem(key, String(value)); } catch { /* Saving a file still works without preferences. */ }
}

export async function decideClose(state, confirmExit) {
  if (!state.askBeforeExit) return true;
  const workflow = !!state.workflowDirty;
  const scene = !!state.sceneState?.dirty;
  const movie = !!state.movieState?.dirty;
  const running = !!state.busy || !!state.sceneState?.running || !!state.movieState?.running;
  if (!workflow && !scene && !movie && !running) return true;
  const decision = await confirmExit({ workflow, scene, ...(movie ? { movie } : {}), running });
  if (decision === 'discard') return true;
  if (decision !== 'save') return false;
  if (workflow && !await state.save()) return false;
  if (scene && !await state.sceneState.save()) return false;
  if (movie && !await state.movieState.save()) return false;
  return true;
}
