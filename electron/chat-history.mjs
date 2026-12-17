// Saved chats for the chat panel: one JSON file per conversation, kept with the film in its "_chats" folder (the film's
// own file scan skips folders starting with "_"), or in Studio's settings folder when no film is open. The person can
// reopen, continue or delete any of them from the panel's History.
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWrite, backupPathOf, readJsonSafe } from './safe-fs.mjs';
import { trashOrDelete } from './restore-points.mjs';

export const CHATS_FOLDER = '_chats';
const ID = /^[a-z0-9-]{6,64}$/;
const BRAINS = new Set(['claude', 'qwen', 'gpt', 'gemini']);

/** A new chat's id: time first, so file names sort by when the chat started. */
export function newChatId(now = Date.now(), random = Math.random) {
  return `${new Date(now).toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)}-${Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0')}`;
}

/** The chat's name in History: the first thing the person asked, cut short. */
export function chatTitle(items = []) {
  const first = items.find((item) => item?.kind === 'you' && String(item.text || '').trim());
  const text = first ? String(first.text).replace(/\s+/g, ' ').trim() : 'New chat';
  return text.length > 70 ? `${text.slice(0, 67).trimEnd()}…` : text;
}

const fileOf = (dir, id) => { if (!ID.test(String(id))) throw new Error('That is not a saved chat.'); return join(dir, `${id}.json`); };

/** Keep only what a chat needs, so a broken page can't write anything else into the file. */
export function cleanChat(chat = {}, now = Date.now()) {
  const items = (Array.isArray(chat.items) ? chat.items : []).slice(-400).map((item) => ({
    kind: ['you', 'text', 'tool', 'ask', 'error'].includes(item?.kind) ? item.kind : 'text',
    text: String(item?.text ?? '').slice(0, 20000),
    ...(item?.brain && BRAINS.has(item.brain) ? { brain: item.brain } : {}),
    ...(item?.answered ? { answered: String(item.answered).slice(0, 40) } : item?.kind === 'ask' ? { answered: 'Not answered' } : {}),
  }));
  const session = chat.session && typeof chat.session === 'object' ? chat.session : {};
  const keep = (list) => (Array.isArray(list) ? list.slice(-60) : []);
  return {
    id: String(chat.id || ''),
    title: chatTitle(items),
    brain: BRAINS.has(chat.brain) ? chat.brain : 'claude',
    model: String(chat.model || '').slice(0, 200),
    started: Number(chat.started) || now,
    updated: now,
    items,
    session: { claude: String(session.claude || '').slice(0, 200), qwen: keep(session.qwen), gpt: keep(session.gpt), gemini: keep(session.gemini) },
  };
}

export async function saveChat(dir, chat, now = Date.now()) {
  const clean = cleanChat(chat, now);
  const file = fileOf(dir, clean.id);
  if (!clean.items.some((item) => item.kind === 'you')) return null; // nothing asked yet: nothing to keep
  await atomicWrite(file, JSON.stringify(clean), { backup: true });
  return { id: clean.id, title: clean.title, brain: clean.brain, model: clean.model, updated: clean.updated, count: clean.items.filter((i) => i.kind === 'you').length };
}

/** Every saved chat, newest first, without their messages. */
export async function listChats(dir) {
  let names = [];
  try { names = (await readdir(dir)).filter((name) => name.endsWith('.json') && ID.test(name.slice(0, -5))); } catch { return []; }
  const rows = await Promise.all(names.map(async (name) => {
    const res = await readJsonSafe(join(dir, name), { fallback: null, backup: true });
    const chat = res.data;
    if (!chat || typeof chat !== 'object') return null;
    return { id: name.slice(0, -5), title: String(chat.title || 'Chat'), brain: chat.brain || 'claude', model: String(chat.model || ''), updated: Number(chat.updated) || 0, count: (chat.items || []).filter((i) => i?.kind === 'you').length };
  }));
  return rows.filter(Boolean).sort((a, b) => b.updated - a.updated);
}

export async function loadChat(dir, id) {
  const file = fileOf(dir, id);
  const res = await readJsonSafe(file, { fallback: null, backup: true });
  if (res.missing) throw Object.assign(new Error('That saved chat is missing.'), { code: 'ENOENT' });
  if (res.error || !res.data) throw res.error || new Error('That saved chat could not be read.');
  return cleanChat(res.data, undefined);
}

export async function deleteChat(dir, id, { trashFn, allowPermanentFallback } = {}) {
  const file = fileOf(dir, id);
  const exists = !!(await stat(file).catch(() => null));
  if (exists) {
    if (typeof trashFn === 'function' || allowPermanentFallback === false) {
      const res = await trashOrDelete(file, { trashFn, allowPermanentFallback: allowPermanentFallback === true });
      if (!res.trashed && !res.permanent) throw new Error(res.error || 'Could not move that chat to the Recycle Bin.');
    } else {
      await rm(file, { force: true });
    }
  }
  await rm(backupPathOf(file), { force: true }).catch(() => {});
  return true;
}
