// Undo/redo history of workflow snapshots. Each entry is { signature, snapshot }; entries with the
// same signature as the current one are ignored, so selecting or measuring steps adds nothing.
export const HISTORY_LIMIT = 60;

export function createHistory(signature, snapshot) {
  return { entries: [{ signature, snapshot }], index: 0 };
}

/** Records a new state after the current one, dropping any redo entries. */
export function record(history, signature, snapshot) {
  if (history.entries[history.index]?.signature === signature) return history;
  const entries = [...history.entries.slice(0, history.index + 1), { signature, snapshot }].slice(-HISTORY_LIMIT);
  return { entries, index: entries.length - 1 };
}

export const canUndo = (history) => history.index > 0;
export const canRedo = (history) => history.index < history.entries.length - 1;

/** Moves back (-1) or forward (+1); returns the same history when there is nowhere to go. */
export function step(history, direction) {
  const index = history.index + direction;
  if (index < 0 || index >= history.entries.length) return history;
  return { ...history, index };
}

export const current = (history) => history.entries[history.index];
