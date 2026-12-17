export const FILM_DRAFT_KEY = 'anythingoflow-film-drafts';
const isDraft = key => /^(story|new-film):/.test(key) && /:(name|idea|minutes|writer|script|change|style|scriptDraft|scene|shots)$/.test(key);
export function createFilmSession(storage) {
  const values = new Map(), listeners = new Set();
  let error = '', blocked = false;
  try {
    const raw = storage?.getItem(FILM_DRAFT_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      if (data.version !== 1 || !Array.isArray(data.entries) || data.entries.some(e => !Array.isArray(e) || e.length !== 2 || typeof e[0] !== 'string' || !isDraft(e[0]))) throw Error('Invalid draft');
      data.entries.forEach(([k,v]) => values.set(k,v));
    }
  } catch { blocked = true; error = 'Film draft recovery could not be restored. The stored copy has been kept. Save your script to a file before closing.'; }
  const snapshot = () => JSON.stringify({version:1, entries:[...values].filter(([k])=>isDraft(k))});
  let baseline = snapshot();
  const notify = () => listeners.forEach(fn=>fn());
  // #256: when each run state began and last changed, so studio_status can say since when.
  const startedAt = new Map(), changedAt = new Map();
  const active = v => !!v && (typeof v !== 'object' || Object.keys(v).length > 0);
  const stamp = (key, before, after) => { if (before === after) return; const now = Date.now(); if (!active(after)) { startedAt.delete(key); changedAt.delete(key); return; } if (!active(before)) startedAt.set(key, now); changedAt.set(key, now); };
  function persist(explicit = false) {
    if (blocked) { if (explicit) throw Error(error); return; }
    try {
      if (!storage) throw Error('Storage unavailable');
      storage.setItem(FILM_DRAFT_KEY, snapshot()); error = '';
      if (explicit) baseline = snapshot();
    } catch { error = 'Film drafts could not be saved on this device. Save your script to a file and keep Studio open.'; if (explicit) throw Error(error); }
  }
  return { values, listeners, get error(){return error;},
    init(key, first) { if (!values.has(key)) { const wasClean = snapshot() === baseline; values.set(key,first); if(wasClean) baseline=snapshot(); } },
    set(key, next) { const before = values.get(key); values.set(key, typeof next === 'function' ? next(before) : next); stamp(key, before, values.get(key)); if(isDraft(key)) { try { if(storage?.getItem('anythingoflow-autosave-enabled')==='true') persist(); } catch {} } notify(); },
    // #131: a value Studio fills in by itself (the writer it picks when the page opens) is not an edit, so a clean
    // session stays clean. A real edit made before still counts.
    preset(key, next) { const wasClean = snapshot() === baseline; values.set(key, typeof next === 'function' ? next(values.get(key)) : next); if (wasClean) baseline = snapshot(); notify(); },
    since:(key)=>({ started: startedAt.get(key) || 0, changed: changedAt.get(key) || 0 }),
    dirty:()=>snapshot()!==baseline,
    running:()=>[...values].some(([k,v])=>!!v && (/^story:.*:busy$/.test(k)||/^new-film:.*:status$/.test(k))) || !!values.get('film') || !!values.get('pictures') || !!values.get('nightRunning') || Object.keys(values.get('shots')||{}).length>0,
    save(){persist(true); notify(); return true;},
    recover(){persist(); notify();},
  };
}
let storage;
try { if (typeof window !== 'undefined') storage = window.localStorage; } catch {}
export const filmSession = createFilmSession(storage);
