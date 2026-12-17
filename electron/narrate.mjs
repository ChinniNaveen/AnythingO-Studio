// Sound > Voice > Narrate a script (issue #181): narrators saved beside the person's sounds, and a whole script
// narrated in one of their voices on this PC. The rules (sentences, pauses, route A for Telugu) are in
// src/narration.mjs; this file keeps the narrator list, copies their clips and runs the steps through injected tools,
// so it can be tested without a graphics card.
import path from 'node:path';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { cleanVoiceTags } from '../src/voice-fit.mjs';
import { checkNarrator, concatList, finishArgs, mayaJob, narrationRoute, pauseAfter, silenceArgs, splitScript } from '../src/narration.mjs';
import { buildNarrationTimings, timingsPathFor } from '../src/narration-timings.mjs';
import { addLibraryItem } from './sound-studio.mjs';
import { atomicWrite, readJsonSafe, safeFilename, withFileQueue } from './safe-fs.mjs';
import { rebaseNarrators, relativizeNarrators } from './path-rel.mjs';

export const NARRATORS_FILE = 'flows-narrators.json';
export const SHORTEST_CLIP = 5;
export const LONGEST_CLIP = 15;
const exists = async (file) => { try { await stat(file); return true; } catch { return false; } };
const safe = (name, fallback) => safeFilename(String(name || '').replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/ /g, '-'), fallback, 40);

async function readNarratorsChecked(folder, { strict = false } = {}) {
  const res = await readJsonSafe(path.join(folder, NARRATORS_FILE), { fallback: () => ({ narrators: [] }), backup: true });
  if (strict && res.error) throw new Error('Your narrators list (flows-narrators.json) could not be read, so it was not overwritten.');
  const rebased = rebaseNarrators(folder, res.data && typeof res.data === 'object' ? res.data : { narrators: [] });
  const narrators = [];
  for (const n of Array.isArray(rebased?.narrators) ? rebased.narrators : []) narrators.push({ ...n, missing: !await exists(n.calm) });
  return { folder, narrators };
}

/** The saved narrators, each marked missing when its calm clip is gone. */
export async function readNarrators(folder) {
  return readNarratorsChecked(folder);
}

const writeNarrators = async (folder, narrators) => {
  const portable = relativizeNarrators(folder, { narrators: narrators.map(({ missing, ...rest }) => rest) });
  await atomicWrite(path.join(folder, NARRATORS_FILE), JSON.stringify(portable, null, 2), { backup: true });
  return readNarrators(folder);
};

/** Converts a clip to 24 kHz mono WAV in the narrator's folder, after checking its length. tools: ffmpeg(args), seconds(file). */
const takeClip = async (from, to, label, { ffmpeg, seconds }) => {
  if (!path.isAbsolute(from) || !await exists(from)) throw new Error(`The ${label} clip was not found. Choose it again.`);
  let length = 0;
  try { length = await seconds(from); } catch { throw new Error(`The ${label} clip could not be read. Choose a WAV, MP3, FLAC, M4A or OGG file.`); }
  if (length < SHORTEST_CLIP || length > LONGEST_CLIP) throw new Error(`The ${label} clip is ${Math.round(length)} s long. Use ${SHORTEST_CLIP} to ${LONGEST_CLIP} seconds (5 to 10 works best).`);
  await ffmpeg(['-y', '-hide_banner', '-i', from, '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le', to]);
  return to;
};

/** Saves a narrator: clips are copied into narrators/<name>/ beside the sounds. Returns the list. */
export async function addNarrator(folder, input, tools) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Choose a folder for your sounds first.');
  const asked = checkNarrator(input);
  const listFile = path.join(folder, NARRATORS_FILE);
  return withFileQueue(listFile, async () => {
    const { narrators } = await readNarratorsChecked(folder, { strict: true });
    if (narrators.some((n) => n.name.toLowerCase() === asked.name.toLowerCase())) throw new Error(`There is already a narrator called ${asked.name}. Choose another name.`);
    // Each narrator gets its own new folder, so two names that read alike (or are in Telugu script) never share clips.
    const id = `narrator-${Date.now()}`;
    let dir = '';
    for (let n = 0; !dir; n += 1) { const next = path.join(folder, 'narrators', `${safe(asked.name, 'narrator')}-${id.slice(9)}${n ? `-${n}` : ''}`); if (!await exists(next)) dir = next; }
    await mkdir(dir, { recursive: true });
    try {
      const calm = await takeClip(asked.calm, path.join(dir, 'calm.wav'), 'calm', tools);
      const tense = asked.tense ? await takeClip(asked.tense, path.join(dir, 'tense.wav'), 'tense', tools) : '';
      const narrator = { ...asked, id, calm, tense, at: new Date().toISOString() };
      return await writeNarrators(folder, [...narrators, narrator]);
    } catch (e) { await rm(dir, { recursive: true, force: true }).catch(() => {}); throw e; }
  });
}

/**
 * Changes a saved narrator's tags (who the voice is, age, tone, languages, what it suits), so Studio can suggest it for
 * the stories it fits. Narrators saved before tags existed start with none. Returns the list.
 */
export async function tagNarrator(folder, name, tags = {}) {
  const listFile = path.join(folder, NARRATORS_FILE);
  return withFileQueue(listFile, async () => {
    const { narrators } = await readNarratorsChecked(folder, { strict: true });
    const wanted = String(name || '').trim().toLowerCase();
    const at = narrators.findIndex((n) => n.name.toLowerCase() === wanted);
    if (at < 0) throw new Error(narrators.length ? `There is no narrator called "${name}". Saved narrators: ${narrators.map((n) => n.name).join(', ')}.` : 'No narrator is saved yet.');
    const next = { ...narrators[at], ...cleanVoiceTags({ ...narrators[at], ...tags }) };
    if (tags.gender !== undefined) { if (!['m', 'f'].includes(tags.gender)) throw new Error('gender is m (a man) or f (a woman).'); next.gender = tags.gender; }
    return writeNarrators(folder, narrators.map((n, i) => (i === at ? next : n)));
  });
}

const nextFile = async (folder, stem) => {
  for (let n = 1; n < 10000; n += 1) { const file = path.join(folder, `${stem}-v${String(n).padStart(3, '0')}.mp3`); if (!await exists(file)) return file; }
  throw new Error('Too many narrations with this name.');
};

/**
 * Narrates a script. input: { narrator (name), lang ('en' | 'te'), script, name }. tools: gpu(work) -> the graphics card
 * line, maya(job, dir) -> runs Maya 2, vc({ target, pairs }, dir) -> runs Chatterbox VC, ffmpeg(args), seconds(file),
 * onProgress(text), stopped(). Returns { item, library } like the Sound page's other makers.
 */
export async function narrate(folder, input = {}, tools) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Choose a folder for your sounds first.');
  const { narrators } = await readNarrators(folder);
  const narrator = narrators.find((n) => n.name === input.narrator);
  if (!narrator) throw new Error('Choose a narrator, or add one first.');
  if (narrator.missing) throw new Error(`${narrator.name}'s calm clip is gone. Add the narrator again.`);
  const lang = input.lang === 'te' ? 'te' : 'en';
  const lines = splitScript(input.script);
  const route = narrationRoute(narrator, lang);
  const { gpu = (work) => work(), maya, vc, ffmpeg, seconds, onProgress = () => {}, stopped = () => false } = tools;
  const check = () => { if (stopped()) throw new Error('Stopped.'); };
  await mkdir(folder, { recursive: true });
  const work = path.join(folder, '.narrating');
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  try {
    const job = mayaJob({ model: '', narrator, lang, lines, outDir: work });
    const said = job.lines.map((l) => l.out);
    await gpu(async () => {
      check();
      onProgress(route.reader === 'builtin'
        ? `Reading ${lines.length} sentence${lines.length === 1 ? '' : 's'} in Telugu with ${route.builtin} (Maya 2)…`
        : `Speaking ${lines.length} sentence${lines.length === 1 ? '' : 's'} in ${narrator.name}'s voice (Maya 2)…`);
      await maya(job, work);
      check();
      onProgress(`Keeping every sentence in ${narrator.name}'s voice (Chatterbox)…`);
      await vc({ target: narrator.calm, pairs: said.map((file) => [file, file.replace(/said-(\d+)\.wav$/, 'voice-$1.wav')]) }, work);
    });
    check();
    onProgress('Joining the sentences with pauses…');
    const voiced = said.map((file) => file.replace(/said-(\d+)\.wav$/, 'voice-$1.wav'));
    const gaps = lines.map((_l, i) => pauseAfter(lines, i));
    const durations = [];
    for (const wav of voiced) {
      let dur = 0;
      try { dur = Number(await seconds(wav)) || 0; } catch { dur = 0; }
      durations.push(dur);
    }
    const gapFiles = {};
    for (const gap of new Set(gaps.filter(Boolean))) {
      gapFiles[gap] = path.join(work, `gap-${String(Math.round(gap * 100)).padStart(3, '0')}.wav`);
      await ffmpeg(silenceArgs(gap, gapFiles[gap]));
    }
    const list = path.join(work, 'list.txt');
    await writeFile(list, concatList(voiced, gaps, gapFiles));
    const stem = safe(input.name || `${narrator.name} ${lines[0].text.split(' ').slice(0, 4).join(' ')}`, 'narration');
    const file = await nextFile(folder, stem);
    await ffmpeg(finishArgs(list, file));
    let length = 0;
    try { length = Math.round((await seconds(file)) * 10) / 10; } catch {}
    const timingsPath = timingsPathFor(file);
    const timings = buildNarrationTimings({
      sentences: lines,
      durations,
      pauses: gaps,
      narrator: narrator.name,
      lang,
      audioFile: path.basename(file),
    });
    await atomicWrite(timingsPath, `${JSON.stringify(timings, null, 2)}\n`);
    const item = { id: `voice-${Date.now()}`, kind: 'voice', name: String(input.name || '').trim().slice(0, 80) || `${narrator.name}: “${lines[0].text.slice(0, 40)}${lines[0].text.length > 40 ? '…' : ''}”`,
      model: `narration:${narrator.name}:${lang}`, file, timingsPath, seconds: length, at: new Date().toISOString(), text: lines.map((l) => l.text).join(' ').slice(0, 3000), narrator: narrator.name, lang };
    const library = await addLibraryItem(folder, item);
    onProgress(`Ready: ${path.basename(file)}`);
    return { item, library, timingsPath };
  } finally { await rm(work, { recursive: true, force: true }).catch(() => {}); }
}
