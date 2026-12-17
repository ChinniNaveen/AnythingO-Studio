// The Sound page's Music and Voice tabs (Naveen, 11 Nov 2026): music and spoken voices made on their own, with no film
// open, the way Image & Video makes pictures. Any model works: the same "company:model[:voice]" choices as Motion Short
// (src/motion-sound.mjs), so ACE-Step or Chatterbox on this PC, or ElevenLabs, OpenAI, Gemini, Sarvam, Replicate online.
// Files go to a folder the person picks (their Music folder by default) and a small list beside them remembers what each
// one was made from. Nothing made earlier is overwritten.
import path from 'node:path';
import { mkdir, rm, stat } from 'node:fs/promises';
import { musicRequest, parseMusic, parseVoice, replicateResult, voiceRequest } from '../src/motion-sound.mjs';
import { cueRequest } from './film-music.mjs';
import { voiceBytes } from './motion-sound.mjs';
import { VERDICTS } from '../src/song-maker.mjs';
import { atomicWrite, readJsonSafe, safeFilename, safeRename, withFileQueue } from './safe-fs.mjs';
import { rebaseSoundLibrary, relativizeSoundLibrary } from './path-rel.mjs';

export const LIBRARY_FILE = 'flows-sound-library.json';
const exists = async (file) => { try { await stat(file); return true; } catch { return false; } };
const safe = (name, fallback) => safeFilename(String(name || '').replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/ /g, '-'), fallback, 40);

async function readLibraryChecked(folder, { strict = false } = {}) {
  const res = await readJsonSafe(path.join(folder, LIBRARY_FILE), { fallback: () => ({ items: [] }), backup: true });
  if (strict && res.error) throw new Error('Your sound library (flows-sound-library.json) could not be read, so it was not overwritten.');
  const rebased = rebaseSoundLibrary(folder, res.data && typeof res.data === 'object' ? res.data : { items: [] });
  const items = Array.isArray(rebased?.items) ? rebased.items : [];
  const listed = await Promise.all(items.map(async (item) => ({ ...item, missing: !await exists(item.file) })));
  return { folder, items: listed };
}

export async function readLibrary(folder) {
  return readLibraryChecked(folder);
}

const nextFile = async (folder, stem, ext) => {
  for (let n = 1; n < 10000; n += 1) { const file = path.join(folder, `${stem}-v${String(n).padStart(3, '0')}.${ext}`); if (!await exists(file)) return file; }
  throw new Error('Too many sound files with this name.');
};

/** What the person asked for, checked. Throws a plain sentence. */
export function soundAsk(input = {}) {
  const kind = input.kind === 'voice' ? 'voice' : 'music';
  const choice = String(input.choice || '').trim();
  if (kind === 'voice') {
    const text = String(input.text || '').replace(/\s+/g, ' ').trim().slice(0, 3000);
    if (!text) throw new Error('Type the words to speak.');
    if (!parseVoice(choice)) throw new Error('Choose a voice.');
    return { kind, choice, text, name: String(input.name || '').trim().slice(0, 80) };
  }
  if (!parseMusic(choice)) throw new Error('Choose a music model.');
  // ACE-Step's own limits and options (length, tempo, key, lyrics) come from the film music maker.
  const cue = cueRequest({ ...input, target: 'custom', style: input.prompt });
  return { kind, choice, prompt: cue.style, seconds: cue.seconds, bpm: cue.bpm, key: cue.key, lyrics: cue.lyrics, seed: cue.seed, name: cue.name };
}

/**
 * Makes one music track or one spoken line into folder. tools: send(request) -> JSON or bytes (with the Plugins key),
 * fetchFile(url) -> bytes, chatterbox(texts, dir) -> files, aceStep(cue, file), seconds(file), onProgress(text), wait(ms).
 * Returns { item, library }.
 */
export async function makeSound(folder, input, tools) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Choose a folder for your sounds first.');
  const ask = soundAsk(input);
  const { send, fetchFile, chatterbox, aceStep, seconds, onProgress = () => {}, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = tools;
  await mkdir(folder, { recursive: true });
  const words = ask.kind === 'voice' ? ask.text : ask.prompt;
  const stem = safe(ask.name || words.split(' ').slice(0, 5).join(' '), ask.kind);
  let file;
  if (ask.kind === 'voice') {
    const request = voiceRequest(ask.choice, ask.text);
    onProgress(request.local ? 'Speaking on this PC…' : `Speaking with ${request.provider}…`);
    file = await nextFile(folder, stem, request.ext);
    if (request.local === 'chatterbox') {
      const work = path.join(folder, '.speaking');
      await mkdir(work, { recursive: true });
      try { const [made] = await chatterbox([ask.text], work); await safeRename(made, file); }
      finally { await rm(work, { recursive: true, force: true }).catch(() => {}); }
    } else await atomicWrite(file, voiceBytes(request, await send(request)));
  } else {
    const request = musicRequest(ask.choice, ask.prompt, ask.seconds);
    onProgress(request.local ? `Making ${ask.seconds} s of music on this PC… this usually takes under a minute.` : `Making ${ask.seconds} s of music with ${request.provider}…`);
    if (request.local === 'ace-step') {
      file = await nextFile(folder, stem, 'mp3');
      await aceStep({ target: 'custom', seconds: ask.seconds, style: ask.prompt, bpm: ask.bpm, key: ask.key, lyrics: ask.lyrics, seed: ask.seed, name: ask.name }, file);
    } else if (request.provider === 'replicate') {
      let found = replicateResult(await send(request));
      for (let i = 0; found.poll && i < 300; i++) { await wait(2000); found = replicateResult(await send({ ...request, url: found.poll, method: 'GET', body: undefined, estimateUsd: 0.000001 })); }
      if (!found.url) throw new Error('Replicate is taking too long.');
      file = await nextFile(folder, stem, (path.extname(new URL(found.url).pathname) || '.mp3').slice(1));
      await atomicWrite(file, Buffer.from(await fetchFile(found.url)));
    } else {
      file = await nextFile(folder, stem, request.ext);
      await atomicWrite(file, Buffer.from(await send(request)));
    }
  }
  let length = 0;
  try { length = Math.round((await seconds(file)) * 10) / 10; } catch {}
  const item = {
    id: `${ask.kind}-${Date.now()}`, kind: ask.kind, name: ask.name || (ask.kind === 'voice' ? `“${ask.text.slice(0, 40)}${ask.text.length > 40 ? '…' : ''}”` : ask.prompt.slice(0, 60)),
    model: ask.choice, file, seconds: length, at: new Date().toISOString(),
    ...(ask.kind === 'voice' ? { text: ask.text } : { prompt: ask.prompt, bpm: ask.bpm, key: ask.key, lyrics: ask.lyrics, seed: ask.seed }),
  };
  const library = await addLibraryItem(folder, item);
  onProgress(`Ready: ${path.basename(file)}`);
  return { item, library };
}

/**
 * Saves the person's verdict on one piece (Love it, Good, Not this one, plus a few words). Their ear decides: the
 * verdicts are kept with the piece, so the next song starts from what was liked. '' takes the verdict away.
 */
export async function setVerdict(folder, input = {}) {
  const verdict = String(input.verdict || '');
  if (verdict && !VERDICTS.some((v) => v.id === verdict)) throw new Error('Choose Love it, Good or Not this one.');
  const note = String(input.note || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const libFile = path.join(folder, LIBRARY_FILE);
  return withFileQueue(libFile, async () => {
    const { items } = await readLibraryChecked(folder, { strict: true });
    const item = items.find((i) => i.id === String(input.id || ''));
    if (!item) throw new Error('That piece is no longer in your list.');
    const next = items.map(({ missing, ...rest }) => {
      if (rest.id !== item.id) return rest;
      const { verdict: _v, note: _n, verdictAt: _a, ...keep } = rest;
      return verdict ? { ...keep, verdict, ...(note ? { note } : {}), verdictAt: new Date().toISOString() } : keep;
    });
    await atomicWrite(libFile, JSON.stringify(relativizeSoundLibrary(folder, { items: next }), null, 2), { backup: true });
    const listed = await Promise.all(next.map(async (entry) => ({ ...entry, missing: !await exists(entry.file) })));
    return { folder, items: listed };
  });
}

/** Adds one item to the list beside the files and returns the list. Earlier items are kept as they are. */
export async function addLibraryItem(folder, item) {
  const libFile = path.join(folder, LIBRARY_FILE);
  return withFileQueue(libFile, async () => {
    const res = await readJsonSafe(libFile, { fallback: () => ({ items: [] }), backup: true });
    if (res.error) throw new Error('Your sound library (flows-sound-library.json) could not be read, so it was not overwritten.');
    const existing = Array.isArray(res.data?.items) ? rebaseSoundLibrary(folder, res.data).items : [];
    const next = [...existing, item];
    await atomicWrite(libFile, JSON.stringify(relativizeSoundLibrary(folder, { items: next }), null, 2), { backup: !res.missing });
    const listed = await Promise.all(next.map(async (entry) => ({ ...entry, missing: !await exists(entry.file) })));
    return { folder, items: listed };
  });
}
