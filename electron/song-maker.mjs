// Sound > Music > Song (the Like the Rain recipe, Naveen 16 Nov 2026): makes every take of a song and finishes it for
// FL Studio. The rules and numbers are in src/song-maker.mjs; this file runs the steps through injected tools, so it can
// be tested without a graphics card, ComfyUI or Demucs.
import path from 'node:path';
import { mkdir, stat } from 'node:fs/promises';
import { MIDI_STEMS, STEMS, flReadme, flacArgs, levels, lyricChecks, masterArgs, masterChain, measureArgs, meterArgs, mp3Args, parseLoudnorm, parseMeter,
  songRequest, songTags, stemArgs, tempoKeyTag, trimPlan, voiceMeasure } from '../src/song-maker.mjs';
import { addLibraryItem } from './sound-studio.mjs';
import { atomicWrite, safeFilename } from './safe-fs.mjs';

const exists = async (file) => { try { await stat(file); return true; } catch { return false; } };
const safe = (name, fallback) => safeFilename(String(name || '').replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/ /g, '-'), fallback, 40);
const LETTERS = 'ABCD';
// Levels are read from 8 kHz mono: plenty to tell where a voice is, and small enough to hold a 4-minute song in memory.
const RATE = 8000;

const nextFolder = async (folder, stem) => {
  for (let n = 1; n < 10000; n += 1) { const dir = path.join(folder, `${stem}-song-v${String(n).padStart(3, '0')}`); if (!await exists(dir)) return dir; }
  throw new Error('Too many songs with this name.');
};

/**
 * Makes each take of a song. tools:
 *   aceStepRaw(cue, file)      sings one take with ACE-Step and saves it untouched (FLAC) at file
 *   stems(file, dir)           Demucs six stems -> { vocals, drums, bass, guitar, piano, other } file paths, or null when
 *                              the stems tool is not on this PC
 *   midi(files, dir, bpm)      basic-pitch MIDI sketches -> file paths (may be [])
 *   pcm(file, rate)            mono float samples of a sound file
 *   ffmpeg(args)               -> { stderr }
 *   seconds(file), onProgress(text), stopped()
 * Returns { items, library, folder }.
 */
export async function makeSong(folder, input, tools) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Choose a folder for your sounds first.');
  const song = songRequest(input);
  const { aceStepRaw, stems, midi, pcm, ffmpeg, seconds, onProgress = () => {}, stopped = () => false } = tools;
  const check = () => { if (stopped()) throw new Error('Stopped.'); };
  const lyric = lyricChecks(song.lyrics, { title: song.title, language: song.language });
  const dir = await nextFolder(folder, safe(song.title, 'song'));
  await mkdir(dir, { recursive: true });
  await atomicWrite(path.join(dir, 'song.json'), JSON.stringify({ ...song, lyricChecks: lyric.checks, at: new Date().toISOString() }, null, 2));
  const group = `song-${Date.now()}`;
  const items = [];
  let library = null;
  for (let i = 0; i < song.seeds.length; i += 1) {
    const seed = song.seeds[i]; const take = LETTERS[i];
    const label = `Take ${take} of ${song.seeds.length}`;
    const takeDir = path.join(dir, `take-${take}-seed${seed}`);
    await mkdir(takeDir, { recursive: true });
    check();
    onProgress(`${label}: singing ${song.seconds} s (seed ${seed})… about a minute on this PC.`);
    const raw = path.join(takeDir, 'raw.flac');
    await aceStepRaw({ target: 'custom', seconds: song.seconds, style: songTags(song), bpm: song.bpm, key: song.key, lyrics: song.lyrics, seed, language: song.language, name: song.title }, raw);
    check();
    onProgress(`${label}: separating the voice and the instruments (Demucs, a minute or two on the processor)…`);
    const parts = stems ? await stems(raw, path.join(takeDir, 'separated')) : null;
    check();
    let length = 0;
    try { length = await seconds(raw); } catch { throw new Error('The sung take could not be read.'); }
    const mix = levels(await pcm(raw, RATE), RATE);
    const measured = parts?.vocals ? voiceMeasure(mix, levels(await pcm(parts.vocals, RATE), RATE)) : { ...voiceMeasure(mix, mix.map(() => -120)), voiceAt: -1, share: 0 };
    const plan = trimPlan({ ...measured, length, bpm: song.bpm });
    onProgress(`${label}: ${plan.voiceAt > 0 ? `trimming the intro so the voice starts at ${plan.voiceAt} s, ` : ''}mastering to -14 LUFS…`);
    const chain = masterChain(plan);
    const loud = parseLoudnorm((await ffmpeg(measureArgs(raw, chain)))?.stderr);
    const base = `${safe(song.title, 'song')}_take-${take}_${tempoKeyTag(song.bpm, song.key)}`;
    const wav = path.join(takeDir, `${base}_master.wav`);
    const flac = path.join(takeDir, `${base}_master.flac`);
    const mp3 = path.join(takeDir, `${base}.mp3`);
    await ffmpeg(masterArgs(raw, chain, loud, wav));
    await ffmpeg(flacArgs(wav, flac));
    await ffmpeg(mp3Args(wav, mp3));
    const meter = parseMeter((await ffmpeg(meterArgs(wav)))?.stderr);
    check();
    const stemFiles = [];
    if (parts) {
      onProgress(`${label}: saving the stems and MIDI sketches for FL Studio…`);
      await mkdir(path.join(takeDir, 'stems'), { recursive: true });
      for (const name of STEMS) {
        if (!parts[name] || !await exists(parts[name])) continue;
        const out = path.join(takeDir, 'stems', `${base}_${name}.wav`);
        await ffmpeg(stemArgs(parts[name], plan, out));
        stemFiles.push(out);
      }
    }
    const midiSources = stemFiles.filter((f) => MIDI_STEMS.some((name) => f.endsWith(`_${name}.wav`)));
    const midiFiles = midi && midiSources.length ? await midi(midiSources, path.join(takeDir, 'midi'), song.bpm) : [];
    await atomicWrite(path.join(takeDir, 'FOR-FL-STUDIO.txt'), flReadme({ title: song.title, take, seed, bpm: song.bpm, key: song.key, seconds: plan.seconds,
      master: path.basename(wav), flac: path.basename(flac), stems: stemFiles.map((f) => path.basename(f)), midi: midiFiles.map((f) => path.basename(f)),
      voiceAt: plan.voiceAt, share: measured.share, lufs: meter.lufs, peak: meter.peak }));
    const report = { take, seed, voiceStartsRaw: measured.voiceAt, trimmed: plan.start, voiceAt: plan.voiceAt, seconds: plan.seconds, share: measured.share, lufs: meter.lufs, peak: meter.peak };
    await atomicWrite(path.join(takeDir, 'report.json'), JSON.stringify(report, null, 2));
    const item = {
      id: `${group}-${take}`, kind: 'music', name: `${song.title} · take ${take}`, model: 'ace-step:local', file: mp3, seconds: Math.round(plan.seconds * 10) / 10,
      at: new Date().toISOString(), prompt: songTags(song), bpm: song.bpm, key: song.key, lyrics: song.lyrics, seed, folder: takeDir,
      parts: [...stemFiles, ...midiFiles].map((f) => path.basename(f)),
      song: { group, title: song.title, take, language: song.language, emotion: song.emotion, voiceAt: plan.voiceAt, share: measured.share, lufs: meter.lufs, peak: meter.peak, wav, flac, lyricPassed: lyric.passed },
    };
    library = await addLibraryItem(folder, item);
    items.push(item);
  }
  onProgress(`Ready: ${items.length} take${items.length === 1 ? '' : 's'} of ${song.title}. Listen to both: your ear picks.`);
  return { items, library, folder: dir };
}
