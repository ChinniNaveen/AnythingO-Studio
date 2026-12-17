// The project brain (#115): one place per project that holds what it has decided and learned, so every step starts
// from it instead of from nothing. Models remember nothing between runs; Studio hands each one the right items.
// Four lists of short plain-text items. Pure logic only: electron/project-brain-store.mjs reads and writes the file.
// Nothing here names a film or a machine path, so it works for any project and any model, local or paid.

export const BRAIN_VERSION = 1;
export const BRAIN_KINDS = ['facts', 'rules', 'verdicts', 'decisions'];
export const KIND_WORDS = { facts: 'Facts', rules: 'Rules', verdicts: 'Verdicts', decisions: 'Decisions' };
export const KIND_HELP = {
  facts: 'What the project is: people, places, props, look, size, key and tempo.',
  rules: 'What must always be true, such as "she has exactly two arms".',
  verdicts: 'What you thought of an output and what it led to.',
  decisions: 'Picks you made and ideas you turned down, so they are not offered again.',
};
export const BRAIN_AREAS = ['all', 'story', 'pictures', 'video', 'music', '3d'];
export const AREA_WORDS = { all: 'Every step', story: 'Story', pictures: 'Pictures', video: 'Video', music: 'Sound and music', '3d': '3D' };
// Which areas a step reads. A picture rule ("two arms") also holds in the video made from that picture.
const READS = { all: BRAIN_AREAS, story: ['all', 'story'], pictures: ['all', 'pictures'], video: ['all', 'pictures', 'video'], music: ['all', 'music'], '3d': ['all', '3d'] };
const TEXT_LIMIT = 500;
const words = (text) => String(text || '').trim().split(/\s+/).filter(Boolean);
const clip = (text, limit = TEXT_LIMIT) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
const today = () => new Date().toISOString().slice(0, 10);
const newId = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export const emptyBrain = () => ({ version: BRAIN_VERSION, facts: [], rules: [], verdicts: [], decisions: [] });

/** One item, cleaned: text is required, area falls back to every step, nothing else gets through. */
export function brainItem(raw = {}, { kind = 'facts' } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const text = clip(raw.text);
  if (!text) return null;
  return {
    id: /^[\w-]{1,40}$/.test(String(raw.id || '')) ? String(raw.id) : newId(),
    text,
    area: BRAIN_AREAS.includes(raw.area) ? raw.area : 'all',
    about: clip(raw.about, 80),
    source: clip(raw.source, 120) || 'You',
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date || '')) ? raw.date : today(),
    paused: !!raw.paused,
    seeded: !!raw.seeded,
    ...(kind === 'rules' || kind === 'verdicts' ? { used: Math.max(0, Number(raw.used) || 0) } : {}),
    ...(raw.scope === 'studio' || raw.scope === 'project' ? { scope: raw.scope } : {}), // only on a combined brain (combineBrains), never saved
  };
}

/** Any brain-like object made safe: unknown lists and broken items are dropped. */
export function normalizeBrain(raw) {
  const brain = emptyBrain();
  if (!raw || typeof raw !== 'object') return brain;
  for (const kind of BRAIN_KINDS) brain[kind] = (Array.isArray(raw[kind]) ? raw[kind] : []).map((item) => brainItem(item, { kind })).filter(Boolean);
  if (raw.seededAt) brain.seededAt = String(raw.seededAt).slice(0, 10);
  return brain;
}

/**
 * The first brain of a project that has none: built from what the film already has (its look, size, cast, places and
 * props). These items are marked seeded: picture and video prompts already carry them, so they are never added twice.
 */
export function seedBrain(board = {}) {
  const brain = emptyBrain();
  const fact = (text, about, area = 'all') => { const item = brainItem({ text, about, area, source: 'From the film', seeded: true }); if (item) brain.facts.push(item); };
  const style = board.look?.style || '';
  if (style) fact(`The film's look: ${style}`, '', 'pictures');
  if (board.shape === 'tall') fact('The film is tall, 9:16, for phones.', '', 'all');
  for (const c of board.cast || []) {
    const looks = [c.subject, c.hair && `hair: ${c.hair}`, c.wardrobe && `wears ${c.wardrobe}`].filter(Boolean).join('; ') || c.description || '';
    if (c.name && looks) fact(`${c.name}: ${looks}`, c.name);
  }
  for (const s of board.sets || []) if (s.name && s.description) fact(`${s.name}: ${s.description}`, s.name);
  for (const o of board.objects || []) if (o.name && o.look) fact(`${o.name}: ${o.look}`, o.name);
  brain.seededAt = today();
  return brain;
}

/** One change from the Brain page or a step: { add | edit | pause | remove | used }. Returns a new brain. */
export function changeBrain(brain, change = {}) {
  const next = normalizeBrain(brain);
  const kind = BRAIN_KINDS.includes(change.kind) ? change.kind : null;
  if (change.add) {
    const into = kind || 'facts';
    const item = brainItem({ ...change.add, id: undefined }, { kind: into });
    if (!item) throw new Error('Write what the brain should remember first.');
    const same = next[into].find((i) => i.text.toLowerCase() === item.text.toLowerCase() && i.about.toLowerCase() === item.about.toLowerCase());
    if (same) { same.paused = false; same.seeded = false; return next; } // saying it twice keeps one item, now one the person stands behind, so prompts use it
    next[into].push(item);
    return next;
  }
  const find = () => { for (const k of BRAIN_KINDS) { const i = next[k].findIndex((x) => x.id === change.id); if (i >= 0) return [k, i]; } return [null, -1]; };
  const [from, index] = find();
  if (index < 0) {
    if (change.used) return next; // an item deleted while a step was using it
    throw new Error('That item is not in the brain any more.');
  }
  if (change.remove) { next[from].splice(index, 1); return next; }
  if (Object.hasOwn(change, 'pause')) { next[from][index].paused = !!change.pause; return next; }
  if (change.used) { const item = next[from][index]; if ('used' in item) item.used += 1; return next; }
  if (change.edit) {
    const old = next[from][index];
    const to = kind || from;
    // An edited item is the person's own now: it goes into prompts even if it was seeded from the film.
    const changed = to !== from || (change.edit.text !== undefined && clip(change.edit.text) !== old.text);
    const item = brainItem({ ...old, ...change.edit, id: old.id, date: old.date, source: old.source, seeded: old.seeded && !changed }, { kind: to });
    if (!item) throw new Error('An item needs some words. Delete it instead if it is not needed.');
    next[from].splice(index, 1);
    next[to].splice(to === from ? index : next[to].length, 0, item);
    return next;
  }
  throw new Error('Nothing to change.');
}

const mentions = (haystack, name, exact = false) => {
  if (!name || !haystack) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}($|[^A-Za-z0-9])`, exact ? '' : 'i').test(haystack);
};

/**
 * The items a step should use, most important first, within a word cap so prompts stay short.
 * area: the step (story, pictures, video, music, 3d, or all). about: the words of what is being made (a shot's people
 * and place, a song's name); an item about someone is used only when they are in it, an item about nobody always.
 * Rules come first, then facts the person added, decisions and verdicts; within each, items about this shot first.
 */
export function recall(brain, area = 'all', about = '', { cap = 120, kinds = BRAIN_KINDS, skipSeeded = false, anyAbout = false } = {}) {
  const b = normalizeBrain(brain);
  const reads = READS[area] || READS.all;
  // about is the words of what is being made, or { names, words }: names (people, place) match in any case, words (the
  // action) only as written, so a rule about "Sky" is not used for "faint sky light".
  const names = typeof about === 'object' && about ? String(about.names || '') : String(about || '');
  const prose = typeof about === 'object' && about ? String(about.words || '') : '';
  const fitsAbout = (i) => anyAbout || !i.about || mentions(names, i.about) || mentions(prose, i.about, true);
  const order = ['rules', 'facts', 'decisions', 'verdicts'].filter((k) => kinds.includes(k));
  const picked = [];
  for (const kind of order) {
    const fits = b[kind].filter((i) => !i.paused && reads.includes(i.area) && !(skipSeeded && i.seeded) && fitsAbout(i));
    fits.sort((x, y) => (y.about ? 1 : 0) - (x.about ? 1 : 0) || (x.seeded ? 1 : 0) - (y.seeded ? 1 : 0));
    for (const item of fits) picked.push({ ...item, kind });
  }
  const out = [];
  let used = 0;
  for (const item of picked) {
    const n = words(item.text).length;
    if (used + n > cap) continue; // a long item is left out, a shorter one after it may still fit
    out.push(item); used += n;
  }
  return out;
}

/** The items as one prompt line, each said once, rules in their own words (never "no X": a named thing gets drawn). */
export function brainPromptLine(items = [], label = 'ALWAYS') {
  const seen = new Set();
  const parts = [];
  for (const item of items) {
    const sentence = item.text.replace(/\s+/g, ' ').trim().replace(/[.!]?$/, '.');
    const key = sentence.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key); parts.push(sentence);
  }
  return parts.length ? `${label}: ${parts.join(' ')}` : '';
}

/**
 * The brain a step reads: the Studio brain (what holds for every project) and the open project's own brain, in one.
 * Each item says where it lives (scope 'studio' or 'project'); the same words in both are used once, the project's.
 */
export function combineBrains(studio, project) {
  const s = normalizeBrain(studio); const p = normalizeBrain(project);
  const out = emptyBrain();
  for (const kind of BRAIN_KINDS) {
    const seen = new Set(p[kind].map((i) => i.text.toLowerCase()));
    out[kind] = [...p[kind].map((i) => ({ ...i, scope: 'project' })), ...s[kind].filter((i) => !seen.has(i.text.toLowerCase())).map((i) => ({ ...i, scope: 'studio' }))];
  }
  return out;
}

/** Chat-style messages with the brain added to the system message, for writers (story, shot plans). */
export function messagesWithBrain(messages = [], items = []) {
  const line = brainPromptLine(items, "This project's brain (what the person decided and learned; follow it)");
  if (!line) return messages;
  const at = messages.findIndex((m) => m.role === 'system');
  if (at < 0) return [{ role: 'system', content: line }, ...messages];
  return messages.map((m, i) => (i === at ? { ...m, content: `${m.content}\n\n${line}` } : m));
}

/**
 * Make's form answers with the brain added to the one that describes what to make: the first long text answer, or one
 * named like a prompt or a description. Other answers (a file, a choice, a number) are never touched.
 */
export function answersWithBrain(fields = [], answers = {}, items = []) {
  const line = brainPromptLine(items);
  if (!line) return { answers, used: [] };
  const describes = (f) => /prompt|describ|idea|scene|what/i.test(`${f.name} ${f.label || ''}`);
  const target = fields.find((f) => f.type === 'long text' && String(answers[f.name] || '').trim()) || fields.find((f) => (f.type || 'text') === 'text' && describes(f) && String(answers[f.name] || '').trim());
  if (!target) return { answers, used: [] };
  return { answers: { ...answers, [target.name]: `${String(answers[target.name]).trim()} ${line}` }, used: items };
}

/** "Brain used: 3 items" and the hover list. */
export function brainUsedWords(items = []) {
  if (!items.length) return { words: '', list: '' };
  return { words: `Brain used: ${items.length} item${items.length === 1 ? '' : 's'}`, list: items.map((i) => `${KIND_WORDS[i.kind] || ''}: ${i.text}`).join('\n') };
}

/** For the Brain page: items whose text, about or source has every searched word. */
export function searchBrain(brain, query = '') {
  const b = normalizeBrain(brain);
  const want = words(String(query).toLowerCase());
  if (!want.length) return b;
  const hit = (i) => { const hay = `${i.text} ${i.about} ${i.source} ${AREA_WORDS[i.area]}`.toLowerCase(); return want.every((w) => hay.includes(w)); };
  const out = emptyBrain();
  for (const kind of BRAIN_KINDS) out[kind] = b[kind].filter(hit);
  return out;
}

/** What "Remember this" suggests on a shot, from its mark, note and failed check. */
export function rememberSuggestion(shot = {}) {
  const failed = Object.values(shot.checks || {}).find((c) => c && !c.ok && c.why);
  const note = clip(shot.note, 300);
  const about = String(shot.characters || '').split(/\s*(?:,|;|&|\band\b|\+)\s*/i).map((s) => s.replace(/\(.*?\)/g, '').trim()).find((s) => s && !/^(none|nobody|no one)\b/i.test(s)) || '';
  if (failed) return { kind: 'rules', text: '', hint: `The check said: ${failed.why}. Write what should always be true instead.`, about, area: 'pictures' };
  if (shot.mark === 'REDO') return { kind: 'rules', text: note, hint: 'What should always be true from now on?', about, area: 'pictures' };
  if (shot.mark === 'OK') return { kind: 'verdicts', text: note ? `Shot ${shot.number || ''} looks right: ${note}` : '', hint: 'What made this one work?', about: '', area: 'video' };
  return { kind: 'rules', text: note, hint: 'What should always be true from now on?', about, area: 'pictures' };
}
