// Undo and redo for the Films storyboard (#132). Pure: no files, no React.
// A card edit changes the film's details file. Each edit is kept as the list of places in that file it changed, with the
// value before and after. Undo puts the "before" values back into the file as it is NOW, so anything a run wrote
// meanwhile (frames, checks, picked takes) stays. Pictures and clips on disk are never touched.

const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The places that differ between two objects: [{ path: [...keys], before, after }]. Lists count as one value. */
export function diffJson(before, after, path = []) {
  if (same(before, after)) return [];
  if (!plain(before) || !plain(after)) return [{ path, before, after }];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].flatMap((key) => diffJson(before[key], after[key], [...path, key]));
}

/** A copy of `doc` with each change's `side` ('before' or 'after') value put back; undefined removes the key. */
export function applyChanges(doc, changes, side) {
  const next = structuredClone(plain(doc) ? doc : {});
  for (const change of changes) {
    const value = change[side];
    if (!change.path.length) return plain(value) ? structuredClone(value) : {};
    let at = next;
    for (const key of change.path.slice(0, -1)) {
      if (!plain(at[key])) { if (value === undefined) { at = null; break; } at[key] = {}; }
      at = at[key];
    }
    if (!at) continue;
    const last = change.path.at(-1);
    if (value === undefined) delete at[last]; else at[last] = structuredClone(value);
  }
  return next;
}

/** The undo history of the open film. It is emptied when another film is used. LIMIT edits are kept. */
export function createBoardUndo({ limit = 100 } = {}) {
  let root = '';
  let undos = [];
  let redos = [];
  const forFilm = (film) => { if (film !== root) { root = film; undos = []; redos = []; } };
  return {
    /** Keeps one edit. label: a few words for the button's tooltip. */
    record(film, before, after, label = 'the last change') {
      forFilm(film);
      const changes = diffJson(before, after);
      if (!changes.length) return false;
      undos.push({ changes, label });
      if (undos.length > limit) undos.shift();
      redos = [];
      return true;
    },
    /** The edit to take back (and moves it to redo), or null. */
    undo(film) { forFilm(film); const step = undos.pop(); if (step) redos.push(step); return step || null; },
    redo(film) { forFilm(film); const step = redos.pop(); if (step) undos.push(step); return step || null; },
    /** Puts an undo or redo back when writing it failed. */
    putBack(film, step, wasUndo) { forFilm(film); if (wasUndo) { redos.pop(); undos.push(step); } else { undos.pop(); redos.push(step); } },
    state(film) { forFilm(film); return film === root ? { undo: undos.length, redo: redos.length, undoLabel: undos.at(-1)?.label || '', redoLabel: redos.at(-1)?.label || '' } : { undo: 0, redo: 0, undoLabel: '', redoLabel: '' }; },
  };
}

/** What an edit is called on the Undo button, from the change sent to the details file. */
export function changeLabel(change = {}) {
  if (change.moveShot) return 'moving a shot';
  if (change.moveScene) return 'moving a scene';
  if (change.removeShot) return 'removing a shot';
  if (change.removeScene) return 'removing a scene';
  if (change.removeLocation) return 'removing a location';
  if (change.shot) return 'adding a shot';
  if (change.scene) return 'adding a scene';
  if (change.shotDetails || change.shotTitle) return 'a shot change';
  if (change.sceneDetails || change.scenePicture || change.sceneNarrator) return 'a scene change';
  if (change.character || change.characterVoice) return 'a character change';
  if (change.locationAngle) {
    const action = change.locationAngle.action;
    if (action === 'add') return 'adding a location angle';
    if (action === 'remove') return 'removing a location angle';
    if (action === 'rename') return 'renaming a location angle';
    if (action === 'setImage') return 'changing a location angle picture';
    return 'a location angle change';
  }
  if (change.location || change.locationImage) return 'a location change';
  if (change.makers || change.shape) return 'a setting change';
  return 'the last change';
}

/** True when Ctrl+Z / Ctrl+Y belong to a text field and its own undo, not the storyboard's. */
export const typingIn = (target) => !!target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || ''));
